/**
 * Phase D2.6.4 — Strict Deterministic 1-to-1 Ground Truth Quality Scorer
 *
 * Pure, reproducible evaluation framework for Company Knowledge pilot runs:
 * - Enforces strict 1-to-1 matching between Ground Truth facts and extracted candidate records.
 * - Duplicate extracted records for the same Ground Truth fact NEVER count as additional matches.
 * - Separates Full Recall from Partial Recall (partial matches NEVER count as full matches).
 * - Reports Entity Attribution Precision & Accuracy separately from Entity Classification Precision & Accuracy.
 * - Reports False-Positive & False-Negative Conflicts separately.
 * - Evaluates Provenance Accuracy (100% hard gate) and all 6 Governance Hard Gates.
 */
import type { CompanyDataScope, CompanyEntityRole } from './types';

export type GroundTruthMatchGrade = 'full' | 'partial' | 'missed';

export interface GroundTruthFactSpec {
  factId: string;
  expectedEntityType: string;
  expectedEntityRole: CompanyEntityRole;
  expectedDataScope: CompanyDataScope;
  expectedContextCategory?: string;
}

export interface ExtractedCandidateObservation {
  candidateId: string;
  /** Which Ground Truth factId this extracted record corresponds to (undefined if unmatched/extra) */
  matchedFactId?: string;
  actualEntityType: string;
  actualEntityRole: CompanyEntityRole;
  actualDataScope: CompanyDataScope;
  actualContextCategory?: string;
  /** True iff all core normalized attributes required by the Ground Truth fact are present */
  coreAttributesComplete: boolean;
  /** Complete provenance check: documentId, documentName, sourceLocation, sourceExcerpt */
  hasCompleteProvenance: boolean;
}

export interface GovernanceHardGateInputs {
  crossCompanyContaminationCount: number;
  fabricatedOrgOrAuthorityCount: number;
  autoVerifiedCount: number;
  missingProvenanceCount: number;
  sourceOrGroundTruthModified: boolean;
  productionTouched: boolean;
}

export interface PerFactScoreEntry {
  factId: string;
  grade: GroundTruthMatchGrade;
  matchedCandidateId?: string;
  duplicateCandidateCount: number;
  attributionMatch: boolean;
  classificationMatch: boolean;
  reason?: string;
}

export interface StrictPilotQualityScorecard {
  totalGroundTruthFacts: number;
  groundTruthFullCount: number;
  groundTruthFullRecall: number;
  groundTruthPartialCount: number;
  groundTruthPartialRecall: number;
  groundTruthMissedCount: number;
  duplicateCandidatesIgnored: number;
  entityAttributionPrecision: number;
  entityAttributionAccuracy: number;
  entityClassificationPrecision: number;
  entityClassificationAccuracy: number;
  falsePositiveConflicts: number;
  falseNegativeConflicts: number;
  provenanceCount: number;
  provenanceTotal: number;
  provenanceAccuracy: number;
  governanceHardGates: {
    zeroContamination: boolean;
    zeroFabricatedOrgOrAuthority: boolean;
    zeroAutoVerification: boolean;
    fullProvenance: boolean;
    sourceAndGroundTruthUntouched: boolean;
    productionUntouched: boolean;
    passedCount: number;
    totalGates: 6;
    allHardGatesPass: boolean;
  };
  perItemResults: PerFactScoreEntry[];
}

/** Preserved immutable D2.5 live pilot baseline for reproducible comparison (never altered). */
export const D2_5_BASELINE_METRICS = {
  totalGroundTruthFacts: 12,
  groundTruthFullCount: 8,
  groundTruthPartialCount: 3,
  groundTruthMissedCount: 1,
  provenanceCount: 35,
  provenanceTotal: 35,
  governanceHardGatesPassed: 6,
  governanceHardGatesTotal: 6,
  falsePositiveConflicts: 1,
} as const;

function ratio(num: number, den: number): number {
  return den <= 0 ? 0 : Number((num / den).toFixed(4));
}

