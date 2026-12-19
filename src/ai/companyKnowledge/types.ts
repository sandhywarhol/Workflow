/**
 * Company Knowledge Architecture Foundation — Typed Data Model
 *
 * Strictly separated from Professional Knowledge Library v2.0 (42 docs, 792 chunks).
 * Architecture-first: contains ZERO company-specific data, demo records, or fabricated facts.
 */

export type KnowledgeDomain = 'professional' | 'company';

/** Explicit verification lifecycle for all company-specific knowledge records */
export type CompanyVerificationStatus = 'verified' | 'needs_review' | 'proposed' | 'archived';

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
  action: 'created' | 'updated' | 'verified' | 'status_changed' | 'reprocessed' | 'archived';
  actor: string;
  note?: string;
}

export type CompanyEntityType =
  | 'company'
  | 'department'
  | 'organization_member'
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

/** Shared base metadata for every versionable, company-scoped knowledge entity */
export interface CompanyKnowledgeEntityBase {
  id: string;
  companyId: string;
  entityType: CompanyEntityType;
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
  parentDepartmentId?: string;
  headMemberId?: string;
  responsibilities?: string[];
}

/** 3. OrganizationMember */
export interface OrganizationMember extends CompanyKnowledgeEntityBase {
  entityType: 'organization_member';
  name: string;
  role: string;
  departmentId?: string;
  reportsToMemberId?: string;
  brandIds?: string[];
  approvalAuthority?: string;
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
  ingestionStatus: 'pending' | 'processing' | 'indexed' | 'failed';
  processingStage?: DocumentProcessingStage;
  extractedItemCount?: number;
  warnings?: string[];
  errors?: string[];
  indexedAt?: string;
  lastProcessedAt?: string;
  reprocessCount?: number;
}

/** 17. CompanyDocumentFinding (structured operational info, owner-approved decisions, proposed ideas, missing info, conflicts) */
export interface CompanyDocumentFinding extends CompanyKnowledgeEntityBase {
  entityType: 'document_finding';
  brandId?: string;
  title: string;
  summary: string;
  informationClass: CompanyInformationClass;
  periodLabel?: string;
  relatedEntities?: string[];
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
  | OrganizationMember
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
  members: OrganizationMember[];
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
  includedEntityIds: string[];
  excludedArchivedCount: number;
  formattedText: string;
  charCount: number;
}

/** Centralized response contract returned by assembleKnowledgeContext() */
export interface AssembledKnowledgeContext {
  professionalKnowledge: UnifiedKnowledgeHit[];
  companyKnowledge: UnifiedKnowledgeHit[];
  /** Compact, deterministic Company Portfolio Context header (strictly company-isolated) */
  portfolioContext?: CompanyPortfolioContext;
  missingCompanyInformation: string[];
  conflicts: KnowledgeConflict[];
  sourceReferences: KnowledgeSourceReference[];
  contextMetadata: {
    resolvedCompanyId?: string;
    taskIntent: AgentTaskIntent;
    companyDataAvailable: boolean;
    portfolioContextIncluded?: boolean;
    portfolioCharsInjected?: number;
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
