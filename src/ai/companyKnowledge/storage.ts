/**
 * Company Knowledge Architecture Foundation — Local-First Storage & Company Isolation
 *
 * Uses a dedicated IndexedDB namespace (`creative-workflow-company-knowledge-v1`)
 * via idb-keyval, completely independent from `creative-workflow-state-v1` and
 * from the Professional Knowledge Library (`knowledgeDocs` / `knowledgeChunks`).
 *
 * Strict Governance:
 * - Never seeds demo or fabricated company data.
 * - Never auto-assigns existing projects without companyId to an invented company.
 * - Only explicit user actions can promote proposed/needs_review records to verified.
 */
import { get, set } from 'idb-keyval';
import type { Project } from '../../types';
import type {
  AnyCompanyKnowledgeEntity,
  CompanyDataScope,
  CompanyEntityRole,
  CompanyKnowledgeChunk,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
  MemberPositionAssignment,
  Position,
  ReportingRelationship,
} from './types';

export const COMPANY_KNOWLEDGE_STORAGE_KEY = 'creative-workflow-company-knowledge-v1';

// ============================================================================
// PHASE D1.1 — CANONICAL MULTI-ENTITY IDENTITY & LEGACY DEFAULT HELPERS
// ============================================================================

/**
 * Produces a deterministic, stable subject company key from a verbatim legal/entity name.
 * - Never performs fuzzy merging across distinct legal entities (preserves legal prefixes like PT/CV/Tbk/Holding).
 * - Preserves the original display name separately in `subjectCompanyName`.
 */
export function normalizeSubjectCompanyKey(
  rawName: string | undefined,
  role: CompanyEntityRole = 'related',
): string | undefined {
  const cleaned = String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) return undefined;
  return `${role}:${cleaned}`;
}

/** Canonical legacy default: undefined entityRole ALWAYS resolves to 'primary'. */
export function resolveEntityRole(
  entity?: { entityRole?: CompanyEntityRole } | null,
): CompanyEntityRole {
  return entity?.entityRole === 'related' ? 'related' : 'primary';
}

/** Canonical legacy default: undefined dataScope ALWAYS resolves to 'internal'. */
export function resolveDataScope(
  entity?: { dataScope?: CompanyDataScope } | null,
): CompanyDataScope {
  return entity?.dataScope === 'external_context' ? 'external_context' : 'internal';
}

/** Returns true iff the record belongs to the primary company's internal knowledge scope (legacy undefined -> true). */
export function isInternalPrimaryRecord(
  entity?: { entityRole?: CompanyEntityRole; dataScope?: CompanyDataScope } | null,
): boolean {
  return resolveEntityRole(entity) === 'primary' && resolveDataScope(entity) === 'internal';
}

/** Returns a completely empty, valid CompanyKnowledgeState (ZERO demo/seed records). */
export function emptyCompanyKnowledgeState(): CompanyKnowledgeState {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    companyProfiles: [],
    departments: [],
    positions: [],
    reportingRelationships: [],
    members: [],
    memberAssignments: [],
    authorityRules: [],
    sops: [],
    policies: [],
    approvalWorkflows: [],
    brands: [],
    brandGuidelines: [],
    products: [],
    services: [],
    customerSegments: [],
    competitors: [],
    businessObjectives: [],
    businessStrategies: [],
    businessMetrics: [],
    performanceRecords: [],
    documentFindings: [],
    documents: [],
    sources: [],
    chunks: [],
    pendingUpdates: [],
    conflictResolutions: [],
  };
}

/** Backward-compatible schema normalizer/migrator for local-first storage. */
export function normalizeCompanyKnowledgeState(raw: unknown): CompanyKnowledgeState {
  const base = emptyCompanyKnowledgeState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<CompanyKnowledgeState>;
  return {
    schemaVersion: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    companyProfiles: Array.isArray(obj.companyProfiles) ? obj.companyProfiles : [],
    departments: Array.isArray(obj.departments) ? obj.departments : [],
    positions: Array.isArray(obj.positions) ? obj.positions : [],
    reportingRelationships: Array.isArray(obj.reportingRelationships) ? obj.reportingRelationships : [],
    members: Array.isArray(obj.members) ? obj.members : [],
    memberAssignments: Array.isArray(obj.memberAssignments) ? obj.memberAssignments : [],
    authorityRules: Array.isArray(obj.authorityRules) ? obj.authorityRules : [],
    sops: Array.isArray(obj.sops) ? obj.sops : [],
    policies: Array.isArray(obj.policies) ? obj.policies : [],
    approvalWorkflows: Array.isArray(obj.approvalWorkflows) ? obj.approvalWorkflows : [],
    brands: Array.isArray(obj.brands) ? obj.brands : [],
    brandGuidelines: Array.isArray(obj.brandGuidelines) ? obj.brandGuidelines : [],
    products: Array.isArray(obj.products) ? obj.products : [],
    services: Array.isArray(obj.services) ? obj.services : [],
    customerSegments: Array.isArray(obj.customerSegments) ? obj.customerSegments : [],
    competitors: Array.isArray(obj.competitors) ? obj.competitors : [],
    businessObjectives: Array.isArray(obj.businessObjectives) ? obj.businessObjectives : [],
    businessStrategies: Array.isArray(obj.businessStrategies) ? obj.businessStrategies : [],
    businessMetrics: Array.isArray(obj.businessMetrics) ? obj.businessMetrics : [],
    performanceRecords: Array.isArray(obj.performanceRecords) ? obj.performanceRecords : [],
    documentFindings: Array.isArray(obj.documentFindings) ? obj.documentFindings : [],
    documents: Array.isArray(obj.documents) ? obj.documents : [],
    sources: Array.isArray(obj.sources) ? obj.sources : [],
    chunks: Array.isArray(obj.chunks) ? obj.chunks : [],
    pendingUpdates: Array.isArray(obj.pendingUpdates) ? obj.pendingUpdates : [],
    conflictResolutions: Array.isArray(obj.conflictResolutions) ? obj.conflictResolutions : [],
  };
}

export async function loadCompanyKnowledgeState(): Promise<CompanyKnowledgeState> {
  try {
    const raw = await get(COMPANY_KNOWLEDGE_STORAGE_KEY);
    return normalizeCompanyKnowledgeState(raw);
  } catch (err) {
    console.error('[Company Knowledge] Failed to load IndexedDB namespace:', err);
    return emptyCompanyKnowledgeState();
  }
}

export async function saveCompanyKnowledgeState(
  state: CompanyKnowledgeState,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const next: CompanyKnowledgeState = {
      ...normalizeCompanyKnowledgeState(state),
      updatedAt: new Date().toISOString(),
    };
    await set(COMPANY_KNOWLEDGE_STORAGE_KEY, next);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'Company Knowledge persist failed');
    console.error('[Company Knowledge] Failed to persist IndexedDB namespace:', err);
    return { ok: false, error: msg };
  }
}

/**
 * Resolves a project's linked companyId cleanly and backward-compatibly.
 * Existing projects without companyId return `undefined` — NEVER invents or auto-assigns a company.
 */
