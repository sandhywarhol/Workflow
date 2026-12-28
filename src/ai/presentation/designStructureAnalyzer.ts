/**
 * High-Fidelity Design Reference Cloning Engine — Phase B & E:
 * Design Structure, Composition & Typography Analyzer
 *
 * Transforms raw DeepPptxExtractionResult into a complete, actionable `DesignReferenceProfile`:
 * - Exact font extraction, role mapping (9 typography roles), availability check & explicit substitution reporting
 * - Actual color system from observed slide backgrounds, fills, typography, and theme XML
 * - Geometry-driven slide classification (14 composition categories)
 * - Recurring `ReferenceLayoutPattern[]` with normalized relative coordinates, margins, whitespace, and focal point
 * - Cover rules (`ReferenceCoverRules`) extracted directly from Slide 1
 * - Composition & graphic language synthesis
 */
import type { DeepExtractedRun, DeepExtractedSlide, DeepPptxExtractionResult } from './deepPptxExtractor';
import type {
  CompositionVariantId,
  DesignReferenceFidelityMode,
  DesignReferenceProfile,
  ExtractedFontRecord,
  ExtractedShapeObject,
  ReferenceColorSystem,
  ReferenceCompositionRules,
  ReferenceCoverRules,
  ReferenceLayoutPattern,
  ReferenceSlideCategory,
  ReferenceTypographyRoleSpec,
  TypographyRoleId,
} from './designReferenceTypes';

/** Fonts reliably installed on macOS + LibreOffice + PowerPoint */
const COMMON_SYSTEM_FONTS = new Set([
  'arial',
  'helvetica',
  'helvetica neue',
  'georgia',
  'times new roman',
  'garamond',
  'palatino',
  'baskerville',
  'avenir',
  'avenir next',
  'futura',
  'gill sans',
  'optima',
  'trebuchet ms',
  'verdana',
  'tahoma',
  'courier new',
  'menlo',
  'calibri',
  'cambria',
  'candara',
  'consolas',
  'sf pro',
  'sf pro display',
  'sf pro text',
]);

