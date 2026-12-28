/**
 * Company Cascade Deletion & Orphan Data Cleanup
 *
 * Ensures deleting a company removes all associated data across:
 * 1. Main workspace state (projects, storyboards, pics, taskTemplates, gallery, calendarEvents, agentSessions)
 * 2. Company Knowledge IndexedDB namespace (`creative-workflow-company-knowledge-v1`)
 * 3. ARAHKAN IndexedDB namespace (`creative-workflow-arahkan-v1`)
 * 4. Presentation Workspaces IndexedDB namespace (`creative-workflow-presentations-v1`)
 * 5. Company Dossiers IndexedDB namespace (`creative-workflow-company-dossiers-v1`)
 */
import { loadArahkanState, saveArahkanState } from './ai/arahkan/storage';
import { loadCompanyKnowledgeState, saveCompanyKnowledgeState } from './ai/companyKnowledge/storage';
import {
  purgeCompanyDossierData,
  purgeOrphanCompanyDossierData,
} from './ai/companyKnowledge/dossier/dossierStorage';
import {
  purgeCompanyLogo,
  purgeOrphanCompanyLogos,
} from './companyLogos/logoStorage';
import { loadPresentationsState, savePresentationsState } from './ai/presentation/storage';
import type { State } from './types';

const CK_ARRAY_KEYS = [
  'companyProfiles',
  'departments',
  'members',
  'brands',
  'brandGuidelines',
  'products',
  'services',
  'customerSegments',
  'competitors',
  'businessObjectives',
  'businessStrategies',
  'businessMetrics',
  'performanceRecords',
  'documentFindings',
  'documents',
  'sources',
  'chunks',
] as const;

/** Mutates main AppState draft in-place to remove a company and all its scoped workspace records. */
export function purgeCompanyFromMainState(d: State, companyId: string): { removedCount: number } {
  const removedProjectIds = new Set(
    (d.projects || []).filter((p) => p.companyId === companyId).map((p) => p.id),
  );
  let removedCount = 0;
  const keepByCompany = <T extends { companyId?: string }>(arr?: T[]): T[] => {
    if (!arr) return [];
    const next = arr.filter((x) => x.companyId !== companyId);
    removedCount += arr.length - next.length;
    return next;
  };

  d.companies = (d.companies || []).filter((c) => c.id !== companyId);
  d.projects = keepByCompany(d.projects);
  if (d.storyboards) {
    const nextSb = d.storyboards.filter(
      (sb) => sb.companyId !== companyId && !(sb.projectId && removedProjectIds.has(sb.projectId)),
    );
    removedCount += d.storyboards.length - nextSb.length;
    d.storyboards = nextSb;
  }
  if (d.pics) d.pics = keepByCompany(d.pics);
  if (d.taskTemplates) d.taskTemplates = keepByCompany(d.taskTemplates);
  if (d.gallery) d.gallery = keepByCompany(d.gallery);
  if (d.calendarEvents) d.calendarEvents = keepByCompany(d.calendarEvents);
  if (d.agentSessions) d.agentSessions = keepByCompany(d.agentSessions);

  // Switch active company to first remaining company instead of dropping to All Companies
  if (d.settings.activeCompanyId === companyId) {
    d.settings.activeCompanyId = d.companies[0]?.id || undefined;
  }
  return { removedCount };
}

/** Counts orphan / unassigned items in main AppState that do not belong to any existing company. */
export function countMainStateOrphans(state: State): number {
  const validIds = new Set((state.companies || []).map((c) => c.id));
  if (validIds.size === 0) return 0;
  const isOrphan = (x: { companyId?: string }) => !x.companyId || !validIds.has(x.companyId);
  return (
    (state.projects || []).filter(isOrphan).length +
    (state.storyboards || []).filter(isOrphan).length +
    (state.pics || []).filter(isOrphan).length +
    (state.taskTemplates || []).filter(isOrphan).length +
    (state.gallery || []).filter(isOrphan).length +
    (state.calendarEvents || []).filter(isOrphan).length +
    (state.agentSessions || []).filter(isOrphan).length
  );
}

