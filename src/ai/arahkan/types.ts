/**
 * ARAHKAN — Strategic Thinking Module: Typed Data Model
 *
 * Strictly governed:
 * - 6 explicit information statuses (confirmed, proposed, assumption, needs_confirmation, rejected, archived).
 * - 7 ARAHKAN stages (A-R-A-H-K-A-N).
 * - Dedicated IndexedDB namespace (`creative-workflow-arahkan-v1`), zero fabricated data.
 */
import type { KnowledgeConflict, KnowledgeSourceReference } from '../companyKnowledge/types';

export type ArahkanInfoStatus =
  | 'confirmed'
  | 'proposed'
  | 'assumption'
  | 'needs_confirmation'
  | 'rejected'
  | 'archived';

export type ArahkanStage =
  | 'A_audit'
  | 'R_recognize'
  | 'A_analyze'
  | 'H_highlight'
  | 'K_kpi'
  | 'A_arrange'
  | 'N_navigate';

export type ArahkanSessionStatus =
  | 'discovery'
  | 'analysis'
  | 'strategy_development'
  | 'decision_review'
  | 'approved'
  | 'archived';

export type StrategicScopeCategory =
  | 'Business Strategy'
  | 'Brand Strategy'
  | 'Marketing Strategy'
  | 'Campaign Strategy'
  | 'Customer Acquisition'
  | 'Customer Retention'
  | 'Product and Market Development'
  | 'Brand Communication'
  | 'Digital Marketing Strategy'
  | 'Business Growth and Performance'
  | string;

export type InterventionType =
  | 'Business Process Improvement'
  | 'Brand Strategy Development'
  | 'Brand Repositioning'
  | 'Marketing Strategy'
  | 'Campaign Development'
  | 'Customer Experience Improvement'
  | 'Product Communication'
  | 'Channel Optimization'
  | 'Retention Strategy'
  | 'Market Expansion'
  | string;

export type DecisionStatus = 'proposed' | 'under_review' | 'approved' | 'rejected' | 'superseded';

export type CampaignNecessityDecision = 'yes' | 'no' | 'not_yet';
export type AssessmentReviewStatus = 'draft' | 'reviewed' | 'approved';

export type FactLedgerClass =
  | 'VERIFIED_FACT'
  | 'NEEDS_REVIEW'
  | 'HISTORICAL_FACT'
  | 'PROPOSED'
  | 'HYPOTHESIS'
  | 'MISSING_INFORMATION'
  | 'STRATEGIC_RECOMMENDATION';

export type ReadinessDimensionKey =
  | 'business_objective_clarity'
  | 'business_market_info'
  | 'audience_understanding'
  | 'product_service_readiness'
  | 'brand_readiness'
  | 'operational_capacity'
  | 'creative_production_capacity'
  | 'budget_availability'
  | 'kpi_measurement_readiness'
  | 'channel_distribution_readiness';

export type ReadinessStatus = 'READY' | 'PARTIALLY_READY' | 'NOT_READY' | 'UNKNOWN';

export interface ReadinessDimensionItem {
  key: ReadinessDimensionKey;
  label: string;
  status: ReadinessStatus;
  evidence: string;
  missingRequirements: string[];
  updatedBy?: 'ai' | 'user';
}

export interface CampaignNecessityGate {
  campaignNecessity: CampaignNecessityDecision;
  recommendedByAi?: CampaignNecessityDecision;
  decisionRationale: string;
  originalAiRationale?: string;
  rationaleSource?: 'ai_recommendation' | 'user_edited';
  rationaleEditedBy?: string;
  rationaleEditedAt?: string;
  supportingEvidence: string[];
  unresolvedQuestions: string[];
  readinessPrerequisites: string[];
  decisionTimestamp: string;
  assessmentStatus: AssessmentReviewStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  userOverrideNote?: string;
}

export type ArahkanScopeMode = 'entire_portfolio' | 'single_brand' | 'multi_brand';

export interface ArahkanScopeSelection {
  mode: ArahkanScopeMode;
  selectedBrandIds: string[];
  selectedBrandNames: string[];
  excludedHistoricalBrands?: string[];
}

export interface ArahkanFactItem {
  id: string;
  kind: 'fact' | 'observation' | 'assumption' | 'missing_info';
  /** Phase 3 7-class Fact Ledger classification */
  ledgerClass?: FactLedgerClass;
  label: string;
  detail: string;
  status: ArahkanInfoStatus;
  source: string;
  /** Structured provenance from Company Knowledge (never overwritten by AI hypotheses) */
  sourceRef?: string;
  entityRef?: string;
  verificationStatus?: string;
  brandScope?: string;
  financialRecordNature?: string;
  fromCompanyKnowledge?: boolean;
  createdAt: string;
}

export interface GuidedQuestion {
  id: string;
  topic: string;
  question: string;
  reason: string;
  priority: 'critical' | 'important' | 'optional';
  answered: boolean;
  answer?: string;
  skipped?: boolean;
  createdAt: string;
}

