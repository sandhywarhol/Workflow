/**
 * Company Knowledge Architecture Foundation — Typed Data Model
 *
 * Strictly separated from Professional Knowledge Library v2.0 (42 docs, 792 chunks).
 * Architecture-first: contains ZERO company-specific data, demo records, or fabricated facts.
 */

export type KnowledgeDomain = 'professional' | 'company';

/** Explicit verification lifecycle for all company-specific knowledge records */
export type CompanyVerificationStatus = 'verified' | 'needs_review' | 'proposed' | 'superseded' | 'archived';

/** Origin of a company knowledge record (distinguishes user-entered, document-extracted, historical, etc.) */
export type CompanySourceType =
  | 'manual_entry'
  | 'company_document'
  | 'erp_export'
  | 'analytics_export'
  | 'finance_report'
  | 'external_reference'
  | 'ai_proposal';

/** Supported future document ingestion formats (storage & indexing contract only in this phase) */
export type CompanyDocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'md' | 'txt';

export type CompanyInformationClass =
  | 'company_fact'
  | 'brand_info'
  | 'product_service'
  | 'customer_segment'
  | 'business_objective'
  | 'business_strategy'
  | 'business_metric'
  | 'historical_performance'
  | 'operational_info'
  | 'owner_approved_decision'
  | 'proposed_idea'
  | 'missing_information'
  | 'conflicting_information';

export type DocumentProcessingStage =
  | 'idle'
  | 'validating'
  | 'extracting'
  | 'understanding'
  | 'classifying'
  | 'validating_schema'
  | 'persisting'
  | 'indexing'
  | 'completed'
  | 'failed';

export interface CompanyRecordHistoryEntry {
  ts: string;
  action:
    | 'created'
    | 'updated'
    | 'verified'
    | 'status_changed'
    | 'reprocessed'
    | 'archived'
    | 'superseded'
    | 'update_proposed'
    | 'update_confirmed'
    | 'update_rejected'
    | 'update_deferred';
  actor: string;
  note?: string;
}

export interface CompanyRecordRevisionSnapshot {
  version: number;
  ts: string;
  actor: string;
  reason: string;
  effectiveDate?: string;
  documentId?: string;
  documentName?: string;
  snapshot: Record<string, unknown>;
}

export type TemporalRelation = 'newer' | 'older' | 'same_date' | 'date_unknown';
export type UpdateCandidateStatus = 'pending' | 'confirmed' | 'rejected' | 'deferred';

export interface KnowledgeUpdateFieldDiff {
  field: string;
  existingValue: unknown;
  proposedValue: unknown;
}

export interface KnowledgeUpdateCandidate {
  id: string;
  companyId: string;
  entityType: CompanyEntityType;
  targetEntityId: string;
  targetTitle: string;
  existingSnapshot: Record<string, unknown>;
  proposedChanges: Record<string, unknown>;
  fieldDiffs: KnowledgeUpdateFieldDiff[];
  incomingDocumentId?: string;
  incomingDocumentName?: string;
  incomingSourceLocation?: string;
  incomingSourceExcerpt?: string;
  existingEffectiveDate?: string;
  incomingEffectiveDate?: string;
  temporalRelation: TemporalRelation;
  reason: string;
  status: UpdateCandidateStatus;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionAction?: 'confirm_update' | 'reject_update' | 'keep_existing' | 'defer';
  resolutionNote?: string;
  supersededEntityId?: string;
  newVersionEntityId?: string;
}

export type CompanyEntityType =
  | 'company'
  | 'department'
  | 'position'
  | 'reporting_relationship'
  | 'organization_member'
  | 'member_position_assignment'
  | 'authority_rule'
  | 'sop'
  | 'policy'
  | 'approval_workflow'
  | 'brand'
  | 'brand_guideline'
  | 'product'
  | 'service'
  | 'customer_segment'
  | 'competitor'
  | 'business_objective'
  | 'business_strategy'
  | 'business_metric'
  | 'performance_record'
  | 'document_finding'
  | 'company_document'
  | 'knowledge_source'
  | 'knowledge_chunk';

/** Phase D1.1 — Multi-entity separation types (additive, backward-compatible with legacy undefined -> primary/internal) */
export type CompanyEntityRole = 'primary' | 'related';

export type CompanyDataScope = 'internal' | 'external_context';

export type ExternalContextCategory =
  | 'related_company_profile'
  | 'related_company_org'
  | 'related_company_sop'
  | 'related_company_policy'
  | 'inter_company_relationship'
  | 'external_ecosystem'
  | 'external_conflict'
  | 'other';

