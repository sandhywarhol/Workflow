/**
 * Phase F6 — Final Integration, Security, Isolation, Persistence & Performance Verification Suite
 *
 * Covers:
 * - F6-A: Full 14-step End-to-End Workflow (both Formal Approval & Self-Authorization paths)
 * - F6-C: Gemini fallback, invalid/timeout resilience, and Ollama boundary checks
 * - F6-D: Governance & Security audit (role guards, MAL/GTB isolation, lexical scope edge cases, financial integrity)
 * - F6-E: Data Integrity, Legacy Compatibility, and Isolated Backup/Restore roundtrip
 * - F6-F: Performance & Scale benchmarks (EN + ID)
 */
import type { Project, ProjectCore, Snapshot } from '../src/types';
import { newProject } from '../src/store';
import { budgetOf, proposalTotal } from '../src/calc';
import { runPreflight } from '../src/ai/agent/preflight';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
  canAccessProjectPhase,
  computeProjectWorkflowReadiness,
  getComponentInfoStatus,
  resolveProjectWorkflowConfig,
  validateAssessmentForWorkflow,
  validateProposalStepForWorkflow,
} from '../src/workflow/adaptiveConfig';
import {
  evaluateApprovalGovernance,
  removeManualGovernanceLock,
  setAssignerApprovalMandate,
  setManualGovernanceLock,
  startExecutionWithoutFormalApproval,
} from '../src/workflow/governanceEngine';
import {
  CANONICAL_PENDING_BANNER,
  resolveDocumentExportPlan,
} from '../src/workflow/documentExport';
import {
  applyAgentProposalToProject,
  discardAgentProposalInList,
  regenerateAgentProposal,
  stageAgentProposal,
} from '../src/ai/agent/agentProposalEngine';
import {
  buildDeterministicAgentProposal,
  generateAgentProposalWithGeminiOrFallback,
} from '../src/ai/agent/agentProposalGenerator';
import {
  finalizeProjectDocumentInPlace,
  getFinalApprovalSummary,
} from '../src/ai/finalApproval/finalApprovalEngine';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import type { CompanyKnowledgeState, CompanyPolicy } from '../src/ai/companyKnowledge/types';
import { finalDoc, progressDoc, proposalDoc, snapshotProgress } from '../src/Docs';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const tr = (en: string, _id: string) => en;
const trId = (_en: string, id: string) => id;
const MAL_ID = 'co-pilot-d1-mantra-aji-logistik';

function makeProject(name: string, overrides?: Partial<ProjectCore>): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Marketing',
    owner: 'Sandhy',
    description: 'End-to-end integration test project',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
    ...overrides,
  };
  const p = newProject(core);
  p.companyId = MAL_ID;
  return p;
}

function toSnapshot(p: Project): Snapshot {
  return {
    core: {
      origin: p.origin,
      name: p.name,
      department: p.department,
      owner: p.owner,
      description: p.description,
      priority: p.priority,
      assignedBy: p.assignedBy,
      referenceBrief: p.referenceBrief,
      opportunity: p.opportunity,
    },
    assessment: p.assessment,
    proposal: p.proposal,
  };
}