function suggestFallbackFont(family: string): string {
  const lower = family.toLowerCase();
  if (/playfair|merriweather|lora|libre baskerville|bodoni|didot|cormorant|serif|garamond|times|georgia|cambria/.test(lower)) {
    return 'Georgia';
  }
  if (/montserrat|poppins|futura|avenir|century gothic|raleway|quicksand|trebuchet/.test(lower)) {
    return 'Trebuchet MS';
  }
  if (/mono|code|courier|consolas|menlo|fira code/.test(lower)) {
    return 'Courier New';
  }
  if (/inter|roboto|open sans|lato|helvetica|neue|work sans|dm sans|plus jakarta|arial/.test(lower)) {
    return 'Helvetica Neue';
  }
  return 'Calibri';
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return 0.5;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function classifyRunRole(run: DeepExtractedRun): TypographyRoleId {
  const sz = run.fontSizePt ?? 12;
  const ph = (run.placeholderType || '').toLowerCase();
  if (run.slideNumber === 1) {
    if (ph === 'ctrtitle' || ph === 'title' || sz >= 28) return 'display_cover';
    if (ph === 'subtitle' || (sz >= 13 && sz < 28 && run.box.y > 0.35 && run.box.y < 0.78)) return 'subtitle';
    if (run.box.y >= 0.78 || sz <= 11) return 'footnote';
  }
  if (run.isNumericHeavy && sz >= 22) return 'numerical_highlight';
  if (ph === 'title' || (sz >= 20 && run.box.y <= 0.25)) return 'slide_heading';
  if (sz >= 26 && run.charCount <= 60) return 'section_heading';
  if (sz >= 14 && sz < 20 && run.charCount <= 110 && run.box.y <= 0.35) return 'subtitle';
  if (sz <= 9.5 && run.box.y >= 0.84) return 'footnote';
  if (sz <= 10.5 && run.charCount <= 35 && run.bold) return 'label';
  if (sz <= 10.5) return 'caption';
  return 'body';
}

function buildTypographyAndFonts(
  deep: DeepPptxExtractionResult,
  textPrimary: string,
  textMuted: string,
  coverText: string,
  accent: string,
): {
  extractedFonts: ExtractedFontRecord[];
  typographySystem: Record<TypographyRoleId, ReferenceTypographyRoleSpec>;
  fontWarnings: string[];
} {
  const fontMap = new Map<
    string,
    { script: ExtractedFontRecord['script']; count: number; sizes: Set<number>; roles: Set<TypographyRoleId> }
  >();
  const roleRuns = new Map<TypographyRoleId, DeepExtractedRun[]>();

  const registerFont = (family: string | undefined, script: ExtractedFontRecord['script'], sizePt?: number, role?: TypographyRoleId) => {
    if (!family || !family.trim()) return;
    const clean = family.trim();
    const rec = fontMap.get(clean) || { script, count: 0, sizes: new Set<number>(), roles: new Set<TypographyRoleId>() };
    rec.count += 1;
    if (sizePt) rec.sizes.add(Math.round(sizePt));
    if (role) rec.roles.add(role);
    fontMap.set(clean, rec);
  };

  if (deep.themeFonts.majorLatin) registerFont(deep.themeFonts.majorLatin, 'theme_major');
  if (deep.themeFonts.minorLatin) registerFont(deep.themeFonts.minorLatin, 'theme_minor');

  for (const slide of deep.slides) {
    for (const run of slide.runs) {
      const role = classifyRunRole(run);
      if (!roleRuns.has(role)) roleRuns.set(role, []);
      roleRuns.get(role)!.push(run);
      registerFont(run.fontFamily, run.script, run.fontSizePt, role);
    }
  }

  const fontWarnings: string[] = [];
  const extractedFonts: ExtractedFontRecord[] = Array.from(fontMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([family, info]) => {
      const available = COMMON_SYSTEM_FONTS.has(family.toLowerCase());
      const fallback = available ? undefined : suggestFallbackFont(family);
      const substitutionNote = available
        ? undefined
        : `Font "${family}" is not guaranteed installed; applied style-matched fallback "${fallback}" in generated slides.`;
      if (substitutionNote) fontWarnings.push(substitutionNote);
      return {
        family,
        script: info.script,
        usageCount: info.count,
        usedSizesPt: Array.from(info.sizes).sort((a, b) => b - a),
        roles: Array.from(info.roles),
        availableInEnvironment: available,
        fallbackFamily: fallback,
        substitutionNote,
      };
    });

  // Prefer explicitly declared slide-run fonts (`script === 'latin'`) over default theme Arial/Calibri
  const explicitFonts = extractedFonts.filter((f) => f.script === 'latin');
  const explicitDisplayFont = explicitFonts
    .filter((f) => f.usedSizesPt.some((sz) => sz >= 20))
    .sort((a, b) => Math.max(...b.usedSizesPt, 0) - Math.max(...a.usedSizesPt, 0))[0]?.family;
  const explicitBodyFont = explicitFonts
    .filter((f) => f.family !== explicitDisplayFont && f.usedSizesPt.some((sz) => sz >= 9 && sz <= 15))
    .sort((a, b) => b.usageCount - a.usageCount)[0]?.family;

  const primaryHeadingFont =
    explicitDisplayFont ||
    roleRuns.get('display_cover')?.find((r) => r.script === 'latin')?.fontFamily ||
    roleRuns.get('slide_heading')?.find((r) => r.script === 'latin')?.fontFamily ||
    deep.themeFonts.majorLatin ||
    extractedFonts[0]?.family ||
    'Calibri';
  const primaryBodyFont =
    explicitBodyFont ||
    roleRuns.get('body')?.find((r) => r.script === 'latin')?.fontFamily ||
    deep.themeFonts.minorLatin ||
    extractedFonts[1]?.family ||
    primaryHeadingFont;

  const pickRoleSpec = (
    role: TypographyRoleId,
    defaults: Omit<ReferenceTypographyRoleSpec, 'role'>,
  ): ReferenceTypographyRoleSpec => {
    const list = roleRuns.get(role) || [];
    if (list.length === 0) {
      const avail = COMMON_SYSTEM_FONTS.has(defaults.fontFamily.toLowerCase());
      return {
        role,
        ...defaults,
        fallbackFamily: avail ? undefined : suggestFallbackFont(defaults.fontFamily),
      };
    }
    // Prefer runs that declare an explicit font family (`script === 'latin'`) over inherited theme fallback
    const explicitList = list.filter((r) => r.script === 'latin');
    const pool = explicitList.length > 0 ? explicitList : list;
    const sorted = [...pool].sort((a, b) => (b.fontSizePt || 0) - (a.fontSizePt || 0));
    const rep = sorted[Math.floor(sorted.length / 3)] || sorted[0];
    const fam = rep.fontFamily || defaults.fontFamily;
    const avail = COMMON_SYSTEM_FONTS.has(fam.toLowerCase());
    return {
      role,
      fontFamily: fam,
      fallbackFamily: avail ? undefined : suggestFallbackFont(fam),
      fontSizePt: rep.fontSizePt || defaults.fontSizePt,
      bold: rep.bold || defaults.bold,
      italic: rep.italic,
      underline: rep.underline,
      color: rep.color || defaults.color,
      charSpacingPt: rep.charSpacingPt,
      align: rep.align || defaults.align,
      valign: rep.valign || defaults.valign,
      lineSpacingPct: rep.lineSpacingPct,
      spaceBeforePt: rep.spaceBeforePt,
      spaceAfterPt: rep.spaceAfterPt,
    };
  };

  const typographySystem: Record<TypographyRoleId, ReferenceTypographyRoleSpec> = {
    display_cover: pickRoleSpec('display_cover', {
      fontFamily: primaryHeadingFont,
      fontSizePt: 36,
      bold: true,
      italic: false,
      color: coverText,
      align: 'left',
    }),
    section_heading: pickRoleSpec('section_heading', {
      fontFamily: primaryHeadingFont,
      fontSizePt: 28,
      bold: true,
      italic: false,
      color: textPrimary,
      align: 'left',
    }),
    slide_heading: pickRoleSpec('slide_heading', {
      fontFamily: primaryHeadingFont,
      fontSizePt: 22,
      bold: true,
      italic: false,
      color: textPrimary,
      align: 'left',
    }),
    subtitle: pickRoleSpec('subtitle', {
      fontFamily: primaryBodyFont,
      fontSizePt: 14,
      bold: false,
      italic: false,
      color: textMuted,
      align: 'left',
    }),
    body: pickRoleSpec('body', {
      fontFamily: primaryBodyFont,
      fontSizePt: 11.5,
      bold: false,
      italic: false,
      color: textPrimary,
      align: 'left',
    }),
    caption: pickRoleSpec('caption', {
      fontFamily: primaryBodyFont,
      fontSizePt: 9.5,
      bold: false,
      italic: true,
      color: textMuted,
      align: 'left',
    }),
    footnote: pickRoleSpec('footnote', {
      fontFamily: primaryBodyFont,
      fontSizePt: 8.5,
      bold: false,
      italic: false,
      color: textMuted,
      align: 'left',
    }),
    label: pickRoleSpec('label', {
      fontFamily: primaryBodyFont,
      fontSizePt: 9.5,
      bold: true,
      italic: false,
      color: accent,
      align: 'left',
    }),
    numerical_highlight: pickRoleSpec('numerical_highlight', {
      fontFamily: primaryHeadingFont,
      fontSizePt: 34,
      bold: true,
      italic: false,
      color: accent,
      align: 'left',
    }),
  };

  return { extractedFonts, typographySystem, fontWarnings };
}

function buildColorSystem(deep: DeepPptxExtractionResult): ReferenceColorSystem {
  const counts = new Map<string, { count: number; hint: string }>();
  const bump = (hex: string | undefined, hint: string, weight = 1) => {
    if (!hex || !/^[0-9A-Fa-f]{6}$/.test(hex)) return;
    const up = hex.toUpperCase();
    const cur = counts.get(up) || { count: 0, hint };
    cur.count += weight;
    counts.set(up, cur);
  };

  for (const [k, v] of Object.entries(deep.themeColors)) {
    bump(v, `theme:${k}`, 2);
  }
  const contentBgs: string[] = [];
  let coverBg = deep.slides[0]?.background.color || deep.themeColors.dk2 || deep.themeColors.accent1 || '1E3A5F';

  for (const s of deep.slides) {
    if (s.background.color) {
      bump(s.background.color, s.slideNumber === 1 ? 'cover_bg' : 'slide_bg', 4);
      if (s.slideNumber > 1) contentBgs.push(s.background.color);
    }
    for (const sh of s.shapes) {
      if (sh.fillColor) bump(sh.fillColor, sh.isDecorative ? 'decorative_fill' : 'shape_fill', sh.isDecorative ? 3 : 2);
      if (sh.borderColor) bump(sh.borderColor, 'border', 1);
      if (sh.dominantTextColor) bump(sh.dominantTextColor, 'text', 2);
    }
  }

  // Pick most frequent content background
  const bgFreq = new Map<string, number>();
  for (const b of contentBgs) bgFreq.set(b, (bgFreq.get(b) || 0) + 1);
  const topContentBg = Array.from(bgFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  const background = topContentBg || deep.themeColors.lt1 || 'F8FAFC';

  const observedColors = Array.from(counts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 14)
    .map(([hex, v]) => ({ hex, count: v.count, roleHint: v.hint }));

  const bgLum = hexLuminance(background);
  const isDarkContentBg = bgLum < 0.38;

  // Find distinct brand/accent fills not equal to background
  const decorativeFills = observedColors
    .filter((c) => c.hex !== background && (c.roleHint.includes('fill') || c.roleHint.includes('accent')))
    .map((c) => c.hex);
  const nonBgColors = observedColors.filter((c) => c.hex !== background).map((c) => c.hex);

  const primary =
    decorativeFills[0] ||
    deep.themeColors.accent1 ||
    deep.themeColors.dk2 ||
    nonBgColors[0] ||
    '1E3A5F';
  const secondary =
    decorativeFills.find((c) => c !== primary) ||
    deep.themeColors.accent2 ||
    nonBgColors.find((c) => c !== primary) ||
    '475569';
  const accent =
    decorativeFills.find((c) => c !== primary && c !== secondary) ||
    deep.themeColors.accent3 ||
    primary;

  const textPrimary = isDarkContentBg ? 'F8FAFC' : deep.themeColors.dk1 || '1E293B';
  const textMuted = isDarkContentBg ? 'CBD5E1' : '64748B';
  const coverText =
    deep.slides[0]?.runs.find((r) => (r.fontSizePt || 0) >= 20 && r.color)?.color ||
    (hexLuminance(coverBg) >= 0.45 ? deep.themeColors.dk1 || primary : 'FFFFFF');
  const surface = isDarkContentBg ? '1E293B' : 'FFFFFF';
  const line = isDarkContentBg ? '334155' : 'CBD5E1';

  return {
    background,
    coverBackground: coverBg,
    surface,
    primary,
    secondary,
    accent,
    textPrimary,
    textMuted,
    coverText,
    line,
    themeColors: deep.themeColors,
    observedColors,
  };
}

function classifySlideComposition(
  slide: DeepExtractedSlide,
  totalSlides: number,
): { category: ReferenceSlideCategory; confidence: number; rationale: string; focalPoint: ReferenceLayoutPattern['focalPoint'] } {
  const totalImgArea = slide.images.reduce((s, img) => s + img.box.w * img.box.h, 0);
  const hasFullBleedImg = slide.images.some((i) => i.isFullBleed) || slide.background.kind === 'image';
  const textShapes = slide.shapes.filter((sh) => sh.hasText);
  const totalTextChars = textShapes.reduce((s, sh) => s + sh.textCharCount, 0);
  const maxFontSize = slide.runs.reduce((m, r) => Math.max(m, r.fontSizePt || 0), 0);
  const numericHighlights = slide.runs.filter((r) => r.isNumericHeavy && (r.fontSizePt || 0) >= 22);
  const decorativeCount = slide.shapes.filter((sh) => sh.isDecorative).length;

  // Determine focal point from dominant image or largest text box
  const largestImg = [...slide.images].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
  let focalPoint: ReferenceLayoutPattern['focalPoint'] = 'center';
  if (hasFullBleedImg) focalPoint = 'full_bleed';
  else if (largestImg) {
    focalPoint = largestImg.box.x + largestImg.box.w / 2 < 0.45 ? 'left' : largestImg.box.x + largestImg.box.w / 2 > 0.55 ? 'right' : 'center';
  } else if (textShapes.length > 0) {
    const largestTxt = [...textShapes].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
    focalPoint = largestTxt.box.x < 0.25 && largestTxt.box.w < 0.65 ? 'left' : 'top';
  }

  if (slide.slideNumber === 1) {
    return { category: 'cover', confidence: 0.96, rationale: 'Slide 1 title/cover composition.', focalPoint };
  }
  if (slide.slideNumber === totalSlides && totalTextChars < 180 && !slide.hasTable && !slide.hasChart && slide.images.length === 0) {
    return { category: 'closing', confidence: 0.85, rationale: 'Final low-density closing slide.', focalPoint };
  }
  if (slide.hasChart || slide.hasTable) {
    return {
      category: 'data_visualization',
      confidence: 0.92,
      rationale: `Contains native ${slide.hasChart ? 'chart' : 'table'} frame.`,
      focalPoint,
    };
  }
  if (hasFullBleedImg && totalTextChars < 240) {
    return {
      category: 'full_bleed_photography',
      confidence: 0.9,
      rationale: 'Full-bleed image dominates slide canvas with overlay typography.',
      focalPoint: 'full_bleed',
    };
  }
  if (slide.images.length >= 1 && totalImgArea >= 0.14 && textShapes.length >= 1) {
    return {
      category: 'image_text_split',
      confidence: 0.88,
      rationale: `Split composition with ${slide.images.length} embedded visual(s) (${Math.round(totalImgArea * 100)}% area) paired with text.`,
      focalPoint,
    };
  }
  if (numericHighlights.length >= 2) {
    return {
      category: 'infographic',
      confidence: 0.84,
      rationale: `${numericHighlights.length} large numerical highlights with structured cards.`,
      focalPoint,
    };
  }
  // Detect horizontal multi-column or timeline structures
  const bodyCards = slide.shapes.filter((sh) => sh.box.y > 0.22 && sh.box.w >= 0.14 && sh.box.w <= 0.45 && sh.box.h >= 0.2);
  const hasArrows = slide.shapes.some((sh) => sh.kind === 'arrow');
  if (bodyCards.length >= 3 && hasArrows) {
    return { category: 'timeline', confidence: 0.85, rationale: 'Sequential cards connected by directional arrows.', focalPoint: 'center' };
  }
  if (bodyCards.length === 2 && Math.abs(bodyCards[0].box.y - bodyCards[1].box.y) < 0.08) {
    return { category: 'comparison', confidence: 0.82, rationale: 'Two parallel side-by-side columns/cards.', focalPoint: 'center' };
  }
  if (bodyCards.length >= 3) {
    return { category: 'multi_column', confidence: 0.83, rationale: `${bodyCards.length}-column card/grid composition.`, focalPoint: 'center' };
  }
  if (maxFontSize >= 26 && totalTextChars < 150 && textShapes.length <= 2) {
    return {
      category: slide.runs.some((r) => r.italic) ? 'quote' : 'section_divider',
      confidence: 0.8,
      rationale: 'High-scale minimal typography composition.',
      focalPoint,
    };
  }
  if (decorativeCount >= 3 && slide.images.length === 0) {
    return { category: 'typography_led', confidence: 0.78, rationale: 'Structured graphic-led typographic composition.', focalPoint };
  }
  return { category: 'typography_led', confidence: 0.75, rationale: 'Editorial typography-led layout.', focalPoint };
}

function detectCompositionVariant(
  slide: DeepExtractedSlide,
  category: ReferenceSlideCategory,
  colCount: number,
  focalPoint: ReferenceLayoutPattern['focalPoint'],
): CompositionVariantId {
  if (category === 'cover') return 'cover_composition';
  if (category === 'data_visualization' || slide.hasTable || slide.hasChart) return 'data_focused';
  const numRuns = slide.runs.filter((r) => r.isNumericHeavy && (r.fontSizePt || 0) >= 20);
  if (category === 'infographic' || numRuns.length >= 2) return 'large_numerical';
  if (slide.images.length >= 1) return 'text_with_illustration';

  const textShapes = slide.shapes.filter((s) => s.hasText);
  const centeredCount = textShapes.filter((s) => s.align === 'center').length;
  const leftCount = textShapes.filter((s) => s.align === 'left' || !s.align).length;
  const bodyShapes = textShapes.filter((s) => s.box.y > 0.2);

  if (colCount >= 3 || category === 'multi_column' || category === 'timeline') return 'multi_column_text';
  if (colCount === 2 || category === 'comparison') return 'split_text';

  const hasEdgeFrame = slide.shapes.some(
    (s) => s.isDecorative && (s.box.x < 0.08 || s.box.x + s.box.w > 0.92 || s.box.y < 0.14 || s.box.y + s.box.h > 0.88),
  );
  if (focalPoint === 'left' || focalPoint === 'right') return 'asymmetric_composition';
  if (centeredCount >= Math.max(1, Math.ceil(textShapes.length * 0.6))) return 'centered_title_text';
  if (hasEdgeFrame && bodyShapes.length <= 3) return 'decorative_framed';
  if (leftCount >= centeredCount) return 'left_editorial';
  return 'centered_title_text';
}

export function analyzeDesignStructure(
  deep: DeepPptxExtractionResult,
  params: {
    referenceId: string;
    originalFilename: string;
    fidelityMode?: DesignReferenceFidelityMode;
  },
): DesignReferenceProfile {
  const now = new Date().toISOString();
  const colorSystem = buildColorSystem(deep);
  const { extractedFonts, typographySystem, fontWarnings } = buildTypographyAndFonts(
    deep,
    colorSystem.textPrimary,
    colorSystem.textMuted,
    colorSystem.coverText,
    colorSystem.accent,
  );

  const layoutPatterns: ReferenceLayoutPattern[] = [];
  const slideClassifications: DesignReferenceProfile['slideClassifications'] = [];
  const allDecorativeShapes: ExtractedShapeObject[] = [];
  let totalWhitespace = 0;
  let overlapDetected = false;

  for (const slide of deep.slides) {
    const cls = classifySlideComposition(slide, deep.slides.length);
    slideClassifications.push({
      slideNumber: slide.slideNumber,
      category: cls.category,
      confidence: cls.confidence,
      rationale: cls.rationale,
    });

    const contentBoxes = [
      ...slide.shapes.map((s) => s.box),
      ...slide.images.map((i) => i.box),
    ];
    const coveredArea = Math.min(
      0.95,
      contentBoxes.reduce((sum, b) => sum + b.w * b.h, 0),
    );
    const whitespaceRatio = Number(Math.max(0.05, 1 - coveredArea).toFixed(2));
    totalWhitespace += whitespaceRatio;

    // Detect intentional layering/overlap
    for (let i = 0; i < contentBoxes.length; i++) {
      for (let j = i + 1; j < contentBoxes.length; j++) {
        const a = contentBoxes[i];
        const b = contentBoxes[j];
        const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        if (ix * iy > 0.02) overlapDetected = true;
      }
    }

    const nonFullBleedBoxes = contentBoxes.filter((b) => b.w < 0.94 && b.h < 0.94);
    const marginLeftRel = nonFullBleedBoxes.length > 0 ? Math.min(...nonFullBleedBoxes.map((b) => b.x)) : 0.05;
    const marginRightRel =
      nonFullBleedBoxes.length > 0 ? Math.max(0, 1 - Math.max(...nonFullBleedBoxes.map((b) => b.x + b.w))) : 0.05;
    const marginTopRel = nonFullBleedBoxes.length > 0 ? Math.min(...nonFullBleedBoxes.map((b) => b.y)) : 0.05;
    const marginBottomRel =
      nonFullBleedBoxes.length > 0 ? Math.max(0, 1 - Math.max(...nonFullBleedBoxes.map((b) => b.y + b.h))) : 0.05;

    const decorativeShapes = slide.shapes.filter((sh) => sh.isDecorative);
    allDecorativeShapes.push(...decorativeShapes);

    const distinctColStarts = new Set(
      slide.shapes
        .filter((s) => s.box.y > 0.2 && s.box.w < 0.55)
        .map((s) => Math.round(s.box.x * 5)),
    ).size;

    const reusability: ReferenceLayoutPattern['reusability'] =
      cls.category === 'cover'
        ? 'cover_specific'
        : cls.category === 'section_divider'
          ? 'section_specific'
          : cls.category === 'data_visualization'
            ? 'data_specific'
            : 'reusable';

    const slideRoleMap: Partial<Record<TypographyRoleId, ReferenceTypographyRoleSpec>> = {};
    for (const r of slide.runs) {
      const role = classifyRunRole(r);
      if (!slideRoleMap[role]) {
        slideRoleMap[role] = {
          ...typographySystem[role],
          fontFamily: r.fontFamily || typographySystem[role].fontFamily,
          fontSizePt: r.fontSizePt || typographySystem[role].fontSizePt,
          color: r.color || typographySystem[role].color,
          bold: r.bold,
          italic: r.italic,
          align: r.align || typographySystem[role].align,
        };
      }
    }

    const compositionVariant = detectCompositionVariant(slide, cls.category, Math.max(1, distinctColStarts), cls.focalPoint);
    layoutPatterns.push({
      layoutId: `${params.referenceId}-layout-${slide.slideNumber}`,
      referenceId: params.referenceId,
      sourceSlide: slide.slideNumber,
      layoutName: `Slide ${slide.slideNumber} · ${cls.category.replace(/_/g, ' ')}`,
      layoutCategory: cls.category,
      compositionVariant,
      reusability,
      background: slide.background,
      objectGeometry: slide.shapes,
      typographyRoles: slideRoleMap,
      imagePlacement: slide.images,
      shapeComposition: decorativeShapes,
      spacingRules: {
        marginLeftRel: Number(marginLeftRel.toFixed(3)),
        marginRightRel: Number(marginRightRel.toFixed(3)),
        marginTopRel: Number(marginTopRel.toFixed(3)),
        marginBottomRel: Number(marginBottomRel.toFixed(3)),
        whitespaceRatio,
        columnCount: Math.max(1, distinctColStarts),
      },
      compositionDescription: cls.rationale,
      focalPoint: cls.focalPoint,
    });
  }

  // Extract Slide 1 Cover Rules (prioritize ctrTitle/title placeholder or largest/uppermost text box)
  const s1 = deep.slides[0];
  let coverRules: ReferenceCoverRules | undefined;
  if (s1) {
    const textBoxes = s1.shapes.filter((sh) => sh.hasText);
    const scoreCoverTitle = (sh: ExtractedShapeObject) => {
      const ph = (sh.placeholderType || '').toLowerCase();
      const phBonus = ph === 'ctrtitle' || ph === 'title' ? 100 : 0;
      const sizeScore = (sh.dominantFontSizePt || 0) * 1.2;
      const areaScore = sh.box.w * sh.box.h * 180;
      const upperBonus = sh.box.y < 0.45 ? 18 : 0;
      return phBonus + sizeScore + areaScore + upperBonus;
    };
    const ranked = [...textBoxes].sort((a, b) => scoreCoverTitle(b) - scoreCoverTitle(a));
    const titleShape = ranked[0];
    const subtitleShape = ranked.find((b) => b.id !== titleShape?.id && b.box.y < 0.82);
    const metaShape = ranked.find((b) => b.id !== titleShape?.id && b.id !== subtitleShape?.id);
    coverRules = {
      sourceSlide: 1,
      background: s1.background,
      titleBox: titleShape?.box,
      subtitleBox: subtitleShape?.box,
      metaBox: metaShape?.box,
      decorativeShapes: s1.shapes.filter((sh) => sh.isDecorative && sh.kind !== 'freeform'),
      coverImages: s1.images,
      titleTypography: typographySystem.display_cover,
      subtitleTypography: typographySystem.subtitle,
    };
  }

  const avgWhitespaceRatio =
    deep.slides.length > 0 ? Number((totalWhitespace / deep.slides.length).toFixed(2)) : 0.45;
  const scaleContrastRatio = Number(
    (typographySystem.display_cover.fontSizePt / Math.max(8, typographySystem.body.fontSizePt)).toFixed(2),
  );
  const asymmetricCount = layoutPatterns.filter((p) => p.focalPoint === 'left' || p.focalPoint === 'right').length;
  const balanceStyle: ReferenceCompositionRules['balanceStyle'] =
    asymmetricCount >= Math.ceil(layoutPatterns.length * 0.4)
      ? 'asymmetric'
      : asymmetricCount > 0
        ? 'editorial_mixed'
        : 'symmetric';

  const hasFullBleed = layoutPatterns.some((p) => p.layoutCategory === 'full_bleed_photography');
  const hasSplit = layoutPatterns.some((p) => p.layoutCategory === 'image_text_split');
  const imageFramingStyle: ReferenceCompositionRules['imageFramingStyle'] = hasFullBleed
    ? 'full_bleed'
    : hasSplit
      ? 'framed_split'
      : deep.assets.length > 0
        ? 'card_embedded'
        : 'minimal_or_none';

  const compositionRules: ReferenceCompositionRules = {
    balanceStyle,
    avgWhitespaceRatio,
    scaleContrastRatio,
    usesLayeringOrOverlap: overlapDetected,
    imageFramingStyle,
    typographyAsVisualElement: scaleContrastRatio >= 2.6,
    recurringMotifCount: allDecorativeShapes.length,
    summary: `${balanceStyle} composition (${Math.round(avgWhitespaceRatio * 100)}% avg whitespace, ${scaleContrastRatio}x display-to-body scale contrast, ${imageFramingStyle.replace(/_/g, ' ')} imagery).`,
  };

  const usesAccentBars = allDecorativeShapes.some((s) => s.kind === 'rect' && (s.box.w < 0.04 || s.box.h < 0.04));
  const usesGeometricPanels = allDecorativeShapes.some((s) => (s.kind === 'rect' || s.kind === 'ellipse') && s.box.w * s.box.h >= 0.08);
  const usesDividers = allDecorativeShapes.some((s) => s.kind === 'line');
  const usesRoundedCards = deep.slides.some((s) => s.shapes.some((sh) => sh.kind === 'roundRect'));
  const usesGradients = deep.slides.some((s) => s.background.kind === 'gradient' || s.shapes.some((sh) => Boolean(sh.gradientStops?.length)));
  const usesShadows = deep.slides.some((s) => s.shapes.some((sh) => Boolean(sh.hasShadow)));

  const baseName = params.originalFilename.replace(/\.(pptx|pdf)$/i, '').replace(/[_-]+/g, ' ').trim();

  return {
    schemaVersion: 1,
    referenceId: params.referenceId,
    name: `${baseName || 'Reference'} Design System`,
    originalFilename: params.originalFilename,
    sourceFormat: 'pptx',
    slideDimensions: {
      widthIn: deep.widthIn,
      heightIn: deep.heightIn,
      aspectRatioLabel: deep.aspectRatioLabel,
    },
    slideCount: deep.slides.length,
    extractedFonts,
    typographySystem,
    colorSystem,
    visualAssets: deep.assets,
    shapeLibrary: allDecorativeShapes.slice(0, 40),
    graphicLanguage: {
      usesAccentBars,
      usesGeometricPanels,
      usesDividers,
      usesRoundedCards,
      usesGradients,
      usesShadows,
      summary: [
        usesAccentBars ? 'accent bars' : '',
        usesGeometricPanels ? 'geometric panels' : '',
        usesDividers ? 'hairline dividers' : '',
        usesRoundedCards ? 'rounded cards' : '',
        usesGradients ? 'gradients' : '',
        usesShadows ? 'subtle shadows' : '',
      ]
        .filter(Boolean)
        .join(', ') || 'minimalist typographic framing',
    },
    layoutPatterns,
    compositionRules,
    coverRules,
    slideClassifications,
    referenceFidelity: params.fidelityMode || 'high',
    extractionStatus: deep.warnings.length > 0 || fontWarnings.length > 0 ? 'partial' : 'complete',
    extractionWarnings: [...deep.warnings, ...fontWarnings],
    unsupportedElements: deep.unsupportedElements,
    createdAt: now,
    updatedAt: now,
  };
}
