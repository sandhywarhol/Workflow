/**
 * Presentation Generator v1 — Typed Data Model
 *
 * Local-first, Gemini-only (`gemini-2.5-flash`), editable PowerPoint (.pptx) generation
 * integrated directly into the existing Workflow Agent.
 */

export type SlideLayoutType =
  | 'title'
  | 'executive_summary'
  | 'bullets'
  | 'two_column'
  | 'table'
  | 'chart'
  | 'kpi_cards'
  | 'info_cards'
  | 'process'
  | 'category_grid'
  | 'split_visual'
  | 'asymmetric_editorial'
  | 'timeline'
  | 'big_metric_focus'
  | 'comparison_matrix'
  | 'minimal_statement'
  | 'conclusion';

export interface PresentationSourceManifestItem {
  sourceId: string;
  sourceName: string;
  sourceType: 'uploaded_document' | 'company_knowledge' | 'project_document' | 'professional_knowledge';
  scope: string;
  verificationStatus: string;
  relevantContent: string;
  sourceReference: string;
}

export interface PresentationChartSpec {
  type: 'bar' | 'line' | 'pie' | 'doughnut';
  title: string;
  categories: string[];
  series: Array<{ name: string; values: number[] }>;
}

export interface PresentationTableSpec {
  headers: string[];
  rows: string[][];
}

export interface PresentationKpiCard {
  label: string;
  value: string;
  status?: string;
  note?: string;
  /** Optional semantic icon concept/ID resolved strictly via local curated registry */
  icon?: string;
}

export interface PresentationInfoCard {
  heading: string;
  description: string;
  icon?: string;
  status?: string;
}

export interface PresentationProcessStep {
  stepNumber: number;
  title: string;
  description: string;
  icon?: string;
}

export interface PresentationSlideSpec {
  slideNumber: number;
  layout: SlideLayoutType;
  title: string;
  subtitle?: string;
  keyMessage: string;
  /** Optional semantic icon concept/ID for section header (omitted on dense tables or when unmatched) */
  icon?: string;
  bullets?: string[];
  leftColumn?: { heading: string; items: string[] };
  rightColumn?: { heading: string; items: string[] };
  table?: PresentationTableSpec;
  chart?: PresentationChartSpec;
  kpiCards?: PresentationKpiCard[];
  infoCards?: PresentationInfoCard[];
  processSteps?: PresentationProcessStep[];
  categoryItems?: PresentationInfoCard[];
  bigMetric?: { value: string; label: string; context?: string; supportingPoints?: string[] };
  /** Optional real image data URI (Phase D Visual Asset — never AI-fabricated logos/products) */
  visualAssetDataUrl?: string;
  visualAssetCaption?: string;
  sourceNote?: string;
  statusLabels?: string[];
  visualTreatment?: string;
}

export type FactProvenanceClass =
  | 'source_fact'
  | 'derived_calculation'
  | 'ai_analysis'
  | 'assumption'
  | 'recommendation'
  | 'proposed_target'
  | 'confirmed_decision';

export type CoverageStatus =
  | 'included'
  | 'summarized'
  | 'combined'
  | 'intentionally_excluded'
  | 'missing_unassigned'
  | 'not_extractable';

export interface SourceInformationUnit {
  id: string;
  sourceId: string;
  sourceName: string;
  kind: 'quantitative' | 'objective' | 'finding' | 'issue' | 'recommendation' | 'timeline' | 'qualitative';
  importance: 'critical' | 'important' | 'supporting';
  summary: string;
  numericTokens: string[];
  keywords: string[];
  provenance: FactProvenanceClass;
}

export interface SourceCoverageItem {
  unitId: string;
  sourceName: string;
  kind: SourceInformationUnit['kind'];
  importance: SourceInformationUnit['importance'];
  summary: string;
  provenance: FactProvenanceClass;
  status: CoverageStatus;
  assignedSlideNumbers: number[];
  reason?: string;
}

export interface SourceCoverageManifest {
  totalUnits: number;
  criticalUnits: number;
  coveredCriticalCount: number;
  missingCriticalCount: number;
  coveragePct: number;
  items: SourceCoverageItem[];
  numericValidationWarnings: string[];
  passed: boolean;
}

export type NarrativePatternId =
  | 'problem_analysis_solution'
  | 'context_findings_recommendations'
  | 'opportunity_strategy_execution'
  | 'introduction_evidence_conclusion'
  | 'performance_diagnosis_action'
  | 'research_method_results_implications'
  | 'company_profile_story'
  | 'educational_walkthrough';

export interface NarrativePlan {
  patternId: NarrativePatternId;
  presentationType: string;
  label: string;
  rationale: string;
  recommendedStages: string[];
}

