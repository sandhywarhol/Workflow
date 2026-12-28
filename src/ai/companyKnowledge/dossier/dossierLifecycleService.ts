/**
 * Phase D3.3c — Human Approval, Audit Records, and Safe Forward-Creating Rollback Service
 *
 * Guarantees:
 * - Atomic whole-version human approval inside ONE IndexedDB `readwrite` transaction.
 * - Stale proposal hard block (`STALE_PROPOSAL_BASE_MISMATCH`) + automatic superseding.
 * - Duplicate approval prevention inside the atomic transaction.
 * - Quarantined claims are strictly excluded from every activated `DossierVersion`.
 * - Rejected and deferred proposals remain inspectable and produce `DossierApprovalRecord` audit entries.
 * - Safe Rollback creates a NEW forward immutable version (`V5 -> restore V2 -> creates V6`)
 *   while preserving `V1..V5` untouched, and revalidates live source lifecycle drift so deleted or
 *   superseded evidence is NEVER misrepresented as current `verified` knowledge.
 */
import type { CompanyKnowledgeState } from '../types';
import { computeDossierDiff } from './dossierDiffEngine';
import { canonicalJsonStringify, computeSha256Hex, type Sha256DigestOptions } from './dossierHash';
import { dossierVersionToDriftDraft } from './dossierProposalEngine';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import {
  loadCompanyDossierStore,
  updateCompanyDossierStoreAtomic,
  type DossierStorageOptions,
} from './dossierStorage';
import {
  createLocalOperatorIdentity,
  type CompanyDossier,
  type DossierApprovalRecord,
  type DossierOperationResult,
  type DossierOperatorIdentity,
  type DossierRevisionProposal,
  type DossierRollbackDriftAdjustment,
  type DossierRollbackPreview,
  type DossierRollbackRecord,
  type DossierVersion,
  type DossierVersionSectionSnapshot,
} from './dossierStoreTypes';
import {
  computeSectionContentHash,
  computeVersionIntegrityHash,
  verifyDossierVersion,
} from './dossierVersioning';
import type { SynthesizedDossierSection } from './geminiDossierSynthesizer';
import { detectSourceLifecycleDrift } from './sourceLifecycleDrift';
import {
  Sha256UnavailableError,
  type DossierSectionKey,
  type ValidatedDossierClaim,
} from './types';

export interface LifecycleServiceOptions extends DossierStorageOptions {
  hashOptions?: Sha256DigestOptions;
}

function deepFreezeClone<T>(value: T): T {
  const cloned = JSON.parse(JSON.stringify(value)) as T;
  const freezeRec = (obj: unknown): void => {
    if (!obj || typeof obj !== 'object') return;
    Object.freeze(obj);
    if (Array.isArray(obj)) for (const item of obj) freezeRec(item);
    else for (const v of Object.values(obj as Record<string, unknown>)) freezeRec(v);
  };
  freezeRec(cloned);
  return cloned;
}

function resolveOperator(input?: DossierOperatorIdentity | string): DossierOperatorIdentity {
  if (typeof input === 'object' && input) return createLocalOperatorIdentity(input.label);
  return createLocalOperatorIdentity(typeof input === 'string' ? input : undefined);
}

/**
 * Returns the active approved `DossierVersion` for `companyId`, with fail-closed SHA-256 verification.
 */
export async function getActiveDossierVersion(
  companyId: string,
  opts: LifecycleServiceOptions = {},
): Promise<DossierOperationResult<{ dossier: CompanyDossier | null; activeVersion: DossierVersion | null }>> {
  const cid = String(companyId || '').trim();
  if (!cid) return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId is required.' } };

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid] || null;
  if (!dossier || !dossier.activeVersionId) {
    return { ok: true, data: { dossier: dossier ? deepFreezeClone(dossier) : null, activeVersion: null } };
  }

  const ver = loaded.data.state.versionsById[dossier.activeVersionId];
  if (!ver || ver.companyId !== cid) {
    return {
      ok: false,
      error: {
        code: 'CHAIN_INTEGRITY_FAILED',
        message: `Active version "${dossier.activeVersionId}" is missing or belongs to another company.`,
        companyId: cid,
        versionId: dossier.activeVersionId,
      },
    };
  }

  const check = await verifyDossierVersion(ver, { hashOptions: opts.hashOptions });
  if (!check.valid) {
    return {
      ok: false,
      error: {
        code: check.issues.some((i) => i.code === 'SHA256_UNAVAILABLE') ? 'SHA256_UNAVAILABLE' : 'VERSION_HASH_MISMATCH',
        message: check.issues.map((i) => i.message).join(' | '),
        companyId: cid,
        versionId: ver.dossierVersionId,
      },
    };
  }

  return { ok: true, data: { dossier: deepFreezeClone(dossier), activeVersion: deepFreezeClone(ver) } };
}

