import type { PresentationAttachmentSummary } from './ai/presentation/types';

export type Lang = 'en' | 'id';
export type Priority = 'Low' | 'Medium' | 'High';
export type Origin = 'assigned' | 'self';
export type Status =
  | 'assessment'
  | 'drafting'
  | 'in_review'
  | 'revision'
  | 'rejected'
  | 'executing'
  | 'completed'
  | 'cancelled';
export type Direction = 'higher' | 'lower';
export type Decision = 'Pending' | 'Approved' | 'Revision' | 'Rejected';
export type ActivityStatus = 'not_started' | 'in_progress' | 'completed' | 'on_hold' | 'cancelled' | 'descoped';

export type KpiCategory = 'deliverable' | 'production' | 'distribution' | 'awareness' | 'engagement' | 'business';
export type KpiGroup = 'business' | 'marketing' | 'conversion' | 'operational' | 'deliverable';

export type DataStatus = 'confirmed' | 'derived' | 'proposed' | 'recommended' | 'estimated' | 'needs_confirmation';
export type DataAuthorityLevel =
  | 'user_confirmed'
  | 'database_kb'
  | 'deterministic_calculation'
  | 'ai_recommended'
  | 'ai_assumption'
  | 'needs_confirmation'
  /** Legacy aliases kept for non-destructive backward compatibility */
  | 'deterministic_logic'
  | 'ai_generated';

export type FieldEditor = 'user' | 'agent' | 'system';

export interface Kpi {
  id: string;
  name: string;
  target?: number;
  unit: string;
  method: string;
  direction: Direction;
  category?: KpiCategory;
  /** 5-group executive KPI classification (Business, Marketing, Conversion, Operational, Deliverable) */
  kpiGroup?: KpiGroup;
  /** Optional measurement period (e.g. "14 hari"), data source, responsible PIC, authority & AI rationale */
  period?: string;
  dataSource?: string;
  pic?: string;
  status?: DataStatus;
  authority?: DataAuthorityLevel;
  rationale?: string;
  confirmedAt?: string;
  editedBy?: FieldEditor;
  /** Separated KPI readiness metadata (preserves user-confirmed target even when baseline/method/period need confirmation) */
  baseline?: string;
  baselineStatus?: DataStatus;
  measurementPeriodStatus?: DataStatus;
  methodStatus?: DataStatus;
  dataSourceStatus?: DataStatus;
  actual?: number;
  notes?: string;
}

/* ---------- Structured Project Facts (agent memory; user-provided facts are the single source of truth) ---------- */
export type KeyDateKey = 'projectStart' | 'prepStart' | 'prepEnd' | 'shootStart' | 'shootEnd' | 'editingTarget' | 'videoReady' | 'publish';

export interface FieldProvenanceEntry {
  value: string;
  dataType?: string;
  source?: string;
  sourceProjectId?: string;
  sourceSessionId?: string;
  updatedAt: string;
  confirmedAt?: string;
  editedBy?: FieldEditor;
  sourceType:
    | 'user_brief'
    | 'user_update'
    | 'user_manual_edit'
    | 'database_kb'
    | 'inferred'
    | 'proposed'
    | 'deterministic'
    | 'ai_recommended'
    | 'ai_assumption';
  authority?: DataAuthorityLevel;
  status: DataStatus;
}

export interface FieldChangeRecord {
  id: string;
  field: string;
  previousValue: string;
  newValue: string;
  sourceOfChange:
    | 'user_brief'
    | 'user_update'
    | 'user_manual_edit'
    | 'user_correction'
    | 'user_clarification'
    | 'deterministic_engine'
    | 'ai_assistant';
  timestamp: string;
  confirmationStatus: DataStatus;
  editedBy?: FieldEditor;
}

export interface StructuredDeliverable {
  id: string;
  name: string;
  quantity: number;
  format: string;
  specs: string;
  duration?: string;
  dimensions?: string;
  resolution?: string;
  fileFormat?: string;
  channel: string;
  deadline: string;
  pic: string;
  status: DataStatus;
  authority?: DataAuthorityLevel;
  /** Distinguishes user-confirmed specs from AI-recommended default specs (Proposed) */
  specsStatus?: DataStatus;
  specsAuthority?: DataAuthorityLevel;
  relatedActivityId?: string;
  milestoneId?: string;
}

export type RiskLevel = 'Low' | 'Medium' | 'High';

export interface RiskRegisterItem {
  id: string;
  description: string;
  probability: RiskLevel;
  impact: RiskLevel;
  mitigation: string;
  pic: string;
  status: 'open' | 'mitigated' | 'monitoring';
  authority?: DataAuthorityLevel;
}

export type TeamRoleCategory = 'owner' | 'lead' | 'brand_pic' | 'production';

export interface TeamRoleSpec {
  role: string;
  person?: string;
  category?: TeamRoleCategory;
  responsibility?: string;
  assignedActivities?: string[];
  assignedDeliverables?: string[];
  status?: DataStatus;
  authority?: DataAuthorityLevel;
  source?: string;
}

export type TimelineGapKind =
  | 'waiting_period'
  | 'approval_period'
  | 'buffer'
  | 'holiday_break'
  | 'scheduled_idle_period';

export interface TimelineGap {
  id: string;
  startDate: string;
  endDate: string;
  calendarDays: number;
  workingDays: number;
  afterActivityId: string;
  afterActivity: string;
  beforeActivityId: string;
  beforeActivity: string;
  kind: TimelineGapKind;
  reason: string;
  holidays?: string[];
}

