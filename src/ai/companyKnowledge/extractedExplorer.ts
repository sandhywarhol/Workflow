/**
 * Phase D3.2 — Unified Extracted Knowledge Explorer (Pure Derived Selector)
 *
 * Read-only, deterministic derived view over authoritative `CompanyKnowledgeState` collections:
 * - ZERO data duplication and ZERO mutation of authoritative records (`schemaVersion: 1`).
 * - Deterministic 13-category mapping (never relies solely on Gemini category labels).
 * - Strict 1-to-1 primary category assignment (no unintended duplicate record visibility).
 * - Historical records (including historical vacant positions) are strictly separated from current records.
 * - Strict MAL (primary/internal) vs GTB (related/external_context) isolation with Phase D1.1–D2.10 legacy defaults.
 * - Honest lexical search (never claims semantic/vector retrieval).
 * - Attaches read-only Phase B5 conflicts and Click-to-Source document availability checks.
 */
import {
  detectCompanyKnowledgeConflicts,
  type CompanyKnowledgeConflictRecord,
} from './conflictDetection';
import type {
  CompanyDataScope,
  CompanyEntityRole,
  CompanyEntityType,
  CompanyKnowledgeState,
  CompanyRecordHistoryEntry,
  CompanyRecordRevisionSnapshot,
  CompanyVerificationStatus,
} from './types';

export type ExplorerCategoryKey =
  | 'company_profile'
  | 'brands_products'
  | 'organization'
  | 'positions'
  | 'people'
  | 'responsibilities_assignments'
  | 'authority_management'
  | 'sops'
  | 'policies'
  | 'workflows'
  | 'inter_company_relationships'
  | 'historical_information'
  | 'document_findings';

export interface ExplorerCategoryDef {
  key: ExplorerCategoryKey;
  labelEn: string;
  labelId: string;
}

export const EXPLORER_CATEGORIES: readonly ExplorerCategoryDef[] = [
  { key: 'company_profile', labelEn: 'Company Profile', labelId: 'Profil Perusahaan' },
  { key: 'brands_products', labelEn: 'Brands & Products', labelId: 'Brand & Produk' },
  { key: 'organization', labelEn: 'Organization', labelId: 'Organisasi' },
  { key: 'positions', labelEn: 'Positions', labelId: 'Jabatan' },
  { key: 'people', labelEn: 'People', labelId: 'SDM & Anggota' },
  { key: 'responsibilities_assignments', labelEn: 'Responsibilities & Assignments', labelId: 'Tanggung Jawab & Penugasan' },
  { key: 'authority_management', labelEn: 'Authority & Management', labelId: 'Wewenang & Manajemen' },
  { key: 'sops', labelEn: 'SOPs', labelId: 'SOP' },
  { key: 'policies', labelEn: 'Policies', labelId: 'Kebijakan' },
  { key: 'workflows', labelEn: 'Workflows', labelId: 'Alur Persetujuan' },
  { key: 'inter_company_relationships', labelEn: 'Inter-company Relationships', labelId: 'Relasi Antar-Perusahaan' },
  { key: 'historical_information', labelEn: 'Historical Information', labelId: 'Informasi Historis' },
  { key: 'document_findings', labelEn: 'Document Findings', labelId: 'Temuan Dokumen' },
];

export interface ExplorerRecordItem {
  id: string;
  companyId: string;
  entityType: CompanyEntityType;
  category: ExplorerCategoryKey;
  title: string;
  summary: string;
  details: Array<{ label: string; value: string }>;
  subjectCompanyName: string;
  entityRole: CompanyEntityRole;
  dataScope: CompanyDataScope;
  contextCategory?: string;
  interCompanyRelation?: string;
  status: CompanyVerificationStatus;
  isHistorical: boolean;
  temporalLabel: 'historical' | 'current';
  effectiveDate?: string;
  validFrom?: string;
  validTo?: string;
  documentId?: string;
  documentName?: string;
  hasSourceDocument: boolean;
  sourceLocation?: string;
  sourceExcerpt?: string;
  extractedAt?: string;
  hasProvenance: boolean;
  version: number;
  history: CompanyRecordHistoryEntry[];
  revisionSnapshots: CompanyRecordRevisionSnapshot[];
  relatedEntities: string[];
  conflicts: Array<{ id: string; conflictType: string; severity: string; title: string; status: string }>;
  searchBlob: string;
}

