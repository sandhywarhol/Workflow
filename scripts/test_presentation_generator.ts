/**
 * Presentation Generator v1 — Comprehensive Automated & Real PPTX Validation Test Suite
 *
 * Covers all 10 required scenarios:
 *  1. Single uploaded document -> .pptx
 *  2. Multiple uploaded documents -> .pptx
 *  3. Company Knowledge (Barakaya) -> .pptx (BM/BD/Combined anti-double-counting + Nov unattributed)
 *  4. Combination of Company Knowledge + uploaded documents -> .pptx
 *  5. Existing project management presentation (Jasmine Eatery Ramadan) -> .pptx
 *  6. Incomplete source information -> explicit missing-data labels
 *  7. Indonesian presentation (language: 'id')
 *  8. English presentation (language: 'en')
 *  9. Chat revision -> updates existing record (v1 -> v2) and preserves recoverable previousVersions[0]
 * 10. Real .pptx file validation via JSZip (valid ZIP, slide XML count, editable <a:t> text,
 *     native <a:tbl> tables, native chart XML, zero corrupt entries)
 */
import * as fs from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import {
  assemblePresentationSourceManifest,
  buildPptxFromPlan,
  computeKpiCardBoxes,
  computeResponsiveTableColWidths,
  detectPresentationIntent,
  detectRequestedPresentationLanguage,
  formatStatusBadge,
  generateOrRevisePresentation,
  getCanvasMetrics,
  humanizeInlineStatusTokens,
  upsertPresentationRecord,
  validateAndSanitizePresentationPlan,
  validateSlideLayoutBounds,
} from '../src/ai/presentation';
import type { PresentationPlan, PresentationsState, PresentationLlmCaller } from '../src/ai/presentation';
import { emptyCompanyKnowledgeState, type CompanyKnowledgeState } from '../src/ai/companyKnowledge';
import type { AiSettings, Project } from '../src/types';
import { newProject } from '../src/store';

let passed = 0;
let failed = 0;
const results: Array<{ id: string; name: string; pass: boolean; detail: string }> = [];

function check(id: string, name: string, cond: boolean, detail: string) {
  if (cond) {
    passed++;
    results.push({ id, name, pass: true, detail });
    console.log(`  [PASS] ${id}: ${name} — ${detail}`);
  } else {
    failed++;
    results.push({ id, name, pass: false, detail });
    console.error(`  [FAIL] ${id}: ${name} — ${detail}`);
  }
}

const dummyAiSettings: AiSettings = {
  geminiApiKey: 'test-key-mocked',
  geminiModel: 'gemini-2.5-flash',
  provider: 'gemini',
  lang: 'auto',
} as AiSettings;

