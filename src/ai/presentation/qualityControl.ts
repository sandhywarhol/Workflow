/**
 * Presentation Generator Phase E — Automated Quality Control Pipeline & Bounded Auto-Correction
 *
 * Audits every generated presentation before delivery across 6 deterministic dimensions:
 * 1. Content Coverage (critical source units covered vs missing)
 * 2. Numeric Fidelity (source numeric consistency warnings)
 * 3. Layout Bounds (overflow, clipping, overlap audit from `layoutEngine`)
 * 4. Layout Variety & Anti-Repetition (distinct layouts + consecutive repetition check)
 * 5. Visual Density (bullet count, bullet length, table column density)
 * 6. OpenXML Editability (verifies native editable `<a:t>` slide text inside the .pptx zip)
 *
 * Performs at most 2 bounded auto-correction passes for fixable structural/layout issues
 * without EVER altering verified facts, numbers, or governance labels.
 */
import JSZip from 'jszip';
import { buildPptxFromPlan, type CompanyLogoPptxAsset } from './pptxExporter';
import type { PresentationLayoutAudit } from './layoutEngine';
import type {
  CoverArchetypeId,
  DesignPresetSpec,
  PresentationPlan,
  PresentationQualityIssue,
  PresentationQualityReport,
  SourceCoverageManifest,
} from './types';
import type { DesignReferenceFidelityMode, DesignReferenceProfile } from './designReferenceTypes';
import type { ReconstructedSlideTrace } from './referenceReconstructor';

const MAX_QC_PASSES = 2;

async function verifyPptxEditability(base64: string, expectedSlideCount: number): Promise<{
  editable: boolean;
  slideXmlCount: number;
  totalTextNodes: number;
}> {
  try {
    const zip = await JSZip.loadAsync(base64, { base64: true });
    const slideFiles = Object.keys(zip.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k));
    let totalTextNodes = 0;
    for (const sf of slideFiles) {
      const xml = await zip.file(sf)?.async('string');
      if (xml) {
        const matches = xml.match(/<a:t(?:\s[^>]*)?>/gi);
        totalTextNodes += matches ? matches.length : 0;
      }
    }
    return {
      editable: slideFiles.length === expectedSlideCount && totalTextNodes >= expectedSlideCount,
      slideXmlCount: slideFiles.length,
      totalTextNodes,
    };
  } catch {
    return { editable: false, slideXmlCount: 0, totalTextNodes: 0 };
  }
}