/** Mutates main AppState draft in-place to remove all orphan/unassigned records not belonging to any existing company. */
export function purgeOrphansFromMainState(d: State): { removedCount: number } {
  const validIds = new Set((d.companies || []).map((c) => c.id));
  if (validIds.size === 0) return { removedCount: 0 };

  let removedCount = 0;
  const keepValid = <T extends { companyId?: string }>(arr?: T[]): T[] => {
    if (!arr) return [];
    const next = arr.filter((x) => Boolean(x.companyId && validIds.has(x.companyId)));
    removedCount += arr.length - next.length;
    return next;
  };

  d.projects = keepValid(d.projects);
  const validProjIds = new Set(d.projects.map((p) => p.id));
  if (d.storyboards) {
    const nextSb = d.storyboards.filter(
      (sb) => Boolean(sb.companyId && validIds.has(sb.companyId)) || Boolean(sb.projectId && validProjIds.has(sb.projectId)),
    );
    removedCount += d.storyboards.length - nextSb.length;
    d.storyboards = nextSb;
  }
  if (d.pics) d.pics = keepValid(d.pics);
  if (d.taskTemplates) d.taskTemplates = keepValid(d.taskTemplates);
  if (d.gallery) d.gallery = keepValid(d.gallery);
  if (d.calendarEvents) d.calendarEvents = keepValid(d.calendarEvents);
  if (d.agentSessions) d.agentSessions = keepValid(d.agentSessions);

  if (!d.settings.activeCompanyId || !validIds.has(d.settings.activeCompanyId)) {
    d.settings.activeCompanyId = d.companies?.[0]?.id || undefined;
  }
  return { removedCount };
}

/** Removes all records for `companyId` from Company Knowledge, ARAHKAN, and Presentation Workspaces IndexedDB stores. */
export async function purgeCompanyFromExternalStores(companyId: string): Promise<{ removedCount: number }> {
  let removedCount = 0;

  // 1. Company Knowledge
  try {
    const ck = await loadCompanyKnowledgeState();
    let changed = false;
    const nextCk = { ...ck };
    for (const key of CK_ARRAY_KEYS) {
      const arr = nextCk[key] as Array<{ companyId?: string }>;
      const filtered = arr.filter((item) => item.companyId !== companyId);
      if (filtered.length !== arr.length) {
        removedCount += arr.length - filtered.length;
        (nextCk as Record<string, unknown>)[key] = filtered;
        changed = true;
      }
    }
    if (changed) await saveCompanyKnowledgeState(nextCk);
  } catch (err) {
    console.warn('[CompanyCleanup] Company Knowledge purge failed:', err);
  }

  // 2. ARAHKAN Sessions
  try {
    const ar = await loadArahkanState();
    const filtered = ar.sessions.filter((s) => s.companyId !== companyId);
    if (filtered.length !== ar.sessions.length) {
      removedCount += ar.sessions.length - filtered.length;
      await saveArahkanState({ ...ar, sessions: filtered });
    }
  } catch (err) {
    console.warn('[CompanyCleanup] ARAHKAN purge failed:', err);
  }

  // 3. Presentation Workspaces
  try {
    const pr = await loadPresentationsState();
    const wsList = pr.workspaces || [];
    const filteredWs = wsList.filter((w) => (w.companyId || w.selectedCompanyId) !== companyId);
    const removedPresIds = new Set(
      wsList.filter((w) => (w.companyId || w.selectedCompanyId) === companyId).map((w) => w.presentationId),
    );
    const revList = pr.presentations || [];
    const filteredRev = revList.filter((r) => r.companyId !== companyId && !removedPresIds.has(r.id));
    if (filteredWs.length !== wsList.length || filteredRev.length !== revList.length) {
      removedCount += (wsList.length - filteredWs.length) + (revList.length - filteredRev.length);
      await savePresentationsState({ ...pr, workspaces: filteredWs, presentations: filteredRev });
    }
  } catch (err) {
    console.warn('[CompanyCleanup] Presentations purge failed:', err);
  }

  // 4. Company Dossiers (`creative-workflow-company-dossiers-v1`)
  try {
    const dossierPurge = await purgeCompanyDossierData(companyId);
    if (dossierPurge.ok) {
      removedCount += dossierPurge.data.removedCount;
    } else {
      console.warn('[CompanyCleanup] Company Dossier purge failed:', dossierPurge.error.message);
    }
  } catch (err) {
    console.warn('[CompanyCleanup] Company Dossier purge failed:', err);
  }

  // 5. Company Logos (`creative-workflow-company-logos-v1`)
  try {
    const logoPurge = await purgeCompanyLogo(companyId);
    removedCount += logoPurge.removedCount;
  } catch (err) {
    console.warn('[CompanyCleanup] Company Logo purge failed:', err);
  }

  return { removedCount };
}

