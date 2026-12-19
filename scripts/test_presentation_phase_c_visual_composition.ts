/**
 * Phase C — Visual Composition, 6 Cover Archetypes, Parameterized Presets & Expanded Charts Verification
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  BUILTIN_DESIGN_PRESETS,
  buildPptxFromPlan,
  validateAndSanitizePresentationPlan,
} from '../src/ai/presentation';
import type { CoverArchetypeId, PresentationPlan } from '../src/ai/presentation/types';

let passed = 0;
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  [PASS] ${name}`);
    });
}

function makeRichPlan(): PresentationPlan {
  return {
    title: 'Annual Creative & Commercial Strategy 2027',
    subtitle: 'Cross-channel expansion, brand differentiation, and capital efficiency',
    objective: 'Align leadership on 2027 commercial priorities',
    audience: 'Executive Leadership',
    language: 'en',
    mainNarrative: 'Shifting from volume-driven discounting to high-margin recurring segments.',
    slides: [
      {
        slideNumber: 1,
        layout: 'title',
        title: 'Annual Creative & Commercial Strategy 2027',
        subtitle: 'Cross-channel expansion, brand differentiation, and capital efficiency',
        keyMessage: 'Disciplined margin expansion through recurring enterprise relationships',
      },
      {
        slideNumber: 2,
        layout: 'big_metric_focus',
        title: 'Headline Commercial Momentum',
        keyMessage: 'Net retention crossed 118% across core enterprise accounts',
        bigMetric: {
          value: '118%',
          label: 'Net Dollar Retention (FY26)',
          context: 'Driven by multi-year creative retainer renewals and reduced churn.',
          supportingPoints: [
            'Enterprise accounts now represent 64% of total recurring revenue.',
            'Average contract value expanded by 22% YoY.',
          ],
        },
        sourceNote: 'FY26_Commercial_Ledger.xlsx',
      },
      {
        slideNumber: 3,
        layout: 'asymmetric_editorial',
        title: 'Strategic Positioning Shift',
        keyMessage: 'Compete on strategic clarity and speed-to-market rather than hourly production rates',
        bullets: [
          'Move 3 legacy retainer clients to outcome-linked quarterly creative sprints.',
          'Standardize modular design systems to cut revision cycles by 35%.',
          'Protect studio margins by capping unbilled scope changes.',
        ],
      },
      {
        slideNumber: 4,
        layout: 'timeline',
        title: '2027 Execution Roadmap',
        keyMessage: 'Four phased milestones from Q1 operational readiness to Q4 enterprise scale',
        processSteps: [
          { stepNumber: 1, title: 'Q1 Foundation', description: 'Finalize tier pricing and client onboarding SOP.' },
          { stepNumber: 2, title: 'Q2 Pilot Launch', description: 'Migrate top 5 accounts to quarterly sprint retainers.' },
          { stepNumber: 3, title: 'Q3 Scale', description: 'Expand creative production pod capacity by 25%.' },
          { stepNumber: 4, title: 'Q4 Review', description: 'Audit full-year margin lift and renewal pipeline.' },
        ],
      },
      {
        slideNumber: 5,
        layout: 'chart',
        title: 'Revenue Mix by Segment',
        keyMessage: 'Enterprise retainers represent the majority of predictable revenue',
        chart: {
          type: 'doughnut',
          title: 'FY26 Revenue Share (%)',
          categories: ['Enterprise Retainers', 'Project Campaigns', 'Advisory'],
          series: [{ name: 'Share', values: [64, 24, 12] }],
        },
        bullets: [
          'Enterprise retainers provide 64% baseline predictability.',
          'Advisory tier carries the highest gross margin at 58%.',
        ],
      },
      {
        slideNumber: 6,
        layout: 'comparison_matrix',
        title: 'Operating Model Comparison',
        keyMessage: 'Retainer sprint model outperforms ad-hoc project billing across margin and predictability',
        table: {
          headers: ['Dimension', 'Ad-hoc Projects', 'Quarterly Sprints'],
          rows: [
            ['Gross Margin', '34%', '52%'],
            ['Forecast Visibility', '30 days', '90–180 days'],
            ['Revision Overhead', 'High', 'Bounded'],
          ],
        },
      },
      {
        slideNumber: 7,
        layout: 'split_visual',
        title: 'Brand System Architecture',
        keyMessage: 'Modular visual templates preserve brand distinctiveness while accelerating delivery',
        bullets: [
          'Unified typography and color tokens across deck, web, and campaign assets.',
          'Dedicated design reference library separated from client data.',
        ],
      },
      {
        slideNumber: 8,
        layout: 'minimal_statement',
        title: 'Management Decision Required',
        keyMessage: 'Approve Q1 transition to outcome-linked quarterly creative sprints for top 5 accounts.',
        bullets: ['Effective January 2027', 'Zero additional headcount required in Q1'],
      },
    ],
    missingInformation: [],
    sourceReferences: ['FY26_Commercial_Ledger.xlsx'],
  };
}

async function main() {
  console.log('=== Presentation Generator Phase C: Visual Composition Tests ===');

  await check('1. All 6 built-in presets produce distinct editable PPTX decks with 0 layout violations', async () => {
    const basePlan = makeRichPlan();
    const slide1XmlSignatures = new Set<string>();
    for (const preset of BUILTIN_DESIGN_PRESETS) {
      const built = await buildPptxFromPlan(basePlan, {
        revision: 1,
        designPreset: preset,
        coverArchetype: preset.defaultCoverArchetype,
      });
      assert.equal(
        built.layoutAudit.passed,
        true,
        `Preset "${preset.id}" had layout violations: ${JSON.stringify(built.layoutAudit.violations)}`,
      );
      const zip = await JSZip.loadAsync(Buffer.from(built.base64, 'base64'));
      const s1 = await zip.file('ppt/slides/slide1.xml')?.async('string');
      const s5Chart = Object.keys(zip.files).filter((k) => /^ppt\/charts\/chart\d+\.xml$/.test(k));
      assert.ok(s1 && s1.includes(preset.palette.coverBg), `Slide 1 XML should contain preset coverBg ${preset.palette.coverBg}`);
      assert.ok(s5Chart.length >= 1, 'Native doughnut chart XML must be present in OpenXML');
      slide1XmlSignatures.add(`${preset.palette.coverBg}-${preset.typography.headingFont}-${preset.defaultCoverArchetype}`);
    }
    assert.equal(slide1XmlSignatures.size, 6, 'All 6 presets must produce distinct cover XML signatures');
  });

  await check('2. All 6 cover archetypes render cleanly with 0 layout bounds violations', async () => {
    const archetypes: CoverArchetypeId[] = [
      'editorial_asymmetric',
      'minimalist_corporate',
      'typography_dominant',
      'geometric_composition',
      'photography_dominant',
      'conceptual_visual',
    ];
    const plan = makeRichPlan();
    for (const arch of archetypes) {
      const built = await buildPptxFromPlan(plan, {
        revision: 1,
        designPreset: BUILTIN_DESIGN_PRESETS[0],
        coverArchetype: arch,
      });
      assert.equal(
        built.layoutAudit.passed,
        true,
        `Cover archetype "${arch}" had layout violations: ${JSON.stringify(built.layoutAudit.violations)}`,
      );
    }
  });

  await check('3. Validator supports pie & doughnut charts and diversifies 3+ consecutive bullets slides', () => {
    const repetitivePlan: PresentationPlan = {
      title: 'Repetitive Test',
      objective: 'Test anti-repetition',
      audience: 'Team',
      language: 'en',
      mainNarrative: 'Test',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Cover', keyMessage: 'Intro' },
        { slideNumber: 2, layout: 'bullets', title: 'Point A', keyMessage: 'A', bullets: ['A1', 'A2'] },
        { slideNumber: 3, layout: 'bullets', title: 'Point B', keyMessage: 'B', bullets: ['B1', 'B2'] },
        { slideNumber: 4, layout: 'bullets', title: 'Point C', keyMessage: 'C', bullets: ['C1', 'C2'] },
        {
          slideNumber: 5,
          layout: 'chart',
          title: 'Pie Share',
          keyMessage: 'Share',
          chart: { type: 'pie', title: 'Share', categories: ['X', 'Y'], series: [{ name: 'S', values: [60, 40] }] },
        },
      ],
      missingInformation: [],
      sourceReferences: [],
    };
    const { plan, validation } = validateAndSanitizePresentationPlan(repetitivePlan, []);
    assert.equal(validation.valid, true);
    assert.equal(plan.slides[3].layout, 'asymmetric_editorial', '3rd consecutive bullets slide must be diversified');
    assert.equal(plan.slides[4].chart?.type, 'pie', 'Pie chart type must be preserved');
  });

  console.log(`\nALL PHASE C VISUAL COMPOSITION CHECKS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('PHASE C TEST FAILED:', err);
  process.exit(1);
});