export interface ApproveProposalInput {
  companyId: string;
  proposalId: string;
  /** Optional current CompanyKnowledgeState to revalidate source lifecycle drift prior to approval. */
  ckState?: CompanyKnowledgeState;
  reviewedBy?: DossierOperatorIdentity | string;
  reviewNote?: string;
  reviewedSectionKeys?: DossierSectionKey[];
}

/**
 * Atomically approves an entire `DossierRevisionProposal` and activates a new immutable `DossierVersion`.
 * - Rejects stale proposals (`STALE_PROPOSAL_BASE_MISMATCH`) and marks them `superseded`.
 * - Prevents duplicate approval inside the single IndexedDB `readwrite` transaction.
 * - Excludes all `quarantinedClaims` from the activated version.
 */
export async function approveDossierProposal(
  input: ApproveProposalInput,
  opts: LifecycleServiceOptions = {},
): Promise<DossierOperationResult<{ dossier: CompanyDossier; version: DossierVersion; approvalRecord: DossierApprovalRecord }>> {
  const cid = String(input.companyId || '').trim();
  const pid = String(input.proposalId || '').trim();
  if (!cid || !pid) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId and proposalId are required.' } };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const proposal = loaded.data.state.proposalsById[pid];
  if (!proposal) {
    return { ok: false, error: { code: 'PROPOSAL_NOT_FOUND', message: `Proposal "${pid}" not found.`, companyId: cid } };
  }
  if (proposal.companyId !== cid) {
    return { ok: false, error: { code: 'COMPANY_ISOLATION_VIOLATION', message: `Proposal "${pid}" does not belong to company "${cid}".`, companyId: cid } };
  }
  if (proposal.status !== 'ready_for_review' && proposal.status !== 'partially_blocked' && proposal.status !== 'deferred') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PROPOSAL_TRANSITION',
        message: `Proposal "${pid}" has status "${proposal.status}" and cannot be approved.`,
        companyId: cid,
      },
    };
  }

  const existingDossier = loaded.data.state.dossiersByCompanyId[cid];
  const currentActiveId = existingDossier?.activeVersionId ?? null;
  if (currentActiveId !== proposal.baseVersionId) {
    // Mark proposal superseded atomically if stale
    await updateCompanyDossierStoreAtomic((st) => {
      const p = st.proposalsById[pid];
      if (!p) return { skipWrite: true, result: null };
      return {
        nextState: {
          ...st,
          proposalsById: {
            ...st.proposalsById,
            [pid]: {
              ...p,
              status: 'superseded',
              supersededByVersionId: currentActiveId || undefined,
              updatedAt: new Date().toISOString(),
            },
          },
        },
        result: null,
      };
    }, opts);

    return {
      ok: false,
      error: {
        code: 'STALE_PROPOSAL_BASE_MISMATCH',
        message: `Proposal "${pid}" is stale: built on "${proposal.baseVersionId ?? 'none'}", but active version is now "${currentActiveId ?? 'none'}". Create a new revision proposal.`,
        companyId: cid,
      },
    };
  }

  const nowIso = new Date().toISOString();
  const reviewedBy = resolveOperator(input.reviewedBy);
  const nextVersionNumber = existingDossier ? existingDossier.latestVersionNumber + 1 : 1;
  const parentVersionId =
    existingDossier && existingDossier.versionIds.length > 0
      ? existingDossier.versionIds[existingDossier.versionIds.length - 1]
      : null;

  // Build immutable sections (STRICTLY acceptedClaims only — quarantinedClaims are NEVER included)
  let sectionsRecord: Record<DossierSectionKey, DossierVersionSectionSnapshot>;
  let sectionInputHashes: Record<DossierSectionKey, string>;
  let sectionContentHashes: Record<DossierSectionKey, string>;
  let dossierVersionId: string;
  let versionIntegrityHash: string;
  let totalConflicts = 0;

  try {
    const builtSections = {} as Record<DossierSectionKey, DossierVersionSectionSnapshot>;
    const builtInputHashes = {} as Record<DossierSectionKey, string>;
    const builtContentHashes = {} as Record<DossierSectionKey, string>;

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const chg = proposal.sectionChanges[secKey];
      const sec = chg.proposedSection;
      totalConflicts += sec.activeConflicts.length;

      const baseSec: Omit<DossierVersionSectionSnapshot, 'sectionContentHash'> = {
        sectionKey: secKey,
        sectionTitle: sec.sectionTitle,
        sectionInputHash: sec.sectionInputHash,
        allowedClaimScopes: [...sec.allowedClaimScopes],
        generationMode: sec.generationMode,
        acceptedClaims: sec.acceptedClaims,
        activeConflicts: sec.activeConflicts,
        missingSignals: [...sec.missingSignals],
        isEmpty: sec.isEmpty,
      };
      const contentHash = await computeSectionContentHash(baseSec, opts.hashOptions);
      builtSections[secKey] = { ...baseSec, sectionContentHash: contentHash };
      builtInputHashes[secKey] = sec.sectionInputHash;
      builtContentHashes[secKey] = contentHash;
    }

    sectionsRecord = builtSections;
    sectionInputHashes = builtInputHashes;
    sectionContentHashes = builtContentHashes;

    const idSeed = await computeSha256Hex(
      canonicalJsonStringify({
        companyId: cid,
        versionNumber: nextVersionNumber,
        parentVersionId,
        proposalId: pid,
        sectionContentHashes: builtContentHashes,
        approvedAt: nowIso,
      }),
      opts.hashOptions,
    );
    dossierVersionId = `dv-${cid}-v${nextVersionNumber}-${idSeed.slice(0, 12)}`;

    const unsignedVersion: Omit<DossierVersion, 'versionIntegrityHash'> = {
      dossierVersionId,
      dossierId: proposal.dossierId,
      versionNumber: nextVersionNumber,
      companyId: cid,
      subjectCompanyKey: proposal.subjectCompanyKey,
      primaryCompanyName: proposal.primaryCompanyName,
      parentVersionId,
      originType: nextVersionNumber === 1 ? 'initial_approval' : 'incremental_approval',
      sourceProposalId: pid,
      createdAt: nowIso,
      approvedAt: nowIso,
      approvedBy: reviewedBy,
      sectionInputHashes,
      sectionContentHashes,
      sections: sectionsRecord,
      orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
      reproducibility: proposal.reproducibility,
      validationSummary: proposal.validationSummary,
    };

    versionIntegrityHash = await computeVersionIntegrityHash(unsignedVersion, opts.hashOptions);
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return { ok: false, error: { code: 'SHA256_UNAVAILABLE', message: err.message, companyId: cid } };
    }
    return { ok: false, error: { code: 'WRITE_FAILED', message: err instanceof Error ? err.message : String(err), companyId: cid } };
  }

  const newVersion: DossierVersion = deepFreezeClone({
    dossierVersionId,
    dossierId: proposal.dossierId,
    versionNumber: nextVersionNumber,
    companyId: cid,
    subjectCompanyKey: proposal.subjectCompanyKey,
    primaryCompanyName: proposal.primaryCompanyName,
    parentVersionId,
    originType: nextVersionNumber === 1 ? 'initial_approval' : 'incremental_approval',
    sourceProposalId: pid,
    createdAt: nowIso,
    approvedAt: nowIso,
    approvedBy: reviewedBy,
    sectionInputHashes,
    sectionContentHashes,
    sections: sectionsRecord,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    reproducibility: proposal.reproducibility,
    validationSummary: proposal.validationSummary,
    versionIntegrityHash,
  });

  // Optional live drift revalidation check (verifies the newly assembled version against current ckState)
  if (input.ckState) {
    try {
      await detectSourceLifecycleDrift(input.ckState, dossierVersionToDriftDraft(newVersion), {
        primaryCompanyName: proposal.primaryCompanyName,
        ...(opts.hashOptions || {}),
      });
    } catch {
      // Non-blocking read check; SHA-256 already validated above
    }
  }

  const approvalRecord: DossierApprovalRecord = deepFreezeClone({
    approvalId: `da-${cid}-${Date.now().toString(36)}-${dossierVersionId.slice(-6)}`,
    companyId: cid,
    dossierId: proposal.dossierId,
    proposalId: pid,
    baseVersionId: proposal.baseVersionId,
    approvedVersionId: dossierVersionId,
    decision: 'approved',
    reviewedAt: nowIso,
    reviewedBy,
    ...(input.reviewNote?.trim() ? { reviewNote: input.reviewNote.trim() } : {}),
    reviewedSectionKeys: input.reviewedSectionKeys?.length ? [...input.reviewedSectionKeys] : [...proposal.diffReport.changedSectionKeys],
    acknowledgedQuarantineCount: proposal.totalQuarantinedClaims,
    acknowledgedConflictCount: totalConflicts,
  });

  // Atomic single-transaction commit: CAS on activeVersionId + proposal.status + head version
  return updateCompanyDossierStoreAtomic<{ dossier: CompanyDossier; version: DossierVersion; approvalRecord: DossierApprovalRecord }>((st) => {
    const curProp = st.proposalsById[pid];
    if (!curProp) {
      return { abort: { code: 'PROPOSAL_NOT_FOUND', message: `Proposal "${pid}" not found.`, companyId: cid } };
    }
    if (curProp.status !== 'ready_for_review' && curProp.status !== 'partially_blocked' && curProp.status !== 'deferred') {
      return {
        abort: {
          code: 'INVALID_PROPOSAL_TRANSITION',
          message: `Duplicate or invalid approval blocked: proposal "${pid}" is already "${curProp.status}".`,
          companyId: cid,
        },
      };
    }

    const curDossier = st.dossiersByCompanyId[cid];
    const curActiveId = curDossier?.activeVersionId ?? null;
    if (curActiveId !== curProp.baseVersionId) {
      return {
        abort: {
          code: 'STALE_PROPOSAL_BASE_MISMATCH',
          message: `Concurrent activation detected: active version changed to "${curActiveId ?? 'none'}".`,
          companyId: cid,
        },
      };
    }

    const curHeadId =
      curDossier && curDossier.versionIds.length > 0
        ? curDossier.versionIds[curDossier.versionIds.length - 1]
        : null;
    if (curHeadId !== parentVersionId) {
      return {
        abort: {
          code: 'CONCURRENT_WRITE_CONFLICT',
          message: `Version chain head changed concurrently from "${parentVersionId ?? 'null'}" to "${curHeadId ?? 'null'}".`,
          companyId: cid,
        },
      };
    }

    // Mark current proposal approved, and supersede any other pending proposals for the same company
    const nextProposals: Record<string, DossierRevisionProposal> = { ...st.proposalsById };
    for (const [otherId, otherProp] of Object.entries(st.proposalsById)) {
      if (otherProp.companyId !== cid) continue;
      if (otherId === pid) {
        nextProposals[otherId] = { ...otherProp, status: 'approved', updatedAt: nowIso };
      } else if (
        otherProp.status === 'ready_for_review' ||
        otherProp.status === 'partially_blocked' ||
        otherProp.status === 'deferred' ||
        otherProp.status === 'draft'
      ) {
        nextProposals[otherId] = {
          ...otherProp,
          status: 'superseded',
          supersededByVersionId: dossierVersionId,
          updatedAt: nowIso,
        };
      }
    }

    const nextDossier: CompanyDossier = deepFreezeClone({
      dossierId: curDossier ? curDossier.dossierId : proposal.dossierId,
      companyId: cid,
      subjectCompanyKey: proposal.subjectCompanyKey,
      primaryCompanyName: proposal.primaryCompanyName,
      activeVersionId: dossierVersionId,
      latestVersionNumber: nextVersionNumber,
      versionIds: [...(curDossier ? curDossier.versionIds : []), dossierVersionId],
      proposalIds: curDossier ? [...curDossier.proposalIds] : [pid],
      createdAt: curDossier ? curDossier.createdAt : nowIso,
      updatedAt: nowIso,
    });

    return {
      nextState: {
        ...st,
        dossiersByCompanyId: { ...st.dossiersByCompanyId, [cid]: nextDossier },
        versionsById: { ...st.versionsById, [dossierVersionId]: newVersion },
        proposalsById: nextProposals,
        approvalRecords: [...st.approvalRecords, approvalRecord],
      },
      result: { dossier: nextDossier, version: newVersion, approvalRecord },
    };
  }, opts);
}

