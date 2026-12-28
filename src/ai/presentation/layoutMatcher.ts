/**
 * Composition-level Reference Layout Matcher (Design Cloning Quality Refinement — P0)
 *
 * Replaces category-only matching. Each generated content slide is scored against EVERY reusable
 * reference layout pattern using geometry-derived features:
 *   - composition variant compatibility (centered / left-editorial / split / numeric / framed /
 *     multi-column / illustration / asymmetric / data)
 *   - image slot compatibility
 *   - column structure
 *   - whitespace vs. text density
 *   - heading alignment
 *   - decorative framing placement
 * A diversity constraint (per-pattern, per-signature, and consecutive-repeat penalties) prevents one
 * reference slide from becoming the default for every content slide, while still allowing repetition
 * when the content genuinely benefits from the same composition (a large similarity margin wins).
 *
 * No reference-specific colors, slide numbers, or filenames are used anywhere in this module.
 */
import type {
  CompositionVariantId,
  DesignReferenceProfile,
  ReferenceLayoutPattern,
} from './designReferenceTypes';
import type { PresentationPlan, PresentationSlideSpec } from './types';

export interface ContentIntent {
  variantPreference: Partial<Record<CompositionVariantId, number>>;
  wantsImage: boolean;
  columns: number;
  textChars: number;
  prefersCenteredHeading: boolean;
}

export interface ReferenceMatch {
  slideNumber: number;
  pattern?: ReferenceLayoutPattern;
  similarity: number; // 0..1
  mode: 'reconstructed' | 'adapted';
  rationale: string;
  subScores: {
    variant: number;
    image: number;
    columns: number;
    whitespace: number;
    alignment: number;
    decoration: number;
  };
  diversityPenalty: number;
  alternativesConsidered: Array<{ sourceSlide: number; adjusted: number }>;
}

function textLength(spec: PresentationSlideSpec): number {
  const parts: string[] = [spec.keyMessage || ''];
  parts.push(...(spec.bullets || []));
  (spec.infoCards || []).forEach((c) => parts.push(c.heading, c.description));
  (spec.categoryItems || []).forEach((c) => parts.push(c.heading, c.description));
  (spec.processSteps || []).forEach((c) => parts.push(c.title, c.description));
  (spec.kpiCards || []).forEach((k) => parts.push(k.label, k.value, k.note || ''));
  if (spec.leftColumn) parts.push(...spec.leftColumn.items);
  if (spec.rightColumn) parts.push(...spec.rightColumn.items);
  return parts.join(' ').length;
}

export function deriveContentIntent(spec: PresentationSlideSpec): ContentIntent {
  const textChars = textLength(spec);
  const base: ContentIntent = {
    variantPreference: {},
    wantsImage: false,
    columns: 1,
    textChars,
    prefersCenteredHeading: false,
  };
  switch (spec.layout) {
    case 'split_visual':
      base.variantPreference = { text_with_illustration: 1, asymmetric_composition: 0.7, split_text: 0.5 };
      base.wantsImage = true;
      base.columns = 2;
      break;
    case 'table':
    case 'chart':
    case 'comparison_matrix':
      base.variantPreference = { data_focused: 1, split_text: 0.55, multi_column_text: 0.4, left_editorial: 0.35 };
      base.columns = spec.layout === 'chart' && spec.bullets?.length ? 2 : 1;
      break;
    case 'kpi_cards':
    case 'big_metric_focus':
      base.variantPreference = { large_numerical: 1, multi_column_text: 0.7, decorative_framed: 0.5, centered_title_text: 0.45 };
      base.columns = Math.max(2, spec.kpiCards?.length || 2);
      break;
    case 'info_cards':
    case 'category_grid':
      base.variantPreference = { multi_column_text: 1, split_text: 0.55, decorative_framed: 0.45, large_numerical: 0.45 };
      base.columns = Math.max(2, (spec.infoCards || spec.categoryItems || []).length);
      break;
    case 'two_column':
      base.variantPreference = { split_text: 1, multi_column_text: 0.6, left_editorial: 0.4 };
      base.columns = 2;
      break;
    case 'process':
    case 'timeline':
      base.variantPreference = { multi_column_text: 1, asymmetric_composition: 0.4, decorative_framed: 0.4 };
      base.columns = Math.max(3, spec.processSteps?.length || 3);
      break;
    case 'minimal_statement':
    case 'conclusion':
      base.variantPreference = { centered_title_text: 1, decorative_framed: 0.8, left_editorial: 0.5, asymmetric_composition: 0.4 };
      base.prefersCenteredHeading = true;
      break;
    case 'asymmetric_editorial':
      base.variantPreference = { asymmetric_composition: 1, left_editorial: 0.8, text_with_illustration: 0.55, decorative_framed: 0.5 };
      break;
    case 'executive_summary':
    case 'bullets':
    default:
      base.variantPreference =
        textChars > 520
          ? { left_editorial: 1, split_text: 0.65, asymmetric_composition: 0.55, centered_title_text: 0.5 }
          : { centered_title_text: 0.85, decorative_framed: 0.8, left_editorial: 0.8, asymmetric_composition: 0.65, text_with_illustration: 0.4 };
      break;
  }
  if (spec.visualAssetDataUrl) base.wantsImage = true;
  return base;
}

function patternSignature(p: ReferenceLayoutPattern): string {
  return `${p.compositionVariant || 'x'}|${p.focalPoint}|${p.spacingRules.columnCount}|${p.imagePlacement.length > 0 ? 'img' : 'noimg'}|${p.typographyRoles.slide_heading?.align || 'l'}`;
}

