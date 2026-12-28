/**
 * High-Fidelity Design Reference Cloning Engine — Phase C, D & H:
 * Native Editable Slide Reconstruction & Reference Asset Reuse
 *
 * Reconstructs new presentations directly from a `DesignReferenceProfile`:
 * - Uses the reference's exact slide dimensions & aspect ratio (16:9, 4:3, 16:10, A4, custom)
 * - Reconstructs slide backgrounds, decorative shapes, framing panels, dividers, and Z-order
 *   as 100% native editable PowerPoint shapes (ZERO slide screenshots or full-slide rasterization)
 * - Preserves exact extracted reference font names, weights, alignments, and hierarchy
 * - Reuses appropriate reference assets (backgrounds, decorative graphics, illustrations,
 *   photography) as independent editable `ppt/media/*` objects without distorting aspect ratios
 *   or replacing real user brand logos / product photos
 * - Gracefully adapts incompatible content (complex tables, native charts, KPI grids) while
 *   retaining the reference's complete visual language
 */
import PptxGenJS from 'pptxgenjs';
import type {
  DesignReferenceFidelityMode,
  DesignReferenceProfile,
  ExtractedBackgroundSpec,
  ExtractedShapeObject,
  ReferenceAsset,
  ReferenceLayoutPattern,
  RelativeBox,
} from './designReferenceTypes';
import type { PresentationPlan, PresentationSlideSpec } from './types';
import {
  computeBoundedBulletFontSize,
  computeKpiCardBoxes,
  computeResponsiveTableColWidths,
  type CanvasMetrics,
  type TrackedSlideElement,
} from './layoutEngine';
import { humanizeInlineStatusTokens } from './statusLabels';
import { parseDataUrlImageDimensions } from './deepPptxExtractor';
import { decideAssetReuse, type AssetSlotRole } from './assetIntelligence';
import { deriveContentIntent, scoreLayoutSimilarity, type ReferenceMatch } from './layoutMatcher';
import type { AssetReuseDecision, CompositionVariantId } from './designReferenceTypes';

export interface ReconstructedSlideTrace {
  generatedSlideNumber: number;
  matchedReferenceSlide?: number;
  matchedLayoutCategory: string;
  matchedCompositionVariant?: CompositionVariantId;
  similarityScore?: number;
  diversityPenalty?: number;
  mode: 'reconstructed' | 'adapted';
  reusedAssetIds: string[];
  assetDecisions?: AssetReuseDecision[];
  imagePlacements?: Array<{ assetId?: string; x: number; y: number; w: number; h: number; cropApplied: boolean; fittedAspect: number }>;
  decorativeShapesCloned: number;
  similarityNotes: string;
}

export interface ReferenceReconstructionResult {
  traces: ReconstructedSlideTrace[];
  reusedAssetCount: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Reuses the exact extracted reference font when available in the environment,
 * and applies the style-matched fallback font when the reference font is unavailable.
 */
export function resolveRenderFont(spec?: { fontFamily?: string; fallbackFamily?: string }): string {
  if (!spec) return 'Calibri';
  if (spec.fallbackFamily) return spec.fallbackFamily;
  return spec.fontFamily || 'Calibri';
}

function toSlideRect(box: RelativeBox, slideW: number, slideH: number) {
  const x = Number(clamp(box.x * slideW, 0, slideW - 0.15).toFixed(3));
  const y = Number(clamp(box.y * slideH, 0, slideH - 0.15).toFixed(3));
  const w = Number(clamp(box.w * slideW, 0.04, slideW - x).toFixed(3));
  const h = Number(clamp(box.h * slideH, 0.02, slideH - y).toFixed(3));
  return { x, y, w, h };
}

function hexLum(hex?: string): number {
  const clean = (hex || '').replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return 0.5;
  return (0.2126 * parseInt(clean.slice(0, 2), 16) + 0.7152 * parseInt(clean.slice(2, 4), 16) + 0.0722 * parseInt(clean.slice(4, 6), 16)) / 255;
}

function applyReferenceBackground(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  bg: ExtractedBackgroundSpec,
  profile: DesignReferenceProfile,
  plan: PresentationPlan,
  slideW: number,
  slideH: number,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
  reusedAssetIds: string[],
  decisions?: AssetReuseDecision[],
  targetSlideNumber?: number,
) {
  if (bg.kind === 'image' && bg.assetId) {
    const asset = profile.visualAssets.find((a) => a.assetId === bg.assetId);
    if (asset) {
      const dec = decideAssetReuse({
        asset,
        profile,
        plan,
        role: 'background',
        slideWIn: slideW,
        slideHIn: slideH,
        targetSlideNumber,
      });
      pushDecision(decisions, dec);
      if (dec.decision === 'reused' && asset.dataUrl && asset.mediaType !== 'image/svg+xml') {
        slide.background = { color: profile.colorSystem.background };
        addReferenceImage(slide, { dataUrl: asset.dataUrl, asset }, { x: 0, y: 0, w: slideW, h: slideH }, 'cover');
        track({ kind: 'shape', label: 'ref_bg_image', x: 0, y: 0, w: slideW, h: slideH, fullBleed: true });
        reusedAssetIds.push(asset.assetId);
        return;
      }
    }
  }
  const color = bg.color || bg.gradientStops?.[0]?.color || profile.colorSystem.background || 'FFFFFF';
  slide.background = { color };
  // Subtle native gradient approximation bar when reference uses a multi-stop gradient
  if (bg.kind === 'gradient' && bg.gradientStops && bg.gradientStops.length >= 2) {
    const endColor = bg.gradientStops[bg.gradientStops.length - 1].color;
    if (endColor && endColor !== color) {
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: Number((slideH * 0.88).toFixed(3)),
        w: slideW,
        h: Number((slideH * 0.12).toFixed(3)),
        fill: { color: endColor, transparency: 78 },
        line: { color: endColor, pt: 0 },
      });
    }
  }
}

