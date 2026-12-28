/**
 * Phase D3.3c — Incremental Change Detection & Revision Proposal Engine
 *
 * Reuses D3.3a (`buildCompanyDossierFactPacks`, `detectSourceLifecycleDrift`, `buildDeterministicCompanyDossier`)
 * and D3.3b.1 (`synthesizeCompanyDossierPreview`) to build governed `DossierRevisionProposal` records:
 * - Compares current canonical `sectionInputHashes` against the active approved `DossierVersion`.
 * - Carries forward UNCHANGED sections directly (0 Gemini API calls wasted).
 * - Regenerates ONLY changed / newly populated / conflicting / evidence-removed sections.
 * - Falls back cleanly to deterministic offline synthesis when Gemini is unavailable.
 * - NEVER mutates or overwrites the active approved dossier version.
 */
import type { AiSettings } from '../../../types';
import { reasonWithGemini } from '../../services/geminiReasoningService';
import { normalizeSubjectCompanyKey } from '../storage';
import type { CompanyKnowledgeState } from '../types';
import { buildCompanyDossierFactPacks, type BuildFactPackOptions } from './canonicalFactPack';
import { buildDeterministicCompanyDossier } from './deterministicDossierEngine';
import { computeDossierDiff } from './dossierDiffEngine';
import { canonicalJsonStringify, computeSha256Hex, type Sha256DigestOptions } from './dossierHash';
import { buildDossierReproducibilityMetadata } from './dossierReproducibility';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import {
  loadCompanyDossierStore,
  updateCompanyDossierStoreAtomic,
  type DossierStorageOptions,
} from './dossierStorage';
import type {
  CompanyDossier,
  DossierOperationResult,
  DossierRevisionProposal,
  DossierVersion,
  ProposedSectionChange,
  SectionChangeKind,
} from './dossierStoreTypes';
import {
  synthesizeCompanyDossierPreview,
  type DossierOverallGenerationMode,
  type DossierSectionGeminiCaller,
  type SynthesizedDossierSection,
} from './geminiDossierSynthesizer';
import { detectSourceLifecycleDrift } from './sourceLifecycleDrift';
import {
  DETERMINISTIC_DOSSIER_MODEL_ID,
  DETERMINISTIC_DOSSIER_PROMPT_VERSION,
  DOSSIER_FACT_PACK_RULE_VERSION,
  DOSSIER_VALIDATOR_RULE_VERSION,
  Sha256UnavailableError,
  type DeterministicCompanyDossierDraft,
  type DossierSectionKey,
  type SectionValidationResult,
  type SourceLifecycleDriftReport,
} from './types';

/** Adapts an immutable `DossierVersion` to `DeterministicCompanyDossierDraft` for read-only D3.3a drift detection. */
export function dossierVersionToDriftDraft(version: DossierVersion): DeterministicCompanyDossierDraft {
  const sections = {} as DeterministicCompanyDossierDraft['sections'];
  for (const key of DOSSIER_SECTION_ORDER) {
    const s = version.sections[key];
    sections[key] = {
      sectionKey: key,
      sectionTitle: s.sectionTitle,
      sectionInputHash: s.sectionInputHash,
      allowedClaimScopes: [...s.allowedClaimScopes],
      claims: [...s.acceptedClaims],
      activeConflicts: [...s.activeConflicts],
      missingSignals: [...s.missingSignals],
      isEmpty: s.isEmpty,
    };
  }
  return {
    dossierId: version.dossierId,
    companyId: version.companyId,
    primaryCompanyName: version.primaryCompanyName,
    version: version.versionNumber,
    status: 'draft_read_only',
    sections,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    reproducibility: version.reproducibility,
  };
}

export interface ActiveDossierDriftSummary {
  readonly companyId: string;
  readonly activeVersionId: string | null;
  readonly activeVersionNumber: number;
  readonly hasChanges: boolean;
  readonly changedSections: readonly DossierSectionKey[];
  readonly unchangedSections: readonly DossierSectionKey[];
  readonly driftReport: SourceLifecycleDriftReport | null;
}

/**
 * Read-only check comparing current `CompanyKnowledgeState` against the company's active approved dossier version.
 */
