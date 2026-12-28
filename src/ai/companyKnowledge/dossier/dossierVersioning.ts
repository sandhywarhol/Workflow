/**
 * Phase D3.3c.1 — Immutable Company Dossier Versioning & Cryptographic Chain Verification
 *
 * Implements:
 * - `createDossierVersion()` — builds canonical SHA-256 section content hashes + versionIntegrityHash,
 *   enforces company & subjectCompanyKey isolation, rejects secrets/rawText, and commits atomically
 *   via single-transaction IndexedDB compare-and-swap (NEVER auto-activates `activeVersionId`).
 * - `getDossierVersion()` — strictly company-scoped retrieval with fail-closed hash re-verification.
 * - `listDossierVersions()` — strictly company-scoped ordered version listing.
 * - `verifyDossierVersion()` — recomputes sectionContentHashes & versionIntegrityHash via SHA-256.
 * - `verifyDossierVersionChain()` — validates parent-child linkage, monotonic numbering, company &
 *   subjectCompanyKey consistency, duplicate IDs, cycles, missing parents, and tampered snapshots.
 */
import { normalizeSubjectCompanyKey } from '../storage';
import {
  canonicalJsonStringify,
  computeSha256Hex,
  type Sha256DigestOptions,
} from './dossierHash';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import {
  loadCompanyDossierStore,
  updateCompanyDossierStoreAtomic,
  type DossierStorageOptions,
} from './dossierStorage';
import {
  createLocalOperatorIdentity,
  type CompanyDossier,
  type DossierOperationResult,
  type DossierOperatorIdentity,
  type DossierVersion,
  type DossierVersionChainVerificationResult,
  type DossierVersionOriginType,
  type DossierVersionSectionSnapshot,
  type DossierVersionVerificationIssue,
  type DossierVersionVerificationResult,
} from './dossierStoreTypes';
import type { SectionGenerationMode } from './geminiDossierSynthesizer';
import {
  Sha256UnavailableError,
  type DossierClaimScope,
  type DossierFactPackConflict,
  type DossierReproducibilityMetadata,
  type DossierSectionKey,
  type ValidatedDossierClaim,
} from './types';

export interface CreateDossierSectionInput {
  sectionKey: DossierSectionKey;
  sectionTitle: string;
  sectionInputHash: string;
  allowedClaimScopes: DossierClaimScope[];
  generationMode: SectionGenerationMode;
  acceptedClaims: ValidatedDossierClaim[];
  activeConflicts: DossierFactPackConflict[];
  missingSignals: string[];
  isEmpty: boolean;
}

export interface CreateDossierVersionInput {
  companyId: string;
  primaryCompanyName: string;
  /** Optional explicit subjectCompanyKey; defaults deterministically to `primary:<normalized-name>`. */
  subjectCompanyKey?: string;
  /** Expected parent version ID (must be null for v1, or match latest persisted version for v2+). */
  parentVersionId: string | null;
  originType?: DossierVersionOriginType;
  restoredFromVersionId?: string;
  sourceProposalId?: string;
  approvedBy?: DossierOperatorIdentity | string;
  createdAt?: string;
  approvedAt?: string;
  /** Optional deterministic version ID override (normally auto-generated from versionNumber + hash). */
  dossierVersionId?: string;
  sections: Record<DossierSectionKey, CreateDossierSectionInput>;
  reproducibility: DossierReproducibilityMetadata;
}

export interface DossierVersioningOptions extends DossierStorageOptions {
  hashOptions?: Sha256DigestOptions;
}

// Secret & rawText guard patterns (defense in depth — dossier store must never contain secrets or rawText)
const FORBIDDEN_KEY_RE = /^(?:apiKey|geminiApiKey|openaiApiKey|authToken|accessToken|refreshToken|secret|password|rawText)$/i;
const GOOGLE_API_KEY_VALUE_RE = /\bAIza[0-9A-Za-z_-]{20,}\b/;

