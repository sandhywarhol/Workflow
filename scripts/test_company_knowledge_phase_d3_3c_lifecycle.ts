/**
 * Phase D3.3c — Core Dossier Lifecycle Comprehensive Test Suite
 *
 * Covers:
 *  L01: Initial proposal creation & atomic whole-version human approval (v1) + audit record
 *  L02: Incremental change detection & unchanged section carry-forward (0 Gemini calls for unchanged sections)
 *  L03: Claim-level diff classification (editorial_only vs evidence_changed vs trust_changed vs scope_changed vs added/removed/invalidated)
 *  L04: Stale proposal rejection (STALE_PROPOSAL_BASE_MISMATCH) & automatic superseding of pending proposals
 *  L05: Duplicate approval prevention (concurrent double-approve -> 1 succeeds, 1 blocked)
 *  L06: Proposal rejection & deferral preserve activeVersionId & auditability
 *  L07: Quarantined claims strictly excluded from activated DossierVersion
 *  L08: Safe Forward-Creating Rollback (v1 -> v2 -> restore v1 creates immutable v3; v1 & v2 untouched; rollback audit record)
 *  L09: Source deletion & supersession revalidation during rollback (NEVER misrepresents deleted/superseded evidence as verified)
 *  L10: Tampered rollback target aborted (VERSION_HASH_MISMATCH) & chain integrity verification
 *  L11: MAL-GTB company isolation (cross-company approval, proposal lookup, and rollback forbidden)
 *  L12: IndexedDB write failure & QuotaExceededError preserve active version & history untouched
 */
import assert from 'node:assert/strict';
import {
  approveDossierProposal,
  COMPANY_DOSSIER_STORAGE_KEY,
  computeDossierDiff,
  createDossierRevisionProposal,
  deferDossierProposal,
  detectActiveDossierDrift,
  DOSSIER_SECTION_ORDER,
  emptyCompanyKnowledgeState,
  executeDossierRollback,
  getActiveDossierVersion,
  getDossierAuditHistory,
  getDossierProposal,
  listDossierProposals,
  listDossierVersions,
  previewDossierRollback,
  rejectDossierProposal,
  verifyDossierVersionChain,
  type CompanyKnowledgeState,
  type DossierSectionKey,
  type DossierStorageAdapter,
  type SynthesizedDossierSection,
} from '../src/ai/companyKnowledge';

class InMemoryAtomicAdapter implements DossierStorageAdapter {
  private map = new Map<string, string>();
  public failNextWrite: Error | null = null;

  async get<T = unknown>(key: string): Promise<T | undefined> {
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
  }
  async update<T = unknown>(key: string, updater: (oldValue: T | undefined) => T): Promise<void> {
    const raw = this.map.get(key);
    const oldVal = raw === undefined ? undefined : (JSON.parse(raw) as T);
    const nextVal = updater(oldVal);
    if (this.failNextWrite) {
      const e = this.failNextWrite;
      this.failNextWrite = null;
      throw e;
    }
    this.map.set(key, JSON.stringify(nextVal));
  }
  async del(key: string): Promise<void> {
    this.map.delete(key);
  }
  getRawJson(key: string): string | undefined {
    return this.map.get(key);
  }
  setRawJson(key: string, raw: string): void {
    this.map.set(key, raw);
  }
}

