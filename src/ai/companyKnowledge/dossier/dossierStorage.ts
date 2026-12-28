/**
 * Phase D3.3c.1 — Dedicated Atomic IndexedDB Storage for Company Dossiers
 *
 * Uses `idb-keyval` against dedicated key `creative-workflow-company-dossiers-v1` inside
 * the existing `keyval-store` / `keyval` object store:
 * - Zero modification to `creative-workflow-company-knowledge-v1` (`schemaVersion: 1` preserved).
 * - On-demand namespace creation: reading an absent namespace returns an empty store without writing.
 * - True atomic read-modify-write via `idb-keyval`'s `update()` (single IndexedDB `readwrite` transaction)
 *   combined with an in-process per-adapter async queue to prevent concurrent writer races even across
 *   multiple Electron windows/processes (since `electron/main.js` does not enforce `requestSingleInstanceLock`).
 * - Never silently repairs or overwrites corrupted historical state.
 */
import { del, get, set, update } from 'idb-keyval';
import {
  COMPANY_DOSSIER_STORAGE_KEY,
  COMPANY_DOSSIER_STORE_SCHEMA_VERSION,
  type CompanyDossier,
  type CompanyDossierStoreState,
  type DossierApprovalRecord,
  type DossierOperationResult,
  type DossierRevisionProposal,
  type DossierRollbackRecord,
  type DossierStorageErrorCode,
  type DossierStructuredError,
  type DossierVersion,
} from './dossierStoreTypes';

export interface DossierStorageAdapter {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  /**
   * Synchronous updater executed inside a single atomic IndexedDB `readwrite` transaction.
   * Throwing inside `updater` MUST abort the transaction without modifying stored state.
   */
  update<T = unknown>(key: string, updater: (oldValue: T | undefined) => T): Promise<void>;
  del(key: string): Promise<void>;
}

export interface DossierStorageOptions {
  adapter?: DossierStorageAdapter;
  storageKey?: string;
}

/** Internal sentinel error class to preserve structured error codes across `update()` transaction aborts. */
export class DossierStorageAbortError extends Error {
  readonly structured: DossierStructuredError;
  constructor(structured: DossierStructuredError) {
    super(structured.message);
    this.name = 'DossierStorageAbortError';
    this.structured = structured;
  }
}

function isIndexedDbAvailable(): boolean {
  return typeof globalThis !== 'undefined' && typeof (globalThis as { indexedDB?: unknown }).indexedDB !== 'undefined';
}

export const defaultDossierStorageAdapter: DossierStorageAdapter = {
  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (!isIndexedDbAvailable()) {
      throw new DossierStorageAbortError({
        code: 'INDEXEDDB_UNAVAILABLE',
        message: 'IndexedDB is unavailable in this runtime environment.',
      });
    }
    return get<T>(key);
  },
  async set(key: string, value: unknown): Promise<void> {
    if (!isIndexedDbAvailable()) {
      throw new DossierStorageAbortError({
        code: 'INDEXEDDB_UNAVAILABLE',
        message: 'IndexedDB is unavailable in this runtime environment.',
      });
    }
    await set(key, value);
  },
  async update<T = unknown>(key: string, updater: (oldValue: T | undefined) => T): Promise<void> {
    if (!isIndexedDbAvailable()) {
      throw new DossierStorageAbortError({
        code: 'INDEXEDDB_UNAVAILABLE',
        message: 'IndexedDB is unavailable in this runtime environment.',
      });
    }
    await update<T>(key, updater);
  },
  async del(key: string): Promise<void> {
    if (!isIndexedDbAvailable()) {
      throw new DossierStorageAbortError({
        code: 'INDEXEDDB_UNAVAILABLE',
        message: 'IndexedDB is unavailable in this runtime environment.',
      });
    }
    await del(key);
  },
};

