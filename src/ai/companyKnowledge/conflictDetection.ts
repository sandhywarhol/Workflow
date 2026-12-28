/**
 * Phase B5 — Cross-Entity Conflict Detection & Governance Engine
 *
 * Pure, deterministic, company-scoped conflict detection across:
 * - Organizational Structure (B1)
 * - People & Responsibilities (B2)
 * - SOPs, Policies & Approval Workflows (B3)
 * - Temporal & Lifecycle Governance (Phase A)
 * - Cross-Entity Relationships
 *
 * Architectural Design:
 * - Live conflicts are deterministically recomputed on demand from canonical source entities
 *   (no redundant derived conflict copies bloating IndexedDB).
 * - Only human governance decisions (`conflictResolutions`) are persisted in CompanyKnowledgeState,
 *   keyed by deterministic `conflictId` + `evidenceFingerprint`.
 * - If underlying source evidence changes after a conflict was marked `resolved` or `accepted_risk`,
 *   the conflict automatically reopens to `open` while preserving the original resolution history.
 * - NEVER automatically resolves a conflict and NEVER silently modifies source entities.
 */
import {
  detectCircularApprovalStepIndices,
  detectOverlappingGovernanceIds,
  getCompanyScopedKnowledge,
  isInternalPrimaryRecord,
  normalizeCompanyKnowledgeState,
  resolveMemberActiveAssignments,
  resolvePositionReportsTo,
} from './storage';
import type {
  AnyCompanyKnowledgeEntity,
  CompanyConflictCategory,
  CompanyConflictEpistemicStatus,
  CompanyConflictResolutionRecord,
  CompanyConflictScope,
  CompanyConflictSeverity,
  CompanyConflictStatus,
  CompanyEntityType,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
} from './types';

// ============================================================================
// 1. CONFLICT RECORD & REPORT CONTRACTS
// ============================================================================

export type CompanyConflictType =
  | 'conflicting_solid_line_reporting'
  | 'circular_reporting_hierarchy'
  | 'department_position_mismatch'
  | 'unresolved_org_reference'
  | 'conflicting_department_head'
  | 'conflicting_primary_assignment'
  | 'exclusive_responsibility_conflict'
  | 'exclusive_accountability_conflict'
  | 'conflicting_assignment_period'
  | 'authority_threshold_conflict'
  | 'authority_holder_conflict'
  | 'workflow_authority_mismatch'
  | 'unresolved_authority_reference'
  | 'circular_approval_workflow'
  | 'overlapping_sop_version'
  | 'overlapping_policy_version'
  | 'mandatory_policy_contradiction'
  | 'sop_policy_contradiction'
  | 'sop_workflow_mismatch'
  | 'expired_governance_reference'
  | 'future_effective_reference'
  | 'superseded_entity_reference'
  | 'pending_verified_update'
  | 'external_context_conflict'
  | 'cross_company_relationship_conflict'
  | 'cross_document_channel_status_conflict';

/** Phase D2.3: Structured cross-document social channel status evidence */
export type ChannelStatusSignal = 'official_claim' | 'lead_unconfirmed' | 'ambiguous_mixed';

export type ChannelEvidenceBoundaryType = 'table_row' | 'sentence' | 'explicit_field' | 'local_context';

export interface ChannelStatusEvidenceUnit {
  normalizedHandle: string;
  documentId: string;
  documentName: string;
  sourceLocation: string;
  additionalLocations?: string[];
  sourceExcerpt: string;
  interpretedStatusSignal: ChannelStatusSignal;
  boundaryType: ChannelEvidenceBoundaryType;
  confidence: number;
  verificationStatus: CompanyVerificationStatus;
}

export interface ConflictEvidenceEntry {
  entityId: string;
  entityType: CompanyEntityType;
  label: string;
  claim: string;
  verificationStatus: CompanyVerificationStatus;
  effectivePeriod?: string;
  sourceDocumentId?: string;
  documentName?: string;
  sourceLocation?: string;
  version?: number;
  versionLabel?: string;
}

export interface ConflictRevisionReference {
  entityId: string;
  version?: number;
  versionLabel?: string;
  supersedesId?: string;
  supersededById?: string;
}

export interface CompanyKnowledgeConflictRecord {
  id: string;
  companyId: string;
  /** Phase D1.1: Scope classification separating internal company conflicts from external/cross-company conflicts */
  conflictScope?: CompanyConflictScope;
  category: CompanyConflictCategory;
  conflictType: CompanyConflictType;
  severity: CompanyConflictSeverity;
  title: string;
  description: string;
  recommendedReviewAction: string;
  affectedEntityIds: string[];
  affectedEntityTypes: CompanyEntityType[];
  evidence: ConflictEvidenceEntry[];
  sourceDocumentIds: string[];
  relationshipPath: string[];
  effectivePeriod?: { validFrom?: string; validTo?: string };
  epistemicStatus: CompanyConflictEpistemicStatus;
  isHistoricalConflict: boolean;
  evidenceFingerprint: string;
  detectedAt: string;
  status: CompanyConflictStatus;
  resolutionNotes?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  reopenedFrom?: CompanyConflictStatus;
  reopenReason?: string;
  revisionReferences: ConflictRevisionReference[];
}

export interface ConflictDetectionOptions {
  /** Reference ISO date (YYYY-MM-DD) for temporal evaluation (defaults to today) */
  asOfDate?: string;
  /** Include historical conflicts involving superseded/expired records (default false) */
  includeHistorical?: boolean;
  /** Optional filter by conflict categories */
  categories?: CompanyConflictCategory[];
}

export interface ConflictDetectionReport {
  companyId: string;
  asOfDate: string;
  includeHistorical: boolean;
  conflicts: CompanyKnowledgeConflictRecord[];
  summary: {
    total: number;
    bySeverity: Record<CompanyConflictSeverity, number>;
    byCategory: Record<CompanyConflictCategory, number>;
    byStatus: Record<CompanyConflictStatus, number>;
    historicalCount: number;
    reopenedCount: number;
  };
}

// ============================================================================
// 2. DETERMINISTIC HELPERS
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

function periodsOverlap(
  a: { effectiveDate?: string; validFrom?: string; validTo?: string },
  b: { effectiveDate?: string; validFrom?: string; validTo?: string },
): boolean {
  const aStart = a.effectiveDate || a.validFrom || '0000-01-01';
  const aEnd = a.validTo || '9999-12-31';
  const bStart = b.effectiveDate || b.validFrom || '0000-01-01';
  const bEnd = b.validTo || '9999-12-31';
  return aStart <= bEnd && bStart <= aEnd;
}

function formatPeriod(e: { effectiveDate?: string; validFrom?: string; validTo?: string }): string | undefined {
  const start = e.effectiveDate || e.validFrom;
  if (!start && !e.validTo) return undefined;
  return `${start || '?'}..${e.validTo || 'present'}`;
}

function isActiveAtDate(
  e: { status: CompanyVerificationStatus; effectiveDate?: string; validFrom?: string; validTo?: string },
  asOfDate: string,
): boolean {
  if (e.status === 'archived' || e.status === 'superseded') return false;
  const start = e.effectiveDate || e.validFrom;
  if (start && start > asOfDate) return false;
  if (e.validTo && e.validTo < asOfDate) return false;
  return true;
}

function isFutureAtDate(
  e: { effectiveDate?: string; validFrom?: string },
  asOfDate: string,
): boolean {
  const start = e.effectiveDate || e.validFrom;
  return Boolean(start && start > asOfDate);
}

function isExpiredAtDate(
  e: { validTo?: string },
  asOfDate: string,
): boolean {
  return Boolean(e.validTo && e.validTo < asOfDate);
}

function makeEvidenceEntry(
  entity: AnyCompanyKnowledgeEntity,
  label: string,
  claim: string,
): ConflictEvidenceEntry {
  const sourceDocumentId =
    ('sourceDocumentId' in entity && typeof entity.sourceDocumentId === 'string' && entity.sourceDocumentId) ||
    entity.documentId;
  const versionLabel =
    'versionLabel' in entity && typeof entity.versionLabel === 'string' ? entity.versionLabel : undefined;
  return {
    entityId: entity.id,
    entityType: entity.entityType,
    label,
    claim,
    verificationStatus: entity.status,
    effectivePeriod: formatPeriod(entity),
    sourceDocumentId: sourceDocumentId || undefined,
    documentName: entity.documentName || undefined,
    sourceLocation: entity.sourceLocation || undefined,
    version: entity.version,
    versionLabel,
  };
}

function makeRevisionRef(entity: AnyCompanyKnowledgeEntity): ConflictRevisionReference {
  const versionLabel =
    'versionLabel' in entity && typeof entity.versionLabel === 'string' ? entity.versionLabel : undefined;
  return {
    entityId: entity.id,
    version: entity.version,
    versionLabel,
    supersedesId: entity.supersedesId,
    supersededById: entity.supersededById,
  };
}

