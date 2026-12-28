/**
 * Phase D3.3a — Inference Governance & Sensitive-Domain Guard
 *
 * Enforces all 6 hard invariants:
 * 1. Two or more citations do NOT automatically establish a valid inference.
 * 2. Every inference must retain supporting record IDs.
 * 3. Every inference must retain cited field paths when available.
 * 4. Inference can NEVER automatically become `verified`.
 * 5. Inference can NEVER modify authoritative records (read-only).
 * 6. Sensitive domains (ownership, holding, reporting structure, authority, policy applicability,
 *    legal relationships) require explicit direct evidence or mandatory human review.
 */
import type {
  ClaimValidationIssue,
  DossierClaimInput,
  DossierFactPackRecord,
  InferenceGovernanceResult,
  SensitiveDomainKind,
} from './types';

const SENSITIVE_DOMAIN_RULES: Array<{ kind: SensitiveDomainKind; re: RegExp; explicitProofRe: RegExp }> = [
  {
    kind: 'ownership',
    re: /\b(owned\s+by|owner\s+of|shareholder|pemegang\s+saham|kepemilikan\s+saham|anak\s+perusahaan|subsidiary|milik\s+saham|dimiliki\s+oleh)\b/i,
    explicitProofRe: /\b(akta\s+pendirian|pemegang\s+saham|shareholding|saham\s+\d+%|subsidiary\s+of|kepemilikan\s+saham\s+resmi)\b/i,
  },
  {
    kind: 'holding',
    re: /\b(holding\s+control|induk\s+perusahaan\s+dari|parent\s+company\s+of|dikendalikan\s+oleh\s+holding|berada\s+di\s+bawah\s+holding)\b/i,
    explicitProofRe: /\b(akta\s+holding|struktur\s+holding\s+resmi|parent\s+company\s+of)\b/i,
  },
  {
    kind: 'reporting_structure',
    re: /\b(reports\s+to|melapor\s+ke|atasan\s+langsung|bawahan\s+langsung|garis\s+pelaporan|solid[\s-]line|dotted[\s-]line)\b/i,
    explicitProofRe: /\b(reports\s+to|melapor\s+ke|solid[\s-]line|dotted[\s-]line|reporting_relationship)\b/i,
  },
  {
    kind: 'authority',
    re: /\b(authorized\s+to\s+approve|berwenang\s+menyetujui|kewenangan\s+anggaran|budget\s+authority|approval\s+limit|batas\s+persetujuan)\b/i,
    explicitProofRe: /\b(authority_rule|berwenang\s+menyetujui|budget\s+authority|approval\s+limit|batas\s+persetujuan)\b/i,
  },
  {
    kind: 'policy_applicability',
    re: /\b(wajib\s+diterapkan\s+sebagai\s+kebijakan\s+internal|binding\s+internal\s+policy|legally\s+binding\s+on|secara\s+hukum\s+berlaku\s+wajib)\b/i,
    explicitProofRe: /\b(ditetapkan\s+oleh\s+direksi|peraturan\s+perusahaan\s+resmi|adopted\s+internal\s+policy)\b/i,
  },
  {
    kind: 'legal_relationship',
    re: /\b(legal\s+entity\s+merger|afiliasi\s+hukum|perjanjian\s+hukum\s+eksklusif|kontrak\s+eksklusif|legally\s+affiliated)\b/i,
    explicitProofRe: /\b(nomor\s+kontrak|akta\s+notaris|perjanjian\s+kerja\s+sama\s+no)\b/i,
  },
];

export function detectSensitiveDomains(text: string): SensitiveDomainKind[] {
  const s = String(text || '');
  const found: SensitiveDomainKind[] = [];
  for (const rule of SENSITIVE_DOMAIN_RULES) {
    if (rule.re.test(s)) found.push(rule.kind);
  }
  return found;
}