export interface BudgetAllocationSpec {
  category: string;
  amount: number;
  description?: string;
}

export interface KpiSpec {
  name: string;
  target?: number;
  unit: string;
  category: KpiCategory;
  method?: string;
  period?: string;
  pic?: string;
  authority?: DataAuthorityLevel;
  status?: DataStatus;
}

export interface PicAssignment {
  id: string;
  name: string;
  role: string; // e.g. "PIC Brand"
  brands: string[];
}
export interface TalentGroup {
  kind: 'external' | 'internal';
  count?: number;
  feePerPerson?: number;
  paid: boolean;
}
export type InfoClass =
  | 'CONFIRMED'
  | 'AVAILABLE'
  | 'INFERRED'
  | 'ASSUMPTION'
  | 'NEEDS_CONFIRMATION'
  | 'CONFLICT';

export type ClarificationPriority = 'critical' | 'important' | 'optional';

export type AssessmentSectionKey =
  | 'background'
  | 'business_context'
  | 'objective'
  | 'audience'
  | 'creative_strategy'
  | 'marketing_strategy'
  | 'scope_deliverables'
  | 'action_plan'
  | 'production_requirements'
  | 'timeline'
  | 'budget'
  | 'team_pic'
  | 'distribution_plan'
  | 'kpi_results'
  | 'risks_dependencies';

export interface SectionAssessment {
  key: AssessmentSectionKey;
  label: string;
  applicable: boolean;
  classification: InfoClass;
  summary: string;
  source?: string;
}

export type ClarificationStatus = 'open' | 'answered' | 'resolved' | 'reopened';

export interface ClarificationAnswerRecord {
  id: string;
  answeredAt: string;
  rawAnswer: string;
  extractedSummary: string;
  mappedFields: string[];
  authority: DataAuthorityLevel;
}

export interface ClarificationQuestion {
  id: string;
  code: string;
  topic: string;
  priority: ClarificationPriority;
  question: string;
  fieldKey: AssessmentSectionKey;
  status: 'open' | 'asked' | 'answered' | 'deferred' | 'resolved' | 'reopened';
  semanticKey?: string;
  referencedDates?: string[];
}

export interface BatchClarification {
  batchNumber: number;
  generatedAt: string;
  sections: SectionAssessment[];
  critical: ClarificationQuestion[];
  important: ClarificationQuestion[];
  optional: ClarificationQuestion[];
  suppressedCount: number;
  readyForDrafting: boolean;
}

export interface FactClarification {
  id: string;
  code: string;
  question: string;
  status: ClarificationStatus;
  createdAt: string;
  semanticKey?: string;
  referencedDates?: string[];
  fieldKey?: AssessmentSectionKey | string;
  answeredAt?: string;
  resolvedAt?: string;
  resolvedByAnswer?: string;
  resolvedFields?: string[];
  reopenedAt?: string;
  reopenReason?: string;
  answerHistory?: ClarificationAnswerRecord[];
}
export interface ProjectFacts {
  createdOn: string; // YYYY-MM-DD: proposal creation date (reference for past-date checks)
  projectTitle?: string;
  projectType?: string;
  department?: string;
  priority?: Priority;
  projectLead?: string;
  projectOwner?: string;
  postProductionPic?: string;
  assignments: PicAssignment[];
  teamRoles?: TeamRoleSpec[];
  crewCount?: number;
  talents: TalentGroup[];
  keyDates: Partial<Record<KeyDateKey, string>>; // all user-confirmed fixed constraints
  shootDays?: number;
  deliverable?: { count: number; durationMinutes: number };
  deliverableNotes?: string;
  deliverablesList?: string[];
  deliverables?: StructuredDeliverable[];
  productSummary?: string;
  problemStatement?: string;
  objectivesList?: string[];
  creativeDirection?: string;
  targetAudience?: string;
  expectedOutcome?: string;
  includedScope?: string;
  excludedScope?: string;
  swot?: SwotAnalysis;
  strategicApproach?: string;
  strategicRationale?: string;
  businessContext?: string;
  kpiTargetsNote?: string;
  kpiSpecs?: KpiSpec[];
  channels: string[];
  equipment: string[];
  additionalEquipmentCost?: number;
  transportCost?: number;
  mealPerPersonPerDay?: number;
  mealDays?: number;
  budgetCeiling?: number; // only set when the user explicitly states a ceiling
  budgetEstimateRequested?: boolean;
  budgetAllocations?: BudgetAllocationSpec[];
  risks?: string[];
  fieldProvenance?: Record<string, FieldProvenanceEntry>;
  fieldChangeHistory?: FieldChangeRecord[];
  notes: { ts: string; text: string }[]; // verbatim user statements (nothing is ever discarded)
  clarifications: FactClarification[];
  clarificationTracker?: Record<
    string,
    {
      id?: string;
      code: string;
      semanticKey?: string;
      status: 'open' | 'asked' | 'answered' | 'deferred' | 'resolved' | 'reopened';
      askedAt: string;
      answeredAt?: string;
      resolvedAt?: string;
      reopenedAt?: string;
      lastAnswer?: string;
    }
  >;
  clarificationBatchesAsked?: number;
  changeLog: { ts: string; text: string }[];
}