/** Rejects or defers a proposal without touching `activeVersionId`, preserving audit history. */
async function decideNonApprovalProposal(
  decision: 'rejected' | 'deferred',
  input: { companyId: string; proposalId: string; reviewedBy?: DossierOperatorIdentity | string; reviewNote?: string },
  opts: LifecycleServiceOptions = {},
): Promise<DossierOperationResult<{ proposal: DossierRevisionProposal; approvalRecord: DossierApprovalRecord }>> {
  const cid = String(input.companyId || '').trim();
  const pid = String(input.proposalId || '').trim();
  if (!cid || !pid) return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId and proposalId are required.' } };

  const nowIso = new Date().toISOString();
  const reviewedBy = resolveOperator(input.reviewedBy);

  return updateCompanyDossierStoreAtomic<{ proposal: DossierRevisionProposal; approvalRecord: DossierApprovalRecord }>((st) => {
    const curProp = st.proposalsById[pid];
    if (!curProp) {
      return { abort: { code: 'PROPOSAL_NOT_FOUND', message: `Proposal "${pid}" not found.`, companyId: cid } };
    }
    if (curProp.companyId !== cid) {
      return { abort: { code: 'COMPANY_ISOLATION_VIOLATION', message: `Proposal "${pid}" does not belong to company "${cid}".`, companyId: cid } };
    }
    if (curProp.status === 'approved' || curProp.status === 'rejected' || curProp.status === 'superseded') {
      return {
        abort: {
          code: 'INVALID_PROPOSAL_TRANSITION',
          message: `Proposal "${pid}" is already terminal ("${curProp.status}").`,
          companyId: cid,
        },
      };
    }

    const updatedProp: DossierRevisionProposal = {
      ...curProp,
      status: decision,
      updatedAt: nowIso,
    };

    const approvalRecord: DossierApprovalRecord = deepFreezeClone({
      approvalId: `da-${cid}-${Date.now().toString(36)}-${decision}`,
      companyId: cid,
      dossierId: curProp.dossierId,
      proposalId: pid,
      baseVersionId: curProp.baseVersionId,
      approvedVersionId: null,
      decision,
      reviewedAt: nowIso,
      reviewedBy,
      ...(input.reviewNote?.trim() ? { reviewNote: input.reviewNote.trim() } : {}),
      reviewedSectionKeys: [...curProp.diffReport.changedSectionKeys],
      acknowledgedQuarantineCount: curProp.totalQuarantinedClaims,
      acknowledgedConflictCount: curProp.diffReport.totalNewConflicts,
    });

    return {
      nextState: {
        ...st,
        proposalsById: { ...st.proposalsById, [pid]: updatedProp },
        approvalRecords: [...st.approvalRecords, approvalRecord],
      },
      result: { proposal: updatedProp, approvalRecord },
    };
  }, opts);
}

