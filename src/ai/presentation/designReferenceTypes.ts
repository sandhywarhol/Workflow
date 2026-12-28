/**
 * High-Fidelity Design Reference Cloning Engine — Versioned Data Model (Phase F)
 *
 * Strictly separates:
 * - DESIGN REFERENCE = Visual system + slide composition + geometry + typography + reusable assets
 * - CONTENT SOURCE   = Information + facts + data + narrative
 *
 * Extends the existing Design Preset architecture without creating a competing system.
 */

export type DesignReferenceFidelityMode = 'high' | 'balanced' | 'adaptive';

export type ReferenceSlideCategory =
  | 'cover'
  | 'section_divider'
  | 'table_of_contents'
  | 'quote'
  | 'full_bleed_photography'
  | 'image_text_split'
  | 'typography_led'
  | 'data_visualization'
  | 'comparison'
  | 'multi_column'
  | 'timeline'
  | 'infographic'
  | 'conclusion'
  | 'closing';

export type TypographyRoleId =
  | 'display_cover'
  | 'section_heading'
  | 'slide_heading'
  | 'subtitle'
  | 'body'
  | 'caption'
  | 'footnote'
  | 'label'
  | 'numerical_highlight';

export type ReferenceAssetCategory =
  | 'photography'
  | 'illustration'
  | 'icon'
  | 'logo'
  | 'background'
  | 'decorative_graphic'
  | 'other';

export interface RelativeBox {
  /** Normalized 0..1 coordinates relative to slide width/height */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Original inches for exact reference debugging */
  xIn: number;
  yIn: number;
  wIn: number;
  hIn: number;
  rotationDeg?: number;
  zOrder: number;
}

export interface ExtractedFontRecord {
  family: string;
  script: 'latin' | 'ea' | 'cs' | 'theme_major' | 'theme_minor';
  usageCount: number;
  usedSizesPt: number[];
  roles: TypographyRoleId[];
  availableInEnvironment: boolean;
  fallbackFamily?: string;
  substitutionNote?: string;
}