export type CostType = 'known' | 'estimated' | 'tbd';
export interface ProposalKeyDates {
  projectStart?: string;
  projectCompletion?: string;
  finalDelivery?: string;
  publishDate?: string;
}
export interface TimelinePhaseDates {
  projectStart?: string;
  prepStart?: string;
  productionStart?: string;
  editingCompletion?: string;
  finalDelivery?: string;
  publishDate?: string;
  publishDateStatus?: DataStatus;
}
export interface PreflightCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}
export interface PreflightReport {
  ready: boolean;
  generatedAt: string;
  checks: PreflightCheck[];
  criticalIssues: string[];
  warnings: string[];
  /** Proposed / AI-estimated items allowed for review but explicitly distinguished from Confirmed data */
  proposedItems?: string[];
  clarifications: string[];
  autoCorrections: string[];
}

export type AiInfoStatus = 'confirmed' | 'derived' | 'proposed' | 'needs_confirmation' | 'not_applicable';

export interface AiSectionMeta {
  status: AiInfoStatus;
  note?: string;
  updatedAt: string;
}

export interface SwotAnalysis {
  strengths: string;
  weaknesses: string;
  opportunities: string;
  threats: string;
}

export interface Assessment {
  background: string;
  problem: string;
  objective: string;
  audience: string;
  outcome: string;
  includedScope: string;
  excludedScope: string;
  kpis: Kpi[];
  swot?: SwotAnalysis;
  completed: boolean;
}

export interface WorkAttachment {
  type: 'image' | 'link';
  imageId?: string;
  imageName?: string;
  url?: string;
}

export type ScheduleMode = 'forward' | 'backward' | 'proposed';
export type ScheduleStatus = 'proposed' | 'confirmed';
export type DurationType = 'estimated' | 'actual';

export interface ScheduleConfig {
  /** 0 = Sun, 1 = Mon, ..., 6 = Sat. Default [1,2,3,4,5] (Mon-Fri). */
  workingDays: number[];
  respectPublicHolidays: boolean;
  includeCutiBersama: boolean;
  workingHoursPerDay: number;
  defaultBufferPercent: number;
  defaultApprovalDays: number;
  customHolidays?: string[]; // YYYY-MM-DD
}

export interface PlanActivity {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  pic: string;
  startDate: string;
  dueDate: string;
  reference?: WorkAttachment;
  /** Scheduling & Timeline Estimation fields (backward-compatible optional) */
  durationDays?: number;
  durationType?: DurationType;
  dependencies?: string[]; // array of PlanActivity.id
  milestone?: string;
  scheduleStatus?: ScheduleStatus;
  isCritical?: boolean;
  isApprovalOrReview?: boolean;
  /** true when the date boundaries came from the user (fixed constraint, never auto-moved) */
  fixedStart?: boolean;
  fixedEnd?: boolean;
  dateSource?: 'user' | 'derived' | 'ai';
  scheduleNote?: string;
  /** Explicit reasoning for proposed/derived duration estimates */
  durationRationale?: string;
  /** PIC authority & confirmation status so unconfirmed/AI-recommended PICs are never treated as Confirmed */
  picStatus?: DataStatus;
  picAuthority?: DataAuthorityLevel;
  picSource?: string;
  editedBy?: FieldEditor;
}
export interface Milestone {
  id: string;
  name: string;
  date: string;
  scheduleStatus?: ScheduleStatus;
  relatedActivityId?: string;
  kind?: 'start' | 'prep' | 'shooting' | 'editing' | 'final_delivery' | 'publish' | 'other';
  source?: string;
  authority?: DataAuthorityLevel;
  editedBy?: FieldEditor;
}
export interface BudgetSubItem {
  name: string;
  quantity: number;
  unit: string;
  unitCost: number;
  subtotal: number;
}
export interface BudgetItem {
  id: string;
  category: string;
  description: string;
  amount: number;
  /** known = given by user; estimated = AI estimate; tbd = no amount yet (excluded from totals) */
  costType?: CostType;
  quantity?: number;
  unit?: string;
  unitCost?: number;
  calculationBasis?: string;
  subItems?: BudgetSubItem[];
  source?: string;
  authority?: DataAuthorityLevel;
  status?: DataStatus;
  editedBy?: FieldEditor;
}
export interface UnconfirmedPicItem {
  targetType: 'activity' | 'deliverable' | 'role';
  targetName: string;
  currentPic: string;
  recommendedRole: string;
  status: 'proposed' | 'tbd';
}
export interface DocumentBrandingConfig {
  companyName?: string;
  footerText?: string;
  centerText?: string;
  tagline?: string;
  website?: string;
  email?: string;
  phone?: string;
  logoDataUrl?: string;
  copyrightText?: string;
  showCompanyName?: boolean;
  showFooterText?: boolean;
  showCenterText?: boolean;
  showContactInfo?: boolean;
  showCopyright?: boolean;
  showLogo?: boolean;
  /** Option E: disable all footer identity elements while keeping page numbering independent */
  disableFooterIdentity?: boolean;
}

export type FinalApprovalActionType =
  | 'approval_required'
  | 'manual_input_required'
  | 'review_edit_required'
  | 'verification_required';

export type VerificationOutcomeStatus =
  | 'proposed'
  | 'needs_confirmation'
  | 'confirmed'
  | 'verified'
  | 'approved'
  | 'rejected'
  | 'resolved'
  | 'unverified';

export interface FinalApprovalDecisionRecord {
  itemId: string;
  section: string;
  label: string;
  actionType: FinalApprovalActionType;
  /** Explicit verification outcome (Confirmed vs Verified vs Approved vs Rejected vs Resolved) */
  outcomeStatus?: VerificationOutcomeStatus;
  /** Specific user action invoked (e.g. confirm_existing, change_value, fill_information, approve, reject, revise, verify, mark_unverified, replace_source, resolve) */
  actionLabel?: string;
  approvedBy: string;
  approvedAt: string;
  previousValue?: string;
  newValue?: string;
  note?: string;
}