function cloneDecorativeShape(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  sh: ExtractedShapeObject,
  slideW: number,
  slideH: number,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
): boolean {
  // Never approximate complex `<a:custGeom>` Bezier vector illustrations as crude solid rectangles
  if (sh.kind === 'freeform') return false;
  const { x, y, w, h } = toSlideRect(sh.box, slideW, slideH);
  const shapeType =
    sh.kind === 'roundRect'
      ? pptx.ShapeType.roundRect
      : sh.kind === 'ellipse'
        ? pptx.ShapeType.ellipse
        : sh.kind === 'line'
          ? pptx.ShapeType.line
          : sh.kind === 'arrow'
            ? pptx.ShapeType.rightArrow
            : pptx.ShapeType.rect;

  const transparency =
    typeof sh.fillAlphaPct === 'number' && sh.fillAlphaPct < 100
      ? clamp(100 - sh.fillAlphaPct, 0, 95)
      : undefined;

  const opts: PptxGenJS.ShapeProps = {
    x,
    y,
    w,
    h: sh.kind === 'line' ? 0 : h,
    rotate: sh.box.rotationDeg,
  };
  if (sh.fillColor && sh.kind !== 'line') {
    opts.fill = { color: sh.fillColor, ...(transparency !== undefined ? { transparency } : {}) };
  }
  if (sh.borderColor && (sh.borderWidthPt || sh.kind === 'line')) {
    opts.line = { color: sh.borderColor, pt: Math.max(0.5, sh.borderWidthPt || 1) };
  } else if (sh.fillColor && sh.kind !== 'line') {
    opts.line = { color: sh.fillColor, pt: 0 };
  }
  if (sh.kind === 'roundRect') {
    opts.rectRadius = 0.06;
  }

  slide.addShape(shapeType, opts);
  const isFullBleed = x <= 0.15 || x + w >= slideW - 0.15 || y <= 0.15 || y + h >= slideH - 0.15;
  track({
    kind: sh.kind === 'line' ? 'line' : 'shape',
    label: `ref_deco_${sh.id}`,
    x,
    y,
    w,
    h: sh.kind === 'line' ? 0 : h,
    fullBleed: isFullBleed,
  });
  return true;
}

/**
 * Checks whether a reference presentation's thematic subject (e.g., holiday/seasonal/christmas)
 * is semantically compatible with the new presentation's topic so off-topic photography is never
 * blindly pasted into an unrelated business presentation.
 */
function isReferencePhotographySemanticallyCompatible(
  profile: DesignReferenceProfile,
  plan: PresentationPlan,
): boolean {
  const refName = `${profile.originalFilename} ${profile.name}`.toLowerCase();
  const planTopic = `${plan.title} ${plan.objective} ${plan.mainNarrative}`.toLowerCase();
  const seasonalThemes = ['christmas', 'natal', 'halloween', 'valentine', 'easter', 'wedding', 'birthday', 'ramadan', 'new year'];
  for (const theme of seasonalThemes) {
    if (refName.includes(theme) && !planTopic.includes(theme)) {
      return false;
    }
  }
  return true;
}

export interface SlotAssetPick {
  dataUrl?: string;
  assetId?: string;
  asset?: ReferenceAsset;
}

function classifySlotRole(box: RelativeBox, isFullBleed: boolean, preferCover = false): AssetSlotRole {
  if (isFullBleed) return 'background';
  const area = box.w * box.h;
  const atEdge = box.y < 0.2 || box.y + box.h > 0.8 || box.x < 0.14 || box.x + box.w > 0.86;
  if (area < 0.09 && atEdge) return 'edge_motif';
  return preferCover ? 'cover_image' : 'content_image';
}

function pushDecision(log: AssetReuseDecision[] | undefined, d: AssetReuseDecision) {
  if (!log) return;
  if (!log.some((x) => x.assetId === d.assetId && x.targetSlideNumber === d.targetSlideNumber && x.decision === d.decision)) {
    log.push(d);
  }
}

/**
 * Selects a reusable asset for a reference image slot using the 4-dimension relevance decision
 * (semantic · visual role · composition · logo protection). Every evaluated candidate is logged.
 * A user-provided workspace asset on the slide ALWAYS wins (authenticity).
 */
function selectAssetForSlot(params: {
  slideSpec: PresentationSlideSpec;
  plan: PresentationPlan;
  slotAssetId: string;
  profile: DesignReferenceProfile;
  usedAssetIds: Set<string>;
  role: AssetSlotRole;
  slotBox?: RelativeBox;
  slideW: number;
  slideH: number;
  decisions?: AssetReuseDecision[];
}): SlotAssetPick {
  if (params.slideSpec.visualAssetDataUrl) {
    return { dataUrl: params.slideSpec.visualAssetDataUrl };
  }
  const roleRank = (a: ReferenceAsset): number => {
    const c = a.assetCategory;
    if (params.role === 'edge_motif') return c === 'decorative_graphic' ? 0 : c === 'icon' ? 1 : 2;
    if (params.role === 'background') return c === 'background' ? 0 : c === 'photography' ? 1 : 3;
    return c === 'photography' ? 0 : c === 'illustration' ? 1 : c === 'other' ? 2 : 3;
  };
  const exact = params.profile.visualAssets.find((a) => a.assetId === params.slotAssetId);
  const alternates = params.profile.visualAssets
    .filter((a) => a.assetId !== params.slotAssetId && !params.usedAssetIds.has(a.assetId))
    .sort((a, b) => roleRank(a) - roleRank(b))
    .slice(0, 5);
  const ordered = [exact, ...alternates].filter((a): a is ReferenceAsset => Boolean(a));
  for (const asset of ordered) {
    if (params.usedAssetIds.has(asset.assetId) && asset.assetId !== params.slotAssetId) continue;
    const d = decideAssetReuse({
      asset,
      profile: params.profile,
      plan: params.plan,
      role: params.role,
      slotBox: params.slotBox,
      slideWIn: params.slideW,
      slideHIn: params.slideH,
      targetSlideNumber: params.slideSpec.slideNumber,
    });
    pushDecision(params.decisions, d);
    if (d.decision === 'reused') {
      params.usedAssetIds.add(asset.assetId);
      return { dataUrl: asset.dataUrl, assetId: asset.assetId, asset };
    }
    // Quick exit: a protected logo / theme mismatch applies uniformly to every asset in this reference
    if (d.semanticRelevance === 'unrelated' && asset.assetId !== params.slotAssetId && ordered.indexOf(asset) >= 2) break;
  }
  return {};
}

/**
 * Places an image without distortion. When the source reference placement carried a crop rectangle
 * (`<a:srcRect>`) it is re-applied exactly; otherwise `cover`/`contain` fitting is computed from the
 * TRUE pixel aspect ratio of the image (never from the target box).
 */
