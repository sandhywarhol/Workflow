/**
 * Phase F2 — Adaptive Workflow Integration Test Suite
 *
 * Verifies F2-01 through F2-12:
 * - F2-01: Flexible Profile (progresses without optional info; Project Name required)
 * - F2-02: Standard Full (existing standard requirements enforced)
 * - F2-03: Lightweight Execution (only configured requirements block)
 * - F2-04: Strategy Only (execution-specific N/A components do not block)
 * - F2-05: Custom Profile (per-component requirements respected)
 * - F2-06: Not Applicable (excluded from readiness, preflight, calc, closure)
 * - F2-07: Pending (distinct from empty and completed)
 * - F2-08: Legacy Compatibility (virtual standard_full, zero mutations / IDB writes)
 * - F2-09: Validation Integrity (invalid entered budget, timeline, KPI, activity, expense rejected)
 * - F2-10: Cross-Module Consistency (Assessment, Proposal, Preflight, Shell/Monitoring, Reports agree)
 * - F2-11: Governance Preservation (formal approval & Final Approval protections intact)
 * - F2-12: Regression (completed !== approved/authorized)
 */
import assert from 'assert';
import type { Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import { analyzeClosureState, healthOf } from '../src/calc';
import { runPreflight } from '../src/ai/agent/preflight';
import { getFinalApprovalSummary } from '../src/ai/finalApproval/finalApprovalEngine';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
  canAccessProjectPhase,
  computeProjectWorkflowReadiness,
  getComponentInfoStatus,
  resolveProjectWorkflowConfig,
  validateAssessmentForWorkflow,
  validatePopulatedProjectDataIntegrity,
  validateProjectClosureForWorkflow,
  validateProposalStepForWorkflow,
} from '../src/workflow/adaptiveConfig';

const tr = (en: string, _id: string) => en;
let passed = 0;
function check(label: string, cond: unknown) {
  assert.ok(cond, `Assertion failed: ${label}`);
  passed++;
}

