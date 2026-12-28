/**
 * Decorative & Semantic Asset Intelligence (Design Cloning Quality Refinement — P0)
 *
 * For every candidate reference asset evaluates four independent dimensions and records WHY it was
 * reused or rejected:
 *   1. Semantic relevance      (theme match between reference subject and new presentation topic)
 *   2. Visual role compatibility (photo vs illustration vs decorative motif vs background vs icon)
 *   3. Composition compatibility (slot geometry / aspect ratio — never distorted)
 *   4. Brand / logo protection  (logos are NEVER substituted or reused)
 *
 * Assets are never force-reused to inflate a score. Generic—no filenames, colors, or slide numbers.
 */
import type {
  AssetReuseDecision,
  DesignReferenceProfile,
  ReferenceAsset,
  RelativeBox,
} from './designReferenceTypes';
import type { PresentationPlan } from './types';

export type AssetSlotRole = 'cover_image' | 'content_image' | 'background' | 'edge_motif';

const THEME_WORDS = [
  'christmas', 'xmas', 'natal', 'halloween', 'valentine', 'easter', 'wedding', 'birthday',
  'ramadan', 'lebaran', 'eid', 'new year', 'holiday', 'festive', 'thanksgiving', 'diwali',
];

export function detectThemeMismatch(
  profile: DesignReferenceProfile,
  plan: PresentationPlan,
): { mismatch: boolean; theme?: string } {
  const refName = `${profile.originalFilename} ${profile.name}`.toLowerCase();
  const topic = `${plan.title} ${plan.objective} ${plan.mainNarrative}`.toLowerCase();
  for (const t of THEME_WORDS) {
    if (refName.includes(t) && !topic.includes(t)) return { mismatch: true, theme: t };
  }
  return { mismatch: false };
}

function looksLikeLogo(asset: ReferenceAsset): boolean {
  return asset.assetCategory === 'logo' || /logo|brandmark|wordmark|trademark/i.test(asset.originalFilename);
}

function visibleAspect(asset: ReferenceAsset): number | undefined {
  const d = asset.dimensions;
  if (!d) return undefined;
  const c = asset.extractionMetadata.cropRect;
  const w = d.widthPx * (1 - (c?.l || 0) - (c?.r || 0));
  const h = d.heightPx * (1 - (c?.t || 0) - (c?.b || 0));
  return h > 0 && w > 0 ? w / h : d.aspectRatio;
}

export function decideAssetReuse(params: {
  asset: ReferenceAsset;
  profile: DesignReferenceProfile;
  plan: PresentationPlan;
  role: AssetSlotRole;
  slotBox?: RelativeBox;
  slideWIn?: number;
  slideHIn?: number;
  targetSlideNumber?: number;
}): AssetReuseDecision {
  const { asset, profile, plan, role, slotBox } = params;
  const base = {
    assetId: asset.assetId,
    fileName: asset.originalFilename,
    category: asset.assetCategory,
    targetSlideNumber: params.targetSlideNumber,
  };

  // 4. Brand / logo protection (hard rule)
  if (looksLikeLogo(asset)) {
    return {
      ...base,
      decision: 'rejected',
      semanticRelevance: 'protected_logo',
      visualRoleCompatibility: false,
      compositionCompatibility: false,
      brandLogoProtected: true,
      reason: 'Brand/logo asset is protected and is never substituted into another presentation.',
    };
  }
  if (!asset.attribution.reusableByDefault) {
    return {
      ...base,
      decision: 'rejected',
      semanticRelevance: 'unrelated',
      visualRoleCompatibility: false,
      compositionCompatibility: false,
      brandLogoProtected: false,
      reason: 'Asset is not flagged reusable by default (licensing/attribution caution).',
    };
  }
  if (asset.mediaType === 'image/svg+xml') {
    return {
      ...base,
      decision: 'rejected',
      semanticRelevance: 'neutral_motif',
      visualRoleCompatibility: false,
      compositionCompatibility: false,
      brandLogoProtected: false,
      reason: 'SVG assets are not embedded to avoid inconsistent rendering across PowerPoint-compatible viewers.',
    };
  }

  // 1. Semantic relevance
  const { mismatch, theme } = detectThemeMismatch(profile, plan);
  const cat = asset.assetCategory;
  const isSubjectBearing = cat === 'photography' || cat === 'illustration' || cat === 'other';
  const isMotif = cat === 'decorative_graphic' || cat === 'icon' || cat === 'background';
  let semantic: AssetReuseDecision['semanticRelevance'] = isSubjectBearing ? 'high' : 'neutral_motif';
  let semanticOk = true;
  let semanticReason = isSubjectBearing
    ? 'Subject-bearing asset; reference theme is compatible with the new topic.'
    : 'Decorative motif; no subject-specific meaning conflicts with the new topic.';
  if (mismatch) {
    semantic = 'unrelated';
    semanticOk = false;
    semanticReason = isSubjectBearing
      ? `Subject-bearing ${cat} from a "${theme}" themed reference is semantically unrelated to this topic.`
      : `Motif from a "${theme}" themed reference — its depicted subject cannot be verified as neutral, so it is rejected rather than risk an off-topic graphic.`;
  }

  // 2. Visual role compatibility
  let roleOk = true;
  let roleReason = '';
  if (role === 'background') {
    roleOk = cat === 'background' || cat === 'photography';
    roleReason = roleOk ? 'Suitable as a full-slide background.' : `A ${cat} is not suitable as a full-slide background.`;
  } else if (role === 'edge_motif') {
    roleOk = isMotif || cat === 'illustration';
    roleReason = roleOk ? 'Suitable as a small decorative edge/corner motif.' : `A ${cat} is not suitable as a small decorative motif.`;
  } else {
    roleOk = isSubjectBearing || (cat === 'decorative_graphic' && role === 'content_image');
    roleReason = roleOk ? 'Suitable as a content/cover image.' : `A ${cat} is not suitable as a primary content image.`;
  }

  // 3. Composition compatibility (aspect ratio must not need distortion; extreme crops rejected)
  let compOk = true;
  let compReason = 'Slot geometry unknown; aspect ratio will be preserved via contain/cover sizing.';
  const ar = visibleAspect(asset);
  if (slotBox && ar && params.slideWIn && params.slideHIn) {
    const slotAr = (slotBox.w * params.slideWIn) / Math.max(0.01, slotBox.h * params.slideHIn);
    const ratio = Math.max(slotAr / ar, ar / slotAr);
    compOk = ratio <= 2.4;
    compReason = compOk
      ? `Aspect ratio ${ar.toFixed(2)} fits slot ${slotAr.toFixed(2)} (mismatch ${ratio.toFixed(2)}x, preserved without distortion).`
      : `Aspect ratio ${ar.toFixed(2)} vs slot ${slotAr.toFixed(2)} would require excessive cropping/letterboxing (${ratio.toFixed(2)}x).`;
  }

  const allowed = semanticOk && roleOk && compOk;
  return {
    ...base,
    decision: allowed ? 'reused' : 'rejected',
    semanticRelevance: semantic,
    visualRoleCompatibility: roleOk,
    compositionCompatibility: compOk,
    brandLogoProtected: false,
    reason: [semanticReason, roleReason, compReason].join(' '),
  };
}