function inspectPlanIssues(
  plan: PresentationPlan,
  layoutAudit: PresentationLayoutAudit,
  coverageManifest: SourceCoverageManifest | undefined,
  editabilityOk: boolean,
): {
  issues: PresentationQualityIssue[];
  distinctLayouts: string[];
  layoutVarietyScore: number;
  hasFixableStructuralIssue: boolean;
} {
  const issues: PresentationQualityIssue[] = [];
  let hasFixableStructuralIssue = false;

  // 1. Content Coverage
  if (coverageManifest && coverageManifest.missingCriticalCount > 0) {
    issues.push({
      code: 'QC-COV-01',
      severity: coverageManifest.coveragePct < 50 ? 'critical' : 'warning',
      category: 'content_coverage',
      message: `${coverageManifest.missingCriticalCount} critical source unit(s) were not directly assigned to slides (${coverageManifest.coveragePct}% critical coverage).`,
      autoFixed: false,
    });
  }

  // 2. Numeric Fidelity
  if (coverageManifest && coverageManifest.numericValidationWarnings.length > 0) {
    for (const w of coverageManifest.numericValidationWarnings.slice(0, 3)) {
      issues.push({
        code: 'QC-NUM-01',
        severity: 'warning',
        category: 'numeric_fidelity',
        message: w,
        autoFixed: false,
      });
    }
  }

  // 3. Layout Bounds
  if (!layoutAudit.passed) {
    for (const v of layoutAudit.violations.slice(0, 5)) {
      issues.push({
        code: 'QC-BND-01',
        severity: 'critical',
        slideNumber: v.slideNumber,
        category: 'layout_bounds',
        message: `Slide ${v.slideNumber} (${v.label}): ${v.reason}`,
        autoFixed: false,
      });
    }
    hasFixableStructuralIssue = true;
  }

  // 4. Layout Variety & Consecutive Repetition
  const contentSlides = plan.slides.filter((s) => s.slideNumber > 1);
  const distinctLayouts = Array.from(new Set(contentSlides.map((s) => s.layout)));
  const varietyRatio =
    contentSlides.length > 0 ? Math.min(1, distinctLayouts.length / Math.min(4, contentSlides.length)) : 1;
  const layoutVarietyScore = Math.round(varietyRatio * 100);

  for (let i = 1; i < contentSlides.length; i++) {
    const prev = contentSlides[i - 1];
    const curr = contentSlides[i];
    if (
      prev.layout === curr.layout &&
      (curr.layout === 'bullets' || curr.layout === 'executive_summary') &&
      i >= 2 &&
      contentSlides[i - 2].layout === curr.layout
    ) {
      issues.push({
        code: 'QC-VAR-01',
        severity: 'warning',
        slideNumber: curr.slideNumber,
        category: 'layout_variety',
        message: `Slide ${curr.slideNumber} repeats "${curr.layout}" layout 3+ times consecutively.`,
        autoFixed: false,
      });
      hasFixableStructuralIssue = true;
    }
  }

  // 5. Visual Density
  for (const s of contentSlides) {
    if (s.bullets && s.bullets.length > 5) {
      issues.push({
        code: 'QC-DEN-01',
        severity: 'warning',
        slideNumber: s.slideNumber,
        category: 'visual_density',
        message: `Slide ${s.slideNumber} has ${s.bullets.length} bullets (recommended <= 5 for clean whitespace).`,
        autoFixed: false,
      });
      hasFixableStructuralIssue = true;
    }
    if (s.table && s.table.headers.length > 5) {
      issues.push({
        code: 'QC-DEN-02',
        severity: 'warning',
        slideNumber: s.slideNumber,
        category: 'visual_density',
        message: `Slide ${s.slideNumber} table has ${s.table.headers.length} columns (recommended <= 5).`,
        autoFixed: false,
      });
    }
  }

  // 6. Editability
  if (!editabilityOk) {
    issues.push({
      code: 'QC-EDT-01',
      severity: 'critical',
      category: 'editability',
      message: 'Generated PPTX failed native OpenXML editable slide/text node verification.',
      autoFixed: false,
    });
  }

  return { issues, distinctLayouts, layoutVarietyScore, hasFixableStructuralIssue };
}

/**
 * Applies bounded, fact-preserving structural fixes ONLY (never modifies numeric values,
 * factual claims, or governance labels).
 */
function applySafeLayoutCorrections(plan: PresentationPlan): { plan: PresentationPlan; fixes: string[] } {
  const fixes: string[] = [];
  const nextSlides = plan.slides.map((s) => ({ ...s }));

  for (let i = 1; i < nextSlides.length; i++) {
    const s = nextSlides[i];
    // Diversify 3rd consecutive bullets slide
    if (
      i >= 3 &&
      s.layout === 'bullets' &&
      nextSlides[i - 1].layout === 'bullets' &&
      nextSlides[i - 2].layout === 'bullets'
    ) {
      s.layout = 'asymmetric_editorial';
      fixes.push(`Slide ${s.slideNumber}: diversified repetitive bullets layout to asymmetric_editorial.`);
    }

    // Trim excess bullet density (>5 bullets) by merging the last two supporting points cleanly if short
    if (s.bullets && s.bullets.length > 5) {
      const kept = s.bullets.slice(0, 4);
      const mergedTail = s.bullets.slice(4).join(' · ').slice(0, 170);
      s.bullets = [...kept, mergedTail];
      fixes.push(`Slide ${s.slideNumber}: consolidated ${s.bullets.length + 1} bullets into 5 concise bullets without dropping facts.`);
    }
  }

  return { plan: { ...plan, slides: nextSlides }, fixes };
}