export type CompanyConflictScope =
  | 'internal_company'
  | 'external_context'
  | 'cross_company_relationship';

/** Phase D1.2: Explicit entity identity certainty classification (never fabricates legal identity) */
export type CompanyEntityIdentityStatus =
  | 'identified_external'
  | 'ambiguous_entity'
  | 'unresolved_entity'
  | 'contradictory_metadata';

/** Phase D2.1: Auditable provenance for an activated primary-company alias (never silently promoted to globally verified) */
export type PrimaryCompanyAliasSourceType = 'document_declaration' | 'explicit_configuration';

export interface PrimaryCompanyAliasRecord {
  alias: string;
  canonicalEntity: string;
  sourceType: PrimaryCompanyAliasSourceType;
  sourceDocumentId?: string;
  verificationStatus: CompanyVerificationStatus;
}

/** Shared base metadata for every versionable, company-scoped knowledge entity */
export interface CompanyKnowledgeEntityBase {
  id: string;
  companyId: string;
  entityType: CompanyEntityType;
  /** Phase D1.1: Optional entity role ('primary' default when undefined; 'related' for external/related legal entities) */
  entityRole?: CompanyEntityRole;
  /** Phase D1.1: Optional data scope ('internal' default when undefined; 'external_context' for external business context) */
  dataScope?: CompanyDataScope;
  /** Phase D1.1: Stable deterministic subject entity key (e.g. 'related:pt-gisara-tantra-berkarya'), never fuzzy-merged */
  subjectCompanyKey?: string;
  /** Phase D1.1: Verbatim subject company/entity display name as written in the source document */
  subjectCompanyName?: string;
  /** Phase D1.1: Explicit documented relationship to the primary company (e.g. 'manufacturer_partner', 'holding_group') */
  interCompanyRelation?: string;
  /** Phase D1.2: Explicit identity resolution state when external, ambiguous, unresolved, or contradictory */
  entityIdentityStatus?: CompanyEntityIdentityStatus;
  title?: string;
  name?: string;
  description?: string;
  sourceId?: string;
  sourceType: CompanySourceType;
  status: CompanyVerificationStatus;
  createdAt: string;
  updatedAt: string;
  version: number;
  /** Optional 0..1 confidence score; never upgrades proposed/needs_review to verified */
  confidence?: number;
  /** Explicit user confirmation audit trail (only set by explicit user action, never by AI) */
  verifiedBy?: string;
  verifiedAt?: string;
  tags?: string[];
  /** Document provenance fields (retained for full traceability back to original uploaded document) */
  documentId?: string;
  documentName?: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
  extractedAt?: string;
  informationClass?: CompanyInformationClass;
  isHistorical?: boolean;
  additionalSourceIds?: string[];
  history?: CompanyRecordHistoryEntry[];
  /** Backward-compatible temporal & version governance fields (Phase A3) */
  effectiveDate?: string;
  validFrom?: string;
  validTo?: string;
  supersedesId?: string;
  supersededById?: string;
  revisionSnapshots?: CompanyRecordRevisionSnapshot[];
}

/** 1. Company (extended profile record in Company Knowledge namespace; links to workspace Company.id) */
export interface CompanyProfileRecord extends CompanyKnowledgeEntityBase {
  entityType: 'company';
  name: string;
  legalName?: string;
  industry?: string;
  businessModel?: string;
  headquarters?: string;
  website?: string;
  mission?: string;
  vision?: string;
  coreValues?: string[];
}

/** 2. Department */
export interface Department extends CompanyKnowledgeEntityBase {
  entityType: 'department';
  name: string;
  code?: string;
  parentDepartmentId?: string;
  headMemberId?: string;
  headPositionId?: string;
  responsibilities?: string[];
}

export type PositionLevel = 'executive' | 'director' | 'head' | 'manager' | 'lead' | 'staff';

/** 2b. Position (Phase B1 — distinct from OrganizationMember; supports vacant seats & aliases) */
export interface Position extends CompanyKnowledgeEntityBase {
  entityType: 'position';
  title: string;
  aliases?: string[];
  departmentId?: string;
  level?: PositionLevel;
  /**
   * @deprecated Read-only legacy compatibility field only.
   * Canonical reporting lines live exclusively in `CompanyKnowledgeState.reportingRelationships[]`.
   * Must NEVER be mutated independently of `ReportingRelationship`.
   */
  reportsToPositionId?: string;
  responsibilities?: string[];
  accountabilities?: string[];
  decisionScope?: string[];
}

