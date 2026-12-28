/**
 * Phase D3.3a — Core Fact Pack & Deterministic Dossier Engine Data Contracts
 *
 * Pure derived TypeScript types (ZERO schema migration; `schemaVersion: 1` preserved).
 * Independent from React, Electron UI, and Gemini LLM runtime.
 */
import type {
  CompanyConflictScope,
  CompanyConflictSeverity,
  CompanyDataScope,
  CompanyEntityRole,
  CompanyEntityType,
  CompanyVerificationStatus,
} from '../types';

export const DOSSIER_FACT_PACK_SCHEMA_VERSION = 1 as const;
export const DOSSIER_FACT_PACK_RULE_VERSION = 'd3.3a-factpack-v1' as const;
export const DOSSIER_VALIDATOR_RULE_VERSION = 'd3.3a-validator-v1' as const;
export const DETERMINISTIC_DOSSIER_MODEL_ID = 'deterministic-offline-d3.3a' as const;
export const DETERMINISTIC_DOSSIER_PROMPT_VERSION = 'not_applicable' as const;

export type DossierSectionKey =
  | 'company_overview'
  | 'business_model'
  | 'brands_products'
  | 'organization_structure'
  | 'people_positions'
  | 'responsibilities_assignments'
  | 'management_authority'
  | 'sop_policies'
  | 'operational_workflows'
  | 'business_relationships'
  | 'historical_development'
  | 'strategic_context'
  | 'knowledge_gaps';

export type DossierClaimScope =
  | 'internal_primary'
  | 'external_related'
  | 'external_market'
  | 'cross_company_relationship';

export type DossierTrustLevel =
  | 'verified'
  | 'needs_review'
  | 'conflicting'
  | 'historical'
  | 'inference'
  | 'unknown';

export type SourceDocumentAvailability =
  | 'available'
  | 'archived'
  | 'deleted_or_missing'
  | 'manual_entry';

export interface FieldLevelProvenance {
  fieldPath: string;
  valuePreview: string;
  documentId?: string;
  documentName?: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
}

export interface DossierFactPackRecord {
  recordId: string;
  entityType: CompanyEntityType;
  subjectCompanyKey: string;
  subjectCompanyName: string;
  entityRole: CompanyEntityRole;
  dataScope: CompanyDataScope;
  claimScope: DossierClaimScope;
  verificationStatus: CompanyVerificationStatus;
  factualFields: Record<string, unknown>;
  provenance: {
    documentId?: string;
    documentName?: string;
    documentAvailability: SourceDocumentAvailability;
    sourceLocation?: string;
    sourceExcerpt?: string;
  };
  /** Honest field-level provenance: only populated for paths explicitly present on the record */
  fieldProvenance: FieldLevelProvenance[];
  temporal: {
    isHistorical: boolean;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
  };
  revision: {
    version: number;
    supersedesId?: string;
    supersededById?: string;
  };
  relatedEntities: string[];
  /** Canonical SHA-256 content hash of this record for drift detection */
  contentHash: string;
}

export interface DossierFactPackConflict {
  conflictId: string;
  conflictScope: CompanyConflictScope;
  conflictType: string;
  severity: CompanyConflictSeverity;
  status: string;
  title: string;
  description: string;
  affectedEntityIds: string[];
  sourceDocumentIds: string[];
}

export interface DossierSectionFactPack {
  factPackSchemaVersion: typeof DOSSIER_FACT_PACK_SCHEMA_VERSION;
  factPackRuleVersion: typeof DOSSIER_FACT_PACK_RULE_VERSION;
  companyId: string;
  primaryCompanyName: string;
  sectionKey: DossierSectionKey;
  sectionTitle: string;
  sectionInputHash: string;
  allowedClaimScopes: DossierClaimScope[];
  records: DossierFactPackRecord[];
  activeConflicts: DossierFactPackConflict[];
  missingSignals: string[];
  isEmpty: boolean;
}

export interface CompanyDossierFactPackRoot {
  factPackSchemaVersion: typeof DOSSIER_FACT_PACK_SCHEMA_VERSION;
  factPackRuleVersion: typeof DOSSIER_FACT_PACK_RULE_VERSION;
  companyId: string;
  primaryCompanyName: string;
  generatedAt: string;
  sections: Record<DossierSectionKey, DossierSectionFactPack>;
  orderedSectionKeys: DossierSectionKey[];
  sectionInputHashes: Record<DossierSectionKey, string>;
  totalUniqueRecords: number;
  sourceRecordIds: string[];
  sourceDocumentIds: string[];
}

export interface DossierClaimCitation {
  recordId: string;
  documentId?: string;
  documentName?: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
  citedFieldPaths?: string[];
  verificationStatus?: CompanyVerificationStatus;
}

