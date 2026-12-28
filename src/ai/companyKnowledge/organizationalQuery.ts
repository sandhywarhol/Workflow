/**
 * Phase B4 — Organizational Retrieval & Deterministic Knowledge Graph Query Engine
 *
 * Pure, local-first, deterministic relationship-aware query engine over Company Knowledge.
 * - Strictly company-scoped (`companyId`) at every traversal step.
 * - Uses ONLY existing canonical relationship sources:
 *     - ReportingRelationship (sole source of truth for reporting lines)
 *     - MemberPositionAssignment (canonical source for member-to-position assignments)
 *     - AuthorityRule (documented decision/approval/budget authority)
 *     - CompanySop, CompanyPolicy, ApprovalWorkflow (with full provenance & lifecycle)
 * - Supports controlled Indonesian–English bilingual normalization while preserving
 *   proper names and document codes verbatim.
 * - Enforces temporal validity (`effectiveDate`, `validFrom`, `validTo`, `superseded`)
 *   and NEVER uses upload date (`createdAt`) as a substitute for effective date.
 * - Preserves epistemic status, source provenance, revision history, ambiguity,
 *   and missing-information honesty (NEVER invents links or auto-resolves conflicts).
 */
import {
  detectCircularApprovalStepIndices,
  detectOverlappingGovernanceIds,
  getCompanyScopedKnowledge,
  hasCircularApprovalWorkflow,
  isInternalPrimaryRecord,
  resolveMemberActiveAssignments,
  resolvePositionHolderAssignments,
  resolvePositionReportsTo,
} from './storage';
import {
  detectCompanyKnowledgeConflicts,
  type CompanyKnowledgeConflictRecord,
} from './conflictDetection';
import type {
  AnyCompanyKnowledgeEntity,
  ApprovalWorkflow,
  AuthorityRule,
  CompanyEntityType,
  CompanyKnowledgeState,
  CompanyPolicy,
  CompanySop,
  CompanyVerificationStatus,
  Department,
  OrganizationMember,
  Position,
  ReportingRelationship,
} from './types';

// ============================================================================
// 1. CONTROLLED BILINGUAL SYNONYM DICTIONARY (ISOLATED & TESTABLE)
// ============================================================================

export type OrgConcept =
  | 'reporting_line'
  | 'direct_reports'
  | 'responsibility'
  | 'accountability'
  | 'authority'
  | 'approval_workflow'
  | 'policy'
  | 'sop'
  | 'department'
  | 'position'
  | 'member'
  | 'temporal'
  | 'conflict';

export type OrgQueryIntent =
  | 'organization_structure'
  | 'people_responsibilities'
  | 'decision_authority'
  | 'sop_policy'
  | 'conflict_governance'
  | 'cross_entity'
  | 'general_org';

export interface BilingualSynonymEntry {
  concept: OrgConcept;
  indonesian: readonly string[];
  english: readonly string[];
}

export const BILINGUAL_ORG_SYNONYMS: readonly BilingualSynonymEntry[] = [
  {
    concept: 'reporting_line',
    indonesian: ['atasan', 'melapor', 'lapor ke', 'garis pelaporan', 'struktur pelaporan', 'pimpinan langsung', 'bos', 'manajer'],
    english: ['manager', 'supervisor', 'reports to', 'report to', 'reporting line', 'reporting structure', 'boss', 'head of', 'leads', 'leader'],
  },
  {
    concept: 'direct_reports',
    indonesian: ['bawahan', 'bawahan langsung', 'tim di bawah', 'melapor kepada'],
    english: ['direct report', 'direct reports', 'subordinate', 'subordinates', 'reports under'],
  },
  {
    concept: 'responsibility',
    indonesian: ['tanggung jawab', 'bertanggung jawab', 'tugas', 'ruang lingkup kerja'],
    english: ['responsibility', 'responsibilities', 'responsible', 'duties', 'owns'],
  },
  {
    concept: 'accountability',
    indonesian: ['akuntabilitas', 'akuntabel', 'penanggung jawab'],
    english: ['accountability', 'accountabilities', 'accountable'],
  },
  {
    concept: 'authority',
    indonesian: ['kewenangan', 'wewenang', 'otoritas', 'berwenang', 'batas anggaran', 'otorisasi'],
    english: ['authority', 'authorized', 'budget authority', 'decision authority', 'signing limit', 'delegation'],
  },
  {
    concept: 'approval_workflow',
    indonesian: ['persetujuan', 'menyetujui', 'disetujui', 'pemberi persetujuan', 'alur persetujuan', 'persetujuan final', 'eskalasi'],
    english: ['approval', 'approve', 'approves', 'approver', 'approval workflow', 'final approval', 'escalation', 'sign-off', 'signoff'],
  },
  {
    concept: 'policy',
    indonesian: ['kebijakan', 'peraturan', 'aturan perusahaan', 'pedoman'],
    english: ['policy', 'policies', 'company policy', 'rule', 'rules', 'guideline', 'directive'],
  },
  {
    concept: 'sop',
    indonesian: ['prosedur', 'sop', 'langkah', 'tahapan', 'tata cara', 'standar operasional'],
    english: ['procedure', 'procedures', 'sop', 'sops', 'steps', 'workflow steps', 'process', 'standard operating'],
  },
  {
    concept: 'department',
    indonesian: ['departemen', 'divisi', 'bagian', 'unit kerja'],
    english: ['department', 'departments', 'division', 'unit'],
  },
  {
    concept: 'position',
    indonesian: ['jabatan', 'posisi', 'peran'],
    english: ['position', 'positions', 'role', 'roles', 'job title', 'seat'],
  },
  {
    concept: 'member',
    indonesian: ['karyawan', 'pegawai', 'anggota', 'personel', 'staf', 'siapa', 'orang'],
    english: ['employee', 'employees', 'member', 'members', 'staff', 'people', 'person', 'who', 'holds', 'holder'],
  },
  {
    concept: 'temporal',
    indonesian: ['masa berlaku', 'berlaku', 'sebelum', 'dulu', 'sebelumnya', 'riwayat', 'historis', 'versi lama', 'revisi', 'tahun lalu'],
    english: ['effective period', 'effective', 'before', 'previously', 'formerly', 'prior', 'history', 'historical', 'superseded', 'revision', 'last year', 'valid'],
  },
  {
    concept: 'conflict',
    indonesian: ['konflik', 'bertentangan', 'kontradiksi', 'tidak konsisten', 'konsisten', 'kedaluwarsa', 'kadaluarsa', 'integritas', 'diselesaikan', 'risiko diterima'],
    english: ['conflict', 'conflicts', 'contradict', 'contradicts', 'inconsistent', 'consistent', 'expired', 'integrity', 'unresolved', 'resolved', 'accepted risk'],
  },
];

const HISTORICAL_CUE_RE =
  /\b(historical|history|previous|previously|formerly|prior|superseded|old\s+version|before|last\s+year|was|were|held|lama|sebelumnya|sebelum|dulu|riwayat|historis|versi\s+lama|tahun\s+lalu)\b/i;

const MONTH_MAP: Record<string, string> = {
  january: '01', januari: '01', jan: '01',
  february: '02', februari: '02', feb: '02',
  march: '03', maret: '03', mar: '03',
  april: '04', apr: '04',
  may: '05', mei: '05',
  june: '06', juni: '06', jun: '06',
  july: '07', juli: '07', jul: '07',
  august: '08', agustus: '08', aug: '08', agu: '08',
  september: '09', sep: '09', sept: '09',
  october: '10', oktober: '10', oct: '10', okt: '10',
  november: '11', nov: '11',
  december: '12', desember: '12', dec: '12', des: '12',
};

const DOC_CODE_RE = /\b[A-Za-z]{2,6}-[A-Za-z0-9]{2,8}(?:-[A-Za-z0-9]{1,8})?\b/g;

// ============================================================================
// 2. TYPES & EVIDENCE CONTRACTS
// ============================================================================

export type OrgEpistemicStatus =
  | 'verified_current'
  | 'verified_historical'
  | 'needs_review'
  | 'proposed'
  | 'ambiguous'
  | 'conflicting'
  | 'unresolved_reference';

export interface OrganizationalEvidenceItem {
  /** Deterministic deduplication key */
  id: string;
  entityId: string;
  entityType: CompanyEntityType;
  displayLabel: string;
  relationshipPath: string[];
  summary: string;
  epistemicStatus: OrgEpistemicStatus;
  verificationStatus: CompanyVerificationStatus;
  effectivePeriod: {
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
  };
  provenance: {
    sourceDocumentId?: string;
    documentName?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  };
  revisionRef?: {
    version?: number;
    versionLabel?: string;
    supersedesId?: string;
    supersededById?: string;
    revisionCount?: number;
  };
  conflictIndicators?: string[];
  relevanceScore: number;
}

export interface NormalizedOrgQuery {
  rawQuery: string;
  normalizedText: string;
  tokens: string[];
  preservedCodes: string[];
  detectedConcepts: OrgConcept[];
  detectedIntents: OrgQueryIntent[];
  temporalContext: {
    asOfDate: string;
    queryDate?: string;
    queryYear?: number;
    historicalMode: boolean;
  };
}

