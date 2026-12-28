/**
 * Phase D3.3a — Canonical Fact Pack Builder (Read-Only)
 *
 * Collects authoritative Company Knowledge records for a single `companyId` into:
 * - 1 Root Dossier Fact Pack
 * - 13 Section-Specific Fact Packs with authoritative SHA-256 `sectionInputHash`
 * - Honest field-level provenance (never fabricates paths or copies record provenance blindly)
 * - Active B5 conflicts & deterministic Unknown signals for empty sections
 * - ZERO mutation of IndexedDB or input `CompanyKnowledgeState`
 */
import { detectCompanyKnowledgeConflicts } from '../conflictDetection';
import { normalizeSubjectCompanyKey, resolveDataScope, resolveEntityRole } from '../storage';
import type {
  CompanyDocument,
  CompanyEntityType,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
} from '../types';
import {
  computeCanonicalSectionInputHash,
  computeRecordContentHash,
  type Sha256DigestOptions,
} from './dossierHash';
import {
  DOSSIER_SECTION_ORDER,
  DOSSIER_SECTION_SPECS,
  getAllowedClaimScopesForSection,
  resolveFieldPathValue,
  resolveRecordClaimScope,
} from './dossierScopePolicy';
import {
  DOSSIER_FACT_PACK_RULE_VERSION,
  DOSSIER_FACT_PACK_SCHEMA_VERSION,
  type CompanyDossierFactPackRoot,
  type DossierFactPackConflict,
  type DossierFactPackRecord,
  type DossierSectionFactPack,
  type DossierSectionKey,
  type FieldLevelProvenance,
  type SourceDocumentAvailability,
} from './types';

export interface BuildFactPackOptions extends Sha256DigestOptions {
  primaryCompanyName?: string;
  asOfDate?: string;
  now?: string;
}

function isHistoricalEntity(rec: {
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

function mapRecordToDossierSection(rec: {
  entityType: CompanyEntityType;
  isHistorical?: boolean;
  status?: CompanyVerificationStatus;
  informationClass?: string;
  entityRole?: 'primary' | 'related';
  dataScope?: 'internal' | 'external_context';
  contextCategory?: string;
}): DossierSectionKey {
  if (isHistoricalEntity(rec)) return 'historical_development';

  const isExternal = rec.entityRole === 'related' || rec.dataScope === 'external_context';

  if (rec.entityType === 'document_finding') {
    if (rec.informationClass === 'conflicting_information' || rec.informationClass === 'missing_information') {
      return 'knowledge_gaps';
    }
    if (isExternal || rec.contextCategory === 'inter_company_relationship') {
      return 'business_relationships';
    }
    if (rec.informationClass === 'owner_approved_decision' || rec.informationClass === 'proposed_idea') {
      return 'strategic_context';
    }
    if (rec.informationClass === 'operational_info') {
      return 'operational_workflows';
    }
    return 'company_overview';
  }

  // Defensive isolation: if a non-finding record somehow carries external scope, keep it out of internal MAL sections
  if (isExternal && rec.entityType !== 'competitor') {
    return 'business_relationships';
  }

  switch (rec.entityType) {
    case 'company':
      return 'company_overview';
    case 'service':
    case 'customer_segment':
      return 'business_model';
    case 'brand':
    case 'brand_guideline':
    case 'product':
      return 'brands_products';
    case 'department':
    case 'reporting_relationship':
      return 'organization_structure';
    case 'organization_member':
    case 'position':
      return 'people_positions';
    case 'member_position_assignment':
      return 'responsibilities_assignments';
    case 'authority_rule':
      return 'management_authority';
    case 'sop':
    case 'policy':
      return 'sop_policies';
    case 'approval_workflow':
      return 'operational_workflows';
    case 'business_objective':
    case 'business_strategy':
    case 'business_metric':
    case 'competitor':
      return 'strategic_context';
    default:
      return 'knowledge_gaps';
  }
}

function extractFactualFields(rec: Record<string, unknown>): Record<string, unknown> {
  const META_KEYS = new Set([
    'id', 'companyId', 'entityType', 'status', 'sourceId', 'sourceType', 'documentId',
    'documentName', 'sourceLocation', 'sourceExcerpt', 'extractedAt', 'createdAt', 'updatedAt',
    'version', 'history', 'revisionSnapshots', 'additionalSourceIds', 'entityRole', 'dataScope',
    'subjectCompanyKey', 'subjectCompanyName', 'entityIdentityStatus', 'isHistorical',
    'effectiveDate', 'validFrom', 'validTo', 'supersedesId', 'supersededById', 'fieldProvenance',
  ]);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (META_KEYS.has(key)) continue;
    const v = rec[key];
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[key] = v;
  }
  return out;
}

function previewValue(val: unknown): string {
  if (typeof val === 'string') return val.slice(0, 140);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val).slice(0, 140);
  } catch {
    return String(val).slice(0, 140);
  }
}