export function resolveProjectCompanyId(
  project?: Pick<Project, 'companyId'> | null,
  explicitCompanyId?: string,
): string | undefined {
  const fromProject = typeof project?.companyId === 'string' ? project.companyId.trim() : '';
  if (fromProject) return fromProject;
  const fromExplicit = typeof explicitCompanyId === 'string' ? explicitCompanyId.trim() : '';
  return fromExplicit || undefined;
}

/** Strictly filters any company-scoped entity array to a single companyId (prevents cross-company leakage). */
export function scopeEntitiesByCompany<T extends { companyId: string }>(
  items: readonly T[] | undefined,
  companyId: string | undefined,
): T[] {
  const target = (companyId || '').trim();
  if (!target || !Array.isArray(items) || items.length === 0) return [];
  return items.filter((item) => item.companyId === target);
}

/** Returns a strictly company-isolated view of CompanyKnowledgeState for a single companyId. */
export function getCompanyScopedKnowledge(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
): CompanyKnowledgeState {
  const empty = emptyCompanyKnowledgeState();
  const target = (companyId || '').trim();
  if (!state || !target) return empty;
  return {
    schemaVersion: 1,
    updatedAt: state.updatedAt,
    companyProfiles: scopeEntitiesByCompany(state.companyProfiles, target),
    departments: scopeEntitiesByCompany(state.departments, target),
    positions: scopeEntitiesByCompany(state.positions, target),
    reportingRelationships: scopeEntitiesByCompany(state.reportingRelationships, target),
    members: scopeEntitiesByCompany(state.members, target),
    memberAssignments: scopeEntitiesByCompany(state.memberAssignments, target),
    authorityRules: scopeEntitiesByCompany(state.authorityRules, target),
    sops: scopeEntitiesByCompany(state.sops, target),
    policies: scopeEntitiesByCompany(state.policies, target),
    approvalWorkflows: scopeEntitiesByCompany(state.approvalWorkflows, target),
    brands: scopeEntitiesByCompany(state.brands, target),
    brandGuidelines: scopeEntitiesByCompany(state.brandGuidelines, target),
    products: scopeEntitiesByCompany(state.products, target),
    services: scopeEntitiesByCompany(state.services, target),
    customerSegments: scopeEntitiesByCompany(state.customerSegments, target),
    competitors: scopeEntitiesByCompany(state.competitors, target),
    businessObjectives: scopeEntitiesByCompany(state.businessObjectives, target),
    businessStrategies: scopeEntitiesByCompany(state.businessStrategies, target),
    businessMetrics: scopeEntitiesByCompany(state.businessMetrics, target),
    performanceRecords: scopeEntitiesByCompany(state.performanceRecords, target),
    documentFindings: scopeEntitiesByCompany(state.documentFindings, target),
    documents: scopeEntitiesByCompany(state.documents, target),
    sources: scopeEntitiesByCompany(state.sources, target),
    chunks: scopeEntitiesByCompany(state.chunks, target),
    pendingUpdates: scopeEntitiesByCompany(state.pendingUpdates, target),
    conflictResolutions: scopeEntitiesByCompany(state.conflictResolutions, target),
  };
}

/** Counts total stored records for a given companyId (excluding archived unless requested). */
export function countCompanyRecords(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  opts?: { includeArchived?: boolean; includeSuperseded?: boolean },
): {
  total: number;
  verified: number;
  needsReview: number;
  proposed: number;
  superseded: number;
  archived: number;
  pendingUpdates: number;
  bySection: Record<string, number>;
} {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  const includeArchived = Boolean(opts?.includeArchived);
  const includeSuperseded = Boolean(opts?.includeSuperseded);
  const sections: Record<string, AnyCompanyKnowledgeEntity[]> = {
    companyProfiles: scoped.companyProfiles,
    departments: scoped.departments,
    positions: scoped.positions || [],
    reportingRelationships: scoped.reportingRelationships || [],
    members: scoped.members,
    memberAssignments: scoped.memberAssignments || [],
    authorityRules: scoped.authorityRules || [],
    sops: scoped.sops || [],
    policies: scoped.policies || [],
    approvalWorkflows: scoped.approvalWorkflows || [],
    brands: scoped.brands,
    brandGuidelines: scoped.brandGuidelines,
    products: scoped.products,
    services: scoped.services,
    customerSegments: scoped.customerSegments,
    competitors: scoped.competitors,
    businessObjectives: scoped.businessObjectives,
    businessStrategies: scoped.businessStrategies,
    businessMetrics: scoped.businessMetrics,
    performanceRecords: scoped.performanceRecords,
    documentFindings: scoped.documentFindings,
    documents: scoped.documents,
  };
  let total = 0;
  let verified = 0;
  let needsReview = 0;
  let proposed = 0;
  let superseded = 0;
  let archived = 0;
  const bySection: Record<string, number> = {};

  for (const [key, list] of Object.entries(sections)) {
    let secCount = 0;
    for (const item of list) {
      if (item.status === 'archived') {
        archived += 1;
        if (!includeArchived) continue;
      } else if (item.status === 'superseded') {
        superseded += 1;
        if (!includeSuperseded) continue;
      } else if (item.status === 'verified') {
        verified += 1;
      } else if (item.status === 'needs_review') {
        needsReview += 1;
      } else if (item.status === 'proposed') {
        proposed += 1;
      }
      total += 1;
      secCount += 1;
    }
    bySection[key] = secCount;
  }

  const pendingUpdates = (scoped.pendingUpdates || []).filter(
    (u) => u.status === 'pending' || u.status === 'deferred',
  ).length;

  return { total, verified, needsReview, proposed, superseded, archived, pendingUpdates, bySection };
}

/**
 * Governance Rule #9: Only explicit user actions can promote proposed/needs_review
 * company records to `verified`. AI callers must never invoke this.
 */
export function promoteEntityVerificationStatus<T extends AnyCompanyKnowledgeEntity>(
  entity: T,
  nextStatus: CompanyVerificationStatus,
  actor: { role: 'user'; userName: string },
): T {
  if (actor.role !== 'user' || !actor.userName.trim()) {
    throw new Error('Governance violation: only explicit user actions may change Company Knowledge verification status.');
  }
  if (
    entity.entityType === 'approval_workflow' &&
    nextStatus === 'verified' &&
    (entity.hasCircularEscalation || hasCircularApprovalWorkflow(entity.steps))
  ) {
    throw new Error(
      'Governance violation: cannot verify an ApprovalWorkflow containing an unresolved circular escalation loop. Correct the circular escalation first.',
    );
  }
  const now = new Date().toISOString();
  const updated: T = {
    ...entity,
    status: nextStatus,
    version: (entity.version || 1) + 1,
    updatedAt: now,
    ...(nextStatus === 'verified' ? { verifiedBy: actor.userName.trim(), verifiedAt: now } : {}),
  };
  if (updated.entityType === 'performance_record') {
    updated.verificationStatus = nextStatus;
  }
  return updated;
}

