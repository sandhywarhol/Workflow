/**
 * Presentation Generator v1 — Local-First IndexedDB Metadata Storage (Version-Preserving)
 *
 * Dedicated namespace (`creative-workflow-presentations-v1`), completely independent from
 * `creative-workflow-state-v1` and `creative-workflow-company-knowledge-v1`.
 * Never overwrites an existing presentation without preserving its previous version in `previousVersions[]`.
 */
import { get, set } from 'idb-keyval';
import type { PresentationRecord, PresentationStoreState } from './types';

export const PRESENTATIONS_STORAGE_KEY = 'creative-workflow-presentations-v1';

export function emptyPresentationsState(): PresentationStoreState {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    presentations: [],
    workspaces: [],
  };
}

export function normalizePresentationsState(raw: unknown): PresentationStoreState {
  const base = emptyPresentationsState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<PresentationStoreState>;
  return {
    schemaVersion: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    presentations: Array.isArray(obj.presentations) ? obj.presentations : [],
    workspaces: Array.isArray(obj.workspaces) ? obj.workspaces : [],
  };
}

export async function loadPresentationsState(): Promise<PresentationStoreState> {
  try {
    const raw = await get(PRESENTATIONS_STORAGE_KEY);
    return normalizePresentationsState(raw);
  } catch (err) {
    console.error('[Presentation Generator] Failed to load IndexedDB namespace:', err);
    return emptyPresentationsState();
  }
}

export async function savePresentationsState(
  state: PresentationStoreState,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const next: PresentationStoreState = {
      ...normalizePresentationsState(state),
      updatedAt: new Date().toISOString(),
    };
    await set(PRESENTATIONS_STORAGE_KEY, next);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Presentation Generator] Failed to persist IndexedDB namespace:', err);
    return { ok: false, error: msg };
  }
}

/**
 * Inserts a new presentation or updates an existing one while preserving a recoverable
 * snapshot of the previous version in `previousVersions[]`.
 */
export function upsertPresentationRecord(
  state: PresentationStoreState,
  incoming: PresentationRecord,
  revisionInstruction?: string,
): PresentationStoreState {
  const existing = state.presentations.find((p) => p.id === incoming.id);
  if (!existing) {
    return {
      ...state,
      updatedAt: incoming.updatedAt,
      presentations: [incoming, ...state.presentations],
    };
  }

  const archivedPrev = {
    revision: existing.revision,
    createdAt: existing.updatedAt,
    instruction: revisionInstruction || `Revision ${existing.revision}`,
    slideCount: existing.slideCount,
    outputFilePath: existing.outputFilePath,
    fileName: existing.fileName,
    sizeBytes: existing.sizeBytes,
    plan: existing.plan,
  };

  const merged: PresentationRecord = {
    ...incoming,
    createdAt: existing.createdAt,
    revision: existing.revision + 1,
    previousVersions: [archivedPrev, ...(existing.previousVersions || [])],
  };

  return {
    ...state,
    updatedAt: merged.updatedAt,
    presentations: state.presentations.map((p) => (p.id === incoming.id ? merged : p)),
  };
}

export function getLatestPresentationForSession(
  state: PresentationStoreState,
  sessionId?: string,
  companyId?: string,
): PresentationRecord | undefined {
  if (!sessionId) return undefined;
  const cid = typeof companyId === 'string' ? companyId.trim() : '';
  return state.presentations.find((p) => {
    if (p.sessionId !== sessionId) return false;
    if (cid) return p.companyId === cid;
    return true;
  });
}