export interface FinalApprovalAudit {
  status: 'draft' | 'in_review' | 'final';
  finalizedAt?: string;
  finalizedBy?: string;
  /** Per-section content fingerprints captured at finalization to detect post-final edits */
  sectionFingerprints?: Record<string, string>;
  /** Internal audit trail of approved/confirmed items (never exported to final PDF) */
  decisions: FinalApprovalDecisionRecord[];
}

export interface DocumentBrandingOverride {
  mode: 'global' | 'custom' | 'none';
  custom?: DocumentBrandingConfig;
  /** Frozen effective branding captured when a revision/report was created so later global changes never alter historical docs */
  frozenSnapshot?: DocumentBrandingConfig;
  capturedAt?: string;
}

export interface ContentPillarItem {
  id: string;
  name: string;
  purpose: string;
  keyMessage: string;
  targetAudienceSegment?: string;
  channels?: string[];
  /** Explicit IDs of StructuredDeliverable items supporting this pillar */
  linkedDeliverableIds?: string[];
  status?: DataStatus | 'rejected';
  authority?: DataAuthorityLevel;
  source?: string;
}

export interface CreativeStrategyModel {
  creativeConcept?: {
    bigIdea?: string;
    coreMessage?: string;
    emotionalHook?: string;
    status?: DataStatus | 'rejected';
  };
  creativeDirection?: {
    visualTreatment?: string;
    toneOfVoice?: string;
    artDirectionNotes?: string;
    referenceStyle?: string;
    status?: DataStatus | 'rejected';
  };
  contentStrategy?: {
    channelRoles?: string;
    publishingCadence?: string;
    ctaAndConversion?: string;
    distributionPlan?: string;
    status?: DataStatus | 'rejected';
  };
  contentPillars?: ContentPillarItem[];
  productionRequirements?: {
    equipment?: string[];
    talents?: string[];
    locations?: string[];
    crewSummary?: string;
    shootDays?: number;
    specialNotes?: string;
    status?: DataStatus | 'rejected';
  };
}

export interface Proposal {
  approach: string;
  rationale: string;
  /** Phase 5: Optional structured creative breakdown coexisting with proposal.approach & proposal.rationale */
  creativeStrategy?: CreativeStrategyModel;
  activities: PlanActivity[];
  /** Canonical separated Deliverables entity (never conflated with production activities) */
  deliverables?: StructuredDeliverable[];
  startDate: string;
  endDate: string;
  milestones: Milestone[];
  budget: BudgetItem[];
  risks?: string[];
  /** Structured operational Risk Register (description, probability, impact, mitigation, PIC, status) */
  riskRegister?: RiskRegisterItem[];
  completed: boolean;
  /** Scheduling & Timeline Estimation metadata (backward-compatible optional) */
  scheduleMode?: ScheduleMode;
  scheduleStatus?: ScheduleStatus;
  targetDeadline?: string;
  totalWorkingDays?: number;
  totalCalendarDays?: number;
  scheduleAssumptions?: string[];
  deadlineFeasible?: boolean;
  scheduleWarnings?: string[];
  /** Explicitly classified gaps between consecutive activities (waiting, approval, buffer, holiday, idle) */
  timelineGaps?: TimelineGap[];
  /** Structured memory + derived data (single source for proposal, timeline, budget) */
  facts?: ProjectFacts;
  keyDates?: ProposalKeyDates;
  /** Explicit 6-stage separated timeline dates (Project Start, Prep Start, Production, Editing, Final Delivery, Publish) */
  timelineKeyDates?: TimelinePhaseDates;
  /** Consolidated list of all activities, deliverables, and roles whose PIC still requires user confirmation */
  unconfirmedPics?: UnconfirmedPicItem[];
  preflight?: PreflightReport;
  batchClarification?: BatchClarification;
  /** Optional document-level footer branding override (frozen into ProposalVersion snapshots) */
  branding?: DocumentBrandingOverride;
  /** Final Approval Workflow audit metadata (internal only; never rendered in final PDF export) */
  finalApproval?: FinalApprovalAudit;
}

export interface CompanyLogoMeta {
  hasLogo: boolean;
  assetKey: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  updatedAt: string;
}

export interface Company {
  id: string;
  name: string;
  createdAt: string;
  logo?: CompanyLogoMeta;
}

export interface ProjectCore {
  companyId?: string;
  /** Optional two-way link to an approved ARAHKAN Strategic Session & Strategic Brief */
  arahkanRef?: {
    sessionId: string;
    sessionTitle: string;
    approvedDecisionId: string;
    briefVersion?: number;
    handedOverAt: string;
  };
  origin: Origin;
  name: string;
  department: string;
  owner: string;
  description: string;
  priority: Priority;
  assignedBy: string;
  referenceBrief: string;
  opportunity: string;
}

export interface Snapshot {
  core: ProjectCore;
  assessment: Assessment;
  proposal: Proposal;
}
export interface ProposalVersion {
  id: string;
  version: number;
  createdAt: string;
  snapshot: Snapshot;
}
export interface ApprovalRecord {
  id: string;
  versionId: string;
  version: number;
  reviewer: string;
  submissionDate: string;
  decision: Decision;
  comments: string;
  approvedBudget?: number;
  decisionDate: string;
}