/**
 * Deterministic overlapping sliding-window chunker (Phase A2).
 * Guarantees 100% text coverage with zero silent truncation past 1,800 chars,
 * while preserving context across adjacent chunk boundaries.
 */
export function chunkTextSlidingWindow(
  text: string,
  opts?: { chunkSize?: number; overlap?: number },
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const chunkSize = Math.max(200, opts?.chunkSize ?? 1400);
  const overlap = Math.min(Math.floor(chunkSize / 3), Math.max(0, opts?.overlap ?? 200));
  if (clean.length <= chunkSize) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + chunkSize);
    if (end < clean.length) {
      // Prefer breaking on paragraph, newline, sentence, or whitespace boundary in the last 25% of the window
      const minBreak = start + Math.floor(chunkSize * 0.75);
      const windowSlice = clean.slice(minBreak, end);
      const breakIdx = Math.max(
        windowSlice.lastIndexOf('\n\n'),
        windowSlice.lastIndexOf('\n'),
        windowSlice.lastIndexOf('. '),
        windowSlice.lastIndexOf(' '),
      );
      if (breakIdx > 0) {
        end = minBreak + breakIdx + 1;
      }
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart;
  }
  return chunks;
}

export interface PositionReportsToResolution {
  managerPositionId?: string;
  ambiguous: boolean;
  conflictingManagerIds: string[];
  conflictingRelationshipIds: string[];
  source: 'canonical_relationship' | 'ambiguous_conflict' | 'legacy_fallback' | 'none';
}