import type {
  DesignFidelityReport,
  DesignReferenceFidelityMode,
  DesignReferenceProfile,
} from './designReferenceTypes';

export type DesignPresetId =
  | 'editorial_minimalist'
  | 'modern_corporate'
  | 'creative_agency'
  | 'luxury_minimal'
  | 'swiss_editorial'
  | 'data_driven_pro';

export type CoverArchetypeId =
  | 'typography_dominant'
  | 'photography_dominant'
  | 'geometric_composition'
  | 'editorial_asymmetric'
  | 'minimalist_corporate'
  | 'conceptual_visual';

export type DesignFreedomMode = 'strict_preset' | 'adaptive_editorial';

export interface DesignStylePalette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  primary: string;
  secondary: string;
  accent: string;
  line: string;
  coverBg: string;
  coverText: string;
  coverMuted: string;
  coverAccent: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  tableStripeBg: string;
  chartColors: string[];
}

export interface DesignTypographySpec {
  headingFont: string;
  bodyFont: string;
  accentFont?: string;
  titleSizePt: number;
  slideTitleSizePt: number;
  bodySizePt: number;
  captionSizePt: number;
  uppercaseEyebrow: boolean;
}

export interface DesignSpacingSpec {
  marginX: number;
  marginTop: number;
  marginBottom: number;
  cardRadius: number;
  borderWidth: number;
  density: 'airy' | 'balanced' | 'compact';
}

export interface DesignPresetSpec {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  category: 'editorial' | 'corporate' | 'creative' | 'luxury' | 'swiss' | 'data' | 'custom';
  palette: DesignStylePalette;
  typography: DesignTypographySpec;
  spacing: DesignSpacingSpec;
  defaultCoverArchetype: CoverArchetypeId;
  preferredLayouts: SlideLayoutType[];
  designFreedom: DesignFreedomMode;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
  sourceReferenceName?: string;
  notes?: string;
  /** Optional full high-fidelity cloned DesignReferenceProfile (persisted in design preset store) */
  referenceProfile?: DesignReferenceProfile;
}

export interface DesignReferenceAnalysis {
  referenceId: string;
  fileName: string;
  format: 'pptx' | 'pdf';
  analyzedAt: string;
  extractedColors: string[];
  extractedFonts: string[];
  visualTone: string;
  recommendedCoverArchetype: CoverArchetypeId;
  suggestedPresetSpec: DesignPresetSpec;
  /** Full high-fidelity DesignReferenceProfile (extracted from PPTX OpenXML structure) */
  profile?: DesignReferenceProfile;
  /** Non-content fingerprint tokens strictly for post-generation anti-leakage verification */
  referenceTextFingerprints?: string[];
  warnings: string[];
  /** Enforces strict separation: a Design Reference NEVER enters Content Sources unless opted in */
  strictlyDesignOnly: true;
  optInAsContentSource: boolean;
}

export interface CustomDesignPresetStoreState {
  schemaVersion: 1;
  updatedAt: string;
  presets: DesignPresetSpec[];
}

export type SlideTransitionType = 'fade' | 'morph' | 'push' | 'none';

export interface SlideTransitionConfig {
  type: SlideTransitionType;
  /** Transition duration in seconds (default 0.7s = 700ms) */
  durationSec: number;
  /** Manual slide advance on click (always true by default) */
  advanceOnClick: boolean;
}

export interface PresentationPlan {
  title: string;
  subtitle?: string;
  objective: string;
  audience: string;
  language: 'id' | 'en';
  mainNarrative: string;
  narrativePattern?: NarrativePatternId;
  designPresetId?: string;
  designPresetName?: string;
  coverArchetype?: CoverArchetypeId;
  designReferenceName?: string;
  /** Presentation-level native PowerPoint slide transition settings (defaults to Fade 0.7s On Click) */
  transition?: SlideTransitionConfig;
  slides: PresentationSlideSpec[];
  missingInformation: string[];
  sourceReferences: string[];
}

import type { PresentationLayoutAudit } from './layoutEngine';

export interface PresentationValidationReport {
  valid: boolean;
  warnings: string[];
  errors: string[];
  slideCount: number;
  overflowFixesApplied: number;
  missingInfoLabelsCount: number;
  layoutAudit?: PresentationLayoutAudit;
}

export interface PresentationRevisionRecord {
  revision: number;
  createdAt: string;
  instruction: string;
  slideCount: number;
  outputFilePath?: string;
  fileName: string;
  sizeBytes?: number;
  plan: PresentationPlan;
}

export interface PresentationQualityIssue {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  slideNumber?: number;
  category:
    | 'content_coverage'
    | 'numeric_fidelity'
    | 'layout_bounds'
    | 'layout_variety'
    | 'visual_density'
    | 'design_consistency'
    | 'editability';
  message: string;
  autoFixed: boolean;
}