export interface Activity {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  pic: string;
  startDate: string;
  dueDate: string;
  status: ActivityStatus;
  progress: number;
  notes: string;
  reference?: WorkAttachment;
  evidence?: WorkAttachment;
  /** Approved baseline & scheduling metadata (immutable baseline vs live forecast/actual) */
  durationDays?: number;
  durationType?: DurationType;
  dependencies?: string[];
  milestone?: string;
  isCritical?: boolean;
  plannedStartDate?: string;
  plannedDueDate?: string;
  actualStartDate?: string;
  actualEndDate?: string;
}
export interface ActivityUpdate {
  id: string;
  activityId: string;
  ts: string;
  prevStatus: ActivityStatus;
  newStatus: ActivityStatus;
  prevProgress: number;
  newProgress: number;
  notes: string;
  evidenceType?: 'image' | 'link' | 'removed';
  evidenceRef?: string;
  evidenceImageId?: string;
  updatedBy?: string;
}
export interface Expense {
  id: string;
  name: string;
  category: string;
  amount: number;
  date: string;
  notes: string;
  receiptId: string;
  receiptName: string;
  history: { ts: string; text: string }[];
}

export interface BudgetSnapshot {
  ceiling?: number;
  proposed: number;
  approved: number;
  committed?: number;
  actual: number;
  remaining: number;
  utilization: number;
  status: 'within' | 'warning' | 'over';
  isApproved?: boolean;
  remainingApproved?: number;
}
export interface ProgressReport {
  id: string;
  createdAt: string;
  periodStart: string;
  periodEnd: string;
  highlights: string;
  challenges: string;
  nextSteps: string;
  snap: {
    overall: number;
    activityProgress: number;
    healthLevel: 'good' | 'attention' | 'risk';
    healthNote: string;
    completed: { name: string; deliverable: string }[];
    totalActivities: number;
    timeline: string;
    budget: BudgetSnapshot;
    byCategory: { category: string; planned: number; actual: number }[];
  };
  /** Optional document-level footer branding override / frozen snapshot for this progress report */
  branding?: DocumentBrandingOverride;
}

export interface KpiResult {
  actual?: number;
  period: string;
  evidence: string;
  notes: string;
}
export interface Evaluation {
  achievement: string;
  wentWell: string;
  challenges: { id: string; issue: string; impact: string; resolution: string; outcome: string }[];
  lessons: string;
  recommendations: string;
  rating: number;
}
export interface FinalReport {
  summary: string;
  conclusion: string;
  notes: string;
  photos: { id: string; name: string; caption: string; data: string }[];
  generatedAt?: string;
  /** Optional document-level footer branding override for this final report */
  branding?: DocumentBrandingOverride;
}
export interface HistoryEvent {
  id: string;
  ts: string;
  text: { en: string; id: string };
}

/* ==================== FLEXIBLE WORKFLOW & ADAPTIVE FORMS (PHASE F1) ==================== */

export type WorkflowComponentKey =
  | 'objectives'
  | 'scope'
  | 'deliverables'
  | 'budget'
  | 'kpi'
  | 'timeline'
  | 'pic'
  | 'resources'
  | 'storyboard'
  | 'approval'
  | 'monitoring'
  | 'reporting'
  | 'documentation'
  | 'evaluation'
  | 'closure';

/** Dimension A: Requirement policy for a workflow component */
export type WorkflowRequirement = 'required' | 'optional' | 'not_applicable';

/**
 * Dimension B: Authoritative information completeness status.
 * 'completed' means populated with a valid value; it NEVER implies management approval,
 * verification, or authorization.
 */
export type InformationStatus = 'empty' | 'pending' | 'completed';

/** Dimension C: Non-authoritative Agent Proposed lifecycle */
export type AgentProposalLifecycle = 'draft' | 'accepted' | 'edited_and_applied' | 'discarded';

export type WorkflowProfileId =
  | 'flexible'
  | 'standard_full'
  | 'lightweight_execution'
  | 'strategy_only'
  | 'custom';

export interface WorkflowGovernanceEvidenceRef {
  sourceType: 'company_policy' | 'approval_workflow' | 'financial_threshold' | 'assigner_mandate' | 'manual_lock';
  companyId: string;
  recordId?: string;
  recordTitle?: string;
  verificationStatus?: string;
  effectiveDate?: string;
  validFrom?: string;
  validTo?: string;
  scope?: string;
  thresholdAmount?: number;
  currency?: string;
  referenceNote?: string;
}

export interface WorkflowComponentPolicy {
  component: WorkflowComponentKey;
  requirement: WorkflowRequirement;
  pendingReason?: string;
  notApplicableReason?: string;
  governanceLocked?: boolean;
  governanceLockReason?: string;
  governanceEvidenceRef?: WorkflowGovernanceEvidenceRef;
  updatedAt: string;
  updatedBy?: string;
}

export interface WorkflowConfigAuditEvent {
  id: string;
  ts: string;
  actor: string;
  changeType:
    | 'profile_change'
    | 'component_requirement_change'
    | 'pending_marked'
    | 'execution_without_formal_approval'
    | 'manual_governance_lock'
    | 'manual_governance_unlock'
    | 'assigner_mandate_change';
  component?: WorkflowComponentKey;
  previousValue?: string;
  nextValue?: string;
  reason?: string;
}

export interface ExecutionAuthorizationRecord {
  mode: 'formal_management_approval' | 'self_authorized_no_formal_approval';
  authorizedBy: string;
  authorizedAt: string;
  reason?: string;
  approvalRecordId?: string;
}