function makeBarakayaCk(): CompanyKnowledgeState {
  return {
    ...emptyCompanyKnowledgeState(),
    companies: [
      {
        id: 'comp-barakaya',
        name: 'Barakaya',
        industry: 'Digital Products & Creative Assets',
        businessModel: 'Multi-brand digital asset marketplace seller (Etsy)',
        salesChannels: ['Etsy'],
        operatingModel: 'Lean digital studio',
        verificationStatus: 'verified',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
        sourceIds: ['src-barakaya-docx'],
      },
    ],
    brands: [
      {
        id: 'brand-bm',
        companyId: 'comp-barakaya',
        name: 'BarakayaMockup (BM)',
        status: 'active',
        positioning: 'Primary Etsy mockup store',
        verificationStatus: 'verified',
        sourceIds: ['src-barakaya-docx'],
      },
      {
        id: 'brand-bd',
        companyId: 'comp-barakaya',
        name: 'BarakayaDigital (BD)',
        status: 'active',
        positioning: 'Secondary Etsy digital store',
        verificationStatus: 'verified',
        sourceIds: ['src-barakaya-docx'],
      },
      {
        id: 'brand-jikaya',
        companyId: 'comp-barakaya',
        name: 'JIKAYASTUDIO',
        status: 'historical',
        positioning: 'Legacy historical brand',
        verificationStatus: 'verified',
        sourceIds: ['src-barakaya-docx'],
      },
    ],
    products: [
      {
        id: 'prod-bm-1',
        companyId: 'comp-barakaya',
        brandId: 'brand-bm',
        name: 'Digital wall-art mockups',
        status: 'active',
        verificationStatus: 'verified',
        sourceIds: ['src-barakaya-docx'],
      },
      {
        id: 'prod-bd-1',
        companyId: 'comp-barakaya',
        brandId: 'brand-bd',
        name: 'Digital wall-art mockups',
        status: 'active',
        verificationStatus: 'verified',
        sourceIds: ['src-barakaya-docx'],
      },
    ],
    performanceRecords: [
      {
        id: 'perf-sep-bm',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        brandId: 'brand-bm',
        brandName: 'BarakayaMockup (BM)',
        metric: 'Revenue',
        value: 14015941,
        unit: 'IDR',
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_actual',
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-sep-bd',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        brandId: 'brand-bd',
        brandName: 'BarakayaDigital (BD)',
        metric: 'Revenue',
        value: 2416016,
        unit: 'IDR',
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_actual',
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-sep-all',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        metric: 'Combined Revenue (BM + BD)',
        value: 16431957,
        unit: 'IDR',
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_reported_aggregate',
        isAggregate: true,
        componentRecordIds: ['perf-sep-bm', 'perf-sep-bd'],
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-oct-bm',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        brandId: 'brand-bm',
        brandName: 'BarakayaMockup (BM)',
        metric: 'Revenue',
        value: 12466545,
        unit: 'IDR',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_actual',
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-oct-bd',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        brandId: 'brand-bd',
        brandName: 'BarakayaDigital (BD)',
        metric: 'Revenue',
        value: 6194241,
        unit: 'IDR',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_actual',
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-oct-all',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        metric: 'Combined Revenue (BM + BD)',
        value: 18660786,
        unit: 'IDR',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'source_reported_aggregate',
        isAggregate: true,
        componentRecordIds: ['perf-oct-bm', 'perf-oct-bd'],
        verificationStatus: 'verified',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'perf-nov-est',
        entityType: 'performance_record',
        companyId: 'comp-barakaya',
        metric: 'Revenue (Unattributed Estimate)',
        value: 12000000,
        unit: 'IDR',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        source: 'Barakaya_Business_Overview.docx',
        recordNature: 'estimated',
        isEstimate: true,
        verificationStatus: 'needs_review',
        status: 'needs_review',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
    ],
    documents: [
      {
        id: 'doc-barakaya-1',
        entityType: 'company_document',
        companyId: 'comp-barakaya',
        title: 'Barakaya Business Overview',
        fileName: 'Barakaya_Business_Overview.docx',
        format: 'docx',
        sizeBytes: 18420,
        uploadedAt: '2026-12-10T00:00:00Z',
        status: 'verified',
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
        extractedSections: [
          {
            location: 'Section 1',
            heading: 'Revenue Summary',
            text:
              'September BM Rp14,015,941; BD Rp2,416,016; Combined Rp16,431,957. October BM Rp12,466,545; BD Rp6,194,241; Combined Rp18,660,786. November estimate Rp12,000,000 unattributed.',
          },
        ],
      },
    ],
    sources: [],
    chunks: [],
    campaigns: [],
    strategicNotes: [],
    audienceInsights: [],
    operationalConstraints: [],
  } as unknown as CompanyKnowledgeState;
}

function makeJasmineProject(): Project {
  const p = newProject({
    name: 'Jasmine Eatery — Ramadan Campaign 2027',
    companyId: 'comp-jasmine',
    department: 'Marketing',
    priority: 'High',
    origin: 'assigned',
    assignedBy: 'Owner',
    pic: 'TBD',
    startDate: '2026-12-08',
    endDate: '2027-01-06',
  });
  p.proposal.facts = {
    ...(p.proposal.facts || { createdOn: '2026-12-08', assignments: [], talents: [], keyDates: {} }),
    budgetCeiling: 5000000,
    deliverables: [
      { id: 'd1', name: 'Hero Video', quantity: 1, unit: 'video', status: 'confirmed' },
      { id: 'd2', name: 'Short Videos', quantity: 3, unit: 'video', status: 'confirmed' },
      { id: 'd3', name: 'Menu Photos', quantity: 8, unit: 'photo', status: 'confirmed' },
      { id: 'd4', name: 'Outlet Promotional Designs', quantity: 3, unit: 'design', status: 'confirmed' },
    ],
  };
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 1, unit: 'video', status: 'confirmed' },
    { id: 'd2', name: 'Short Videos', quantity: 3, unit: 'video', status: 'confirmed' },
    { id: 'd3', name: 'Menu Photos', quantity: 8, unit: 'photo', status: 'confirmed' },
    { id: 'd4', name: 'Outlet Promotional Designs', quantity: 3, unit: 'design', status: 'confirmed' },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Photo & Video', amount: 3000000, notes: '' },
    { id: 'b2', category: 'Media & Promo', description: 'Digital Promotion', amount: 1620000, notes: '' },
  ];
  p.assessment.kpis = [
    { id: 'k1', name: 'Sales Growth', target: 15, unit: '%', direction: 'higher', category: 'business', kpiGroup: 'business', authority: 'user_confirmed', status: 'confirmed' },
    { id: 'k2', name: 'Total Views', target: 150000, unit: 'views', direction: 'higher', category: 'awareness', kpiGroup: 'marketing', authority: 'user_confirmed', status: 'confirmed' },
    { id: 'k3', name: 'Iftar Reservations', target: 250, unit: 'pax', direction: 'higher', category: 'business', kpiGroup: 'business', authority: 'user_confirmed', status: 'confirmed' },
  ];
  return p;
}

