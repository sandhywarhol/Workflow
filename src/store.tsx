import { ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { current, produce } from 'immer';
import { get, set } from 'idb-keyval';
import { CompanyLogoMeta, Lang, Project, ProjectCore, State, WorkflowProfileId } from './types';
import { createDefaultWorkflowConfig } from './workflow/adaptiveConfig';
import { buildAllChunks, mergeBuiltinDocs } from './ai/knowledge/rag';
import { syncManualProjectEditsToCanonicalFacts } from './ai/agent/canonicalFacts';
import { isApproved } from './calc';
import {
  countMainStateOrphans,
  purgeCompanyFromExternalStores,
  purgeCompanyFromMainState,
  purgeOrphansFromExternalStores,
  purgeOrphansFromMainState,
} from './companyCleanup';

const KEY = 'creative-workflow-state-v1';
const BACKUP_KEY = 'creative-workflow-pre-decommission-backup-v1';

const initial: State = {
  companies: [],
  projects: [],
  storyboards: [],
  pics: [],
  taskTemplates: [],
  gallery: [],
  calendarEvents: [],
  agentSessions: [],
  knowledgeDocs: [],
  knowledgeChunks: [],
  receipts: {},
  settings: { lang: 'id' },
};

/**
 * Safe, non-destructive migration that isolates any decommissioned external agent (e.g. Hermes)
 * sessions, drafts, comparisons, and config away from Workflow Agent without deleting user projects,
 * proposals, Workflow Agent conversations, or Knowledge Library data.
 */
export function sanitizeDecommissionedExternalState(raw: State): { state: State; changed: boolean } {
  const anyState = raw as unknown as Record<string, unknown>;
  const anySettings = (raw.settings || {}) as unknown as Record<string, unknown>;
  const allSessions = Array.isArray(raw.agentSessions) ? raw.agentSessions : [];

  const externalSessions: unknown[] = [];
  const cleanWorkflowSessions = allSessions.filter((s) => {
    const aid = String((s as unknown as { agentId?: string }).agentId || 'workflow');
    const hasExtMsg = (s.messages || []).some((m) => {
      const mid = (m as unknown as { agentId?: string }).agentId;
      return Boolean(mid && mid !== 'workflow');
    });
    if (aid !== 'workflow' || hasExtMsg) {
      externalSessions.push(s);
      return false;
    }
    return true;
  });

  const extDrafts = Array.isArray(anyState.agentDrafts) ? (anyState.agentDrafts as unknown[]) : [];
  const extComparisons = Array.isArray(anyState.agentComparisons) ? (anyState.agentComparisons as unknown[]) : [];
  const hasExtSettings = 'hermes' in anySettings || 'activeAgentId' in anySettings;

  // Flag any project whose history mentions an external agent (non-destructive audit marker, never deletes data)
  const flaggedProjectIds: string[] = [];
  const auditedProjects = (raw.projects || []).map((p) => {
    const touchedByExternal = (p.history || []).some((h) =>
      /\bhermes\b/i.test(`${h.text?.en || ''} ${h.text?.id || ''}`),
    );
    if (touchedByExternal && !p.aiMeta?.externalProvenanceAudit) {
      flaggedProjectIds.push(p.id);
      return {
        ...p,
        aiMeta: {
          ...(p.aiMeta || {}),
          externalProvenanceAudit: {
            status: 'needs_confirmation' as const,
            note: 'Contains historical edit from decommissioned external agent; preserved intact for user review.',
            updatedAt: new Date().toISOString(),
          },
        },
      };
    }
    return p;
  });

  const changed =
    externalSessions.length > 0 ||
    extDrafts.length > 0 ||
    extComparisons.length > 0 ||
    hasExtSettings ||
    flaggedProjectIds.length > 0;

  if (!changed) return { state: raw, changed: false };

  const nextSettings = { ...raw.settings } as Record<string, unknown>;
  delete nextSettings.hermes;
  delete nextSettings.activeAgentId;

  const nextState: Record<string, unknown> = {
    ...raw,
    projects: auditedProjects,
    agentSessions: cleanWorkflowSessions.map((s) => ({ ...s, agentId: 'workflow' as const })),
    settings: nextSettings,
  };
  delete nextState.agentDrafts;
  delete nextState.agentComparisons;

  if (externalSessions.length > 0 || extDrafts.length > 0 || flaggedProjectIds.length > 0) {
    const prevArch = raw.archivedExternalData;
    nextState.archivedExternalData = {
      migratedAt: new Date().toISOString(),
      externalSessionsCount: (prevArch?.externalSessionsCount || 0) + externalSessions.length,
      externalDraftsCount: (prevArch?.externalDraftsCount || 0) + extDrafts.length,
      flaggedProjectIds: Array.from(new Set([...(prevArch?.flaggedProjectIds || []), ...flaggedProjectIds])),
      sessions: [...(prevArch?.sessions || []), ...externalSessions],
      drafts: [...(prevArch?.drafts || []), ...extDrafts],
    };
  }

  return { state: nextState as unknown as State, changed: true };
}

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

export interface PersistResult {
  ok: boolean;
  error?: string;
  state: State;
}

interface Ctx {
  state: State;
  ready: boolean;
  lastPersistError?: string;
  update: (recipe: (d: State) => void) => void;
  /** Atomic commit: computes next state synchronously, updates React state, and awaits serialized IndexedDB persistence. Never swallows write failures. */
  updateAndPersist: (recipe: (d: State) => void) => Promise<PersistResult>;
  replace: (s: State) => void;
}
const StoreCtx = createContext<Ctx>(null as unknown as Ctx);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const [ready, setReady] = useState(false);
  const [lastPersistError, setLastPersistError] = useState<string | undefined>(undefined);

  // Synchronous latest state ref + serialized IndexedDB write queue prevent stale reads and lost writes across rapid turns
  const stateRef = useRef<State>(initial);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistTailRef = useRef<Promise<unknown>>(Promise.resolve());
  const skipNextDebounceRef = useRef(false);

  const enqueuePersist = useCallback((snapshot: State): Promise<PersistResult> => {
    const task = persistTailRef.current.then(
      async () => {
        try {
          await set(KEY, snapshot);
          setLastPersistError(undefined);
          return { ok: true, state: snapshot };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err || 'IndexedDB write failed');
          console.error('[Creative Workflow] IndexedDB persistence error:', err);
          setLastPersistError(msg);
          return { ok: false, error: msg, state: snapshot };
        }
      },
      async () => {
        try {
          await set(KEY, snapshot);
          setLastPersistError(undefined);
          return { ok: true, state: snapshot };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err || 'IndexedDB write failed');
          console.error('[Creative Workflow] IndexedDB persistence error:', err);
          setLastPersistError(msg);
          return { ok: false, error: msg, state: snapshot };
        }
      },
    );
    persistTailRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }, []);

  useEffect(() => {
    get(KEY)
      .then(async (v) => {
        let merged: State = v ? { ...initial, ...(v as State) } : { ...initial };
        let dirty = false;

        // Safe non-destructive migration: backup first, then isolate any decommissioned external agent state
        const cleaned = sanitizeDecommissionedExternalState(merged);
        if (cleaned.changed) {
          try {
            const existingBackup = await get(BACKUP_KEY);
            if (!existingBackup && v) await set(BACKUP_KEY, v);
          } catch {
            // non-fatal
          }
          merged = cleaned.state;
          dirty = true;
          try {
            localStorage.removeItem('cw_agents_open');
          } catch {}
        }

        if (!merged.knowledgeDocs || merged.knowledgeDocs.length === 0) {
          const seeded = mergeBuiltinDocs([]);
          merged.knowledgeDocs = seeded.docs;
          merged.knowledgeChunks = buildAllChunks(seeded.docs);
          dirty = true;
        } else {
          // Non-destructive version-aware sync & metadata backfill (preserves all custom docs)
          const synced = mergeBuiltinDocs(merged.knowledgeDocs);
          const needsChunkBackfill =
            !merged.knowledgeChunks?.length ||
            !merged.knowledgeChunks[0]?.sectionKey ||
            merged.knowledgeChunks.some((c) => /^(daftar_pustaka|referensi|references|sources)$/.test(c.sectionKey || ''));
          if (synced.added > 0 || synced.updated > 0 || needsChunkBackfill) {
            merged.knowledgeDocs = synced.docs;
            merged.knowledgeChunks = buildAllChunks(synced.docs);
            dirty = true;
          }
        }
        stateRef.current = merged;
        if (dirty) {
          void enqueuePersist(merged);
        }
        setState(merged);
      })
      .catch((err) => {
        console.error('[Creative Workflow] IndexedDB load error:', err);
        const seeded = mergeBuiltinDocs([]);
        const fallback = { ...initial, knowledgeDocs: seeded.docs, knowledgeChunks: buildAllChunks(seeded.docs) };
        stateRef.current = fallback;
        setState(fallback);
      })
      .finally(() => setReady(true));
  }, [enqueuePersist]);

  useEffect(() => {
    if (!ready) return;
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const snapshot = state;
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void enqueuePersist(snapshot);
    }, 250);
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [state, ready, enqueuePersist]);

  const update = useCallback((recipe: (d: State) => void) => {
    const next = produce(stateRef.current, recipe);
    stateRef.current = next;
    setState(next);
  }, []);

  const updateAndPersist = useCallback(
    async (recipe: (d: State) => void): Promise<PersistResult> => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const next = produce(stateRef.current, recipe);
      stateRef.current = next;
      skipNextDebounceRef.current = true;
      setState(next);
      return enqueuePersist(next);
    },
    [enqueuePersist],
  );

  const replace = useCallback((s: State) => {
    const next = { ...initial, ...s };
    stateRef.current = next;
    setState(next);
  }, []);

  return (
    <StoreCtx.Provider value={{ state, ready, lastPersistError, update, updateAndPersist, replace }}>
      {children}
    </StoreCtx.Provider>
  );
}

