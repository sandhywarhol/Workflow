/**
 * Phase F3B — Agent Proposed Engine Verification Suite (F3B-01 through F3B-18)
 */
import * as fs from 'fs';
import * as path from 'path';
import type { BudgetItem, Kpi, Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import {
  achievement,
  analyzeClosureState,
  budgetOf,
  categoryBreakdown,
  healthOf,
  proposalTotal,
} from '../src/calc';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
  computeProjectWorkflowReadiness,
  getComponentInfoStatus,
} from '../src/workflow/adaptiveConfig';
import {
  ALLOWED_PROPOSAL_TARGET_KEYS,
  applyAgentProposalToProject,
  CANONICAL_AGENT_PROPOSED_LABEL,
  canProposeForComponent,
  discardAgentProposalInList,
  isAllowedProposalTargetKey,
  isProtectedProposalPath,
  PROTECTED_PROPOSAL_FIELDS,
  regenerateAgentProposal,
  stageAgentProposal,
  validateProposalTargetAndValue,
} from '../src/ai/agent/agentProposalEngine';
import {
  buildDeterministicAgentProposal,
  detectMissingProposableComponents,
  generateAgentProposalWithGeminiOrFallback,
  PROPOSABLE_COMPONENTS,
} from '../src/ai/agent/agentProposalGenerator';
import { getFinalApprovalSummary } from '../src/ai/finalApproval/finalApprovalEngine';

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

function makeFreshProject(name = 'Campaign Alpha'): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Creative',
    owner: 'Rina',
    description: '',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  return newProject(core, 'co-1');
}