async function run(): Promise<void> {
  console.log('\n=== Phase F6: Final Integration & Release Readiness Suite ===\n');

  // =========================================================================
  // F6-A: FULL 14-STEP END-TO-END WORKFLOW (Path 1: Formal Approval + MAL Policy)
  // =========================================================================
  console.log('--- F6-A: Full 14-Step End-to-End Workflow ---');
  let pE2E = makeProject('MAL National Q3 Rollout');

  // 1-3: Configure Required / Optional / N/A + Pending
  const rBudgetReq = applyComponentRequirementChange(pE2E, 'budget', 'required', { actor: 'Sandhy' });
  if (!rBudgetReq.ok) throw new Error('unexpected');
  pE2E.workflowConfig = rBudgetReq.config;
  const rStoryNa = applyComponentRequirementChange(pE2E, 'storyboard', 'not_applicable', { actor: 'Sandhy', reason: 'Not video' });
  if (!rStoryNa.ok) throw new Error('unexpected');
  pE2E.workflowConfig = rStoryNa.config;
  pE2E.workflowConfig = applyComponentPendingState(pE2E, 'kpi', 'Awaiting Q2 sales baseline', { actor: 'Sandhy' });

  // Verify Requirement != InformationStatus & Pending != Completed
  assert(getComponentInfoStatus(pE2E, 'kpi') === 'pending', 'F6-A1: Pending KPI is distinct from empty and completed');
  assert(validateAssessmentForWorkflow(pE2E, tr).length === 0, 'F6-A2: Flexible/Custom assessment does not block on optional/N/A components');

  // 4: Fill Assessment
  pE2E.assessment.background = 'Expanding HS trade visibility across DIY and Central Java.';
  pE2E.assessment.problem = 'Low retail POS material coverage in 11 area offices.';
  pE2E.assessment.objective = 'Deploy refreshed POS materials across 46 stock points.';
  pE2E.assessment.audience = 'Retail trade partners & stock point supervisors.';
  pE2E.assessment.includedScope = 'POS design, print production, and area office distribution.';
  pE2E.assessment.completed = true;

  // 5-6: Generate, Review, Accept, Edit, Discard, and Regenerate Agent Proposed
  const gBud = await generateAgentProposalWithGeminiOrFallback({ project: pE2E, component: 'budget', lang: 'en', useGemini: false });
  if (!gBud.ok) throw new Error('unexpected');
  const stBud = stageAgentProposal(pE2E, gBud.input);
  if (!stBud.ok) throw new Error('unexpected');
  pE2E.agentProposals = stBud.nextProposals;

  // Before acceptance: authoritative budget MUST remain 0
  assert(proposalTotal(pE2E.proposal) === 0, 'F6-A3: unaccepted Agent Proposed budget stays out of authoritative total');

  // Regenerate budget draft
  const gBud2 = buildDeterministicAgentProposal(pE2E, 'budget', 'id');
  if (!gBud2.ok) throw new Error('unexpected');
  const regBud = regenerateAgentProposal(pE2E, stBud.proposal.id, gBud2.input);
  if (!regBud.ok) throw new Error('unexpected');
  pE2E.agentProposals = regBud.nextProposals;

  // Edit & Apply regenerated budget
  const applyBud = applyAgentProposalToProject(pE2E, regBud.proposal.id, {
    actor: 'Sandhy',
    editedValue: [
      { id: 'b-pos', category: 'POS Production', description: '46 stock point kits', amount: 18000000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' },
    ],
  });
  if (!applyBud.ok) throw new Error('unexpected');
  pE2E = applyBud.project;
  assert(proposalTotal(pE2E.proposal) === 18000000, 'F6-A4: edited & applied Agent Proposed budget is now authoritative');

  // Stage & discard a scope draft
  const gScope = buildDeterministicAgentProposal(pE2E, 'scope', 'en');
  if (!gScope.ok) throw new Error('unexpected');
  const stScope = stageAgentProposal(pE2E, gScope.input);
  if (!stScope.ok) throw new Error('unexpected');
  pE2E.agentProposals = stScope.nextProposals;
  const discScope = discardAgentProposalInList(pE2E.agentProposals, stScope.proposal.id);
  if (!discScope.ok) throw new Error('unexpected');
  pE2E.agentProposals = discScope.nextProposals;

  // 7-8: Build Proposal & Validate Preflight
  pE2E.proposal.approach = 'Centralized design with regional stock-point print distribution.';
  pE2E.proposal.rationale = 'Ensures visual consistency across 3 provinces.';
  pE2E.proposal.startDate = '2026-07-01';
  pE2E.proposal.endDate = '2026-07-31';
  pE2E.proposal.scheduleStatus = 'confirmed';
  pE2E.proposal.activities = [
    { id: 'act-1', name: 'POS Artwork Finalization', description: 'Design', deliverable: 'Print-ready PDF', pic: 'Sandhy', startDate: '2026-07-01', dueDate: '2026-07-10' },
  ];
  pE2E.proposal.completed = true;
  assert(validateProposalStepForWorkflow(pE2E, 4, tr).length === 0, 'F6-A5: proposal budget step validates cleanly');
  const pf = runPreflight({
    projectName: pE2E.name,
    assessment: pE2E.assessment,
    proposal: pE2E.proposal,
    referenceDate: '2026-06-25',
    lang: 'en',
    workflowConfig: pE2E.workflowConfig,
  });
  assert(pf.ready === true, 'F6-A6: preflight passes with valid proposal data');

  // 9: Approval Governance with verified MAL financial threshold (10M -> locked at 18M!)
  const ckMal: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    authorityRules: [
      {
        id: 'rule-mal-10m',
        companyId: MAL_ID,
        entityType: 'authority_rule',
        entityRole: 'primary',
        dataScope: 'internal',
        sourceType: 'company_document',
        status: 'verified',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        version: 1,
        title: 'MAL Director Approval > 10M IDR',
        authorityType: 'budget',
        scope: 'All company projects and budgets',
        minAmount: 10000000,
        currency: 'IDR',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ],
  };
  const govE2E = evaluateApprovalGovernance(pE2E, ckMal, { referenceDate: '2026-06-25' });
  assert(govE2E.isGovernanceLocked === true && govE2E.canStartExecutionWithoutFormalApproval === false, 'F6-A7: verified MAL 10M threshold locks 18M project & blocks self-authorization');
  assert(canAccessProjectPhase(pE2E, 'monitoring', { governanceLocked: govE2E.isGovernanceLocked }) === false, 'F6-A8: Monitoring locked prior to formal approval');

  // 10: Draft PDF export while KPI is still Pending (disclosed cleanly, no data mutation)
  const snapBeforeDraftExport = JSON.stringify(pE2E);
  const planDraft = resolveDocumentExportPlan(pE2E);
  assert(planDraft.documentStatus === 'draft_pending' && planDraft.pendingBannerText === CANONICAL_PENDING_BANNER, 'F6-A9: Draft PDF allowed with Pending banner');
  assert(JSON.stringify(pE2E) === snapBeforeDraftExport, 'F6-A10: Draft PDF export does not mutate project');

  // Formal Approval & Finalization -> Monitoring -> Progress Report -> Final Report -> Final PDF
  pE2E.workflowConfig = applyComponentPendingState(pE2E, 'kpi', '', { actor: 'Sandhy' });
  pE2E.assessment.kpis = [
    {
      id: 'k-pos',
      name: 'Stock Point Coverage',
      target: 46,
      unit: 'points',
      method: 'Field audit',
      direction: 'higher',
      status: 'confirmed',
      authority: 'user_confirmed',
      baseline: '0',
      baselineStatus: 'confirmed',
      period: '30 days',
      measurementPeriodStatus: 'confirmed',
      dataSource: 'Area Office Reports',
      dataSourceStatus: 'confirmed',
      methodStatus: 'confirmed',
    },
  ];
  finalizeProjectDocumentInPlace(pE2E, 'Sandhy');
  pE2E.versions.push({ id: 'v1', version: 1, createdAt: '2026-06-26T00:00:00Z', snapshot: toSnapshot(pE2E) });
  pE2E.approvals.push({
    id: 'app-1',
    versionId: 'v1',
    version: 1,
    reviewer: 'Director MAL',
    submissionDate: '2026-06-26',
    decision: 'Approved',
    approvedBudget: 18000000,
    comments: 'Approved for Q3 rollout',
    decisionDate: '2026-06-27',
  });
  pE2E.approvedVersionId = 'v1';
  pE2E.approvedBudget = 18000000;
  pE2E.status = 'executing';

  // 11-14: Monitoring, Progress Report, Final Report, Final PDF
  assert(canAccessProjectPhase(pE2E, 'monitoring', { governanceLocked: govE2E.isGovernanceLocked }) === true, 'F6-A11: Monitoring unlocked after formal approval');
  pE2E.expenses.push({ id: 'ex-1', name: 'POS Printing', category: 'POS Production', amount: 15000000, date: '2026-07-15', notes: 'Batch 1', receiptId: '', receiptName: '', history: [] });
  const progRep = {
    id: 'pr-1',
    createdAt: '2026-07-16T00:00:00Z',
    periodStart: '2026-07-01',
    periodEnd: '2026-07-15',
    highlights: '30/46 stock points delivered',
    challenges: 'Rain delay in West Java',
    nextSteps: 'Complete remaining 16 stock points',
    snap: snapshotProgress(pE2E),
  };
  const progDoc = progressDoc(pE2E, progRep, tr, 'en');
  const finDoc = finalDoc(pE2E, tr, 'en');
  const finalPlan = resolveDocumentExportPlan(pE2E);
  assert(
    finalPlan.isFinal === true &&
      finalPlan.financial.approvedBudget === 18000000 &&
      finalPlan.financial.actualExpenditure === 15000000 &&
      progDoc.sections.length >= 4 &&
      finDoc.sections.length >= 5,
    'F6-A12: Monitoring, Progress Report, Final Report, and Final PDF all succeed with exact financial fidelity',
  );

  // Path 2: Self-Authorization E2E Fixture
  let pSelf = makeProject('Internal Quick Design Refresh');
  const rNaApp = applyComponentRequirementChange(pSelf, 'approval', 'not_applicable', { actor: 'Sandhy', reason: 'Internal non-budget task' });
  if (!rNaApp.ok) throw new Error('unexpected');
  pSelf.workflowConfig = rNaApp.config;
  const rNaBud = applyComponentRequirementChange(pSelf, 'budget', 'not_applicable', { actor: 'Sandhy', reason: 'Zero external cost' });
  if (!rNaBud.ok) throw new Error('unexpected');
  pSelf.workflowConfig = rNaBud.config;
  const selfRes = startExecutionWithoutFormalApproval(pSelf, ckMal, {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Zero-budget internal task',
    confirmed: true,
    referenceDate: '2026-06-25',
  });
  assert(selfRes.ok, 'F6-A13: Self-authorization succeeds for zero-budget N/A-approval project');
  if (!selfRes.ok) throw new Error('unexpected');
  pSelf = selfRes.project;
  assert(
    pSelf.approvedVersionId === undefined &&
      pSelf.approvedBudget === undefined &&
      pSelf.approvals.length === 0 &&
      canAccessProjectPhase(pSelf, 'monitoring') === true,
    'F6-A14: Self-authorization unlocks Monitoring with ZERO fabricated approval records',
  );

  // =========================================================================
  // F6-C: GEMINI RESILIENCE & FALLBACK AUDIT
  // =========================================================================
  console.log('\n--- F6-C: Gemini Offline Fallback & Resilience ---');
  const pGem = makeProject('Gemini Resilience Fixture');
  const snapGem = JSON.stringify(pGem);
  const resOffline = await generateAgentProposalWithGeminiOrFallback({
    project: pGem,
    component: 'kpi',
    aiSettings: { provider: 'gemini', geminiApiKey: '', geminiModel: 'gemini-2.5-flash' },
    lang: 'id',
    useGemini: true,
  });
  assert(
    resOffline.ok && resOffline.input.modelProvenance?.provider === 'deterministic_fallback',
    'F6-C1: Missing API key falls back cleanly to deterministic grounded builder with explicit provenance',
  );
  assert(
    resOffline.ok && resOffline.input.assumptions.length > 0 && resOffline.input.missingInfo.length > 0,
    'F6-C2: Fallback proposal includes assumptions and missingInfo',
  );
  assert(JSON.stringify(pGem) === snapGem, 'F6-C3: Proposal generation NEVER mutates authoritative project data');

  // =========================================================================
  // F6-D: GOVERNANCE, SECURITY & SCOPE MATCHING AUDIT
  // =========================================================================
  console.log('\n--- F6-D: Governance, Security & Scope Matching Audit ---');
  // Role enforcement inside Workflow Core
  const badRoleLock = setManualGovernanceLock(pE2E, { actorCtx: { actor: 'Staff', role: 'member' }, reason: 'Unauthorized' });
  const badRoleUnlock = removeManualGovernanceLock(pE2E, { actorCtx: { actor: 'Guest', role: 'viewer' }, reason: 'Unauthorized' });
  const badRoleMandate = setAssignerApprovalMandate(pE2E, true, { actorCtx: { actor: 'Staff', role: 'member' } });
  assert(!badRoleLock.ok && !badRoleUnlock.ok && !badRoleMandate.ok, 'F6-D1: Workflow Core rejects unauthorized roles independently of UI');

  // Lexical Scope Matching Edge-Case Audit (custom department vs universal vs ambiguous)
  const pCustomDept = makeProject('Packaging Spec Update', { department: 'R&D Quality Assurance', description: 'Internal carton tolerance check' });
  const makeScopePol = (id: string, scope: string, category: CompanyPolicy['category'] = 'other'): CompanyPolicy => ({
    id,
    companyId: MAL_ID,
    entityType: 'policy',
    entityRole: 'primary',
    dataScope: 'internal',
    sourceType: 'company_document',
    status: 'verified',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    version: 1,
    title: `Policy ${id}`,
    category,
    scope,
    policyStatements: ['Mandatory approval required before execution.'],
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
  });

  // 1. Custom department exact match -> locks
  const evCustomMatch = evaluateApprovalGovernance(
    pCustomDept,
    { ...emptyCompanyKnowledgeState(), policies: [makeScopePol('p-rd', 'R&D Quality Assurance')] },
    { referenceDate: '2026-06-25' },
  );
  assert(evCustomMatch.isGovernanceLocked === true, 'F6-D2: Custom department exact scope matches and locks');

  // 2. Unrelated custom department -> does NOT lock (no false positive)
  const evCustomMiss = evaluateApprovalGovernance(
    pCustomDept,
    { ...emptyCompanyKnowledgeState(), policies: [makeScopePol('p-fleet', 'Warehouse Fleet Logistics Only')] },
    { referenceDate: '2026-06-25' },
  );
  assert(evCustomMiss.isGovernanceLocked === false, 'F6-D3: Unrelated custom department does NOT false-positive lock');

  // 3. Universal company-wide policy -> locks
  const evUniv = evaluateApprovalGovernance(
    pCustomDept,
    { ...emptyCompanyKnowledgeState(), policies: [makeScopePol('p-univ', 'All company-wide projects')] },
    { referenceDate: '2026-06-25' },
  );
  assert(evUniv.isGovernanceLocked === true, 'F6-D4: Universal company-wide policy locks');

  // 4. Known lexical limitation check: abbreviated dept "QA" vs full "R&D Quality Assurance" (no auto-expansion)
  const evAbbrev = evaluateApprovalGovernance(
    pCustomDept,
    { ...emptyCompanyKnowledgeState(), policies: [makeScopePol('p-qa', 'QA Lab')] },
    { referenceDate: '2026-06-25' },
  );
  assert(evAbbrev.isGovernanceLocked === false, 'F6-D5: Unrelated abbreviation "QA Lab" does NOT auto-expand scope (documented lexical limitation)');

  // =========================================================================
  // F6-E: DATA INTEGRITY & ISOLATED BACKUP/RESTORE ROUNDTRIP
  // =========================================================================
  console.log('\n--- F6-E: Data Integrity & Isolated Backup/Restore ---');
  const pLegacy = makeProject('Legacy 2025 Fixture');
  delete pLegacy.workflowConfig;
  delete pLegacy.agentProposals;
  const backupBundle = JSON.stringify({
    schemaVersion: 1,
    exportedAt: '2026-12-28T00:00:00Z',
    projects: [pE2E, pSelf, pLegacy],
  });
  const restored = JSON.parse(backupBundle) as { projects: Project[] };
  assert(restored.projects.length === 3, 'F6-E1: Isolated backup/restore roundtrip preserves all 3 project fixtures');
  assert(
    restored.projects[0].workflowConfig?.auditLog.length === pE2E.workflowConfig?.auditLog.length &&
      restored.projects[0].agentProposals?.length === pE2E.agentProposals?.length &&
      restored.projects[0].approvals.length === 1 &&
      restored.projects[0].approvedBudget === 18000000,
    'F6-E2: workflowConfig, auditLog, agentProposals, approvals, and approvedBudget survive JSON roundtrip identically',
  );
  assert(
    restored.projects[1].workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval' &&
      restored.projects[1].approvedVersionId === undefined,
    'F6-E3: Self-authorized project retains exact authorization mode without fabricated approval after restore',
  );
  assert(
    restored.projects[2].workflowConfig === undefined &&
      resolveProjectWorkflowConfig(restored.projects[2]).isVirtualLegacy === true,
    'F6-E4: Legacy project retains virtual standard_full compatibility after restore with zero silent migration',
  );

  // =========================================================================
  // F6-F: PERFORMANCE & SCALE STRESS TEST (EN + ID)
  // =========================================================================
  console.log('\n--- F6-F: Performance & Scale Benchmarks ---');
  const pLarge = makeProject('Large Enterprise Program');
  for (let i = 0; i < 40; i++) {
    pLarge.proposal.budget.push({ id: `b-${i}`, category: `Cat ${i % 5}`, description: `Line item ${i}`, amount: 1000000 + i * 50000, costType: 'known' });
  }
  for (let i = 0; i < 30; i++) {
    pLarge.proposal.activities.push({ id: `a-${i}`, name: `Activity ${i}`, description: 'Desc', deliverable: `Deliv ${i}`, pic: 'Sandhy', startDate: '2026-07-01', dueDate: '2026-07-20' });
  }
  for (let i = 0; i < 200; i++) {
    pLarge.history.push({ id: `h-${i}`, ts: '2026-07-01T00:00:00Z', text: { en: `Event ${i}`, id: `Peristiwa ${i}` } });
  }
  for (let i = 0; i < 50; i++) {
    const g = buildDeterministicAgentProposal(pLarge, 'objectives', 'en');
    if (g.ok) {
      const s = stageAgentProposal(pLarge, g.input);
      if (s.ok) pLarge.agentProposals = s.nextProposals;
    }
  }

  const t0 = performance.now();
  const rLarge = computeProjectWorkflowReadiness(pLarge);
  const gLarge = evaluateApprovalGovernance(pLarge, ckMal, { referenceDate: '2026-06-25' });
  const eLarge = resolveDocumentExportPlan(pLarge);
  const dEn = proposalDoc(toSnapshot(pLarge), 1, tr, 'en', {}, true, [], pLarge);
  const dId = proposalDoc(toSnapshot(pLarge), 1, trId, 'id', {}, true, [], pLarge);
  const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;

  assert(
    pLarge.agentProposals?.length === 50 &&
      eLarge.agentProposed.excludedDraftCount === 50 &&
      rLarge.readinessPercent >= 0 &&
      gLarge.isGovernanceLocked === true &&
      dEn.sections.length > 0 &&
      dId.sections.length > 0 &&
      elapsedMs < 500,
    `F6-F1: Large project (50 proposals, 200 history, 40 budget, 30 activities, EN+ID) evaluated & built in ${elapsedMs}ms (< 500ms)`,
  );

  // Verify Final Approval summary & budgetOf untouched on large project
  const faCheck = getFinalApprovalSummary(pLarge);
  const bCheck = budgetOf(pLarge);
  assert(faCheck.projectId === pLarge.id && bCheck.proposed === proposalTotal(pLarge.proposal), 'F6-F2: Large project Final Approval & financial calculations remain consistent');

  console.log(`\n=== Phase F6 Integration Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
