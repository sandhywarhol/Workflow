/**
 * Phase D3.3a — Dossier Reproducibility Metadata & Immutable Snapshot Helpers
 *
 * For D3.3a deterministic offline generation:
 * - `modelId`: `'deterministic-offline-d3.3a'`
 * - `promptVersion`: `'not_applicable'`
 * - Zero fabricated Gemini execution metadata.
 */
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import {
  DETERMINISTIC_DOSSIER_MODEL_ID,
  DETERMINISTIC_DOSSIER_PROMPT_VERSION,
  DOSSIER_VALIDATOR_RULE_VERSION,
  type CompanyDossierFactPackRoot,
  type DossierReproducibilityMetadata,
  type DossierSectionKey,
  type SectionValidationResult,
} from './types';

export function buildDossierReproducibilityMetadata(params: {
  factPackRoot: CompanyDossierFactPackRoot;
  validationResults: Record<DossierSectionKey, SectionValidationResult>;
  modelId?: string;
  promptVersion?: string;
  generatedAt?: string;
}): DossierReproducibilityMetadata {
  const { factPackRoot, validationResults } = params;

  const sourceRecordContentHashes: Record<string, string> = {};
  const sectionConflictIds = {} as Record<DossierSectionKey, string[]>;

  let totalClaimsEvaluated = 0;
  let structuralPassed = 0;
  let structuralRejected = 0;
  let supportFlaggedForReview = 0;
  let quarantinedClaimsCount = 0;

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const sec = factPackRoot.sections[secKey];
    for (const rec of sec.records) {
      sourceRecordContentHashes[rec.recordId] = rec.contentHash;
    }
    sectionConflictIds[secKey] = sec.activeConflicts.map((c) => c.conflictId).sort();

    const vr = validationResults[secKey];
    if (vr) {
      totalClaimsEvaluated += vr.summary.totalClaimsEvaluated;
      structuralPassed += vr.summary.structuralPassed;
      structuralRejected += vr.summary.structuralRejected;
      supportFlaggedForReview += vr.summary.supportFlaggedForReview;
      quarantinedClaimsCount += vr.summary.quarantinedClaimsCount;
    }
  }

  return {
    factPackSchemaVersion: factPackRoot.factPackSchemaVersion,
    factPackRuleVersion: factPackRoot.factPackRuleVersion,
    validatorRuleVersion: DOSSIER_VALIDATOR_RULE_VERSION,
    sectionInputHashes: { ...factPackRoot.sectionInputHashes },
    sourceRecordIds: [...factPackRoot.sourceRecordIds],
    sourceDocumentIds: [...factPackRoot.sourceDocumentIds],
    sourceRecordContentHashes,
    sectionConflictIds,
    promptVersion: params.promptVersion ?? DETERMINISTIC_DOSSIER_PROMPT_VERSION,
    modelId: params.modelId ?? DETERMINISTIC_DOSSIER_MODEL_ID,
    generatedAt: params.generatedAt ?? factPackRoot.generatedAt,
    validationResult: {
      totalClaimsEvaluated,
      structuralPassed,
      structuralRejected,
      supportFlaggedForReview,
      quarantinedClaimsCount,
    },
  };
}

/** Recursively freezes a dossier snapshot so historical versions remain strictly immutable in memory. */
export function deepFreezeSnapshot<T>(obj: T): Readonly<T> {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj as Record<string, unknown>)) {
    if (val && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreezeSnapshot(val);
    }
  }
  return obj;
}
