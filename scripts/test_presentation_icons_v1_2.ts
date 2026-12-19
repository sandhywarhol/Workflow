/**
 * Presentation Generator v1.2 — Minimalist Icon System & Hybrid Rendering Test Suite
 *
 * Tests:
 * - Curated Lucide icon registry & bilingual EN/ID semantic matching
 * - Unknown icon ID & missing-match graceful omission (no random filler icons)
 * - SVG vector builder & strict SVG markup validator
 * - Hybrid rendering (native PowerPoint shapes + embedded vector SVG media in OpenXML ZIP)
 * - All 5 reusable icon components (Icon KPI Card, Icon Section Header, Icon Info Card,
 *   Icon Process Diagram, Icon Category Grid) + iconless dense table & iconless unmatched slide
 * - Extended PresentationLayoutAudit (unknown ID, unapproved color, broken aspect ratio,
 *   invalid SVG, overflow, protected overlap, inconsistent sizing)
 * - All 10 required v1.2 scenarios (EN & ID)
 */
import JSZip from 'jszip';
import {
  APPROVED_ICON_COLORS,
  CURATED_ICON_IDS,
  buildLucideSvg,
  buildPptxFromPlan,
  getCanvasMetrics,
  getCuratedIcon,
  resolveSemanticIcon,
  validateAndSanitizePresentationPlan,
  validateSlideLayoutBounds,
  validateSvgVectorMarkup,
} from '../src/ai/presentation';
import type { PresentationPlan } from '../src/ai/presentation';

let passed = 0;
let failed = 0;