function scanForForbiddenKeysOrSecrets(value: unknown, path = 'root', depth = 0): string | null {
  if (depth > 14 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (GOOGLE_API_KEY_VALUE_RE.test(value)) {
      return `Detected API key pattern at ${path}`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = scanForForbiddenKeysOrSecrets(value[i], `${path}[${i}]`, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEY_RE.test(k)) {
        return `Forbidden field "${k}" detected at ${path}.${k}`;
      }
      const hit = scanForForbiddenKeysOrSecrets(v, `${path}.${k}`, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function deepCloneAndFreeze<T>(value: T): T {
  const cloned = JSON.parse(JSON.stringify(value)) as T;
  const freezeRec = (obj: unknown): void => {
    if (!obj || typeof obj !== 'object') return;
    Object.freeze(obj);
    if (Array.isArray(obj)) {
      for (const item of obj) freezeRec(item);
    } else {
      for (const v of Object.values(obj as Record<string, unknown>)) freezeRec(v);
    }
  };
  freezeRec(cloned);
  return cloned;
}

/**
 * Validates MAL–GTB / primary-vs-related scope boundary before persisting any version snapshot:
 * an `internal_primary` claim cannot attribute a different legal entity as its `subjectCompanyName`.
 */
function checkPrimaryScopeLeakage(
  sections: Record<DossierSectionKey, CreateDossierSectionInput>,
  primaryCompanyName: string,
): string | null {
  const expectedKey = normalizeSubjectCompanyKey(primaryCompanyName, 'primary');
  if (!expectedKey) return null;

  for (const secKey of DOSSIER_SECTION_ORDER) {
    const sec = sections[secKey];
    if (!sec) continue;
    for (const claim of sec.acceptedClaims || []) {
      if (claim.claimScope === 'internal_primary' && claim.subjectCompanyName) {
        const claimKey = normalizeSubjectCompanyKey(claim.subjectCompanyName, 'primary');
        if (claimKey && claimKey !== expectedKey) {
          return `Claim "${claim.claimId}" in section "${secKey}" marks "${claim.subjectCompanyName}" as internal_primary for "${primaryCompanyName}".`;
        }
      }
    }
  }
  return null;
}

/** Computes canonical SHA-256 content hash for one section snapshot (excluding `sectionContentHash` itself). */
export async function computeSectionContentHash(
  sec: Omit<DossierVersionSectionSnapshot, 'sectionContentHash'>,
  hashOpts?: Sha256DigestOptions,
): Promise<string> {
  const payload = {
    sectionKey: sec.sectionKey,
    sectionTitle: sec.sectionTitle,
    sectionInputHash: sec.sectionInputHash,
    allowedClaimScopes: [...sec.allowedClaimScopes],
    generationMode: sec.generationMode,
    acceptedClaims: sec.acceptedClaims,
    activeConflicts: sec.activeConflicts,
    missingSignals: [...sec.missingSignals],
    isEmpty: sec.isEmpty,
  };
  return computeSha256Hex(canonicalJsonStringify(payload), hashOpts);
}

/** Computes canonical SHA-256 integrity hash over an immutable DossierVersion (excluding `versionIntegrityHash`). */
export async function computeVersionIntegrityHash(
  version: Omit<DossierVersion, 'versionIntegrityHash'>,
  hashOpts?: Sha256DigestOptions,
): Promise<string> {
  const payload = {
    dossierVersionId: version.dossierVersionId,
    dossierId: version.dossierId,
    versionNumber: version.versionNumber,
    companyId: version.companyId,
    subjectCompanyKey: version.subjectCompanyKey,
    primaryCompanyName: version.primaryCompanyName,
    parentVersionId: version.parentVersionId,
    originType: version.originType,
    restoredFromVersionId: version.restoredFromVersionId ?? null,
    sourceProposalId: version.sourceProposalId ?? null,
    createdAt: version.createdAt,
    approvedAt: version.approvedAt,
    approvedBy: version.approvedBy,
    sectionInputHashes: version.sectionInputHashes,
    sectionContentHashes: version.sectionContentHashes,
    sections: version.sections,
    orderedSectionKeys: version.orderedSectionKeys,
    reproducibility: version.reproducibility,
    validationSummary: version.validationSummary,
  };
  return computeSha256Hex(canonicalJsonStringify(payload), hashOpts);
}

/**
 * Creates and atomically persists a new immutable `DossierVersion` for `companyId`.
 *
 * Guarantees:
 * - Pre-computes all SHA-256 hashes (fail-closed) BEFORE entering the IndexedDB `readwrite` transaction.
 * - Inside ONE atomic `readwrite` transaction, verifies company isolation, `subjectCompanyKey` consistency,
 *   parent-child linkage, duplicate version IDs, and concurrent writer state (`CONCURRENT_WRITE_CONFLICT`).
 * - NEVER auto-activates `activeVersionId` (activation is reserved for D3.3c.3 human approval).
 */
export async function createDossierVersion(
  input: CreateDossierVersionInput,
  opts: DossierVersioningOptions = {},
): Promise<DossierOperationResult<{ dossier: CompanyDossier; version: DossierVersion }>> {
  const companyId = String(input.companyId || '').trim();
  const primaryCompanyName = String(input.primaryCompanyName || '').trim();
  if (!companyId || !primaryCompanyName) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'companyId and primaryCompanyName are required to create a DossierVersion.',
      },
    };
  }

  const subjectCompanyKey =
    String(input.subjectCompanyKey || '').trim() ||
    normalizeSubjectCompanyKey(primaryCompanyName, 'primary') ||
    '';
  if (!subjectCompanyKey) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'Unable to derive a valid subjectCompanyKey.',
        companyId,
      },
    };
  }

  // 1. Verify all 13 sections are present
  for (const secKey of DOSSIER_SECTION_ORDER) {
    if (!input.sections || !input.sections[secKey]) {
      return {
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: `Missing required dossier section "${secKey}".`,
          companyId,
        },
      };
    }
  }

  // 2. Reject any secrets, API keys, or rawText fields
  const forbiddenHit = scanForForbiddenKeysOrSecrets(input);
  if (forbiddenHit) {
    return {
      ok: false,
      error: {
        code: 'FORBIDDEN_SECRET_OR_RAWTEXT',
        message: `Refused to persist dossier version: ${forbiddenHit}`,
        companyId,
      },
    };
  }

  // 3. Enforce primary-vs-related scope boundary (e.g., GTB cannot be stored as internal_primary MAL)
  const scopeLeak = checkPrimaryScopeLeakage(input.sections, primaryCompanyName);
  if (scopeLeak) {
    return {
      ok: false,
      error: {
        code: 'COMPANY_ISOLATION_VIOLATION',
        message: scopeLeak,
        companyId,
      },
    };
  }

  // 4. Read current store to determine next versionNumber & validate parent before hashing
  const preLoad = await loadCompanyDossierStore(opts);
  if (!preLoad.ok) return preLoad;

  const existingDossier = preLoad.data.state.dossiersByCompanyId[companyId];
  const expectedParentId =
    existingDossier && existingDossier.versionIds.length > 0
      ? existingDossier.versionIds[existingDossier.versionIds.length - 1]
      : null;

  if (existingDossier && existingDossier.subjectCompanyKey !== subjectCompanyKey) {
    return {
      ok: false,
      error: {
        code: 'COMPANY_ISOLATION_VIOLATION',
        message: `subjectCompanyKey mismatch for company "${companyId}": expected "${existingDossier.subjectCompanyKey}", got "${subjectCompanyKey}".`,
        companyId,
      },
    };
  }

  // Cross-company parent check
  if (input.parentVersionId !== null) {
    const parentVer = preLoad.data.state.versionsById[input.parentVersionId];
    if (!parentVer) {
      return {
        ok: false,
        error: {
          code: 'CHAIN_INTEGRITY_FAILED',
          message: `Referenced parentVersionId "${input.parentVersionId}" does not exist.`,
          companyId,
          versionId: input.parentVersionId,
        },
      };
    }
    if (parentVer.companyId !== companyId || parentVer.subjectCompanyKey !== subjectCompanyKey) {
      return {
        ok: false,
        error: {
          code: 'COMPANY_ISOLATION_VIOLATION',
          message: `Cross-company parentVersionId "${input.parentVersionId}" is forbidden.`,
          companyId,
          versionId: input.parentVersionId,
        },
      };
    }
  }

  if (input.parentVersionId !== expectedParentId) {
    return {
      ok: false,
      error: {
        code: 'CONCURRENT_WRITE_CONFLICT',
        message: `parentVersionId mismatch: expected "${expectedParentId ?? 'null'}", got "${input.parentVersionId ?? 'null'}".`,
        companyId,
      },
    };
  }

  const nextVersionNumber = existingDossier ? existingDossier.latestVersionNumber + 1 : 1;
  const dossierId = existingDossier ? existingDossier.dossierId : `dossier-${companyId}`;
  const nowIso = new Date().toISOString();
  const createdAt = input.createdAt || nowIso;
  const approvedAt = input.approvedAt || nowIso;
  const approvedBy: DossierOperatorIdentity =
    typeof input.approvedBy === 'object' && input.approvedBy
      ? createLocalOperatorIdentity(input.approvedBy.label)
      : createLocalOperatorIdentity(typeof input.approvedBy === 'string' ? input.approvedBy : undefined);

  // 5. Compute authoritative SHA-256 hashes (fail-closed) BEFORE entering IndexedDB transaction
  let sectionsRecord: Record<DossierSectionKey, DossierVersionSectionSnapshot>;
  let sectionInputHashes: Record<DossierSectionKey, string>;
  let sectionContentHashes: Record<DossierSectionKey, string>;
  let versionIntegrityHash: string;
  let dossierVersionId: string;

  try {
    const builtSections = {} as Record<DossierSectionKey, DossierVersionSectionSnapshot>;
    const builtInputHashes = {} as Record<DossierSectionKey, string>;
    const builtContentHashes = {} as Record<DossierSectionKey, string>;

    for (const secKey of DOSSIER_SECTION_ORDER) {
      const s = input.sections[secKey];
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

    const idSeedHash = await computeSha256Hex(
      canonicalJsonStringify({
        companyId,
        versionNumber: nextVersionNumber,
        parentVersionId: input.parentVersionId,
        sectionContentHashes: builtContentHashes,
        createdAt,
      }),
      opts.hashOptions,
    );
    dossierVersionId =
      String(input.dossierVersionId || '').trim() ||
      `dv-${companyId}-v${nextVersionNumber}-${idSeedHash.slice(0, 12)}`;

    const unsignedVersion: Omit<DossierVersion, 'versionIntegrityHash'> = {
      dossierVersionId,
      dossierId,
      versionNumber: nextVersionNumber,
      companyId,
      subjectCompanyKey,
      primaryCompanyName,
      parentVersionId: input.parentVersionId,
      originType: input.originType || (nextVersionNumber === 1 ? 'initial_approval' : 'incremental_approval'),
      ...(input.restoredFromVersionId ? { restoredFromVersionId: input.restoredFromVersionId } : {}),
      ...(input.sourceProposalId ? { sourceProposalId: input.sourceProposalId } : {}),
      createdAt,
      approvedAt,
      approvedBy,
      sectionInputHashes,
      sectionContentHashes,
      sections: sectionsRecord,
      orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
      reproducibility: input.reproducibility,
      validationSummary: input.reproducibility.validationResult,
    };

    versionIntegrityHash = await computeVersionIntegrityHash(unsignedVersion, opts.hashOptions);
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return {
        ok: false,
        error: {
          code: 'SHA256_UNAVAILABLE',
          message: err.message,
          companyId,
        },
      };
    }
    return {
      ok: false,
      error: {
        code: 'WRITE_FAILED',
        message: err instanceof Error ? err.message : String(err),
        companyId,
      },
    };
  }

  const finalVersion: DossierVersion = deepCloneAndFreeze({
    dossierVersionId,
    dossierId,
    versionNumber: nextVersionNumber,
    companyId,
    subjectCompanyKey,
    primaryCompanyName,
    parentVersionId: input.parentVersionId,
    originType: input.originType || (nextVersionNumber === 1 ? 'initial_approval' : 'incremental_approval'),
    ...(input.restoredFromVersionId ? { restoredFromVersionId: input.restoredFromVersionId } : {}),
    ...(input.sourceProposalId ? { sourceProposalId: input.sourceProposalId } : {}),
    createdAt,
    approvedAt,
    approvedBy,
    sectionInputHashes,
    sectionContentHashes,
    sections: sectionsRecord,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    reproducibility: input.reproducibility,
    validationSummary: input.reproducibility.validationResult,
    versionIntegrityHash,
  });

  // 6. Atomic single-transaction compare-and-swap commit in IndexedDB
  return updateCompanyDossierStoreAtomic<{ dossier: CompanyDossier; version: DossierVersion }>((currentState) => {
    const curDossier = currentState.dossiersByCompanyId[companyId];
    const curHeadId =
      curDossier && curDossier.versionIds.length > 0
        ? curDossier.versionIds[curDossier.versionIds.length - 1]
        : null;

    // Re-check inside the atomic transaction to prevent lost updates from concurrent writers
    if (curHeadId !== input.parentVersionId) {
      return {
        abort: {
          code: 'CONCURRENT_WRITE_CONFLICT',
          message: `Concurrent write detected for company "${companyId}": head version changed from "${input.parentVersionId ?? 'null'}" to "${curHeadId ?? 'null'}".`,
          companyId,
        },
      };
    }

    if (curDossier && curDossier.subjectCompanyKey !== subjectCompanyKey) {
      return {
        abort: {
          code: 'COMPANY_ISOLATION_VIOLATION',
          message: `subjectCompanyKey mismatch inside atomic commit for company "${companyId}".`,
          companyId,
        },
      };
    }

    if (currentState.versionsById[dossierVersionId]) {
      return {
        abort: {
          code: 'DUPLICATE_VERSION_ID',
          message: `Dossier version ID "${dossierVersionId}" already exists; immutable versions cannot be overwritten.`,
          companyId,
          versionId: dossierVersionId,
        },
      };
    }

    const nextDossier: CompanyDossier = deepCloneAndFreeze({
      dossierId: curDossier ? curDossier.dossierId : dossierId,
      companyId,
      subjectCompanyKey,
      primaryCompanyName,
      // D3.3c.1 strict scope: NEVER auto-activate activeVersionId (preserve existing value, default null)
      activeVersionId: curDossier ? curDossier.activeVersionId : null,
      latestVersionNumber: nextVersionNumber,
      versionIds: [...(curDossier ? curDossier.versionIds : []), dossierVersionId],
      proposalIds: [...(curDossier ? curDossier.proposalIds : [])],
      createdAt: curDossier ? curDossier.createdAt : createdAt,
      updatedAt: nowIso,
    });

    return {
      nextState: {
        ...currentState,
        dossiersByCompanyId: {
          ...currentState.dossiersByCompanyId,
          [companyId]: nextDossier,
        },
        versionsById: {
          ...currentState.versionsById,
          [dossierVersionId]: finalVersion,
        },
      },
      result: { dossier: nextDossier, version: finalVersion },
    };
  }, opts);
}