export interface ExplorerFilterState {
  category: ExplorerCategoryKey | 'all';
  scope: 'all' | 'primary_internal' | 'related_external';
  subjectCompany: string | 'all';
  status: CompanyVerificationStatus | 'all';
  documentId: string | 'all';
  temporal: 'all' | 'current' | 'historical';
  query: string;
}

export const DEFAULT_EXPLORER_FILTERS: ExplorerFilterState = {
  category: 'all',
  scope: 'all',
  subjectCompany: 'all',
  status: 'all',
  documentId: 'all',
  temporal: 'all',
  query: '',
};

export interface ExplorerDataset {
  companyId: string;
  primaryCompanyName: string;
  allRecords: ExplorerRecordItem[];
  categoryCounts: Record<ExplorerCategoryKey, number>;
  subjectCompanies: string[];
  sourceDocuments: Array<{ id: string; name: string }>;
  missingProvenanceCount: number;
}

function resolveRole(rec: { entityRole?: CompanyEntityRole; dataScope?: CompanyDataScope }): CompanyEntityRole {
  if (rec.entityRole === 'related' || rec.dataScope === 'external_context') return 'related';
  return 'primary';
}

function resolveScope(rec: { entityRole?: CompanyEntityRole; dataScope?: CompanyDataScope }): CompanyDataScope {
  if (rec.dataScope === 'external_context' || rec.entityRole === 'related') return 'external_context';
  return 'internal';
}

function isRecordHistorical(rec: {
  isHistorical?: boolean;
  status?: CompanyVerificationStatus;
  informationClass?: string;
  entityType?: CompanyEntityType;
}): boolean {
  return Boolean(
    rec.isHistorical === true ||
      rec.status === 'superseded' ||
      rec.informationClass === 'historical_performance' ||
      rec.entityType === 'performance_record',
  );
}

/**
 * Deterministically maps an authoritative entity to its single canonical primary category.
 * Historical records (including historical positions) are strictly separated into `historical_information`.
 */
export function resolveCanonicalExplorerCategory(rec: {
  entityType: CompanyEntityType;
  isHistorical?: boolean;
  status?: CompanyVerificationStatus;
  informationClass?: string;
  contextCategory?: string;
}): ExplorerCategoryKey {
  if (isRecordHistorical(rec)) return 'historical_information';

  switch (rec.entityType) {
    case 'company':
      return 'company_profile';
    case 'brand':
    case 'brand_guideline':
    case 'product':
    case 'service':
      return 'brands_products';
    case 'department':
    case 'reporting_relationship':
      return 'organization';
    case 'position':
      return 'positions';
    case 'organization_member':
      return 'people';
    case 'member_position_assignment':
      return 'responsibilities_assignments';
    case 'authority_rule':
      return 'authority_management';
    case 'sop':
      return 'sops';
    case 'policy':
      return 'policies';
    case 'approval_workflow':
      return 'workflows';
    case 'document_finding':
      if (rec.contextCategory === 'inter_company_relationship') {
        return 'inter_company_relationships';
      }
      return 'document_findings';
    default:
      return 'document_findings';
  }
}

/**
 * Builds the complete derived, read-only `ExplorerDataset` for a single company.
 * Strictly isolated by `companyId` and never mutates `state`.
 */
