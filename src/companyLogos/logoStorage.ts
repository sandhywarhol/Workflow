/**
 * Company Logos Dedicated IndexedDB Store (`creative-workflow-company-logos-v1`)
 *
 * Stores normalized binary Blobs keyed strictly by stable `companyId`.
 * Never stores temporary `blob:` object URLs or permanent base64 strings.
 *
 * Implements transactional write ordering:
 *   validate -> save Blob -> read-back verify -> commit Company metadata -> rollback Blob on failure.
 * Implements safe removal, orphan cleanup, integrity repair, and validated Backup/Restore bridging.
 */
import { get, set } from 'idb-keyval';
import type { Company, CompanyLogoMeta } from '../types';
import {
  blobToDataUrl,
  computeSha256Hex,
  dataUrlToBytes,
  validateAndNormalizeLogoBlob,
  validateRawLogoBytes,
  type LogoValidationResult,
  type NormalizedLogoMimeType,
} from './logoProcessor';

export const COMPANY_LOGOS_STORAGE_KEY = 'creative-workflow-company-logos-v1';

export interface CompanyLogoBlobRecord {
  companyId: string;
  blob: Blob;
  mimeType: NormalizedLogoMimeType;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  updatedAt: string;
}

export type CompanyLogoStoreMap = Record<string, CompanyLogoBlobRecord>;

export interface CompanyLogoBackupEntry {
  companyId: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  updatedAt: string;
}

export type CompanyLogosBackupEnvelope = Record<string, CompanyLogoBackupEntry>;

export interface LogoKeyValAdapter {
  get(key: string): Promise<CompanyLogoStoreMap | undefined>;
  set(key: string, value: CompanyLogoStoreMap): Promise<void>;
}

const defaultAdapter: LogoKeyValAdapter = {
  get: (key) => get<CompanyLogoStoreMap>(key),
  set: (key, value) => set(key, value),
};

let activeAdapter: LogoKeyValAdapter = defaultAdapter;

/** Allows deterministic unit tests to run against an isolated in-memory or fault-injecting store. */
export function setLogoStoreAdapterForTesting(adapter: LogoKeyValAdapter | null): void {
  activeAdapter = adapter || defaultAdapter;
}

export async function loadCompanyLogoStore(): Promise<CompanyLogoStoreMap> {
  const raw = await activeAdapter.get(COMPANY_LOGOS_STORAGE_KEY);
  if (!raw || typeof raw !== 'object') return {};
  return { ...raw };
}

type LogoChangeListener = (companyId: string | '*') => void;
const logoChangeListeners = new Set<LogoChangeListener>();

/** Subscribes to completed Blob store mutations (upload, replace, remove, restore, purge). */
export function subscribeCompanyLogoChanges(listener: LogoChangeListener): () => void {
  logoChangeListeners.add(listener);
  return () => {
    logoChangeListeners.delete(listener);
  };
}

export function notifyCompanyLogoChanged(companyId: string | '*'): void {
  for (const fn of logoChangeListeners) {
    try {
      fn(companyId);
    } catch {
      // ignore listener errors
    }
  }
}

async function saveCompanyLogoStore(map: CompanyLogoStoreMap): Promise<void> {
  await activeAdapter.set(COMPANY_LOGOS_STORAGE_KEY, map);
}

/** Loads a single company's Blob record strictly scoped by `companyId`. */
export async function loadCompanyLogoRecord(companyId: string): Promise<CompanyLogoBlobRecord | null> {
  const cid = (companyId || '').trim();
  if (!cid) return null;
  const map = await loadCompanyLogoStore();
  const rec = map[cid];
  if (!rec || rec.companyId !== cid || !(rec.blob instanceof Blob)) return null;
  return rec;
}

/** On-demand DataURL helper for PDF & PPTX exports (never persisted to state). */
export async function getCompanyLogoDataUrlWithMeta(
  companyId?: string,
): Promise<{ dataUrl: string; mimeType: NormalizedLogoMimeType; width: number; height: number } | null> {
  const cid = (companyId || '').trim();
  if (!cid) return null;
  const rec = await loadCompanyLogoRecord(cid);
  if (!rec) return null;
  try {
    const dataUrl = await blobToDataUrl(rec.blob);
    return {
      dataUrl,
      mimeType: rec.mimeType,
      width: rec.width,
      height: rec.height,
    };
  } catch {
    return null;
  }
}