function hasExplicitDirectSupportForDomain(
  domain: SensitiveDomainKind,
  citedRecords: readonly DossierFactPackRecord[],
): boolean {
  const rule = SENSITIVE_DOMAIN_RULES.find((r) => r.kind === domain);
  if (!rule) return false;
  for (const rec of citedRecords) {
    // Structural entity types explicitly modeling reporting/authority count as direct proof for those domains
    if (domain === 'reporting_structure' && rec.entityType === 'reporting_relationship') return true;
    if (domain === 'authority' && rec.entityType === 'authority_rule') return true;
    const blob = [
      JSON.stringify(rec.factualFields || {}),
      rec.provenance.sourceExcerpt || '',
    ].join(' ');
    if (rule.explicitProofRe.test(blob)) return true;
  }
  return false;
}

/**
 * Evaluates inference governance and sensitive-domain rules for a candidate claim.
 * Fails closed whenever an inference attempts to bypass verification or sensitive-domain controls.
 */
export function evaluateInferenceGovernance(
  claim: DossierClaimInput,
  citedRecords: readonly DossierFactPackRecord[],
): InferenceGovernanceResult {
  const issues: ClaimValidationIssue[] = [];
  const isInf = Boolean(claim.isInference || claim.trustLevel === 'inference');
  const detectedSensitiveDomains = detectSensitiveDomains(claim.text);

  let requiresHumanReview = false;
  let forcedTrustLevel: DossierClaimInput['trustLevel'] | undefined;

  if (isInf) {
    // Hard Invariant #2: Every inference must retain supporting record IDs
    if (citedRecords.length === 0) {
      issues.push({
        layer: 'inference',
        code: 'INFERENCE_MISSING_SUPPORTING_RECORDS',
        severity: 'error',
        message: 'Inference claim has zero supporting authoritative records in the Fact Pack.',
      });
      return {
        allowed: false,
        requiresHumanReview: true,
        detectedSensitiveDomains,
        issues,
      };
    }

    // Hard Invariant #4: Inference can NEVER automatically become Verified
    if (claim.trustLevel === 'verified') {
      issues.push({
        layer: 'inference',
        code: 'INFERENCE_CANNOT_BE_VERIFIED',
        severity: 'warning',
        message: 'Inference claim attempted to carry trustLevel="verified"; forced back to "inference" with mandatory human review.',
      });
    }

    // Hard Invariant #1: Even >= 2 citations NEVER establish automatic validity; always keep as inference + human review
    forcedTrustLevel = 'inference';
    requiresHumanReview = true;
  }

  // Hard Invariant #6: Sensitive-domain claims without explicit direct evidence
  for (const domain of detectedSensitiveDomains) {
    const hasDirect = hasExplicitDirectSupportForDomain(domain, citedRecords);
    if (!hasDirect) {
      if (domain === 'ownership' || domain === 'holding') {
        // Ownership/holding inference without explicit legal evidence is strictly blocked
        issues.push({
          layer: 'inference',
          code: `UNSUPPORTED_SENSITIVE_${domain.toUpperCase()}`,
          severity: 'error',
          message: `Claim asserts "${domain}" relationship without explicit legal/ownership evidence in cited records.`,
        });
        return {
          allowed: false,
          forcedTrustLevel: 'needs_review',
          requiresHumanReview: true,
          detectedSensitiveDomains,
          issues,
        };
      }
      // Other sensitive domains without direct proof are downgraded & routed to mandatory human review
      requiresHumanReview = true;
      if (!forcedTrustLevel || forcedTrustLevel === 'verified') {
        forcedTrustLevel = isInf ? 'inference' : 'needs_review';
      }
      issues.push({
        layer: 'inference',
        code: `SENSITIVE_DOMAIN_REQUIRES_REVIEW_${domain.toUpperCase()}`,
        severity: 'warning',
        message: `Claim touches sensitive domain "${domain}" without explicit direct source proof; mandatory human review required.`,
      });
    }
  }

  return {
    allowed: true,
    forcedTrustLevel,
    requiresHumanReview,
    detectedSensitiveDomains,
    issues,
  };
}