export interface ProjectWorkflowConfig {
  configVersion: 1;
  profile: WorkflowProfileId;
  /** Optional explicit assigner approval mandate (never auto-inferred from origin === 'assigned') */
  assignerRequiresApproval?: boolean;
  components: Partial<Record<WorkflowComponentKey, WorkflowComponentPolicy>>;
  executionAuthorization?: ExecutionAuthorizationRecord;
  auditLog: WorkflowConfigAuditEvent[];
  updatedAt: string;
}

/* ==================== AGENT PROPOSED ENGINE (PHASE F3B) ==================== */

/** Strict allowlist of permitted authoritative targets for Agent Proposed application. */
export type AllowedProposalTargetKey =
  | 'project.description'
  | 'assessment.background'
  | 'assessment.problem'
  | 'assessment.objective'
  | 'assessment.audience'
  | 'assessment.outcome'
  | 'assessment.includedScope'
  | 'assessment.excludedScope'
  | 'assessment.kpis'
  | 'proposal.approach'
  | 'proposal.rationale'
  | 'proposal.deliverables'
  | 'proposal.activities'
  | 'proposal.milestones'
  | 'proposal.timeline'
  | 'proposal.budget'
  | 'proposal.creativeStrategy.creativeConcept'
  | 'proposal.creativeStrategy.creativeDirection'
  | 'proposal.creativeStrategy.contentStrategy'
  | 'proposal.creativeStrategy.contentPillars'
  | 'proposal.creativeStrategy.productionRequirements'
  | 'evaluation.recommendations'
  | 'finalReport.summary';

export interface AgentProposalRecord {
  id: string;
  companyId?: string;
  projectId: string;
  targetComponent: WorkflowComponentKey;
  targetKey: AllowedProposalTargetKey;
  /** Enforced canonical display label — NEVER 'AI Proposed', 'AI Generated', or 'AI Suggestion' */
  label: 'Agent Proposed';
  originAction: string;
  proposedValue: unknown;
  rationale: string;
  assumptions: string[];
  missingInfo: string[];
  uncertaintyNote?: string;
  sourceReferences: string[];
  modelProvenance?: {
    provider: 'gemini' | 'deterministic_fallback';
    model?: string;
  };
  createdAt: string;
  updatedAt: string;
  lifecycle: AgentProposalLifecycle;
  appliedValue?: unknown;
  appliedAt?: string;
  appliedBy?: string;
  supersededByProposalId?: string;
}

export interface AgentProposalProvenanceRecord {
  id: string;
  proposalId: string;
  origin: 'agent_proposed';
  targetComponent: WorkflowComponentKey;
  targetKey: AllowedProposalTargetKey;
  originalProposedValue: unknown;
  appliedValue: unknown;
  wasEdited: boolean;
  actor: string;
  appliedAt: string;
  assumptions: string[];
}

export interface Project extends ProjectCore {
  id: string;
  createdAt: string;
  status: Status;
  assessment: Assessment;
  proposal: Proposal;
  versions: ProposalVersion[];
  approvals: ApprovalRecord[];
  approvedVersionId?: string;
  revisingProposal?: boolean;
  approvedBudget?: number;
  kpiTargets: Kpi[];
  kpiTargetHistory: {
    id: string;
    kpiName: string;
    oldTarget?: number;
    newTarget?: number;
    reason: string;
    ts: string;
  }[];
  milestones: Milestone[];
  startDate?: string;
  endDate?: string;
  baselineStartDate?: string;
  baselineEndDate?: string;
  activities: Activity[];
  activityHistory: ActivityUpdate[];
  expenses: Expense[];
  committedCost?: number;
  deliverableProgress?: Record<string, { completedCount: number; notes?: string }>;
  milestoneCompletion?: Record<string, { completed: boolean; completedAt?: string; notes?: string }>;
  overallProgress: number;
  healthNote: string;
  progressReports: ProgressReport[];
  kpiResults: Record<string, KpiResult>;
  finalBudgetNote: string;
  evaluation: Evaluation;
  finalReport: FinalReport;
  closure?: {
    status: 'completed' | 'cancelled';
    date: string;
    note: string;
    closureMode?: 'full_completion' | 'administrative_closure';
    summary?: {
      activityProgress: number;
      incompleteActivities: number;
      overdueAtClosure: number;
      upcomingAtClosure: number;
      cancelledOrDescoped: number;
      deliverablesCompleted: number;
      deliverablesTarget: number;
      milestonesCompleted: number;
      milestonesTotal: number;
    };
  };
  aiMeta?: Record<string, AiSectionMeta>;
  /** Optional project-level adaptive workflow configuration (Phase F1; legacy projects resolve virtually to standard_full) */
  workflowConfig?: ProjectWorkflowConfig;
  /** Separate non-authoritative Agent Proposed drafts & lifecycle history (Phase F3B) */
  agentProposals?: AgentProposalRecord[];
  /** Provenance audit records retained after an Agent Proposed draft is accepted or edited & applied */
  agentProposalProvenance?: AgentProposalProvenanceRecord[];
  /** Traceable Knowledge Library references & classification metadata used when drafting/updating */
  knowledgeRefs?: KnowledgeCitation[];
  knowledgeQueryMeta?: {
    industry?: string;
    businessModel?: string;
    campaignType?: string;
    updatedAt: string;
  };
  history: HistoryEvent[];
}