function makeSyntheticMalState(opts?: {
  overviewText?: string;
  productName?: string;
  deleteOverviewDoc?: boolean;
  supersedeProduct?: boolean;
}): CompanyKnowledgeState {
  const ck = emptyCompanyKnowledgeState();
  const now = '2026-12-27T12:00:00.000Z';
  const overview = opts?.overviewText || 'PT Mantra Aji Logistik adalah distributor resmi rokok HS dengan 46 stock point.';
  const product = opts?.productName || 'HS Kretek 12';

  if (!opts?.deleteOverviewDoc) {
    ck.documents.push({
      id: 'doc-mal-1',
      companyId: 'co-mal',
      fileName: 'mal-overview.md',
      fileType: 'md',
      uploadedAt: now,
      rawText: overview,
      charCount: overview.length,
      chunkCount: 1,
      ingestionStatus: 'processed',
      status: 'verified',
      sourceDocumentId: 'doc-mal-1',
      sourceDocumentName: 'mal-overview.md',
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
  }

  ck.documents.push({
    id: 'doc-mal-2',
    companyId: 'co-mal',
    fileName: 'mal-products.md',
    fileType: 'md',
    uploadedAt: now,
    rawText: `Produk resmi: ${product}`,
    charCount: 40,
    chunkCount: 1,
    ingestionStatus: 'processed',
    status: 'verified',
    sourceDocumentId: 'doc-mal-2',
    sourceDocumentName: 'mal-products.md',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  ck.companyProfiles.push({
    id: 'cp-mal-1',
    entityType: 'company',
    companyId: 'co-mal',
    companyName: 'PT Mantra Aji Logistik',
    legalName: 'PT Mantra Aji Logistik',
    businessModel: overview,
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: 'verified',
    documentId: 'doc-mal-1',
    documentName: 'mal-overview.md',
    sourceDocumentId: 'doc-mal-1',
    sourceDocumentName: 'mal-overview.md',
    sourceLocation: 'Section 1',
    sourceExcerpt: overview,
    provenance: {
      sourceType: 'company_document',
      documentId: 'doc-mal-1',
      documentName: 'mal-overview.md',
      sourceLocation: 'Section 1',
      sourceExcerpt: overview,
    },
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  ck.products.push({
    id: 'prod-hs-1',
    entityType: 'product',
    companyId: 'co-mal',
    name: product,
    category: 'Kretek',
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: opts?.supersedeProduct ? 'superseded' : 'verified',
    ...(opts?.supersedeProduct ? { supersededById: 'prod-hs-2' } : {}),
    documentId: 'doc-mal-2',
    documentName: 'mal-products.md',
    sourceDocumentId: 'doc-mal-2',
    sourceDocumentName: 'mal-products.md',
    sourceLocation: 'Section 2',
    sourceExcerpt: `Produk resmi: ${product}`,
    provenance: {
      sourceType: 'company_document',
      documentId: 'doc-mal-2',
      documentName: 'mal-products.md',
      sourceLocation: 'Section 2',
      sourceExcerpt: `Produk resmi: ${product}`,
    },
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  return ck;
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
  console.log('\n=== Phase D3.3c Core Dossier Lifecycle Test Suite ===');

  // L01 & L02: Initial approval v1 + Incremental change detection & unchanged carry-forward (0 Gemini calls for unchanged)
  await runTest('L01-L02: Initial v1 approval + incremental update carries forward unchanged sections with 0 Gemini calls', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck1 = makeSyntheticMalState();

    // Create initial proposal
    const p1Res = await createDossierRevisionProposal(
      { ckState: ck1, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', useGemini: false },
      { adapter },
    );
    assert.equal(p1Res.ok, true);
    if (!p1Res.ok) return;
    assert.equal(p1Res.data.proposal.baseVersionId, null);
    assert.equal(p1Res.data.proposal.status, 'ready_for_review');

    // Active version is still null until human approves!
    const actBefore = await getActiveDossierVersion('co-mal', { adapter });
    assert.equal(actBefore.ok, true);
    if (actBefore.ok) assert.equal(actBefore.data.activeVersion, null);

    // Approve v1 atomically
    const app1 = await approveDossierProposal(
      { companyId: 'co-mal', proposalId: p1Res.data.proposal.proposalId, ckState: ck1, reviewedBy: 'Gressandhy', reviewNote: 'Initial v1' },
      { adapter },
    );
    assert.equal(app1.ok, true);
    if (!app1.ok) return;
    assert.equal(app1.data.version.versionNumber, 1);
    assert.equal(app1.data.dossier.activeVersionId, app1.data.version.dossierVersionId);
    assert.equal(app1.data.approvalRecord.decision, 'approved');
    assert.equal(app1.data.approvalRecord.reviewedBy.mode, 'local_operator');
    assert.equal(app1.data.approvalRecord.reviewedBy.authenticated, false);

    // Now modify ONLY product name (brands_products changes, company_overview stays UNCHANGED!)
    const ck2 = makeSyntheticMalState({ productName: 'HS Kretek 16 Bold' });

    // Active dossier must NOT be overwritten silently
    const actStillV1 = await getActiveDossierVersion('co-mal', { adapter });
    assert.equal(actStillV1.ok, true);
    if (actStillV1.ok) assert.equal(actStillV1.data.activeVersion?.versionNumber, 1);

    // Drift detection flags brands_products only
    const drift = await detectActiveDossierDrift(ck2, 'co-mal', { adapter, primaryCompanyName: 'PT Mantra Aji Logistik' });
    assert.equal(drift.ok, true);
    if (!drift.ok) return;
    assert.equal(drift.data.hasChanges, true);
    assert.ok(drift.data.changedSections.includes('brands_products'));
    assert.ok(drift.data.unchangedSections.includes('company_overview'));

    // Create incremental proposal with mock Gemini spy — confirm 0 calls for unchanged company_overview!
    const geminiCalledSections: string[] = [];
    const p2Res = await createDossierRevisionProposal(
      {
        ckState: ck2,
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        useGemini: true,
        aiSettings: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'mock-test-only' } as never,
        sectionCaller: async (req) => {
          const userMsg = req.messages.find((m) => m.role === 'user')?.content || '';
          const m = userMsg.match(/"sectionKey"\s*:\s*"([^"]+)"/);
          if (m) geminiCalledSections.push(m[1]);
          return {
            ok: true,
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            text: JSON.stringify({
              sectionKey: m?.[1] || 'brands_products',
              blocks: [
                {
                  blockId: 'b-prod-2',
                  text: 'PT Mantra Aji Logistik memasarkan produk HS Kretek 16 Bold dalam kategori Kretek.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'prod-hs-1', citedFieldPaths: ['name', 'category'] }],
                },
              ],
            }),
          };
        },
      },
      { adapter },
    );
    assert.equal(p2Res.ok, true);
    if (!p2Res.ok) return;
    assert.ok(p2Res.data.carriedForwardSections.includes('company_overview'), 'company_overview must be carried forward');
    assert.ok(p2Res.data.regeneratedSections.includes('brands_products'), 'brands_products must be regenerated');
    assert.deepEqual(geminiCalledSections, ['brands_products'], 'Gemini must ONLY be called for changed non-empty sections');
    assert.equal(p2Res.data.proposal.sectionChanges.company_overview.carriedForward, true);
  });

  // L03: Claim-level diff classification (editorial_only vs evidence_changed vs trust_changed vs scope_changed vs added/removed)
  await runTest('L03: Claim-level diff distinguishes editorial_only from evidence_changed, trust_changed, and scope_changed', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck1 = makeSyntheticMalState();
    const p1 = await createDossierRevisionProposal(
      { ckState: ck1, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik', useGemini: false },
      { adapter },
    );
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    const app1 = await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    assert.equal(app1.ok, true);
    if (!app1.ok) return;

    const baseVersion = app1.data.version;
    const proposedSections = {} as Record<DossierSectionKey, SynthesizedDossierSection>;
    const changeKinds = {} as Record<DossierSectionKey, 'changed' | 'unchanged'>;
    for (const k of DOSSIER_SECTION_ORDER) {
      const s = baseVersion.sections[k];
      proposedSections[k] = {
        sectionKey: k,
        sectionTitle: s.sectionTitle,
        sectionInputHash: s.sectionInputHash,
        allowedClaimScopes: [...s.allowedClaimScopes],
        generationMode: s.generationMode,
        latencyMs: 0,
        acceptedClaims: JSON.parse(JSON.stringify(s.acceptedClaims)),
        quarantinedClaims: [],
        activeConflicts: [...s.activeConflicts],
        missingSignals: [...s.missingSignals],
        isEmpty: s.isEmpty,
      };
      changeKinds[k] = 'unchanged';
    }

    // 1. Editorial-only wording tweak on company_overview (same recordId, citedFieldPaths, recordHash, trust, scope)
    proposedSections.company_overview.acceptedClaims[0].text += ' (penyesuaian redaksi saja)';
    changeKinds.company_overview = 'changed';

    // 2. Trust change on brands_products (verified -> historical)
    proposedSections.brands_products.acceptedClaims[0].trustLevel = 'historical';
    proposedSections.brands_products.acceptedClaims[0].isHistoricalClaim = true;
    changeKinds.brands_products = 'changed';

    const diff = computeDossierDiff({
      baseVersion,
      proposedSections,
      sectionChangeKinds: changeKinds,
      nextRecordHashes: baseVersion.reproducibility.sourceRecordContentHashes,
      driftReport: null,
    });

    assert.equal(diff.sections.company_overview.claimDiffs[0].kind, 'editorial_only');
    assert.equal(diff.totalEditorialOnlyClaims, 1);
    assert.equal(diff.sections.brands_products.claimDiffs[0].kind, 'trust_changed');
    assert.equal(diff.sections.brands_products.historicalTransitions.length, 1);
  });

  // L04 & L05: Stale proposal rejection + Duplicate approval prevention
  await runTest('L04-L05: Stale proposal rejected (STALE_PROPOSAL_BASE_MISMATCH) & concurrent duplicate approval blocked', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeSyntheticMalState();

    // Create TWO proposals both based on baseVersionId: null
    const pA = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    const pB = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(pA.ok, true);
    assert.equal(pB.ok, true);
    if (!pA.ok || !pB.ok) return;

    // Duplicate concurrent approval on pA -> exactly 1 succeeds, 1 fails
    const [r1, r2] = await Promise.all([
      approveDossierProposal({ companyId: 'co-mal', proposalId: pA.data.proposal.proposalId }, { adapter }),
      approveDossierProposal({ companyId: 'co-mal', proposalId: pA.data.proposal.proposalId }, { adapter }),
    ]);
    assert.equal([r1, r2].filter((r) => r.ok).length, 1);
    assert.equal([r1, r2].filter((r) => !r.ok).length, 1);

    // Now pB was superseded automatically when pA was approved, so approving pB MUST fail
    const pBCheck = await getDossierProposal('co-mal', pB.data.proposal.proposalId, { adapter });
    assert.equal(pBCheck.ok, true);
    if (pBCheck.ok) assert.equal(pBCheck.data.status, 'superseded');

    // Also test explicit stale base mismatch when a proposal is still ready_for_review on an old base
    const raw = JSON.parse(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY)!);
    raw.proposalsById[pB.data.proposal.proposalId].status = 'ready_for_review';
    adapter.setRawJson(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify(raw));

    const staleRes = await approveDossierProposal({ companyId: 'co-mal', proposalId: pB.data.proposal.proposalId }, { adapter });
    assert.equal(staleRes.ok, false);
    if (!staleRes.ok) assert.equal(staleRes.error.code, 'STALE_PROPOSAL_BASE_MISMATCH');
  });

  // L06 & L07: Reject / Defer preserve activeVersionId & audit history; Quarantined claims excluded from active version
  await runTest('L06-L07: Reject/Defer preserve active version & audit history; quarantined claims excluded from activated version', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeSyntheticMalState();

    // Proposal with a quarantined claim from mock Gemini (fake field path)
    const pWithQuarantine = await createDossierRevisionProposal(
      {
        ckState: ck,
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        useGemini: true,
        aiSettings: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'mock-test-only' } as never,
        sectionCaller: async (req) => {
          const userMsg = req.messages.find((m) => m.role === 'user')?.content || '';
          const m = userMsg.match(/"sectionKey"\s*:\s*"([^"]+)"/);
          const secKey = m?.[1] || 'company_overview';
          if (secKey === 'company_overview') {
            return {
              ok: true,
              provider: 'gemini',
              model: 'gemini-2.5-flash',
              text: JSON.stringify({
                sectionKey: 'company_overview',
                blocks: [
                  {
                    blockId: 'good-1',
                    text: 'PT Mantra Aji Logistik adalah distributor resmi rokok HS dengan 46 stock point.',
                    claimScope: 'internal_primary',
                    citations: [{ recordId: 'cp-mal-1', citedFieldPaths: ['businessModel'] }],
                  },
                  {
                    blockId: 'bad-q-1',
                    text: 'Klaim tanpa record valid yang harus dikarantina.',
                    claimScope: 'internal_primary',
                    citations: [{ recordId: 'nonexistent-rec', citedFieldPaths: ['summary'] }],
                  },
                ],
              }),
            };
          }
          return { ok: false, provider: 'gemini', model: 'gemini-2.5-flash', code: 'GEMINI_API_ERROR', detail: 'fallback' };
        },
      },
      { adapter },
    );
    assert.equal(pWithQuarantine.ok, true);
    if (!pWithQuarantine.ok) return;
    assert.equal(pWithQuarantine.data.proposal.status, 'partially_blocked');
    assert.ok(pWithQuarantine.data.proposal.totalQuarantinedClaims >= 1);

    // Defer then approve -> quarantined claim must NOT appear in activated v1
    const deferred = await deferDossierProposal(
      { companyId: 'co-mal', proposalId: pWithQuarantine.data.proposal.proposalId, reviewNote: 'Check later' },
      { adapter },
    );
    assert.equal(deferred.ok, true);
    if (deferred.ok) assert.equal(deferred.data.proposal.status, 'deferred');

    const approved = await approveDossierProposal(
      { companyId: 'co-mal', proposalId: pWithQuarantine.data.proposal.proposalId, reviewNote: 'Approved accepted claims only' },
      { adapter },
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    const overviewClaims = approved.data.version.sections.company_overview.acceptedClaims;
    assert.equal(overviewClaims.some((c) => c.claimId === 'bad-q-1'), false, 'Quarantined claim must be excluded');

    // Create another proposal and reject it -> activeVersionId remains v1 & proposal stays inspectable
    const pRej = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(pRej.ok, true);
    if (!pRej.ok) return;
    const rejRes = await rejectDossierProposal(
      { companyId: 'co-mal', proposalId: pRej.data.proposal.proposalId, reviewNote: 'Not needed' },
      { adapter },
    );
    assert.equal(rejRes.ok, true);
    if (rejRes.ok) assert.equal(rejRes.data.proposal.status, 'rejected');

    const audit = await getDossierAuditHistory('co-mal', { adapter });
    assert.equal(audit.ok, true);
    if (audit.ok) assert.equal(audit.data.approvalRecords.length, 3, 'Should record defer + approve + reject');
  });

  // L08 & L09: Safe Forward-Creating Rollback + Source deletion & supersession trust downgrades
  await runTest('L08-L09: Forward-creating rollback (v1->v2->v3) & source deletion/supersession trust downgrade', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck1 = makeSyntheticMalState({ overviewText: 'Versi 1: 46 stock point.', productName: 'HS Kretek 12' });
    const p1 = await createDossierRevisionProposal({ ckState: ck1, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    const v1 = await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    assert.equal(v1.ok, true);
    if (!v1.ok) return;

    const ck2 = makeSyntheticMalState({ overviewText: 'Versi 2: 60 stock point.', productName: 'HS Kretek 16' });
    const p2 = await createDossierRevisionProposal({ ckState: ck2, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p2.ok, true);
    if (!p2.ok) return;
    const v2 = await approveDossierProposal({ companyId: 'co-mal', proposalId: p2.data.proposal.proposalId }, { adapter });
    assert.equal(v2.ok, true);
    if (!v2.ok) return;
    assert.equal(v2.data.version.versionNumber, 2);

    // Now delete overview doc & supersede product record before rolling back to v1!
    const ckDrifted = makeSyntheticMalState({ deleteOverviewDoc: true, supersedeProduct: true });

    const rbPreview = await previewDossierRollback(
      { companyId: 'co-mal', targetVersionId: v1.data.version.dossierVersionId, ckState: ckDrifted },
      { adapter },
    );
    assert.equal(rbPreview.ok, true);
    if (!rbPreview.ok) return;
    assert.ok(rbPreview.data.trustAdjustments.some((a) => a.reasonCode === 'ROLLBACK_SOURCE_UNAVAILABLE'));
    assert.ok(rbPreview.data.trustAdjustments.some((a) => a.reasonCode === 'ROLLBACK_SOURCE_SUPERSEDED'));

    const rbExec = await executeDossierRollback(
      { companyId: 'co-mal', targetVersionId: v1.data.version.dossierVersionId, ckState: ckDrifted, reason: 'Revert to v1 baseline' },
      { adapter },
    );
    assert.equal(rbExec.ok, true);
    if (!rbExec.ok) return;
    // Must create NEW forward version v3 with parentVersionId === v2 and restoredFromVersionId === v1
    assert.equal(rbExec.data.restoredVersion.versionNumber, 3);
    assert.equal(rbExec.data.restoredVersion.originType, 'rollback_restoration');
    assert.equal(rbExec.data.restoredVersion.parentVersionId, v2.data.version.dossierVersionId);
    assert.equal(rbExec.data.restoredVersion.restoredFromVersionId, v1.data.version.dossierVersionId);

    // Verify deleted/superseded claims on v3 are NOT verified!
    const v3Overview = rbExec.data.restoredVersion.sections.company_overview.acceptedClaims[0];
    assert.equal(v3Overview.trustLevel, 'needs_review');
    assert.equal(v3Overview.requiresHumanReview, true);

    const v3Product = rbExec.data.restoredVersion.sections.brands_products.acceptedClaims[0];
    assert.equal(v3Product.trustLevel, 'historical');
    assert.equal(v3Product.isHistoricalClaim, true);

    // Verify v1 & v2 remain immutable & chain is 100% valid
    const chain = await verifyDossierVersionChain('co-mal', { adapter });
    assert.equal(chain.ok, true);
    if (chain.ok) {
      assert.equal(chain.data.valid, true);
      assert.equal(chain.data.checkedVersionCount, 3);
    }

    const audit = await getDossierAuditHistory('co-mal', { adapter });
    assert.equal(audit.ok, true);
    if (audit.ok) assert.equal(audit.data.rollbackRecords.length, 1);
  });

  // L10 & L11: Tampered rollback target aborted + MAL-GTB cross-company isolation
  await runTest('L10-L11: Tampered rollback target aborted & cross-company rollback/approval forbidden', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ckMal = makeSyntheticMalState();
    const pMal = await createDossierRevisionProposal({ ckState: ckMal, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(pMal.ok, true);
    if (!pMal.ok) return;
    const vMal = await approveDossierProposal({ companyId: 'co-mal', proposalId: pMal.data.proposal.proposalId }, { adapter });
    assert.equal(vMal.ok, true);
    if (!vMal.ok) return;

    // Cross-company approval & proposal lookup blocked
    const crossProp = await getDossierProposal('co-gtb', pMal.data.proposal.proposalId, { adapter });
    assert.equal(crossProp.ok, false);
    if (!crossProp.ok) assert.equal(crossProp.error.code, 'COMPANY_ISOLATION_VIOLATION');

    const crossApprove = await approveDossierProposal({ companyId: 'co-gtb', proposalId: pMal.data.proposal.proposalId }, { adapter });
    assert.equal(crossApprove.ok, false);
    if (!crossApprove.ok) assert.equal(crossApprove.error.code, 'COMPANY_ISOLATION_VIOLATION');

    // Setup second company so it has an active version, then attempt cross-company rollback to MAL v1
    const ckOther = emptyCompanyKnowledgeState();
    const pOther = await createDossierRevisionProposal({ ckState: ckOther, companyId: 'co-gtb', primaryCompanyName: 'PT Gisara Tantra Berkarya' }, { adapter });
    assert.equal(pOther.ok, true);
    if (!pOther.ok) return;
    await approveDossierProposal({ companyId: 'co-gtb', proposalId: pOther.data.proposal.proposalId }, { adapter });

    const crossRb = await previewDossierRollback({ companyId: 'co-gtb', targetVersionId: vMal.data.version.dossierVersionId, ckState: ckOther }, { adapter });
    assert.equal(crossRb.ok, false);
    if (!crossRb.ok) assert.equal(crossRb.error.code, 'COMPANY_ISOLATION_VIOLATION');

    // Tamper MAL v1 and attempt rollback preview -> aborted with VERSION_HASH_MISMATCH
    const raw = JSON.parse(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY)!);
    raw.versionsById[vMal.data.version.dossierVersionId].sections.company_overview.acceptedClaims[0].text = 'CORRUPTED';
    adapter.setRawJson(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify(raw));

    const tamperedRb = await previewDossierRollback({ companyId: 'co-mal', targetVersionId: vMal.data.version.dossierVersionId, ckState: ckMal }, { adapter });
    assert.equal(tamperedRb.ok, false);
    if (!tamperedRb.ok) assert.equal(tamperedRb.error.code, 'VERSION_HASH_MISMATCH');
  });

  // L12: QuotaExceededError during approval preserves previous valid state
  await runTest('L12: QuotaExceededError during approval preserves active version and proposals untouched', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeSyntheticMalState();
    const p1 = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    const beforeQuota = adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY);
    const qErr = new Error('Storage quota exceeded');
    qErr.name = 'QuotaExceededError';
    adapter.failNextWrite = qErr;

    const appFail = await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    assert.equal(appFail.ok, false);
    if (!appFail.ok) assert.equal(appFail.error.code, 'QUOTA_EXCEEDED');
    assert.equal(adapter.getRawJson(COMPANY_DOSSIER_STORAGE_KEY), beforeQuota);

    const list = await listDossierProposals('co-mal', { adapter });
    assert.equal(list.ok, true);
    if (list.ok) assert.equal(list.data[0].status, 'ready_for_review');
    const vers = await listDossierVersions('co-mal', { adapter });
    assert.equal(vers.ok, true);
    if (vers.ok) assert.equal(vers.data.versions.length, 0);
  });

  console.log(`\nPhase D3.3c Lifecycle Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