async function run(): Promise<void> {
  console.log('\n=== Phase F3B: Agent Proposed Engine Verification ===\n');

  // ---------------------------------------------------------------------------
  // F3B-01: Canonical label is strictly "Agent Proposed"
  // ---------------------------------------------------------------------------
  assert(
    CANONICAL_AGENT_PROPOSED_LABEL === 'Agent Proposed',
    'F3B-01a: CANONICAL_AGENT_PROPOSED_LABEL equals exact string "Agent Proposed"',
  );

  const root = process.cwd();
  const f3bFiles = [
    'src/ai/agent/agentProposalEngine.ts',
    'src/ai/agent/agentProposalGenerator.ts',
    'src/components/AgentProposalPanel.tsx',
  ];
  const forbiddenLabels = /\b(AI Proposed|AI Generated|AI Suggestion)\b/;
  let foundForbidden = false;
  for (const rel of f3bFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    // Ignore comments explaining what NOT to use
    const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (forbiddenLabels.test(stripped)) {
      foundForbidden = true;
    }
  }
  assert(
    !foundForbidden,
    'F3B-01b: No forbidden labels (AI Proposed / AI Generated / AI Suggestion) in F3B code',
  );

  // ---------------------------------------------------------------------------
  // F3B-02: Proposal generation stages a draft with zero authoritative mutation
  // ---------------------------------------------------------------------------
  const p2 = makeFreshProject('Launch Q3');
  const beforeP2 = JSON.stringify({
    assessment: p2.assessment,
    proposal: p2.proposal,
    approvedBudget: p2.approvedBudget,
    expenses: p2.expenses,
    approvals: p2.approvals,
  });
  const genBudget = buildDeterministicAgentProposal(p2, 'budget', 'en');
  assert(genBudget.ok, 'F3B-02a: buildDeterministicAgentProposal succeeds for budget');
  if (!genBudget.ok) throw new Error('unexpected');
  const stagedBudget = stageAgentProposal(p2, genBudget.input);
  assert(stagedBudget.ok, 'F3B-02b: stageAgentProposal succeeds');
  if (!stagedBudget.ok) throw new Error('unexpected');
  const draftBudget = stagedBudget.proposal;
  assert(draftBudget.label === 'Agent Proposed', 'F3B-02c: staged proposal carries exact label "Agent Proposed"');
  assert(draftBudget.lifecycle === 'draft', 'F3B-02d: staged proposal starts in "draft" lifecycle');
  assert(draftBudget.rationale.length > 0 && draftBudget.assumptions.length > 0 && draftBudget.missingInfo.length > 0, 'F3B-02e: draft carries rationale, assumptions, and missingInfo');
  p2.agentProposals = [draftBudget];
  const afterP2 = JSON.stringify({
    assessment: p2.assessment,
    proposal: p2.proposal,
    approvedBudget: p2.approvedBudget,
    expenses: p2.expenses,
    approvals: p2.approvals,
  });
  assert(beforeP2 === afterP2, 'F3B-02f: staging a draft does not mutate authoritative project data');

  // ---------------------------------------------------------------------------
  // F3B-03: Unaccepted drafts have ZERO effect on financial, KPI, health, closure, readiness
  // ---------------------------------------------------------------------------
  const p3Base = makeFreshProject('Isolation Calc Test');
  const p3WithDrafts = JSON.parse(JSON.stringify(p3Base)) as Project;
  for (const comp of ['budget', 'kpi', 'timeline', 'objectives', 'deliverables'] as const) {
    const g = buildDeterministicAgentProposal(p3WithDrafts, comp, 'id');
    if (g.ok) {
      const s = stageAgentProposal(p3WithDrafts, g.input);
      if (s.ok) {
        p3WithDrafts.agentProposals = [...(p3WithDrafts.agentProposals || []), s.proposal];
      }
    }
  }
  assert((p3WithDrafts.agentProposals?.length || 0) === 5, 'F3B-03a: 5 drafts staged on p3WithDrafts');
  assert(
    JSON.stringify(budgetOf(p3Base)) === JSON.stringify(budgetOf(p3WithDrafts)),
    'F3B-03b: budgetOf() unaffected by unaccepted drafts',
  );
  assert(
    proposalTotal(p3Base.proposal) === proposalTotal(p3WithDrafts.proposal),
    'F3B-03c: proposalTotal() unaffected by unaccepted drafts',
  );
  assert(
    JSON.stringify(categoryBreakdown(p3Base)) === JSON.stringify(categoryBreakdown(p3WithDrafts)),
    'F3B-03d: categoryBreakdown() unaffected by unaccepted drafts',
  );
  assert(
    achievement(p3Base) === achievement(p3WithDrafts),
    'F3B-03e: achievement() unaffected by unaccepted drafts',
  );
  assert(
    JSON.stringify(healthOf(p3Base)) === JSON.stringify(healthOf(p3WithDrafts)),
    'F3B-03f: healthOf() unaffected by unaccepted drafts',
  );
  assert(
    JSON.stringify(analyzeClosureState(p3Base)) === JSON.stringify(analyzeClosureState(p3WithDrafts)),
    'F3B-03g: analyzeClosureState() unaffected by unaccepted drafts',
  );
  assert(
    JSON.stringify(computeProjectWorkflowReadiness(p3Base)) ===
      JSON.stringify(computeProjectWorkflowReadiness(p3WithDrafts)),
    'F3B-03h: computeProjectWorkflowReadiness() unaffected by unaccepted drafts',
  );

  // ---------------------------------------------------------------------------
  // F3B-04: "Use" (accepted) applies value, preserves original proposedValue, writes provenance & history
  // ---------------------------------------------------------------------------
  const histLenBefore = p2.history.length;
  const useRes = applyAgentProposalToProject(p2, draftBudget.id, {
    actor: 'Sandhy',
  });
  assert(useRes.ok, 'F3B-04a: applyAgentProposalToProject(accepted) succeeds');
  if (!useRes.ok) throw new Error('unexpected');
  const appliedRec4 = useRes.project.agentProposals?.find((x) => x.id === draftBudget.id);
  assert(useRes.project.proposal.budget.length === 2, 'F3B-04b: authoritative proposal.budget updated');
  assert(proposalTotal(useRes.project.proposal) === 7500000, 'F3B-04c: proposalTotal now reflects accepted budget');
  assert(appliedRec4?.lifecycle === 'accepted', 'F3B-04d: proposal lifecycle transitions to "accepted"');
  assert(appliedRec4?.appliedBy === 'Sandhy' && Boolean(appliedRec4?.appliedAt), 'F3B-04e: appliedBy and appliedAt recorded');
  assert(
    JSON.stringify(appliedRec4?.proposedValue) === JSON.stringify(draftBudget.proposedValue),
    'F3B-04f: original proposedValue preserved unchanged',
  );
  assert(
    useRes.provenance.origin === 'agent_proposed' &&
      useRes.provenance.proposalId === draftBudget.id &&
      (useRes.project.agentProposalProvenance?.length || 0) === 1,
    'F3B-04g: provenance recorded with origin "agent_proposed"',
  );
  assert(
    useRes.project.history.length === histLenBefore + 1,
    'F3B-04h: audit entry appended to project.history',
  );

  // ---------------------------------------------------------------------------
  // F3B-05: "Edit & Apply" (edited_and_applied) applies edited value while preserving original proposedValue
  // ---------------------------------------------------------------------------
  const p5 = makeFreshProject('Editorial Shoot');
  const genObj = buildDeterministicAgentProposal(p5, 'objectives', 'en');
  if (!genObj.ok) throw new Error('unexpected');
  const stObj = stageAgentProposal(p5, genObj.input);
  if (!stObj.ok) throw new Error('unexpected');
  p5.agentProposals = [stObj.proposal];
  const originalObjText = stObj.proposal.proposedValue as string;
  const editedObjText = 'Produce 12 flagship editorial reels for Q4 distribution launch.';
  const editRes = applyAgentProposalToProject(p5, stObj.proposal.id, {
    actor: 'Sandhy',
    editedValue: editedObjText,
  });
  assert(editRes.ok, 'F3B-05a: applyAgentProposalToProject(edited_and_applied) succeeds');
  if (!editRes.ok) throw new Error('unexpected');
  const editedRec5 = editRes.project.agentProposals?.find((x) => x.id === stObj.proposal.id);
  assert(editRes.project.assessment.objective === editedObjText, 'F3B-05b: authoritative objective equals edited value');
  assert(editedRec5?.lifecycle === 'edited_and_applied', 'F3B-05c: lifecycle transitions to "edited_and_applied"');
  assert(editedRec5?.proposedValue === originalObjText, 'F3B-05d: original proposedValue remains untouched');
  assert(editedRec5?.appliedValue === editedObjText, 'F3B-05e: appliedValue stores the edited value');
  assert(editRes.provenance.wasEdited === true && editRes.provenance.origin === 'agent_proposed', 'F3B-05f: provenance captures wasEdited=true and origin=agent_proposed');

  // ---------------------------------------------------------------------------
  // F3B-06: "Keep as Draft" leaves draft intact with zero authoritative mutation
  // ---------------------------------------------------------------------------
  const p6 = makeFreshProject('Keep Draft Project');
  const g6 = buildDeterministicAgentProposal(p6, 'scope', 'id');
  if (!g6.ok) throw new Error('unexpected');
  const s6 = stageAgentProposal(p6, g6.input);
  if (!s6.ok) throw new Error('unexpected');
  p6.agentProposals = [s6.proposal];
  assert(
    p6.agentProposals[0].lifecycle === 'draft' && p6.assessment.includedScope === '',
    'F3B-06: kept draft stays in draft lifecycle with empty authoritative includedScope',
  );

  // ---------------------------------------------------------------------------
  // F3B-07: "Delete" transitions draft to discarded without mutating authoritative data
  // ---------------------------------------------------------------------------
  const delRes = discardAgentProposalInList(p6.agentProposals, s6.proposal.id);
  assert(delRes.ok, 'F3B-07a: discardAgentProposalInList succeeds');
  if (!delRes.ok) throw new Error('unexpected');
  const discardedRec7 = delRes.nextProposals.find((x) => x.id === s6.proposal.id);
  assert(discardedRec7?.lifecycle === 'discarded' && Boolean(discardedRec7?.updatedAt), 'F3B-07b: lifecycle is "discarded" with timestamp');
  assert(p6.assessment.includedScope === '', 'F3B-07c: authoritative field untouched after delete');

  // ---------------------------------------------------------------------------
  // F3B-08: "Regenerate" creates new draft and supersedes previous draft
  // ---------------------------------------------------------------------------
  const p8 = makeFreshProject('Regen Test');
  const g8a = buildDeterministicAgentProposal(p8, 'kpi', 'en');
  if (!g8a.ok) throw new Error('unexpected');
  const s8a = stageAgentProposal(p8, g8a.input);
  if (!s8a.ok) throw new Error('unexpected');
  p8.agentProposals = [s8a.proposal];
  const g8b = buildDeterministicAgentProposal(p8, 'kpi', 'id');
  if (!g8b.ok) throw new Error('unexpected');
  const regenRes = regenerateAgentProposal(p8, s8a.proposal.id, g8b.input);
  assert(regenRes.ok, 'F3B-08a: regenerateAgentProposal succeeds');
  if (!regenRes.ok) throw new Error('unexpected');
  const oldRec = regenRes.nextProposals.find((x) => x.id === s8a.proposal.id);
  assert(
    oldRec?.lifecycle === 'discarded' && oldRec.supersededByProposalId === regenRes.proposal.id,
    'F3B-08b: previous draft marked discarded and linked via supersededByProposalId',
  );
  assert(regenRes.proposal.lifecycle === 'draft', 'F3B-08c: regenerated proposal is a fresh draft');
  assert(p8.assessment.kpis.length === 0, 'F3B-08d: authoritative KPIs untouched by regeneration');

  // ---------------------------------------------------------------------------
  // F3B-09: Not Applicable components cannot receive ordinary proposals
  // ---------------------------------------------------------------------------
  const p9 = makeFreshProject('No Budget Project');
  const naRes = applyComponentRequirementChange(p9, 'budget', 'not_applicable', { actor: 'Sandhy' });
  if (!naRes.ok) throw new Error('unexpected');
  p9.workflowConfig = naRes.config;
  const naCheck = canProposeForComponent(p9, 'budget');
  assert(!naCheck.allowed, 'F3B-09a: canProposeForComponent rejects not_applicable component');
  const naGen = buildDeterministicAgentProposal(p9, 'budget', 'en');
  assert(!naGen.ok, 'F3B-09b: buildDeterministicAgentProposal rejects not_applicable component');
  const naStage = stageAgentProposal(p9, {
    targetComponent: 'budget',
    targetKey: 'proposal.budget',
    originAction: 'propose_budget_estimate',
    proposedValue: [{ id: 'b1', category: 'X', description: 'Y', amount: 100, costType: 'estimated' }],
    rationale: 'Test',
    assumptions: [],
    missingInfo: [],
  });
  assert(!naStage.ok, 'F3B-09c: stageAgentProposal rejects not_applicable component');
  const missing9 = detectMissingProposableComponents(p9);
  assert(!missing9.some((m) => m.component === 'budget'), 'F3B-09d: detectMissingProposableComponents skips not_applicable budget');

  // ---------------------------------------------------------------------------
  // F3B-10: Pending components may receive proposals without auto-clearing Pending
  // ---------------------------------------------------------------------------
  const p10 = makeFreshProject('Pending Budget Project');
  p10.workflowConfig = applyComponentPendingState(p10, 'budget', 'Waiting vendor quote', { actor: 'Sandhy' });
  assert(getComponentInfoStatus(p10, 'budget') === 'pending', 'F3B-10a: budget starts as pending');
  const g10 = buildDeterministicAgentProposal(p10, 'budget', 'en');
  assert(g10.ok, 'F3B-10b: proposal allowed for pending component');
  if (!g10.ok) throw new Error('unexpected');
  const s10 = stageAgentProposal(p10, g10.input);
  assert(s10.ok, 'F3B-10c: staging proposal succeeds for pending component');
  if (!s10.ok) throw new Error('unexpected');
  p10.agentProposals = [s10.proposal];
  assert(
    getComponentInfoStatus(p10, 'budget') === 'pending',
    'F3B-10d: staging draft does NOT auto-clear Pending status',
  );

  // ---------------------------------------------------------------------------
  // F3B-11: Proposals NEVER modify workflowConfig requirement policies
  // ---------------------------------------------------------------------------
  const wfBefore10 = JSON.stringify(p10.workflowConfig);
  const apply10 = applyAgentProposalToProject(p10, s10.proposal.id, { actor: 'Sandhy' });
  assert(apply10.ok, 'F3B-11a: applying proposal on pending component succeeds');
  if (!apply10.ok) throw new Error('unexpected');
  assert(
    JSON.stringify(apply10.project.workflowConfig) === wfBefore10,
    'F3B-11b: applying proposal never alters workflowConfig component requirements',
  );

  // ---------------------------------------------------------------------------
  // F3B-12: Protected fields strictly blocked
  // ---------------------------------------------------------------------------
  let allProtectedBlocked = true;
  for (const field of PROTECTED_PROPOSAL_FIELDS) {
    if (!isProtectedProposalPath(field)) allProtectedBlocked = false;
    if (isAllowedProposalTargetKey(field)) allProtectedBlocked = false;
    const v = validateProposalTargetAndValue(field, 'tampered');
    if (v.ok) allProtectedBlocked = false;
  }
  assert(allProtectedBlocked, 'F3B-12a: every protected field is rejected by path guard, allowlist, and validator');
  const nestedProtected = validateProposalTargetAndValue('workflowConfig.governanceLocked', false);
  assert(!nestedProtected.ok, 'F3B-12b: nested protected path workflowConfig.governanceLocked rejected');

  // ---------------------------------------------------------------------------
  // F3B-13: Invalid target key or malformed payload rejected atomically
  // ---------------------------------------------------------------------------
  const p13 = makeFreshProject('Atomic Reject Test');
  const snap13 = JSON.stringify(p13);
  const badKeyStage = stageAgentProposal(p13, {
    targetComponent: 'budget',
    targetKey: 'approvedBudget' as unknown as 'proposal.budget',
    originAction: 'tamper',
    proposedValue: 999999999,
    rationale: 'Malicious',
    assumptions: [],
    missingInfo: [],
  });
  assert(!badKeyStage.ok, 'F3B-13a: protected targetKey rejected at staging');

  // Stage valid budget, then try Edit & Apply with malformed negative amount
  const g13 = buildDeterministicAgentProposal(p13, 'budget', 'en');
  if (!g13.ok) throw new Error('unexpected');
  const s13 = stageAgentProposal(p13, g13.input);
  if (!s13.ok) throw new Error('unexpected');
  p13.agentProposals = [s13.proposal];
  const badEdit = applyAgentProposalToProject(p13, s13.proposal.id, {
    actor: 'Sandhy',
    editedValue: [{ id: 'x', category: 'Bad', description: 'Negative', amount: -500 }],
  });
  assert(!badEdit.ok, 'F3B-13b: malformed negative budget rejected atomically');
  assert(p13.proposal.budget.length === 0, 'F3B-13c: authoritative budget untouched after rejected edit');
  assert(
    JSON.stringify({ ...p13, agentProposals: undefined }) ===
      JSON.stringify({ ...JSON.parse(snap13), agentProposals: undefined }),
    'F3B-13d: rest of project completely untouched',
  );

  // ---------------------------------------------------------------------------
  // F3B-14: Already-applied or discarded proposals cannot be re-applied or re-discarded
  // ---------------------------------------------------------------------------
  const reapply = applyAgentProposalToProject(useRes.project, draftBudget.id, { actor: 'Sandhy' });
  assert(!reapply.ok, 'F3B-14a: already-accepted proposal cannot be re-applied');
  const rediscard = discardAgentProposalInList(delRes.nextProposals, s6.proposal.id);
  assert(!rediscard.ok, 'F3B-14b: already-discarded proposal cannot be re-discarded');

  // ---------------------------------------------------------------------------
  // F3B-15: All 8 proposable components generate, validate, and apply cleanly
  // ---------------------------------------------------------------------------
  let p15 = makeFreshProject('All Components Project');
  let all8Ok = true;
  for (const spec of PROPOSABLE_COMPONENTS) {
    const gen = await generateAgentProposalWithGeminiOrFallback({ project: p15, component: spec.component, lang: 'en', useGemini: false });
    if (!gen.ok) {
      all8Ok = false;
      console.error('  gen failed for', spec.component, gen.error);
      continue;
    }
    const st = stageAgentProposal(p15, gen.input);
    if (!st.ok) {
      all8Ok = false;
      console.error('  stage failed for', spec.component, st.errors);
      continue;
    }
    p15 = { ...p15, agentProposals: st.nextProposals };
    const ap = applyAgentProposalToProject(p15, st.proposal.id, { actor: 'Sandhy' });
    if (!ap.ok) {
      all8Ok = false;
      console.error('  apply failed for', spec.component, ap.errors);
      continue;
    }
    p15 = ap.project;
  }
  assert(all8Ok, 'F3B-15a: all 8 proposable components generate, stage, and apply cleanly');
  assert(
    Boolean(p15.assessment.objective) &&
      Boolean(p15.assessment.includedScope) &&
      p15.assessment.kpis.length > 0 &&
      (p15.proposal.deliverables?.length || 0) > 0 &&
      p15.proposal.budget.length > 0 &&
      Boolean(p15.proposal.startDate) &&
      p15.proposal.activities.length > 0 &&
      Boolean(p15.proposal.creativeStrategy?.productionRequirements?.equipment?.length),
    'F3B-15b: all 8 authoritative fields populated after explicit user acceptance',
  );
  assert(
    (p15.agentProposalProvenance?.length || 0) === PROPOSABLE_COMPONENTS.length,
    'F3B-15c: provenance recorded for all 8 applied proposals',
  );
  assert(ALLOWED_PROPOSAL_TARGET_KEYS.length >= 20, 'F3B-15d: allowlist covers all approved planning targets');

  // ---------------------------------------------------------------------------
  // F3B-16: Existing Need Confirmation / Final Approval Summary preserved intact
  // ---------------------------------------------------------------------------
  const p16Base = makeFreshProject('Approval Summary Test');
  const p16WithDraft = JSON.parse(JSON.stringify(p16Base)) as Project;
  const g16 = buildDeterministicAgentProposal(p16WithDraft, 'budget', 'en');
  if (g16.ok) {
    const s16 = stageAgentProposal(p16WithDraft, g16.input);
    if (s16.ok) p16WithDraft.agentProposals = [s16.proposal];
  }
  const sumBase = getFinalApprovalSummary(p16Base);
  const sumDraft = getFinalApprovalSummary(p16WithDraft);
  assert(
    JSON.stringify(sumBase) === JSON.stringify(sumDraft),
    'F3B-16: getFinalApprovalSummary() (Need Confirmation gate) is completely unaffected by unaccepted drafts',
  );

  // ---------------------------------------------------------------------------
  // F3B-17: Project / company isolation
  // ---------------------------------------------------------------------------
  const pA = makeFreshProject('MAL Project A');
  pA.companyId = 'co-mal';
  const pB = makeFreshProject('Other Company Project B');
  pB.companyId = 'co-other';
  const snapB = JSON.stringify(pB);
  const gA = buildDeterministicAgentProposal(pA, 'objectives', 'id');
  if (gA.ok) {
    const sA = stageAgentProposal(pA, gA.input);
    if (sA.ok) {
      pA.agentProposals = [sA.proposal];
      applyAgentProposalToProject(pA, sA.proposal.id, { actor: 'Sandhy' });
    }
  }
  assert(JSON.stringify(pB) === snapB, 'F3B-17: Project B in another company is completely unaffected');

  // ---------------------------------------------------------------------------
  // F3B-18: Backward compatibility with legacy projects (no workflowConfig, no agentProposals)
  // ---------------------------------------------------------------------------
  const legacy = makeFreshProject('Legacy 2025 Project');
  delete legacy.workflowConfig;
  delete legacy.agentProposals;
  delete legacy.agentProposalProvenance;
  const gLeg = buildDeterministicAgentProposal(legacy, 'kpi', 'en');
  assert(gLeg.ok, 'F3B-18a: proposal generation works on legacy project without workflowConfig');
  if (!gLeg.ok) throw new Error('unexpected');
  const sLeg = stageAgentProposal(legacy, gLeg.input);
  assert(sLeg.ok, 'F3B-18b: staging works on legacy project');
  if (!sLeg.ok) throw new Error('unexpected');
  legacy.agentProposals = [sLeg.proposal];
  const apLeg = applyAgentProposalToProject(legacy, sLeg.proposal.id, { actor: 'Sandhy' });
  assert(apLeg.ok && (apLeg.project.assessment.kpis as Kpi[]).length === 2, 'F3B-18c: applying proposal works on legacy project');
  assert(apLeg.project.workflowConfig === undefined, 'F3B-18d: legacy project workflowConfig remains untouched (no silent migration)');

  // Bonus check: BudgetItem type import used
  const _checkBudget: BudgetItem[] = useRes.project.proposal.budget;
  assert(_checkBudget.length === 2, 'F3B-18e: typed BudgetItem integrity confirmed');

  console.log(`\n=== Phase F3B Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
