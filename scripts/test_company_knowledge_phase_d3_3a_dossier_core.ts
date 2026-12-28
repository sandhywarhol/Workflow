/**
 * Phase D3.3a — Core Fact Pack & Deterministic Dossier Engine Test Suite (40 Mandatory Cases)
 *
 * Covers ALL 40 required test matrix items:
 *  01–07: Canonical Fact Pack Builder (13 sections, empty Unknown signals, deterministic ordering, current/historical, 0 duplicates, provenance, legacy defaults)
 *  08–16: Authoritative SHA-256 Hashing (stability, content/nested/provenance/status/conflict sensitivity, array order, NIST vectors, fail-closed Sha256UnavailableError)
 *  17–25: Two-Layer Claim Validation (valid refs, invalid record/doc/nested path, unsupported claim/numbers, verification floor, historical-as-current, fake provenance)
 *  26–32: Claim-Level Scope Policy & Inference Governance (GTB SOP/org blocked from MAL, competitor external_market, conflict scopes separated, ownership inference blocked, inference cannot become verified, zero mutation)
 *  33–40: Source Lifecycle Drift & Reproducibility Metadata (deleted/unavailable doc, superseded record, content changed w/o updatedAt, conflict intro/resolved, historical snapshot readable, metadata complete, immutable versions)
 */
import assert from 'node:assert/strict';
import {
  buildCompanyDossierFactPacks,
  buildDeterministicCompanyDossier,
  computeCanonicalSectionInputHash,
  computeSha256Hex,
  DETERMINISTIC_DOSSIER_MODEL_ID,
  DETERMINISTIC_DOSSIER_PROMPT_VERSION,
  detectSourceLifecycleDrift,
  DOSSIER_SECTION_ORDER,
  resolveFieldPathValue,
  Sha256UnavailableError,
  validateDossierSectionOutput,
} from '../src/ai/companyKnowledge/dossier';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import type { CompanyKnowledgeState } from '../src/ai/companyKnowledge/types';

const NOW = '2026-12-27T13:15:00.000Z';
const CO_MAL = 'co-syn-mal';
const CO_OTHER = 'co-syn-other';

