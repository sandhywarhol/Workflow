const { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');

app.setName('Creative Workflow');


const activeAiRequests = new Map();

ipcMain.handle('ai:cancel', (_event, requestId) => {
  const req = activeAiRequests.get(requestId);
  if (req) {
    activeAiRequests.delete(requestId);
    req.destroy(new Error('CANCELLED'));
  }
  return { ok: true };
});

/* ---------------- Presentation Generator Local File Storage (Version-Safe) ---------------- */
function getPresentationsDir() {
  const dir = path.join(app.getPath('userData'), 'presentations');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

ipcMain.handle('presentation:save', async (_event, payload) => {
  try {
    const dir = getPresentationsDir();
    const safeSlug = String(payload?.fileName || 'presentation')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'presentation';
    const baseName = safeSlug.endsWith('.pptx') ? safeSlug : `${safeSlug}.pptx`;
    let targetPath = path.join(dir, baseName);
    // Never overwrite an existing presentation revision file
    if (fs.existsSync(targetPath)) {
      const stem = baseName.replace(/\.pptx$/i, '');
      targetPath = path.join(dir, `${stem}_${Date.now()}.pptx`);
    }
    const buf = Buffer.from(String(payload?.base64 || ''), 'base64');
    if (buf.length < 100) return { ok: false, error: 'Empty or invalid PPTX payload' };
    fs.writeFileSync(targetPath, buf);
    return { ok: true, filePath: targetPath, sizeBytes: buf.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('presentation:open', async (_event, filePath) => {
  try {
    const fp = String(filePath || '').trim();
    if (!fp || !fs.existsSync(fp)) return { ok: false, error: 'Presentation file not found' };
    const errMsg = await shell.openPath(fp);
    return errMsg ? { ok: false, error: errMsg } : { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('presentation:reveal', async (_event, filePath) => {
  try {
    const fp = String(filePath || '').trim();
    if (!fp || !fs.existsSync(fp)) return { ok: false, error: 'Presentation file not found' };
    shell.showItemInFolder(fp);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('presentation:export-copy', async (_event, payload) => {
  try {
    const srcPath = String(payload?.filePath || '').trim();
    const defaultName = String(payload?.defaultName || 'Presentation.pptx');
    const base64 = String(payload?.base64 || '');
    const res = await dialog.showSaveDialog({
      title: 'Export PowerPoint Presentation',
      defaultPath: defaultName.endsWith('.pptx') ? defaultName : `${defaultName}.pptx`,
      filters: [{ name: 'PowerPoint Presentation', extensions: ['pptx'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    if (srcPath && fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, res.filePath);
    } else if (base64) {
      fs.writeFileSync(res.filePath, Buffer.from(base64, 'base64'));
    } else {
      return { ok: false, error: 'No source file or PPTX bytes available' };
    }
    return { ok: true, filePath: res.filePath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/* ---------------- Gemini Reasoning Engine Adapter (Main Process Only) ---------------- */
function resolveMainGeminiApiKey(providedKey) {
  const fromSettings = String(providedKey || '').trim();
  if (fromSettings) return { apiKey: fromSettings, keySource: 'settings' };
  const fromEnv = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (fromEnv) return { apiKey: fromEnv, keySource: 'env' };
  return { apiKey: '', keySource: 'none' };
}

function parseGeminiBaseUrl(rawBaseUrl) {
  const base = String(rawBaseUrl || 'https://generativelanguage.googleapis.com').trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    return { error: 'GEMINI_NETWORK_ERROR' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { error: 'GEMINI_NETWORK_ERROR' };
  }
  return {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80,
    basePath: parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''),
  };
}

function sanitizeErrorText(text, apiKey) {
  let out = String(text || '').trim();
  if (apiKey && out.includes(apiKey)) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  return out;
}

function getSafeHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined;
  const val = headers[name.toLowerCase()];
  if (Array.isArray(val)) return String(val[0] || '').trim() || undefined;
  const s = typeof val === 'string' ? val.trim() : '';
  return s || undefined;
}

function mapGeminiStatusToError(statusCode, rawBody, headers, apiKey) {
  let msg = '';
  let providerErrorStatus;
  try {
    const parsed = rawBody ? JSON.parse(rawBody) : null;
    msg = sanitizeErrorText(parsed?.error?.message || '', apiKey);
    if (parsed?.error?.status) {
      providerErrorStatus = sanitizeErrorText(parsed.error.status, apiKey);
    }
  } catch {
    msg = sanitizeErrorText(String(rawBody || '').slice(0, 180), apiKey);
  }
  const retryAfter = getSafeHeader(headers, 'retry-after');
  const requestId = getSafeHeader(headers, 'x-goog-request-id');
  const lower = msg.toLowerCase();
  let code = 'GEMINI_API_ERROR';
  if (statusCode === 401 || statusCode === 403 || lower.includes('api key not valid') || lower.includes('api_key_invalid')) {
    code = 'GEMINI_AUTH_ERROR';
  } else if (statusCode === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    code = 'GEMINI_RATE_LIMIT';
  } else if (statusCode === 404 || lower.includes('not found') || lower.includes('not supported for generatecontent')) {
    code = 'GEMINI_MODEL_NOT_FOUND';
  }
  return {
    code,
    detail: msg || `HTTP ${statusCode}`,
    httpStatus: statusCode,
    providerErrorStatus,
    providerErrorMessage: msg || `HTTP ${statusCode}`,
    retryAfter,
    requestId,
  };
}

function buildGeminiPayload({ messages, format, numPredict, temperature }) {
  const systemParts = [];
  const contents = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    const text = String(m?.content || '').trim();
    if (!text) continue;
    if (m.role === 'system') {
      systemParts.push(text);
      continue;
    }
    const gRole = m.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === gRole) {
      prev.parts.push({ text });
    } else {
      contents.push({ role: gRole, parts: [{ text }] });
    }
  }
  if (!contents.length) {
    contents.push({ role: 'user', parts: [{ text: 'Proceed.' }] });
  }
  const maxOut = Math.max(256, Math.min(8192, Number(numPredict) || 3072));
  const generationConfig = {
    temperature: Number(temperature ?? 0.25),
    maxOutputTokens: maxOut,
    // Cap thinking tokens so Gemini 2.5 thinking models never starve visible output on moderate maxOutputTokens
    thinkingConfig: {
      thinkingBudget: Math.min(1024, Math.floor(maxOut * 0.25)),
    },
  };
  if (format === 'json') {
    generationConfig.responseMimeType = 'application/json';
  }
  const body = { contents, generationConfig };
  if (systemParts.length) {
    body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }
  return body;
}

function extractGeminiCandidateText(obj) {
  const parts = obj?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
}

ipcMain.handle('ai:gemini-check', async (_event, reqData) => {
  const { apiKey, keySource } = resolveMainGeminiApiKey(reqData?.apiKey);
  if (!apiKey) {
    return { ok: false, code: 'GEMINI_API_KEY_MISSING', keySource: 'none', models: [] };
  }
  const parsed = parseGeminiBaseUrl(reqData?.baseUrl);
  if (parsed.error) {
    return { ok: false, code: parsed.error, keySource, models: [] };
  }
  const transport = parsed.protocol === 'https:' ? https : http;
  return new Promise((resolve) => {
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.basePath}/v1beta/models?pageSize=50`,
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          raw += c;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const mapped = mapGeminiStatusToError(res.statusCode, raw);
            resolve({ ok: false, code: mapped.code, detail: mapped.detail, keySource, models: [] });
            return;
          }
          try {
            const j = JSON.parse(raw);
            const models = Array.isArray(j?.models)
              ? j.models
                  .filter(
                    (m) =>
                      /gemini/i.test(String(m?.name || '')) &&
                      (!Array.isArray(m?.supportedGenerationMethods) ||
                        m.supportedGenerationMethods.includes('generateContent')),
                  )
                  .map((m) => ({
                    name: String(m.name || '').replace(/^models\//i, ''),
                    displayName: m.displayName ? String(m.displayName) : undefined,
                  }))
              : [];
            resolve({ ok: true, keySource, models });
          } catch {
            resolve({ ok: false, code: 'GEMINI_API_ERROR', keySource, models: [] });
          }
        });
      },
    );
    req.setTimeout(10000, () => req.destroy(new Error('TIMEOUT')));
    req.on('error', (err) => {
      resolve({
        ok: false,
        code: err && err.message === 'TIMEOUT' ? 'TIMEOUT' : 'GEMINI_NETWORK_ERROR',
        detail: err?.message,
        keySource,
        models: [],
      });
    });
    req.end();
  });
});

ipcMain.handle('ai:gemini-chat', async (event, reqData) => {
  const {
    requestId,
    apiKey: rawKey,
    baseUrl,
    model = 'gemini-2.5-flash',
    messages,
    format,
    stream = true,
    numPredict = 3072,
    temperature = 0.25,
  } = reqData || {};

  const { apiKey } = resolveMainGeminiApiKey(rawKey);
  if (!apiKey) {
    return { ok: false, provider: 'gemini', model, code: 'GEMINI_API_KEY_MISSING' };
  }
  const parsed = parseGeminiBaseUrl(baseUrl);
  if (parsed.error) {
    return { ok: false, provider: 'gemini', model, code: parsed.error };
  }

  const cleanModel = String(model || 'gemini-2.5-flash')
    .trim()
    .replace(/^models\//i, '');
  const payload = JSON.stringify(buildGeminiPayload({ messages, format, numPredict, temperature }));
  const transport = parsed.protocol === 'https:' ? https : http;
  const endpointPath = stream
    ? `${parsed.basePath}/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`
    : `${parsed.basePath}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const tStart = Date.now();
  let ttftMs = 0;

  return new Promise((resolve) => {
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: endpointPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-goog-api-key': apiKey,
        },
      },
      (res) => {
        res.setEncoding('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          let errRaw = '';
          res.on('data', (c) => {
            errRaw += c;
          });
          res.on('end', () => {
            if (requestId) activeAiRequests.delete(requestId);
            const mapped = mapGeminiStatusToError(res.statusCode, errRaw, res.headers, apiKey);
            resolve({
              ok: false,
              provider: 'gemini',
              model: cleanModel,
              code: mapped.code,
              detail: mapped.detail,
              errorMeta: {
                httpStatus: mapped.httpStatus,
                providerErrorStatus: mapped.providerErrorStatus,
                providerErrorMessage: mapped.providerErrorMessage,
                retryAfter: mapped.retryAfter,
                requestId: mapped.requestId,
                attempt: 1,
                totalRetries: 0,
                durationMs: Date.now() - tStart,
                model: cleanModel,
              },
            });
          });
          return;
        }

        if (!stream) {
          let raw = '';
          res.on('data', (c) => {
            raw += c;
          });
          res.on('end', () => {
            if (requestId) activeAiRequests.delete(requestId);
            const totalMs = Date.now() - tStart;
            try {
              const obj = JSON.parse(raw);
              const text = extractGeminiCandidateText(obj).trim();
              if (!text) {
                resolve({ ok: false, provider: 'gemini', model: cleanModel, code: 'GEMINI_API_ERROR', detail: 'Empty Gemini response' });
                return;
              }
              resolve({
                ok: true,
                provider: 'gemini',
                model: cleanModel,
                text,
                metrics: {
                  loadMs: 0,
                  ttftMs: totalMs,
                  promptMs: 0,
                  genMs: totalMs,
                  totalMs,
                  tokens: Number(obj?.usageMetadata?.candidatesTokenCount || 0),
                },
              });
            } catch {
              resolve({ ok: false, provider: 'gemini', model: cleanModel, code: 'GEMINI_API_ERROR' });
            }
          });
          return;
        }

        // SSE streaming (`data: {...}\n`)
        let buf = '';
        let fullText = '';
        let lastTokens = 0;
        let streamErr = null;

        const processLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) return;
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') return;
          try {
            const obj = JSON.parse(jsonStr);
            if (obj.error) {
              streamErr = String(obj.error?.message || 'Gemini stream error');
              return;
            }
            if (obj?.usageMetadata?.candidatesTokenCount) {
              lastTokens = Number(obj.usageMetadata.candidatesTokenCount);
            }
            const piece = extractGeminiCandidateText(obj);
            if (piece) {
              if (!ttftMs) ttftMs = Date.now() - tStart;
              fullText += piece;
              if (!event.sender.isDestroyed()) {
                event.sender.send('ai:chunk', { requestId, text: fullText });
              }
            }
          } catch {
            // ignore partial SSE JSON
          }
        };

        res.on('data', (chunk) => {
          buf += chunk;
          let nl;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            processLine(line);
          }
        });

        res.on('end', () => {
          if (requestId) activeAiRequests.delete(requestId);
          if (buf.trim()) processLine(buf);
          const totalMs = Date.now() - tStart;
          if (streamErr) {
            const safeStreamErr = sanitizeErrorText(streamErr, apiKey);
            resolve({
              ok: false,
              provider: 'gemini',
              model: cleanModel,
              code: 'GEMINI_API_ERROR',
              detail: safeStreamErr,
              errorMeta: {
                httpStatus: res.statusCode,
                providerErrorMessage: safeStreamErr,
                retryAfter: getSafeHeader(res.headers, 'retry-after'),
                requestId: getSafeHeader(res.headers, 'x-goog-request-id'),
                attempt: 1,
                totalRetries: 0,
                durationMs: totalMs,
                model: cleanModel,
              },
            });
            return;
          }
          const finalText = fullText.trim();
          if (!finalText) {
            resolve({ ok: false, provider: 'gemini', model: cleanModel, code: 'GEMINI_API_ERROR', detail: 'Empty Gemini response' });
            return;
          }
          resolve({
            ok: true,
            provider: 'gemini',
            model: cleanModel,
            text: finalText,
            metrics: {
              loadMs: 0,
              ttftMs: ttftMs || totalMs,
              promptMs: 0,
              genMs: totalMs,
              totalMs,
              tokens: lastTokens,
            },
          });
        });
      },
    );

    if (requestId) activeAiRequests.set(requestId, req);
    req.setTimeout(180000, () => {
      req.destroy(new Error('TIMEOUT'));
    });
    req.on('error', (err) => {
      if (requestId) activeAiRequests.delete(requestId);
      if (err && err.message === 'CANCELLED') {
        resolve({ ok: false, provider: 'gemini', model: cleanModel, code: 'CANCELLED' });
        return;
      }
      if (err && err.message === 'TIMEOUT') {
        resolve({
          ok: false,
          provider: 'gemini',
          model: cleanModel,
          code: 'TIMEOUT',
          detail: 'Gemini request timed out after 180000ms',
          errorMeta: {
            providerErrorMessage: 'TIMEOUT',
            attempt: 1,
            totalRetries: 0,
            durationMs: Date.now() - tStart,
            model: cleanModel,
          },
        });
        return;
      }
      const safeNetErr = sanitizeErrorText(err?.message || 'Network error', apiKey);
      resolve({
        ok: false,
        provider: 'gemini',
        model: cleanModel,
        code: 'GEMINI_NETWORK_ERROR',
        detail: safeNetErr,
        errorMeta: {
          providerErrorMessage: safeNetErr,
          attempt: 1,
          totalRetries: 0,
          durationMs: Date.now() - tStart,
          model: cleanModel,
        },
      });
    });
    req.write(payload);
    req.end();
  });
});

ipcMain.on('notify', (_event, { title, body }) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  n.show();
});

ipcMain.handle('pdf:export-a4', async (event, payload) => {
  try {
    const { filePath, defaultFileName, footerTemplate, landscape } = payload || {};
    let targetPath = filePath;
    if (!targetPath) {
      const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0];
      const { canceled, filePath: picked } = await dialog.showSaveDialog(win, {
        title: 'Export PDF (A4)',
        defaultPath: path.join(app.getPath('documents'), `${defaultFileName || 'Document'}.pdf`),
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });
      if (canceled || !picked) return { ok: false, canceled: true };
      targetPath = picked;
    }
    const useFooter = Boolean(footerTemplate);
    const pdfBuf = await event.sender.printToPDF({
      pageSize: 'A4',
      landscape: Boolean(landscape),
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: useFooter,
      headerTemplate: useFooter ? '<div></div>' : undefined,
      footerTemplate: useFooter ? footerTemplate : undefined,
    });
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, pdfBuf);
    return { ok: true, filePath: targetPath, sizeBytes: pdfBuf.length };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 980,
    minHeight: 660,
    title: 'Creative Workflow by Gressandhy',
    backgroundColor: '#00000000',
    vibrancy: 'under-window',
    visualEffectState: 'active',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 15 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.setWindowButtonVisibility(true);
  win.loadFile(path.join(__dirname, 'web', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  win.webContents.on('did-finish-load', () => {
    win.webContents.insertCSS('.stage{padding:0 !important}.shell{border-radius:0 !important;box-shadow:none !important}');
  });
  win.on('enter-full-screen', () => {
    win.webContents.executeJavaScript("document.documentElement.classList.add('is-fullscreen')").catch(() => {});
  });
  win.on('leave-full-screen', () => {
    win.webContents.executeJavaScript("document.documentElement.classList.remove('is-fullscreen')").catch(() => {});
  });
}

const template = [
  { role: 'appMenu' },
  { role: 'editMenu' },
  { role: 'viewMenu' },
  { role: 'windowMenu' },
];

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
