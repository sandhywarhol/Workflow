/**
 * Phase D3.3a — Canonical JSON Serialization & Authoritative SHA-256 Hashing
 *
 * Security & Integrity Invariants:
 * - Uses Web Crypto SHA-256 (`globalThis.crypto.subtle.digest('SHA-256', ...)`) as the ONLY authoritative digest.
 * - NEVER silently substitutes a 128-bit or non-cryptographic fallback hash; fails closed with `Sha256UnavailableError`.
 * - Canonical JSON serializer orders object keys lexicographically (recursively), normalizes `undefined`,
 *   excludes nondeterministic runtime keys (`generatedAt`, `accessedAt`), and preserves meaningful array order.
 */
import { Sha256UnavailableError } from './types';

const EXCLUDED_RUNTIME_KEYS = new Set(['generatedAt', 'accessedAt']);

export interface Sha256DigestOptions {
  /** Injectable subtle crypto provider for deterministic fail-closed testing */
  subtle?: SubtleCrypto | null;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeValue(item)));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj)
      .filter((k) => !EXCLUDED_RUNTIME_KEYS.has(k) && obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const out: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      out[k] = canonicalizeValue(obj[k]);
    }
    return out;
  }
  return String(value);
}

/** Produces deterministic canonical JSON string with recursive lexicographic key ordering. */
export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/**
 * Computes authoritative lowercase hex SHA-256 digest of a UTF-8 string.
 * Fails closed with `Sha256UnavailableError` if Web Crypto SHA-256 is unavailable.
 */
export async function computeSha256Hex(
  utf8Input: string,
  opts?: Sha256DigestOptions,
): Promise<string> {
  const subtle =
    opts && 'subtle' in opts
      ? opts.subtle
      : typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle
        ? globalThis.crypto.subtle
        : null;

  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Sha256UnavailableError();
  }

  try {
    const bytes = new TextEncoder().encode(utf8Input);
    const hashBuffer = await subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(hashBuffer);
    let hex = '';
    for (let i = 0; i < view.length; i++) {
      hex += view[i].toString(16).padStart(2, '0');
    }
    if (hex.length !== 64) {
      throw new Sha256UnavailableError('SHA-256 digest returned unexpected byte length.');
    }
    return hex;
  } catch (err) {
    if (err instanceof Sha256UnavailableError) throw err;
    throw new Sha256UnavailableError(
      `SHA-256 digest failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Computes authoritative content-based SHA-256 hash over a canonicalized section Fact Pack payload.
 * Order-insensitive arrays should be pre-sorted by stable IDs by the caller; meaningful arrays
 * (e.g., ordered SOP steps, policy statements) preserve their exact order.
 */
export async function computeCanonicalSectionInputHash(
  payload: Record<string, unknown>,
  opts?: Sha256DigestOptions,
): Promise<string> {
  const canonical = canonicalJsonStringify(payload);
  return computeSha256Hex(canonical, opts);
}

/** Computes authoritative SHA-256 content hash for a single normalized Fact Pack record. */
export async function computeRecordContentHash(
  recordPayload: Record<string, unknown>,
  opts?: Sha256DigestOptions,
): Promise<string> {
  const canonical = canonicalJsonStringify(recordPayload);
  return computeSha256Hex(canonical, opts);
}
