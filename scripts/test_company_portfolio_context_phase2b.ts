/**
 * Phase 2B — Company Portfolio Context & Safe Legacy Normalization Regression Suite
 *
 * Tests:
 *  A. Business overview (model, industry, channels, status preservation)
 *  B. Brand portfolio (BM, BD, BARABEL active vs JIKAYASTUDIO historical)
 *  C. Product portfolio (brand-grouped, proposed separated from active)
 *  D. Financial anti-double-counting & Sep/Oct legacy aggregate normalization
 *  E. November unconfirmed attribution preservation
 *  F. TEST-C assembled portfolio context & deduplication
 *  G. TEST-E assembled portfolio context & budget
 *  H. Strict cross-company isolation
 *  I. Ambiguous legacy record safety (no guessing; flaggedForReview=true) & archived exclusion
 */
import {
  assembleKnowledgeContext,
  buildCompanyPortfolioContext,
  emptyCompanyKnowledgeState,
  formatCompanyKnowledgePromptBlock,
  normalizeLegacyPerformanceRecords,
  type CompanyKnowledgeState,
} from '../src/ai/companyKnowledge';

let passed = 0;
let failed = 0;
function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const now = '2026-12-18T00:00:00.000Z';
const BARAKAYA_ID = 'barakaya-co-1';
const OTHER_CO_ID = 'apex-skincare-co-2';