export function buildExtractedKnowledgeExplorerDataset(
  state: CompanyKnowledgeState,
  companyId: string,
  primaryCompanyName = '',
): ExplorerDataset {
  const docMap = new Map<string, string>();
  for (const d of state.documents || []) {
    if (d.companyId === companyId) {
      docMap.set(d.id, d.fileName || d.title || d.id);
    }
  }

  // Read-only B5 conflict lookup indexed by affected entityId
  const b5 = detectCompanyKnowledgeConflicts(state, companyId);
  const conflictsByEntity = new Map<string, CompanyKnowledgeConflictRecord[]>();
  for (const c of b5.conflicts || []) {
    for (const eid of c.affectedEntityIds || []) {
      if (!eid) continue;
      if (!conflictsByEntity.has(eid)) conflictsByEntity.set(eid, []);
      conflictsByEntity.get(eid)!.push(c);
    }
  }

  const allRecords: ExplorerRecordItem[] = [];
  const seenIds = new Set<string>();
  const subjectSet = new Set<string>();

  const pushEntity = (
    rec: any,
    title: string,
    summary: string,
    details: Array<{ label: string; value: string }>,
    relatedEntities: string[] = [],
  ) => {
    if (!rec || rec.companyId !== companyId) return;
    if (seenIds.has(rec.id)) return;
    seenIds.add(rec.id);

    const entityRole = resolveRole(rec);
    const dataScope = resolveScope(rec);
    const isHist = isRecordHistorical(rec);
    const category = resolveCanonicalExplorerCategory(rec);

    const subjectCompanyName =
      (rec.subjectCompanyName && String(rec.subjectCompanyName).trim()) ||
      (entityRole === 'primary' ? primaryCompanyName || 'Primary Company' : 'Unresolved External Entity');
    subjectSet.add(subjectCompanyName);

    const docId: string | undefined = rec.documentId || undefined;
    const hasSourceDocument = Boolean(docId && docMap.has(docId));
    const documentName: string | undefined =
      rec.documentName || (docId ? docMap.get(docId) : undefined) || undefined;
    const hasProvenance = Boolean(docId || documentName || rec.sourceLocation || rec.sourceExcerpt);

    const attachedConflicts = (conflictsByEntity.get(rec.id) || []).map((c) => ({
      id: c.id,
      conflictType: c.conflictType,
      severity: c.severity,
      title: c.title,
      status: c.status,
    }));

    const cleanDetails = details.filter((d) => d.value && d.value.trim().length > 0);
    const cleanRelated = Array.from(new Set(relatedEntities.map((x) => String(x || '').trim()).filter(Boolean)));

    const searchBlob = [
      title,
      summary,
      rec.entityType,
      category,
      subjectCompanyName,
      entityRole,
      dataScope,
      rec.contextCategory,
      rec.interCompanyRelation,
      documentName,
      rec.sourceLocation,
      rec.sourceExcerpt,
      ...cleanDetails.map((d) => `${d.label} ${d.value}`),
      ...cleanRelated,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    allRecords.push({
      id: rec.id,
      companyId: rec.companyId,
      entityType: rec.entityType,
      category,
      title: title || rec.entityType,
      summary: summary || '',
      details: cleanDetails,
      subjectCompanyName,
      entityRole,
      dataScope,
      contextCategory: rec.contextCategory,
      interCompanyRelation: rec.interCompanyRelation,
      status: rec.status || 'needs_review',
      isHistorical: isHist,
      temporalLabel: isHist ? 'historical' : 'current',
      effectiveDate: rec.effectiveDate,
      validFrom: rec.validFrom,
      validTo: rec.validTo,
      documentId: docId,
      documentName,
      hasSourceDocument,
      sourceLocation: rec.sourceLocation,
      sourceExcerpt: rec.sourceExcerpt,
      extractedAt: rec.extractedAt,
      hasProvenance,
      version: rec.version || 1,
      history: Array.isArray(rec.history) ? rec.history : [],
      revisionSnapshots: Array.isArray(rec.revisionSnapshots) ? rec.revisionSnapshots : [],
      relatedEntities: cleanRelated,
      conflicts: attachedConflicts,
      searchBlob,
    });
  };

  for (const r of state.companyProfiles || []) {
    pushEntity(r, r.name, r.businessModel || r.description || '', [
      { label: 'Legal Name', value: r.legalName || '' },
      { label: 'Industry', value: r.industry || '' },
      { label: 'Business Model', value: r.businessModel || '' },
      { label: 'Headquarters', value: r.headquarters || '' },
      { label: 'Website', value: r.website || '' },
    ]);
  }
  for (const r of state.brands || []) {
    pushEntity(r, r.name, r.tagline || r.description || '', [
      { label: 'Tagline', value: r.tagline || '' },
      { label: 'Positioning', value: r.positioning || '' },
      { label: 'Target Market', value: r.targetMarket || '' },
    ]);
  }
  for (const r of state.brandGuidelines || []) {
    pushEntity(r, r.title, r.description || '', [
      { label: 'Tone of Voice', value: r.toneOfVoice || '' },
    ]);
  }
  for (const r of state.products || []) {
    pushEntity(r, r.name, r.description || [r.category, r.priceRange].filter(Boolean).join(' · '), [
      { label: 'Category', value: r.category || '' },
      { label: 'Price Range', value: r.priceRange || '' },
    ]);
  }
  for (const r of state.services || []) {
    pushEntity(r, r.name, r.description || '', [
      { label: 'Category', value: r.category || '' },
      { label: 'Pricing Model', value: r.pricingModel || '' },
    ]);
  }
  for (const r of state.departments || []) {
    pushEntity(r, r.name, r.description || '', [
      { label: 'Responsibilities', value: (r.responsibilities || []).join('; ') },
    ]);
  }
  for (const r of state.reportingRelationships || []) {
    pushEntity(r, `${r.subordinatePositionId} → ${r.managerPositionId}`, r.description || r.relationType || '', [
      { label: 'Relation Type', value: r.relationType || '' },
      { label: 'Subordinate', value: r.subordinatePositionId || '' },
      { label: 'Manager', value: r.managerPositionId || '' },
    ], [r.subordinatePositionId || '', r.managerPositionId || ''].filter(Boolean));
  }
  for (const r of state.positions || []) {
    pushEntity(r, r.title, r.description || '', [
      { label: 'Level', value: r.level || '' },
      { label: 'Department ID', value: r.departmentId || '' },
      { label: 'Responsibilities', value: (r.responsibilities || []).join('; ') },
      { label: 'Historical', value: r.isHistorical ? 'Yes (historical / vacant posting)' : 'No' },
    ]);
  }
  for (const r of state.members || []) {
    pushEntity(r, r.name, r.role || r.description || '', [
      { label: 'Role', value: r.role || '' },
      { label: 'Department ID', value: r.departmentId || '' },
    ]);
  }
  for (const r of state.memberAssignments || []) {
    pushEntity(r, `${r.memberId} → ${r.positionId}`, r.description || r.assignmentType || '', [
      { label: 'Assignment Type', value: r.assignmentType || '' },
      { label: 'Member ID', value: r.memberId || '' },
      { label: 'Position ID', value: r.positionId || '' },
    ], [r.memberId, r.positionId]);
  }
  for (const r of state.authorityRules || []) {
    pushEntity(r, r.title, r.scope || r.description || '', [
      { label: 'Authority Type', value: r.authorityType || '' },
      { label: 'Scope', value: r.scope || '' },
      {
        label: 'Amount Limit',
        value:
          r.maxAmount !== undefined
            ? `${r.currency || ''} ${r.minAmount !== undefined ? `${r.minAmount}–` : ''}${r.maxAmount}`.trim()
            : '',
      },
    ]);
  }
  for (const r of state.sops || []) {
    pushEntity(r, r.sopCode ? `${r.sopCode} — ${r.title}` : r.title, r.purpose || r.description || '', [
      { label: 'SOP Code', value: r.sopCode || '' },
      { label: 'Scope', value: r.scope || '' },
      { label: 'Steps', value: (r.steps || []).map((s: any, i: number) => `${i + 1}. ${typeof s === 'string' ? s : s.title || s.description || ''}`).join(' | ') },
    ]);
  }
  for (const r of state.policies || []) {
    pushEntity(r, r.policyCode ? `${r.policyCode} — ${r.title}` : r.title, r.description || (r.policyStatements || []).join('; '), [
      { label: 'Policy Code', value: r.policyCode || '' },
      { label: 'Category', value: r.category || '' },
      { label: 'Statements', value: (r.policyStatements || []).join('; ') },
      { label: 'Enforcement / Legal Notes', value: r.enforcementNotes || '' },
    ]);
  }
  for (const r of state.approvalWorkflows || []) {
    pushEntity(r, r.title, r.scope || r.description || '', [
      { label: 'Trigger', value: r.triggerCondition || '' },
      { label: 'Steps Count', value: String((r.steps || []).length) },
    ]);
  }
  for (const r of state.customerSegments || []) {
    pushEntity(r, r.name, r.description || '', []);
  }
  for (const r of state.competitors || []) {
    pushEntity(r, r.name, r.description || '', []);
  }
  for (const r of state.businessObjectives || []) {
    pushEntity(r, r.title, r.description || '', []);
  }
  for (const r of state.businessStrategies || []) {
    pushEntity(r, r.title, r.description || '', []);
  }
  for (const r of state.businessMetrics || []) {
    pushEntity(r, r.name, r.description || '', []);
  }
  for (const r of state.performanceRecords || []) {
    pushEntity(r, r.metric, `${r.value} ${r.unit} (${r.periodStart} → ${r.periodEnd})`, [
      { label: 'Period', value: `${r.periodStart} → ${r.periodEnd}` },
      { label: 'Value', value: `${r.value} ${r.unit}` },
    ]);
  }
  for (const r of state.documentFindings || []) {
    pushEntity(
      r,
      r.title,
      r.summary || r.description || '',
      [
        { label: 'Information Class', value: r.informationClass || '' },
        { label: 'Context Category', value: r.contextCategory || '' },
        { label: 'Inter-company Relation', value: r.interCompanyRelation || '' },
        { label: 'Period', value: r.periodLabel || '' },
      ],
      r.relatedEntities || [],
    );
  }

  const categoryCounts = {} as Record<ExplorerCategoryKey, number>;
  for (const c of EXPLORER_CATEGORIES) categoryCounts[c.key] = 0;
  for (const rec of allRecords) {
    categoryCounts[rec.category] = (categoryCounts[rec.category] || 0) + 1;
  }

  return {
    companyId,
    primaryCompanyName,
    allRecords,
    categoryCounts,
    subjectCompanies: Array.from(subjectSet).sort((a, b) => a.localeCompare(b)),
    sourceDocuments: Array.from(docMap.entries()).map(([id, name]) => ({ id, name })),
    missingProvenanceCount: allRecords.filter((r) => !r.hasProvenance).length,
  };
}

/**
 * Applies multi-faceted filters and deterministic lexical search across categories.
 */
export function filterExplorerRecords(
  records: readonly ExplorerRecordItem[],
  filters: ExplorerFilterState,
): ExplorerRecordItem[] {
  const q = String(filters.query || '').trim().toLowerCase();
  const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return records.filter((rec) => {
    if (filters.category !== 'all' && rec.category !== filters.category) return false;
    if (filters.scope === 'primary_internal' && !(rec.entityRole === 'primary' && rec.dataScope === 'internal')) {
      return false;
    }
    if (filters.scope === 'related_external' && !(rec.entityRole === 'related' || rec.dataScope === 'external_context')) {
      return false;
    }
    if (filters.subjectCompany !== 'all' && rec.subjectCompanyName !== filters.subjectCompany) return false;
    if (filters.status !== 'all' && rec.status !== filters.status) return false;
    if (filters.documentId !== 'all' && rec.documentId !== filters.documentId) return false;
    if (filters.temporal === 'current' && rec.isHistorical) return false;
    if (filters.temporal === 'historical' && !rec.isHistorical) return false;

    if (qTokens.length > 0) {
      for (const tok of qTokens) {
        if (!rec.searchBlob.includes(tok)) return false;
      }
    }
    return true;
  });
}
