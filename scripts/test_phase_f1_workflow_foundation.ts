/**
 * Phase F1 — Flexible Workflow & Adaptive Forms Foundation Test Suite
 *
 * Covers:
 * - FW-01: New project default (`flexible`), Project Name required, all 15 components optional,
 *          name-only project creation succeeds with zero fabricated data.
 * - FW-02: Legacy project compatibility (projects without `workflowConfig` resolve virtually
 *          to `standard_full`, legacy data unchanged, zero mutations & zero IndexedDB writes).
 * - All 5 profiles resolve accurately (`flexible`, `standard_full`, `lightweight_execution`,
 *   `strategy_only`, `custom`).
 * - Reversible profile and per-component requirement transitions preserve historical data
 *   and log audit events; governanceLocked components cannot be weakened.
 * - Existing deterministic validation for populated values (budget, timeline, KPI, activity,
 *   expense) remains strictly enforced (Hardening #4).
 */
import assert from 'assert';
import type { Project, ProjectCore, WorkflowProfileId } from '../src/types';
import { newProject } from '../src/store';
import {
  ALL_WORKFLOW_COMPONENTS,
  WORKFLOW_PROFILE_PRESETS,
  applyComponentRequirementChange,
  applyWorkflowProfileChange,
  createDefaultWorkflowConfig,
  getComponentRequirement,
  isComponentApplicable,
  isComponentRequired,
  resolveProjectWorkflowConfig,
  validatePopulatedProjectDataIntegrity,
} from '../src/workflow/adaptiveConfig';

let passed = 0;
function check(label: string, cond: unknown) {
  assert.ok(cond, `Assertion failed: ${label}`);
  passed++;
}

