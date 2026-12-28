import { AiSettings } from '../../types';
import {
  AiErrorCode,
  AiGenerateResult,
  ChatMessage,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_GEMINI_MODEL,
  GeminiErrorMeta,
  GeminiModelInfo,
  GeminiStatusResult,
  getDesktopAiBridge,
} from '../service';

export const SUGGESTED_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
] as const;

export interface ResolvedGeminiConfig {
  apiKey: string;
  model: string;
  deepModel: string;
  baseUrl: string;
}

/**
 * Resolves Gemini configuration from user settings.
 * NEVER hardcodes an API key.
 */
export function resolveGeminiConfig(aiSettings?: Partial<AiSettings>): ResolvedGeminiConfig {
  const model = aiSettings?.geminiModel?.trim() || DEFAULT_GEMINI_MODEL;
  const deepModel = aiSettings?.geminiDeepModel?.trim() || model;
  const baseUrl = (aiSettings?.geminiBaseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '');
  const apiKey = aiSettings?.geminiApiKey?.trim() || '';
  return { apiKey, model, deepModel, baseUrl };
}

export function normalizeGeminiModelName(name: string): string {
  return String(name || '')
    .trim()
    .replace(/^models\//i, '');
}

/**
 * Maps OpenAI-style ChatMessage[] into Gemini's `systemInstruction` + alternating `contents`.
 */
export function buildGeminiRequestBody(params: {
  messages: ChatMessage[];
  format?: 'json';
  numPredict?: number;
  temperature?: number;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];

  for (const m of params.messages || []) {
    const text = String(m.content || '').trim();
    if (!text) continue;
    if (m.role === 'system') {
      systemParts.push(text);
      continue;
    }
    const gRole: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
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

  const maxOut = Math.max(256, Math.min(8192, params.numPredict || 3072));
  const generationConfig: Record<string, unknown> = {
    temperature: params.temperature ?? 0.25,
    maxOutputTokens: maxOut,
    // Cap thinking tokens so Gemini 2.5 thinking models never starve visible output on moderate maxOutputTokens
    thinkingConfig: {
      thinkingBudget: Math.min(1024, Math.floor(maxOut * 0.25)),
    },
  };
  if (params.format === 'json') {
    generationConfig.responseMimeType = 'application/json';
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };
  if (systemParts.length) {
    body.systemInstruction = {
      parts: [{ text: systemParts.join('\n\n') }],
    };
  }
  return body;
}

export const DEFAULT_GEMINI_MAX_RETRIES = 2;
export const DEFAULT_GEMINI_BACKOFF_BASE_MS = 1500;
export const DEFAULT_GEMINI_BACKOFF_MAX_MS = 15000;
export const DEFAULT_GEMINI_JITTER_RATIO = 0.25;
export const MAX_RETRY_AFTER_MS = 60000;

function sanitizeSecretText(text: string | undefined, apiKey?: string): string {
  let out = String(text || '').trim();
  if (apiKey && out.includes(apiKey)) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  return out;
}

export function parseRetryAfterMs(retryAfter?: string, nowMs = Date.now()): number | undefined {
  if (!retryAfter) return undefined;
  const trimmed = String(retryAfter).trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (!Number.isFinite(secs) || secs < 0) return undefined;
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(secs * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = Math.max(0, dateMs - nowMs);
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(delta));
  }
  return undefined;
}

export function computeExponentialBackoffMs(
  retryIndex: number,
  opts?: {
    baseDelayMs?: number;
    maxDelayMs?: number;
    jitterRatio?: number;
    randomFn?: () => number;
  },
): number {
  const baseDelayMs = Math.max(0, opts?.baseDelayMs ?? DEFAULT_GEMINI_BACKOFF_BASE_MS);
  const maxDelayMs = Math.max(baseDelayMs, opts?.maxDelayMs ?? DEFAULT_GEMINI_BACKOFF_MAX_MS);
  const jitterRatio = Math.max(0, Math.min(0.5, opts?.jitterRatio ?? DEFAULT_GEMINI_JITTER_RATIO));
  const rand = typeof opts?.randomFn === 'function' ? opts.randomFn() : Math.random();
  const clampedRand = Math.max(0, Math.min(1, Number.isFinite(rand) ? rand : 0.5));
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, retryIndex)));
  const jitterFactor = 1 + (clampedRand * 2 - 1) * jitterRatio;
  return Math.max(0, Math.min(maxDelayMs, Math.round(exp * jitterFactor)));
}