/**
 * Re-verifies a single `DossierVersion` snapshot by recomputing all 13 `sectionContentHashes`
 * and `versionIntegrityHash` with fail-closed SHA-256. Never mutates or auto-repairs.
 */
export async function verifyDossierVersion(
  version: DossierVersion,
  opts: { hashOptions?: Sha256DigestOptions } = {},
): Promise<DossierVersionVerificationResult> {
  const issues: DossierVersionVerificationIssue[] = [];
  if (!version || typeof version !== 'object' || !version.dossierVersionId) {
    return {
      valid: false,
      versionId: String(version?.dossierVersionId || ''),
      issues: [{ code: 'INVALID_VERSION_SHAPE', message: 'DossierVersion object is invalid or missing dossierVersionId.' }],
    };
  }

  try {
    for (const secKey of DOSSIER_SECTION_ORDER) {
      const sec = version.sections?.[secKey];
      if (!sec) {
        issues.push({
          code: 'MISSING_SECTION',
          versionId: version.dossierVersionId,
          sectionKey: secKey,
          message: `Missing section "${secKey}" in version "${version.dossierVersionId}".`,
        });
        continue;
      }
      const { sectionContentHash: storedSecHash, ...secWithoutHash } = sec;
      const recomputedSecHash = await computeSectionContentHash(secWithoutHash, opts.hashOptions);
      if (recomputedSecHash !== storedSecHash || version.sectionContentHashes?.[secKey] !== recomputedSecHash) {
        issues.push({
          code: 'SECTION_CONTENT_HASH_MISMATCH',
          versionId: version.dossierVersionId,
          sectionKey: secKey,
          message: `Section "${secKey}" content hash mismatch in version "${version.dossierVersionId}" (snapshot may have been tampered with).`,
        });
      }
    }

    const { versionIntegrityHash: storedVersionHash, ...unsignedVersion } = version;
    const computedIntegrityHash = await computeVersionIntegrityHash(unsignedVersion, opts.hashOptions);
    if (computedIntegrityHash !== storedVersionHash) {
      issues.push({
        code: 'VERSION_INTEGRITY_HASH_MISMATCH',
        versionId: version.dossierVersionId,
        message: `Version integrity hash mismatch for "${version.dossierVersionId}".`,
      });
    }

    return {
      valid: issues.length === 0,
      versionId: version.dossierVersionId,
      computedIntegrityHash,
      issues,
    };
  } catch (err) {
    if (err instanceof Sha256UnavailableError) {
      return {
        valid: false,
        versionId: version.dossierVersionId,
        issues: [{ code: 'SHA256_UNAVAILABLE', versionId: version.dossierVersionId, message: err.message }],
      };
    }
    return {
      valid: false,
      versionId: version.dossierVersionId,
      issues: [
        {
          code: 'INVALID_VERSION_SHAPE',
          versionId: version.dossierVersionId,
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

/**
 * Strictly company-scoped retrieval of a single immutable `DossierVersion`.
 * Re-verifies SHA-256 integrity on read and returns frozen snapshot or structured error.
 */
export async function getDossierVersion(
  companyId: string,
  dossierVersionId: string,
  opts: DossierVersioningOptions = {},
): Promise<DossierOperationResult<DossierVersion>> {
  const cid = String(companyId || '').trim();
  const vid = String(dossierVersionId || '').trim();
  if (!cid || !vid) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'companyId and dossierVersionId are required.' },
    };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const version = loaded.data.state.versionsById[vid];
  if (!version) {
    return {
      ok: false,
      error: {
        code: 'VERSION_NOT_FOUND',
        message: `Dossier version "${vid}" was not found.`,
        companyId: cid,
        versionId: vid,
      },
    };
  }

  // Strict company isolation: never expose another company's version
  if (version.companyId !== cid) {
    return {
      ok: false,
      error: {
        code: 'COMPANY_ISOLATION_VIOLATION',
        message: `Dossier version "${vid}" does not belong to company "${cid}".`,
        companyId: cid,
        versionId: vid,
      },
    };
  }

  const verification = await verifyDossierVersion(version, { hashOptions: opts.hashOptions });
  if (!verification.valid) {
    const hasShaErr = verification.issues.some((i) => i.code === 'SHA256_UNAVAILABLE');
    return {
      ok: false,
      error: {
        code: hasShaErr ? 'SHA256_UNAVAILABLE' : 'VERSION_HASH_MISMATCH',
        message: verification.issues.map((i) => i.message).join(' | '),
        companyId: cid,
        versionId: vid,
      },
    };
  }

  return { ok: true, data: deepCloneAndFreeze(version) };
}

/**
 * Strictly company-scoped listing of all persisted versions for `companyId` in chronological order.
 */
export async function listDossierVersions(
  companyId: string,
  opts: DossierVersioningOptions = {},
): Promise<DossierOperationResult<{ dossier: CompanyDossier | null; versions: readonly DossierVersion[] }>> {
  const cid = String(companyId || '').trim();
  if (!cid) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'companyId is required.' },
    };
  }

  const loaded = await loadCompanyDossierStore(opts);
  if (!loaded.ok) return loaded;

  const dossier = loaded.data.state.dossiersByCompanyId[cid] || null;
  if (!dossier) {
    return { ok: true, data: { dossier: null, versions: [] } };
  }

  const versions: DossierVersion[] = [];
  for (const vid of dossier.versionIds) {
    const ver = loaded.data.state.versionsById[vid];
    if (ver && ver.companyId === cid) {
      versions.push(deepCloneAndFreeze(ver));
    }
  }
  return {
    ok: true,
    data: {
      dossier: deepCloneAndFreeze(dossier),
      versions,
    },
  };
}

