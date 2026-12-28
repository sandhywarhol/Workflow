/**
 * High-Fidelity Design Reference Cloning Engine — Phase I (Refined P0):
 * Honest 3-Tier Design Reference Fidelity Quality Control
 *
 * Separates fidelity into three explicit, non-overlapping tiers:
 * A. Structural Fidelity (deterministic OpenXML):
 *    Font families, typography hierarchy, color palette, native object editability,
 *    canvas dimensions, and anti-leakage content isolation.
 * B. Composition Fidelity (deterministic geometry & layout):
 *    Matched layout similarity scores, layout diversity across reference slides,
 *    image placement & crop preservation, framing graphic consistency, and spacing/alignment.
 *    (Canvas dimension match alone NEVER inflates Composition Fidelity; mere presence of media
 *    alone NEVER inflates Image Placement Fidelity.)
 * C. Visual Fidelity (explicitly separated):
 *    NEVER fabricated from OpenXML metadata. Marked `not_evaluated_requires_rendered_inspection`
 *    until actual rendered reference-vs-output comparison is performed.
 */
import JSZip from 'jszip';
import type {
  AssetReuseDecision,
  DesignFidelityCheckItem,
  DesignFidelityReport,
  DesignReferenceFidelityMode,
  DesignReferenceProfile,
} from './designReferenceTypes';
import type { ReconstructedSlideTrace } from './referenceReconstructor';
import type { PresentationLayoutAudit } from './layoutEngine';

const GENERIC_BUSINESS_WORDS = new Set([
  'presentation', 'overview', 'strategy', 'analysis', 'business', 'marketing', 'management',
  'timeline', 'project', 'company', 'content', 'section', 'conclusion', 'summary', 'financial',
  'revenue', 'percent', 'quarter', 'millions', 'billion', 'capital', 'operational', 'allocation',
  'expansion', 'capacity', 'performance', 'planning', 'process', 'regional', 'committee',
  'decision', 'approval', 'infrastructure', 'objectives', 'quarterly', 'customer', 'customers',
  'product', 'products', 'service', 'services', 'proposed', 'baseline', 'confirmation', 'example',
]);

