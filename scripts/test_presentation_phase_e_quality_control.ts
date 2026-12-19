/**
 * Phase E — Automated Quality Control & Bounded Auto-Correction Verification
 */
import assert from 'node:assert/strict';
import {
  buildPptxFromPlan,
  buildSourceCoverageManifest,
  extractSourceInformationUnits,
  runPresentationQualityControl,
} from '../src/ai/presentation';
import type { PresentationPlan, PresentationSourceManifestItem } from '../src/ai/presentation/types';

let passed = 0;
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  [PASS] ${name}`);
    });
}

async function main() {
  console.log('=== Presentation Generator Phase E: Quality Control Tests ===');

  await check('1. Clean varied presentation passes QC on Pass 1 with high score & verified editability', async () => {
    const plan: PresentationPlan = {
      title: 'Clean Executive Review',
      objective: 'Quarterly review',
      audience: 'Board',
      language: 'en',
      mainNarrative: 'Revenue grew 22% YoY with stable margins.',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Clean Executive Review', keyMessage: 'Q3 growth summary' },
        {
          slideNumber: 2,
          layout: 'big_metric_focus',
          title: 'Headline Growth',
          keyMessage: 'Revenue grew 22% YoY to $3.4M',
          bigMetric: { value: '$3.4M', label: 'Q3 Revenue (+22% YoY)', supportingPoints: ['Strong enterprise demand'] },
        },
        {
          slideNumber: 3,
          layout: 'timeline',
          title: 'Q4 Priorities',
          keyMessage: 'Three phased milestones',
          processSteps: [
            { stepNumber: 1, title: 'Oct', description: 'Finalize Q4 pricing' },
            { stepNumber: 2, title: 'Nov', description: 'Launch partner tier' },
            { stepNumber: 3, title: 'Dec', description: 'Close annual renewals' },
          ],
        },
        {
          slideNumber: 4,
          layout: 'minimal_statement',
          title: 'Board Decision',
          keyMessage: 'Approve Q4 partner tier launch budget.',
        },
      ],
      missingInformation: [],
      sourceReferences: ['Q3_Board_Pack.pdf'],
    };

    const built = await buildPptxFromPlan(plan, { revision: 1 });
    const qc = await runPresentationQualityControl({ plan, built, revision: 1 });
    assert.equal(qc.report.status, 'passed');
    assert.equal(qc.report.passesExecuted, 1);
    assert.equal(qc.report.editabilityVerified, true);
    assert.equal(qc.report.layoutBoundsPassed, true);
    assert.ok(qc.report.overallScore >= 95);
  });

  await check('2. Dense/repetitive deck triggers bounded Pass 2 auto-correction without altering facts', async () => {
    const densePlan: PresentationPlan = {
      title: 'Dense Repetitive Deck',
      objective: 'Test QC auto-correction',
      audience: 'Management',
      language: 'en',
      mainNarrative: 'Test',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Dense Repetitive Deck', keyMessage: 'Intro' },
        {
          slideNumber: 2,
          layout: 'bullets',
          title: 'Operational Points A',
          keyMessage: 'Revenue is $5.8M across 4 hubs',
          bullets: [
            'Revenue reached $5.8M in Q3.',
            'Hub 1 contributed 35% of volume.',
            'Hub 2 contributed 25% of volume.',
            'Hub 3 contributed 22% of volume.',
            'Hub 4 contributed 18% of volume.',
            'Target margin remains 24% for Q4.',
          ],
        },
        { slideNumber: 3, layout: 'bullets', title: 'Operational Points B', keyMessage: 'B', bullets: ['B1', 'B2'] },
        { slideNumber: 4, layout: 'bullets', title: 'Operational Points C', keyMessage: 'C', bullets: ['C1', 'C2'] },
      ],
      missingInformation: [],
      sourceReferences: [],
    };

    const built = await buildPptxFromPlan(densePlan, { revision: 1 });
    const qc = await runPresentationQualityControl({ plan: densePlan, built, revision: 1 });
    assert.equal(qc.report.passesExecuted, 2, 'Should run bounded Pass 2 auto-correction');
    assert.ok(qc.report.autoFixesApplied.length >= 2, 'Expected density + repetition auto-fixes');
    assert.equal(qc.plan.slides[1].bullets?.length, 5, 'Excess bullets consolidated to 5');
    assert.equal(qc.plan.slides[3].layout, 'asymmetric_editorial', '3rd consecutive bullets diversified');
    // Verify original numeric fact "$5.8M" and "24%" were NEVER altered or dropped
    const joined = (qc.plan.slides[1].bullets || []).join(' ');
    assert.match(joined, /\$5\.8M/);
    assert.match(joined, /24%/);
  });

  await check('3. Missing critical source units are surfaced in Quality Report without fabricating data', async () => {
    const manifest: PresentationSourceManifestItem[] = [
      {
        sourceId: 's1',
        sourceName: 'Audit_Notes.txt',
        sourceType: 'uploaded_document',
        scope: 'presentation',
        verificationStatus: 'uploaded_source',
        sourceReference: 'Audit_Notes.txt',
        relevantContent: [
          'Total Q3 revenue reached $9.1M across all regions.',
          'Critical bottleneck: warehouse defect rate spiked to 7.4% in September.',
        ].join('\n'),
      },
    ];
    const units = extractSourceInformationUnits(manifest);
    const plan: PresentationPlan = {
      title: 'Partial Deck',
      objective: 'Review',
      audience: 'Ops',
      language: 'en',
      mainNarrative: 'Revenue summary',
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Partial Deck', keyMessage: 'Summary' },
        { slideNumber: 2, layout: 'bullets', title: 'Revenue', keyMessage: 'Total Q3 revenue reached $9.1M', bullets: ['Total Q3 revenue reached $9.1M across all regions.'] },
      ],
      missingInformation: [],
      sourceReferences: ['Audit_Notes.txt'],
    };
    const cov = buildSourceCoverageManifest(units, plan);
    const built = await buildPptxFromPlan(plan, { revision: 1 });
    const qc = await runPresentationQualityControl({ plan, built, coverageManifest: cov, revision: 1 });
    assert.ok(qc.report.issues.some((i) => i.code === 'QC-COV-01'), 'Must surface QC-COV-01 for omitted critical unit');
  });

  console.log(`\nALL PHASE E QUALITY CONTROL CHECKS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('PHASE E TEST FAILED:', err);
  process.exit(1);
});
