/**
 * Phase D3.3a — Two-Layer Dossier Claim Validator
 *
 * Layer A (Structural Validation — 100% Deterministic):
 * - Record existence in supplied Fact Pack
 * - Document existence & no fabricated documentId / fake provenance on manual records
 * - Nested field path validation (`resolveFieldPathValue`)
 * - Claim-level entity scope policy (`isClaimScopeAllowedInSection` + record scope consistency)
 * - Verification status floor (`needs_review` can NEVER become `verified`)
 * - Temporal validity (`historical` records cannot be emitted as `current` claims)
 *
 * Layer B (Claim Support Safety Filter — Honest Boundaries):
 * - Evidence specificity check
 * - Unsupported numeric literals check (numbers in claim must appear in cited evidence)
 * - Substantive lexical overlap check (zero overlap -> quarantined as unsupported)
 * - Inference governance & sensitive-domain gate (`evaluateInferenceGovernance`)
 * - Explicitly does NOT claim full semantic entailment (NLI); uncertain/sensitive claims route to human review.
 */
import { evaluateInferenceGovernance } from './dossierInferenceGovernance';
import {
  isClaimScopeAllowedInSection,
  resolveFieldPathValue,
} from './dossierScopePolicy';
import {
  DOSSIER_VALIDATOR_RULE_VERSION,
  type ClaimValidationIssue,
  type DossierClaimCitation,
  type DossierClaimInput,
  type DossierFactPackRecord,
  type DossierSectionFactPack,
  type DossierTrustLevel,
  type GeneratedDossierSectionOutput,
  type QuarantinedDossierClaim,
  type SectionValidationResult,
  type ValidatedDossierClaim,
} from './types';

const GROUNDING_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'were', 'been', 'will', 'they', 'their', 'about', 'which',
  'yang', 'dengan', 'untuk', 'dari', 'pada', 'adalah', 'merupakan', 'oleh', 'dalam', 'sebagai',
  'tidak', 'belum', 'telah', 'atau', 'serta', 'secara', 'dapat', 'akan', 'juga', 'lain', 'para',
]);

function extractNumbers(text: string): string[] {
  const matches = String(text || '').match(/\b\d+(?:[.,]\d+)?\b/g) || [];
  return Array.from(new Set(matches.map((m) => m.replace(/[.,]/g, ''))));
}

function extractSubstantiveTerms(text: string): Set<string> {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !GROUNDING_STOPWORDS.has(t));
  return new Set(tokens);
}

function buildEvidenceTextBlob(records: readonly DossierFactPackRecord[]): string {
  return records
    .map((r) =>
      [
        r.subjectCompanyName,
        r.entityType,
        JSON.stringify(r.factualFields || {}),
        r.provenance.sourceLocation || '',
        r.provenance.sourceExcerpt || '',
        r.temporal.effectiveDate || '',
        r.temporal.validFrom || '',
        r.temporal.validTo || '',
        ...(r.relatedEntities || []),
      ].join(' '),
    )
    .join(' ');
}

/**
 * Validates candidate claims for a single dossier section against its authoritative `DossierSectionFactPack`.
 * Pure & read-only.
 */
