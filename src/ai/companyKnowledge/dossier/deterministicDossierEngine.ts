/**
 * Phase D3.3a — Deterministic Company Dossier Draft Engine (Offline, Zero LLM)
 *
 * Produces a structured, evidence-backed, immutable `DeterministicCompanyDossierDraft`
 * directly from Canonical Fact Packs without calling Gemini:
 * - Zero invented editorial narrative.
 * - Zero persistence (strictly read-only; never activates a dossier).
 * - Runs all candidate claims through `validateDossierSectionOutput()` (Layer A + Layer B).
 */
import type { CompanyKnowledgeState } from '../types';
import { buildCompanyDossierFactPacks, type BuildFactPackOptions } from './canonicalFactPack';
import { validateDossierSectionOutput } from './dossierClaimValidator';
import { buildDossierReproducibilityMetadata, deepFreezeSnapshot } from './dossierReproducibility';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import type {
  DeterministicCompanyDossierDraft,
  DeterministicDossierSection,
  DossierClaimInput,
  DossierFactPackRecord,
  DossierSectionKey,
  DossierTrustLevel,
  SectionValidationResult,
} from './types';

function summarizeRecordFactually(rec: DossierFactPackRecord): string {
  const f = rec.factualFields;
  const title =
    (typeof f.title === 'string' && f.title) ||
    (typeof f.name === 'string' && f.name) ||
    (typeof f.metric === 'string' && f.metric) ||
    rec.entityType;
  const body =
    (typeof f.summary === 'string' && f.summary) ||
    (typeof f.businessModel === 'string' && f.businessModel) ||
    (typeof f.description === 'string' && f.description) ||
    (typeof f.purpose === 'string' && f.purpose) ||
    (typeof f.scope === 'string' && f.scope) ||
    '';
  const suffix = body && body !== title ? `: ${body}` : '';
  return `[${rec.subjectCompanyName}] ${title}${suffix}`;
}

function initialTrustForRecord(rec: DossierFactPackRecord): DossierTrustLevel {
  if (rec.factualFields.informationClass === 'conflicting_information') return 'conflicting';
  if (rec.temporal.isHistorical) return 'historical';
  if (rec.verificationStatus === 'verified') return 'verified';
  return 'needs_review';
}

export interface BuildDeterministicDossierOptions extends BuildFactPackOptions {
  version?: number;
}

/**
 * Builds an immutable, read-only deterministic Company Dossier draft across all 13 sections.
 * Does NOT call Gemini and does NOT persist to IndexedDB.
 */
export async function buildDeterministicCompanyDossier(
  state: CompanyKnowledgeState,
  companyId: string,
  opts: BuildDeterministicDossierOptions = {},
): Promise<Readonly<DeterministicCompanyDossierDraft>> {
  const factPackRoot = await buildCompanyDossierFactPacks(state, companyId, opts);
  const sections = {} as Record<DossierSectionKey, DeterministicDossierSection>;
  const validationResults = {} as Record<DossierSectionKey, SectionValidationResult>;

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const secPack = factPackRoot.sections[secKey];
    const candidateClaims: DossierClaimInput[] = [];

    if (secPack.isEmpty) {
      candidateClaims.push({
        claimId: `${secKey}:unknown-0`,
        text: secPack.missingSignals[0] || 'Information not yet documented.',
        claimScope: secPack.allowedClaimScopes[0],
        trustLevel: 'unknown',
        subjectCompanyName: factPackRoot.primaryCompanyName,
        citations: [],
      });
    } else {
      for (const rec of secPack.records) {
        const trust = initialTrustForRecord(rec);
        candidateClaims.push({
          claimId: `${secKey}:rec:${rec.recordId}`,
          text: summarizeRecordFactually(rec),
          claimScope: rec.claimScope,
          trustLevel: trust,
          subjectCompanyName: rec.subjectCompanyName,
          isHistoricalClaim: rec.temporal.isHistorical,
          citations: [
            {
              recordId: rec.recordId,
              documentId: rec.provenance.documentId,
              documentName: rec.provenance.documentName,
              sourceLocation: rec.provenance.sourceLocation,
              sourceExcerpt: rec.provenance.sourceExcerpt,
              citedFieldPaths: rec.fieldProvenance.length
                ? rec.fieldProvenance.map((fp) => fp.fieldPath)
                : undefined,
              verificationStatus: rec.verificationStatus,
            },
          ],
        });
      }

      if (secKey === 'knowledge_gaps') {
        for (const conf of secPack.activeConflicts) {
          const confScope =
            conf.conflictScope === 'cross_company_relationship'
              ? 'cross_company_relationship'
              : conf.conflictScope === 'external_context'
                ? 'external_related'
                : 'internal_primary';
          candidateClaims.push({
            claimId: `${secKey}:conf:${conf.conflictId}`,
            text: `[Conflict · ${conf.conflictScope}] ${conf.title}: ${conf.description}`,
            claimScope: confScope,
            trustLevel: 'conflicting',
            subjectCompanyName: factPackRoot.primaryCompanyName,
            citations: [
              {
                recordId: conf.conflictId,
                documentId: conf.sourceDocumentIds[0],
                sourceLocation: `Conflict: ${conf.conflictType}`,
                sourceExcerpt: conf.description.slice(0, 200),
                verificationStatus: 'needs_review',
              },
            ],
          });
        }
      }
    }

    const validation = validateDossierSectionOutput(secPack, {
      sectionKey: secKey,
      claims: candidateClaims,
    });
    validationResults[secKey] = validation;

    sections[secKey] = {
      sectionKey: secKey,
      sectionTitle: secPack.sectionTitle,
      sectionInputHash: secPack.sectionInputHash,
      allowedClaimScopes: [...secPack.allowedClaimScopes],
      claims: validation.acceptedClaims,
      activeConflicts: secPack.activeConflicts,
      missingSignals: secPack.missingSignals,
      isEmpty: secPack.isEmpty,
    };
  }

  const reproducibility = buildDossierReproducibilityMetadata({
    factPackRoot,
    validationResults,
    generatedAt: opts.now ?? factPackRoot.generatedAt,
  });

  const draft: DeterministicCompanyDossierDraft = {
    dossierId: `dossier-draft:${companyId}:v${opts.version ?? 1}`,
    companyId,
    primaryCompanyName: factPackRoot.primaryCompanyName,
    version: opts.version ?? 1,
    status: 'draft_read_only',
    sections,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    reproducibility,
  };

  return deepFreezeSnapshot(draft);
}