export interface MappedGeminiHttpError {
  code: AiErrorCode;
  detail?: string;
  httpStatus: number;
  providerErrorStatus?: string;
  providerErrorMessage: string;
  retryAfter?: string;
  retryAfterMs?: number;
  requestId?: string;
}

export function mapGeminiHttpError(
  status: number,
  rawBody?: string,
  headers?: { retryAfter?: string; requestId?: string },
  apiKey?: string,
): MappedGeminiHttpError {
  let msg = '';
  let providerErrorStatus: string | undefined;
  try {
    const parsed = rawBody ? JSON.parse(rawBody) : null;
    msg = sanitizeSecretText(parsed?.error?.message || '', apiKey);
    if (parsed?.error?.status) {
      providerErrorStatus = sanitizeSecretText(String(parsed.error.status), apiKey) || undefined;
    }
  } catch {
    msg = sanitizeSecretText(String(rawBody || '').slice(0, 180), apiKey);
  }
  const retryAfter = headers?.retryAfter?.trim() || undefined;
  const retryAfterMs = parseRetryAfterMs(retryAfter);
  const requestId = headers?.requestId?.trim() || undefined;
  const lower = msg.toLowerCase();
  let code: AiErrorCode = 'GEMINI_API_ERROR';
  if (status === 401 || status === 403 || lower.includes('api key not valid') || lower.includes('api_key_invalid')) {
    code = 'GEMINI_AUTH_ERROR';
  } else if (status === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    code = 'GEMINI_RATE_LIMIT';
  } else if (status === 404 || lower.includes('not found') || lower.includes('not supported for generatecontent')) {
    code = 'GEMINI_MODEL_NOT_FOUND';
  }
  const detail = msg || `HTTP ${status}`;
  return {
    code,
    detail,
    httpStatus: status,
    providerErrorStatus,
    providerErrorMessage: detail,
    retryAfter,
    retryAfterMs,
    requestId,
  };
}

function extractGeminiText(json: unknown): string {
  const candidates = (json as { candidates?: { content?: { parts?: { text?: string }[] } }[] })?.candidates;
  if (!Array.isArray(candidates) || !candidates.length) return '';
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

/**
 * Verifies Gemini API connectivity and lists available Gemini models.
 * NEVER falls back to Ollama.
 */
export async function checkGeminiStatus(aiSettings: AiSettings): Promise<GeminiStatusResult> {
  const cfg = resolveGeminiConfig(aiSettings);
  const bridge = getDesktopAiBridge();

  if (bridge?.checkGeminiStatus) {
    try {
      return await bridge.checkGeminiStatus({
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
      });
    } catch {
      return { ok: false, code: 'GEMINI_NETWORK_ERROR', models: [] };
    }
  }

  if (!cfg.apiKey) {
    return { ok: false, code: 'GEMINI_API_KEY_MISSING', keySource: 'none', models: [] };
  }

  try {
    const r = await fetch(`${cfg.baseUrl}/v1beta/models?pageSize=50`, {
      method: 'GET',
      headers: { 'x-goog-api-key': cfg.apiKey },
    });
    const raw = await r.text();
    if (!r.ok) {
      const mapped = mapGeminiHttpError(r.status, raw);
      return { ok: false, code: mapped.code, detail: mapped.detail, keySource: 'settings', models: [] };
    }
    const j = JSON.parse(raw);
    const models: GeminiModelInfo[] = Array.isArray(j?.models)
      ? j.models
          .filter(
            (m: { name?: string; supportedGenerationMethods?: string[] }) =>
              /gemini/i.test(String(m?.name || '')) &&
              (!Array.isArray(m?.supportedGenerationMethods) ||
                m.supportedGenerationMethods.includes('generateContent')),
          )
          .map((m: { name?: string; displayName?: string }) => ({
            name: normalizeGeminiModelName(String(m.name || '')),
            displayName: m.displayName ? String(m.displayName) : undefined,
          }))
      : [];
    return { ok: true, keySource: 'settings', models };
  } catch (err) {
    return {
      ok: false,
      code: 'GEMINI_NETWORK_ERROR',
      detail: err instanceof Error ? err.message : undefined,
      keySource: 'settings',
      models: [],
    };
  }
}

/**
 * Primary Thinking & Reasoning Engine powered strictly by Gemini.
 *
 * Responsibilities:
 * - Understanding project briefs & user instructions
 * - Project assessment & analysis
 * - Developing creative & marketing strategies
 * - Recommending activities, approaches, proposals, and project plans
 * - Analyzing project performance & KPI results
 * - Contextual project Q&A and multi-step reasoning
 *
 * STRICT INVARIANT: NEVER falls back to Ollama if Gemini is unavailable.
 */
export function isTransientGeminiOverload(
  code?: AiErrorCode,
  detail?: string,
  httpStatus?: number,
  providerErrorStatus?: string,
): boolean {
  if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403 || httpStatus === 404 || httpStatus === 422) {
    return false;
  }
  if (httpStatus === 503) return true;
  if (code !== 'GEMINI_API_ERROR') return false;
  if (String(providerErrorStatus || '').toUpperCase() === 'UNAVAILABLE') return true;
  const d = String(detail || '').toLowerCase();
  return (
    d.includes('503') ||
    d.includes('high demand') ||
    d.includes('overloaded') ||
    d.includes('unavailable') ||
    d.includes('temporarily') ||
    d.includes('try again later')
  );
}