export const useStore = () => useContext(StoreCtx);

export function useT() {
  const { state } = useStore();
  const lang: Lang = state.settings.lang;
  return { lang, tr: (en: string, id: string) => (lang === 'en' ? en : id) };
}

export function useDocT() {
  const { state, update } = useStore();
  const docLang: Lang = state.settings.docLang || state.settings.lang;
  const setDocLang = (l: Lang) =>
    update((d) => {
      d.settings.docLang = l;
    });
  return { docLang, setDocLang, dtr: (en: string, id: string) => (docLang === 'en' ? en : id) };
}

export function useWorkspace() {
  const { state, update } = useStore();
  const companies = state.companies || [];
  const activeCompanyId = state.settings.activeCompanyId || '';
  const activeCompany = companies.find((c) => c.id === activeCompanyId);

  const projects = activeCompanyId
    ? state.projects.filter((p) => p.companyId === activeCompanyId)
    : state.projects;

  const projectIds = new Set(projects.map((p) => p.id));
  const allStoryboards = state.storyboards || [];
  const storyboards = activeCompanyId
    ? allStoryboards.filter((sb) => sb.companyId === activeCompanyId || (sb.projectId && projectIds.has(sb.projectId)))
    : allStoryboards;

  const allPics = state.pics || [];
  const pics = activeCompanyId
    ? allPics.filter((x) => !x.companyId || x.companyId === activeCompanyId)
    : allPics;

  const allTaskTemplates = state.taskTemplates || [];
  const taskTemplates = activeCompanyId
    ? allTaskTemplates.filter((x) => !x.companyId || x.companyId === activeCompanyId)
    : allTaskTemplates;

  const allGallery = state.gallery || [];
  const gallery = activeCompanyId
    ? allGallery.filter((x) => !x.companyId || x.companyId === activeCompanyId)
    : allGallery;

  const allCalEvents = state.calendarEvents || [];
  const calendarEvents = activeCompanyId
    ? allCalEvents.filter((x) => !x.companyId || x.companyId === activeCompanyId)
    : allCalEvents;

  const allAgentSessions = (state.agentSessions || []).filter(
    (s) => !s.agentId || s.agentId === 'workflow',
  );
  const agentSessions = activeCompanyId
    ? allAgentSessions.filter((x) => !x.companyId || x.companyId === activeCompanyId)
    : allAgentSessions;

  const setActiveCompany = (id: string) =>
    update((d) => {
      d.settings.activeCompanyId = id || undefined;
    });

  const addCompany = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return undefined;
    const existing = companies.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setActiveCompany(existing.id);
      return existing.id;
    }
    const id = uid();
    update((d) => {
      if (!d.companies) d.companies = [];
      d.companies.push({ id, name: trimmed, createdAt: new Date().toISOString() });
      d.settings.activeCompanyId = id;
    });
    return id;
  };

  const renameCompany = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    update((d) => {
      const target = (d.companies || []).find((c) => c.id === id);
      if (target) target.name = trimmed;
    });
  };

  const setCompanyLogoMeta = (id: string, logo: CompanyLogoMeta | undefined) => {
    update((d) => {
      const target = (d.companies || []).find((c) => c.id === id);
      if (!target) return;
      if (logo) {
        target.logo = logo;
      } else {
        delete target.logo;
      }
    });
  };

  const claimUnassignedAsCompany = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return undefined;
    const existing = companies.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    const id = existing ? existing.id : uid();
    update((d) => {
      if (!d.companies) d.companies = [];
      if (!existing) {
        d.companies.push({ id, name: trimmed, createdAt: new Date().toISOString() });
      }
      d.projects.forEach((p) => {
        if (!p.companyId) p.companyId = id;
      });
      (d.storyboards || []).forEach((sb) => {
        if (!sb.companyId) sb.companyId = id;
      });
      d.settings.activeCompanyId = id;
    });
    return id;
  };

  const deleteCompany = (id: string) => {
    update((d) => {
      purgeCompanyFromMainState(d, id);
    });
    void purgeCompanyFromExternalStores(id);
  };

  const orphanCount = countMainStateOrphans(state);

  const cleanupOrphanData = async (): Promise<{ mainRemoved: number; externalRemoved: number }> => {
    let mainRemoved = 0;
    const validIds = (state.companies || []).map((c) => c.id);
    update((d) => {
      mainRemoved = purgeOrphansFromMainState(d).removedCount;
    });
    const ext = await purgeOrphansFromExternalStores(validIds);
    return { mainRemoved, externalRemoved: ext.removedCount };
  };

  return {
    companies,
    activeCompanyId,
    activeCompany,
    projects,
    storyboards,
    pics,
    taskTemplates,
    gallery,
    calendarEvents,
    agentSessions,
    orphanCount,
    setActiveCompany,
    addCompany,
    renameCompany,
    setCompanyLogoMeta,
    claimUnassignedAsCompany,
    deleteCompany,
    cleanupOrphanData,
  };
}

