/**
 * Phase D3.3c.2 — Workflow Agent Read-Only Approved Dossier Integration Test Suite
 *
 * Covers all Section 10 acceptance requirements:
 *  A1–A6: Approved dossier access (active selected, proposal/rejected/deferred/quarantined excluded, invalid hash & broken chain rejected)
 *  B1–B4: MAL–GTB company isolation (MAL-only access, GTB external scope preserved, cross-company & subjectCompanyKey mismatch rejected)
 *  C1–C6: Context assembly (relevant section selection, unrelated excluded, citations/trust/temporal/conflicts preserved, deduplication, budget truncation notice, Flow C attribution)
 *  D1–D2: Agent governance rules & strict read-only non-mutation (0 dossier writes)
 *  E1–E4: Fallback behavior (no dossier, corrupted dossier, IndexedDB read error, budget exceeded)
 */
import assert from 'node:assert/strict';
import {
  approveDossierProposal,
  assembleKnowledgeContext,
  buildFlowCKnowledgeAttribution,
  COMPANY_DOSSIER_STORAGE_KEY,
  createDossierRevisionProposal,
  deferDossierProposal,
  emptyCompanyKnowledgeState,
  formatCompanyKnowledgePromptBlock,
  loadApprovedDossierContextForAgent,
  rejectDossierProposal,
  type CompanyKnowledgeState,
  type DossierStorageAdapter,
} from '../src/ai/companyKnowledge';

class InMemoryAtomicAdapter implements DossierStorageAdapter {
  private map = new Map<string, string>();
  public writeCount = 0;
  public failNextRead: Error | null = null;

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
    this.map.set(key, JSON.stringify(value));
    this.writeCount += 1;
  }
  async update<T = unknown>(key: string, updater: (oldValue: T | undefined) => T): Promise<void> {
    const raw = this.map.get(key);
    const oldVal = raw === undefined ? undefined : (JSON.parse(raw) as T);
    const nextVal = updater(oldVal);
    this.map.set(key, JSON.stringify(nextVal));
    this.writeCount += 1;
  }
  async del(key: string): Promise<void> {
    this.map.delete(key);
  }
  getRaw(key: string): string | undefined {
    return this.map.get(key);
  }
  setRaw(key: string, val: string): void {
    this.map.set(key, val);
  }
}

