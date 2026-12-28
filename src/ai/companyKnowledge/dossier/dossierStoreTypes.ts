/**
 * Phase D3.3c.1 — Company Dossier Persistence & Immutable Version Store Data Contracts
 *
 * Dedicated IndexedDB namespace (`creative-workflow-company-dossiers-v1`) via `idb-keyval`.
 * - Preserves `creative-workflow-company-knowledge-v1` (`schemaVersion: 1`) untouched.
 * - Never stores Gemini API keys, credentials, secrets, or full document `rawText`.
 * - Never claims an authenticated user identity (`mode: 'local_operator'`, `authenticated: false`).
 * - Never auto-activates versions (`activeVersionId` activation belongs to D3.3c.3 approval workflow).
 */
import type {
  DossierClaimScope,
  DossierFactPackConflict,
  DossierReproducibilityMetadata,
  DossierSectionKey,
  DossierTrustLevel,
  QuarantinedDossierClaim,
  SourceLifecycleDriftReport,
  ValidatedDossierClaim,
} from './types';
import type {
  DossierOverallGenerationMode,
  SectionGenerationMode,
  SynthesizedDossierSection,
} from './geminiDossierSynthesizer';

export const COMPANY_DOSSIER_STORAGE_KEY = 'creative-workflow-company-dossiers-v1' as const;
export const COMPANY_DOSSIER_STORE_SCHEMA_VERSION = 1 as const;

export type DossierVersionOriginType =
  | 'initial_approval'
  | 'incremental_approval'
  | 'rollback_restoration';

/**
 * Honest local desktop operator identity.
 * Creative Workflow has no user authentication system; never fabricate an authenticated user ID.
 */
export interface DossierOperatorIdentity {
  readonly mode: 'local_operator';
  readonly label: string;
  readonly authenticated: false;
}

export interface DossierVersionSectionSnapshot {
  readonly sectionKey: DossierSectionKey;
  readonly sectionTitle: string;
  readonly sectionInputHash: string;
  /** Authoritative SHA-256 hash over canonical acceptedClaims + activeConflicts + missingSignals + metadata */
  readonly sectionContentHash: string;
  readonly allowedClaimScopes: readonly DossierClaimScope[];
  readonly generationMode: SectionGenerationMode;
  readonly acceptedClaims: readonly ValidatedDossierClaim[];
  readonly activeConflicts: readonly DossierFactPackConflict[];
  readonly missingSignals: readonly string[];
  readonly isEmpty: boolean;
}

export interface DossierVersion {
  readonly dossierVersionId: string;
  readonly dossierId: string;
  readonly versionNumber: number;
  readonly companyId: string;
  readonly subjectCompanyKey: string;
  readonly primaryCompanyName: string;
  readonly parentVersionId: string | null;
  readonly originType: DossierVersionOriginType;
  readonly restoredFromVersionId?: string;
  readonly sourceProposalId?: string;
  readonly createdAt: string;
  readonly approvedAt: string;
  readonly approvedBy: DossierOperatorIdentity;
  readonly sectionInputHashes: Readonly<Record<DossierSectionKey, string>>;
  readonly sectionContentHashes: Readonly<Record<DossierSectionKey, string>>;
  readonly sections: Readonly<Record<DossierSectionKey, DossierVersionSectionSnapshot>>;
  readonly orderedSectionKeys: readonly DossierSectionKey[];
  readonly reproducibility: DossierReproducibilityMetadata;
  readonly validationSummary: DossierReproducibilityMetadata['validationResult'];
  /** Authoritative SHA-256 hash over the canonical immutable version payload */
  readonly versionIntegrityHash: string;
}