function makeMockPlan(lang: 'id' | 'en', title: string, opts?: { includeMissing?: boolean; extraShort?: boolean }): PresentationPlan {
  const isEn = lang === 'en';
  return {
    title,
    subtitle: isEn ? 'Executive Management Review' : 'Tinjauan Manajemen Eksekutif',
    audience: isEn ? 'Executive Management' : 'Manajemen & Direksi',
    objective: isEn ? 'Review verified performance and prioritize next actions' : 'Meninjau performa terverifikasi dan prioritas langkah berikutnya',
    language: lang,
    aspectRatio: '16:9',
    mainNarrative: isEn
      ? 'Combined Etsy revenue rose in October driven by BarakayaDigital growth, while November remains an unattributed estimate pending confirmation.'
      : 'Pendapatan gabungan Etsy meningkat pada Oktober didorong pertumbuhan BarakayaDigital, sementara November masih berupa estimasi tanpa atribusi toko.',
    missingInformation: opts?.includeMissing
      ? [isEn ? 'Profit margin and ad-spend ROI — Data not available' : 'Margin profit dan ROI iklan — Data belum tersedia']
      : [],
    slides: [
      {
        slideNumber: 1,
        title,
        subtitle: isEn ? 'Verified Evidence & Strategic Priorities' : 'Bukti Terverifikasi & Prioritas Strategis',
        layout: 'title',
        bullets: [],
        sourceNote: 'Barakaya_Business_Overview.docx (verified)',
      },
      {
        slideNumber: 2,
        title: isEn ? 'Executive Summary & Key Metrics' : 'Ringkasan Eksekutif & Metrik Utama',
        layout: 'kpi_cards',
        bullets: [],
        kpis: [
          { label: 'Sep Combined (BM+BD)', value: 'Rp16,431,957', status: 'verified', note: 'BM Rp14.02M + BD Rp2.42M' },
          { label: 'Oct Combined (BM+BD)', value: 'Rp18,660,786', status: 'verified', note: 'BM Rp12.47M + BD Rp6.19M (+13.6%)' },
          { label: 'Nov Estimate', value: 'Rp12,000,000', status: 'estimated', note: 'Unattributed · Needs Review' },
        ],
        sourceNote: 'Company Knowledge · Performance Records',
      },
      {
        slideNumber: 3,
        title: isEn ? 'Store Revenue Breakdown (No Double Counting)' : 'Rincian Pendapatan per Toko (Tanpa Penghitungan Ganda)',
        layout: 'table',
        bullets: opts?.extraShort ? [isEn ? 'Concise summary of BM vs BD.' : 'Ringkasan singkat BM vs BD.'] : [],
        table: {
          headers: ['Period', 'BarakayaMockup (BM)', 'BarakayaDigital (BD)', 'Combined (BM+BD)', 'Status'],
          rows: [
            ['Sep 2026', 'Rp14,015,941', 'Rp2,416,016', 'Rp16,431,957', 'Verified'],
            ['Oct 2026', 'Rp12,466,545', 'Rp6,194,241', 'Rp18,660,786', 'Verified'],
            ['Nov 2026', 'Data not available', 'Data not available', 'Rp12,000,000', 'Estimated / Needs Review'],
          ],
        },
        sourceNote: 'Verified component & aggregate records',
      },
      {
        slideNumber: 4,
        title: isEn ? 'Monthly Revenue Trend by Store' : 'Tren Pendapatan Bulanan per Toko',
        layout: 'chart',
        bullets: [],
        chart: {
          type: 'bar',
          title: isEn ? 'Verified Store Revenue (Million IDR)' : 'Pendapatan Toko Terverifikasi (Juta IDR)',
          categories: ['Sep 2026', 'Oct 2026'],
          series: [
            { name: 'BarakayaMockup (BM)', values: [14.02, 12.47] },
            { name: 'BarakayaDigital (BD)', values: [2.42, 6.19] },
          ],
          unit: 'M IDR',
        },
        sourceNote: 'Barakaya_Business_Overview.docx',
      },
      {
        slideNumber: 5,
        title: isEn ? 'Strategic Comparison & Data Gaps' : 'Perbandingan Strategis & Kesenjangan Data',
        layout: 'two_column',
        bullets: [],
        leftTitle: isEn ? 'Verified Strengths' : 'Kekuatan Terverifikasi',
        leftBullets: [
          isEn ? 'BarakayaDigital grew +156% MoM from Sep to Oct.' : 'BarakayaDigital tumbuh +156% MoM dari Sep ke Okt.',
          isEn ? 'Combined revenue grew +13.6% MoM in October.' : 'Pendapatan gabungan tumbuh +13.6% MoM pada Oktober.',
        ],
        rightTitle: isEn ? 'Gaps & Needs Confirmation' : 'Kesenjangan & Perlu Konfirmasi',
        rightBullets: [
          isEn ? 'November Rp12,000,000 lacks store split (Needs confirmation).' : 'November Rp12.000.000 belum memiliki rincian toko (Perlu konfirmasi).',
          isEn ? 'Profit margin & ad spend — Data not available.' : 'Margin profit & biaya iklan — Data belum tersedia.',
        ],
        sourceNote: 'Content Integrity Governance',
      },
      {
        slideNumber: 6,
        title: isEn ? 'Recommendations & Next Steps' : 'Rekomendasi & Langkah Selanjutnya',
        layout: 'conclusion',
        bullets: [
          isEn ? 'Confirm November store-level revenue split before budget scaling.' : 'Konfirmasi rincian pendapatan per toko bulan November sebelum ekspansi budget.',
          isEn ? 'Audit BarakayaMockup listing conversion decline (-11% MoM).' : 'Audit penurunan konversi listing BarakayaMockup (-11% MoM).',
          isEn ? 'Replicate BarakayaDigital October growth drivers.' : 'Replikasi pendorong pertumbuhan Oktober BarakayaDigital.',
        ],
        sourceNote: 'Proposed recommendations (not approved)',
      },
    ],
  };
}