function periodsOverlap(
  a: { effectiveDate?: string; validFrom?: string; validTo?: string },
  b: { effectiveDate?: string; validFrom?: string; validTo?: string },
): boolean {
  const aStart = a.validFrom || a.effectiveDate || '0000-01-01';
  const aEnd = a.validTo || '9999-12-31';
  const bStart = b.validFrom || b.effectiveDate || '0000-01-01';
  const bEnd = b.validTo || '9999-12-31';
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Canonical Reporting Line Resolver (Phase B1):
 * `ReportingRelationship[]` is the SOLE authoritative source of truth for reporting lines.
 * - Prefers active, currently effective `solid_line` `ReportingRelationship` (verified > needs_review > proposed).
 * - If 2+ overlapping active `solid_line` relationships at the top verification tier point to different managers,
 *   NEVER picks a manager arbitrarily — returns `{ managerPositionId: undefined, ambiguous: true, ... }`.
 * - Falls back to legacy `Position.reportsToPositionId` ONLY when zero `ReportingRelationship` records exist for that position.
 */
export function resolvePositionReportsTo(
  pos: Pick<Position, 'id' | 'companyId' | 'reportsToPositionId'>,
  relationships: readonly ReportingRelationship[] | undefined,
  opts?: { asOfDate?: string },
): PositionReportsToResolution {
  const allForPos = (relationships || []).filter(
    (r) => r.companyId === pos.companyId && r.subordinatePositionId === pos.id && r.relationType === 'solid_line',
  );
  if (allForPos.length === 0) {
    if (pos.reportsToPositionId) {
      return {
        managerPositionId: pos.reportsToPositionId,
        ambiguous: false,
        conflictingManagerIds: [],
        conflictingRelationshipIds: [],
        source: 'legacy_fallback',
      };
    }
    return {
      managerPositionId: undefined,
      ambiguous: false,
      conflictingManagerIds: [],
      conflictingRelationshipIds: [],
      source: 'none',
    };
  }
  const asOf = (opts?.asOfDate || '').trim();
  const active = allForPos.filter((r) => {
    if (r.status === 'archived' || r.status === 'superseded') return false;
    if (asOf) {
      const start = r.effectiveDate || r.validFrom;
      if (start && start > asOf) return false;
      if (r.validTo && r.validTo < asOf) return false;
    }
    return true;
  });
  if (active.length === 0) {
    return {
      managerPositionId: undefined,
      ambiguous: false,
      conflictingManagerIds: [],
      conflictingRelationshipIds: [],
      source: 'none',
    };
  }

  const rank = (s: CompanyVerificationStatus) => (s === 'verified' ? 0 : s === 'needs_review' ? 1 : 2);
  const bestRank = Math.min(...active.map((r) => rank(r.status)));
  const topTier = active.filter((r) => rank(r.status) === bestRank);

  // Check if any pair in topTier has differing managerPositionIds AND overlapping effective periods
  const conflictingRels = new Set<string>();
  const conflictingMgrs = new Set<string>();
  for (let i = 0; i < topTier.length; i++) {
    for (let j = i + 1; j < topTier.length; j++) {
      const a = topTier[i];
      const b = topTier[j];
      if (
        a.managerPositionId &&
        b.managerPositionId &&
        a.managerPositionId !== b.managerPositionId &&
        periodsOverlap(a, b)
      ) {
        conflictingRels.add(a.id);
        conflictingRels.add(b.id);
        conflictingMgrs.add(a.managerPositionId);
        conflictingMgrs.add(b.managerPositionId);
      }
    }
  }
  if (conflictingMgrs.size > 1) {
    return {
      managerPositionId: undefined,
      ambiguous: true,
      conflictingManagerIds: Array.from(conflictingMgrs),
      conflictingRelationshipIds: Array.from(conflictingRels),
      source: 'ambiguous_conflict',
    };
  }

  topTier.sort((a, b) => (b.effectiveDate || b.validFrom || '').localeCompare(a.effectiveDate || a.validFrom || ''));
  return {
    managerPositionId: topTier[0].managerPositionId,
    ambiguous: false,
    conflictingManagerIds: [],
    conflictingRelationshipIds: [],
    source: 'canonical_relationship',
  };
}

/** Convenience wrapper returning canonical managerPositionId, or `undefined` when absent OR ambiguous. */
export function resolvePositionReportsToId(
  pos: Pick<Position, 'id' | 'companyId' | 'reportsToPositionId'>,
  relationships: readonly ReportingRelationship[] | undefined,
  opts?: { asOfDate?: string },
): string | undefined {
  const res = resolvePositionReportsTo(pos, relationships, opts);
  return res.ambiguous ? undefined : res.managerPositionId;
}

export interface MemberAssignmentResolution {
  activeAssignments: MemberPositionAssignment[];
  hasConflictingPrimary: boolean;
  conflictingAssignmentIds: string[];
}

/**
 * Phase B2: Resolves active, currently effective member-to-position assignments for a member.
 * Supports multiple concurrent positions (e.g. primary + secondary/interim) while flagging
 * overlapping conflicting `primary` assignments for human review (never auto-resolves).
 */
export function resolveMemberActiveAssignments(
  memberId: string,
  companyId: string,
  assignments: readonly MemberPositionAssignment[] | undefined,
  opts?: { asOfDate?: string },
): MemberAssignmentResolution {
  const asOf = (opts?.asOfDate || '').trim();
  const active = (assignments || []).filter((a) => {
    if (a.companyId !== companyId || a.memberId !== memberId) return false;
    if (a.status === 'archived' || a.status === 'superseded') return false;
    if (asOf) {
      const start = a.effectiveDate || a.validFrom;
      if (start && start > asOf) return false;
      if (a.validTo && a.validTo < asOf) return false;
    }
    return true;
  });

  const primaries = active.filter((a) => a.assignmentType === 'primary' || a.isPrimary);
  const conflictingIds = new Set<string>();
  for (let i = 0; i < primaries.length; i++) {
    for (let j = i + 1; j < primaries.length; j++) {
      const a = primaries[i];
      const b = primaries[j];
      if (a.positionId !== b.positionId && periodsOverlap(a, b)) {
        conflictingIds.add(a.id);
        conflictingIds.add(b.id);
      }
    }
  }
  return {
    activeAssignments: active,
    hasConflictingPrimary: conflictingIds.size > 1,
    conflictingAssignmentIds: Array.from(conflictingIds),
  };
}

/** Phase B2: Resolves all active members holding a given position at `asOfDate` (supports multiple holders & vacant seats). */
export function resolvePositionHolderAssignments(
  positionId: string,
  companyId: string,
  assignments: readonly MemberPositionAssignment[] | undefined,
  opts?: { asOfDate?: string },
): MemberPositionAssignment[] {
  const asOf = (opts?.asOfDate || '').trim();
  return (assignments || []).filter((a) => {
    if (a.companyId !== companyId || a.positionId !== positionId) return false;
    if (a.status === 'archived' || a.status === 'superseded') return false;
    if (asOf) {
      const start = a.effectiveDate || a.validFrom;
      if (start && start > asOf) return false;
      if (a.validTo && a.validTo < asOf) return false;
    }
    return true;
  });
}

/**
 * Phase B3: Deterministic circular escalation detector for ApprovalWorkflow steps.
 * Returns the set of 0-based indices of steps participating in a self-escalation
 * or directed escalation cycle (e.g. A -> B -> A). Preserves all step data read-only.
 */
export function detectCircularApprovalStepIndices(
  steps: ReadonlyArray<{
    approverLabel?: string;
    approverPositionId?: string;
    approverMemberId?: string;
    escalationTarget?: string;
  }> | undefined,
): Set<number> {
  const norm = (s?: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const adj = new Map<string, Array<{ dst: string; idx: number }>>();
  const circularIndices = new Set<number>();

  (steps || []).forEach((st, idx) => {
    const src = norm(st.approverLabel || st.approverPositionId || st.approverMemberId);
    const dst = norm(st.escalationTarget);
    if (!src || !dst) return;
    if (src === dst) {
      circularIndices.add(idx);
    }
    const list = adj.get(src) || [];
    list.push({ dst, idx });
    adj.set(src, list);
  });

  // For every edge (src -> dst, idx), check whether src is reachable from dst.
  for (const [src, edges] of adj.entries()) {
    for (const { dst, idx } of edges) {
      if (src === dst) {
        circularIndices.add(idx);
        continue;
      }
      const stack = [dst];
      const visited = new Set<string>();
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (cur === src) {
          circularIndices.add(idx);
          break;
        }
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (const nxt of adj.get(cur) || []) {
          stack.push(nxt.dst);
        }
      }
    }
  }
  return circularIndices;
}

/**
 * Phase B3: Deterministic circular workflow detector for ApprovalWorkflow steps.
 * Detects self-escalation (approver escalates to themselves) or escalation cycle (A -> B -> A).
 */
export function hasCircularApprovalWorkflow(
  steps: ReadonlyArray<{
    approverLabel?: string;
    approverPositionId?: string;
    approverMemberId?: string;
    escalationTarget?: string;
  }> | undefined,
): boolean {
  return detectCircularApprovalStepIndices(steps).size > 0;
}

/**
 * Phase B3: Detects overlapping active non-superseded SOP or Policy versions.
 * Guarantees:
 * - Strict company isolation (filters by companyId).
 * - Never compares SOP vs Policy (enforces entityType match when present).
 * - Matching codes with overlapping periods are flagged.
 * - Matching titles WITH DIFFERENT explicit codes are distinct documents and NEVER flagged.
 * - Superseded and archived versions are excluded.
 * - When `opts.asOfDate` is provided, future-effective (`start > asOfDate`) and expired
 *   (`validTo < asOfDate`) records are excluded from current-effective comparisons.
 */
export function detectOverlappingGovernanceIds<
  T extends {
    id: string;
    companyId: string;
    entityType?: 'sop' | 'policy' | string;
    title: string;
    status: CompanyVerificationStatus;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
    sopCode?: string;
    policyCode?: string;
  },
>(items: readonly T[] | undefined, companyId: string, opts?: { asOfDate?: string }): Set<string> {
  const asOf = (opts?.asOfDate || '').trim();
  const active = (items || []).filter((x) => {
    if (x.companyId !== companyId) return false;
    if (x.status === 'archived' || x.status === 'superseded') return false;
    if (asOf) {
      const start = x.effectiveDate || x.validFrom;
      if (start && start > asOf) return false;
      if (x.validTo && x.validTo < asOf) return false;
    }
    return true;
  });
  const norm = (s?: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const conflicting = new Set<string>();
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      // Never compare SOP against Policy even if caller passes a mixed array
      if (a.entityType && b.entityType && a.entityType !== b.entityType) continue;
      const codeA = norm(a.sopCode || a.policyCode);
      const codeB = norm(b.sopCode || b.policyCode);
      // Distinct explicit codes identify distinct governance documents even if titles match
      if (codeA && codeB && codeA !== codeB) continue;
      const sameCode = Boolean(codeA && codeB && codeA === codeB);
      const sameTitle = Boolean(norm(a.title) && norm(a.title) === norm(b.title));
      if ((sameCode || sameTitle) && periodsOverlap(a, b)) {
        conflicting.add(a.id);
        conflicting.add(b.id);
      }
    }
  }
  return conflicting;
}