export async function detectActiveDossierDrift(
  ckState: CompanyKnowledgeState,
  companyId: string,
  opts: BuildFactPackOptions & DossierStorageOptions = {},
): Promise<DossierOperationResult<ActiveDossierDriftSummary>> {
  const cid = String(companyId || '').trim();
  if (!cid) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId is required.' } };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid];
  const activeVersion =
    dossier?.activeVersionId ? loaded.data.state.versionsById[dossier.activeVersionId] || null : null;

  try {
    const currentPack = await buildCompanyDossierFactPacks(ckState, cid, {
      ...opts,
      primaryCompanyName: opts.primaryCompanyName || activeVersion?.primaryCompanyName,
    });

    if (!activeVersion) {
      const nonEmpty = DOSSIER_SECTION_ORDER.filter((k) => !currentPack.sections[k].isEmpty);
      const empty = DOSSIER_SECTION_ORDER.filter((k) => currentPack.sections[k].isEmpty);
      return {
        ok: true,
        data: {
          companyId: cid,
          activeVersionId: null,
          activeVersionNumber: 0,
          hasChanges: nonEmpty.length > 0,
          changedSections: nonEmpty,
          unchangedSections: empty,
          driftReport: null,
        },
      };
    }

    const driftReport = await detectSourceLifecycleDrift(
      ckState,
      dossierVersionToDriftDraft(activeVersion),
      { ...opts, primaryCompanyName: activeVersion.primaryCompanyName },
    );

    const rulesChanged =
      activeVersion.reproducibility.factPackRuleVersion !== DOSSIER_FACT_PACK_RULE_VERSION ||
      activeVersion.reproducibility.validatorRuleVersion !== DOSSIER_VALIDATOR_RULE_VERSION;

    const driftSectionSet = new Set(driftReport.affectedSections);
    const changedSections: DossierSectionKey[] = [];
    const unchangedSections: DossierSectionKey[] = [];

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const hashChanged = activeVersion.sectionInputHashes[secKey] !== currentPack.sectionInputHashes[secKey];
      if (rulesChanged || hashChanged || driftSectionSet.has(secKey)) {
        changedSections.push(secKey);
      } else {
        unchangedSections.push(secKey);
      }
    }

    return {
      ok: true,
      data: {
        companyId: cid,
        activeVersionId: activeVersion.dossierVersionId,
        activeVersionNumber: activeVersion.versionNumber,
        hasChanges: changedSections.length > 0 || driftReport.hasDrift,
        changedSections,
        unchangedSections,
        driftReport,
      },
    };
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return { ok: false, error: { code: 'SHA256_UNAVAILABLE', message: err.message, companyId: cid } };
    }
    return {
      ok: false,
      error: { code: 'READ_FAILED', message: err instanceof Error ? err.message : String(err), companyId: cid },
    };
  }
}

export interface CreateRevisionProposalInput {
  ckState: CompanyKnowledgeState;
  companyId: string;
  primaryCompanyName: string;
  subjectCompanyKey?: string;
  /** When false (default), runs deterministic offline synthesis. When true, uses Gemini 2.5 Flash for changed sections only. */
  useGemini?: boolean;
  aiSettings?: AiSettings;
  sectionCaller?: DossierSectionGeminiCaller;
  asOfDate?: string;
}

/**
 * Generates and persists a `DossierRevisionProposal` incrementally against the current active version.
 * - Unchanged sections are carried forward directly from `activeVersion` (0 Gemini API calls).
 * - Never modifies `activeVersionId` or any historical `DossierVersion`.
 */