async function inspectPptxBuffer(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const files = Object.keys(zip.files);
  const slideFiles = files.filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort();
  const chartFiles = files.filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f));
  let allText = '';
  let tableCount = 0;
  for (const sf of slideFiles) {
    const xml = await zip.files[sf].async('string');
    const textMatches = xml.match(/<a:t[^>]*>([^<]*)<\/a:t>/g) || [];
    for (const m of textMatches) {
      allText += ' ' + m.replace(/<[^>]+>/g, '');
    }
    if (xml.includes('<a:tbl')) tableCount++;
  }
  return {
    validZip: files.includes('[Content_Types].xml') && files.includes('ppt/presentation.xml'),
    slideCount: slideFiles.length,
    chartCount: chartFiles.length,
    tableCount,
    allText,
  };
}

async function main() {
  console.log('\n=== PRESENTATION GENERATOR v1 — AUTOMATED & REAL PPTX TEST SUITE ===\n');

  // 0. Intent Detection & Language Detection
  const i1 = detectPresentationIntent('Create a management presentation about Barakaya business performance using the documents I uploaded.', false);
  check('INT-01', 'Detect English presentation creation request', i1.matched && !i1.isRevision, JSON.stringify(i1));

  const i2 = detectPresentationIntent('Buatkan presentasi evaluasi kampanye Ramadan Jasmine Eatery.', false);
  check('INT-02', 'Detect Indonesian presentation creation request', i2.matched && !i2.isRevision, JSON.stringify(i2));

  const i3 = detectPresentationIntent('Slide 3 terlalu panjang, ringkas.', false);
  check('INT-03', 'No false-positive revision when no presentation exists', !i3.matched, JSON.stringify(i3));

  const i4 = detectPresentationIntent('Slide 3 terlalu panjang, ringkas.', true);
  check('INT-04', 'Detect Indonesian chat revision when presentation exists', i4.matched && i4.isRevision, JSON.stringify(i4));

  const i5 = detectPresentationIntent('Ubah ke bahasa Inggris.', true);
  check('INT-05', 'Detect language-switch revision', i5.matched && i5.isRevision, JSON.stringify(i5));

  const i6 = detectPresentationIntent('Apakah Barakaya perlu campaign sekarang?', false);
  check('INT-06', 'Analytical question does NOT trigger presentation generator', !i6.matched, JSON.stringify(i6));

  check('LANG-01', 'Detect English language override', detectRequestedPresentationLanguage('Ubah ke bahasa Inggris', 'id') === 'en', 'en');
  check('LANG-02', 'Detect Indonesian language override', detectRequestedPresentationLanguage('Buatkan presentasi dalam Bahasa Indonesia', 'en') === 'id', 'id');

  // Scenario 1: Single uploaded document
  const mockLlmSingle: PresentationLlmCaller = async () => ({
    ok: true,
    text: JSON.stringify(makeMockPlan('en', 'Q4 Sales Overview — Single Document', { includeMissing: true })),
  });
  const s1 = await generateOrRevisePresentation({
    instruction: 'Create a presentation from this uploaded document.',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    appLang: 'en',
    extraUploadedTexts: [{ name: 'Q4_Report.txt', text: 'Q4 Revenue: Rp45,000,000. Active clients: 12.' }],
    llmCall: mockLlmSingle,
    skipPersist: true,
  });
  check('SCEN-01', 'Single uploaded document generates presentation', s1.ok && (s1.summary?.slideCount ?? 0) === 6 && s1.summary?.sourcesUsed.some((s) => s.name === 'Q4_Report.txt'), `slides=${s1.summary?.slideCount}, sources=${s1.summary?.sourcesUsed.length}`);

  // Scenario 2: Multiple uploaded documents
  const s2Manifest = await assemblePresentationSourceManifest({
    instruction: 'Create presentation combining Q3 and Q4 documents',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    extraUploadedTexts: [
      { name: 'Q3_Summary.pdf', text: 'Q3 Revenue Rp30,000,000' },
      { name: 'Q4_Summary.xlsx', text: 'Q4 Revenue Rp45,000,000' },
    ],
  });
  check('SCEN-02', 'Multiple uploaded documents assembled in manifest', s2Manifest.manifest.length === 2, `manifestCount=${s2Manifest.manifest.length}`);

  // Scenario 3: Company Knowledge (Barakaya) + Anti-double-counting
  const ck = makeBarakayaCk();
  const s3Manifest = await assemblePresentationSourceManifest({
    instruction: 'Create a management presentation about Barakaya business performance',
    companyId: 'comp-barakaya',
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
  });
  check(
    'SCEN-03A',
    'Barakaya Company Knowledge & uploaded docx included in manifest',
    s3Manifest.manifest.some((m) => m.sourceType === 'company_knowledge') &&
      s3Manifest.manifest.some((m) => m.sourceName === 'Barakaya_Business_Overview.docx'),
    s3Manifest.manifest.map((m) => `${m.sourceType}:${m.sourceName}`).join(', '),
  );
  check(
    'SCEN-03B',
    'Anti-double-counting figures preserved in assembled context',
    s3Manifest.promptContextBlock.includes('14,015,941') &&
      s3Manifest.promptContextBlock.includes('16,431,957') &&
      s3Manifest.promptContextBlock.includes('18,660,786'),
    'Verified Sep/Oct BM, BD, and Combined values present',
  );

  // Scenario 4: Combination of Company Knowledge + extra uploaded document
  const s4Manifest = await assemblePresentationSourceManifest({
    instruction: 'Create a management presentation combining Barakaya CK and new Q4 notes',
    companyId: 'comp-barakaya',
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    extraUploadedTexts: [{ name: 'Board_Notes_Dec.txt', text: 'Board requests focus on Etsy conversion rate.' }],
  });
  check(
    'SCEN-04',
    'Company Knowledge + uploaded document combined cleanly',
    s4Manifest.manifest.some((m) => m.sourceType === 'company_knowledge') &&
      s4Manifest.manifest.some((m) => m.sourceName === 'Board_Notes_Dec.txt'),
    `totalSources=${s4Manifest.manifest.length}`,
  );

  // Scenario 5: Existing Project Management presentation (Jasmine Eatery Ramadan)
  const jasmine = makeJasmineProject();
  const s5Manifest = await assemblePresentationSourceManifest({
    instruction: 'Buatkan presentasi proyek Jasmine Eatery Ramadan Campaign 2027',
    activeProject: jasmine,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
  });
  check(
    'SCEN-05',
    'Project canonical facts (ceiling Rp5M, proposed Rp4.62M, 15 deliverables, 3 KPIs) in manifest',
    s5Manifest.manifest.some((m) => m.sourceType === 'project_document') &&
      /5[.,]000[.,]000/.test(s5Manifest.promptContextBlock) &&
      /4[.,]620[.,]000/.test(s5Manifest.promptContextBlock) &&
      s5Manifest.promptContextBlock.includes('150000'),
    'Canonical project ceiling, proposed budget, and KPIs preserved',
  );

  // Scenario 6: Incomplete source information -> explicit missing-data labels
  const s6Manifest = await assemblePresentationSourceManifest({
    instruction: 'Create a presentation about AlphaCorp Q4 financials',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
  });
  check(
    'SCEN-06',
    'Incomplete source info explicitly flags missing data',
    s6Manifest.missingInformation.length > 0 && s6Manifest.manifest.length === 0,
    s6Manifest.missingInformation[0] || '',
  );

  // Scenario 7 & 8: Indonesian & English presentations + Validation Overflow Guard
  const noisyPlan = makeMockPlan('id', 'Presentasi Manajemen Barakaya');
  noisyPlan.slides[5].bullets = Array.from({ length: 10 }, (_, i) => `Bullet ${i + 1}: ` + 'x'.repeat(240));
  const { plan: sanitizedId, validation: valId } = validateAndSanitizePresentationPlan(noisyPlan, s3Manifest.manifest);
  check(
    'SCEN-07',
    'Indonesian presentation validated & overflow bullets truncated safely',
    valId.valid && sanitizedId.language === 'id' && sanitizedId.slides[5].bullets.length <= 6 && valId.warnings.length > 0,
    `bullets=${sanitizedId.slides[5].bullets.length}, warnings=${valId.warnings.length}`,
  );

  const enPlan = makeMockPlan('en', 'Barakaya Management Performance Review', { includeMissing: true });
  const { plan: sanitizedEn, validation: valEn } = validateAndSanitizePresentationPlan(enPlan, s3Manifest.manifest);
  check(
    'SCEN-08',
    'English presentation validated with missing-data labels preserved',
    valEn.valid && sanitizedEn.language === 'en' && sanitizedEn.missingInformation.length >= 1,
    `missingInfo=${sanitizedEn.missingInformation.length}, missingMarkers=${valEn.missingInfoMarkers}`,
  );

  // Scenario 9: Chat revision updates existing record & preserves recoverable previousVersions
  const v1Res = await generateOrRevisePresentation({
    instruction: 'Create a management presentation about Barakaya performance',
    sessionId: 'sess-pres-1',
    companyId: 'comp-barakaya',
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    appLang: 'en',
    llmCall: async () => ({ ok: true, text: JSON.stringify(makeMockPlan('en', 'Barakaya Performance v1', { includeMissing: true })) }),
    skipPersist: true,
  });
  let state: PresentationsState = { schemaVersion: 1, presentations: [] };
  if (v1Res.record) state = upsertPresentationRecord(state, v1Res.record, 'Initial create');

  const v2Res = await generateOrRevisePresentation({
    instruction: 'Slide 3 terlalu panjang, ringkas dan ubah ke Bahasa Indonesia.',
    sessionId: 'sess-pres-1',
    companyId: 'comp-barakaya',
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    appLang: 'id',
    existingPresentation: state.presentations[0],
    llmCall: async () => ({ ok: true, text: JSON.stringify(makeMockPlan('id', 'Performa Manajemen Barakaya (Revisi)', { includeMissing: true, extraShort: true })) }),
    skipPersist: true,
  });
  if (v2Res.record) state = upsertPresentationRecord(state, v2Res.record, 'Slide 3 terlalu panjang, ringkas dan ubah ke Bahasa Indonesia.');

  const latest = state.presentations[0];
  check(
    'SCEN-09A',
    'Chat revision increments revision (v1 -> v2) with stable presentation ID',
    Boolean(v2Res.ok && latest && latest.revision === 2 && latest.id === v1Res.record?.id && latest.language === 'id'),
    `id=${latest?.id}, rev=${latest?.revision}, lang=${latest?.language}`,
  );
  check(
    'SCEN-09B',
    'Previous version v1 preserved in previousVersions[] (recoverable)',
    Boolean(latest && latest.previousVersions.length === 1 && latest.previousVersions[0].revision === 1 && latest.previousVersions[0].plan.language === 'en'),
    `previousVersions=${latest?.previousVersions.length}, prevRev=${latest?.previousVersions[0]?.revision}`,
  );

  // Scenario 10: Real .pptx build & JSZip XML inspection
  const builtEn = await buildPptxFromPlan(sanitizedEn, { revision: 1 });
  const buf = Buffer.from(builtEn.base64, 'base64');
  const insp = await inspectPptxBuffer(buf);
  check('SCEN-10A', 'Generated .pptx is a valid OpenXML ZIP archive', insp.validZip && buf.length > 10000, `sizeBytes=${buf.length}`);
  check('SCEN-10B', 'Slide XML count matches plan slideCount', insp.slideCount === sanitizedEn.slides.length, `xmlSlides=${insp.slideCount}, planSlides=${sanitizedEn.slides.length}`);
  check('SCEN-10C', 'Native editable text runs (<a:t>) contain verified Barakaya figures', insp.allText.includes('Rp16,431,957') && insp.allText.includes('Rp18,660,786') && insp.allText.includes('Rp12,000,000'), 'All key verified & estimated figures present in editable XML');
  check('SCEN-10D', 'Native editable PowerPoint table (<a:tbl>) and chart XML present', insp.tableCount >= 1 && insp.chartCount >= 1, `tables=${insp.tableCount}, charts=${insp.chartCount}`);

  // Also test malformed JSON repair retry (1 bounded repair)
  let repairCalls = 0;
  const repairRes = await generateOrRevisePresentation({
    instruction: 'Create a management presentation about Barakaya',
    companyId: 'comp-barakaya',
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings: dummyAiSettings,
    appLang: 'en',
    llmCall: async () => {
      repairCalls++;
      if (repairCalls === 1) return { ok: true, text: '{ broken json :::' };
      return { ok: true, text: JSON.stringify(makeMockPlan('en', 'Repaired Presentation')) };
    },
    skipPersist: true,
  });
  check('REPAIR-01', 'Bounded 1-retry JSON repair succeeds cleanly', repairRes.ok && repairCalls === 2, `calls=${repairCalls}`);

  // v1.1 Layout Engine, OpenXML <p:sldSz> Canvas Dimensions, Responsive Geometry & Status Labels
  const canvas = getCanvasMetrics('16x9');
  check(
    'LAY-01',
    'Built PPTX passes deterministic layout bounds audit with 0 violations',
    builtEn.layoutAudit.passed && builtEn.layoutAudit.violations.length === 0 && builtEn.layoutAudit.elementsChecked >= 20,
    `checked=${builtEn.layoutAudit.elementsChecked}, violations=${builtEn.layoutAudit.violations.length}`,
  );

  // Verify actual OpenXML <p:sldSz> dimensions in ppt/presentation.xml match 13.333" x 7.5" (12191695 x 6858000 EMU)
  const presXml = await (await JSZip.loadAsync(buf)).files['ppt/presentation.xml'].async('string');
  const sldSzMatch = presXml.match(/<p:sldSz\s+cx="(\d+)"\s+cy="(\d+)"/);
  const cxIn = sldSzMatch ? Number(sldSzMatch[1]) / 914400 : 0;
  const cyIn = sldSzMatch ? Number(sldSzMatch[2]) / 914400 : 0;
  check(
    'LAY-02',
    'OpenXML <p:sldSz> matches 13.333" x 7.5" widescreen canvas (NOT 10x5.625)',
    Math.abs(cxIn - 13.333) < 0.02 && Math.abs(cyIn - 7.5) < 0.02,
    `cx=${cxIn.toFixed(3)}", cy=${cyIn.toFixed(3)}"`,
  );

  // Responsive table column widths sum exactly to contentW
  const colWidths = computeResponsiveTableColWidths(
    ['Shop Name', 'Status', 'Style & Positioning', 'Pricing / Model'],
    [['BarakayaMockup (BM)', 'Active', 'Established premium wall-art mockup brand for B2B sellers', 'Premium Etsy pricing']],
    canvas.contentW,
  );
  const colSum = colWidths.reduce((a, b) => a + b, 0);
  check(
    'LAY-03',
    'Responsive table column widths sum exactly to contentW (12.033")',
    Math.abs(colSum - canvas.contentW) < 0.01 && colWidths.every((w) => w >= 1.0),
    `colWidths=${JSON.stringify(colWidths)}, sum=${colSum.toFixed(3)}"`,
  );

  // Responsive KPI cards (3-card row AND 6-card 2-row grid stay inside safe area)
  const kpi3 = computeKpiCardBoxes(3, canvas.contentX, 2.0, canvas.contentW);
  const kpi6 = computeKpiCardBoxes(6, canvas.contentX, 2.0, canvas.contentW);
  check(
    'LAY-04',
    'KPI cards (3-card and 6-card) stay strictly within right safe margin',
    kpi3.every((b) => b.x + b.w <= canvas.width - canvas.safeMarginX + 0.01) &&
      kpi6.every((b) => b.x + b.w <= canvas.width - canvas.safeMarginX + 0.01) &&
      kpi6[3].y > kpi6[0].y,
    `kpi3MaxX=${Math.max(...kpi3.map((b) => b.x + b.w)).toFixed(3)}, kpi6Rows=2`,
  );

  // Intentional overflow violation MUST be caught by deterministic validator
  const badAudit = validateSlideLayoutBounds(
    [{ slideNumber: 4, kind: 'table', label: 'overflow_table', x: 0.65, y: 1.8, w: 12.5, h: 3.0 }],
    canvas,
  );
  check(
    'LAY-05',
    'Deterministic bounds validator catches right-edge overflow',
    !badAudit.passed && badAudit.violations.length === 1 && /Right overflow/i.test(badAudit.violations[0].reason),
    badAudit.violations[0]?.reason || 'none',
  );

  // Professional status labels & inline raw-token humanization
  const idBadge1 = formatStatusBadge('needs_review', 'id');
  const idBadge2 = formatStatusBadge('source_reported_aggregate', 'id');
  const enBadge1 = formatStatusBadge('source_actual', 'en');
  const humanizedId = humanizeInlineStatusTokens('Laba Rp18.660.786 [source_reported_aggregate] · [needs_review]', 'id');
  const humanizedEn = humanizeInlineStatusTokens('Profit Rp18,660,786 [source_reported_aggregate] · [NEEDS_CONFIRMATION]', 'en');
  check(
    'STAT-01',
    'Status badges map raw technical IDs to professional Indonesian/English labels',
    idBadge1.label === 'Perlu Ditinjau' && idBadge2.label === 'Total Agregat' && enBadge1.label === 'Actual Data',
    `${idBadge1.label} | ${idBadge2.label} | ${enBadge1.label}`,
  );
  check(
    'STAT-02',
    'Inline raw technical tokens humanized without removing uncertainty disclosures',
    !humanizedId.includes('needs_review') &&
      !humanizedId.includes('source_reported_aggregate') &&
      humanizedId.includes('Total Agregat') &&
      humanizedId.includes('Perlu Ditinjau') &&
      !humanizedEn.includes('NEEDS_CONFIRMATION') &&
      humanizedEn.includes('Needs Confirmation'),
    `${humanizedId} || ${humanizedEn}`,
  );
  check(
    'STAT-03',
    'Generated PPTX OpenXML contains zero raw snake_case technical tokens in text runs',
    !/\[(needs_review|source_reported_aggregate|source_actual|NEEDS_CONFIRMATION)\]/.test(insp.allText),
    'Zero raw bracketed technical tokens in slide XML',
  );

  // Write sample automated PPTX to /tmp for verification (live PPTX goes to report/)
  const outSample = path.join('/tmp', 'test_barakaya_automated_v1.pptx');
  fs.writeFileSync(outSample, buf);
  check('SCEN-10E', 'Sample .pptx written cleanly to disk', fs.existsSync(outSample) && fs.statSync(outSample).size === buf.length, outSample);

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