function headingAlign(p: ReferenceLayoutPattern): 'left' | 'center' | 'right' {
  const a = p.typographyRoles.slide_heading?.align || p.typographyRoles.section_heading?.align;
  return a === 'center' ? 'center' : a === 'right' ? 'right' : 'left';
}

export function scoreLayoutSimilarity(
  intent: ContentIntent,
  p: ReferenceLayoutPattern,
  opts?: { imageAssetAvailable?: boolean },
): { total: number; sub: ReferenceMatch['subScores'] } {
  const variant = (p.compositionVariant && intent.variantPreference[p.compositionVariant]) || 0.12;

  const patternHasImage = p.imagePlacement.length > 0;
  let image = 0.6;
  if (intent.wantsImage) image = patternHasImage ? 1 : 0.25;
  else if (patternHasImage) image = opts?.imageAssetAvailable === false ? 0.35 : 0.55;

  const colDiff = Math.abs(Math.min(4, intent.columns) - Math.min(4, Math.max(1, p.spacingRules.columnCount)));
  const columns = Math.max(0, 1 - colDiff * 0.3);

  const expectedWhitespace = Math.max(0.3, Math.min(0.88, 1 - intent.textChars / 950));
  const whitespace = Math.max(0, 1 - Math.abs(p.spacingRules.whitespaceRatio - expectedWhitespace) * 1.6);

  const align = headingAlign(p);
  const alignment = intent.prefersCenteredHeading ? (align === 'center' ? 1 : 0.55) : align === 'center' ? 0.7 : 0.9;

  const edgeDeco = p.shapeComposition.filter(
    (s) => s.box.y < 0.14 || s.box.y + s.box.h > 0.88 || s.box.x < 0.08 || s.box.x + s.box.w > 0.92,
  ).length;
  const decoration = edgeDeco > 0 ? Math.min(1, 0.65 + edgeDeco * 0.1) : 0.55;

  const total =
    0.35 * variant + 0.15 * image + 0.15 * columns + 0.15 * whitespace + 0.1 * alignment + 0.1 * decoration;
  return {
    total: Number(total.toFixed(4)),
    sub: {
      variant: Number(variant.toFixed(3)),
      image: Number(image.toFixed(3)),
      columns: Number(columns.toFixed(3)),
      whitespace: Number(whitespace.toFixed(3)),
      alignment: Number(alignment.toFixed(3)),
      decoration: Number(decoration.toFixed(3)),
    },
  };
}

const USE_PENALTY = 0.2;
const SIGNATURE_PENALTY = 0.12;
const CONSECUTIVE_PENALTY = 0.3;

/**
 * Plans reference-layout matches for every non-cover slide with a diversity constraint.
 * Deterministic: ties resolve to the lowest reference slide number.
 */
export function planReferenceMatches(
  plan: PresentationPlan,
  profile: DesignReferenceProfile,
  opts?: { imageAssetAvailable?: boolean },
): ReferenceMatch[] {
  const pool = profile.layoutPatterns.filter(
    (p) => p.sourceSlide > 1 && p.layoutCategory !== 'cover' && p.layoutCategory !== 'section_divider',
  );
  const fallbackPool = pool.length > 0 ? pool : profile.layoutPatterns;
  const uses = new Map<string, number>();
  const sigUses = new Map<string, number>();
  let prevId: string | undefined;
  const out: ReferenceMatch[] = [];

  for (const spec of plan.slides) {
    if (spec.slideNumber === 1) continue;
    const intent = deriveContentIntent(spec);
    const isClosing = spec.layout === 'conclusion' || spec.layout === 'minimal_statement';
    const candidates = fallbackPool.filter((p) => p.layoutCategory !== 'closing' || isClosing || pool.length === 0);
    if (candidates.length === 0) {
      out.push({
        slideNumber: spec.slideNumber,
        similarity: 0,
        mode: 'adapted',
        rationale: 'No reference layout patterns available; used preset layout.',
        subScores: { variant: 0, image: 0, columns: 0, whitespace: 0, alignment: 0, decoration: 0 },
        diversityPenalty: 0,
        alternativesConsidered: [],
      });
      continue;
    }
    const scored = candidates
      .map((p) => {
        const s = scoreLayoutSimilarity(intent, p, opts);
        const penalty =
          (uses.get(p.layoutId) || 0) * USE_PENALTY +
          (sigUses.get(patternSignature(p)) || 0) * SIGNATURE_PENALTY +
          (prevId === p.layoutId ? CONSECUTIVE_PENALTY : 0);
        return { p, s, penalty, adjusted: s.total - penalty };
      })
      .sort((a, b) => b.adjusted - a.adjusted || a.p.sourceSlide - b.p.sourceSlide);
    const best = scored[0];
    uses.set(best.p.layoutId, (uses.get(best.p.layoutId) || 0) + 1);
    const sig = patternSignature(best.p);
    sigUses.set(sig, (sigUses.get(sig) || 0) + 1);
    prevId = best.p.layoutId;
    out.push({
      slideNumber: spec.slideNumber,
      pattern: best.p,
      similarity: best.s.total,
      mode: best.s.total >= 0.6 ? 'reconstructed' : 'adapted',
      rationale: `Best composition match "${best.p.compositionVariant}" (Ref Slide ${best.p.sourceSlide}); similarity ${best.s.total.toFixed(2)}, diversity penalty ${best.penalty.toFixed(2)}.`,
      subScores: best.s.sub,
      diversityPenalty: Number(best.penalty.toFixed(3)),
      alternativesConsidered: scored.slice(0, 4).map((x) => ({ sourceSlide: x.p.sourceSlide, adjusted: Number(x.adjusted.toFixed(3)) })),
    });
  }
  return out;
}
