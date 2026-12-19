/**
 * Automated Unit & Integration Suite — Presentation Workspace & Strict Document Isolation
 * Covers Scenarios 1–12 of the Presentation Workspace specification.
 */
import JSZip from 'jszip';
import {
  addDocumentToWorkspace,
  assemblePresentationSourceManifest,
  createPresentationWorkspace,
  detectSourceManifestConflicts,
  emptyPresentationsState,
  generateOrRevisePresentation,
  getIsolatedWorkspaceDocuments,
  getPresentationWorkspace,
  removeOrArchiveWorkspaceDocument,
  upsertPresentationRecord,
  upsertPresentationWorkspace,
} from '../src/ai/presentation';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import { newProject } from '../src/store';
import type { AiSettings } from '../src/types';

let passed = 0;
let failed = 0;

function assert(cond: boolean, id: string, msg: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id}: ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${id}: ${msg}`);
  }
}

const aiSettings: AiSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-2.5-flash',
  writingLang: 'en',
  tone: 'professional',
};

async function run() {
  console.log('\n=== PRESENTATION WORKSPACE & DOCUMENT ISOLATION TESTS ===\n');

  let state = emptyPresentationsState();

  // Build separate shared Company Knowledge state (must NEVER be mutated by workspace uploads)
  const ckState = emptyCompanyKnowledgeState();
  ckState.companyProfiles.push({
    id: 'cp-shared',
    companyId: 'comp-shared',
    entityType: 'company_profile',
    name: 'Shared Corp',
    industry: 'SaaS',
    businessModel: 'B2B Subscription',
    status: 'verified',
    sourceType: 'manual_entry',
    createdAt: '2026-12-19T00:00:00Z',
    updatedAt: '2026-12-19T00:00:00Z',
  });
  ckState.documents.push({
    id: 'ck-doc-1',
    companyId: 'comp-shared',
    entityType: 'company_document',
    title: 'Shared Corp Annual Brief',
    fileName: 'Shared_Corp_Annual.txt',
    format: 'txt',
    rawText: 'Shared Corp verified annual recurring revenue: Rp500,000,000. CK-SECRET-3322.',
    ingestionStatus: 'indexed',
    sourceType: 'document_upload',
    status: 'verified',
    createdAt: '2026-12-19T00:00:00Z',
    updatedAt: '2026-12-19T00:00:00Z',
    version: 1,
  });
  const ckDocCountBefore = ckState.documents.length;

  // Build explicit Project Data fixture
  const sampleProject = newProject({
    companyId: 'comp-shared',
    origin: 'assigned',
    name: 'Q3 Product Launch Project',
    department: 'Product Marketing',
    owner: 'Project Lead',
    description: 'Launch project fixture.',
    priority: 'High',
    assignedBy: 'Director',
    referenceBrief: '',
    opportunity: '',
  });
  sampleProject.assessment.objective = 'Achieve PROJ-SECRET-8899 launch adoption target of 1,500 users.';

  // 1. Create Presentation A & upload Document A
  const wsA0 = createPresentationWorkspace({
    title: 'Presentation A — Alpha Metrics',
    objective: 'Summarize Alpha Q1 performance',
    audience: 'Leadership',
    language: 'en',
    includeCompanyKnowledge: false,
    includeProfessionalKnowledge: false,
  });
  state = upsertPresentationWorkspace(state, wsA0);
  const upA = await addDocumentToWorkspace(state, wsA0.presentationId, {
    fileName: 'alpha_q1_metrics.txt',
    textContent: 'Alpha Division Q1 Revenue: Rp45,000,000. Unique Marker: ALPHA-ONLY-9911.',
  });
  state = upA.state;
  assert(
    upA.ok && upA.doc.presentationId === wsA0.presentationId && upA.doc.status === 'ready',
    'PW-01',
    'Workspace A created and Document A extracted & strictly bound to Workspace A',
  );

  // 2. Create Presentation B & upload Document B
  const wsB0 = createPresentationWorkspace({
    title: 'Presentation B — Beta Roadmap',
    objective: 'Present Beta Q2 roadmap',
    audience: 'Product Board',
    language: 'id',
    includeCompanyKnowledge: false,
    includeProfessionalKnowledge: false,
  });
  state = upsertPresentationWorkspace(state, wsB0);
  const upB = await addDocumentToWorkspace(state, wsB0.presentationId, {
    fileName: 'beta_q2_roadmap.txt',
    textContent: 'Beta Division Q2 Budget: Rp80,000,000. Unique Marker: BETA-ONLY-7744.',
  });
  state = upB.state;
  assert(
    upB.ok &&
      upB.doc.presentationId === wsB0.presentationId &&
      wsA0.presentationId !== wsB0.presentationId,
    'PW-02',
    'Workspace B created with distinct presentationId and Document B bound strictly to Workspace B',
  );

  // 3. Verify uploaded docs NEVER enter Company Knowledge
  assert(
    ckState.documents.length === ckDocCountBefore &&
      !ckState.documents.some((d) => /alpha_q1_metrics|beta_q2_roadmap/i.test(d.fileName)),
    'PW-03',
    'Workspace uploads do NOT appear in Company Knowledge storage',
  );

  // 4. Strict Isolation: Presentation A cannot retrieve Document B, Company Knowledge, or Project Data
  const wsA = getPresentationWorkspace(state, wsA0.presentationId)!;
  const wsB = getPresentationWorkspace(state, wsB0.presentationId)!;
  const bundleA = await assemblePresentationSourceManifest({
    instruction: 'Summarize Alpha Q1 metrics',
    companyId: 'comp-shared',
    activeProject: sampleProject,
    companyKnowledge: ckState,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    workspace: wsA,
  });
  assert(
    bundleA.promptContextBlock.includes('ALPHA-ONLY-9911') &&
      !bundleA.promptContextBlock.includes('BETA-ONLY-7744') &&
      !bundleA.promptContextBlock.includes('CK-SECRET-3322') &&
      !bundleA.promptContextBlock.includes('PROJ-SECRET-8899'),
    'PW-04',
    'Presentation A retrieves ONLY Document A (zero leakage from Workspace B, disabled CK, or unselected Project)',
  );

  // 5. Strict Isolation: Presentation B cannot retrieve Document A
  const bundleB = await assemblePresentationSourceManifest({
    instruction: 'Ringkas peta jalan Beta Q2',
    companyId: 'comp-shared',
    activeProject: sampleProject,
    companyKnowledge: ckState,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    workspace: wsB,
  });
  assert(
    bundleB.promptContextBlock.includes('BETA-ONLY-7744') &&
      !bundleB.promptContextBlock.includes('ALPHA-ONLY-9911') &&
      !bundleB.promptContextBlock.includes('CK-SECRET-3322'),
    'PW-05',
    'Presentation B retrieves ONLY Document B (zero leakage from Workspace A or disabled CK)',
  );

  // 6. Explicit opt-in Company Knowledge works without copying into workspace.documents
  const wsAWithCk = {
    ...wsA,
    includeCompanyKnowledge: true,
    selectedCompanyId: 'comp-shared',
    selectedCompanySourceIds: ['ck-doc-1'],
  };
  const bundleAWithCk = await assemblePresentationSourceManifest({
    instruction: 'Combine Alpha metrics with Shared Corp annual figures',
    companyId: 'comp-shared',
    activeProject: sampleProject,
    companyKnowledge: ckState,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    workspace: wsAWithCk,
  });
  assert(
    bundleAWithCk.promptContextBlock.includes('ALPHA-ONLY-9911') &&
      bundleAWithCk.promptContextBlock.includes('CK-SECRET-3322') &&
      !bundleAWithCk.promptContextBlock.includes('PROJ-SECRET-8899') &&
      wsAWithCk.documents.length === 1,
    'PW-06',
    'Explicitly enabled Company Knowledge is included without duplicating CK records into workspace storage',
  );

  // 7. Explicit opt-in Project Data works cleanly
  const wsAWithProj = {
    ...wsA,
    selectedProjectId: sampleProject.id,
  };
  const bundleAWithProj = await assemblePresentationSourceManifest({
    instruction: 'Include Q3 Product Launch Project objectives',
    activeProject: sampleProject,
    companyKnowledge: ckState,
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    workspace: wsAWithProj,
  });
  assert(
    bundleAWithProj.promptContextBlock.includes('ALPHA-ONLY-9911') &&
      bundleAWithProj.promptContextBlock.includes('PROJ-SECRET-8899') &&
      !bundleAWithProj.promptContextBlock.includes('CK-SECRET-3322'),
    'PW-07',
    'Explicitly selected Project Data is included while disabled Company Knowledge remains excluded',
  );

  // 8. Source conflict detection surfaces differing metrics across two sources
  const upConflict = await addDocumentToWorkspace(state, wsA.presentationId, {
    fileName: 'alpha_revised_draft.txt',
    textContent: 'Alpha Division Q1 Revenue: Rp52,000,000 (preliminary draft).',
  });
  state = upConflict.state;
  const wsAConflict = getPresentationWorkspace(state, wsA.presentationId)!;
  const bundleConflict = await assemblePresentationSourceManifest({
    instruction: 'Review Alpha Q1 Revenue',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    workspace: wsAConflict,
  });
  const conflicts = detectSourceManifestConflicts(bundleConflict.manifest);
  assert(
    conflicts.length >= 1 && bundleConflict.promptContextBlock.includes('SOURCE CONFLICTS DETECTED'),
    'PW-08',
    'Conflicting revenue figures across two workspace documents are explicitly surfaced',
  );

  // 9. Generate Presentation v1 + Revise v2 + OpenXML validation + Revision-Reference Provenance Protection
  const mockLlm = async () => ({
    ok: true,
    text: JSON.stringify({
      title: 'Alpha Q1 Executive Deck',
      subtitle: 'Grounded in Workspace A Documents',
      objective: 'Summarize Alpha Q1 metrics',
      audience: 'Leadership',
      language: 'en',
      mainNarrative: 'Alpha Q1 performance based on isolated workspace documents.',
      missingInformation: ['Q2 forecast pending confirmation'],
      sourceReferences: ['alpha_q1_metrics.txt'],
      slides: [
        { slideNumber: 1, layout: 'title', title: 'Alpha Q1 Executive Deck', subtitle: 'Workspace A', keyMessage: 'Isolated deck', statusLabels: ['uploaded_source'] },
        { slideNumber: 2, layout: 'bullets', title: 'Key Q1 Highlights', keyMessage: 'Alpha Q1 revenue recorded at Rp45,000,000.', bullets: ['Alpha Q1 Revenue: Rp45,000,000 (alpha_q1_metrics.txt).', 'Conflict noted with preliminary draft Rp52,000,000.'], statusLabels: ['uploaded_source'] },
      ],
    }),
  });

  const gen1 = await generateOrRevisePresentation({
    instruction: 'Generate Alpha Q1 Executive Deck',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    appLang: 'en',
    workspace: wsAConflict,
    llmCall: mockLlm,
    skipPersist: true,
  });
  assert(
    gen1.ok &&
      Boolean(gen1.record?.pptxBase64) &&
      gen1.record?.id === wsAConflict.presentationId &&
      (gen1.record?.sourcesUsed || []).some((s) => s.sourceName === 'alpha_q1_metrics.txt'),
    'PW-09',
    'Presentation v1 generated cleanly from isolated Workspace A with full sourceManifest',
  );

  // OpenXML validation of generated PPTX
  const zip = await JSZip.loadAsync(Buffer.from(gen1.record!.pptxBase64!, 'base64'));
  assert(
    Boolean(zip.files['ppt/presentation.xml'] && zip.files['ppt/slides/slide1.xml'] && zip.files['ppt/slides/slide2.xml']),
    'PW-10',
    'Generated workspace PPTX is valid editable OpenXML',
  );

  // Simulate persisted state with v1 -> Revise to v2 -> verify previousVersions & provenance protection
  state = upsertPresentationRecord(state, gen1.record!, 'Initial v1');
  const gen2 = await generateOrRevisePresentation({
    instruction: 'Revise slide 2 to add executive takeaway',
    professionalDocs: [],
    professionalChunks: [],
    aiSettings,
    appLang: 'en',
    workspace: { ...wsAConflict, latestRevision: 1, latestPresentationId: gen1.record!.id },
    existingPresentation: gen1.record,
    llmCall: mockLlm,
    skipPersist: true,
  });
  state = upsertPresentationRecord(state, gen2.record!, 'Revise slide 2');
  const recV2 = state.presentations.find((p) => p.id === wsAConflict.presentationId)!;
  assert(
    recV2.revision === 2 && recV2.previousVersions.length === 1 && recV2.sourcesUsed.length >= 2,
    'PW-11',
    'Revision v2 preserves previousVersions[0] and full sourceManifest',
  );

  // Referenced document cannot be silently deleted -> archived instead!
  const refDocId = upA.doc.id;
  const remProtected = removeOrArchiveWorkspaceDocument(state, wsAConflict.presentationId, refDocId, 'remove');
  state = remProtected.state;
  const docAfterRem = getPresentationWorkspace(state, wsAConflict.presentationId)?.documents.find((d) => d.id === refDocId);
  assert(
    !remProtected.removed && remProtected.archivedInstead && docAfterRem?.status === 'archived',
    'PW-12',
    'Referenced document cannot be silently deleted; archived instead to preserve revision provenance',
  );

  // Archived document is excluded from active isolated retrieval
  const activeAfterArchive = getIsolatedWorkspaceDocuments(
    getPresentationWorkspace(state, wsAConflict.presentationId),
    wsAConflict.presentationId,
  );
  assert(
    !activeAfterArchive.some((d) => d.id === refDocId),
    'PW-13',
    'Archived workspace document is excluded from future active retrieval',
  );

  // Unreferenced document in Workspace B can be removed cleanly
  const remUnref = removeOrArchiveWorkspaceDocument(state, wsB.presentationId, upB.doc.id, 'remove');
  assert(
    remUnref.removed && !remUnref.archivedInstead,
    'PW-14',
    'Unreferenced workspace document can be removed cleanly',
  );

  console.log(`\n=== PRESENTATION WORKSPACE ISOLATION SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
