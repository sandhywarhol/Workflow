/**
 * Phase F3A — Workflow Configuration UI Test Suite
 *
 * Covers F3A-01 through F3A-14:
 * - F3A-01: All 5 profiles selectable
 * - F3A-02: Custom configuration supports all 15 components
 * - F3A-03: Profile switching preserves historical project data
 * - F3A-04: Unsaved changes do not persist
 * - F3A-05: Cancel restores previous configuration with 0 audit entries
 * - F3A-06: Save persists configuration atomically
 * - F3A-07: Configuration changes produce accurate diff-based audit entries
 * - F3A-08: Pending status requires a reason
 * - F3A-09: Information status is independent from requirement status
 * - F3A-10: Governance-locked components cannot be changed
 * - F3A-11: Legacy projects are NOT automatically migrated when opening settings
 * - F3A-12: Readiness and navigation update immediately after saving configuration
 */
import assert from 'assert';
import type { Project, ProjectCore, WorkflowProfileId } from '../src/types';
import { newProject } from '../src/store';
import {
  ALL_WORKFLOW_COMPONENTS,
  WORKFLOW_COMPONENT_METADATA,
  applyDraftComponentRequirement,
  applyDraftProfileSelection,
  canAccessProjectPhase,
  commitWorkflowSettingsDraft,
  computeProjectWorkflowReadiness,
  createWorkflowSettingsDraft,
  getComponentInfoStatus,
  getComponentRequirement,
} from '../src/workflow/adaptiveConfig';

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
    owner: 'Gressandhy',
    description: '',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
}