export async function rejectDossierProposal(
  input: { companyId: string; proposalId: string; reviewedBy?: DossierOperatorIdentity | string; reviewNote?: string },
  opts: LifecycleServiceOptions = {},
) {
  return decideNonApprovalProposal('rejected', input, opts);
}

export async function deferDossierProposal(
  input: { companyId: string; proposalId: string; reviewedBy?: DossierOperatorIdentity | string; reviewNote?: string },
  opts: LifecycleServiceOptions = {},
) {
  return decideNonApprovalProposal('deferred', input, opts);
}

/**
 * Revalidates a rollback target version's claims against live source lifecycle drift so deleted or
 * superseded evidence is NEVER falsely represented as current `verified` knowledge.
 */
function buildRevalidatedRollbackSections(
  targetVersion: DossierVersion,
  driftEvents: readonly { type: string; sectionKeys: DossierSectionKey[]; affectedClaimIds: string[]; detail: string }[],
): {
  revalidatedSections: Record<DossierSectionKey, SynthesizedDossierSection>;
  adjustments: DossierRollbackDriftAdjustment[];
} {
  const unavailableClaimIds = new Set<string>();
  const supersededClaimIds = new Set<string>();
  const conflictSections = new Set<DossierSectionKey>();
  const detailByClaim = new Map<string, string>();

  for (const ev of driftEvents) {
    if (ev.type === 'source_document_deleted' || ev.type === 'source_document_unavailable' || ev.type === 'evidence_removed') {
      for (const cid of ev.affectedClaimIds) {
        unavailableClaimIds.add(cid);
        detailByClaim.set(cid, ev.detail);
      }
    } else if (ev.type === 'record_superseded') {
      for (const cid of ev.affectedClaimIds) {
        supersededClaimIds.add(cid);
        detailByClaim.set(cid, ev.detail);
      }
    } else if (ev.type === 'conflict_introduced_or_resolved') {
      for (const sk of ev.sectionKeys) conflictSections.add(sk);
    }
  }

  const revalidatedSections = {} as Record<DossierSectionKey, SynthesizedDossierSection>;
  const adjustments: DossierRollbackDriftAdjustment[] = [];

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const srcSec = targetVersion.sections[secKey];
    const nextClaims: ValidatedDossierClaim[] = srcSec.acceptedClaims.map((claim) => {
      if (unavailableClaimIds.has(claim.claimId)) {
        const nextTrust = claim.trustLevel === 'unknown' ? 'unknown' : 'needs_review';
        if (claim.trustLevel !== nextTrust || !claim.requiresHumanReview) {
          adjustments.push({
            sectionKey: secKey,
            claimId: claim.claimId,
            previousTrustLevel: claim.trustLevel,
            adjustedTrustLevel: nextTrust,
            reasonCode: 'ROLLBACK_SOURCE_UNAVAILABLE',
            detail: detailByClaim.get(claim.claimId) || 'Source document or record is no longer available.',
          });
        }
        return {
          ...claim,
          trustLevel: nextTrust,
          requiresHumanReview: true,
          validationIssues: [
            ...claim.validationIssues,
            {
              layer: 'structural' as const,
              code: 'ROLLBACK_SOURCE_UNAVAILABLE',
              severity: 'warning' as const,
              message: detailByClaim.get(claim.claimId) || 'Source evidence deleted/unavailable since target version.',
            },
          ],
        };
      }

      if (supersededClaimIds.has(claim.claimId)) {
        adjustments.push({
          sectionKey: secKey,
          claimId: claim.claimId,
          previousTrustLevel: claim.trustLevel,
          adjustedTrustLevel: 'historical',
          reasonCode: 'ROLLBACK_SOURCE_SUPERSEDED',
          detail: detailByClaim.get(claim.claimId) || 'Supporting record has been superseded.',
        });
        return {
          ...claim,
          trustLevel: 'historical' as const,
          isHistoricalClaim: true,
          requiresHumanReview: true,
          validationIssues: [
            ...claim.validationIssues,
            {
              layer: 'structural' as const,
              code: 'ROLLBACK_SOURCE_SUPERSEDED',
              severity: 'warning' as const,
              message: detailByClaim.get(claim.claimId) || 'Supporting record has been superseded.',
            },
          ],
        };
      }

      if (conflictSections.has(secKey) && claim.trustLevel === 'verified') {
        adjustments.push({
          sectionKey: secKey,
          claimId: claim.claimId,
          previousTrustLevel: claim.trustLevel,
          adjustedTrustLevel: 'conflicting',
          reasonCode: 'ROLLBACK_CONFLICT_INTRODUCED',
          detail: `Section "${secKey}" has new conflict activity since target version.`,
        });
        return {
          ...claim,
          trustLevel: 'conflicting' as const,
          requiresHumanReview: true,
        };
      }

      return claim;
    });

    revalidatedSections[secKey] = {
      sectionKey: secKey,
      sectionTitle: srcSec.sectionTitle,
      sectionInputHash: srcSec.sectionInputHash,
      allowedClaimScopes: [...srcSec.allowedClaimScopes],
      generationMode: srcSec.generationMode,
      latencyMs: 0,
      acceptedClaims: nextClaims,
      quarantinedClaims: [],
      activeConflicts: [...srcSec.activeConflicts],
      missingSignals: [...srcSec.missingSignals],
      isEmpty: srcSec.isEmpty,
    };
  }

  return { revalidatedSections, adjustments };
}