export function validateDossierSectionOutput(
  sectionFactPack: DossierSectionFactPack,
  generatedOutput: GeneratedDossierSectionOutput,
): SectionValidationResult {
  const recordById = new Map<string, DossierFactPackRecord>();
  for (const r of sectionFactPack.records) recordById.set(r.recordId, r);

  const conflictById = new Map(sectionFactPack.activeConflicts.map((c) => [c.conflictId, c]));

  const acceptedClaims: ValidatedDossierClaim[] = [];
  const quarantinedClaims: QuarantinedDossierClaim[] = [];

  let structuralPassed = 0;
  let structuralRejected = 0;
  let supportFlaggedForReview = 0;

  for (const claim of generatedOutput.claims || []) {
    const structuralErrors: ClaimValidationIssue[] = [];
    const warnings: ClaimValidationIssue[] = [];

    // 1. Required claim structure
    if (!claim.claimId || !claim.text || !claim.text.trim()) {
      structuralErrors.push({
        layer: 'structural',
        code: 'INVALID_CLAIM_STRUCTURE',
        severity: 'error',
        message: 'Claim must include non-empty claimId and text.',
      });
    }

    // 2. Claim-level entity scope policy
    if (!isClaimScopeAllowedInSection(sectionFactPack.sectionKey, claim.claimScope)) {
      structuralErrors.push({
        layer: 'scope',
        code: 'CLAIM_SCOPE_FORBIDDEN_IN_SECTION',
        severity: 'error',
        message: `Claim scope "${claim.claimScope}" is not permitted in section "${sectionFactPack.sectionKey}".`,
      });
    }

    // Allow deterministic Unknown signal claims with 0 citations ONLY when trustLevel === 'unknown'
    const isUnknownSignal = claim.trustLevel === 'unknown' && (claim.citations || []).length === 0;
    const citedRecords: DossierFactPackRecord[] = [];
    const normalizedCitations: DossierClaimCitation[] = [];
    const allCitedFieldPaths: string[] = [];

    if (!isUnknownSignal) {
      if (!Array.isArray(claim.citations) || claim.citations.length === 0) {
        structuralErrors.push({
          layer: 'structural',
          code: 'MISSING_CITATIONS',
          severity: 'error',
          message: 'Non-unknown claim must cite at least one authoritative record from the Fact Pack.',
        });
      } else {
        for (const cit of claim.citations) {
          const rec = recordById.get(cit.recordId);
          const conf = conflictById.get(cit.recordId);

          if (!rec && !conf) {
            structuralErrors.push({
              layer: 'structural',
              code: 'RECORD_NOT_IN_FACT_PACK',
              severity: 'error',
              message: `Cited recordId "${cit.recordId}" does not exist in section Fact Pack "${sectionFactPack.sectionKey}".`,
            });
            continue;
          }

          if (rec) {
            // Check documentId fidelity (no fabricated document IDs or fake provenance on manual entries)
            if (cit.documentId) {
              if (!rec.provenance.documentId) {
                structuralErrors.push({
                  layer: 'structural',
                  code: 'FAKE_PROVENANCE_ON_MANUAL_RECORD',
                  severity: 'error',
                  message: `Record "${rec.recordId}" has no source documentId; fabricated citation documentId "${cit.documentId}" rejected.`,
                });
                continue;
              }
              if (cit.documentId !== rec.provenance.documentId) {
                structuralErrors.push({
                  layer: 'structural',
                  code: 'INVALID_DOCUMENT_REFERENCE',
                  severity: 'error',
                  message: `Cited documentId "${cit.documentId}" does not match record "${rec.recordId}" documentId "${rec.provenance.documentId}".`,
                });
                continue;
              }
            }

            // Check scope consistency between claim and cited record
            if (rec.claimScope !== claim.claimScope) {
              structuralErrors.push({
                layer: 'scope',
                code: 'CLAIM_RECORD_SCOPE_MISMATCH',
                severity: 'error',
                message: `Claim scope "${claim.claimScope}" conflicts with cited record "${rec.recordId}" scope "${rec.claimScope}".`,
              });
              continue;
            }

            // Check nested field paths if cited
            const validPaths: string[] = [];
            for (const fp of cit.citedFieldPaths || []) {
              const resolved = resolveFieldPathValue(rec.factualFields, fp);
              if (!resolved.exists) {
                structuralErrors.push({
                  layer: 'structural',
                  code: 'INVALID_FIELD_PATH',
                  severity: 'error',
                  message: `Cited fieldPath "${fp}" does not exist on record "${rec.recordId}".`,
                });
              } else {
                validPaths.push(fp);
                allCitedFieldPaths.push(fp);
              }
            }

            // Temporal validity: historical record cannot be emitted as current claim
            if (rec.temporal.isHistorical && !claim.isHistoricalClaim && claim.trustLevel !== 'historical' && sectionFactPack.sectionKey !== 'historical_development') {
              structuralErrors.push({
                layer: 'structural',
                code: 'HISTORICAL_PRESENTED_AS_CURRENT',
                severity: 'error',
                message: `Historical record "${rec.recordId}" cannot be presented as a current claim.`,
              });
              continue;
            }

            citedRecords.push(rec);
            normalizedCitations.push({
              recordId: rec.recordId,
              documentId: rec.provenance.documentId,
              documentName: rec.provenance.documentName,
              sourceLocation: rec.provenance.sourceLocation,
              sourceExcerpt: rec.provenance.sourceExcerpt,
              citedFieldPaths: validPaths.length ? validPaths : undefined,
              verificationStatus: rec.verificationStatus,
            });
          } else if (conf) {
            normalizedCitations.push({
              recordId: conf.conflictId,
              documentId: conf.sourceDocumentIds[0],
              sourceLocation: `Conflict: ${conf.conflictType}`,
              sourceExcerpt: conf.description.slice(0, 200),
              verificationStatus: 'needs_review',
            });
          }
        }
      }
    }

    // Layer A hard reject
    if (structuralErrors.length > 0) {
      structuralRejected += 1;
      quarantinedClaims.push({
        claimId: claim.claimId || 'unnamed-claim',
        originalClaim: claim,
        reasons: structuralErrors,
      });
      continue;
    }

    structuralPassed += 1;

    // --- LAYER B: CLAIM SUPPORT SAFETY FILTER & INFERENCE GOVERNANCE ---
    let finalTrust: DossierTrustLevel = claim.trustLevel;
    let requiresHumanReview = false;
    const supportErrors: ClaimValidationIssue[] = [];

    if (!isUnknownSignal && citedRecords.length > 0) {
      // 1. Verification floor: any unverified record prevents trustLevel="verified"
      const allVerified = citedRecords.every((r) => r.verificationStatus === 'verified');
      const anyHistorical = citedRecords.some((r) => r.temporal.isHistorical);
      const anyConflicting = citedRecords.some(
        (r) => r.factualFields.informationClass === 'conflicting_information',
      );

      if (anyConflicting) {
        finalTrust = 'conflicting';
        requiresHumanReview = true;
      } else if (anyHistorical && finalTrust !== 'inference') {
        finalTrust = 'historical';
      } else if (!allVerified && finalTrust === 'verified') {
        finalTrust = 'needs_review';
        requiresHumanReview = true;
        warnings.push({
          layer: 'structural',
          code: 'VERIFICATION_FLOOR_ENFORCED',
          severity: 'warning',
          message: 'Claim downgraded from "verified" to "needs_review" because at least one supporting record is unverified.',
        });
      }

      // 2. Evidence specificity & factual grounding check
      const evidenceBlob = buildEvidenceTextBlob(citedRecords);
      const evidenceNumbers = new Set(extractNumbers(evidenceBlob));
      const claimNumbers = extractNumbers(claim.text);
      const unsupportedNumbers = claimNumbers.filter((n) => !evidenceNumbers.has(n));

      if (unsupportedNumbers.length > 0) {
        supportErrors.push({
          layer: 'support',
          code: 'UNSUPPORTED_NUMBERS_IN_CLAIM',
          severity: 'error',
          message: `Claim introduces numeric value(s) [${unsupportedNumbers.join(', ')}] not found in cited evidence.`,
        });
      }

      const claimTerms = extractSubstantiveTerms(claim.text);
      const evidenceTerms = extractSubstantiveTerms(evidenceBlob);
      let overlap = 0;
      for (const t of claimTerms) {
        if (evidenceTerms.has(t)) overlap += 1;
      }
      if (claimTerms.size >= 3 && overlap === 0) {
        supportErrors.push({
          layer: 'support',
          code: 'UNSUPPORTED_CLAIM_NO_EVIDENCE_OVERLAP',
          severity: 'error',
          message: 'Claim shares zero substantive terms with cited records; quarantined as unsupported.',
        });
      } else if (claimTerms.size >= 4 && overlap / claimTerms.size < 0.2) {
        requiresHumanReview = true;
        if (finalTrust === 'verified') finalTrust = 'needs_review';
        warnings.push({
          layer: 'support',
          code: 'LOW_EVIDENCE_GROUNDING_OVERLAP',
          severity: 'warning',
          message: 'Low lexical grounding overlap between claim and cited evidence; flagged for human review.',
        });
      }

      // 3. Inference governance & sensitive-domain gate
      const infGov = evaluateInferenceGovernance(claim, citedRecords);
      warnings.push(...infGov.issues.filter((i) => i.severity === 'warning'));
      if (!infGov.allowed) {
        supportErrors.push(...infGov.issues.filter((i) => i.severity === 'error'));
      } else {
        if (infGov.forcedTrustLevel) finalTrust = infGov.forcedTrustLevel;
        if (infGov.requiresHumanReview) requiresHumanReview = true;
      }
    }

    if (supportErrors.length > 0) {
      quarantinedClaims.push({
        claimId: claim.claimId,
        originalClaim: claim,
        reasons: [...supportErrors, ...warnings],
      });
      continue;
    }

    if (requiresHumanReview || warnings.length > 0) {
      supportFlaggedForReview += 1;
    }

    const subjectCompanyName =
      claim.subjectCompanyName ||
      citedRecords[0]?.subjectCompanyName ||
      sectionFactPack.primaryCompanyName;

    acceptedClaims.push({
      claimId: claim.claimId,
      text: claim.text.trim(),
      claimScope: claim.claimScope,
      trustLevel: finalTrust,
      subjectCompanyName,
      isInference: Boolean(claim.isInference || finalTrust === 'inference'),
      isHistoricalClaim: Boolean(claim.isHistoricalClaim || finalTrust === 'historical'),
      requiresHumanReview,
      citations: normalizedCitations,
      supportingRecordIds: citedRecords.map((r) => r.recordId),
      citedFieldPaths: Array.from(new Set(allCitedFieldPaths)),
      validationIssues: warnings,
    });
  }

  return {
    sectionKey: sectionFactPack.sectionKey,
    validatorRuleVersion: DOSSIER_VALIDATOR_RULE_VERSION,
    acceptedClaims,
    quarantinedClaims,
    summary: {
      totalClaimsEvaluated: (generatedOutput.claims || []).length,
      structuralPassed,
      structuralRejected,
      supportFlaggedForReview,
      quarantinedClaimsCount: quarantinedClaims.length,
    },
  };
}
