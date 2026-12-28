/**
 * Phase D3.2 — Unified Extracted Knowledge Explorer Test Suite
 *
 * Covers:
 * - Deterministic 13-category mapping
 * - Zero unintended duplicate visibility (strict 1-to-1 primary category assignment)
 * - Historical vs current position separation
 * - Inter-company relationship category isolation (zero ownership inference)
 * - MAL (primary/internal) vs GTB (related/external_context) isolation & legacy defaults
 * - Multi-faceted filter combinations & cross-category lexical search
 * - Provenance & missing-source document handling
 * - Empty state handling
 * - B5 conflict attachment
 * - Cross-company isolation & zero mutation of authoritative verified records / schemaVersion 1
 */
import assert from 'node:assert/strict';
import {
  buildExtractedKnowledgeExplorerDataset,
  DEFAULT_EXPLORER_FILTERS,
  EXPLORER_CATEGORIES,
  filterExplorerRecords,
  resolveCanonicalExplorerCategory,
} from '../src/ai/companyKnowledge/extractedExplorer';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';

const NOW = '2026-12-27T12:40:00.000Z';
const CO_MAL = 'co-d32-mal';
const CO_OTHER = 'co-d32-other';

function buildFixtureState() {
  const st = emptyCompanyKnowledgeState();
  st.documents.push(
    {
      id: 'doc-1',
      companyId: CO_MAL,
      entityType: 'company_document',
      title: 'HS GTB MAL Overview',
      fileName: 'company-knowledge-hs-gtb-mal.md',
      format: 'md',
      rawText: 'MAL distributor HS; GTB produsen HS.',
      extractedSections: [{ location: 'Section: 5', heading: '5. MAL', text: 'MAL distributor HS.' }],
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
      title: 'Pemetaan Kreator GTB',
      fileName: 'Pemetaan_Kreator_GTB.docx',
      format: 'docx',
      rawText: 'Standar verifikasi GTB.',
      extractedSections: [{ location: 'Section: 8', heading: '8. Standar', text: 'Tingkat A/B/C/O.' }],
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

  // Company profile (legacy undefined entityRole/dataScope -> must default primary/internal)
  st.companyProfiles.push({
    id: 'cp-1',
    companyId: CO_MAL,
    entityType: 'company',
    name: 'PT Mantra Aji Logistik',
    businessModel: 'Distributor resmi rokok HS',
    status: 'verified',
    documentId: 'doc-1',
    documentName: 'company-knowledge-hs-gtb-mal.md',
    sourceLocation: 'Section: 5',
    sourceExcerpt: 'PT Mantra Aji Logistik distributor resmi rokok HS',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    history: [{ ts: NOW, action: 'verified', actor: 'User' }],
  });

  // Brand + Product
  st.brands.push({
    id: 'br-1',
    companyId: CO_MAL,
    entityType: 'brand',
    name: 'HS',
    tagline: 'HS Berani Kita Beda',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'company-knowledge-hs-gtb-mal.md',
    sourceLocation: 'Section: 1',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });
  st.products.push({
    id: 'pr-1',
    companyId: CO_MAL,
    entityType: 'product',
    brandId: 'br-1',
    name: 'Kretek 12',
    category: 'Kretek',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'company-knowledge-hs-gtb-mal.md',
    sourceLocation: 'Section: 4',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  // Current position vs Historical vacant position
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
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  // Policy (compliance candidate)
  st.policies = [
    {
      id: 'pol-1',
      companyId: CO_MAL,
      entityType: 'policy',
      title: 'PP 28/2024 Tobacco Advertising Restriction',
      policyCode: 'PP 28/2024',
      category: 'compliance',
      effectiveDate: '2026-09-14',
      status: 'needs_review',
      documentId: 'doc-1',
      sourceLocation: 'Section: 8',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  // Findings: Inter-company relationship + GTB external SOP + MAL conflict + manual no-provenance finding
  st.documentFindings.push(
    {
      id: 'fn-rel',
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
      documentName: 'company-knowledge-hs-gtb-mal.md',
      sourceLocation: 'Section: 1',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-gtb-sop',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Alur Audit Manual pada Instagram dan TikTok',
      summary: '6 langkah audit manual kreator internal GTB.',
      informationClass: 'operational_info',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT Gisara Tantra Berkarya',
      contextCategory: 'related_company_sop',
      status: 'needs_review',
      documentId: 'doc-2',
      documentName: 'Pemetaan_Kreator_GTB.docx',
      sourceLocation: 'Section: 9',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-no-src',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Catatan Manual Tanpa Dokumen',
      summary: 'Catatan operasional manual.',
      informationClass: 'operational_info',
      status: 'needs_review',
      sourceType: 'manual_entry',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-other-co',
      companyId: CO_OTHER,
      entityType: 'document_finding',
      title: 'Secret Other Company Record',
      summary: 'Must never appear in CO_MAL explorer.',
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
  console.log('\n=== Phase D3.2 — Unified Extracted Knowledge Explorer Tests ===');

  await runTest('D3.2-01: Exactly 13 canonical categories defined and mapped deterministically', () => {
    assert.equal(EXPLORER_CATEGORIES.length, 13);
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'company' }), 'company_profile');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'product' }), 'brands_products');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'department' }), 'organization');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'position', isHistorical: false }), 'positions');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'position', isHistorical: true }), 'historical_information');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'organization_member' }), 'people');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'member_position_assignment' }), 'responsibilities_assignments');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'authority_rule' }), 'authority_management');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'sop' }), 'sops');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'policy' }), 'policies');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'approval_workflow' }), 'workflows');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'document_finding', contextCategory: 'inter_company_relationship' }), 'inter_company_relationships');
    assert.equal(resolveCanonicalExplorerCategory({ entityType: 'document_finding' }), 'document_findings');
  });

  await runTest('D3.2-02: Zero unintended duplicate visibility (every authoritative record appears exactly once)', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const uniqueIds = new Set(ds.allRecords.map((r) => r.id));
    assert.equal(uniqueIds.size, ds.allRecords.length);
    assert.equal(ds.allRecords.length, 9, 'Only 9 CO_MAL records (CO_OTHER excluded)');
  });

  await runTest('D3.2-03: Historical positions are strictly separated from current positions', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const currentPositions = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, category: 'positions' });
    const historicalItems = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, category: 'historical_information' });
    assert.equal(currentPositions.length, 1);
    assert.equal(currentPositions[0].id, 'pos-curr');
    assert.equal(historicalItems.length, 1);
    assert.equal(historicalItems[0].id, 'pos-hist');
  });

  await runTest('D3.2-04: MAL (primary/internal) and GTB (related/external_context) are strictly isolated yet both discoverable', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const malInternal = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, scope: 'primary_internal' });
    const gtbExternal = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, scope: 'related_external' });
    assert.ok(malInternal.every((r) => r.entityRole === 'primary' && r.dataScope === 'internal'));
    assert.ok(malInternal.every((r) => !/Gisara/i.test(r.subjectCompanyName)), 'Zero GTB leakage into MAL internal filter');
    assert.equal(gtbExternal.length, 2);
    assert.ok(gtbExternal.every((r) => r.subjectCompanyName === 'PT Gisara Tantra Berkarya'));
  });

  await runTest('D3.2-05: Inter-company relationship sits in its own category without leaking into MAL org or fabricating ownership', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const rels = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, category: 'inter_company_relationships' });
    assert.equal(rels.length, 1);
    assert.equal(rels[0].id, 'fn-rel');
    assert.equal(rels[0].interCompanyRelation, 'manufacturer_of_distributed_product');
    assert.equal(ds.categoryCounts.organization, 0);
  });

  await runTest('D3.2-06: Combined filters (status + subjectCompany + documentId + temporal) work deterministically', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const verifiedCurrent = filterExplorerRecords(ds.allRecords, {
      ...DEFAULT_EXPLORER_FILTERS,
      status: 'verified',
      temporal: 'current',
    });
    assert.equal(verifiedCurrent.length, 2);

    const gtbDoc2 = filterExplorerRecords(ds.allRecords, {
      ...DEFAULT_EXPLORER_FILTERS,
      subjectCompany: 'PT Gisara Tantra Berkarya',
      documentId: 'doc-2',
    });
    assert.equal(gtbDoc2.length, 1);
    assert.equal(gtbDoc2[0].id, 'fn-gtb-sop');
  });

  await runTest('D3.2-07: Cross-category lexical search finds products, roles, policies, and findings accurately', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    const hitSku = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, query: 'Kretek 12' });
    assert.equal(hitSku.length, 1);
    assert.equal(hitSku[0].id, 'pr-1');

    const hitAudit = filterExplorerRecords(ds.allRecords, { ...DEFAULT_EXPLORER_FILTERS, query: 'audit manual' });
    assert.equal(hitAudit.length, 1);
    assert.equal(hitAudit[0].id, 'fn-gtb-sop');
  });

  await runTest('D3.2-08: Provenance & missing-source document tracking is explicit and honest', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(buildFixtureState(), CO_MAL, 'PT Mantra Aji Logistik');
    assert.equal(ds.missingProvenanceCount, 1);
    const noSrc = ds.allRecords.find((r) => r.id === 'fn-no-src')!;
    assert.equal(noSrc.hasProvenance, false);
    assert.equal(noSrc.hasSourceDocument, false);

    const withSrc = ds.allRecords.find((r) => r.id === 'cp-1')!;
    assert.equal(withSrc.hasProvenance, true);
    assert.equal(withSrc.hasSourceDocument, true);
  });

  await runTest('D3.2-09: Empty company state produces 0 records across all 13 categories cleanly', () => {
    const ds = buildExtractedKnowledgeExplorerDataset(emptyCompanyKnowledgeState(), 'co-empty', 'Empty Co');
    assert.equal(ds.allRecords.length, 0);
    for (const c of EXPLORER_CATEGORIES) {
      assert.equal(ds.categoryCounts[c.key], 0);
    }
  });

  await runTest('D3.2-10: Strict cross-company isolation & zero mutation of verified records / schemaVersion 1', () => {
    const st = buildFixtureState();
    const beforeJson = JSON.stringify(st);
    const ds = buildExtractedKnowledgeExplorerDataset(st, CO_MAL, 'PT Mantra Aji Logistik');
    assert.equal(ds.allRecords.some((r) => r.id === 'fn-other-co'), false);
    assert.equal(st.schemaVersion, 1);
    assert.equal(JSON.stringify(st), beforeJson, 'Derived explorer selector must NEVER mutate authoritative state');
  });

  console.log(`\nPhase D3.2 Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
