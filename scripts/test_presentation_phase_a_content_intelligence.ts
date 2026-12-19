/**
 * Phase A — Content Intelligence Verification Suite (Deterministic)
 *
 * Verifies:
 * 1. OpenXML .pptx extraction (slides, speaker notes, canvas size, theme colors & fonts)
 * 2. Isolated Presentation Workspace .pptx upload & strict workspace isolation
 * 3. Dynamic Narrative Engine across diverse presentation domains (EN & ID)
 * 4. Source Coverage Manifest & Numeric Fidelity verification
 * 5. End-to-end generator integration with narrativePlan & coverageManifest
 */
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import {
  addDocumentToWorkspace,
  buildSourceCoverageManifest,
  createPresentationWorkspace,
  extractPptxContent,
  extractSourceInformationUnits,
  formatCoverageGuidanceForPrompt,
  generateOrRevisePresentation,
  getIsolatedWorkspaceDocuments,
  selectDynamicNarrativePlan,
} from '../src/ai/presentation';
import type { PresentationPlan, PresentationSourceManifestItem, PresentationStoreState } from '../src/ai/presentation/types';

function createEmptyPresentationStore(): PresentationStoreState {
  return { version: 1, updatedAt: new Date().toISOString(), presentations: [], workspaces: [] };
}