/** Reads back a stored Blob and verifies its byte size and SHA-256 checksum. */
export async function verifyStoredLogoRecord(
  companyId: string,
  expectedSha256: string,
  expectedByteSize: number,
): Promise<{ ok: true; record: CompanyLogoBlobRecord } | { ok: false; message: string }> {
  const rec = await loadCompanyLogoRecord(companyId);
  if (!rec) {
    return { ok: false, message: 'Logo Blob could not be read back from IndexedDB.' };
  }
  const bytes = new Uint8Array(await rec.blob.arrayBuffer());
  if (bytes.length !== expectedByteSize) {
    return { ok: false, message: `Stored Blob size mismatch (${bytes.length} !== ${expectedByteSize}).` };
  }
  const actualSha = await computeSha256Hex(bytes);
  if (actualSha !== expectedSha256) {
    return { ok: false, message: 'Stored Blob SHA-256 verification failed.' };
  }
  return { ok: true, record: rec };
}

/**
 * Safe transactional logo upload/replacement:
 * 1. Validate & normalize image.
 * 2. Snapshot previous valid logo record (never delete prior valid logo until replacement succeeds).
 * 3. Persist new Blob record.
 * 4. Read back and verify Blob integrity (size + SHA-256).
 * 5. Commit Company.logo metadata via `commitMetadata(meta)`.
 * 6. On any failure after Blob write, restore previous Blob (or remove new Blob if none existed).
 */
export async function saveCompanyLogoTransaction(params: {
  companyId: string;
  file: File | Blob;
  commitMetadata: (meta: CompanyLogoMeta) => void | Promise<void>;
}): Promise<{ ok: true; meta: CompanyLogoMeta } | { ok: false; code: string; message: string }> {
  const cid = (params.companyId || '').trim();
  if (!cid) {
    return { ok: false, code: 'INVALID_COMPANY', message: 'Active company ID is required.' };
  }

  // 1. Validate & normalize
  const validated: LogoValidationResult = await validateAndNormalizeLogoBlob(params.file);
  if (!validated.ok) {
    return { ok: false, code: validated.code, message: validated.message };
  }

  // 2. Snapshot existing store & previous valid logo for rollback safety
  let existingMap: CompanyLogoStoreMap;
  try {
    existingMap = await loadCompanyLogoStore();
  } catch (err) {
    return {
      ok: false,
      code: 'STORAGE_READ_FAILED',
      message: err instanceof Error ? err.message : 'Failed to read logo store.',
    };
  }
  const previousRecord = existingMap[cid] || null;

  const updatedAt = new Date().toISOString();
  const nextRecord: CompanyLogoBlobRecord = {
    companyId: cid,
    blob: validated.blob,
    mimeType: validated.mimeType,
    width: validated.width,
    height: validated.height,
    byteSize: validated.byteSize,
    sha256: validated.sha256,
    updatedAt,
  };

  // 3. Save new Blob
  try {
    await saveCompanyLogoStore({ ...existingMap, [cid]: nextRecord });
  } catch (err) {
    return {
      ok: false,
      code: 'BLOB_WRITE_FAILED',
      message: err instanceof Error ? err.message : 'Failed to persist logo Blob.',
    };
  }

  const rollbackBlob = async () => {
    try {
      const current = await loadCompanyLogoStore();
      if (previousRecord) {
        current[cid] = previousRecord;
      } else {
        delete current[cid];
      }
      await saveCompanyLogoStore(current);
    } catch {
      // Best-effort rollback; repairCompanyLogoIntegrity can reconcile if storage is offline
    }
  };

  // 4. Read back and verify Blob
  const verified = await verifyStoredLogoRecord(cid, validated.sha256, validated.byteSize);
  if (!verified.ok) {
    await rollbackBlob();
    return { ok: false, code: 'BLOB_VERIFY_FAILED', message: verified.message };
  }

  // 5. Commit Company metadata
  const meta: CompanyLogoMeta = {
    hasLogo: true,
    assetKey: cid,
    mimeType: validated.mimeType,
    width: validated.width,
    height: validated.height,
    byteSize: validated.byteSize,
    sha256: validated.sha256,
    updatedAt,
  };

  try {
    await params.commitMetadata(meta);
  } catch (err) {
    await rollbackBlob();
    return {
      ok: false,
      code: 'METADATA_COMMIT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to persist company logo metadata.',
    };
  }

  notifyCompanyLogoChanged(cid);
  return { ok: true, meta };
}

/**
 * Safe transactional logo removal:
 * 1. Clear Company metadata first via `clearMetadata()`.
 * 2. Delete associated Blob from IndexedDB.
 * 3. If Blob deletion fails, restore previous metadata via `restoreMetadata()` so state stays consistent.
 */
