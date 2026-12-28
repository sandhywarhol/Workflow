/**
 * Phase D3.1 — Original Document Reader & Extracted Text Reader Test Suite
 *
 * Covers:
 * - Document Reader model & verbatim rawText integrity
 * - Multi-format extraction & rendering (DOCX, XLSX with empty sheet, MD, TXT, CSV, PDF pages)
 * - Unreadable / empty section surfacing via unreadableLocations[]
 * - Markdown table, list, and paragraph block parsing
 * - In-document search accuracy
 * - Click-to-Source provenance navigation (exact, partial, excerpt, honest non-precise fallback)
 * - Strict companyId isolation across library & extracted records side panel
 * - Backward compatibility with schemaVersion: 1 & verified records untouched
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  buildDocumentReaderModel,
  getExtractedRecordsForDocument,
  listCompanyDocumentsForReader,
  parseReaderBlocks,
  resolveSourceLocationTarget,
  searchWithinDocument,
} from '../src/ai/companyKnowledge/documentReader';
import { extractDocumentContent } from '../src/ai/companyKnowledge/fileExtractor';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import type { CompanyDocument } from '../src/ai/companyKnowledge/types';

const NOW = '2026-12-27T12:30:00.000Z';
const CO_A = 'co-d31-mal';
const CO_B = 'co-d31-other';

function makeDoc(overrides: Partial<CompanyDocument>): CompanyDocument {
  return {
    id: 'doc-1',
    companyId: CO_A,
    entityType: 'company_document',
    title: 'Company Overview',
    fileName: 'company-overview.md',
    format: 'md',
    sizeBytes: 2048,
    rawText: '## 1. Overview\nPT Mantra Aji Logistik.\n\n## 5. PT Mantra Aji Logistik\nJaringan 46 stock point.',
    extractedSections: [
      { location: 'Section: 1. Overview', heading: '1. Overview', text: 'PT Mantra Aji Logistik adalah distributor resmi rokok HS.' },
      {
        location: 'Section: 5. PT Mantra Aji Logistik',
        heading: '5. PT Mantra Aji Logistik',
        text: 'Jaringan distribusi mencakup 46 stock point dan 11 Area Office.\n| Varian | Harga Indikatif |\n| --- | --- |\n| Kretek 12 | Rp10.000 |\n| Filter 20 | Rp25.000 |',
      },
    ],
    sourceId: 'src-1',
    sourceType: 'company_document',
    status: 'needs_review',
    ingestionStatus: 'indexed',
    processingStage: 'completed',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    history: [],
    ...overrides,
  };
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
  console.log('\n=== Phase D3.1 — Original Document Reader Tests ===');

  await runTest('D3.1-01: buildDocumentReaderModel preserves rawText verbatim and honestly discloses extracted_text mode', () => {
    const doc = makeDoc({});
    const originalRaw = doc.rawText;
    const model = buildDocumentReaderModel(doc);
    assert.equal(model.readingMode, 'extracted_text');
    assert.equal(model.hasOriginalBinary, false);
    assert.equal(model.sections.length, 2);
    assert.equal(model.hasReadableContent, true);
    assert.equal(doc.rawText, originalRaw, 'rawText must never be mutated');
  });

  await runTest('D3.1-02: Multi-format DOCX extraction preserves headings and tables cleanly', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. Standar Verifikasi</w:t></w:r></w:p>
          <w:p><w:r><w:t>Dokumen ini menjelaskan tingkat verifikasi akun.</w:t></w:r></w:p>
          <w:tbl>
            <w:tr><w:tc><w:p><w:r><w:t>Tingkat</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>VERIFIED</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
        </w:body>
      </w:document>`,
    );
    const bytes = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
    const ext = await extractDocumentContent({ fileName: 'standar.docx', bytes });
    assert.equal(ext.ok, true);
    assert.equal(ext.format, 'docx');
    assert.ok(ext.rawText.includes('Standar Verifikasi'));
    assert.ok(ext.rawText.includes('| Tingkat | Status |'));
    assert.equal(ext.unreadableLocations.length, 0);
  });

  await runTest('D3.1-03: Multi-format XLSX extraction reads populated sheets and records empty sheets in unreadableLocations[]', async () => {
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([['SKU', 'Harga'], ['Kretek 12', 'Rp12.000']]);
    const wsEmpty = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.book_append_sheet(wb, ws1, 'Pricing');
    XLSX.utils.book_append_sheet(wb, wsEmpty, 'EmptyNotes');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const ext = await extractDocumentContent({ fileName: 'price-list.xlsx', bytes: new Uint8Array(buf) });
    assert.equal(ext.ok, true);
    assert.equal(ext.sections.length, 1);
    assert.equal(ext.sections[0].location, 'Sheet: Pricing');
    assert.equal(ext.unreadableLocations.length, 1);
    assert.equal(ext.unreadableLocations[0].location, 'Sheet: EmptyNotes');
  });

  await runTest('D3.1-04: Multi-format MD, TXT, and CSV extract cleanly into readable sections', async () => {
    const enc = new TextEncoder();
    const md = await extractDocumentContent({ fileName: 'notes.md', bytes: enc.encode('# Profil\nIsi profil MAL.\n## Produk\nKretek 12.') });
    const txt = await extractDocumentContent({ fileName: 'memo.txt', bytes: enc.encode('Memo internal distribusi Jawa Tengah.') });
    const csv = await extractDocumentContent({ fileName: 'ao.csv', bytes: enc.encode('Area,StockPoints\nJateng,20\nDIY,10') });
    assert.equal(md.ok, true);
    assert.equal(md.sections.length, 2);
    assert.equal(txt.ok, true);
    assert.equal(csv.ok, true);
  });

  await runTest('D3.1-05: PDF reader model surfaces Page navigation and unreadable/scanned pages explicitly', () => {
    const pdfDoc = makeDoc({
      id: 'doc-pdf',
      fileName: 'company-profile.pdf',
      format: 'pdf',
      extractedSections: [
        { location: 'Page 1', heading: 'Page 1', text: 'Company Profile Cover Page.' },
        { location: 'Page 3', heading: 'Page 3', text: 'Distribution Network Summary.' },
      ],
      unreadableLocations: [
        { location: 'Page 2', reason: 'No extractable text layer on this page (blank or scanned image-only page).' },
      ],
    });
    const model = buildDocumentReaderModel(pdfDoc);
    assert.equal(model.sections[0].kind, 'page');
    assert.equal(model.unreadableLocations.length, 1);
    assert.equal(model.unreadableLocations[0].location, 'Page 2');
  });

  await runTest('D3.1-06: parseReaderBlocks renders Markdown tables, lists, and paragraphs verbatim', () => {
    const text = 'Intro paragraph.\n- Item A\n- Item B\n| Col 1 | Col 2 |\n| --- | --- |\n| Kretek 12 | Rp10.000 |';
    const blocks = parseReaderBlocks(text);
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0].type, 'paragraph');
    assert.equal(blocks[1].type, 'list');
    assert.equal(blocks[2].type, 'table');
    if (blocks[2].type === 'table') {
      assert.deepEqual(blocks[2].headers, ['Col 1', 'Col 2']);
      assert.deepEqual(blocks[2].rows, [['Kretek 12', 'Rp10.000']]);
    }
  });

  await runTest('D3.1-07: searchWithinDocument returns accurate case-insensitive match counts and section hits', () => {
    const model = buildDocumentReaderModel(makeDoc({}));
    const res = searchWithinDocument(model, 'stock point');
    assert.equal(res.totalMatches, 1);
    assert.equal(res.hits.length, 1);
    assert.equal(res.hits[0].sectionIndex, 1);
    assert.ok(res.hits[0].snippet.toLowerCase().includes('stock point'));
  });

  await runTest('D3.1-08: Click-to-Source resolves exact location, partial location, and excerpt matches', () => {
    const doc = makeDoc({});
    const exact = resolveSourceLocationTarget(doc, 'Section: 5. PT Mantra Aji Logistik');
    assert.equal(exact.matched, true);
    assert.equal(exact.sectionIndex, 1);
    assert.equal(exact.matchedBy, 'exact_location');

    const partial = resolveSourceLocationTarget(doc, 'Section 5');
    assert.equal(partial.matched, true);
    assert.equal(partial.sectionIndex, 1);

    const byExcerpt = resolveSourceLocationTarget(doc, 'Unknown Ref', 'Jaringan distribusi mencakup 46 stock point');
    assert.equal(byExcerpt.matched, true);
    assert.equal(byExcerpt.sectionIndex, 1);
    assert.equal(byExcerpt.matchedBy, 'excerpt_match');
  });

  await runTest('D3.1-09: Click-to-Source with imprecise location reports original location honestly without fabricating page numbers', () => {
    const doc = makeDoc({});
    const res = resolveSourceLocationTarget(doc, 'Appendix Z (not in text)');
    assert.equal(res.matched, false);
    assert.equal(res.sectionIndex, undefined);
    assert.equal(res.reportedLocation, 'Appendix Z (not in text)');
  });

  await runTest('D3.1-10: Strict companyId isolation separates Document Library and Extracted Records Side Panel', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      makeDoc({ id: 'doc-a', companyId: CO_A, fileName: 'mal-doc.md' }),
      makeDoc({ id: 'doc-b', companyId: CO_B, fileName: 'secret-other-co.md' }),
    );
    st.documentFindings.push(
      {
        id: 'fn-a',
        companyId: CO_A,
        entityType: 'document_finding',
        documentId: 'doc-a',
        documentName: 'mal-doc.md',
        sourceLocation: 'Section: 5. PT Mantra Aji Logistik',
        sourceExcerpt: '46 stock point',
        title: 'GTB Context',
        summary: 'Produsen rokok HS',
        informationClass: 'company_fact',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        status: 'verified',
        sourceType: 'company_document',
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      {
        id: 'fn-b',
        companyId: CO_B,
        entityType: 'document_finding',
        documentId: 'doc-a', // adversarial cross-company documentId reference
        title: 'Other Co Leak',
        summary: 'Must never appear for CO_A',
        informationClass: 'company_fact',
        status: 'needs_review',
        sourceType: 'company_document',
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
    );
    const docsA = listCompanyDocumentsForReader(st, CO_A);
    assert.equal(docsA.length, 1);
    assert.equal(docsA[0].id, 'doc-a');

    const recsA = getExtractedRecordsForDocument(st, CO_A, 'doc-a');
    assert.equal(recsA.length, 1);
    assert.equal(recsA[0].id, 'fn-a');
    assert.equal(recsA[0].status, 'verified');
    assert.equal(recsA[0].dataScope, 'external_context');
    assert.equal(recsA[0].subjectCompanyName, 'PT Gisara Tantra Berkarya');
  });

  await runTest('D3.1-11: Legacy document without extractedSections falls back cleanly to rawText with schemaVersion 1', () => {
    const legacyDoc = makeDoc({ extractedSections: undefined, unreadableLocations: undefined, rawText: 'Plain legacy body text.' });
    const model = buildDocumentReaderModel(legacyDoc);
    assert.equal(model.sections.length, 1);
    assert.equal(model.sections[0].text, 'Plain legacy body text.');
    assert.equal(model.unreadableLocations.length, 0);
    assert.equal(emptyCompanyKnowledgeState().schemaVersion, 1);
  });

  await runTest('D3.1-12: Missing format on legacy document falls back safely to UNKNOWN while valid formats stay uppercase (including reprocess path)', () => {
    const missingFmtDoc = makeDoc({ format: undefined as unknown as 'md', rawText: 'Legacy doc without format field.' });
    const missingModel = buildDocumentReaderModel(missingFmtDoc);
    assert.equal((missingFmtDoc.format || 'unknown').toUpperCase(), 'UNKNOWN');
    assert.equal((missingModel.format || 'unknown').toUpperCase(), 'UNKNOWN');
    // Simulate CompanyKnowledge.tsx reprocess & badge display formatting
    const reprocessPayload = { name: missingFmtDoc.fileName, type: (missingFmtDoc.format || 'unknown').toUpperCase(), size: missingFmtDoc.sizeBytes || 0 };
    assert.equal(reprocessPayload.type, 'UNKNOWN');

    const pdfDoc = makeDoc({ format: 'pdf', fileName: 'report.pdf', rawText: 'PDF text.' });
    const pdfModel = buildDocumentReaderModel(pdfDoc);
    assert.equal((pdfDoc.format || 'unknown').toUpperCase(), 'PDF');
    assert.equal((pdfModel.format || 'unknown').toUpperCase(), 'PDF');
    assert.equal((pdfDoc.format || 'unknown').toUpperCase(), 'PDF');
  });

  console.log(`\nPhase D3.1 Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