export type ReportingRelationType = 'solid_line' | 'dotted_line' | 'functional' | 'interim';

/** 2c. ReportingRelationship (Phase B1 — position-to-position, future-ready for B2 person-to-person) */
export interface ReportingRelationship extends CompanyKnowledgeEntityBase {
  entityType: 'reporting_relationship';
  subordinatePositionId?: string;
  managerPositionId?: string;
  /** Optional person-level links reserved for Phase B2 without breaking changes */
  subordinateMemberId?: string;
  managerMemberId?: string;
  relationType: ReportingRelationType;
  departmentId?: string;
}

export type MemberEmploymentStatus = 'active' | 'inactive' | 'interim' | 'on_leave';

/** 3. OrganizationMember (extended in Phase B2 — never invents missing fields) */
export interface OrganizationMember extends CompanyKnowledgeEntityBase {
  entityType: 'organization_member';
  name: string;
  aliases?: string[];
  /** Explicit employee identifier ONLY when documented in source material */
  employeeId?: string;
  role: string;
  departmentId?: string;
  reportsToMemberId?: string;
  brandIds?: string[];
  /** Explicit employment/org status ONLY when documented in source material */
  employmentStatus?: MemberEmploymentStatus;
  /** Activities / work performed by this member (distinct from accountabilities & decisionScope) */
  responsibilities?: string[];
  /** Outcome ownership (distinct from responsibilities & decisionScope) */
  accountabilities?: string[];
  /** Documented decision scope (never inferred from title/seniority) */
  decisionScope?: string[];
  approvalAuthority?: string;
}

export type MemberAssignmentType = 'primary' | 'secondary' | 'interim' | 'acting';

/** 3b. MemberPositionAssignment (Phase B2 — canonical many-to-many temporal assignment) */
export interface MemberPositionAssignment extends CompanyKnowledgeEntityBase {
  entityType: 'member_position_assignment';
  memberId: string;
  positionId: string;
  departmentId?: string;
  assignmentType?: MemberAssignmentType;
  isPrimary?: boolean;
}

export type AuthorityRuleType =
  | 'operational'
  | 'creative_approval'
  | 'budget'
  | 'final_approval'
  | 'escalation'
  | 'decision';

/** 3c. AuthorityRule (Phase B2 — explicit documented decision/approval/budget authority; never inferred) */
export interface AuthorityRule extends CompanyKnowledgeEntityBase {
  entityType: 'authority_rule';
  title: string;
  authorityType: AuthorityRuleType;
  holderMemberId?: string;
  holderPositionId?: string;
  departmentId?: string;
  scope: string;
  minAmount?: number;
  maxAmount?: number;
  currency?: string;
  conditions?: string[];
  escalationTarget?: string;
  /** Set true when source document authority boundaries are ambiguous (forces needs_review) */
  isAmbiguous?: boolean;
}

/** 3d. CompanySop (Phase B3 — documented Standard Operating Procedure with ordered steps) */
export interface CompanySopStep {
  stepNumber: number;
  description: string;
  responsiblePositionId?: string;
  responsibleLabel?: string;
  requiredInput?: string;
  expectedOutput?: string;
  requiredApproval?: string;
  escalationCondition?: string;
}

export interface CompanySop extends CompanyKnowledgeEntityBase {
  entityType: 'sop';
  title: string;
  aliases?: string[];
  sopCode?: string;
  purpose?: string;
  scope?: string;
  departmentIds?: string[];
  applicablePositionIds?: string[];
  applicableMemberIds?: string[];
  steps: CompanySopStep[];
  requiredInputs?: string[];
  expectedOutputs?: string[];
  relatedPolicyIds?: string[];
  responsiblePositionIds?: string[];
  accountablePositionIds?: string[];
  requiredAuthorityRuleIds?: string[];
  reviewDate?: string;
  versionLabel?: string;
  sourceDocumentId?: string;
  /** Preserved unresolved entity references (never silently discarded or arbitrarily attached) */
  unresolvedReferences?: string[];
}

export type CompanyPolicyCategory =
  | 'hr'
  | 'finance'
  | 'procurement'
  | 'creative'
  | 'governance'
  | 'operations'
  | 'compliance'
  | 'other';