function computeEvidenceFingerprint(evidence: ConflictEvidenceEntry[]): string {
  const canonical = [...evidence]
    .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.claim.localeCompare(b.claim))
    .map(
      (e) =>
        `${e.entityId}|${e.verificationStatus}|${e.version ?? ''}|${e.effectivePeriod ?? ''}|${e.claim}`,
    )
    .join('||');
  // Deterministic FNV-1a 32-bit hex digest (pure JS, no Node crypto needed in browser)
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `fp-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function makeConflictId(conflictType: CompanyConflictType, companyId: string, sortedKeyParts: string[]): string {
  const key = [...sortedKeyParts].sort().join('__').replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `ck-conf:${conflictType}:${companyId}:${key}`;
}

const EXCLUSIVE_OWNERSHIP_RE =
  /\b(sole\s+owner|exclusive\s+owner|solely\s+responsible|solely\s+accountable|exclusively\s+responsible|exclusively\s+accountable|only\s+accountable|penanggung\s+jawab\s+tunggal|pemilik\s+tunggal|eksklusif)\b/i;

function stripExclusivityPhrase(text: string): string {
  return normKey(
    text
      .replace(EXCLUSIVE_OWNERSHIP_RE, ' ')
      .replace(/\b(of|for|untuk|atas|terhadap)\b/gi, ' '),
  );
}

const PROHIBITION_RE = /\b(must\s+not|shall\s+not|prohibited|forbidden|never|cannot|dilarang|tidak\s+boleh|tidak\s+diperbolehkan)\b/i;
const PERMISSION_OR_MANDATE_RE = /\b(must|shall|required|allowed|permitted|mandatory|wajib|harus|diperbolehkan|diizinkan)\b/i;
const BYPASS_APPROVAL_RE = /\b(without\s+approval|no\s+approval\s+required|skip\s+approval|bypass\s+approval|tanpa\s+persetujuan|lewati\s+persetujuan)\b/i;
const REQUIRES_APPROVAL_RE = /\b(requires?\s+.*approval|approval\s+is\s+mandatory|must\s+be\s+approved|wajib\s+.*persetujuan|memerlukan\s+persetujuan|harus\s+disetujui)\b/i;

const POLICY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'all', 'any', 'must', 'not', 'shall', 'prohibited',
  'forbidden', 'never', 'cannot', 'allowed', 'permitted', 'required', 'mandatory', 'dilarang', 'tidak',
  'boleh', 'wajib', 'harus', 'diperbolehkan', 'diizinkan', 'untuk', 'yang', 'dari', 'pada', 'atau', 'dan',
]);

function significantTokens(text: string): Set<string> {
  return new Set(
    normKey(text)
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !POLICY_STOP_WORDS.has(t)),
  );
}

function shareSignificantDomainTerms(a: string, b: string): boolean {
  const ta = significantTokens(a);
  const tb = significantTokens(b);
  let shared = 0;
  for (const t of ta) {
    if (tb.has(t)) shared++;
  }
  return shared >= 2;
}

const SEVERITY_ORDER: Record<CompanyConflictSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  informational: 4,
};

// ============================================================================
// 2b. PHASE D2.3 — CROSS-DOCUMENT SOCIAL CHANNEL EVIDENCE EXTRACTOR
// ============================================================================

const SOCIAL_HANDLE_RE = /(?:^|[\s(|,;"'`])(@[a-zA-Z0-9._]{3,40})\b/g;

const CHANNEL_OFFICIAL_RE =
  /\b(akun\s+resmi|kanal\s+resmi|official\s+account|official\s+channel|\[resmi\]|\bresmi\b)\b/i;

const CHANNEL_LEAD_RE =
  /\b(lead|belum\s+terverifikasi|perlu\s+dikonfirmasi|cek\s+bio|unconfirmed|unverified|indikasi\s+kuat|belum\s+dikonfirmasi)\b/i;

function classifyChannelUnitText(unitText: string): ChannelStatusSignal | undefined {
  const hasOfficial = CHANNEL_OFFICIAL_RE.test(unitText);
  const hasLead = CHANNEL_LEAD_RE.test(unitText);
  if (hasOfficial && hasLead) return 'ambiguous_mixed';
  if (hasOfficial) return 'official_claim';
  if (hasLead) return 'lead_unconfirmed';
  return undefined;
}

function extractBoundedUnitsFromText(
  text: string,
  documentId: string,
  documentName: string,
  sourceLocation: string,
  verificationStatus: CompanyVerificationStatus,
): ChannelStatusEvidenceUnit[] {
  const out: ChannelStatusEvidenceUnit[] = [];
  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.includes('@')) continue;

    // Tier 1: Table row (pipe-delimited single row — never bleeds to adjacent rows)
    if (line.includes('|')) {
      SOCIAL_HANDLE_RE.lastIndex = 0;
      let hm: RegExpExecArray | null;
      while ((hm = SOCIAL_HANDLE_RE.exec(line)) !== null) {
        const handle = hm[1].toLowerCase().replace(/[.,;:]+$/, '');
        const sig = classifyChannelUnitText(line);
        if (!sig) continue;
        out.push({
          normalizedHandle: handle,
          documentId,
          documentName,
          sourceLocation,
          sourceExcerpt: line.slice(0, 260),
          interpretedStatusSignal: sig,
          boundaryType: 'table_row',
          confidence: sig === 'ambiguous_mixed' ? 0.4 : 0.9,
          verificationStatus,
        });
      }
      continue;
    }

    // Tier 2: Sentence boundary (single sentence — never bleeds to adjacent sentences/paragraphs)
    const sentences = line.split(/(?<=[.!?;])\s+/);
    for (const rawSent of sentences) {
      const sent = rawSent.trim();
      if (!sent || !sent.includes('@')) continue;
      const isLongUnpunctuated = sent.length > 280;
      SOCIAL_HANDLE_RE.lastIndex = 0;
      let hm: RegExpExecArray | null;
      while ((hm = SOCIAL_HANDLE_RE.exec(sent)) !== null) {
        const handle = hm[1].toLowerCase().replace(/[.,;:]+$/, '');
        // Tier 4 fallback ONLY when sentence exceeds 280 chars without punctuation boundaries
        const boundedText = isLongUnpunctuated
          ? sent.slice(Math.max(0, hm.index - 90), Math.min(sent.length, hm.index + hm[0].length + 90)).trim()
          : sent;
        const sig = classifyChannelUnitText(boundedText);
        if (!sig) continue;
        out.push({
          normalizedHandle: handle,
          documentId,
          documentName,
          sourceLocation,
          sourceExcerpt: boundedText.slice(0, 260),
          interpretedStatusSignal: sig,
          boundaryType: isLongUnpunctuated ? 'local_context' : 'sentence',
          confidence: sig === 'ambiguous_mixed' ? 0.4 : isLongUnpunctuated ? 0.65 : 0.85,
          verificationStatus,
        });
      }
    }
  }

  return out;
}

/**
 * Phase D2.3: Extracts & deduplicates per-document social channel verification claims
 * strictly honoring the 4-tier evidence boundary hierarchy (table_row -> sentence -> explicit_field -> local_context).
 * Pure & deterministic.
 */
export function extractCrossDocumentChannelEvidence(
  state: CompanyKnowledgeState,
  companyId: string,
  asOfDate: string,
): ChannelStatusEvidenceUnit[] {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  const rawUnits: ChannelStatusEvidenceUnit[] = [];

  // Scan active (non-archived, non-superseded) documents via extractedSections or rawText
  for (const doc of scoped.documents || []) {
    if (doc.status === 'archived' || doc.status === 'superseded' || doc.lifecycleStatus === 'superseded') continue;
    if (doc.effectiveDate && doc.effectiveDate > asOfDate) continue;
    if (doc.validTo && doc.validTo < asOfDate) continue;

    if (doc.extractedSections?.length) {
      for (const sec of doc.extractedSections) {
        const loc = sec.heading ? `${sec.location} — ${sec.heading}` : sec.location;
        rawUnits.push(...extractBoundedUnitsFromText(sec.text, doc.id, doc.fileName, loc, doc.status));
      }
    } else if (doc.rawText) {
      rawUnits.push(...extractBoundedUnitsFromText(doc.rawText, doc.id, doc.fileName, doc.fileName, doc.status));
    }
  }

  // Tier 3: Explicit structured findings referencing a @handle (only if not already captured from same doc & location)
  for (const fn of scoped.documentFindings || []) {
    if (fn.status === 'archived' || fn.status === 'superseded') continue;
    if (!fn.documentId) continue;
    const fieldText = [fn.title, fn.summary, fn.sourceExcerpt].filter(Boolean).join(' — ');
    if (!fieldText.includes('@')) continue;
    SOCIAL_HANDLE_RE.lastIndex = 0;
    let hm: RegExpExecArray | null;
    while ((hm = SOCIAL_HANDLE_RE.exec(fieldText)) !== null) {
      const handle = hm[1].toLowerCase().replace(/[.,;:]+$/, '');
      const sig = classifyChannelUnitText(fieldText);
      if (!sig) continue;
      rawUnits.push({
        normalizedHandle: handle,
        documentId: fn.documentId,
        documentName: fn.documentName || fn.documentId,
        sourceLocation: fn.sourceLocation || fn.title,
        sourceExcerpt: (fn.sourceExcerpt || fn.summary).slice(0, 260),
        interpretedStatusSignal: sig,
        boundaryType: 'explicit_field',
        confidence: sig === 'ambiguous_mixed' ? 0.4 : 0.8,
        verificationStatus: fn.status,
      });
    }
  }

  // Deduplicate repeated occurrences from the SAME (normalizedHandle, documentId) without losing distinct sourceLocations
  const byHandleDoc = new Map<string, ChannelStatusEvidenceUnit>();
  for (const unit of rawUnits) {
    const key = `${unit.normalizedHandle}::${unit.documentId}`;
    const existing = byHandleDoc.get(key);
    if (!existing) {
      byHandleDoc.set(key, { ...unit });
    } else {
      const locs = new Set<string>([
        existing.sourceLocation,
        ...(existing.additionalLocations || []),
      ]);
      if (unit.sourceLocation && !locs.has(unit.sourceLocation)) {
        existing.additionalLocations = [...(existing.additionalLocations || []), unit.sourceLocation];
      }
      // If the same document contradicts itself or contains an ambiguous_mixed unit, mark ambiguous_mixed
      if (
        existing.interpretedStatusSignal !== unit.interpretedStatusSignal ||
        unit.interpretedStatusSignal === 'ambiguous_mixed'
      ) {
        existing.interpretedStatusSignal = 'ambiguous_mixed';
        existing.confidence = Math.min(existing.confidence, 0.4);
      }
    }
  }

  return Array.from(byHandleDoc.values());
}

// ============================================================================
// 3. MAIN DETERMINISTIC CONFLICT DETECTION ENGINE
// ============================================================================