export interface CompanyDossier {
  readonly dossierId: string;
  readonly companyId: string;
  readonly subjectCompanyKey: string;
  readonly primaryCompanyName: string;
  /** Remains null until explicit human approval workflow (D3.3c.3); D3.3c.1 never auto-activates. */
  readonly activeVersionId: string | null;
  readonly latestVersionNumber: number;
  readonly versionIds: readonly string[];
  /** Reserved for D3.3c.2 revision proposals (empty in D3.3c.1) */
  readonly proposalIds: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type DossierProposalStatus =
  | 'draft'
  | 'generating'
  | 'ready_for_review'
  | 'partially_blocked'
  | 'approved'
  | 'rejected'
  | 'deferred'
  | 'superseded';

export type SectionChangeKind =
  | 'initial_generation'
  | 'unchanged'
  | 'changed'
  | 'newly_populated'
  | 'became_empty'
  | 'conflicting'
  | 'evidence_removed';

export type ClaimDiffKind =
  | 'unchanged'
  | 'editorial_only'
  | 'evidence_changed'
  | 'trust_changed'
  | 'scope_changed'
  | 'added'
  | 'removed'
  | 'evidence_invalidated';

export interface ClaimDiffEntry {
  readonly kind: ClaimDiffKind;
  readonly sectionKey: DossierSectionKey;
  readonly claimId: string;
  readonly previousClaim?: ValidatedDossierClaim;
  readonly proposedClaim?: ValidatedDossierClaim;
  readonly summary: string;
  readonly details: readonly string[];
}

export interface SectionDiffSummary {
  readonly sectionKey: DossierSectionKey;
  readonly sectionTitle: string;
  readonly changeKind: SectionChangeKind;
  readonly claimDiffs: readonly ClaimDiffEntry[];
  readonly addedCount: number;
  readonly removedCount: number;
  readonly editorialOnlyCount: number;
  readonly evidenceChangedCount: number;
  readonly trustChangedCount: number;
  readonly scopeChangedCount: number;
  readonly unchangedCount: number;
  readonly newConflicts: readonly DossierFactPackConflict[];
  readonly resolvedConflicts: readonly DossierFactPackConflict[];
  readonly historicalTransitions: readonly string[];
  readonly newKnowledgeGaps: readonly string[];
  readonly quarantinedClaimsCount: number;
}

export interface DossierDiffReport {
  readonly baseVersionId: string | null;
  readonly sections: Readonly<Record<DossierSectionKey, SectionDiffSummary>>;
  readonly changedSectionKeys: readonly DossierSectionKey[];
  readonly unchangedSectionKeys: readonly DossierSectionKey[];
  readonly totalAddedClaims: number;
  readonly totalRemovedClaims: number;
  readonly totalEditorialOnlyClaims: number;
  readonly totalSubstantiveChangedClaims: number;
  readonly totalNewConflicts: number;
  readonly totalResolvedConflicts: number;
  readonly totalQuarantinedClaims: number;
}

export interface ProposedSectionChange {
  readonly sectionKey: DossierSectionKey;
  readonly changeKind: SectionChangeKind;
  readonly carriedForward: boolean;
  readonly requiresHumanReview: boolean;
  readonly prevSectionInputHash: string | null;
  readonly nextSectionInputHash: string;
  readonly proposedSection: SynthesizedDossierSection;
  readonly quarantinedClaims: readonly QuarantinedDossierClaim[];
}

export interface DossierRevisionProposal {
  readonly proposalId: string;
  readonly dossierId: string;
  readonly companyId: string;
  readonly subjectCompanyKey: string;
  readonly primaryCompanyName: string;
  readonly baseVersionId: string | null;
  readonly status: DossierProposalStatus;
  readonly generationMode: DossierOverallGenerationMode;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly driftReport: SourceLifecycleDriftReport | null;
  readonly sectionChanges: Readonly<Record<DossierSectionKey, ProposedSectionChange>>;
  readonly diffReport: DossierDiffReport;
  readonly reproducibility: DossierReproducibilityMetadata;
  readonly validationSummary: DossierReproducibilityMetadata['validationResult'];
  readonly totalQuarantinedClaims: number;
  readonly supersededByVersionId?: string;
}

export type DossierApprovalDecision = 'approved' | 'rejected' | 'deferred';

export interface DossierApprovalRecord {
  readonly approvalId: string;
  readonly companyId: string;
  readonly dossierId: string;
  readonly proposalId: string;
  readonly baseVersionId: string | null;
  readonly approvedVersionId: string | null;
  readonly decision: DossierApprovalDecision;
  readonly reviewedAt: string;
  readonly reviewedBy: DossierOperatorIdentity;
  readonly reviewNote?: string;
  readonly reviewedSectionKeys: readonly DossierSectionKey[];
  readonly acknowledgedQuarantineCount: number;
  readonly acknowledgedConflictCount: number;
}

export interface DossierRollbackDriftAdjustment {
  readonly sectionKey: DossierSectionKey;
  readonly claimId: string;
  readonly previousTrustLevel: DossierTrustLevel;
  readonly adjustedTrustLevel: DossierTrustLevel;
  readonly reasonCode:
    | 'ROLLBACK_SOURCE_UNAVAILABLE'
    | 'ROLLBACK_SOURCE_SUPERSEDED'
    | 'ROLLBACK_CONFLICT_INTRODUCED';
  readonly detail: string;
}

export interface DossierRollbackPreview {
  readonly companyId: string;
  readonly subjectCompanyKey: string;
  readonly activeVersionId: string;
  readonly activeVersionNumber: number;
  readonly targetVersionId: string;
  readonly targetVersionNumber: number;
  readonly targetIntegrityValid: boolean;
  readonly driftReport: SourceLifecycleDriftReport;
  readonly trustAdjustments: readonly DossierRollbackDriftAdjustment[];
  readonly diffReport: DossierDiffReport;
}

export interface DossierRollbackRecord {
  readonly rollbackId: string;
  readonly companyId: string;
  readonly dossierId: string;
  readonly fromVersionId: string;
  readonly restoredTargetVersionId: string;
  readonly createdVersionId: string;
  readonly initiatedAt: string;
  readonly initiatedBy: DossierOperatorIdentity;
  readonly reason?: string;
  readonly driftWarningsCount: number;
  readonly trustAdjustmentsCount: number;
}

export interface CompanyDossierStoreState {
  readonly dossierStoreSchemaVersion: typeof COMPANY_DOSSIER_STORE_SCHEMA_VERSION;
  readonly updatedAt: string;
  readonly dossiersByCompanyId: Readonly<Record<string, CompanyDossier>>;
  readonly versionsById: Readonly<Record<string, DossierVersion>>;
  readonly proposalsById: Readonly<Record<string, DossierRevisionProposal>>;
  readonly approvalRecords: readonly DossierApprovalRecord[];
  readonly rollbackRecords: readonly DossierRollbackRecord[];
}

export type DossierStorageErrorCode =
  | 'INDEXEDDB_UNAVAILABLE'
  | 'READ_FAILED'
  | 'WRITE_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'CORRUPTED_STATE'
  | 'INVALID_SCHEMA'
  | 'SHA256_UNAVAILABLE'
  | 'VERSION_HASH_MISMATCH'
  | 'CHAIN_INTEGRITY_FAILED'
  | 'CONCURRENT_WRITE_CONFLICT'
  | 'COMPANY_ISOLATION_VIOLATION'
  | 'FORBIDDEN_SECRET_OR_RAWTEXT'
  | 'DUPLICATE_VERSION_ID'
  | 'VERSION_NOT_FOUND'
  | 'PROPOSAL_NOT_FOUND'
  | 'STALE_PROPOSAL_BASE_MISMATCH'
  | 'INVALID_PROPOSAL_TRANSITION'
  | 'INVALID_INPUT';

export interface DossierStructuredError {
  readonly code: DossierStorageErrorCode;
  readonly message: string;
  readonly detail?: string;
  readonly companyId?: string;
  readonly versionId?: string;
}

export type DossierOperationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: DossierStructuredError };