/**
 * Verifies full version chain integrity for a company without mutating or auto-repairing state.
 * Checks:
 * - Duplicate version IDs
 * - Missing parent versions
 * - Parent-child linkage & cycle detection
 * - Monotonic version numbers (1, 2, 3, ...)
 * - Company ID & subjectCompanyKey consistency
 * - Section content hashes & version integrity hashes (SHA-256 fail-closed)
 */
export async function verifyDossierVersionChain(
  companyId: string,
  opts: DossierVersioningOptions & { versionsOverride?: readonly DossierVersion[] } = {},
): Promise<DossierOperationResult<DossierVersionChainVerificationResult>> {
  const cid = String(companyId || '').trim();
  if (!cid) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'companyId is required.' },
    };
  }

  let orderedVersions: readonly DossierVersion[];
  let expectedSubjectKey: string | undefined;

  if (opts.versionsOverride) {
    orderedVersions = opts.versionsOverride;
    expectedSubjectKey = orderedVersions[0]?.subjectCompanyKey;
  } else {
    const loaded = await loadCompanyDossierStore(opts);
    if (!loaded.ok) return loaded;

    const dossier = loaded.data.state.dossiersByCompanyId[cid];
    if (!dossier) {
      return {
        ok: true,
        data: { valid: true, companyId: cid, checkedVersionCount: 0, issues: [] },
      };
    }

    expectedSubjectKey = dossier.subjectCompanyKey;
    const issues: DossierVersionVerificationIssue[] = [];
    const seenIds = new Set<string>();
    const list: DossierVersion[] = [];

    for (const vid of dossier.versionIds) {
      if (seenIds.has(vid)) {
        issues.push({
          code: 'DUPLICATE_VERSION_ID',
          versionId: vid,
          message: `Duplicate version ID "${vid}" in dossier.versionIds for company "${cid}".`,
        });
        continue;
      }
      seenIds.add(vid);
      const ver = loaded.data.state.versionsById[vid];
      if (!ver) {
        issues.push({
          code: 'MISSING_PARENT_VERSION',
          versionId: vid,
          message: `Version "${vid}" listed in dossier.versionIds is missing from versionsById.`,
        });
        continue;
      }
      list.push(ver);
    }

    if (issues.length > 0) {
      const subResult = await verifyOrderedVersionsArray(cid, expectedSubjectKey, list, opts.hashOptions);
      return {
        ok: true,
        data: {
          valid: false,
          companyId: cid,
          subjectCompanyKey: expectedSubjectKey,
          checkedVersionCount: list.length,
          issues: [...issues, ...subResult.issues],
        },
      };
    }
    orderedVersions = list;
  }

  const res = await verifyOrderedVersionsArray(cid, expectedSubjectKey, orderedVersions, opts.hashOptions);
  return { ok: true, data: res };
}