export interface OrganizationalQueryOptions {
  /** Reference date YYYY-MM-DD (defaults to today ISO) */
  asOfDate?: string;
  /** Allowed verification statuses (defaults to ['verified', 'needs_review', 'proposed']; historical queries also allow 'superseded') */
  allowedStatuses?: CompanyVerificationStatus[];
  /** Force historical query mode (includes superseded/historical records) */
  includeHistorical?: boolean;
  /** Force inclusion of future-effective records (default false) */
  includeFuture?: boolean;
  /** Maximum number of structured evidence items returned (default 12) */
  maxResults?: number;
  /** Character budget for formattedBlock (default 2400) */
  maxChars?: number;
}

export interface OrganizationalQueryResult {
  companyId: string;
  normalizedQuery: NormalizedOrgQuery;
  resolvedEntities: Array<{
    entityId: string;
    entityType: CompanyEntityType;
    label: string;
    matchedBy: 'exact' | 'alias' | 'code' | 'activity_term';
  }>;
  evidence: OrganizationalEvidenceItem[];
  /** Phase B5: Relevant structured conflicts from the authoritative conflict detection engine */
  detectedConflicts?: CompanyKnowledgeConflictRecord[];
  missingInformation: string[];
  conflictsAndAmbiguities: string[];
  formattedBlock: string;
  charCount: number;
}

// ============================================================================
// 3. NORMALIZATION HELPERS
// ============================================================================