function makeNameOnlyCore(name: string): ProjectCore {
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
  // ===== FW-01: NEW PROJECT DEFAULT (`flexible`) & NAME-ONLY CREATION =====
  const pNew = newProject(makeNameOnlyCore('Quick Social Post'));
  check('FW-01: new project has workflowConfig', Boolean(pNew.workflowConfig));
  check('FW-01: default profile is flexible', pNew.workflowConfig?.profile === 'flexible');
  check('FW-01: configVersion is 1', pNew.workflowConfig?.configVersion === 1);
  check('FW-01: all 15 components present', ALL_WORKFLOW_COMPONENTS.length === 15);
  for (const comp of ALL_WORKFLOW_COMPONENTS) {
    check(`FW-01: flexible component "${comp}" is optional`, getComponentRequirement(pNew, comp) === 'optional');
    check(`FW-01: flexible component "${comp}" is applicable`, isComponentApplicable(pNew, comp) === true);
    check(`FW-01: flexible component "${comp}" is not required`, isComponentRequired(pNew, comp) === false);
  }
  check('FW-01: no fabricated budget items', pNew.proposal.budget.length === 0);
  check('FW-01: no fabricated KPIs', pNew.assessment.kpis.length === 0);
  check('FW-01: no fabricated timeline dates', pNew.proposal.startDate === '' && pNew.proposal.endDate === '');
  check('FW-01: no fabricated approvals', pNew.approvals.length === 0 && pNew.approvedVersionId === undefined && pNew.approvedBudget === undefined);
  check('FW-01: name-only project passes populated data integrity check', validatePopulatedProjectDataIntegrity(pNew).length === 0);

  // ===== FW-02: LEGACY PROJECT COMPATIBILITY (ZERO MUTATIONS & ZERO IDB WRITES) =====
  const legacyProject: Project = {
    ...newProject(makeNameOnlyCore('Legacy Production Project')),
    createdAt: '2026-01-15T00:00:00.000Z',
  };
  delete legacyProject.workflowConfig;

  const snapshotBefore = JSON.stringify(legacyProject);
  const resolvedLegacy = resolveProjectWorkflowConfig(legacyProject);
  const snapshotAfter = JSON.stringify(legacyProject);

  check('FW-02: legacy project resolves as virtual', resolvedLegacy.isVirtualLegacy === true);
  check('FW-02: legacy project resolves virtually to standard_full', resolvedLegacy.profile === 'standard_full');
  check('FW-02: legacy project object is NOT mutated on read', snapshotBefore === snapshotAfter);
  check('FW-02: legacy project still has workflowConfig === undefined (zero auto-write)', legacyProject.workflowConfig === undefined);
  check('FW-02: legacy standard_full marks budget required', isComponentRequired(legacyProject, 'budget') === true);
  check('FW-02: legacy standard_full marks kpi required', isComponentRequired(legacyProject, 'kpi') === true);
  check('FW-02: legacy standard_full marks approval required', isComponentRequired(legacyProject, 'approval') === true);
  check('FW-02: legacy standard_full marks storyboard optional', getComponentRequirement(legacyProject, 'storyboard') === 'optional');

  // ===== ALL 5 PROFILES RESOLVE CORRECTLY =====
  const allProfiles: WorkflowProfileId[] = [
    'flexible',
    'standard_full',
    'lightweight_execution',
    'strategy_only',
    'custom',
  ];
  for (const prof of allProfiles) {
    const cfg = createDefaultWorkflowConfig(prof, '2026-12-28T00:00:00.000Z');
    check(`Profile "${prof}" exists in presets`, Boolean(WORKFLOW_PROFILE_PRESETS[prof]));
    check(`Profile "${prof}" creates valid config`, cfg.profile === prof && Object.keys(cfg.components).length === 15);
  }
  const pLight = newProject(makeNameOnlyCore('Fast Task'), { workflowProfile: 'lightweight_execution' });
  check('lightweight_execution sets budget to not_applicable', !isComponentApplicable(pLight, 'budget'));
  check('lightweight_execution sets kpi to not_applicable', !isComponentApplicable(pLight, 'kpi'));
  check('lightweight_execution sets approval to not_applicable', !isComponentApplicable(pLight, 'approval'));
  check('lightweight_execution keeps deliverables optional', getComponentRequirement(pLight, 'deliverables') === 'optional');

  const pStrat = newProject(makeNameOnlyCore('Research Brief'), { workflowProfile: 'strategy_only' });
  check('strategy_only sets monitoring to not_applicable', !isComponentApplicable(pStrat, 'monitoring'));
  check('strategy_only sets closure to not_applicable', !isComponentApplicable(pStrat, 'closure'));
  check('strategy_only keeps objectives optional', getComponentRequirement(pStrat, 'objectives') === 'optional');

  // ===== REVERSIBLE CONFIGURATION PRESERVES EXISTING DATA =====
  const pRev = newProject(makeNameOnlyCore('Reversible Project'));
  pRev.proposal.budget.push({ id: 'b1', category: 'Production', description: 'Camera', amount: 1500000, costType: 'known' });
  const disableBudget = applyComponentRequirementChange(pRev, 'budget', 'not_applicable', {
    actor: 'User',
    reason: 'Internal team only',
  });
  check('disable budget succeeds', disableBudget.ok === true);
  if (disableBudget.ok) {
    pRev.workflowConfig = disableBudget.config;
    check('budget is now not_applicable', !isComponentApplicable(pRev, 'budget'));
    check('historical budget data NOT deleted when marked N/A', pRev.proposal.budget.length === 1 && pRev.proposal.budget[0].amount === 1500000);
    check('auditLog recorded requirement change', pRev.workflowConfig.auditLog.length === 1 && pRev.workflowConfig.auditLog[0].nextValue === 'not_applicable');
  }

  const reenableBudget = applyComponentRequirementChange(pRev, 'budget', 'required', {
    actor: 'User',
    reason: 'External vendor added',
  });
  check('re-enable budget succeeds', reenableBudget.ok === true);
  if (reenableBudget.ok) {
    pRev.workflowConfig = reenableBudget.config;
    check('budget is now required again', isComponentRequired(pRev, 'budget'));
    check('historical budget item preserved intact after re-enable', pRev.proposal.budget[0].amount === 1500000);
    check('auditLog has 2 events', pRev.workflowConfig.auditLog.length === 2);
  }

  // Profile switch reversible & preserves governanceLocked
  pRev.workflowConfig!.components.approval = {
    ...pRev.workflowConfig!.components.approval!,
    requirement: 'required',
    governanceLocked: true,
    governanceLockReason: 'Locked by company policy',
  };
  const attemptUnlock = applyComponentRequirementChange(pRev, 'approval', 'not_applicable', { actor: 'User' });
  check('governanceLocked component cannot be weakened', !attemptUnlock.ok);
  const switchedToLight = applyWorkflowProfileChange(pRev, 'lightweight_execution', 'User', 'Simplify project');
  check('profile switch preserves governanceLocked approval as required', switchedToLight.components.approval?.requirement === 'required');
  check('profile switch updates unlocked budget to not_applicable', switchedToLight.components.budget?.requirement === 'not_applicable');

  // ===== DETERMINISTIC VALIDATION PRESERVED FOR POPULATED VALUES (HARDENING #4) =====
  const pBad = newProject(makeNameOnlyCore('Validation Check'));
  pBad.proposal.budget.push({ id: 'b-neg', category: 'Media', description: 'Ads', amount: -500, costType: 'known' });
  pBad.proposal.startDate = '2026-06-10';
  pBad.proposal.endDate = '2026-06-01';
  pBad.assessment.kpis.push({ id: 'k1', name: '   ', unit: '%', target: 50, direction: 'higher' });
  pBad.proposal.activities.push({ id: 'a1', name: '', description: '', deliverable: '', pic: '', startDate: '2026-06-05', dueDate: '2026-06-02' });
  pBad.expenses.push({ id: 'e1', name: '', category: 'Ops', amount: 0, date: '', notes: '' });

  const integrityErrors = validatePopulatedProjectDataIntegrity(pBad);
  check('negative budget rejected', integrityErrors.some((x) => x.includes('non-negative')));
  check('endDate < startDate rejected', integrityErrors.some((x) => x.includes('end date cannot precede')));
  check('empty KPI name rejected', integrityErrors.some((x) => x.includes('KPI #1')));
  check('empty activity name rejected', integrityErrors.some((x) => x.includes('Activity #1 requires a non-empty name')));
  check('activity dueDate < startDate rejected', integrityErrors.some((x) => x.includes('Activity #1 due date')));
  check('invalid expense rejected', integrityErrors.some((x) => x.includes('Expense #1 amount')));

  console.log(`ALL ${passed} PHASE F1 WORKFLOW FOUNDATION ASSERTIONS PASSED`);
}

run();