export interface PresentationQualityReport {
  status: 'passed' | 'passed_with_warnings' | 'needs_attention';
  overallScore: number;
  passesExecuted: number;
  autoFixesApplied: string[];
  contentCoveragePct: number;
  layoutBoundsPassed: boolean;
  layoutVarietyScore: number;
  distinctLayoutsUsed: string[];
  editabilityVerified: boolean;
  issues: PresentationQualityIssue[];
  summaryText: string;
  auditedAt: string;
}

export interface PresentationRecord {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  companyId?: string;
  brandName?: string;
  projectId?: string;
  sessionId?: string;
  language: 'id' | 'en';
  status: 'generated' | 'failed';
  revision: number;
  slideCount: number;
  outputFilePath?: string;
  fileName: string;
  sizeBytes?: number;
  /** Base64 fallback for non-Electron/web export or quick re-export */
  pptxBase64?: string;
  sourcesUsed: PresentationSourceManifestItem[];
  missingInformation: string[];
  plan: PresentationPlan;
  previousVersions: PresentationRevisionRecord[];
  validation: PresentationValidationReport;
  narrativePlan?: NarrativePlan;
  coverageManifest?: SourceCoverageManifest;
  designPresetId?: string;
  designPresetName?: string;
  coverArchetype?: CoverArchetypeId;
  designReferenceName?: string;
  qualityReport?: PresentationQualityReport;
  designFidelityReport?: DesignFidelityReport;
}

export interface PresentationWorkspaceDoc {
  id: string;
  /** Strict 1:1 ownership — a document belongs to exactly one Presentation Workspace */
  presentationId: string;
  fileName: string;
  format: string;
  sizeBytes: number;
  uploadedAt: string;
  status: 'processing' | 'ready' | 'error' | 'archived';
  extractionError?: string;
  extractedText: string;
  extractedCharCount: number;
  sectionCount?: number;
  warnings?: string[];
  sourceType: 'presentation_upload';
  verificationStatus: 'uploaded_source';
}

export type VisualAssetSourceKind = 'user_uploaded' | 'source_embedded' | 'conceptual_svg';

export type VisualAssetCategory =
  | 'brand_logo'
  | 'product_photo'
  | 'photography'
  | 'diagram'
  | 'conceptual_illustration';

export interface PresentationVisualAsset {
  id: string;
  presentationId: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sourceKind: VisualAssetSourceKind;
  category: VisualAssetCategory;
  caption?: string;
  assignedSlideNumber?: number;
  uploadedAt: string;
  /** True only for real user-uploaded or source-embedded assets; false for conceptual graphics */
  authenticityVerified: boolean;
}

export interface PresentationWorkspace {
  presentationId: string;
  companyId?: string;
  sessionId?: string;
  title: string;
  objective: string;
  audience: string;
  instructions: string;
  language: 'id' | 'en';
  documents: PresentationWorkspaceDoc[];
  /** Explicit opt-in for shared Company Knowledge (never duplicates records into workspace storage) */
  includeCompanyKnowledge: boolean;
  selectedCompanyId?: string;
  selectedCompanySourceIds?: string[];
  /** Explicit opt-in for Workflow Project Data */
  selectedProjectId?: string;
  /** Optional Professional Knowledge methodology guidance */
  includeProfessionalKnowledge: boolean;
  /** Design System configuration (strictly separated from Content Sources) */
  designPresetId?: string;
  customPresetId?: string;
  coverArchetype?: CoverArchetypeId;
  designFreedom?: DesignFreedomMode;
  referenceFidelity?: DesignReferenceFidelityMode;
  designReference?: DesignReferenceAnalysis;
  /** Presentation-level native slide transition configuration (defaults to Fade 0.7s On Click) */
  transition?: SlideTransitionConfig;
  /** Strictly isolated visual assets (real photos, logos, diagrams) for this presentation only */
  visualAssets?: PresentationVisualAsset[];
  createdAt: string;
  updatedAt: string;
  latestRevision: number;
  latestPresentationId?: string;
}

export interface PresentationStoreState {
  schemaVersion: 1;
  updatedAt: string;
  presentations: PresentationRecord[];
  workspaces?: PresentationWorkspace[];
}

export interface PresentationAttachmentSummary {
  presentationId: string;
  title: string;
  description: string;
  slideCount: number;
  revision: number;
  language: 'id' | 'en';
  fileName: string;
  outputFilePath?: string;
  sizeBytes?: number;
  sourcesUsed: Array<{ name: string; type: string; status: string }>;
  missingInformation: string[];
  slideOutline: Array<{ slideNumber: number; title: string; layout: SlideLayoutType }>;
  validationWarnings: string[];
}
