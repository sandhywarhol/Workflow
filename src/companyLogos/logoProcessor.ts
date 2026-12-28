/**
 * Company Logo Validation, Sanitization & Normalization Pipeline
 *
 * Pure client-side processing with zero external services or dependencies:
 * - Magic-byte signature verification (rejects spoofed MIME types)
 * - Strict SVG safety inspection (blocks scripts, event handlers, foreignObject, external refs)
 * - Safe SVG rasterization to PNG via <canvas>
 * - Aspect-ratio-preserving downscale to max 512x512 px (never stretches or crops)
 * - SHA-256 integrity hashing
 */

export const MAX_LOGO_RAW_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_LOGO_DIMENSION = 512;

export const ACCEPTED_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
] as const;

export type AcceptedLogoMimeType = (typeof ACCEPTED_LOGO_MIME_TYPES)[number];
export type NormalizedLogoMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

export type DetectedImageFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'unknown';

export type LogoValidationErrorCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FORMAT'
  | 'MIME_SPOOF_DETECTED'
  | 'UNSAFE_SVG'
  | 'CORRUPT_IMAGE'
  | 'NORMALIZATION_FAILED';

export interface LogoValidationSuccess {
  ok: true;
  blob: Blob;
  mimeType: NormalizedLogoMimeType;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
}

export interface LogoValidationFailure {
  ok: false;
  code: LogoValidationErrorCode;
  message: string;
}

export type LogoValidationResult = LogoValidationSuccess | LogoValidationFailure;

/** Computes SHA-256 hex digest using Web Crypto (works in Electron renderer, browsers, and Node 20+). */
export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle.digest is unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuf = await subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Inspects leading magic bytes (or SVG markup) to detect actual file format regardless of file extension or declared MIME. */
export function detectImageSignature(bytes: Uint8Array): DetectedImageFormat {
  if (!bytes || bytes.length < 4) return 'unknown';

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }

  // SVG: UTF-8 text starting (after optional BOM/whitespace/XML decl/comments) with <svg
  const sampleLen = Math.min(bytes.length, 4096);
  let hasNull = false;
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0x00) {
      hasNull = true;
      break;
    }
  }
  if (!hasNull) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, sampleLen));
    const stripped = text
      .replace(/^\uFEFF/, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\?xml[\s\S]*?\?>/gi, '')
      .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
      .trim();
    if (/^<svg[\s>]/i.test(stripped)) {
      return 'svg';
    }
  }

  return 'unknown';
}

/** Validates SVG source text against XSS/script/external-resource vectors. */
export function validateSafeSvgMarkup(svgText: string): { safe: boolean; reason?: string } {
  if (!svgText || !/<svg[\s>]/i.test(svgText)) {
    return { safe: false, reason: 'Missing root <svg> element.' };
  }
  if (/<script[\s>]/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains forbidden <script> tag.' };
  }
  if (/<foreignObject[\s>]/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains forbidden <foreignObject> tag.' };
  }
  if (/\son[a-z]+\s*=/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains forbidden inline event handler attribute.' };
  }
  if (/javascript\s*:/i.test(svgText) || /data\s*:\s*text\/html/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains forbidden javascript: or HTML data URI.' };
  }
  if (/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/)/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains external network reference.' };
  }
  if (/<iframe[\s>]|<object[\s>]|<embed[\s>]/i.test(svgText)) {
    return { safe: false, reason: 'SVG contains forbidden embedded active element.' };
  }
  return { safe: true };
}

/** Maps detected signature to canonical MIME type. */
export function formatToMime(fmt: DetectedImageFormat): AcceptedLogoMimeType | null {
  switch (fmt) {
    case 'png':
      return 'image/png';
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return null;
  }
}

/**
 * Computes scaled dimensions bounded by `maxDim x maxDim` while strictly preserving aspect ratio.
 * Never upscales images smaller than `maxDim`, never stretches, and never crops.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDim: number = MAX_LOGO_DIMENSION,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions');
  }
  if (width <= maxDim && height <= maxDim) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = Math.min(maxDim / width, maxDim / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Validates raw bytes and declared MIME type before image decode/normalization. */
export function validateRawLogoBytes(
  bytes: Uint8Array,
  declaredMime?: string,
): { ok: true; detectedFormat: Exclude<DetectedImageFormat, 'unknown'>; canonicalMime: AcceptedLogoMimeType } | LogoValidationFailure {
  if (!bytes || bytes.length === 0) {
    return { ok: false, code: 'EMPTY_FILE', message: 'Selected file is empty.' };
  }
  if (bytes.length > MAX_LOGO_RAW_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: `Logo file exceeds maximum allowed size of ${Math.round(MAX_LOGO_RAW_BYTES / (1024 * 1024))} MB.`,
    };
  }

  const detected = detectImageSignature(bytes);
  const canonicalMime = formatToMime(detected);
  if (detected === 'unknown' || !canonicalMime) {
    return {
      ok: false,
      code: declaredMime && declaredMime.startsWith('image/') ? 'MIME_SPOOF_DETECTED' : 'UNSUPPORTED_FORMAT',
      message: 'Unsupported or invalid image file. Use PNG, JPEG, WebP, or safe SVG.',
    };
  }

  // Detect spoofed declared MIME (e.g., declaring image/png when bytes are JPEG or vice-versa)
  const normDeclared = (declaredMime || '').trim().toLowerCase();
  if (normDeclared) {
    const allowedAlias =
      normDeclared === canonicalMime ||
      (normDeclared === 'image/jpg' && canonicalMime === 'image/jpeg');
    if (!allowedAlias) {
      return {
        ok: false,
        code: 'MIME_SPOOF_DETECTED',
        message: `File content (${canonicalMime}) does not match declared file type (${normDeclared}).`,
      };
    }
  }

  if (detected === 'svg') {
    const svgText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const svgCheck = validateSafeSvgMarkup(svgText);
    if (!svgCheck.safe) {
      return {
        ok: false,
        code: 'UNSAFE_SVG',
        message: svgCheck.reason || 'Unsafe SVG rejected.',
      };
    }
  }

  return { ok: true, detectedFormat: detected, canonicalMime };
}