export function detectCompanyKnowledgeConflicts(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  options?: ConflictDetectionOptions,
): ConflictDetectionReport {
  const targetId = (companyId || '').trim();
  const asOfDate = (options?.asOfDate || '').trim() || todayIsoDate();
  const includeHistorical = Boolean(options?.includeHistorical);
  const allowedCategories = options?.categories?.length ? new Set(options.categories) : undefined;

  const emptySummary = (): ConflictDetectionReport['summary'] => ({
    total: 0,
    bySeverity: { critical: 0, high: 0, medium: 0, low: 0, informational: 0 },
    byCategory: {
      organization_structure: 0,
      people_responsibilities: 0,
      decision_authority: 0,
      sop_policy: 0,
      temporal_lifecycle: 0,
      cross_entity: 0,
    },
    byStatus: { open: 0, under_review: 0, resolved: 0, accepted_risk: 0, superseded: 0 },
    historicalCount: 0,
    reopenedCount: 0,
  });

  if (!state || !targetId) {
    return {
      companyId: targetId,
      asOfDate,
      includeHistorical,
      conflicts: [],
      summary: emptySummary(),
    };
  }

  // Strict company isolation
  const scoped = getCompanyScopedKnowledge(state, targetId);
  const resolutionsById = new Map<string, CompanyConflictResolutionRecord>(
    (scoped.conflictResolutions || []).map((r) => [r.conflictId, r]),
  );

  const deptById = new Map(scoped.departments.map((d) => [d.id, d]));
  const posById = new Map((scoped.positions || []).map((p) => [p.id, p]));
  const memById = new Map(scoped.members.map((m) => [m.id, m]));
  const authById = new Map((scoped.authorityRules || []).map((a) => [a.id, a]));
  const sopById = new Map((scoped.sops || []).map((s) => [s.id, s]));
  const polById = new Map((scoped.policies || []).map((p) => [p.id, p]));

  // Phase D1.1: Internal conflict checks operate strictly on primary/internal entities (legacy undefined -> primary/internal)
  const activeDepts = scoped.departments.filter(isInternalPrimaryRecord).filter((d) => isActiveAtDate(d, asOfDate));
  const activePositions = (scoped.positions || []).filter(isInternalPrimaryRecord).filter((p) => isActiveAtDate(p, asOfDate));
  const activeRels = (scoped.reportingRelationships || []).filter(isInternalPrimaryRecord).filter((r) => isActiveAtDate(r, asOfDate));
  const activeMembers = scoped.members.filter(isInternalPrimaryRecord).filter((m) => isActiveAtDate(m, asOfDate));
  const activeAssignments = (scoped.memberAssignments || []).filter(isInternalPrimaryRecord).filter((a) => isActiveAtDate(a, asOfDate));
  const activeAuths = (scoped.authorityRules || []).filter(isInternalPrimaryRecord).filter((a) => isActiveAtDate(a, asOfDate));
  const activeSops = (scoped.sops || []).filter(isInternalPrimaryRecord).filter((s) => isActiveAtDate(s, asOfDate));
  const activePolicies = (scoped.policies || []).filter(isInternalPrimaryRecord).filter((p) => isActiveAtDate(p, asOfDate));
  const activeWorkflows = (scoped.approvalWorkflows || []).filter(isInternalPrimaryRecord).filter((w) => isActiveAtDate(w, asOfDate));

  const conflictMap = new Map<string, CompanyKnowledgeConflictRecord>();

  const pushConflict = (raw: {
    id: string;
    conflictScope?: CompanyConflictScope;
    category: CompanyConflictCategory;
    conflictType: CompanyConflictType;
    severity: CompanyConflictSeverity;
    title: string;
    description: string;
    recommendedReviewAction: string;
    entities: AnyCompanyKnowledgeEntity[];
    evidence: ConflictEvidenceEntry[];
    relationshipPath: string[];
    effectivePeriod?: { validFrom?: string; validTo?: string };
    epistemicStatus: CompanyConflictEpistemicStatus;
    isHistoricalConflict?: boolean;
  }) => {
    if (allowedCategories && !allowedCategories.has(raw.category)) return;
    if (raw.isHistoricalConflict && !includeHistorical) return;
    if (conflictMap.has(raw.id)) return;

    const evidenceFingerprint = computeEvidenceFingerprint(raw.evidence);
    const persisted = resolutionsById.get(raw.id);

    let status: CompanyConflictStatus = 'open';
    let resolutionNotes: string | undefined;
    let resolvedBy: string | undefined;
    let resolvedAt: string | undefined;
    let reopenedFrom: CompanyConflictStatus | undefined;
    let reopenReason: string | undefined;

    if (persisted) {
      resolutionNotes = persisted.resolutionNotes;
      resolvedBy = persisted.resolvedBy;
      resolvedAt = persisted.resolvedAt;
      if (
        (persisted.status === 'resolved' || persisted.status === 'accepted_risk') &&
        persisted.evidenceFingerprint !== evidenceFingerprint
      ) {
        // Auto-reopen when underlying source entities changed after previous resolution!
        status = 'open';
        reopenedFrom = persisted.status;
        reopenReason = `Underlying source evidence changed since previous "${persisted.status}" decision by ${persisted.resolvedBy}.`;
      } else {
        status = persisted.status;
      }
    }

    const affectedEntityIds = Array.from(new Set(raw.entities.map((e) => e.id))).sort();
    const affectedEntityTypes = Array.from(new Set(raw.entities.map((e) => e.entityType))).sort() as CompanyEntityType[];
    const sourceDocumentIds = Array.from(
      new Set(raw.evidence.map((e) => e.sourceDocumentId).filter((x): x is string => Boolean(x))),
    ).sort();
    const revisionReferences = raw.entities.map(makeRevisionRef);

    conflictMap.set(raw.id, {
      id: raw.id,
      companyId: targetId,
      conflictScope: raw.conflictScope ?? 'internal_company',
      category: raw.category,
      conflictType: raw.conflictType,
      severity: raw.severity,
      title: raw.title,
      description: raw.description,
      recommendedReviewAction: raw.recommendedReviewAction,
      affectedEntityIds,
      affectedEntityTypes,
      evidence: raw.evidence,
      sourceDocumentIds,
      relationshipPath: raw.relationshipPath,
      effectivePeriod: raw.effectivePeriod,
      epistemicStatus: raw.isHistoricalConflict ? 'historical_conflict' : raw.epistemicStatus,
      isHistoricalConflict: Boolean(raw.isHistoricalConflict),
      evidenceFingerprint,
      detectedAt: asOfDate,
      status,
      resolutionNotes,
      resolvedBy,
      resolvedAt,
      reopenedFrom,
      reopenReason,
      revisionReferences,
    });
  };

  // ==========================================================================
  // CATEGORY A: ORGANIZATIONAL STRUCTURE CONFLICTS
  // ==========================================================================

  // A1. Conflicting active solid-line reporting relationships (canonical ReportingRelationship)
  for (const pos of activePositions) {
    const repRes = resolvePositionReportsTo(pos, scoped.reportingRelationships, { asOfDate });
    if (repRes.ambiguous && repRes.conflictingRelationshipIds.length >= 2) {
      const confRels = (scoped.reportingRelationships || []).filter((r) =>
        repRes.conflictingRelationshipIds.includes(r.id),
      );
      const mgrNames = repRes.conflictingManagerIds.map((id) => posById.get(id)?.title || `[UNRESOLVED: ${id}]`);
      pushConflict({
        id: makeConflictId('conflicting_solid_line_reporting', targetId, [pos.id, ...repRes.conflictingRelationshipIds]),
        category: 'organization_structure',
        conflictType: 'conflicting_solid_line_reporting',
        severity: 'high',
        title: `Conflicting solid-line reporting lines for "${pos.title}"`,
        description: `Position "${pos.title}" has ${confRels.length} overlapping active solid-line reporting relationships pointing to different managers: ${mgrNames.join(' vs ')}.`,
        recommendedReviewAction: 'Confirm the authoritative manager in Company Knowledge and supersede the outdated reporting relationship.',
        entities: [pos, ...confRels],
        evidence: confRels.map((r) =>
          makeEvidenceEntry(
            r,
            `${pos.title} -> ${posById.get(r.managerPositionId || '')?.title || r.managerPositionId}`,
            `Solid-line reports to ${posById.get(r.managerPositionId || '')?.title || r.managerPositionId}`,
          ),
        ),
        relationshipPath: [`Position: ${pos.title}`, 'ReportingRelationship (solid_line)', `Managers: ${mgrNames.join(' vs ')}`],
        epistemicStatus: 'ambiguous_relationship',
      });
    }
  }

  // A2. Circular reporting hierarchies (DFS over active ReportingRelationships)
  const repAdj = new Map<string, Array<{ mgrId: string; rel: (typeof activeRels)[number] }>>();
  for (const r of activeRels) {
    if (!r.subordinatePositionId || !r.managerPositionId) continue;
    const arr = repAdj.get(r.subordinatePositionId) || [];
    arr.push({ mgrId: r.managerPositionId, rel: r });
    repAdj.set(r.subordinatePositionId, arr);
  }
  const seenCycleKeys = new Set<string>();
  for (const r of activeRels) {
    if (!r.subordinatePositionId || !r.managerPositionId) continue;
    const startId = r.subordinatePositionId;
    const stack: Array<{ node: string; rels: typeof activeRels }> = [{ node: r.managerPositionId, rels: [r] }];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur.node === startId) {
        const cycleRelIds = cur.rels.map((x) => x.id).sort();
        const cycleKey = cycleRelIds.join('|');
        if (!seenCycleKeys.has(cycleKey)) {
          seenCycleKeys.add(cycleKey);
          const posNames = Array.from(new Set(cur.rels.map((x) => posById.get(x.subordinatePositionId || '')?.title || x.subordinatePositionId || '?')));
          pushConflict({
            id: makeConflictId('circular_reporting_hierarchy', targetId, cycleRelIds),
            category: 'organization_structure',
            conflictType: 'circular_reporting_hierarchy',
            severity: 'critical',
            title: `Circular reporting hierarchy detected (${posNames.join(' <-> ')})`,
            description: `Active reporting relationships form a closed cycle involving: ${posNames.join(' -> ')}.`,
            recommendedReviewAction: 'Review source org chart documents and correct the invalid reporting edge through Knowledge Update governance.',
            entities: cur.rels,
            evidence: cur.rels.map((cr) =>
              makeEvidenceEntry(
                cr,
                `${posById.get(cr.subordinatePositionId || '')?.title || cr.subordinatePositionId} -> ${posById.get(cr.managerPositionId || '')?.title || cr.managerPositionId}`,
                `Reports to ${posById.get(cr.managerPositionId || '')?.title || cr.managerPositionId} (${cr.relationType})`,
              ),
            ),
            relationshipPath: cur.rels.map((cr) => posById.get(cr.subordinatePositionId || '')?.title || cr.subordinatePositionId || '?'),
            epistemicStatus: 'confirmed_conflict',
          });
        }
        break;
      }
      if (visited.has(cur.node)) continue;
      visited.add(cur.node);
      for (const nxt of repAdj.get(cur.node) || []) {
        stack.push({ node: nxt.mgrId, rels: [...cur.rels, nxt.rel] });
      }
    }
  }

  // A3. Department-position incompatibility & Department leadership inconsistency
  for (const dept of activeDepts) {
    if (dept.headPositionId) {
      const headPos = posById.get(dept.headPositionId);
      if (!headPos || headPos.status === 'archived') {
        pushConflict({
          id: makeConflictId('unresolved_org_reference', targetId, [dept.id, dept.headPositionId]),
          category: 'organization_structure',
          conflictType: 'unresolved_org_reference',
          severity: 'medium',
          title: `Department "${dept.name}" references missing head position`,
          description: `Department "${dept.name}" references headPositionId "${dept.headPositionId}" which does not exist as an active position.`,
          recommendedReviewAction: 'Verify the department head position in the source org chart.',
          entities: [dept],
          evidence: [makeEvidenceEntry(dept, dept.name, `headPositionId=${dept.headPositionId} (unresolved)`)],
          relationshipPath: [`Department: ${dept.name}`, `HeadPosition: [UNRESOLVED: ${dept.headPositionId}]`],
          epistemicStatus: 'unresolved_reference',
        });
      } else if (headPos.departmentId && headPos.departmentId !== dept.id) {
        const actualDept = deptById.get(headPos.departmentId);
        pushConflict({
          id: makeConflictId('department_position_mismatch', targetId, [dept.id, headPos.id]),
          category: 'cross_entity',
          conflictType: 'department_position_mismatch',
          severity: 'high',
          title: `Department leadership mismatch: "${dept.name}" vs "${headPos.title}"`,
          description: `Department "${dept.name}" lists "${headPos.title}" as head position, but "${headPos.title}" is assigned to department "${actualDept?.name || headPos.departmentId}".`,
          recommendedReviewAction: 'Confirm which department owns this leadership position.',
          entities: [dept, headPos, ...(actualDept ? [actualDept] : [])],
          evidence: [
            makeEvidenceEntry(dept, dept.name, `headPositionId=${headPos.title}`),
            makeEvidenceEntry(headPos, headPos.title, `departmentId=${actualDept?.name || headPos.departmentId}`),
          ],
          relationshipPath: [`Department: ${dept.name}`, `HeadPosition: ${headPos.title}`, `Assigned Department: ${actualDept?.name || headPos.departmentId}`],
          epistemicStatus: 'confirmed_conflict',
        });
      }
    }
  }

  // Cross-entity: MemberPositionAssignment.departmentId vs Position.departmentId
  for (const asg of activeAssignments) {
    const pos = posById.get(asg.positionId);
    const mem = memById.get(asg.memberId);
    if (!pos || pos.status === 'archived') {
      pushConflict({
        id: makeConflictId('unresolved_org_reference', targetId, [asg.id, asg.positionId]),
        category: 'organization_structure',
        conflictType: 'unresolved_org_reference',
        severity: 'medium',
        title: `Assignment references missing position (${asg.positionId})`,
        description: `MemberPositionAssignment "${asg.id}" for "${mem?.name || asg.memberId}" points to missing/archived position "${asg.positionId}".`,
        recommendedReviewAction: 'Verify the position record referenced by this assignment.',
        entities: [asg, ...(mem ? [mem] : [])],
        evidence: [makeEvidenceEntry(asg, `${mem?.name || asg.memberId} -> ${asg.positionId}`, `positionId=${asg.positionId} (unresolved)`)],
        relationshipPath: [`Member: ${mem?.name || asg.memberId}`, `Position: [UNRESOLVED: ${asg.positionId}]`],
        epistemicStatus: 'unresolved_reference',
      });
    } else if (asg.departmentId && pos.departmentId && asg.departmentId !== pos.departmentId) {
      const asgDept = deptById.get(asg.departmentId);
      const posDept = deptById.get(pos.departmentId);
      pushConflict({
        id: makeConflictId('department_position_mismatch', targetId, [asg.id, pos.id]),
        category: 'cross_entity',
        conflictType: 'department_position_mismatch',
        severity: 'medium',
        title: `Department mismatch between assignment and position "${pos.title}"`,
        description: `Assignment for "${mem?.name || asg.memberId}" to "${pos.title}" specifies department "${asgDept?.name || asg.departmentId}", while position "${pos.title}" belongs to "${posDept?.name || pos.departmentId}".`,
        recommendedReviewAction: 'Verify whether the member assignment or position department is authoritative.',
        entities: [asg, pos, ...(mem ? [mem] : [])],
        evidence: [
          makeEvidenceEntry(asg, `${mem?.name || asg.memberId} -> ${pos.title}`, `Assignment department=${asgDept?.name || asg.departmentId}`),
          makeEvidenceEntry(pos, pos.title, `Position department=${posDept?.name || pos.departmentId}`),
        ],
        relationshipPath: [`Member: ${mem?.name || asg.memberId}`, `Assignment Dept: ${asgDept?.name || asg.departmentId}`, `Position: ${pos.title}`, `Position Dept: ${posDept?.name || pos.departmentId}`],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  // Conflicting department heads across duplicate active department records
  for (let i = 0; i < activeDepts.length; i++) {
    for (let j = i + 1; j < activeDepts.length; j++) {
      const a = activeDepts[i];
      const b = activeDepts[j];
      if (
        normKey(a.name) === normKey(b.name) &&
        a.headPositionId &&
        b.headPositionId &&
        a.headPositionId !== b.headPositionId &&
        periodsOverlap(a, b)
      ) {
        pushConflict({
          id: makeConflictId('conflicting_department_head', targetId, [a.id, b.id]),
          category: 'organization_structure',
          conflictType: 'conflicting_department_head',
          severity: 'high',
          title: `Conflicting department leadership for "${a.name}"`,
          description: `Two active department records for "${a.name}" assign different head positions: "${posById.get(a.headPositionId)?.title || a.headPositionId}" vs "${posById.get(b.headPositionId)?.title || b.headPositionId}".`,
          recommendedReviewAction: 'Confirm the authoritative department head and supersede the outdated department record.',
          entities: [a, b],
          evidence: [
            makeEvidenceEntry(a, a.name, `headPositionId=${posById.get(a.headPositionId)?.title || a.headPositionId}`),
            makeEvidenceEntry(b, b.name, `headPositionId=${posById.get(b.headPositionId)?.title || b.headPositionId}`),
          ],
          relationshipPath: [`Department: ${a.name}`, 'HeadPosition Conflict'],
          epistemicStatus: 'confirmed_conflict',
        });
      }
    }
  }

  // ==========================================================================
  // CATEGORY B: PEOPLE & RESPONSIBILITY CONFLICTS
  // ==========================================================================

  // B1. Conflicting active primary member-position assignments
  for (const mem of activeMembers) {
    const aRes = resolveMemberActiveAssignments(mem.id, targetId, scoped.memberAssignments, { asOfDate });
    if (aRes.hasConflictingPrimary && aRes.conflictingAssignmentIds.length >= 2) {
      const confAsgs = (scoped.memberAssignments || []).filter((a) =>
        aRes.conflictingAssignmentIds.includes(a.id),
      );
      const posNames = confAsgs.map((a) => posById.get(a.positionId)?.title || a.positionId);
      pushConflict({
        id: makeConflictId('conflicting_primary_assignment', targetId, [mem.id, ...aRes.conflictingAssignmentIds]),
        category: 'people_responsibilities',
        conflictType: 'conflicting_primary_assignment',
        severity: 'high',
        title: `Conflicting active primary assignments for "${mem.name}"`,
        description: `Member "${mem.name}" has overlapping active primary position assignments: ${posNames.join(' vs ')}.`,
        recommendedReviewAction: 'Confirm which assignment is primary and update or supersede the secondary/outdated assignment.',
        entities: [mem, ...confAsgs],
        evidence: confAsgs.map((a) =>
          makeEvidenceEntry(
            a,
            `${mem.name} -> ${posById.get(a.positionId)?.title || a.positionId}`,
            `Primary assignment to ${posById.get(a.positionId)?.title || a.positionId}`,
          ),
        ),
        relationshipPath: [`Member: ${mem.name}`, 'MemberPositionAssignment (primary)', `Positions: ${posNames.join(' vs ')}`],
        epistemicStatus: 'ambiguous_relationship',
      });
    }
  }

  // B2. Exclusive Responsibility & Accountability Ownership Conflicts (ONLY when exclusivity is explicitly documented!)
  const exclRespByTopic = new Map<string, Array<{ entity: AnyCompanyKnowledgeEntity; label: string; rawText: string }>>();
  const exclAcctByTopic = new Map<string, Array<{ entity: AnyCompanyKnowledgeEntity; label: string; rawText: string }>>();

  for (const p of activePositions) {
    for (const r of p.responsibilities || []) {
      if (EXCLUSIVE_OWNERSHIP_RE.test(r)) {
        const topic = stripExclusivityPhrase(r);
        if (topic.length >= 4) {
          const arr = exclRespByTopic.get(topic) || [];
          arr.push({ entity: p, label: p.title, rawText: r });
          exclRespByTopic.set(topic, arr);
        }
      }
    }
    for (const ac of p.accountabilities || []) {
      if (EXCLUSIVE_OWNERSHIP_RE.test(ac)) {
        const topic = stripExclusivityPhrase(ac);
        if (topic.length >= 4) {
          const arr = exclAcctByTopic.get(topic) || [];
          arr.push({ entity: p, label: p.title, rawText: ac });
          exclAcctByTopic.set(topic, arr);
        }
      }
    }
  }
  for (const m of activeMembers) {
    for (const r of m.responsibilities || []) {
      if (EXCLUSIVE_OWNERSHIP_RE.test(r)) {
        const topic = stripExclusivityPhrase(r);
        if (topic.length >= 4) {
          const arr = exclRespByTopic.get(topic) || [];
          arr.push({ entity: m, label: m.name, rawText: r });
          exclRespByTopic.set(topic, arr);
        }
      }
    }
    for (const ac of m.accountabilities || []) {
      if (EXCLUSIVE_OWNERSHIP_RE.test(ac)) {
        const topic = stripExclusivityPhrase(ac);
        if (topic.length >= 4) {
          const arr = exclAcctByTopic.get(topic) || [];
          arr.push({ entity: m, label: m.name, rawText: ac });
          exclAcctByTopic.set(topic, arr);
        }
      }
    }
  }

  for (const [topic, claimants] of exclRespByTopic.entries()) {
    const distinctIds = Array.from(new Set(claimants.map((c) => c.entity.id)));
    if (distinctIds.length >= 2) {
      pushConflict({
        id: makeConflictId('exclusive_responsibility_conflict', targetId, [topic, ...distinctIds]),
        category: 'people_responsibilities',
        conflictType: 'exclusive_responsibility_conflict',
        severity: 'medium',
        title: `Conflicting exclusive responsibility ownership: "${topic}"`,
        description: `Multiple active entities explicitly claim exclusive responsibility for "${topic}": ${claimants.map((c) => c.label).join(' vs ')}.`,
        recommendedReviewAction: 'Clarify exclusive responsibility ownership in job descriptions or RACI documents.',
        entities: claimants.map((c) => c.entity),
        evidence: claimants.map((c) => makeEvidenceEntry(c.entity, c.label, `Responsibility: ${c.rawText}`)),
        relationshipPath: ['Responsibility Ownership', ...claimants.map((c) => c.label)],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  for (const [topic, claimants] of exclAcctByTopic.entries()) {
    const distinctIds = Array.from(new Set(claimants.map((c) => c.entity.id)));
    if (distinctIds.length >= 2) {
      pushConflict({
        id: makeConflictId('exclusive_accountability_conflict', targetId, [topic, ...distinctIds]),
        category: 'people_responsibilities',
        conflictType: 'exclusive_accountability_conflict',
        severity: 'high',
        title: `Conflicting exclusive accountability ownership: "${topic}"`,
        description: `Multiple active entities explicitly claim exclusive accountability for "${topic}": ${claimants.map((c) => c.label).join(' vs ')}.`,
        recommendedReviewAction: 'Confirm the single accountable owner in Company Knowledge.',
        entities: claimants.map((c) => c.entity),
        evidence: claimants.map((c) => makeEvidenceEntry(c.entity, c.label, `Accountability: ${c.rawText}`)),
        relationshipPath: ['Accountability Ownership', ...claimants.map((c) => c.label)],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  // B3. Conflicting employment / assignment periods (e.g. departed member with active assignment, or validFrom > validTo)
  for (const asg of activeAssignments) {
    const mem = memById.get(asg.memberId);
    if (asg.validFrom && asg.validTo && asg.validFrom > asg.validTo) {
      pushConflict({
        id: makeConflictId('conflicting_assignment_period', targetId, [asg.id]),
        category: 'people_responsibilities',
        conflictType: 'conflicting_assignment_period',
        severity: 'medium',
        title: `Invalid assignment period for "${mem?.name || asg.memberId}"`,
        description: `MemberPositionAssignment "${asg.id}" has validFrom (${asg.validFrom}) later than validTo (${asg.validTo}).`,
        recommendedReviewAction: 'Correct the assignment effective dates from the source HR document.',
        entities: [asg, ...(mem ? [mem] : [])],
        evidence: [makeEvidenceEntry(asg, `${mem?.name || asg.memberId}`, `validFrom=${asg.validFrom} > validTo=${asg.validTo}`)],
        relationshipPath: [`Member: ${mem?.name || asg.memberId}`, 'Invalid Period'],
        epistemicStatus: 'confirmed_conflict',
      });
    } else if (mem && mem.employmentStatus === 'inactive') {
      pushConflict({
        id: makeConflictId('conflicting_assignment_period', targetId, [asg.id, mem.id]),
        category: 'people_responsibilities',
        conflictType: 'conflicting_assignment_period',
        severity: 'high',
        title: `Active position assignment for ${mem.employmentStatus} member "${mem.name}"`,
        description: `Member "${mem.name}" has employmentStatus "${mem.employmentStatus}", but still holds an active assignment to "${posById.get(asg.positionId)?.title || asg.positionId}".`,
        recommendedReviewAction: 'Close or supersede the assignment validTo date to match the member employment status.',
        entities: [mem, asg],
        evidence: [
          makeEvidenceEntry(mem, mem.name, `employmentStatus=${mem.employmentStatus}`),
          makeEvidenceEntry(asg, `${mem.name} -> ${posById.get(asg.positionId)?.title || asg.positionId}`, `Active assignment (${formatPeriod(asg) || 'open-ended'})`),
        ],
        relationshipPath: [`Member: ${mem.name} (${mem.employmentStatus})`, `Active Assignment -> ${posById.get(asg.positionId)?.title || asg.positionId}`],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  // ==========================================================================
  // CATEGORY C: DECISION AUTHORITY CONFLICTS
  // ==========================================================================

  // C1 & C2. Authority threshold conflicts & holder/escalation conflicts (only when scope & period overlap!)
  for (let i = 0; i < activeAuths.length; i++) {
    for (let j = i + 1; j < activeAuths.length; j++) {
      const a = activeAuths[i];
      const b = activeAuths[j];
      if (a.authorityType !== b.authorityType) continue;
      if (!periodsOverlap(a, b)) continue;
      const sameTitleOrScope = normKey(a.title) === normKey(b.title) || normKey(a.scope) === normKey(b.scope);
      if (!sameTitleOrScope) continue; // Different scopes do NOT conflict!

      const holderA = `${a.holderMemberId || ''}|${a.holderPositionId || ''}`;
      const holderB = `${b.holderMemberId || ''}|${b.holderPositionId || ''}`;

      if (holderA === holderB && holderA !== '|') {
        // Same holder, same scope, overlapping period -> check thresholds & escalation
        const diffMax = a.maxAmount !== undefined && b.maxAmount !== undefined && a.maxAmount !== b.maxAmount;
        const diffMin = a.minAmount !== undefined && b.minAmount !== undefined && a.minAmount !== b.minAmount;
        const diffEsc =
          a.escalationTarget && b.escalationTarget && normKey(a.escalationTarget) !== normKey(b.escalationTarget);
        if (diffMax || diffMin) {
          pushConflict({
            id: makeConflictId('authority_threshold_conflict', targetId, [a.id, b.id]),
            category: 'decision_authority',
            conflictType: 'authority_threshold_conflict',
            severity: 'critical',
            title: `Conflicting authority thresholds for "${a.title}"`,
            description: `Two active "${a.authorityType}" authority rules for the same holder and scope define conflicting thresholds: ${a.minAmount ?? 0}..${a.maxAmount ?? '∞'} ${a.currency || ''} vs ${b.minAmount ?? 0}..${b.maxAmount ?? '∞'} ${b.currency || ''}.`,
            recommendedReviewAction: 'Confirm the authoritative budget/authority limit and supersede the outdated rule.',
            entities: [a, b],
            evidence: [
              makeEvidenceEntry(a, a.title, `Limit: ${a.minAmount ?? 0}..${a.maxAmount ?? '∞'} ${a.currency || ''}`),
              makeEvidenceEntry(b, b.title, `Limit: ${b.minAmount ?? 0}..${b.maxAmount ?? '∞'} ${b.currency || ''}`),
            ],
            relationshipPath: [`AuthorityRule: ${a.title}`, 'Threshold Conflict'],
            epistemicStatus: 'confirmed_conflict',
          });
        } else if (diffEsc) {
          pushConflict({
            id: makeConflictId('authority_holder_conflict', targetId, [a.id, b.id]),
            category: 'decision_authority',
            conflictType: 'authority_holder_conflict',
            severity: 'medium',
            title: `Contradictory escalation targets for "${a.title}"`,
            description: `Two active authority rules for "${a.title}" specify different escalation targets: "${a.escalationTarget}" vs "${b.escalationTarget}".`,
            recommendedReviewAction: 'Confirm the authoritative escalation target in the delegation matrix.',
            entities: [a, b],
            evidence: [
              makeEvidenceEntry(a, a.title, `Escalation: ${a.escalationTarget}`),
              makeEvidenceEntry(b, b.title, `Escalation: ${b.escalationTarget}`),
            ],
            relationshipPath: [`AuthorityRule: ${a.title}`, 'Escalation Conflict'],
            epistemicStatus: 'confirmed_conflict',
          });
        }
      } else if (holderA !== holderB && holderA !== '|' && holderB !== '|' && normKey(a.title) === normKey(b.title)) {
        const labelA = a.holderMemberId
          ? memById.get(a.holderMemberId)?.name || a.holderMemberId
          : posById.get(a.holderPositionId || '')?.title || a.holderPositionId || 'Unspecified';
        const labelB = b.holderMemberId
          ? memById.get(b.holderMemberId)?.name || b.holderMemberId
          : posById.get(b.holderPositionId || '')?.title || b.holderPositionId || 'Unspecified';
        pushConflict({
          id: makeConflictId('authority_holder_conflict', targetId, [a.id, b.id]),
          category: 'decision_authority',
          conflictType: 'authority_holder_conflict',
          severity: 'high',
          title: `Conflicting authority holders for "${a.title}"`,
          description: `Two active "${a.authorityType}" authority rules with identical title "${a.title}" assign different holders: "${labelA}" vs "${labelB}".`,
          recommendedReviewAction: 'Confirm whether both holders share authority or supersede the outdated holder.',
          entities: [a, b],
          evidence: [
            makeEvidenceEntry(a, a.title, `Holder: ${labelA} | Scope: ${a.scope}`),
            makeEvidenceEntry(b, b.title, `Holder: ${labelB} | Scope: ${b.scope}`),
          ],
          relationshipPath: [`AuthorityRule: ${a.title}`, `Holders: ${labelA} vs ${labelB}`],
          epistemicStatus: 'confirmed_conflict',
        });
      }
    }
  }

  // C3, C4, C5. ApprovalWorkflow authority mismatch, unresolved authority references, & circular approval workflows
  for (const wf of activeWorkflows) {
    const circularIdx = detectCircularApprovalStepIndices(wf.steps);
    if (wf.hasCircularEscalation || circularIdx.size > 0) {
      pushConflict({
        id: makeConflictId('circular_approval_workflow', targetId, [wf.id]),
        category: 'decision_authority',
        conflictType: 'circular_approval_workflow',
        severity: 'critical',
        title: `Circular escalation loop in Approval Workflow "${wf.title}"`,
        description: `ApprovalWorkflow "${wf.title}" contains an invalid circular/self escalation loop. Original escalation targets are preserved for human correction.`,
        recommendedReviewAction: 'Correct the circular escalation loop in the source approval policy before verifying this workflow.',
        entities: [wf],
        evidence: [
          makeEvidenceEntry(
            wf,
            wf.title,
            wf.steps
              .filter((st, idx) => st.isCircularEscalation || circularIdx.has(idx))
              .map((st) => `Step ${st.stepNumber}: ${st.approverLabel || st.approverPositionId || '?'} -> ${st.escalationTarget || '?'}`)
              .join('; ') || 'Circular escalation detected',
          ),
        ],
        relationshipPath: [`ApprovalWorkflow: ${wf.title}`, 'Circular Escalation Loop'],
        epistemicStatus: 'confirmed_conflict',
      });
    }

    for (const st of wf.steps || []) {
      if (!st.authorityRuleId) continue;
      const ar = authById.get(st.authorityRuleId);
      if (!ar || ar.status === 'archived') {
        pushConflict({
          id: makeConflictId('unresolved_authority_reference', targetId, [wf.id, st.authorityRuleId]),
          category: 'decision_authority',
          conflictType: 'unresolved_authority_reference',
          severity: 'medium',
          title: `Workflow "${wf.title}" Step ${st.stepNumber} references missing AuthorityRule`,
          description: `Step ${st.stepNumber} ("${st.action}") references AuthorityRule "${st.authorityRuleId}" which does not exist.`,
          recommendedReviewAction: 'Link Step to a valid documented AuthorityRule.',
          entities: [wf],
          evidence: [makeEvidenceEntry(wf, wf.title, `Step ${st.stepNumber} authorityRuleId=${st.authorityRuleId} (unresolved)`)],
          relationshipPath: [`ApprovalWorkflow: ${wf.title}`, `Step ${st.stepNumber}`, `AuthorityRule: [UNRESOLVED: ${st.authorityRuleId}]`],
          epistemicStatus: 'unresolved_reference',
        });
      } else {
        const posMismatch =
          Boolean(ar.holderPositionId) && Boolean(st.approverPositionId) && ar.holderPositionId !== st.approverPositionId;
        const memMismatch =
          Boolean(ar.holderMemberId) && Boolean(st.approverMemberId) && ar.holderMemberId !== st.approverMemberId;
        if (posMismatch || memMismatch) {
          const stepApprover = st.approverMemberId
            ? memById.get(st.approverMemberId)?.name || st.approverMemberId
            : posById.get(st.approverPositionId || '')?.title || st.approverPositionId || '?';
          const ruleHolder = ar.holderMemberId
            ? memById.get(ar.holderMemberId)?.name || ar.holderMemberId
            : posById.get(ar.holderPositionId || '')?.title || ar.holderPositionId || '?';
          pushConflict({
            id: makeConflictId('workflow_authority_mismatch', targetId, [wf.id, ar.id, `step${st.stepNumber}`]),
            category: 'cross_entity',
            conflictType: 'workflow_authority_mismatch',
            severity: 'high',
            title: `Workflow "${wf.title}" Step ${st.stepNumber} approver mismatches AuthorityRule "${ar.title}"`,
            description: `Step ${st.stepNumber} assigns approver "${stepApprover}", but linked AuthorityRule "${ar.title}" designates holder "${ruleHolder}".`,
            recommendedReviewAction: 'Reconcile the approval workflow step approver with the documented Authority Matrix.',
            entities: [wf, ar],
            evidence: [
              makeEvidenceEntry(wf, wf.title, `Step ${st.stepNumber} approver=${stepApprover}`),
              makeEvidenceEntry(ar, ar.title, `AuthorityRule holder=${ruleHolder}`),
            ],
            relationshipPath: [`ApprovalWorkflow: ${wf.title}`, `Step ${st.stepNumber}: ${stepApprover}`, `AuthorityRule: ${ar.title} (${ruleHolder})`],
            epistemicStatus: 'confirmed_conflict',
          });
        }
      }
    }
  }

  // ==========================================================================
  // CATEGORY D: SOP & POLICY CONFLICTS
  // ==========================================================================

  // D1. Overlapping active SOP versions (reuse canonical detector!)
  const overlapSopIds = detectOverlappingGovernanceIds(scoped.sops, targetId, { asOfDate });
  if (overlapSopIds.size >= 2) {
    const overlapping = activeSops.filter((s) => overlapSopIds.has(s.id));
    const grouped = new Map<string, typeof overlapping>();
    for (const s of overlapping) {
      const k = normKey(s.sopCode || s.title);
      const arr = grouped.get(k) || [];
      arr.push(s);
      grouped.set(k, arr);
    }
    for (const [, grp] of grouped.entries()) {
      if (grp.length < 2) continue;
      pushConflict({
        id: makeConflictId('overlapping_sop_version', targetId, grp.map((x) => x.id)),
        category: 'sop_policy',
        conflictType: 'overlapping_sop_version',
        severity: 'high',
        title: `Overlapping active SOP versions for "${grp[0].sopCode || grp[0].title}"`,
        description: `${grp.length} active non-superseded SOP versions overlap in effective period: ${grp.map((s) => `${s.sopCode || s.title}${s.versionLabel ? ` (${s.versionLabel})` : ''}`).join(' vs ')}.`,
        recommendedReviewAction: 'Confirm the active SOP version and mark older versions as superseded.',
        entities: grp,
        evidence: grp.map((s) => makeEvidenceEntry(s, s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, `Active SOP ${s.versionLabel || ''}`)),
        relationshipPath: [`SOP: ${grp[0].sopCode || grp[0].title}`, 'Overlapping Active Versions'],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  // D2. Overlapping active Policy versions (reuse canonical detector!)
  const overlapPolIds = detectOverlappingGovernanceIds(scoped.policies, targetId, { asOfDate });
  if (overlapPolIds.size >= 2) {
    const overlapping = activePolicies.filter((p) => overlapPolIds.has(p.id));
    const grouped = new Map<string, typeof overlapping>();
    for (const p of overlapping) {
      const k = normKey(p.policyCode || p.title);
      const arr = grouped.get(k) || [];
      arr.push(p);
      grouped.set(k, arr);
    }
    for (const [, grp] of grouped.entries()) {
      if (grp.length < 2) continue;
      pushConflict({
        id: makeConflictId('overlapping_policy_version', targetId, grp.map((x) => x.id)),
        category: 'sop_policy',
        conflictType: 'overlapping_policy_version',
        severity: 'high',
        title: `Overlapping active Policy versions for "${grp[0].policyCode || grp[0].title}"`,
        description: `${grp.length} active non-superseded Policy versions overlap in effective period: ${grp.map((p) => `${p.policyCode || p.title}${p.versionLabel ? ` (${p.versionLabel})` : ''}`).join(' vs ')}.`,
        recommendedReviewAction: 'Confirm the active Policy version and mark older versions as superseded.',
        entities: grp,
        evidence: grp.map((p) => makeEvidenceEntry(p, p.policyCode ? `${p.policyCode} — ${p.title}` : p.title, `Active Policy ${p.versionLabel || ''}`)),
        relationshipPath: [`Policy: ${grp[0].policyCode || grp[0].title}`, 'Overlapping Active Versions'],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  }

  // D3. Contradictory mandatory policy statements (strictly excludes recommendation-only policies!)
  const mandatoryPolicies = activePolicies.filter((p) => !p.isRecommendationOnly && (p.policyStatements || []).length > 0);
  for (let i = 0; i < mandatoryPolicies.length; i++) {
    for (let j = i + 1; j < mandatoryPolicies.length; j++) {
      const a = mandatoryPolicies[i];
      const b = mandatoryPolicies[j];
      if (!periodsOverlap(a, b)) continue;
      const sharedDept = (a.applicableDepartmentIds || []).some((d) => (b.applicableDepartmentIds || []).includes(d));
      const sharedPos = (a.applicablePositionIds || []).some((p) => (b.applicablePositionIds || []).includes(p));
      const sameCategory = Boolean(a.category && b.category && a.category === b.category);
      if (!sharedDept && !sharedPos && !sameCategory) continue;

      let pairFound: [string, string] | null = null;
      for (const sa of a.policyStatements) {
        for (const sb of b.policyStatements) {
          const aProhib = PROHIBITION_RE.test(sa);
          const bProhib = PROHIBITION_RE.test(sb);
          const aPerm = !aProhib && PERMISSION_OR_MANDATE_RE.test(sa);
          const bPerm = !bProhib && PERMISSION_OR_MANDATE_RE.test(sb);
          if (((aProhib && bPerm) || (bProhib && aPerm)) && shareSignificantDomainTerms(sa, sb)) {
            pairFound = [sa, sb];
            break;
          }
        }
        if (pairFound) break;
      }

      if (pairFound) {
        pushConflict({
          id: makeConflictId('mandatory_policy_contradiction', targetId, [a.id, b.id]),
          category: 'sop_policy',
          conflictType: 'mandatory_policy_contradiction',
          severity: 'high',
          title: `Contradictory mandatory policy statements: "${a.policyCode || a.title}" vs "${b.policyCode || b.title}"`,
          description: `Two active mandatory policies with overlapping scope and period contain contradictory directives.`,
          recommendedReviewAction: 'Review both mandatory policies with governance owners and supersede or clarify the conflicting clause.',
          entities: [a, b],
          evidence: [
            makeEvidenceEntry(a, a.policyCode ? `${a.policyCode} — ${a.title}` : a.title, `Mandatory: ${pairFound[0]}`),
            makeEvidenceEntry(b, b.policyCode ? `${b.policyCode} — ${b.title}` : b.title, `Mandatory: ${pairFound[1]}`),
          ],
          relationshipPath: [`Policy: ${a.policyCode || a.title}`, 'Contradicts', `Policy: ${b.policyCode || b.title}`],
          epistemicStatus: 'confirmed_conflict',
        });
      }
    }
  }

  // D4. SOP steps contradicting linked mandatory Policies
  for (const sop of activeSops) {
    for (const polId of sop.relatedPolicyIds || []) {
      const pol = polById.get(polId);
      if (!pol || pol.isRecommendationOnly || pol.status === 'archived' || pol.status === 'superseded') continue;
      if (!isActiveAtDate(pol, asOfDate)) continue;
      const polText = (pol.policyStatements || []).join(' ');
      const polRequiresApproval = REQUIRES_APPROVAL_RE.test(polText);
      const polProhibits = (pol.policyStatements || []).filter((s) => PROHIBITION_RE.test(s));

      for (const st of sop.steps || []) {
        const stepText = `${st.description} ${st.requiredApproval || ''}`;
        const bypassesApproval = polRequiresApproval && BYPASS_APPROVAL_RE.test(stepText);
        const violatesProhib = polProhibits.some(
          (ps) => !PROHIBITION_RE.test(stepText) && shareSignificantDomainTerms(ps, stepText),
        );
        if (bypassesApproval || violatesProhib) {
          pushConflict({
            id: makeConflictId('sop_policy_contradiction', targetId, [sop.id, pol.id, `step${st.stepNumber}`]),
            category: 'cross_entity',
            conflictType: 'sop_policy_contradiction',
            severity: 'high',
            title: `SOP "${sop.sopCode || sop.title}" Step ${st.stepNumber} contradicts Policy "${pol.policyCode || pol.title}"`,
            description: `SOP Step ${st.stepNumber} ("${st.description}") contradicts mandatory directive in linked Policy "${pol.policyCode || pol.title}".`,
            recommendedReviewAction: 'Align the SOP step with the mandatory policy or request a formal policy revision.',
            entities: [sop, pol],
            evidence: [
              makeEvidenceEntry(sop, sop.sopCode ? `${sop.sopCode} — ${sop.title}` : sop.title, `Step ${st.stepNumber}: ${st.description}`),
              makeEvidenceEntry(pol, pol.policyCode ? `${pol.policyCode} — ${pol.title}` : pol.title, `Mandatory: ${pol.policyStatements[0] || ''}`),
            ],
            relationshipPath: [`SOP: ${sop.sopCode || sop.title}`, `Step ${st.stepNumber}`, `Policy: ${pol.policyCode || pol.title}`],
            epistemicStatus: 'confirmed_conflict',
          });
        }
      }
    }
  }

  // D5. ApprovalWorkflow structures contradicting linked SOP approval requirements
  for (const wf of activeWorkflows) {
    for (const sopId of wf.relatedSopIds || []) {
      const sop = sopById.get(sopId);
      if (!sop || !isActiveAtDate(sop, asOfDate)) continue;
      const wfAuthIds = new Set([
        ...(wf.requiredAuthorityRuleIds || []),
        ...(wf.steps || []).map((st) => st.authorityRuleId).filter((x): x is string => Boolean(x)),
      ]);
      const missingAuthIds = (sop.requiredAuthorityRuleIds || []).filter((aid) => !wfAuthIds.has(aid));
      if (missingAuthIds.length > 0) {
        const missingNames = missingAuthIds.map((id) => authById.get(id)?.title || id);
        pushConflict({
          id: makeConflictId('sop_workflow_mismatch', targetId, [sop.id, wf.id, ...missingAuthIds]),
          category: 'cross_entity',
          conflictType: 'sop_workflow_mismatch',
          severity: 'medium',
          title: `Approval Workflow "${wf.title}" missing SOP "${sop.sopCode || sop.title}" required authority`,
          description: `SOP "${sop.sopCode || sop.title}" requires authority rule(s) [${missingNames.join(', ')}] that are not included in linked ApprovalWorkflow "${wf.title}".`,
          recommendedReviewAction: 'Update the ApprovalWorkflow or SOP so required approval authorities match.',
          entities: [sop, wf],
          evidence: [
            makeEvidenceEntry(sop, sop.sopCode ? `${sop.sopCode} — ${sop.title}` : sop.title, `Requires authorities: ${missingNames.join(', ')}`),
            makeEvidenceEntry(wf, wf.title, `Workflow includes ${wfAuthIds.size} authority rule(s)`),
          ],
          relationshipPath: [`SOP: ${sop.sopCode || sop.title}`, `ApprovalWorkflow: ${wf.title}`, `Missing Authority: ${missingNames.join(', ')}`],
          epistemicStatus: 'confirmed_conflict',
        });
      }
    }
  }

  // ==========================================================================
  // CATEGORY E: TEMPORAL & LIFECYCLE CONFLICTS
  // ==========================================================================

  const checkTemporalReference = (
    owner: AnyCompanyKnowledgeEntity,
    ownerLabel: string,
    target: AnyCompanyKnowledgeEntity | undefined,
    targetLabel: string,
    relLabel: string,
  ) => {
    if (!target) return;
    if (target.status === 'superseded') {
      pushConflict({
        id: makeConflictId('superseded_entity_reference', targetId, [owner.id, target.id]),
        category: 'temporal_lifecycle',
        conflictType: 'superseded_entity_reference',
        severity: 'high',
        title: `Active "${ownerLabel}" references superseded ${relLabel} "${targetLabel}"`,
        description: `Currently active "${ownerLabel}" still references "${targetLabel}", which has been superseded${target.supersededById ? ` by ${target.supersededById}` : ''}.`,
        recommendedReviewAction: 'Update the active governance record to reference the current version.',
        entities: [owner, target],
        evidence: [
          makeEvidenceEntry(owner, ownerLabel, `References ${relLabel}: ${targetLabel}`),
          makeEvidenceEntry(target, targetLabel, `Status: superseded${target.supersededById ? ` (by ${target.supersededById})` : ''}`),
        ],
        relationshipPath: [ownerLabel, `References (${relLabel})`, `${targetLabel} [SUPERSEDED]`],
        epistemicStatus: 'confirmed_conflict',
      });
    } else if (isExpiredAtDate(target, asOfDate)) {
      pushConflict({
        id: makeConflictId('expired_governance_reference', targetId, [owner.id, target.id]),
        category: 'temporal_lifecycle',
        conflictType: 'expired_governance_reference',
        severity: 'high',
        title: `Active "${ownerLabel}" references expired ${relLabel} "${targetLabel}"`,
        description: `Currently active "${ownerLabel}" references "${targetLabel}", whose validity ended on ${target.validTo} (before ${asOfDate}).`,
        recommendedReviewAction: 'Confirm whether the referenced record should be renewed or replaced.',
        entities: [owner, target],
        evidence: [
          makeEvidenceEntry(owner, ownerLabel, `References ${relLabel}: ${targetLabel}`),
          makeEvidenceEntry(target, targetLabel, `Expired validTo=${target.validTo} (asOf=${asOfDate})`),
        ],
        relationshipPath: [ownerLabel, `References (${relLabel})`, `${targetLabel} [EXPIRED ${target.validTo}]`],
        epistemicStatus: 'confirmed_conflict',
      });
    } else if (isFutureAtDate(target, asOfDate)) {
      pushConflict({
        id: makeConflictId('future_effective_reference', targetId, [owner.id, target.id]),
        category: 'temporal_lifecycle',
        conflictType: 'future_effective_reference',
        severity: 'medium',
        title: `Active "${ownerLabel}" references future-effective ${relLabel} "${targetLabel}"`,
        description: `Currently active "${ownerLabel}" references "${targetLabel}", which is not effective until ${target.effectiveDate || target.validFrom} (after ${asOfDate}).`,
        recommendedReviewAction: 'Verify effective dates before activating this reference in current operations.',
        entities: [owner, target],
        evidence: [
          makeEvidenceEntry(owner, ownerLabel, `Active as of ${asOfDate}`),
          makeEvidenceEntry(target, targetLabel, `Future effectiveDate=${target.effectiveDate || target.validFrom}`),
        ],
        relationshipPath: [ownerLabel, `References (${relLabel})`, `${targetLabel} [FUTURE ${target.effectiveDate || target.validFrom}]`],
        epistemicStatus: 'confirmed_conflict',
      });
    }
  };

  for (const sop of activeSops) {
    const label = sop.sopCode ? `${sop.sopCode} — ${sop.title}` : sop.title;
    for (const pid of sop.relatedPolicyIds || []) {
      const p = polById.get(pid);
      checkTemporalReference(sop, label, p, p ? (p.policyCode ? `${p.policyCode} — ${p.title}` : p.title) : pid, 'Policy');
    }
    for (const aid of sop.requiredAuthorityRuleIds || []) {
      const a = authById.get(aid);
      checkTemporalReference(sop, label, a, a?.title || aid, 'AuthorityRule');
    }
  }
  for (const wf of activeWorkflows) {
    for (const pid of wf.relatedPolicyIds || []) {
      const p = polById.get(pid);
      checkTemporalReference(wf, wf.title, p, p ? (p.policyCode ? `${p.policyCode} — ${p.title}` : p.title) : pid, 'Policy');
    }
    for (const sid of wf.relatedSopIds || []) {
      const s = sopById.get(sid);
      checkTemporalReference(wf, wf.title, s, s ? (s.sopCode ? `${s.sopCode} — ${s.title}` : s.title) : sid, 'SOP');
    }
    for (const aid of wf.requiredAuthorityRuleIds || []) {
      const a = authById.get(aid);
      checkTemporalReference(wf, wf.title, a, a?.title || aid, 'AuthorityRule');
    }
  }

  // E4. Verified records with unresolved pending knowledge updates (Phase A1/A3 integration)
  for (const cand of scoped.pendingUpdates || []) {
    if (cand.status !== 'pending' && cand.status !== 'deferred') continue;
    pushConflict({
      id: makeConflictId('pending_verified_update', targetId, [cand.id, cand.targetEntityId]),
      category: 'temporal_lifecycle',
      conflictType: 'pending_verified_update',
      severity: cand.temporalRelation === 'older' ? 'low' : 'medium',
      title: `Verified record "${cand.targetTitle}" has pending proposed update`,
      description: cand.reason,
      recommendedReviewAction: 'Review the staged Knowledge Update candidate in Company Knowledge (Confirm Update, Keep Existing, or Reject).',
      entities: [],
      evidence: [
        {
          entityId: cand.targetEntityId,
          entityType: cand.entityType,
          label: cand.targetTitle,
          claim: `Pending update from ${cand.incomingDocumentName || cand.incomingDocumentId} (${cand.temporalRelation})`,
          verificationStatus: 'verified',
          effectivePeriod: cand.existingEffectiveDate,
          sourceDocumentId: cand.incomingDocumentId,
          documentName: cand.incomingDocumentName,
          sourceLocation: cand.incomingSourceLocation,
        },
      ],
      relationshipPath: [`Verified Record: ${cand.targetTitle}`, `Pending Update (${cand.temporalRelation})`],
      epistemicStatus: 'potential_conflict',
    });
  }

  // ==========================================================================
  // CATEGORY F (Phase D1.1): EXTERNAL BUSINESS CONTEXT & CROSS-COMPANY CONFLICTS
  // ==========================================================================
  const CROSS_COMPANY_RE =
    /\b(inter[- ]?company|cross[- ]?company|hubungan\s+antar|distributor.*produsen|produsen.*distributor|holding|parent\s+company|affiliate)\b/i;

  const activeExternalFindings = (scoped.documentFindings || [])
    .filter((f) => !isInternalPrimaryRecord(f) && isActiveAtDate(f, asOfDate));

  for (const ext of activeExternalFindings) {
    if (ext.informationClass !== 'conflicting_information' && ext.contextCategory !== 'external_conflict') {
      continue;
    }
    const isCrossCompany =
      ext.contextCategory === 'inter_company_relationship' ||
      Boolean(ext.interCompanyRelation) ||
      CROSS_COMPANY_RE.test(`${ext.title} ${ext.summary}`);
    const scope: CompanyConflictScope = isCrossCompany ? 'cross_company_relationship' : 'external_context';
    const cType: CompanyConflictType = isCrossCompany
      ? 'cross_company_relationship_conflict'
      : 'external_context_conflict';
    const subjectLabel = ext.subjectCompanyName || ext.subjectCompanyKey || 'Related Entity';

    pushConflict({
      id: makeConflictId(cType, targetId, [ext.id]),
      conflictScope: scope,
      category: 'cross_entity',
      conflictType: cType,
      severity: 'medium',
      title: `[${scope === 'cross_company_relationship' ? 'Cross-Company' : 'External Context'}] ${ext.title}`,
      description: `Conflict recorded in external business context for "${subjectLabel}"${ext.interCompanyRelation ? ` (${ext.interCompanyRelation})` : ''}: ${ext.summary}. Preserved for human review without affecting internal primary company records.`,
      recommendedReviewAction: 'Review the conflicting external/cross-company source excerpt and confirm with management before relying on it.',
      entities: [ext],
      evidence: [
        makeEvidenceEntry(
          ext,
          `${subjectLabel} — ${ext.title}`,
          ext.summary,
        ),
      ],
      relationshipPath: [
        `External Context: ${subjectLabel}`,
        scope === 'cross_company_relationship' ? 'Cross-Company Relationship Conflict' : 'External Context Conflict',
      ],
      epistemicStatus: ext.status === 'verified' ? 'confirmed_conflict' : 'potential_conflict',
    });
  }

  // ==========================================================================
  // CATEGORY F2 (Phase D2.3): CROSS-DOCUMENT SOCIAL CHANNEL STATUS CONFLICTS
  // ==========================================================================
  const channelEvidence = extractCrossDocumentChannelEvidence(state, targetId, asOfDate);
  const docById = new Map((scoped.documents || []).map((d) => [d.id, d]));
  const byHandle = new Map<string, ChannelStatusEvidenceUnit[]>();
  for (const unit of channelEvidence) {
    // Same-row / same-doc ambiguous_mixed units MUST NOT generate a cross-document conflict alone
    if (unit.interpretedStatusSignal === 'ambiguous_mixed') continue;
    const arr = byHandle.get(unit.normalizedHandle) || [];
    arr.push(unit);
    byHandle.set(unit.normalizedHandle, arr);
  }

  for (const [handle, units] of byHandle.entries()) {
    const officialDocs = units.filter((u) => u.interpretedStatusSignal === 'official_claim');
    const leadDocs = units.filter((u) => u.interpretedStatusSignal === 'lead_unconfirmed');
    if (officialDocs.length === 0 || leadDocs.length === 0) continue;

    // Require strictly distinct documents (docA.id !== docB.id)
    const docA = officialDocs[0];
    const docB = leadDocs.find((u) => u.documentId !== docA.documentId);
    if (!docB) continue;

    const entityA = docById.get(docA.documentId);
    const entityB = docById.get(docB.documentId);
    const entities: AnyCompanyKnowledgeEntity[] = [entityA, entityB].filter(
      (x): x is NonNullable<typeof x> => Boolean(x),
    );
    const formatLocs = (u: ChannelStatusEvidenceUnit) =>
      u.additionalLocations?.length ? `${u.sourceLocation} (+ ${u.additionalLocations.join('; ')})` : u.sourceLocation;
    const bothVerified = docA.verificationStatus === 'verified' && docB.verificationStatus === 'verified';

    pushConflict({
      id: makeConflictId('cross_document_channel_status_conflict', targetId, [handle, docA.documentId, docB.documentId]),
      conflictScope: 'cross_company_relationship',
      category: 'cross_entity',
      conflictType: 'cross_document_channel_status_conflict',
      severity: 'medium',
      title: `Cross-Document Channel Verification Conflict: ${handle} (Official vs LEAD)`,
      description: `Document "${docA.documentName}" describes ${handle} as an official/confirmed channel, whereas distinct document "${docB.documentName}" classifies ${handle} as a LEAD / unconfirmed channel requiring verification. Both source excerpts are preserved; human confirmation is required.`,
      recommendedReviewAction: `Confirm actual ownership and verification status of ${handle} directly with management/legal before citing it as an official channel.`,
      entities,
      evidence: [
        {
          entityId: docA.documentId,
          entityType: 'company_document',
          label: `${docA.documentName} (${handle} — official_claim)`,
          claim: `[${docA.boundaryType}] ${docA.sourceExcerpt}`,
          verificationStatus: docA.verificationStatus,
          sourceDocumentId: docA.documentId,
          documentName: docA.documentName,
          sourceLocation: formatLocs(docA),
        },
        {
          entityId: docB.documentId,
          entityType: 'company_document',
          label: `${docB.documentName} (${handle} — lead_unconfirmed)`,
          claim: `[${docB.boundaryType}] ${docB.sourceExcerpt}`,
          verificationStatus: docB.verificationStatus,
          sourceDocumentId: docB.documentId,
          documentName: docB.documentName,
          sourceLocation: formatLocs(docB),
        },
      ],
      relationshipPath: [
        `Channel: ${handle}`,
        `${docA.documentName} (official_claim) vs ${docB.documentName} (lead_unconfirmed)`,
      ],
      epistemicStatus: bothVerified ? 'confirmed_conflict' : 'potential_conflict',
    });
  }

  // E5. Historical conflicts (when includeHistorical === true): overlapping superseded/expired records
  if (includeHistorical) {
    const historicalPolicies = (scoped.policies || []).filter(
      (p) => p.status === 'superseded' || isExpiredAtDate(p, asOfDate),
    );
    for (let i = 0; i < historicalPolicies.length; i++) {
      for (let j = i + 1; j < historicalPolicies.length; j++) {
        const a = historicalPolicies[i];
        const b = historicalPolicies[j];
        const codeA = normKey(a.policyCode);
        const codeB = normKey(b.policyCode);
        if (codeA && codeB && codeA !== codeB) continue;
        if ((codeA && codeA === codeB) || normKey(a.title) === normKey(b.title)) {
          if (periodsOverlap(a, b)) {
            pushConflict({
              id: makeConflictId('overlapping_policy_version', targetId, ['hist', a.id, b.id]),
              category: 'temporal_lifecycle',
              conflictType: 'overlapping_policy_version',
              severity: 'low',
              title: `Historical overlapping Policy versions for "${a.policyCode || a.title}"`,
              description: `Two historical/superseded policy versions overlapped in effective period (${formatPeriod(a) || '?'} vs ${formatPeriod(b) || '?'}).`,
              recommendedReviewAction: 'Historical audit note — no current operational action required unless backdated reporting is affected.',
              entities: [a, b],
              evidence: [
                makeEvidenceEntry(a, a.policyCode ? `${a.policyCode} — ${a.title}` : a.title, `Historical Policy ${a.versionLabel || ''}`),
                makeEvidenceEntry(b, b.policyCode ? `${b.policyCode} — ${b.title}` : b.title, `Historical Policy ${b.versionLabel || ''}`),
              ],
              relationshipPath: [`Historical Policy: ${a.policyCode || a.title}`, 'Historical Overlap'],
              epistemicStatus: 'historical_conflict',
              isHistoricalConflict: true,
            });
          }
        }
      }
    }
  }

  // Deterministic sort: severity -> open/under_review before resolved/accepted_risk -> id
  const statusOrder: Record<CompanyConflictStatus, number> = {
    open: 0,
    under_review: 1,
    accepted_risk: 2,
    resolved: 3,
    superseded: 4,
  };
  const conflicts = Array.from(conflictMap.values()).sort((a, b) => {
    const sDiff = statusOrder[a.status] - statusOrder[b.status];
    if (sDiff !== 0) return sDiff;
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.id.localeCompare(b.id);
  });

  const summary = emptySummary();
  summary.total = conflicts.length;
  for (const c of conflicts) {
    summary.bySeverity[c.severity]++;
    summary.byCategory[c.category]++;
    summary.byStatus[c.status]++;
    if (c.isHistoricalConflict) summary.historicalCount++;
    if (c.reopenedFrom) summary.reopenedCount++;
  }

  return {
    companyId: targetId,
    asOfDate,
    includeHistorical,
    conflicts,
    summary,
  };
}

// ============================================================================
// 4. HUMAN CONFLICT RESOLUTION GOVERNANCE (ZERO SOURCE MUTATION)
// ============================================================================

/**
 * Records an explicit human governance decision (`under_review`, `resolved`, `accepted_risk`)
 * for a detected conflict.
 * - Requires non-empty `actorName` and `resolutionNotes` (for `resolved` and `accepted_risk`).
 * - NEVER silently modifies source entities.
 * - Preserves full resolution history and stores `evidenceFingerprint` so future source changes
 *   automatically reopen the conflict.
 */
export function recordConflictGovernanceDecision(
  state: CompanyKnowledgeState,
  params: {
    companyId: string;
    conflictId: string;
    nextStatus: Extract<CompanyConflictStatus, 'under_review' | 'resolved' | 'accepted_risk' | 'open'>;
    actorName: string;
    resolutionNotes: string;
    evidenceFingerprint: string;
    now?: string;
  },
): {
  ok: boolean;
  nextState: CompanyKnowledgeState;
  record?: CompanyConflictResolutionRecord;
  error?: string;
} {
  const companyId = (params.companyId || '').trim();
  const conflictId = (params.conflictId || '').trim();
  const actorName = (params.actorName || '').trim();
  const notes = (params.resolutionNotes || '').trim();
  const now = params.now || new Date().toISOString();

  if (!companyId || !conflictId) {
    return { ok: false, nextState: state, error: 'companyId and conflictId are required.' };
  }
  if (!actorName) {
    return { ok: false, nextState: state, error: 'Governance violation: responsible actorName is required.' };
  }
  if ((params.nextStatus === 'resolved' || params.nextStatus === 'accepted_risk') && !notes) {
    return {
      ok: false,
      nextState: state,
      error: 'Governance violation: resolutionNotes explaining the resolution basis are required before marking Resolved or Accepted Risk.',
    };
  }

  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(state)));
  if (!Array.isArray(next.conflictResolutions)) next.conflictResolutions = [];

  const idx = next.conflictResolutions.findIndex(
    (r) => r.companyId === companyId && r.conflictId === conflictId,
  );
  const existing = idx >= 0 ? next.conflictResolutions[idx] : undefined;
  const historyEntry = {
    status: params.nextStatus,
    actorName,
    notes: notes || `Status updated to ${params.nextStatus}`,
    recordedAt: now,
    evidenceFingerprint: params.evidenceFingerprint,
  };
  const updated: CompanyConflictResolutionRecord = {
    conflictId,
    companyId,
    status: params.nextStatus,
    resolutionNotes: notes || existing?.resolutionNotes || '',
    resolvedBy: actorName,
    resolvedAt: now,
    evidenceFingerprint: params.evidenceFingerprint,
    history: [...(existing?.history || []), historyEntry],
  };

  if (idx >= 0) next.conflictResolutions[idx] = updated;
  else next.conflictResolutions.push(updated);

  next.updatedAt = now;
  return { ok: true, nextState: next, record: updated };
}