/** Removes all orphan records whose companyId is missing or not in `validCompanyIds` from external IndexedDB stores. */
export async function purgeOrphansFromExternalStores(validCompanyIds: string[]): Promise<{ removedCount: number }> {
  const valid = new Set(validCompanyIds);
  if (valid.size === 0) return { removedCount: 0 };
  let removedCount = 0;

  // 1. Company Knowledge
  try {
    const ck = await loadCompanyKnowledgeState();
    let changed = false;
    const nextCk = { ...ck };
    for (const key of CK_ARRAY_KEYS) {
      const arr = nextCk[key] as Array<{ companyId?: string }>;
      const filtered = arr.filter((item) => Boolean(item.companyId && valid.has(item.companyId)));
      if (filtered.length !== arr.length) {
        removedCount += arr.length - filtered.length;
        (nextCk as Record<string, unknown>)[key] = filtered;
        changed = true;
      }
    }
    if (changed) await saveCompanyKnowledgeState(nextCk);
  } catch (err) {
    console.warn('[CompanyCleanup] Company Knowledge orphan purge failed:', err);
  }

  // 2. ARAHKAN Sessions
  try {
    const ar = await loadArahkanState();
    const filtered = ar.sessions.filter((s) => Boolean(s.companyId && valid.has(s.companyId)));
    if (filtered.length !== ar.sessions.length) {
      removedCount += ar.sessions.length - filtered.length;
      await saveArahkanState({ ...ar, sessions: filtered });
    }
  } catch (err) {
    console.warn('[CompanyCleanup] ARAHKAN orphan purge failed:', err);
  }

  // 3. Presentation Workspaces
  try {
    const pr = await loadPresentationsState();
    const wsList = pr.workspaces || [];
    const filteredWs = wsList.filter((w) => {
      const cid = (w.companyId || w.selectedCompanyId || '').trim();
      return Boolean(cid && valid.has(cid));
    });
    const validPresIds = new Set(filteredWs.map((w) => w.presentationId));
    const revList = pr.presentations || [];
    const filteredRev = revList.filter(
      (r) => Boolean(r.companyId && valid.has(r.companyId)) || validPresIds.has(r.id),
    );
    if (filteredWs.length !== wsList.length || filteredRev.length !== revList.length) {
      removedCount += (wsList.length - filteredWs.length) + (revList.length - filteredRev.length);
      await savePresentationsState({ ...pr, workspaces: filteredWs, presentations: filteredRev });
    }
  } catch (err) {
    console.warn('[CompanyCleanup] Presentations orphan purge failed:', err);
  }

  // 4. Company Dossiers (`creative-workflow-company-dossiers-v1`)
  try {
    const dossierOrphanPurge = await purgeOrphanCompanyDossierData(validCompanyIds);
    if (dossierOrphanPurge.ok) {
      removedCount += dossierOrphanPurge.data.removedCount;
    } else {
      console.warn('[CompanyCleanup] Company Dossier orphan purge failed:', dossierOrphanPurge.error.message);
    }
  } catch (err) {
    console.warn('[CompanyCleanup] Company Dossier orphan purge failed:', err);
  }

  // 5. Company Logos (`creative-workflow-company-logos-v1`)
  try {
    const logoOrphanPurge = await purgeOrphanCompanyLogos(validCompanyIds);
    removedCount += logoOrphanPurge.removedCount;
  } catch (err) {
    console.warn('[CompanyCleanup] Company Logo orphan purge failed:', err);
  }

  return { removedCount };
}