export interface GeminiRetryDecision {
  retryable: boolean;
  reason: 'http_503' | 'http_429' | 'timeout' | 'network' | 'non_retryable';
  retryAfterMs?: number;
}

export function classifyGeminiRetryDecision(res: AiGenerateResult, nowMs = Date.now()): GeminiRetryDecision {
  if (res.ok) return { retryable: false, reason: 'non_retryable' };
  const httpStatus = res.errorMeta?.httpStatus;
  if (
    res.code === 'CANCELLED' ||
    res.code === 'GEMINI_API_KEY_MISSING' ||
    res.code === 'GEMINI_AUTH_ERROR' ||
    res.code === 'GEMINI_MODEL_NOT_FOUND' ||
    httpStatus === 400 ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    httpStatus === 422
  ) {
    return { retryable: false, reason: 'non_retryable' };
  }
  if (httpStatus === 429 || res.code === 'GEMINI_RATE_LIMIT') {
    const retryAfterMs =
      res.errorMeta?.retryAfterMs ?? parseRetryAfterMs(res.errorMeta?.retryAfter, nowMs);
    return { retryable: true, reason: 'http_429', retryAfterMs };
  }
  if (isTransientGeminiOverload(res.code, res.detail, httpStatus, res.errorMeta?.providerErrorStatus)) {
    return { retryable: true, reason: 'http_503' };
  }
  if (res.code === 'TIMEOUT') {
    return { retryable: true, reason: 'timeout' };
  }
  if (res.code === 'GEMINI_NETWORK_ERROR' && httpStatus === undefined) {
    return { retryable: true, reason: 'network' };
  }
  return { retryable: false, reason: 'non_retryable' };
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function reasonWithGemini(params: {
  requestId: string;
  messages: ChatMessage[];
  aiSettings: AiSettings;
  modelOverride?: string;
  format?: 'json';
  stream?: boolean;
  numPredict?: number;
  temperature?: number;
  onChunk?: (partialText: string) => void;
  /** Optional explicit bounded retry schedule in ms (legacy compatibility; max 3 retries). */
  retryDelaysMs?: number[];
  /** Optional bounded max retries (default 2, clamped 0..3). Single retry owner for transport/HTTP errors. */
  maxRetries?: number;
  /** Optional injectable sleep function for deterministic testing. */
  sleepFn?: (ms: number) => Promise<void>;
  /** Optional injectable RNG (0..1) for deterministic jitter testing. */
  randomFn?: () => number;
}): Promise<AiGenerateResult> {
  const cfg = resolveGeminiConfig(params.aiSettings);
  const model = normalizeGeminiModelName(params.modelOverride || cfg.model || DEFAULT_GEMINI_MODEL);
  const bridge = getDesktopAiBridge();
  const explicitDelays = Array.isArray(params.retryDelaysMs) ? params.retryDelaysMs.slice(0, 3) : undefined;
  const maxRetries =
    explicitDelays !== undefined
      ? explicitDelays.length
      : Math.max(0, Math.min(3, params.maxRetries ?? DEFAULT_GEMINI_MAX_RETRIES));
  const maxAttempts = 1 + maxRetries;
  const wait = params.sleepFn ?? sleepMs;
  const tOverallStart = Date.now();

  const invokeOnce = async (attemptIdx: number): Promise<AiGenerateResult> => {
    const attemptReqId = attemptIdx === 0 ? params.requestId : `${params.requestId}-r${attemptIdx}`;
    const tAttemptStart = Date.now();
    if (bridge?.geminiChat) {
      const off =
        bridge.onChunk && params.onChunk && params.stream
          ? bridge.onChunk((data) => {
              if (data.requestId === attemptReqId) params.onChunk?.(data.text);
            })
          : undefined;
      try {
        const res = await bridge.geminiChat({
          requestId: attemptReqId,
          apiKey: cfg.apiKey,
          baseUrl: cfg.baseUrl,
          model,
          messages: params.messages,
          format: params.format,
          stream: Boolean(params.stream),
          numPredict: params.numPredict,
          temperature: params.temperature ?? 0.25,
        });
        const safeDetail = res.detail ? sanitizeSecretText(res.detail, cfg.apiKey) : undefined;
        const rawMeta = res.errorMeta;
        const retryAfterMs =
          rawMeta?.retryAfterMs ?? parseRetryAfterMs(rawMeta?.retryAfter);
        const normalizedMeta: GeminiErrorMeta | undefined = res.ok
          ? undefined
          : {
              httpStatus: rawMeta?.httpStatus,
              providerErrorStatus: rawMeta?.providerErrorStatus
                ? sanitizeSecretText(rawMeta.providerErrorStatus, cfg.apiKey)
                : undefined,
              providerErrorMessage: sanitizeSecretText(
                rawMeta?.providerErrorMessage || safeDetail || res.code || 'Gemini error',
                cfg.apiKey,
              ),
              retryAfter: rawMeta?.retryAfter,
              retryAfterMs,
              requestId: rawMeta?.requestId,
              attempt: attemptIdx + 1,
              totalRetries: attemptIdx,
              durationMs: rawMeta?.durationMs ?? Math.max(0, Date.now() - tAttemptStart),
              model: res.model || model,
            };
        return {
          ...res,
          provider: 'gemini',
          model: res.model || model,
          detail: safeDetail,
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          errorMeta: normalizedMeta,
        };
      } catch (err) {
        const safeErr = sanitizeSecretText(err instanceof Error ? err.message : 'Network error', cfg.apiKey);
        return {
          ok: false,
          provider: 'gemini',
          model,
          code: 'GEMINI_NETWORK_ERROR',
          detail: safeErr,
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          errorMeta: {
            providerErrorMessage: safeErr,
            attempt: attemptIdx + 1,
            totalRetries: attemptIdx,
            durationMs: Math.max(0, Date.now() - tAttemptStart),
            model,
          },
        };
      } finally {
        off?.();
      }
    }

    // Non-Electron runtime (browser dev preview / automated test harness)
    if (!cfg.apiKey) {
      return {
        ok: false,
        provider: 'gemini',
        model,
        code: 'GEMINI_API_KEY_MISSING',
        attempt: attemptIdx + 1,
        totalRetries: attemptIdx,
        errorMeta: {
          providerErrorMessage: 'GEMINI_API_KEY_MISSING',
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          durationMs: 0,
          model,
        },
      };
    }

    const t0 = Date.now();
    try {
      const body = buildGeminiRequestBody({
        messages: params.messages,
        format: params.format,
        numPredict: params.numPredict,
        temperature: params.temperature,
      });
      const url = `${cfg.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.apiKey,
        },
        body: JSON.stringify(body),
      });
      const raw = await r.text();
      const totalMs = Date.now() - t0;
      if (!r.ok) {
        const mapped = mapGeminiHttpError(
          r.status,
          raw,
          {
            retryAfter: r.headers?.get?.('retry-after') || undefined,
            requestId: r.headers?.get?.('x-goog-request-id') || undefined,
          },
          cfg.apiKey,
        );
        return {
          ok: false,
          provider: 'gemini',
          model,
          code: mapped.code,
          detail: mapped.detail,
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          errorMeta: {
            httpStatus: mapped.httpStatus,
            providerErrorStatus: mapped.providerErrorStatus,
            providerErrorMessage: mapped.providerErrorMessage,
            retryAfter: mapped.retryAfter,
            retryAfterMs: mapped.retryAfterMs,
            requestId: mapped.requestId,
            attempt: attemptIdx + 1,
            totalRetries: attemptIdx,
            durationMs: totalMs,
            model,
          },
        };
      }
      const j = JSON.parse(raw);
      const text = extractGeminiText(j);
      if (!text) {
        return {
          ok: false,
          provider: 'gemini',
          model,
          code: 'GEMINI_API_ERROR',
          detail: 'Empty Gemini response',
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          errorMeta: {
            httpStatus: r.status,
            providerErrorMessage: 'Empty Gemini response',
            requestId: r.headers?.get?.('x-goog-request-id') || undefined,
            attempt: attemptIdx + 1,
            totalRetries: attemptIdx,
            durationMs: totalMs,
            model,
          },
        };
      }
      const usage = j?.usageMetadata;
      const tokens = Number(usage?.candidatesTokenCount || 0);
      return {
        ok: true,
        provider: 'gemini',
        model,
        text,
        attempt: attemptIdx + 1,
        totalRetries: attemptIdx,
        metrics: {
          loadMs: 0,
          ttftMs: totalMs,
          promptMs: 0,
          genMs: totalMs,
          totalMs,
          tokens,
        },
      };
    } catch (err) {
      const totalMs = Date.now() - t0;
      const errName = err instanceof Error ? err.name : '';
      const errMsg = sanitizeSecretText(err instanceof Error ? err.message : 'Network error', cfg.apiKey);
      const isTimeout =
        errName === 'TimeoutError' ||
        errName === 'AbortError' ||
        /timeout|timed out/i.test(errMsg);
      return {
        ok: false,
        provider: 'gemini',
        model,
        code: isTimeout ? 'TIMEOUT' : 'GEMINI_NETWORK_ERROR',
        detail: errMsg,
        attempt: attemptIdx + 1,
        totalRetries: attemptIdx,
        errorMeta: {
          providerErrorMessage: errMsg,
          attempt: attemptIdx + 1,
          totalRetries: attemptIdx,
          durationMs: totalMs,
          model,
        },
      };
    }
  };

  let lastRes: AiGenerateResult = { ok: false, provider: 'gemini', model, code: 'GEMINI_API_ERROR' };
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    lastRes = await invokeOnce(attempt);
    if (lastRes.ok) {
      return {
        ...lastRes,
        attempt: attempt + 1,
        totalRetries: attempt,
      };
    }
    const decision = classifyGeminiRetryDecision(lastRes);
    if (!decision.retryable || attempt >= maxAttempts - 1) {
      const totalDurationMs = Math.max(lastRes.errorMeta?.durationMs ?? 0, Date.now() - tOverallStart);
      return {
        ...lastRes,
        attempt: attempt + 1,
        totalRetries: attempt,
        errorMeta: {
          ...(lastRes.errorMeta || { model, attempt: attempt + 1, totalRetries: attempt, durationMs: totalDurationMs }),
          attempt: attempt + 1,
          totalRetries: attempt,
          durationMs: totalDurationMs,
          model: lastRes.model || model,
        },
      };
    }
    const delayMs =
      decision.reason === 'http_429' && decision.retryAfterMs !== undefined
        ? decision.retryAfterMs
        : explicitDelays !== undefined
          ? explicitDelays[attempt] ?? DEFAULT_GEMINI_BACKOFF_BASE_MS
          : computeExponentialBackoffMs(attempt, { randomFn: params.randomFn });
    await wait(delayMs);
  }
  return lastRes;
}

export const GeminiReasoningService = {
  provider: 'gemini' as const,
  resolveConfig: resolveGeminiConfig,
  checkStatus: checkGeminiStatus,
  reason: reasonWithGemini,
  buildRequestBody: buildGeminiRequestBody,
  mapHttpError: mapGeminiHttpError,
};
