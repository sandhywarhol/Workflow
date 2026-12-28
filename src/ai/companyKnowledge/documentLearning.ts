/**
 * Company Knowledge Document Upload & Learning Pipeline
 *
 * Strictly generic, reusable, local-first pipeline:
 *   Upload -> File Validation -> Text Extraction -> Document Understanding (Gemini)
 *   -> Information Classification -> Structured Extraction -> Deterministic Schema & Governance Validation
 *   -> Deduplication & Conflict Detection -> Atomic Persistence -> Chunk Indexing
 *
 * Governance Invariants:
 * - Gemini NEVER writes directly to authoritative Company Knowledge state.
 * - All AI-extracted records default to `needs_review` (or `proposed` for ideas/proposals).
 * - Only explicit user UI confirmation promotes records to `verified`.
 * - Historical facts are explicitly flagged `isHistorical: true` (never merged as current facts).
 * - Unconfirmed attributions, missing info, and conflicts are explicitly preserved.
 * - Original uploaded document text & sections are preserved (never discarded) for reprocessing.
 * - Reprocessing updates existing records idempotently (zero duplicate records).
 */
import type { AiSettings } from '../../types';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import {
  extractDocumentContent,
  type DocumentExtractionResult,
} from './fileExtractor';
import { detectCompanyConflicts } from './retrieval';
import {
  buildCompanyKnowledgeChunks,
  chunkTextSlidingWindow,
  detectCircularApprovalStepIndices,
  detectOverlappingGovernanceIds,
  hasCircularApprovalWorkflow,
  isInternalPrimaryRecord,
  normalizeCompanyKnowledgeState,
  normalizeSubjectCompanyKey,
  promoteEntityVerificationStatus,
  resolveDataScope,
  resolveEntityRole,
  saveCompanyKnowledgeState,
} from './storage';
export { detectCircularApprovalStepIndices, hasCircularApprovalWorkflow } from './storage';
import type {
  AnyCompanyKnowledgeEntity,
  ApprovalWorkflow,
  ApprovalWorkflowStep,
  AuthorityRule,
  AuthorityRuleType,
  Brand,
  BusinessMetric,
  BusinessObjective,
  BusinessStrategy,
  CompanyDataScope,
  CompanyDocument,
  CompanyDocumentFinding,
  CompanyEntityIdentityStatus,
  CompanyEntityRole,
  CompanyEntityType,
  CompanyInformationClass,
  CompanyKnowledgeSource,
  CompanyKnowledgeState,
  CompanyPolicy,
  CompanyPolicyCategory,
  CompanyProfileRecord,
  CompanySop,
  CompanySopStep,
  CompanyVerificationStatus,
  Competitor,
  CustomerSegment,
  Department,
  ExternalContextCategory,
  PrimaryCompanyAliasRecord,
  DocumentProcessingCompleteness,
  DocumentProcessingStage,
  ExtractedDocumentSection,
  KnowledgeConflict,
  KnowledgeUpdateCandidate,
  KnowledgeUpdateFieldDiff,
  MemberAssignmentType,
  MemberEmploymentStatus,
  MemberPositionAssignment,
  OrganizationMember,
  PerformanceRecord,
  PerformanceRecordNature,
  Position,
  PositionLevel,
  Product,
  ReportingRelationship,
  ReportingRelationType,
  Service,
  TemporalRelation,
} from './types';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ck-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

export interface DocumentProgressUpdate {
  stage: DocumentProcessingStage;
  percent: number;
  detail: string;
}