export async function createDossierRevisionProposal(
  input: CreateRevisionProposalInput,
  opts: DossierStorageOptions & { hashOptions?: Sha256DigestOptions } = {},
): Promise<DossierOperationResult<{ proposal: DossierRevisionProposal; carriedForwardSections: DossierSectionKey[]; regeneratedSections: DossierSectionKey[] }>> {
  const cid = String(input.companyId || '').trim();
  const primaryCompanyName = String(input.primaryCompanyName || '').trim();
  if (!cid || !primaryCompanyName) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId and primaryCompanyName are required.' } };
  }

  const subjectCompanyKey =
    String(input.subjectCompanyKey || '').trim() ||
    normalizeSubjectCompanyKey(primaryCompanyName, 'primary') ||
    '';
  if (!subjectCompanyKey) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid subjectCompanyKey.', companyId: cid } };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const existingDossier = loaded.data.state.dossiersByCompanyId[cid] || null;
  if (existingDossier && existingDossier.subjectCompanyKey !== subjectCompanyKey) {
    return {
      ok: false,
      error: {
        code: 'COMPANY_ISOLATION_VIOLATION',
        message: `subjectCompanyKey mismatch for company "${cid}".`,
        companyId: cid,
      },
    };
  }

  const activeVersion =
    existingDossier?.activeVersionId
      ? loaded.data.state.versionsById[existingDossier.activeVersionId] || null
      : null;

  try {
    // 1. Build current canonical Fact Pack & detect lifecycle drift against activeVersion
    const currentPack = await buildCompanyDossierFactPacks(input.ckState, cid, {
      primaryCompanyName,
      asOfDate: input.asOfDate,
      ...(opts.hashOptions || {}),
    });

    const driftReport = activeVersion
      ? await detectSourceLifecycleDrift(input.ckState, dossierVersionToDriftDraft(activeVersion), {
          primaryCompanyName: activeVersion.primaryCompanyName,
          asOfDate: input.asOfDate,
          ...(opts.hashOptions || {}),
        })
      : null;

    const rulesChanged = activeVersion
      ? activeVersion.reproducibility.factPackRuleVersion !== DOSSIER_FACT_PACK_RULE_VERSION ||
        activeVersion.reproducibility.validatorRuleVersion !== DOSSIER_VALIDATOR_RULE_VERSION
      : false;

    const driftEventsBySection = new Map<DossierSectionKey, Set<string>>();
    for (const ev of driftReport?.events || []) {
      for (const sk of ev.sectionKeys) {
        if (!driftEventsBySection.has(sk)) driftEventsBySection.set(sk, new Set());
        driftEventsBySection.get(sk)!.add(ev.type);
      }
    }

    // 2. Classify each of the 13 sections: unchanged carry-forward vs regenerate
    const sectionChangeKinds = {} as Record<DossierSectionKey, SectionChangeKind>;
    const carriedForwardSections: DossierSectionKey[] = [];
    const sectionsToRegenerate: DossierSectionKey[] = [];

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const currSecPack = currentPack.sections[secKey];
      if (!activeVersion) {
        sectionChangeKinds[secKey] = 'initial_generation';
        sectionsToRegenerate.push(secKey);
        continue;
      }

      const prevSec = activeVersion.sections[secKey];
      const prevHash = activeVersion.sectionInputHashes[secKey];
      const nextHash = currentPack.sectionInputHashes[secKey];
      const evTypes = driftEventsBySection.get(secKey);

      if (!rulesChanged && prevHash === nextHash && (!evTypes || evTypes.size === 0)) {
        sectionChangeKinds[secKey] = 'unchanged';
        carriedForwardSections.push(secKey);
      } else if (prevSec.isEmpty && !currSecPack.isEmpty) {
        sectionChangeKinds[secKey] = 'newly_populated';
        sectionsToRegenerate.push(secKey);
      } else if (!prevSec.isEmpty && currSecPack.isEmpty) {
        sectionChangeKinds[secKey] = 'became_empty';
        sectionsToRegenerate.push(secKey);
      } else if (
        evTypes?.has('source_document_deleted') ||
        evTypes?.has('evidence_removed') ||
        evTypes?.has('record_superseded')
      ) {
        sectionChangeKinds[secKey] = 'evidence_removed';
        sectionsToRegenerate.push(secKey);
      } else if (currSecPack.activeConflicts.length > prevSec.activeConflicts.length) {
        sectionChangeKinds[secKey] = 'conflicting';
        sectionsToRegenerate.push(secKey);
      } else {
        sectionChangeKinds[secKey] = 'changed';
        sectionsToRegenerate.push(secKey);
      }
    }

    // 3. Synthesize ONLY changed/non-empty sections (never calls Gemini for unchanged or empty sections)
    const deterministicDraft = await buildDeterministicCompanyDossier(input.ckState, cid, {
      primaryCompanyName,
      asOfDate: input.asOfDate,
      ...(opts.hashOptions || {}),
    });

    const regenSet = new Set(sectionsToRegenerate);
    const nonEmptyRegenCount = sectionsToRegenerate.filter((k) => !currentPack.sections[k].isEmpty).length;

    let geminiPreview: Awaited<ReturnType<typeof synthesizeCompanyDossierPreview>> | null = null;
    if (input.useGemini && nonEmptyRegenCount > 0) {
      const filteredCkPackSections = new Set(
        sectionsToRegenerate.filter((k) => !currentPack.sections[k].isEmpty),
      );
      const baseCaller: DossierSectionGeminiCaller =
        input.sectionCaller ||
        (async (req) =>
          reasonWithGemini({
            requestId: req.requestId,
            messages: req.messages,
            aiSettings: req.aiSettings,
            format: 'json',
            temperature: 0.15,
            numPredict: 2048,
          }));
      const wrappedSectionCaller: DossierSectionGeminiCaller = async (req) => {
        if (!filteredCkPackSections.has(req.sectionKey)) {
          return {
            ok: false,
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            code: 'CANCELLED',
            detail: 'Skipped unchanged section',
          };
        }
        return baseCaller(req);
      };

      geminiPreview = await synthesizeCompanyDossierPreview(input.ckState, cid, {
        primaryCompanyName,
        asOfDate: input.asOfDate,
        aiSettings: input.aiSettings,
        forceDeterministicOffline: false,
        sectionCaller: wrappedSectionCaller,
        ...(opts.hashOptions || {}),
      });
    }

    // 4. Assemble proposed sections (carry-forward unchanged, take regenerated for changed)
    const proposedSections = {} as Record<DossierSectionKey, SynthesizedDossierSection>;
    const sectionChanges = {} as Record<DossierSectionKey, ProposedSectionChange>;
    const validationResults = {} as Record<DossierSectionKey, SectionValidationResult>;

    let geminiValidatedCount = 0;
    let fallbackCount = 0;
    let totalQuarantined = 0;

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const kind = sectionChangeKinds[secKey];
      const currPackSec = currentPack.sections[secKey];

      if (kind === 'unchanged' && activeVersion) {
        const prevSec = activeVersion.sections[secKey];
        const carried: SynthesizedDossierSection = {
          sectionKey: secKey,
          sectionTitle: prevSec.sectionTitle,
          sectionInputHash: prevSec.sectionInputHash,
          allowedClaimScopes: [...prevSec.allowedClaimScopes],
          generationMode: prevSec.generationMode,
          latencyMs: 0,
          acceptedClaims: [...prevSec.acceptedClaims],
          quarantinedClaims: [],
          activeConflicts: [...prevSec.activeConflicts],
          missingSignals: [...prevSec.missingSignals],
          isEmpty: prevSec.isEmpty,
        };
        proposedSections[secKey] = carried;
        sectionChanges[secKey] = {
          sectionKey: secKey,
          changeKind: 'unchanged',
          carriedForward: true,
          requiresHumanReview: false,
          prevSectionInputHash: prevSec.sectionInputHash,
          nextSectionInputHash: currPackSec.sectionInputHash,
          proposedSection: carried,
          quarantinedClaims: [],
        };
        validationResults[secKey] = {
          sectionKey: secKey,
          validatorRuleVersion: DOSSIER_VALIDATOR_RULE_VERSION,
          acceptedClaims: carried.acceptedClaims,
          quarantinedClaims: [],
          summary: {
            totalClaimsEvaluated: carried.acceptedClaims.length,
            structuralPassed: carried.acceptedClaims.length,
            structuralRejected: 0,
            supportFlaggedForReview: carried.acceptedClaims.filter((c) => c.requiresHumanReview).length,
            quarantinedClaimsCount: 0,
          },
        };
        continue;
      }

      let synthesized: SynthesizedDossierSection;
      if (currPackSec.isEmpty) {
        const detSec = deterministicDraft.sections[secKey];
        synthesized = {
          sectionKey: secKey,
          sectionTitle: detSec.sectionTitle,
          sectionInputHash: detSec.sectionInputHash,
          allowedClaimScopes: [...detSec.allowedClaimScopes],
          generationMode: 'deterministic_empty',
          latencyMs: 0,
          acceptedClaims: [...detSec.claims],
          quarantinedClaims: [],
          activeConflicts: [...detSec.activeConflicts],
          missingSignals: [...detSec.missingSignals],
          isEmpty: true,
        };
      } else if (geminiPreview && regenSet.has(secKey)) {
        synthesized = geminiPreview.sections[secKey];
      } else {
        const detSec = deterministicDraft.sections[secKey];
        synthesized = {
          sectionKey: secKey,
          sectionTitle: detSec.sectionTitle,
          sectionInputHash: detSec.sectionInputHash,
          allowedClaimScopes: [...detSec.allowedClaimScopes],
          generationMode: 'deterministic_fallback',
          fallbackReason: input.useGemini ? 'Gemini unavailable; deterministic fallback applied.' : 'Deterministic offline mode.',
          latencyMs: 0,
          acceptedClaims: [...detSec.claims],
          quarantinedClaims: [],
          activeConflicts: [...detSec.activeConflicts],
          missingSignals: [...detSec.missingSignals],
          isEmpty: detSec.isEmpty,
        };
      }

      if (synthesized.generationMode === 'gemini_validated') geminiValidatedCount += 1;
      else if (synthesized.generationMode === 'deterministic_fallback') fallbackCount += 1;
      totalQuarantined += synthesized.quarantinedClaims.length;

      proposedSections[secKey] = synthesized;
      const needsReview =
        kind === 'became_empty' ||
        kind === 'conflicting' ||
        kind === 'evidence_removed' ||
        synthesized.quarantinedClaims.length > 0 ||
        synthesized.acceptedClaims.some((c) => c.requiresHumanReview);

      sectionChanges[secKey] = {
        sectionKey: secKey,
        changeKind: kind,
        carriedForward: false,
        requiresHumanReview: needsReview,
        prevSectionInputHash: activeVersion ? activeVersion.sectionInputHashes[secKey] : null,
        nextSectionInputHash: currPackSec.sectionInputHash,
        proposedSection: synthesized,
        quarantinedClaims: synthesized.quarantinedClaims,
      };

      validationResults[secKey] = {
        sectionKey: secKey,
        validatorRuleVersion: DOSSIER_VALIDATOR_RULE_VERSION,
        acceptedClaims: synthesized.acceptedClaims,
        quarantinedClaims: synthesized.quarantinedClaims,
        summary: {
          totalClaimsEvaluated: synthesized.acceptedClaims.length + synthesized.quarantinedClaims.length,
          structuralPassed: synthesized.acceptedClaims.length,
          structuralRejected: synthesized.quarantinedClaims.length,
          supportFlaggedForReview: synthesized.acceptedClaims.filter((c) => c.requiresHumanReview).length,
          quarantinedClaimsCount: synthesized.quarantinedClaims.length,
        },
      };
    }

    const overallMode: DossierOverallGenerationMode =
      geminiValidatedCount > 0 && fallbackCount === 0
        ? 'gemini_editorial'
        : geminiValidatedCount > 0
          ? 'partial_gemini_with_fallback'
          : 'deterministic_offline';

    const reproducibility = buildDossierReproducibilityMetadata({
      factPackRoot: currentPack,
      validationResults,
      modelId: geminiPreview && geminiValidatedCount > 0 ? geminiPreview.reproducibility.modelId : DETERMINISTIC_DOSSIER_MODEL_ID,
      promptVersion: geminiPreview && geminiValidatedCount > 0 ? geminiPreview.reproducibility.promptVersion : DETERMINISTIC_DOSSIER_PROMPT_VERSION,
    });

    const diffReport = computeDossierDiff({
      baseVersion: activeVersion,
      proposedSections,
      sectionChangeKinds,
      nextRecordHashes: reproducibility.sourceRecordContentHashes,
      driftReport,
    });

    const nowIso = new Date().toISOString();
    const idSeed = await computeSha256Hex(
      canonicalJsonStringify({
        companyId: cid,
        baseVersionId: activeVersion ? activeVersion.dossierVersionId : null,
        sectionInputHashes: currentPack.sectionInputHashes,
        nowIso,
      }),
      opts.hashOptions,
    );
    const proposalId = `dp-${cid}-${idSeed.slice(0, 12)}`;
    const dossierId = existingDossier ? existingDossier.dossierId : `dossier-${cid}`;

    const proposal: DossierRevisionProposal = {
      proposalId,
      dossierId,
      companyId: cid,
      subjectCompanyKey,
      primaryCompanyName,
      baseVersionId: activeVersion ? activeVersion.dossierVersionId : null,
      status: totalQuarantined > 0 ? 'partially_blocked' : 'ready_for_review',
      generationMode: overallMode,
      createdAt: nowIso,
      updatedAt: nowIso,
      driftReport,
      sectionChanges,
      diffReport,
      reproducibility,
      validationSummary: reproducibility.validationResult,
      totalQuarantinedClaims: totalQuarantined,
    };

    // 5. Persist proposal atomically WITHOUT modifying activeVersionId or historical versions
    const persisted = await updateCompanyDossierStoreAtomic<DossierRevisionProposal>((currentState) => {
      const curDossier = currentState.dossiersByCompanyId[cid];
      if (curDossier && curDossier.subjectCompanyKey !== subjectCompanyKey) {
        return {
          abort: {
            code: 'COMPANY_ISOLATION_VIOLATION',
            message: `subjectCompanyKey mismatch while saving proposal for "${cid}".`,
            companyId: cid,
          },
        };
      }

      const nextDossier: CompanyDossier = curDossier
        ? {
            ...curDossier,
            proposalIds: [...curDossier.proposalIds, proposalId],
            updatedAt: nowIso,
          }
        : {
            dossierId,
            companyId: cid,
            subjectCompanyKey,
            primaryCompanyName,
            activeVersionId: null,
            latestVersionNumber: 0,
            versionIds: [],
            proposalIds: [proposalId],
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      return {
        nextState: {
          ...currentState,
          dossiersByCompanyId: {
            ...currentState.dossiersByCompanyId,
            [cid]: nextDossier,
          },
          proposalsById: {
            ...currentState.proposalsById,
            [proposalId]: proposal,
          },
        },
        result: proposal,
      };
    }, opts);

    if (!persisted.ok) return persisted;

    return {
      ok: true,
      data: {
        proposal: persisted.data,
        carriedForwardSections,
        regeneratedSections: sectionsToRegenerate,
      },
    };
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return { ok: false, error: { code: 'SHA256_UNAVAILABLE', message: err.message, companyId: cid } };
    }
    return {
      ok: false,
      error: { code: 'WRITE_FAILED', message: err instanceof Error ? err.message : String(err), companyId: cid },
    };
  }
}

