import { AiSettings, Lang } from '../types';

export type AiProviderKind = 'gemini';

export type AiErrorCode =
  | 'GEMINI_API_KEY_MISSING'
  | 'GEMINI_AUTH_ERROR'
  | 'GEMINI_RATE_LIMIT'
  | 'GEMINI_MODEL_NOT_FOUND'
  | 'GEMINI_NETWORK_ERROR'
  | 'GEMINI_API_ERROR'
  | 'CONNECTION_ERROR'
  | 'TIMEOUT'
  | 'GENERATION_ERROR'
  | 'CANCELLED';

export interface GeminiModelInfo {
  name: string;
  displayName?: string;
}

export interface GeminiStatusResult {
  ok: boolean;
  code?: AiErrorCode;
  detail?: string;
  keySource?: 'settings' | 'env' | 'none';
  models: GeminiModelInfo[];
}

export interface LlmCallMetrics {
  loadMs: number;
  ttftMs: number;
  promptMs: number;
  genMs: number;
  totalMs: number;
  tokens: number;
}

export interface GeminiErrorMeta {
  httpStatus?: number;
  providerErrorStatus?: string;
  providerErrorMessage?: string;
  retryAfter?: string;
  retryAfterMs?: number;
  requestId?: string;
  attempt: number;
  totalRetries: number;
  durationMs: number;
  model: string;
}

export interface AiGenerateResult {
  ok: boolean;
  provider?: AiProviderKind;
  model?: string;
  text?: string;
  code?: AiErrorCode;
  detail?: string;
  metrics?: LlmCallMetrics;
  attempt?: number;
  totalRetries?: number;
  errorMeta?: GeminiErrorMeta;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  geminiDeepModel: '',
  geminiBaseUrl: DEFAULT_GEMINI_BASE_URL,
  thinkingMode: 'auto',
  ragTopK: 4,
  ragMaxChunkChars: 1400,
  ragMaxTotalChars: 9600,
  writingLang: 'auto',
  tone: 'Professional & Business',
  autonomousDrafting: true,
  contextRetrieval: true,
  autoSaveDraft: true,
  clarificationMode: 'after_draft',
  maxRetries: 2,
  contextLength: 5120,
};

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface DesktopAiBridge {
  /* ---- Gemini (Sole AI Engine for Reasoning, Strategy & Writing) ---- */
  checkGeminiStatus?: (payload: {
    apiKey?: string;
    baseUrl?: string;
  }) => Promise<GeminiStatusResult>;
  geminiChat?: (payload: {
    requestId: string;
    apiKey?: string;
    baseUrl?: string;
    model: string;
    messages: ChatMessage[];
    format?: 'json';
    stream?: boolean;
    numPredict?: number;
    temperature?: number;
  }) => Promise<AiGenerateResult>;
  /* ---- Controls ---- */
  cancel: (requestId: string) => Promise<{ ok: boolean }>;
  onChunk?: (cb: (data: { requestId: string; text: string }) => void) => () => void;
}

export function getDesktopAiBridge(): DesktopAiBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { workflowAI?: DesktopAiBridge }).workflowAI;
}

export function resolveAiSettings(ai?: Partial<AiSettings>): AiSettings {
  return {
    provider: 'gemini',
    geminiApiKey: ai?.geminiApiKey?.trim() || '',
    geminiModel: ai?.geminiModel?.trim() || DEFAULT_GEMINI_MODEL,
    geminiDeepModel: ai?.geminiDeepModel?.trim() || '',
    geminiBaseUrl: ai?.geminiBaseUrl?.trim() || DEFAULT_GEMINI_BASE_URL,
    thinkingMode: ai?.thinkingMode || DEFAULT_AI_SETTINGS.thinkingMode,
    ragTopK: ai?.ragTopK ?? DEFAULT_AI_SETTINGS.ragTopK,
    ragMaxChunkChars: ai?.ragMaxChunkChars ?? DEFAULT_AI_SETTINGS.ragMaxChunkChars,
    ragMaxTotalChars: ai?.ragMaxTotalChars ?? DEFAULT_AI_SETTINGS.ragMaxTotalChars,
    writingLang: ai?.writingLang || DEFAULT_AI_SETTINGS.writingLang,
    tone: ai?.tone?.trim() || DEFAULT_AI_SETTINGS.tone,
    autonomousDrafting: ai?.autonomousDrafting ?? DEFAULT_AI_SETTINGS.autonomousDrafting,
    contextRetrieval: ai?.contextRetrieval ?? DEFAULT_AI_SETTINGS.contextRetrieval,
    autoSaveDraft: ai?.autoSaveDraft ?? DEFAULT_AI_SETTINGS.autoSaveDraft,
    clarificationMode: ai?.clarificationMode || DEFAULT_AI_SETTINGS.clarificationMode,
    maxRetries: ai?.maxRetries ?? DEFAULT_AI_SETTINGS.maxRetries,
    contextLength: ai?.contextLength ?? DEFAULT_AI_SETTINGS.contextLength,
  };
}

