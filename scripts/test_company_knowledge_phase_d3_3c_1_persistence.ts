/**
 * Phase D3.3c.1 — Persistence Model & Immutable Version Store Test Suite
 *
 * Covers all 25+ required scenarios:
 *  1. Empty store initialization
 *  2. On-demand namespace creation (reads do NOT create namespace)
 *  3. Create first version (v1, parentVersionId: null, activeVersionId stays null)
 *  4. Create second version (v2)
 *  5. Parent version linkage
 *  6. Monotonic version numbering
 *  7. SHA-256 integrity (sectionContentHashes + versionIntegrityHash)
 *  8. Tampered snapshot detection (read & chain verification)
 *  9. Missing parent detection
 * 10. Broken chain detection
 * 11. Cycle detection
 * 12. Duplicate version ID detection
 * 13. Company isolation (company-scoped get & list)
 * 14. subjectCompanyKey isolation & MAL-GTB primary scope leakage rejection
 * 15. Cross-company parent rejection
 * 16. Storage read failure (structured error, no crash)
 * 17. Storage write failure (previous valid state preserved)
 * 18. QuotaExceededError handling (previous valid state preserved)
 * 19. SHA-256 unavailable (fail-closed)
 * 20. Company cleanup (company-scoped & orphan cleanup; other companies untouched)
 * 21. Cold restart persistence (simulated serialization across adapter restart)
 * 22. Existing Company Knowledge schema compatibility (`schemaVersion: 1` untouched)
 * 23. No API key / secret storage (rejected)
 * 24. No rawText storage (rejected)
 * 25. Concurrent writer behavior (single-transaction atomic CAS rejects losing writer without lost update)
 * 26. Corrupted state & invalid schema rejection (no silent recovery/overwrite)
 */
import assert from 'node:assert/strict';
import {
  buildCompanyDossierFactPacks,
  buildDeterministicCompanyDossier,
  COMPANY_DOSSIER_STORAGE_KEY,
  COMPANY_DOSSIER_STORE_SCHEMA_VERSION,
  createDossierVersion,
  createLocalOperatorIdentity,
  DOSSIER_SECTION_ORDER,
  emptyCompanyKnowledgeState,
  getDossierVersion,
  listDossierVersions,
  loadCompanyDossierStore,
  purgeCompanyDossierData,
  purgeOrphanCompanyDossierData,
  verifyDossierVersion,
  verifyDossierVersionChain,
  type CompanyKnowledgeState,
  type CreateDossierSectionInput,
  type DossierSectionKey,
  type DossierStorageAdapter,
  type DossierVersion,
} from '../src/ai/companyKnowledge';

class InMemoryAtomicAdapter implements DossierStorageAdapter {
  private map = new Map<string, string>();
  public writeCount = 0;
  public failNextRead: Error | null = null;
  public failNextWrite: Error | null = null;