export interface ArahkanMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  ts: string;
  stage: ArahkanStage;
  sourceReferences?: KnowledgeSourceReference[];
}

export interface FrameworkSelection {
  name: string;
  whyThisFramework: string;
  whatItAnalyzes: string;
  requiredInformation: string;
  limitations: string;
  resultingInsight: string;
}

export interface AudienceInsights {
  segments: string[];
  needsAndPainPoints: string[];
  purchaseMotivations: string[];
  decisionFactors: string[];
  journeyNotes: string;
  status: ArahkanInfoStatus;
}

export interface SituationAnalysis {
  situationSummary: string;
  problemStatement: string;
  problemCategory: StrategicScopeCategory;
  recommendedInterventionType: InterventionType;
  interventionRationale: string;
  /** Phase 3 explicit Marketing vs Non-Marketing intervention analysis */
  marketingVsNonMarketingAnalysis?: string;
  /** Phase 3 first-class Campaign Necessity Gate */
  campaignNecessityGate?: CampaignNecessityGate;
  /** Phase 3 10-dimension Readiness Assessment */
  readinessAssessment?: ReadinessDimensionItem[];
  rootCauseHypotheses: { hypothesis: string; evidence: string; status: ArahkanInfoStatus }[];
  opportunities: { item: string; status: ArahkanInfoStatus }[];
  risks: { item: string; mitigation: string; status: ArahkanInfoStatus }[];
  selectedFrameworks: FrameworkSelection[];
  audienceInsights?: AudienceInsights;
  limitationsNote: string;
  generatedAt: string;
  sourceReferences: KnowledgeSourceReference[];
  conflicts: KnowledgeConflict[];
}

export interface StrategicObjectiveItem {
  id: string;
  group: 'business' | 'brand' | 'marketing';
  objective: string;
  priority: 'High' | 'Medium' | 'Low';
  timeHorizon: string;
  constraints: string;
  status: ArahkanInfoStatus;
}

export interface StrategyOption {
  id: string;
  tier: 'recommended' | 'alternative_a' | 'alternative_b';
  title: string;
  interventionType: InterventionType;
  positioningOrDirection: string;
  keyMessages: string[];
  channelStrategy: string[];
  strategicRationale: string;
  expectedOutcome: string;
  requiredResources: string;
  advantages: string[];
  limitations: string[];
  risks: string[];
  dependencies: string[];
  measurementApproach: string;
  status: ArahkanInfoStatus;
}

export interface KpiMeasurementItem {
  id: string;
  group: 'business' | 'brand' | 'marketing' | 'campaign' | 'operational' | 'creative_production';
  name: string;
  definition?: string;
  requiredData?: string;
  baseline: string;
  target: string;
  /** Optional AI-suggested numeric benchmark; NEVER persisted as a confirmed business target */
  proposedBenchmark?: string;
  unit: string;
  measurementMethod: string;
  dataSource: string;
  attributionLimitations: string;
  status: ArahkanInfoStatus;
}

export interface StrategicInitiative {
  id: string;
  title: string;
  description: string;
  priority: 'High' | 'Medium' | 'Low';
  dependencies: string[];
  requiredResources: string;
  budgetConsideration: string;
  recommendedTimeline: string;
  executionRisks: string[];
  status: ArahkanInfoStatus;
}

export interface EvaluationFramework {
  evaluationMethod: string;
  reviewCadence: string;
  performanceIndicators: string[];
  riskMonitoring: string[];
  adjustmentCriteria: string[];
  strategicAlternativesNote: string;
  status: ArahkanInfoStatus;
}

export interface StrategyDevelopmentResult {
  objectives: StrategicObjectiveItem[];
  options: StrategyOption[];
  kpis: KpiMeasurementItem[];
  actionPlan: StrategicInitiative[];
  budgetConsiderations: string;
  evaluationFramework: EvaluationFramework;
  generatedAt: string;
  sourceReferences: KnowledgeSourceReference[];
}

export interface DecisionRevisionEntry {
  ts: string;
  fromStatus: DecisionStatus;
  toStatus: DecisionStatus;
  actor: string;
  rationale: string;
}

