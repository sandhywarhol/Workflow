/**
 * Phase D3.3c — Deterministic Section-Level & Claim-Level Diff Engine
 *
 * Compares a base `DossierVersion` (or `null` for initial generation) against proposed sections,
 * explicitly distinguishing:
 * - `unchanged`
 * - `editorial_only` (text wording changed while supportingRecordIds, citedFieldPaths, record SHA-256 hashes,
 *   trustLevel, and claimScope are IDENTICAL — never mislabeled as a factual change)
 * - `evidence_changed` (citations, record IDs, field paths, or underlying record SHA-256 hashes changed)
 * - `trust_changed` (verification/trust level transitioned, including historical transitions)
 * - `scope_changed` (claimScope changed)
 * - `added` / `removed` / `evidence_invalidated` (prior source deleted or superseded)
 */
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import type {
  ClaimDiffEntry,
  ClaimDiffKind,
  DossierDiffReport,
  DossierVersion,
  SectionChangeKind,
  SectionDiffSummary,
} from './dossierStoreTypes';
import type { SynthesizedDossierSection } from './geminiDossierSynthesizer';
import type {
  DossierFactPackConflict,
  DossierSectionKey,
  SourceLifecycleDriftReport,
  ValidatedDossierClaim,
} from './types';

function sortedUnique(arr: readonly string[] | undefined): string[] {
  return Array.from(new Set((arr || []).map((s) => String(s || '').trim()).filter(Boolean))).sort();
}

function arrayEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normText(s: string): string {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function claimEvidenceSignature(
  claim: ValidatedDossierClaim,
  recordHashes: Readonly<Record<string, string>>,
): { recIds: string[]; fieldPaths: string[]; hashes: string[] } {
  const recIds = sortedUnique(claim.supportingRecordIds);
  const fieldPaths = sortedUnique(claim.citedFieldPaths);
  const hashes = recIds.map((id) => `${id}:${recordHashes[id] || ''}`);
  return { recIds, fieldPaths, hashes };
}

function overlapScore(a: ValidatedDossierClaim, b: ValidatedDossierClaim): number {
  if (a.claimId === b.claimId) return 1000;
  const aRecs = new Set(a.supportingRecordIds);
  let overlap = 0;
  for (const r of b.supportingRecordIds) {
    if (aRecs.has(r)) overlap += 10;
  }
  if (overlap === 0) return 0;
  const aFields = new Set(a.citedFieldPaths);
  for (const f of b.citedFieldPaths) {
    if (aFields.has(f)) overlap += 2;
  }
  if (a.claimScope === b.claimScope) overlap += 1;
  return overlap;
}

function classifyClaimPair(
  sectionKey: DossierSectionKey,
  prev: ValidatedDossierClaim,
  next: ValidatedDossierClaim,
  prevRecordHashes: Readonly<Record<string, string>>,
  nextRecordHashes: Readonly<Record<string, string>>,
): ClaimDiffEntry {
  const prevSig = claimEvidenceSignature(prev, prevRecordHashes);
  const nextSig = claimEvidenceSignature(next, nextRecordHashes);

  const scopeChanged = prev.claimScope !== next.claimScope;
  const trustChanged = prev.trustLevel !== next.trustLevel || prev.isHistoricalClaim !== next.isHistoricalClaim;
  const recIdsChanged = !arrayEqual(prevSig.recIds, nextSig.recIds);
  const fieldPathsChanged = !arrayEqual(prevSig.fieldPaths, nextSig.fieldPaths);
  const recordHashesChanged = !arrayEqual(prevSig.hashes, nextSig.hashes);
  const evidenceChanged = recIdsChanged || fieldPathsChanged || recordHashesChanged;
  const textChanged = normText(prev.text) !== normText(next.text);

  const details: string[] = [];
  if (scopeChanged) details.push(`Scope: ${prev.claimScope} → ${next.claimScope}`);
  if (trustChanged) details.push(`Trust: ${prev.trustLevel} → ${next.trustLevel}`);
  if (recIdsChanged) details.push(`Supporting records: [${prevSig.recIds.join(', ')}] → [${nextSig.recIds.join(', ')}]`);
  if (fieldPathsChanged) details.push(`Cited fields: [${prevSig.fieldPaths.join(', ')}] → [${nextSig.fieldPaths.join(', ')}]`);
  if (recordHashesChanged && !recIdsChanged) details.push('Underlying authoritative record content SHA-256 changed.');
  if (textChanged && !scopeChanged && !trustChanged && !evidenceChanged) {
    details.push('Wording changed while supporting evidence, hashes, trust level, and scope are identical.');
  }

  let kind: ClaimDiffKind = 'unchanged';
  let summary = 'Unchanged';
  if (scopeChanged) {
    kind = 'scope_changed';
    summary = `Scope changed (${prev.claimScope} → ${next.claimScope})`;
  } else if (evidenceChanged) {
    kind = 'evidence_changed';
    summary = 'Supporting evidence or underlying source record changed';
  } else if (trustChanged) {
    kind = 'trust_changed';
    summary = `Trust status changed (${prev.trustLevel} → ${next.trustLevel})`;
  } else if (textChanged) {
    kind = 'editorial_only';
    summary = 'Editorial wording change only (supporting evidence unchanged)';
  }

  return {
    kind,
    sectionKey,
    claimId: next.claimId,
    previousClaim: prev,
    proposedClaim: next,
    summary,
    details,
  };
}

export interface ComputeDossierDiffParams {
  baseVersion: DossierVersion | null;
  proposedSections: Readonly<Record<DossierSectionKey, SynthesizedDossierSection>>;
  sectionChangeKinds: Readonly<Record<DossierSectionKey, SectionChangeKind>>;
  nextRecordHashes: Readonly<Record<string, string>>;
  driftReport: SourceLifecycleDriftReport | null;
}

/**
 * Computes a complete, deterministic section-level and claim-level diff report.
 */
export function computeDossierDiff(params: ComputeDossierDiffParams): DossierDiffReport {
  const { baseVersion, proposedSections, sectionChangeKinds, nextRecordHashes, driftReport } = params;
  const prevRecordHashes = baseVersion?.reproducibility.sourceRecordContentHashes || {};

  const invalidatedRecordIds = new Set<string>();
  const invalidatedDocIds = new Set<string>();
  for (const ev of driftReport?.events || []) {
    if (ev.type === 'evidence_removed' || ev.type === 'record_superseded') {
      if (ev.recordId) invalidatedRecordIds.add(ev.recordId);
    }
    if (ev.type === 'source_document_deleted' || ev.type === 'source_document_unavailable') {
      if (ev.documentId) invalidatedDocIds.add(ev.documentId);
    }
  }

  const sections = {} as Record<DossierSectionKey, SectionDiffSummary>;
  const changedSectionKeys: DossierSectionKey[] = [];
  const unchangedSectionKeys: DossierSectionKey[] = [];

  let totalAddedClaims = 0;
  let totalRemovedClaims = 0;
  let totalEditorialOnlyClaims = 0;
  let totalSubstantiveChangedClaims = 0;
  let totalNewConflicts = 0;
  let totalResolvedConflicts = 0;
  let totalQuarantinedClaims = 0;

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const baseSec = baseVersion?.sections[secKey] || null;
    const nextSec = proposedSections[secKey];
    const changeKind = sectionChangeKinds[secKey] || (baseVersion ? 'unchanged' : 'initial_generation');

    const prevClaims = baseSec ? [...baseSec.acceptedClaims] : [];
    const nextClaims = nextSec ? [...nextSec.acceptedClaims] : [];

    // Deterministic greedy best-overlap matching between prevClaims and nextClaims
    const matchedPrevIdx = new Set<number>();
    const matchedNextIdx = new Set<number>();
    const pairs: Array<{ pIdx: number; nIdx: number; score: number }> = [];

    for (let p = 0; p < prevClaims.length; p++) {
      for (let n = 0; n < nextClaims.length; n++) {
        const score = overlapScore(prevClaims[p], nextClaims[n]);
        if (score > 0) pairs.push({ pIdx: p, nIdx: n, score });
      }
    }
    pairs.sort((a, b) => b.score - a.score || a.pIdx - b.pIdx || a.nIdx - b.nIdx);

    const claimDiffs: ClaimDiffEntry[] = [];
    for (const pair of pairs) {
      if (matchedPrevIdx.has(pair.pIdx) || matchedNextIdx.has(pair.nIdx)) continue;
      matchedPrevIdx.add(pair.pIdx);
      matchedNextIdx.add(pair.nIdx);
      claimDiffs.push(
        classifyClaimPair(
          secKey,
          prevClaims[pair.pIdx],
          nextClaims[pair.nIdx],
          prevRecordHashes,
          nextRecordHashes,
        ),
      );
    }

    // Unmatched previous claims -> removed or evidence_invalidated
    for (let p = 0; p < prevClaims.length; p++) {
      if (matchedPrevIdx.has(p)) continue;
      const prev = prevClaims[p];
      const wasInvalidated =
        prev.supportingRecordIds.some((id) => invalidatedRecordIds.has(id)) ||
        prev.citations.some((c) => Boolean(c.documentId && invalidatedDocIds.has(c.documentId)));
      claimDiffs.push({
        kind: wasInvalidated ? 'evidence_invalidated' : 'removed',
        sectionKey: secKey,
        claimId: prev.claimId,
        previousClaim: prev,
        summary: wasInvalidated
          ? 'Removed because supporting source document or record was deleted/superseded'
          : 'Claim removed from section',
        details: [`Previous trust: ${prev.trustLevel}`, `Records: ${prev.supportingRecordIds.join(', ') || 'none'}`],
      });
    }

    // Unmatched next claims -> added
    for (let n = 0; n < nextClaims.length; n++) {
      if (matchedNextIdx.has(n)) continue;
      const next = nextClaims[n];
      claimDiffs.push({
        kind: 'added',
        sectionKey: secKey,
        claimId: next.claimId,
        proposedClaim: next,
        summary: `New ${next.trustLevel} claim added`,
        details: [`Scope: ${next.claimScope}`, `Records: ${next.supportingRecordIds.join(', ') || 'none'}`],
      });
    }

    // Conflicts delta
    const prevConflictMap = new Map<string, DossierFactPackConflict>();
    for (const c of baseSec?.activeConflicts || []) prevConflictMap.set(c.conflictId, c);
    const nextConflictMap = new Map<string, DossierFactPackConflict>();
    for (const c of nextSec?.activeConflicts || []) nextConflictMap.set(c.conflictId, c);

    const newConflicts = Array.from(nextConflictMap.values()).filter((c) => !prevConflictMap.has(c.conflictId));
    const resolvedConflicts = Array.from(prevConflictMap.values()).filter((c) => !nextConflictMap.has(c.conflictId));

    // Historical transitions
    const historicalTransitions = claimDiffs
      .filter(
        (d) =>
          d.previousClaim &&
          d.proposedClaim &&
          !d.previousClaim.isHistoricalClaim &&
          d.proposedClaim.isHistoricalClaim,
      )
      .map((d) => `${d.claimId}: transitioned to historical`);

    // New knowledge gaps
    const prevGaps = new Set(baseSec?.missingSignals || []);
    const newKnowledgeGaps = (nextSec?.missingSignals || []).filter((g) => !prevGaps.has(g));

    const addedCount = claimDiffs.filter((d) => d.kind === 'added').length;
    const removedCount = claimDiffs.filter((d) => d.kind === 'removed' || d.kind === 'evidence_invalidated').length;
    const editorialOnlyCount = claimDiffs.filter((d) => d.kind === 'editorial_only').length;
    const evidenceChangedCount = claimDiffs.filter((d) => d.kind === 'evidence_changed').length;
    const trustChangedCount = claimDiffs.filter((d) => d.kind === 'trust_changed').length;
    const scopeChangedCount = claimDiffs.filter((d) => d.kind === 'scope_changed').length;
    const unchangedCount = claimDiffs.filter((d) => d.kind === 'unchanged').length;
    const quarantinedClaimsCount = nextSec?.quarantinedClaims.length || 0;

    sections[secKey] = {
      sectionKey: secKey,
      sectionTitle: nextSec?.sectionTitle || baseSec?.sectionTitle || secKey,
      changeKind,
      claimDiffs,
      addedCount,
      removedCount,
      editorialOnlyCount,
      evidenceChangedCount,
      trustChangedCount,
      scopeChangedCount,
      unchangedCount,
      newConflicts,
      resolvedConflicts,
      historicalTransitions,
      newKnowledgeGaps,
      quarantinedClaimsCount,
    };

    const hasSectionDelta =
      changeKind !== 'unchanged' ||
      addedCount > 0 ||
      removedCount > 0 ||
      editorialOnlyCount > 0 ||
      evidenceChangedCount > 0 ||
      trustChangedCount > 0 ||
      scopeChangedCount > 0 ||
      newConflicts.length > 0 ||
      resolvedConflicts.length > 0;

    if (hasSectionDelta) changedSectionKeys.push(secKey);
    else unchangedSectionKeys.push(secKey);

    totalAddedClaims += addedCount;
    totalRemovedClaims += removedCount;
    totalEditorialOnlyClaims += editorialOnlyCount;
    totalSubstantiveChangedClaims += evidenceChangedCount + trustChangedCount + scopeChangedCount;
    totalNewConflicts += newConflicts.length;
    totalResolvedConflicts += resolvedConflicts.length;
    totalQuarantinedClaims += quarantinedClaimsCount;
  }

  return {
    baseVersionId: baseVersion ? baseVersion.dossierVersionId : null,
    sections,
    changedSectionKeys,
    unchangedSectionKeys,
    totalAddedClaims,
    totalRemovedClaims,
    totalEditorialOnlyClaims,
    totalSubstantiveChangedClaims,
    totalNewConflicts,
    totalResolvedConflicts,
    totalQuarantinedClaims,
  };
}