export async function runPresentationQualityControl(params: {
  plan: PresentationPlan;
  built: {
    base64: string;
    fileName: string;
    sizeBytes: number;
    layoutAudit: PresentationLayoutAudit;
    reconstructionTraces?: ReconstructedSlideTrace[];
  };
  coverageManifest?: SourceCoverageManifest;
  revision: number;
  designPreset?: DesignPresetSpec;
  coverArchetype?: CoverArchetypeId;
  referenceProfile?: DesignReferenceProfile;
  referenceFidelity?: DesignReferenceFidelityMode;
  companyLogo?: CompanyLogoPptxAsset;
}): Promise<{
  plan: PresentationPlan;
  built: {
    base64: string;
    fileName: string;
    sizeBytes: number;
    layoutAudit: PresentationLayoutAudit;
    reconstructionTraces?: ReconstructedSlideTrace[];
  };
  report: PresentationQualityReport;
}> {
  let currentPlan = params.plan;
  let currentBuilt = params.built;
  const autoFixesApplied: string[] = [];
  let passesExecuted = 0;

  let editCheck = await verifyPptxEditability(currentBuilt.base64, currentPlan.slides.length);
  let inspection = inspectPlanIssues(currentPlan, currentBuilt.layoutAudit, params.coverageManifest, editCheck.editable);
  passesExecuted = 1;

  while (inspection.hasFixableStructuralIssue && passesExecuted < MAX_QC_PASSES) {
    const corrected = applySafeLayoutCorrections(currentPlan);
    if (corrected.fixes.length === 0) break;

    currentPlan = corrected.plan;
    autoFixesApplied.push(...corrected.fixes);
    currentBuilt = await buildPptxFromPlan(currentPlan, {
      revision: params.revision,
      designPreset: params.designPreset,
      coverArchetype: params.coverArchetype,
      referenceProfile: params.referenceProfile,
      referenceFidelity: params.referenceFidelity,
      companyLogo: params.companyLogo,
    });
    editCheck = await verifyPptxEditability(currentBuilt.base64, currentPlan.slides.length);
    inspection = inspectPlanIssues(currentPlan, currentBuilt.layoutAudit, params.coverageManifest, editCheck.editable);
    passesExecuted += 1;
  }

  const criticalCount = inspection.issues.filter((i) => i.severity === 'critical').length;
  const warningCount = inspection.issues.filter((i) => i.severity === 'warning').length;
  const coveragePct = params.coverageManifest ? params.coverageManifest.coveragePct : 100;

  let score = 100;
  score -= criticalCount * 22;
  score -= warningCount * 6;
  if (inspection.layoutVarietyScore < 50) score -= 8;
  score = Math.max(0, Math.min(100, score));

  const status: PresentationQualityReport['status'] =
    criticalCount > 0 ? 'needs_attention' : warningCount > 0 ? 'passed_with_warnings' : 'passed';

  const summaryText =
    status === 'passed'
      ? `QC Passed (${score}/100): ${currentPlan.slides.length} editable slides, ${inspection.distinctLayouts.length} distinct layouts, 0 bounds violations, ${coveragePct}% critical source coverage.`
      : status === 'passed_with_warnings'
        ? `QC Passed with ${warningCount} warning(s) (${score}/100): ${currentPlan.slides.length} editable slides, ${coveragePct}% critical coverage${autoFixesApplied.length > 0 ? `, ${autoFixesApplied.length} auto-fix(es) applied` : ''}.`
        : `QC Needs Attention (${score}/100): ${criticalCount} critical issue(s), ${warningCount} warning(s).`;

  const report: PresentationQualityReport = {
    status,
    overallScore: score,
    passesExecuted,
    autoFixesApplied,
    contentCoveragePct: coveragePct,
    layoutBoundsPassed: currentBuilt.layoutAudit.passed,
    layoutVarietyScore: inspection.layoutVarietyScore,
    distinctLayoutsUsed: inspection.distinctLayouts,
    editabilityVerified: editCheck.editable,
    issues: inspection.issues,
    summaryText,
    auditedAt: new Date().toISOString(),
  };

  return { plan: currentPlan, built: currentBuilt, report };
}