/** 3e. CompanyPolicy (Phase B3 — mandatory company directives separated from commentary/recommendations) */
export interface CompanyPolicy extends CompanyKnowledgeEntityBase {
  entityType: 'policy';
  title: string;
  aliases?: string[];
  policyCode?: string;
  category?: CompanyPolicyCategory;
  scope?: string;
  /** Explicit mandatory policy directives (strictly distinct from recommendations/commentary) */
  policyStatements: string[];
  /** Non-mandatory recommendations or guidelines (never promoted to mandatory rules) */
  recommendations?: string[];
  /** True when source contains recommendations/notes only (forces proposed status) */
  isRecommendationOnly?: boolean;
  applicableDepartmentIds?: string[];
  applicablePositionIds?: string[];
  applicableMemberIds?: string[];
  relatedSopIds?: string[];
  relatedAuthorityRuleIds?: string[];
  enforcementNotes?: string;
  reviewDate?: string;
  versionLabel?: string;
  sourceDocumentId?: string;
  unresolvedReferences?: string[];
}

/** 3f. ApprovalWorkflow (Phase B3 — explicit documented approval chain; never inferred from hierarchy) */
export interface ApprovalWorkflowStep {
  stepNumber: number;
  action: string;
  approverPositionId?: string;
  approverMemberId?: string;
  approverLabel?: string;
  authorityRuleId?: string;
  condition?: string;
  escalationTarget?: string;
  isFinalApproval?: boolean;
  isAmbiguousApprover?: boolean;
  /** True when this step participates in a circular or self-escalation loop (original target preserved) */
  isCircularEscalation?: boolean;
}

export interface ApprovalWorkflow extends CompanyKnowledgeEntityBase {
  entityType: 'approval_workflow';
  title: string;
  workflowType?: string;
  scope?: string;
  departmentId?: string;
  triggerCondition?: string;
  steps: ApprovalWorkflowStep[];
  requiredAuthorityRuleIds?: string[];
  escalationConditions?: string[];
  relatedSopIds?: string[];
  relatedPolicyIds?: string[];
  sourceDocumentId?: string;
  /** True when workflow contains an unresolved circular/self escalation loop (blocks verification until human correction) */
  hasCircularEscalation?: boolean;
  unresolvedReferences?: string[];
}

/** 4. Brand (supports multiple brands under one company) */
export interface Brand extends CompanyKnowledgeEntityBase {
  entityType: 'brand';
  name: string;
  positioning?: string;
  tagline?: string;
  targetMarket?: string;
  channels?: string[];
}

/** 5. BrandGuideline */
export interface BrandGuideline extends CompanyKnowledgeEntityBase {
  entityType: 'brand_guideline';
  brandId: string;
  title: string;
  toneOfVoice?: string;
  visualIdentityNotes?: string;
  doRules?: string[];
  dontRules?: string[];
  complianceNotes?: string;
}

/** 6. Product */
export interface Product extends CompanyKnowledgeEntityBase {
  entityType: 'product';
  brandId?: string;
  name: string;
  category?: string;
  sku?: string;
  priceRange?: string;
  keyBenefits?: string[];
  differentiators?: string[];
}

/** 7. Service */
export interface Service extends CompanyKnowledgeEntityBase {
  entityType: 'service';
  brandId?: string;
  name: string;
  category?: string;
  deliveryModel?: string;
  pricingModel?: string;
  serviceLevelSummary?: string;
}

/** 8. CustomerSegment */
export interface CustomerSegment extends CompanyKnowledgeEntityBase {
  entityType: 'customer_segment';
  brandId?: string;
  name: string;
  demographics?: string;
  behaviors?: string;
  painPoints?: string[];
  buyingTriggers?: string[];
}

/** 9. Competitor */
export interface Competitor extends CompanyKnowledgeEntityBase {
  entityType: 'competitor';
  brandId?: string;
  name: string;
  marketPosition?: string;
  strengths?: string[];
  weaknesses?: string[];
  pricingComparison?: string;
}

/** 10. BusinessObjective */
export interface BusinessObjective extends CompanyKnowledgeEntityBase {
  entityType: 'business_objective';
  brandId?: string;
  title: string;
  timeframe?: string;
  priority?: 'Low' | 'Medium' | 'High';
  targetSummary?: string;
}

/** 11. BusinessStrategy */
export interface BusinessStrategy extends CompanyKnowledgeEntityBase {
  entityType: 'business_strategy';
  brandId?: string;
  objectiveIds?: string[];
  title: string;
  strategicPillars?: string[];
  channelFocus?: string[];
  constraints?: string[];
}

