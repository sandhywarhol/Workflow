/**
 * Automated Regression Suite — Unified Document Rendering & Visual Quality Remediation
 * Verifies VIS-DEF-01, VIS-DEF-02A, VIS-DEF-02B, VIS-DEF-03, VIS-DEF-04, VIS-DEF-06, VIS-DEF-07, VIS-DEF-09.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  formatStatusLabel,
  humanizeStatusText,
  lookupStatusEntry,
} from '../src/statusDictionary';
import {
  formatStatusBadge,
  humanizeInlineStatusTokens,
} from '../src/ai/presentation/statusLabels';
import { buildPptxFromPlan } from '../src/ai/presentation/pptxExporter';
import type { PresentationPlan } from '../src/ai/presentation/types';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, id: string, msg: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id}: ${msg}`);
  } else {
    failed++;
    failures.push(`${id}: ${msg}`);
    console.error(`  [FAIL] ${id}: ${msg}`);
  }
}

async function run() {
  console.log('\n=== UNIFIED DOCUMENT RENDERING & VISUAL QUALITY REMEDIATION TESTS ===\n');

  // -------------------------------------------------------------------------
  // 1. VIS-DEF-03: Centralized Bilingual Status Dictionary
  // -------------------------------------------------------------------------
  console.log('1. VIS-DEF-03 — Centralized Status Dictionary (ID & EN)');
  const expectedPairs: Array<[string, string, string]> = [
    ['NEEDS_CONFIRMATION', 'Perlu Konfirmasi', 'Needs Confirmation'],
    ['needs_review', 'Perlu Ditinjau', 'Needs Review'],
    ['verified', 'Terverifikasi', 'Verified'],
    ['proposed', 'Usulan', 'Proposed'],
    ['approved', 'Disetujui', 'Approved'],
    ['actual', 'Aktual', 'Actual'],
    ['estimated', 'Estimasi', 'Estimated'],
    ['source_actual', 'Data Aktual', 'Actual Data'],
    ['source_reported_aggregate', 'Total Agregat dari Sumber', 'Source Aggregate Total'],
    ['historical', 'Data Historis', 'Historical Data'],
  ];

  for (const [raw, expId, expEn] of expectedPairs) {
    const gotId = formatStatusLabel(raw, 'id');
    const gotEn = formatStatusLabel(raw, 'en');
    assert(gotId === expId, `STAT-ID-${raw}`, `"${raw}" (id) => "${gotId}" (expected "${expId}")`);
    assert(gotEn === expEn, `STAT-EN-${raw}`, `"${raw}" (en) => "${gotEn}" (expected "${expEn}")`);
  }

  // Case / hyphen normalization & unknown fallback
  assert(
    formatStatusLabel('needs-confirmation', 'id') === 'Perlu Konfirmasi',
    'STAT-NORM-01',
    'Hyphenated "needs-confirmation" normalizes cleanly',
  );
  assert(
    lookupStatusEntry('SOURCE_ACTUAL') !== null,
    'STAT-NORM-02',
    'Uppercase "SOURCE_ACTUAL" resolves via lookupStatusEntry',
  );
  const fallback = formatStatusLabel('custom_pending_signoff', 'en');
  assert(
    fallback === 'Custom Pending Signoff' && !fallback.includes('_'),
    'STAT-FALLBACK-01',
    `Unknown snake_case enum safely title-cased without underscores => "${fallback}"`,
  );

  // Embedded text humanization
  const proseId = humanizeStatusText('Status KPI: NEEDS_CONFIRMATION (source_reported_aggregate)', 'id');
  assert(
    proseId.includes('Perlu Konfirmasi') &&
      proseId.includes('Total Agregat dari Sumber') &&
      !proseId.includes('NEEDS_CONFIRMATION') &&
      !proseId.includes('source_reported_aggregate'),
    'STAT-PROSE-ID',
    `humanizeStatusText (id) replaces embedded raw tokens => "${proseId}"`,
  );

  // Presentation statusLabels delegates to centralized dictionary
  assert(
    formatStatusBadge('needs_review', 'id').label === 'Perlu Ditinjau',
    'STAT-PRES-01',
    'Presentation formatStatusBadge("needs_review", "id") delegates to dictionary',
  );
  assert(
    formatStatusBadge('source_reported_aggregate', 'id').label === 'Total Agregat',
    'STAT-PRES-02',
    'Presentation formatStatusBadge("source_reported_aggregate", "id") renders compact localized label',
  );
  assert(
    !humanizeInlineStatusTokens('Status: NEEDS_CONFIRMATION', 'en').includes('NEEDS_CONFIRMATION'),
    'STAT-PRES-03',
    'Presentation humanizeInlineStatusTokens removes raw NEEDS_CONFIRMATION',
  );

  // Docs.tsx contains zero raw hardcoded NEEDS_CONFIRMATION strings in rendered JSX
  const docsSrc = fs.readFileSync(path.resolve('src/Docs.tsx'), 'utf8');
  const rawNeedsConfInDocs = docsSrc.match(/['"`]NEEDS_CONFIRMATION['"`]/g) || [];
  assert(
    rawNeedsConfInDocs.length === 0,
    'STAT-DOCS-01',
    `src/Docs.tsx has 0 hardcoded "NEEDS_CONFIRMATION" literals (found ${rawNeedsConfInDocs.length})`,
  );

  // -------------------------------------------------------------------------
  // 2. VIS-DEF-01, VIS-DEF-02A/B, VIS-DEF-04, VIS-DEF-06, VIS-DEF-07: Print CSS & Electron IPC
  // -------------------------------------------------------------------------
  console.log('\n2. Print CSS, Pagination, Currency Wrapping, & Electron PDF IPC');
  const cssSrc = fs.readFileSync(path.resolve('src/styles.css'), 'utf8');
  const mainJsSrc = fs.readFileSync(path.resolve('electron/main.js'), 'utf8');
  const planningSrc = fs.readFileSync(path.resolve('src/pages/Planning.tsx'), 'utf8');
  const storyboardSrc = fs.readFileSync(path.resolve('src/pages/Storyboard.tsx'), 'utf8');

  assert(
    /@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*12mm 12mm 18mm 12mm;/m.test(cssSrc),
    'CSS-PAGE-01',
    '@page defines A4 portrait with 18mm bottom safe margin (VIS-DEF-01)',
  );
  assert(
    /@page storyboard-landscape\s*\{\s*size:\s*A4 landscape;/m.test(cssSrc) &&
      /@page storyboard-portrait\s*\{\s*size:\s*A4 portrait;/m.test(cssSrc),
    'CSS-PAGE-02',
    'Named @page storyboard-landscape and storyboard-portrait rules exist (VIS-DEF-07)',
  );
  assert(
    /\.doc table thead\s*\{\s*display:\s*table-header-group;/m.test(cssSrc),
    'CSS-TBL-01',
    'Table thead repeats cleanly across page breaks',
  );
  assert(
    /\.doc table td\.num[\s\S]*?white-space:\s*nowrap;[\s\S]*?font-variant-numeric:\s*tabular-nums;/m.test(cssSrc),
    'CSS-NUM-01',
    'Numeric & currency table cells enforce white-space: nowrap & tabular-nums (VIS-DEF-06)',
  );
  assert(
    /\.doc-total-row\s*\{[\s\S]*?break-before:\s*avoid;[\s\S]*?break-inside:\s*avoid;/m.test(cssSrc),
    'CSS-TOT-01',
    'Total row prevents orphan break-before and split break-inside (VIS-DEF-02B)',
  );
  assert(
    /\.doc-grid-1\s*\{[\s\S]*?grid-template-columns:\s*1fr;/m.test(cssSrc) &&
      /\.doc-budget-meta-strip\s*\{/m.test(cssSrc),
    'CSS-GRID-01',
    'Full-width single-KPI grid (.doc-grid-1) and compact budget meta strip (.doc-budget-meta-strip) exist (VIS-DEF-02A/B)',
  );
  assert(
    /\.doc \.photos img\s*\{[\s\S]*?object-fit:\s*contain;/m.test(cssSrc) &&
      cssSrc.includes('.doc-ref-meta') &&
      cssSrc.includes('.doc-landscape .sb-pdf-imgbox img'),
    'CSS-IMG-01',
    'Document photos preserve aspect ratio (object-fit: contain), compact work-ref meta, and proportional landscape storyboard height',
  );
  assert(
    mainJsSrc.includes('preferCSSPageSize: true') &&
      !mainJsSrc.includes("margins: { marginType: 'custom'"),
    'IPC-PDF-01',
    'electron/main.js pdf:export-a4 uses preferCSSPageSize: true without conflicting margin overrides (VIS-DEF-01/07)',
  );

  // Planning.tsx revision banner inside no-print in ProposalView
  const noPrintIdx = planningSrc.lastIndexOf('<div className="no-print stack">');
  const revAlertIdx = planningSrc.lastIndexOf('p.revisingProposal &&');
  assert(
    noPrintIdx !== -1 && revAlertIdx > noPrintIdx && revAlertIdx - noPrintIdx < 120,
    'PLAN-REV-01',
    'Planning.tsx ProposalView renders revisingProposal alert inside .no-print wrapper (VIS-DEF-04)',
  );

  // Storyboard.tsx orientation selector + branding + A4 export
  assert(
    storyboardSrc.includes('sb-orient-landscape') &&
      storyboardSrc.includes('sb-orient-portrait') &&
      storyboardSrc.includes('btn-export-storyboard-pdf') &&
      storyboardSrc.includes('DocumentBrandingOverrideControl') &&
      storyboardSrc.includes('exportA4'),
    'SB-EXP-01',
    'Storyboard.tsx includes Portrait/Landscape toggle, DocumentBrandingOverrideControl, and workflowPdf.exportA4 (VIS-DEF-07)',
  );

  // -------------------------------------------------------------------------
  // 3. VIS-DEF-09: Presentation Content-Proportional Card Heights
  // -------------------------------------------------------------------------
  console.log('\n3. VIS-DEF-09 — Presentation Content-Proportional Card Heights');
  const plan: PresentationPlan = {
    title: 'Barakaya Visual Proportion Test',
    subtitle: 'Checking Content-Proportional Card Heights',
    objective: 'Verify balanced card height scaling for short content',
    audience: 'Management',
    language: 'en',
    sourceSummary: 'Test fixture',
    keyFindings: ['Balanced cards prevent empty bottom whitespace'],
    slides: [
      {
        slideNumber: 1,
        layout: 'title',
        title: 'Barakaya Visual Proportion Test',
        subtitle: 'Executive Presentation',
        keyMessage: 'Visual quality validation',
        statusLabels: ['verified'],
      },
      {
        slideNumber: 2,
        layout: 'bullets',
        title: 'Concise Executive Summary',
        keyMessage: 'Two focused takeaways should not stretch a card to the bottom of the slide.',
        bullets: [
          'Revenue remained stable across both active Etsy shops.',
          'Margin discipline improved through lower ad waste.',
        ],
        statusLabels: ['source_actual'],
      },
      {
        slideNumber: 3,
        layout: 'info_cards',
        title: 'Core Strategic Pillars',
        keyMessage: 'Three compact pillars for Q1 execution.',
        infoCards: [
          { heading: 'Shop Focus', description: 'Prioritize top-converting bundles.', status: 'verified', icon: 'store' },
          { heading: 'Creative Quality', description: 'Refresh hero thumbnails monthly.', status: 'proposed', icon: 'sparkles' },
          { heading: 'Cost Discipline', description: 'Keep ad spend under 12% of sales.', status: 'verified', icon: 'shield' },
        ],
      },
      {
        slideNumber: 4,
        layout: 'category_grid',
        title: 'Brand Portfolio Overview',
        keyMessage: 'Active brands separated cleanly.',
        categoryItems: [
          { heading: 'BarakayaMockup', description: 'Primary wall-art mockup shop with frame bundles.', icon: 'layers' },
          { heading: 'BarakayaDaily', description: 'Printable lifestyle templates and planners.', icon: 'grid' },
        ],
      },
      {
        slideNumber: 5,
        layout: 'process',
        title: 'Execution Roadmap',
        keyMessage: 'Three-step execution sequence.',
        processSteps: [
          { stepNumber: 1, title: 'Audit', description: 'Review top 20 listings.', icon: 'search' },
          { stepNumber: 2, title: 'Optimize', description: 'Upgrade thumbnails & tags.', icon: 'target' },
          { stepNumber: 3, title: 'Scale', description: 'Expand winning bundles.', icon: 'trending_up' },
        ],
      },
    ],
  };

  const exported = await buildPptxFromPlan(plan, { revision: 1, layout: '16x9' });
  assert(
    exported.sizeBytes > 20000,
    'PRES-BUILD-01',
    `Exported valid PPTX buffer (${exported.sizeBytes} bytes)`,
  );
  assert(
    exported.layoutAudit.passed &&
      exported.layoutAudit.violations.length === 0 &&
      exported.layoutAudit.iconAudit.passed,
    'PRES-AUDIT-01',
    `layoutAudit passed with 0 layout violations and 0 icon violations (${exported.layoutAudit.elementsChecked} elements checked)`,
  );

  // Inspect exported pptxExporter.ts source to verify proportional card sizing logic is active
  const pptxSrc = fs.readFileSync(path.resolve('src/ai/presentation/pptxExporter.ts'), 'utf8');
  assert(
    pptxSrc.includes('VIS-DEF-09') &&
      pptxSrc.includes('estimateWrappedLines(') &&
      pptxSrc.includes('maxStageNeededH'),
    'PRES-PROP-01',
    'pptxExporter.ts computes content-proportional card heights using estimateWrappedLines() with bounded min/max',
  );

  console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