export async function runDesignReferenceFidelityQc(params: {
  pptxBase64: string;
  profile: DesignReferenceProfile;
  fidelityMode: DesignReferenceFidelityMode;
  traces: ReconstructedSlideTrace[];
  layoutAudit: PresentationLayoutAudit;
  referenceTextFingerprints?: string[];
  newSourceText?: string;
}): Promise<DesignFidelityReport> {
  const { pptxBase64, profile, fidelityMode, traces, layoutAudit } = params;
  const zip = await JSZip.loadAsync(pptxBase64, { base64: true });
  const slideFiles = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/slide(\d+)/)?.[1] || 0) - Number(b.match(/slide(\d+)/)?.[1] || 0));

  const generatedFonts = new Set<string>();
  const generatedColors = new Set<string>();
  const generatedSizesPt: number[] = [];
  let totalTextNodes = 0;
  let allGeneratedTextLower = '';

  for (const sf of slideFiles) {
    const xml = (await zip.file(sf)?.async('string')) || '';
    for (const m of xml.matchAll(/<a:latin\s+typeface="([^"]+)"/gi)) generatedFonts.add(m[1]);
    for (const m of xml.matchAll(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/gi)) generatedColors.add(m[1].toUpperCase());
    for (const m of xml.matchAll(/\bsz="(\d+)"/gi)) generatedSizesPt.push(Number(m[1]) / 100);
    for (const m of xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gi)) {
      totalTextNodes++;
      allGeneratedTextLower += ` ${m[1].toLowerCase()}`;
    }
  }

  const mediaFiles = Object.keys(zip.files).filter((k) => /^ppt\/media\/.+$/i.test(k));
  const editabilityVerified = slideFiles.length > 0 && totalTextNodes >= slideFiles.length;

  // --- TIER A: STRUCTURAL FIDELITY (Deterministic OpenXML) ---
  const refFontFamilies = profile.extractedFonts.map((f) => f.family);
  const generatedFontsLower = new Set(Array.from(generatedFonts).map((gf) => gf.toLowerCase()));
  const matchedFonts = profile.extractedFonts
    .filter((rf) => {
      if (generatedFontsLower.has(rf.family.toLowerCase())) return true;
      if (!rf.availableInEnvironment && rf.fallbackFamily && generatedFontsLower.has(rf.fallbackFamily.toLowerCase())) {
        return true;
      }
      return false;
    })
    .map((rf) => rf.family);
  const unavailableFonts = profile.extractedFonts.filter((f) => !f.availableInEnvironment);
  const fontRawScore =
    refFontFamilies.length > 0 ? Math.round((matchedFonts.length / Math.min(3, refFontFamilies.length)) * 100) : 80;
  const fontScore = Math.min(100, unavailableFonts.length > 0 ? Math.min(86, fontRawScore) : fontRawScore);

  const maxGenPt = generatedSizesPt.length > 0 ? Math.max(...generatedSizesPt) : 0;
  const minBodyGenPt = generatedSizesPt.filter((s) => s >= 9 && s <= 16).sort((a, b) => a - b)[0] || 11.5;
  const genScale = maxGenPt > 0 ? maxGenPt / Math.max(8, minBodyGenPt) : 1;
  const refScale = profile.compositionRules.scaleContrastRatio || 2.5;
  const hierarchyScore = Math.max(50, Math.min(100, Math.round(100 - Math.abs(genScale - refScale) * 14)));

  const refColors = new Set(
    [
      profile.colorSystem.background,
      profile.colorSystem.coverBackground,
      profile.colorSystem.primary,
      profile.colorSystem.secondary,
      profile.colorSystem.accent,
      profile.colorSystem.textPrimary,
      profile.colorSystem.coverText,
    ]
      .filter(Boolean)
      .map((c) => c.toUpperCase()),
  );
  const matchedColors = Array.from(refColors).filter((c) => generatedColors.has(c));
  const colorScore = refColors.size > 0 ? Math.min(100, Math.round((matchedColors.length / Math.min(5, refColors.size)) * 100)) : 75;

  const presXml = (await zip.file('ppt/presentation.xml')?.async('string')) || '';
  const sldSz = presXml.match(/<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/i);
  const genW = sldSz ? Number(sldSz[1]) / 914400 : 13.333;
  const genH = sldSz ? Number(sldSz[2]) / 914400 : 7.5;
  const dimMatch =
    Math.abs(genW - profile.slideDimensions.widthIn) < 0.15 &&
    Math.abs(genH - profile.slideDimensions.heightIn) < 0.15;
  const nativeStructureScore = (editabilityVerified ? 60 : 0) + (dimMatch ? 40 : 20);

  const newSourceLower = (params.newSourceText || '').toLowerCase();
  const leakedTokens = (params.referenceTextFingerprints || []).filter(
    (tok) =>
      tok.length >= 7 &&
      !GENERIC_BUSINESS_WORDS.has(tok) &&
      !newSourceLower.includes(tok) &&
      allGeneratedTextLower.includes(tok),
  );
  const contentIsolationPassed = leakedTokens.length === 0;
  const isolationScore = contentIsolationPassed ? 100 : Math.max(15, 100 - leakedTokens.length * 25);

  const structuralFidelity = Math.round(
    0.25 * fontScore +
      0.2 * hierarchyScore +
      0.25 * colorScore +
      0.15 * nativeStructureScore +
      0.15 * isolationScore,
  );

  // --- TIER B: COMPOSITION FIDELITY (Deterministic Geometry, Diversity & Placement) ---
  const contentTraces = traces.filter((t) => t.generatedSlideNumber > 1);
  const uniqueRefSlides = Array.from(
    new Set(contentTraces.map((t) => t.matchedReferenceSlide).filter((n): n is number => typeof n === 'number')),
  ).sort((a, b) => a - b);
  const availableUniqueRefContent = Math.max(
    1,
    profile.layoutPatterns.filter((p) => p.sourceSlide > 1).length,
  );
  const maxPossibleUnique = Math.min(contentTraces.length, availableUniqueRefContent);
  const layoutDiversityRatio =
    maxPossibleUnique > 0 ? Number((uniqueRefSlides.length / maxPossibleUnique).toFixed(2)) : 1;

  const avgMatchSim =
    contentTraces.length > 0
      ? contentTraces.reduce((s, t) => s + (t.similarityScore ?? 0.65), 0) / contentTraces.length
      : 0.7;
  const reconstructedCount = traces.filter((t) => t.mode === 'reconstructed').length;
  const adaptedCount = traces.filter((t) => t.mode === 'adapted').length;
  // Layout similarity blends actual geometry similarity (65%) + diversity ratio (35%)
  const layoutScore = Math.min(
    100,
    Math.round(avgMatchSim * 65 + layoutDiversityRatio * 35),
  );

  // Aggregate all asset reuse/rejection decisions across slides
  const assetDecisions: AssetReuseDecision[] = [];
  for (const t of traces) {
    for (const d of t.assetDecisions || []) {
      assetDecisions.push(d);
    }
  }
  const reusedAssetIds = Array.from(new Set(traces.flatMap((t) => t.reusedAssetIds)));
  const allPlacements = traces.flatMap((t) => t.imagePlacements || []);
  const cropPreservedCount = allPlacements.filter((p) => p.cropApplied).length;
  const rejectedOffTopic = assetDecisions.filter((d) => d.decision === 'rejected' && d.semanticRelevance === 'unrelated').length;
  const logoProtectedCount = assetDecisions.filter((d) => d.brandLogoProtected).length;

  // Image placement score: never inflated merely because media files exist
  let imageScore = 70;
  if (profile.visualAssets.length === 0) {
    imageScore = 82; // Reference is typography/shape-only; neutral high baseline
  } else if (allPlacements.length > 0) {
    imageScore = Math.min(92, 68 + Math.min(16, allPlacements.length * 8) + (cropPreservedCount > 0 ? 8 : 0));
  } else if (rejectedOffTopic > 0) {
    imageScore = 68; // Honest score: off-topic reference photography intentionally excluded
  } else {
    imageScore = 52;
  }

  // Asset reuse correctness: rewards accurate semantic gating + logo protection without forcing reuse
  const assetReuseScore =
    reusedAssetIds.length > 0
      ? 90
      : rejectedOffTopic > 0 || logoProtectedCount > 0
        ? 88
        : profile.visualAssets.length === 0
          ? 90
          : 65;

  // Graphic language consistency: discounts when complex <a:custGeom> artwork could not be natively reproduced
  const totalDecoCloned = traces.reduce((sum, t) => sum + t.decorativeShapesCloned, 0);
  const hasUnsupportedCustGeom = profile.unsupportedElements.some((u) => /custGeom/i.test(u));
  let graphicScore =
    profile.shapeLibrary.length === 0
      ? 85
      : totalDecoCloned > 0
        ? Math.min(95, 65 + Math.min(30, totalDecoCloned * 5))
        : 55;
  if (hasUnsupportedCustGeom) {
    graphicScore = Math.min(graphicScore, 68);
  }

  const spacingScore = layoutAudit.passed ? 94 : Math.max(40, 94 - layoutAudit.violations.length * 14);

  const compositionFidelity = Math.round(
    0.35 * layoutScore +
      0.2 * imageScore +
      0.2 * graphicScore +
      0.25 * spacingScore,
  );

  // --- TIER C: VISUAL FIDELITY (Explicitly Separated — Never Fabricated) ---
  const visualFidelity: DesignFidelityReport['visualFidelity'] = {
    score: null,
    method: 'not_evaluated_requires_rendered_inspection',
    label: 'Requires Rendered Visual Inspection',
    notes:
      'OpenXML metadata cannot prove rendered visual resemblance. Render reference & output via LibreOffice/PowerPoint and inspect side-by-side to evaluate Visual Fidelity.',
  };

  const checks: DesignFidelityCheckItem[] = [
    {
      dimension: 'font_consistency',
      score: fontScore,
      status: fontScore >= 80 ? 'pass' : fontScore >= 60 ? 'partial' : 'warn',
      detail: `[Structural] Matched ${matchedFonts.length}/${refFontFamilies.length} reference font(s) (${matchedFonts.join(', ') || 'fallback'}).`,
    },
    {
      dimension: 'typography_hierarchy',
      score: hierarchyScore,
      status: hierarchyScore >= 80 ? 'pass' : 'partial',
      detail: `[Structural] Display-to-body scale ${genScale.toFixed(2)}x vs reference ${refScale.toFixed(2)}x.`,
    },
    {
      dimension: 'color_consistency',
      score: colorScore,
      status: colorScore >= 75 ? 'pass' : 'partial',
      detail: `[Structural] Matched ${matchedColors.length}/${refColors.size} core reference colors in OpenXML.`,
    },
    {
      dimension: 'layout_pattern_similarity',
      score: layoutScore,
      status: layoutScore >= 75 ? 'pass' : 'partial',
      detail: `[Composition] Avg geometry similarity ${Math.round(avgMatchSim * 100)}%, diversity ${uniqueRefSlides.length}/${maxPossibleUnique} unique ref slide(s) (${Math.round(layoutDiversityRatio * 100)}%).`,
    },
    {
      dimension: 'image_placement_similarity',
      score: imageScore,
      status: imageScore >= 75 ? 'pass' : 'partial',
      detail: `[Composition] ${allPlacements.length} fitted placement(s) (${cropPreservedCount} with crop preserved), ${mediaFiles.length} independent media file(s).`,
    },
    {
      dimension: 'graphic_element_consistency',
      score: graphicScore,
      status: graphicScore >= 75 ? 'pass' : 'partial',
      detail: `[Composition] Reconstructed ${totalDecoCloned} native framing shape(s)${hasUnsupportedCustGeom ? ' (capped: custom Bezier artwork not natively reproducible)' : ''}.`,
    },
    {
      dimension: 'composition_similarity',
      score: compositionFidelity,
      status: compositionFidelity >= 75 ? 'pass' : 'partial',
      detail: `[Composition] Combined geometry/diversity/placement/graphic/spacing score (canvas ${genW.toFixed(2)}"×${genH.toFixed(2)}" counted under Structural only).`,
    },
    {
      dimension: 'spacing_alignment',
      score: spacingScore,
      status: layoutAudit.passed ? 'pass' : 'warn',
      detail: layoutAudit.passed ? '[Composition] Zero overflow/clipping bounds violations.' : `[Composition] ${layoutAudit.violations.length} layout bounds warning(s).`,
    },
    {
      dimension: 'asset_reuse_correctness',
      score: assetReuseScore,
      status: assetReuseScore >= 80 ? 'pass' : 'partial',
      detail: `[Asset Intelligence] ${reusedAssetIds.length} reused, ${rejectedOffTopic} off-topic rejected, ${logoProtectedCount} logo-protected.`,
    },
    {
      dimension: 'content_isolation',
      score: isolationScore,
      status: contentIsolationPassed ? 'pass' : 'fail',
      detail: contentIsolationPassed
        ? '[Structural] Zero reference content tokens leaked into generated slides.'
        : `[Structural] Detected ${leakedTokens.length} leaked reference token(s): ${leakedTokens.slice(0, 4).join(', ')}.`,
    },
  ];

  const knownSubstitutions = unavailableFonts
    .map((f) => f.substitutionNote || `Font "${f.family}" fallback: ${f.fallbackFamily || 'Calibri'}`)
    .filter(Boolean);

  const limitations: string[] = [];
  if (knownSubstitutions.length > 0) {
    limitations.push(`${knownSubstitutions.length} reference font(s) may fall back if not installed in the viewer environment.`);
  }
  if (profile.unsupportedElements.length > 0) {
    limitations.push(`Unsupported OpenXML elements not natively reproduced: ${profile.unsupportedElements.join('; ')}.`);
  }
  if (rejectedOffTopic > 0) {
    limitations.push(`${rejectedOffTopic} reference visual asset evaluation(s) rejected due to semantic theme mismatch.`);
  }
  if (adaptedCount > 0) {
    limitations.push(`${adaptedCount} slide(s) adapted for tables/charts/KPIs while preserving the reference visual system.`);
  }

  const rawOverall = Math.round(0.5 * structuralFidelity + 0.5 * compositionFidelity);
  const overallFidelityScore =
    knownSubstitutions.length > 0 || hasUnsupportedCustGeom ? Math.min(92, rawOverall) : rawOverall;

  return {
    referenceId: profile.referenceId,
    referenceName: profile.originalFilename,
    fidelityMode,
    overallFidelityScore,
    structuralFidelity,
    compositionFidelity,
    visualFidelity,
    typographyFidelity: Math.round((fontScore + hierarchyScore) / 2),
    layoutFidelity: layoutScore,
    colorFidelity: colorScore,
    graphicLanguageFidelity: graphicScore,
    layoutDiversityRatio,
    uniqueReferenceSlidesUsed: uniqueRefSlides,
    assetReuseCount: reusedAssetIds.length,
    assetDecisions,
    reconstructedSlideCount: reconstructedCount,
    adaptedSlideCount: adaptedCount,
    contentIsolationPassed,
    editabilityVerified,
    scoreFormulaNote:
      'Overall = 50% Structural (OpenXML fonts/hierarchy/colors/canvas/isolation) + 50% Composition (geometry similarity/layout diversity/image placement/graphics/spacing); capped <=92 when substitutions or unsupported vectors exist. Visual Fidelity is reported separately.',
    checks,
    knownSubstitutions,
    unsupportedElements: profile.unsupportedElements,
    limitations,
    slideComparisons: traces.map((t) => ({
      generatedSlideNumber: t.generatedSlideNumber,
      matchedReferenceSlide: t.matchedReferenceSlide,
      matchedLayoutCategory: t.matchedLayoutCategory,
      matchedCompositionVariant: t.matchedCompositionVariant,
      similarityScore: t.similarityScore,
      mode: t.mode,
      similarityNotes: t.similarityNotes,
    })),
    auditedAt: new Date().toISOString(),
  };
}