function buildFixtureState(): CompanyKnowledgeState {
  const st = emptyCompanyKnowledgeState();

  st.companyProfiles.push(
    {
      id: 'prof-barakaya',
      companyId: BARAKAYA_ID,
      entityType: 'company',
      name: 'Barakaya',
      industry: 'Digital Creative Products / E-commerce',
      businessModel: 'Digital wall-art mockups sold on Etsy to artists, illustrators, and printable-art sellers',
      description: 'Multi-shop Etsy digital product studio operated by solo owner focusing on premium minimalist and casual wall-art mockups.',
      sourceType: 'document_upload',
      documentId: 'doc-1',
      documentName: 'Barakaya_Business_Overview.docx',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'prof-apex',
      companyId: OTHER_CO_ID,
      entityType: 'company',
      name: 'Apex Skincare',
      industry: 'Beauty & Cosmetics',
      businessModel: 'DTC skincare brand sold on Shopee and Tokopedia',
      sourceType: 'manual_entry',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  st.brands.push(
    {
      id: 'b-bm',
      companyId: BARAKAYA_ID,
      entityType: 'brand',
      name: 'BarakayaMockup',
      positioning: 'Premium curated minimalist interior wall-art mockups (nursery mockups ~85-90% demand)',
      channels: ['Etsy'],
      sourceType: 'document_upload',
      status: 'needs_review',
      isHistorical: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'b-bd',
      companyId: BARAKAYA_ID,
      entityType: 'brand',
      name: 'BarakayaDaily',
      positioning: 'Casual, candid, lived-in phone-shot style mockups',
      channels: ['Etsy'],
      sourceType: 'document_upload',
      status: 'needs_review',
      isHistorical: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'b-barabel',
      companyId: BARAKAYA_ID,
      entityType: 'brand',
      name: 'BARABEL',
      positioning: 'Flexible shop for unassigned mockups and gradual printable artwork testing',
      channels: ['Etsy'],
      sourceType: 'document_upload',
      status: 'needs_review',
      isHistorical: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'b-jikaya',
      companyId: BARAKAYA_ID,
      entityType: 'brand',
      name: 'JIKAYASTUDIO',
      description: 'Former shop name of BARABEL (historical)',
      sourceType: 'document_upload',
      status: 'needs_review',
      isHistorical: true,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'b-apex-glow',
      companyId: OTHER_CO_ID,
      entityType: 'brand',
      name: 'Apex Glow Serum',
      positioning: 'Mass-market brightening skincare',
      channels: ['Shopee'],
      sourceType: 'manual_entry',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  st.products.push(
    {
      id: 'p-mockup-bm',
      companyId: BARAKAYA_ID,
      entityType: 'product',
      brandId: 'b-bm',
      name: 'Digital wall-art mockups (BM)',
      sourceType: 'document_upload',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'p-printable-barabel',
      companyId: BARAKAYA_ID,
      entityType: 'product',
      brandId: 'b-barabel',
      name: 'Printable artwork',
      sourceType: 'document_upload',
      status: 'proposed',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'p-canva',
      companyId: BARAKAYA_ID,
      entityType: 'product',
      name: 'Canva listing-image templates',
      sourceType: 'document_upload',
      status: 'proposed',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'p-archived-old',
      companyId: BARAKAYA_ID,
      entityType: 'product',
      brandId: 'b-bm',
      name: 'Archived Legacy Bundle',
      sourceType: 'document_upload',
      status: 'archived',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'p-apex-serum',
      companyId: OTHER_CO_ID,
      entityType: 'product',
      brandId: 'b-apex-glow',
      name: 'Vitamin C Brightening Serum',
      sourceType: 'manual_entry',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  // Legacy PerformanceRecords (recordNature: undefined, isAggregate: false — mimicking pre-remediation production DB!)
  st.performanceRecords.push(
    {
      id: 'pr-sep-bm',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      brandId: 'b-bm',
      metric: 'Net Profit',
      value: 14015941,
      unit: 'IDR',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-sep-bd',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      brandId: 'b-bd',
      metric: 'Net Profit',
      value: 2416016,
      unit: 'IDR',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-sep-comb',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      metric: 'Net Profit',
      value: 16431957,
      unit: 'IDR',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-oct-bm',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      brandId: 'b-bm',
      metric: 'Net Profit',
      value: 12466545,
      unit: 'IDR',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-oct-bd',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      brandId: 'b-bd',
      metric: 'Net Profit',
      value: 6194241,
      unit: 'IDR',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-oct-comb',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      metric: 'Net Profit',
      value: 18660786,
      unit: 'IDR',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'pr-nov-unconf',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      metric: 'Net Profit',
      value: 12000000,
      unit: 'IDR',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      description: 'Rough estimate around Rp12,000,000 without ads; shop attribution not explicitly confirmed.',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    // Ambiguous legacy record (no brandId, no matching component sum, no unconfirmed wording)
    {
      id: 'pr-ambig-legacy',
      companyId: BARAKAYA_ID,
      entityType: 'performance_record',
      metric: 'Monthly Sales',
      value: 377,
      unit: 'units',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      source: 'Barakaya_Business_Overview.docx',
      documentId: 'doc-1',
      sourceType: 'document_upload',
      status: 'needs_review',
      verificationStatus: 'needs_review',
      isAggregate: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  st.documentFindings.push(
    {
      id: 'f-owner-dec',
      companyId: BARAKAYA_ID,
      entityType: 'document_finding',
      title: 'Maintain Premium Pricing',
      summary: 'Owner rejected competing at US$2.80 low-price tier and rejected generic AI filler artwork.',
      informationClass: 'owner_approved_decision',
      sourceType: 'document_upload',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'f-missing',
      companyId: BARAKAYA_ID,
      entityType: 'document_finding',
      title: 'Missing Operational & Ad Metrics',
      summary: 'Active listing counts, Etsy Ads spend & attributed revenue, software costs, and BARABEL financials are not recorded.',
      informationClass: 'missing_information',
      sourceType: 'document_upload',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  // Add chunks (1 entity chunk that should be deduplicated + 1 document section chunk that should be kept for depth)
  st.chunks.push(
    {
      id: 'ck-chunk-entity-bm',
      companyId: BARAKAYA_ID,
      entityType: 'knowledge_chunk',
      parentEntityId: 'b-bm',
      parentEntityType: 'brand',
      title: 'BarakayaMockup',
      content: 'BarakayaMockup minimalist interior wall-art mockups on Etsy.',
      tokenEstimate: 15,
      chunkIndex: 0,
      sourceType: 'document_upload',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ck-chunk-doc-sec1',
      companyId: BARAKAYA_ID,
      entityType: 'knowledge_chunk',
      documentId: 'doc-1',
      parentEntityId: 'doc-1',
      parentEntityType: 'company_document',
      title: 'Barakaya_Business_Overview.docx — Positioning & Pricing',
      content: 'Owner varies angles, compositions, colors, frames, and props to keep BarakayaMockup catalog non-repetitive on Etsy.',
      tokenEstimate: 25,
      chunkIndex: 1,
      sourceType: 'document_upload',
      status: 'needs_review',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ck-chunk-apex',
      companyId: OTHER_CO_ID,
      entityType: 'knowledge_chunk',
      parentEntityId: 'b-apex-glow',
      parentEntityType: 'brand',
      title: 'Apex Glow Serum',
      content: 'Apex Skincare brightening serum on Shopee.',
      tokenEstimate: 10,
      chunkIndex: 0,
      sourceType: 'manual_entry',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  );

  return st;
}

async function main() {
  console.log('\n=== PHASE 2B — COMPANY PORTFOLIO CONTEXT & LEGACY NORMALIZATION TESTS ===\n');
  const st = buildFixtureState();

  // A. Business Overview
  console.log('A. Business Overview');
  const portfolio = buildCompanyPortfolioContext(st, BARAKAYA_ID);
  assert(Boolean(portfolio), 'A1: Portfolio context built for Barakaya');
  assert(portfolio?.overview.companyName === 'Barakaya', 'A2: Company name preserved');
  assert(/Etsy/i.test(portfolio?.overview.businessModel || ''), 'A3: Business model identifies Etsy digital mockups');
  assert(portfolio?.overview.salesChannels.includes('Etsy') === true, 'A4: Sales channels include Etsy');
  assert(portfolio?.overview.verificationStatus === 'needs_review', 'A5: needs_review NEVER promoted to verified');

  // B. Brand Portfolio
  console.log('\nB. Brand Portfolio');
  assert(portfolio?.brands.active.map((b) => b.name).join(',') === 'BARABEL,BarakayaDaily,BarakayaMockup', 'B1: Active brands sorted deterministically (BM, BD, BARABEL)');
  assert(portfolio?.brands.historical.length === 1 && portfolio.brands.historical[0].name === 'JIKAYASTUDIO', 'B2: Historical JIKAYASTUDIO separated from active brands');

  // C. Product Portfolio
  console.log('\nC. Product Portfolio');
  const bmGrp = portfolio?.products.byBrand.find((g) => g.brandName === 'BarakayaMockup');
  const barabelGrp = portfolio?.products.byBrand.find((g) => g.brandName === 'BARABEL');
  const unassGrp = portfolio?.products.byBrand.find((g) => !g.brandId);
  assert(bmGrp?.active.length === 1 && bmGrp.active[0].name === 'Digital wall-art mockups (BM)', 'C1: Active BM product grouped under BarakayaMockup');
  assert(barabelGrp?.proposed.length === 1 && barabelGrp.proposed[0].name === 'Printable artwork', 'C2: Proposed Printable artwork separated under BARABEL');
  assert(unassGrp?.proposed.length === 1 && unassGrp.proposed[0].name === 'Canva listing-image templates', 'C3: Unassigned proposed idea clearly separated');
  assert(portfolio?.excludedArchivedCount === 1, 'C4: Archived product excluded from portfolio context');
  assert(!/Archived Legacy Bundle/.test(portfolio?.formattedText || ''), 'C5: Archived product absent from formatted header');

  // D & E & I. Safe Legacy Performance Normalization & Anti-Double-Counting
  console.log('\nD / E / I. Legacy Performance Normalization & Anti-Double-Counting');
  const { normalized, audit } = normalizeLegacyPerformanceRecords(
    st.performanceRecords.filter((r) => r.companyId === BARAKAYA_ID),
    st.brands.filter((b) => b.companyId === BARAKAYA_ID),
  );
  const sepComb = normalized.find((r) => r.id === 'pr-sep-comb');
  const octComb = normalized.find((r) => r.id === 'pr-oct-comb');
  const novRec = normalized.find((r) => r.id === 'pr-nov-unconf');
  const ambigRec = normalized.find((r) => r.id === 'pr-ambig-legacy');
  const ambigAudit = audit.find((a) => a.recordId === 'pr-ambig-legacy');

  assert(sepComb?.recordNature === 'source_reported_aggregate' && sepComb.isAggregate === true, 'D1: Sep combined legacy record normalized via exact component sum to source_reported_aggregate + isAggregate=true');
  assert(sepComb?.componentRecordIds?.length === 2, 'D2: Sep aggregate linked to 2 brand component IDs');
  assert(octComb?.recordNature === 'source_reported_aggregate' && octComb.isAggregate === true, 'D3: Oct combined legacy record normalized via exact component sum');
  assert(octComb?.componentRecordIds?.length === 2, 'D4: Oct aggregate linked to 2 brand component IDs');
  const sepRollup = portfolio?.performance.safePeriodRollups.find((s) => s.periodStart === '2026-09-01');
  const octRollup = portfolio?.performance.safePeriodRollups.find((s) => s.periodStart === '2026-10-01');
  assert(sepRollup?.safeTotal === 16431957 && sepRollup.excludedAggregateCount === 1, 'D5: Sep safe rollup = 16,431,957 (0 double-counting)');
  assert(octRollup?.safeTotal === 18660786 && octRollup.excludedAggregateCount === 1, 'D6: Oct safe rollup = 18,660,786 (0 double-counting)');
  assert((sepRollup?.safeTotal || 0) + (octRollup?.safeTotal || 0) === 35092743, 'D7: Sep+Oct safe combined total = 35,092,743');
  assert(novRec?.recordNature === 'unconfirmed' && novRec.isAggregate === false, 'E1: November unconfirmed attribution preserved as unconfirmed');
  assert(ambigRec?.recordNature === 'unconfirmed' && ambigAudit?.flaggedForReview === true, 'I1: Ambiguous unattributed legacy record NOT guessed — preserved as unconfirmed + flaggedForReview=true');
  assert(st.performanceRecords.find((r) => r.id === 'pr-sep-comb')?.recordNature === undefined, 'I2: Input state objects NOT mutated in place');

  // F & G. assembleKnowledgeContext for TEST-C & TEST-E + Deduplication + Budget
  console.log('\nF / G. assembleKnowledgeContext() Integration for TEST-C & TEST-E');
  const TEST_C =
    'Lakukan diagnosa masalah bisnis Barakaya berdasarkan data Company Knowledge. Pisahkan secara tegas antara masalah marketing, masalah produk/positioning, masalah pricing, masalah operasional/kapasitas kreatif, dan kesenjangan data (missing information). Jangan mengarang data yang tidak ada.';
  const TEST_E =
    'Apakah Barakaya saat ini benar-benar membutuhkan kampanye marketing besar-besaran, atau justru intervensi lain (operasional, produk, data, atau optimasi toko) yang lebih mendesak? Berikan keputusan tegas (Ya / Tidak / Belum Sekarang) beserta justifikasi berbasis bukti Company Knowledge.';

  const assembledC = await assembleKnowledgeContext({
    companyId: BARAKAYA_ID,
    taskIntent: 'consult',
    query: TEST_C,
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: st,
  });
  const blockC = formatCompanyKnowledgePromptBlock(assembledC.context);

  assert(assembledC.context.contextMetadata.portfolioContextIncluded === true, 'F1: TEST-C includes Company Portfolio Context');
  assert(blockC.includes('[A. COMPANY OVERVIEW]') && blockC.includes('[B. BRAND PORTFOLIO]') && blockC.includes('[C. PRODUCT PORTFOLIO]') && blockC.includes('[D. BUSINESS PERFORMANCE') && blockC.includes('[E. STRATEGIC CONSTRAINTS'), 'F2: All 5 portfolio sections A–E rendered in prompt block');
  assert(blockC.includes('JIKAYASTUDIO') && blockC.includes('BarakayaMockup') && blockC.includes('BarakayaDaily') && blockC.includes('BARABEL'), 'F3: All 4 brands (including historical JIKAYASTUDIO) present in TEST-C prompt');
  assert(blockC.includes('ANTI-DOUBLE-COUNTING FINANCIAL RULE'), 'F4: Anti-double-counting rule enforced');
  assert(!/ref:ck-chunk-/.test(blockC), 'F5: No raw internal ck-chunk UUIDs leaked into prompt text');
  assert((assembledC.context.contextMetadata.portfolioCharsInjected || 0) <= 4200, 'F6: Portfolio header respects compact char budget');
  assert(
    !blockC.includes('truncated to budget') &&
      blockC.includes('Owner Decision') &&
      blockC.includes('Missing Info [NEEDS_CONFIRMATION'),
    'F6b: Compressed Portfolio Context contains ALL 5 sections including Owner Decisions & Missing Info with ZERO truncation',
  );
  assert((assembledC.context.contextMetadata.deduplicatedCompanyChunks || 0) >= 1, 'F7: Duplicate entity chunk deduplicated against portfolio header');

  const assembledE = await assembleKnowledgeContext({
    companyId: BARAKAYA_ID,
    taskIntent: 'consult',
    query: TEST_E,
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: st,
  });
  const blockE = formatCompanyKnowledgePromptBlock(assembledE.context);
  assert(assembledE.context.contextMetadata.portfolioContextIncluded === true, 'G1: TEST-E includes Company Portfolio Context');
  assert(blockE.includes('Maintain Premium Pricing') && blockE.includes('Missing Operational & Ad Metrics'), 'G2: Owner decisions & missing information present in TEST-E prompt');

  // H. Cross-Company Isolation
  console.log('\nH. Cross-Company Isolation');
  assert(!/Apex Skincare|Apex Glow Serum|Vitamin C Brightening Serum/i.test(blockC), 'H1: ZERO Apex Skincare leakage into Barakaya context');
  const assembledOther = await assembleKnowledgeContext({
    companyId: OTHER_CO_ID,
    taskIntent: 'consult',
    query: 'Analisis bisnis dan performa produk kami',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: st,
  });
  const blockOther = formatCompanyKnowledgePromptBlock(assembledOther.context);
  assert(blockOther.includes('Apex Skincare') && blockOther.includes('Apex Glow Serum'), 'H2: Other company receives its own portfolio context');
  assert(!/Barakaya|BARABEL|JIKAYASTUDIO|16,431,957/i.test(blockOther), 'H3: ZERO Barakaya leakage into Apex Skincare context');

  console.log(`\n=== SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