/** 12. BusinessMetric (definition of a tracked company KPI/metric) */
export interface BusinessMetric extends CompanyKnowledgeEntityBase {
  entityType: 'business_metric';
  brandId?: string;
  name: string;
  unit: string;
  direction?: 'higher' | 'lower';
  formula?: string;
  dataSourceSystem?: string;
}

export type PerformanceRecordNature =
  | 'source_actual'
  | 'source_reported_aggregate'
  | 'derived_aggregate'
  | 'estimated'
  | 'unconfirmed';

/**
 * 13. PerformanceRecord (historical business performance fact).
 * NEVER mix verified historical facts with AI-generated estimates,
 * and NEVER double-count aggregate totals with their individual component records.
 */
export interface PerformanceRecord extends CompanyKnowledgeEntityBase {
  entityType: 'performance_record';
  brandId?: string;
  brandName?: string;
  metricId?: string;
  metric: string;
  value: number;
  unit: string;
  periodStart: string;
  periodEnd: string;
  source: string;
  verificationStatus: CompanyVerificationStatus;
  /** Explicitly separates actual historical facts from forecasts/estimates */
  isEstimate?: boolean;
  /** Distinguishes source-reported actuals, source-reported aggregates, derived aggregates, estimates, and unconfirmed records */
  recordNature?: PerformanceRecordNature;
  /** True when this record is a combined/consolidated total across multiple brands/shops (MUST NOT be summed with its components) */
  isAggregate?: boolean;
  /** Linked component PerformanceRecord IDs whose sum matches this aggregate total */
  componentRecordIds?: string[];
}

/** 14. CompanyDocument (version-aware document metadata & preserved raw text for ingestion/reprocessing) */
export interface ExtractedDocumentSection {
  location: string;
  heading?: string;
  text: string;
}

export interface DocumentProcessingCompleteness {
  totalSections: number;
  processedSections: number;
  failedSections: number;
  failedSectionLocations?: string[];
  totalBatches: number;
  completedBatches: number;
  failedBatches: number;
  indexedChunkCount: number;
  isComplete: boolean;
}

export type DocumentIngestionStatus =
  | 'pending'
  | 'uploaded'
  | 'extracting'
  | 'processing'
  | 'partially_processed'
  | 'processed'
  | 'indexing'
  | 'indexed'
  | 'needs_review'
  | 'failed';

export type DocumentLifecycleStatus = 'active' | 'superseded' | 'archived' | 'draft';

/** Phase D3.1: Explicitly tracks pages, sheets, or sections that could not be extracted cleanly */
export interface DocumentUnreadableLocation {
  location: string;
  reason: string;
}

export interface CompanyDocument extends CompanyKnowledgeEntityBase {
  entityType: 'company_document';
  brandId?: string;
  title: string;
  fileName: string;
  format: CompanyDocumentFormat;
  mimeType?: string;
  sizeBytes?: number;
  contentHash?: string;
  rawText?: string;
  extractedSections?: ExtractedDocumentSection[];
  /** Phase D3.1: Optional additive list of unreadable/empty pages, sheets, or sections (backward-compatible, schemaVersion 1) */
  unreadableLocations?: DocumentUnreadableLocation[];
  ingestionStatus: DocumentIngestionStatus;
  processingStage?: DocumentProcessingStage;
  processingCompleteness?: DocumentProcessingCompleteness;
  extractedItemCount?: number;
  warnings?: string[];
  errors?: string[];
  indexedAt?: string;
  lastProcessedAt?: string;
  reprocessCount?: number;
  /** Document temporal & version lifecycle metadata (Phase A3) */
  documentDate?: string;
  documentFamilyId?: string;
  supersedesDocId?: string;
  supersededByDocId?: string;
  lifecycleStatus?: DocumentLifecycleStatus;
}

/** 17. CompanyDocumentFinding (structured operational info, owner-approved decisions, proposed ideas, missing info, conflicts, and Phase D1.1 external business context) */
export interface CompanyDocumentFinding extends CompanyKnowledgeEntityBase {
  entityType: 'document_finding';
  brandId?: string;
  title: string;
  summary: string;
  informationClass: CompanyInformationClass;
  periodLabel?: string;
  relatedEntities?: string[];
  /** Phase D1.1: Structured category for external business context findings (optional, additive) */
  contextCategory?: ExternalContextCategory;
}

/** 15. KnowledgeSource (provenance registry for company information) */
export interface CompanyKnowledgeSource extends CompanyKnowledgeEntityBase {
  entityType: 'knowledge_source';
  name: string;
  sourceKind: CompanySourceType;
  documentId?: string;
  uriOrLocation?: string;
  owner?: string;
  effectiveDate?: string;
}