/**
 * Honest field-level provenance extractor:
 * - If the source record explicitly supplies `fieldProvenance`, validates every path against `factualFields`
 *   (rejecting nonexistent paths!).
 * - Otherwise, only attaches field-level provenance for concrete scalar/array-element fields whose value
 *   is explicitly corroborated inside `sourceExcerpt` (NEVER blindly assigns record provenance to every nested field!).
 */
function extractHonestFieldProvenance(
  rec: Record<string, unknown>,
  factualFields: Record<string, unknown>,
  docAvailability: SourceDocumentAvailability,
): FieldLevelProvenance[] {
  const out: FieldLevelProvenance[] = [];
  const docId = typeof rec.documentId === 'string' ? rec.documentId : undefined;
  const docName = typeof rec.documentName === 'string' ? rec.documentName : undefined;
  const srcLoc = typeof rec.sourceLocation === 'string' ? rec.sourceLocation : undefined;
  const srcExcerpt = typeof rec.sourceExcerpt === 'string' ? rec.sourceExcerpt : undefined;

  // 1. Explicit field-level provenance array if present on record (validated against actual paths)
  if (Array.isArray(rec.fieldProvenance)) {
    for (const fp of rec.fieldProvenance as FieldLevelProvenance[]) {
      if (!fp || typeof fp.fieldPath !== 'string') continue;
      const resolved = resolveFieldPathValue(factualFields, fp.fieldPath);
      if (!resolved.exists) continue; // Reject nonexistent paths
      out.push({
        fieldPath: fp.fieldPath,
        valuePreview: fp.valuePreview || previewValue(resolved.value),
        documentId: fp.documentId ?? docId,
        documentName: fp.documentName ?? docName,
        sourceLocation: fp.sourceLocation ?? srcLoc,
        sourceExcerpt: fp.sourceExcerpt ?? srcExcerpt,
      });
    }
    return out;
  }

  // 2. If no sourceExcerpt or manual entry without provenance, return empty honestly (never manufacture)
  if (docAvailability === 'manual_entry' && !srcExcerpt) return out;
  if (!srcExcerpt || srcExcerpt.trim().length < 4) return out;

  const excerptLower = srcExcerpt.toLowerCase();

  const maybeAdd = (path: string, val: unknown) => {
    if (typeof val === 'string') {
      const clean = val.trim();
      if (clean.length >= 4 && excerptLower.includes(clean.toLowerCase().slice(0, 32))) {
        out.push({
          fieldPath: path,
          valuePreview: previewValue(clean),
          documentId: docId,
          documentName: docName,
          sourceLocation: srcLoc,
          sourceExcerpt: srcExcerpt,
        });
      }
    }
  };

  for (const [k, v] of Object.entries(factualFields)) {
    if (typeof v === 'string') {
      maybeAdd(k, v);
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (typeof item === 'string') {
          maybeAdd(`${k}[${idx}]`, item);
        } else if (item && typeof item === 'object') {
          for (const [subK, subV] of Object.entries(item as Record<string, unknown>)) {
            if (typeof subV === 'string') {
              maybeAdd(`${k}[${idx}].${subK}`, subV);
            }
          }
        }
      });
    }
  }

  return out;
}

function resolveDocAvailability(
  docId: string | undefined,
  docById: Map<string, CompanyDocument>,
): SourceDocumentAvailability {
  if (!docId) return 'manual_entry';
  const doc = docById.get(docId);
  if (!doc) return 'deleted_or_missing';
  if (doc.status === 'archived' || doc.lifecycleStatus === 'archived' || !doc.rawText?.trim()) {
    return 'archived';
  }
  return 'available';
}

/**
 * Builds the complete deterministic Root Dossier Fact Pack and 13 Section Fact Packs.
 * Read-only: NEVER mutates `state`, authoritative records, or IndexedDB.
 */