export interface StoryboardScene {
  id: string;
  timelineStart: string;
  timelineEnd: string;
  imageId?: string;
  imageName?: string;
  voiceOver: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Storyboard {
  id: string;
  title: string;
  description: string;
  companyId?: string;
  projectId?: string;
  /** Phase 5: Optional link to a specific StructuredDeliverable.id (multiple storyboards may reference one deliverable) */
  deliverableId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  scenes: StoryboardScene[];
  /** Optional document-level footer branding override */
  branding?: DocumentBrandingOverride;
}

export interface SavedPic {
  id: string;
  name: string;
  role: string;
  department: string;
  defaultTasks: string;
  companyId?: string;
  createdAt: string;
}

export interface SavedTaskTemplate {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  pic: string;
  companyId?: string;
  createdAt: string;
}

export interface SavedGalleryItem {
  id: string;
  title: string;
  imageId: string;
  imageName: string;
  tag: string;
  companyId?: string;
  createdAt: string;
}

export interface AiSettings {
  /** Sole AI provider: Gemini API (reasoning, strategy, drafting, and writing) */
  provider: 'gemini';
  /** Gemini API configuration — never hardcoded */
  geminiApiKey?: string;
  geminiModel?: string;
  geminiDeepModel?: string;
  geminiBaseUrl?: string;
  thinkingMode?: 'auto' | 'fast' | 'deep';
  ragTopK?: number;
  /** Configurable max characters per retrieved Knowledge chunk injected into Gemini (default 1400) */
  ragMaxChunkChars?: number;
  /** Configurable max total characters for the Knowledge prompt block (default 9600) */
  ragMaxTotalChars?: number;
  writingLang: 'auto' | 'id' | 'en';
  tone: string;
  autonomousDrafting?: boolean;
  contextRetrieval?: boolean;
  autoSaveDraft?: boolean;
  clarificationMode?: 'after_draft' | 'strict';
  maxRetries?: number;
  contextLength?: number;
}

export type AgentId = 'workflow';

export interface AgentPerfMetrics {
  agentId?: AgentId;
  mode: 'fast' | 'deep' | 'deterministic';
  model: string;
  loadMs: number;
  ttftMs: number;
  promptMs: number;
  genMs: number;
  llmCalls: number;
  toolCalls?: number;
  ragMs: number;
  ragCached?: boolean;
  toolMs: number;
  totalMs: number;
  tokens?: number;
  ok?: boolean;
}

export interface ArchivedExternalData {
  migratedAt: string;
  externalSessionsCount: number;
  externalDraftsCount: number;
  flaggedProjectIds: string[];
  sessions?: unknown[];
  drafts?: unknown[];
}

export type KnowledgeDocType =
  | 'framework'
  | 'playbook_industry'
  | 'playbook_campaign'
  | 'methodology'
  | 'guideline'
  | 'template';

export interface KnowledgeDoc {
  id: string;
  sourceFile: string;
  title: string;
  category: string;
  language: string;
  version: string;
  isGuideline?: boolean;
  contentHash: string;
  content: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  /** Optional v2.0 metadata for backward-compatible filtering & BM25 boosting */
  subcategory?: string;
  docType?: KnowledgeDocType;
  industries?: string[];
  businessModels?: string[];
  campaignTypes?: string[];
  workflowPhases?: string[];
  funnelStages?: string[];
  tags?: string[];
  frameworks?: string[];
  priority?: 'P0' | 'P1' | 'P2';
  /** Tracks last synced built-in hash so user-edited built-in docs are never silently overwritten */
  builtinHash?: string;
}

export interface KnowledgeChunk {
  id: string;
  docId: string;
  docTitle: string;
  sourceFile: string;
  category: string;
  headingPath: string;
  content: string;
  docVersion?: string;
  sectionKey?: string;
  docType?: KnowledgeDocType;
  industries?: string[];
  businessModels?: string[];
  campaignTypes?: string[];
  workflowPhases?: string[];
  funnelStages?: string[];
  tags?: string[];
  priority?: 'P0' | 'P1' | 'P2';
  embedding?: number[];
  embeddingModel?: string;
}

export interface KnowledgeCitation {
  docId: string;
  docTitle: string;
  sourceFile: string;
  category: string;
  headingPath: string;
  docVersion?: string;
  score: number;
}

export interface AgentTaskStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  detail?: string;
}

export type AgentUxPhase =
  | 'idle'
  | 'message_received'
  | 'interpreting'
  | 'understood'
  | 'action_preview'
  | 'executing'
  | 'completed'
  | 'needs_clarification'
  | 'error';

export interface AgentUnderstandingItem {
  label: string;
  value: string;
  kind: 'explicit_fact' | 'interpretation' | 'assumption';
}

export interface AgentUxFeedback {
  phase: AgentUxPhase;
  isCorrection?: boolean;
  understandingHeading?: string;
  understandingItems?: AgentUnderstandingItem[];
  implication?: string;
  actionPreview?: string[];
  clarificationQuestion?: string;
  completionHeading?: string;
  completionChanges?: string[];
  completionNote?: string;
  persistedDataChanged?: boolean;
  errorRecovery?: string;
}

export type ChangeProposalStatus = 'pending' | 'applied' | 'rejected' | 'superseded' | 'rolled_back';

export type ChangeOperation = 'update' | 'add' | 'remove';

export type StructuralCollectionKey =
  | 'deliverables'
  | 'activities'
  | 'milestones'
  | 'budget'
  | 'kpis'
  | 'riskRegister'
  | 'contentPillars';