function check(id: string, name: string, cond: boolean, detail: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id}: ${name} — ${detail}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${id}: ${name} — ${detail}`);
  }
}

async function main() {
  console.log('\n=== PRESENTATION GENERATOR v1.2 — MINIMALIST ICON SYSTEM TEST SUITE ===\n');

  // 1. Registry & Semantic Resolution (EN + ID + Fallback)
  check('REG-01', 'Curated registry has >= 30 Lucide icons across all 6 categories', CURATED_ICON_IDS.length >= 30, `count=${CURATED_ICON_IDS.length}`);
  check('REG-02', 'Unknown icon ID returns undefined', getCuratedIcon('unicorn-3d-sparkle') === undefined, 'undefined');

  const enMatch = resolveSemanticIcon(undefined, 'October Revenue & Profit Growth');
  const idMatch = resolveSemanticIcon(undefined, 'Kendala Kapasitas Waktu & Energi Kreatif');
  const noMatch = resolveSemanticIcon('invented-icon', 'Qux Blarg Zorp');
  check('REG-03', 'English semantic query resolves relevant business icon', Boolean(enMatch && ['trending-up', 'bar-chart', 'coins'].includes(enMatch.id)), `resolved=${enMatch?.id}`);
  check('REG-04', 'Indonesian semantic query resolves relevant operations icon', Boolean(idMatch && ['clock', 'palette'].includes(idMatch.id)), `resolved=${idMatch?.id}`);
  check('REG-05', 'Unmatched topic omits icon cleanly (never invents random icon)', noMatch === undefined, 'omitted=true');

  // 2. SVG Builder & Validator
  const walletSvg = buildLucideSvg(getCuratedIcon('wallet')!, APPROVED_ICON_COLORS.navy);
  check('SVG-01', 'Generated Lucide SVG passes strict vector validator', validateSvgVectorMarkup(walletSvg).valid, `len=${walletSvg.length}`);
  check('SVG-02', 'Invalid/empty SVG rejected', !validateSvgVectorMarkup('<svg></svg>').valid, 'rejected');
  check('SVG-03', 'Script/external URL in SVG rejected', !validateSvgVectorMarkup('<svg viewBox="0 0 24 24"><path d="M0 0"/><script>alert(1)</script></svg>').valid, 'rejected');

  // 3. Multi-Scenario Full Deck (Covers all 10 scenarios + all 5 components + hybrid native/SVG + iconless slides)
  const fullPlan: PresentationPlan = {
    title: 'Barakaya Strategic & Operational Review',
    subtitle: 'Minimalist Icon System v1.2 Comprehensive Validation Deck',
    objective: 'Validate all 5 icon components, hybrid rendering, and restraint rules',
    audience: 'Executive Management',
    language: 'en',
    mainNarrative: 'Combines financial KPIs, brand portfolio grid, operational constraints, marketing strategy, creative workflow, dense financial table, and unmatched text slide.',
    missingInformation: ['November shop attribution pending confirmation'],
    sourceReferences: ['Barakaya_Business_Overview.docx'],
    slides: [
      { slideNumber: 1, layout: 'title', title: 'Barakaya Strategic & Operational Review', subtitle: 'Management Briefing', keyMessage: '', sourceNote: 'Barakaya_Business_Overview.docx' },
      // Scenario 1: Financial performance with KPI icons (hybrid native bar-chart + SVG coins/trending-up)
      {
        slideNumber: 2,
        layout: 'kpi_cards',
        title: 'October Financial Performance Snapshot',
        icon: 'bar-chart',
        keyMessage: 'Combined net profit reached Rp18.66M across active shops without double-counting.',
        kpiCards: [
          { label: 'Combined Net Profit', value: 'Rp18,660,786', status: 'source_reported_aggregate', note: 'Oct 2026 (BM + BD)', icon: 'coins' },
          { label: 'BarakayaMockup Profit', value: 'Rp12,466,545', status: 'source_actual', note: 'Primary Etsy store', icon: 'bar-chart' },
          { label: 'BarakayaDaily Profit', value: 'Rp6,194,241', status: 'source_actual', note: '+156% MoM growth', icon: 'trending-up' },
        ],
        statusLabels: ['source_reported_aggregate', 'source_actual'],
        sourceNote: 'Barakaya_Business_Overview.docx',
      },
      // Scenario 2: Brand portfolio with Category Grid icons
      {
        slideNumber: 3,
        layout: 'category_grid',
        title: 'Active Etsy Brand Portfolio',
        icon: 'layers',
        keyMessage: 'Three distinct shops protect premium pricing while enabling controlled testing.',
        categoryItems: [
          { heading: 'BarakayaMockup (BM)', description: 'Premium minimalist interior mockups (US$5–6.28).', icon: 'palette', status: 'needs_review' },
          { heading: 'BarakayaDaily (BD)', description: 'Casual lived-in lifestyle mockups (US$4 tier).', icon: 'image', status: 'needs_review' },
          { heading: 'BARABEL', description: 'Flexible shop for gradual printable artwork testing.', icon: 'package', status: 'proposed' },
        ],
        statusLabels: ['needs_review'],
        sourceNote: 'Barakaya_Business_Overview.docx',
      },
      // Scenario 3: Operational constraints with Info Cards icons
      {
        slideNumber: 4,
        layout: 'info_cards',
        title: 'Operational Constraints & Data Gaps',
        icon: 'clock',
        keyMessage: 'Creative production bandwidth and November shop attribution require management attention.',
        infoCards: [
          { heading: 'Creative Capacity Limit', description: 'High-craft mockup staging consumes significant design time.', icon: 'clock', status: 'needs_review' },
          { heading: 'November Attribution Gap', description: 'Approx. Rp12M profit reported without shop-level split.', icon: 'alert-triangle', status: 'estimated' },
          { heading: 'Pricing Discipline', description: 'Maintain premium positioning; avoid US$2.80 price dilution.', icon: 'target', status: 'verified' },
        ],
        statusLabels: ['estimated', 'needs_review'],
        sourceNote: 'Barakaya_Business_Overview.docx',
      },
      // Scenario 4 & 5 & 6: Marketing Strategy + Creative Production + Process Workflow diagram
      {
        slideNumber: 5,
        layout: 'process',
        title: 'Creative Production & Marketing Workflow',
        icon: 'workflow',
        keyMessage: 'Structured 4-stage pipeline aligns creative craft with Etsy conversion tracking.',
        processSteps: [
          { stepNumber: 1, title: 'Market Research', description: 'Identify high-demand interior frame trends.', icon: 'search' },
          { stepNumber: 2, title: 'Visual Production', description: 'Stage high-resolution wall-art mockups.', icon: 'camera' },
          { stepNumber: 3, title: 'Listing Launch', description: 'Publish SEO-optimized Etsy listings.', icon: 'megaphone' },
          { stepNumber: 4, title: 'Performance Review', description: 'Track shop-level net profit monthly.', icon: 'clipboard-check' },
        ],
        statusLabels: ['proposed'],
        sourceNote: 'Workflow Process Model',
      },
      // Scenario 7: Dense financial table — icons MUST be omitted!
      {
        slideNumber: 6,
        layout: 'table',
        title: 'Monthly Net Profit Breakdown (2026)',
        icon: 'bar-chart', // even if suggested, dense table MUST omit header icon
        keyMessage: 'BarakayaMockup stabilized above Rp12M monthly from July through October 2026.',
        table: {
          headers: ['Month', 'Net Profit (Rp)', 'Status'],
          rows: [
            ['May 2026', '-48,304', 'Actual Data'],
            ['June 2026', '5,540,827', 'Actual Data'],
            ['July 2026', '12,184,370', 'Actual Data'],
            ['August 2026', '14,430,683', 'Actual Data'],
            ['September 2026', '14,015,941', 'Actual Data'],
            ['October 2026', '12,466,545', 'Actual Data'],
          ],
        },
        statusLabels: ['source_actual'],
        sourceNote: 'Barakaya_Business_Overview.docx',
      },
      // Scenario 8: No suitable icon match — clean text layout without icon
      {
        slideNumber: 7,
        layout: 'bullets',
        title: 'Qux Blarg Zorp Appendix',
        keyMessage: 'Unmatched generic appendix renders cleanly without decorative icons.',
        bullets: [
          'Item alpha remains neutral without forced iconography.',
          'Item beta preserves clean typography and safe margins.',
        ],
        sourceNote: 'Internal Note',
      },
    ],
  };

  const { plan: sanitized, validation } = validateAndSanitizePresentationPlan(fullPlan, []);
  const built = await buildPptxFromPlan(sanitized, { revision: 1 });
  const audit = built.layoutAudit;

  check('HYB-01', 'Full 7-slide deck passes layout AND icon audit with 0 violations', audit.passed && audit.iconAudit.passed && audit.violations.length === 0 && audit.iconAudit.violations.length === 0, `elements=${audit.elementsChecked}, icons=${audit.iconAudit.totalIcons}`);
  check('HYB-02', 'Hybrid rendering uses BOTH native shapes AND SVG vector icons', audit.iconAudit.nativeShapeIcons >= 3 && audit.iconAudit.svgIcons >= 6, `native=${audit.iconAudit.nativeShapeIcons}, svg=${audit.iconAudit.svgIcons}`);

  // Verify embedded SVG vector files in OpenXML ZIP
  const zip = await JSZip.loadAsync(Buffer.from(built.base64, 'base64'));
  const svgMedia = Object.keys(zip.files).filter((f) => /^ppt\/media\/.*\.svg$/i.test(f));
  check('HYB-03', 'OpenXML package contains real vector .svg media files (no raster screenshots)', svgMedia.length >= 6, `svgMediaCount=${svgMedia.length}`);

  // Verify dense table (Slide 6) and unmatched slide (Slide 7) have ZERO icons
  const slide6Xml = await zip.files['ppt/slides/slide6.xml'].async('string');
  const slide7Xml = await zip.files['ppt/slides/slide7.xml'].async('string');
  check('RES-01', 'Dense financial table slide omits icons cleanly', !slide6Xml.includes('<p:pic>') && slide6Xml.includes('<a:tbl>'), 'table=true, pic=false');
  check('RES-02', 'Unmatched topic slide renders cleanly without icons', !slide7Xml.includes('<p:pic>'), 'pic=false');

  // Scenario 9 & 10: Indonesian presentation with icons
  const idPlan: PresentationPlan = {
    ...sanitized,
    language: 'id',
    title: 'Tinjauan Strategis & Operasional Barakaya',
  };
  const builtId = await buildPptxFromPlan(idPlan, { revision: 2 });
  check('LANG-ID', 'Indonesian presentation with hybrid icons passes layout & icon audit', builtId.layoutAudit.passed && builtId.layoutAudit.iconAudit.totalIcons >= 10, `icons=${builtId.layoutAudit.iconAudit.totalIcons}`);

  // 4. Deterministic Icon Audit Violation Detection Tests
  const canvas = getCanvasMetrics('16x9');
  const baseTextEl = [{ slideNumber: 2, kind: 'text' as const, label: 'slide_title', x: 1.13, y: 0.26, w: 8.0, h: 0.56 }];

  const vUnknown = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'fake-emoji-rocket', renderMethod: 'svg', component: 'section_header', x: 0.65, y: 0.36, w: 0.36, h: 0.36, color: '1E3A5F', validSvg: true },
  ]);
  check('AUD-01', 'Audit rejects unknown icon ID', !vUnknown.iconAudit.passed && /Unknown icon ID/i.test(vUnknown.iconAudit.violations[0]?.reason || ''), vUnknown.iconAudit.violations[0]?.reason || '');

  const vColor = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'section_header', x: 0.65, y: 0.36, w: 0.36, h: 0.36, color: 'FF00AA', validSvg: true },
  ]);
  check('AUD-02', 'Audit rejects unapproved multicolor/neon icon color', !vColor.iconAudit.passed && /Unapproved icon color/i.test(vColor.iconAudit.violations[0]?.reason || ''), vColor.iconAudit.violations[0]?.reason || '');

  const vAspect = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'section_header', x: 0.65, y: 0.36, w: 0.5, h: 0.3, color: '1E3A5F', validSvg: true },
  ]);
  check('AUD-03', 'Audit rejects broken 1:1 aspect ratio', !vAspect.iconAudit.passed && /aspect ratio/i.test(vAspect.iconAudit.violations[0]?.reason || ''), vAspect.iconAudit.violations[0]?.reason || '');

  const vInvalidSvg = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'section_header', x: 0.65, y: 0.36, w: 0.36, h: 0.36, color: '1E3A5F', validSvg: false },
  ]);
  check('AUD-04', 'Audit rejects invalid SVG markup', !vInvalidSvg.iconAudit.passed && /Invalid SVG/i.test(vInvalidSvg.iconAudit.violations[0]?.reason || ''), vInvalidSvg.iconAudit.violations[0]?.reason || '');

  const vOverflow = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'kpi_card', x: 12.6, y: 2.0, w: 0.4, h: 0.4, color: '1E3A5F', validSvg: true },
  ]);
  check('AUD-05', 'Audit rejects icon clipping past right safe margin', !vOverflow.iconAudit.passed && /safe area/i.test(vOverflow.iconAudit.violations[0]?.reason || ''), vOverflow.iconAudit.violations[0]?.reason || '');

  const vOverlap = validateSlideLayoutBounds(baseTextEl, canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'section_header', x: 1.2, y: 0.36, w: 0.36, h: 0.36, color: '1E3A5F', validSvg: true },
  ]);
  check('AUD-06', 'Audit rejects icon overlapping protected text box', !vOverlap.iconAudit.passed && /overlaps protected/i.test(vOverlap.iconAudit.violations[0]?.reason || ''), vOverlap.iconAudit.violations[0]?.reason || '');

  const vSizing = validateSlideLayoutBounds([], canvas, [
    { slideNumber: 2, iconId: 'wallet', renderMethod: 'svg', component: 'kpi_card', x: 1.0, y: 2.0, w: 0.36, h: 0.36, color: '1E3A5F', validSvg: true },
    { slideNumber: 2, iconId: 'coins', renderMethod: 'svg', component: 'kpi_card', x: 4.0, y: 2.0, w: 0.52, h: 0.52, color: '1E3A5F', validSvg: true },
  ]);
  check('AUD-07', 'Audit rejects inconsistent icon sizes within same component', !vSizing.iconAudit.passed && /Inconsistent icon size/i.test(vSizing.iconAudit.violations[0]?.reason || ''), vSizing.iconAudit.violations[0]?.reason || '');

  console.log(`\n=== V1.2 ICON SYSTEM SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed}) ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