export function resolveWritingLang(ai: AiSettings, appLang: Lang): Lang {
  if (ai.writingLang === 'id' || ai.writingLang === 'en') return ai.writingLang;
  return appLang;
}

export function aiErrorMessage(code: AiErrorCode | undefined, lang: Lang, detail?: string): string {
  const suffix = detail ? ` (${detail})` : '';
  if (lang === 'id') {
    switch (code) {
      case 'GEMINI_API_KEY_MISSING':
        return 'API key Gemini belum dikonfigurasi. Buka Pengaturan AI untuk memasukkan API key Gemini (atau atur variabel lingkungan GEMINI_API_KEY).';
      case 'GEMINI_AUTH_ERROR':
        return `Autentikasi Gemini API ditolak (API key tidak valid atau tidak memiliki izin). Periksa kembali API key Anda di Pengaturan AI.${suffix}`;
      case 'GEMINI_RATE_LIMIT':
        return `Kuota atau batas kecepatan (rate limit) Gemini API tercapai. Tunggu beberapa saat lalu coba lagi.${suffix}`;
      case 'GEMINI_MODEL_NOT_FOUND':
        return `Model Gemini yang dipilih tidak ditemukan atau tidak tersedia untuk API key Anda. Pilih model Gemini lain di Pengaturan AI.${suffix}`;
      case 'GEMINI_NETWORK_ERROR':
      case 'CONNECTION_ERROR':
        return `Tidak dapat terhubung ke Gemini API. Periksa koneksi internet Anda lalu coba lagi.${suffix}`;
      case 'GEMINI_API_ERROR':
        return `Gemini API gagal memproses permintaan.${suffix} Silakan coba lagi.`;
      case 'TIMEOUT':
        return 'Waktu tunggu Gemini API habis. Silakan coba lagi atau ringkas permintaan Anda.';
      case 'CANCELLED':
        return 'Permintaan AI dibatalkan.';
      default:
        return `Gemini gagal menyusun respons yang lengkap.${suffix} Silakan coba lagi.`;
    }
  }
  switch (code) {
    case 'GEMINI_API_KEY_MISSING':
      return 'Gemini API key is not configured. Open AI Settings to add your Gemini API key (or set the GEMINI_API_KEY environment variable).';
    case 'GEMINI_AUTH_ERROR':
      return `Gemini API authentication failed (invalid key or insufficient permissions). Please verify your API key in AI Settings.${suffix}`;
    case 'GEMINI_RATE_LIMIT':
      return `Gemini API rate limit or quota reached. Please wait briefly and try again.${suffix}`;
    case 'GEMINI_MODEL_NOT_FOUND':
      return `The selected Gemini model was not found or is unavailable for your API key. Select another Gemini model in AI Settings.${suffix}`;
    case 'GEMINI_NETWORK_ERROR':
    case 'CONNECTION_ERROR':
      return `Unable to reach the Gemini API. Please check your internet connection and retry.${suffix}`;
    case 'GEMINI_API_ERROR':
      return `Gemini API failed to complete the request.${suffix} Please try again.`;
    case 'TIMEOUT':
      return 'Gemini API request timed out. Please retry or shorten the input.';
    case 'CANCELLED':
      return 'AI request was cancelled.';
    default:
      return `Gemini failed to produce a complete response.${suffix} Please try again.`;
  }
}

export async function cancelAiGeneration(requestId: string): Promise<void> {
  const bridge = getDesktopAiBridge();
  if (bridge) {
    try {
      await bridge.cancel(requestId);
    } catch {
      // ignore
    }
  }
}