export type ChangeProposalSection =
  | 'identity'
  | 'assessment'
  | 'strategy'
  | 'deliverables'
  | 'timeline'
  | 'activities'
  | 'milestones'
  | 'budget'
  | 'kpis'
  | 'team'
  | 'risks';

export interface ProposedChangeItem {
  id: string;
  /** Phase 4: operation kind (defaults to 'update' for backward compatibility) */
  op?: ChangeOperation;
  /** Phase 4: target collection when op is 'add' or 'remove' */
  collection?: StructuralCollectionKey;
  /** Phase 4: unique entity ID for structural 'add' or 'remove' */
  itemId?: string;
  /** Phase 4: full validated entity payload for structural 'add' */
  itemPayload?: Record<string, unknown>;
  /** Phase 4: per-item approval selection in ChangeProposalCard (defaults to true) */
  selected?: boolean;
  section: ChangeProposalSection;
  /** Canonical path on Project, e.g. 'owner', 'proposal.approach', 'proposal.activities[id=act-1].pic' */
  fieldPath: string;
  label: string;
  beforeValue: unknown;
  afterValue: unknown;
  beforeDisplay: string;
  afterDisplay: string;
  reason: string;
  evidence: string;
  expectedImpact: string;
  touchesArahkanAnchor?: boolean;
  arahkanAnchorReason?: string;
}

export interface ProposedChangeSet {
  id: string;
  projectId: string;
  companyId?: string;
  kind: 'recommendation' | 'optimization' | 'direct_edit';
  title: string;
  summary: string;
  items: ProposedChangeItem[];
  validationPreview: {
    preflightReady: boolean;
    failCount: number;
    warnCount: number;
    passCount: number;
    notes: string[];
  };
  requiresArahkanOverride: boolean;
  touchesFinalizedDoc: boolean;
  createdAt: string;
  status: ChangeProposalStatus;
  appliedAt?: string;
  rejectedAt?: string;
  rejectReason?: string;
  rolledBackAt?: string;
  appliedChangeRecordId?: string;
}

export interface AppliedChangeFieldSnapshot {
  /** Phase 4: operation kind (defaults to 'update') */
  op?: ChangeOperation;
  /** Phase 4: target collection for structural 'add' / 'remove' */
  collection?: StructuralCollectionKey;
  /** Phase 4: target entity ID for structural 'add' / 'remove' */
  itemId?: string;
  fieldPath: string;
  label: string;
  beforeValue: unknown;
  afterValue: unknown;
  beforeDisplay: string;
  afterDisplay: string;
}

export type AppliedChangeSource =
  | 'direct_edit'
  | 'staged_proposal'
  | 'flow_b'
  | 'structural_add'
  | 'structural_remove';

export interface AppliedChangeRecord {
  id: string;
  proposalId?: string;
  projectId: string;
  companyId?: string;
  /** Phase 4: origin of the mutation for unified change governance */
  source?: AppliedChangeSource;
  appliedAt: string;
  summary: string;
  fieldSnapshots: AppliedChangeFieldSnapshot[];
  status: 'applied' | 'rolled_back';
  rolledBackAt?: string;
  postFinalReapprovalTriggered?: boolean;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  ts: string;
  agentId?: AgentId;
  agentVersion?: string;
  model?: string;
  draftId?: string;
  attachments?: { name: string; kind: 'text' | 'image'; size: number }[];
  toolEvents?: { name: string; durationMs?: number; isError?: boolean }[];
  tasks?: AgentTaskStep[];
  completedSections?: string[];
  missingInfo?: string[];
  batchClarification?: BatchClarification;
  references?: { projectId: string; projectName: string; reason: string }[];
  knowledgeRefs?: KnowledgeCitation[];
  presentation?: PresentationAttachmentSummary;
  perf?: AgentPerfMetrics;
  failedTasks?: string[];
  uxFeedback?: AgentUxFeedback;
  /** Phase 3: Staged Change Proposal (never persisted to authoritative project before user approval) */
  proposedChangeSet?: ProposedChangeSet;
  /** Phase 3: Reversible change record for safe Undo / Rollback with conflict detection */
  appliedChangeRecord?: AppliedChangeRecord;
}

export interface AgentSession {
  id: string;
  title: string;
  agentId?: AgentId;
  externalSessionId?: string;
  companyId?: string;
  projectId?: string;
  createdAt: string;
  updatedAt: string;
  messages: AgentMessage[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  time?: string;
  notes?: string;
  companyId?: string;
  projectId?: string;
  createdAt: string;
}

export interface State {
  companies: Company[];
  projects: Project[];
  storyboards: Storyboard[];
  pics?: SavedPic[];
  taskTemplates?: SavedTaskTemplate[];
  gallery?: SavedGalleryItem[];
  calendarEvents?: CalendarEvent[];
  agentSessions?: AgentSession[];
  /** Passive read-only archive of decommissioned external agent data (never read by Workflow Agent) */
  archivedExternalData?: ArchivedExternalData;
  knowledgeDocs?: KnowledgeDoc[];
  knowledgeChunks?: KnowledgeChunk[];
  receipts: Record<string, { name: string; type: string; data: string }>;
  settings: {
    lang: Lang;
    docLang?: Lang;
    theme?: 'light' | 'dark';
    activeCompanyId?: string;
    bgImage?: string;
    bgOpacity?: number;
    notificationsEnabled?: boolean;
    ai?: AiSettings;
    schedule?: ScheduleConfig;
    documentBranding?: DocumentBrandingConfig;
  };
}