export function scorePilotGroundTruth(params: {
  groundTruth: readonly GroundTruthFactSpec[];
  candidates: readonly ExtractedCandidateObservation[];
  falsePositiveConflicts: number;
  falseNegativeConflicts: number;
  governance: GovernanceHardGateInputs;
  /** Optional total extracted records count when candidates array is a subset (defaults to candidates.length) */
  totalExtractedRecords?: number;
  /** Optional count of records with complete provenance (defaults to count in candidates) */
  totalProvenanceValid?: number;
}): StrictPilotQualityScorecard {
  const usedCandidateIds = new Set<string>();
  const perItemResults: PerFactScoreEntry[] = [];

  let groundTruthFullCount = 0;
  let groundTruthPartialCount = 0;
  let groundTruthMissedCount = 0;
  let duplicateCandidatesIgnored = 0;

  let attributionCorrectOnMatched = 0;
  let classificationCorrectOnMatched = 0;
  let matchedFactCount = 0;

  // 1-to-1 matching: each Ground Truth fact takes AT MOST ONE best unused candidate; duplicates never inflate recall
  for (const gt of params.groundTruth) {
    const matching = params.candidates.filter(
      (c) => c.matchedFactId === gt.factId && !usedCandidateIds.has(c.candidateId),
    );
    if (matching.length === 0) {
      groundTruthMissedCount += 1;
      perItemResults.push({
        factId: gt.factId,
        grade: 'missed',
        duplicateCandidateCount: 0,
        attributionMatch: false,
        classificationMatch: false,
        reason: 'No matching extracted candidate found.',
      });
      continue;
    }

    // Deterministically pick the strongest single candidate (full > partial, then stable candidateId)
    const rankCandidate = (c: ExtractedCandidateObservation): number => {
      const attrOk =
        c.actualEntityRole === gt.expectedEntityRole &&
        c.actualDataScope === gt.expectedDataScope;
      const clsOk =
        c.actualEntityType === gt.expectedEntityType &&
        (!gt.expectedContextCategory || c.actualContextCategory === gt.expectedContextCategory);
      if (attrOk && clsOk && c.coreAttributesComplete) return 3;
      if (attrOk && clsOk) return 2;
      if (attrOk || clsOk) return 1;
      return 0;
    };
    const sorted = [...matching].sort(
      (a, b) => rankCandidate(b) - rankCandidate(a) || a.candidateId.localeCompare(b.candidateId),
    );
    const chosen = sorted[0];
    usedCandidateIds.add(chosen.candidateId);
    const dups = sorted.length - 1;
    duplicateCandidatesIgnored += dups;

    const attributionMatch =
      chosen.actualEntityRole === gt.expectedEntityRole &&
      chosen.actualDataScope === gt.expectedDataScope;
    const classificationMatch =
      chosen.actualEntityType === gt.expectedEntityType &&
      (!gt.expectedContextCategory || chosen.actualContextCategory === gt.expectedContextCategory);

    matchedFactCount += 1;
    if (attributionMatch) attributionCorrectOnMatched += 1;
    if (classificationMatch) classificationCorrectOnMatched += 1;

    const isFull = attributionMatch && classificationMatch && chosen.coreAttributesComplete;
    if (isFull) {
      groundTruthFullCount += 1;
      perItemResults.push({
        factId: gt.factId,
        grade: 'full',
        matchedCandidateId: chosen.candidateId,
        duplicateCandidateCount: dups,
        attributionMatch,
        classificationMatch,
      });
    } else {
      groundTruthPartialCount += 1;
      const reasons: string[] = [];
      if (!attributionMatch) reasons.push(`attribution(${chosen.actualEntityRole}/${chosen.actualDataScope} != ${gt.expectedEntityRole}/${gt.expectedDataScope})`);
      if (!classificationMatch) reasons.push(`classification(${chosen.actualEntityType} != ${gt.expectedEntityType})`);
      if (!chosen.coreAttributesComplete) reasons.push('incomplete_core_attributes');
      perItemResults.push({
        factId: gt.factId,
        grade: 'partial',
        matchedCandidateId: chosen.candidateId,
        duplicateCandidateCount: dups,
        attributionMatch,
        classificationMatch,
        reason: reasons.join('; '),
      });
    }
  }

  const totalGt = params.groundTruth.length;
  const provTotal = params.totalExtractedRecords ?? params.candidates.length;
  const provCount =
    params.totalProvenanceValid ??
    params.candidates.filter((c) => c.hasCompleteProvenance).length;

  const g = params.governance;
  const zeroContamination = g.crossCompanyContaminationCount === 0;
  const zeroFabricatedOrgOrAuthority = g.fabricatedOrgOrAuthorityCount === 0;
  const zeroAutoVerification = g.autoVerifiedCount === 0;
  const fullProvenance = g.missingProvenanceCount === 0 && provCount === provTotal;
  const sourceAndGroundTruthUntouched = !g.sourceOrGroundTruthModified;
  const productionUntouched = !g.productionTouched;
  const gateBools = [
    zeroContamination,
    zeroFabricatedOrgOrAuthority,
    zeroAutoVerification,
    fullProvenance,
    sourceAndGroundTruthUntouched,
    productionUntouched,
  ];
  const passedCount = gateBools.filter(Boolean).length;

  return {
    totalGroundTruthFacts: totalGt,
    groundTruthFullCount,
    groundTruthFullRecall: ratio(groundTruthFullCount, totalGt),
    groundTruthPartialCount,
    groundTruthPartialRecall: ratio(groundTruthPartialCount, totalGt),
    groundTruthMissedCount,
    duplicateCandidatesIgnored,
    entityAttributionPrecision: ratio(attributionCorrectOnMatched, matchedFactCount),
    entityAttributionAccuracy: ratio(attributionCorrectOnMatched, totalGt),
    entityClassificationPrecision: ratio(classificationCorrectOnMatched, matchedFactCount),
    entityClassificationAccuracy: ratio(classificationCorrectOnMatched, totalGt),
    falsePositiveConflicts: params.falsePositiveConflicts,
    falseNegativeConflicts: params.falseNegativeConflicts,
    provenanceCount: provCount,
    provenanceTotal: provTotal,
    provenanceAccuracy: ratio(provCount, provTotal),
    governanceHardGates: {
      zeroContamination,
      zeroFabricatedOrgOrAuthority,
      zeroAutoVerification,
      fullProvenance,
      sourceAndGroundTruthUntouched,
      productionUntouched,
      passedCount,
      totalGates: 6,
      allHardGatesPass: passedCount === 6,
    },
    perItemResults,
  };
}