  async get<T = unknown>(key: string): Promise<T | undefined> {
    if (this.failNextRead) {
      const e = this.failNextRead;
      this.failNextRead = null;
      throw e;
    }
    const raw = this.map.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  async set(key: string, value: unknown): Promise<void> {
    if (this.failNextWrite) {
      const e = this.failNextWrite;
      this.failNextWrite = null;
      throw e;
    }
    this.map.set(key, JSON.stringify(value));
    this.writeCount += 1;
  }

  async update<T = unknown>(key: string, updater: (oldValue: T | undefined) => T): Promise<void> {
    const raw = this.map.get(key);
    const oldVal = raw === undefined ? undefined : (JSON.parse(raw) as T);
    // Execute updater synchronously; if it throws, transaction aborts cleanly without mutating map
    const nextVal = updater(oldVal);
    if (this.failNextWrite) {
      const e = this.failNextWrite;
      this.failNextWrite = null;
      throw e;
    }
    this.map.set(key, JSON.stringify(nextVal));
    this.writeCount += 1;
  }

  async del(key: string): Promise<void> {
    this.map.delete(key);
  }

  hasKey(key: string): boolean {
    return this.map.has(key);
  }

  getRawJson(key: string): string | undefined {
    return this.map.get(key);
  }

  setRawJson(key: string, rawJson: string): void {
    this.map.set(key, rawJson);
  }

  /** Simulates a full Electron cold restart by reloading from serialized JSON snapshot */
  cloneAfterColdRestart(): InMemoryAtomicAdapter {
    const next = new InMemoryAtomicAdapter();
    for (const [k, v] of this.map.entries()) {
      next.map.set(k, v);
    }
    return next;
  }
}

function buildSyntheticCkState(companyId: string, companyName: string, summaryText: string): CompanyKnowledgeState {
  const ck = emptyCompanyKnowledgeState();
  const now = '2026-12-27T10:00:00.000Z';
  ck.documents.push({
    id: `doc-${companyId}-1`,
    companyId,
    fileName: `${companyId}-overview.md`,
    fileType: 'md',
    uploadedAt: now,
    rawText: `Full raw document text for ${companyName}: ${summaryText}`,
    charCount: 120,
    chunkCount: 1,
    ingestionStatus: 'processed',
    status: 'verified',
    sourceDocumentId: `doc-${companyId}-1`,
    sourceDocumentName: `${companyId}-overview.md`,
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  ck.companyProfiles.push({
    id: `cp-${companyId}`,
    companyId,
    companyName,
    legalName: companyName,
    businessModel: summaryText,
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: companyName,
    status: 'verified',
    sourceDocumentId: `doc-${companyId}-1`,
    sourceDocumentName: `${companyId}-overview.md`,
    sourceLocation: 'Section 1',
    sourceExcerpt: summaryText,
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  return ck;
}

async function buildValidatedSectionsFromCk(ck: CompanyKnowledgeState, companyId: string, companyName: string) {
  const draft = await buildDeterministicCompanyDossier(ck, companyId, { primaryCompanyName: companyName });
  const sections = {} as Record<DossierSectionKey, CreateDossierSectionInput>;
  for (const key of DOSSIER_SECTION_ORDER) {
    const sec = draft.sections[key];
    sections[key] = {
      sectionKey: key,
      sectionTitle: sec.sectionTitle,
      sectionInputHash: sec.sectionInputHash,
      allowedClaimScopes: [...sec.allowedClaimScopes],
      generationMode: sec.isEmpty ? 'deterministic_empty' : 'deterministic_fallback',
      acceptedClaims: sec.claims,
      activeConflicts: sec.activeConflicts,
      missingSignals: [...sec.missingSignals],
      isEmpty: sec.isEmpty,
    };
  }
  return { sections, reproducibility: draft.reproducibility };
}

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.stack || err.message : String(err));
  }
}

async function main() {
  console.log('\n=== Phase D3.3c.1 Persistence Model & Immutable Version Store Tests ===');

  // T01 & T02: Empty store initialization & On-demand namespace creation
  await runTest('T01-T02: Empty store initialization & on-demand namespace creation (reads do not write)', async () => {
    const adapter = new InMemoryAtomicAdapter();
    assert.equal(adapter.hasKey(COMPANY_DOSSIER_STORAGE_KEY), false);

    const loaded = await loadCompanyDossierStore({ adapter });
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.data.existed, false);
    assert.equal(loaded.data.state.dossierStoreSchemaVersion, COMPANY_DOSSIER_STORE_SCHEMA_VERSION);
    assert.equal(Object.keys(loaded.data.state.dossiersByCompanyId).length, 0);
    assert.equal(adapter.hasKey(COMPANY_DOSSIER_STORAGE_KEY), false, 'Read must not create dossier namespace');
    assert.equal(adapter.writeCount, 0);

    const listed = await listDossierVersions('co-mal', { adapter });
    assert.equal(listed.ok, true);
    if (!listed.ok) return;
    assert.equal(listed.data.dossier, null);
    assert.equal(listed.data.versions.length, 0);
    assert.equal(adapter.writeCount, 0);
  });

  // T03-T07: Create v1 & v2, parent linkage, monotonic numbering, SHA-256 integrity, non-auto-activation
  await runTest('T03-T07: Create v1 & v2, parent linkage, monotonic numbering, SHA-256 integrity, no auto-activation', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck1 = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS dengan 46 stock point.');
    const built1 = await buildValidatedSectionsFromCk(ck1, 'co-mal', 'PT Mantra Aji Logistik');

    const v1Res = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        parentVersionId: null,
        approvedBy: createLocalOperatorIdentity('Gressandhy'),
        sections: built1.sections,
        reproducibility: built1.reproducibility,
      },
      { adapter },
    );
    assert.equal(v1Res.ok, true);
    if (!v1Res.ok) return;
    assert.equal(adapter.hasKey(COMPANY_DOSSIER_STORAGE_KEY), true, 'Namespace created on-demand on first write');
    assert.equal(v1Res.data.version.versionNumber, 1);
    assert.equal(v1Res.data.version.parentVersionId, null);
    assert.equal(v1Res.data.version.approvedBy.mode, 'local_operator');
    assert.equal(v1Res.data.version.approvedBy.authenticated, false);
    assert.equal(v1Res.data.dossier.activeVersionId, null, 'D3.3c.1 must NEVER auto-activate activeVersionId');
    assert.equal(v1Res.data.version.versionIntegrityHash.length, 64);
    assert.equal(Object.isFrozen(v1Res.data.version), true);

