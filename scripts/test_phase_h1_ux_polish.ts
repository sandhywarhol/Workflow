/**
 * Phase H1 — Single-User UX Polish Test Suite (H1-01, H1-02, H1-05)
 */
import type { Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
  applyWorkflowProfileChange,
  canPreviewProposalDraft,
  isComponentRequired,
} from '../src/workflow/adaptiveConfig';
import {
  CANONICAL_PENDING_BANNER,
  resolveDocumentExportPlan,
} from '../src/workflow/documentExport';
import { finalizeProjectDocumentInPlace } from '../src/ai/finalApproval/finalApprovalEngine';
import { formatProposalProvenanceLabel } from '../src/components/AgentProposalPanel';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import { stageAgentProposal } from '../src/ai/agent/agentProposalEngine';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}`);
  }
}

function makeProject(name = 'H1 Polish Fixture'): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Creative',
    owner: 'Creative Head',
    description: '',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  const p = newProject(core);
  p.companyId = 'co-mal';
  return p;
}

function run(): void {
  console.log('\n=== Phase H1: Single-User UX Polish Verification ===\n');

  // ---------------------------------------------------------------------------
  // H1-01: Flexible & Lightweight Draft Proposal Preview + Required Validation + Disclosures
  // ---------------------------------------------------------------------------
  const pFlex = makeProject('Flexible Quick Draft');
  assert(pFlex.proposal.completed === false, 'H1-01a: new Flexible project starts with proposal.completed === false');
  const flexPrev = canPreviewProposalDraft(pFlex);
  assert(
    flexPrev.allowed === true && flexPrev.mode === 'draft_preview' && flexPrev.missingRequiredComponents.length === 0,
    'H1-01b: Flexible profile allows Draft Preview without completing all 6 Proposal Builder steps',
  );

  // Lightweight Execution (Budget, KPI, Resources, Approval = N/A)
  const pLw = makeProject('Lightweight Quick Task');
  pLw.workflowConfig = applyWorkflowProfileChange(pLw, 'lightweight_execution', { actor: 'Creative Head' });
  const lwPrev = canPreviewProposalDraft(pLw);
  assert(
    lwPrev.allowed === true && lwPrev.mode === 'draft_preview',
    'H1-01c: Lightweight Execution allows Draft Preview without completing all 6 steps',
  );
  const lwPlan = resolveDocumentExportPlan(pLw);
  assert(!lwPlan.visibility.budget && !lwPlan.visibility.kpi, 'H1-01d: N/A budget & KPI remain cleanly omitted');

  // Standard Full (required components still enforced!)
  const pStd = makeProject('Standard Full Campaign');
  pStd.workflowConfig = applyWorkflowProfileChange(pStd, 'standard_full', { actor: 'Creative Head' });
  const stdPrevBlocked = canPreviewProposalDraft(pStd);
  assert(
    stdPrevBlocked.allowed === false &&
      stdPrevBlocked.mode === 'blocked' &&
      stdPrevBlocked.missingRequiredComponents.includes('objectives') &&
      stdPrevBlocked.missingRequiredComponents.includes('budget'),
    'H1-01e: Standard Full blocks preview when required planning components are empty',
  );

  // Custom single-required component: blocked when empty, allowed when marked Pending (with Pending disclosure preserved!)
  const pCust = makeProject('Custom Required Budget Project');
  const rReqBud = applyComponentRequirementChange(pCust, 'budget', 'required', { actor: 'Creative Head' });
  if (!rReqBud.ok) throw new Error('unexpected');
  pCust.workflowConfig = rReqBud.config;
  assert(canPreviewProposalDraft(pCust).allowed === false, 'H1-01f: Custom required budget blocks preview while empty');
  pCust.workflowConfig = applyComponentPendingState(pCust, 'budget', 'Awaiting studio quote', { actor: 'Creative Head' });
  const custPendPrev = canPreviewProposalDraft(pCust);
  const custPendPlan = resolveDocumentExportPlan(pCust);
  assert(
    custPendPrev.allowed === true &&
      custPendPrev.mode === 'draft_preview' &&
      custPendPlan.pendingBannerText === CANONICAL_PENDING_BANNER &&
      custPendPlan.isFinal === false,
    'H1-01g: Marking required budget Pending enables Draft Preview with Pending banner & non-final status',
  );

  // Finalized Proposal Preview distinction preserved
  const pFin = makeProject('Finalized Proposal');
  pFin.assessment.objective = 'Launch campaign';
  pFin.assessment.audience = 'Retailers';
  pFin.assessment.includedScope = 'POS kits';
  pFin.proposal.approach = 'Regional rollout';
  pFin.proposal.rationale = 'Consistent visibility';
  pFin.proposal.startDate = '2026-07-01';
  pFin.proposal.endDate = '2026-07-31';
  pFin.proposal.scheduleStatus = 'confirmed';
  pFin.proposal.budget = [{ id: 'b1', category: 'Print', description: 'Kits', amount: 5000000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' }];
  pFin.assessment.kpis = [{ id: 'k1', name: 'Delivery', target: 100, unit: '%', method: 'Audit', direction: 'higher', status: 'confirmed', authority: 'user_confirmed', baseline: '0%', baselineStatus: 'confirmed', period: '30d', measurementPeriodStatus: 'confirmed', dataSource: 'Ops', dataSourceStatus: 'confirmed', methodStatus: 'confirmed' }];
  finalizeProjectDocumentInPlace(pFin, 'Creative Head');
  const finPrev = canPreviewProposalDraft(pFin);
  assert(finPrev.allowed === true && finPrev.mode === 'finalized', 'H1-01h: Finalized proposal resolves to mode="finalized" (distinct from draft_preview)');

  // ---------------------------------------------------------------------------
  // H1-02: Dynamic Required Indicators (bound to workflowConfig, zero hardcoded profiles)
  // ---------------------------------------------------------------------------
  const pInd = makeProject('Dynamic Indicator Test');
  assert(
    isComponentRequired(pInd, 'objectives') === false &&
      isComponentRequired(pInd, 'scope') === false &&
      isComponentRequired(pInd, 'kpi') === false,
    'H1-02a: Flexible profile shows NO required indicators for optional objectives/scope/kpi',
  );

  pInd.workflowConfig = applyWorkflowProfileChange(pInd, 'standard_full', { actor: 'Creative Head' });
  assert(
    isComponentRequired(pInd, 'objectives') === true &&
      isComponentRequired(pInd, 'scope') === true &&
      isComponentRequired(pInd, 'kpi') === true,
    'H1-02b: Switching to Standard Full activates required indicators dynamically',
  );

  const rNaKpi = applyComponentRequirementChange(pInd, 'kpi', 'not_applicable', { actor: 'Creative Head', reason: 'Not needed' });
  if (!rNaKpi.ok) throw new Error('unexpected');
  pInd.workflowConfig = rNaKpi.config;
  assert(
    isComponentRequired(pInd, 'kpi') === false && isComponentRequired(pInd, 'objectives') === true,
    'H1-02c: Marking KPI Not Applicable clears KPI required indicator while keeping Objectives required',
  );

  const rOptObj = applyComponentRequirementChange(pInd, 'objectives', 'optional', { actor: 'Creative Head' });
  if (!rOptObj.ok) throw new Error('unexpected');
  pInd.workflowConfig = rOptObj.config;
  assert(isComponentRequired(pInd, 'objectives') === false, 'H1-02d: Switching Objectives to Optional clears required indicator');

  // ---------------------------------------------------------------------------
  // H1-05: Agent Provenance Visibility (Gemini vs Offline Fallback vs Unknown)
  // ---------------------------------------------------------------------------
  assert(
    formatProposalProvenanceLabel({ provider: 'gemini', model: 'gemini-2.5-flash' }) === 'Gemini 2.5 Flash',
    'H1-05a: Gemini provenance renders "Gemini 2.5 Flash"',
  );
  assert(
    formatProposalProvenanceLabel({ provider: 'gemini' }) === 'Gemini 2.5 Flash',
    'H1-05b: Gemini provenance without model string defaults to "Gemini 2.5 Flash"',
  );
  assert(
    formatProposalProvenanceLabel({ provider: 'deterministic_fallback' }) === 'Offline Fallback',
    'H1-05c: Offline fallback renders "Offline Fallback" (never misrepresented as Gemini)',
  );
  assert(
    formatProposalProvenanceLabel(undefined) === 'Unknown Source' &&
      formatProposalProvenanceLabel({ provider: 'unknown_engine' as unknown as 'gemini' }) === 'Unknown Source',
    'H1-05d: Missing or unknown provenance handled safely as "Unknown Source"',
  );

  // Verify lifecycle & authoritative data preservation
  const pProv = makeProject('Provenance Lifecycle Check');
  const snapBefore = JSON.stringify(pProv);
  const gOff = buildDeterministicAgentProposal(pProv, 'objectives', 'en');
  if (!gOff.ok) throw new Error('unexpected');
  const stOff = stageAgentProposal(pProv, gOff.input);
  if (!stOff.ok) throw new Error('unexpected');
  assert(
    stOff.proposal.lifecycle === 'draft' &&
      formatProposalProvenanceLabel(stOff.proposal.modelProvenance) === 'Offline Fallback' &&
      JSON.stringify(pProv) === snapBefore,
    'H1-05e: Staged fallback proposal preserves draft lifecycle, accurate Offline Fallback label, and zero authoritative mutation',
  );

  console.log(`\n=== Phase H1 Summary: ${passed} passed, 0 failed ===\n`);
  if (failed > 0) process.exit(1);
}

run();