export function addReferenceImage(
  slide: PptxGenJS.Slide,
  img: { dataUrl: string; asset?: ReferenceAsset; cropRect?: { l: number; t: number; r: number; b: number } },
  box: { x: number; y: number; w: number; h: number },
  mode: 'cover' | 'contain',
): { x: number; y: number; w: number; h: number; cropApplied: boolean; fittedAspect: number } {
  const dims = img.asset?.dimensions
    ? { w: img.asset.dimensions.widthPx, h: img.asset.dimensions.heightPx }
    : (() => {
        const d = parseDataUrlImageDimensions(img.dataUrl);
        return d ? { w: d.widthPx, h: d.heightPx } : undefined;
      })();
  if (!dims) {
    slide.addImage({ data: img.dataUrl, ...box });
    return { ...box, cropApplied: false, fittedAspect: box.w / box.h };
  }
  const c = img.cropRect;
  const hasCrop = Boolean(c && (c.l || c.t || c.r || c.b) && 1 - c.l - c.r > 0.05 && 1 - c.t - c.b > 0.05);
  if (hasCrop && c) {
    const visW = dims.w * (1 - c.l - c.r);
    const visH = dims.h * (1 - c.t - c.b);
    const ar = visW / visH;
    // Fit the visible (cropped) region inside the slot without distortion
    let fw = box.w;
    let fh = box.w / ar;
    if (fh > box.h) {
      fh = box.h;
      fw = box.h * ar;
    }
    const fx = Number((box.x + (box.w - fw) / 2).toFixed(3));
    const fy = Number((box.y + (box.h - fh) / 2).toFixed(3));
    const W = fw / (1 - c.l - c.r);
    const H = fh / (1 - c.t - c.b);
    slide.addImage({
      data: img.dataUrl,
      x: fx,
      y: fy,
      w: Number(W.toFixed(4)),
      h: Number(H.toFixed(4)),
      sizing: { type: 'crop', x: c.l * W, y: c.t * H, w: fw, h: fh },
    });
    return { x: fx, y: fy, w: Number(fw.toFixed(3)), h: Number(fh.toFixed(3)), cropApplied: true, fittedAspect: ar };
  }
  const natW = box.w;
  const natH = (box.w * dims.h) / dims.w;
  slide.addImage({
    data: img.dataUrl,
    x: box.x,
    y: box.y,
    w: Number(natW.toFixed(4)),
    h: Number(natH.toFixed(4)),
    sizing: { type: mode, w: box.w, h: box.h },
  });
  return { ...box, cropApplied: false, fittedAspect: dims.w / dims.h };
}

/**
 * Backwards-compatible single-pattern matcher (category + composition similarity, no diversity state).
 * The exporter uses `planReferenceMatches()` for deck-level diversity-aware matching.
 */
export function matchReferencePatternForSlide(
  spec: PresentationSlideSpec,
  profile: DesignReferenceProfile,
  slideIndex: number,
): { pattern?: ReferenceLayoutPattern; mode: 'reconstructed' | 'adapted' } {
  const pool = profile.layoutPatterns.filter((p) => p.sourceSlide > 1);
  if (pool.length === 0) return { pattern: profile.layoutPatterns[0], mode: 'adapted' };
  const intent = deriveContentIntent(spec);
  const ranked = pool
    .map((p) => ({ p, s: scoreLayoutSimilarity(intent, p).total }))
    .sort((a, b) => b.s - a.s || a.p.sourceSlide - b.p.sourceSlide);
  const best = ranked[0] || { p: pool[slideIndex % pool.length], s: 0 };
  return { pattern: best.p, mode: best.s >= 0.6 ? 'reconstructed' : 'adapted' };
}