export function useProject(id?: string) {
  const { state } = useStore();
  return state.projects.find((p) => p.id === id);
}

export function usePatch(id: string) {
  const { update } = useStore();
  return useCallback(
    (
      fn: (p: Project) => void,
      log?: { en: string; id: string },
      opts?: { skipCanonicalSync?: boolean },
    ) =>
      update((d) => {
        const p = d.projects.find((x) => x.id === id);
        if (!p) return;
        const shouldSync = !opts?.skipCanonicalSync && (!isApproved(p) || Boolean(p.revisingProposal));
        const before = shouldSync ? (JSON.parse(JSON.stringify(current(p))) as Project) : undefined;
        fn(p);
        if (shouldSync && before) {
          syncManualProjectEditsToCanonicalFacts(before, p);
        }
        if (log) p.history.unshift({ id: uid(), ts: new Date().toISOString(), text: log });
      }),
    [id, update],
  );
}

export function newProject(core: ProjectCore, opts?: { workflowProfile?: WorkflowProfileId }): Project {
  const now = new Date().toISOString();
  const safeName = (core?.name || '').trim() || 'Untitled Project';
  const workflowConfig = createDefaultWorkflowConfig(opts?.workflowProfile || 'flexible', now);
  return {
    ...core,
    name: safeName,
    id: uid(),
    createdAt: now,
    status: 'assessment',
    workflowConfig,
    assessment: {
      background: '',
      problem: '',
      objective: '',
      audience: '',
      outcome: '',
      includedScope: '',
      excludedScope: '',
      kpis: [],
      completed: false,
    },
    proposal: {
      approach: '',
      rationale: '',
      activities: [],
      startDate: '',
      endDate: '',
      milestones: [],
      budget: [],
      completed: false,
    },
    versions: [],
    approvals: [],
    kpiTargets: [],
    kpiTargetHistory: [],
    milestones: [],
    activities: [],
    activityHistory: [],
    expenses: [],
    overallProgress: 0,
    healthNote: '',
    progressReports: [],
    kpiResults: {},
    finalBudgetNote: '',
    evaluation: { achievement: '', wentWell: '', challenges: [], lessons: '', recommendations: '', rating: 0 },
    finalReport: { summary: '', conclusion: '', notes: '', photos: [] },
    history: [
      {
        id: uid(),
        ts: now,
        text: { en: `Project "${safeName}" registered`, id: `Proyek "${safeName}" didaftarkan` },
      },
    ],
  };
}

export function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export async function openDataUrl(dataUrl: string) {
  const blob = await (await fetch(dataUrl)).blob();
  window.open(URL.createObjectURL(blob), '_blank');
}
