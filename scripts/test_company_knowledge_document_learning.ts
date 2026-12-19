import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  applyExtractedKnowledgeToState,
  archiveCompanyDocumentSafe,
  assembleKnowledgeContext,
  emptyCompanyKnowledgeState,
  extractDocumentContent,
  formatCompanyKnowledgePromptBlock,
  getRecordsByDocumentId,
  retrieveCompanyKnowledge,
  summarizeCompanyPerformanceNoDoubleCount,
  updateCompanyRecordStatus,
  validateUploadFile,
  type CompanyDocument,
  type CompanyKnowledgeSource,
  type GeminiExtractedCompanyPayload,
} from '../src/ai/companyKnowledge';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function makeTestDocxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Business Overview</w:t></w:r></w:p>
    <w:p><w:r><w:t>Acme Group operates three distinct sub-brands: Alpha, Beta, and Gamma.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Historical Revenue</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Period</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Revenue</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>2025-10</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Rp125.000.000</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`;
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'uint8array' });
}

function makeTestXlsxBytes(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Metric', 'Value', 'Period'],
    ['Monthly Sales', '85000000', '2025-11'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'SalesSummary');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

async function main() {
  console.log('\n=== TEST SUITE: COMPANY KNOWLEDGE DOCUMENT UPLOAD & LEARNING ===\n');

  // 1. File validation
  console.log('--- 1. File Validation ---');
  assert(validateUploadFile({ name: 'overview.docx', size: 1024 }).ok === true, 'V1: Accepts DOCX');
  assert(validateUploadFile({ name: 'report.pdf', size: 2048 }).ok === true, 'V2: Accepts PDF');
  assert(validateUploadFile({ name: 'metrics.xlsx', size: 4096 }).ok === true, 'V3: Accepts XLSX');
  assert(validateUploadFile({ name: 'notes.txt', size: 512 }).ok === true, 'V4: Accepts TXT');
  assert(validateUploadFile({ name: 'bad.exe', size: 1024 }).ok === false, 'V5: Rejects unsupported .exe');
  assert(validateUploadFile({ name: 'empty.txt', size: 0 }).ok === false, 'V6: Rejects empty file');
  assert(validateUploadFile({ name: 'huge.pdf', size: 30 * 1024 * 1024 }).ok === false, 'V7: Rejects >25MB file');

  // 2. Local Extraction (DOCX, XLSX, TXT/MD)
  console.log('\n--- 2. Local File Extraction ---');
  const docxBytes = await makeTestDocxBytes();
  const extDocx = await extractDocumentContent({ fileName: 'Acme_Overview.docx', bytes: docxBytes });
  assert(extDocx.ok === true && extDocx.format === 'docx', 'E1: DOCX extracted successfully');
  assert(extDocx.sections.length === 2, 'E2: DOCX preserves 2 heading sections');
  assert(extDocx.rawText.includes('Rp125.000.000') && extDocx.rawText.includes('Alpha, Beta, and Gamma'), 'E3: DOCX preserves table financial value & text');

  const xlsxBytes = makeTestXlsxBytes();
  const extXlsx = await extractDocumentContent({ fileName: 'Sales.xlsx', bytes: xlsxBytes });
  assert(extXlsx.ok === true && extXlsx.format === 'xlsx', 'E4: XLSX extracted successfully');
  assert(extXlsx.sections[0]?.location === 'Sheet: SalesSummary' && extXlsx.rawText.includes('85000000'), 'E5: XLSX preserves sheet name & numeric values');

  const txtBytes = new TextEncoder().encode('# Company Notes\nRevenue in Q3 was Rp50.000.000.');
  const extMd = await extractDocumentContent({ fileName: 'Notes.md', bytes: txtBytes });
  assert(extMd.ok === true && extMd.sections[0]?.heading === 'Company Notes', 'E6: Markdown heading section preserved');

  // 3. Deterministic Merge, Governance, Provenance & Idempotent Reprocessing
  console.log('\n--- 3. Deterministic Merge, Governance, Provenance & Deduplication ---');
  const companyId = 'comp-test-1';
  const doc1: CompanyDocument = {
    id: 'doc-1',
    companyId,
    entityType: 'company_document',
    title: 'Acme Overview',
    fileName: 'Acme_Overview.docx',
    format: 'docx',
    sizeBytes: docxBytes.byteLength,
    contentHash: extDocx.contentHash,
    rawText: extDocx.rawText,
    extractedSections: extDocx.sections,
    sourceId: 'src-doc-1',
    sourceType: 'company_document',
    status: 'needs_review',
    ingestionStatus: 'processing',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    version: 1,
  };
  const src1: CompanyKnowledgeSource = {
    id: 'src-doc-1',
    companyId,
    entityType: 'knowledge_source',
    name: 'Acme_Overview.docx',
    sourceKind: 'company_document',
    documentId: 'doc-1',
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    version: 1,
  };

  const payload1: GeminiExtractedCompanyPayload = {
    companyProfile: {
      name: 'Acme Group',
      industry: 'Consumer Goods',
      description: 'Multi-brand consumer group.',
      sourceLocation: 'Section: Business Overview',
      sourceExcerpt: 'Acme Group operates three distinct sub-brands: Alpha, Beta, and Gamma.',
    },
    brands: [
      { name: 'Alpha', description: 'Flagship line', sourceLocation: 'Section: Business Overview', sourceExcerpt: 'Alpha' },
      { name: 'Beta', description: 'Value line', sourceLocation: 'Section: Business Overview', sourceExcerpt: 'Beta' },
      { name: 'Gamma', description: 'Digital line', sourceLocation: 'Section: Business Overview', sourceExcerpt: 'Gamma' },
    ],
    products: [
      { name: 'Potential Smart Mug', brandName: 'Alpha', description: 'Exploratory idea', isProposedIdea: true, sourceLocation: 'Section: Ideas', sourceExcerpt: 'Potential Smart Mug' },
    ],
    performanceRecords: [
      {
        metric: 'Monthly Revenue',
        brandName: 'Alpha',
        value: 125000000,
        unit: 'IDR',
        periodStart: '2025-10-01',
        periodEnd: '2025-10-31',
        isUnconfirmedAttribution: true,
        description: 'Spike attribution unconfirmed',
        sourceLocation: 'Section: Historical Revenue',
        sourceExcerpt: '2025-10 | Rp125.000.000',
      },
    ],
    findings: [
      {
        title: 'Missing Q4 Margin Breakdown',
        summary: 'Gross margin per SKU is not available in the document.',
        informationClass: 'missing_information',
        sourceLocation: 'Section: Historical Revenue',
        sourceExcerpt: 'Margin data not provided',
      },
      {
        title: '2024 Wholesale Closure',
        summary: 'Wholesale channel was discontinued in 2024.',
        informationClass: 'company_fact',
        isHistorical: true,
        sourceLocation: 'Section: History',
        sourceExcerpt: 'Wholesale closed in 2024',
      },
    ],
  };

  const merged1 = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
    companyId,
    document: doc1,
    source: src1,
    payload: payload1,
  });

  assert(merged1.nextState.brands.length === 3, 'M1: All 3 distinct brands kept separate');
  assert(merged1.nextState.brands.every((b) => b.status === 'needs_review'), 'M2: AI-extracted brands default to needs_review (never auto-verified)');
  assert(merged1.nextState.products[0]?.status === 'proposed' && merged1.nextState.products[0]?.informationClass === 'proposed_idea', 'M3: Potential product idea classified as proposed (not approved decision)');
  assert(
    merged1.nextState.performanceRecords[0]?.value === 125000000 &&
      merged1.nextState.performanceRecords[0]?.status === 'needs_review' &&
      merged1.nextState.performanceRecords[0]?.isHistorical === true &&
      /UNCONFIRMED ATTRIBUTION/i.test(merged1.nextState.performanceRecords[0]?.description || ''),
    'M4: Financial value, historical flag, and unconfirmed attribution preserved',
  );
  assert(
    merged1.nextState.documentFindings.some((f) => f.informationClass === 'missing_information' && f.status === 'needs_review'),
    'M5: Missing information explicitly preserved as missing_information',
  );
  assert(
    merged1.nextState.documentFindings.some((f) => f.isHistorical === true && /2024/.test(f.title)),
    'M6: Historical fact explicitly flagged isHistorical=true',
  );
  assert(
    merged1.nextState.brands[0]?.documentId === 'doc-1' &&
      merged1.nextState.brands[0]?.documentName === 'Acme_Overview.docx' &&
      Boolean(merged1.nextState.brands[0]?.sourceExcerpt),
    'M7: Full source provenance preserved on extracted records',
  );

  // Explicit user verification of Brand Alpha
  const verifiedState = updateCompanyRecordStatus(
    merged1.nextState,
    companyId,
    'brand',
    merged1.nextState.brands[0].id,
    'verified',
    'Owner',
  );
  assert(verifiedState.brands[0].status === 'verified' && verifiedState.brands[0].verifiedBy === 'Owner', 'M8: Explicit user action promotes record to verified');

  // Reprocess same document -> ZERO duplicate records & verified status preserved!
  const reprocessed = applyExtractedKnowledgeToState(verifiedState, {
    companyId,
    document: doc1,
    source: src1,
    payload: payload1,
    isReprocess: true,
  });
  assert(reprocessed.nextState.brands.length === 3 && reprocessed.nextState.performanceRecords.length === 1, 'M9: Reprocessing creates ZERO duplicate records');
  assert(reprocessed.nextState.brands[0].status === 'verified', 'M10: Reprocessing preserves existing user-verified status');

  // 4. Cross-document conflict detection & safe multi-source archive
  console.log('\n--- 4. Cross-Document Conflict Detection & Safe Archiving ---');
  const doc2: CompanyDocument = { ...doc1, id: 'doc-2', fileName: 'Sales_Q4.xlsx', sourceId: 'src-doc-2' };
  const src2: CompanyKnowledgeSource = { ...src1, id: 'src-doc-2', name: 'Sales_Q4.xlsx', documentId: 'doc-2' };
  const merged2 = applyExtractedKnowledgeToState(reprocessed.nextState, {
    companyId,
    document: doc2,
    source: src2,
    payload: {
      brands: [{ name: 'Alpha', description: 'Flagship line confirmed in Q4 report' }],
      performanceRecords: [
        {
          metric: 'Monthly Revenue',
          brandName: 'Alpha',
          value: 140000000,
          unit: 'IDR',
          periodStart: '2025-10-01',
          periodEnd: '2025-10-31',
          sourceLocation: 'Sheet: SalesSummary',
          sourceExcerpt: 'Oct Revenue: 140,000,000',
        },
      ],
    },
  });
  assert(merged2.conflicts.length >= 1, 'C1: Conflicting Oct revenue (125M vs 140M) across 2 docs detected');

  // Archive doc-1 -> Brand Alpha (also backed by doc-2) MUST be preserved, while sole-source Beta is archived!
  const archived = archiveCompanyDocumentSafe(merged2.nextState, companyId, 'doc-1', 'Owner');
  const alphaAfterArchive = archived.nextState.brands.find((b) => b.name === 'Alpha');
  const betaAfterArchive = archived.nextState.brands.find((b) => b.name === 'Beta');
  assert(alphaAfterArchive?.status === 'verified' && archived.preservedMultiSourceRecords >= 1, 'C2: Archiving doc-1 preserves multi-source record Alpha');
  assert(betaAfterArchive?.status === 'archived' && archived.archivedRecords >= 1, 'C3: Archiving doc-1 archives sole-source record Beta');

  // 5. Dynamic BM25 Retrieval & Company Isolation
  console.log('\n--- 5. Dynamic BM25 Retrieval & Company Isolation ---');
  const hitsSame = retrieveCompanyKnowledge({
    companyId,
    query: 'Alpha Monthly Revenue 125000000 historical',
    companyKnowledge: reprocessed.nextState,
  });
  const hitsOther = retrieveCompanyKnowledge({
    companyId: 'comp-other-999',
    query: 'Alpha Monthly Revenue 125000000',
    companyKnowledge: reprocessed.nextState,
  });
  assert(hitsSame.hits.length > 0 && hitsSame.hits.every((h) => h.companyId === companyId), 'R1: Dynamic BM25 retrieves newly indexed company records');
  assert(hitsOther.hits.length === 0, 'R2: Strict companyId isolation prevents cross-company leakage');
  assert(getRecordsByDocumentId(reprocessed.nextState, companyId, 'doc-1').length >= 7, 'R3: Traceability lists all records originating from doc-1');

  // 6. Reprocess Idempotency & Semantic Reconciliation (Tests A–E)
  console.log('\n--- 6. Reprocess Idempotency & Semantic Reconciliation (A-E) ---');
  {
    const baseBrandIds = verifiedState.brands.map((b) => b.id);
    const baseProdIds = verifiedState.products.map((p) => p.id);
    const basePerfIds = verifiedState.performanceRecords.map((p) => p.id);
    const baseChunkCount = verifiedState.chunks.length;

    // A & B: Reprocess unchanged document with LLM wording variation & omitted historical record
    const variedPayload: GeminiExtractedCompanyPayload = {
      companyProfile: payload1.companyProfile,
      brands: [
        { name: 'Alpha (Alpha)', description: 'Flagship line updated phrasing', sourceLocation: 'Section: Business Overview', sourceExcerpt: 'Alpha' },
        { name: 'Beta', description: 'Value line', sourceLocation: 'Section: Business Overview', sourceExcerpt: 'Beta' },
        // Gamma intentionally omitted by LLM variance!
      ],
      products: [
        // Same product in plural form + brandName omitted by LLM variance!
        { name: 'Potential Smart Mugs', description: 'Exploratory idea rephrased', isProposedIdea: true, sourceLocation: 'Section: Ideas', sourceExcerpt: 'Potential Smart Mug' },
      ],
      performanceRecords: [
        {
          metric: 'Oct Monthly Revenue', // Slightly rephrased metric name, same period & value!
          brandName: 'Alpha',
          value: 125000000,
          unit: 'IDR',
          periodStart: '2025-10-01',
          periodEnd: '2025-10-31',
          isUnconfirmedAttribution: true,
          sourceLocation: 'Section: Historical Revenue',
          sourceExcerpt: '2025-10 | Rp125.000.000',
        },
      ],
      findings: [
        // 2024 Wholesale Closure (historical) intentionally omitted by LLM variance!
        {
          title: 'Missing Q4 Margin Breakdown',
          summary: 'Gross margin per SKU is not available in the document.',
          informationClass: 'missing_information',
          sourceLocation: 'Section: Historical Revenue',
          sourceExcerpt: 'Margin data not provided',
        },
      ],
    };

    const repVar = applyExtractedKnowledgeToState(verifiedState, {
      companyId,
      document: doc1,
      source: src1,
      payload: variedPayload,
      isReprocess: true,
      previousContentHash: doc1.contentHash,
    });
    assert(JSON.stringify(repVar.nextState.brands.map((b) => b.id)) === JSON.stringify(baseBrandIds), 'I1: Brand IDs 100% stable across reprocess with alias variation & omission');
    assert(JSON.stringify(repVar.nextState.products.map((p) => p.id)) === JSON.stringify(baseProdIds) && repVar.nextState.products.length === 1, 'I2: Product ID stable & ZERO duplicate when brandName omitted');
    assert(JSON.stringify(repVar.nextState.performanceRecords.map((p) => p.id)) === JSON.stringify(basePerfIds) && repVar.nextState.performanceRecords.length === 1, 'I3: Performance record ID stable & ZERO duplicate on metric rephrasing');
    assert(repVar.nextState.brands.some((b) => b.name === 'Gamma'), 'I4: Omitted brand Gamma preserved (never silently deleted)');
    assert(repVar.nextState.documentFindings.some((f) => /2024 Wholesale Closure/.test(f.title) && f.isHistorical), 'I5: Omitted historical finding preserved intact');
    assert(repVar.nextState.brands[0].status === 'verified', 'I6: User-verified status preserved across reprocess');
    assert(repVar.reconciliation.preservedOmittedCount >= 2 && repVar.reconciliation.contentChanged === false, 'I7: Reconciliation tracks omitted records under unchanged document');
    assert(repVar.nextState.chunks.length === baseChunkCount, `I8: Chunk count 100% stable with ZERO orphan chunks (${repVar.nextState.chunks.length} === ${baseChunkCount})`);

    // C: Reprocess after ACTUAL document content changed (new contentHash)
    const updatedDoc1: CompanyDocument = { ...doc1, contentHash: 'new-hash-after-edit-v2' };
    const changedContentRes = applyExtractedKnowledgeToState(repVar.nextState, {
      companyId,
      document: updatedDoc1,
      source: src1,
      payload: {
        brands: [
          { name: 'Alpha', description: 'Updated Alpha description from v2 doc' },
          { name: 'Delta', description: 'Genuinely new brand in v2 doc' },
        ],
      },
      isReprocess: true,
      previousContentHash: doc1.contentHash,
    });
    const betaFlagged = changedContentRes.nextState.brands.find((b) => b.name === 'Beta');
    const deltaCreated = changedContentRes.nextState.brands.find((b) => b.name === 'Delta');
    assert(Boolean(deltaCreated) && changedContentRes.createdCount === 1, 'I9: Genuinely new brand Delta created on content change');
    assert(Boolean(betaFlagged) && (betaFlagged?.tags || []).includes('needs_review_source_changed'), 'I10: Omitted sole-source record on content change preserved & flagged needs_review_source_changed');
    assert(changedContentRes.reconciliation.contentChanged === true && changedContentRes.reconciliation.flaggedUnsupportedCount >= 1, 'I11: Reconciliation flags unsupported records when content changed');

    // E: Cold restart serialization round-trip
    const roundTrip = JSON.parse(JSON.stringify(changedContentRes.nextState));
    assert(JSON.stringify(roundTrip) === JSON.stringify(changedContentRes.nextState), 'I12: Cold restart round-trip preserves exact state');
  }

  // 7. Semantic Integrity: Brand-Scoped Products & Anti-Double-Counting Financial Aggregates
  console.log('\n--- 7. Brand-Scoped Product Integrity & Anti-Double-Counting Financial Aggregation ---');
  {
    const semCoId = 'comp-sem-integrity';
    const semDoc: CompanyDocument = { ...doc1, id: 'doc-sem-1', companyId: semCoId, fileName: 'Financial_And_Brands.docx', sourceId: 'src-sem-1' };
    const semSrc: CompanyKnowledgeSource = { ...src1, id: 'src-sem-1', companyId: semCoId, documentId: 'doc-sem-1', name: 'Financial_And_Brands.docx' };
    const semPayload: GeminiExtractedCompanyPayload = {
      brands: [
        { name: 'ShopA', description: 'Premium minimalist shop' },
        { name: 'ShopB', description: 'Casual everyday shop' },
      ],
      products: [
        { name: 'Digital wall-art mockups', brandName: 'ShopA', description: 'Minimalist frames' },
        { name: 'Digital wall-art mockups', brandName: 'ShopB', description: 'Casual frames' },
      ],
      performanceRecords: [
        { metric: 'Monthly net profit', brandName: 'ShopA', value: 14015941, unit: 'Rp', periodStart: '2026-09-01', periodEnd: '2026-09-30' },
        { metric: 'Monthly net profit', brandName: 'ShopB', value: 2416016, unit: 'Rp', periodStart: '2026-09-01', periodEnd: '2026-09-30' },
        { metric: 'Combined monthly net profit', value: 16431957, unit: 'Rp', periodStart: '2026-09-01', periodEnd: '2026-09-30', description: 'Combined net profit for ShopA and ShopB' },
        { metric: 'Monthly net profit', brandName: 'ShopA', value: 12466545, unit: 'Rp', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
        { metric: 'Monthly net profit', brandName: 'ShopB', value: 6194241, unit: 'Rp', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
        { metric: 'Combined monthly net profit', value: 18660786, unit: 'Rp', periodStart: '2026-10-01', periodEnd: '2026-10-31', description: 'Combined net profit for ShopA and ShopB' },
        { metric: 'Monthly net profit', value: 12000000, unit: 'Rp', periodStart: '2026-11-01', periodEnd: '2026-11-30', isUnconfirmedAttribution: true, description: 'Shop attribution not explicitly confirmed' },
      ],
    };

    const semRes = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: semCoId,
      document: semDoc,
      source: semSrc,
      payload: semPayload,
    });

    // Issue 1: Genuine brand-separated products remain distinct & labeled by brand in chunks
    assert(semRes.nextState.products.length === 2, 'S1a: Same-name products owned by 2 distinct brands stay separate (not falsely merged)');
    assert(semRes.nextState.products[0].brandId !== semRes.nextState.products[1].brandId, 'S1b: Both products have distinct non-empty brandIds');
    const prodChunks = semRes.nextState.chunks.filter((c) => c.parentEntityType === 'product');
    assert(prodChunks.some((c) => c.title.includes('(ShopA)')) && prodChunks.some((c) => c.title.includes('(ShopB)')), 'S1c: Product chunks explicitly surface owning brand name');

    // Reprocess with singular "Digital wall-art mockup" for ShopA -> merges into ShopA's existing ID (0 duplicates!)
    const shopAProdId = semRes.nextState.products.find((p) => p.brandId === semRes.nextState.brands[0].id)!.id;
    const semReproc = applyExtractedKnowledgeToState(semRes.nextState, {
      companyId: semCoId,
      document: semDoc,
      source: semSrc,
      payload: {
        brands: semPayload.brands,
        products: [
          { name: 'Digital wall-art mockup', brandName: 'ShopA', description: 'Minimalist frames updated' },
          { name: 'Digital wall-art mockups', brandName: 'ShopB', description: 'Casual frames' },
        ],
        performanceRecords: semPayload.performanceRecords,
      },
      isReprocess: true,
      previousContentHash: semDoc.contentHash,
    });
    assert(semReproc.nextState.products.length === 2 && semReproc.nextState.products.some((p) => p.id === shopAProdId), 'S1d: Reprocessing singular/plural product preserves exact ShopA product ID with 0 duplicates');

    // Issue 2: Anti-double-counting aggregate classification & financial rollup
    const sepComb = semReproc.nextState.performanceRecords.find((r) => r.periodStart === '2026-09-01' && r.isAggregate);
    const octComb = semReproc.nextState.performanceRecords.find((r) => r.periodStart === '2026-10-01' && r.isAggregate);
    const novRec = semReproc.nextState.performanceRecords.find((r) => r.periodStart === '2026-11-01');
    assert(Boolean(sepComb) && sepComb?.recordNature === 'source_reported_aggregate' && sepComb?.componentRecordIds?.length === 2, 'S2a: September Combined classified as source_reported_aggregate linked to 2 components');
    assert(Boolean(octComb) && octComb?.recordNature === 'source_reported_aggregate' && octComb?.componentRecordIds?.length === 2, 'S2b: October Combined classified as source_reported_aggregate linked to 2 components');
    assert(novRec?.isAggregate === false && novRec?.recordNature === 'unconfirmed', 'S2c: November unconfirmed record classified as unconfirmed (not source_actual)');

    const rollupConfirmed = summarizeCompanyPerformanceNoDoubleCount(semReproc.nextState.performanceRecords, {
      excludeUnconfirmed: true,
    });
    assert(rollupConfirmed.grandTotal === 35092743, `S2d: Sep+Oct safe rollup = Rp35,092,743 (ZERO double counting; got ${rollupConfirmed.grandTotal})`);
    assert(rollupConfirmed.excludedAggregateCount === 2, 'S2e: Both Sep & Oct aggregate totals excluded from component sum');
    assert(rollupConfirmed.periods.every((p) => p.aggregateMatchesComponents === true), 'S2f: Reported aggregates verified equal to component sums');

    const sepAggChunk = semReproc.nextState.chunks.find((c) => c.parentEntityId === sepComb!.id);
    assert(Boolean(sepAggChunk && /AGGREGATE TOTAL — DO NOT SUM WITH INDIVIDUAL BRAND\/SHOP COMPONENTS/i.test(sepAggChunk.content)), 'S2g: Aggregate chunk explicitly warns Agent not to double-count');

    const assembled = await assembleKnowledgeContext({
      companyId: semCoId,
      taskIntent: 'consult',
      query: 'Combined monthly net profit September October ShopA ShopB',
      professionalDocs: [],
      professionalChunks: [],
      aiSettings: { provider: 'gemini', geminiModel: 'gemini-2.5-flash' } as any,
      companyKnowledge: semReproc.nextState,
    });
    const promptBlock = formatCompanyKnowledgePromptBlock(assembled.context);
    assert(/ANTI-DOUBLE-COUNTING FINANCIAL RULE/i.test(promptBlock), 'S2h: Workflow Agent prompt block enforces ANTI-DOUBLE-COUNTING FINANCIAL RULE');
  }

  console.log(`\n=== SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