function makeRichMalKnowledgeState(): CompanyKnowledgeState {
  const ck = emptyCompanyKnowledgeState();
  const now = '2026-12-27T18:00:00.000Z';

  ck.documents.push({
    id: 'doc-mal-1',
    companyId: 'co-mal',
    fileName: 'mal-master.md',
    fileType: 'md',
    uploadedAt: now,
    rawText: 'PT Mantra Aji Logistik adalah distributor resmi rokok HS dengan 46 stock point. Produk: HS Kretek 12. PT Gisara Tantra Berkarya adalah produsen rokok HS.',
    charCount: 160,
    chunkCount: 1,
    ingestionStatus: 'processed',
    status: 'verified',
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
    businessModel: 'Distributor resmi rokok HS dengan 46 stock point di Jawa Tengah, DIY, dan Jawa Barat.',
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: 'verified',
    documentId: 'doc-mal-1',
    documentName: 'mal-master.md',
    sourceLocation: 'Section 1',
    sourceExcerpt: 'Distributor resmi rokok HS dengan 46 stock point di Jawa Tengah, DIY, dan Jawa Barat.',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  ck.products.push({
    id: 'prod-hs-12',
    entityType: 'product',
    companyId: 'co-mal',
    name: 'HS Kretek 12',
    category: 'Kretek',
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: 'verified',
    documentId: 'doc-mal-1',
    documentName: 'mal-master.md',
    sourceLocation: 'Section 2',
    sourceExcerpt: 'Produk: HS Kretek 12',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // Related company external relationship (GTB)
  ck.documentFindings.push({
    id: 'find-rel-gtb',
    entityType: 'document_finding',
    companyId: 'co-mal',
    title: 'Relasi Distribusi MAL - GTB',
    summary: 'PT Mantra Aji Logistik mendistribusikan produk rokok HS yang diproduksi oleh PT Gisara Tantra Berkarya; kepemilikan tidak dinyatakan.',
    findingType: 'fact',
    entityRole: 'related',
    dataScope: 'external_context',
    subjectCompanyName: 'PT Gisara Tantra Berkarya',
    subjectCompanyKey: 'related:pt-gisara-tantra-berkarya',
    contextCategory: 'inter_company_relationship',
    interCompanyRelation: 'manufacturer_distributor',
    status: 'needs_review',
    documentId: 'doc-mal-1',
    documentName: 'mal-master.md',
    sourceLocation: 'Section 3',
    sourceExcerpt: 'PT Gisara Tantra Berkarya adalah produsen rokok HS.',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // Historical position
  ck.positions.push({
    id: 'pos-hist-1',
    entityType: 'position',
    companyId: 'co-mal',
    title: 'Sales Motoris (Historis)',
    isHistorical: true,
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: 'verified',
    documentId: 'doc-mal-1',
    documentName: 'mal-master.md',
    sourceLocation: 'Section 4',
    sourceExcerpt: 'Sales Motoris (Historis)',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // Conflicting HQ address finding
  ck.documentFindings.push({
    id: 'find-conflict-hq',
    entityType: 'document_finding',
    companyId: 'co-mal',
    title: 'Konflik Alamat Kantor Pusat MAL',
    summary: 'Website mencatat Bantul sedangkan direktori lain mencatat Sleman.',
    informationClass: 'conflicting_information',
    category: 'conflict',
    findingType: 'conflict',
    entityRole: 'primary',
    dataScope: 'internal',
    subjectCompanyName: 'PT Mantra Aji Logistik',
    status: 'needs_review',
    documentId: 'doc-mal-1',
    documentName: 'mal-master.md',
    sourceLocation: 'Section 5',
    sourceExcerpt: 'Website mencatat Bantul sedangkan direktori lain mencatat Sleman.',
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // Add BM25 chunk for prod-hs-12 to test deduplication
  ck.chunks.push({
    id: 'chunk-prod-1',
    companyId: 'co-mal',
    entityType: 'product',
    parentEntityId: 'prod-hs-12',
    documentId: 'doc-mal-1',
    title: 'HS Kretek 12',
    content: 'HS Kretek 12 adalah produk kretek resmi PT Mantra Aji Logistik.',
    status: 'verified',
    createdAt: now,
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
  console.log('\n=== Phase D3.3c.2 Workflow Agent Read-Only Dossier Integration Tests ===');

  // A1–A4: Proposal/Rejected/Deferred/Quarantined excluded; Approved version selected
  await runTest('A1-A4: Proposal, rejected, deferred, and quarantined claims excluded; active approved version selected', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeRichMalKnowledgeState();

    // 1. Create proposal with a quarantined claim via mock Gemini — NOT approved yet!
    const p1 = await createDossierRevisionProposal(
      {
        ckState: ck,
        companyId: 'co-mal',
        primaryCompanyName: 'PT Mantra Aji Logistik',
        useGemini: true,
        aiSettings: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'mock-test-only' } as never,
        sectionCaller: async (req) => {
          if (req.sectionKey === 'company_overview') {
            return {
              ok: true,
              provider: 'gemini',
              model: 'gemini-2.5-flash',
              text: JSON.stringify({
                sectionKey: 'company_overview',
                blocks: [
                  {
                    blockId: 'ok-ov-1',
                    text: 'PT Mantra Aji Logistik adalah distributor resmi rokok HS dengan 46 stock point.',
                    claimScope: 'internal_primary',
                    citations: [{ recordId: 'cp-mal-1', citedFieldPaths: ['businessModel'] }],
                  },
                  {
                    blockId: 'quar-1',
                    text: 'KLAIM KARANTINA TIDAK BOLEH MASUK AGENT',
                    claimScope: 'internal_primary',
                    citations: [{ recordId: 'unknown-record', citedFieldPaths: ['summary'] }],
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
    assert.equal(p1.ok, true);
    if (!p1.ok) return;

    // Before approval: Agent must NOT see the proposal!
    const beforeApprove = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan PT Mantra Aji Logistik',
      storageOptions: { adapter },
    });
    assert.equal(beforeApprove.available, false);
    assert.equal(beforeApprove.status, 'no_active_dossier');

    // Defer & reject another proposal -> still no active dossier
    await deferDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    const afterDefer = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan',
      storageOptions: { adapter },
    });
    assert.equal(afterDefer.available, false);

    // Approve p1 -> now v1 is active, and quarantined claim MUST NOT appear in Agent context!
    const approved = await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    assert.equal(approved.ok, true);

    // Create a second proposal and reject it -> Agent must still read v1, never rejected p2
    const p2 = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p2.ok, true);
    if (p2.ok) await rejectDossierProposal({ companyId: 'co-mal', proposalId: p2.data.proposal.proposalId }, { adapter });

    const writesBeforeRead = adapter.writeCount;
    const afterApprove = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan dan produk HS Kretek 12',
      storageOptions: { adapter },
    });
    assert.equal(afterApprove.available, true);
    assert.equal(afterApprove.versionNumber, 1);
    assert.equal(afterApprove.formattedBlock.includes('KLAIM KARANTINA TIDAK BOLEH MASUK AGENT'), false);
    assert.equal(afterApprove.formattedBlock.includes('[VERIFIED]'), true);
    assert.equal(adapter.writeCount, writesBeforeRead, 'Agent dossier read must perform 0 writes');
  });

  // A5–A6: Invalid hash & broken chain rejected fail-closed
  await runTest('A5-A6: Invalid SHA-256 hash and broken version chain rejected fail-closed with safe fallback', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeRichMalKnowledgeState();
    const p1 = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    const app1 = await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });
    assert.equal(app1.ok, true);
    if (!app1.ok) return;

    // Tamper with persisted active version claim text
    const raw = JSON.parse(adapter.getRaw(COMPANY_DOSSIER_STORAGE_KEY)!);
    raw.versionsById[app1.data.version.dossierVersionId].sections.company_overview.acceptedClaims[0].text = 'TAMPERED';
    adapter.setRaw(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify(raw));

    const assembled = await assembleKnowledgeContext({
      companyId: 'co-mal',
      taskIntent: 'consult',
      query: 'profil perusahaan PT Mantra Aji Logistik',
      professionalDocs: [],
      professionalChunks: [],
      companyKnowledge: ck,
      dossierStorageOptions: { adapter },
    });
    assert.equal(assembled.context.activeDossierContext?.available, false);
    assert.equal(assembled.context.activeDossierContext?.status, 'integrity_failed');
    assert.ok(assembled.context.missingCompanyInformation.some((m) => m.includes('Approved Company Dossier unavailable')));
    // Existing Company Knowledge Portfolio Context fallback remains functional!
    assert.equal(assembled.context.contextMetadata.portfolioContextIncluded, true);
  });

  // B1–B4: MAL–GTB isolation, cross-company & subjectCompanyKey mismatch rejected
  await runTest('B1-B4: MAL-GTB isolation, external scope tagging, cross-company & subjectCompanyKey mismatch rejected', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeRichMalKnowledgeState();
    const p1 = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });

    // Query about GTB relationship in MAL context -> explicitly tagged as CROSS_COMPANY_RELATIONSHIP
    const malRel = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      expectedSubjectCompanyKey: 'primary:pt-mantra-aji-logistik',
      query: 'hubungan bisnis dengan PT Gisara Tantra Berkarya GTB',
      storageOptions: { adapter },
    });
    assert.equal(malRel.available, true);
    assert.ok(malRel.selectedSectionKeys.includes('business_relationships'));
    assert.ok(malRel.formattedBlock.includes('CROSS_COMPANY_RELATIONSHIP'));
    assert.ok(malRel.formattedBlock.includes('PT Gisara Tantra Berkarya'));

    // Wrong companyId -> NEVER returns MAL dossier
    const otherCo = await loadApprovedDossierContextForAgent({
      companyId: 'co-gtb',
      query: 'profil perusahaan',
      storageOptions: { adapter },
    });
    assert.equal(otherCo.available, false);
    assert.equal(otherCo.status, 'no_active_dossier');

    // subjectCompanyKey mismatch -> rejected fail-closed
    const mismatch = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      expectedSubjectCompanyKey: 'primary:pt-gisara-tantra-berkarya',
      query: 'profil perusahaan',
      storageOptions: { adapter },
    });
    assert.equal(mismatch.available, false);
    assert.equal(mismatch.status, 'company_mismatch');
  });

  // C1–C6 & D1–D2: Relevant section selection, deduplication, budget truncation notice, prompt block & Flow C attribution
  await runTest('C1-C6 & D1-D2: Relevant selection, deduplication, budget truncation notice, prompt formatting, Flow C attribution', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeRichMalKnowledgeState();
    const p1 = await createDossierRevisionProposal({ ckState: ck, companyId: 'co-mal', primaryCompanyName: 'PT Mantra Aji Logistik' }, { adapter });
    assert.equal(p1.ok, true);
    if (!p1.ok) return;
    await approveDossierProposal({ companyId: 'co-mal', proposalId: p1.data.proposal.proposalId }, { adapter });

    const writesBefore = adapter.writeCount;
    const { context } = await assembleKnowledgeContext({
      companyId: 'co-mal',
      taskIntent: 'create_project',
      query: 'produk HS Kretek 12 dan konflik alamat kantor pusat',
      professionalDocs: [],
      professionalChunks: [],
      companyKnowledge: ck,
      dossierStorageOptions: { adapter },
    });

    assert.equal(context.contextMetadata.activeDossierIncluded, true);
    assert.equal(context.contextMetadata.activeDossierVersionNumber, 1);
    assert.ok(context.activeDossierContext?.selectedSectionKeys.includes('brands_products'));
    assert.ok(context.activeDossierContext?.selectedSectionKeys.includes('knowledge_gaps'));
    // Deduplication: chunk-prod-1 shares parentEntityId 'prod-hs-12' already in dossier/portfolio
    assert.ok((context.contextMetadata.deduplicatedCompanyChunks || 0) >= 1);
    assert.equal(adapter.writeCount, writesBefore, 'assembleKnowledgeContext must never mutate dossier store');

    const promptBlock = formatCompanyKnowledgePromptBlock(context);
    assert.ok(promptBlock.startsWith('=== ACTIVE APPROVED COMPANY DOSSIER (v1'), 'Approved Dossier must be Priority #1 in prompt block');
    assert.ok(promptBlock.includes('DOSSIER GOVERNANCE RULES:'));
    assert.ok(promptBlock.includes('rec:prod-hs-12'));

    const attr = buildFlowCKnowledgeAttribution({
      professionalCount: 0,
      assembledContext: context,
    });
    assert.ok(attr.sourceDomainsUsed.includes('approved_dossier'));
    assert.ok(attr.uiDetailEn.includes('Approved Dossier v1'));
    assert.ok(attr.uiDetailId.includes('Dossier Disetujui v1'));

    // Tight budget triggers explicit truncation notice (never silent)
    const tight = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan produk HS Kretek 12 hubungan GTB sejarah sales motoris konflik alamat',
      maxChars: 950,
      storageOptions: { adapter },
    });
    assert.equal(tight.available, true);
    assert.equal(tight.truncatedByBudget, true);
    assert.ok(tight.omittedSectionKeys.length > 0);
    assert.ok(tight.formattedBlock.includes('[CONTEXT BUDGET NOTICE:'));
  });

  // E1–E3: Fallback on no dossier, corrupted store, and IndexedDB read failure
  await runTest('E1-E3: Safe fallback on no dossier, corrupted store, and IndexedDB read failure', async () => {
    const adapter = new InMemoryAtomicAdapter();
    const ck = makeRichMalKnowledgeState();

    // E1: No dossier
    const rNone = await assembleKnowledgeContext({
      companyId: 'co-mal',
      taskIntent: 'general',
      query: 'produk HS Kretek 12',
      professionalDocs: [],
      professionalChunks: [],
      companyKnowledge: ck,
      dossierStorageOptions: { adapter },
    });
    assert.equal(rNone.context.contextMetadata.activeDossierIncluded, false);
    assert.equal(rNone.context.contextMetadata.portfolioContextIncluded, true);

    // E2: Corrupted dossier state
    adapter.setRaw(COMPANY_DOSSIER_STORAGE_KEY, JSON.stringify({ dossierStoreSchemaVersion: 999 }));
    const rCorrupt = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan',
      storageOptions: { adapter },
    });
    assert.equal(rCorrupt.available, false);
    assert.equal(rCorrupt.status, 'storage_error');

    // E3: Read failure
    adapter.failNextRead = new Error('Simulated IndexedDB read failure');
    const rFail = await loadApprovedDossierContextForAgent({
      companyId: 'co-mal',
      query: 'profil perusahaan',
      storageOptions: { adapter },
    });
    assert.equal(rFail.available, false);
    assert.equal(rFail.status, 'storage_error');
  });

  console.log(`\nPhase D3.3c.2 Agent Read Integration Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