export function reconstructCoverFromReference(params: {
  pptx: PptxGenJS;
  slide: PptxGenJS.Slide;
  spec: PresentationSlideSpec;
  plan: PresentationPlan;
  profile: DesignReferenceProfile;
  slideW: number;
  slideH: number;
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void;
  usedAssetIds: Set<string>;
}): ReconstructedSlideTrace {
  const { pptx, slide, spec, plan, profile, slideW, slideH, track, usedAssetIds } = params;
  const cover = profile.coverRules;
  const typo = profile.typographySystem;
  const col = profile.colorSystem;
  const isEn = plan.language === 'en';
  const reusedAssetIds: string[] = [];
  const decisions: AssetReuseDecision[] = [];
  const imagePlacements: NonNullable<ReconstructedSlideTrace['imagePlacements']> = [];

  // 1. Exact Cover Background
  const bg: ExtractedBackgroundSpec = cover?.background || { kind: 'solid', color: col.coverBackground };
  applyReferenceBackground(pptx, slide, bg, profile, plan, slideW, slideH, track, reusedAssetIds, decisions, spec.slideNumber);

  // 2 & 3. Clone Cover Decorative Shapes & Images in exact extracted Z-order
  const coverLayers: Array<
    | { kind: 'shape'; z: number; sh: ExtractedShapeObject }
    | { kind: 'image'; z: number; img: NonNullable<typeof cover>['coverImages'][number] }
  > = [
    ...(cover?.decorativeShapes || []).slice(0, 12).map((sh) => ({ kind: 'shape' as const, z: sh.box.zOrder, sh })),
    ...(cover?.coverImages || []).map((img) => ({ kind: 'image' as const, z: img.box.zOrder, img })),
  ].sort((a, b) => a.z - b.z);

  let decoCount = 0;
  for (const layer of coverLayers) {
    if (layer.kind === 'shape') {
      if (cloneDecorativeShape(pptx, slide, layer.sh, slideW, slideH, track)) decoCount++;
    } else {
      const slotRole = classifySlotRole(layer.img.box, layer.img.isFullBleed, true);
      const picked = selectAssetForSlot({
        slideSpec: spec,
        plan,
        slotAssetId: layer.img.assetId,
        profile,
        usedAssetIds,
        role: slotRole,
        slotBox: layer.img.box,
        slideW,
        slideH,
        decisions,
      });
      if (picked.dataUrl) {
        const { x, y, w, h } = toSlideRect(layer.img.box, slideW, slideH);
        const placed = addReferenceImage(
          slide,
          { dataUrl: picked.dataUrl, asset: picked.asset, cropRect: layer.img.cropRect },
          { x, y, w, h },
          layer.img.isFullBleed ? 'cover' : 'contain',
        );
        track({ kind: 'shape', label: 'ref_cover_image', x: placed.x, y: placed.y, w: placed.w, h: placed.h, fullBleed: layer.img.isFullBleed });
        imagePlacements.push({ assetId: picked.assetId, x: placed.x, y: placed.y, w: placed.w, h: placed.h, cropApplied: placed.cropApplied, fittedAspect: placed.fittedAspect });
        if (picked.assetId) reusedAssetIds.push(picked.assetId);
      }
    }
  }

  // 4. Reconstruct Cover Typography inside reference Title / Subtitle / Meta boxes
  const titleText = humanizeInlineStatusTokens(spec.title || plan.title, plan.language);
  const subtitleText = humanizeInlineStatusTokens(spec.subtitle || plan.subtitle || plan.objective || '', plan.language);
  const dateStr = new Date().toLocaleDateString(isEn ? 'en-US' : 'id-ID', { year: 'numeric', month: 'long', day: 'numeric' });
  const metaText = `${plan.audience ? `${isEn ? 'Prepared for' : 'Disiapkan untuk'}: ${plan.audience} · ` : ''}${dateStr}`;

  const titleSpec = cover?.titleTypography || typo.display_cover;
  const subSpec = cover?.subtitleTypography || typo.subtitle;

  const tBox = cover?.titleBox
    ? toSlideRect(cover.titleBox, slideW, slideH)
    : { x: Number((slideW * 0.07).toFixed(3)), y: Number((slideH * 0.22).toFixed(3)), w: Number((slideW * 0.78).toFixed(3)), h: Number((slideH * 0.34).toFixed(3)) };

  // Adapt font size slightly if new title is longer than reference box capacity
  const baseTitlePt = clamp(titleSpec.fontSizePt || 34, 22, 44);
  const adaptedTitlePt = titleText.length > 52 ? Math.max(22, baseTitlePt - 6) : titleText.length > 36 ? Math.max(24, baseTitlePt - 3) : baseTitlePt;

  slide.addText(titleText, {
    x: tBox.x,
    y: tBox.y,
    w: Math.max(3.5, tBox.w),
    h: Math.max(1.2, tBox.h),
    fontFace: resolveRenderFont(titleSpec),
    fontSize: adaptedTitlePt,
    bold: titleSpec.bold,
    italic: titleSpec.italic,
    ...(titleSpec.underline ? { underline: { style: 'sng' } } : {}),
    ...(typeof titleSpec.charSpacingPt === 'number' && titleSpec.charSpacingPt !== 0
      ? { charSpacing: clamp(titleSpec.charSpacingPt, -2, 8) }
      : {}),
    color: titleSpec.color || col.coverText,
    align: titleSpec.align || 'left',
    valign: titleSpec.valign || 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'ref_cover_title', x: tBox.x, y: tBox.y, w: Math.max(3.5, tBox.w), h: Math.max(1.2, tBox.h) });

  if (subtitleText) {
    const sBox = cover?.subtitleBox
      ? toSlideRect(cover.subtitleBox, slideW, slideH)
      : {
          x: tBox.x,
          y: Number(Math.min(slideH - 1.7, tBox.y + Math.max(1.4, tBox.h) + 0.15).toFixed(3)),
          w: Math.max(3.5, tBox.w),
          h: 1.0,
        };
    const adaptedSubPt =
      subtitleText.length > 44
        ? clamp((subSpec.fontSizePt || 14) - 4, 10, 12.5)
        : clamp(subSpec.fontSizePt || 14, 11, 16);
    slide.addText(subtitleText, {
      x: sBox.x,
      y: sBox.y,
      w: Math.max(3.0, sBox.w),
      h: Math.max(0.5, sBox.h),
      fontFace: resolveRenderFont(subSpec),
      fontSize: adaptedSubPt,
      bold: subSpec.bold,
      italic: subSpec.italic,
      ...(subSpec.underline ? { underline: { style: 'sng' } } : {}),
      color: subSpec.color || col.coverText,
      align: subSpec.align || titleSpec.align || 'left',
      valign: 'middle',
      wrap: true,
    });
    track({ kind: 'text', label: 'ref_cover_subtitle', x: sBox.x, y: sBox.y, w: Math.max(3.0, sBox.w), h: Math.max(0.65, sBox.h) });
  }

  const mBox = cover?.metaBox
    ? toSlideRect(cover.metaBox, slideW, slideH)
    : { x: tBox.x, y: Number((slideH - 0.85).toFixed(3)), w: Number((slideW * 0.72).toFixed(3)), h: 0.45 };
  slide.addText(metaText, {
    x: mBox.x,
    y: mBox.y,
    w: Math.max(3.0, mBox.w),
    h: Math.max(0.35, mBox.h),
    fontFace: resolveRenderFont(typo.footnote),
    fontSize: clamp(typo.footnote.fontSizePt || 10, 9, 12),
    color: col.coverText,
    align: titleSpec.align || 'left',
    valign: 'middle',
  });
  track({ kind: 'text', label: 'ref_cover_meta', x: mBox.x, y: mBox.y, w: Math.max(3.0, mBox.w), h: Math.max(0.35, mBox.h) });

  return {
    generatedSlideNumber: 1,
    matchedReferenceSlide: cover?.sourceSlide || 1,
    matchedLayoutCategory: 'cover',
    matchedCompositionVariant: 'cover_composition',
    similarityScore: 1,
    mode: 'reconstructed',
    reusedAssetIds,
    assetDecisions: decisions,
    imagePlacements,
    decorativeShapesCloned: decoCount,
    similarityNotes: `Cloned Slide 1 cover background, ${decoCount} decorative shape(s), ${reusedAssetIds.length} visual asset(s), and typography (${resolveRenderFont(titleSpec)} ${adaptedTitlePt}pt${titleSpec.fallbackFamily ? `, fallback for ${titleSpec.fontFamily}` : ''}).`,
  };
}