export async function removeCompanyLogoTransaction(params: {
  companyId: string;
  previousMeta?: CompanyLogoMeta;
  clearMetadata: () => void | Promise<void>;
  restoreMetadata: (meta: CompanyLogoMeta | undefined) => void | Promise<void>;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const cid = (params.companyId || '').trim();
  if (!cid) return { ok: false, message: 'Company ID is required.' };

  try {
    await params.clearMetadata();
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to clear company logo metadata.' };
  }

  try {
    const map = await loadCompanyLogoStore();
    if (cid in map) {
      delete map[cid];
      await saveCompanyLogoStore(map);
    }
    notifyCompanyLogoChanged(cid);
    return { ok: true };
  } catch (err) {
    try {
      await params.restoreMetadata(params.previousMeta);
    } catch {
      // Best-effort rollback
    }
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to delete logo Blob.' };
  }
}

/** Removes a single company's logo Blob (used during cascade company deletion). */
export async function purgeCompanyLogo(companyId: string): Promise<{ removedCount: number }> {
  const cid = (companyId || '').trim();
  if (!cid) return { removedCount: 0 };
  const map = await loadCompanyLogoStore();
  if (!(cid in map)) return { removedCount: 0 };
  delete map[cid];
  await saveCompanyLogoStore(map);
  notifyCompanyLogoChanged(cid);
  return { removedCount: 1 };
}

/** Removes orphaned logo Blobs whose companyId is not in `validCompanyIds`. Never deletes valid company logos. */
export async function purgeOrphanCompanyLogos(validCompanyIds: string[]): Promise<{ removedCount: number }> {
  const valid = new Set(validCompanyIds.map((x) => x.trim()).filter(Boolean));
  const map = await loadCompanyLogoStore();
  let removedCount = 0;
  const next: CompanyLogoStoreMap = {};
  for (const [cid, rec] of Object.entries(map)) {
    if (valid.has(cid) && rec && rec.companyId === cid) {
      next[cid] = rec;
    } else {
      removedCount++;
    }
  }
  if (removedCount > 0) {
    await saveCompanyLogoStore(next);
  }
  return { removedCount };
}

/**
 * Integrity repair path:
 * - Removes orphaned Blobs that have no matching company.
 * - Identifies companies with `company.logo` metadata whose Blob is missing or corrupt.
 */
export async function repairCompanyLogoIntegrity(
  companies: Company[],
  clearDanglingMeta: (companyIds: string[]) => void | Promise<void>,
): Promise<{ orphanedBlobsRemoved: number; danglingMetaCleared: string[] }> {
  const validIds = companies.map((c) => c.id);
  const { removedCount: orphanedBlobsRemoved } = await purgeOrphanCompanyLogos(validIds);
  const map = await loadCompanyLogoStore();

  const danglingMetaCleared: string[] = [];
  for (const c of companies) {
    if (!c.logo?.hasLogo) continue;
    const rec = map[c.id];
    if (!rec || !(rec.blob instanceof Blob)) {
      danglingMetaCleared.push(c.id);
      continue;
    }
    const bytes = new Uint8Array(await rec.blob.arrayBuffer());
    const sha = await computeSha256Hex(bytes);
    if (sha !== c.logo.sha256 || bytes.length !== c.logo.byteSize) {
      danglingMetaCleared.push(c.id);
    }
  }

  if (danglingMetaCleared.length > 0) {
    await clearDanglingMeta(danglingMetaCleared);
  }

  return { orphanedBlobsRemoved, danglingMetaCleared };
}

/** Encodes all stored company logos as an optional Backup JSON envelope on demand. */
export async function exportCompanyLogosForBackup(
  validCompanyIds: string[],
): Promise<CompanyLogosBackupEnvelope> {
  const valid = new Set(validCompanyIds);
  const map = await loadCompanyLogoStore();
  const envelope: CompanyLogosBackupEnvelope = {};
  for (const [cid, rec] of Object.entries(map)) {
    if (!valid.has(cid) || !(rec.blob instanceof Blob)) continue;
    const dataUrl = await blobToDataUrl(rec.blob);
    envelope[cid] = {
      companyId: cid,
      dataUrl,
      mimeType: rec.mimeType,
      width: rec.width,
      height: rec.height,
      byteSize: rec.byteSize,
      sha256: rec.sha256,
      updatedAt: rec.updatedAt,
    };
  }
  return envelope;
}

export interface PreparedBackupLogoRestore {
  ok: true;
  records: CompanyLogoStoreMap;
  metaByCompanyId: Record<string, CompanyLogoMeta>;
}

export interface BackupLogoRestoreFailure {
  ok: false;
  errors: string[];
}

/**
 * Validates every entry in a backup's optional `companyLogos` envelope BEFORE touching live data.
 * - Accepts legacy backups where `companyLogos` is undefined (returns empty records).
 * - Verifies companyId belongs to `restoredCompanies`.
 * - Validates base64 DataURL, magic bytes, file size, and SHA-256 integrity.
 */
export async function validateBackupLogosForRestore(
  envelope: unknown,
  restoredCompanies: Company[],
): Promise<PreparedBackupLogoRestore | BackupLogoRestoreFailure> {
  if (envelope === undefined || envelope === null) {
    return { ok: true, records: {}, metaByCompanyId: {} };
  }
  if (typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, errors: ['Backup companyLogos field is not a valid object.'] };
  }

  const validIds = new Set(restoredCompanies.map((c) => c.id));
  const records: CompanyLogoStoreMap = {};
  const metaByCompanyId: Record<string, CompanyLogoMeta> = {};
  const errors: string[] = [];

  for (const [key, rawEntry] of Object.entries(envelope as Record<string, unknown>)) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      errors.push(`Invalid logo entry for key "${key}".`);
      continue;
    }
    const entry = rawEntry as Partial<CompanyLogoBackupEntry>;
    const cid = typeof entry.companyId === 'string' ? entry.companyId.trim() : '';
    if (!cid || cid !== key || !validIds.has(cid)) {
      errors.push(`Logo entry "${key}" does not match a valid company ID in the backup.`);
      continue;
    }
    if (typeof entry.dataUrl !== 'string') {
      errors.push(`Logo entry for company "${cid}" is missing image data.`);
      continue;
    }

    const decoded = dataUrlToBytes(entry.dataUrl);
    if (!decoded.ok) {
      errors.push(`Logo entry for company "${cid}": ${decoded.message}`);
      continue;
    }

    const rawCheck = validateRawLogoBytes(decoded.bytes, decoded.mimeType);
    if (!rawCheck.ok) {
      errors.push(`Logo entry for company "${cid}": ${rawCheck.message}`);
      continue;
    }
    if (rawCheck.canonicalMime === 'image/svg+xml') {
      errors.push(`Logo entry for company "${cid}": Raw SVG is not permitted in normalized logo backup.`);
      continue;
    }

    const actualSha = await computeSha256Hex(decoded.bytes);
    if (entry.sha256 && entry.sha256 !== actualSha) {
      errors.push(`Logo entry for company "${cid}": SHA-256 checksum mismatch.`);
      continue;
    }

    const width = Number(entry.width);
    const height = Number(entry.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > 512 || height > 512) {
      errors.push(`Logo entry for company "${cid}": Invalid logo dimensions (${width}x${height}).`);
      continue;
    }

    const copy = new Uint8Array(decoded.bytes.byteLength);
    copy.set(decoded.bytes);
    const blob = new Blob([copy.buffer], { type: rawCheck.canonicalMime });
    const updatedAt = typeof entry.updatedAt === 'string' && entry.updatedAt ? entry.updatedAt : new Date().toISOString();

    records[cid] = {
      companyId: cid,
      blob,
      mimeType: rawCheck.canonicalMime,
      width: Math.round(width),
      height: Math.round(height),
      byteSize: decoded.bytes.length,
      sha256: actualSha,
      updatedAt,
    };

    metaByCompanyId[cid] = {
      hasLogo: true,
      assetKey: cid,
      mimeType: rawCheck.canonicalMime,
      width: Math.round(width),
      height: Math.round(height),
      byteSize: decoded.bytes.length,
      sha256: actualSha,
      updatedAt,
    };
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, records, metaByCompanyId };
}

/** Atomically replaces the logo store with previously validated backup records, rolling back on failure. */
export async function commitRestoredCompanyLogos(
  records: CompanyLogoStoreMap,
): Promise<{ ok: true } | { ok: false; message: string }> {
  let previous: CompanyLogoStoreMap = {};
  try {
    previous = await loadCompanyLogoStore();
  } catch {
    previous = {};
  }

  try {
    await saveCompanyLogoStore(records);
    notifyCompanyLogoChanged('*');
    return { ok: true };
  } catch (err) {
    try {
      await saveCompanyLogoStore(previous);
    } catch {
      // Best-effort rollback
    }
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to commit restored company logos.' };
  }
}