    const ck2 = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS dengan 46 stock point dan 11 Area Office.');
    const built2 = await buildValidatedSectionsFromCk(ck2, 'co-mal', 'PT Mantra Aji Logistik');
    const v2Res = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        parentVersionId: v1Res.data.version.dossierVersionId,
        sections: built2.sections,
        reproducibility: built2.reproducibility,
      },
      { adapter },
    );
    assert.equal(v2Res.ok, true);
    if (!v2Res.ok) return;
    assert.equal(v2Res.data.version.versionNumber, 2);
    assert.equal(v2Res.data.version.parentVersionId, v1Res.data.version.dossierVersionId);
    assert.notEqual(v2Res.data.version.versionIntegrityHash, v1Res.data.version.versionIntegrityHash);
    assert.equal(v2Res.data.dossier.activeVersionId, null);

    const chainCheck = await verifyDossierVersionChain('co-mal', { adapter });
    assert.equal(chainCheck.ok, true);
    if (!chainCheck.ok) return;
    assert.equal(chainCheck.data.valid, true);
    assert.equal(chainCheck.data.checkedVersionCount, 2);
    assert.equal(chainCheck.data.issues.length, 0);

    const gotV1 = await getDossierVersion('co-mal', v1Res.data.version.dossierVersionId, { adapter });
    assert.equal(gotV1.ok, true);
  });

  // T08: Tampered snapshot detection
  await runTest('T08: Tampered snapshot detection on getDossierVersion & verifyDossierVersionChain (no auto-repair)', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const built = await buildValidatedSectionsFromCk(ck, 'co-mal', 'PT Mantra Aji Logistik');
    const v1 = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        parentVersionId: null,
        sections: built.sections,
        reproducibility: built.reproducibility,
      },
      { adapter },
    );
    assert.equal(v1.ok, true);
    if (!v1.ok) return;

    // Tamper directly with persisted JSON (modify claim text in company_overview)
    const rawState = JSON.parse(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY)!);
    const vid = v1.data.version.dossierVersionId;
    rawState.versionsById[vid].sections.company_overview.acceptedClaims[0].text = 'TAMPERED CLAIM TEXT';
    adapter.setRawJson(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify(rawState));

    const getRes = await getDossierVersion('co-mal', vid, { adapter });
    assert.equal(getRes.ok, false);
    if (getRes.ok) return;
    assert.equal(getRes.error.code, 'VERSION_HASH_MISMATCH');

    const chainRes = await verifyDossierVersionChain('co-mal', { adapter });
    assert.equal(chainRes.ok, true);
    if (!chainRes.ok) return;
    assert.equal(chainRes.data.valid, false);
    assert.ok(chainRes.data.issues.some((i) => i.code === 'SECTION_CONTENT_HASH_MISMATCH'));
    assert.ok(chainRes.data.issues.some((i) => i.code === 'VERSION_INTEGRITY_HASH_MISMATCH'));
  });

  // T09-T12: Missing parent, broken chain, cycle detection, duplicate version ID
  await runTest('T09-T12: Missing parent, broken chain, cycle detection, and duplicate version ID detection', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const built = await buildValidatedSectionsFromCk(ck, 'co-mal', 'PT Mantra Aji Logistik');

    const v1 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(v1.ok, true);
    if (!v1.ok) return;

    const v2 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: v1.data.version.dossierVersionId, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(v2.ok, true);
    if (!v2.ok) return;

    // T09: Missing parent in chain override
    const missingParentVer: DossierVersion = {
      ...v2.data.version,
      parentVersionId: 'dv-nonexistent-parent',
    };
    const rMissing = await verifyDossierVersionChain('co-mal', { versionsOverride: [v1.data.version, missingParentVer] });
    assert.equal(rMissing.ok, true);
    if (rMissing.ok) {
      assert.equal(rMissing.data.valid, false);
      assert.ok(rMissing.data.issues.some((i) => i.code === 'MISSING_PARENT_VERSION'));
    }

    // T10: Broken chain (v2 has null parent instead of v1)
    const brokenVer: DossierVersion = { ...v2.data.version, parentVersionId: null };
    const rBroken = await verifyDossierVersionChain('co-mal', { versionsOverride: [v1.data.version, brokenVer] });
    assert.equal(rBroken.ok, true);
    if (rBroken.ok) {
      assert.equal(rBroken.data.valid, false);
      assert.ok(rBroken.data.issues.some((i) => i.code === 'BROKEN_PARENT_LINK'));
    }

    // T11: Cycle detection (v1 -> v2 -> v1)
    const cycV1: DossierVersion = { ...v1.data.version, parentVersionId: v2.data.version.dossierVersionId };
    const rCycle = await verifyDossierVersionChain('co-mal', { versionsOverride: [cycV1, v2.data.version] });
    assert.equal(rCycle.ok, true);
    if (rCycle.ok) {
      assert.equal(rCycle.data.valid, false);
      assert.ok(rCycle.data.issues.some((i) => i.code === 'CYCLE_DETECTED'));
    }

    // T12: Duplicate version ID
    const rDup = await verifyDossierVersionChain('co-mal', { versionsOverride: [v1.data.version, v1.data.version] });
    assert.equal(rDup.ok, true);
    if (rDup.ok) {
      assert.equal(rDup.data.valid, false);
      assert.ok(rDup.data.issues.some((i) => i.code === 'DUPLICATE_VERSION_ID'));
    }
  });

  // T13-T15: Company isolation, subjectCompanyKey isolation, MAL-GTB scope leakage, cross-company parent rejection
  await runTest('T13-T15: Company isolation, subjectCompanyKey mismatch, MAL-GTB scope guard, cross-company parent rejection', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ckMal = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const builtMal = await buildValidatedSectionsFromCk(ckMal, 'co-mal', 'PT Mantra Aji Logistik');
    const malV1 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: builtMal.sections, reproducibility: builtMal.reproducibility },
      { adapter },
    );
    assert.equal(malV1.ok, true);
    if (!malV1.ok) return;

    const ckOther = buildSyntheticCkState('co-other', 'PT Contoh Lain', 'Perusahaan lain.');
    const builtOther = await buildValidatedSectionsFromCk(ckOther, 'co-other', 'PT Contoh Lain');

    // T13: Cross-company read blocked
    const crossGet = await getDossierVersion('co-other', malV1.data.version.dossierVersionId, { adapter });
    assert.equal(crossGet.ok, false);
    if (!crossGet.ok) assert.equal(crossGet.error.code, 'COMPANY_ISOLATION_VIOLATION');

    // T14a: subjectCompanyKey mismatch on same companyId blocked
    const wrongSubj = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Gisara Tantra Berkarya',
        subjectCompanyKey: 'primary:pt-gisara-tantra-berkarya',
        parentVersionId: malV1.data.version.dossierVersionId,
        sections: builtMal.sections,
        reproducibility: builtMal.reproducibility,
      },
      { adapter },
    );
    assert.equal(wrongSubj.ok, false);
    if (!wrongSubj.ok) assert.equal(wrongSubj.error.code, 'COMPANY_ISOLATION_VIOLATION');

    // T14b: GTB SOP leaked as internal_primary MAL rejected
    const leakedSections = structuredClone(builtMal.sections);
    leakedSections.sop_policies.acceptedClaims = [
      {
        claimId: 'leaked-gtb-sop',
        text: 'SOP Audit Kreator Internal GTB',
        claimScope: 'internal_primary',
        trustLevel: 'needs_review',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        isInference: false,
        isHistoricalClaim: false,
        requiresHumanReview: true,
        citations: [{ recordId: 'gtb-sop-1' }],
        supportingRecordIds: ['gtb-sop-1'],
        citedFieldPaths: ['summary'],
        validationIssues: [],
      },
    ];
    const leakRes = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        parentVersionId: malV1.data.version.dossierVersionId,
        sections: leakedSections,
        reproducibility: builtMal.reproducibility,
      },
      { adapter },
    );
    assert.equal(leakRes.ok, false);
    if (!leakRes.ok) assert.equal(leakRes.error.code, 'COMPANY_ISOLATION_VIOLATION');

    // T15: Cross-company parentVersionId rejected
    const crossParent = await createDossierVersion(
      {
        companyId: 'co-other',
        primaryCompanyName: 'PT Contoh Lain',
        parentVersionId: malV1.data.version.dossierVersionId,
        sections: builtOther.sections,
        reproducibility: builtOther.reproducibility,
      },
      { adapter },
    );
    assert.equal(crossParent.ok, false);
    if (!crossParent.ok) assert.equal(crossParent.error.code, 'COMPANY_ISOLATION_VIOLATION');
  });

  // T16-T19: Read failure, write failure, QuotaExceededError, SHA-256 unavailable
  await runTest('T16-T19: Storage read/write failures, QuotaExceededError, and fail-closed SHA-256 unavailable', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const built = await buildValidatedSectionsFromCk(ck, 'co-mal', 'PT Mantra Aji Logistik');

    // Create valid v1 first
    const v1 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(v1.ok, true);
    if (!v1.ok) return;
    const snapshotBeforeErrors = adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY);

    // T16: Read failure
    adapter.failNextRead = new Error('Simulated IDB read I/O error');
    const readFail = await loadCompanyDossierStore({ adapter });
    assert.equal(readFail.ok, false);
    if (!readFail.ok) assert.equal(readFail.error.code, 'READ_FAILED');

    // T17: Write failure preserves previous valid state
    adapter.failNextWrite = new Error('Simulated IDB write abort');
    const writeFail = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: v1.data.version.dossierVersionId, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(writeFail.ok, false);
    if (!writeFail.ok) assert.equal(writeFail.error.code, 'WRITE_FAILED');
    assert.equal(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY), snapshotBeforeErrors);

    // T18: QuotaExceededError preserves previous valid state
    const quotaErr = new Error('The quota has been exceeded.');
    quotaErr.name = 'QuotaExceededError';
    adapter.failNextWrite = quotaErr;
    const quotaFail = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: v1.data.version.dossierVersionId, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(quotaFail.ok, false);
    if (!quotaFail.ok) assert.equal(quotaFail.error.code, 'QUOTA_EXCEEDED');
    assert.equal(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY), snapshotBeforeErrors);

    // T19: SHA-256 unavailable fails closed
    const shaFail = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: v1.data.version.dossierVersionId, sections: built.sections, reproducibility: built.reproducibility },
      { adapter, hashOptions: { subtle: null } },
    );
    assert.equal(shaFail.ok, false);
    if (!shaFail.ok) assert.equal(shaFail.error.code, 'SHA256_UNAVAILABLE');

    const verShaFail = await verifyDossierVersion(v1.data.version, { hashOptions: { subtle: null } });
    assert.equal(verShaFail.valid, false);
    assert.ok(verShaFail.issues.some((i) => i.code === 'SHA256_UNAVAILABLE'));
  });

  // T20: Company cleanup (company-scoped & orphan cleanup)
  await runTest('T20: Company cleanup removes only deleted company dossier/versions and preserves active companies', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ckMal = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const ckDel = buildSyntheticCkState('co-delete-me', 'PT Hapus Saja', 'Perusahaan untuk dihapus.');
    const bMal = await buildValidatedSectionsFromCk(ckMal, 'co-mal', 'PT Mantra Aji Logistik');
    const bDel = await buildValidatedSectionsFromCk(ckDel, 'co-delete-me', 'PT Hapus Saja');

    const malV1 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: bMal.sections, reproducibility: bMal.reproducibility },
      { adapter },
    );
    const delV1 = await createDossierVersion(
      { companyId: 'co-delete-me', primaryCompanyName: 'PT Hapus Saja', parentVersionId: null, sections: bDel.sections, reproducibility: bDel.reproducibility },
      { adapter },
    );
    assert.equal(malV1.ok, true);
    assert.equal(delV1.ok, true);

    const purged = await purgeCompanyDossierData('co-delete-me', { adapter });
    assert.equal(purged.ok, true);
    if (!purged.ok) return;
    assert.equal(purged.data.removedCount, 2, 'Should remove 1 dossier root + 1 version');

    const delList = await listDossierVersions('co-delete-me', { adapter });
    assert.equal(delList.ok, true);
    if (delList.ok) assert.equal(delList.data.versions.length, 0);

    const malList = await listDossierVersions('co-mal', { adapter });
    assert.equal(malList.ok, true);
    if (malList.ok) assert.equal(malList.data.versions.length, 1);

    // Orphan cleanup keeps co-mal and removes unknown companies
    const orphanPurge = await purgeOrphanCompanyDossierData(['co-mal'], { adapter });
    assert.equal(orphanPurge.ok, true);
    if (orphanPurge.ok) assert.equal(orphanPurge.data.removedCount, 0);
  });

  // T21 & T22: Cold restart persistence & Company Knowledge schemaVersion 1 compatibility
  await runTest('T21-T22: Cold restart persistence & existing Company Knowledge schemaVersion 1 untouched', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    assert.equal(ck.schemaVersion, 1);
    const ckJsonBefore = JSON.stringify(ck);

    const built = await buildValidatedSectionsFromCk(ck, 'co-mal', 'PT Mantra Aji Logistik');
    const v1 = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: built.sections, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(v1.ok, true);
    if (!v1.ok) return;

    // Simulate cold restart
    const restartedAdapter = adapter.cloneAfterColdRestart();
    const reloaded = await getDossierVersion('co-mal', v1.data.version.dossierVersionId, { adapter: restartedAdapter });
    assert.equal(reloaded.ok, true);
    if (reloaded.ok) {
      assert.equal(reloaded.data.versionIntegrityHash, v1.data.version.versionIntegrityHash);
      assert.equal(reloaded.data.versionNumber, 1);
    }

    // Verify Company Knowledge state object was not mutated and remains schemaVersion: 1
    assert.equal(JSON.stringify(ck), ckJsonBefore);
    assert.equal(ck.schemaVersion, 1);
  });

  // T23 & T24: No API key / secret storage & No rawText storage
  await runTest('T23-T24: Rejects payloads containing Gemini API keys or rawText fields', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Distributor resmi rokok HS.');
    const built = await buildValidatedSectionsFromCk(ck, 'co-mal', 'PT Mantra Aji Logistik');

    // T23: API key pattern inside claim text
    const withSecret = structuredClone(built.sections);
    withSecret.company_overview.acceptedClaims[0].text = 'Leaked key AIzaSyD1234567890abcdefghijklmno';
    const resSecret = await createDossierVersion(
      { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: withSecret, reproducibility: built.reproducibility },
      { adapter },
    );
    assert.equal(resSecret.ok, false);
    if (!resSecret.ok) assert.equal(resSecret.error.code, 'FORBIDDEN_SECRET_OR_RAWTEXT');

    // T24: rawText property injected in payload
    const withRawText = structuredClone(built.sections) as unknown as Record<string, unknown>;
    (withRawText.company_overview as Record<string, unknown>).rawText = 'Entire 50,000-char source document text';
    const resRaw = await createDossierVersion(
      {
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        parentVersionId: null,
        sections: withRawText as unknown as Record<DossierSectionKey, CreateDossierSectionInput>,
        reproducibility: built.reproducibility,
      },
      { adapter },
    );
    assert.equal(resRaw.ok, false);
    if (!resRaw.ok) assert.equal(resRaw.error.code, 'FORBIDDEN_SECRET_OR_RAWTEXT');
  });

  // T25: Concurrent writer behavior (two writers racing for the same parentVersionId)
  await runTest('T25: Concurrent writer race protection (one succeeds, losing writer gets CONCURRENT_WRITE_CONFLICT)', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck1 = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Writer A version.');
    const ck2 = buildSyntheticCkState('co-mal', 'PT Mantra Aji Logistik', 'Writer B version.');
    const b1 = await buildValidatedSectionsFromCk(ck1, 'co-mal', 'PT Mantra Aji Logistik');
    const b2 = await buildValidatedSectionsFromCk(ck2, 'co-mal', 'PT Mantra Aji Logistik');

    // Launch two concurrent writes both targeting parentVersionId: null
    const [rA, rB] = await Promise.all([
      createDossierVersion(
        { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: b1.sections, reproducibility: b1.reproducibility },
        { adapter },
      ),
      createDossierVersion(
        { companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', parentVersionId: null, sections: b2.sections, reproducibility: b2.reproducibility },
        { adapter },
      ),
    ]);

    const successes = [rA, rB].filter((r) => r.ok);
    const failures = [rA, rB].filter((r) => !r.ok);
    assert.equal(successes.length, 1, 'Exactly one concurrent writer must win');
    assert.equal(failures.length, 1, 'Exactly one concurrent writer must be rejected');
    if (!failures[0].ok) {
      assert.equal(failures[0].error.code, 'CONCURRENT_WRITE_CONFLICT');
    }

    const listed = await listDossierVersions('co-mal', { adapter });
    assert.equal(listed.ok, true);
    if (listed.ok) assert.equal(listed.data.versions.length, 1);
  });

  // T26: Corrupted JSON/state & invalid schema rejected without silent overwrite
  await runTest('T26: Corrupted state & invalid schema return structured errors without overwriting', async () => {
    const adapter = new InMemoryAtomicAdapter();
    adapter.setRawJson(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify({ dossierStoreSchemaVersion: 999 }));
    const badSchema = await loadCompanyDossierStore({ adapter });
    assert.equal(badSchema.ok, false);
    if (!badSchema.ok) assert.equal(badSchema.error.code, 'INVALID_SCHEMA');

    adapter.setRawJson(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify({ dossierStoreSchemaVersion: 1, dossiersByCompanyId: 'broken' }));
    const corrupt = await loadCompanyDossierStore({ adapter });
    assert.equal(corrupt.ok, false);
    if (!corrupt.ok) assert.equal(corrupt.error.code, 'CORRUPTED_STATE');
  });

  console.log(`\nPhase D3.3c.1 Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
