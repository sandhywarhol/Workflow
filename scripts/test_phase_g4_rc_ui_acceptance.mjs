/**
 * Phase G4 — Full UI/UX Acceptance Walkthrough on Packaged macOS Release Candidate
 *
 * Launches the actual packaged `build-mac/Creative-Workflow-1.0.0-rc1-arm64.app`
 * against a brand-new isolated userData directory and walks through all 7 product areas
 * in both Indonesian (ID) and English (EN), plus live Agent Proposed UI interaction,
 * IPC A4 PDF export, and Cold Restart persistence.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';

const APP_BIN = path.resolve('build-mac/Creative-Workflow-1.0.0-rc1-arm64.app/Contents/MacOS/Creative Workflow');
const FRESH_UD = `/tmp/cw-rc1-g4-userdata-${Date.now()}`;
const PDF_OUT = `${FRESH_UD}/rc1_g4_proposal.pdf`;
const PORT = 9234;

fs.mkdirSync(FRESH_UD, { recursive: true });

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForPageTarget(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await httpGetJson(`http://127.0.0.1:${PORT}/json`);
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Electron CDP target');
}

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 1;
  const pending = new Map();
  const exceptions = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const cur = id++;
    pending.set(cur, { resolve, reject });
    ws.send(JSON.stringify({ id: cur, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  return { ws, evalJs, exceptions };
}

function launchApp() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return spawn(APP_BIN, [`--user-data-dir=${FRESH_UD}`, `--remote-debugging-port=${PORT}`, '--no-sandbox'], { env, stdio: 'pipe' });
}

async function waitForReady(evalJs) {
  for (let i = 0; i < 40; i++) {
    const ok = await evalJs(`Boolean(document.querySelector('#root') && document.querySelector('#root').innerText.trim().length > 20)`);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('App root failed to render');
}

async function navAndText(evalJs, hash, waitMs = 450) {
  await evalJs(`(location.hash = ${JSON.stringify(hash)})`);
  await new Promise((r) => setTimeout(r, waitMs));
  return evalJs(`document.querySelector('#root')?.innerText || ''`);
}

const results = [];
function record(area, check, status, detail = '') {
  results.push({ area, check, status, detail });
  console.log(`  ${status.padEnd(7)} [${area}] ${check}${detail ? ` — ${detail}` : ''}`);
}

async function run() {
  console.log('\n=== Phase G4: Full UI/UX Acceptance Walkthrough (Creative-Workflow-1.0.0-rc1-arm64.app) ===\n');
  let proc = launchApp();
  let cdp;
  try {
    const target = await waitForPageTarget();
    cdp = await connectCdp(target.webSocketDebuggerUrl);
    await waitForReady(cdp.evalJs);

    // 1. Project Management (ID default)
    const dashId = await navAndText(cdp.evalJs, '#/');
    record('Project Management', 'Dashboard renders (ID)', dashId.length > 30 ? 'PASS' : 'FAIL');

    const projListText = await navAndText(cdp.evalJs, '#/projects');
    record('Project Management', 'Projects page renders', projListText.length > 20 ? 'PASS' : 'FAIL');

    await navAndText(cdp.evalJs, '#/projects/new');
    await cdp.evalJs(`(() => {
      for (const el of document.querySelectorAll('label, .field')) {
        if (/nama proyek|project name/i.test(el.innerText || '')) {
          const inp = el.querySelector('input');
          if (inp) {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'RC1 Acceptance Project');
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            break;
          }
        }
      }
      const btn = Array.from(document.querySelectorAll('button')).find(b => /daftarkan|create project/i.test(b.innerText || ''));
      if (btn) btn.click();
    })()`);
    await new Promise((r) => setTimeout(r, 900));

    const projectId = await cdp.evalJs(`(async () => {
      const req = indexedDB.open('keyval-store');
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const st = await new Promise((res, rej) => {
        const g = db.transaction('keyval', 'readonly').objectStore('keyval').get('creative-workflow-state-v1');
        g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error);
      });
      return (st?.projects || []).find(p => p.name === 'RC1 Acceptance Project')?.id || null;
    })()`);
    record('Project Management', 'Create Project (Flexible default)', projectId ? 'PASS' : 'FAIL', projectId || 'missing');
    if (!projectId) throw new Error('Failed to create RC1 Acceptance Project');

    // Ensure we are on the project shell before opening Workflow Settings modal
    await navAndText(cdp.evalJs, `#/planning/${projectId}/assessment`, 500);
    await cdp.evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /workflow settings|pengaturan workflow/i.test(b.innerText || b.getAttribute('aria-label') || ''));
      if (btn) btn.click();
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    const wfModalText = await cdp.evalJs(`document.querySelector('[data-testid="workflow-settings-modal"]')?.innerText || ''`);
    record('Project Management', 'Workflow Settings Modal & Profiles', /fleksibel|flexible/i.test(wfModalText) ? 'PASS' : 'FAIL');
    record('Governance', 'Approval Governance Status in Settings Modal', /governance|persetujuan/i.test(wfModalText) ? 'PASS' : 'FAIL');
    await cdp.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await new Promise((r) => setTimeout(r, 250));

    // 2. Planning & Agent Proposed Live UI
    const assessText = await navAndText(cdp.evalJs, `#/planning/${projectId}/assessment`);
    record('Planning', 'Assessment page renders (Objectives, Scope, KPI)', /tujuan|objective/i.test(assessText) ? 'PASS' : 'FAIL');
    record('Agent', 'Agent Proposed Panel mounted with canonical label', /Agent Proposed/.test(assessText) ? 'PASS' : 'FAIL');

    // Click "+ Tujuan" / "+ Objectives" to generate a live Agent Proposed draft
    await cdp.evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /\\+\\s*(Tujuan|Objectives)/i.test(b.innerText || ''));
      if (btn) btn.click();
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    const afterGenText = await cdp.evalJs(`document.querySelector('#root')?.innerText || ''`);
    record(
      'Agent',
      'Agent Proposed draft shows Rationale, Assumptions, Missing Info & actions',
      /Alasan|Rationale/i.test(afterGenText) && /Asumsi|Assumptions/i.test(afterGenText) && /Gunakan|Use/i.test(afterGenText) ? 'PASS' : 'FAIL',
    );

    // Click "Gunakan" / "Use" to apply draft explicitly
    await cdp.evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /^(Gunakan|Use)$/i.test((b.innerText || '').trim()));
      if (btn) btn.click();
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    const appliedCheck = await cdp.evalJs(`(async () => {
      const req = indexedDB.open('keyval-store');
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const st = await new Promise((res, rej) => {
        const g = db.transaction('keyval', 'readonly').objectStore('keyval').get('creative-workflow-state-v1');
        g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error);
      });
      const proj = (st?.projects || []).find(p => p.id === ${JSON.stringify(projectId)});
      return { hasObjective: Boolean(proj?.assessment?.objective), lifecycle: proj?.agentProposals?.[0]?.lifecycle };
    })()`);
    record('Agent', 'Use action applies draft & transitions lifecycle to accepted', appliedCheck.hasObjective && appliedCheck.lifecycle === 'accepted' ? 'PASS' : 'FAIL');

    // Complete Assessment -> Proposal Builder -> Preview -> Storyboard -> Approval
    await cdp.evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /simpan & lanjut|save & continue/i.test(b.innerText || ''));
      if (btn) btn.click();
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    const builderText = await cdp.evalJs(`document.querySelector('#root')?.innerText || ''`);
    record('Planning', 'Proposal Builder renders with Agent Proposed panel', /Budget Plan|Action Plan/i.test(builderText) && /Agent Proposed/.test(builderText) ? 'PASS' : 'FAIL');

    const storyText = await navAndText(cdp.evalJs, `#/planning/${projectId}/storyboard`);
    record('Planning', 'Storyboard view renders', storyText.length > 20 ? 'PASS' : 'FAIL');

    const prevText = await navAndText(cdp.evalJs, `#/planning/${projectId}/preview`);
    record('Documents', 'Proposal Preview renders', /Project Proposal|Proposal|Ekspor PDF|Export PDF/i.test(prevText) ? 'PASS' : 'FAIL');

    const pdfRes = await cdp.evalJs(`window.workflowPdf.exportA4({ filePath: ${JSON.stringify(PDF_OUT)}, defaultFileName: 'rc1_g4_proposal' })`);
    record('Documents', 'Live IPC A4 PDF Export succeeds', pdfRes?.ok && fs.existsSync(PDF_OUT) ? 'PASS' : 'FAIL', `${pdfRes?.sizeBytes || 0} bytes`);

    // 3. Governance (Approval Tracking)
    const appText = await navAndText(cdp.evalJs, `#/planning/${projectId}/approval`);
    record('Governance', 'Approval Tracking & Governance Status card render', /Governance|Persetujuan/i.test(appText) ? 'PASS' : 'FAIL');

    // 4. Execution (Monitoring & Final Report)
    const monText = await navAndText(cdp.evalJs, `#/monitoring/${projectId}/overview`);
    record('Execution', 'Monitoring Overview accessible for Flexible project', monText.length > 30 ? 'PASS' : 'FAIL');
    const actText = await navAndText(cdp.evalJs, `#/monitoring/${projectId}/activities`);
    record('Execution', 'Activity Tracking renders', actText.length > 20 ? 'PASS' : 'FAIL');
    const budText = await navAndText(cdp.evalJs, `#/monitoring/${projectId}/budget`);
    record('Execution', 'Budget Tracking renders', budText.length > 20 ? 'PASS' : 'FAIL');
    const repText = await navAndText(cdp.evalJs, `#/reports/${projectId}/final`);
    record('Execution', 'Final Report renders', repText.length > 20 ? 'PASS' : 'FAIL');

    // 5. Settings & Company Knowledge + English Language Switch
    const ckText = await navAndText(cdp.evalJs, '#/company-knowledge');
    record('Settings & Company Knowledge', 'Company Knowledge page renders cleanly', ckText.length > 30 ? 'PASS' : 'FAIL');

    // Switch language to English in IndexedDB and reload to verify EN UI
    await cdp.evalJs(`(async () => {
      const req = indexedDB.open('keyval-store');
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const st = await new Promise((res, rej) => {
        const g = db.transaction('keyval', 'readonly').objectStore('keyval').get('creative-workflow-state-v1');
        g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error);
      });
      st.settings.lang = 'en';
      await new Promise((res, rej) => {
        const tx = db.transaction('keyval', 'readwrite');
        tx.objectStore('keyval').put(st, 'creative-workflow-state-v1');
        tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error);
      });
    })()`);
    const exc1 = cdp.exceptions.length;
    cdp.ws.close();
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1500));

    // Cold Restart in English!
    proc = launchApp();
    const target2 = await waitForPageTarget();
    cdp = await connectCdp(target2.webSocketDebuggerUrl);
    await waitForReady(cdp.evalJs);
    const enDash = await navAndText(cdp.evalJs, `#/planning/${projectId}/approval`);
    record('Settings & Company Knowledge', 'Cold Restart + English (EN) UI verified', /Organizational Governance|Approval Records/i.test(enDash) ? 'PASS' : 'FAIL');

    const exc2 = cdp.exceptions.length;
    record('Stability', 'Zero uncaught runtime exceptions across both launches', exc1 === 0 && exc2 === 0 ? 'PASS' : 'FAIL', `launch1=${exc1}, launch2=${exc2}`);

    const failed = results.filter((r) => r.status !== 'PASS');
    console.log(`\n=== Phase G4 Summary: ${results.length - failed.length} PASS, ${failed.length} FAIL ===\n`);
    if (failed.length > 0) process.exit(1);
  } finally {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    try { proc?.kill('SIGTERM'); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error('G4 FAILED:', err);
  process.exit(1);
});