/** 16. KnowledgeChunk (indexed searchable chunk strictly scoped by companyId) */
export interface CompanyKnowledgeChunk extends CompanyKnowledgeEntityBase {
  entityType: 'knowledge_chunk';
  documentId?: string;
  parentEntityId: string;
  parentEntityType: CompanyEntityType;
  brandId?: string;
  title: string;
  sectionHeading?: string;
  content: string;
  tokenEstimate: number;
  chunkIndex: number;
}

export type AnyCompanyKnowledgeEntity =
  | CompanyProfileRecord
  | Department
  | Position
  | ReportingRelationship
  | OrganizationMember
  | MemberPositionAssignment
  | AuthorityRule
  | CompanySop
  | CompanyPolicy
  | ApprovalWorkflow
  | Brand
  | BrandGuideline
  | Product
  | Service
  | CustomerSegment
  | Competitor
  | BusinessObjective
  | BusinessStrategy
  | BusinessMetric
  | PerformanceRecord
  | CompanyDocumentFinding
  | CompanyDocument
  | CompanyKnowledgeSource
  | CompanyKnowledgeChunk;

/** Dedicated local-first Company Knowledge persistence container */
export interface CompanyKnowledgeState {
  schemaVersion: 1;
  updatedAt: string;
  companyProfiles: CompanyProfileRecord[];
  departments: Department[];
  /** Optional Phase B1 organizational positions (normalized to [] for backward compatibility) */
  positions?: Position[];
  /** Optional Phase B1 reporting relationships (normalized to [] for backward compatibility) */
  reportingRelationships?: ReportingRelationship[];
  members: OrganizationMember[];
  /** Optional Phase B2 canonical member-to-position assignments (normalized to [] for backward compatibility) */
  memberAssignments?: MemberPositionAssignment[];
  /** Optional Phase B2 documented decision/approval/budget authority rules (normalized to []) */
  authorityRules?: AuthorityRule[];
  /** Optional Phase B3 Standard Operating Procedures (normalized to [] for backward compatibility) */
  sops?: CompanySop[];
  /** Optional Phase B3 Company Policies (normalized to [] for backward compatibility) */
  policies?: CompanyPolicy[];
  /** Optional Phase B3 Approval Workflows (normalized to [] for backward compatibility) */
  approvalWorkflows?: ApprovalWorkflow[];
  brands: Brand[];
  brandGuidelines: BrandGuideline[];
  products: Product[];
  services: Service[];
  customerSegments: CustomerSegment[];
  competitors: Competitor[];
  businessObjectives: BusinessObjective[];
  businessStrategies: BusinessStrategy[];
  businessMetrics: BusinessMetric[];
  performanceRecords: PerformanceRecord[];
  documentFindings: CompanyDocumentFinding[];
  documents: CompanyDocument[];
  sources: CompanyKnowledgeSource[];
  chunks: CompanyKnowledgeChunk[];
  /** Staged update candidates for verified/protected records awaiting human review (Phase A1/A3) */
  pendingUpdates?: KnowledgeUpdateCandidate[];
  /** Optional Phase B5 human governance decisions for detected conflicts (normalized to []; never alters source entities) */
  conflictResolutions?: CompanyConflictResolutionRecord[];
}

export type CompanyConflictSeverity = 'critical' | 'high' | 'medium' | 'low' | 'informational';

export type CompanyConflictStatus = 'open' | 'under_review' | 'resolved' | 'accepted_risk' | 'superseded';

export type CompanyConflictCategory =
  | 'organization_structure'
  | 'people_responsibilities'
  | 'decision_authority'
  | 'sop_policy'
  | 'temporal_lifecycle'
  | 'cross_entity';

export type CompanyConflictEpistemicStatus =
  | 'confirmed_conflict'
  | 'potential_conflict'
  | 'ambiguous_relationship'
  | 'unresolved_reference'
  | 'historical_conflict';

export interface CompanyConflictResolutionHistoryEntry {
  status: CompanyConflictStatus;
  actorName: string;
  notes: string;
  recordedAt: string;
  evidenceFingerprint: string;
}

/** Persisted human governance overlay for a deterministic conflict ID (never duplicates derived conflict data or mutates source entities) */
export interface CompanyConflictResolutionRecord {
  conflictId: string;
  companyId: string;
  status: CompanyConflictStatus;
  resolutionNotes: string;
  resolvedBy: string;
  resolvedAt: string;
  /** Deterministic fingerprint of affected entities/versions at time of resolution (enables auto-reopen on source change) */
  evidenceFingerprint: string;
  history: CompanyConflictResolutionHistoryEntry[];
}