/** Company-scoped proposal listing (newest first). */
export async function listDossierProposals(
  companyId: string,
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<readonly DossierRevisionProposal[]>> {
  const cid = String(companyId || '').trim();
  if (!cid) return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId is required.' } };
  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid];
  if (!dossier) return { ok: true, data: [] };

  const list: DossierRevisionProposal[] = [];
  for (const pid of dossier.proposalIds) {
    const p = loaded.data.state.proposalsById[pid];
    if (p && p.companyId === cid) list.push(p);
  }
  return { ok: true, data: list.reverse() };
}

/** Company-scoped single proposal retrieval. */
export async function getDossierProposal(
  companyId: string,
  proposalId: string,
  opts: DossierStorageOptions = {},
): Promise<DossierOperationResult<DossierRevisionProposal>> {
  const cid = String(companyId || '').trim();
  const pid = String(proposalId || '').trim();
  if (!cid || !pid) return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId and proposalId are required.' } };

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const proposal = loaded.data.state.proposalsById[pid];
  if (!proposal) {
    return { ok: false, error: { code: 'PROPOSAL_NOT_FOUND', message: `Proposal "${pid}" not found.`, companyId: cid } };
  }
  if (proposal.companyId !== cid) {
    return { ok: false, error: { code: 'COMPANY_ISOLATION_VIOLATION', message: `Proposal "${pid}" does not belong to company "${cid}".`, companyId: cid } };
  }
  return { ok: true, data: proposal };
}