function makeSyntheticState(): CompanyKnowledgeState {
  const st = emptyCompanyKnowledgeState();
  st.documents.push(
    {
      id: 'doc-1',
      companyId: CO_MAL,
      entityType: 'company_document',
      title: 'MAL Synthetic Overview',
      fileName: 'syn-mal-overview.md',
      format: 'md',
      rawText: 'PT Mantra Aji Logistik distributor resmi HS. Kantor pusat Bantul. PP 28/2024.',
      extractedSections: [{ location: 'Section: 5', heading: '5. MAL', text: 'PT Mantra Aji Logistik distributor resmi HS.' }],
      sourceId: 'src-1',
      sourceType: 'company_document',
      status: 'needs_review',
      ingestionStatus: 'indexed',
      processingStage: 'completed',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      history: [],
    },
    {
      id: 'doc-2',
      companyId: CO_MAL,
      entityType: 'company_document',
      title: 'GTB Synthetic Creator Doc',
      fileName: 'syn-gtb-creator.docx',
      format: 'docx',
      rawText: 'PT Gisara Tantra Berkarya (GTB) alur audit manual 6 langkah.',
      extractedSections: [{ location: 'Section: 9', heading: '9. Audit', text: '1. Audit kanal resmi.' }],
      sourceId: 'src-2',
      sourceType: 'company_document',
      status: 'needs_review',
      ingestionStatus: 'indexed',
      processingStage: 'completed',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      history: [],
    },
  );

  // Legacy record without entityRole/dataScope -> must normalize to internal_primary
  st.companyProfiles.push({
    id: 'cp-mal',
    companyId: CO_MAL,
    entityType: 'company',
    name: 'PT Mantra Aji Logistik',
    businessModel: 'Distributor resmi rokok HS dengan 46 stock point dan 11 Area Office',
    headquarters: 'Bantul, DIY',
    status: 'verified',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 5',
    sourceExcerpt: 'PT Mantra Aji Logistik distributor resmi rokok HS dengan 46 stock point dan 11 Area Office di Bantul, DIY.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.services.push({
    id: 'svc-dist',
    companyId: CO_MAL,
    entityType: 'service',
    name: 'Distribusi FMCG Regional',
    description: 'Layanan distribusi produk ke jaringan retail Jawa Tengah dan DIY.',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 5',
    sourceExcerpt: 'Layanan distribusi produk ke jaringan retail Jawa Tengah dan DIY.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.brands.push({
    id: 'br-hs',
    companyId: CO_MAL,
    entityType: 'brand',
    name: 'HS',
    tagline: 'HS Berani Kita Beda',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 1',
    sourceExcerpt: 'Merek rokok HS dengan slogan HS Berani Kita Beda.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.products.push({
    id: 'pr-k12',
    companyId: CO_MAL,
    entityType: 'product',
    brandId: 'br-hs',
    name: 'Kretek 12',
    category: 'Kretek',
    priceRange: 'Rp10.000 - Rp15.400',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 4',
    sourceExcerpt: 'Kretek 12 harga indikatif Rp10.000 - Rp15.400.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  // Current position vs historical vacant posting
  st.positions = [
    {
      id: 'pos-curr',
      companyId: CO_MAL,
      entityType: 'position',
      title: 'Branch Sales Manager',
      level: 'manager',
      isHistorical: false,
      status: 'verified',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 5',
      sourceExcerpt: 'Branch Sales Manager aktif mengelola Area Office.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'pos-hist',
      companyId: CO_MAL,
      entityType: 'position',
      title: 'Sales Motoris',
      level: 'staff',
      isHistorical: true,
      description: 'Lowongan historis yang pernah dibuka.',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 5',
      sourceExcerpt: 'Peran yang pernah dibuka: Sales Motoris.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  // Internal SOP with nested steps[] + Policy with policyStatements[]
  st.sops = [
    {
      id: 'sop-mal-1',
      companyId: CO_MAL,
      entityType: 'sop',
      sopCode: 'SOP-LOG-01',
      title: 'SOP Penerimaan Stok Gudang',
      purpose: 'Memastikan akurasi penerimaan barang di stock point.',
      steps: [
        { order: 1, title: 'Verifikasi Surat Jalan', description: 'Cocokkan jumlah karton fisik dengan surat jalan.' },
        { order: 2, title: 'Input Sistem', description: 'Catat penerimaan pada log inventaris harian.' },
        { order: 3, title: 'Approval Kepala Gudang', description: 'Tanda tangan berita acara penerimaan barang.' },
      ],
      status: 'verified',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 6',
      sourceExcerpt: 'SOP Penerimaan Stok Gudang: Tanda tangan berita acara penerimaan barang.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  st.policies = [
    {
      id: 'pol-pp28',
      companyId: CO_MAL,
      entityType: 'policy',
      policyCode: 'PP 28/2024',
      title: 'Kepatuhan Regulasi Promosi Produk Tembakau',
      category: 'compliance',
      effectiveDate: '2026-09-14',
      policyStatements: ['Dilarang mengiklankan produk tembakau di media sosial.'],
      enforcementNotes: 'Requires legal review before treating as internal policy.',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 8',
      sourceExcerpt: 'Dilarang mengiklankan produk tembakau di media sosial.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  // Strategic context: internal objective + external competitor
  st.businessObjectives.push({
    id: 'obj-1',
    companyId: CO_MAL,
    entityType: 'business_objective',
    title: 'Ekspansi Distribusi Jawa Barat',
    description: 'Menambah cakupan stock point di Jawa Barat.',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 5',
    sourceExcerpt: 'Ekspansi Distribusi Jawa Barat.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.competitors.push({
    id: 'comp-1',
    companyId: CO_MAL,
    entityType: 'competitor',
    name: 'Distributor X Regional',
    description: 'Kompetitor distribusi rokok di wilayah Jawa Tengah.',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 7',
    sourceExcerpt: 'Distributor X Regional merupakan kompetitor distribusi rokok.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  // Findings: GTB inter-company relationship + GTB external SOP + internal MAL conflict + external Surya Group conflict + manual no-doc record
  st.documentFindings.push(
    {
      id: 'fn-rel-gtb',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Inter-company Relationship: GTB and MAL',
      summary: 'PT Gisara Tantra Berkarya adalah produsen rokok HS; PT Mantra Aji Logistik distributor resmi.',
      informationClass: 'company_fact',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT Gisara Tantra Berkarya',
      contextCategory: 'inter_company_relationship',
      interCompanyRelation: 'manufacturer_of_distributed_product',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 1',
      sourceExcerpt: 'PT Gisara Tantra Berkarya adalah produsen rokok HS; PT Mantra Aji Logistik distributor resmi.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-gtb-sop',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Alur Audit Manual GTB',
      summary: '6 langkah audit manual kreator internal GTB pada Instagram dan TikTok.',
      informationClass: 'operational_info',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT Gisara Tantra Berkarya',
      contextCategory: 'related_company_sop',
      status: 'needs_review',
      documentId: 'doc-2',
      documentName: 'syn-gtb-creator.docx',
      sourceLocation: 'Section: 9',
      sourceExcerpt: '6 langkah audit manual kreator internal GTB.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-conf-mal',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Konflik Alamat Kantor Pusat MAL',
      summary: 'Situs resmi menulis Bantul, direktori menulis Sleman.',
      informationClass: 'conflicting_information',
      entityRole: 'primary',
      dataScope: 'internal',
      subjectCompanyName: 'PT Mantra Aji Logistik',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 5',
      sourceExcerpt: 'Kantor pusat: Bantul vs Sleman.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-conf-surya',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Konflik Tahun Berdiri Surya Group',
      summary: 'Sumber media menyebut 2016 dan 2018.',
      informationClass: 'conflicting_information',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'Surya Group Holding Company',
      contextCategory: 'external_conflict',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 2',
      sourceExcerpt: 'Tahun berdiri Surya Group: 2016 vs 2018.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-manual',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Catatan Manual Operasional',
      summary: 'Catatan internal tanpa dokumen unggahan.',
      informationClass: 'company_fact',
      status: 'needs_review',
      sourceType: 'manual_entry',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    // Other company isolation record
    {
      id: 'fn-other-co',
      companyId: CO_OTHER,
      entityType: 'document_finding',
      title: 'Secret Other Co',
      summary: 'Must never leak into CO_MAL Fact Pack.',
      informationClass: 'company_fact',
      status: 'verified',
      sourceType: 'manual_entry',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  );

  return st;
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
    console.error(err);
  }
}

async function main() {
  console.log('\n=== Phase D3.3a — Core Fact Pack & Deterministic Dossier Engine Tests (40 Cases) ===');

  // --- FACT PACK (01–07) ---
  await runTest('T01: All 13 dossier sections map correctly from authoritative collections', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.equal(root.orderedSectionKeys.length, 13);
    assert.deepEqual(root.orderedSectionKeys, [...DOSSIER_SECTION_ORDER]);
    assert.equal(root.sections.company_overview.records.some((r) => r.recordId === 'cp-mal'), true);
    assert.equal(root.sections.business_model.records.some((r) => r.recordId === 'svc-dist'), true);
    assert.equal(root.sections.brands_products.records.length, 2);
    assert.equal(root.sections.sop_policies.records.length, 2);
    assert.equal(root.sections.business_relationships.records.length, 2);
    assert.equal(root.sections.strategic_context.records.length, 2);
    assert.equal(root.sections.knowledge_gaps.records.length, 2);
  });

  await runTest('T02: Empty sections produce deterministic Unknown missingSignals (never invented records)', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.equal(root.sections.organization_structure.isEmpty, true);
    assert.equal(root.sections.organization_structure.records.length, 0);
    assert.ok(root.sections.organization_structure.missingSignals.length >= 1);
    assert.equal(root.sections.management_authority.isEmpty, true);
  });

  await runTest('T03: Deterministic record ordering across repeated Fact Pack builds', async () => {
    const st = makeSyntheticState();
    const r1 = await buildCompanyDossierFactPacks(st, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.deepEqual(r1.sourceRecordIds, r2.sourceRecordIds);
    assert.deepEqual(r1.sectionInputHashes, r2.sectionInputHashes);
  });

  await runTest('T04: Current vs historical separation (pos-curr in people_positions, pos-hist in historical_development)', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.deepEqual(root.sections.people_positions.records.map((r) => r.recordId), ['pos-curr']);
    assert.deepEqual(root.sections.historical_development.records.map((r) => r.recordId), ['pos-hist']);
  });

  await runTest('T05: Zero duplicate authoritative records across all 13 sections and strict companyId isolation', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const allIds = root.orderedSectionKeys.flatMap((k) => root.sections[k].records.map((r) => r.recordId));
    assert.equal(new Set(allIds).size, allIds.length);
    assert.equal(allIds.includes('fn-other-co'), false);
  });

  await runTest('T06: Record-level and honest nested field-level provenance preserved without manufacturing', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const sop = root.sections.sop_policies.records.find((r) => r.recordId === 'sop-mal-1')!;
    assert.equal(sop.provenance.documentId, 'doc-1');
    assert.ok(sop.fieldProvenance.some((fp) => fp.fieldPath === 'steps[2].description'));
    const manual = root.sections.company_overview.records.find((r) => r.recordId === 'fn-manual')!;
    assert.equal(manual.provenance.documentAvailability, 'manual_entry');
    assert.equal(manual.fieldProvenance.length, 0, 'Manual record without excerpt must NOT manufacture field provenance');
  });

  await runTest('T07: Legacy records without entityRole/dataScope normalize to primary/internal (internal_primary)', async () => {
    const root = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const cp = root.sections.company_overview.records.find((r) => r.recordId === 'cp-mal')!;
    assert.equal(cp.entityRole, 'primary');
    assert.equal(cp.dataScope, 'internal');
    assert.equal(cp.claimScope, 'internal_primary');
  });

  // --- SHA-256 HASHING (08–16) ---
  await runTest('T08: Stable identical payload (even with different object key order & runtime timestamps) produces identical SHA-256', async () => {
    const h1 = await computeCanonicalSectionInputHash({ b: 2, a: 1, generatedAt: '2026-01-01T00:00:00Z' });
    const h2 = await computeCanonicalSectionInputHash({ a: 1, b: 2, generatedAt: '2026-12-27T00:00:00Z', accessedAt: 'now' });
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
  });

  await runTest('T09: Factual content change alters SHA-256 even when recordId, updatedAt, and version are unchanged', async () => {
    const st1 = makeSyntheticState();
    const st2 = makeSyntheticState();
    st2.companyProfiles[0].headquarters = 'Sleman, DIY'; // updatedAt & version UNCHANGED!
    const r1 = await buildCompanyDossierFactPacks(st1, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st2, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.notEqual(r1.sectionInputHashes.company_overview, r2.sectionInputHashes.company_overview);
  });

  await runTest('T10: Nested field change (steps[2].description) alters SHA-256 even when updatedAt is unchanged', async () => {
    const st1 = makeSyntheticState();
    const st2 = makeSyntheticState();
    (st2.sops![0].steps![2] as any).description = 'Tanda tangan berita acara oleh Manajer Logistik.';
    const r1 = await buildCompanyDossierFactPacks(st1, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st2, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.notEqual(r1.sectionInputHashes.sop_policies, r2.sectionInputHashes.sop_policies);
  });

  await runTest('T11: Provenance change (sourceExcerpt/sourceLocation) alters SHA-256 without recordId change', async () => {
    const st1 = makeSyntheticState();
    const st2 = makeSyntheticState();
    st2.companyProfiles[0].sourceExcerpt = 'Updated verbatim excerpt text.';
    const r1 = await buildCompanyDossierFactPacks(st1, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st2, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.notEqual(r1.sectionInputHashes.company_overview, r2.sectionInputHashes.company_overview);
  });

  await runTest('T12: Verification status change alters SHA-256', async () => {
    const st1 = makeSyntheticState();
    const st2 = makeSyntheticState();
    st2.policies![0].status = 'verified';
    const r1 = await buildCompanyDossierFactPacks(st1, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st2, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.notEqual(r1.sectionInputHashes.sop_policies, r2.sectionInputHashes.sop_policies);
  });

  await runTest('T13: Active conflict change alters section SHA-256', async () => {
    const st1 = makeSyntheticState();
    const st2 = makeSyntheticState();
    st2.documentFindings.push({
      id: 'fn-conf-extra',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Konflik Ekstra',
      summary: 'Konflik tambahan.',
      informationClass: 'conflicting_information',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT External Beta',
      contextCategory: 'external_conflict',
      status: 'needs_review',
      sourceType: 'manual_entry',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    });
    const r1 = await buildCompanyDossierFactPacks(st1, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const r2 = await buildCompanyDossierFactPacks(st2, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.notEqual(r1.sectionInputHashes.knowledge_gaps, r2.sectionInputHashes.knowledge_gaps);
  });

  await runTest('T14: Meaningful array order preserved in canonical hash (reordered SOP steps changes hash)', async () => {
    const h1 = await computeCanonicalSectionInputHash({ steps: ['Step A', 'Step B'] });
    const h2 = await computeCanonicalSectionInputHash({ steps: ['Step B', 'Step A'] });
    assert.notEqual(h1, h2);
  });

  await runTest('T15: SHA-256 matches NIST FIPS 180-4 known test vectors', async () => {
    assert.equal(
      await computeSha256Hex(''),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    assert.equal(
      await computeSha256Hex('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  await runTest('T16: SHA-256 unavailable fails closed with Sha256UnavailableError (never substitutes weak hash)', async () => {
    await assert.rejects(
      () => computeCanonicalSectionInputHash({ a: 1 }, { subtle: null }),
      (err: unknown) => err instanceof Sha256UnavailableError && err.code === 'SHA256_UNAVAILABLE',
    );
  });

  // --- TWO-LAYER VALIDATION (17–25) ---
  const baseRoot = await buildCompanyDossierFactPacks(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });

  await runTest('T17: Valid record, document, and nested field path references pass Layer A & Layer B', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.sop_policies, {
      sectionKey: 'sop_policies',
      claims: [
        {
          claimId: 'c-valid',
          text: 'SOP Penerimaan Stok Gudang mengharuskan tanda tangan berita acara penerimaan barang.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'sop-mal-1', documentId: 'doc-1', citedFieldPaths: ['steps[2].description'] }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 1);
    assert.equal(res.quarantinedClaims.length, 0);
    assert.equal(res.acceptedClaims[0].trustLevel, 'verified');
    assert.deepEqual(res.acceptedClaims[0].citedFieldPaths, ['steps[2].description']);
  });

  await runTest('T18: Invalid recordId reference rejected into quarantinedClaims', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.company_overview, {
      sectionKey: 'company_overview',
      claims: [
        {
          claimId: 'c-bad-rec',
          text: 'PT Mantra Aji Logistik berdiri 1990.',
          claimScope: 'internal_primary',
          trustLevel: 'needs_review',
          citations: [{ recordId: 'non-existent-id' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims.length, 1);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'RECORD_NOT_IN_FACT_PACK');
  });

  await runTest('T19: Fabricated documentId reference rejected into quarantinedClaims', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.company_overview, {
      sectionKey: 'company_overview',
      claims: [
        {
          claimId: 'c-bad-doc',
          text: 'PT Mantra Aji Logistik berkantor di Bantul.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'cp-mal', documentId: 'doc-fabricated-999' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'INVALID_DOCUMENT_REFERENCE');
  });

  await runTest('T20: Nonexistent nested fieldPath rejected (steps[99].description)', () => {
    assert.equal(resolveFieldPathValue({ steps: [{ description: 'ok' }] }, 'steps[99].description').exists, false);
    const res = validateDossierSectionOutput(baseRoot.sections.sop_policies, {
      sectionKey: 'sop_policies',
      claims: [
        {
          claimId: 'c-bad-path',
          text: 'SOP Penerimaan Stok Gudang.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'sop-mal-1', documentId: 'doc-1', citedFieldPaths: ['steps[99].description'] }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'INVALID_FIELD_PATH');
  });

  await runTest('T21: Structurally valid citation but completely unsupported claim text is quarantined by Layer B', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.company_overview, {
      sectionKey: 'company_overview',
      claims: [
        {
          claimId: 'c-unsup',
          text: 'Perusahaan mengoperasikan armada kargo udara internasional antarbenua.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'cp-mal', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims.length, 1);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'UNSUPPORTED_CLAIM_NO_EVIDENCE_OVERLAP');
  });

  await runTest('T22: Unsupported numbers introduced in claim text are quarantined by Layer B', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.company_overview, {
      sectionKey: 'company_overview',
      claims: [
        {
          claimId: 'c-bad-num',
          text: 'PT Mantra Aji Logistik memiliki 950 stock point dan omzet 88 miliar.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'cp-mal', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'UNSUPPORTED_NUMBERS_IN_CLAIM');
  });

  await runTest('T23: Verification floor enforced (needs_review record cannot produce verified claim)', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.sop_policies, {
      sectionKey: 'sop_policies',
      claims: [
        {
          claimId: 'c-floor',
          text: 'PP 28/2024 melarang mengiklankan produk tembakau di media sosial.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          citations: [{ recordId: 'pol-pp28', documentId: 'doc-1', citedFieldPaths: ['policyStatements[0]'] }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 1);
    assert.equal(res.acceptedClaims[0].trustLevel, 'needs_review');
    assert.equal(res.acceptedClaims[0].requiresHumanReview, true);
  });

  await runTest('T24: Historical evidence cannot be presented as a current claim', () => {
    const fakePackWithHist = {
      ...baseRoot.sections.people_positions,
      records: [...baseRoot.sections.people_positions.records, ...baseRoot.sections.historical_development.records],
    };
    const res = validateDossierSectionOutput(fakePackWithHist, {
      sectionKey: 'people_positions',
      claims: [
        {
          claimId: 'c-hist-as-curr',
          text: 'Sales Motoris saat ini aktif bertugas.',
          claimScope: 'internal_primary',
          trustLevel: 'needs_review',
          isHistoricalClaim: false,
          citations: [{ recordId: 'pos-hist', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'HISTORICAL_PRESENTED_AS_CURRENT');
  });

  await runTest('T25: Fake document provenance on manual record rejected', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.company_overview, {
      sectionKey: 'company_overview',
      claims: [
        {
          claimId: 'c-fake-prov',
          text: 'Catatan Manual Operasional internal.',
          claimScope: 'internal_primary',
          trustLevel: 'needs_review',
          citations: [{ recordId: 'fn-manual', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.equal(res.quarantinedClaims[0].reasons[0].code, 'FAKE_PROVENANCE_ON_MANUAL_RECORD');
  });

  // --- SCOPE POLICY & INFERENCE GOVERNANCE (26–32) ---
  await runTest('T26: GTB SOP in MAL internal sop_policies claim is rejected', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.sop_policies, {
      sectionKey: 'sop_policies',
      claims: [
        {
          claimId: 'c-gtb-sop-leak',
          text: 'Alur Audit Manual GTB berlaku sebagai SOP internal MAL.',
          claimScope: 'external_related',
          trustLevel: 'needs_review',
          citations: [{ recordId: 'fn-gtb-sop', documentId: 'doc-2' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.ok(res.quarantinedClaims[0].reasons.some((r) => r.code === 'CLAIM_SCOPE_FORBIDDEN_IN_SECTION'));
  });

  await runTest('T27: GTB external organization claim in MAL organization_structure is rejected', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.organization_structure, {
      sectionKey: 'organization_structure',
      claims: [
        {
          claimId: 'c-gtb-org-leak',
          text: 'Tim GTB termasuk departemen internal MAL.',
          claimScope: 'external_related',
          trustLevel: 'needs_review',
          citations: [{ recordId: 'fn-rel-gtb', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.ok(res.quarantinedClaims[0].reasons.some((r) => r.code === 'CLAIM_SCOPE_FORBIDDEN_IN_SECTION'));
  });

  await runTest('T28: External competitor in Strategic Context is strictly scoped external_market (never internal_primary)', () => {
    const compRec = baseRoot.sections.strategic_context.records.find((r) => r.recordId === 'comp-1')!;
    const objRec = baseRoot.sections.strategic_context.records.find((r) => r.recordId === 'obj-1')!;
    assert.equal(compRec.claimScope, 'external_market');
    assert.equal(objRec.claimScope, 'internal_primary');

    const bad = validateDossierSectionOutput(baseRoot.sections.strategic_context, {
      sectionKey: 'strategic_context',
      claims: [
        {
          claimId: 'c-comp-mis',
          text: 'Distributor X Regional adalah strategi internal MAL.',
          claimScope: 'internal_primary',
          trustLevel: 'needs_review',
          citations: [{ recordId: 'comp-1', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(bad.acceptedClaims.length, 0);
    assert.equal(bad.quarantinedClaims[0].reasons[0].code, 'CLAIM_RECORD_SCOPE_MISMATCH');
  });

  await runTest('T29: Internal and external conflicts coexist in Knowledge Gaps with separate scopes', () => {
    const malConf = baseRoot.sections.knowledge_gaps.records.find((r) => r.recordId === 'fn-conf-mal')!;
    const suryaConf = baseRoot.sections.knowledge_gaps.records.find((r) => r.recordId === 'fn-conf-surya')!;
    assert.equal(malConf.claimScope, 'internal_primary');
    assert.equal(suryaConf.claimScope, 'external_related');
  });

  await runTest('T30: Ownership inference without explicit legal evidence is blocked/quarantined', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.business_relationships, {
      sectionKey: 'business_relationships',
      claims: [
        {
          claimId: 'c-own-inf',
          text: 'PT Mantra Aji Logistik adalah anak perusahaan yang dimiliki oleh PT Gisara Tantra Berkarya.',
          claimScope: 'cross_company_relationship',
          trustLevel: 'inference',
          isInference: true,
          citations: [{ recordId: 'fn-rel-gtb', documentId: 'doc-1' }],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 0);
    assert.ok(res.quarantinedClaims[0].reasons.some((r) => r.code === 'UNSUPPORTED_SENSITIVE_OWNERSHIP'));
  });

  await runTest('T31: Inference attempting to become Verified (even with 2 citations) is forced to inference + requiresHumanReview', () => {
    const res = validateDossierSectionOutput(baseRoot.sections.brands_products, {
      sectionKey: 'brands_products',
      claims: [
        {
          claimId: 'c-inf-ver',
          text: 'Merek HS dengan varian Kretek 12 menargetkan segmen kretek.',
          claimScope: 'internal_primary',
          trustLevel: 'verified',
          isInference: true,
          citations: [
            { recordId: 'br-hs', documentId: 'doc-1' },
            { recordId: 'pr-k12', documentId: 'doc-1' },
          ],
        },
      ],
    });
    assert.equal(res.acceptedClaims.length, 1);
    assert.equal(res.acceptedClaims[0].trustLevel, 'inference');
    assert.equal(res.acceptedClaims[0].requiresHumanReview, true);
    assert.deepEqual(res.acceptedClaims[0].supportingRecordIds, ['br-hs', 'pr-k12']);
  });

  await runTest('T32: Deterministic dossier & validation never mutate authoritative state or verified records', async () => {
    const st = makeSyntheticState();
    const before = JSON.stringify(st);
    await buildDeterministicCompanyDossier(st, CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.equal(JSON.stringify(st), before);
    assert.equal(st.schemaVersion, 1);
  });

  // --- SOURCE LIFECYCLE DRIFT & REPRODUCIBILITY (33–40) ---
  const v1Draft = await buildDeterministicCompanyDossier(makeSyntheticState(), CO_MAL, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW, version: 1 });

  await runTest('T33: Deleted source document detected via source_document_deleted', async () => {
    const st = makeSyntheticState();
    st.documents = st.documents.filter((d) => d.id !== 'doc-2');
    const drift = await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.equal(drift.hasDrift, true);
    assert.ok(drift.events.some((e) => e.type === 'source_document_deleted' && e.documentId === 'doc-2'));
  });

  await runTest('T34: Archived/unavailable source document detected via source_document_unavailable', async () => {
    const st = makeSyntheticState();
    st.documents[1].status = 'archived';
    const drift = await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.ok(drift.events.some((e) => e.type === 'source_document_unavailable' && e.documentId === 'doc-2'));
  });

  await runTest('T35: Superseded record detected via record_superseded', async () => {
    const st = makeSyntheticState();
    st.policies![0].status = 'superseded';
    st.policies![0].supersededById = 'pol-pp28-v2';
    const drift = await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.ok(drift.events.some((e) => e.type === 'record_superseded' && e.recordId === 'pol-pp28'));
  });

  await runTest('T36: Evidence changed detected via SHA-256 even when updatedAt is unchanged', async () => {
    const st = makeSyntheticState();
    st.companyProfiles[0].headquarters = 'Kota Yogyakarta'; // updatedAt unchanged!
    const drift = await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.ok(drift.events.some((e) => e.type === 'evidence_changed' && e.recordId === 'cp-mal'));
    assert.ok(drift.affectedSections.includes('company_overview'));
  });

  await runTest('T37: Conflict introduced or resolved detected via conflict_introduced_or_resolved', async () => {
    const st = makeSyntheticState();
    st.documentFindings = st.documentFindings.filter((f) => f.id !== 'fn-conf-surya');
    const drift = await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    assert.ok(drift.events.some((e) => e.type === 'conflict_introduced_or_resolved'));
  });

  await runTest('T38: Historical dossier snapshot remains readable with frozen document names & excerpts after source deletion', async () => {
    const st = makeSyntheticState();
    st.documents = [];
    await detectSourceLifecycleDrift(st, v1Draft, { primaryCompanyName: 'PT Mantra Aji Logistik', now: NOW });
    const relClaim = v1Draft.sections.business_relationships.claims.find((c) => c.supportingRecordIds.includes('fn-gtb-sop'))!;
    assert.equal(relClaim.citations[0].documentName, 'syn-gtb-creator.docx');
    assert.ok(relClaim.citations[0].sourceExcerpt?.includes('6 langkah'));
  });

  await runTest('T39: Reproducibility metadata is complete with offline deterministic modelId and zero fake Gemini metadata', () => {
    const rep = v1Draft.reproducibility;
    assert.equal(rep.factPackSchemaVersion, 1);
    assert.equal(rep.modelId, DETERMINISTIC_DOSSIER_MODEL_ID);
    assert.equal(rep.promptVersion, DETERMINISTIC_DOSSIER_PROMPT_VERSION);
    assert.equal(Object.keys(rep.sectionInputHashes).length, 13);
    assert.ok(rep.sourceRecordIds.length >= 10);
    assert.ok(rep.sourceDocumentIds.includes('doc-1'));
    assert.equal(rep.validationResult.quarantinedClaimsCount, 0);
  });

  await runTest('T40: Previous dossier versions are deeply frozen and strictly immutable', () => {
    assert.equal(Object.isFrozen(v1Draft), true);
    assert.equal(Object.isFrozen(v1Draft.reproducibility), true);
    assert.equal(Object.isFrozen(v1Draft.sections.company_overview), true);
    assert.throws(() => {
      (v1Draft as any).version = 999;
    }, TypeError);
  });

  console.log(`\nPhase D3.3a Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