/** Unified structured retrieval result returned by the Retrieval Orchestrator */
export interface UnifiedKnowledgeHit {
  sourceDomain: KnowledgeDomain;
  companyId?: string;
  sourceId?: string;
  documentId: string;
  parentEntityId?: string;
  chunkId: string;
  title: string;
  relevantContent: string;
  verificationStatus: CompanyVerificationStatus | 'methodology_reference';
  confidence?: number;
  retrievalScore: number;
  entityType?: CompanyEntityType;
  isHistoricalFact?: boolean;
  periodStart?: string;
  periodEnd?: string;
}

export interface KnowledgeConflict {
  id: string;
  domain: KnowledgeDomain;
  companyId?: string;
  topic: string;
  description: string;
  sourceIds: string[];
  severity: 'warning' | 'critical';
}

export interface KnowledgeSourceReference {
  sourceDomain: KnowledgeDomain;
  companyId?: string;
  sourceId?: string;
  documentId: string;
  parentEntityId?: string;
  chunkId: string;
  title: string;
  verificationStatus: CompanyVerificationStatus | 'methodology_reference';
  retrievalScore: number;
}

export type AgentTaskIntent = 'create_project' | 'update_project' | 'consult' | 'writing_assist' | 'general';

export interface LegacyPerformanceNormalizationEntry {
  recordId: string;
  metric: string;
  periodStart: string;
  periodEnd: string;
  value: number;
  unit: string;
  beforeNature: PerformanceRecordNature | null;
  afterNature: PerformanceRecordNature;
  beforeIsAggregate: boolean;
  afterIsAggregate: boolean;
  componentRecordIds?: string[];
  reason:
    | 'already_classified'
    | 'explicit_isEstimate_flag'
    | 'explicit_unconfirmed_provenance'
    | 'exact_component_sum_relationship'
    | 'brand_attributed_with_source_provenance'
    | 'ambiguous_legacy_classification_requires_review';
  flaggedForReview: boolean;
}