/** Helper to index structured Company Knowledge entities into searchable chunks (pure, deterministic). */
export function buildCompanyKnowledgeChunks(
  state: CompanyKnowledgeState,
  companyId: string,
  opts?: { asOfDate?: string },
): CompanyKnowledgeChunk[] {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  const out: CompanyKnowledgeChunk[] = [];
  const pushChunk = (
    entity: AnyCompanyKnowledgeEntity,
    title: string,
    sectionHeading: string,
    body: string,
    brandId?: string,
    documentId?: string,
  ) => {
    const trimmed = body.trim();
    if (!trimmed) return;
    const entityRole = resolveEntityRole(entity);
    const dataScope = resolveDataScope(entity);
    const externalTag = !isInternalPrimaryRecord(entity)
      ? `EXTERNAL BUSINESS CONTEXT | Role: ${entityRole}${entity.subjectCompanyName ? ` | Subject: ${entity.subjectCompanyName}` : entity.subjectCompanyKey ? ` | SubjectKey: ${entity.subjectCompanyKey}` : ''}${entity.interCompanyRelation ? ` | Relation: ${entity.interCompanyRelation}` : ''}`
      : '';
    const provenanceTail = [
      externalTag,
      entity.informationClass ? `Class: ${entity.informationClass}` : '',
      entity.effectiveDate ? `Effective: ${entity.effectiveDate}` : '',
      entity.validFrom || entity.validTo ? `Valid: ${entity.validFrom || '?'}..${entity.validTo || 'present'}` : '',
      entity.status === 'superseded' ? 'Lifecycle: Superseded (historical version)' : '',
      entity.isHistorical ? 'Temporal: Historical Fact (not current)' : '',
      entity.documentName ? `Source Document: ${entity.documentName}${entity.sourceLocation ? ` (${entity.sourceLocation})` : ''}` : '',
      entity.sourceExcerpt ? `Excerpt: "${entity.sourceExcerpt.slice(0, 260)}"` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const fullContent = provenanceTail ? `${trimmed}\n[${provenanceTail}]` : trimmed;
    out.push({
      id: `ck-chunk-${entity.id}`,
      companyId: entity.companyId,
      entityType: 'knowledge_chunk',
      entityRole: entity.entityRole,
      dataScope: entity.dataScope,
      subjectCompanyKey: entity.subjectCompanyKey,
      subjectCompanyName: entity.subjectCompanyName,
      interCompanyRelation: entity.interCompanyRelation,
      parentEntityId: entity.id,
      parentEntityType: entity.entityType,
      brandId,
      documentId: documentId || entity.documentId,
      documentName: entity.documentName,
      sourceLocation: entity.sourceLocation,
      title,
      sectionHeading,
      content: fullContent,
      tokenEstimate: Math.max(1, Math.ceil(fullContent.length / 4)),
      chunkIndex: 0,
      sourceId: entity.sourceId,
      sourceType: entity.sourceType,
      status: entity.status,
      confidence: entity.confidence,
      isHistorical: entity.isHistorical || entity.status === 'superseded',
      effectiveDate: entity.effectiveDate,
      validFrom: entity.validFrom,
      validTo: entity.validTo,
      supersedesId: entity.supersedesId,
      supersededById: entity.supersededById,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
      version: entity.version,
    });
  };

  for (const cp of scoped.companyProfiles) {
    pushChunk(
      cp,
      cp.name,
      'Company Profile',
      [cp.description, cp.industry && `Industry: ${cp.industry}`, cp.businessModel && `Business Model: ${cp.businessModel}`, cp.mission && `Mission: ${cp.mission}`, cp.vision && `Vision: ${cp.vision}`]
        .filter(Boolean)
        .join('\n'),
    );
  }
  const deptNameById = new Map<string, string>(
    scoped.departments.map((d) => [d.id, d.name]),
  );
  const posTitleById = new Map<string, string>(
    (scoped.positions || []).map((p) => [p.id, p.title]),
  );
  const resolveDeptLabel = (deptId?: string): string => {
    if (!deptId) return '';
    return deptNameById.get(deptId) || `[UNRESOLVED REFERENCE: ${deptId}]`;
  };
  const resolvePosLabel = (posId?: string): string => {
    if (!posId) return '';
    return posTitleById.get(posId) || `[UNRESOLVED REFERENCE: ${posId}]`;
  };

  for (const d of scoped.departments) {
    const parentLabel = resolveDeptLabel(d.parentDepartmentId);
    const headPosLabel = resolvePosLabel(d.headPositionId);
    const title = parentLabel ? `${d.name} (Parent: ${parentLabel})` : d.name;
    pushChunk(
      d,
      title,
      'Department',
      [
        `Department: ${d.name}${d.code ? ` (${d.code})` : ''}`,
        parentLabel ? `Parent Department: ${parentLabel}` : '',
        headPosLabel ? `Head Position: ${headPosLabel}` : '',
        d.description || '',
        d.responsibilities?.length ? `Responsibilities: ${d.responsibilities.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      d.documentId,
    );
  }
  for (const pos of scoped.positions || []) {
    const deptLabel = resolveDeptLabel(pos.departmentId);
    const repRes = resolvePositionReportsTo(pos, scoped.reportingRelationships);
    const reportsToLabel = repRes.ambiguous
      ? `[AMBIGUOUS / CONFLICT — requires human review: ${repRes.conflictingManagerIds.map((id) => resolvePosLabel(id)).join(' vs ')}]`
      : resolvePosLabel(repRes.managerPositionId);
    const summaryParts = [
      pos.title,
      deptLabel ? `Department: ${deptLabel}` : '',
      pos.level ? `Level: ${pos.level}` : '',
      reportsToLabel ? `Reports To: ${reportsToLabel}` : '',
      pos.aliases?.length ? `Aliases: ${pos.aliases.join(', ')}` : '',
      pos.description || '',
      pos.responsibilities?.length ? `Responsibilities: ${pos.responsibilities.join('; ')}` : '',
      pos.accountabilities?.length ? `Accountabilities: ${pos.accountabilities.join('; ')}` : '',
      pos.decisionScope?.length ? `Decision Scope: ${pos.decisionScope.join('; ')}` : '',
    ].filter(Boolean);
    pushChunk(pos, pos.title, 'Position', summaryParts.join(' | '), undefined, pos.documentId);
  }
  for (const rel of scoped.reportingRelationships || []) {
    const subLabel = rel.subordinatePositionId
      ? resolvePosLabel(rel.subordinatePositionId)
      : rel.subordinateMemberId || '[UNRESOLVED SUBORDINATE]';
    const mgrLabel = rel.managerPositionId
      ? resolvePosLabel(rel.managerPositionId)
      : rel.managerMemberId || '[UNRESOLVED MANAGER]';
    const deptLabel = resolveDeptLabel(rel.departmentId);
    const title = `${subLabel} -> ${mgrLabel} (${rel.relationType})`;
    const body = [
      `${subLabel} reports to ${mgrLabel}`,
      `Relation: ${rel.relationType}`,
      deptLabel ? `Department: ${deptLabel}` : '',
      rel.description || '',
    ]
      .filter(Boolean)
      .join(' | ');
    pushChunk(rel, title, 'Reporting Relationship', body, undefined, rel.documentId);
  }
  const memberNameById = new Map<string, string>(
    scoped.members.map((m) => [m.id, m.name]),
  );
  const resolveMemberLabel = (memberId?: string): string => {
    if (!memberId) return '';
    return memberNameById.get(memberId) || `[UNRESOLVED REFERENCE: ${memberId}]`;
  };

  for (const m of scoped.members) {
    const deptLabel = resolveDeptLabel(m.departmentId);
    const assignRes = resolveMemberActiveAssignments(m.id, m.companyId, scoped.memberAssignments);
    const assignedPosLabels = assignRes.activeAssignments.map((a) => resolvePosLabel(a.positionId)).filter(Boolean);
    pushChunk(
      m,
      `${m.name}${m.role ? ` (${m.role})` : ''}`,
      'Organization Member',
      [
        `Member: ${m.name}`,
        m.aliases?.length ? `Aliases: ${m.aliases.join(', ')}` : '',
        m.employeeId ? `Employee ID: ${m.employeeId}` : '',
        m.role ? `Role: ${m.role}` : '',
        deptLabel ? `Department: ${deptLabel}` : '',
        assignedPosLabels.length
          ? `Positions: ${assignedPosLabels.join(', ')}${assignRes.hasConflictingPrimary ? ' [CONFLICTING PRIMARY ASSIGNMENTS — requires human review]' : ''}`
          : '',
        m.employmentStatus ? `Employment Status: ${m.employmentStatus}` : '',
        m.description || '',
        m.responsibilities?.length ? `Responsibilities: ${m.responsibilities.join('; ')}` : '',
        m.accountabilities?.length ? `Accountabilities: ${m.accountabilities.join('; ')}` : '',
        m.decisionScope?.length ? `Decision Scope: ${m.decisionScope.join('; ')}` : '',
        m.approvalAuthority ? `Authority: ${m.approvalAuthority}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      m.documentId,
    );
  }
  for (const a of scoped.memberAssignments || []) {
    const memLabel = resolveMemberLabel(a.memberId);
    const posLabel = resolvePosLabel(a.positionId);
    const deptLabel = resolveDeptLabel(a.departmentId);
    const assignType = a.assignmentType || (a.isPrimary ? 'primary' : 'assigned');
    pushChunk(
      a,
      `${memLabel} -> ${posLabel} (${assignType})`,
      'Member Position Assignment',
      [
        `${memLabel} holds position ${posLabel}`,
        `Assignment Type: ${assignType}`,
        deptLabel ? `Department: ${deptLabel}` : '',
        a.description || '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      a.documentId,
    );
  }
  for (const ar of scoped.authorityRules || []) {
    const holderParts = [
      ar.holderMemberId ? `Member: ${resolveMemberLabel(ar.holderMemberId)}` : '',
      ar.holderPositionId ? `Position: ${resolvePosLabel(ar.holderPositionId)}` : '',
      ar.departmentId ? `Department: ${resolveDeptLabel(ar.departmentId)}` : '',
    ].filter(Boolean);
    const limitStr =
      ar.minAmount !== undefined || ar.maxAmount !== undefined
        ? `Limit: ${ar.minAmount !== undefined ? ar.minAmount : 0}..${ar.maxAmount !== undefined ? ar.maxAmount : 'unlimited'}${ar.currency ? ` ${ar.currency}` : ''}`
        : '';
    pushChunk(
      ar,
      `${ar.title} (${ar.authorityType})`,
      'Decision Authority',
      [
        `Authority: ${ar.title} (${ar.authorityType})`,
        holderParts.length ? holderParts.join(' | ') : 'Holder: [UNSPECIFIED — requires review]',
        `Scope: ${ar.scope}`,
        limitStr,
        ar.conditions?.length ? `Conditions: ${ar.conditions.join('; ')}` : '',
        ar.escalationTarget ? `Escalation: ${ar.escalationTarget}` : '',
        ar.isAmbiguous ? '[AMBIGUOUS AUTHORITY — requires human review]' : '',
        ar.description || '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      ar.documentId,
    );
  }

  const authorityTitleById = new Map<string, string>(
    (scoped.authorityRules || []).map((a) => [a.id, a.title]),
  );
  const policyTitleById = new Map<string, string>(
    (scoped.policies || []).map((p) => [p.id, p.policyCode ? `${p.policyCode} — ${p.title}` : p.title]),
  );
  const sopTitleById = new Map<string, string>(
    (scoped.sops || []).map((s) => [s.id, s.sopCode ? `${s.sopCode} — ${s.title}` : s.title]),
  );
  const overlappingSopIds = detectOverlappingGovernanceIds(scoped.sops, companyId, opts);
  const overlappingPolicyIds = detectOverlappingGovernanceIds(scoped.policies, companyId, opts);

  for (const sop of scoped.sops || []) {
    const deptLabels = (sop.departmentIds || []).map((id) => resolveDeptLabel(id)).filter(Boolean);
    const posLabels = (sop.applicablePositionIds || []).map((id) => resolvePosLabel(id)).filter(Boolean);
    const respLabels = (sop.responsiblePositionIds || []).map((id) => resolvePosLabel(id)).filter(Boolean);
    const acctLabels = (sop.accountablePositionIds || []).map((id) => resolvePosLabel(id)).filter(Boolean);
    const authLabels = (sop.requiredAuthorityRuleIds || []).map((id) => authorityTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const polLabels = (sop.relatedPolicyIds || []).map((id) => policyTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const orderedSteps = [...(sop.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    const stepsText = orderedSteps
      .map((st) => {
        const owner = st.responsiblePositionId ? resolvePosLabel(st.responsiblePositionId) : st.responsibleLabel || '';
        return `Step ${st.stepNumber}: ${st.description}${owner ? ` [Responsible: ${owner}]` : ''}${st.requiredApproval ? ` [Approval: ${st.requiredApproval}]` : ''}${st.escalationCondition ? ` [Escalation: ${st.escalationCondition}]` : ''}`;
      })
      .join(' ; ');
    pushChunk(
      sop,
      sop.sopCode ? `${sop.sopCode} — ${sop.title}` : sop.title,
      'Standard Operating Procedure (SOP)',
      [
        `SOP: ${sop.title}${sop.sopCode ? ` (${sop.sopCode})` : ''}${sop.versionLabel ? ` | Version: ${sop.versionLabel}` : ''}`,
        sop.purpose ? `Purpose: ${sop.purpose}` : '',
        sop.scope ? `Scope: ${sop.scope}` : '',
        deptLabels.length ? `Departments: ${deptLabels.join(', ')}` : '',
        posLabels.length ? `Applicable Positions: ${posLabels.join(', ')}` : '',
        respLabels.length ? `Responsible: ${respLabels.join(', ')}` : '',
        acctLabels.length ? `Accountable: ${acctLabels.join(', ')}` : '',
        authLabels.length ? `Required Authorities: ${authLabels.join(', ')}` : '',
        polLabels.length ? `Related Policies: ${polLabels.join(', ')}` : '',
        sop.reviewDate ? `Review Date: ${sop.reviewDate}` : '',
        stepsText ? `Steps: ${stepsText}` : '',
        sop.unresolvedReferences?.length ? `[UNRESOLVED REFERENCES: ${sop.unresolvedReferences.join('; ')}]` : '',
        overlappingSopIds.has(sop.id) ? '[OVERLAPPING ACTIVE SOP VERSION CONFLICT — requires human review]' : '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      sop.sourceDocumentId || sop.documentId,
    );
  }

  for (const pol of scoped.policies || []) {
    const deptLabels = (pol.applicableDepartmentIds || []).map((id) => resolveDeptLabel(id)).filter(Boolean);
    const posLabels = (pol.applicablePositionIds || []).map((id) => resolvePosLabel(id)).filter(Boolean);
    const sopLabels = (pol.relatedSopIds || []).map((id) => sopTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const authLabels = (pol.relatedAuthorityRuleIds || []).map((id) => authorityTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    pushChunk(
      pol,
      pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title,
      pol.isRecommendationOnly ? 'Company Guideline / Recommendation (Non-Mandatory)' : 'Company Policy',
      [
        `Policy: ${pol.title}${pol.policyCode ? ` (${pol.policyCode})` : ''}${pol.category ? ` [${pol.category}]` : ''}${pol.versionLabel ? ` | Version: ${pol.versionLabel}` : ''}`,
        pol.scope ? `Scope: ${pol.scope}` : '',
        deptLabels.length ? `Departments: ${deptLabels.join(', ')}` : '',
        posLabels.length ? `Positions: ${posLabels.join(', ')}` : '',
        pol.policyStatements?.length ? `Mandatory Policy Statements: ${pol.policyStatements.join('; ')}` : '',
        pol.recommendations?.length ? `Recommendations (Non-Mandatory): ${pol.recommendations.join('; ')}` : '',
        pol.enforcementNotes ? `Enforcement: ${pol.enforcementNotes}` : '',
        sopLabels.length ? `Related SOPs: ${sopLabels.join(', ')}` : '',
        authLabels.length ? `Related Authorities: ${authLabels.join(', ')}` : '',
        pol.reviewDate ? `Review Date: ${pol.reviewDate}` : '',
        pol.unresolvedReferences?.length ? `[UNRESOLVED REFERENCES: ${pol.unresolvedReferences.join('; ')}]` : '',
        overlappingPolicyIds.has(pol.id) ? '[OVERLAPPING ACTIVE POLICY VERSION CONFLICT — requires human review]' : '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      pol.sourceDocumentId || pol.documentId,
    );
  }

  for (const wf of scoped.approvalWorkflows || []) {
    const deptLabel = resolveDeptLabel(wf.departmentId);
    const authLabels = (wf.requiredAuthorityRuleIds || []).map((id) => authorityTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const sopLabels = (wf.relatedSopIds || []).map((id) => sopTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const polLabels = (wf.relatedPolicyIds || []).map((id) => policyTitleById.get(id) || `[UNRESOLVED REFERENCE: ${id}]`);
    const orderedSteps = [...(wf.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    const circularStepIdx = detectCircularApprovalStepIndices(orderedSteps);
    const isCircularWorkflow = Boolean(wf.hasCircularEscalation || circularStepIdx.size > 0);
    const stepsText = orderedSteps
      .map((st, idx) => {
        const approver = st.approverMemberId
          ? resolveMemberLabel(st.approverMemberId)
          : st.approverPositionId
            ? resolvePosLabel(st.approverPositionId)
            : st.approverLabel || '[UNSPECIFIED APPROVER]';
        const authRef = st.authorityRuleId ? authorityTitleById.get(st.authorityRuleId) || `[UNRESOLVED REFERENCE: ${st.authorityRuleId}]` : '';
        const stepCircular = Boolean(st.isCircularEscalation || circularStepIdx.has(idx));
        return `Step ${st.stepNumber}: ${st.action} -> Approver: ${approver}${authRef ? ` (Authority: ${authRef})` : ''}${st.condition ? ` [If: ${st.condition}]` : ''}${st.escalationTarget ? ` [Escalation: ${st.escalationTarget}]` : ''}${st.isFinalApproval ? ' [FINAL APPROVAL]' : ''}${stepCircular ? ' [CIRCULAR ESCALATION — invalid loop, original target preserved]' : ''}${st.isAmbiguousApprover ? ' [AMBIGUOUS APPROVER — requires human review]' : ''}`;
      })
      .join(' ; ');
    pushChunk(
      wf,
      wf.title,
      'Approval Workflow',
      [
        `Approval Workflow: ${wf.title}${wf.workflowType ? ` (${wf.workflowType})` : ''}`,
        wf.triggerCondition ? `Trigger: ${wf.triggerCondition}` : '',
        wf.scope ? `Scope: ${wf.scope}` : '',
        deptLabel ? `Department: ${deptLabel}` : '',
        stepsText ? `Steps: ${stepsText}` : '',
        wf.escalationConditions?.length ? `Escalations: ${wf.escalationConditions.join('; ')}` : '',
        authLabels.length ? `Authorities: ${authLabels.join(', ')}` : '',
        sopLabels.length ? `Related SOPs: ${sopLabels.join(', ')}` : '',
        polLabels.length ? `Related Policies: ${polLabels.join(', ')}` : '',
        isCircularWorkflow
          ? '[CIRCULAR ESCALATION CONFLICT — invalid approval chain, NOT verified, requires explicit human correction]'
          : '',
        wf.unresolvedReferences?.length ? `[UNRESOLVED REFERENCES: ${wf.unresolvedReferences.join('; ')}]` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      undefined,
      wf.sourceDocumentId || wf.documentId,
    );
  }
  for (const b of scoped.brands) {
    pushChunk(b, b.name, 'Brand', [b.description, b.positioning && `Positioning: ${b.positioning}`, b.tagline && `Tagline: ${b.tagline}`, b.targetMarket && `Target Market: ${b.targetMarket}`].filter(Boolean).join('\n'), b.id);
  }
  for (const g of scoped.brandGuidelines) {
    pushChunk(g, g.title, 'Brand Guideline', [g.description, g.toneOfVoice && `Tone: ${g.toneOfVoice}`, g.visualIdentityNotes, g.doRules?.length && `Do: ${g.doRules.join('; ')}`, g.dontRules?.length && `Don't: ${g.dontRules.join('; ')}`].filter(Boolean).join('\n'), g.brandId);
  }
  const brandNameById = new Map<string, string>(
    scoped.brands.map((b) => [b.id, b.name]),
  );
  const brandLabelOf = (brandId?: string): string => (brandId ? brandNameById.get(brandId) || '' : '');

  for (const p of scoped.products) {
    const bName = brandLabelOf(p.brandId);
    pushChunk(
      p,
      bName ? `${p.name} (${bName})` : p.name,
      'Product',
      [
        bName && `Brand: ${bName}`,
        p.description,
        p.category && `Category: ${p.category}`,
        p.priceRange && `Price: ${p.priceRange}`,
        p.keyBenefits?.join('; '),
      ]
        .filter(Boolean)
        .join('\n'),
      p.brandId,
      p.documentId,
    );
  }
  for (const s of scoped.services) {
    const bName = brandLabelOf(s.brandId);
    pushChunk(
      s,
      bName ? `${s.name} (${bName})` : s.name,
      'Service',
      [
        bName && `Brand: ${bName}`,
        s.description,
        s.category && `Category: ${s.category}`,
        s.deliveryModel,
        s.pricingModel,
      ]
        .filter(Boolean)
        .join('\n'),
      s.brandId,
      s.documentId,
    );
  }
  for (const seg of scoped.customerSegments) {
    pushChunk(seg, seg.name, 'Customer Segment', [seg.description, seg.demographics, seg.behaviors, seg.painPoints?.join('; ')].filter(Boolean).join('\n'), seg.brandId);
  }
  for (const comp of scoped.competitors) {
    pushChunk(comp, comp.name, 'Competitor', [comp.description, comp.marketPosition, comp.strengths?.join('; '), comp.weaknesses?.join('; ')].filter(Boolean).join('\n'), comp.brandId);
  }
  for (const obj of scoped.businessObjectives) {
    pushChunk(obj, obj.title, 'Business Objective', [obj.description, obj.timeframe && `Timeframe: ${obj.timeframe}`, obj.targetSummary].filter(Boolean).join('\n'), obj.brandId);
  }
  for (const st of scoped.businessStrategies) {
    pushChunk(st, st.title, 'Business Strategy', [st.description, st.strategicPillars?.join('; '), st.channelFocus?.join(', '), st.constraints?.join('; ')].filter(Boolean).join('\n'), st.brandId);
  }
  for (const bm of scoped.businessMetrics) {
    pushChunk(bm, bm.name, 'Business Metric', [bm.description, `Unit: ${bm.unit}`, bm.formula && `Formula: ${bm.formula}`, bm.dataSourceSystem && `Source: ${bm.dataSourceSystem}`].filter(Boolean).join('\n'), bm.brandId);
  }
  for (const pr of scoped.performanceRecords) {
    const bName = pr.brandName || brandLabelOf(pr.brandId);
    const natureTag = pr.isAggregate
      ? `[AGGREGATE TOTAL — DO NOT SUM WITH INDIVIDUAL BRAND/SHOP COMPONENTS | Nature: ${pr.recordNature || 'source_reported_aggregate'}${pr.componentRecordIds?.length ? ` | Components: ${pr.componentRecordIds.length} linked records` : ''}]`
      : pr.recordNature === 'unconfirmed'
        ? '[UNCONFIRMED ATTRIBUTION/VALUE]'
        : pr.isEstimate || pr.recordNature === 'estimated'
          ? '[ESTIMATE]'
          : '[SOURCE ACTUAL — COMPONENT]';
    pushChunk(
      pr,
      `${pr.metric}${bName ? ` — ${bName}` : ''} (${pr.periodStart} – ${pr.periodEnd})`,
      pr.isAggregate ? 'Historical Business Performance (Aggregate Total)' : 'Historical Business Performance',
      `${pr.metric}${bName ? ` (${bName})` : ''}: ${pr.value} ${pr.unit} | Period: ${pr.periodStart} to ${pr.periodEnd} | ${natureTag} | Source: ${pr.source} | Verification: ${pr.verificationStatus}${pr.description ? ` | Notes: ${pr.description}` : ''}`,
      pr.brandId,
      pr.documentId,
    );
  }
  for (const fn of scoped.documentFindings) {
    const isExt = !isInternalPrimaryRecord(fn);
    pushChunk(
      fn,
      isExt && fn.subjectCompanyName ? `[External Context: ${fn.subjectCompanyName}] ${fn.title}` : fn.title,
      isExt
        ? `External Business Context (${fn.contextCategory || fn.informationClass})`
        : `Document Finding (${fn.informationClass})`,
      [
        fn.summary,
        fn.description && fn.description !== fn.summary ? fn.description : '',
        fn.contextCategory ? `Context Category: ${fn.contextCategory}` : '',
        fn.subjectCompanyName ? `Subject Entity: ${fn.subjectCompanyName}` : '',
        fn.interCompanyRelation ? `Inter-Company Relation: ${fn.interCompanyRelation}` : '',
        fn.periodLabel ? `Period: ${fn.periodLabel}` : '',
        fn.relatedEntities?.length ? `Related: ${fn.relatedEntities.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      fn.brandId,
      fn.documentId,
    );
  }
  for (const doc of scoped.documents) {
    if (doc.status === 'archived') continue;
    const docStatus: CompanyVerificationStatus =
      doc.lifecycleStatus === 'superseded' || doc.status === 'superseded' ? 'superseded' : doc.status;
    let docChunkCounter = 0;
    const pushDocWindowChunk = (
      secLocation: string,
      secHeading: string | undefined,
      chunkBody: string,
      windowIdx: number,
      totalWindows: number,
      secIdx: number,
    ) => {
      const partLabel = totalWindows > 1 ? ` (Part ${windowIdx + 1}/${totalWindows})` : '';
      const header = secHeading ? `${secHeading}\n` : '';
      const provLine = [
        `Source Document: ${doc.fileName} (${secLocation}${partLabel})`,
        doc.effectiveDate ? `Effective: ${doc.effectiveDate}` : '',
        doc.documentDate ? `Document Date: ${doc.documentDate}` : '',
        docStatus === 'superseded' ? 'Lifecycle: Superseded (historical document)' : '',
      ]
        .filter(Boolean)
        .join(' | ');
      const body = `${header}${chunkBody}\n[${provLine}]`;
      out.push({
        id: totalWindows > 1 ? `ck-chunk-${doc.id}-sec-${secIdx}-w-${windowIdx}` : `ck-chunk-${doc.id}-sec-${secIdx}`,
        companyId: doc.companyId,
        entityType: 'knowledge_chunk',
        parentEntityId: doc.id,
        parentEntityType: 'company_document',
        brandId: doc.brandId,
        documentId: doc.id,
        documentName: doc.fileName,
        sourceLocation: `${secLocation}${partLabel}`,
        title: `${doc.title || doc.fileName} — ${secLocation}${partLabel}`,
        sectionHeading: secHeading || secLocation,
        content: body,
        tokenEstimate: Math.max(1, Math.ceil(body.length / 4)),
        chunkIndex: docChunkCounter++,
        sourceId: doc.sourceId,
        sourceType: doc.sourceType,
        status: docStatus,
        confidence: doc.confidence,
        isHistorical: doc.isHistorical || docStatus === 'superseded',
        effectiveDate: doc.effectiveDate,
        validFrom: doc.validFrom || doc.effectiveDate,
        validTo: doc.validTo,
        supersedesId: doc.supersedesDocId,
        supersededById: doc.supersededByDocId,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        version: doc.version,
      });
    };

    if (doc.extractedSections?.length) {
      doc.extractedSections.forEach((sec, secIdx) => {
        const secText = (sec.text || '').trim();
        if (!secText) return;
        const windows = chunkTextSlidingWindow(secText, { chunkSize: 1400, overlap: 200 });
        windows.forEach((win, wIdx) => {
          pushDocWindowChunk(sec.location || `Section ${secIdx + 1}`, sec.heading, win, wIdx, windows.length, secIdx);
        });
      });
    } else if (doc.rawText?.trim()) {
      const windows = chunkTextSlidingWindow(doc.rawText.trim(), { chunkSize: 1400, overlap: 200 });
      windows.forEach((win, wIdx) => {
        pushDocWindowChunk('Document', doc.title || doc.fileName, win, wIdx, windows.length, 0);
      });
    }
  }
  // Include any pre-indexed custom chunks strictly belonging to this companyId ONLY if their parent entity still exists & is active
  const activeParentIds = new Set<string>(out.map((c) => c.parentEntityId));
  for (const c of scoped.chunks) {
    if (!out.some((x) => x.id === c.id) && activeParentIds.has(c.parentEntityId)) {
      out.push(c);
    }
  }
  return out;
}