export interface DossierVersionVerificationIssue {
  readonly code:
    | 'INVALID_VERSION_SHAPE'
    | 'SECTION_CONTENT_HASH_MISMATCH'
    | 'VERSION_INTEGRITY_HASH_MISMATCH'
    | 'MISSING_SECTION'
    | 'COMPANY_ID_MISMATCH'
    | 'SUBJECT_COMPANY_KEY_MISMATCH'
    | 'MISSING_PARENT_VERSION'
    | 'BROKEN_PARENT_LINK'
    | 'NON_MONOTONIC_VERSION_NUMBER'
    | 'DUPLICATE_VERSION_ID'
    | 'CYCLE_DETECTED'
    | 'SHA256_UNAVAILABLE';
  readonly versionId?: string;
  readonly sectionKey?: DossierSectionKey;
  readonly message: string;
}

export interface DossierVersionVerificationResult {
  readonly valid: boolean;
  readonly versionId: string;
  readonly computedIntegrityHash?: string;
  readonly issues: readonly DossierVersionVerificationIssue[];
}

export interface DossierVersionChainVerificationResult {
  readonly valid: boolean;
  readonly companyId: string;
  readonly subjectCompanyKey?: string;
  readonly checkedVersionCount: number;
  readonly issues: readonly DossierVersionVerificationIssue[];
}

export function createLocalOperatorIdentity(label?: string): DossierOperatorIdentity {
  const cleaned = String(label || '').trim();
  return Object.freeze({
    mode: 'local_operator' as const,
    label: cleaned || 'Local User (Desktop)',
    authenticated: false as const,
  });
}