export interface ReferenceTypographyRoleSpec {
  role: TypographyRoleId;
  fontFamily: string;
  fallbackFamily?: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  color: string;
  charSpacingPt?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  valign?: 'top' | 'middle' | 'bottom';
  lineSpacingPct?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface ReferenceColorSystem {
  background: string;
  coverBackground: string;
  surface: string;
  primary: string;
  secondary: string;
  accent: string;
  textPrimary: string;
  textMuted: string;
  coverText: string;
  line: string;
  themeColors: Record<string, string>;
  observedColors: Array<{ hex: string; count: number; roleHint: string }>;
}

export interface ExtractedGradientStop {
  positionPct: number;
  color: string;
}

export interface ExtractedBackgroundSpec {
  kind: 'solid' | 'gradient' | 'image' | 'inherited';
  color?: string;
  gradientStops?: ExtractedGradientStop[];
  gradientAngleDeg?: number;
  imageRelId?: string;
  assetId?: string;
}

export interface ExtractedShapeObject {
  id: string;
  slideNumber: number;
  kind: 'rect' | 'roundRect' | 'ellipse' | 'line' | 'arrow' | 'freeform' | 'textBox' | 'group' | 'table' | 'chart';
  presetGeometry?: string;
  box: RelativeBox;
  fillColor?: string;
  fillAlphaPct?: number;
  gradientStops?: ExtractedGradientStop[];
  borderColor?: string;
  borderWidthPt?: number;
  hasShadow?: boolean;
  isDecorative: boolean;
  hasText: boolean;
  textCharCount: number;
  dominantFontFamily?: string;
  dominantFontSizePt?: number;
  dominantTextColor?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  valign?: 'top' | 'middle' | 'bottom';
  placeholderType?: string;
}

export interface ExtractedImagePlacement {
  slideNumber: number;
  relId: string;
  assetId: string;
  box: RelativeBox;
  cropRect?: { l: number; t: number; r: number; b: number };
  alphaPct?: number;
  isFullBleed: boolean;
}

export interface ReferenceAsset {
  assetId: string;
  referenceId: string;
  originalFilename: string;
  mediaType: string;
  dimensions?: { widthPx: number; heightPx: number; aspectRatio: number };
  fileSizeBytes: number;
  sourceSlide: number;
  usedOnSlides: number[];
  relId?: string;
  assetCategory: ReferenceAssetCategory;
  /** Independent editable asset payload (data URI) — never flattened slide screenshot */
  dataUrl: string;
  originalAssetPath: string;
  attribution: {
    sourceReferenceName: string;
    licensingNote: string;
    reusableByDefault: boolean;
  };
  extractionMetadata: {
    extractedAt: string;
    cropRect?: { l: number; t: number; r: number; b: number };
    rotationDeg?: number;
    hasTransparency?: boolean;
  };
}

export type CompositionVariantId =
  | 'centered_title_text'
  | 'left_editorial'
  | 'split_text'
  | 'large_numerical'
  | 'decorative_framed'
  | 'multi_column_text'
  | 'text_with_illustration'
  | 'asymmetric_composition'
  | 'data_focused'
  | 'cover_composition';

export interface AssetReuseDecision {
  assetId: string;
  fileName: string;
  category: ReferenceAssetCategory;
  decision: 'reused' | 'rejected';
  targetSlideNumber?: number;
  semanticRelevance: 'high' | 'neutral_motif' | 'unrelated' | 'protected_logo';
  visualRoleCompatibility: boolean;
  compositionCompatibility: boolean;
  brandLogoProtected: boolean;
  reason: string;
}

export interface ReferenceLayoutPattern {
  layoutId: string;
  referenceId: string;
  sourceSlide: number;
  layoutName: string;
  layoutCategory: ReferenceSlideCategory;
  compositionVariant?: CompositionVariantId;
  reusability: 'reusable' | 'unique' | 'cover_specific' | 'section_specific' | 'data_specific';
  background: ExtractedBackgroundSpec;
  objectGeometry: ExtractedShapeObject[];
  typographyRoles: Partial<Record<TypographyRoleId, ReferenceTypographyRoleSpec>>;
  imagePlacement: ExtractedImagePlacement[];
  shapeComposition: ExtractedShapeObject[];
  spacingRules: {
    marginLeftRel: number;
    marginRightRel: number;
    marginTopRel: number;
    marginBottomRel: number;
    whitespaceRatio: number;
    columnCount: number;
  };
  compositionDescription: string;
  focalPoint: 'left' | 'right' | 'center' | 'top' | 'full_bleed';
}

export interface ReferenceCompositionRules {
  balanceStyle: 'symmetric' | 'asymmetric' | 'editorial_mixed';
  avgWhitespaceRatio: number;
  scaleContrastRatio: number;
  usesLayeringOrOverlap: boolean;
  imageFramingStyle: 'full_bleed' | 'framed_split' | 'card_embedded' | 'minimal_or_none';
  typographyAsVisualElement: boolean;
  recurringMotifCount: number;
  summary: string;
}

export interface ReferenceCoverRules {
  sourceSlide: number;
  background: ExtractedBackgroundSpec;
  titleBox?: RelativeBox;
  subtitleBox?: RelativeBox;
  metaBox?: RelativeBox;
  decorativeShapes: ExtractedShapeObject[];
  coverImages: ExtractedImagePlacement[];
  titleTypography?: ReferenceTypographyRoleSpec;
  subtitleTypography?: ReferenceTypographyRoleSpec;
}

export interface DesignReferenceProfile {
  schemaVersion: 1;
  referenceId: string;
  name: string;
  originalFilename: string;
  sourceFormat: 'pptx' | 'pdf';
  slideDimensions: {
    widthIn: number;
    heightIn: number;
    aspectRatioLabel: string; // e.g., '16:9', '4:3', '16:10', 'custom'
  };
  slideCount: number;
  extractedFonts: ExtractedFontRecord[];
  typographySystem: Record<TypographyRoleId, ReferenceTypographyRoleSpec>;
  colorSystem: ReferenceColorSystem;
  visualAssets: ReferenceAsset[];
  shapeLibrary: ExtractedShapeObject[];
  graphicLanguage: {
    usesAccentBars: boolean;
    usesGeometricPanels: boolean;
    usesDividers: boolean;
    usesRoundedCards: boolean;
    usesGradients: boolean;
    usesShadows: boolean;
    summary: string;
  };
  layoutPatterns: ReferenceLayoutPattern[];
  compositionRules: ReferenceCompositionRules;
  coverRules?: ReferenceCoverRules;
  slideClassifications: Array<{
    slideNumber: number;
    category: ReferenceSlideCategory;
    confidence: number;
    rationale: string;
  }>;
  referenceFidelity: DesignReferenceFidelityMode;
  extractionStatus: 'complete' | 'partial' | 'fallback';
  extractionWarnings: string[];
  unsupportedElements: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DesignFidelityCheckItem {
  dimension:
    | 'font_consistency'
    | 'typography_hierarchy'
    | 'color_consistency'
    | 'layout_pattern_similarity'
    | 'image_placement_similarity'
    | 'graphic_element_consistency'
    | 'composition_similarity'
    | 'spacing_alignment'
    | 'asset_reuse_correctness'
    | 'content_isolation';
  score: number; // 0..100
  status: 'pass' | 'partial' | 'warn' | 'fail';
  detail: string;
}

export interface DesignFidelityReport {
  referenceId: string;
  referenceName: string;
  fidelityMode: DesignReferenceFidelityMode;
  /** Transparent weighted composite of deterministic Structural (50%) + Composition (50%) */
  overallFidelityScore: number; // 0..100
  /** Deterministic OpenXML structure: fonts, hierarchy, colors, canvas, native objects, editability */
  structuralFidelity: number;
  /** Deterministic geometry & layout: pattern diversity, positioning, image placement/crop, spacing, alignment */
  compositionFidelity: number;
  /** Explicitly labeled rendered visual comparison (never fabricated from OpenXML metadata alone) */
  visualFidelity: {
    score: number | null;
    method: 'not_evaluated_requires_rendered_inspection' | 'qualitative_rendered_inspection' | 'ai_assisted_visual';
    label: string;
    notes: string;
  };
  typographyFidelity: number;
  layoutFidelity: number;
  colorFidelity: number;
  graphicLanguageFidelity: number;
  layoutDiversityRatio: number; // unique matched reference slides / content slides (0..1)
  uniqueReferenceSlidesUsed: number[];
  assetReuseCount: number;
  assetDecisions: AssetReuseDecision[];
  reconstructedSlideCount: number;
  adaptedSlideCount: number;
  contentIsolationPassed: boolean;
  editabilityVerified: boolean;
  scoreFormulaNote: string;
  checks: DesignFidelityCheckItem[];
  knownSubstitutions: string[];
  unsupportedElements: string[];
  limitations: string[];
  slideComparisons: Array<{
    generatedSlideNumber: number;
    matchedReferenceSlide?: number;
    matchedLayoutCategory: string;
    matchedCompositionVariant?: CompositionVariantId;
    similarityScore?: number;
    mode: 'reconstructed' | 'adapted';
    similarityNotes: string;
  }>;
  auditedAt: string;
}