export function emptyCompanyDossierStoreState(nowIso = new Date().toISOString()): CompanyDossierStoreState {
  return {
    dossierStoreSchemaVersion: COMPANY_DOSSIER_STORE_SCHEMA_VERSION,
    updatedAt: nowIso,
    dossiersByCompanyId: {},
    versionsById: {},
    proposalsById: {},
    approvalRecords: [],
    rollbackRecords: [],
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Strictly validates raw persisted store state WITHOUT silently repairing or discarding corrupted snapshots.
 */
export function validateRawDossierStoreState(
  raw: unknown,
): DossierOperationResult<{ state: CompanyDossierStoreState; existed: boolean }> {
  if (raw === undefined || raw === null) {
    return {
      ok: true,
      data: { state: emptyCompanyDossierStoreState(), existed: false },
    };
  }
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: {
        code: 'CORRUPTED_STATE',
        message: 'Stored Company Dossier state is corrupted (expected plain object).',
      },
    };
  }
  const schemaVer = raw.dossierStoreSchemaVersion;
  if (schemaVer !== COMPANY_DOSSIER_STORE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SCHEMA',
        message: `Unsupported Company Dossier store schema version: ${String(schemaVer)}. Expected ${COMPANY_DOSSIER_STORE_SCHEMA_VERSION}.`,
      },
    };
  }
  if (
    !isPlainObject(raw.dossiersByCompanyId) ||
    !isPlainObject(raw.versionsById) ||
    !isPlainObject(raw.proposalsById) ||
    !Array.isArray(raw.approvalRecords) ||
    !Array.isArray(raw.rollbackRecords)
  ) {
    return {
      ok: false,
      error: {
        code: 'CORRUPTED_STATE',
        message: 'Stored Company Dossier state is missing required collection structures.',
      },
    };
  }

  return {
    ok: true,
    data: {
      existed: true,
      state: {
        dossierStoreSchemaVersion: COMPANY_DOSSIER_STORE_SCHEMA_VERSION,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
        dossiersByCompanyId: raw.dossiersByCompanyId as Record<string, CompanyDossier>,
        versionsById: raw.versionsById as Record<string, DossierVersion>,
        proposalsById: raw.proposalsById as Record<string, DossierRevisionProposal>,
        approvalRecords: raw.approvalRecords as DossierApprovalRecord[],
        rollbackRecords: raw.rollbackRecords as DossierRollbackRecord[],
      },
    },
  };
}

/** Maps runtime/DOM/IndexedDB exceptions into structured storage errors without leaking secrets. */
export function classifyStorageError(
  err: unknown,
  fallbackCode: DossierStorageErrorCode,
): DossierStructuredError {
  if (err instanceof DossierStorageAbortError) {
    return err.structured;
  }
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const msg = err instanceof Error ? err.message : String(err || 'Unknown storage error');
  const lower = `${name} ${msg}`.toLowerCase();

  if (
    name === 'QuotaExceededError' ||
    lower.includes('quotaexceeded') ||
    lower.includes('quota exceeded') ||
    lower.includes('disk full')
  ) {
    return {
      code: 'QUOTA_EXCEEDED',
      message: 'Browser/IndexedDB storage quota exceeded; previous valid dossier state was preserved.',
      detail: msg,
    };
  }
  if (lower.includes('indexeddb is unavailable') || lower.includes('indexeddb is not defined')) {
    return {
      code: 'INDEXEDDB_UNAVAILABLE',
      message: 'IndexedDB is unavailable in this runtime environment.',
      detail: msg,
    };
  }
  return {
    code: fallbackCode,
    message: fallbackCode === 'READ_FAILED' ? 'Failed to read Company Dossier store.' : 'Failed to write Company Dossier store.',
    detail: msg,
  };
}

// Per-adapter in-process serialization queue (complements single-transaction IndexedDB atomicity)
const adapterQueues = new WeakMap<DossierStorageAdapter, Promise<unknown>>();

async function enqueueForAdapter<T>(
  adapter: DossierStorageAdapter,
  task: () => Promise<T>,
): Promise<T> {
  const prev = adapterQueues.get(adapter) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  const chained = prev.catch(() => undefined).then(() => gate);
  adapterQueues.set(adapter, chained);
  await prev.catch(() => undefined);
  try {
    return await task();
  } finally {
    release();
  }
}