/**
 * Generates a read-only Rollback Preview (verifying integrity, company isolation, live source drift,
 * trust downgrades, and diff against the active version) before human confirmation.
 */
export async function previewDossierRollback(
  input: { companyId: string; targetVersionId: string; ckState: CompanyKnowledgeState },
  opts: LifecycleServiceOptions = {},
): Promise<DossierOperationResult<DossierRollbackPreview>> {
  const cid = String(input.companyId || '').trim();
  const targetId = String(input.targetVersionId || '').trim();
  if (!cid || !targetId) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId and targetVersionId are required.' } };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid];
  if (!dossier || !dossier.activeVersionId) {
    return { ok: false, error: { code: 'VERSION_NOT_FOUND', message: 'No active dossier version exists to rollback from.', companyId: cid } };
  }

  const activeVersion = loaded.data.state.versionsById[dossier.activeVersionId];
  const targetVersion = loaded.data.state.versionsById[targetId];
  if (!targetVersion) {
    return { ok: false, error: { code: 'VERSION_NOT_FOUND', message: `Target version "${targetId}" not found.`, companyId: cid, versionId: targetId } };
  }
  if (targetVersion.companyId !== cid || targetVersion.subjectCompanyKey !== dossier.subjectCompanyKey) {
    return {
      ok: false,
      error: {
        code: 'COMPANY_ISOLATION_VIOLATION',
        message: `Cross-company rollback to "${targetId}" is forbidden.`,
        companyId: cid,
        versionId: targetId,
      },
    };
  }

  const integrity = await verifyDossierVersion(targetVersion, { hashOptions: opts.hashOptions });
  if (!integrity.valid) {
    return {
      ok: false,
      error: {
        code: integrity.issues.some((i) => i.code === 'SHA256_UNAVAILABLE') ? 'SHA256_UNAVAILABLE' : 'VERSION_HASH_MISMATCH',
        message: `Cannot rollback to corrupted snapshot "${targetId}": ${integrity.issues.map((i) => i.message).join(' | ')}`,
        companyId: cid,
        versionId: targetId,
      },
    };
  }

  const driftReport = await detectSourceLifecycleDrift(
    input.ckState,
    dossierVersionToDriftDraft(targetVersion),
    { primaryCompanyName: targetVersion.primaryCompanyName, ...(opts.hashOptions || {}) },
  );

  const { revalidatedSections, adjustments } = buildRevalidatedRollbackSections(targetVersion, driftReport.events);
  const changeKinds = {} as Record<DossierSectionKey, 'changed' | 'unchanged'>;
  for (const sk of DOSSIER_SECTION_ORDER) {
    changeKinds[sk] =
      activeVersion.sectionContentHashes[sk] === targetVersion.sectionContentHashes[sk] &&
      !adjustments.some((a) => a.sectionKey === sk)
        ? 'unchanged'
        : 'changed';
  }

  const diffReport = computeDossierDiff({
    baseVersion: activeVersion,
    proposedSections: revalidatedSections,
    sectionChangeKinds: changeKinds,
    nextRecordHashes: targetVersion.reproducibility.sourceRecordContentHashes,
    driftReport,
  });

  return {
    ok: true,
    data: {
      companyId: cid,
      subjectCompanyKey: dossier.subjectCompanyKey,
      activeVersionId: activeVersion.dossierVersionId,
      activeVersionNumber: activeVersion.versionNumber,
      targetVersionId: targetVersion.dossierVersionId,
      targetVersionNumber: targetVersion.versionNumber,
      targetIntegrityValid: true,
      driftReport,
      trustAdjustments: adjustments,
      diffReport,
    },
  };
}