export interface CompanyPortfolioContext {
  companyId: string;
  overview: {
    companyName?: string;
    legalName?: string;
    industry?: string;
    businessModel?: string;
    salesChannels: string[];
    operatingModel?: string;
    verificationStatus: CompanyVerificationStatus | 'not_recorded';
    sourceRef?: string;
  };
  brands: {
    active: Array<{
      id: string;
      name: string;
      positioning?: string;
      targetMarket?: string;
      channels?: string[];
      description?: string;
      verificationStatus: CompanyVerificationStatus;
    }>;
    historical: Array<{
      id: string;
      name: string;
      positioning?: string;
      description?: string;
      verificationStatus: CompanyVerificationStatus;
    }>;
  };
  products: {
    byBrand: Array<{
      brandId?: string;
      brandName: string;
      active: Array<{
        id: string;
        name: string;
        category?: string;
        priceRange?: string;
        verificationStatus: CompanyVerificationStatus;
      }>;
      historical: Array<{
        id: string;
        name: string;
        category?: string;
        verificationStatus: CompanyVerificationStatus;
      }>;
      proposed: Array<{
        id: string;
        name: string;
        category?: string;
        verificationStatus: CompanyVerificationStatus;
      }>;
    }>;
  };
  performance: {
    records: Array<{
      id: string;
      brandId?: string;
      brandName?: string;
      metric: string;
      value: number;
      unit: string;
      periodStart: string;
      periodEnd: string;
      recordNature: PerformanceRecordNature;
      isAggregate: boolean;
      componentRecordIds?: string[];
      verificationStatus: CompanyVerificationStatus;
      flaggedForReview: boolean;
      note?: string;
    }>;
    safePeriodRollups: Array<{
      periodStart: string;
      periodEnd: string;
      unit: string;
      safeTotal: number;
      componentSum: number;
      reportedAggregate?: number;
      aggregateMatchesComponents?: boolean;
      componentCount: number;
      excludedAggregateCount: number;
      includesUnconfirmed: boolean;
      includesEstimate: boolean;
    }>;
    legacyNormalization: LegacyPerformanceNormalizationEntry[];
  };
  strategicConstraints: {
    ownerDecisions: Array<{ id: string; title: string; summary: string; verificationStatus: CompanyVerificationStatus }>;
    positioningBoundaries: Array<{ id: string; title: string; detail: string; verificationStatus: CompanyVerificationStatus }>;
    operationalConstraints: Array<{ id: string; title: string; detail: string; verificationStatus: CompanyVerificationStatus }>;
    missingInformation: Array<{ id: string; title: string; detail: string; verificationStatus: CompanyVerificationStatus }>;
  };
  /** Phase B1: Compact active organizational structure summary (Section F) */
  organization?: {
    departments: Array<{
      id: string;
      name: string;
      parentDepartmentName?: string;
      verificationStatus: CompanyVerificationStatus;
    }>;
    positions: Array<{
      id: string;
      title: string;
      departmentName?: string;
      level?: PositionLevel;
      reportsToTitle?: string;
      verificationStatus: CompanyVerificationStatus;
    }>;
    reportingLines: Array<{
      id: string;
      subordinateTitle: string;
      managerTitle: string;
      relationType: ReportingRelationType;
      verificationStatus: CompanyVerificationStatus;
      isConflicting?: boolean;
    }>;
    /** Phase B2: Active members & documented authorities summary */
    members?: Array<{
      id: string;
      name: string;
      positionTitles: string[];
      departmentName?: string;
      hasAssignmentConflict?: boolean;
      verificationStatus: CompanyVerificationStatus;
    }>;
    authorities?: Array<{
      id: string;
      title: string;
      authorityType: AuthorityRuleType;
      holderLabel: string;
      scope: string;
      isAmbiguous?: boolean;
      verificationStatus: CompanyVerificationStatus;
    }>;
  };
  /** Phase B3: Compact active SOPs, Policies & Approval Workflows summary (Section G) */
  governance?: {
    sops: Array<{
      id: string;
      sopCode?: string;
      title: string;
      versionLabel?: string;
      stepCount: number;
      isExpiredReview?: boolean;
      hasOverlapConflict?: boolean;
      verificationStatus: CompanyVerificationStatus;
    }>;
    policies: Array<{
      id: string;
      policyCode?: string;
      title: string;
      category?: CompanyPolicyCategory;
      versionLabel?: string;
      isExpiredReview?: boolean;
      hasOverlapConflict?: boolean;
      verificationStatus: CompanyVerificationStatus;
    }>;
    approvalWorkflows: Array<{
      id: string;
      title: string;
      triggerCondition?: string;
      stepCount: number;
      hasAmbiguousApprover?: boolean;
      hasCircularEscalation?: boolean;
      verificationStatus: CompanyVerificationStatus;
    }>;
  };
  includedEntityIds: string[];
  excludedArchivedCount: number;
  formattedText: string;
  charCount: number;
}

/** Centralized response contract returned by assembleKnowledgeContext() */
import type { AgentActiveDossierContext } from './dossier/dossierAgentReader';

export interface AssembledKnowledgeContext {
  professionalKnowledge: UnifiedKnowledgeHit[];
  companyKnowledge: UnifiedKnowledgeHit[];
  /** Phase D3.3c.2: Active approved Company Dossier read-only context (Priority #1 when available & valid) */
  activeDossierContext?: AgentActiveDossierContext;
  /** Compact, deterministic Company Portfolio Context header (strictly company-isolated) */
  portfolioContext?: CompanyPortfolioContext;
  /** Phase B4: Deterministic organizational knowledge graph query block & evidence count */
  organizationalGraphBlock?: string;
  organizationalEvidenceCount?: number;
  missingCompanyInformation: string[];
  conflicts: KnowledgeConflict[];
  sourceReferences: KnowledgeSourceReference[];
  contextMetadata: {
    resolvedCompanyId?: string;
    taskIntent: AgentTaskIntent;
    companyDataAvailable: boolean;
    activeDossierIncluded?: boolean;
    activeDossierVersionNumber?: number;
    activeDossierVersionId?: string;
    activeDossierCharsInjected?: number;
    activeDossierTruncated?: boolean;
    activeDossierUnavailableReason?: string;
    portfolioContextIncluded?: boolean;
    portfolioCharsInjected?: number;
    organizationalGraphIncluded?: boolean;
    organizationalGraphCharsInjected?: number;
    legacyPerformanceNormalizedCount?: number;
    legacyPerformanceFlaggedCount?: number;
    deduplicatedCompanyChunks?: number;
    verifiedCompanyHits: number;
    unverifiedCompanyHitsFiltered: number;
    unverifiedCompanyHitsIncluded: number;
    professionalHits: number;
    totalCharsInjected: number;
    charBudget: number;
    assembledAt: string;
  };
}