export interface DossierClaimInput {
  claimId: string;
  text: string;
  claimScope: DossierClaimScope;
  trustLevel: DossierTrustLevel;
  subjectCompanyName?: string;
  isInference?: boolean;
  isHistoricalClaim?: boolean;
  citations: DossierClaimCitation[];
}

export interface GeneratedDossierSectionOutput {
  sectionKey: DossierSectionKey;
  claims: DossierClaimInput[];
}

export type ValidationIssueSeverity = 'error' | 'warning';

export interface ClaimValidationIssue {
  layer: 'structural' | 'support' | 'scope' | 'inference';
  code: string;
  severity: ValidationIssueSeverity;
  message: string;
}

export interface ValidatedDossierClaim {
  claimId: string;
  text: string;
  claimScope: DossierClaimScope;
  trustLevel: DossierTrustLevel;
  subjectCompanyName: string;
  isInference: boolean;
  isHistoricalClaim: boolean;
  requiresHumanReview: boolean;
  citations: DossierClaimCitation[];
  supportingRecordIds: string[];
  citedFieldPaths: string[];
  validationIssues: ClaimValidationIssue[];
}

export interface QuarantinedDossierClaim {
  claimId: string;
  originalClaim: DossierClaimInput;
  reasons: ClaimValidationIssue[];
}

export interface SectionValidationResult {
  sectionKey: DossierSectionKey;
  validatorRuleVersion: typeof DOSSIER_VALIDATOR_RULE_VERSION;
  acceptedClaims: ValidatedDossierClaim[];
  quarantinedClaims: QuarantinedDossierClaim[];
  summary: {
    totalClaimsEvaluated: number;
    structuralPassed: number;
    structuralRejected: number;
    supportFlaggedForReview: number;
    quarantinedClaimsCount: number;
  };
}

export type SensitiveDomainKind =
  | 'ownership'
  | 'holding'
  | 'reporting_structure'
  | 'authority'
  | 'policy_applicability'
  | 'legal_relationship';

export interface InferenceGovernanceResult {
  allowed: boolean;
  forcedTrustLevel?: DossierTrustLevel;
  requiresHumanReview: boolean;
  detectedSensitiveDomains: SensitiveDomainKind[];
  issues: ClaimValidationIssue[];
}

export type SourceLifecycleDriftEventType =
  | 'source_document_deleted'
  | 'source_document_unavailable'
  | 'record_superseded'
  | 'evidence_removed'
  | 'evidence_changed'
  | 'conflict_introduced_or_resolved';

export interface SourceLifecycleDriftEvent {
  type: SourceLifecycleDriftEventType;
  sectionKeys: DossierSectionKey[];
  affectedClaimIds: string[];
  recordId?: string;
  documentId?: string;
  conflictId?: string;
  detail: string;
}

export interface SourceLifecycleDriftReport {
  companyId: string;
  dossierVersion: number;
  hasDrift: boolean;
  affectedSections: DossierSectionKey[];
  affectedClaimIds: string[];
  events: SourceLifecycleDriftEvent[];
}

export interface DossierReproducibilityMetadata {
  factPackSchemaVersion: number;
  factPackRuleVersion: string;
  validatorRuleVersion: string;
  sectionInputHashes: Record<DossierSectionKey, string>;
  sourceRecordIds: string[];
  sourceDocumentIds: string[];
  /** Frozen SHA-256 content hashes per recordId at generation time for drift detection */
  sourceRecordContentHashes: Record<string, string>;
  /** Frozen B5 conflict IDs per section at generation time */
  sectionConflictIds: Record<DossierSectionKey, string[]>;
  promptVersion: string;
  modelId: string;
  generatedAt: string;
  validationResult: {
    totalClaimsEvaluated: number;
    structuralPassed: number;
    structuralRejected: number;
    supportFlaggedForReview: number;
    quarantinedClaimsCount: number;
  };
}

export interface DeterministicDossierSection {
  sectionKey: DossierSectionKey;
  sectionTitle: string;
  sectionInputHash: string;
  allowedClaimScopes: DossierClaimScope[];
  claims: ValidatedDossierClaim[];
  activeConflicts: DossierFactPackConflict[];
  missingSignals: string[];
  isEmpty: boolean;
}

export interface DeterministicCompanyDossierDraft {
  dossierId: string;
  companyId: string;
  primaryCompanyName: string;
  version: number;
  status: 'draft_read_only';
  sections: Record<DossierSectionKey, DeterministicDossierSection>;
  orderedSectionKeys: DossierSectionKey[];
  reproducibility: DossierReproducibilityMetadata;
}

export class Sha256UnavailableError extends Error {
  readonly code = 'SHA256_UNAVAILABLE';
  constructor(message = 'Authoritative SHA-256 cryptographic digest is unavailable in this runtime; refusing weak fallback.') {
    super(message);
    this.name = 'Sha256UnavailableError';
  }
}
