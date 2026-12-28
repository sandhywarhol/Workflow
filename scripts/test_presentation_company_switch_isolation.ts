/**
 * Regression Test: Presentation Context Isolation When Switching Companies
 *
 * Verifies:
 * 1. Creating a presentation for Company A (workspace + direct chat).
 * 2. Switching to Company B (with own Company Knowledge) and creating a new presentation.
 * 3. Switching to Company C (empty Company Knowledge) and creating a new presentation.
 * 4. Zero Company A workspace, documents, project data, company knowledge, or prior presentation plan
 *    carries over into Company B or Company C.
 */
import assert from 'node:assert/strict';
import {
  emptyCompanyKnowledgeState,
  type CompanyKnowledgeState,
} from '../src/ai/companyKnowledge';
import {
  addDocumentToWorkspace,
  assemblePresentationSourceManifest,
  createPresentationWorkspace,
  emptyPresentationsState,
  filterWorkspacesByCompany,
  generateOrRevisePresentation,
  getLatestPresentationForSession,
  upsertPresentationRecord,
  upsertPresentationWorkspace,
  type PresentationLlmCaller,
} from '../src/ai/presentation';
import { newProject } from '../src/store';

function buildCompanyKnowledgeFixture(): CompanyKnowledgeState {
  const ck = emptyCompanyKnowledgeState();
  const now = new Date().toISOString();

  ck.companyProfiles.push(
    {
      id: 'cp-a',
      companyId: 'comp-a',
      name: 'Aurora Roastery Group',
      industry: 'Specialty Coffee & F&B',
      businessModel: 'Direct-to-Consumer Coffee Roastery & Cafe Chain',
      description: 'Artisanal single-origin espresso roastery operating 12 cafes.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cp-b',
      companyId: 'comp-b',
      name: 'Vertex MedTech Diagnostics',
      industry: 'Healthcare & Medical Devices',
      businessModel: 'B2B Hospital Diagnostic Equipment & SaaS',
      description: 'Portable ultrasound and clinical diagnostic telemetry for regional hospitals.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
  );

  ck.brands.push(
    {
      id: 'br-a',
      companyId: 'comp-a',
      name: 'Aurora Espresso Lab',
      positioning: 'Specialty Single-Origin Roaster',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'br-b',
      companyId: 'comp-b',
      name: 'VertexPulse Imaging',
      positioning: 'Point-of-care clinical telemetry',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
  );

  ck.products.push(
    {
      id: 'prod-a',
      companyId: 'comp-a',
      brandId: 'br-a',
      name: 'Kintamani Reserve Espresso Beans',
      category: 'Roasted Coffee',
      description: 'Flagship single-origin beans sold at Rp185,000 per 250g.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prod-b',
      companyId: 'comp-b',
      brandId: 'br-b',
      name: 'VertexScan Pro P4 Ultrasound',
      category: 'Diagnostic Hardware',
      description: 'Handheld ultrasound scanner deployed in 48 clinics.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
  );

  ck.performanceRecords.push(
    {
      id: 'perf-a',
      companyId: 'comp-a',
      brandId: 'br-a',
      metric: 'Monthly Cafe Revenue',
      value: 42500000,
      unit: 'IDR',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      recordNature: 'source_actual',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'perf-b',
      companyId: 'comp-b',
      brandId: 'br-b',
      metric: 'Hospital Device Installations',
      value: 48,
      unit: 'units',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      recordNature: 'source_actual',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
  );

  ck.documents.push(
    {
      id: 'doc-a',
      companyId: 'comp-a',
      fileName: 'Aurora_Roastery_Q4_Brief.docx',
      fileType: 'docx',
      sizeBytes: 1024,
      uploadedAt: now,
      status: 'verified',
      rawText: 'Aurora Roastery Group achieved Rp42,500,000 monthly cafe revenue from Kintamani Reserve Espresso Beans.',
      extractedSections: [
        {
          heading: 'Coffee Revenue',
          text: 'Aurora Roastery Group achieved Rp42,500,000 monthly cafe revenue from Kintamani Reserve Espresso Beans.',
        },
      ],
    },
    {
      id: 'doc-b',
      companyId: 'comp-b',
      fileName: 'Vertex_MedTech_Clinical_Overview.docx',
      fileType: 'docx',
      sizeBytes: 1024,
      uploadedAt: now,
      status: 'verified',
      rawText: 'Vertex MedTech Diagnostics deployed 48 VertexScan Pro P4 Ultrasound units across regional hospitals.',
      extractedSections: [
        {
          heading: 'Clinical Deployment',
          text: 'Vertex MedTech Diagnostics deployed 48 VertexScan Pro P4 Ultrasound units across regional hospitals.',
        },
      ],
    },
  );

  return ck;
}

const COMPANY_A_FORBIDDEN_TOKENS = [
  'aurora',
  'roastery',
  'kintamani',
  'espresso',
  '42,500,000',
  '42.500.000',
  'aurora_roastery_q4_brief',
  'ramadan coffee festival',
];

function assertNoCompanyALeak(text: string, label: string) {
  const lower = text.toLowerCase();
  for (const tok of COMPANY_A_FORBIDDEN_TOKENS) {
    assert.equal(
      lower.includes(tok),
      false,
      `[${label}] Found leaked Company A token "${tok}" in: ${text.slice(0, 400)}`,
    );
  }
}

function makeMockLlm(capturedPrompts: string[], titlePrefix: string): PresentationLlmCaller {
  return async ({ messages }) => {
    const joined = messages.map((m) => m.content).join('\n\n');
    capturedPrompts.push(joined);
    const plan = {
      title: `${titlePrefix} Executive Deck`,
      subtitle: 'Strictly isolated company presentation',
      objective: `Present ${titlePrefix} performance`,
      audience: 'Management',
      language: 'en',
      mainNarrative: `${titlePrefix} strategic update grounded in active company sources.`,
      slides: [
        {
          slideNumber: 1,
          layout: 'title_cover',
          title: `${titlePrefix} Executive Deck`,
          subtitle: 'Management Review',
          keyMessage: `${titlePrefix} overview`,
          bullets: [],
        },
        {
          slideNumber: 2,
          layout: 'executive_summary',
          title: 'Key Highlights',
          keyMessage: `${titlePrefix} verified operational highlights`,
          bullets: [`Active scope: ${titlePrefix}`, 'Grounded in isolated active-company records'],
          sourceNote: `${titlePrefix} Source`,
        },
      ],
      missingInformation: [],
      sourceReferences: [`${titlePrefix} Source`],
    };
    return { ok: true, text: JSON.stringify(plan) };
  };
}

async function run() {
  const ck = buildCompanyKnowledgeFixture();
  const sharedSessionId = 'sess-shared-switch-test';
  const aiSettings = { provider: 'gemini' as const, geminiModel: 'gemini-2.5-flash', writingLang: 'en' as const, tone: 'professional' as const };

  const projectA = newProject({
    name: 'Ramadan Coffee Festival 2027',
    client: 'Aurora Roastery Group',
    category: 'Campaign',
    companyId: 'comp-a',
  });
  projectA.assessment.objective = 'Boost Aurora Espresso Lab cafe footfall by 25%';

  const projectB = newProject({
    name: 'Regional Hospital Ultrasound Rollout',
    client: 'Vertex MedTech Diagnostics',
    category: 'B2B Launch',
    companyId: 'comp-b',
  });
  projectB.assessment.objective = 'Expand VertexScan Pro P4 installations to 80 hospitals';

  let presStore = emptyPresentationsState();

  // ── STEP 1: Create Presentation Workspace & Presentation for Company A ──
  let wsA = createPresentationWorkspace({
    title: 'Aurora Roastery Q4 Deck',
    companyId: 'comp-a',
    sessionId: sharedSessionId,
    includeCompanyKnowledge: true,
    selectedCompanyId: 'comp-a',
    selectedProjectId: projectA.id,
    language: 'en',
  });
  presStore = upsertPresentationWorkspace(presStore, wsA);
  const addDocA = await addDocumentToWorkspace(presStore, wsA.presentationId, {
    fileName: 'Aurora_Roastery_Secret_Numbers.txt',
    sizeBytes: 120,
    textContent: 'Aurora Espresso Lab secret margin 62% on Kintamani Reserve Espresso Beans.',
  });
  assert.equal(addDocA.ok, true);
  presStore = addDocA.state;
  wsA = presStore.workspaces!.find((w) => w.presentationId === wsA.presentationId)!;

  const promptsA: string[] = [];
  const resA = await generateOrRevisePresentation({
    instruction: 'Create a management presentation for Aurora Roastery',
    sessionId: sharedSessionId,
    companyId: 'comp-a',
    activeProject: projectA,
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    appLang: 'en',
    workspace: wsA,
    llmCall: makeMockLlm(promptsA, 'Aurora Roastery'),
    skipPersist: true,
  });
  assert.equal(resA.ok, true);
  assert.ok(resA.record);
  assert.equal(resA.record.companyId, 'comp-a');
  assert.equal(promptsA[0].toLowerCase().includes('aurora'), true, 'Company A prompt must include Company A context');
  presStore = upsertPresentationRecord(presStore, resA.record);

  // ── STEP 2: Switch to Company B ──
  // 2a. Workspace list must be strictly scoped to Company B (zero Company A workspaces!)
  const companyBWorkspaces = filterWorkspacesByCompany(presStore.workspaces, 'comp-b');
  assert.equal(companyBWorkspaces.length, 0, 'Switching to Company B must NOT expose Company A workspaces');

  // 2b. Session lookup scoped to Company B must NOT return Company A's presentation!
  const latestForBInSharedSession = getLatestPresentationForSession(presStore, sharedSessionId, 'comp-b');
  assert.equal(
    latestForBInSharedSession,
    undefined,
    'getLatestPresentationForSession for Company B must NOT return Company A presentation',
  );

  // 2c. Create a new Workspace for Company B and generate presentation
  const wsB = createPresentationWorkspace({
    title: 'Vertex MedTech Clinical Deck',
    companyId: 'comp-b',
    sessionId: sharedSessionId,
    includeCompanyKnowledge: true,
    selectedCompanyId: 'comp-b',
    selectedProjectId: projectB.id,
    language: 'en',
  });
  presStore = upsertPresentationWorkspace(presStore, wsB);

  const promptsB: string[] = [];
  const resB = await generateOrRevisePresentation({
    instruction: 'Create a management presentation about Vertex MedTech deployment',
    sessionId: sharedSessionId,
    companyId: 'comp-b',
    activeProject: projectB,
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    appLang: 'en',
    workspace: wsB,
    // Even if a stale Company A presentation were mistakenly passed, guard must reject it!
    existingPresentation: resA.record,
    llmCall: makeMockLlm(promptsB, 'Vertex MedTech'),
    skipPersist: true,
  });
  assert.equal(resB.ok, true);
  assert.ok(resB.record);
  assert.equal(resB.record.companyId, 'comp-b');
  assert.equal(resB.record.revision, 1, 'Company B presentation must start at revision 1, not revise Company A');
  assert.notEqual(resB.record.id, resA.record.id);
  assert.equal(promptsB[0].toLowerCase().includes('vertex'), true, 'Company B prompt must include Company B context');
  assertNoCompanyALeak(promptsB[0], 'Company B Workspace Prompt');
  assertNoCompanyALeak(JSON.stringify(resB.record.sourcesUsed), 'Company B Sources Manifest');
  assertNoCompanyALeak(JSON.stringify(resB.record.plan), 'Company B Plan');

  // ── STEP 3: Direct Chat Generation for Company B even if stale Company A activeProject is passed ──
  const manifestDirectB = await assemblePresentationSourceManifest({
    instruction: 'Create a Q4 hospital rollout presentation',
    companyId: 'comp-b',
    activeProject: projectA, // Simulated stale activeProject from Company A!
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
  });
  assert.equal(manifestDirectB.promptContextBlock.toLowerCase().includes('vertex'), true);
  assertNoCompanyALeak(manifestDirectB.promptContextBlock, 'Direct Chat Company B Prompt (with stale Company A project)');
  assertNoCompanyALeak(JSON.stringify(manifestDirectB.manifest), 'Direct Chat Company B Manifest');

  // ── STEP 4: Switch to Company C (NO Company Knowledge yet) ──
  const companyCWorkspaces = filterWorkspacesByCompany(presStore.workspaces, 'comp-c');
  assert.equal(companyCWorkspaces.length, 0, 'Company C must see zero workspaces from A or B');

  const promptsC: string[] = [];
  const resC = await generateOrRevisePresentation({
    instruction: 'Create a company overview presentation for Nova Logistics',
    sessionId: sharedSessionId,
    companyId: 'comp-c',
    activeProject: projectA, // Stale project from Company A
    companyKnowledge: ck,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    appLang: 'en',
    llmCall: makeMockLlm(promptsC, 'Nova Logistics'),
    skipPersist: true,
  });
  assert.equal(resC.ok, true);
  assert.ok(resC.record);
  assert.equal(resC.record.companyId, 'comp-c');
  assertNoCompanyALeak(promptsC[0], 'Company C Empty-CK Prompt');
  assert.equal(promptsC[0].toLowerCase().includes('vertex'), false, 'Company C must NOT leak Company B data');
  assert.equal(resC.record.sourcesUsed.filter((s) => s.sourceType === 'company_knowledge').length, 0);

  console.log('ALL PRESENTATION COMPANY-SWITCH ISOLATION ASSERTIONS PASSED (100%)');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