export interface StrategicDecision {
  id: string;
  title: string;
  selectedStrategyId: string;
  selectedStrategyTitle: string;
  selectedInterventionType: InterventionType;
  status: DecisionStatus;
  rationale: string;
  owner: string;
  decisionDate?: string;
  supportingAnalysisSummary: string;
  relatedAlternativeIds: string[];
  revisionHistory: DecisionRevisionEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface StrategicBriefSection {
  number: number;
  key: string;
  title: string;
  content: string;
  status: ArahkanInfoStatus;
}

/** 16-section Strategic Brief generated from an ARAHKAN session */
export interface StrategicBrief {
  id: string;
  version: number;
  title: string;
  approvedDecisionId?: string;
  sections: StrategicBriefSection[];
  sourceReferences: KnowledgeSourceReference[];
  generatedAt: string;
  updatedAt: string;
}

export type ArahkanDeliverableType =
  | 'strategic_assessment'
  | 'strategic_recommendation'
  | 'business_strategy_proposal'
  | 'work_plan'
  | 'executive_summary'
  | 'management_presentation';

export interface ArahkanDeliverableRecord {
  id: string;
  type: ArahkanDeliverableType;
  title: string;
  version: number;
  status: 'draft' | 'approved';
  approvedBy?: string;
  approvedAt?: string;
  sourceSessionId: string;
  sourceApprovedDecisionId?: string;
  sourceWorkPlanId?: string;
  sections: StrategicBriefSection[];
  assumptions: string[];
  missingInformation: string[];
  /** Populated when type === 'management_presentation' via existing Presentation Generator */
  presentation?: {
    presentationId: string;
    fileName: string;
    slideCount: number;
    revision: number;
    outputFilePath?: string;
    pptxBase64?: string;
  };
  generatedAt: string;
  updatedAt: string;
}

export interface HandoverRecord {
  id: string;
  projectId: string;
  projectName: string;
  approvedDecisionId: string;
  briefVersion: number;
  confirmedBy: string;
  handedOverAt: string;
  targetChannel?: 'planning' | 'workflow_agent';
  status: 'active' | 'feedback_received';
}

export interface FinalReportFeedbackRef {
  projectId: string;
  projectName: string;
  projectStatus: string;
  closureDate?: string;
  approvedBudget?: number;
  actualExpenditure: number;
  kpiSummary: { name: string; target?: number; actual?: number; unit: string; status: string }[];
  lessonsLearned: string;
  importedAt: string;
}

export interface ArahkanAuditEvent {
  id: string;
  ts: string;
  stage: ArahkanStage;
  actor: 'user' | 'agent' | 'system';
  text: string;
}

export type WorkPlanType = 'department' | 'project';

export type WorkPlanPeriod =
  | '30_days'
  | '60_days'
  | '90_days'
  | 'quarterly'
  | 'semi_annual'
  | 'annual'
  | 'custom';

export type WorkPlanApprovalStatus = 'draft' | 'reviewed' | 'approved';

export interface WorkPlanActivity {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  timeline: string;
  milestone?: string;
  pic: string;
  resources: string;
  budgetNote: string;
  status: ArahkanInfoStatus;
}

export interface WorkPlanProgram {
  id: string;
  title: string;
  priority: 'High' | 'Medium' | 'Low';
  objective: string;
  activities: WorkPlanActivity[];
  status: ArahkanInfoStatus;
}

export interface ArahkanWorkPlan {
  id: string;
  planType: WorkPlanType;
  departmentName?: string;
  period: WorkPlanPeriod;
  periodLabel: string;
  title: string;
  objective: string;
  strategicPriorities: string[];
  programs: WorkPlanProgram[];
  milestones: { name: string; targetTiming: string; status: ArahkanInfoStatus }[];
  kpis: { name: string; target: string; unit: string; owner: string; status: ArahkanInfoStatus }[];
  budgetSummary: string;
  resourceSummary: string;
  risks: { risk: string; mitigation: string; status: ArahkanInfoStatus }[];
  assumptions: string[];
  missingInformation: string[];
  clarificationQuestions: string[];
  approvalStatus: WorkPlanApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  sourceStrategyId?: string;
  generatedAt: string;
  updatedAt: string;
}

export interface ArahkanSession {
  id: string;
  title: string;
  problemDescription: string;
  problemCategory: StrategicScopeCategory;
  companyId?: string;
  brandId?: string;
  /** Phase 3 Multi-Brand / Business Scope Selector */
  scope?: ArahkanScopeSelection;
  /** Phase 3 First-class Campaign Necessity Gate (user-editable; AI never sets approved) */
  campaignNecessityGate?: CampaignNecessityGate;
  /** Phase 3 10-dimension Readiness Assessment (user-editable) */
  readinessAssessment?: ReadinessDimensionItem[];
  status: ArahkanSessionStatus;
  currentStage: ArahkanStage;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  messages: ArahkanMessage[];
  guidedQuestions: GuidedQuestion[];
  facts: ArahkanFactItem[];
  analysis?: SituationAnalysis;
  strategy?: StrategyDevelopmentResult;
  /** Structured Department or Project Work Plan produced from ARAHKAN strategic direction */
  workPlan?: ArahkanWorkPlan;
  decisions: StrategicDecision[];
  brief?: StrategicBrief;
  /** Management deliverables compiled from this session's single source of truth */
  deliverables?: ArahkanDeliverableRecord[];
  handovers: HandoverRecord[];
  feedbackRefs: FinalReportFeedbackRef[];
  sourceReferences: KnowledgeSourceReference[];
  conflicts: KnowledgeConflict[];
  auditTrail: ArahkanAuditEvent[];
}

export interface ArahkanState {
  schemaVersion: 1;
  updatedAt: string;
  sessions: ArahkanSession[];
}