export async function buildCompanyDossierFactPacks(
  state: CompanyKnowledgeState,
  companyId: string,
  opts: BuildFactPackOptions = {},
): Promise<CompanyDossierFactPackRoot> {
  const primaryCompanyName =
    (opts.primaryCompanyName || '').trim() ||
    (state.companyProfiles || []).find((c) => c.companyId === companyId)?.name ||
    'Primary Company';

  const docById = new Map<string, CompanyDocument>();
  for (const d of state.documents || []) {
    if (d.companyId === companyId) docById.set(d.id, d);
  }

  const b5Report = detectCompanyKnowledgeConflicts(state, companyId, {
    asOfDate: opts.asOfDate,
    includeHistorical: false,
  });

  const allB5Conflicts: DossierFactPackConflict[] = (b5Report.conflicts || [])
    .map((c) => ({
      conflictId: c.id,
      conflictScope: c.conflictScope || 'internal_company',
      conflictType: c.conflictType,
      severity: c.severity,
      status: c.status,
      title: c.title,
      description: c.description,
      affectedEntityIds: [...(c.affectedEntityIds || [])].sort(),
      sourceDocumentIds: [...(c.sourceDocumentIds || [])].sort(),
    }))
    .sort((a, b) => a.conflictId.localeCompare(b.conflictId));

  // Collect all authoritative company-scoped records (strict 1-to-1, zero duplicates)
  const rawEntities: Array<Record<string, unknown>> = [
    ...(state.companyProfiles || []),
    ...(state.brands || []),
    ...(state.brandGuidelines || []),
    ...(state.products || []),
    ...(state.services || []),
    ...(state.departments || []),
    ...(state.reportingRelationships || []),
    ...(state.positions || []),
    ...(state.members || []),
    ...(state.memberAssignments || []),
    ...(state.authorityRules || []),
    ...(state.sops || []),
    ...(state.policies || []),
    ...(state.approvalWorkflows || []),
    ...(state.customerSegments || []),
    ...(state.competitors || []),
    ...(state.businessObjectives || []),
    ...(state.businessStrategies || []),
    ...(state.businessMetrics || []),
    ...(state.performanceRecords || []),
    ...(state.documentFindings || []),
  ] as unknown as Array<Record<string, unknown>>;

  const buckets: Record<DossierSectionKey, DossierFactPackRecord[]> = {} as Record<
    DossierSectionKey,
    DossierFactPackRecord[]
  >;
  for (const key of DOSSIER_SECTION_ORDER) buckets[key] = [];

  const seenRecordIds = new Set<string>();
  const sourceDocIdsSet = new Set<string>();

  for (const raw of rawEntities) {
    if (!raw || raw.companyId !== companyId) continue;
    const recordId = String(raw.id || '');
    if (!recordId || seenRecordIds.has(recordId)) continue;
    seenRecordIds.add(recordId);

    const entityType = raw.entityType as CompanyEntityType;
    const entityRole = resolveEntityRole(raw as { entityRole?: 'primary' | 'related'; dataScope?: 'internal' | 'external_context' });
    const dataScope = resolveDataScope(raw as { entityRole?: 'primary' | 'related'; dataScope?: 'internal' | 'external_context' });
    const claimScope = resolveRecordClaimScope({
      entityType,
      entityRole,
      dataScope,
      contextCategory: typeof raw.contextCategory === 'string' ? raw.contextCategory : undefined,
    });

    const subjectCompanyName =
      (typeof raw.subjectCompanyName === 'string' && raw.subjectCompanyName.trim()) ||
      (entityRole === 'primary' ? primaryCompanyName : 'Unresolved External Entity');
    const subjectCompanyKey =
      (typeof raw.subjectCompanyKey === 'string' && raw.subjectCompanyKey.trim()) ||
      normalizeSubjectCompanyKey(subjectCompanyName, entityRole) ||
      `${entityRole}:${companyId}`;

    const docId = typeof raw.documentId === 'string' ? raw.documentId : undefined;
    if (docId) sourceDocIdsSet.add(docId);
    const docAvailability = resolveDocAvailability(docId, docById);
    const docName =
      (typeof raw.documentName === 'string' && raw.documentName) ||
      (docId ? docById.get(docId)?.fileName : undefined);

    const factualFields = extractFactualFields(raw);
    const fieldProvenance = extractHonestFieldProvenance(raw, factualFields, docAvailability);

    const provenance = {
      documentId: docId,
      documentName: docName,
      documentAvailability: docAvailability,
      sourceLocation: typeof raw.sourceLocation === 'string' ? raw.sourceLocation : undefined,
      sourceExcerpt: typeof raw.sourceExcerpt === 'string' ? raw.sourceExcerpt : undefined,
    };

    const temporal = {
      isHistorical: isHistoricalEntity(raw as any),
      effectiveDate: typeof raw.effectiveDate === 'string' ? raw.effectiveDate : undefined,
      validFrom: typeof raw.validFrom === 'string' ? raw.validFrom : undefined,
      validTo: typeof raw.validTo === 'string' ? raw.validTo : undefined,
    };

    const revision = {
      version: typeof raw.version === 'number' ? raw.version : 1,
      supersedesId: typeof raw.supersedesId === 'string' ? raw.supersedesId : undefined,
      supersededById: typeof raw.supersededById === 'string' ? raw.supersededById : undefined,
    };

    const relatedEntities = Array.isArray(raw.relatedEntities)
      ? Array.from(new Set(raw.relatedEntities.map((x) => String(x || '').trim()).filter(Boolean))).sort()
      : [];

    const verificationStatus = (raw.status as CompanyVerificationStatus) || 'needs_review';

    const contentHash = await computeRecordContentHash(
      {
        recordId,
        entityType,
        subjectCompanyKey,
        subjectCompanyName,
        entityRole,
        dataScope,
        claimScope,
        verificationStatus,
        factualFields,
        provenance,
        fieldProvenance,
        temporal,
        revision,
        relatedEntities,
      },
      opts,
    );

    const fpRecord: DossierFactPackRecord = {
      recordId,
      entityType,
      subjectCompanyKey,
      subjectCompanyName,
      entityRole,
      dataScope,
      claimScope,
      verificationStatus,
      factualFields,
      provenance,
      fieldProvenance,
      temporal,
      revision,
      relatedEntities,
      contentHash,
    };

    const sectionKey = mapRecordToDossierSection({
      entityType,
      isHistorical: temporal.isHistorical,
      status: verificationStatus,
      informationClass: typeof raw.informationClass === 'string' ? raw.informationClass : undefined,
      entityRole,
      dataScope,
      contextCategory: typeof raw.contextCategory === 'string' ? raw.contextCategory : undefined,
    });

    buckets[sectionKey].push(fpRecord);
  }

  // Build all 13 Section Fact Packs with deterministic ordering & SHA-256 sectionInputHash
  const sections = {} as Record<DossierSectionKey, DossierSectionFactPack>;
  const sectionInputHashes = {} as Record<DossierSectionKey, string>;

  for (const sectionKey of DOSSIER_SECTION_ORDER) {
    const spec = DOSSIER_SECTION_SPECS[sectionKey];
    const records = buckets[sectionKey].sort((a, b) => a.recordId.localeCompare(b.recordId));
    const sectionRecordIds = new Set(records.map((r) => r.recordId));

    const activeConflicts =
      sectionKey === 'knowledge_gaps'
        ? allB5Conflicts
        : allB5Conflicts.filter((c) => c.affectedEntityIds.some((eid) => sectionRecordIds.has(eid)));

    const isEmpty = records.length === 0 && activeConflicts.length === 0;
    const missingSignals: string[] = [];
    if (isEmpty) {
      missingSignals.push(spec.emptyUnknownSignal);
    }

    const sectionInputHash = await computeCanonicalSectionInputHash(
      {
        factPackSchemaVersion: DOSSIER_FACT_PACK_SCHEMA_VERSION,
        factPackRuleVersion: DOSSIER_FACT_PACK_RULE_VERSION,
        companyId,
        primaryCompanyName,
        sectionKey,
        allowedClaimScopes: spec.allowedClaimScopes,
        records,
        activeConflicts,
        missingSignals,
      },
      opts,
    );

    sectionInputHashes[sectionKey] = sectionInputHash;
    sections[sectionKey] = {
      factPackSchemaVersion: DOSSIER_FACT_PACK_SCHEMA_VERSION,
      factPackRuleVersion: DOSSIER_FACT_PACK_RULE_VERSION,
      companyId,
      primaryCompanyName,
      sectionKey,
      sectionTitle: spec.title,
      sectionInputHash,
      allowedClaimScopes: getAllowedClaimScopesForSection(sectionKey),
      records,
      activeConflicts,
      missingSignals,
      isEmpty,
    };
  }

  return {
    factPackSchemaVersion: DOSSIER_FACT_PACK_SCHEMA_VERSION,
    factPackRuleVersion: DOSSIER_FACT_PACK_RULE_VERSION,
    companyId,
    primaryCompanyName,
    generatedAt: opts.now || new Date().toISOString(),
    sections,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    sectionInputHashes,
    totalUniqueRecords: seenRecordIds.size,
    sourceRecordIds: Array.from(seenRecordIds).sort(),
    sourceDocumentIds: Array.from(sourceDocIdsSet).sort(),
  };
}