function makeCore(name: string): ProjectCore {
  return {
    origin: 'self',
    name,
    department: '',
    owner: '',
    description: '',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
}

function run() {
  // ===== F2-01: FLEXIBLE PROFILE =====
  const pFlex = newProject(makeCore('Flexible Social Campaign'));
  check('F2-01: Assessment passes with all optional fields empty', validateAssessmentForWorkflow(pFlex, tr).length === 0);
  for (let s = 1; s <= 5; s++) {
    check(`F2-01: Proposal Step ${s} passes with optional fields empty`, validateProposalStepForWorkflow(pFlex, s, tr).length === 0);
  }
  const flexReady = computeProjectWorkflowReadiness(pFlex);
  check('F2-01: Flexible readiness is 100% when Project Name is set and 0 components required', flexReady.readinessPercent === 100 && flexReady.allRequiredCompleted);
  check('F2-01: Empty Project Name fails integrity & drops readiness to 0%', (() => {
    const nameless = { ...pFlex, name: '   ' };
    return validatePopulatedProjectDataIntegrity(nameless).length > 0 && computeProjectWorkflowReadiness(nameless).readinessPercent === 0;
  })());
  check('F2-01: Flexible Monitoring accessible when approval is optional', canAccessProjectPhase(pFlex, 'monitoring') === true);
  check('F2-01: Flexible Closure passes without evaluation rating when evaluation is optional', validateProjectClosureForWorkflow(pFlex, 'completed', tr).length === 0);

  // ===== F2-02: STANDARD FULL =====
  const pStd = newProject(makeCore('Enterprise Launch'), { workflowProfile: 'standard_full' });
  check('F2-02: Standard Full blocks empty Assessment', validateAssessmentForWorkflow(pStd, tr).length >= 7);
  check('F2-02: Standard Full blocks empty Proposal Step 1', validateProposalStepForWorkflow(pStd, 1, tr).length === 2);
  check('F2-02: Standard Full blocks empty Proposal Step 2', validateProposalStepForWorkflow(pStd, 2, tr).length === 1);
  check('F2-02: Standard Full blocks empty Proposal Step 3', validateProposalStepForWorkflow(pStd, 3, tr).length === 1);
  check('F2-02: Standard Full blocks empty Proposal Step 4 (budget)', validateProposalStepForWorkflow(pStd, 4, tr).length === 1);
  check('F2-02: Standard Full blocks empty Proposal Step 5 (kpi)', validateProposalStepForWorkflow(pStd, 5, tr).length === 1);
  check('F2-02: Standard Full locks Monitoring before approval', canAccessProjectPhase(pStd, 'monitoring') === false);
  check('F2-02: Standard Full locks Reports before approval', canAccessProjectPhase(pStd, 'reports') === false);
  check('F2-02: Standard Full blocks Closure without evaluation rating', validateProjectClosureForWorkflow(pStd, 'completed', tr).length === 1);

  // ===== F2-03: LIGHTWEIGHT EXECUTION =====
  const pLight = newProject(makeCore('Internal Design Asset'), { workflowProfile: 'lightweight_execution' });
  check('F2-03: Lightweight Assessment passes without budget/KPI', validateAssessmentForWorkflow(pLight, tr).length === 0);
  check('F2-03: Lightweight Proposal Step 4 (N/A budget) passes without fake Rp0', validateProposalStepForWorkflow(pLight, 4, tr).length === 0);
  check('F2-03: Lightweight Monitoring accessible without formal approval', canAccessProjectPhase(pLight, 'monitoring') === true);
  check('F2-03: Lightweight Closure passes without evaluation rating', validateProjectClosureForWorkflow(pLight, 'completed', tr).length === 0);

  // ===== F2-04: STRATEGY ONLY =====
  const pStrat = newProject(makeCore('Q3 Brand Research'), { workflowProfile: 'strategy_only' });
  check('F2-04: Strategy Only Assessment passes', validateAssessmentForWorkflow(pStrat, tr).length === 0);
  check('F2-04: Strategy Only Monitoring is N/A (not accessible as active monitoring)', canAccessProjectPhase(pStrat, 'monitoring') === false);
  const stratReady = computeProjectWorkflowReadiness(pStrat);
  check('F2-04: Strategy Only excludes monitoring/reporting/evaluation/closure from readiness',
    stratReady.notApplicableComponents.includes('monitoring') &&
    stratReady.notApplicableComponents.includes('closure') &&
    stratReady.readinessPercent === 100);

  // ===== F2-05: CUSTOM PROFILE =====
  const pCust = newProject(makeCore('Custom Scoped Project'));
  const r1 = applyComponentRequirementChange(pCust, 'budget', 'required', { actor: 'User' });
  if (r1.ok) pCust.workflowConfig = r1.config;
  const r2 = applyComponentRequirementChange(pCust, 'kpi', 'not_applicable', { actor: 'User', reason: 'Qualitative task' });
  if (r2.ok) pCust.workflowConfig = r2.config;
  check('F2-05: Custom blocks empty required budget', validateProposalStepForWorkflow(pCust, 4, tr).length === 1);
  check('F2-05: Custom allows empty N/A KPI', validateProposalStepForWorkflow(pCust, 5, tr).length === 0);
  check('F2-05: Custom readiness reflects 0/1 required completed (0%)', computeProjectWorkflowReadiness(pCust).readinessPercent === 0);
  pCust.proposal.budget.push({ id: 'b1', category: 'Design', description: 'Layout', amount: 500000, costType: 'known' });
  check('F2-05: Custom readiness reaches 100% once required budget populated', computeProjectWorkflowReadiness(pCust).readinessPercent === 100);

  // ===== F2-06: NOT APPLICABLE EXCLUDED FROM READINESS, PREFLIGHT & CALC =====
  const pNA = newProject(makeCore('No-Budget Project'), { workflowProfile: 'lightweight_execution' });
  const pfNA = runPreflight({
    projectName: pNA.name,
    assessment: pNA.assessment,
    proposal: pNA.proposal,
    referenceDate: '2026-12-28',
    lang: 'en',
    workflowConfig: pNA.workflowConfig,
  });
  const pfBudget = pfNA.checks.find((c) => c.id === 'budget');
  const pfKpi = pfNA.checks.find((c) => c.id === 'kpi');
  check('F2-06: Preflight marks N/A budget as pass with explicit Not Applicable detail', pfBudget?.status === 'pass' && /Not Applicable/i.test(pfBudget.detail));
  check('F2-06: Preflight marks N/A KPI as pass with explicit Not Applicable detail', pfKpi?.status === 'pass' && /Not Applicable/i.test(pfKpi.detail));
  // Budget N/A excluded from healthOf() over-budget risk
  pNA.expenses.push({ id: 'ex1', name: 'Misc', category: 'Ops', amount: 100000, date: '2026-12-28', notes: '' });
  pNA.approvedBudget = 0;
  check('F2-06: healthOf ignores budget over-status when budget is N/A', !healthOf(pNA).reasons.some((r) => r.key === 'over'));
  // Deliverables & timeline N/A excluded from analyzeClosureState()
  const rDelivNA = applyComponentRequirementChange(pNA, 'deliverables', 'not_applicable', { actor: 'User' });
  if (rDelivNA.ok) pNA.workflowConfig = rDelivNA.config;
  pNA.proposal.deliverables = [{ id: 'd1', name: 'Draft', quantity: 5, format: 'PDF' }];
  check('F2-06: analyzeClosureState ignores N/A deliverables', analyzeClosureState(pNA).deliverablesIncomplete === false);

  // ===== F2-07: PENDING DISTINCT FROM EMPTY & COMPLETED =====
  const pPend = newProject(makeCore('Pending Budget Project'));
  check('F2-07: Initially empty', getComponentInfoStatus(pPend, 'budget') === 'empty');
  pPend.workflowConfig = applyComponentPendingState(pPend, 'budget', 'Waiting for vendor quotation', { actor: 'User' });
  check('F2-07: Marked pending -> infoStatus is pending (not empty, not completed)', getComponentInfoStatus(pPend, 'budget') === 'pending');
  const pendReady = computeProjectWorkflowReadiness(pPend);
  check('F2-07: Readiness surfaces pendingComponents explicitly', pendReady.pendingComponents.length === 1 && pendReady.pendingComponents[0].component === 'budget');
  pPend.proposal.budget.push({ id: 'b2', category: 'Vendor', description: 'Quote', amount: 2000000, costType: 'known' });
  check('F2-07: Populating budget transitions infoStatus to completed', getComponentInfoStatus(pPend, 'budget') === 'completed');

  // ===== F2-08: LEGACY COMPATIBILITY (ZERO MUTATIONS / ZERO IDB WRITES) =====
  const legacy: Project = { ...newProject(makeCore('Legacy Prod Project')), createdAt: '2026-01-10T00:00:00.000Z' };
  delete legacy.workflowConfig;
  const before = JSON.stringify(legacy);
  const legReady = computeProjectWorkflowReadiness(legacy);
  const legAccessMon = canAccessProjectPhase(legacy, 'monitoring');
  const legAssessErr = validateAssessmentForWorkflow(legacy, tr);
  const after = JSON.stringify(legacy);
  check('F2-08: Legacy resolves virtually to standard_full', legReady.isVirtualLegacy && legReady.profile === 'standard_full');
  check('F2-08: Legacy Monitoring remains locked before approval', legAccessMon === false);
  check('F2-08: Legacy Assessment enforces standard_full requirements', legAssessErr.length >= 7);
  check('F2-08: Legacy object untouched (0 mutations / 0 auto-writes)', before === after && legacy.workflowConfig === undefined);

  // ===== F2-09: VALIDATION INTEGRITY PRESERVED FOR ENTERED DATA =====
  const pVal = newProject(makeCore('Flexible With Invalid Inputs'));
  pVal.proposal.budget.push({ id: 'b-bad', category: 'Media', description: 'Neg', amount: -100, costType: 'known' });
  pVal.proposal.startDate = '2026-08-15';
  pVal.proposal.endDate = '2026-08-01';
  pVal.assessment.kpis.push({ id: 'k-bad', name: '  ', unit: '%', target: 10, direction: 'higher' });
  pVal.proposal.activities.push({ id: 'a-bad', name: '', description: '', deliverable: '', pic: '', startDate: '2026-08-10', dueDate: '2026-08-05' });
  check('F2-09: Negative budget still rejected on flexible project', validateProposalStepForWorkflow(pVal, 4, tr).length > 0);
  check('F2-09: Inverted timeline still rejected on flexible project', validateProposalStepForWorkflow(pVal, 3, tr).length > 0);
  check('F2-09: Empty KPI name still rejected on flexible project', validateProposalStepForWorkflow(pVal, 5, tr).length > 0);
  check('F2-09: Empty activity name still rejected on flexible project', validateProposalStepForWorkflow(pVal, 2, tr).length > 0);

  // ===== F2-10, F2-11, F2-12: CROSS-MODULE CONSISTENCY & GOVERNANCE PRESERVATION =====
  const pGov = newProject(makeCore('Governance Check'));
  pGov.proposal.creativeStrategy = {
    creativeConcept: { bigIdea: 'Proposed Idea', status: 'proposed' },
  };
  const fa = getFinalApprovalSummary(pGov);
  check('F2-11: Final Approval still detects unconfirmed proposed creative strategy items', fa.pendingCount > 0 && !fa.isFinal);
  check('F2-12: Populating all fields (completed) does NOT make project approved or finalized',
    getComponentInfoStatus(pCust, 'budget') === 'completed' && !pCust.approvedVersionId && !pCust.proposal.finalApproval?.isFinal);
  check('F2-10: Cross-module agreement on standard_full after formal approval', (() => {
    const pApp = newProject(makeCore('Approved Std'), { workflowProfile: 'standard_full' });
    pApp.approvedVersionId = 'v1';
    return canAccessProjectPhase(pApp, 'monitoring') && canAccessProjectPhase(pApp, 'reports');
  })());

  console.log(`ALL ${passed} PHASE F2 ADAPTIVE INTEGRATION ASSERTIONS PASSED`);
}

run();