/** Raw structured JSON payload returned by Gemini Document Understanding */
export interface GeminiExtractedCompanyPayload {
  documentSummary?: string;
  companyProfile?: {
    name?: string;
    legalName?: string;
    industry?: string;
    businessModel?: string;
    headquarters?: string;
    website?: string;
    mission?: string;
    vision?: string;
    coreValues?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  };
  /** Phase B1: Organizational structure entities (omitted when document contains no org info) */
  departments?: Array<{
    name: string;
    code?: string;
    parentDepartmentName?: string;
    headPositionTitle?: string;
    responsibilities?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  positions?: Array<{
    title: string;
    aliases?: string[];
    departmentName?: string;
    level?: PositionLevel;
    reportsToPositionTitle?: string;
    responsibilities?: string[];
    accountabilities?: string[];
    decisionScope?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  reportingRelationships?: Array<{
    subordinatePositionTitle: string;
    managerPositionTitle: string;
    relationType?: ReportingRelationType;
    departmentName?: string;
    effectiveDate?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  /** Phase B2: People, member-to-position assignments & documented decision authority (omitted when absent) */
  members?: Array<{
    name: string;
    aliases?: string[];
    employeeId?: string;
    role?: string;
    positionTitle?: string;
    departmentName?: string;
    employmentStatus?: MemberEmploymentStatus;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
    responsibilities?: string[];
    accountabilities?: string[];
    decisionScope?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  memberAssignments?: Array<{
    memberName: string;
    positionTitle: string;
    departmentName?: string;
    assignmentType?: MemberAssignmentType;
    isPrimary?: boolean;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  authorityRules?: Array<{
    title: string;
    authorityType?: AuthorityRuleType;
    holderMemberName?: string;
    holderPositionTitle?: string;
    departmentName?: string;
    scope: string;
    minAmount?: number;
    maxAmount?: number;
    currency?: string;
    conditions?: string[];
    escalationTarget?: string;
    isAmbiguous?: boolean;
    effectiveDate?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  /** Phase B3: SOPs, Company Policies & Approval Workflows (omitted when absent in document) */
  sops?: Array<{
    title: string;
    aliases?: string[];
    sopCode?: string;
    description?: string;
    purpose?: string;
    scope?: string;
    departmentNames?: string[];
    applicablePositionTitles?: string[];
    applicableMemberNames?: string[];
    responsiblePositionTitles?: string[];
    accountablePositionTitles?: string[];
    requiredAuthorityTitles?: string[];
    relatedPolicyCodesOrTitles?: string[];
    steps?: Array<{
      stepNumber: number;
      description: string;
      responsiblePositionTitle?: string;
      requiredInput?: string;
      expectedOutput?: string;
      requiredApproval?: string;
      escalationCondition?: string;
    }>;
    requiredInputs?: string[];
    expectedOutputs?: string[];
    effectiveDate?: string;
    reviewDate?: string;
    versionLabel?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  policies?: Array<{
    title: string;
    aliases?: string[];
    policyCode?: string;
    category?: CompanyPolicyCategory;
    description?: string;
    scope?: string;
    policyStatements?: string[];
    recommendations?: string[];
    isRecommendationOnly?: boolean;
    applicableDepartmentNames?: string[];
    applicablePositionTitles?: string[];
    applicableMemberNames?: string[];
    relatedSopCodesOrTitles?: string[];
    relatedAuthorityTitles?: string[];
    enforcementNotes?: string;
    effectiveDate?: string;
    reviewDate?: string;
    versionLabel?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  approvalWorkflows?: Array<{
    title: string;
    description?: string;
    workflowType?: string;
    scope?: string;
    departmentName?: string;
    triggerCondition?: string;
    steps?: Array<{
      stepNumber: number;
      action: string;
      approverPositionTitle?: string;
      approverMemberName?: string;
      authorityRuleTitle?: string;
      condition?: string;
      escalationTarget?: string;
      isFinalApproval?: boolean;
      isAmbiguousApprover?: boolean;
    }>;
    requiredAuthorityTitles?: string[];
    escalationConditions?: string[];
    relatedSopCodesOrTitles?: string[];
    relatedPolicyCodesOrTitles?: string[];
    effectiveDate?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    interCompanyRelation?: string;
  }>;
  brands?: Array<{
    name: string;
    description?: string;
    positioning?: string;
    tagline?: string;
    targetMarket?: string;
    channels?: string[];
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  products?: Array<{
    name: string;
    brandName?: string;
    category?: string;
    priceRange?: string;
    description?: string;
    keyBenefits?: string[];
    differentiators?: string[];
    isProposedIdea?: boolean;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  services?: Array<{
    name: string;
    brandName?: string;
    category?: string;
    deliveryModel?: string;
    pricingModel?: string;
    description?: string;
    isProposedIdea?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  customerSegments?: Array<{
    name: string;
    brandName?: string;
    demographics?: string;
    behaviors?: string;
    painPoints?: string[];
    buyingTriggers?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  competitors?: Array<{
    name: string;
    brandName?: string;
    marketPosition?: string;
    strengths?: string[];
    weaknesses?: string[];
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessObjectives?: Array<{
    title: string;
    brandName?: string;
    timeframe?: string;
    priority?: 'Low' | 'Medium' | 'High';
    targetSummary?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessStrategies?: Array<{
    title: string;
    brandName?: string;
    description?: string;
    strategicPillars?: string[];
    channelFocus?: string[];
    constraints?: string[];
    isProposedIdea?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessMetrics?: Array<{
    name: string;
    brandName?: string;
    unit?: string;
    direction?: 'higher' | 'lower';
    formula?: string;
    dataSourceSystem?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  performanceRecords?: Array<{
    metric: string;
    brandName?: string;
    value: number;
    unit: string;
    periodStart: string;
    periodEnd: string;
    isEstimate?: boolean;
    isUnconfirmedAttribution?: boolean;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  findings?: Array<{
    title: string;
    summary: string;
    informationClass: CompanyInformationClass;
    brandName?: string;
    periodLabel?: string;
    isHistorical?: boolean;
    relatedEntities?: string[];
    sourceLocation?: string;
    sourceExcerpt?: string;
    entityRole?: CompanyEntityRole;
    dataScope?: CompanyDataScope;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    contextCategory?: ExternalContextCategory;
    interCompanyRelation?: string;
    entityIdentityStatus?: CompanyEntityIdentityStatus;
    tags?: string[];
  }>;
  warnings?: string[];
}

export interface DocumentReconciliationSummary {
  matchedCount: number;
  createdCount: number;
  stagedUpdateCount?: number;
  identicalVerifiedCount?: number;
  preservedOmittedCount: number;
  flaggedUnsupportedCount: number;
  preservedMultiSourceCount: number;
  contentChanged: boolean;
}

export interface DocumentLearningResult {
  ok: boolean;
  document?: CompanyDocument;
  state: CompanyKnowledgeState;
  extractedCount: number;
  createdCount: number;
  updatedCount: number;
  stagedUpdateCount?: number;
  reconciliation?: DocumentReconciliationSummary;
  completeness?: DocumentProcessingCompleteness;
  conflicts: KnowledgeConflict[];
  warnings: string[];
  errors: string[];
}

/* ==================== SAFE JSON PARSING & GEMINI UNDERSTANDING ==================== */

function sanitizeAndParseJson<T>(raw: string): T | null {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  let candidate = cleaned.slice(start, end + 1);
  // Strip trailing commas before } or ] and non-printable control chars (except \n \r \t)
  candidate = candidate
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

export function buildDocumentUnderstandingPrompt(
  docName: string,
  docText: string,
  primaryCompanyName?: string,
): { system: string; user: string } {
  const primaryAnchor = (primaryCompanyName || '').trim();
  const multiEntityRule = primaryAnchor
    ? `14. MULTI-ENTITY SEPARATION (Phase D1.1 — MANDATORY): The PRIMARY COMPANY for this workspace is "${primaryAnchor}".
    - Extract "companyProfile", "departments", "positions", "reportingRelationships", "members", "memberAssignments", "authorityRules", "sops", "policies", and "approvalWorkflows" ONLY for "${primaryAnchor}" (the primary company).
    - If the document mentions OTHER legal entities, partner/manufacturer/distributor companies, holding companies, or external ecosystems (e.g. a manufacturer, parent group, vendor, or partner company that is NOT "${primaryAnchor}"), DO NOT place their profile, employees, departments, positions, SOPs, policies, or approval workflows into the primary company's internal arrays.
    - Instead, record facts about related/external companies ONLY in "findings" with "entityRole": "related", "dataScope": "external_context", "subjectCompanyName": "<exact verbatim entity name from document>", "contextCategory": "related_company_profile|related_company_org|related_company_sop|related_company_policy|inter_company_relationship|external_ecosystem|external_conflict|other", and optional "interCompanyRelation" (only if explicitly documented).
    - When a document about a related/external company describes a verification standard ("Standar verifikasi", policy/rules) OR a step-by-step procedure/audit workflow ("Alur audit manual", "Prosedur audit", "Langkah pemeriksaan", "Tahapan pengecekan", "SOP"), emit a dedicated entry in "findings" with "entityRole": "related", "dataScope": "external_context", "subjectCompanyName" set to that related company's verbatim legal name (NEVER omit "subjectCompanyName" on findings from a related-company document), and "contextCategory": "related_company_policy" (for verification standards/rules) or "related_company_sop" (for workflows/procedures — preserving all numbered steps verbatim in their original sequence inside "summary" without inventing missing steps). NEVER insert them into the primary company's internal "sops" or "policies" arrays.
    - When a document explicitly documents a business-chain relationship between "${primaryAnchor}" and a related company (e.g., manufacturer–distributor, supplier–buyer), emit a dedicated finding with "entityRole": "related", "dataScope": "external_context", "contextCategory": "inter_company_relationship", exact directional "interCompanyRelation" (e.g., "manufacturer_of_distributed_product"), and NEVER infer legal ownership or holding control without explicit legal proof.
    - NEVER merge two distinct legal entities merely because they share a brand, product, owner, or similar name.`
    : `14. MULTI-ENTITY SEPARATION (Phase D1.1): If the document describes multiple distinct legal entities, keep each entity's verbatim legal name separate. NEVER merge two distinct legal entities merely because they share a brand, product, or owner. Mark facts about external/partner/related companies in "findings" with "entityRole": "related", "dataScope": "external_context", and "subjectCompanyName".`;

  const system = `You are Workflow's Company Knowledge Extraction Engine.
Your ONLY job is to read an uploaded company document and extract structured, factual JSON records with exact provenance.

STRICT INTEGRITY RULES (MANDATORY):
1. NEVER invent, estimate, or extrapolate missing numbers, dates, brands, or facts.
2. Preserve exact financial values, currencies, percentages, quantities, and dates verbatim as written in the document.
3. Keep every distinct brand, sub-brand, acronym, SKU/product variant, or business unit strictly separate (NEVER merge distinct brands, acronyms, or comma-separated SKU variants with different pack sizes such as "Filter 12" and "Filter 20" into one product).
4. Explicitly separate HISTORICAL facts from CURRENT facts by setting "isHistorical": true on past/historical items (and preserving exact period dates in periodStart/periodEnd).
5. Preserve UNCERTAINTY: if a performance cause, attribution, or metric is described as uncertain, unconfirmed, or hypothesis in the document, set "isUnconfirmedAttribution": true or record it in "findings" with clear note — NEVER present unconfirmed attributions as proven facts.
6. Separate POTENTIAL IDEAS / PROPOSALS from APPROVED DECISIONS:
   - Potential product ideas, explorations, or unapproved proposals MUST have "isProposedIdea": true (or informationClass: "proposed_idea"). NEVER classify them as owner_approved_decision.
   - Explicitly approved owner/management decisions use informationClass: "owner_approved_decision".
7. Extract EXPLICITLY MISSING INFORMATION / data gaps mentioned in the document into "findings" with informationClass: "missing_information".
8. Extract any internal contradictions into "findings" with informationClass: "conflicting_information".
9. Extract operational facts/constraints into "findings" with informationClass: "operational_info".
10. EVERY extracted item MUST include "sourceLocation" (the section heading, page, or sheet name from the document) and a short verbatim "sourceExcerpt" (exact quote <= 220 chars).
11. ORGANIZATIONAL STRUCTURE (Phase B1 / D2.2): Extract "departments", "positions", and "reportingRelationships" ONLY when explicitly stated in the document. If a document has no organizational structure information, OMIT those arrays completely — NEVER invent departments, positions, or reporting lines. When a document explicitly lists job titles from historical job postings (e.g. "Peran yang pernah dibuka: ..."), extract each title into "positions" with "isHistorical": true and preserve the exact source wording and document date in "description"; distinguish historical job postings from currently open/vacant positions — NEVER infer a position is currently vacant solely from a past job listing, and NEVER fabricate members, appointments, or reporting relationships.
12. PEOPLE, RESPONSIBILITIES & DECISION AUTHORITY (Phase B2): Extract "members", "memberAssignments", and "authorityRules" ONLY when explicitly documented (e.g. directories, job descriptions, RACI tables, approval matrices). NEVER invent employee IDs or employment status. NEVER infer decision/approval authority from job titles or seniority. Strictly distinguish "responsibilities" (work/activities performed), "accountabilities" (ownership of outcomes), and "decisionScope"/"authorityRules" (explicitly authorized decisions). If authority boundaries in the document are ambiguous, set "isAmbiguous": true.
13. SOPS, POLICIES & APPROVAL WORKFLOWS (Phase B3 / D2.2): Extract "sops", "policies", and "approvalWorkflows" ONLY when explicitly documented. Preserve exact step order ("stepNumber"). Strictly separate mandatory "policyStatements" from non-mandatory "recommendations" (set "isRecommendationOnly": true if a document contains only guidance/recommendations, never turning informal notes into mandatory policies). When statutory/regulatory compliance mandates applicable to the primary company (e.g. PP, KMK, UU) are documented, extract them as structured "policies" candidates with "category": "compliance", exact regulation code in "policyCode", explicit enactment/effective date if stated, and "enforcementNotes" noting legal review required (never presented as verified internal company policy). NEVER infer approval workflows from organizational hierarchy. NEVER invent effective dates or review dates.
${multiEntityRule}

Return ONLY a single valid JSON object matching this exact structure (omit empty arrays if none found):
{
  "documentSummary": "string (2-3 sentence factual overview)",
  "companyProfile": {
    "name": "string", "legalName": "string?", "industry": "string?", "businessModel": "string?",
    "headquarters": "string?", "website": "string?", "mission": "string?", "vision": "string?",
    "coreValues": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string"
  },
  "departments": [{ "name": "string", "code": "string?", "parentDepartmentName": "string?", "headPositionTitle": "string?", "responsibilities": ["string"], "description": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "positions": [{ "title": "string", "aliases": ["string"], "departmentName": "string?", "level": "executive|director|head|manager|lead|staff", "reportsToPositionTitle": "string?", "responsibilities": ["string"], "accountabilities": ["string"], "decisionScope": ["string"], "description": "string?", "isHistorical": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "reportingRelationships": [{ "subordinatePositionTitle": "string", "managerPositionTitle": "string", "relationType": "solid_line|dotted_line|functional|interim", "departmentName": "string?", "effectiveDate": "YYYY-MM-DD?", "description": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "members": [{ "name": "string", "aliases": ["string"], "employeeId": "string?", "role": "string?", "positionTitle": "string?", "departmentName": "string?", "employmentStatus": "active|inactive|interim|on_leave", "validFrom": "YYYY-MM-DD?", "validTo": "YYYY-MM-DD?", "responsibilities": ["string"], "accountabilities": ["string"], "decisionScope": ["string"], "description": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "memberAssignments": [{ "memberName": "string", "positionTitle": "string", "departmentName": "string?", "assignmentType": "primary|secondary|interim|acting", "isPrimary": true, "validFrom": "YYYY-MM-DD?", "validTo": "YYYY-MM-DD?", "description": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "authorityRules": [{ "title": "string", "authorityType": "operational|creative_approval|budget|final_approval|escalation|decision", "holderMemberName": "string?", "holderPositionTitle": "string?", "departmentName": "string?", "scope": "string", "minAmount": 0, "maxAmount": 0, "currency": "string?", "conditions": ["string"], "escalationTarget": "string?", "isAmbiguous": false, "effectiveDate": "YYYY-MM-DD?", "description": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "sops": [{ "title": "string", "aliases": ["string"], "sopCode": "string?", "purpose": "string?", "scope": "string?", "departmentNames": ["string"], "applicablePositionTitles": ["string"], "responsiblePositionTitles": ["string"], "accountablePositionTitles": ["string"], "requiredAuthorityTitles": ["string"], "relatedPolicyCodesOrTitles": ["string"], "steps": [{ "stepNumber": 1, "description": "string", "responsiblePositionTitle": "string?", "requiredInput": "string?", "expectedOutput": "string?", "requiredApproval": "string?", "escalationCondition": "string?" }], "requiredInputs": ["string"], "expectedOutputs": ["string"], "effectiveDate": "YYYY-MM-DD?", "reviewDate": "YYYY-MM-DD?", "versionLabel": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "policies": [{ "title": "string", "aliases": ["string"], "policyCode": "string?", "category": "hr|finance|procurement|creative|governance|operations|compliance|other", "scope": "string?", "policyStatements": ["string"], "recommendations": ["string"], "isRecommendationOnly": false, "applicableDepartmentNames": ["string"], "applicablePositionTitles": ["string"], "relatedSopCodesOrTitles": ["string"], "relatedAuthorityTitles": ["string"], "enforcementNotes": "string?", "effectiveDate": "YYYY-MM-DD?", "reviewDate": "YYYY-MM-DD?", "versionLabel": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "approvalWorkflows": [{ "title": "string", "workflowType": "string?", "scope": "string?", "departmentName": "string?", "triggerCondition": "string?", "steps": [{ "stepNumber": 1, "action": "string", "approverPositionTitle": "string?", "approverMemberName": "string?", "authorityRuleTitle": "string?", "condition": "string?", "escalationTarget": "string?", "isFinalApproval": false, "isAmbiguousApprover": false }], "requiredAuthorityTitles": ["string"], "escalationConditions": ["string"], "relatedSopCodesOrTitles": ["string"], "relatedPolicyCodesOrTitles": ["string"], "effectiveDate": "YYYY-MM-DD?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "brands": [{ "name": "string", "description": "string", "positioning": "string?", "tagline": "string?", "targetMarket": "string?", "channels": ["string"], "isHistorical": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "products": [{ "name": "string", "brandName": "string?", "category": "string?", "priceRange": "string?", "description": "string", "keyBenefits": ["string"], "differentiators": ["string"], "isProposedIdea": false, "isHistorical": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "services": [{ "name": "string", "brandName": "string?", "category": "string?", "deliveryModel": "string?", "pricingModel": "string?", "description": "string", "isProposedIdea": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "customerSegments": [{ "name": "string", "brandName": "string?", "demographics": "string?", "behaviors": "string?", "painPoints": ["string"], "buyingTriggers": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "competitors": [{ "name": "string", "brandName": "string?", "marketPosition": "string?", "strengths": ["string"], "weaknesses": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessObjectives": [{ "title": "string", "brandName": "string?", "timeframe": "string?", "priority": "High|Medium|Low", "targetSummary": "string?", "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessStrategies": [{ "title": "string", "brandName": "string?", "description": "string", "strategicPillars": ["string"], "channelFocus": ["string"], "constraints": ["string"], "isProposedIdea": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessMetrics": [{ "name": "string", "brandName": "string?", "unit": "string", "direction": "higher|lower", "formula": "string?", "dataSourceSystem": "string?", "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "performanceRecords": [{ "metric": "string", "brandName": "string?", "value": 12345, "unit": "string", "periodStart": "YYYY-MM-DD", "periodEnd": "YYYY-MM-DD", "isEstimate": false, "isUnconfirmedAttribution": false, "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "findings": [{ "title": "string", "summary": "string", "informationClass": "company_fact|operational_info|owner_approved_decision|proposed_idea|missing_information|conflicting_information|historical_performance", "brandName": "string?", "periodLabel": "string?", "isHistorical": false, "relatedEntities": ["string"], "entityRole": "primary|related?", "dataScope": "internal|external_context?", "subjectCompanyName": "string?", "contextCategory": "related_company_profile|related_company_org|related_company_sop|related_company_policy|inter_company_relationship|external_ecosystem|external_conflict|other?", "interCompanyRelation": "string?", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "warnings": ["string"]
}`;

  // Cap raw text safely at 48,000 chars while preserving full sections
  const clippedText = docText.length > 48000 ? `${docText.slice(0, 48000)}\n\n[Document truncated at 48,000 chars]` : docText;
  const primaryHeader = primaryAnchor ? `Primary Company (Workspace Anchor): ${primaryAnchor}\n` : '';
  const user = `${primaryHeader}Document Name: ${docName}\n\nDocument Content:\n${clippedText}\n\nExtract all structured Company Knowledge entities strictly following the integrity rules above. Return ONLY valid JSON.`;
  return { system, user };
}

export async function extractCompanyKnowledgeWithGemini(
  docName: string,
  docText: string,
  aiSettings: AiSettings,
  primaryCompanyName?: string,
): Promise<{ ok: boolean; data?: GeminiExtractedCompanyPayload; error?: string; warnings: string[] }> {
  const warnings: string[] = [];
  if (!aiSettings?.geminiApiKey?.trim()) {
    return { ok: false, error: 'Gemini API key is not configured. Configure Gemini in Settings before uploading documents.', warnings };
  }

  const prompt = buildDocumentUnderstandingPrompt(docName, docText, primaryCompanyName);
  const res = await GeminiReasoningService.reason({
    requestId: newId(),
    aiSettings,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    temperature: 0.1,
    numPredict: 8192,
    format: 'json',
    stream: false,
  });

  if (!res.ok || !res.text) {
    return { ok: false, error: res.detail || res.code || 'Gemini document understanding failed.', warnings };
  }

  let parsed = sanitizeAndParseJson<GeminiExtractedCompanyPayload>(res.text);
  if (!parsed) {
    // Exactly 1 bounded JSON repair retry
    warnings.push('Initial Gemini JSON required one bounded repair pass.');
    const repairRes = await GeminiReasoningService.reason({
      requestId: newId(),
      aiSettings,
      messages: [
        { role: 'system', content: 'Fix the following malformed JSON so it is strictly valid JSON matching the exact same data. Return ONLY the repaired JSON object.' },
        { role: 'user', content: res.text.slice(0, 24000) },
      ],
      temperature: 0,
      numPredict: 8192,
      format: 'json',
      stream: false,
    });
    if (repairRes.ok && repairRes.text) {
      parsed = sanitizeAndParseJson<GeminiExtractedCompanyPayload>(repairRes.text);
    }
  }

  if (!parsed) {
    return { ok: false, error: 'Gemini returned invalid JSON that could not be parsed after repair.', warnings };
  }
  if (Array.isArray(parsed.warnings)) {
    warnings.push(...parsed.warnings.filter((w) => typeof w === 'string' && w.trim()));
  }
  return { ok: true, data: parsed, warnings };
}

/* ==================== PHASE A2: BOUNDED BATCH EXTRACTION & COMPLETENESS ==================== */

export interface DocumentExtractionBatch {
  batchIndex: number;
  sectionLocations: string[];
  text: string;
}

/**
 * Splits a document's sections (or rawText fallback) into bounded extraction batches
 * so large documents (>48,000 chars) are NEVER silently truncated.
 */
export function buildDocumentExtractionBatches(
  sections: ExtractedDocumentSection[] | undefined,
  rawText: string,
  maxBatchChars = 36000,
): DocumentExtractionBatch[] {
  const limit = Math.max(4000, maxBatchChars);
  const units: Array<{ location: string; text: string }> = [];

  if (sections && sections.length > 0) {
    sections.forEach((sec, idx) => {
      const loc = sec.location || `Section ${idx + 1}`;
      const body = `${sec.heading ? `${sec.heading}\n` : ''}${(sec.text || '').trim()}`.trim();
      if (!body) return;
      if (body.length <= limit) {
        units.push({ location: loc, text: `=== ${loc} ===\n${body}` });
      } else {
        const subChunks = chunkTextSlidingWindow(body, { chunkSize: limit - 200, overlap: 400 });
        subChunks.forEach((sc, subIdx) => {
          const subLoc = `${loc} (Part ${subIdx + 1}/${subChunks.length})`;
          units.push({ location: subLoc, text: `=== ${subLoc} ===\n${sc}` });
        });
      }
    });
  } else if (rawText.trim()) {
    const subChunks = chunkTextSlidingWindow(rawText.trim(), { chunkSize: limit - 200, overlap: 400 });
    subChunks.forEach((sc, subIdx) => {
      const loc = subChunks.length > 1 ? `Document (Part ${subIdx + 1}/${subChunks.length})` : 'Document';
      units.push({ location: loc, text: `=== ${loc} ===\n${sc}` });
    });
  }

  const batches: DocumentExtractionBatch[] = [];
  let curLocations: string[] = [];
  let curParts: string[] = [];
  let curLen = 0;

  for (const u of units) {
    if (curParts.length > 0 && curLen + u.text.length + 2 > limit) {
      batches.push({
        batchIndex: batches.length,
        sectionLocations: curLocations,
        text: curParts.join('\n\n'),
      });
      curLocations = [];
      curParts = [];
      curLen = 0;
    }
    curLocations.push(u.location);
    curParts.push(u.text);
    curLen += u.text.length + 2;
  }
  if (curParts.length > 0) {
    batches.push({
      batchIndex: batches.length,
      sectionLocations: curLocations,
      text: curParts.join('\n\n'),
    });
  }
  return batches;
}

/** Deterministically merges multiple batch Gemini payloads into a single payload. */
export function mergeExtractedPayloads(
  payloads: GeminiExtractedCompanyPayload[],
): GeminiExtractedCompanyPayload {
  const merged: GeminiExtractedCompanyPayload = {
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
    products: [],
    services: [],
    customerSegments: [],
    competitors: [],
    businessObjectives: [],
    businessStrategies: [],
    businessMetrics: [],
    performanceRecords: [],
    findings: [],
    warnings: [],
  };
  const summaries: string[] = [];

  for (const p of payloads) {
    if (!p) continue;
    if (p.documentSummary?.trim()) summaries.push(p.documentSummary.trim());
    if (p.companyProfile?.name?.trim()) {
      if (!merged.companyProfile) {
        merged.companyProfile = { ...p.companyProfile };
      } else {
        merged.companyProfile = {
          ...merged.companyProfile,
          legalName: merged.companyProfile.legalName || p.companyProfile.legalName,
          industry: merged.companyProfile.industry || p.companyProfile.industry,
          businessModel: merged.companyProfile.businessModel || p.companyProfile.businessModel,
          headquarters: merged.companyProfile.headquarters || p.companyProfile.headquarters,
          website: merged.companyProfile.website || p.companyProfile.website,
          mission: merged.companyProfile.mission || p.companyProfile.mission,
          vision: merged.companyProfile.vision || p.companyProfile.vision,
          description: merged.companyProfile.description || p.companyProfile.description,
          coreValues:
            merged.companyProfile.coreValues?.length || p.companyProfile.coreValues?.length
              ? Array.from(new Set([...(merged.companyProfile.coreValues || []), ...(p.companyProfile.coreValues || [])]))
              : undefined,
        };
      }
    }
    if (Array.isArray(p.departments)) merged.departments!.push(...p.departments);
    if (Array.isArray(p.positions)) merged.positions!.push(...p.positions);
    if (Array.isArray(p.reportingRelationships)) merged.reportingRelationships!.push(...p.reportingRelationships);
    if (Array.isArray(p.members)) merged.members!.push(...p.members);
    if (Array.isArray(p.memberAssignments)) merged.memberAssignments!.push(...p.memberAssignments);
    if (Array.isArray(p.authorityRules)) merged.authorityRules!.push(...p.authorityRules);
    if (Array.isArray(p.sops)) merged.sops!.push(...p.sops);
    if (Array.isArray(p.policies)) merged.policies!.push(...p.policies);
    if (Array.isArray(p.approvalWorkflows)) merged.approvalWorkflows!.push(...p.approvalWorkflows);
    if (Array.isArray(p.brands)) merged.brands!.push(...p.brands);
    if (Array.isArray(p.products)) merged.products!.push(...p.products);
    if (Array.isArray(p.services)) merged.services!.push(...p.services);
    if (Array.isArray(p.customerSegments)) merged.customerSegments!.push(...p.customerSegments);
    if (Array.isArray(p.competitors)) merged.competitors!.push(...p.competitors);
    if (Array.isArray(p.businessObjectives)) merged.businessObjectives!.push(...p.businessObjectives);
    if (Array.isArray(p.businessStrategies)) merged.businessStrategies!.push(...p.businessStrategies);
    if (Array.isArray(p.businessMetrics)) merged.businessMetrics!.push(...p.businessMetrics);
    if (Array.isArray(p.performanceRecords)) merged.performanceRecords!.push(...p.performanceRecords);
    if (Array.isArray(p.findings)) merged.findings!.push(...p.findings);
    if (Array.isArray(p.warnings)) merged.warnings!.push(...p.warnings);
  }
  if (summaries.length) merged.documentSummary = summaries.join(' ');
  return merged;
}

export type BatchExtractorFn = (
  docName: string,
  batchText: string,
  aiSettings: AiSettings,
  batch: DocumentExtractionBatch,
) => Promise<{ ok: boolean; data?: GeminiExtractedCompanyPayload; error?: string; warnings: string[] }>;

/**
 * Processes an entire document in bounded batches (Phase A2).
 * Never silently drops sections beyond 48,000 chars and reports exact completeness metadata
 * including partial failures.
 */
export async function extractCompanyKnowledgeBatched(params: {
  docName: string;
  sections?: ExtractedDocumentSection[];
  rawText: string;
  aiSettings: AiSettings;
  primaryCompanyName?: string;
  maxBatchChars?: number;
  batchExtractor?: BatchExtractorFn;
}): Promise<{
  ok: boolean;
  partial: boolean;
  data?: GeminiExtractedCompanyPayload;
  completeness: DocumentProcessingCompleteness;
  warnings: string[];
  errors: string[];
}> {
  const batches = buildDocumentExtractionBatches(params.sections, params.rawText, params.maxBatchChars ?? 36000);
  const extractor: BatchExtractorFn =
    params.batchExtractor ||
    ((name, text, settings) => extractCompanyKnowledgeWithGemini(name, text, settings, params.primaryCompanyName));

  const totalSections = batches.reduce((acc, b) => acc + b.sectionLocations.length, 0);
  const payloads: GeminiExtractedCompanyPayload[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const failedSectionLocations: string[] = [];
  let completedBatches = 0;
  let failedBatches = 0;
  let processedSections = 0;

  for (const batch of batches) {
    const label = batches.length > 1 ? `${params.docName} [Batch ${batch.batchIndex + 1}/${batches.length}]` : params.docName;
    const res = await extractor(label, batch.text, params.aiSettings, batch);
    warnings.push(...(res.warnings || []));
    if (res.ok && res.data) {
      payloads.push(res.data);
      completedBatches += 1;
      processedSections += batch.sectionLocations.length;
    } else {
      failedBatches += 1;
      failedSectionLocations.push(...batch.sectionLocations);
      errors.push(`Batch ${batch.batchIndex + 1}/${batches.length} (${batch.sectionLocations.join(', ')}): ${res.error || 'Extraction failed'}`);
    }
  }

  const completeness: DocumentProcessingCompleteness = {
    totalSections,
    processedSections,
    failedSections: failedSectionLocations.length,
    failedSectionLocations: failedSectionLocations.length ? failedSectionLocations : undefined,
    totalBatches: batches.length,
    completedBatches,
    failedBatches,
    indexedChunkCount: 0,
    isComplete: batches.length > 0 && failedBatches === 0,
  };

  if (completedBatches === 0) {
    return { ok: false, partial: false, completeness, warnings, errors };
  }
  const partial = failedBatches > 0;
  if (partial) {
    warnings.push(
      `Document was only partially processed (${completedBatches}/${batches.length} batches succeeded; failed sections: ${failedSectionLocations.join(', ')}).`,
    );
  }
  return {
    ok: true,
    partial,
    data: mergeExtractedPayloads(payloads),
    completeness,
    warnings: Array.from(new Set(warnings)),
    errors,
  };
}

/* ==================== PHASE A1 & A3: TEMPORAL COMPARISON & VERIFIED RECORD GUARD ==================== */

/** Safely normalizes an explicit ISO date, YYYY-MM, or 4-digit year string into YYYY-MM-DD for comparison. */
export function parseComparableIsoDate(raw?: string): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  const iso = s.match(/\b(20\d{2}|19\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ym = s.match(/\b(20\d{2}|19\d{2})-(\d{2})\b/);
  if (ym) return `${ym[1]}-${ym[2]}-01`;
  const yr = s.match(/^\s*(20\d{2}|19\d{2})\s*$/);
  if (yr) return `${yr[1]}-01-01`;
  return undefined;
}

/** Extracts explicit documentDate / effectiveDate from document text (NEVER uses upload timestamp). */
export function extractDocumentTemporalHints(
  rawText: string,
): { effectiveDate?: string; documentDate?: string } {
  const head = String(rawText || '').slice(0, 4000);
  let effectiveDate: string | undefined;
  let documentDate: string | undefined;

  const effMatch = head.match(
    /(?:effective(?:\s+date)?|berlaku(?:\s+efektif)?|valid\s+from)\s*[:\-]?\s*((?:20\d{2}|19\d{2})(?:-\d{2}(?:-\d{2})?)?)/i,
  );
  if (effMatch) effectiveDate = parseComparableIsoDate(effMatch[1]);

  const docMatch = head.match(
    /(?:document\s+date|tanggal\s+dokumen|dated|date)\s*[:\-]?\s*((?:20\d{2}|19\d{2})-\d{2}-\d{2})/i,
  );
  if (docMatch) documentDate = parseComparableIsoDate(docMatch[1]);

  return { effectiveDate, documentDate };
}

export function compareTemporalDates(existingDate?: string, incomingDate?: string): TemporalRelation {
  const ex = parseComparableIsoDate(existingDate);
  const inc = parseComparableIsoDate(incomingDate);
  if (!ex || !inc) return 'date_unknown';
  if (inc > ex) return 'newer';
  if (inc < ex) return 'older';
  return 'same_date';
}

const NON_SUBSTANTIVE_ENTITY_FIELDS = new Set<string>([
  'id',
  'companyId',
  'entityType',
  'sourceId',
  'sourceType',
  'status',
  'verificationStatus',
  'createdAt',
  'updatedAt',
  'version',
  'confidence',
  'verifiedBy',
  'verifiedAt',
  'tags',
  'documentId',
  'documentName',
  'sourceLocation',
  'sourceExcerpt',
  'extractedAt',
  'additionalSourceIds',
  'history',
  'revisionSnapshots',
  'supersedesId',
  'supersededById',
  'source',
  'isAggregate',
  'componentRecordIds',
  'recordNature',
]);

function normalizeComparableValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val.trim().replace(/\s+/g, ' ').toLowerCase();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val
      .map((x) => normalizeComparableValue(x))
      .filter(Boolean)
      .sort()
      .join(' | ');
  }
  return JSON.stringify(val);
}

/** Computes substantive business-field differences between an existing record and an incoming merged candidate. */
export function computeSubstantiveEntityDiff(
  existing: AnyCompanyKnowledgeEntity,
  incoming: AnyCompanyKnowledgeEntity,
): KnowledgeUpdateFieldDiff[] {
  const diffs: KnowledgeUpdateFieldDiff[] = [];
  const exObj = existing as unknown as Record<string, unknown>;
  const incObj = incoming as unknown as Record<string, unknown>;
  const keys = new Set<string>([...Object.keys(exObj), ...Object.keys(incObj)]);
  for (const key of keys) {
    if (NON_SUBSTANTIVE_ENTITY_FIELDS.has(key)) continue;
    const incVal = incObj[key];
    // Only consider defined non-empty incoming values as substantive changes
    if (incVal === undefined || incVal === null || incVal === '') continue;
    const exVal = exObj[key];
    if (normalizeComparableValue(exVal) !== normalizeComparableValue(incVal)) {
      diffs.push({ field: key, existingValue: exVal, proposedValue: incVal });
    }
  }
  return diffs;
}

function buildEntitySnapshot(entity: AnyCompanyKnowledgeEntity): Record<string, unknown> {
  const raw = entity as unknown as Record<string, unknown>;
  const snap: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'history' || k === 'revisionSnapshots') continue;
    snap[k] = v;
  }
  return snap;
}

function getEntityEffectiveDate(entity: AnyCompanyKnowledgeEntity): string | undefined {
  const rec = entity as unknown as Record<string, unknown>;
  return (
    parseComparableIsoDate(typeof rec.effectiveDate === 'string' ? rec.effectiveDate : undefined) ||
    parseComparableIsoDate(typeof rec.validFrom === 'string' ? rec.validFrom : undefined) ||
    parseComparableIsoDate(typeof rec.periodEnd === 'string' ? rec.periodEnd : undefined) ||
    parseComparableIsoDate(typeof rec.periodStart === 'string' ? rec.periodStart : undefined) ||
    parseComparableIsoDate(typeof rec.periodLabel === 'string' ? rec.periodLabel : undefined)
  );
}

function getEntityDisplayTitle(entity: AnyCompanyKnowledgeEntity): string {
  const rec = entity as unknown as Record<string, unknown>;
  if (typeof rec.title === 'string' && rec.title.trim()) return rec.title.trim();
  if (typeof rec.name === 'string' && rec.name.trim()) return rec.name.trim();
  if (typeof rec.metric === 'string' && rec.metric.trim()) return rec.metric.trim();
  if (entity.entityType === 'reporting_relationship') {
    return `Reporting Line (${entity.subordinatePositionId || entity.subordinateMemberId || '?'} -> ${entity.managerPositionId || entity.managerMemberId || '?'})`;
  }
  return entity.id;
}

const VALID_POSITION_LEVELS = new Set<PositionLevel>(['executive', 'director', 'head', 'manager', 'lead', 'staff']);
const VALID_RELATION_TYPES = new Set<ReportingRelationType>(['solid_line', 'dotted_line', 'functional', 'interim']);
const VALID_EMPLOYMENT_STATUSES = new Set<MemberEmploymentStatus>(['active', 'inactive', 'interim', 'on_leave']);
const VALID_ASSIGNMENT_TYPES = new Set<MemberAssignmentType>(['primary', 'secondary', 'interim', 'acting']);
const VALID_AUTHORITY_TYPES = new Set<AuthorityRuleType>([
  'operational',
  'creative_approval',
  'budget',
  'final_approval',
  'escalation',
  'decision',
]);
const VALID_POLICY_CATEGORIES = new Set<CompanyPolicyCategory>([
  'hr',
  'finance',
  'procurement',
  'creative',
  'governance',
  'operations',
  'compliance',
  'other',
]);

/** Conservative person matcher: exact employeeId (if both present), exact name, OR explicit alias match ONLY — never fuzzy. */
function memberMatchesConservatively(
  existing: OrganizationMember,
  incomingName: string,
  incomingEmployeeId?: string,
  incomingAliases?: string[],
): boolean {
  if (existing.employeeId && incomingEmployeeId && normKey(existing.employeeId) === normKey(incomingEmployeeId)) {
    return true;
  }
  const exNameKey = normKey(existing.name);
  const incNameKey = normKey(incomingName);
  if (!exNameKey || !incNameKey) return false;
  if (exNameKey === incNameKey) return true;
  const exAliasKeys = new Set((existing.aliases || []).map((a) => normKey(a)).filter(Boolean));
  const incAliasKeys = new Set((incomingAliases || []).map((a) => normKey(a)).filter(Boolean));
  return exAliasKeys.has(incNameKey) || incAliasKeys.has(exNameKey);
}

/**
 * Phase B1: Deterministic cycle guard for Department hierarchy.
 * Returns true if setting `deptId.parentDepartmentId = proposedParentId` would create
 * a self-parent or circular department chain among active company departments.
 */
export function wouldCreateDepartmentCycle(
  departments: readonly Department[],
  deptId: string,
  proposedParentId: string,
): boolean {
  if (!deptId || !proposedParentId) return false;
  if (deptId === proposedParentId) return true;
  const parentById = new Map<string, string | undefined>();
  for (const d of departments) {
    if (d.status === 'archived' || d.status === 'superseded') continue;
    parentById.set(d.id, d.parentDepartmentId);
  }
  let cur: string | undefined = proposedParentId;
  const visited = new Set<string>([deptId]);
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    cur = parentById.get(cur);
  }
  return false;
}

/**
 * Phase B1: Deterministic self-reporting and circular reporting chain guard.
 * Returns true if adding `subordinatePositionId -> managerPositionId` would create
 * self-reporting or a cycle among active company reporting relationships.
 */
export function wouldCreateReportingCycle(
  relationships: readonly ReportingRelationship[],
  subordinatePositionId: string,
  managerPositionId: string,
): boolean {
  if (!subordinatePositionId || !managerPositionId) return false;
  if (subordinatePositionId === managerPositionId) return true;
  const adj = new Map<string, Set<string>>();
  for (const r of relationships) {
    if (r.status === 'archived' || r.status === 'superseded') continue;
    if (!r.subordinatePositionId || !r.managerPositionId) continue;
    const set = adj.get(r.subordinatePositionId) || new Set<string>();
    set.add(r.managerPositionId);
    adj.set(r.subordinatePositionId, set);
  }
  // BFS/DFS from managerPositionId to see if subordinatePositionId is reachable
  const stack = [managerPositionId];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === subordinatePositionId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const nexts = adj.get(cur);
    if (nexts) {
      for (const n of nexts) stack.push(n);
    }
  }
  return false;
}

/** Conservative alias-aware position matcher (exact title OR explicit alias match ONLY — never fuzzy). */
function positionMatchesConservatively(existing: Position, incomingTitle: string, incomingAliases?: string[]): boolean {
  const exTitleKey = normKey(existing.title);
  const incTitleKey = normKey(incomingTitle);
  if (!exTitleKey || !incTitleKey) return false;
  if (exTitleKey === incTitleKey) return true;
  const exAliasKeys = new Set((existing.aliases || []).map((a) => normKey(a)).filter(Boolean));
  const incAliasKeys = new Set((incomingAliases || []).map((a) => normKey(a)).filter(Boolean));
  return exAliasKeys.has(incTitleKey) || incAliasKeys.has(exTitleKey);
}

/* ==================== DETERMINISTIC WORKFLOW CORE VALIDATION & MERGE ==================== */

const VALID_INFO_CLASSES = new Set<CompanyInformationClass>([
  'company_fact',
  'brand_info',
  'product_service',
  'customer_segment',
  'business_objective',
  'business_strategy',
  'business_metric',
  'historical_performance',
  'operational_info',
  'owner_approved_decision',
  'proposed_idea',
  'missing_information',
  'conflicting_information',
]);

function normKey(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactKey(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Extracts compact alias keys for brand names including parenthetical forms like "BM (BarakayaMockup)". */
function brandAliasKeys(name: string | undefined): string[] {
  const raw = String(name || '').trim();
  if (!raw) return [];
  const keys = new Set<string>();
  const full = compactKey(raw);
  if (full) keys.add(full);
  const parenMatch = raw.match(/^([^(]+)\(([^)]+)\)/);
  if (parenMatch) {
    const outer = compactKey(parenMatch[1]);
    const inner = compactKey(parenMatch[2]);
    if (outer.length >= 2) keys.add(outer);
    if (inner.length >= 2) keys.add(inner);
  }
  return Array.from(keys);
}

function brandsSemanticallyMatch(a: string | undefined, b: string | undefined): boolean {
  const ka = brandAliasKeys(a);
  const kb = new Set(brandAliasKeys(b));
  return ka.some((k) => kb.has(k));
}

function compatibleBrand(existingBrandId: string | undefined, incomingBrandId: string | undefined): boolean {
  if (!existingBrandId || !incomingBrandId) return true;
  return existingBrandId === incomingBrandId;
}

function singularCompactKey(s: string | undefined): string {
  return normKey(s)
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t))
    .join('');
}

function semanticTokens(s: string | undefined): Set<string> {
  return new Set(
    normKey(s)
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !/^(the|and|for|with|from|dan|untuk|yang|dari|atau|pada|ini|itu)$/.test(t))
      .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t)),
  );
}

function tokenJaccard(a: string | undefined, b: string | undefined): number {
  const ta = semanticTokens(a);
  const tb = semanticTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Phase D2.2: Preserves numeric SKU pack-size distinctions (e.g. "Filter 12" vs "Filter 20") during product deduplication. */
function hasCompatibleNumericTokens(a: string | undefined, b: string | undefined): boolean {
  const na = (String(a || '').match(/\d+/g) || []).join('|');
  const nb = (String(b || '').match(/\d+/g) || []).join('|');
  if (!na && !nb) return true;
  return na === nb;
}

// Phase D2.10 (P1): Generic finding/boilerplate tokens excluded when comparing substantive finding topics
// so distinct findings in the same section sharing a company name or "Konflik ..." prefix NEVER collide.
const FINDING_BOILERPLATE_TOKENS = new Set([
  'konflik', 'conflict', 'status', 'data', 'profil', 'profile', 'terkait', 'related',
  'temuan', 'finding', 'informasi', 'info', 'dokumen', 'document', 'catatan', 'note',
  'perusahaan', 'company', 'entitas', 'entity', 'internal', 'eksternal', 'external',
  'pt', 'cv', 'ud', 'fa', 'perum', 'yayasan', 'koperasi',
  'dan', 'yang', 'dari', 'pada', 'untuk', 'oleh', 'dengan', 'atau', 'ini', 'itu',
  'the', 'and', 'for', 'with', 'from', 'about', 'regarding',
]);

function extractSubstantiveTokens(
  text: string | undefined,
  companyStopTokens: Set<string>,
): Set<string> {
  const out = new Set<string>();
  for (const tok of semanticTokens(text)) {
    if (FINDING_BOILERPLATE_TOKENS.has(tok)) continue;
    if (companyStopTokens.has(tok)) continue;
    out.add(tok);
  }
  return out;
}

function setJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Phase D2.10 (P1): Substantive identity comparator for `documentFindings[]` deduplication.
 * - Never matches solely on `sourceLocation`/section or raw title Jaccard inflated by shared company names.
 * - Keeps distinct conflicts in the same section (e.g. GT-D1-004 head-office address vs GT-D1-005 headcount) strictly separate.
 * - Still deduplicates identical findings and minor wording variations of the same substantive fact.
 */
export function areDocumentFindingsSubstantivelySame(
  existing: Pick<
    CompanyDocumentFinding,
    | 'documentId'
    | 'title'
    | 'summary'
    | 'informationClass'
    | 'dataScope'
    | 'entityRole'
    | 'subjectCompanyKey'
    | 'subjectCompanyName'
    | 'contextCategory'
    | 'brandId'
  >,
  incoming: {
    documentId: string;
    title: string;
    summary: string;
    informationClass: CompanyInformationClass;
    dataScope: CompanyDataScope;
    entityRole: CompanyEntityRole;
    subjectCompanyKey?: string;
    subjectCompanyName?: string;
    contextCategory?: ExternalContextCategory;
    brandId?: string;
  },
  opts?: {
    primaryCompanyName?: string;
    primaryAliases?: readonly PrimaryCompanyAliasRecord[];
  },
): boolean {
  if (existing.informationClass !== incoming.informationClass) return false;
  if (resolveDataScope(existing) !== incoming.dataScope) return false;
  if (resolveEntityRole(existing) !== incoming.entityRole) return false;
  if ((existing.subjectCompanyKey || '') !== (incoming.subjectCompanyKey || '')) return false;
  if ((existing.contextCategory || '') !== (incoming.contextCategory || '')) return false;
  if (existing.brandId && incoming.brandId && existing.brandId !== incoming.brandId) return false;

  // Build company-name stopword set so shared company names never inflate topic similarity
  const companyStopTokens = new Set<string>();
  for (const name of [
    opts?.primaryCompanyName,
    existing.subjectCompanyName,
    incoming.subjectCompanyName,
    ...(opts?.primaryAliases || []).map((a) => a.alias),
  ]) {
    if (!name) continue;
    for (const t of semanticTokens(name)) companyStopTokens.add(t);
  }

  const exSummaryTokens = extractSubstantiveTokens(existing.summary, companyStopTokens);
  const inSummaryTokens = extractSubstantiveTokens(incoming.summary, companyStopTokens);
  const summarySim = setJaccard(exSummaryTokens, inSummaryTokens);

  // 1. Exact normalized title match: deduplicate unless both summaries are substantive and completely disjoint
  if (compactKey(existing.title) === compactKey(incoming.title)) {
    if (exSummaryTokens.size >= 3 && inSummaryTokens.size >= 3 && summarySim === 0) {
      return false;
    }
    return true;
  }

  // 2. Wording-variation match: require strong substantive topic overlap (excluding company/boilerplate tokens)
  //    AND substantive summary overlap so distinct topics (e.g. "Kantor Pusat" vs "Jumlah Karyawan") NEVER collide.
  const exTopicTokens = extractSubstantiveTokens(existing.title, companyStopTokens);
  const inTopicTokens = extractSubstantiveTokens(incoming.title, companyStopTokens);
  if (exTopicTokens.size === 0 || inTopicTokens.size === 0) return false;

  const topicSim = setJaccard(exTopicTokens, inTopicTokens);
  if (topicSim < 0.6) return false;

  if (exSummaryTokens.size > 0 && inSummaryTokens.size > 0) {
    return summarySim >= 0.25;
  }
  return existing.documentId === incoming.documentId;
}

function cleanStr(s: unknown, maxLen = 2000): string {
  return typeof s === 'string' ? s.trim().slice(0, maxLen) : '';
}

function cleanStrArr(arr: unknown): string[] | undefined {
  if (!Array.isArray(arr)) return undefined;
  const out = arr.map((x) => cleanStr(x, 300)).filter(Boolean);
  return out.length ? Array.from(new Set(out)) : undefined;
}

const VALID_EXTERNAL_CONTEXT_CATEGORIES = new Set<ExternalContextCategory>([
  'related_company_profile',
  'related_company_org',
  'related_company_sop',
  'related_company_policy',
  'inter_company_relationship',
  'external_ecosystem',
  'external_conflict',
  'other',
]);

const LEGAL_PREFIX_RE = /^(pt|cv|ud|fa|perum|yayasan|koperasi)\b\.?\s*/i;

/**
 * Phase D2.1: Deterministic, auditable Primary Company Alias activation.
 * - Computes a candidate initialism from primary company core words (>= 2 alphabetic words, length 2..6).
 * - NEVER auto-activates a derived initialism without explicit evidence.
 * - Activates an alias ONLY when:
 *   1. Explicitly configured (`configuredAliases` or parenthetical in `primaryCompanyName`) -> `sourceType: 'explicit_configuration'`
 *   2. Explicitly declared in `docText` paired directly with the primary company name (e.g. `PT Mantra Aji Logistik (MAL)`)
 *      -> `sourceType: 'document_declaration'`, `sourceDocumentId`, `verificationStatus: 'needs_review'` (NEVER auto-verified).
 */
export function derivePrimaryCompanyAliases(params: {
  primaryCompanyName?: string;
  docText?: string;
  sourceDocumentId?: string;
  configuredAliases?: string[];
  configuredAliasVerificationStatus?: CompanyVerificationStatus;
}): PrimaryCompanyAliasRecord[] {
  const rawPri = String(params.primaryCompanyName || '').trim();
  if (!rawPri) return [];

  const priParen = rawPri.match(/^([^(]+)\(([^)]+)\)/);
  const canonicalOuter = (priParen ? priParen[1] : rawPri).trim();
  const canonicalCore = canonicalOuter.replace(LEGAL_PREFIX_RE, '').trim();
  const coreWords = canonicalCore
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, ''))
    .filter((w) => w.length >= 2);
  const candidateInitialism =
    coreWords.length >= 2
      ? coreWords.map((w) => w[0].toUpperCase()).join('')
      : undefined;

  const out: PrimaryCompanyAliasRecord[] = [];
  const seen = new Set<string>();
  const addAlias = (rec: PrimaryCompanyAliasRecord) => {
    const key = normKey(rec.alias);
    if (!key || key.length < 2 || seen.has(key)) return;
    seen.add(key);
    out.push(rec);
  };

  // 1. Explicit parenthetical alias inside primaryCompanyName (explicit configuration)
  if (priParen) {
    const inner = priParen[2].trim();
    if (inner.length >= 2) {
      addAlias({
        alias: inner,
        canonicalEntity: canonicalOuter,
        sourceType: 'explicit_configuration',
        verificationStatus: params.configuredAliasVerificationStatus ?? 'needs_review',
      });
    }
  }

  // 2. Explicitly configured aliases
  for (const rawAlias of params.configuredAliases || []) {
    const cleaned = String(rawAlias || '').trim();
    if (cleaned.length >= 2 && !GENERIC_NON_ENTITY_ACRONYMS.has(cleaned.toUpperCase())) {
      addAlias({
        alias: cleaned,
        canonicalEntity: canonicalOuter,
        sourceType: 'explicit_configuration',
        verificationStatus: params.configuredAliasVerificationStatus ?? 'needs_review',
      });
    }
  }

  // 3. Document-declared alias paired directly with primary company name (e.g. "PT Mantra Aji Logistik (MAL)")
  if (params.docText && canonicalCore.length >= 4) {
    const escOuter = escapeRegExp(canonicalOuter);
    const escCore = escapeRegExp(canonicalCore);
    const declRe = new RegExp(
      `(?:${escOuter}|${escCore})\\s*\\(\\s*["']?([A-Za-z0-9]{2,8})["']?\\s*\\)`,
      'gi',
    );
    let m: RegExpExecArray | null;
    while ((m = declRe.exec(params.docText)) !== null) {
      const declared = m[1].trim();
      const upper = declared.toUpperCase();
      if (GENERIC_NON_ENTITY_ACRONYMS.has(upper)) continue;
      // Accept explicit document declaration (especially when matching candidateInitialism or explicit short alias)
      if (declared.length >= 2 && (!candidateInitialism || upper === candidateInitialism || declared === upper)) {
        addAlias({
          alias: declared,
          canonicalEntity: canonicalOuter,
          sourceType: 'document_declaration',
          sourceDocumentId: params.sourceDocumentId,
          verificationStatus: 'needs_review', // NEVER auto-verified from document declaration
        });
      }
    }
  }

  return out;
}

/**
 * Deterministic, NON-fuzzy check for whether a subject entity name matches the Primary Company.
 * - Never merges two legal entities with different legal prefixes (e.g. PT X vs CV X).
 * - Never uses fuzzy/Jaccard similarity across company names.
 * - Allows exact normalized match, optional omission of the same legal prefix when only one side includes it,
 *   or exact match to an ACTIVATED primary alias (from `derivePrimaryCompanyAliases` or parenthetical in `primaryCompanyName`).
 */
export function doesSubjectMatchPrimaryCompany(
  subjectName: string | undefined,
  primaryCompanyName: string | undefined,
  activeAliases?: readonly PrimaryCompanyAliasRecord[],
): boolean {
  const rawSub = String(subjectName || '').trim();
  const rawPri = String(primaryCompanyName || '').trim();
  if (!rawSub || !rawPri) return true;

  const subFull = normKey(rawSub);
  const priFull = normKey(rawPri);
  if (!subFull || !priFull) return true;
  if (subFull === priFull) return true;

  // Explicit parenthetical acronym/alias inside primaryCompanyName (e.g. "PT Mantra Aji Logistik (MAL)")
  const priParen = rawPri.match(/^([^(]+)\(([^)]+)\)/);
  const priOuterRaw = priParen ? priParen[1].trim() : rawPri;
  const priInnerNorm = priParen ? normKey(priParen[2]) : '';
  if (priInnerNorm && priInnerNorm.length >= 2 && subFull === priInnerNorm) return true;

  // Phase D2.1: Match against explicitly activated primary aliases ONLY (never unactivated derived initialisms)
  if (activeAliases && activeAliases.length > 0) {
    for (const a of activeAliases) {
      if (normKey(a.alias) === subFull) return true;
    }
  }

  const subParen = rawSub.match(/^([^(]+)\(([^)]+)\)/);
  const subOuterRaw = subParen ? subParen[1].trim() : rawSub;

  // If BOTH sides declare an explicit legal prefix (PT, CV, UD, etc.), they MUST match!
  const subPrefix = subOuterRaw.match(LEGAL_PREFIX_RE)?.[1]?.toLowerCase();
  const priPrefix = priOuterRaw.match(LEGAL_PREFIX_RE)?.[1]?.toLowerCase();
  if (subPrefix && priPrefix && subPrefix !== priPrefix) return false;

  const subCore = normKey(subOuterRaw.replace(LEGAL_PREFIX_RE, ''));
  const priCore = normKey(priOuterRaw.replace(LEGAL_PREFIX_RE, ''));
  if (subCore && priCore && subCore === priCore) return true;

  return false;
}

type ScopedPayloadItem = {
  entityRole?: CompanyEntityRole;
  dataScope?: CompanyDataScope;
  subjectCompanyKey?: string;
  subjectCompanyName?: string;
  interCompanyRelation?: string;
  entityIdentityStatus?: CompanyEntityIdentityStatus;
  tags?: string[];
  sourceLocation?: string;
  sourceExcerpt?: string;
};

const GENERIC_NON_ENTITY_ACRONYMS = new Set([
  'SOP', 'KPI', 'PIC', 'HRD', 'B2B', 'B2C', 'SKU', 'ROI', 'ROAS', 'CRM', 'ERP', 'POS',
  'IDR', 'USD', 'CEO', 'CFO', 'COO', 'CTO', 'CMO', 'PDF', 'DOC', 'DOCX', 'XLS', 'XLSX',
  'CSV', 'TXT', 'RACI', 'SWOT', 'CTA', 'UGC', 'KOL', 'SEO', 'SEM', 'SLA', 'NDA', 'MOU',
  'PKS', 'APD', 'HSE', 'ISO', 'BPOM', 'PPN', 'NPWP', 'UMKM', 'FMCG', 'HORECA', 'OOH',
  'DOOH', 'POSM', 'BTL', 'ATL', 'TTL', 'ORG', 'DEPT', 'DIV', 'MGR', 'DIR', 'FIN', 'OPS',
  'MKT', 'ADM', 'LOG', 'PRO', 'DEV', 'PRD', 'STR', 'POL', 'GOV', 'AUD', 'REV', 'VER',
  'TBD', 'N/A', 'FYI', 'ASAP', 'FAQ', 'API', 'URL', 'UI', 'UX', 'AI', 'LLM', 'RAG',
]);

const EXTERNAL_ROLE_DESCRIPTOR_RE =
  /\b(produsen(?:\s+rokok)?(?:\s+[A-Z0-9]{2,10})?|manufaktur|manufacturer|pabrik(?:\s+rokok)?|factory|holding\s+company|parent\s+company|perusahaan\s+terkait|entitas\s+terkait|mitra\s+produsen|pihak\s+produsen)\b/i;

const EXPLICIT_AMBIGUITY_RE =
  /\b(belum\s+jelas\s+(?:perusahaan|entitas)|tidak\s+disebutkan\s+(?:perusahaan|entitas)|entitas\s+belum\s+(?:jelas|disebutkan|dipastikan)|perusahaan\s+belum\s+(?:jelas|disebutkan|dipastikan)|ambiguous\s+(?:company|entity)|unclear\s+(?:company|entity)|unspecified\s+(?:company|entity)|entity\s+(?:unclear|ambiguous|unresolved)|perusahaan\s+mana)\b/i;

// Phase D2.1: Stop legal-entity capture before linebreaks, pipes, punctuation, or non-name role/connector words
const LEGAL_ENTITY_STOP_WORDS_RE =
  /^(Distributor|Produsen|Manufaktur|Adalah|Merupakan|Sebagai|Yang|Dan|Di|Ke|Dari|Untuk|Resmi|Official|Profile|Profil|Holding|Group)$/i;

const LEGAL_ENTITY_MENTION_RE =
  /\b(PT|CV|UD|FA|Perum|Yayasan|Koperasi)\.?(?:[ \t]+)([A-Z][A-Za-z0-9&.-]*(?:[ \t]+[A-Z][A-Za-z0-9&.-]*){0,5})(?:[ \t]*\(([A-Z]{2,6})\))?/g;

// Phase D2.6.1: Context-aware distinction between Indonesian residential "Perum" (Perumahan) and legal "Perum" (Perusahaan Umum)
const PERUM_ADDRESS_CONTEXT_RE =
  /\b(blok\s+[a-z0-9]+|kav(?:ling)?\.?\s*[a-z0-9]+|no\.?\s*\d+|rt\.?\s*\d+|rw\.?\s*\d+|jl\.?\s|jalan\s|gg\.?\s|gang\s|desa\s|kel(?:urahan)?\.?\s|kec(?:amatan)?\.?\s|kab(?:upaten)?\.?\s|alamat\b|kantor\s+pusat\b|beralamat\b|domisili\b|bantul\b|sleman\b|yogyakarta\b|magelang\b)\b/i;

const PERUM_RESIDENTIAL_ESTATE_RE =
  /^Perum\.?\s+(?:Taman|Graha|Griya|Puri|Pesona|Villa|Vila|Bumi|Bukit|Pondok|Permata|Mutiara|Citra|Grand|Green|Royal|Cluster|Residence|Asri|Indah|Permai|Regency|Park|Estate)\b/i;

const PERUM_KNOWN_LEGAL_ENTERPRISE_RE =
  /^Perum\.?\s+(?:Bulog|Peruri|Damri|Perhutani|Jasa\s+Tirta|PPD|Percetakan|LPPNPI|LKBN|PNRI|Perumnas|Pegadaian)\b/i;

/**
 * Phase D2.6.1: Determines whether a "Perum ..." match represents a residential housing estate address
 * (Perumahan) rather than a legal public enterprise (Perusahaan Umum).
 * - Applies ONLY to the `Perum` prefix.
 * - Combines residential naming and address-context signals (residential naming alone is contextual, not absolute proof).
 * - Preserves genuine legal entities (e.g. Perum Bulog, Perum Peruri, Perum Damri, Perum Perhutani).
 */
export function isResidentialPerumAddress(
  matchedPhrase: string,
  fullText: string,
  matchIndex?: number,
): boolean {
  const phrase = String(matchedPhrase || '').trim();
  if (!/^Perum\.?\s+/i.test(phrase)) return false;

  const text = String(fullText || '');
  const idx = typeof matchIndex === 'number' && matchIndex >= 0 ? matchIndex : text.indexOf(phrase);
  const localWindow =
    idx >= 0
      ? text.slice(Math.max(0, idx - 90), Math.min(text.length, idx + phrase.length + 110))
      : text;

  const hasAddressCue = PERUM_ADDRESS_CONTEXT_RE.test(localWindow);
  const hasResidentialName = PERUM_RESIDENTIAL_ESTATE_RE.test(phrase);
  const isKnownEnterprise = PERUM_KNOWN_LEGAL_ENTERPRISE_RE.test(phrase);

  // Genuine state-owned Perum enterprises remain legal entities unless explicitly inside a street/block residential address
  if (isKnownEnterprise) return false;

  // Strong street/block/number/address context paired with Perum -> residential estate address
  if (hasAddressCue && hasResidentialName) return true;
  if (hasAddressCue && /\b(blok\s+[a-z0-9]+|no\.?\s*\d+|rt\.?\s*\d+|rw\.?\s*\d+|kav(?:ling)?\.?\s*[a-z0-9]+)\b/i.test(localWindow)) {
    return true;
  }
  return false;
}

const ORG_ACRONYM_AFTER_RE =
  /\b(?:tim|divisi|departemen|karyawan|kreator|creator|internal|pabrik|unit|perusahaan|staff|sop|kebijakan|policy|workflow|prosedur|produksi|direktur|manajer)(?:\s+[A-Za-z&/-]+){0,2}\s+([A-Z]{3,5})\b/gi;

const ORG_ACRONYM_BEFORE_RE =
  /\b([A-Z]{3,5})\s+(?:internal|creator|kreator|sop|policy|kebijakan|department|departemen|team|tim|staff|karyawan|pabrik|factory|workflow|org)\b/gi;

// Phase D2.10 (P2): Strict, non-fuzzy detector for explicitly declared external business group / holding entities
// (e.g. "Surya Group Holding Company | Induk usaha" or "CEO Surya Group").
// Requires BOTH a proper-noun "<Name> Group ..." phrase AND explicit corporate group/holding context cues,
// while excluding generic non-entity group phrases ("Focus Group", "Working Group", etc.).
const EXTERNAL_GROUP_ENTITY_RE =
  /\b([A-Z][A-Za-z0-9&.-]*(?:[ \t]+[A-Z][A-Za-z0-9&.-]*){0,2}[ \t]+Group(?:[ \t]+Holding(?:[ \t]+Company)?)?)\b/g;

const EXTERNAL_GROUP_CONTEXT_CUE_RE =
  /\b(holding\s+company|induk\s+usaha|parent\s+company|grup\s+usaha|tahun\s+berdiri\s+grup|didirikan|ceo\s+|pemilik\s+|konglomerasi|perusahaan\s+induk)\b/i;

const GENERIC_NON_ENTITY_GROUP_RE =
  /^(?:Focus|Working|Target|User|Age|Control|Test|Discussion|Study|Advisory|Steering|Support|Customer|Client|Product|Brand|Sales|Marketing|Project|Team|Task|Peer|Sample|Treatment|Audience|Segment|Peer)\s+Group\b/i;

interface DocumentExternalEntityRegistry {
  primaryAcronym?: string;
  /** Phase D2.1: Auditable activated primary company aliases (configured or document-declared) */
  primaryAliases: PrimaryCompanyAliasRecord[];
  /** Non-primary full legal entity names explicitly seen in document/payload */
  externalLegalNames: string[];
  /** Non-primary 2+ word proper-name fragments derived from declared external legal entities (exact contiguous match, never fuzzy) */
  externalCoreFragments: string[];
  /** Explicitly declared non-primary parenthetical acronyms (e.g. GTB from "PT Gisara Tantra Berkarya (GTB)") */
  externalAcronyms: Set<string>;
  /** Phase D2.10: Explicitly declared non-primary holding/business group entities (e.g. "Surya Group Holding Company", "Surya Group") */
  externalGroupEntities: Array<{ name: string; isFullHolding: boolean }>;
}

function buildDocumentExternalEntityRegistry(
  primaryCompanyName: string | undefined,
  docText: string | undefined,
  rawPayload: GeminiExtractedCompanyPayload,
  opts?: { sourceDocumentId?: string; configuredAliases?: string[] },
): DocumentExternalEntityRegistry {
  const primaryAliases = derivePrimaryCompanyAliases({
    primaryCompanyName,
    docText,
    sourceDocumentId: opts?.sourceDocumentId,
    configuredAliases: opts?.configuredAliases,
  });
  const primaryAcronym = primaryAliases[0]?.alias.toUpperCase();
  const primaryAliasUpperSet = new Set(primaryAliases.map((a) => a.alias.toUpperCase()));
  const externalLegalNames = new Set<string>();
  const externalCoreFragments = new Set<string>();
  const externalAcronyms = new Set<string>();
  const externalGroupMap = new Map<string, { name: string; isFullHolding: boolean }>();

  if (!primaryCompanyName?.trim()) {
    return {
      primaryAcronym,
      primaryAliases,
      externalLegalNames: [],
      externalCoreFragments: [],
      externalAcronyms,
      externalGroupEntities: [],
    };
  }

  const priOuterCoreNorm = normKey(primaryCompanyName.replace(/\([^)]*\)/g, '').replace(LEGAL_PREFIX_RE, ''));

  const scanText = (text?: string) => {
    if (!text) return;
    LEGAL_ENTITY_MENTION_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LEGAL_ENTITY_MENTION_RE.exec(text)) !== null) {
      const prefix = m[1];
      const rawCoreWords = m[2].trim().replace(/[.,;:]+$/, '').split(/[ \t]+/);
      const trimmedWords: string[] = [];
      for (const w of rawCoreWords) {
        if (trimmedWords.length >= 2 && LEGAL_ENTITY_STOP_WORDS_RE.test(w)) break;
        trimmedWords.push(w);
      }
      const core = trimmedWords.join(' ').trim();
      const full = `${prefix} ${core}`.trim();
      if (prefix.toLowerCase() === 'perum' && isResidentialPerumAddress(full, text, m.index)) {
        continue;
      }
      const parenAcronym = m[3]?.toUpperCase();
      if (!doesSubjectMatchPrimaryCompany(full, primaryCompanyName, primaryAliases)) {
        externalLegalNames.add(full);
        if (parenAcronym && !primaryAliasUpperSet.has(parenAcronym) && !GENERIC_NON_ENTITY_ACRONYMS.has(parenAcronym)) {
          externalAcronyms.add(parenAcronym);
        }
        const words = core.split(/\s+/).filter((w) => w.length >= 3);
        const maybeAddFrag = (frag: string) => {
          const fn = normKey(frag);
          // Phase D2.1: NEVER allow primary company's own core words to pollute externalCoreFragments!
          if (!fn || (priOuterCoreNorm && priOuterCoreNorm.includes(fn))) return;
          externalCoreFragments.add(frag);
        };
        if (words.length >= 2) {
          maybeAddFrag(`${words[0]} ${words[1]}`);
          if (words.length >= 3) maybeAddFrag(words.join(' '));
        }
      }
    }

    // Phase D2.10: Scan for explicitly declared external business group / holding entities (strict context-gated, never fuzzy)
    EXTERNAL_GROUP_ENTITY_RE.lastIndex = 0;
    let gm: RegExpExecArray | null;
    while ((gm = EXTERNAL_GROUP_ENTITY_RE.exec(text)) !== null) {
      const grpFull = gm[1].trim().replace(/[.,;:]+$/, '');
      if (GENERIC_NON_ENTITY_GROUP_RE.test(grpFull)) continue;
      if (doesSubjectMatchPrimaryCompany(grpFull, primaryCompanyName, primaryAliases)) continue;
      const grpNorm = normKey(grpFull);
      if (!grpNorm || (priOuterCoreNorm && priOuterCoreNorm.includes(grpNorm))) continue;
      const localWin = text.slice(Math.max(0, gm.index - 80), Math.min(text.length, gm.index + grpFull.length + 120));
      const isFullHolding = /\bHolding(?:\s+Company)?$/i.test(grpFull);
      if (!isFullHolding && !EXTERNAL_GROUP_CONTEXT_CUE_RE.test(localWin)) continue;
      externalGroupMap.set(grpNorm, { name: grpFull, isFullHolding });
      if (isFullHolding) {
        const baseGroup = grpFull.replace(/\s+Holding(?:\s+Company)?$/i, '').trim();
        const baseNorm = normKey(baseGroup);
        if (baseGroup && baseNorm && !GENERIC_NON_ENTITY_GROUP_RE.test(baseGroup) && !externalGroupMap.has(baseNorm)) {
          externalGroupMap.set(baseNorm, { name: baseGroup, isFullHolding: false });
        }
      }
    }
  };

  scanText(docText);
  if (rawPayload.companyProfile) {
    scanText(rawPayload.companyProfile.name);
    scanText(rawPayload.companyProfile.description);
    scanText(rawPayload.companyProfile.sourceExcerpt);
  }
  for (const fn of rawPayload.findings || []) {
    scanText(fn.subjectCompanyName);
    scanText(fn.title);
    scanText(fn.summary);
    scanText(fn.sourceExcerpt);
  }

  // Sort external group entities longest-first so "Surya Group Holding Company" matches before "Surya Group"
  const externalGroupEntities = Array.from(externalGroupMap.values()).sort((a, b) => b.name.length - a.name.length);

  return {
    primaryAcronym,
    primaryAliases,
    externalLegalNames: Array.from(externalLegalNames),
    externalCoreFragments: Array.from(externalCoreFragments),
    externalAcronyms,
    externalGroupEntities,
  };
}

interface EntityScopeClassification {
  isExternalOrAmbiguous: boolean;
  identityStatus?: CompanyEntityIdentityStatus;
  detectedSubjectName?: string;
  isContradictory?: boolean;
  reason?: string;
  tags: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textExplicitlyMentionsPrimary(
  text: string,
  primaryCompanyName: string | undefined,
  primaryAliases: readonly PrimaryCompanyAliasRecord[],
): boolean {
  if (!text || !primaryCompanyName) return false;
  const priOuter = primaryCompanyName.replace(/\([^)]*\)/g, '').trim();
  const priCore = priOuter.replace(LEGAL_PREFIX_RE, '').trim();
  const lower = text.toLowerCase();
  if (priOuter && lower.includes(priOuter.toLowerCase())) return true;
  if (priCore.length >= 4 && lower.includes(priCore.toLowerCase())) return true;
  for (const a of primaryAliases) {
    if (a.alias && new RegExp(`\\b${escapeRegExp(a.alias)}\\b`).test(text)) return true;
  }
  return false;
}

const STATUTORY_REGULATION_CODE_RE =
  /\b(PP|KMK|PMK|UU|Perpres|Permen|Permenkes|Permendag|POJK|PBI|Perda)\s*(?:No\.?\s*)?(?:HK\.|[0-9]{1,4})[A-Z0-9./-]*\b/i;

const APPLICABILITY_EVIDENCE_RE =
  /\b(distributor|pengedar|tim\s+kreatif|perusahaan\s+ini|berlaku\s+(?:bagi|untuk)|perlu\s+memperhatikan|wajib\s+dipatuhi|applies\s+to)\b/i;

const INTERNAL_POLICY_ADOPTION_RE =
  /\b(kebijakan\s+internal|peraturan\s+perusahaan|ditetapkan\s+oleh\s+(?:direksi|manajemen|perusahaan)|internal\s+company\s+policy|adopted\s+by\s+(?:the\s+)?company|berlaku\s+internal)\b/i;

export type RegulatoryClassificationTier =
  | 'regulatory_reference'
  | 'compliance_candidate'
  | 'internal_company_policy';

/**
 * Phase D2.10 (P2): Three-tier conceptual separation for regulatory vs company policies:
 * 1. `regulatory_reference`: statutory code mentioned without explicit primary-activity relevance or internal adoption.
 * 2. `compliance_candidate`: statutory code with explicit relevance to primary activity (requires legal review; NOT adopted internal policy).
 * 3. `internal_company_policy`: genuine internal company policy (non-statutory OR explicit internal adoption evidence).
 */
export function classifyRegulatoryNature(policy: {
  title?: string;
  policyCode?: string;
  category?: CompanyPolicyCategory;
  scope?: string;
  description?: string;
  policyStatements?: string[];
  enforcementNotes?: string;
  sourceExcerpt?: string;
}): {
  tier: RegulatoryClassificationTier;
  isStatutory: boolean;
  hasExplicitApplicabilityEvidence: boolean;
  hasInternalAdoptionEvidence: boolean;
} {
  const codeOrTitle = `${policy.policyCode || ''} ${policy.title || ''}`.trim();
  const hasStatCode = STATUTORY_REGULATION_CODE_RE.test(codeOrTitle);
  const fullText = [
    policy.title,
    policy.scope,
    policy.description,
    policy.enforcementNotes,
    policy.sourceExcerpt,
    ...(policy.policyStatements || []),
  ]
    .filter(Boolean)
    .join(' ');
  const hasInternalAdoptionEvidence = INTERNAL_POLICY_ADOPTION_RE.test(fullText);
  const isComplianceLike =
    policy.category === 'compliance' ||
    /\b(regulasi|regulation|statutory|kepatuhan|compliance|larangan\s+iklan|pengawasan\s+iklan|cukai)\b/i.test(
      `${policy.title || ''} ${policy.scope || ''} ${policy.description || ''}`,
    );

  if (!hasStatCode || !isComplianceLike) {
    return {
      tier: 'internal_company_policy',
      isStatutory: false,
      hasExplicitApplicabilityEvidence: false,
      hasInternalAdoptionEvidence,
    };
  }

  const hasExplicitApplicabilityEvidence = APPLICABILITY_EVIDENCE_RE.test(fullText);
  if (hasInternalAdoptionEvidence) {
    return {
      tier: 'internal_company_policy',
      isStatutory: true,
      hasExplicitApplicabilityEvidence,
      hasInternalAdoptionEvidence: true,
    };
  }

  return {
    tier: hasExplicitApplicabilityEvidence ? 'compliance_candidate' : 'regulatory_reference',
    isStatutory: true,
    hasExplicitApplicabilityEvidence,
    hasInternalAdoptionEvidence: false,
  };
}

/**
 * Phase D2.6.2 / D2.10: Determines whether an extracted policy item is a statutory/government regulation candidate
 * (e.g. PP 28/2024, KMK HK.01.07/MENKES/963/2026) rather than a foreign company's internal policy.
 * - Never auto-verifies or fabricates applicability.
 * - Steps 1–5 (explicit related/external flags, foreign subject, foreign legal entity, foreign acronym)
 *   ALWAYS run before this check, so foreign-scoped regulations are still rerouted to external_context.
 */
export function isStatutoryCompliancePolicyCandidate(policy: {
  title?: string;
  policyCode?: string;
  category?: CompanyPolicyCategory;
  scope?: string;
  description?: string;
  policyStatements?: string[];
  enforcementNotes?: string;
  sourceExcerpt?: string;
}): { isStatutory: boolean; hasExplicitApplicabilityEvidence: boolean; tier: RegulatoryClassificationTier } {
  const res = classifyRegulatoryNature(policy);
  return {
    isStatutory: res.isStatutory,
    hasExplicitApplicabilityEvidence: res.hasExplicitApplicabilityEvidence,
    tier: res.tier,
  };
}

function classifyExtractedItemEntityScope(
  item: ScopedPayloadItem | undefined,
  itemText: string,
  primaryCompanyName: string | undefined,
  registry: DocumentExternalEntityRegistry,
  fallbackSubjectName?: string,
  opts?: { isStatutoryCompliancePolicy?: boolean },
): EntityScopeClassification {
  if (!item) return { isExternalOrAmbiguous: false, tags: [] };

  const subject = cleanStr(item.subjectCompanyName, 200) || cleanStr(fallbackSubjectName, 200);
  const subjectMatchesPrimary = subject && primaryCompanyName
    ? doesSubjectMatchPrimaryCompany(subject, primaryCompanyName, registry.primaryAliases)
    : false;
  const hasExplicitPrimaryText = textExplicitlyMentionsPrimary(itemText, primaryCompanyName, registry.primaryAliases);

  // 1. Contradictory explicit metadata (e.g. primary + external_context, related + internal, or primary + foreign subject)
  const roleScopeMismatch =
    (item.entityRole === 'primary' && item.dataScope === 'external_context') ||
    (item.entityRole === 'related' && item.dataScope === 'internal');
  const roleSubjectMismatch =
    Boolean(primaryCompanyName && subject) &&
    ((item.entityRole === 'primary' && !subjectMatchesPrimary) ||
      (item.entityRole === 'related' && subjectMatchesPrimary));

  if (roleScopeMismatch || roleSubjectMismatch) {
    return {
      isExternalOrAmbiguous: true,
      identityStatus: 'contradictory_metadata',
      detectedSubjectName: !subjectMatchesPrimary && subject ? subject : undefined,
      isContradictory: true,
      reason: 'Contradictory entityRole / dataScope / subjectCompanyName metadata.',
      tags: ['contradictory_entity_metadata', 'entity_identity_ambiguous'],
    };
  }

  // 2. Explicit foreign subjectCompanyName (when primaryCompanyName is anchored)
  if (subject && primaryCompanyName && !subjectMatchesPrimary) {
    const isShortAcronym = /^[A-Z0-9]{2,6}$/.test(subject) || /^(?:PT|CV|UD|FA)\.?\s+[A-Z0-9]{2,5}$/.test(subject);
    const isRoleDesc = EXTERNAL_ROLE_DESCRIPTOR_RE.test(subject);
    const isFullLegal = LEGAL_PREFIX_RE.test(subject) && !isShortAcronym;
    const status: CompanyEntityIdentityStatus = isFullLegal
      ? 'identified_external'
      : isShortAcronym || isRoleDesc
        ? 'unresolved_entity'
        : 'ambiguous_entity';
    return {
      isExternalOrAmbiguous: true,
      identityStatus: status,
      detectedSubjectName: subject,
      reason: `Subject "${subject}" does not match primary company "${primaryCompanyName}".`,
      tags: status === 'identified_external' ? [] : ['entity_identity_unresolved'],
    };
  }

  // 3. Explicit related/external_context flags (even if primaryCompanyName is omitted)
  if (item.entityRole === 'related' || item.dataScope === 'external_context') {
    const isShortAcronym = Boolean(subject) && (/^[A-Z0-9]{2,6}$/.test(subject) || /^(?:PT|CV|UD|FA)\.?\s+[A-Z0-9]{2,5}$/.test(subject));
    const isRoleDesc = Boolean(subject) && EXTERNAL_ROLE_DESCRIPTOR_RE.test(subject);
    const status: CompanyEntityIdentityStatus = !subject
      ? 'unresolved_entity'
      : isShortAcronym || isRoleDesc
        ? 'unresolved_entity'
        : 'identified_external';
    return {
      isExternalOrAmbiguous: true,
      identityStatus: status,
      detectedSubjectName: subject || undefined,
      tags: status === 'identified_external' ? [] : ['entity_identity_unresolved'],
    };
  }

  // Below checks only activate when a Primary Company anchor is established
  if (!primaryCompanyName?.trim()) {
    return { isExternalOrAmbiguous: false, tags: [] };
  }

  // 4. Scan itemText for explicit foreign legal entity mentions (e.g. "PT Gisara Tantra Berkarya", "PT GTB")
  LEGAL_ENTITY_MENTION_RE.lastIndex = 0;
  let legalMatch: RegExpExecArray | null;
  while ((legalMatch = LEGAL_ENTITY_MENTION_RE.exec(itemText)) !== null) {
    const rawCoreWords = legalMatch[2].trim().replace(/[.,;:]+$/, '').split(/[ \t]+/);
    const trimmedWords: string[] = [];
    for (const w of rawCoreWords) {
      if (trimmedWords.length >= 2 && LEGAL_ENTITY_STOP_WORDS_RE.test(w)) break;
      trimmedWords.push(w);
    }
    const full = `${legalMatch[1]} ${trimmedWords.join(' ').trim()}`.trim();
    if (legalMatch[1].toLowerCase() === 'perum' && isResidentialPerumAddress(full, itemText, legalMatch.index)) {
      continue;
    }
    if (!doesSubjectMatchPrimaryCompany(full, primaryCompanyName, registry.primaryAliases)) {
      const isAcronymLegal = /^(?:PT|CV|UD|FA)\.?\s+[A-Z0-9]{2,5}$/.test(full);
      const isConfusedWithPrimary = Boolean(subject && subjectMatchesPrimary);
      const status: CompanyEntityIdentityStatus = isConfusedWithPrimary
        ? 'contradictory_metadata'
        : isAcronymLegal
          ? 'unresolved_entity'
          : 'identified_external';
      return {
        isExternalOrAmbiguous: true,
        identityStatus: status,
        detectedSubjectName: full,
        isContradictory: isConfusedWithPrimary,
        reason: isConfusedWithPrimary
          ? `Item labeled as primary company but source text references external legal entity "${full}".`
          : `Source text references non-primary legal entity "${full}".`,
        tags: isConfusedWithPrimary
          ? ['contradictory_entity_metadata', 'entity_identity_ambiguous']
          : isAcronymLegal
            ? ['entity_identity_unresolved']
            : [],
      };
    }
  }

  // 5. Check document-declared external acronyms (e.g. "GTB") or multi-word core fragments (e.g. "Gisara Tantra")
  for (const acr of registry.externalAcronyms) {
    if (new RegExp(`\\b${escapeRegExp(acr)}\\b`).test(itemText)) {
      const isConfused = Boolean(subject && subjectMatchesPrimary);
      return {
        isExternalOrAmbiguous: true,
        identityStatus: isConfused ? 'contradictory_metadata' : 'unresolved_entity',
        detectedSubjectName: acr,
        isContradictory: isConfused,
        reason: `Source text references non-primary acronym "${acr}".`,
        tags: isConfused
          ? ['contradictory_entity_metadata', 'entity_identity_unresolved']
          : ['entity_identity_unresolved'],
      };
    }
  }
  for (const frag of registry.externalCoreFragments) {
    if (new RegExp(`\\b${escapeRegExp(frag)}\\b`, 'i').test(itemText)) {
      const isConfused = Boolean(subject && subjectMatchesPrimary);
      return {
        isExternalOrAmbiguous: true,
        identityStatus: isConfused ? 'contradictory_metadata' : 'ambiguous_entity',
        detectedSubjectName: frag,
        isContradictory: isConfused,
        reason: `Source text references partial non-primary entity name "${frag}".`,
        tags: isConfused
          ? ['contradictory_entity_metadata', 'entity_identity_ambiguous']
          : ['entity_identity_ambiguous'],
      };
    }
  }

  // 5b. Phase D2.10 (P2): Explicitly declared external business group / holding entities (e.g. "Surya Group Holding Company", "Surya Group")
  // Never fuzzy-matched; requires explicit group/holding declaration in the document and absence of primary-company attribution.
  if (!hasExplicitPrimaryText) {
    for (const grp of registry.externalGroupEntities) {
      if (new RegExp(`\\b${escapeRegExp(grp.name)}\\b`, 'i').test(itemText)) {
        const isConfused = Boolean(subject && subjectMatchesPrimary);
        const status: CompanyEntityIdentityStatus = isConfused
          ? 'contradictory_metadata'
          : grp.isFullHolding
            ? 'identified_external'
            : 'unresolved_entity';
        return {
          isExternalOrAmbiguous: true,
          identityStatus: status,
          detectedSubjectName: grp.name,
          isContradictory: isConfused,
          reason: isConfused
            ? `Item labeled as primary company but source text references external business group "${grp.name}".`
            : `Source text references explicitly declared external business group "${grp.name}" distinct from primary company.`,
          tags: isConfused
            ? ['contradictory_entity_metadata', 'entity_identity_unresolved']
            : grp.isFullHolding
              ? []
              : ['entity_identity_unresolved'],
        };
      }
    }
  }

  // 6. Check explicit ambiguity phrases (e.g. "belum jelas perusahaan mana", "ambiguous entity")
  if (EXPLICIT_AMBIGUITY_RE.test(itemText)) {
    return {
      isExternalOrAmbiguous: true,
      identityStatus: 'ambiguous_entity',
      reason: 'Source text explicitly indicates uncertain or ambiguous company identity.',
      tags: ['entity_identity_ambiguous'],
    };
  }

  // 7. Check external business-role descriptors (e.g. "Produsen HS", "Produsen rokok HS", "pabrik", "holding company")
  // Phase D2.6.2: National statutory compliance regulations (e.g. PP 28/2024 mentioning "produsen, importir, dan pengedar")
  // that already passed Steps 1–5 (zero foreign entity/scope markers) must NOT be rerouted solely for generic statutory terms.
  const roleDescMatch = itemText.match(EXTERNAL_ROLE_DESCRIPTOR_RE);
  if (roleDescMatch && !hasExplicitPrimaryText && !opts?.isStatutoryCompliancePolicy) {
    const isConfused = Boolean(subject && subjectMatchesPrimary);
    return {
      isExternalOrAmbiguous: true,
      identityStatus: isConfused ? 'contradictory_metadata' : 'unresolved_entity',
      detectedSubjectName: roleDescMatch[0].trim(),
      isContradictory: isConfused,
      reason: `Item attributed to external business role "${roleDescMatch[0].trim()}" without confirmed primary company ownership.`,
      tags: isConfused
        ? ['contradictory_entity_metadata', 'entity_identity_unresolved']
        : ['entity_identity_unresolved'],
    };
  }

  // 8. Standalone unknown uppercase acronym in org-attribution context (e.g. "Internal Creator GTB", "Tim GTB", "GTB SOP")
  if (!hasExplicitPrimaryText) {
    for (const re of [ORG_ACRONYM_AFTER_RE, ORG_ACRONYM_BEFORE_RE]) {
      re.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = re.exec(itemText)) !== null) {
        const cand = am[1];
        // Require uppercase in original text (avoid lowercase Indonesian words matched by /i)
        if (cand !== cand.toUpperCase()) continue;
        if (registry.primaryAliases.some((a) => a.alias.toUpperCase() === cand)) continue;
        if (GENERIC_NON_ENTITY_ACRONYMS.has(cand)) continue;
        const isConfused = Boolean(subject && subjectMatchesPrimary);
        return {
          isExternalOrAmbiguous: true,
          identityStatus: isConfused ? 'contradictory_metadata' : 'unresolved_entity',
          detectedSubjectName: cand,
          isContradictory: isConfused,
          reason: `Unresolved organization acronym "${cand}" in source text; legal identity cannot be fabricated.`,
          tags: isConfused
            ? ['contradictory_entity_metadata', 'entity_identity_unresolved']
            : ['entity_identity_unresolved'],
        };
      }
    }
  }

  return { isExternalOrAmbiguous: false, tags: [] };
}

/**
 * Phase D1.1 + D1.2 Deterministic Defense-in-Depth Guard:
 * Partitions any related-company, external-context, unresolved-acronym, ambiguous, or contradictory-metadata
 * entities out of the primary company's internal structural arrays (`companyProfile`, `departments`, `positions`,
 * `reportingRelationships`, `members`, `memberAssignments`, `authorityRules`, `sops`, `policies`, `approvalWorkflows`)
 * and deterministically reroutes them into `findings[]` with structured external-context metadata.
 * Pure & non-mutating on `rawPayload`.
 */
export function partitionExternalEntitiesFromPayload(
  rawPayload: GeminiExtractedCompanyPayload,
  primaryCompanyName?: string,
  docText?: string,
  opts?: { sourceDocumentId?: string; primaryCompanyAliases?: string[] },
): {
  sanitizedPayload: GeminiExtractedCompanyPayload;
  reroutedCount: number;
  warnings: string[];
  activatedPrimaryAliases: PrimaryCompanyAliasRecord[];
} {
  const warnings: string[] = [];
  let reroutedCount = 0;
  const reroutedFindings: NonNullable<GeminiExtractedCompanyPayload['findings']> = [];
  const registry = buildDocumentExternalEntityRegistry(primaryCompanyName, docText, rawPayload, {
    sourceDocumentId: opts?.sourceDocumentId,
    configuredAliases: opts?.primaryCompanyAliases,
  });

  const pushExternalFinding = (params: {
    title: string;
    summary: string;
    contextCategory: ExternalContextCategory;
    item: ScopedPayloadItem;
    classification: EntityScopeClassification;
    fallbackSubjectName?: string;
    informationClass?: CompanyInformationClass;
  }) => {
    const cls = params.classification;
    const rawSubj = cls.detectedSubjectName || cleanStr(params.item.subjectCompanyName, 160) || cleanStr(params.fallbackSubjectName, 160) || undefined;
    // Never keep primaryCompanyName as subjectCompanyName on a contradictory/ambiguous external finding
    const subjectName =
      rawSubj && primaryCompanyName && doesSubjectMatchPrimaryCompany(rawSubj, primaryCompanyName, registry.primaryAliases)
        ? undefined
        : rawSubj;
    const subjectKey =
      cleanStr(params.item.subjectCompanyKey, 160) ||
      (subjectName ? normalizeSubjectCompanyKey(subjectName, 'related') : undefined);
    const infoClass: CompanyInformationClass = cls.isContradictory
      ? 'conflicting_information'
      : params.informationClass || 'operational_info';
    const category: ExternalContextCategory = cls.isContradictory
      ? 'external_conflict'
      : cls.identityStatus === 'ambiguous_entity' || cls.identityStatus === 'unresolved_entity'
        ? 'other'
        : params.contextCategory;
    const noteSuffix = cls.reason ? ` [Identity Guard: ${cls.reason}]` : '';
    reroutedCount += 1;
    reroutedFindings.push({
      title: params.title,
      summary: `${params.summary}${noteSuffix}`,
      informationClass: infoClass,
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: subjectName,
      subjectCompanyKey: subjectKey,
      contextCategory: category,
      interCompanyRelation: cleanStr(params.item.interCompanyRelation, 120) || undefined,
      entityIdentityStatus: cls.identityStatus,
      tags: Array.from(new Set([...(params.item.tags || []), ...cls.tags])),
      sourceLocation: params.item.sourceLocation,
      sourceExcerpt: params.item.sourceExcerpt,
    });
  };

  let companyProfile = rawPayload.companyProfile;
  if (companyProfile) {
    const cpText = [companyProfile.name, companyProfile.legalName, companyProfile.description, companyProfile.sourceLocation, companyProfile.sourceExcerpt].filter(Boolean).join(' | ');
    const cls = classifyExtractedItemEntityScope(companyProfile, cpText, primaryCompanyName, registry, companyProfile.name);
    if (cls.isExternalOrAmbiguous) {
      const cp = companyProfile;
      const subjectLabel = cls.detectedSubjectName || cleanStr(cp.subjectCompanyName, 160) || cleanStr(cp.name, 160);
      pushExternalFinding({
        title: `Related Company Profile: ${subjectLabel}`,
        summary: [cp.description, cp.industry && `Industry: ${cp.industry}`, cp.businessModel && `Business Model: ${cp.businessModel}`, cp.headquarters && `HQ: ${cp.headquarters}`]
          .filter(Boolean)
          .join(' | ') || `Related company profile recorded for ${subjectLabel}.`,
        contextCategory: 'related_company_profile',
        item: cp,
        classification: cls,
        fallbackSubjectName: subjectLabel,
        informationClass: 'company_fact',
      });
      companyProfile = undefined;
    }
  }

  const filterList = <T extends ScopedPayloadItem>(
    list: T[] | undefined,
    contextCategory: ExternalContextCategory,
    describe: (x: T) => { title: string; summary: string; inspectText?: string; isStatutoryCompliancePolicy?: boolean; onKeep?: (x: T) => T },
  ): T[] | undefined => {
    if (!Array.isArray(list) || list.length === 0) return list;
    const kept: T[] = [];
    for (const item of list) {
      const desc = describe(item);
      const itemText = [desc.title, desc.summary, desc.inspectText, item.sourceLocation, item.sourceExcerpt]
        .filter(Boolean)
        .join(' | ');
      const cls = classifyExtractedItemEntityScope(item, itemText, primaryCompanyName, registry, undefined, {
        isStatutoryCompliancePolicy: desc.isStatutoryCompliancePolicy,
      });
      if (cls.isExternalOrAmbiguous) {
        pushExternalFinding({
          title: desc.title,
          summary: desc.summary,
          contextCategory,
          item,
          classification: cls,
        });
      } else {
        kept.push(desc.onKeep ? desc.onKeep(item) : item);
      }
    }
    return kept;
  };

  const departments = filterList(rawPayload.departments, 'related_company_org', (d) => ({
    title: `Related Department: ${cleanStr(d.name, 120)}`,
    summary: [d.description, d.responsibilities?.length ? `Responsibilities: ${d.responsibilities.join('; ')}` : '']
      .filter(Boolean)
      .join(' | ') || `External department "${d.name}".`,
  }));

  const positions = filterList(rawPayload.positions, 'related_company_org', (p) => ({
    title: `Related Position: ${cleanStr(p.title, 120)}`,
    summary: [p.departmentName && `Department: ${p.departmentName}`, p.description, p.responsibilities?.length ? `Responsibilities: ${p.responsibilities.join('; ')}` : '']
      .filter(Boolean)
      .join(' | ') || `External position "${p.title}".`,
  }));

  const reportingRelationships = filterList(rawPayload.reportingRelationships, 'related_company_org', (r) => ({
    title: `Related Reporting Line: ${cleanStr(r.subordinatePositionTitle, 80)} -> ${cleanStr(r.managerPositionTitle, 80)}`,
    summary: [r.relationType && `Relation: ${r.relationType}`, r.description].filter(Boolean).join(' | ') || `External reporting line.`,
  }));

  const members = filterList(rawPayload.members, 'related_company_org', (m) => ({
    title: `Related Person: ${cleanStr(m.name, 120)}`,
    summary: [m.role && `Role: ${m.role}`, m.positionTitle && `Position: ${m.positionTitle}`, m.departmentName && `Department: ${m.departmentName}`, m.description]
      .filter(Boolean)
      .join(' | ') || `External personnel "${m.name}".`,
  }));

  const memberAssignments = filterList(rawPayload.memberAssignments, 'related_company_org', (a) => ({
    title: `Related Assignment: ${cleanStr(a.memberName, 80)} -> ${cleanStr(a.positionTitle, 80)}`,
    summary: [a.departmentName && `Department: ${a.departmentName}`, a.description].filter(Boolean).join(' | ') || `External member assignment.`,
  }));

  const authorityRules = filterList(rawPayload.authorityRules, 'related_company_org', (ar) => ({
    title: `Related Authority: ${cleanStr(ar.title, 120)}`,
    summary: [ar.authorityType && `Type: ${ar.authorityType}`, ar.scope && `Scope: ${ar.scope}`, ar.description]
      .filter(Boolean)
      .join(' | ') || `External authority rule "${ar.title}".`,
  }));

  const sops = filterList(rawPayload.sops, 'related_company_sop', (s) => ({
    title: `Related SOP: ${cleanStr(s.sopCode ? `${s.sopCode} — ${s.title}` : s.title, 140)}`,
    summary: [s.purpose, s.scope, s.description].filter(Boolean).join(' | ') || `External SOP "${s.title}".`,
  }));

  const policies = filterList(rawPayload.policies, 'related_company_policy', (p) => {
    const stat = isStatutoryCompliancePolicyCandidate(p);
    return {
      title: `Related Policy: ${cleanStr(p.policyCode ? `${p.policyCode} — ${p.title}` : p.title, 140)}`,
      summary: [p.scope, p.description, p.policyStatements?.join('; ')].filter(Boolean).join(' | ') || `External policy "${p.title}".`,
      isStatutoryCompliancePolicy: stat.isStatutory,
      onKeep: stat.isStatutory
        ? (keptPol) => {
            const existingNotes = cleanStr(keptPol.enforcementNotes, 600);
            const legalNote =
              stat.tier === 'compliance_candidate'
                ? 'Statutory compliance candidate (NOT confirmed as adopted internal company policy) — applicability and compliance obligations require legal review (needs_review).'
                : stat.tier === 'regulatory_reference'
                  ? 'Regulatory reference only (NOT an adopted internal company policy) — applicability to primary company is UNCONFIRMED in source text; requires legal review before treating as applicable internal policy (needs_review).'
                  : 'Statutory-backed internal company policy candidate — requires human verification (needs_review).';
            const mergedNotes = existingNotes
              ? existingNotes.toLowerCase().includes('legal review') || existingNotes.toLowerCase().includes('bagian legal')
                ? stat.hasExplicitApplicabilityEvidence
                  ? existingNotes
                  : `${existingNotes} | ${legalNote}`
                : `${existingNotes} | ${legalNote}`
              : legalNote;
            return { ...keptPol, enforcementNotes: mergedNotes };
          }
        : undefined,
    };
  });

  const approvalWorkflows = filterList(rawPayload.approvalWorkflows, 'related_company_sop', (w) => ({
    title: `Related Approval Workflow: ${cleanStr(w.title, 140)}`,
    summary: [w.scope, w.triggerCondition && `Trigger: ${w.triggerCondition}`, w.description]
      .filter(Boolean)
      .join(' | ') || `External approval workflow "${w.title}".`,
  }));

  if (reroutedCount > 0) {
    warnings.push(
      `Phase D1.1 Multi-Entity Guard: ${reroutedCount} related/external-company item(s) were rerouted out of primary internal collections into External Business Context findings to prevent cross-entity contamination.`,
    );
  }

  return {
    sanitizedPayload: {
      ...rawPayload,
      companyProfile,
      departments,
      positions,
      reportingRelationships,
      members,
      memberAssignments,
      authorityRules,
      sops,
      policies,
      approvalWorkflows,
      findings: [...(rawPayload.findings || []), ...reroutedFindings],
    },
    reroutedCount,
    warnings,
    activatedPrimaryAliases: registry.primaryAliases,
  };
}

/**
 * Deterministic Workflow Core merger:
 * - Validates every extracted item against Company Knowledge schema.
 * - Enforces verification governance (proposed_idea -> 'proposed'; all others -> 'needs_review'; NEVER auto-'verified').
 * - Deduplicates idempotently by canonical fingerprint so reprocessing NEVER creates duplicates!
 * - Preserves existing user-verified status if an existing record was already verified by user.
 * - Attaches complete provenance (documentId, documentName, sourceLocation, sourceExcerpt, extractedAt, history).
 */
export function applyExtractedKnowledgeToState(
  prevState: CompanyKnowledgeState,
  opts: {
    companyId: string;
    document: CompanyDocument;
    source: CompanyKnowledgeSource;
    payload: GeminiExtractedCompanyPayload;
    primaryCompanyName?: string;
    primaryCompanyAliases?: string[];
    now?: string;
    isReprocess?: boolean;
    previousContentHash?: string;
    completeness?: DocumentProcessingCompleteness;
  },
): {
  nextState: CompanyKnowledgeState;
  extractedCount: number;
  createdCount: number;
  updatedCount: number;
  stagedUpdateCount: number;
  reconciliation: DocumentReconciliationSummary;
  conflicts: KnowledgeConflict[];
  warnings: string[];
  activatedPrimaryAliases: PrimaryCompanyAliasRecord[];
} {
  const now = opts.now || new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  if (!Array.isArray(next.pendingUpdates)) next.pendingUpdates = [];
  const { companyId, document: doc, source } = opts;
  const partitioned = partitionExternalEntitiesFromPayload(opts.payload, opts.primaryCompanyName, doc.rawText, {
    sourceDocumentId: doc.id,
    primaryCompanyAliases: opts.primaryCompanyAliases,
  });
  const payload = partitioned.sanitizedPayload;
  const docEntityRegistry = buildDocumentExternalEntityRegistry(opts.primaryCompanyName, doc.rawText, opts.payload, {
    sourceDocumentId: doc.id,
    configuredAliases: opts.primaryCompanyAliases,
  });
  const contentChanged = Boolean(
    opts.previousContentHash && doc.contentHash && opts.previousContentHash !== doc.contentHash,
  );
  const warnings: string[] = [...partitioned.warnings];
  let createdCount = 0;
  let updatedCount = 0;
  let stagedUpdateCount = 0;
  let identicalVerifiedCount = 0;
  const matchedEntityIds = new Set<string>();
  const docEffectiveDate = parseComparableIsoDate(doc.effectiveDate || source.effectiveDate || doc.documentDate);

  // Snapshot existing active entity IDs originating from `doc.id` BEFORE non-destructive reconciliation
  const priorDocEntityIds = new Set<string>();
  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    for (const item of next[key] as AnyCompanyKnowledgeEntity[]) {
      if (
        item.companyId === companyId &&
        item.status !== 'archived' &&
        (item.documentId === doc.id || (item.additionalSourceIds || []).includes(doc.id))
      ) {
        priorDocEntityIds.add(item.id);
      }
    }
  }

  // Upsert CompanyDocument & CompanyKnowledgeSource
  const existingDocIdx = next.documents.findIndex((d) => d.id === doc.id);
  if (existingDocIdx >= 0) next.documents[existingDocIdx] = { ...doc };
  else next.documents.push({ ...doc });

  const existingSrcIdx = next.sources.findIndex((s) => s.id === source.id);
  if (existingSrcIdx >= 0) next.sources[existingSrcIdx] = { ...source };
  else next.sources.push({ ...source });

  // Helper: deterministic, non-destructive idempotent upsert preserving entity IDs,
  // verified-record immutability (Phase A1), temporal protection (Phase A3),
  // historical flags, and multi-document provenance.
  function stageCandidateUpdate<T extends AnyCompanyKnowledgeEntity>(
    existing: T,
    merged: T,
    diffs: KnowledgeUpdateFieldDiff[],
    existingEffDate: string | undefined,
    incomingEffDate: string | undefined,
    temporalRelation: TemporalRelation,
  ): void {
    const proposedChanges: Record<string, unknown> = {};
    for (const d of diffs) proposedChanges[d.field] = d.proposedValue;
    const diffSig = JSON.stringify(diffs.map((d) => [d.field, normalizeComparableValue(d.proposedValue)]));
    const alreadyStaged = (next.pendingUpdates || []).some(
      (u) =>
        u.companyId === companyId &&
        u.targetEntityId === existing.id &&
        u.status === 'pending' &&
        u.incomingDocumentId === doc.id &&
        JSON.stringify(u.fieldDiffs.map((d) => [d.field, normalizeComparableValue(d.proposedValue)])) === diffSig,
    );
    if (alreadyStaged) return;

    const reason =
      temporalRelation === 'older'
        ? `Incoming document "${doc.fileName}" (${incomingEffDate}) is older than the authoritative record (${existingEffDate}); preserved as historical/conflicting evidence without overwriting.`
        : temporalRelation === 'date_unknown'
          ? `Incoming document "${doc.fileName}" has an unknown effective date and conflicts with an authoritative record; explicit human review required.`
          : temporalRelation === 'newer'
            ? `Incoming newer document "${doc.fileName}" (${incomingEffDate}) proposes substantive changes to a verified record (${existingEffDate}); explicit human confirmation required.`
            : `Incoming document "${doc.fileName}" conflicts with a verified record for the same effective period (${incomingEffDate}); explicit human review required.`;

    const candidate: KnowledgeUpdateCandidate = {
      id: newId(),
      companyId,
      entityType: existing.entityType,
      targetEntityId: existing.id,
      targetTitle: getEntityDisplayTitle(existing),
      existingSnapshot: buildEntitySnapshot(existing),
      proposedChanges,
      fieldDiffs: diffs,
      incomingDocumentId: doc.id,
      incomingDocumentName: doc.fileName,
      incomingSourceLocation: merged.sourceLocation || doc.fileName,
      incomingSourceExcerpt: merged.sourceExcerpt,
      existingEffectiveDate: existingEffDate,
      incomingEffectiveDate: incomingEffDate,
      temporalRelation,
      reason,
      status: 'pending',
      createdAt: now,
    };
    next.pendingUpdates!.push(candidate);
    stagedUpdateCount += 1;
    warnings.push(
      `Protected record "${candidate.targetTitle}" was NOT overwritten by "${doc.fileName}" (${temporalRelation}); staged update candidate for human review.`,
    );
  }

  function upsertEntity<T extends AnyCompanyKnowledgeEntity>(
    list: T[],
    matcher: (item: T) => boolean,
    buildNew: () => T,
    mergeInto: (existing: T) => T,
  ): T {
    const idx = list.findIndex(
      (item) =>
        item.companyId === companyId &&
        item.status !== 'archived' &&
        item.status !== 'superseded' &&
        matcher(item),
    );
    if (idx >= 0) {
      const existing = list[idx];
      matchedEntityIds.add(existing.id);
      const merged = mergeInto(existing);
      const diffs = computeSubstantiveEntityDiff(existing, merged);
      const existingEffDate = getEntityEffectiveDate(existing);
      const mergedRec = merged as unknown as Record<string, unknown>;
      const existingRec = existing as unknown as Record<string, unknown>;
      const incomingEffDate =
        docEffectiveDate ||
        (mergedRec.effectiveDate !== existingRec.effectiveDate
          ? parseComparableIsoDate(typeof mergedRec.effectiveDate === 'string' ? mergedRec.effectiveDate : undefined)
          : undefined) ||
        (mergedRec.periodEnd !== existingRec.periodEnd
          ? parseComparableIsoDate(typeof mergedRec.periodEnd === 'string' ? mergedRec.periodEnd : undefined)
          : undefined) ||
        (mergedRec.periodLabel !== existingRec.periodLabel
          ? parseComparableIsoDate(typeof mergedRec.periodLabel === 'string' ? mergedRec.periodLabel : undefined)
          : undefined);
      const temporalRelation = compareTemporalDates(existingEffDate, incomingEffDate);

      // PHASE A1 HARD GUARD: Never silently overwrite a verified record!
      if (existing.status === 'verified') {
        if (diffs.length === 0) {
          // Substantively identical: preserve verified record & metadata completely unchanged;
          // only record additional corroborating document provenance if from a different doc.
          identicalVerifiedCount += 1;
          if (existing.documentId && existing.documentId !== doc.id) {
            const additional = new Set<string>(existing.additionalSourceIds || []);
            if (!additional.has(doc.id)) {
              additional.add(doc.id);
              list[idx] = {
                ...existing,
                additionalSourceIds: Array.from(additional),
              };
            }
          }
          return list[idx];
        }
        // Substantively different: preserve existing verified record 100% intact (substantive fields & verification metadata untouched)
        // while recording additionalSourceIds provenance if referenced by another document, and stage candidate!
        if (existing.documentId && existing.documentId !== doc.id) {
          const additional = new Set<string>(existing.additionalSourceIds || []);
          if (!additional.has(doc.id)) {
            additional.add(doc.id);
            list[idx] = {
              ...existing,
              additionalSourceIds: Array.from(additional),
            };
          }
        }
        stageCandidateUpdate(existing, merged, diffs, existingEffDate, incomingEffDate, temporalRelation);
        return list[idx];
      }

      // PHASE A3 HARD GUARD: Never overwrite a newer record with a strictly older document!
      if (temporalRelation === 'older' && diffs.length > 0) {
        stageCandidateUpdate(existing, merged, diffs, existingEffDate, incomingEffDate, temporalRelation);
        return existing;
      }

      // Non-verified, non-older update: safe idempotent merge (NEVER auto-promote to verified)
      const finalStatus: CompanyVerificationStatus =
        merged.status === 'verified' ? 'needs_review' : merged.status;
      const additional = new Set<string>(existing.additionalSourceIds || []);
      if (existing.documentId && existing.documentId !== doc.id) {
        additional.add(doc.id);
      }
      const cleanedTags = (existing.tags || []).filter((t) => t !== 'needs_review_source_changed');
      const nextHist = [
        ...(existing.history || []),
        {
          ts: now,
          action: (opts.isReprocess ? 'reprocessed' : 'updated') as 'reprocessed' | 'updated',
          actor: 'Workflow Core (Document Learning)',
          note: `Synced from ${doc.fileName}${merged.sourceLocation ? ` (${merged.sourceLocation})` : ''}`,
        },
      ];
      list[idx] = {
        ...merged,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
        version: (existing.version || 1) + 1,
        status: finalStatus,
        verifiedBy: undefined,
        verifiedAt: undefined,
        effectiveDate: incomingEffDate || existing.effectiveDate,
        validFrom: existing.validFrom || incomingEffDate,
        isHistorical: existing.isHistorical || merged.isHistorical || false,
        tags: cleanedTags.length ? cleanedTags : undefined,
        additionalSourceIds: additional.size ? Array.from(additional) : undefined,
        history: nextHist,
      };
      updatedCount += 1;
      return list[idx];
    }
    const created = buildNew();
    const createdEffDate = getEntityEffectiveDate(created) || docEffectiveDate;
    // Governance enforcement: AI extraction NEVER auto-verifies!
    const enforcedStatus: CompanyVerificationStatus = created.status === 'proposed' ? 'proposed' : 'needs_review';
    const finalized: T = {
      ...created,
      status: enforcedStatus,
      verifiedBy: undefined,
      verifiedAt: undefined,
      effectiveDate: created.effectiveDate || createdEffDate,
      validFrom: created.validFrom || createdEffDate,
      history: [
        {
          ts: now,
          action: 'created',
          actor: 'Workflow Core (Document Learning)',
          note: `Extracted from ${doc.fileName}${created.sourceLocation ? ` (${created.sourceLocation})` : ''}`,
        },
      ],
    };
    list.push(finalized);
    createdCount += 1;
    return finalized;
  }

  const baseProv = (
    infoClass: CompanyInformationClass,
    loc?: string,
    excerpt?: string,
    isHistorical?: boolean,
  ) => ({
    companyId,
    sourceId: source.id,
    sourceType: 'company_document' as const,
    documentId: doc.id,
    documentName: doc.fileName,
    sourceLocation: cleanStr(loc, 160) || 'Document',
    sourceExcerpt: cleanStr(excerpt, 280) || undefined,
    extractedAt: now,
    informationClass: infoClass,
    isHistorical: Boolean(isHistorical),
    effectiveDate: docEffectiveDate,
    validFrom: docEffectiveDate,
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // 1. Company Profile
  if (payload.companyProfile && cleanStr(payload.companyProfile.name)) {
    const cp = payload.companyProfile;
    const name = cleanStr(cp.name, 160);
    upsertEntity<CompanyProfileRecord>(
      next.companyProfiles,
      (x) => normKey(x.name) === normKey(name),
      () => ({
        id: newId(),
        entityType: 'company',
        name,
        legalName: cleanStr(cp.legalName, 160) || undefined,
        industry: cleanStr(cp.industry, 120) || undefined,
        businessModel: cleanStr(cp.businessModel, 160) || undefined,
        headquarters: cleanStr(cp.headquarters, 160) || undefined,
        website: cleanStr(cp.website, 200) || undefined,
        mission: cleanStr(cp.mission, 500) || undefined,
        vision: cleanStr(cp.vision, 500) || undefined,
        coreValues: cleanStrArr(cp.coreValues),
        description: cleanStr(cp.description, 1200) || undefined,
        status: 'needs_review',
        ...baseProv('company_fact', cp.sourceLocation, cp.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        legalName: cleanStr(cp.legalName, 160) || ex.legalName,
        industry: cleanStr(cp.industry, 120) || ex.industry,
        businessModel: cleanStr(cp.businessModel, 160) || ex.businessModel,
        headquarters: cleanStr(cp.headquarters, 160) || ex.headquarters,
        website: cleanStr(cp.website, 200) || ex.website,
        mission: cleanStr(cp.mission, 500) || ex.mission,
        vision: cleanStr(cp.vision, 500) || ex.vision,
        coreValues: cleanStrArr(cp.coreValues) || ex.coreValues,
        description: cleanStr(cp.description, 1200) || ex.description,
        sourceLocation: cleanStr(cp.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(cp.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 1b. Departments & Hierarchy (Phase B1 — conservative exact-name matching + cycle guard)
  if (!Array.isArray(next.positions)) next.positions = [];
  if (!Array.isArray(next.reportingRelationships)) next.reportingRelationships = [];

  const deptIdByNormName = new Map<string, string>();
  for (const existingD of next.departments) {
    if (existingD.companyId === companyId && existingD.status !== 'archived' && existingD.status !== 'superseded') {
      deptIdByNormName.set(normKey(existingD.name), existingD.id);
    }
  }
  const incomingDepts = (payload.departments || []).filter((d) => cleanStr(d?.name, 140));
  // Pass 1: upsert departments (without parentDepartmentId yet so forward parent references resolve cleanly)
  for (const d of incomingDepts) {
    const name = cleanStr(d.name, 140);
    const saved = upsertEntity<Department>(
      next.departments,
      (x) => normKey(x.name) === normKey(name),
      () => ({
        id: newId(),
        entityType: 'department',
        name,
        code: cleanStr(d.code, 40) || undefined,
        responsibilities: cleanStrArr(d.responsibilities),
        description: cleanStr(d.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', d.sourceLocation, d.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        code: cleanStr(d.code, 40) || ex.code,
        responsibilities: cleanStrArr(d.responsibilities) || ex.responsibilities,
        description: cleanStr(d.description, 800) || ex.description,
        sourceLocation: cleanStr(d.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(d.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    deptIdByNormName.set(normKey(name), saved.id);
    deptIdByNormName.set(normKey(saved.name), saved.id);
  }
  // Pass 2: link parentDepartmentId with strict cycle rejection & verified-record protection
  for (const d of incomingDepts) {
    const name = cleanStr(d.name, 140);
    const parentName = cleanStr(d.parentDepartmentName, 140);
    if (!parentName) continue;
    const deptId = deptIdByNormName.get(normKey(name));
    const parentId = deptIdByNormName.get(normKey(parentName));
    if (!deptId || !parentId) continue;
    const companyDepts = next.departments.filter((x) => x.companyId === companyId);
    if (wouldCreateDepartmentCycle(companyDepts, deptId, parentId)) {
      warnings.push(
        `Rejected circular department hierarchy: "${name}" cannot have parent "${parentName}".`,
      );
      continue;
    }
    upsertEntity<Department>(
      next.departments,
      (x) => x.id === deptId,
      () => next.departments.find((x) => x.id === deptId)!,
      (ex) => ({
        ...ex,
        parentDepartmentId: parentId,
        sourceLocation: cleanStr(d.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(d.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 1c. Positions (Phase B1 — distinct from OrganizationMember; conservative exact/alias matching; supports vacant seats)
  const posIdByNormKey = new Map<string, string>();
  const registerPosKeys = (p: Position) => {
    const tk = normKey(p.title);
    if (tk) posIdByNormKey.set(tk, p.id);
    for (const a of p.aliases || []) {
      const ak = normKey(a);
      if (ak && !posIdByNormKey.has(ak)) posIdByNormKey.set(ak, p.id);
    }
  };
  for (const existingP of next.positions) {
    if (existingP.companyId === companyId && existingP.status !== 'archived' && existingP.status !== 'superseded') {
      registerPosKeys(existingP);
    }
  }
  const incomingPositions = (payload.positions || []).filter((p) => cleanStr(p?.title, 140));
  for (const p of incomingPositions) {
    const title = cleanStr(p.title, 140);
    const aliases = cleanStrArr(p.aliases);
    const deptId = p.departmentName ? deptIdByNormName.get(normKey(p.departmentName)) : undefined;
    const level: PositionLevel | undefined = p.level && VALID_POSITION_LEVELS.has(p.level) ? p.level : undefined;
    const saved = upsertEntity<Position>(
      next.positions,
      (x) => positionMatchesConservatively(x, title, aliases),
      () => ({
        id: newId(),
        entityType: 'position',
        title,
        aliases,
        departmentId: deptId,
        level,
        responsibilities: cleanStrArr(p.responsibilities),
        accountabilities: cleanStrArr(p.accountabilities),
        decisionScope: cleanStrArr(p.decisionScope),
        description: cleanStr(p.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', p.sourceLocation, p.sourceExcerpt, Boolean(p.isHistorical)),
      }),
      (ex) => {
        const mergedAliases = Array.from(
          new Set([
            ...(ex.aliases || []),
            ...(aliases || []),
            ...(normKey(ex.title) !== normKey(title) ? [ex.title] : []),
          ]),
        ).filter((a) => normKey(a) !== normKey(title));
        return {
          ...ex,
          title,
          aliases: mergedAliases.length ? mergedAliases : ex.aliases,
          departmentId: deptId || ex.departmentId,
          level: level || ex.level,
          responsibilities: cleanStrArr(p.responsibilities) || ex.responsibilities,
          accountabilities: cleanStrArr(p.accountabilities) || ex.accountabilities,
          decisionScope: cleanStrArr(p.decisionScope) || ex.decisionScope,
          description: cleanStr(p.description, 800) || ex.description,
          isHistorical: p.isHistorical ?? ex.isHistorical,
          sourceLocation: cleanStr(p.sourceLocation, 160) || ex.sourceLocation,
          sourceExcerpt: cleanStr(p.sourceExcerpt, 280) || ex.sourceExcerpt,
          extractedAt: now,
        };
      },
    );
    registerPosKeys(saved);
    const incKey = normKey(title);
    if (incKey) posIdByNormKey.set(incKey, saved.id);
  }

  // Link Department.headPositionId if extracted
  for (const d of incomingDepts) {
    const headTitle = cleanStr(d.headPositionTitle, 140);
    if (!headTitle) continue;
    const deptId = deptIdByNormName.get(normKey(d.name));
    const headPosId = posIdByNormKey.get(normKey(headTitle));
    if (!deptId || !headPosId) continue;
    upsertEntity<Department>(
      next.departments,
      (x) => x.id === deptId,
      () => next.departments.find((x) => x.id === deptId)!,
      (ex) => ({ ...ex, headPositionId: headPosId, extractedAt: now }),
    );
  }

  // 1d. Reporting Relationships (Phase B1 — position-to-position, self-reporting & cycle rejection, verified-record protection)
  const relCandidates: Array<{
    subTitle: string;
    mgrTitle: string;
    relationType: ReportingRelationType;
    departmentName?: string;
    effectiveDate?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }> = [];

  for (const r of payload.reportingRelationships || []) {
    const subTitle = cleanStr(r?.subordinatePositionTitle, 140);
    const mgrTitle = cleanStr(r?.managerPositionTitle, 140);
    if (!subTitle || !mgrTitle) continue;
    const relationType: ReportingRelationType =
      r.relationType && VALID_RELATION_TYPES.has(r.relationType) ? r.relationType : 'solid_line';
    relCandidates.push({
      subTitle,
      mgrTitle,
      relationType,
      departmentName: r.departmentName,
      effectiveDate: r.effectiveDate,
      description: r.description,
      sourceLocation: r.sourceLocation,
      sourceExcerpt: r.sourceExcerpt,
    });
  }
  // Also materialize implicit solid_line reporting lines from Position.reportsToPositionTitle if not already listed
  for (const p of incomingPositions) {
    const subTitle = cleanStr(p.title, 140);
    const mgrTitle = cleanStr(p.reportsToPositionTitle, 140);
    if (!subTitle || !mgrTitle) continue;
    const alreadyListed = relCandidates.some(
      (rc) => normKey(rc.subTitle) === normKey(subTitle) && rc.relationType === 'solid_line',
    );
    if (!alreadyListed) {
      relCandidates.push({
        subTitle,
        mgrTitle,
        relationType: 'solid_line',
        departmentName: p.departmentName,
        sourceLocation: p.sourceLocation,
        sourceExcerpt: p.sourceExcerpt,
      });
    }
  }

  for (const rc of relCandidates) {
    const subId = posIdByNormKey.get(normKey(rc.subTitle));
    const mgrId = posIdByNormKey.get(normKey(rc.mgrTitle));
    if (!subId || !mgrId) continue;
    if (subId === mgrId) {
      warnings.push(`Rejected self-reporting relationship for position "${rc.subTitle}".`);
      continue;
    }
    const companyRels = next.reportingRelationships.filter((x) => x.companyId === companyId);
    // Exclude any existing relationship for the same (subId, relationType) when checking cycle for an update
    const otherRels = companyRels.filter(
      (x) => !(x.subordinatePositionId === subId && x.relationType === rc.relationType),
    );
    if (wouldCreateReportingCycle(otherRels, subId, mgrId)) {
      warnings.push(
        `Rejected circular reporting relationship: "${rc.subTitle}" -> "${rc.mgrTitle}" would create a cycle.`,
      );
      continue;
    }
    const deptId = rc.departmentName
      ? deptIdByNormName.get(normKey(rc.departmentName))
      : next.positions.find((p) => p.id === subId)?.departmentId;
    const relEffDate = parseComparableIsoDate(rc.effectiveDate) || docEffectiveDate;
    upsertEntity<ReportingRelationship>(
      next.reportingRelationships,
      (x) => x.subordinatePositionId === subId && x.relationType === rc.relationType,
      () => ({
        id: newId(),
        entityType: 'reporting_relationship',
        subordinatePositionId: subId,
        managerPositionId: mgrId,
        relationType: rc.relationType,
        departmentId: deptId,
        description: cleanStr(rc.description, 500) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', rc.sourceLocation, rc.sourceExcerpt),
        effectiveDate: relEffDate,
        validFrom: relEffDate,
      }),
      (ex) => ({
        ...ex,
        managerPositionId: mgrId,
        departmentId: deptId || ex.departmentId,
        description: cleanStr(rc.description, 500) || ex.description,
        effectiveDate: relEffDate || ex.effectiveDate,
        sourceLocation: cleanStr(rc.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(rc.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );

    // ReportingRelationship is the SOLE canonical source of truth for reporting lines;
    // do NOT independently mutate Position.reportsToPositionId.
  }

  // 1e. Organizational Members (Phase B2 — conservative name/employeeId/alias matching; never invent fields)
  if (!Array.isArray(next.memberAssignments)) next.memberAssignments = [];
  if (!Array.isArray(next.authorityRules)) next.authorityRules = [];

  const memberIdByNormKey = new Map<string, string>();
  const registerMemberKeys = (m: OrganizationMember) => {
    const nk = normKey(m.name);
    if (nk) memberIdByNormKey.set(nk, m.id);
    for (const a of m.aliases || []) {
      const ak = normKey(a);
      if (ak && !memberIdByNormKey.has(ak)) memberIdByNormKey.set(ak, m.id);
    }
  };
  for (const exM of next.members) {
    if (exM.companyId === companyId && exM.status !== 'archived' && exM.status !== 'superseded') {
      registerMemberKeys(exM);
    }
  }

  const incomingMembers = (payload.members || []).filter((m) => cleanStr(m?.name, 140));
  for (const m of incomingMembers) {
    const name = cleanStr(m.name, 140);
    const aliases = cleanStrArr(m.aliases);
    const empId = cleanStr(m.employeeId, 60) || undefined;
    const role = cleanStr(m.role || m.positionTitle, 140) || '';
    const deptId = m.departmentName ? deptIdByNormName.get(normKey(m.departmentName)) : undefined;
    const empStatus: MemberEmploymentStatus | undefined =
      m.employmentStatus && VALID_EMPLOYMENT_STATUSES.has(m.employmentStatus) ? m.employmentStatus : undefined;
    const mEff = parseComparableIsoDate(m.effectiveDate || m.validFrom) || docEffectiveDate;
    const mValidFrom = parseComparableIsoDate(m.validFrom || m.effectiveDate) || docEffectiveDate;
    const mValidTo = parseComparableIsoDate(m.validTo);
    const saved = upsertEntity<OrganizationMember>(
      next.members,
      (x) => memberMatchesConservatively(x, name, empId, aliases),
      () => ({
        id: newId(),
        entityType: 'organization_member',
        name,
        aliases,
        employeeId: empId,
        role,
        departmentId: deptId,
        employmentStatus: empStatus,
        responsibilities: cleanStrArr(m.responsibilities),
        accountabilities: cleanStrArr(m.accountabilities),
        decisionScope: cleanStrArr(m.decisionScope),
        description: cleanStr(m.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', m.sourceLocation, m.sourceExcerpt),
        effectiveDate: mEff,
        validFrom: mValidFrom,
        validTo: mValidTo,
      }),
      (ex) => ({
        ...ex,
        aliases: aliases ? Array.from(new Set([...(ex.aliases || []), ...aliases])) : ex.aliases,
        employeeId: empId || ex.employeeId,
        role: role || ex.role,
        departmentId: deptId || ex.departmentId,
        employmentStatus: empStatus || ex.employmentStatus,
        responsibilities: cleanStrArr(m.responsibilities) || ex.responsibilities,
        accountabilities: cleanStrArr(m.accountabilities) || ex.accountabilities,
        decisionScope: cleanStrArr(m.decisionScope) || ex.decisionScope,
        description: cleanStr(m.description, 800) || ex.description,
        effectiveDate: mEff || ex.effectiveDate,
        validFrom: mValidFrom || ex.validFrom,
        validTo: mValidTo || ex.validTo,
        sourceLocation: cleanStr(m.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(m.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    registerMemberKeys(saved);
    const nk = normKey(name);
    if (nk) memberIdByNormKey.set(nk, saved.id);
  }

  // 1f. Member-to-Position Assignments (Phase B2 — many-to-many, temporal, conflict-aware)
  const assignCandidates: Array<{
    memberName: string;
    positionTitle: string;
    departmentName?: string;
    assignmentType: MemberAssignmentType;
    isPrimary: boolean;
    effectiveDate?: string;
    validFrom?: string;
    validTo?: string;
    description?: string;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }> = [];

  for (const a of payload.memberAssignments || []) {
    const mName = cleanStr(a?.memberName, 140);
    const pTitle = cleanStr(a?.positionTitle, 140);
    if (!mName || !pTitle) continue;
    const aType: MemberAssignmentType =
      a.assignmentType && VALID_ASSIGNMENT_TYPES.has(a.assignmentType)
        ? a.assignmentType
        : a.isPrimary
          ? 'primary'
          : 'primary';
    assignCandidates.push({
      memberName: mName,
      positionTitle: pTitle,
      departmentName: a.departmentName,
      assignmentType: aType,
      isPrimary: a.isPrimary ?? aType === 'primary',
      effectiveDate: a.effectiveDate,
      validFrom: a.validFrom,
      validTo: a.validTo,
      description: a.description,
      sourceLocation: a.sourceLocation,
      sourceExcerpt: a.sourceExcerpt,
    });
  }
  // Materialize implicit assignment from member.positionTitle when not explicitly listed
  for (const m of incomingMembers) {
    const mName = cleanStr(m.name, 140);
    const pTitle = cleanStr(m.positionTitle, 140);
    if (!mName || !pTitle) continue;
    const existsInExplicit = assignCandidates.some(
      (ac) => normKey(ac.memberName) === normKey(mName) && normKey(ac.positionTitle) === normKey(pTitle),
    );
    if (!existsInExplicit) {
      assignCandidates.push({
        memberName: mName,
        positionTitle: pTitle,
        departmentName: m.departmentName,
        assignmentType: 'primary',
        isPrimary: true,
        effectiveDate: m.effectiveDate,
        validFrom: m.validFrom,
        validTo: m.validTo,
        sourceLocation: m.sourceLocation,
        sourceExcerpt: m.sourceExcerpt,
      });
    }
  }

  for (const ac of assignCandidates) {
    const mId = memberIdByNormKey.get(normKey(ac.memberName));
    const pId = posIdByNormKey.get(normKey(ac.positionTitle));
    if (!mId || !pId) continue;
    const deptId = ac.departmentName
      ? deptIdByNormName.get(normKey(ac.departmentName))
      : next.positions.find((p) => p.id === pId)?.departmentId;
    const aEff = parseComparableIsoDate(ac.effectiveDate || ac.validFrom) || docEffectiveDate;
    const aFrom = parseComparableIsoDate(ac.validFrom || ac.effectiveDate) || docEffectiveDate;
    const aTo = parseComparableIsoDate(ac.validTo);

    // Check if an active overlapping primary assignment exists for this member on a DIFFERENT position
    if (ac.assignmentType === 'primary' || ac.isPrimary) {
      const aStart = aFrom || '0000-01-01';
      const aEnd = aTo || '9999-12-31';
      const conflictingPrimary = next.memberAssignments.find(
        (x) =>
          x.companyId === companyId &&
          x.memberId === mId &&
          x.positionId !== pId &&
          x.status !== 'archived' &&
          x.status !== 'superseded' &&
          (x.assignmentType === 'primary' || x.isPrimary) &&
          (x.validFrom || x.effectiveDate || '0000-01-01') <= aEnd &&
          aStart <= (x.validTo || '9999-12-31'),
      );
      if (conflictingPrimary) {
        warnings.push(
          `Conflicting active primary assignment detected for "${ac.memberName}" ("${ac.positionTitle}" overlaps with existing primary assignment) — preserved both for human review.`,
        );
      }
    }

    upsertEntity<MemberPositionAssignment>(
      next.memberAssignments,
      (x) =>
        x.memberId === mId &&
        x.positionId === pId &&
        (x.assignmentType || 'primary') === ac.assignmentType &&
        (x.validFrom || x.effectiveDate || '') === (aFrom || ''),
      () => ({
        id: newId(),
        entityType: 'member_position_assignment',
        memberId: mId,
        positionId: pId,
        departmentId: deptId,
        assignmentType: ac.assignmentType,
        isPrimary: ac.isPrimary,
        description: cleanStr(ac.description, 500) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', ac.sourceLocation, ac.sourceExcerpt, Boolean(aTo && aTo < now.slice(0, 10))),
        effectiveDate: aEff,
        validFrom: aFrom,
        validTo: aTo,
      }),
      (ex) => ({
        ...ex,
        departmentId: deptId || ex.departmentId,
        validTo: aTo || ex.validTo,
        description: cleanStr(ac.description, 500) || ex.description,
        sourceLocation: cleanStr(ac.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(ac.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 1g. Decision Authority Rules (Phase B2 — explicit documented authority ONLY; never inferred; flags ambiguity)
  for (const ar of payload.authorityRules || []) {
    const title = cleanStr(ar?.title, 180);
    const scope = cleanStr(ar?.scope, 400);
    if (!title || !scope) continue;
    const authType: AuthorityRuleType =
      ar.authorityType && VALID_AUTHORITY_TYPES.has(ar.authorityType) ? ar.authorityType : 'decision';
    const holderMemberId = ar.holderMemberName ? memberIdByNormKey.get(normKey(ar.holderMemberName)) : undefined;
    const holderPositionId = ar.holderPositionTitle ? posIdByNormKey.get(normKey(ar.holderPositionTitle)) : undefined;
    const deptId = ar.departmentName ? deptIdByNormName.get(normKey(ar.departmentName)) : undefined;
    const isAmbiguous = Boolean(ar.isAmbiguous) || (!holderMemberId && !holderPositionId);
    if (isAmbiguous) {
      warnings.push(
        `Decision authority "${title}" has ambiguous or unspecified holder/boundaries — staged as Needs Review for human confirmation.`,
      );
    }
    const arEff = parseComparableIsoDate(ar.effectiveDate) || docEffectiveDate;
    const minAmt = typeof ar.minAmount === 'number' && Number.isFinite(ar.minAmount) ? ar.minAmount : undefined;
    const maxAmt = typeof ar.maxAmount === 'number' && Number.isFinite(ar.maxAmount) ? ar.maxAmount : undefined;
    const holderKey = `${holderMemberId || ''}|${holderPositionId || ''}`;
    upsertEntity<AuthorityRule>(
      next.authorityRules,
      (x) =>
        x.authorityType === authType &&
        normKey(x.title) === normKey(title) &&
        `${x.holderMemberId || ''}|${x.holderPositionId || ''}` === holderKey,
      () => ({
        id: newId(),
        entityType: 'authority_rule',
        title,
        authorityType: authType,
        holderMemberId,
        holderPositionId,
        departmentId: deptId,
        scope,
        minAmount: minAmt,
        maxAmount: maxAmt,
        currency: cleanStr(ar.currency, 24) || undefined,
        conditions: cleanStrArr(ar.conditions),
        escalationTarget: cleanStr(ar.escalationTarget, 200) || undefined,
        isAmbiguous,
        description: cleanStr(ar.description, 600) || undefined,
        status: 'needs_review',
        ...baseProv('operational_info', ar.sourceLocation, ar.sourceExcerpt),
        effectiveDate: arEff,
        validFrom: arEff,
      }),
      (ex) => ({
        ...ex,
        scope,
        departmentId: deptId || ex.departmentId,
        minAmount: minAmt !== undefined ? minAmt : ex.minAmount,
        maxAmount: maxAmt !== undefined ? maxAmt : ex.maxAmount,
        currency: cleanStr(ar.currency, 24) || ex.currency,
        conditions: cleanStrArr(ar.conditions) || ex.conditions,
        escalationTarget: cleanStr(ar.escalationTarget, 200) || ex.escalationTarget,
        isAmbiguous,
        description: cleanStr(ar.description, 600) || ex.description,
        effectiveDate: arEff || ex.effectiveDate,
        sourceLocation: cleanStr(ar.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(ar.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 1h–1j. Phase B3: Company Policies, Standard Operating Procedures (SOPs), and Approval Workflows
  if (!Array.isArray(next.sops)) next.sops = [];
  if (!Array.isArray(next.policies)) next.policies = [];
  if (!Array.isArray(next.approvalWorkflows)) next.approvalWorkflows = [];

  const authIdByNormTitle = new Map<string, string>();
  for (const ar of next.authorityRules) {
    if (ar.companyId === companyId && ar.status !== 'archived' && ar.status !== 'superseded') {
      authIdByNormTitle.set(normKey(ar.title), ar.id);
    }
  }
  const policyIdByKey = new Map<string, string>();
  const registerPolicyKeys = (p: CompanyPolicy) => {
    if (p.policyCode) policyIdByKey.set(normKey(p.policyCode), p.id);
    policyIdByKey.set(normKey(p.title), p.id);
    for (const a of p.aliases || []) policyIdByKey.set(normKey(a), p.id);
  };
  for (const exP of next.policies) {
    if (exP.companyId === companyId && exP.status !== 'archived' && exP.status !== 'superseded') {
      registerPolicyKeys(exP);
    }
  }
  const sopIdByKey = new Map<string, string>();
  const registerSopKeys = (s: CompanySop) => {
    if (s.sopCode) sopIdByKey.set(normKey(s.sopCode), s.id);
    sopIdByKey.set(normKey(s.title), s.id);
    for (const a of s.aliases || []) sopIdByKey.set(normKey(a), s.id);
  };
  for (const exS of next.sops) {
    if (exS.companyId === companyId && exS.status !== 'archived' && exS.status !== 'superseded') {
      registerSopKeys(exS);
    }
  }

  const resolveRefsConservative = (
    rawNames: string[] | undefined,
    lookup: Map<string, string>,
    kindLabel: string,
    unresolvedOut: string[],
  ): string[] | undefined => {
    if (!Array.isArray(rawNames) || rawNames.length === 0) return undefined;
    const ids: string[] = [];
    for (const raw of rawNames) {
      const cleaned = cleanStr(raw, 160);
      if (!cleaned) continue;
      const hit = lookup.get(normKey(cleaned));
      if (hit) ids.push(hit);
      else unresolvedOut.push(`Unresolved ${kindLabel}: "${cleaned}"`);
    }
    return ids.length ? Array.from(new Set(ids)) : undefined;
  };

  // 1h. Company Policies
  for (const pol of payload.policies || []) {
    const title = cleanStr(pol?.title, 200);
    if (!title) continue;
    const code = cleanStr(pol.policyCode, 60) || undefined;
    const aliases = cleanStrArr(pol.aliases);
    const statements = cleanStrArr(pol.policyStatements) || [];
    const recs = cleanStrArr(pol.recommendations);
    const isRecOnly = Boolean(pol.isRecommendationOnly) || (statements.length === 0 && Boolean(recs && recs.length > 0));
    const category: CompanyPolicyCategory | undefined =
      pol.category && VALID_POLICY_CATEGORIES.has(pol.category) ? pol.category : undefined;
    const unresolved: string[] = [];
    const deptIds = resolveRefsConservative(pol.applicableDepartmentNames, deptIdByNormName, 'Department', unresolved);
    const posIds = resolveRefsConservative(pol.applicablePositionTitles, posIdByNormKey, 'Position', unresolved);
    const memIds = resolveRefsConservative(pol.applicableMemberNames, memberIdByNormKey, 'Member', unresolved);
    const authIds = resolveRefsConservative(pol.relatedAuthorityTitles, authIdByNormTitle, 'AuthorityRule', unresolved);
    const relSopIds = resolveRefsConservative(pol.relatedSopCodesOrTitles, sopIdByKey, 'SOP', unresolved);
    if (unresolved.length) {
      warnings.push(`Policy "${title}" contains ${unresolved.length} unresolved reference(s): ${unresolved.join('; ')}`);
    }
    const pEff = parseComparableIsoDate(pol.effectiveDate) || docEffectiveDate;
    const pRev = parseComparableIsoDate(pol.reviewDate);
    const vLabel = cleanStr(pol.versionLabel, 60) || undefined;
    const saved = upsertEntity<CompanyPolicy>(
      next.policies,
      (x) => {
        // Distinct explicit policy codes always identify distinct policies even if titles match
        if (code && x.policyCode && normKey(x.policyCode) !== normKey(code)) return false;
        return (
          (Boolean(code) && Boolean(x.policyCode) && normKey(x.policyCode) === normKey(code)) ||
          normKey(x.title) === normKey(title) ||
          (x.aliases || []).some((a) => normKey(a) === normKey(title)) ||
          (aliases || []).some((a) => normKey(a) === normKey(x.title))
        );
      },
      () => ({
        id: newId(),
        entityType: 'policy',
        title,
        aliases,
        policyCode: code,
        category,
        description: cleanStr(pol.description, 1000) || undefined,
        scope: cleanStr(pol.scope, 300) || undefined,
        policyStatements: statements,
        recommendations: recs,
        isRecommendationOnly: isRecOnly,
        applicableDepartmentIds: deptIds,
        applicablePositionIds: posIds,
        applicableMemberIds: memIds,
        relatedSopIds: relSopIds,
        relatedAuthorityRuleIds: authIds,
        enforcementNotes: cleanStr(pol.enforcementNotes, 400) || undefined,
        reviewDate: pRev,
        versionLabel: vLabel,
        sourceDocumentId: doc.id,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : undefined,
        status: isRecOnly ? 'proposed' : 'needs_review',
        ...baseProv(isRecOnly ? 'proposed_idea' : 'operational_info', pol.sourceLocation, pol.sourceExcerpt),
        effectiveDate: pEff,
        validFrom: pEff,
      }),
      (ex) => ({
        ...ex,
        title,
        aliases: aliases ? Array.from(new Set([...(ex.aliases || []), ...aliases])) : ex.aliases,
        policyCode: code || ex.policyCode,
        category: category || ex.category,
        description: cleanStr(pol.description, 1000) || ex.description,
        scope: cleanStr(pol.scope, 300) || ex.scope,
        policyStatements: statements.length ? statements : ex.policyStatements,
        recommendations: recs || ex.recommendations,
        isRecommendationOnly: isRecOnly,
        applicableDepartmentIds: deptIds || ex.applicableDepartmentIds,
        applicablePositionIds: posIds || ex.applicablePositionIds,
        applicableMemberIds: memIds || ex.applicableMemberIds,
        relatedSopIds: relSopIds || ex.relatedSopIds,
        relatedAuthorityRuleIds: authIds || ex.relatedAuthorityRuleIds,
        enforcementNotes: cleanStr(pol.enforcementNotes, 400) || ex.enforcementNotes,
        effectiveDate: pEff || ex.effectiveDate,
        reviewDate: pRev || ex.reviewDate,
        versionLabel: vLabel || ex.versionLabel,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : ex.unresolvedReferences,
        sourceLocation: cleanStr(pol.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(pol.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    registerPolicyKeys(saved);
  }

  // 1i. Standard Operating Procedures (SOPs)
  for (const sop of payload.sops || []) {
    const title = cleanStr(sop?.title, 200);
    if (!title) continue;
    const code = cleanStr(sop.sopCode, 60) || undefined;
    const aliases = cleanStrArr(sop.aliases);
    const unresolved: string[] = [];
    const deptIds = resolveRefsConservative(sop.departmentNames, deptIdByNormName, 'Department', unresolved);
    const posIds = resolveRefsConservative(sop.applicablePositionTitles, posIdByNormKey, 'Position', unresolved);
    const memIds = resolveRefsConservative(sop.applicableMemberNames, memberIdByNormKey, 'Member', unresolved);
    const respPosIds = resolveRefsConservative(sop.responsiblePositionTitles, posIdByNormKey, 'Responsible Position', unresolved);
    const acctPosIds = resolveRefsConservative(sop.accountablePositionTitles, posIdByNormKey, 'Accountable Position', unresolved);
    const authIds = resolveRefsConservative(sop.requiredAuthorityTitles, authIdByNormTitle, 'AuthorityRule', unresolved);
    const relPolIds = resolveRefsConservative(sop.relatedPolicyCodesOrTitles, policyIdByKey, 'Policy', unresolved);

    const steps: CompanySopStep[] = (sop.steps || [])
      .map((st, idx) => {
        const desc = cleanStr(st?.description, 600);
        if (!desc) return null;
        const stepNum = typeof st.stepNumber === 'number' && Number.isFinite(st.stepNumber) ? st.stepNumber : idx + 1;
        let respPosId: string | undefined;
        const respRaw = cleanStr(st.responsiblePositionTitle, 140);
        if (respRaw) {
          respPosId = posIdByNormKey.get(normKey(respRaw));
          if (!respPosId) unresolved.push(`Unresolved Step ${stepNum} Responsible Position: "${respRaw}"`);
        }
        return {
          stepNumber: stepNum,
          description: desc,
          responsiblePositionId: respPosId,
          responsibleLabel: respRaw || undefined,
          requiredInput: cleanStr(st.requiredInput, 240) || undefined,
          expectedOutput: cleanStr(st.expectedOutput, 240) || undefined,
          requiredApproval: cleanStr(st.requiredApproval, 240) || undefined,
          escalationCondition: cleanStr(st.escalationCondition, 240) || undefined,
        } as CompanySopStep;
      })
      .filter((x): x is CompanySopStep => Boolean(x))
      .sort((a, b) => a.stepNumber - b.stepNumber);

    if (unresolved.length) {
      warnings.push(`SOP "${title}" contains ${unresolved.length} unresolved reference(s): ${unresolved.join('; ')}`);
    }
    const sEff = parseComparableIsoDate(sop.effectiveDate) || docEffectiveDate;
    const sRev = parseComparableIsoDate(sop.reviewDate);
    const vLabel = cleanStr(sop.versionLabel, 60) || undefined;

    const saved = upsertEntity<CompanySop>(
      next.sops,
      (x) => {
        // Distinct explicit SOP codes always identify distinct SOPs even if titles match
        if (code && x.sopCode && normKey(x.sopCode) !== normKey(code)) return false;
        return (
          (Boolean(code) && Boolean(x.sopCode) && normKey(x.sopCode) === normKey(code)) ||
          normKey(x.title) === normKey(title) ||
          (x.aliases || []).some((a) => normKey(a) === normKey(title)) ||
          (aliases || []).some((a) => normKey(a) === normKey(x.title))
        );
      },
      () => ({
        id: newId(),
        entityType: 'sop',
        title,
        aliases,
        sopCode: code,
        description: cleanStr(sop.description, 1000) || undefined,
        purpose: cleanStr(sop.purpose, 400) || undefined,
        scope: cleanStr(sop.scope, 300) || undefined,
        departmentIds: deptIds,
        applicablePositionIds: posIds,
        applicableMemberIds: memIds,
        steps,
        requiredInputs: cleanStrArr(sop.requiredInputs),
        expectedOutputs: cleanStrArr(sop.expectedOutputs),
        relatedPolicyIds: relPolIds,
        responsiblePositionIds: respPosIds,
        accountablePositionIds: acctPosIds,
        requiredAuthorityRuleIds: authIds,
        reviewDate: sRev,
        versionLabel: vLabel,
        sourceDocumentId: doc.id,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : undefined,
        status: 'needs_review',
        ...baseProv('operational_info', sop.sourceLocation, sop.sourceExcerpt),
        effectiveDate: sEff,
        validFrom: sEff,
      }),
      (ex) => ({
        ...ex,
        title,
        aliases: aliases ? Array.from(new Set([...(ex.aliases || []), ...aliases])) : ex.aliases,
        sopCode: code || ex.sopCode,
        description: cleanStr(sop.description, 1000) || ex.description,
        purpose: cleanStr(sop.purpose, 400) || ex.purpose,
        scope: cleanStr(sop.scope, 300) || ex.scope,
        departmentIds: deptIds || ex.departmentIds,
        applicablePositionIds: posIds || ex.applicablePositionIds,
        applicableMemberIds: memIds || ex.applicableMemberIds,
        steps: steps.length ? steps : ex.steps,
        requiredInputs: cleanStrArr(sop.requiredInputs) || ex.requiredInputs,
        expectedOutputs: cleanStrArr(sop.expectedOutputs) || ex.expectedOutputs,
        relatedPolicyIds: relPolIds || ex.relatedPolicyIds,
        responsiblePositionIds: respPosIds || ex.responsiblePositionIds,
        accountablePositionIds: acctPosIds || ex.accountablePositionIds,
        requiredAuthorityRuleIds: authIds || ex.requiredAuthorityRuleIds,
        effectiveDate: sEff || ex.effectiveDate,
        reviewDate: sRev || ex.reviewDate,
        versionLabel: vLabel || ex.versionLabel,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : ex.unresolvedReferences,
        sourceLocation: cleanStr(sop.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(sop.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    registerSopKeys(saved);
  }

  // 1j. Approval Workflows (explicitly documented ONLY — never inferred from hierarchy; validates circular escalation)
  for (const wf of payload.approvalWorkflows || []) {
    const title = cleanStr(wf?.title, 200);
    if (!title) continue;
    const unresolved: string[] = [];
    let deptId: string | undefined;
    if (wf.departmentName) {
      deptId = deptIdByNormName.get(normKey(wf.departmentName));
      if (!deptId) unresolved.push(`Unresolved Department: "${cleanStr(wf.departmentName, 140)}"`);
    }
    const reqAuthIds = resolveRefsConservative(wf.requiredAuthorityTitles, authIdByNormTitle, 'AuthorityRule', unresolved);
    const relSopIds = resolveRefsConservative(wf.relatedSopCodesOrTitles, sopIdByKey, 'SOP', unresolved);
    const relPolIds = resolveRefsConservative(wf.relatedPolicyCodesOrTitles, policyIdByKey, 'Policy', unresolved);

    const steps: ApprovalWorkflowStep[] = (wf.steps || [])
      .map((st, idx) => {
        const action = cleanStr(st?.action, 300);
        if (!action) return null;
        const stepNum = typeof st.stepNumber === 'number' && Number.isFinite(st.stepNumber) ? st.stepNumber : idx + 1;
        const posRaw = cleanStr(st.approverPositionTitle, 140);
        const memRaw = cleanStr(st.approverMemberName, 140);
        const authRaw = cleanStr(st.authorityRuleTitle, 180);
        const approverPositionId = posRaw ? posIdByNormKey.get(normKey(posRaw)) : undefined;
        const approverMemberId = memRaw ? memberIdByNormKey.get(normKey(memRaw)) : undefined;
        const authorityRuleId = authRaw ? authIdByNormTitle.get(normKey(authRaw)) : undefined;
        if (posRaw && !approverPositionId) unresolved.push(`Unresolved Step ${stepNum} Approver Position: "${posRaw}"`);
        if (memRaw && !approverMemberId) unresolved.push(`Unresolved Step ${stepNum} Approver Member: "${memRaw}"`);
        if (authRaw && !authorityRuleId) unresolved.push(`Unresolved Step ${stepNum} AuthorityRule: "${authRaw}"`);
        const isAmbiguousApprover = Boolean(st.isAmbiguousApprover) || (!approverPositionId && !approverMemberId);
        if (isAmbiguousApprover) {
          warnings.push(`Approval Workflow "${title}" Step ${stepNum} has ambiguous or unresolved approver — requires human review.`);
        }
        return {
          stepNumber: stepNum,
          action,
          approverPositionId,
          approverMemberId,
          approverLabel: memRaw || posRaw || undefined,
          authorityRuleId,
          condition: cleanStr(st.condition, 240) || undefined,
          escalationTarget: cleanStr(st.escalationTarget, 200) || undefined,
          isFinalApproval: Boolean(st.isFinalApproval),
          isAmbiguousApprover,
        } as ApprovalWorkflowStep;
      })
      .filter((x): x is ApprovalWorkflowStep => Boolean(x))
      .sort((a, b) => a.stepNumber - b.stepNumber);

    const circularIndices = detectCircularApprovalStepIndices(steps);
    const hasCircularEscalation = circularIndices.size > 0;
    if (hasCircularEscalation) {
      const cycleDescriptions: string[] = [];
      steps.forEach((st, idx) => {
        if (circularIndices.has(idx)) {
          st.isCircularEscalation = true;
          st.isAmbiguousApprover = true;
          cycleDescriptions.push(
            `Step ${st.stepNumber} (${st.approverLabel || st.approverPositionId || st.approverMemberId || 'Unknown'} -> ${st.escalationTarget || 'Unknown'})`,
          );
        }
      });
      // Preserve original escalationTarget verbatim — NEVER destructively clear extracted data!
      unresolved.push(
        `Circular escalation conflict (${cycleDescriptions.join(', ')}) — original escalation targets preserved, requires explicit human correction.`,
      );
      warnings.push(
        `Detected circular escalation loop in Approval Workflow "${title}" (${cycleDescriptions.join(', ')}) — original escalation targets preserved and flagged for human review.`,
      );
    }
    if (unresolved.length) {
      warnings.push(`Approval Workflow "${title}" contains ${unresolved.length} unresolved reference(s): ${unresolved.join('; ')}`);
    }
    const wfEff = parseComparableIsoDate(wf.effectiveDate) || docEffectiveDate;
    const wfType = cleanStr(wf.workflowType, 80) || undefined;

    upsertEntity<ApprovalWorkflow>(
      next.approvalWorkflows,
      (x) => normKey(x.title) === normKey(title) && normKey(x.workflowType) === normKey(wfType),
      () => ({
        id: newId(),
        entityType: 'approval_workflow',
        title,
        description: cleanStr(wf.description, 800) || undefined,
        workflowType: wfType,
        scope: cleanStr(wf.scope, 300) || undefined,
        departmentId: deptId,
        triggerCondition: cleanStr(wf.triggerCondition, 300) || undefined,
        steps,
        requiredAuthorityRuleIds: reqAuthIds,
        escalationConditions: cleanStrArr(wf.escalationConditions),
        relatedSopIds: relSopIds,
        relatedPolicyIds: relPolIds,
        sourceDocumentId: doc.id,
        hasCircularEscalation: hasCircularEscalation || undefined,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : undefined,
        status: 'needs_review',
        ...baseProv('operational_info', wf.sourceLocation, wf.sourceExcerpt),
        effectiveDate: wfEff,
        validFrom: wfEff,
      }),
      (ex) => ({
        ...ex,
        description: cleanStr(wf.description, 800) || ex.description,
        scope: cleanStr(wf.scope, 300) || ex.scope,
        departmentId: deptId || ex.departmentId,
        triggerCondition: cleanStr(wf.triggerCondition, 300) || ex.triggerCondition,
        steps: steps.length ? steps : ex.steps,
        requiredAuthorityRuleIds: reqAuthIds || ex.requiredAuthorityRuleIds,
        escalationConditions: cleanStrArr(wf.escalationConditions) || ex.escalationConditions,
        relatedSopIds: relSopIds || ex.relatedSopIds,
        relatedPolicyIds: relPolIds || ex.relatedPolicyIds,
        effectiveDate: wfEff || ex.effectiveDate,
        hasCircularEscalation: hasCircularEscalation || hasCircularApprovalWorkflow(steps.length ? steps : ex.steps) || undefined,
        unresolvedReferences: unresolved.length ? Array.from(new Set(unresolved)) : ex.unresolvedReferences,
        sourceLocation: cleanStr(wf.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(wf.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // Flag overlapping active SOP/Policy version conflicts if any exist
  const overlapSops = detectOverlappingGovernanceIds(next.sops, companyId);
  if (overlapSops.size > 0) {
    warnings.push(`Detected ${overlapSops.size} overlapping active SOP version(s) — human review required.`);
  }
  const overlapPolicies = detectOverlappingGovernanceIds(next.policies, companyId);
  if (overlapPolicies.size > 0) {
    warnings.push(`Detected ${overlapPolicies.size} overlapping active Policy version(s) — human review required.`);
  }

  // 2. Brands (strictly distinct per brand name — never merge distinct brands/acronyms)
  const brandIdByAliasKey = new Map<string, string>();
  for (const existingB of next.brands) {
    if (existingB.companyId === companyId && existingB.status !== 'archived') {
      for (const ak of brandAliasKeys(existingB.name)) brandIdByAliasKey.set(ak, existingB.id);
    }
  }
  for (const b of payload.brands || []) {
    const name = cleanStr(b?.name, 140);
    if (!name) continue;
    const saved = upsertEntity<Brand>(
      next.brands,
      (x) => brandsSemanticallyMatch(x.name, name),
      () => ({
        id: newId(),
        entityType: 'brand',
        name,
        description: cleanStr(b.description, 1000) || undefined,
        positioning: cleanStr(b.positioning, 400) || undefined,
        tagline: cleanStr(b.tagline, 200) || undefined,
        targetMarket: cleanStr(b.targetMarket, 300) || undefined,
        channels: cleanStrArr(b.channels),
        status: 'needs_review',
        ...baseProv('brand_info', b.sourceLocation, b.sourceExcerpt, b.isHistorical),
      }),
      (ex) => ({
        ...ex,
        description: cleanStr(b.description, 1000) || ex.description,
        positioning: cleanStr(b.positioning, 400) || ex.positioning,
        tagline: cleanStr(b.tagline, 200) || ex.tagline,
        targetMarket: cleanStr(b.targetMarket, 300) || ex.targetMarket,
        channels: cleanStrArr(b.channels) || ex.channels,
        isHistorical: Boolean(ex.isHistorical || b.isHistorical),
        sourceLocation: cleanStr(b.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(b.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    for (const ak of brandAliasKeys(name)) brandIdByAliasKey.set(ak, saved.id);
    for (const ak of brandAliasKeys(saved.name)) brandIdByAliasKey.set(ak, saved.id);
  }

  const resolveBrandId = (brandName?: string): string | undefined => {
    for (const ak of brandAliasKeys(brandName)) {
      const hit = brandIdByAliasKey.get(ak);
      if (hit) return hit;
    }
    return undefined;
  };

  // 3. Products
  for (const p of payload.products || []) {
    const name = cleanStr(p?.name, 160);
    if (!name) continue;
    const isIdea = Boolean(p.isProposedIdea);
    const bId = resolveBrandId(p.brandName);
    upsertEntity<Product>(
      next.products,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        hasCompatibleNumericTokens(x.name, name) &&
        (singularCompactKey(x.name) === singularCompactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'product',
        brandId: bId,
        name,
        category: cleanStr(p.category, 120) || undefined,
        priceRange: cleanStr(p.priceRange, 120) || undefined,
        description: cleanStr(p.description, 1000) || undefined,
        keyBenefits: cleanStrArr(p.keyBenefits),
        differentiators: cleanStrArr(p.differentiators),
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'product_service', p.sourceLocation, p.sourceExcerpt, p.isHistorical),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        category: cleanStr(p.category, 120) || ex.category,
        priceRange: cleanStr(p.priceRange, 120) || ex.priceRange,
        description: cleanStr(p.description, 1000) || ex.description,
        keyBenefits: cleanStrArr(p.keyBenefits) || ex.keyBenefits,
        differentiators: cleanStrArr(p.differentiators) || ex.differentiators,
        status: isIdea ? 'proposed' : ex.status,
        informationClass: isIdea ? 'proposed_idea' : 'product_service',
        isHistorical: Boolean(ex.isHistorical || p.isHistorical),
        sourceLocation: cleanStr(p.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(p.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 4. Services
  for (const s of payload.services || []) {
    const name = cleanStr(s?.name, 160);
    if (!name) continue;
    const isIdea = Boolean(s.isProposedIdea);
    const bId = resolveBrandId(s.brandName);
    upsertEntity<Service>(
      next.services,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        hasCompatibleNumericTokens(x.name, name) &&
        (singularCompactKey(x.name) === singularCompactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'service',
        brandId: bId,
        name,
        category: cleanStr(s.category, 120) || undefined,
        deliveryModel: cleanStr(s.deliveryModel, 160) || undefined,
        pricingModel: cleanStr(s.pricingModel, 160) || undefined,
        description: cleanStr(s.description, 1000) || undefined,
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'product_service', s.sourceLocation, s.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        category: cleanStr(s.category, 120) || ex.category,
        deliveryModel: cleanStr(s.deliveryModel, 160) || ex.deliveryModel,
        pricingModel: cleanStr(s.pricingModel, 160) || ex.pricingModel,
        description: cleanStr(s.description, 1000) || ex.description,
        sourceLocation: cleanStr(s.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(s.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 5. Customer Segments
  for (const seg of payload.customerSegments || []) {
    const name = cleanStr(seg?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(seg.brandName);
    upsertEntity<CustomerSegment>(
      next.customerSegments,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.name) === compactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'customer_segment',
        brandId: bId,
        name,
        demographics: cleanStr(seg.demographics, 400) || undefined,
        behaviors: cleanStr(seg.behaviors, 400) || undefined,
        painPoints: cleanStrArr(seg.painPoints),
        buyingTriggers: cleanStrArr(seg.buyingTriggers),
        description: cleanStr(seg.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('customer_segment', seg.sourceLocation, seg.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        demographics: cleanStr(seg.demographics, 400) || ex.demographics,
        behaviors: cleanStr(seg.behaviors, 400) || ex.behaviors,
        painPoints: cleanStrArr(seg.painPoints) || ex.painPoints,
        buyingTriggers: cleanStrArr(seg.buyingTriggers) || ex.buyingTriggers,
        description: cleanStr(seg.description, 800) || ex.description,
        sourceLocation: cleanStr(seg.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(seg.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 6. Competitors
  for (const comp of payload.competitors || []) {
    const name = cleanStr(comp?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(comp.brandName);
    upsertEntity<Competitor>(
      next.competitors,
      (x) => normKey(x.name) === normKey(name),
      () => ({
        id: newId(),
        entityType: 'competitor',
        brandId: bId,
        name,
        marketPosition: cleanStr(comp.marketPosition, 300) || undefined,
        strengths: cleanStrArr(comp.strengths),
        weaknesses: cleanStrArr(comp.weaknesses),
        description: cleanStr(comp.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('company_fact', comp.sourceLocation, comp.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        marketPosition: cleanStr(comp.marketPosition, 300) || ex.marketPosition,
        strengths: cleanStrArr(comp.strengths) || ex.strengths,
        weaknesses: cleanStrArr(comp.weaknesses) || ex.weaknesses,
        description: cleanStr(comp.description, 800) || ex.description,
        extractedAt: now,
      }),
    );
  }

  // 7. Business Objectives
  for (const obj of payload.businessObjectives || []) {
    const title = cleanStr(obj?.title, 200);
    if (!title) continue;
    const bId = resolveBrandId(obj.brandName);
    upsertEntity<BusinessObjective>(
      next.businessObjectives,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.title) === compactKey(title) ||
          (x.documentId === doc.id && tokenJaccard(x.title, title) >= 0.65)),
      () => ({
        id: newId(),
        entityType: 'business_objective',
        brandId: bId,
        title,
        timeframe: cleanStr(obj.timeframe, 120) || undefined,
        priority: obj.priority === 'High' || obj.priority === 'Medium' || obj.priority === 'Low' ? obj.priority : undefined,
        targetSummary: cleanStr(obj.targetSummary, 300) || undefined,
        description: cleanStr(obj.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('business_objective', obj.sourceLocation, obj.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        timeframe: cleanStr(obj.timeframe, 120) || ex.timeframe,
        targetSummary: cleanStr(obj.targetSummary, 300) || ex.targetSummary,
        description: cleanStr(obj.description, 800) || ex.description,
        sourceLocation: cleanStr(obj.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(obj.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 8. Business Strategies
  for (const st of payload.businessStrategies || []) {
    const title = cleanStr(st?.title, 200);
    if (!title) continue;
    const isIdea = Boolean(st.isProposedIdea);
    const bId = resolveBrandId(st.brandName);
    upsertEntity<BusinessStrategy>(
      next.businessStrategies,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.title) === compactKey(title) ||
          (x.documentId === doc.id && tokenJaccard(x.title, title) >= 0.65)),
      () => ({
        id: newId(),
        entityType: 'business_strategy',
        brandId: bId,
        title,
        description: cleanStr(st.description, 1000) || undefined,
        strategicPillars: cleanStrArr(st.strategicPillars),
        channelFocus: cleanStrArr(st.channelFocus),
        constraints: cleanStrArr(st.constraints),
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'business_strategy', st.sourceLocation, st.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        description: cleanStr(st.description, 1000) || ex.description,
        strategicPillars: cleanStrArr(st.strategicPillars) || ex.strategicPillars,
        channelFocus: cleanStrArr(st.channelFocus) || ex.channelFocus,
        constraints: cleanStrArr(st.constraints) || ex.constraints,
        sourceLocation: cleanStr(st.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(st.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 9. Business Metrics
  for (const bm of payload.businessMetrics || []) {
    const name = cleanStr(bm?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(bm.brandName);
    upsertEntity<BusinessMetric>(
      next.businessMetrics,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.name) === compactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'business_metric',
        brandId: bId,
        name,
        unit: cleanStr(bm.unit, 60) || 'unit',
        direction: bm.direction === 'lower' ? 'lower' : 'higher',
        formula: cleanStr(bm.formula, 200) || undefined,
        dataSourceSystem: cleanStr(bm.dataSourceSystem, 120) || undefined,
        description: cleanStr(bm.description, 600) || undefined,
        status: 'needs_review',
        ...baseProv('business_metric', bm.sourceLocation, bm.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        unit: cleanStr(bm.unit, 60) || ex.unit,
        formula: cleanStr(bm.formula, 200) || ex.formula,
        description: cleanStr(bm.description, 600) || ex.description,
        extractedAt: now,
      }),
    );
  }

  // 10. Historical Performance Records (preserve exact numbers & dates; NEVER auto-verify!)
  for (const pr of payload.performanceRecords || []) {
    const metric = cleanStr(pr?.metric, 180);
    const val = typeof pr?.value === 'number' ? pr.value : Number(pr?.value);
    if (!metric || !Number.isFinite(val)) {
      if (metric) warnings.push(`Skipped performance record "${metric}" due to non-numeric value.`);
      continue;
    }
    const unit = cleanStr(pr.unit, 60) || 'unit';
    const periodStart = cleanStr(pr.periodStart, 32) || 'UNKNOWN';
    const periodEnd = cleanStr(pr.periodEnd, 32) || periodStart;
    const rawDesc = cleanStr(pr.description, 600);
    const isUnconfirmedAttr = Boolean(pr.isUnconfirmedAttribution) || UNCONFIRMED_DESC_RE.test(rawDesc);
    // Strict Governance (DEF-01): An unconfirmed-attribution financial record MUST NEVER be assigned a brandId.
    const bId = isUnconfirmedAttr ? undefined : resolveBrandId(pr.brandName);
    const resolvedBrandName = isUnconfirmedAttr
      ? undefined
      : bId
        ? next.brands.find((b) => b.id === bId)?.name || cleanStr(pr.brandName, 120) || undefined
        : cleanStr(pr.brandName, 120) || undefined;
    const unconfNote = isUnconfirmedAttr
      ? '[UNCONFIRMED ATTRIBUTION — requires verification]'
      : '';
    const desc = [rawDesc, unconfNote].filter(Boolean).join(' ');

    // Deduplicate deterministically within the SAME document while NEVER colliding an aggregate
    // (company-wide combined total) with a brand-scoped component record!
    const incomingIsAgg = !bId && AGGREGATE_METRIC_RE.test(`${metric} ${desc}`);
    upsertEntity<PerformanceRecord>(
      next.performanceRecords,
      (x) => {
        const existingIsAgg = Boolean(x.isAggregate) || (!x.brandId && AGGREGATE_METRIC_RE.test(`${x.metric} ${x.description || ''}`));
        if (existingIsAgg !== incomingIsAgg) return false;
        if (Boolean(x.brandId) !== Boolean(bId)) return false;
        return (
          x.periodStart === periodStart &&
          x.periodEnd === periodEnd &&
          compatibleBrand(x.brandId, bId) &&
          (x.documentId === doc.id
            ? x.value === val || compactKey(x.metric) === compactKey(metric) || tokenJaccard(x.metric, metric) >= 0.6
            : compactKey(x.metric) === compactKey(metric) && x.value === val)
        );
      },
      () => ({
        id: newId(),
        entityType: 'performance_record',
        brandId: bId,
        brandName: resolvedBrandName,
        metric,
        value: val,
        unit,
        periodStart,
        periodEnd,
        source: `${doc.fileName}${pr.sourceLocation ? ` (${pr.sourceLocation})` : ''}`,
        verificationStatus: 'needs_review',
        status: 'needs_review',
        isEstimate: Boolean(pr.isEstimate),
        description: desc || undefined,
        ...baseProv('historical_performance', pr.sourceLocation, pr.sourceExcerpt, true),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        brandName: ex.brandName || resolvedBrandName,
        value: val,
        unit,
        isEstimate: Boolean(pr.isEstimate),
        description: desc || ex.description,
        verificationStatus: ex.status === 'verified' ? 'verified' : 'needs_review',
        sourceLocation: cleanStr(pr.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(pr.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 11. Structured Document Findings (operational info, owner-approved decisions, proposed ideas, missing info, conflicts, and Phase D1.1 external business context)
  for (const fn of payload.findings || []) {
    const title = cleanStr(fn?.title, 200);
    const summary = cleanStr(fn?.summary, 1200);
    if (!title || !summary) continue;
    const infoClass: CompanyInformationClass = VALID_INFO_CLASSES.has(fn.informationClass)
      ? fn.informationClass
      : 'company_fact';
    const bId = resolveBrandId(fn.brandName);
    const initialStatus: CompanyVerificationStatus = infoClass === 'proposed_idea' ? 'proposed' : 'needs_review';

    // Phase D1.1 + D1.2: Multi-entity external context metadata, ambiguity/contradiction classification & non-fuzzy subject isolation
    const fnText = [title, summary, fn.sourceLocation, fn.sourceExcerpt].filter(Boolean).join(' | ');
    const fnCls = classifyExtractedItemEntityScope(fn, fnText, opts.primaryCompanyName, docEntityRegistry);
    const isExtFinding = fnCls.isExternalOrAmbiguous;
    const resolvedRole: CompanyEntityRole | undefined = isExtFinding
      ? 'related'
      : fn.entityRole;
    const resolvedScope: CompanyDataScope | undefined = isExtFinding
      ? 'external_context'
      : fn.dataScope;
    const rawFnSubject = cleanStr(fn.subjectCompanyName, 160) || fnCls.detectedSubjectName || undefined;
    const resolvedSubjectName =
      isExtFinding && rawFnSubject && opts.primaryCompanyName && doesSubjectMatchPrimaryCompany(rawFnSubject, opts.primaryCompanyName, docEntityRegistry.primaryAliases)
        ? undefined
        : rawFnSubject;
    const resolvedSubjectKey =
      cleanStr(fn.subjectCompanyKey, 160) ||
      (isExtFinding && resolvedSubjectName
        ? normalizeSubjectCompanyKey(resolvedSubjectName, 'related')
        : undefined);
    // Phase D2.8: When a finding has explicit `related_company_sop` or `related_company_policy`
    // AND a confirmed non-primary legal entity `subjectCompanyName` (never fuzzy-matched, never acronym-only),
    // correct `entityRole`/`dataScope` to `related/external_context` and record `contradictory_entity_metadata`
    // WITHOUT falsely overwriting `contextCategory` to `external_conflict` or `informationClass` to `conflicting_information`.
    const hasExplicitRelatedGovernanceCategory =
      fn.contextCategory === 'related_company_sop' || fn.contextCategory === 'related_company_policy';
    const hasConfirmedRelatedEntityIdentity = Boolean(
      resolvedSubjectName &&
      opts.primaryCompanyName &&
      !doesSubjectMatchPrimaryCompany(resolvedSubjectName, opts.primaryCompanyName, docEntityRegistry.primaryAliases) &&
      LEGAL_PREFIX_RE.test(resolvedSubjectName) &&
      !/^(?:PT|CV|UD|FA)\.?\s+[A-Z0-9]{2,5}$/.test(resolvedSubjectName),
    );
    const preserveRelatedGovernanceCategory = Boolean(
      fnCls.isContradictory &&
      hasExplicitRelatedGovernanceCategory &&
      hasConfirmedRelatedEntityIdentity &&
      infoClass !== 'conflicting_information',
    );
    if (preserveRelatedGovernanceCategory) {
      warnings.push(
        `Phase D2.8 Metadata Correction: Finding "${title}" had contradictory initial Gemini metadata (entityRole="${fn.entityRole ?? 'undefined'}", dataScope="${fn.dataScope ?? 'undefined'}") vs confirmed related entity "${resolvedSubjectName}"; corrected to related/external_context while preserving contextCategory="${fn.contextCategory}".`,
      );
    }

    const resolvedIdentityStatus: CompanyEntityIdentityStatus | undefined = preserveRelatedGovernanceCategory
      ? 'identified_external'
      : fn.entityIdentityStatus || fnCls.identityStatus;
    const resolvedInfoClass: CompanyInformationClass =
      fnCls.isContradictory && !preserveRelatedGovernanceCategory
        ? 'conflicting_information'
        : infoClass;
    const resolvedContextCategory: ExternalContextCategory | undefined =
      fnCls.isContradictory && !preserveRelatedGovernanceCategory
        ? 'external_conflict'
        : fn.contextCategory && VALID_EXTERNAL_CONTEXT_CATEGORIES.has(fn.contextCategory)
          ? fn.contextCategory
          : isExtFinding
            ? resolvedInfoClass === 'conflicting_information'
              ? 'external_conflict'
              : 'other'
            : undefined;
    const resolvedInterCompanyRelation = cleanStr(fn.interCompanyRelation, 120) || undefined;
    const mergedTags = Array.from(
      new Set([
        ...(fn.tags || []),
        ...fnCls.tags,
        ...(preserveRelatedGovernanceCategory ? ['contradictory_entity_metadata'] : []),
      ]),
    );
    const targetDataScope = resolveDataScope({ dataScope: resolvedScope });
    const targetEntityRole = resolveEntityRole({ entityRole: resolvedRole });

    upsertEntity<CompanyDocumentFinding>(
      next.documentFindings,
      (x) =>
        areDocumentFindingsSubstantivelySame(
          x,
          {
            documentId: doc.id,
            title,
            summary,
            informationClass: resolvedInfoClass,
            dataScope: targetDataScope,
            entityRole: targetEntityRole,
            subjectCompanyKey: resolvedSubjectKey,
            subjectCompanyName: resolvedSubjectName,
            contextCategory: resolvedContextCategory,
            brandId: bId,
          },
          {
            primaryCompanyName: opts.primaryCompanyName,
            primaryAliases: docEntityRegistry.primaryAliases,
          },
        ),
      () => ({
        id: newId(),
        entityType: 'document_finding',
        entityRole: resolvedRole,
        dataScope: resolvedScope,
        subjectCompanyKey: resolvedSubjectKey,
        subjectCompanyName: resolvedSubjectName,
        contextCategory: resolvedContextCategory,
        interCompanyRelation: resolvedInterCompanyRelation,
        entityIdentityStatus: resolvedIdentityStatus,
        tags: mergedTags.length ? mergedTags : undefined,
        brandId: bId,
        title,
        summary,
        description: summary,
        periodLabel: cleanStr(fn.periodLabel, 80) || undefined,
        relatedEntities: cleanStrArr(fn.relatedEntities),
        status: initialStatus,
        ...baseProv(resolvedInfoClass, fn.sourceLocation, fn.sourceExcerpt, fn.isHistorical || resolvedInfoClass === 'historical_performance'),
      }),
      (ex) => ({
        ...ex,
        entityRole: resolvedRole ?? ex.entityRole,
        dataScope: resolvedScope ?? ex.dataScope,
        subjectCompanyKey: resolvedSubjectKey ?? ex.subjectCompanyKey,
        subjectCompanyName: resolvedSubjectName ?? ex.subjectCompanyName,
        contextCategory: resolvedContextCategory ?? ex.contextCategory,
        interCompanyRelation: resolvedInterCompanyRelation ?? ex.interCompanyRelation,
        entityIdentityStatus: resolvedIdentityStatus ?? ex.entityIdentityStatus,
        tags: mergedTags.length ? Array.from(new Set([...(ex.tags || []), ...mergedTags])) : ex.tags,
        summary,
        description: summary,
        periodLabel: cleanStr(fn.periodLabel, 80) || ex.periodLabel,
        relatedEntities: cleanStrArr(fn.relatedEntities) || ex.relatedEntities,
        isHistorical: fn.isHistorical ?? ex.isHistorical,
        sourceLocation: cleanStr(fn.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(fn.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // Non-Destructive Post-Merge Reconciliation for Omitted / Unsupported Records:
  // NEVER blindly delete records omitted by Gemini!
  // - If document content did NOT change (`!contentChanged`): preserve omitted records intact (LLM variance protection).
  // - If document content DID change (`contentChanged`): preserve multi-source records; preserve sole-source records
  //   and flag them `needs_review` with `'needs_review_source_changed'` so user can review explicitly.
  let preservedOmittedCount = 0;
  let flaggedUnsupportedCount = 0;
  let preservedMultiSourceCount = 0;

  if (opts.isReprocess && priorDocEntityIds.size > 0) {
    for (const key of ALL_ENTITY_COLLECTION_KEYS) {
      const arr = next[key] as AnyCompanyKnowledgeEntity[];
      for (const item of arr) {
        if (!priorDocEntityIds.has(item.id) || matchedEntityIds.has(item.id)) continue;
        const hasOtherSource =
          (item.documentId && item.documentId !== doc.id) ||
          (item.additionalSourceIds || []).some((sid) => sid !== doc.id);

        if (!contentChanged) {
          preservedOmittedCount += 1;
        } else if (hasOtherSource) {
          preservedMultiSourceCount += 1;
        } else {
          flaggedUnsupportedCount += 1;
          item.status = 'needs_review';
          if (item.entityType === 'performance_record') item.verificationStatus = 'needs_review';
          item.tags = Array.from(new Set([...(item.tags || []), 'needs_review_source_changed']));
          item.updatedAt = now;
          item.history = [
            ...(item.history || []),
            {
              ts: now,
              action: 'status_changed',
              actor: 'Workflow Core (Reconciliation)',
              note: `Document "${doc.fileName}" content changed and this record was not present in the latest extraction; preserved and flagged for user review.`,
            },
          ];
        }
      }
    }
    if (flaggedUnsupportedCount > 0) {
      warnings.push(
        `${flaggedUnsupportedCount} existing record(s) from "${doc.fileName}" were not found after document content changed; preserved and flagged Needs Review.`,
      );
    }
  }

  // Deterministic Anti-Double-Counting Aggregate Classification on PerformanceRecords
  reconcilePerformanceAggregates(next, companyId);

  // Rebuild company-scoped BM25 chunks deterministically (ZERO orphan chunks!)
  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = otherCompanyChunks;
  const rebuiltChunks = buildCompanyKnowledgeChunks(next, companyId);
  next.chunks = [...otherCompanyChunks, ...rebuiltChunks];

  // Update document summary counters & truthful completeness status (Phase A2)
  const extractedCount = createdCount + updatedCount + stagedUpdateCount;
  const docChunkCount = rebuiltChunks.filter((c) => c.documentId === doc.id && c.parentEntityType === 'company_document').length;
  const completeness: DocumentProcessingCompleteness | undefined = opts.completeness
    ? { ...opts.completeness, indexedChunkCount: docChunkCount }
    : undefined;
  const isPartial = Boolean(completeness && !completeness.isComplete);
  const docIdx = next.documents.findIndex((d) => d.id === doc.id);
  if (docIdx >= 0) {
    next.documents[docIdx] = {
      ...next.documents[docIdx],
      ingestionStatus: isPartial ? 'partially_processed' : 'indexed',
      processingStage: 'completed',
      processingCompleteness: completeness || {
        totalSections: next.documents[docIdx].extractedSections?.length || 1,
        processedSections: next.documents[docIdx].extractedSections?.length || 1,
        failedSections: 0,
        totalBatches: 1,
        completedBatches: 1,
        failedBatches: 0,
        indexedChunkCount: docChunkCount,
        isComplete: true,
      },
      extractedItemCount: extractedCount,
      indexedAt: now,
      lastProcessedAt: now,
      updatedAt: now,
      warnings: Array.from(new Set([...(next.documents[docIdx].warnings || []), ...warnings])),
    };
  }

  const reconciliation: DocumentReconciliationSummary = {
    matchedCount: updatedCount,
    createdCount,
    stagedUpdateCount,
    identicalVerifiedCount,
    preservedOmittedCount,
    flaggedUnsupportedCount,
    preservedMultiSourceCount,
    contentChanged,
  };
  const conflicts = detectCompanyConflicts(next, companyId);
  return {
    nextState: next,
    extractedCount,
    createdCount,
    updatedCount,
    stagedUpdateCount,
    reconciliation,
    conflicts,
    warnings,
    activatedPrimaryAliases: partitioned.activatedPrimaryAliases,
  };
}

/* ==================== END-TO-END ORCHESTRATED UPLOAD & REPROCESS ==================== */

export async function ingestCompanyDocument(params: {
  state: CompanyKnowledgeState;
  companyId: string;
  primaryCompanyName?: string;
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array;
  aiSettings: AiSettings;
  onProgress?: (p: DocumentProgressUpdate) => void;
  persist?: boolean;
  /** Optional explicit temporal/version metadata (Phase A3) */
  documentDate?: string;
  effectiveDate?: string;
  documentFamilyId?: string;
  /** Optional injectable batch extractor for deterministic testing (Phase A2) */
  batchExtractor?: BatchExtractorFn;
  maxBatchChars?: number;
}): Promise<DocumentLearningResult> {
  const { state, companyId, fileName, mimeType, bytes, aiSettings, onProgress } = params;
  const persist = params.persist !== false;
  const now = new Date().toISOString();
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!companyId?.trim()) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings,
      errors: ['No active company selected. Please select or create a company first.'],
    };
  }

  onProgress?.({ stage: 'validating', percent: 10, detail: `Validating ${fileName}...` });
  onProgress?.({ stage: 'extracting', percent: 25, detail: `Extracting text & structure from ${fileName}...` });

  const ext: DocumentExtractionResult = await extractDocumentContent({ fileName, mimeType, bytes });
  warnings.push(...ext.warnings);
  if (!ext.ok) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings,
      errors: [ext.error || 'Document extraction failed.'],
    };
  }

  const temporalHints = extractDocumentTemporalHints(ext.rawText);
  const resolvedEffectiveDate = parseComparableIsoDate(params.effectiveDate) || temporalHints.effectiveDate;
  const resolvedDocumentDate = parseComparableIsoDate(params.documentDate) || temporalHints.documentDate;

  // Reuse existing document record ONLY if identical contentHash OR same fileName with unverified mutable doc.
  // Phase A1/A3 Guard: NEVER destructively overwrite an existing verified document's rawText when contentHash changed!
  const sameHashDoc = state.documents.find(
    (d) =>
      d.companyId === companyId &&
      d.status !== 'archived' &&
      d.status !== 'superseded' &&
      d.contentHash === ext.contentHash,
  );
  const sameNameDoc = !sameHashDoc
    ? state.documents.find(
        (d) =>
          d.companyId === companyId &&
          d.status !== 'archived' &&
          d.status !== 'superseded' &&
          d.fileName.toLowerCase() === fileName.toLowerCase(),
      )
    : undefined;

  const preserveOldDocAsSeparateVersion = Boolean(
    sameNameDoc &&
      sameNameDoc.contentHash !== ext.contentHash &&
      (sameNameDoc.status === 'verified' || Boolean(sameNameDoc.effectiveDate)),
  );
  const existingDoc = sameHashDoc || (preserveOldDocAsSeparateVersion ? undefined : sameNameDoc);
  const docId = existingDoc ? existingDoc.id : newId();
  const srcId = existingDoc?.sourceId || `ck-src-${docId}`;
  const isReprocess = Boolean(existingDoc);
  const familyId =
    params.documentFamilyId ||
    existingDoc?.documentFamilyId ||
    sameNameDoc?.documentFamilyId ||
    sameNameDoc?.id ||
    docId;

  const docRecord: CompanyDocument = {
    id: docId,
    companyId,
    entityType: 'company_document',
    title: fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || fileName,
    fileName,
    format: ext.format,
    mimeType,
    sizeBytes: bytes.byteLength,
    contentHash: ext.contentHash,
    rawText: ext.rawText,
    extractedSections: ext.sections,
    unreadableLocations: ext.unreadableLocations.length ? ext.unreadableLocations : existingDoc?.unreadableLocations,
    sourceId: srcId,
    sourceType: 'company_document',
    status: existingDoc?.status === 'verified' ? 'verified' : 'needs_review',
    ingestionStatus: 'processing',
    processingStage: 'understanding',
    documentDate: resolvedDocumentDate || existingDoc?.documentDate,
    effectiveDate: resolvedEffectiveDate || existingDoc?.effectiveDate,
    validFrom: resolvedEffectiveDate || existingDoc?.validFrom,
    documentFamilyId: familyId,
    supersedesDocId: preserveOldDocAsSeparateVersion ? sameNameDoc?.id : existingDoc?.supersedesDocId,
    lifecycleStatus: preserveOldDocAsSeparateVersion ? 'draft' : existingDoc?.lifecycleStatus || 'active',
    warnings,
    errors: [],
    createdAt: existingDoc?.createdAt || now,
    updatedAt: now,
    version: existingDoc
      ? (existingDoc.version || 1) + 1
      : preserveOldDocAsSeparateVersion && sameNameDoc
        ? (sameNameDoc.version || 1) + 1
        : 1,
    reprocessCount: existingDoc ? (existingDoc.reprocessCount || 0) + 1 : 0,
    history: [
      ...(existingDoc?.history || []),
      {
        ts: now,
        action: isReprocess ? 'reprocessed' : 'created',
        actor: 'User Upload',
        note: `${fileName} (${ext.format.toUpperCase()})${preserveOldDocAsSeparateVersion ? ` — new version preserving prior doc ${sameNameDoc?.id}` : ''}`,
      },
    ],
  };

  const sourceRecord: CompanyKnowledgeSource = {
    id: srcId,
    companyId,
    entityType: 'knowledge_source',
    name: fileName,
    sourceKind: 'company_document',
    documentId: docId,
    sourceType: 'company_document',
    effectiveDate: docRecord.effectiveDate,
    status: 'needs_review',
    createdAt: existingDoc?.createdAt || now,
    updatedAt: now,
    version: docRecord.version,
  };

  onProgress?.({ stage: 'understanding', percent: 45, detail: 'Analyzing document in bounded batches with Gemini...' });
  const gemRes = await extractCompanyKnowledgeBatched({
    docName: fileName,
    sections: ext.sections,
    rawText: ext.rawText,
    aiSettings,
    primaryCompanyName: params.primaryCompanyName,
    batchExtractor: params.batchExtractor,
    maxBatchChars: params.maxBatchChars,
  });
  warnings.push(...gemRes.warnings);
  if (!gemRes.ok || !gemRes.data) {
    errors.push(...(gemRes.errors.length ? gemRes.errors : ['Semantic extraction failed.']));
    // Preserve uploaded document even if Gemini failed so user can retry reprocessing later!
    const failedDoc: CompanyDocument = {
      ...docRecord,
      ingestionStatus: 'failed',
      processingStage: 'failed',
      processingCompleteness: gemRes.completeness,
      warnings,
      errors,
    };
    const nextFail = normalizeCompanyKnowledgeState(state);
    const idx = nextFail.documents.findIndex((d) => d.id === failedDoc.id);
    if (idx >= 0) nextFail.documents[idx] = failedDoc;
    else nextFail.documents.push(failedDoc);
    if (persist) await saveCompanyKnowledgeState(nextFail);
    onProgress?.({ stage: 'failed', percent: 100, detail: errors[0] });
    return {
      ok: false,
      document: failedDoc,
      state: nextFail,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      stagedUpdateCount: 0,
      completeness: gemRes.completeness,
      conflicts: [],
      warnings,
      errors,
    };
  }

  onProgress?.({ stage: 'validating_schema', percent: 75, detail: 'Validating schema, provenance & verified-record protection...' });
  const merged = applyExtractedKnowledgeToState(state, {
    companyId,
    document: docRecord,
    source: sourceRecord,
    payload: gemRes.data,
    primaryCompanyName: params.primaryCompanyName,
    now,
    isReprocess,
    previousContentHash: existingDoc?.contentHash,
    completeness: gemRes.completeness,
  });
  warnings.push(...merged.warnings);
  errors.push(...gemRes.errors);

  onProgress?.({ stage: 'persisting', percent: 88, detail: 'Persisting to local Company Knowledge IndexedDB...' });
  if (persist) {
    const saveRes = await saveCompanyKnowledgeState(merged.nextState);
    if (!saveRes.ok) {
      errors.push(saveRes.error || 'Failed to persist Company Knowledge state.');
      onProgress?.({ stage: 'failed', percent: 100, detail: errors[0] });
      return {
        ok: false,
        document: docRecord,
        state,
        extractedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        stagedUpdateCount: 0,
        completeness: gemRes.completeness,
        conflicts: merged.conflicts,
        warnings,
        errors,
      };
    }
  }

  onProgress?.({ stage: 'indexing', percent: 96, detail: 'Indexing searchable Company Knowledge chunks...' });
  const finalDoc = merged.nextState.documents.find((d) => d.id === docId);
  onProgress?.({
    stage: 'completed',
    percent: 100,
    detail: gemRes.partial
      ? `Partially processed (${gemRes.completeness.completedBatches}/${gemRes.completeness.totalBatches} batches): ${merged.extractedCount} items.`
      : `Completed: ${merged.extractedCount} items (${merged.createdCount} new, ${merged.updatedCount} updated, ${merged.stagedUpdateCount} staged for review).`,
  });

  return {
    ok: true,
    document: finalDoc,
    state: merged.nextState,
    extractedCount: merged.extractedCount,
    createdCount: merged.createdCount,
    updatedCount: merged.updatedCount,
    stagedUpdateCount: merged.stagedUpdateCount,
    reconciliation: merged.reconciliation,
    completeness: finalDoc?.processingCompleteness || gemRes.completeness,
    conflicts: merged.conflicts,
    warnings: Array.from(new Set(warnings)),
    errors,
  };
}

/** Reprocesses an already-uploaded document using its preserved `rawText` (zero duplicate records). */
export async function reprocessCompanyDocument(params: {
  state: CompanyKnowledgeState;
  companyId: string;
  primaryCompanyName?: string;
  documentId: string;
  aiSettings: AiSettings;
  onProgress?: (p: DocumentProgressUpdate) => void;
  persist?: boolean;
}): Promise<DocumentLearningResult> {
  const { state, companyId, documentId, aiSettings, onProgress, persist = true } = params;
  const doc = state.documents.find((d) => d.id === documentId && d.companyId === companyId);
  if (!doc || !doc.rawText?.trim()) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings: [],
      errors: ['Original document text is not available for reprocessing.'],
    };
  }
  const now = new Date().toISOString();
  const updatedDoc: CompanyDocument = {
    ...doc,
    ingestionStatus: 'processing',
    processingStage: 'understanding',
    reprocessCount: (doc.reprocessCount || 0) + 1,
    updatedAt: now,
    history: [
      ...(doc.history || []),
      { ts: now, action: 'reprocessed', actor: 'User Action', note: `Reprocess #${(doc.reprocessCount || 0) + 1}` },
    ],
  };
  const source: CompanyKnowledgeSource =
    state.sources.find((s) => s.id === doc.sourceId) || {
      id: doc.sourceId || `ck-src-${doc.id}`,
      companyId,
      entityType: 'knowledge_source',
      name: doc.fileName,
      sourceKind: 'company_document',
      documentId: doc.id,
      sourceType: 'company_document',
      status: 'needs_review',
      createdAt: doc.createdAt,
      updatedAt: now,
      version: doc.version,
    };

  onProgress?.({ stage: 'understanding', percent: 45, detail: `Re-analyzing ${doc.fileName} in bounded batches with Gemini...` });
  const gemRes = await extractCompanyKnowledgeBatched({
    docName: doc.fileName,
    sections: doc.extractedSections,
    rawText: doc.rawText,
    aiSettings,
    primaryCompanyName: params.primaryCompanyName,
  });
  if (!gemRes.ok || !gemRes.data) {
    return {
      ok: false,
      document: doc,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      stagedUpdateCount: 0,
      completeness: gemRes.completeness,
      conflicts: [],
      warnings: gemRes.warnings,
      errors: gemRes.errors.length ? gemRes.errors : ['Reprocessing failed.'],
    };
  }

  onProgress?.({ stage: 'validating_schema', percent: 75, detail: 'Deduplicating & merging records...' });
  const merged = applyExtractedKnowledgeToState(state, {
    companyId,
    document: updatedDoc,
    source,
    payload: gemRes.data,
    primaryCompanyName: params.primaryCompanyName,
    now,
    isReprocess: true,
    previousContentHash: doc.contentHash,
    completeness: gemRes.completeness,
  });

  onProgress?.({ stage: 'persisting', percent: 90, detail: 'Saving updated Company Knowledge...' });
  if (persist) await saveCompanyKnowledgeState(merged.nextState);
  const finalDoc = merged.nextState.documents.find((d) => d.id === doc.id);
  onProgress?.({ stage: 'completed', percent: 100, detail: `Reprocessed: ${merged.updatedCount} updated, ${merged.createdCount} new, ${merged.stagedUpdateCount} staged.` });

  return {
    ok: true,
    document: finalDoc,
    state: merged.nextState,
    extractedCount: merged.extractedCount,
    createdCount: merged.createdCount,
    updatedCount: merged.updatedCount,
    stagedUpdateCount: merged.stagedUpdateCount,
    reconciliation: merged.reconciliation,
    completeness: finalDoc?.processingCompleteness || gemRes.completeness,
    conflicts: merged.conflicts,
    warnings: Array.from(new Set([...gemRes.warnings, ...merged.warnings])),
    errors: gemRes.errors,
  };
}

/* ==================== SAFE DOCUMENT & RECORD MANAGEMENT ==================== */

const ALL_ENTITY_COLLECTION_KEYS = [
  'companyProfiles',
  'departments',
  'positions',
  'reportingRelationships',
  'members',
  'memberAssignments',
  'authorityRules',
  'sops',
  'policies',
  'approvalWorkflows',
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
] as const;

/** Lists all extracted Company Knowledge records traceable back to a specific documentId. */
export function getRecordsByDocumentId(
  state: CompanyKnowledgeState,
  companyId: string,
  documentId: string,
): AnyCompanyKnowledgeEntity[] {
  const out: AnyCompanyKnowledgeEntity[] = [];
  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = state[key] as AnyCompanyKnowledgeEntity[];
    for (const item of arr) {
      if (
        item.companyId === companyId &&
        (item.documentId === documentId || (item.additionalSourceIds || []).includes(documentId))
      ) {
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * Safely archives a document:
 * - Marks the document `status: 'archived'`.
 * - Archives ONLY records whose sole source is `documentId`.
 * - Preserves records that also have other supporting sources (`additionalSourceIds`) by detaching `documentId`.
 */
export function archiveCompanyDocumentSafe(
  prevState: CompanyKnowledgeState,
  companyId: string,
  documentId: string,
  actorName = 'User',
): { nextState: CompanyKnowledgeState; archivedRecords: number; preservedMultiSourceRecords: number } {
  const now = new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  let archivedRecords = 0;
  let preservedMultiSourceRecords = 0;

  for (const doc of next.documents) {
    if (doc.companyId === companyId && doc.id === documentId) {
      doc.status = 'archived';
      doc.updatedAt = now;
      doc.history = [...(doc.history || []), { ts: now, action: 'archived', actor: actorName, note: 'Document archived by user' }];
    }
  }

  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = next[key] as AnyCompanyKnowledgeEntity[];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (item.companyId !== companyId) continue;
      const isPrimary = item.documentId === documentId;
      const hasInAdditional = (item.additionalSourceIds || []).includes(documentId);
      if (!isPrimary && !hasInAdditional) continue;

      const otherSources = [
        ...(isPrimary ? [] : item.documentId ? [item.documentId] : []),
        ...(item.additionalSourceIds || []).filter((id) => id !== documentId),
      ];
      if (otherSources.length > 0) {
        // Safe preservation: record is still backed by another document
        item.documentId = otherSources[0];
        item.additionalSourceIds = otherSources.slice(1);
        item.updatedAt = now;
        item.history = [
          ...(item.history || []),
          { ts: now, action: 'updated', actor: actorName, note: `Detached archived document ${documentId}; preserved via other source(s)` },
        ];
        preservedMultiSourceRecords += 1;
      } else {
        item.status = 'archived';
        if (item.entityType === 'performance_record') item.verificationStatus = 'archived';
        item.updatedAt = now;
        item.history = [
          ...(item.history || []),
          { ts: now, action: 'archived', actor: actorName, note: `Archived with sole source document ${documentId}` },
        ];
        archivedRecords += 1;
      }
    }
  }

  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, companyId)];
  return { nextState: next, archivedRecords, preservedMultiSourceRecords };
}

/** Explicit user verification status update across any Company Knowledge record (never called by AI). */
export function updateCompanyRecordStatus(
  prevState: CompanyKnowledgeState,
  companyId: string,
  entityType: CompanyEntityType,
  entityId: string,
  nextStatus: CompanyVerificationStatus,
  userName: string,
): CompanyKnowledgeState {
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  const now = new Date().toISOString();

  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = next[key] as AnyCompanyKnowledgeEntity[];
    const idx = arr.findIndex((x) => x.companyId === companyId && x.entityType === entityType && x.id === entityId);
    if (idx >= 0) {
      const updated = promoteEntityVerificationStatus(arr[idx], nextStatus, { role: 'user', userName });
      updated.history = [
        ...(arr[idx].history || []),
        {
          ts: now,
          action: nextStatus === 'verified' ? 'verified' : 'status_changed',
          actor: userName,
          note: `Status set to ${nextStatus}`,
        },
      ];
      arr[idx] = updated;
      break;
    }
  }

  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, companyId)];
  return next;
}

/**
 * Phase A1 & A3: Explicit human resolution of a staged KnowledgeUpdateCandidate.
 * - `confirm_update`: preserves prior version as `superseded` (immutable history), creates a new
 *   verified version linked via `supersedesId` / `supersededById` with revisionSnapshots and audit log.
 * - `reject_update` / `keep_existing`: keeps existing authoritative fact untouched and marks candidate rejected.
 * - `defer`: marks candidate deferred for later review without modifying authoritative records.
 */
export function resolveKnowledgeUpdateCandidate(
  prevState: CompanyKnowledgeState,
  params: {
    companyId: string;
    candidateId: string;
    action: 'confirm_update' | 'reject_update' | 'keep_existing' | 'defer';
    actorName: string;
    note?: string;
    now?: string;
  },
): {
  ok: boolean;
  nextState: CompanyKnowledgeState;
  candidate?: KnowledgeUpdateCandidate;
  supersededEntityId?: string;
  newVersionEntityId?: string;
  error?: string;
} {
  const actor = (params.actorName || '').trim();
  if (!actor) {
    return { ok: false, nextState: prevState, error: 'Explicit human actorName is required to resolve knowledge updates.' };
  }
  const now = params.now || new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  const candidates = next.pendingUpdates || [];
  const candIdx = candidates.findIndex(
    (c) => c.id === params.candidateId && c.companyId === params.companyId,
  );
  if (candIdx < 0) {
    return { ok: false, nextState: prevState, error: 'Update candidate not found for this company.' };
  }

  const cand = candidates[candIdx];

  if (params.action === 'defer') {
    cand.status = 'deferred';
    cand.resolutionAction = 'defer';
    cand.resolvedAt = now;
    cand.resolvedBy = actor;
    cand.resolutionNote = params.note;
    return { ok: true, nextState: next, candidate: cand };
  }

  if (params.action === 'reject_update' || params.action === 'keep_existing') {
    cand.status = 'rejected';
    cand.resolutionAction = params.action;
    cand.resolvedAt = now;
    cand.resolvedBy = actor;
    cand.resolutionNote = params.note || (params.action === 'keep_existing' ? 'Kept existing authoritative fact' : 'Rejected incoming update');
    // Append audit entry on target entity without mutating its substantive fields or verification status
    for (const key of ALL_ENTITY_COLLECTION_KEYS) {
      const arr = next[key] as AnyCompanyKnowledgeEntity[];
      const target = arr.find((x) => x.companyId === params.companyId && x.id === cand.targetEntityId);
      if (target) {
        target.history = [
          ...(target.history || []),
          {
            ts: now,
            action: 'update_rejected',
            actor,
            note: `Rejected update from ${cand.incomingDocumentName || 'incoming source'} (${params.action})${params.note ? `: ${params.note}` : ''}`,
          },
        ];
        break;
      }
    }
    return { ok: true, nextState: next, candidate: cand };
  }

  // action === 'confirm_update'
  let targetArr: AnyCompanyKnowledgeEntity[] | null = null;
  let targetIdx = -1;
  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = next[key] as AnyCompanyKnowledgeEntity[];
    const idx = arr.findIndex(
      (x) => x.companyId === params.companyId && x.id === cand.targetEntityId && x.entityType === cand.entityType,
    );
    if (idx >= 0) {
      targetArr = arr;
      targetIdx = idx;
      break;
    }
  }
  if (!targetArr || targetIdx < 0) {
    return { ok: false, nextState: prevState, error: 'Target authoritative entity not found.' };
  }

  const oldEntity = targetArr[targetIdx];
  const newEntityId = newId();
  const effectiveDate = cand.incomingEffectiveDate || oldEntity.effectiveDate;
  const validBoundary = cand.incomingEffectiveDate || now.slice(0, 10);

  // 1. Preserve old entity as immutable `superseded` historical version
  const oldSnapshot = buildEntitySnapshot(oldEntity);
  const supersededOld: AnyCompanyKnowledgeEntity = {
    ...oldEntity,
    status: 'superseded',
    isHistorical: true,
    validTo: oldEntity.validTo || validBoundary,
    supersededById: newEntityId,
    updatedAt: now,
    history: [
      ...(oldEntity.history || []),
      {
        ts: now,
        action: 'superseded',
        actor,
        note: `Superseded by version ${(oldEntity.version || 1) + 1} (${newEntityId}) from ${cand.incomingDocumentName || 'confirmed update'}${params.note ? `: ${params.note}` : ''}`,
      },
    ],
  };
  if (supersededOld.entityType === 'performance_record') {
    supersededOld.verificationStatus = 'superseded';
  }
  targetArr[targetIdx] = supersededOld;

  // 2. Create new authoritative verified version linked to old version
  const newVersionNum = (oldEntity.version || 1) + 1;
  const newEntity: AnyCompanyKnowledgeEntity = {
    ...oldEntity,
    ...(cand.proposedChanges as Record<string, unknown>),
    id: newEntityId,
    status: 'verified',
    isHistorical: false,
    version: newVersionNum,
    verifiedBy: actor,
    verifiedAt: now,
    createdAt: now,
    updatedAt: now,
    effectiveDate,
    validFrom: effectiveDate || now.slice(0, 10),
    validTo: undefined,
    supersedesId: oldEntity.id,
    supersededById: undefined,
    documentId: cand.incomingDocumentId || oldEntity.documentId,
    documentName: cand.incomingDocumentName || oldEntity.documentName,
    sourceLocation: cand.incomingSourceLocation || oldEntity.sourceLocation,
    sourceExcerpt: cand.incomingSourceExcerpt || oldEntity.sourceExcerpt,
    revisionSnapshots: [
      ...(oldEntity.revisionSnapshots || []),
      {
        version: oldEntity.version || 1,
        ts: now,
        actor,
        reason: params.note || cand.reason,
        effectiveDate: oldEntity.effectiveDate,
        documentId: oldEntity.documentId,
        documentName: oldEntity.documentName,
        snapshot: oldSnapshot,
      },
    ],
    history: [
      ...(oldEntity.history || []),
      {
        ts: now,
        action: 'update_confirmed',
        actor,
        note: `Confirmed update replacing v${oldEntity.version || 1} (${oldEntity.id}) from ${cand.incomingDocumentName || 'incoming source'}${effectiveDate ? ` (effective ${effectiveDate})` : ''}`,
      },
    ],
  } as AnyCompanyKnowledgeEntity;
  if (newEntity.entityType === 'performance_record') {
    newEntity.verificationStatus = 'verified';
  }
  targetArr.push(newEntity);

  // 3. Mark candidate confirmed
  cand.status = 'confirmed';
  cand.resolutionAction = 'confirm_update';
  cand.resolvedAt = now;
  cand.resolvedBy = actor;
  cand.resolutionNote = params.note;
  cand.supersededEntityId = oldEntity.id;
  cand.newVersionEntityId = newEntityId;

  // 4. Rebuild company-scoped chunks deterministically
  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== params.companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, params.companyId)];

  return {
    ok: true,
    nextState: next,
    candidate: cand,
    supersededEntityId: oldEntity.id,
    newVersionEntityId: newEntityId,
  };
}

/**
 * Phase A3: Explicitly confirms that `newDocId` supersedes `oldDocId`.
 * Both original documents remain preserved in storage; `oldDocId` is marked `superseded`
 * (historically retrievable) and linked bidirectionally with `newDocId`.
 */
export function confirmDocumentSupersession(
  prevState: CompanyKnowledgeState,
  params: {
    companyId: string;
    oldDocId: string;
    newDocId: string;
    actorName: string;
    note?: string;
    now?: string;
  },
): { ok: boolean; nextState: CompanyKnowledgeState; error?: string } {
  const actor = (params.actorName || '').trim();
  if (!actor) {
    return { ok: false, nextState: prevState, error: 'Explicit human actorName is required to confirm document supersession.' };
  }
  const now = params.now || new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  const oldDoc = next.documents.find((d) => d.companyId === params.companyId && d.id === params.oldDocId);
  const newDoc = next.documents.find((d) => d.companyId === params.companyId && d.id === params.newDocId);
  if (!oldDoc || !newDoc) {
    return { ok: false, nextState: prevState, error: 'Both old and new documents must exist within the same company.' };
  }
  if (oldDoc.id === newDoc.id) {
    return { ok: false, nextState: prevState, error: 'Cannot supersede a document with itself.' };
  }

  const familyId = oldDoc.documentFamilyId || newDoc.documentFamilyId || oldDoc.id;
  oldDoc.documentFamilyId = familyId;
  oldDoc.status = 'superseded';
  oldDoc.lifecycleStatus = 'superseded';
  oldDoc.isHistorical = true;
  oldDoc.supersededByDocId = newDoc.id;
  oldDoc.validTo = newDoc.effectiveDate || now.slice(0, 10);
  oldDoc.updatedAt = now;
  oldDoc.history = [
    ...(oldDoc.history || []),
    { ts: now, action: 'superseded', actor, note: `Superseded by "${newDoc.fileName}" (${newDoc.id})${params.note ? `: ${params.note}` : ''}` },
  ];

  newDoc.documentFamilyId = familyId;
  newDoc.supersedesDocId = oldDoc.id;
  newDoc.lifecycleStatus = 'active';
  newDoc.status = 'verified';
  newDoc.verifiedBy = actor;
  newDoc.verifiedAt = now;
  newDoc.updatedAt = now;
  newDoc.history = [
    ...(newDoc.history || []),
    { ts: now, action: 'verified', actor, note: `Confirmed as active version superseding "${oldDoc.fileName}" (${oldDoc.id})` },
  ];

  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== params.companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, params.companyId)];
  return { ok: true, nextState: next };
}

/* ==================== DETERMINISTIC ANTI-DOUBLE-COUNTING FINANCIAL AGGREGATION ==================== */

const AGGREGATE_METRIC_RE =
  /\b(combined|total|gabungan|keseluruhan|all\s+shops?|all\s+brands?|company[- ]?wide|konsolidasi|consolidated|overall)\b/i;

const UNCONFIRMED_DESC_RE =
  /\b(unconfirmed|not\s+(?:explicitly\s+)?confirmed|belum\s+terkonfirmasi|belum\s+dipastikan|attribution\s+uncertain)\b/i;

/**
 * Classifies every active PerformanceRecord for `companyId` into:
 * - `source_actual` (individual brand/shop component record)
 * - `source_reported_aggregate` (combined/consolidated total reported in document; linked to its `componentRecordIds` when sum matches!)
 * - `estimated` (forecast/estimate)
 * - `unconfirmed` (unconfirmed attribution or value)
 *
 * Guarantees aggregate totals are explicitly tagged `isAggregate = true` so neither UI rollups
 * nor Workflow Agent financial analysis can ever double-count an aggregate with its components.
 */
export function reconcilePerformanceAggregates(state: CompanyKnowledgeState, companyId: string): void {
  // 1. Enforce unconfirmed-attribution governance & deduplicate duplicate unconfirmed records (DEF-01)
  const seenUnconfirmed = new Set<string>();
  for (const r of state.performanceRecords) {
    if (r.companyId !== companyId || r.status === 'archived') continue;
    const textSignal = `${r.metric} ${r.description || ''}`;
    if (UNCONFIRMED_DESC_RE.test(textSignal)) {
      r.brandId = undefined;
      r.brandName = undefined;
      const uKey = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}|${r.value}`;
      if (seenUnconfirmed.has(uKey)) {
        r.status = 'archived';
        continue;
      }
      seenUnconfirmed.add(uKey);
    }
  }

  const active = state.performanceRecords.filter((r) => r.companyId === companyId && r.status !== 'archived');
  const byPeriodUnit = new Map<string, PerformanceRecord[]>();
  for (const r of active) {
    const k = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}`;
    const arr = byPeriodUnit.get(k) || [];
    arr.push(r);
    byPeriodUnit.set(k, arr);
  }

  for (const [, group] of byPeriodUnit.entries()) {
    const brandComponents = group.filter(
      (r) => Boolean(r.brandId) && !AGGREGATE_METRIC_RE.test(r.metric),
    );
    const componentSum = brandComponents.reduce((s, r) => s + r.value, 0);

    for (const r of group) {
      const textSignal = `${r.metric} ${r.description || ''}`;
      const isUnconfirmed = UNCONFIRMED_DESC_RE.test(textSignal);
      const isLexicalAggregate = !r.brandId && AGGREGATE_METRIC_RE.test(textSignal);
      const matchesComponentSum =
        !r.brandId &&
        brandComponents.length >= 2 &&
        Math.abs(r.value - componentSum) <= Math.max(1, Math.abs(componentSum) * 0.0001);

      const isAgg = Boolean(isLexicalAggregate || matchesComponentSum);
      r.isAggregate = isAgg;
      if (isAgg && matchesComponentSum) {
        r.componentRecordIds = brandComponents.map((c) => c.id);
      } else if (!isAgg) {
        r.componentRecordIds = undefined;
      }

      let nature: PerformanceRecordNature;
      if (r.isEstimate) nature = 'estimated';
      else if (isUnconfirmed) nature = 'unconfirmed';
      else if (isAgg) nature = 'source_reported_aggregate';
      else nature = 'source_actual';
      r.recordNature = nature;
    }
  }
}

export interface SafeFinancialPeriodSummary {
  periodStart: string;
  periodEnd: string;
  unit: string;
  /** Authoritative period total computed WITHOUT double-counting aggregates + components */
  safeTotal: number;
  /** Sum of individual component records (0 if only an aggregate exists for this period) */
  componentSum: number;
  /** Source-reported aggregate value if present in document */
  reportedAggregate?: number;
  /** True if reportedAggregate matches componentSum within rounding tolerance */
  aggregateMatchesComponents?: boolean;
  componentCount: number;
  excludedAggregateCount: number;
  includesUnconfirmed: boolean;
  includesEstimate: boolean;
}

/**
 * Deterministic financial rollup across PerformanceRecords that NEVER double-counts
 * aggregate totals (`isAggregate === true`) together with their individual components.
 */
export function summarizeCompanyPerformanceNoDoubleCount(
  records: readonly PerformanceRecord[],
  opts?: { metricFilter?: RegExp; excludeUnconfirmed?: boolean; excludeEstimates?: boolean },
): {
  grandTotal: number;
  excludedAggregateCount: number;
  periods: SafeFinancialPeriodSummary[];
} {
  const filtered = records.filter((r) => {
    if (r.status === 'archived') return false;
    if (opts?.metricFilter && !opts.metricFilter.test(r.metric)) return false;
    if (opts?.excludeUnconfirmed && r.recordNature === 'unconfirmed') return false;
    if (opts?.excludeEstimates && (r.isEstimate || r.recordNature === 'estimated')) return false;
    return true;
  });

  const byPeriodUnit = new Map<string, PerformanceRecord[]>();
  for (const r of filtered) {
    const k = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}`;
    const arr = byPeriodUnit.get(k) || [];
    arr.push(r);
    byPeriodUnit.set(k, arr);
  }

  const periods: SafeFinancialPeriodSummary[] = [];
  let grandTotal = 0;
  let totalExcludedAggs = 0;

  for (const [, group] of byPeriodUnit.entries()) {
    const components = group.filter((r) => !r.isAggregate);
    const aggregates = group.filter((r) => r.isAggregate);
    const componentSum = components.reduce((s, r) => s + r.value, 0);
    const reportedAggregate = aggregates[0]?.value;

    let safeTotal: number;
    let excludedAggregateCount = 0;
    if (components.length > 0) {
      // Use individual component sum as ground truth; exclude aggregate records from summation!
      safeTotal = componentSum;
      excludedAggregateCount = aggregates.length;
    } else if (aggregates.length > 0) {
      // No individual components exist for this period -> use single reported aggregate
      safeTotal = aggregates[0].value;
      excludedAggregateCount = Math.max(0, aggregates.length - 1);
    } else {
      safeTotal = 0;
    }

    const aggregateMatchesComponents =
      components.length > 0 && reportedAggregate !== undefined
        ? Math.abs(reportedAggregate - componentSum) <= Math.max(1, Math.abs(componentSum) * 0.0001)
        : undefined;

    grandTotal += safeTotal;
    totalExcludedAggs += excludedAggregateCount;
    periods.push({
      periodStart: group[0].periodStart,
      periodEnd: group[0].periodEnd,
      unit: group[0].unit,
      safeTotal,
      componentSum,
      reportedAggregate,
      aggregateMatchesComponents,
      componentCount: components.length,
      excludedAggregateCount,
      includesUnconfirmed: group.some((r) => r.recordNature === 'unconfirmed'),
      includesEstimate: group.some((r) => r.isEstimate || r.recordNature === 'estimated'),
    });
  }

  periods.sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  return { grandTotal, excludedAggregateCount: totalExcludedAggs, periods };
}