function normKey(s?: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
    .trim();
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function extractTemporalFromQuery(rawQuery: string, referenceAsOfDate: string): {
  queryDate?: string;
  queryYear?: number;
  historicalMode: boolean;
} {
  const isoMatch = rawQuery.match(/\b(19\d{2}|20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    const qDate = isoMatch[0];
    const historicalMode = qDate < referenceAsOfDate || HISTORICAL_CUE_RE.test(rawQuery);
    return { queryDate: qDate, queryYear: Number(isoMatch[1]), historicalMode };
  }

  const monthYearRe = new RegExp(`\\b(${Object.keys(MONTH_MAP).join('|')})\\s+(19\\d{2}|20\\d{2})\\b`, 'i');
  const myMatch = rawQuery.match(monthYearRe);
  if (myMatch) {
    const mm = MONTH_MAP[myMatch[1].toLowerCase()];
    const yyyy = myMatch[2];
    const qDate = `${yyyy}-${mm}-15`;
    const historicalMode = qDate < referenceAsOfDate || HISTORICAL_CUE_RE.test(rawQuery);
    return { queryDate: qDate, queryYear: Number(yyyy), historicalMode };
  }

  const yearMatch = rawQuery.match(/\b(19\d{2}|20\d{2})\b/);
  if (yearMatch) {
    const yr = Number(yearMatch[1]);
    const refYr = Number(referenceAsOfDate.slice(0, 4));
    const historicalMode = yr < refYr || HISTORICAL_CUE_RE.test(rawQuery);
    // For past year queries without month, evaluate mid-year or year-range
    return { queryYear: yr, historicalMode };
  }

  return { historicalMode: HISTORICAL_CUE_RE.test(rawQuery) };
}

/**
 * Normalizes an Indonesian or English organizational query deterministically.
 * - Preserves document codes (e.g. SOP-CRV-01, POL-FIN-01) verbatim.
 * - Maps controlled ID/EN synonyms to canonical OrgConcepts.
 * - Detects primary and cross-entity query intents.
 * - Never translates proper names or document codes.
 */
export function normalizeBilingualQuery(
  rawQuery: string,
  options?: { asOfDate?: string; includeHistorical?: boolean },
): NormalizedOrgQuery {
  const refAsOf = (options?.asOfDate || '').trim() || todayIsoDate();
  const preservedCodes = Array.from(
    new Set((String(rawQuery || '').match(DOC_CODE_RE) || []).map((c) => c.toUpperCase())),
  );
  const normalizedText = normKey(rawQuery);
  const tokens = normalizedText ? normalizedText.split(/\s+/).filter((t) => t.length >= 2) : [];

  const padded = ` ${normalizedText} `;
  const concepts = new Set<OrgConcept>();
  for (const entry of BILINGUAL_ORG_SYNONYMS) {
    const allTerms = [...entry.indonesian, ...entry.english];
    for (const term of allTerms) {
      const nt = normKey(term);
      if (!nt) continue;
      if (padded.includes(` ${nt} `)) {
        concepts.add(entry.concept);
        break;
      }
    }
  }
  // Explicit document codes also signal SOP/Policy intent
  for (const code of preservedCodes) {
    if (code.startsWith('SOP-')) concepts.add('sop');
    if (code.startsWith('POL-') || code.startsWith('GDL-')) concepts.add('policy');
  }

  const detectedConcepts = Array.from(concepts);
  const intents = new Set<OrgQueryIntent>();
  const hasStruct = concepts.has('reporting_line') || concepts.has('direct_reports') || concepts.has('department');
  const hasPeople =
    concepts.has('member') ||
    concepts.has('position') ||
    concepts.has('responsibility') ||
    concepts.has('accountability');
  const hasAuth = concepts.has('authority') || concepts.has('approval_workflow');
  const hasGov = concepts.has('sop') || concepts.has('policy');
  const hasConflict = concepts.has('conflict');

  if (hasStruct) intents.add('organization_structure');
  if (hasPeople) intents.add('people_responsibilities');
  if (hasAuth) intents.add('decision_authority');
  if (hasGov) intents.add('sop_policy');
  if (hasConflict) intents.add('conflict_governance');

  const distinctDomainCount = [hasStruct, hasPeople, hasAuth, hasGov].filter(Boolean).length;
  if (distinctDomainCount >= 2) {
    intents.add('cross_entity');
  }
  if (intents.size === 0) {
    intents.add('general_org');
  }

  const temp = extractTemporalFromQuery(rawQuery, refAsOf);
  const historicalMode = Boolean(options?.includeHistorical) || temp.historicalMode;

  return {
    rawQuery,
    normalizedText,
    tokens,
    preservedCodes,
    detectedConcepts,
    detectedIntents: Array.from(intents),
    temporalContext: {
      asOfDate: refAsOf,
      queryDate: temp.queryDate,
      queryYear: temp.queryYear,
      historicalMode,
    },
  };
}

// ============================================================================
// 4. TEMPORAL VALIDITY & EPISTEMIC HELPERS
// ============================================================================

function isEntityTemporallyEligible(
  entity: {
    status: CompanyVerificationStatus;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
    isHistorical?: boolean;
  },
  temporal: NormalizedOrgQuery['temporalContext'],
  allowedStatuses: Set<CompanyVerificationStatus>,
  includeFuture: boolean,
): boolean {
  if (entity.status === 'archived') return false;
  if (!allowedStatuses.has(entity.status)) return false;

  const start = entity.effectiveDate || entity.validFrom;
  const end = entity.validTo;

  // Historical query with explicit date (e.g. "January 2026" or "2025-06-15")
  if (temporal.historicalMode && temporal.queryDate) {
    if (start && start > temporal.queryDate) return false;
    if (end && end < temporal.queryDate) return false;
    return true;
  }

  // Historical query with explicit year (e.g. "in 2025")
  if (temporal.historicalMode && temporal.queryYear) {
    const yearStart = `${temporal.queryYear}-01-01`;
    const yearEnd = `${temporal.queryYear}-12-31`;
    if (start && start > yearEnd) return false;
    if (end && end < yearStart) return false;
    // Exclude records with no dates if they are current-only? No — if undated, keep only if not clearly post-year
    return true;
  }

  // General historical query without explicit year/date (e.g. "before revision", "previously")
  if (temporal.historicalMode) {
    if (!includeFuture && start && start > temporal.asOfDate) return false;
    return true;
  }

  // Current query: strict effectiveDate/validFrom/validTo enforcement (NEVER uses createdAt!)
  if (entity.status === 'superseded') return false;
  if (!includeFuture && start && start > temporal.asOfDate) return false;
  if (end && end < temporal.asOfDate) return false;
  return true;
}

function deriveEpistemicStatus(
  entity: AnyCompanyKnowledgeEntity,
  opts?: { isConflict?: boolean; isAmbiguous?: boolean; isUnresolved?: boolean },
): OrgEpistemicStatus {
  if (opts?.isConflict) return 'conflicting';
  if (opts?.isAmbiguous) return 'ambiguous';
  if (opts?.isUnresolved) return 'unresolved_reference';
  if (entity.status === 'superseded' || entity.isHistorical) {
    return entity.status === 'proposed' ? 'proposed' : entity.status === 'needs_review' ? 'needs_review' : 'verified_historical';
  }
  if (entity.status === 'verified') return 'verified_current';
  if (entity.status === 'proposed') return 'proposed';
  return 'needs_review';
}

function buildProvenance(entity: AnyCompanyKnowledgeEntity): OrganizationalEvidenceItem['provenance'] {
  const docId =
    ('sourceDocumentId' in entity && typeof entity.sourceDocumentId === 'string' && entity.sourceDocumentId) ||
    entity.documentId;
  return {
    sourceDocumentId: docId || undefined,
    documentName: entity.documentName || undefined,
    sourceLocation: entity.sourceLocation || undefined,
    sourceExcerpt: entity.sourceExcerpt || undefined,
  };
}

function buildRevisionRef(entity: AnyCompanyKnowledgeEntity): OrganizationalEvidenceItem['revisionRef'] | undefined {
  const versionLabel = 'versionLabel' in entity && typeof entity.versionLabel === 'string' ? entity.versionLabel : undefined;
  const revisionCount = entity.revisionSnapshots?.length || 0;
  if (!entity.version && !versionLabel && !entity.supersedesId && !entity.supersededById && !revisionCount) {
    return undefined;
  }
  return {
    version: entity.version,
    versionLabel,
    supersedesId: entity.supersedesId,
    supersededById: entity.supersededById,
    revisionCount: revisionCount || undefined,
  };
}

function epistemicRank(st: OrgEpistemicStatus): number {
  switch (st) {
    case 'verified_current':
      return 7;
    case 'conflicting':
      return 6; // Never hide conflicts
    case 'ambiguous':
      return 6; // Never hide ambiguities
    case 'verified_historical':
      return 5;
    case 'needs_review':
      return 4;
    case 'proposed':
      return 3;
    case 'unresolved_reference':
      return 2;
  }
}

// ============================================================================
// 5. MAIN DETERMINISTIC GRAPH QUERY ENGINE
// ============================================================================

export function queryOrganizationalGraph(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  query: string,
  options?: OrganizationalQueryOptions,
): OrganizationalQueryResult {
  const targetCompanyId = (companyId || '').trim();
  const normalizedQuery = normalizeBilingualQuery(query, {
    asOfDate: options?.asOfDate,
    includeHistorical: options?.includeHistorical,
  });

  const emptyRes = (missingMsg: string): OrganizationalQueryResult => ({
    companyId: targetCompanyId,
    normalizedQuery,
    resolvedEntities: [],
    evidence: [],
    missingInformation: [missingMsg],
    conflictsAndAmbiguities: [],
    formattedBlock: '',
    charCount: 0,
  });

  if (!state || !targetCompanyId) {
    return emptyRes('No companyId or Company Knowledge state provided; cannot execute organizational graph query.');
  }

  // Step 0: Hard company isolation via getCompanyScopedKnowledge()
  const scoped = getCompanyScopedKnowledge(state, targetCompanyId);
  const { temporalContext } = normalizedQuery;
  const includeFuture = Boolean(options?.includeFuture);

  const baseStatuses: CompanyVerificationStatus[] = options?.allowedStatuses
    ? [...options.allowedStatuses]
    : ['verified', 'needs_review', 'proposed'];
  if (temporalContext.historicalMode && !baseStatuses.includes('superseded')) {
    baseStatuses.push('superseded');
  }
  const allowedStatuses = new Set<CompanyVerificationStatus>(baseStatuses);

  const eligible = <
    T extends {
      status: CompanyVerificationStatus;
      effectiveDate?: string;
      validFrom?: string;
      validTo?: string;
      isHistorical?: boolean;
    },
  >(
    arr: readonly T[] | undefined,
  ): T[] => (arr || []).filter((x) => isEntityTemporallyEligible(x, temporalContext, allowedStatuses, includeFuture));

  // Phase D1.1: Strictly separate primary/internal org entities from external business context
  const departments = eligible(scoped.departments).filter(isInternalPrimaryRecord);
  const positions = eligible(scoped.positions).filter(isInternalPrimaryRecord);
  // In historical mode, also allow resolving position titles/aliases referenced by historically eligible
  // assignments or reporting relationships even if the Position entity itself was refreshed in a later year.
  const historicalLinkedPosIds = new Set<string>();
  const reportingRelationships = eligible(scoped.reportingRelationships).filter(isInternalPrimaryRecord);
  const members = eligible(scoped.members).filter(isInternalPrimaryRecord);
  const memberAssignments = eligible(scoped.memberAssignments).filter(isInternalPrimaryRecord);
  if (temporalContext.historicalMode) {
    for (const a of memberAssignments) historicalLinkedPosIds.add(a.positionId);
    for (const r of reportingRelationships) {
      if (r.subordinatePositionId) historicalLinkedPosIds.add(r.subordinatePositionId);
      if (r.managerPositionId) historicalLinkedPosIds.add(r.managerPositionId);
    }
    const existingPosIds = new Set(positions.map((p) => p.id));
    for (const p of (scoped.positions || []).filter(isInternalPrimaryRecord)) {
      if (p.status !== 'archived' && historicalLinkedPosIds.has(p.id) && !existingPosIds.has(p.id)) {
        positions.push(p);
        existingPosIds.add(p.id);
      }
    }
  }
  const authorityRules = eligible(scoped.authorityRules).filter(isInternalPrimaryRecord);
  const sops = eligible(scoped.sops).filter(isInternalPrimaryRecord);
  const policies = eligible(scoped.policies).filter(isInternalPrimaryRecord);
  const approvalWorkflows = eligible(scoped.approvalWorkflows).filter(isInternalPrimaryRecord);
  const externalContextFindings = eligible(scoped.documentFindings).filter((f) => !isInternalPrimaryRecord(f));

  const totalOrgRecords =
    departments.length +
    positions.length +
    reportingRelationships.length +
    members.length +
    memberAssignments.length +
    authorityRules.length +
    sops.length +
    policies.length +
    approvalWorkflows.length +
    externalContextFindings.length;

  if (totalOrgRecords === 0) {
    return emptyRes(
      `No eligible organizational, SOP, policy, or approval workflow records exist for company "${targetCompanyId}" (${temporalContext.historicalMode ? 'historical scope' : `as of ${temporalContext.asOfDate}`}).`,
    );
  }

  // Lookup maps (include all non-archived scoped labels for readable path resolution)
  const deptById = new Map<string, Department>(scoped.departments.map((d) => [d.id, d]));
  const posById = new Map<string, Position>((scoped.positions || []).map((p) => [p.id, p]));
  const memById = new Map<string, OrganizationMember>(scoped.members.map((m) => [m.id, m]));
  const authById = new Map<string, AuthorityRule>((scoped.authorityRules || []).map((a) => [a.id, a]));
  const sopById = new Map<string, CompanySop>((scoped.sops || []).map((s) => [s.id, s]));
  const polById = new Map<string, CompanyPolicy>((scoped.policies || []).map((p) => [p.id, p]));

  const evalDate = temporalContext.queryDate || temporalContext.asOfDate;
  const overlapSopIds = detectOverlappingGovernanceIds(
    sops,
    targetCompanyId,
    temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
  );
  const overlapPolicyIds = detectOverlappingGovernanceIds(
    policies,
    targetCompanyId,
    temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
  );

  // Step 1: Exact, Code, and Explicit-Alias Entity Resolution (ZERO unrestricted fuzzy matching)
  const paddedQuery = ` ${normalizedQuery.normalizedText} `;
  const codeSet = new Set(normalizedQuery.preservedCodes.map((c) => normKey(c)));
  const resolvedEntities: OrganizationalQueryResult['resolvedEntities'] = [];
  const matchedDeptIds = new Set<string>();
  const matchedPosIds = new Set<string>();
  const matchedMemIds = new Set<string>();
  const matchedAuthIds = new Set<string>();
  const matchedSopIds = new Set<string>();
  const matchedPolIds = new Set<string>();
  const matchedWfIds = new Set<string>();

  const matchesExactPhrase = (candidate?: string): boolean => {
    const nk = normKey(candidate);
    if (!nk || nk.length < 2) return false;
    return paddedQuery.includes(` ${nk} `);
  };

  const recordResolved = (
    entityId: string,
    entityType: CompanyEntityType,
    label: string,
    matchedBy: 'exact' | 'alias' | 'code' | 'activity_term',
  ) => {
    if (!resolvedEntities.some((r) => r.entityId === entityId)) {
      resolvedEntities.push({ entityId, entityType, label, matchedBy });
    }
  };

  for (const d of departments) {
    if (d.code && (codeSet.has(normKey(d.code)) || matchesExactPhrase(d.code))) {
      matchedDeptIds.add(d.id);
      recordResolved(d.id, 'department', d.name, 'code');
    } else if (matchesExactPhrase(d.name)) {
      matchedDeptIds.add(d.id);
      recordResolved(d.id, 'department', d.name, 'exact');
    }
  }

  for (const p of positions) {
    if (matchesExactPhrase(p.title)) {
      matchedPosIds.add(p.id);
      recordResolved(p.id, 'position', p.title, 'exact');
    } else if ((p.aliases || []).some((a) => matchesExactPhrase(a))) {
      matchedPosIds.add(p.id);
      recordResolved(p.id, 'position', p.title, 'alias');
    }
  }

  for (const m of members) {
    if (m.employeeId && (codeSet.has(normKey(m.employeeId)) || matchesExactPhrase(m.employeeId))) {
      matchedMemIds.add(m.id);
      recordResolved(m.id, 'organization_member', m.name, 'code');
    } else if (matchesExactPhrase(m.name)) {
      matchedMemIds.add(m.id);
      recordResolved(m.id, 'organization_member', m.name, 'exact');
    } else if ((m.aliases || []).some((a) => matchesExactPhrase(a))) {
      matchedMemIds.add(m.id);
      recordResolved(m.id, 'organization_member', m.name, 'alias');
    }
  }

  for (const ar of authorityRules) {
    if (matchesExactPhrase(ar.title)) {
      matchedAuthIds.add(ar.id);
      recordResolved(ar.id, 'authority_rule', ar.title, 'exact');
    }
  }

  for (const s of sops) {
    if (s.sopCode && (codeSet.has(normKey(s.sopCode)) || matchesExactPhrase(s.sopCode))) {
      matchedSopIds.add(s.id);
      recordResolved(s.id, 'sop', s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, 'code');
    } else if (matchesExactPhrase(s.title)) {
      matchedSopIds.add(s.id);
      recordResolved(s.id, 'sop', s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, 'exact');
    } else if ((s.aliases || []).some((a) => matchesExactPhrase(a))) {
      matchedSopIds.add(s.id);
      recordResolved(s.id, 'sop', s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, 'alias');
    }
  }

  for (const pol of policies) {
    if (pol.policyCode && (codeSet.has(normKey(pol.policyCode)) || matchesExactPhrase(pol.policyCode))) {
      matchedPolIds.add(pol.id);
      recordResolved(pol.id, 'policy', pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title, 'code');
    } else if (matchesExactPhrase(pol.title)) {
      matchedPolIds.add(pol.id);
      recordResolved(pol.id, 'policy', pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title, 'exact');
    } else if ((pol.aliases || []).some((a) => matchesExactPhrase(a))) {
      matchedPolIds.add(pol.id);
      recordResolved(pol.id, 'policy', pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title, 'alias');
    }
  }

  for (const wf of approvalWorkflows) {
    if (matchesExactPhrase(wf.title)) {
      matchedWfIds.add(wf.id);
      recordResolved(wf.id, 'approval_workflow', wf.title, 'exact');
    }
  }

  // Scoped activity/domain term matching (only when specific entity was not named, or for cross-entity activity queries)
  const STOP_WORDS = new Set([
    'siapa', 'apa', 'yang', 'untuk', 'dari', 'dan', 'atau', 'pada', 'dengan', 'dalam', 'bisa', 'boleh', 'harus',
    'bagaimana', 'mana', 'kapan', 'adalah', 'sebagai', 'oleh', 'akan', 'sudah', 'belum', 'perusahaan',
    'who', 'what', 'which', 'where', 'when', 'how', 'the', 'and', 'for', 'with', 'from', 'that', 'this',
    'are', 'was', 'were', 'does', 'has', 'have', 'can', 'must', 'company',
    ...BILINGUAL_ORG_SYNONYMS.flatMap((e) => [...e.indonesian, ...e.english].flatMap((t) => normKey(t).split(/\s+/))),
  ]);
  const activityTokens = normalizedQuery.tokens.filter((t) => t.length >= 3 && !STOP_WORDS.has(t) && !/^\d{4}$/.test(t));

  const textMatchesActivity = (text?: string): boolean => {
    if (activityTokens.length === 0 || !text) return false;
    const nt = ` ${normKey(text)} `;
    const hitCount = activityTokens.filter((t) => nt.includes(` ${t} `)).length;
    return hitCount >= Math.min(2, activityTokens.length);
  };

  if (activityTokens.length > 0) {
    for (const p of positions) {
      if (
        !matchedPosIds.has(p.id) &&
        (textMatchesActivity((p.responsibilities || []).join(' ')) ||
          textMatchesActivity((p.accountabilities || []).join(' ')) ||
          textMatchesActivity((p.decisionScope || []).join(' ')))
      ) {
        matchedPosIds.add(p.id);
        recordResolved(p.id, 'position', p.title, 'activity_term');
      }
    }
    for (const ar of authorityRules) {
      if (!matchedAuthIds.has(ar.id) && (textMatchesActivity(ar.title) || textMatchesActivity(ar.scope))) {
        matchedAuthIds.add(ar.id);
        recordResolved(ar.id, 'authority_rule', ar.title, 'activity_term');
      }
    }
    for (const s of sops) {
      if (
        !matchedSopIds.has(s.id) &&
        (textMatchesActivity(s.title) ||
          textMatchesActivity(s.purpose) ||
          textMatchesActivity(s.scope) ||
          textMatchesActivity((s.steps || []).map((st) => st.description).join(' ')))
      ) {
        matchedSopIds.add(s.id);
        recordResolved(s.id, 'sop', s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, 'activity_term');
      }
    }
    for (const pol of policies) {
      if (
        !matchedPolIds.has(pol.id) &&
        (textMatchesActivity(pol.title) ||
          textMatchesActivity(pol.scope) ||
          textMatchesActivity((pol.policyStatements || []).join(' ')))
      ) {
        matchedPolIds.add(pol.id);
        recordResolved(pol.id, 'policy', pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title, 'activity_term');
      }
    }
    for (const wf of approvalWorkflows) {
      if (
        !matchedWfIds.has(wf.id) &&
        (textMatchesActivity(wf.title) ||
          textMatchesActivity(wf.triggerCondition) ||
          textMatchesActivity(wf.scope) ||
          textMatchesActivity((wf.steps || []).map((st) => st.action).join(' ')))
      ) {
        matchedWfIds.add(wf.id);
        recordResolved(wf.id, 'approval_workflow', wf.title, 'activity_term');
      }
    }
  }

  // Step 2: Deterministic Evidence Collector (with strict deduplication)
  const evidenceMap = new Map<string, OrganizationalEvidenceItem>();
  const conflictsAndAmbiguities = new Set<string>();
  const missingInformation = new Set<string>();

  const addEvidence = (item: OrganizationalEvidenceItem) => {
    const existing = evidenceMap.get(item.id);
    if (!existing || item.relevanceScore > existing.relevanceScore) {
      evidenceMap.set(item.id, item);
    }
    for (const c of item.conflictIndicators || []) {
      conflictsAndAmbiguities.add(c);
    }
  };

  const conceptSet = new Set<OrgConcept>(normalizedQuery.detectedConcepts);
  const intentSet = new Set<OrgQueryIntent>(normalizedQuery.detectedIntents);
  const noSpecificEntityMatched = resolvedEntities.length === 0;
  const visitedPosIds = new Set<string>();
  const visitedSopIds = new Set<string>();

  // Helper: Emit Position + Canonical Reporting Line + Holders + Authorities
  const emitPositionGraph = (pos: Position, baseScore: number, seedPath: string[] = []) => {
    if (visitedPosIds.has(pos.id)) return;
    visitedPosIds.add(pos.id);
    const dept = pos.departmentId ? deptById.get(pos.departmentId) : undefined;
    const basePath = seedPath.length ? seedPath : [dept ? `Department: ${dept.name}` : '', `Position: ${pos.title}`].filter(Boolean);

    // 2a. Position summary (responsibilities & accountabilities)
    const detailParts: string[] = [];
    if (dept) detailParts.push(`Department: ${dept.name}`);
    if (pos.level) detailParts.push(`Level: ${pos.level}`);
    if (pos.responsibilities?.length) detailParts.push(`Responsibilities: ${pos.responsibilities.join('; ')}`);
    if (pos.accountabilities?.length) detailParts.push(`Accountabilities: ${pos.accountabilities.join('; ')}`);
    if (pos.decisionScope?.length) detailParts.push(`Decision Scope: ${pos.decisionScope.join('; ')}`);

    addEvidence({
      id: `pos:${pos.id}`,
      entityId: pos.id,
      entityType: 'position',
      displayLabel: pos.title,
      relationshipPath: basePath,
      summary: detailParts.join(' | ') || `Position: ${pos.title}`,
      epistemicStatus: deriveEpistemicStatus(pos),
      verificationStatus: pos.status,
      effectivePeriod: { effectiveDate: pos.effectiveDate, validFrom: pos.validFrom, validTo: pos.validTo },
      provenance: buildProvenance(pos),
      revisionRef: buildRevisionRef(pos),
      relevanceScore: baseScore,
    });

    // 2b. Canonical Reporting Line (ReportingRelationship ONLY)
    if (
      conceptSet.has('reporting_line') ||
      conceptSet.has('direct_reports') ||
      (intentSet.has('cross_entity') && conceptSet.has('reporting_line'))
    ) {
      const repRes = resolvePositionReportsTo(
        pos,
        reportingRelationships,
        temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
      );
      if (repRes.ambiguous) {
        const mgrNames = repRes.conflictingManagerIds.map((id) => posById.get(id)?.title || `[UNRESOLVED: ${id}]`);
        const conflictMsg = `Ambiguous overlapping active solid-line reporting relationships for "${pos.title}": ${mgrNames.join(' vs ')} — human review required.`;
        addEvidence({
          id: `rep-ambig:${pos.id}`,
          entityId: repRes.conflictingRelationshipIds[0] || pos.id,
          entityType: 'reporting_relationship',
          displayLabel: `${pos.title} -> [AMBIGUOUS REPORTING LINE]`,
          relationshipPath: [...basePath, 'ReportingRelationship (solid_line, CONFLICTING)'],
          summary: conflictMsg,
          epistemicStatus: 'ambiguous',
          verificationStatus: pos.status,
          effectivePeriod: { effectiveDate: pos.effectiveDate, validFrom: pos.validFrom, validTo: pos.validTo },
          provenance: buildProvenance(pos),
          conflictIndicators: [conflictMsg],
          relevanceScore: baseScore + 15,
        });
      } else if (repRes.managerPositionId) {
        const matchedRel = reportingRelationships.find(
          (r) =>
            r.subordinatePositionId === pos.id &&
            r.managerPositionId === repRes.managerPositionId &&
            r.relationType === 'solid_line',
        );
        if (!matchedRel) {
          // Only emit when backed by a canonical ReportingRelationship record
          // (never synthesize from legacy fallback without explicit record)
        } else {
        const mgr = posById.get(repRes.managerPositionId);
        const mgrLabel = mgr ? mgr.title : `[UNRESOLVED: ${repRes.managerPositionId}]`;
        // Guard against circular reporting chain traversal
        const visited = new Set<string>([pos.id]);
        const chain: string[] = [pos.title];
        let curId: string | undefined = repRes.managerPositionId;
        let hasCycle = false;
        while (curId) {
          if (visited.has(curId)) {
            hasCycle = true;
            break;
          }
          visited.add(curId);
          const curPos = posById.get(curId);
          chain.push(curPos ? curPos.title : `[UNRESOLVED: ${curId}]`);
          const nextRep = curPos
            ? resolvePositionReportsTo(
                curPos,
                reportingRelationships,
                temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
              )
            : undefined;
          curId = nextRep && !nextRep.ambiguous ? nextRep.managerPositionId : undefined;
        }
        const conflictIndicators = hasCycle
          ? [`Circular reporting chain detected involving "${pos.title}" — traversal stopped safely.`]
          : undefined;
        addEvidence({
          id: `rep:${matchedRel.id}`,
          entityId: matchedRel.id,
          entityType: 'reporting_relationship',
          displayLabel: `${pos.title} -> ${mgrLabel} (${matchedRel.relationType})`,
          relationshipPath: [...basePath, `ReportingRelationship (${matchedRel.relationType})`, `Position: ${mgrLabel}`],
          summary: `${pos.title} reports to ${mgrLabel} (${matchedRel.relationType}). Chain: ${chain.join(' -> ')}.${hasCycle ? ' [CIRCULAR CHAIN DETECTED]' : ''}`,
          epistemicStatus: deriveEpistemicStatus(matchedRel, {
            isConflict: hasCycle,
            isUnresolved: !mgr,
          }),
          verificationStatus: matchedRel.status,
          effectivePeriod: {
            effectiveDate: matchedRel.effectiveDate,
            validFrom: matchedRel.validFrom,
            validTo: matchedRel.validTo,
          },
          provenance: buildProvenance(matchedRel),
          revisionRef: buildRevisionRef(matchedRel),
          conflictIndicators,
          relevanceScore: baseScore + 12,
        });
        }
      }

      // Dotted-line / functional / interim reporting lines
      for (const rel of reportingRelationships) {
        if (rel.subordinatePositionId === pos.id && rel.relationType !== 'solid_line' && rel.managerPositionId) {
          const mgr = posById.get(rel.managerPositionId);
          const mgrLabel = mgr ? mgr.title : `[UNRESOLVED: ${rel.managerPositionId}]`;
          addEvidence({
            id: `rep:${rel.id}`,
            entityId: rel.id,
            entityType: 'reporting_relationship',
            displayLabel: `${pos.title} -> ${mgrLabel} (${rel.relationType})`,
            relationshipPath: [...basePath, `ReportingRelationship (${rel.relationType})`, `Position: ${mgrLabel}`],
            summary: `${pos.title} has ${rel.relationType} reporting relationship to ${mgrLabel}.`,
            epistemicStatus: deriveEpistemicStatus(rel, { isUnresolved: !mgr }),
            verificationStatus: rel.status,
            effectivePeriod: { effectiveDate: rel.effectiveDate, validFrom: rel.validFrom, validTo: rel.validTo },
            provenance: buildProvenance(rel),
            revisionRef: buildRevisionRef(rel),
            relevanceScore: baseScore + 8,
          });
        }
      }

      // Direct reports (subordinates reporting to this position)
      if (conceptSet.has('direct_reports') || conceptSet.has('reporting_line') || intentSet.has('organization_structure')) {
        for (const rel of reportingRelationships) {
          if (rel.managerPositionId === pos.id && rel.subordinatePositionId) {
            const sub = posById.get(rel.subordinatePositionId);
            const subLabel = sub ? sub.title : `[UNRESOLVED: ${rel.subordinatePositionId}]`;
            addEvidence({
              id: `rep-sub:${rel.id}`,
              entityId: rel.id,
              entityType: 'reporting_relationship',
              displayLabel: `${subLabel} -> ${pos.title} (${rel.relationType})`,
              relationshipPath: [`Position: ${pos.title}`, `Direct Report (${rel.relationType})`, `Position: ${subLabel}`],
              summary: `${subLabel} reports to ${pos.title} (${rel.relationType}).`,
              epistemicStatus: deriveEpistemicStatus(rel, { isUnresolved: !sub }),
              verificationStatus: rel.status,
              effectivePeriod: { effectiveDate: rel.effectiveDate, validFrom: rel.validFrom, validTo: rel.validTo },
              provenance: buildProvenance(rel),
              revisionRef: buildRevisionRef(rel),
              relevanceScore: baseScore + 9,
            });
          }
        }
      }
    }

    // 2c. Canonical Member-to-Position Assignments (holders of this position)
    if (
      conceptSet.has('member') ||
      conceptSet.has('position') ||
      conceptSet.has('responsibility') ||
      conceptSet.has('accountability') ||
      intentSet.has('people_responsibilities') ||
      intentSet.has('cross_entity')
    ) {
      const holders = temporalContext.historicalMode
        ? memberAssignments.filter((a) => a.companyId === targetCompanyId && a.positionId === pos.id)
        : resolvePositionHolderAssignments(pos.id, targetCompanyId, memberAssignments, { asOfDate: evalDate });
      for (const asg of holders) {
        const mem = memById.get(asg.memberId);
        const memLabel = mem ? mem.name : `[UNRESOLVED: ${asg.memberId}]`;
        const aType = asg.assignmentType || (asg.isPrimary ? 'primary' : 'assigned');
        addEvidence({
          id: `asg:${asg.id}`,
          entityId: asg.id,
          entityType: 'member_position_assignment',
          displayLabel: `${memLabel} -> ${pos.title} (${aType})`,
          relationshipPath: [`Position: ${pos.title}`, `MemberPositionAssignment (${aType})`, `Member: ${memLabel}`],
          summary: `${memLabel} holds position "${pos.title}" (${aType}${holders.length > 1 ? `, shared across ${holders.length} holders` : ''}).`,
          epistemicStatus: deriveEpistemicStatus(asg, { isUnresolved: !mem }),
          verificationStatus: asg.status,
          effectivePeriod: { effectiveDate: asg.effectiveDate, validFrom: asg.validFrom, validTo: asg.validTo },
          provenance: buildProvenance(asg),
          revisionRef: buildRevisionRef(asg),
          relevanceScore: baseScore + 11,
        });
      }
    }

    // 2d. Linked Authority Rules for this position
    if (conceptSet.has('authority') || conceptSet.has('approval_workflow') || intentSet.has('decision_authority') || intentSet.has('cross_entity')) {
      for (const ar of authorityRules) {
        if (ar.holderPositionId === pos.id) {
          emitAuthorityRule(ar, baseScore + 10, [...basePath, `AuthorityRule: ${ar.title}`]);
        }
      }
    }

    // 2e. Linked SOPs & Policies for this position
    if (conceptSet.has('sop') || conceptSet.has('policy') || intentSet.has('sop_policy') || intentSet.has('cross_entity')) {
      for (const s of sops) {
        if (
          (s.applicablePositionIds || []).includes(pos.id) ||
          (s.responsiblePositionIds || []).includes(pos.id) ||
          (s.accountablePositionIds || []).includes(pos.id)
        ) {
          emitSopGraph(s, baseScore + 8, [...basePath, `SOP: ${s.sopCode ? `${s.sopCode} — ${s.title}` : s.title}`]);
        }
      }
      for (const pol of policies) {
        if ((pol.applicablePositionIds || []).includes(pos.id)) {
          emitPolicy(pol, baseScore + 7, [...basePath, `Policy: ${pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title}`]);
        }
      }
    }
  };

  const emitAuthorityRule = (ar: AuthorityRule, baseScore: number, pathOverride?: string[]) => {
    const holderParts = [
      ar.holderMemberId ? `Member: ${memById.get(ar.holderMemberId)?.name || `[UNRESOLVED: ${ar.holderMemberId}]`}` : '',
      ar.holderPositionId ? `Position: ${posById.get(ar.holderPositionId)?.title || `[UNRESOLVED: ${ar.holderPositionId}]`}` : '',
      ar.departmentId ? `Department: ${deptById.get(ar.departmentId)?.name || `[UNRESOLVED: ${ar.departmentId}]`}` : '',
    ].filter(Boolean);
    const limitText =
      ar.minAmount !== undefined || ar.maxAmount !== undefined
        ? ` | Limit: ${ar.minAmount ?? 0}..${ar.maxAmount ?? 'unlimited'}${ar.currency ? ` ${ar.currency}` : ''}`
        : '';
    const conflictIndicators = ar.isAmbiguous
      ? [`AuthorityRule "${ar.title}" has ambiguous holder or boundary — requires human review.`]
      : undefined;
    addEvidence({
      id: `auth:${ar.id}`,
      entityId: ar.id,
      entityType: 'authority_rule',
      displayLabel: `${ar.title} (${ar.authorityType})`,
      relationshipPath: pathOverride || [...(holderParts.length ? holderParts : ['Holder: [UNSPECIFIED]']), `AuthorityRule: ${ar.title}`],
      summary: `${ar.title} (${ar.authorityType}) | ${holderParts.join(', ') || 'Holder: [UNSPECIFIED]'} | Scope: ${ar.scope}${limitText}${ar.escalationTarget ? ` | Escalation: ${ar.escalationTarget}` : ''}`,
      epistemicStatus: deriveEpistemicStatus(ar, { isAmbiguous: Boolean(ar.isAmbiguous) }),
      verificationStatus: ar.status,
      effectivePeriod: { effectiveDate: ar.effectiveDate, validFrom: ar.validFrom, validTo: ar.validTo },
      provenance: buildProvenance(ar),
      revisionRef: buildRevisionRef(ar),
      conflictIndicators,
      relevanceScore: baseScore,
    });
  };

  const emitPolicy = (pol: CompanyPolicy, baseScore: number, pathOverride?: string[]) => {
    const isOverlap = overlapPolicyIds.has(pol.id);
    const conflictIndicators: string[] = [];
    if (isOverlap) {
      conflictIndicators.push(`Overlapping active Policy version conflict for "${pol.policyCode || pol.title}" — human review required.`);
    }
    if (pol.unresolvedReferences?.length) {
      conflictIndicators.push(`Unresolved references in Policy "${pol.title}": ${pol.unresolvedReferences.join('; ')}`);
    }
    const label = pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title;
    const deptLabels = (pol.applicableDepartmentIds || []).map((id) => deptById.get(id)?.name || `[UNRESOLVED: ${id}]`);
    addEvidence({
      id: `pol:${pol.id}`,
      entityId: pol.id,
      entityType: 'policy',
      displayLabel: label,
      relationshipPath: pathOverride || [
        ...(deptLabels.length ? [`Departments: ${deptLabels.join(', ')}`] : []),
        `Policy: ${label}`,
      ],
      summary: [
        pol.isRecommendationOnly ? '[Recommendation Only — Non-Mandatory]' : '[Mandatory Policy]',
        pol.scope ? `Scope: ${pol.scope}` : '',
        pol.policyStatements?.length ? `Statements: ${pol.policyStatements.join('; ')}` : '',
        pol.recommendations?.length ? `Recommendations: ${pol.recommendations.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      epistemicStatus: deriveEpistemicStatus(pol, { isConflict: isOverlap }),
      verificationStatus: pol.status,
      effectivePeriod: { effectiveDate: pol.effectiveDate, validFrom: pol.validFrom, validTo: pol.validTo },
      provenance: buildProvenance(pol),
      revisionRef: buildRevisionRef(pol),
      conflictIndicators: conflictIndicators.length ? conflictIndicators : undefined,
      relevanceScore: baseScore,
    });
  };

  const emitApprovalWorkflow = (wf: ApprovalWorkflow, baseScore: number, pathOverride?: string[]) => {
    const orderedSteps = [...(wf.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    const circularIdx = detectCircularApprovalStepIndices(orderedSteps);
    const isCircular = Boolean(wf.hasCircularEscalation || circularIdx.size > 0);
    const hasAmbiguous = orderedSteps.some((st) => st.isAmbiguousApprover);
    const conflictIndicators: string[] = [];
    if (isCircular) {
      conflictIndicators.push(
        `Circular escalation conflict in ApprovalWorkflow "${wf.title}" — invalid approval chain (original escalation targets preserved; human correction required).`,
      );
    }
    if (hasAmbiguous && !isCircular) {
      conflictIndicators.push(`ApprovalWorkflow "${wf.title}" has ambiguous or unresolved approver step(s) — human review required.`);
    }
    if (wf.unresolvedReferences?.length) {
      conflictIndicators.push(...wf.unresolvedReferences);
    }
    const stepsStr = orderedSteps
      .map((st) => {
        const approver = st.approverMemberId
          ? memById.get(st.approverMemberId)?.name || `[UNRESOLVED: ${st.approverMemberId}]`
          : st.approverPositionId
            ? posById.get(st.approverPositionId)?.title || `[UNRESOLVED: ${st.approverPositionId}]`
            : st.approverLabel || '[UNSPECIFIED]';
        return `Step ${st.stepNumber}: ${st.action} -> ${approver}${st.escalationTarget ? ` [Escalation: ${st.escalationTarget}]` : ''}${st.isFinalApproval ? ' [FINAL]' : ''}`;
      })
      .join(' ; ');

    addEvidence({
      id: `wf:${wf.id}`,
      entityId: wf.id,
      entityType: 'approval_workflow',
      displayLabel: wf.title,
      relationshipPath: pathOverride || [`ApprovalWorkflow: ${wf.title}`],
      summary: [
        wf.triggerCondition ? `Trigger: ${wf.triggerCondition}` : '',
        stepsStr ? `Steps: ${stepsStr}` : '',
        isCircular ? '[CIRCULAR ESCALATION CONFLICT — INVALID CHAIN]' : '',
      ]
        .filter(Boolean)
        .join(' | '),
      epistemicStatus: deriveEpistemicStatus(wf, { isConflict: isCircular, isAmbiguous: hasAmbiguous && !isCircular }),
      verificationStatus: wf.status,
      effectivePeriod: { effectiveDate: wf.effectiveDate, validFrom: wf.validFrom, validTo: wf.validTo },
      provenance: buildProvenance(wf),
      revisionRef: buildRevisionRef(wf),
      conflictIndicators: conflictIndicators.length ? conflictIndicators : undefined,
      relevanceScore: baseScore,
    });

    // Traverse linked AuthorityRules on workflow
    for (const authId of wf.requiredAuthorityRuleIds || []) {
      const ar = authById.get(authId);
      if (ar && authorityRules.some((a) => a.id === ar.id)) {
        emitAuthorityRule(ar, baseScore - 2, [`ApprovalWorkflow: ${wf.title}`, `AuthorityRule: ${ar.title}`]);
      }
    }
  };

  const emitSopGraph = (sop: CompanySop, baseScore: number, pathOverride?: string[]) => {
    if (visitedSopIds.has(sop.id)) return;
    visitedSopIds.add(sop.id);
    const isOverlap = overlapSopIds.has(sop.id);
    const conflictIndicators: string[] = [];
    if (isOverlap) {
      conflictIndicators.push(`Overlapping active SOP version conflict for "${sop.sopCode || sop.title}" — human review required.`);
    }
    if (sop.unresolvedReferences?.length) {
      conflictIndicators.push(`Unresolved references in SOP "${sop.title}": ${sop.unresolvedReferences.join('; ')}`);
    }
    const label = sop.sopCode ? `${sop.sopCode} — ${sop.title}` : sop.title;
    const orderedSteps = [...(sop.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    const respLabels = (sop.responsiblePositionIds || []).map((id) => posById.get(id)?.title || `[UNRESOLVED: ${id}]`);
    const acctLabels = (sop.accountablePositionIds || []).map((id) => posById.get(id)?.title || `[UNRESOLVED: ${id}]`);

    addEvidence({
      id: `sop:${sop.id}`,
      entityId: sop.id,
      entityType: 'sop',
      displayLabel: label,
      relationshipPath: pathOverride || [`SOP: ${label}`],
      summary: [
        sop.purpose ? `Purpose: ${sop.purpose}` : '',
        respLabels.length ? `Responsible: ${respLabels.join(', ')}` : '',
        acctLabels.length ? `Accountable: ${acctLabels.join(', ')}` : '',
        orderedSteps.length
          ? `Steps: ${orderedSteps.map((st) => `${st.stepNumber}. ${st.description}`).join(' ; ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' | '),
      epistemicStatus: deriveEpistemicStatus(sop, { isConflict: isOverlap }),
      verificationStatus: sop.status,
      effectivePeriod: { effectiveDate: sop.effectiveDate, validFrom: sop.validFrom, validTo: sop.validTo },
      provenance: buildProvenance(sop),
      revisionRef: buildRevisionRef(sop),
      conflictIndicators: conflictIndicators.length ? conflictIndicators : undefined,
      relevanceScore: baseScore,
    });

    // Cross-entity traversal from SOP -> Policies, ApprovalWorkflows, Authorities, Accountable/Responsible Positions
    for (const pid of sop.relatedPolicyIds || []) {
      const pol = polById.get(pid);
      if (pol && policies.some((x) => x.id === pol.id)) {
        emitPolicy(pol, baseScore - 3, [`SOP: ${label}`, `Policy: ${pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title}`]);
      }
    }
    for (const wf of approvalWorkflows) {
      if ((wf.relatedSopIds || []).includes(sop.id)) {
        emitApprovalWorkflow(wf, baseScore - 1, [`SOP: ${label}`, `ApprovalWorkflow: ${wf.title}`]);
      }
    }
    for (const authId of sop.requiredAuthorityRuleIds || []) {
      const ar = authById.get(authId);
      if (ar && authorityRules.some((x) => x.id === ar.id)) {
        emitAuthorityRule(ar, baseScore - 2, [`SOP: ${label}`, `AuthorityRule: ${ar.title}`]);
      }
    }
    if (intentSet.has('cross_entity') || conceptSet.has('reporting_line') || conceptSet.has('accountability') || conceptSet.has('member')) {
      const linkedPosIds = Array.from(
        new Set([...(sop.accountablePositionIds || []), ...(sop.responsiblePositionIds || [])]),
      );
      for (const posId of linkedPosIds) {
        const p = posById.get(posId);
        if (p && positions.some((x) => x.id === p.id)) {
          emitPositionGraph(p, baseScore - 4, [`SOP: ${label}`, `Position: ${p.title}`]);
        }
      }
    }
  };

  // Step 3: Execute traversals from matched entities (or intent-scoped roots when no specific entity named)
  for (const deptId of matchedDeptIds) {
    const dept = departments.find((d) => d.id === deptId);
    if (!dept) continue;
    const parentName = dept.parentDepartmentId ? deptById.get(dept.parentDepartmentId)?.name : undefined;
    const headTitle = dept.headPositionId ? posById.get(dept.headPositionId)?.title : undefined;
    addEvidence({
      id: `dept:${dept.id}`,
      entityId: dept.id,
      entityType: 'department',
      displayLabel: dept.name,
      relationshipPath: [parentName ? `Department: ${parentName}` : '', `Department: ${dept.name}`].filter(Boolean),
      summary: [
        `Department: ${dept.name}${dept.code ? ` (${dept.code})` : ''}`,
        parentName ? `Parent: ${parentName}` : '',
        headTitle ? `Head Position: ${headTitle}` : '',
        dept.responsibilities?.length ? `Responsibilities: ${dept.responsibilities.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      epistemicStatus: deriveEpistemicStatus(dept),
      verificationStatus: dept.status,
      effectivePeriod: { effectiveDate: dept.effectiveDate, validFrom: dept.validFrom, validTo: dept.validTo },
      provenance: buildProvenance(dept),
      revisionRef: buildRevisionRef(dept),
      relevanceScore: 90,
    });

    // Department -> Positions (prioritize when structure/position/people asked; avoid flooding policy-only queries)
    const wantsDeptPositions =
      conceptSet.has('position') ||
      conceptSet.has('member') ||
      conceptSet.has('reporting_line') ||
      conceptSet.has('direct_reports') ||
      (!conceptSet.has('policy') && !conceptSet.has('sop') && !conceptSet.has('approval_workflow'));
    if (wantsDeptPositions) {
      for (const p of positions) {
        if (p.departmentId === dept.id) {
          emitPositionGraph(p, 88, [`Department: ${dept.name}`, `Position: ${p.title}`]);
        }
      }
    }
    // Department -> Policies & SOPs & ApprovalWorkflows
    const wantsDeptPolicies = conceptSet.has('policy') || intentSet.has('sop_policy') || intentSet.has('cross_entity');
    const wantsDeptSops = conceptSet.has('sop') || intentSet.has('sop_policy') || intentSet.has('cross_entity');
    const wantsDeptWfs = conceptSet.has('approval_workflow') || conceptSet.has('authority') || intentSet.has('cross_entity');
    if (wantsDeptPolicies) {
      for (const pol of policies) {
        if ((pol.applicableDepartmentIds || []).includes(dept.id)) {
          emitPolicy(pol, 93, [`Department: ${dept.name}`, `Policy: ${pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title}`]);
        }
      }
    }
    if (wantsDeptSops) {
      for (const s of sops) {
        if ((s.departmentIds || []).includes(dept.id)) {
          emitSopGraph(s, 92, [`Department: ${dept.name}`, `SOP: ${s.sopCode ? `${s.sopCode} — ${s.title}` : s.title}`]);
        }
      }
    }
    if (wantsDeptWfs) {
      for (const wf of approvalWorkflows) {
        if (wf.departmentId === dept.id) {
          emitApprovalWorkflow(wf, 90, [`Department: ${dept.name}`, `ApprovalWorkflow: ${wf.title}`]);
        }
      }
    }
  }

  for (const posId of matchedPosIds) {
    const pos = positions.find((p) => p.id === posId);
    if (pos) emitPositionGraph(pos, 95);
  }

  for (const memId of matchedMemIds) {
    const mem = members.find((m) => m.id === memId);
    if (!mem) continue;
    const dept = mem.departmentId ? deptById.get(mem.departmentId) : undefined;
    const assignRes = resolveMemberActiveAssignments(
      mem.id,
      targetCompanyId,
      memberAssignments,
      temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
    );
    const conflictIndicators = assignRes.hasConflictingPrimary
      ? [`Conflicting overlapping primary position assignments for "${mem.name}" — human review required.`]
      : undefined;
    const posLabels = assignRes.activeAssignments.map((a) => posById.get(a.positionId)?.title || `[UNRESOLVED: ${a.positionId}]`);

    addEvidence({
      id: `mem:${mem.id}`,
      entityId: mem.id,
      entityType: 'organization_member',
      displayLabel: mem.name,
      relationshipPath: [dept ? `Department: ${dept.name}` : '', `Member: ${mem.name}`].filter(Boolean),
      summary: [
        `Member: ${mem.name}`,
        dept ? `Department: ${dept.name}` : '',
        posLabels.length ? `Positions: ${posLabels.join(', ')}` : '',
        mem.responsibilities?.length ? `Responsibilities: ${mem.responsibilities.join('; ')}` : '',
        mem.accountabilities?.length ? `Accountabilities: ${mem.accountabilities.join('; ')}` : '',
        mem.decisionScope?.length ? `Decision Scope: ${mem.decisionScope.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
      epistemicStatus: deriveEpistemicStatus(mem, { isConflict: assignRes.hasConflictingPrimary }),
      verificationStatus: mem.status,
      effectivePeriod: { effectiveDate: mem.effectiveDate, validFrom: mem.validFrom, validTo: mem.validTo },
      provenance: buildProvenance(mem),
      revisionRef: buildRevisionRef(mem),
      conflictIndicators,
      relevanceScore: 96,
    });

    // Member -> MemberPositionAssignment -> Position (canonical)
    for (const asg of assignRes.activeAssignments) {
      const p = posById.get(asg.positionId);
      if (p && positions.some((x) => x.id === p.id)) {
        emitPositionGraph(p, 88, [`Member: ${mem.name}`, `MemberPositionAssignment`, `Position: ${p.title}`]);
      }
    }
    // Member -> AuthorityRule
    for (const ar of authorityRules) {
      if (ar.holderMemberId === mem.id) {
        emitAuthorityRule(ar, 90, [`Member: ${mem.name}`, `AuthorityRule: ${ar.title}`]);
      }
    }
  }

  for (const authId of matchedAuthIds) {
    const ar = authorityRules.find((a) => a.id === authId);
    if (ar) emitAuthorityRule(ar, 94);
  }

  for (const sopId of matchedSopIds) {
    const s = sops.find((x) => x.id === sopId);
    if (s) emitSopGraph(s, 96);
  }

  for (const polId of matchedPolIds) {
    const p = policies.find((x) => x.id === polId);
    if (p) emitPolicy(p, 96);
  }

  for (const wfId of matchedWfIds) {
    const wf = approvalWorkflows.find((x) => x.id === wfId);
    if (wf) emitApprovalWorkflow(wf, 95);
  }

  // Intent-level sweep ONLY when user asked a genuinely broad organizational question
  // without naming an unmatched specific entity/topic (e.g. "What is the reporting structure?")
  if (noSpecificEntityMatched && activityTokens.length === 0) {
    if (intentSet.has('organization_structure')) {
      for (const p of positions.slice(0, 8)) emitPositionGraph(p, 70);
    }
    if (intentSet.has('people_responsibilities')) {
      for (const p of positions.slice(0, 8)) {
        const holders = resolvePositionHolderAssignments(
          p.id,
          targetCompanyId,
          memberAssignments,
          temporalContext.historicalMode ? undefined : { asOfDate: evalDate },
        );
        if (holders.length > 0) emitPositionGraph(p, holders.length > 1 ? 78 : 68);
      }
    }
    if (intentSet.has('decision_authority')) {
      for (const ar of authorityRules.slice(0, 8)) emitAuthorityRule(ar, 75);
      for (const wf of approvalWorkflows.slice(0, 6)) emitApprovalWorkflow(wf, 74);
    }
    if (intentSet.has('sop_policy')) {
      for (const s of sops.slice(0, 6)) emitSopGraph(s, 75);
      for (const pol of policies.slice(0, 6)) emitPolicy(pol, 74);
    }
  }

  // Phase D1.1: External Business Context retrieval (strictly labeled as EXTERNAL BUSINESS CONTEXT — never internal org).
  // Only triggered when the query explicitly names a related/external entity OR asks about external/inter-company relationships
  // (generic internal org terms like "departemen", "sop", "internal", "perusahaan" must NEVER pull external entities into internal org queries).
  if (externalContextFindings.length > 0) {
    const qLower = query.toLowerCase();
    const qTokens = new Set(
      qLower
        .replace(/[^a-z0-9]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2),
    );
    const EXTERNAL_QUERY_SIGNAL_RE =
      /\b(produsen|manufaktur|manufacturer|partner|mitra|holding|group|eksternal|external|terkait|related|antar[- ]?perusahaan|inter[- ]?company|afiliasi|affiliate|vendor|supplier|pasokan|hubungan)\b/i;
    const GENERIC_ORG_STOP = new Set([
      'sop', 'policy', 'kebijakan', 'prosedur', 'internal', 'struktur', 'departemen', 'department',
      'posisi', 'position', 'jabatan', 'karyawan', 'member', 'perusahaan', 'company', 'organisasi',
      'organization', 'approval', 'workflow', 'persetujuan', 'otoritas', 'kewenangan', 'authority',
      'apa', 'siapa', 'bagaimana', 'yang', 'dan', 'untuk', 'dari', 'the', 'and', 'for', 'with',
    ]);
    const hasExternalSignal = EXTERNAL_QUERY_SIGNAL_RE.test(qLower);

    for (const ext of externalContextFindings) {
      const subj = (ext.subjectCompanyName || '').toLowerCase();
      const subjTokens = subj
        .replace(/[^a-z0-9]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !/^(pt|cv|ud|tbk|inc|ltd|company|perusahaan)$/.test(t));
      const directSubjectMatch =
        (subj.length >= 3 && qLower.includes(subj)) ||
        (subjTokens.length > 0 && subjTokens.some((t) => qTokens.has(t)));
      const searchable = `${ext.title} ${ext.summary} ${ext.subjectCompanyName || ''} ${ext.interCompanyRelation || ''} ${(ext.relatedEntities || []).join(' ')}`.toLowerCase();
      let distinctiveHits = 0;
      for (const t of qTokens) {
        if (t.length >= 3 && !GENERIC_ORG_STOP.has(t) && searchable.includes(t)) distinctiveHits += 1;
      }
      if (directSubjectMatch || (hasExternalSignal && distinctiveHits >= 2)) {
        const subjectLabel = ext.subjectCompanyName || ext.subjectCompanyKey || 'Related Entity';
        const relationTag = ext.interCompanyRelation ? ` | Relation: ${ext.interCompanyRelation}` : '';
        const catTag = ext.contextCategory ? ` | Category: ${ext.contextCategory}` : '';
        addEvidence({
          id: `ev-ext-${ext.id}`,
          entityId: ext.id,
          entityType: 'document_finding',
          displayLabel: `[EXTERNAL BUSINESS CONTEXT: ${subjectLabel}] ${ext.title}`,
          relationshipPath: [`External Context (${subjectLabel})`, ext.contextCategory || ext.informationClass, ext.title],
          summary: `[EXTERNAL BUSINESS CONTEXT — NOT INTERNAL PRIMARY COMPANY ORG | Subject: ${subjectLabel}${relationTag}${catTag}] ${ext.summary}`,
          epistemicStatus: deriveEpistemicStatus(ext, {
            isConflict: ext.informationClass === 'conflicting_information' || ext.contextCategory === 'external_conflict',
          }),
          verificationStatus: ext.status,
          effectivePeriod: { effectiveDate: ext.effectiveDate, validFrom: ext.validFrom, validTo: ext.validTo },
          provenance: buildProvenance(ext),
          revisionRef: buildRevisionRef(ext),
          relevanceScore: directSubjectMatch ? 92 : 76 + Math.min(12, distinctiveHits * 2),
        });
      }
    }
  }

  // Step 4: Deterministic Sort & Cap
  const allEvidence = Array.from(evidenceMap.values()).sort((a, b) => {
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    const er = epistemicRank(b.epistemicStatus) - epistemicRank(a.epistemicStatus);
    if (er !== 0) return er;
    return a.id.localeCompare(b.id);
  });

  const maxResults = options?.maxResults ?? 12;
  const evidence = allEvidence.slice(0, maxResults);

  // Step 4b (Phase B5 integration): Query authoritative cross-entity conflict detection engine
  // (ZERO duplicated conflict logic — uses detectCompanyKnowledgeConflicts directly)
  const conflictReport = detectCompanyKnowledgeConflicts(state, targetCompanyId, {
    asOfDate: evalDate,
    includeHistorical: temporalContext.historicalMode,
  });
  const touchedEntityIds = new Set<string>([
    ...resolvedEntities.map((r) => r.entityId),
    ...evidence.map((e) => e.entityId),
  ]);
  const isConflictFocusedQuery = intentSet.has('conflict_governance');
  const relevantConflicts = conflictReport.conflicts.filter((c) => {
    if (isConflictFocusedQuery && touchedEntityIds.size === 0) return true;
    if (c.affectedEntityIds.some((id) => touchedEntityIds.has(id))) return true;
    if (isConflictFocusedQuery) {
      // Also match conflicts whose title/description mentions a resolved entity label
      const labels = resolvedEntities.map((r) => normKey(r.label)).filter(Boolean);
      const cText = normKey(`${c.title} ${c.description}`);
      if (labels.some((l) => cText.includes(l))) return true;
    }
    return false;
  });
  for (const c of relevantConflicts) {
    const statusTag =
      c.status === 'resolved'
        ? `[RESOLVED by ${c.resolvedBy || 'User'}: ${c.resolutionNotes || ''}]`
        : c.status === 'accepted_risk'
          ? `[ACCEPTED RISK by ${c.resolvedBy || 'User'}: ${c.resolutionNotes || ''}]`
          : c.reopenedFrom
            ? `[REOPENED from ${c.reopenedFrom}]`
            : `[${c.status.toUpperCase()}]`;
    conflictsAndAmbiguities.add(
      `[${c.epistemicStatus.toUpperCase()}|${c.severity.toUpperCase()}] ${statusTag} ${c.title}: ${c.description}`,
    );
  }

  // Step 5: Honest Missing-Information Detection
  if (evidence.length === 0 && relevantConflicts.length === 0) {
    missingInformation.add(
      `No documented Company Knowledge evidence matched "${query}" (${temporalContext.historicalMode ? 'historical scope' : `as of ${temporalContext.asOfDate}`}). Do not invent organizational relationships or substitute Professional Knowledge.`,
    );
  } else if (
    evidence.length > 0 &&
    !evidence.some((e) => e.epistemicStatus === 'verified_current' || e.epistemicStatus === 'verified_historical')
  ) {
    missingInformation.add(
      'No verified company evidence exists for this query; only unverified (needs_review/proposed) or conflicted records were found.',
    );
  }

  // Step 6: Format compact, budget-respecting prompt block
  // Guarantee conflicts/ambiguities are NEVER silently omitted when they materially affect the answer!
  const maxChars = options?.maxChars ?? 2400;
  const lines: string[] = [];
  if (evidence.length > 0 || conflictsAndAmbiguities.size > 0) {
    lines.push('=== ORGANIZATIONAL KNOWLEDGE GRAPH EVIDENCE (DETERMINISTIC — STRICTLY COMPANY-SCOPED) ===');
    lines.push(
      `Scope: ${temporalContext.historicalMode ? `Historical (${temporalContext.queryDate || temporalContext.queryYear || `as of ${temporalContext.asOfDate}`})` : `Current (as of ${temporalContext.asOfDate})`} | Intents: ${normalizedQuery.detectedIntents.join(', ')}`,
    );
    const conflictCap = conflictsAndAmbiguities.size > 0 ? Math.min(900, Math.floor(maxChars * 0.45)) : 0;
    const evidenceBudget = Math.max(200, maxChars - conflictCap);
    for (const ev of evidence) {
      const pathStr = ev.relationshipPath.join(' -> ');
      const srcStr = ev.provenance.documentName
        ? ` | Source: ${ev.provenance.documentName}${ev.provenance.sourceLocation ? ` (${ev.provenance.sourceLocation})` : ''}`
        : '';
      const effStr =
        ev.effectivePeriod.effectiveDate || ev.effectivePeriod.validFrom || ev.effectivePeriod.validTo
          ? ` | Period: ${ev.effectivePeriod.effectiveDate || ev.effectivePeriod.validFrom || '?'}..${ev.effectivePeriod.validTo || 'present'}`
          : '';
      const revStr = ev.revisionRef?.versionLabel ? ` | Rev: ${ev.revisionRef.versionLabel}` : '';
      const line = `- [${ev.epistemicStatus.toUpperCase()}] ${pathStr}: ${ev.summary}${effStr}${revStr}${srcStr}`;
      if (lines.join('\n').length + line.length + 2 > evidenceBudget && lines.length > 2) break;
      lines.push(line);
    }
    if (conflictsAndAmbiguities.size > 0) {
      const remaining = Math.max(120, maxChars - lines.join('\n').length - 2);
      const rawConflictLine = `- [CONFLICTS/AMBIGUITIES]: ${Array.from(conflictsAndAmbiguities).join(' ; ')}`;
      const cLine =
        rawConflictLine.length <= remaining
          ? rawConflictLine
          : `${rawConflictLine.slice(0, Math.max(30, remaining - 3)).trimEnd()}…`;
      lines.push(cLine);
    }
    if (missingInformation.size > 0) {
      const mLine = `- [MISSING VERIFIED EVIDENCE]: ${Array.from(missingInformation).join(' ; ')}`;
      if (lines.join('\n').length + mLine.length + 2 <= maxChars) lines.push(mLine);
    }
  }

  let formattedBlock = lines.join('\n');
  if (formattedBlock.length > maxChars) {
    formattedBlock = `${formattedBlock.slice(0, Math.max(0, maxChars - 3)).trimEnd()}…`;
  }

  return {
    companyId: targetCompanyId,
    normalizedQuery,
    resolvedEntities,
    evidence,
    detectedConflicts: relevantConflicts.length ? relevantConflicts : undefined,
    missingInformation: Array.from(missingInformation),
    conflictsAndAmbiguities: Array.from(conflictsAndAmbiguities),
    formattedBlock,
    charCount: formattedBlock.length,
  };
}