export function reconstructContentSlideFromReference(params: {
  pptx: PptxGenJS;
  slide: PptxGenJS.Slide;
  spec: PresentationSlideSpec;
  plan: PresentationPlan;
  profile: DesignReferenceProfile;
  fidelityMode: DesignReferenceFidelityMode;
  canvas: CanvasMetrics;
  slideIndex: number;
  totalSlides: number;
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void;
  usedAssetIds: Set<string>;
  plannedMatch?: ReferenceMatch;
}): ReconstructedSlideTrace {
  const { pptx, slide, spec, plan, profile, canvas, slideIndex, totalSlides, track, usedAssetIds, plannedMatch } = params;
  const slideW = canvas.width;
  const slideH = canvas.height;
  const col = profile.colorSystem;
  const typo = profile.typographySystem;
  const lang = plan.language;
  const reusedAssetIds: string[] = [];
  const decisions: AssetReuseDecision[] = [];
  const imagePlacements: NonNullable<ReconstructedSlideTrace['imagePlacements']> = [];

  const matched = plannedMatch || matchReferencePatternForSlide(spec, profile, slideIndex);
  const pattern = matched.pattern;

  // 1. Background from matched reference pattern
  const bg: ExtractedBackgroundSpec = pattern?.background || { kind: 'solid', color: col.background };
  applyReferenceBackground(pptx, slide, bg, profile, plan, slideW, slideH, track, reusedAssetIds, decisions, spec.slideNumber);

  // 2. Clone true framing/edge decorative shapes (thin bars, dividers, full-height/width accent strips)
  //    Skip orphaned mid-canvas or wide empty text-backing pills/cards from reference slides
  let decoCount = 0;
  for (const sh of (pattern?.shapeComposition || []).slice(0, 10)) {
    const b = sh.box;
    const isThinHorizontalFrame = b.h <= 0.06 && (b.y < 0.14 || b.y + b.h > 0.88);
    const isThinVerticalFrame = b.w <= 0.06 && (b.x < 0.08 || b.x + b.w > 0.92);
    const isCornerBadge = b.w <= 0.12 && b.h <= 0.12 && (b.x < 0.08 || b.x + b.w > 0.92);
    if (!isThinHorizontalFrame && !isThinVerticalFrame && !isCornerBadge) continue;
    if ((spec.layout === 'table' || spec.layout === 'chart') && b.w * b.h > 0.35 && (sh.fillAlphaPct ?? 100) > 60) {
      continue;
    }
    if (cloneDecorativeShape(pptx, slide, sh, slideW, slideH, track)) decoCount++;
  }

  // 3. Reconstruct Slide Header using exact reference heading typography & margin alignment
  const marginX = clamp((pattern?.spacingRules.marginLeftRel ?? 0.05) * slideW, 0.45, 0.9);
  const contentW = Number((slideW - marginX * 2).toFixed(3));
  const headingSpec = pattern?.typographyRoles.slide_heading || typo.slide_heading;
  const bodySpec = pattern?.typographyRoles.body || typo.body;

  const headingFontFace = resolveRenderFont(headingSpec);
  const bodyFontFace = resolveRenderFont(bodySpec);
  const subtitleFontFace = resolveRenderFont(typo.subtitle);
  const footnoteFontFace = resolveRenderFont(typo.footnote);

  const titleY = Number(clamp((pattern?.spacingRules.marginTopRel ?? 0.06) * slideH, Math.max(0.45, canvas.headerY), 0.72).toFixed(3));
  const titleH = 0.56;
  const cleanTitle = humanizeInlineStatusTokens(spec.title, lang);
  slide.addText(cleanTitle, {
    x: marginX,
    y: titleY,
    w: contentW,
    h: titleH,
    fontFace: headingFontFace,
    fontSize: clamp(headingSpec.fontSizePt || 22, 18, 28),
    bold: headingSpec.bold,
    italic: headingSpec.italic,
    ...(headingSpec.underline ? { underline: { style: 'sng' } } : {}),
    color: headingSpec.color || col.primary,
    align: headingSpec.align || 'left',
    valign: 'middle',
    wrap: true,
  });
  track({ kind: 'text', label: 'ref_slide_title', x: marginX, y: titleY, w: contentW, h: titleH });

  // Key message subtitle strip (always uses background-contrasting textMuted color)
  let bodyY = Number((titleY + titleH + 0.14).toFixed(3));
  if (spec.keyMessage) {
    const cleanMsg = humanizeInlineStatusTokens(spec.keyMessage, lang);
    const msgH = cleanMsg.length > 95 ? 0.56 : 0.4;
    slide.addText(cleanMsg, {
      x: marginX,
      y: bodyY,
      w: contentW,
      h: msgH,
      fontFace: subtitleFontFace,
      fontSize: clamp(typo.subtitle.fontSizePt || 12.5, 10.5, 14.5),
      bold: typo.subtitle.bold,
      italic: typo.subtitle.italic,
      color: col.textMuted,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'ref_key_message', x: marginX, y: bodyY, w: contentW, h: msgH });
    bodyY = Number((bodyY + msgH + 0.14).toFixed(3));
  }

  const footerY = Number((slideH - 0.42).toFixed(3));
  const bodyH = Number(Math.max(2.0, footerY - bodyY - 0.18).toFixed(3));

  // 4. Reconstruct or Adapt Body Content based on matched reference pattern + content type
  const hasRefImageSlot = Boolean(pattern && pattern.imagePlacement.length > 0);
  const eligibleForImageSplit =
    hasRefImageSlot &&
    spec.layout !== 'table' &&
    spec.layout !== 'chart' &&
    spec.layout !== 'comparison_matrix' &&
    spec.layout !== 'kpi_cards' &&
    spec.layout !== 'timeline' &&
    spec.layout !== 'process';

  // Evaluate candidate image BEFORE committing to a split layout so rejected/unavailable assets never leave an empty half-slide
  const primaryImgSlot = eligibleForImageSplit && pattern ? pattern.imagePlacement[0] : undefined;
  const pickedSplitAsset: SlotAssetPick = primaryImgSlot
    ? selectAssetForSlot({
        slideSpec: spec,
        plan,
        slotAssetId: primaryImgSlot.assetId,
        profile,
        usedAssetIds,
        role: classifySlotRole(primaryImgSlot.box, primaryImgSlot.isFullBleed, false),
        slotBox: primaryImgSlot.box,
        slideW,
        slideH,
        decisions,
      })
    : {};
  const canUseImageSplit = Boolean(primaryImgSlot && pickedSplitAsset.dataUrl);

  if (canUseImageSplit && primaryImgSlot && pickedSplitAsset.dataUrl) {
    const imgOnRight = primaryImgSlot.box.x + primaryImgSlot.box.w / 2 >= 0.5;
    const imgW = Number(clamp(primaryImgSlot.box.w * slideW, contentW * 0.34, contentW * 0.48).toFixed(3));
    const gap = 0.3;
    const txtW = Number((contentW - imgW - gap).toFixed(3));
    const imgX = imgOnRight ? Number((marginX + txtW + gap).toFixed(3)) : marginX;
    const txtX = imgOnRight ? marginX : Number((marginX + imgW + gap).toFixed(3));
    const refSlotRect = toSlideRect(primaryImgSlot.box, slideW, slideH);
    const imgY = Number(clamp(refSlotRect.y, bodyY, bodyY + Math.max(0, bodyH - 1.8)).toFixed(3));
    const imgH = Number(clamp(refSlotRect.h, Math.min(2.2, bodyH), footerY - imgY - 0.16).toFixed(3));

    const placed = addReferenceImage(
      slide,
      { dataUrl: pickedSplitAsset.dataUrl, asset: pickedSplitAsset.asset, cropRect: primaryImgSlot.cropRect },
      { x: imgX, y: imgY, w: imgW, h: imgH },
      'contain',
    );
    track({ kind: 'shape', label: 'ref_reused_asset', x: placed.x, y: placed.y, w: placed.w, h: placed.h });
    imagePlacements.push({
      assetId: pickedSplitAsset.assetId,
      x: placed.x,
      y: placed.y,
      w: placed.w,
      h: placed.h,
      cropApplied: placed.cropApplied,
      fittedAspect: placed.fittedAspect,
    });
    if (pickedSplitAsset.assetId) reusedAssetIds.push(pickedSplitAsset.assetId);

    const items = (spec.bullets || (spec.infoCards || []).map((c) => `${c.heading}: ${c.description}`) || []).slice(0, 6);
    if (items.length > 0) {
      const cleanItems = items.map((i) => humanizeInlineStatusTokens(i, lang));
      const fs = computeBoundedBulletFontSize(cleanItems, txtW, bodyH, clamp(bodySpec.fontSizePt || 13, 11, 15), 10.5);
      slide.addText(
        cleanItems.map((b) => ({
          text: b,
          options: {
            bullet: { code: '2022', color: col.accent },
            paraSpaceAfter: 9,
            fontFace: bodyFontFace,
            fontSize: fs,
            bold: bodySpec.bold,
            italic: bodySpec.italic,
            color: bodySpec.color || col.textPrimary,
            breakLine: true,
          },
        })),
        { x: txtX, y: bodyY + 0.08, w: txtW, h: bodyH - 0.16, valign: 'top', wrap: true },
      );
      track({ kind: 'text', label: 'ref_split_body', x: txtX, y: bodyY + 0.08, w: txtW, h: bodyH - 0.16 });
    }
  } else if ((spec.layout === 'table' || spec.layout === 'comparison_matrix') && spec.table) {
    const colW = computeResponsiveTableColWidths(spec.table.headers, spec.table.rows, contentW);
    const rows: PptxGenJS.TableRow[] = [
      spec.table.headers.map((h) => ({
        text: humanizeInlineStatusTokens(h, lang),
        options: { bold: true, color: 'FFFFFF', fill: { color: col.primary }, fontFace: headingFontFace, fontSize: 10.5 },
      })),
      ...spec.table.rows.map((r, rIdx) =>
        r.map((cell) => ({
          text: humanizeInlineStatusTokens(cell, lang),
          options: {
            color: col.textPrimary,
            fill: { color: rIdx % 2 === 0 ? col.surface : col.background },
            fontFace: bodyFontFace,
            fontSize: 10,
          },
        })),
      ),
    ];
    slide.addTable(rows, {
      x: marginX,
      y: bodyY,
      w: contentW,
      colW,
      border: { type: 'solid', pt: 0.75, color: col.line },
      autoPage: false,
      margin: [5, 7, 5, 7],
    });
    track({ kind: 'table', label: 'ref_adapted_table', x: marginX, y: bodyY, w: contentW, h: Math.min(bodyH, 3.8) });
  } else if (spec.layout === 'chart' && spec.chart) {
    const chartType =
      spec.chart.type === 'line'
        ? pptx.ChartType.line
        : spec.chart.type === 'pie'
          ? pptx.ChartType.pie
          : spec.chart.type === 'doughnut'
            ? pptx.ChartType.doughnut
            : pptx.ChartType.bar;
    const isCircular = spec.chart.type === 'pie' || spec.chart.type === 'doughnut';
    const chartData = spec.chart.series.map((s) => ({
      name: humanizeInlineStatusTokens(s.name, lang),
      labels: spec.chart!.categories.map((c) => humanizeInlineStatusTokens(c, lang)),
      values: s.values,
    }));
    const hasBullets = Boolean(spec.bullets && spec.bullets.length > 0);
    const chartW = hasBullets ? Number((contentW * 0.62).toFixed(3)) : contentW;
    const chartPalette = [col.primary, col.accent, col.textPrimary, col.secondary, '475569'].filter(
      (c) => hexLum(c) < 0.82,
    );
    slide.addChart(chartType, isCircular ? chartData.slice(0, 1) : chartData, {
      x: marginX,
      y: bodyY,
      w: chartW,
      h: bodyH,
      showTitle: true,
      title: humanizeInlineStatusTokens(spec.chart.title, lang),
      titleColor: col.primary,
      titleFontFace: headingFontFace,
      titleFontSize: 12.5,
      showLegend: isCircular || spec.chart.series.length > 1,
      legendPos: isCircular ? 'r' : 'b',
      chartColors: chartPalette.length >= 2 ? chartPalette : ['1E3A5F', '0F766E', '475569'],
    });
    track({ kind: 'chart', label: 'ref_adapted_chart', x: marginX, y: bodyY, w: chartW, h: bodyH });
    if (hasBullets) {
      const notesX = Number((marginX + chartW + 0.25).toFixed(3));
      const notesW = Number((contentW - chartW - 0.25).toFixed(3));
      const cleanB = spec.bullets!.slice(0, 5).map((b) => humanizeInlineStatusTokens(b, lang));
      const fs = computeBoundedBulletFontSize(cleanB, notesW - 0.2, bodyH - 0.2, 12, 10);
      slide.addText(
        cleanB.map((b) => ({
          text: b,
          options: { bullet: { code: '2022', color: col.accent }, paraSpaceAfter: 7, fontFace: bodyFontFace, fontSize: fs, color: col.textPrimary, breakLine: true },
        })),
        { x: notesX, y: bodyY + 0.1, w: notesW, h: bodyH - 0.2, valign: 'top', wrap: true },
      );
    }
  } else if (spec.layout === 'kpi_cards' && spec.kpiCards && spec.kpiCards.length > 0) {
    const boxes = computeKpiCardBoxes(spec.kpiCards.length, marginX, bodyY, contentW, Math.min(2.2, bodyH * 0.52), 0.22, 0.2);
    const numSpec = typo.numerical_highlight;
    spec.kpiCards.forEach((k, idx) => {
      const b = boxes[idx];
      slide.addShape(pptx.ShapeType.roundRect, {
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        rectRadius: 0.05,
        fill: { color: col.surface },
        line: { color: col.line, pt: 0.75 },
      });
      slide.addText(humanizeInlineStatusTokens(k.label, lang), {
        x: b.x + 0.14,
        y: b.y + 0.12,
        w: b.w - 0.28,
        h: 0.34,
        fontFace: resolveRenderFont(typo.label),
        fontSize: 10,
        bold: true,
        color: col.textMuted,
      });
      slide.addText(humanizeInlineStatusTokens(k.value, lang), {
        x: b.x + 0.14,
        y: b.y + 0.48,
        w: b.w - 0.28,
        h: 0.72,
        fontFace: resolveRenderFont(numSpec),
        fontSize: clamp(numSpec.fontSizePt || 24, 18, 28),
        bold: true,
        color: col.accent,
      });
      if (k.note) {
        slide.addText(humanizeInlineStatusTokens(k.note, lang), {
          x: b.x + 0.14,
          y: b.y + 1.24,
          w: b.w - 0.28,
          h: Math.max(0.4, b.h - 1.34),
          fontFace: bodyFontFace,
          fontSize: 9.5,
          color: col.textPrimary,
          wrap: true,
        });
      }
      track({ kind: 'card', label: `ref_kpi_${idx}`, x: b.x, y: b.y, w: b.w, h: b.h });
    });
  } else if (spec.leftColumn && spec.rightColumn) {
    // Dedicated side-by-side two_column comparison cards matching reference styling
    const cols = [spec.leftColumn, spec.rightColumn];
    const colGap = 0.3;
    const colW = Number(((contentW - colGap) / 2).toFixed(3));
    const cardH = Number(Math.min(bodyH - 0.1, 3.6).toFixed(3));
    cols.forEach((cData, cIdx) => {
      const cx = Number((marginX + cIdx * (colW + colGap)).toFixed(3));
      const accentBar = cIdx === 0 ? col.primary : col.accent;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: bodyY + 0.08,
        w: colW,
        h: cardH,
        rectRadius: 0.06,
        fill: { color: col.surface },
        line: { color: col.line, pt: 0.75 },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: cx,
        y: bodyY + 0.08,
        w: colW,
        h: 0.08,
        fill: { color: accentBar },
        line: { color: accentBar, pt: 0 },
      });
      slide.addText(humanizeInlineStatusTokens(cData.heading, lang), {
        x: cx + 0.18,
        y: bodyY + 0.24,
        w: colW - 0.36,
        h: 0.44,
        fontFace: headingFontFace,
        fontSize: 13.5,
        bold: true,
        color: accentBar,
        valign: 'middle',
      });
      const items = (cData.items || []).slice(0, 5).map((i) => humanizeInlineStatusTokens(i, lang));
      if (items.length > 0) {
        slide.addText(
          items.map((b) => ({
            text: b,
            options: {
              bullet: { code: '2022', color: accentBar },
              paraSpaceAfter: 8,
              fontFace: bodyFontFace,
              fontSize: 11.5,
              color: bodySpec.color || col.textPrimary,
              breakLine: true,
            },
          })),
          { x: cx + 0.18, y: bodyY + 0.74, w: colW - 0.36, h: cardH - 0.86, valign: 'top', wrap: true },
        );
      }
      track({ kind: 'card', label: `ref_twocol_${cIdx}`, x: cx, y: bodyY + 0.08, w: colW, h: cardH });
    });
  } else {
    // Editorial / Typography-led / Bullets / Process / Cards clean reconstruction
    const rawItems =
      spec.bullets && spec.bullets.length > 0
        ? spec.bullets
        : spec.infoCards && spec.infoCards.length > 0
          ? spec.infoCards.map((c) => `${c.heading} — ${c.description}`)
          : spec.categoryItems && spec.categoryItems.length > 0
            ? spec.categoryItems.map((c) => `${c.heading} — ${c.description}`)
            : spec.processSteps && spec.processSteps.length > 0
              ? spec.processSteps.map((st) => `${st.stepNumber}. ${st.title}: ${st.description}`)
              : spec.bigMetric
                ? [`${spec.bigMetric.value} — ${spec.bigMetric.label}`, ...(spec.bigMetric.supportingPoints || [])]
                : [spec.keyMessage || spec.title];

    const cleanItems = rawItems.slice(0, 6).map((i) => humanizeInlineStatusTokens(i, lang));
    const variant = pattern?.compositionVariant;
    if (spec.layout === 'minimal_statement' || (variant === 'centered_title_text' && cleanItems.length <= 3)) {
      // Centered statement / transition composition
      slide.addShape(pptx.ShapeType.rect, {
        x: Number((marginX + contentW * 0.42).toFixed(3)),
        y: Number((bodyY + 0.35).toFixed(3)),
        w: Number((contentW * 0.16).toFixed(3)),
        h: 0.08,
        fill: { color: col.accent },
        line: { color: col.accent, pt: 0 },
      });
      slide.addText(humanizeInlineStatusTokens(spec.keyMessage || cleanItems[0], lang), {
        x: Number((marginX + 0.5).toFixed(3)),
        y: Number((bodyY + 0.65).toFixed(3)),
        w: Number((contentW - 1.0).toFixed(3)),
        h: 1.65,
        fontFace: headingFontFace,
        fontSize: 22,
        bold: true,
        color: headingSpec.color || col.primary,
        align: 'center',
        valign: 'middle',
        wrap: true,
      });
      if (cleanItems.length > 0) {
        slide.addText(cleanItems.join('   ·   '), {
          x: Number((marginX + 0.6).toFixed(3)),
          y: Number((bodyY + 2.45).toFixed(3)),
          w: Number((contentW - 1.2).toFixed(3)),
          h: Math.max(0.8, bodyH - 2.6),
          fontFace: bodyFontFace,
          fontSize: 12,
          color: bodySpec.color || col.textPrimary,
          align: 'center',
          valign: 'top',
          wrap: true,
        });
      }
      track({ kind: 'text', label: 'ref_centered_statement', x: marginX + 0.5, y: bodyY + 0.65, w: contentW - 1.0, h: 1.65 });
    } else if ((variant === 'multi_column_text' || variant === 'split_text') && cleanItems.length >= 2) {
      // Multi-column card composition reflecting reference column structure
      const colCount = variant === 'split_text' || cleanItems.length === 2 ? 2 : Math.min(3, cleanItems.length);
      const colGap = 0.25;
      const colW = Number(((contentW - colGap * (colCount - 1)) / colCount).toFixed(3));
      const cardH = Number(Math.min(bodyH - 0.1, 3.2).toFixed(3));
      for (let c = 0; c < colCount; c++) {
        const cx = Number((marginX + c * (colW + colGap)).toFixed(3));
        const sliceItems = cleanItems.filter((_, idx) => idx % colCount === c);
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx,
          y: bodyY + 0.08,
          w: colW,
          h: cardH,
          rectRadius: 0.06,
          fill: { color: col.surface },
          line: { color: col.line, pt: 0.75 },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: bodyY + 0.08,
          w: colW,
          h: 0.08,
          fill: { color: c % 2 === 0 ? col.primary : col.accent },
          line: { color: c % 2 === 0 ? col.primary : col.accent, pt: 0 },
        });
        slide.addText(
          sliceItems.map((b) => ({
            text: b,
            options: {
              bullet: { code: '2022', color: col.accent },
              paraSpaceAfter: 8,
              fontFace: bodyFontFace,
              fontSize: 11.5,
              color: bodySpec.color || col.textPrimary,
              breakLine: true,
            },
          })),
          { x: cx + 0.18, y: bodyY + 0.28, w: colW - 0.36, h: cardH - 0.36, valign: 'top', wrap: true },
        );
        track({ kind: 'card', label: `ref_col_card_${c}`, x: cx, y: bodyY + 0.08, w: colW, h: cardH });
      }
    } else if (variant === 'asymmetric_composition' && cleanItems.length >= 2) {
      // Asymmetric editorial pull-thesis on left + narrative on right
      const leftW = Number((contentW * 0.35).toFixed(3));
      const gap = 0.32;
      const rightX = Number((marginX + leftW + gap).toFixed(3));
      const rightW = Number((contentW - leftW - gap).toFixed(3));
      slide.addShape(pptx.ShapeType.rect, {
        x: marginX,
        y: bodyY + 0.08,
        w: 0.08,
        h: Math.min(bodyH - 0.2, 3.6),
        fill: { color: col.accent },
        line: { color: col.accent, pt: 0 },
      });
      slide.addText(humanizeInlineStatusTokens(spec.keyMessage || cleanItems[0], lang), {
        x: marginX + 0.22,
        y: bodyY + 0.12,
        w: leftW - 0.26,
        h: Math.min(bodyH - 0.24, 3.5),
        fontFace: headingFontFace,
        fontSize: 15.5,
        italic: true,
        color: col.primary,
        valign: 'top',
        wrap: true,
      });
      const fs = computeBoundedBulletFontSize(cleanItems, rightW - 0.15, bodyH - 0.2, clamp(bodySpec.fontSizePt || 13, 11, 15), 10.5);
      slide.addText(
        cleanItems.map((b) => ({
          text: b,
          options: {
            bullet: { code: '2014', color: col.accent },
            paraSpaceAfter: 9,
            fontFace: bodyFontFace,
            fontSize: fs,
            color: bodySpec.color || col.textPrimary,
            breakLine: true,
          },
        })),
        { x: rightX, y: bodyY + 0.08, w: rightW, h: bodyH - 0.16, valign: 'top', wrap: true },
      );
      track({ kind: 'text', label: 'ref_asym_body', x: rightX, y: bodyY + 0.08, w: rightW, h: bodyH - 0.16 });
    } else {
      const fs = computeBoundedBulletFontSize(cleanItems, contentW - 0.2, bodyH - 0.15, clamp(bodySpec.fontSizePt || 13.5, 11, 15.5), 10.5);
      slide.addText(
        cleanItems.map((b) => ({
          text: b,
          options: {
            bullet: { code: '2022', color: col.accent },
            paraSpaceAfter: 9,
            fontFace: bodyFontFace,
            fontSize: fs,
            color: bodySpec.color || col.textPrimary,
            breakLine: true,
          },
        })),
        { x: marginX, y: bodyY + 0.08, w: contentW, h: bodyH - 0.16, valign: 'top', wrap: true },
      );
      track({ kind: 'text', label: 'ref_body_text', x: marginX, y: bodyY + 0.08, w: contentW, h: bodyH - 0.16 });
    }
  }

  // Footer with source attribution & slide counter
  const sourceLabel = spec.sourceNote ? `${lang === 'en' ? 'Source' : 'Sumber'}: ${spec.sourceNote}` : plan.title;
  slide.addText(humanizeInlineStatusTokens(sourceLabel, lang), {
    x: marginX,
    y: footerY,
    w: contentW * 0.78,
    h: 0.28,
    fontFace: footnoteFontFace,
    fontSize: 8.5,
    color: col.textMuted,
  });
  slide.addText(`${spec.slideNumber} / ${totalSlides}`, {
    x: Number((marginX + contentW * 0.82).toFixed(3)),
    y: footerY,
    w: Number((contentW * 0.18).toFixed(3)),
    h: 0.28,
    fontFace: footnoteFontFace,
    fontSize: 8.5,
    bold: true,
    color: col.primary,
    align: 'right',
  });

  return {
    generatedSlideNumber: spec.slideNumber,
    matchedReferenceSlide: pattern?.sourceSlide,
    matchedLayoutCategory: pattern?.layoutCategory || 'adapted',
    matchedCompositionVariant: pattern?.compositionVariant,
    similarityScore: plannedMatch?.similarity,
    diversityPenalty: plannedMatch?.diversityPenalty,
    mode: canUseImageSplit || matched.mode === 'reconstructed' ? 'reconstructed' : 'adapted',
    reusedAssetIds,
    assetDecisions: decisions,
    imagePlacements,
    decorativeShapesCloned: decoCount,
    similarityNotes: `Matched Ref Slide ${pattern?.sourceSlide ?? 'N/A'} (${pattern?.layoutCategory || 'generic'} / ${pattern?.compositionVariant || 'default'}): cloned ${decoCount} shape(s), ${reusedAssetIds.length} asset(s), font ${headingFontFace}/${bodyFontFace}.`,
  };
}