async function verifyOrderedVersionsArray(
  companyId: string,
  expectedSubjectKey: string | undefined,
  versions: readonly DossierVersion[],
  hashOptions?: Sha256DigestOptions,
): Promise<DossierVersionChainVerificationResult> {
  const issues: DossierVersionVerificationIssue[] = [];
  const byId = new Map<string, DossierVersion>();

  // 1. Duplicate ID check & index
  for (const v of versions) {
    if (byId.has(v.dossierVersionId)) {
      issues.push({
        code: 'DUPLICATE_VERSION_ID',
        versionId: v.dossierVersionId,
        message: `Duplicate version ID "${v.dossierVersionId}" in version chain.`,
      });
    } else {
      byId.set(v.dossierVersionId, v);
    }
  }

  // 2. Cycle detection via parentVersionId walk
  for (const v of versions) {
    const visited = new Set<string>([v.dossierVersionId]);
    let cursor = v.parentVersionId;
    while (cursor) {
      if (visited.has(cursor)) {
        issues.push({
          code: 'CYCLE_DETECTED',
          versionId: v.dossierVersionId,
          message: `Cycle detected in parentVersionId chain involving "${cursor}".`,
        });
        break;
      }
      visited.add(cursor);
      const parent = byId.get(cursor);
      if (!parent) break;
      cursor = parent.parentVersionId;
    }
  }

  // 3. Sequential checks: companyId, subjectCompanyKey, monotonic numbering, parent linkage, SHA-256 integrity
  const rootSubjectKey = expectedSubjectKey || versions[0]?.subjectCompanyKey;
  for (let i = 0; i < versions.length; i++) {
    const v = versions[i];
    const expectedNum = i + 1;

    if (v.companyId !== companyId) {
      issues.push({
        code: 'COMPANY_ID_MISMATCH',
        versionId: v.dossierVersionId,
        message: `Version "${v.dossierVersionId}" belongs to company "${v.companyId}", expected "${companyId}".`,
      });
    }
    if (rootSubjectKey && v.subjectCompanyKey !== rootSubjectKey) {
      issues.push({
        code: 'SUBJECT_COMPANY_KEY_MISMATCH',
        versionId: v.dossierVersionId,
        message: `Version "${v.dossierVersionId}" has subjectCompanyKey "${v.subjectCompanyKey}", expected "${rootSubjectKey}".`,
      });
    }
    if (v.versionNumber !== expectedNum) {
      issues.push({
        code: 'NON_MONOTONIC_VERSION_NUMBER',
        versionId: v.dossierVersionId,
        message: `Version "${v.dossierVersionId}" has versionNumber ${v.versionNumber}, expected ${expectedNum}.`,
      });
    }
    if (i === 0) {
      if (v.parentVersionId !== null) {
        const missing = !byId.has(v.parentVersionId);
        issues.push({
          code: missing ? 'MISSING_PARENT_VERSION' : 'BROKEN_PARENT_LINK',
          versionId: v.dossierVersionId,
          message: `Initial version "${v.dossierVersionId}" must have parentVersionId null, found "${v.parentVersionId}".`,
        });
      }
    } else {
      const prev = versions[i - 1];
      if (v.parentVersionId === null) {
        issues.push({
          code: 'BROKEN_PARENT_LINK',
          versionId: v.dossierVersionId,
          message: `Version "${v.dossierVersionId}" (v${v.versionNumber}) has null parentVersionId; expected "${prev.dossierVersionId}".`,
        });
      } else if (!byId.has(v.parentVersionId)) {
        issues.push({
          code: 'MISSING_PARENT_VERSION',
          versionId: v.dossierVersionId,
          message: `Parent version "${v.parentVersionId}" referenced by "${v.dossierVersionId}" is missing.`,
        });
      } else if (v.parentVersionId !== prev.dossierVersionId) {
        issues.push({
          code: 'BROKEN_PARENT_LINK',
          versionId: v.dossierVersionId,
          message: `Version "${v.dossierVersionId}" links to "${v.parentVersionId}" instead of immediate predecessor "${prev.dossierVersionId}".`,
        });
      }
    }

    const verCheck = await verifyDossierVersion(v, { hashOptions });
    if (!verCheck.valid) {
      issues.push(...verCheck.issues);
    }
  }

  return {
    valid: issues.length === 0,
    companyId,
    subjectCompanyKey: rootSubjectKey,
    checkedVersionCount: versions.length,
    issues,
  };
}