function run() {
  const p = newProject(makeCore('Adaptive Campaign Q4'));
  p.proposal.budget.push({ id: 'b1', category: 'Video', description: 'Shoot', amount: 3000000, costType: 'known' });

  // ===== F3A-01: ALL 5 PROFILES SELECTABLE =====
  const profiles: WorkflowProfileId[] = [
    'flexible',
    'standard_full',
    'lightweight_execution',
    'strategy_only',
    'custom',
  ];
  let draft = createWorkflowSettingsDraft(p);
  for (const pid of profiles) {
    draft = applyDraftProfileSelection(draft, pid);
    check(`F3A-01: profile "${pid}" selectable in draft`, draft.profile === pid);
  }

  // Switching to custom preserves current effective requirements
  let customCheck = createWorkflowSettingsDraft(p);
  customCheck = applyDraftProfileSelection(customCheck, 'lightweight_execution');
  customCheck = applyDraftProfileSelection(customCheck, 'custom');
  check('F3A-01: switching to custom preserves lightweight budget N/A', customCheck.components.budget.requirement === 'not_applicable');

  // ===== F3A-02: CUSTOM SUPPORTS ALL 15 COMPONENTS =====
  check('F3A-02: metadata covers all 15 components', Object.keys(WORKFLOW_COMPONENT_METADATA).length === 15);
  let d15 = createWorkflowSettingsDraft(p);
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const res = applyDraftComponentRequirement(d15, key, 'required');
    check(`F3A-02: component "${key}" configurable`, res.ok === true);
    if (res.ok) d15 = res.draft;
  }
  check('F3A-02: draft switched to custom after individual edit', d15.profile === 'custom');

  // ===== F3A-03 & F3A-04 & F3A-05: PRESERVE DATA, UNSAVED NO PERSIST, CANCEL RESTORES =====
  const snapBefore = JSON.stringify(p);
  let unsaved = createWorkflowSettingsDraft(p);
  unsaved = applyDraftProfileSelection(unsaved, 'lightweight_execution');
  check('F3A-04: unsaved draft does NOT mutate project', JSON.stringify(p) === snapBefore);
  check('F3A-05: cancel creates clean draft matching persisted project (0 audit entries)',
    createWorkflowSettingsDraft(p).profile === 'flexible' && (p.workflowConfig?.auditLog.length ?? 0) === 0);

  // Save lightweight profile -> historical budget data MUST NOT be deleted
  const commitLight = commitWorkflowSettingsDraft(p, unsaved, { actor: 'Gressandhy', nowIso: '2026-12-28T16:00:00Z' });
  check('F3A-06: commit succeeds', commitLight.ok === true);
  if (commitLight.ok) {
    p.workflowConfig = commitLight.config;
    check('F3A-03: historical budget preserved after marking N/A', p.proposal.budget.length === 1 && p.proposal.budget[0].amount === 3000000);
    check('F3A-06: persisted profile is lightweight_execution', p.workflowConfig.profile === 'lightweight_execution');
    check('F3A-07: audit log recorded profile_change & component changes',
      p.workflowConfig.auditLog.some((e) => e.changeType === 'profile_change' && e.previousValue === 'flexible' && e.nextValue === 'lightweight_execution') &&
      p.workflowConfig.auditLog.some((e) => e.changeType === 'component_requirement_change' && e.component === 'budget' && e.nextValue === 'not_applicable'));
  }

  // ===== F3A-08 & F3A-09: PENDING REQUIRES REASON & IS INDEPENDENT FROM REQUIREMENT =====
  const pPend = newProject(makeCore('Pending Reason Test'));
  const dPendBad = createWorkflowSettingsDraft(pPend);
  dPendBad.components.timeline.isPending = true;
  dPendBad.components.timeline.pendingReason = '   ';
  const badRes = commitWorkflowSettingsDraft(pPend, dPendBad, { actor: 'User' });
  check('F3A-08: Pending without reason rejected', !badRes.ok && badRes.errors.some((e) => /Pending and requires a reason/i.test(e)));

  const dPendGood = createWorkflowSettingsDraft(pPend);
  const rReq = applyDraftComponentRequirement(dPendGood, 'timeline', 'required');
  assert.ok(rReq.ok);
  rReq.draft.components.timeline.isPending = true;
  rReq.draft.components.timeline.pendingReason = 'Waiting for venue confirmation';
  const goodRes = commitWorkflowSettingsDraft(pPend, rReq.draft, { actor: 'User' });
  check('F3A-08: Pending with reason succeeds', goodRes.ok === true);
  if (goodRes.ok) {
    pPend.workflowConfig = goodRes.config;
    check('F3A-09: Requirement is required while Information Status is independently pending',
      getComponentRequirement(pPend, 'timeline') === 'required' && getComponentInfoStatus(pPend, 'timeline') === 'pending');
    check('F3A-09: Pending did NOT fabricate startDate/endDate', pPend.proposal.startDate === '' && pPend.proposal.endDate === '');
  }

  // ===== F3A-10: GOVERNANCE-LOCKED COMPONENTS CANNOT BE CHANGED =====
  const pLock = newProject(makeCore('Locked Approval Project'), { workflowProfile: 'standard_full' });
  pLock.workflowConfig!.components.approval = {
    ...pLock.workflowConfig!.components.approval!,
    requirement: 'required',
    governanceLocked: true,
    governanceLockReason: 'Mandated by Finance Policy v2',
  };
  const dLock = createWorkflowSettingsDraft(pLock);
  check('F3A-10: draft carries governanceLocked flag & reason',
    dLock.components.approval.governanceLocked === true && dLock.components.approval.governanceLockReason === 'Mandated by Finance Policy v2');
  const blockedEdit = applyDraftComponentRequirement(dLock, 'approval', 'not_applicable');
  check('F3A-10: weakening governanceLocked component rejected in draft', !blockedEdit.ok);
  const switchedProf = applyDraftProfileSelection(dLock, 'lightweight_execution');
  check('F3A-10: profile switch preserves governanceLocked approval as required', switchedProf.components.approval.requirement === 'required');
  // Tampered direct commit also rejected
  const tamperedDraft = createWorkflowSettingsDraft(pLock);
  tamperedDraft.components.approval.requirement = 'optional';
  const tamperedCommit = commitWorkflowSettingsDraft(pLock, tamperedDraft, { actor: 'User' });
  check('F3A-10: tampered commit weakening governanceLocked component rejected', !tamperedCommit.ok);

  // ===== F3A-11: LEGACY PROJECTS NOT AUTOMATICALLY MIGRATED =====
  const legacy: Project = { ...newProject(makeCore('Legacy Prod')), createdAt: '2026-01-01T00:00:00Z' };
  delete legacy.workflowConfig;
  const legSnap = JSON.stringify(legacy);
  const legDraft = createWorkflowSettingsDraft(legacy);
  check('F3A-11: opening settings on legacy project shows standard_full', legDraft.profile === 'standard_full');
  check('F3A-11: opening settings does NOT mutate or migrate legacy project', JSON.stringify(legacy) === legSnap && legacy.workflowConfig === undefined);

  // ===== F3A-12: READINESS & NAVIGATION UPDATE IMMEDIATELY AFTER SAVE =====
  const pNav = newProject(makeCore('Dynamic Nav Project'), { workflowProfile: 'standard_full' });
  check('F3A-12: initially Monitoring locked under standard_full', canAccessProjectPhase(pNav, 'monitoring') === false);
  check('F3A-12: initially readiness is incomplete under standard_full (< 100%)', computeProjectWorkflowReadiness(pNav).readinessPercent < 100);
  const dNav = applyDraftProfileSelection(createWorkflowSettingsDraft(pNav), 'lightweight_execution');
  const cNav = commitWorkflowSettingsDraft(pNav, dNav, { actor: 'User' });
  assert.ok(cNav.ok);
  pNav.workflowConfig = cNav.config;
  check('F3A-12: after saving lightweight_execution, Monitoring unlocks immediately', canAccessProjectPhase(pNav, 'monitoring') === true);
  check('F3A-12: after saving lightweight_execution, readiness updates to 100%', computeProjectWorkflowReadiness(pNav).readinessPercent === 100);

  console.log(`ALL ${passed} PHASE F3A WORKFLOW CONFIGURATION UI ASSERTIONS PASSED`);
}

run();