/** Optional pluggable decoder/rasterizer for deterministic unit tests in Node environments without DOM canvas. */
export interface LogoRasterizerAdapter {
  decodeAndNormalize(
    bytes: Uint8Array,
    detectedFormat: Exclude<DetectedImageFormat, 'unknown'>,
    maxDim: number,
  ): Promise<{ blob: Blob; mimeType: NormalizedLogoMimeType; width: number; height: number }>;
}

let customRasterizerAdapter: LogoRasterizerAdapter | null = null;

export function setLogoRasterizerAdapterForTesting(adapter: LogoRasterizerAdapter | null): void {
  customRasterizerAdapter = adapter;
}

async function browserDecodeAndNormalize(
  bytes: Uint8Array,
  detectedFormat: Exclude<DetectedImageFormat, 'unknown'>,
  maxDim: number,
): Promise<{ blob: Blob; mimeType: NormalizedLogoMimeType; width: number; height: number }> {
  const srcMime = formatToMime(detectedFormat)!;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const srcBlob = new Blob([copy.buffer], { type: srcMime });
  const tempUrl = URL.createObjectURL(srcBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image failed to decode'));
      el.src = tempUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      throw new Error('Decoded image has zero dimensions');
    }

    const target = computeScaledDimensions(natW, natH, maxDim);
    const needsReencode =
      detectedFormat === 'svg' ||
      target.width !== natW ||
      target.height !== natH;

    if (!needsReencode && (srcMime === 'image/png' || srcMime === 'image/jpeg' || srcMime === 'image/webp')) {
      return {
        blob: srcBlob,
        mimeType: srcMime,
        width: natW,
        height: natH,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, target.width, target.height);

    // SVG is always rasterized to transparent PNG; JPEG stays JPEG; PNG/WebP stay PNG/WebP
    const outMime: NormalizedLogoMimeType =
      detectedFormat === 'jpeg' ? 'image/jpeg' : detectedFormat === 'webp' ? 'image/webp' : 'image/png';
    const quality = outMime === 'image/png' ? undefined : 0.92;

    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob failed'))),
        outMime,
        quality,
      );
    });

    return {
      blob: outBlob,
      mimeType: outMime,
      width: target.width,
      height: target.height,
    };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

/** Full end-to-end validation, decoding, aspect-ratio-safe normalization, and SHA-256 hashing for a File or Blob. */
export async function validateAndNormalizeLogoBlob(
  input: File | Blob,
  declaredMimeOverride?: string,
): Promise<LogoValidationResult> {
  const declaredMime = declaredMimeOverride ?? input.type ?? '';
  let bytes: Uint8Array;
  try {
    const ab = await input.arrayBuffer();
    bytes = new Uint8Array(ab);
  } catch {
    return { ok: false, code: 'CORRUPT_IMAGE', message: 'Unable to read logo file bytes.' };
  }

  const rawCheck = validateRawLogoBytes(bytes, declaredMime);
  if (!rawCheck.ok) return rawCheck;

  try {
    const normalized = customRasterizerAdapter
      ? await customRasterizerAdapter.decodeAndNormalize(bytes, rawCheck.detectedFormat, MAX_LOGO_DIMENSION)
      : await browserDecodeAndNormalize(bytes, rawCheck.detectedFormat, MAX_LOGO_DIMENSION);

    const outBytes = new Uint8Array(await normalized.blob.arrayBuffer());
    if (outBytes.length === 0) {
      return { ok: false, code: 'NORMALIZATION_FAILED', message: 'Normalized logo output is empty.' };
    }
    const sha256 = await computeSha256Hex(outBytes);
    return {
      ok: true,
      blob: normalized.blob,
      mimeType: normalized.mimeType,
      width: normalized.width,
      height: normalized.height,
      byteSize: outBytes.length,
      sha256,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'CORRUPT_IMAGE',
      message: err instanceof Error ? err.message : 'Image could not be decoded.',
    };
  }
}

/** Converts a Blob to a base64 DataURL on demand (used strictly for Backup export, never persisted in state). */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type || 'image/png';
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return `data:${mime};base64,${b64}`;
}

/** Decodes a base64 DataURL back into raw bytes and declared MIME type (used during Restore validation). */
export function dataUrlToBytes(dataUrl: string): { ok: true; bytes: Uint8Array; mimeType: string } | { ok: false; message: string } {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return { ok: false, message: 'Invalid DataURL format.' };
  }
  const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return { ok: false, message: 'Malformed base64 DataURL.' };
  }
  const mimeType = match[1].trim().toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  try {
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(cleanB64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new Uint8Array(Buffer.from(cleanB64, 'base64'));
    }
    return { ok: true, bytes, mimeType };
  } catch {
    return { ok: false, message: 'Failed to decode base64 payload.' };
  }
}