/**
 * Loads the Company Dossier store read-only.
 * On-demand invariant: NEVER writes to IndexedDB if the namespace does not exist yet.
 */
export async function loadCompanyDossierStore(
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<{ state: CompanyDossierStoreState; existed: boolean }>> {
  const adapter = opts.adapter || defaultDossierStorageAdapter;
  const key = opts.storageKey || COMPANY_DOSSIER_STORAGE_KEY;
  try {
    const raw = await adapter.get(key);
    return validateRawDossierStoreState(raw);
  } catch (err) {
    return { ok: false, error: classifyStorageError(err, 'READ_FAILED') };
  }
}

/**
 * Executes a synchronous state transition inside ONE atomic IndexedDB `readwrite` transaction.
 * - Reads current state, validates schema integrity, runs `mutator(state)`, and writes the next state atomically.
 * - If `mutator` throws `DossierStorageAbortError` or returns `{ abort: DossierStructuredError }`,
 *   the transaction aborts cleanly and previous valid state is preserved untouched.
 */
export async function updateCompanyDossierStoreAtomic<TResult>(
  mutator: (
    current: CompanyDossierStoreState,
    existed: boolean,
  ) =>
    | { readonly nextState: CompanyDossierStoreState; readonly result: TResult; readonly skipWrite?: false }
    | { readonly skipWrite: true; readonly result: TResult }
    | { readonly abort: DossierStructuredError },
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<TResult>> {
  const adapter = opts.adapter || defaultDossierStorageAdapter;
  const key = opts.storageKey || COMPANY_DOSSIER_STORAGE_KEY;

  return enqueueForAdapter(adapter, async () => {
    let capturedResult: { set: boolean; value?: TResult } = { set: false };
    try {
      await adapter.update(key, (rawOld) => {
        const validated = validateRawDossierStoreState(rawOld);
        if (!validated.ok) {
          throw new DossierStorageAbortError(validated.error);
        }
        const outcome = mutator(validated.data.state, validated.data.existed);
        if ('abort' in outcome) {
          throw new DossierStorageAbortError(outcome.abort);
        }
        if (outcome.skipWrite) {
          capturedResult = { set: true, value: outcome.result };
          // Throw internal no-op abort only if namespace didn't exist so we don't create it unnecessarily
          if (!validated.data.existed) {
            throw new DossierStorageAbortError({
              code: 'INVALID_INPUT',
              message: '__SKIP_WRITE_NOOP__',
            });
          }
          return rawOld as CompanyDossierStoreState;
        }
        capturedResult = { set: true, value: outcome.result };
        return {
          ...outcome.nextState,
          dossierStoreSchemaVersion: COMPANY_DOSSIER_STORE_SCHEMA_VERSION,
          updatedAt: new Date().toISOString(),
        };
      });
      return { ok: true, data: capturedResult.value as TResult };
    } catch (err) {
      if (err instanceof DossierStorageAbortError && err.structured.message === '__SKIP_WRITE_NOOP__' && capturedResult.set) {
        return { ok: true, data: capturedResult.value as TResult };
      }
      return { ok: false, error: classifyStorageError(err, 'WRITE_FAILED') };
    }
  });
}

/**
 * Company-scoped cleanup for official company deletion (`src/companyCleanup.ts`).
 * - Removes ONLY records belonging to `companyId` (dossier root, versions, reserved proposals & audit records).
 * - Preserves all other companies' dossier data untouched.
 * - On-demand invariant: does not create the dossier namespace if it does not exist yet.
 */
export async function purgeCompanyDossierData(
  companyId: string,
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<{ removedCount: number }>> {
  const target = String(companyId || '').trim();
  if (!target) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'companyId is required for dossier cleanup.' },
    };
  }

  return updateCompanyDossierStoreAtomic((state, existed) => {
    if (!existed) {
      return { skipWrite: true, result: { removedCount: 0 } };
    }

    let removedCount = 0;
    const nextDossiers: Record<string, CompanyDossier> = {};
    for (const [cid, dossier] of Object.entries(state.dossiersByCompanyId)) {
      if (cid === target || dossier.companyId === target) {
        removedCount += 1;
      } else {
        nextDossiers[cid] = dossier;
      }
    }

    const nextVersions: Record<string, DossierVersion> = {};
    for (const [vid, version] of Object.entries(state.versionsById)) {
      if (version.companyId === target) {
        removedCount += 1;
      } else {
        nextVersions[vid] = version;
      }
    }

    const nextProposals: Record<string, DossierRevisionProposal> = {};
    for (const [pid, proposal] of Object.entries(state.proposalsById)) {
      if (proposal.companyId === target) {
        removedCount += 1;
      } else {
        nextProposals[pid] = proposal;
      }
    }

    const nextApprovals = state.approvalRecords.filter((r) => r.companyId !== target);
    removedCount += state.approvalRecords.length - nextApprovals.length;

    const nextRollbacks = state.rollbackRecords.filter((r) => r.companyId !== target);
    removedCount += state.rollbackRecords.length - nextRollbacks.length;

    if (removedCount === 0) {
      return { skipWrite: true, result: { removedCount: 0 } };
    }

    return {
      nextState: {
        ...state,
        dossiersByCompanyId: nextDossiers,
        versionsById: nextVersions,
        proposalsById: nextProposals,
        approvalRecords: nextApprovals,
        rollbackRecords: nextRollbacks,
      },
      result: { removedCount },
    };
  }, opts);
}