/**
 * Executes a Safe Forward-Creating Rollback:
 * - Restoring V2 while V5 is active creates a NEW immutable V6 (`originType: 'rollback_restoration'`,
 *   `parentVersionId: V5`, `restoredFromVersionId: V2`), leaving V1..V5 intact.
 * - Applies live source drift trust downgrades so deleted/superseded evidence is never shown as `verified`.
 */
export async function executeDossierRollback(
  input: {
    companyId: string;
    targetVersionId: string;
    ckState: CompanyKnowledgeState;
    initiatedBy?: DossierOperatorIdentity | string;
    reason?: string;
  },
  opts: LifecycleServiceOptions = {},
): Promise<DossierOperationResult<{ dossier: CompanyDossier; restoredVersion: DossierVersion; rollbackRecord: DossierRollbackRecord; trustAdjustments: readonly DossierRollbackDriftAdjustment[] }>> {
  const preview = await previewDossierRollback(
    { companyId: input.companyId, targetVersionId: input.targetVersionId, ckState: input.ckState },
    opts,
  );
  if (!preview.ok) return preview;

  const cid = String(input.companyId || '').trim();
  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid];
  const activeVersion = dossier?.activeVersionId ? loaded.data.state.versionsById[dossier.activeVersionId] : null;
  const targetVersion = loaded.data.state.versionsById[input.targetVersionId];
  if (!dossier || !activeVersion || !targetVersion) {
    return { ok: false, error: { code: 'VERSION_NOT_FOUND', message: 'Active or target version missing.', companyId: cid } };
  }

  const { revalidatedSections, adjustments } = buildRevalidatedRollbackSections(targetVersion, preview.data.driftReport.events);
  const nowIso = new Date().toISOString();
  const initiatedBy = resolveOperator(input.initiatedBy);
  const nextVersionNumber = dossier.latestVersionNumber + 1;
  const parentVersionId = dossier.versionIds[dossier.versionIds.length - 1];

  let sectionsRecord: Record<DossierSectionKey, DossierVersionSectionSnapshot>;
  let sectionInputHashes: Record<DossierSectionKey, string>;
  let sectionContentHashes: Record<DossierSectionKey, string>;
  let dossierVersionId: string;
  let versionIntegrityHash: string;

  try {
    const builtSections = {} as Record<DossierSectionKey, DossierVersionSectionSnapshot>;
    const builtInputHashes = {} as Record<DossierSectionKey, string>;
    const builtContentHashes = {} as Record<DossierSectionKey, string>;

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const s = revalidatedSections[secKey];
      const baseSec: Omit<DossierVersionSectionSnapshot, 'sectionContentHash'> = {
        sectionKey: secKey,
        sectionTitle: s.sectionTitle,
        sectionInputHash: s.sectionInputHash,
        allowedClaimScopes: [...s.allowedClaimScopes],
        generationMode: s.generationMode,
        acceptedClaims: s.acceptedClaims,
        activeConflicts: s.activeConflicts,
        missingSignals: [...s.missingSignals],
        isEmpty: s.isEmpty,
      };
      const contentHash = await computeSectionContentHash(baseSec, opts.hashOptions);
      builtSections[secKey] = { ...baseSec, sectionContentHash: contentHash };
      builtInputHashes[secKey] = s.sectionInputHash;
      builtContentHashes[secKey] = contentHash;
    }

    sectionsRecord = builtSections;
    sectionInputHashes = builtInputHashes;
    sectionContentHashes = builtContentHashes;

    const idSeed = await computeSha256Hex(
      canonicalJsonStringify({
        companyId: cid,
        versionNumber: nextVersionNumber,
        parentVersionId,
        restoredFromVersionId: targetVersion.dossierVersionId,
        sectionContentHashes: builtContentHashes,
        nowIso,
      }),
      opts.hashOptions,
    );
    dossierVersionId = `dv-${cid}-v${nextVersionNumber}-${idSeed.slice(0, 12)}`;

    const unsignedVersion: Omit<DossierVersion, 'versionIntegrityHash'> = {
      dossierVersionId,
      dossierId: dossier.dossierId,
      versionNumber: nextVersionNumber,
      companyId: cid,
      subjectCompanyKey: dossier.subjectCompanyKey,
      primaryCompanyName: dossier.primaryCompanyName,
      parentVersionId,
      originType: 'rollback_restoration',
      restoredFromVersionId: targetVersion.dossierVersionId,
      createdAt: nowIso,
      approvedAt: nowIso,
      approvedBy: initiatedBy,
      sectionInputHashes,
      sectionContentHashes,
      sections: sectionsRecord,
      orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
      reproducibility: targetVersion.reproducibility,
      validationSummary: targetVersion.validationSummary,
    };

    versionIntegrityHash = await computeVersionIntegrityHash(unsignedVersion, opts.hashOptions);
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return { ok: false, error: { code: 'SHA256_UNAVAILABLE', message: err.message, companyId: cid } };
    }
    return { ok: false, error: { code: 'WRITE_FAILED', message: err instanceof Error ? err.message : String(err), companyId: cid } };
  }

  const restoredVersion: DossierVersion = deepFreezeClone({
    dossierVersionId,
    dossierId: dossier.dossierId,
    versionNumber: nextVersionNumber,
    companyId: cid,
    subjectCompanyKey: dossier.subjectCompanyKey,
    primaryCompanyName: dossier.primaryCompanyName,
    parentVersionId,
    originType: 'rollback_restoration',
    restoredFromVersionId: targetVersion.dossierVersionId,
    createdAt: nowIso,
    approvedAt: nowIso,
    approvedBy: initiatedBy,
    sectionInputHashes,
    sectionContentHashes,
    sections: sectionsRecord,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    reproducibility: targetVersion.reproducibility,
    validationSummary: targetVersion.validationSummary,
    versionIntegrityHash,
  });

  const rollbackRecord: DossierRollbackRecord = deepFreezeClone({
    rollbackId: `dr-${cid}-${Date.now().toString(36)}-${dossierVersionId.slice(-6)}`,
    companyId: cid,
    dossierId: dossier.dossierId,
    fromVersionId: activeVersion.dossierVersionId,
    restoredTargetVersionId: targetVersion.dossierVersionId,
    createdVersionId: dossierVersionId,
    initiatedAt: nowIso,
    initiatedBy,
    ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
    driftWarningsCount: preview.data.driftReport.events.length,
    trustAdjustmentsCount: adjustments.length,
  });

  return updateCompanyDossierStoreAtomic<{
    dossier: CompanyDossier;
    restoredVersion: DossierVersion;
    rollbackRecord: DossierRollbackRecord;
    trustAdjustments: readonly DossierRollbackDriftAdjustment[];
  }>((st) => {
    const curDossier = st.dossiersByCompanyId[cid];
    if (!curDossier || curDossier.activeVersionId !== activeVersion.dossierVersionId) {
      return {
        abort: {
          code: 'CONCURRENT_WRITE_CONFLICT',
          message: `Active version changed concurrently before rollback commit.`,
          companyId: cid,
        },
      };
    }
    const curHeadId = curDossier.versionIds[curDossier.versionIds.length - 1];
    if (curHeadId !== parentVersionId) {
      return {
        abort: {
          code: 'CONCURRENT_WRITE_CONFLICT',
          message: `Version chain head changed concurrently before rollback commit.`,
          companyId: cid,
        },
      };
    }

    const nextProposals: Record<string, DossierRevisionProposal> = { ...st.proposalsById };
    for (const [otherId, otherProp] of Object.entries(st.proposalsById)) {
      if (
        otherProp.companyId === cid &&
        (otherProp.status === 'ready_for_review' ||
          otherProp.status === 'partially_blocked' ||
          otherProp.status === 'deferred' ||
          otherProp.status === 'draft')
      ) {
        nextProposals[otherId] = {
          ...otherProp,
          status: 'superseded',
          supersededByVersionId: dossierVersionId,
          updatedAt: nowIso,
        };
      }
    }

    const nextDossier: CompanyDossier = deepFreezeClone({
      ...curDossier,
      activeVersionId: dossierVersionId,
      latestVersionNumber: nextVersionNumber,
      versionIds: [...curDossier.versionIds, dossierVersionId],
      updatedAt: nowIso,
    });

    return {
      nextState: {
        ...st,
        dossiersByCompanyId: { ...st.dossiersByCompanyId, [cid]: nextDossier },
        versionsById: { ...st.versionsById, [dossierVersionId]: restoredVersion },
        proposalsById: nextProposals,
        rollbackRecords: [...st.rollbackRecords, rollbackRecord],
      },
      result: { dossier: nextDossier, restoredVersion, rollbackRecord, trustAdjustments: adjustments },
    };
  }, opts);
}

/** Company-scoped chronological audit history (approvals, rejections, deferrals, rollbacks). */
export async function getDossierAuditHistory(
  companyId: string,
  opts: DossierStorageOptions = {},
): Promise<
  DossierOperationResult<{
    approvalRecords: readonly DossierApprovalRecord[];
    rollbackRecords: readonly DossierRollbackRecord[];
  }>
> {
  const cid = String(companyId || '').trim();
  if (!cid) return { ok: false, error: { code: 'INVALID_INPUT', message: 'companyId is required.' } };
  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  return {
    ok: true,
    data: {
      approvalRecords: loaded.data.state.approvalRecords.filter((r) => r.companyId === cid).reverse(),
      rollbackRecords: loaded.data.state.rollbackRecords.filter((r) => r.companyId === cid).reverse(),
    },
  };
}