let passed = 0;
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  [PASS] ${name}`);
    });
}

async function buildSamplePptxBytes(): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  const s1 = pptx.addSlide();
  s1.addText('Q3 SaaS Growth Review', { x: 0.5, y: 0.5, w: 12, h: 1, fontSize: 28, bold: true });
  s1.addText('ARR reached $4.2M (+28% YoY) with Net Dollar Retention at 114%.', {
    x: 0.5,
    y: 1.8,
    w: 11,
    h: 1,
    fontSize: 16,
  });
  s1.addNotes('Speaker note: Enterprise tier contributed 62% of net-new ARR.');

  const s2 = pptx.addSlide();
  s2.addText('Customer Churn Drivers', { x: 0.5, y: 0.5, w: 12, h: 0.8, fontSize: 24, bold: true });
  s2.addText('SMB onboarding takes 21 days vs 10-day target; proposed target is 12 days.', {
    x: 0.5,
    y: 1.6,
    w: 11,
    h: 1.2,
    fontSize: 14,
  });

  const base64 = (await pptx.write({ outputType: 'base64' })) as string;
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

async function main() {
  console.log('=== Presentation Generator Phase A: Content Intelligence Tests ===');

  const samplePptxBytes = await buildSamplePptxBytes();

  await check('1. extractPptxContent extracts slides, notes, canvas dimensions & theme', async () => {
    const res = await extractPptxContent(samplePptxBytes);
    assert.equal(res.ok, true);
    assert.equal(res.slides.length, 2);
    assert.match(res.rawText, /Q3 SaaS Growth Review/);
    assert.match(res.rawText, /\$4\.2M/);
    assert.match(res.rawText, /Enterprise tier contributed 62%/);
    assert.ok((res.theme.canvasWidthIn || 0) > 12, 'expected widescreen canvas width');
    assert.ok((res.theme.canvasHeightIn || 0) > 7, 'expected widescreen canvas height');
  });

  await check('2. Presentation Workspace accepts .pptx upload with strict isolation', async () => {
    let store = createEmptyPresentationStore();
    const wsA = createPresentationWorkspace({ title: 'SaaS Board Deck', language: 'en' });
    const wsB = createPresentationWorkspace({ title: 'Retail Pitch Deck', language: 'en' });
    store = { ...store, workspaces: [wsA, wsB] };

    const ab = samplePptxBytes.buffer.slice(
      samplePptxBytes.byteOffset,
      samplePptxBytes.byteOffset + samplePptxBytes.byteLength,
    ) as ArrayBuffer;
    const upload = await addDocumentToWorkspace(store, wsA.presentationId, {
      fileName: 'Q3_SaaS_Growth.pptx',
      sizeBytes: samplePptxBytes.byteLength,
      arrayBuffer: ab,
    });
    assert.equal(upload.ok, true);
    assert.equal(upload.doc.format, 'pptx');
    assert.equal(upload.doc.status, 'ready');
    assert.match(upload.doc.extractedText, /Net Dollar Retention at 114%/);

    const docsA = getIsolatedWorkspaceDocuments(
      upload.state.workspaces.find((w) => w.presentationId === wsA.presentationId),
      wsA.presentationId,
    );
    const docsB = getIsolatedWorkspaceDocuments(
      upload.state.workspaces.find((w) => w.presentationId === wsB.presentationId),
      wsB.presentationId,
    );
    assert.equal(docsA.length, 1);
    assert.equal(docsB.length, 0, 'Workspace B must remain strictly isolated from Workspace A');
  });

  await check('3. Dynamic Narrative Engine selects distinct archetypes across domains (EN & ID)', () => {
    const perf = selectDynamicNarrativePlan({
      instruction: 'Evaluate Q3 revenue performance and diagnose churn',
      units: [],
      lang: 'en',
    });
    assert.equal(perf.patternId, 'performance_diagnosis_action');

    const research = selectDynamicNarrativePlan({
      instruction: 'Present our customer survey research methodology and findings',
      units: [],
      lang: 'en',
    });
    assert.equal(research.patternId, 'research_method_results_implications');

    const profile = selectDynamicNarrativePlan({
      instruction: 'Buat company profile perusahaan dan portofolio layanan kami',
      units: [],
      lang: 'id',
    });
    assert.equal(profile.patternId, 'company_profile_story');

    const training = selectDynamicNarrativePlan({
      instruction: 'Create an onboarding workshop and training guide for new designers',
      units: [],
      lang: 'en',
    });
    assert.equal(training.patternId, 'educational_walkthrough');

    const campaign = selectDynamicNarrativePlan({
      instruction: 'Buat proposal campaign peluncuran produk baru Q4',
      units: [],
      lang: 'id',
    });
    assert.equal(campaign.patternId, 'opportunity_strategy_execution');

    const distinctPatterns = new Set([
      perf.patternId,
      research.patternId,
      profile.patternId,
      training.patternId,
      campaign.patternId,
    ]);
    assert.equal(distinctPatterns.size, 5, 'Should select 5 distinct narrative archetypes');
  });

  await check('4. Source Coverage Manifest tracks included vs missing critical units & numeric fidelity', () => {
    const manifest: PresentationSourceManifestItem[] = [
      {
        sourceId: 'doc-1',
        sourceName: 'Q3_Report.xlsx',
        sourceType: 'uploaded_document',
        scope: 'presentation',
        verificationStatus: 'uploaded_source',
        sourceReference: 'Q3_Report.xlsx',
        relevantContent: [
          'Q3 Revenue reached Rp185,000,000 across 4 regional hubs (+22% YoY).',
          'Operating margin improved to 18.5% after logistics consolidation.',
          'Proposed target for Q4 is Rp220,000,000 assuming stable ad spend.',
          'Customer support backlog remains 412 open tickets due to hiring freeze.',
        ].join('\n'),
      },
    ];
    const units = extractSourceInformationUnits(manifest);
    assert.ok(units.length >= 4, `Expected >=4 extracted units, got ${units.length}`);
    assert.ok(units.some((u) => u.provenance === 'proposed_target'), 'Should detect proposed_target provenance');
    assert.ok(units.some((u) => u.importance === 'critical'), 'Should identify critical metric units');

    const guidance = formatCoverageGuidanceForPrompt(units);
    assert.match(guidance, /PRIORITIZED SOURCE INFORMATION UNITS/);

    const partialPlan: PresentationPlan = {
      title: 'Q3 Regional Performance',
      objective: 'Review Q3 results',
      audience: 'Leadership',
      language: 'en',
      mainNarrative: 'Strong revenue growth with improving margin',
      slides: [
        {
          slideNumber: 1,
          layout: 'title',
          title: 'Q3 Regional Performance',
          keyMessage: 'Q3 growth overview',
        },
        {
          slideNumber: 2,
          layout: 'kpi_cards',
          title: 'Revenue & Margin Highlights',
          keyMessage: 'Q3 Revenue reached Rp185,000,000 (+22% YoY) with 18.5% operating margin',
          bullets: [
            'Q3 Revenue reached Rp185,000,000 across 4 regional hubs (+22% YoY).',
            'Operating margin improved to 18.5% after logistics consolidation.',
          ],
          sourceNote: 'Q3_Report.xlsx',
        },
      ],
      missingInformation: [],
      sourceReferences: ['Q3_Report.xlsx'],
    };

    const cov = buildSourceCoverageManifest(units, partialPlan);
    assert.ok(cov.coveredCriticalCount >= 1, 'Expected covered critical units');
    assert.ok(cov.missingCriticalCount >= 1, 'Expected missing critical units for omitted support backlog');
    assert.ok(
      cov.items.some((i) => i.status === 'missing_unassigned' && /412/.test(i.summary)),
      'Omitted support backlog (412) must be flagged as missing_unassigned',
    );
  });

  await check('5. End-to-end generator attaches narrativePlan & coverageManifest from .pptx workspace', async () => {
    let store = createEmptyPresentationStore();
    const ws = createPresentationWorkspace({
      title: 'Q3 SaaS Board Review',
      objective: 'Evaluate Q3 ARR growth and churn drivers',
      audience: 'Board of Directors',
      language: 'en',
    });
    store = { ...store, workspaces: [ws] };
    const ab = samplePptxBytes.buffer.slice(
      samplePptxBytes.byteOffset,
      samplePptxBytes.byteOffset + samplePptxBytes.byteLength,
    ) as ArrayBuffer;
    const uploaded = await addDocumentToWorkspace(store, ws.presentationId, {
      fileName: 'Q3_SaaS_Growth.pptx',
      sizeBytes: samplePptxBytes.byteLength,
      arrayBuffer: ab,
    });
    const updatedWs = uploaded.state.workspaces.find((w) => w.presentationId === ws.presentationId)!;

    let capturedPrompt = '';
    const res = await generateOrRevisePresentation({
      instruction: 'Evaluate Q3 SaaS ARR performance and customer churn drivers',
      workspace: updatedWs,
      professionalDocs: [],
      professionalChunks: [],
      aiSettings: {
        provider: 'gemini',
        geminiApiKey: 'test',
        geminiModel: 'gemini-2.5-flash',
      } as never,
      appLang: 'en',
      skipPersist: true,
      llmCall: async ({ messages }) => {
        capturedPrompt = messages.map((m) => m.content).join('\n');
        const stubPlan: PresentationPlan = {
          title: 'Q3 SaaS Growth & Churn Review',
          subtitle: 'Board Performance Summary',
          objective: 'Evaluate Q3 ARR growth and churn drivers',
          audience: 'Board of Directors',
          language: 'en',
          mainNarrative: 'ARR reached $4.2M (+28% YoY) while SMB onboarding delays drive churn.',
          slides: [
            {
              slideNumber: 1,
              layout: 'title',
              title: 'Q3 SaaS Growth & Churn Review',
              subtitle: 'Board Performance Summary',
              keyMessage: 'Q3 ARR grew 28% YoY to $4.2M',
            },
            {
              slideNumber: 2,
              layout: 'kpi_cards',
              title: 'Q3 Growth Snapshot',
              keyMessage: 'ARR reached $4.2M (+28% YoY) with 114% Net Dollar Retention',
              kpiCards: [
                { label: 'ARR', value: '$4.2M', status: 'source_actual', note: '+28% YoY' },
                { label: 'Net Dollar Retention', value: '114%', status: 'source_actual' },
              ],
              bullets: ['Enterprise tier contributed 62% of net-new ARR.'],
              sourceNote: 'Q3_SaaS_Growth.pptx',
            },
            {
              slideNumber: 3,
              layout: 'bullets',
              title: 'Churn Drivers & Onboarding Target',
              keyMessage: 'SMB onboarding takes 21 days versus a 10-day target',
              bullets: [
                'SMB onboarding currently takes 21 days compared to 10-day target.',
                'Proposed target is 12 days to reduce early SMB churn.',
              ],
              sourceNote: 'Q3_SaaS_Growth.pptx',
            },
          ],
          missingInformation: [],
          sourceReferences: ['Q3_SaaS_Growth.pptx'],
        };
        return { ok: true, text: JSON.stringify(stubPlan) };
      },
    });

    assert.equal(res.ok, true);
    assert.ok(res.record?.narrativePlan, 'Expected narrativePlan on generated record');
    assert.equal(res.record?.narrativePlan?.patternId, 'performance_diagnosis_action');
    assert.ok(res.record?.coverageManifest, 'Expected coverageManifest on generated record');
    assert.ok((res.record?.coverageManifest?.totalUnits || 0) >= 2, 'Expected extracted source units');
    assert.match(capturedPrompt, /DYNAMIC NARRATIVE STRUCTURE/);
    assert.match(capturedPrompt, /PRIORITIZED SOURCE INFORMATION UNITS/);
  });

  console.log(`\nALL PHASE A CONTENT INTELLIGENCE CHECKS PASSED (${passed}/${passed})`);
}

main().catch((err) => {
  console.error('PHASE A TEST FAILED:', err);
  process.exit(1);
});