/**
 * Orphan cleanup for `purgeOrphansFromExternalStores()` in `src/companyCleanup.ts`.
 * Removes dossier records whose `companyId` is missing or not in `validCompanyIds`.
 */
export async function purgeOrphanCompanyDossierData(
  validCompanyIds: readonly string[],
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<{ removedCount: number }>> {
  const valid = new Set(validCompanyIds.map((id) => String(id || '').trim()).filter(Boolean));
  if (valid.size === 0) {
    return { ok: true, data: { removedCount: 0 } };
  }

  return updateCompanyDossierStoreAtomic((state, existed) => {
    if (!existed) {
      return { skipWrite: true, result: { removedCount: 0 } };
    }

    let removedCount = 0;
    const keep = (cid: string | undefined): boolean => Boolean(cid && valid.has(cid));

    const nextDossiers: Record<string, CompanyDossier> = {};
    for (const [cid, dossier] of Object.entries(state.dossiersByCompanyId)) {
      if (keep(dossier.companyId) && keep(cid)) {
        nextDossiers[cid] = dossier;
      } else {
        removedCount += 1;
      }
    }

    const nextVersions: Record<string, DossierVersion> = {};
    for (const [vid, version] of Object.entries(state.versionsById)) {
      if (keep(version.companyId)) {
        nextVersions[vid] = version;
      } else {
        removedCount += 1;
      }
    }

    const nextProposals: Record<string, DossierRevisionProposal> = {};
    for (const [pid, proposal] of Object.entries(state.proposalsById)) {
      if (keep(proposal.companyId)) {
        nextProposals[pid] = proposal;
      } else {
        removedCount += 1;
      }
    }

    const nextApprovals = state.approvalRecords.filter((r) => keep(r.companyId));
    removedCount += state.approvalRecords.length - nextApprovals.length;

    const nextRollbacks = state.rollbackRecords.filter((r) => keep(r.companyId));
    removedCount += state.rollbackRecords.length - nextRollbacks.length;

    if (removedCount === 0) {
      return { skipWrite: true, result: { removedCount: 0 } };
    }

    return {
      nextState: {
        ...state,
        dossiersByCompanyId: nextDossiers,
        versionsById: nextVersions,
        proposalsById: nextProposals,
        approvalRecords: nextApprovals,
        rollbackRecords: nextRollbacks,
      },
      result: { removedCount },
    };
  }, opts);
}
