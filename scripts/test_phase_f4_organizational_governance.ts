/**
 * Phase F4 — Organizational Governance & Approval Authorization Test Suite
 * Covers F4-01 through F4-22 (with F4-23/F4-24 verified via F1–F3B + 31 cumulative suites).
 */
import type { Project, ProjectCore } from '../src/types';
import { newProject } from '../src/store';
import { budgetOf, proposalTotal } from '../src/calc';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import type {
  ApprovalWorkflow,
  AuthorityRule,
  CompanyKnowledgeState,
  CompanyPolicy,
} from '../src/ai/companyKnowledge/types';
import {
  applyComponentRequirementChange,
  applyDraftComponentRequirement,
  canAccessProjectPhase,
  commitWorkflowSettingsDraft,
  createWorkflowSettingsDraft,
} from '../src/workflow/adaptiveConfig';
import {
  evaluateApprovalGovernance,
  removeManualGovernanceLock,
  setAssignerApprovalMandate,
  setManualGovernanceLock,
  startExecutionWithoutFormalApproval,
} from '../src/workflow/governanceEngine';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import { stageAgentProposal } from '../src/ai/agent/agentProposalEngine';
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

const MAL_ID = 'co-pilot-d1-mantra-aji-logistik';
const OTHER_CO_ID = 'co-other-company';
const REF_DATE = '2026-12-28';

function makeMalProject(overrides?: Partial<ProjectCore>): Project {
  const core: ProjectCore = {
    origin: 'self',
    name: 'HS Q1 Distribution Campaign',
    department: 'Marketing',
    owner: 'Sandhy',
    description: 'Regional distribution campaign for HS products',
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

function makeBasePolicy(overrides: Partial<CompanyPolicy>): CompanyPolicy {
  return {
    id: 'pol-1',
    companyId: MAL_ID,
    entityType: 'policy',
    entityRole: 'primary',
    dataScope: 'internal',
    sourceType: 'company_document',
    status: 'verified',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    version: 1,
    title: 'MAL Project Approval Policy',
    category: 'governance',
    scope: 'All company projects and marketing campaigns',
    policyStatements: ['All marketing projects require formal management approval prior to execution.'],
    effectiveDate: '2026-01-01',
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
    ...overrides,
  };
}

function makeBaseAuthorityRule(overrides: Partial<AuthorityRule>): AuthorityRule {
  return {
    id: 'auth-1',
    companyId: MAL_ID,
    entityType: 'authority_rule',
    entityRole: 'primary',
    dataScope: 'internal',
    sourceType: 'company_document',
    status: 'verified',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    version: 1,
    title: 'MAL Director Budget Approval Threshold',
    authorityType: 'budget',
    scope: 'All company projects and budgets',
    minAmount: 10000000,
    currency: 'IDR',
    effectiveDate: '2026-01-01',
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
    ...overrides,
  };
}

function makeBaseWorkflow(overrides: Partial<ApprovalWorkflow>): ApprovalWorkflow {
  return {
    id: 'wf-1',
    companyId: MAL_ID,
    entityType: 'approval_workflow',
    entityRole: 'primary',
    dataScope: 'internal',
    sourceType: 'company_document',
    status: 'verified',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    version: 1,
    title: 'MAL Formal Campaign Approval Chain',
    workflowType: 'campaign_approval',
    scope: 'All marketing projects',
    steps: [{ stepNumber: 1, action: 'Approve budget and plan', approverLabel: 'Director', isFinalApproval: true }],
    effectiveDate: '2026-01-01',
    validFrom: '2026-01-01',
    validTo: '2027-12-31',
    ...overrides,
  };
}

function run(): void {
  console.log('\n=== Phase F4: Organizational Governance & Approval Authorization ===\n');

  // ---------------------------------------------------------------------------
  // F4-01: Verified primary MAL policy triggers approval lock
  // ---------------------------------------------------------------------------
  const p1 = makeMalProject();
  const ck1: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [makeBasePolicy({})],
  };
  const ev1 = evaluateApprovalGovernance(p1, ck1, { referenceDate: REF_DATE });
  assert(ev1.isGovernanceLocked === true, 'F4-01a: verified primary MAL policy locks approval');
  assert(ev1.effectiveApprovalRequirement === 'required', 'F4-01b: effective requirement becomes required');
  assert(
    ev1.triggers.length === 1 &&
      ev1.triggers[0].companyId === MAL_ID &&
      ev1.triggers[0].recordId === 'pol-1' &&
      ev1.triggers[0].verificationStatus === 'verified',
    'F4-01c: lock trigger carries full companyId, recordId, and verified evidence',
  );

  // Also test verified primary ApprovalWorkflow
  const ck1b: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    approvalWorkflows: [makeBaseWorkflow({})],
  };
  const ev1b = evaluateApprovalGovernance(p1, ck1b, { referenceDate: REF_DATE });
  assert(ev1b.isGovernanceLocked === true && ev1b.triggers[0].sourceType === 'approval_workflow', 'F4-01d: verified primary MAL approval workflow locks approval');

  // ---------------------------------------------------------------------------
  // F4-02: Related GTB policy does NOT lock MAL approval
  // ---------------------------------------------------------------------------
  const ck2: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({
        id: 'pol-gtb-rel',
        title: 'GTB Mandatory Creator Verification Policy',
        entityRole: 'related',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
      }),
    ],
  };
  const ev2 = evaluateApprovalGovernance(p1, ck2, { referenceDate: REF_DATE });
  assert(ev2.isGovernanceLocked === false, 'F4-02a: related GTB policy does NOT lock MAL approval');
  assert(
    ev2.excludedEvidence.some((e) => e.recordId === 'pol-gtb-rel' && e.exclusionReason === 'related_company_entity'),
    'F4-02b: related GTB policy recorded transparently in excludedEvidence',
  );

  // ---------------------------------------------------------------------------
  // F4-03: GTB external context does NOT lock MAL approval
  // ---------------------------------------------------------------------------
  const ck3: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({
        id: 'pol-gtb-ext',
        title: 'GTB External Context Policy',
        entityRole: 'primary',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
      }),
    ],
  };
  const ev3 = evaluateApprovalGovernance(p1, ck3, { referenceDate: REF_DATE });
  assert(ev3.isGovernanceLocked === false, 'F4-03a: external_context GTB policy does NOT lock MAL approval');
  assert(
    ev3.excludedEvidence.some((e) => e.recordId === 'pol-gtb-ext' && e.exclusionReason === 'external_context_scope'),
    'F4-03b: external_context exclusion recorded transparently',
  );

  // Different companyId isolation
  const ckOther: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [makeBasePolicy({ id: 'pol-other', companyId: OTHER_CO_ID })],
  };
  const evOther = evaluateApprovalGovernance(p1, ckOther, { referenceDate: REF_DATE });
  assert(evOther.isGovernanceLocked === false, 'F4-03c: policy belonging to another companyId does NOT lock MAL');

  // ---------------------------------------------------------------------------
  // F4-04: Unverified policy (needs_review / proposed) does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const ck4: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({ id: 'pol-nr', status: 'needs_review' }),
      makeBasePolicy({ id: 'pol-prop', status: 'proposed' }),
    ],
  };
  const ev4 = evaluateApprovalGovernance(p1, ck4, { referenceDate: REF_DATE });
  assert(ev4.isGovernanceLocked === false, 'F4-04: needs_review and proposed policies do NOT lock approval');

  // ---------------------------------------------------------------------------
  // F4-05: Conflicting policy does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const ck5: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({
        id: 'pol-conf-1',
        title: 'MAL Approval Policy',
        policyCode: 'POL-APP-01',
        tags: ['conflicting_policy'],
      }),
      makeBasePolicy({
        id: 'pol-conf-2',
        title: 'MAL Approval Policy',
        policyCode: 'POL-APP-01',
        informationClass: 'conflicting_information',
      }),
    ],
  };
  const ev5 = evaluateApprovalGovernance(p1, ck5, { referenceDate: REF_DATE });
  assert(ev5.isGovernanceLocked === false, 'F4-05a: conflicting policies do NOT lock approval');
  assert(
    ev5.excludedEvidence.every((e) => e.exclusionReason === 'conflicting_policy'),
    'F4-05b: conflicting policies recorded as conflicting_policy exclusion',
  );

  // ---------------------------------------------------------------------------
  // F4-06: Superseded policy does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const ck6: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({ id: 'pol-sup-1', status: 'superseded' }),
      makeBasePolicy({ id: 'pol-sup-2', status: 'verified', supersededById: 'pol-new-99' }),
    ],
  };
  const ev6 = evaluateApprovalGovernance(p1, ck6, { referenceDate: REF_DATE });
  assert(ev6.isGovernanceLocked === false, 'F4-06: superseded policies do NOT lock approval');

  // ---------------------------------------------------------------------------
  // F4-07: Expired / future-effective policy does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const ck7: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({ id: 'pol-exp', validFrom: '2024-01-01', validTo: '2025-12-31' }),
      makeBasePolicy({ id: 'pol-fut', validFrom: '2028-01-01', validTo: '2029-12-31' }),
    ],
  };
  const ev7 = evaluateApprovalGovernance(p1, ck7, { referenceDate: REF_DATE });
  assert(ev7.isGovernanceLocked === false, 'F4-07: expired and future-effective policies do NOT lock approval');

  // ---------------------------------------------------------------------------
  // F4-08: Out-of-scope policy does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const ck8: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    policies: [
      makeBasePolicy({
        id: 'pol-oos',
        title: 'Warehouse Fleet Maintenance Approval Policy',
        category: 'hr',
        scope: 'Fleet logistics mechanics and payroll overtime only',
      }),
    ],
  };
  const ev8 = evaluateApprovalGovernance(p1, ck8, { referenceDate: REF_DATE });
  assert(ev8.isGovernanceLocked === false, 'F4-08a: out-of-scope policy does NOT lock Marketing campaign');
  assert(
    ev8.excludedEvidence.some((e) => e.recordId === 'pol-oos' && e.exclusionReason === 'out_of_scope'),
    'F4-08b: out-of-scope exclusion recorded',
  );

  // ---------------------------------------------------------------------------
  // F4-09: Active verified primary financial threshold triggers approval lock
  // ---------------------------------------------------------------------------
  const p9 = makeMalProject();
  p9.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Main shoot', amount: 15000000, costType: 'known' },
  ];
  const ck9: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    authorityRules: [makeBaseAuthorityRule({ minAmount: 10000000 })],
  };
  const ev9 = evaluateApprovalGovernance(p9, ck9, { referenceDate: REF_DATE });
  assert(ev9.isGovernanceLocked === true, 'F4-09a: authoritative budget >= 10M triggers financial threshold lock');
  assert(
    ev9.triggers[0].condition === 'financial_authority_threshold' &&
      ev9.triggers[0].thresholdAmount === 10000000 &&
      ev9.triggers[0].authoritativeBudget === 15000000,
    'F4-09b: financial trigger records exact thresholdAmount and authoritativeBudget',
  );
  // Below threshold does not lock
  const p9Low = makeMalProject();
  p9Low.proposal.budget = [
    { id: 'b2', category: 'Design', description: 'Small flyer', amount: 2000000, costType: 'known' },
  ];
  const ev9Low = evaluateApprovalGovernance(p9Low, ck9, { referenceDate: REF_DATE });
  assert(ev9Low.isGovernanceLocked === false, 'F4-09c: authoritative budget below threshold does NOT lock');

  // Related-company GTB financial threshold must NOT lock MAL
  const ck9Gtb: CompanyKnowledgeState = {
    ...emptyCompanyKnowledgeState(),
    authorityRules: [makeBaseAuthorityRule({ id: 'auth-gtb', entityRole: 'related', minAmount: 1000000 })],
  };
  const ev9Gtb = evaluateApprovalGovernance(p9, ck9Gtb, { referenceDate: REF_DATE });
  assert(ev9Gtb.isGovernanceLocked === false, 'F4-09d: related GTB financial threshold does NOT lock MAL');

  // ---------------------------------------------------------------------------
  // F4-10: Unaccepted Agent Proposed budget does NOT trigger financial governance
  // ---------------------------------------------------------------------------
  const p10 = makeMalProject();
  const genBud = buildDeterministicAgentProposal(p10, 'budget', 'en');
  if (!genBud.ok) throw new Error('unexpected');
  // Stage a huge 50M Agent Proposed budget draft (unaccepted!)
  const hugeDraft = stageAgentProposal(p10, {
    ...genBud.input,
    proposedValue: [{ id: 'b-huge', category: 'Media', description: 'Draft TVC', amount: 50000000, costType: 'estimated' }],
  });
  if (!hugeDraft.ok) throw new Error('unexpected');
  p10.agentProposals = hugeDraft.nextProposals;
  const ev10 = evaluateApprovalGovernance(p10, ck9, { referenceDate: REF_DATE });
  assert(ev10.authoritativeBudget === 0, 'F4-10a: authoritativeBudget ignores unaccepted 50M Agent Proposed draft');
  assert(ev10.isGovernanceLocked === false, 'F4-10b: unaccepted Agent Proposed budget does NOT trigger financial threshold lock');

  // ---------------------------------------------------------------------------
  // F4-11: Explicit assigner mandate triggers approval lock
  // ---------------------------------------------------------------------------
  const p11 = makeMalProject({ origin: 'assigned', assignedBy: 'VP Commercial' });
  const mandRes = setAssignerApprovalMandate(p11, true, {
    actorCtx: { actor: 'VP Commercial', role: 'assigner' },
    reason: 'Strategic national launch requires director sign-off.',
  });
  assert(mandRes.ok, 'F4-11a: authorized assigner activates assignerRequiresApproval');
  if (!mandRes.ok) throw new Error('unexpected');
  p11.workflowConfig = mandRes.config;
  const ev11 = evaluateApprovalGovernance(p11, emptyCompanyKnowledgeState(), { referenceDate: REF_DATE });
  assert(
    ev11.isGovernanceLocked === true && ev11.triggers[0].condition === 'explicit_assigner_mandate',
    'F4-11b: explicit assigner mandate locks approval',
  );

  // ---------------------------------------------------------------------------
  // F4-12: Assigned project origin alone does NOT trigger approval lock
  // ---------------------------------------------------------------------------
  const p12 = makeMalProject({ origin: 'assigned', assignedBy: 'VP Commercial' });
  const ev12 = evaluateApprovalGovernance(p12, emptyCompanyKnowledgeState(), { referenceDate: REF_DATE });
  assert(
    p12.origin === 'assigned' && ev12.isGovernanceLocked === false,
    'F4-12: project.origin === "assigned" alone does NOT trigger approval lock',
  );

  // ---------------------------------------------------------------------------
  // F4-13: Manual manager lock is enforced & removable by authorized manager
  // ---------------------------------------------------------------------------
  const p13 = makeMalProject();
  const lockRes = setManualGovernanceLock(p13, {
    actorCtx: { actor: 'Director Budi', role: 'manager' },
    reason: 'High-visibility regulatory campaign',
    referenceNote: 'MEMO-2026-14',
  });
  assert(lockRes.ok, 'F4-13a: manager activates manual governance lock');
  if (!lockRes.ok) throw new Error('unexpected');
  p13.workflowConfig = lockRes.config;
  const ev13 = evaluateApprovalGovernance(p13, emptyCompanyKnowledgeState(), { referenceDate: REF_DATE });
  assert(
    ev13.isGovernanceLocked === true &&
      ev13.triggers[0].condition === 'manual_management_lock' &&
      ev13.triggers[0].evidenceRef.referenceNote === 'MEMO-2026-14',
    'F4-13b: manual management lock enforced with actor, reason, and referenceNote',
  );
  const unlockRes = removeManualGovernanceLock(p13, {
    actorCtx: { actor: 'Director Budi', role: 'manager' },
    reason: 'Regulatory review cleared',
  });
  assert(unlockRes.ok, 'F4-13c: authorized manager can remove manual lock with audit trail');
  if (!unlockRes.ok) throw new Error('unexpected');
  p13.workflowConfig = unlockRes.config;
  assert(
    evaluateApprovalGovernance(p13, emptyCompanyKnowledgeState(), { referenceDate: REF_DATE }).isGovernanceLocked === false,
    'F4-13d: approval unlocked after authorized manual lock removal',
  );

  // ---------------------------------------------------------------------------
  // F4-14: Unauthorized actors cannot modify governance
  // ---------------------------------------------------------------------------
  const unauthLock = setManualGovernanceLock(p13, {
    actorCtx: { actor: 'Intern Ali', role: 'member' },
    reason: 'Try to lock',
  });
  assert(!unauthLock.ok, 'F4-14a: member role rejected from setting manual lock');
  const unauthUnlock = removeManualGovernanceLock(p13, {
    actorCtx: { actor: 'Guest', role: 'viewer' },
    reason: 'Try to unlock',
  });
  assert(!unauthUnlock.ok, 'F4-14b: viewer role rejected from removing manual lock');
  const unauthMandate = setAssignerApprovalMandate(p13, true, {
    actorCtx: { actor: 'Intern Ali', role: 'member' },
  });
  assert(!unauthMandate.ok, 'F4-14c: member role rejected from setting assigner mandate');
  const unauthSelfAuth = startExecutionWithoutFormalApproval(p13, null, {
    actorCtx: { actor: 'Guest', role: 'viewer' },
    reason: 'Try bypass',
    confirmed: true,
  });
  assert(!unauthSelfAuth.ok, 'F4-14d: viewer role rejected from self-authorizing execution');

  // ---------------------------------------------------------------------------
  // F4-15: Locked approval cannot be weakened through configuration UI / draft commit
  // ---------------------------------------------------------------------------
  const draft15 = createWorkflowSettingsDraft(p1, {
    locked: ev1.isGovernanceLocked,
    reason: ev1.triggers[0].reason,
  });
  const weakenDraft = applyDraftComponentRequirement(draft15, 'approval', 'not_applicable');
  assert(!weakenDraft.ok, 'F4-15a: applyDraftComponentRequirement rejects weakening locked approval to not_applicable');
  const weakenOpt = applyDraftComponentRequirement(draft15, 'approval', 'optional');
  assert(!weakenOpt.ok, 'F4-15b: applyDraftComponentRequirement rejects weakening locked approval to optional');
  // Even if draft object is tampered directly, commitWorkflowSettingsDraft still rejects it
  const tamperedDraft = JSON.parse(JSON.stringify(draft15));
  tamperedDraft.components.approval.requirement = 'not_applicable';
  const commitTampered = commitWorkflowSettingsDraft(p1, tamperedDraft, {
    actor: 'Sandhy',
    externalApprovalLocked: ev1.isGovernanceLocked,
    externalApprovalLockReason: ev1.triggers[0].reason,
  });
  assert(!commitTampered.ok, 'F4-15c: commitWorkflowSettingsDraft rejects tampered weakening of governance-locked approval');

  // ---------------------------------------------------------------------------
  // F4-16, F4-17, F4-18, F4-19: Self-Authorization ("Start Execution Without Formal Approval")
  // ---------------------------------------------------------------------------
  const pSelf = makeMalProject();
  // First verify optional approval does NOT allow self-authorization (F4-16a)
  const tryOpt = startExecutionWithoutFormalApproval(pSelf, emptyCompanyKnowledgeState(), {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Quick start',
    confirmed: true,
  });
  assert(!tryOpt.ok, 'F4-16a: self-authorization rejected when approval is Optional (not Not Applicable)');

  // Now set approval to not_applicable (valid when not governance-locked)
  const setNa = applyComponentRequirementChange(pSelf, 'approval', 'not_applicable', {
    actor: 'Sandhy',
    reason: 'Internal lightweight task',
  });
  if (!setNa.ok) throw new Error('unexpected');
  pSelf.workflowConfig = setNa.config;

  // Reject when confirmed === false (Need Confirmation enforced in Workflow Core)
  const unconfirmed = startExecutionWithoutFormalApproval(pSelf, emptyCompanyKnowledgeState(), {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Internal task ready',
    confirmed: false,
  });
  assert(!unconfirmed.ok, 'F4-16b: self-authorization rejected without explicit Need Confirmation (confirmed: false)');

  // Reject when a verified MAL policy locks approval even if project previously marked N/A!
  const lockedSelf = startExecutionWithoutFormalApproval(pSelf, ck1, {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Try bypass verified MAL policy',
    confirmed: true,
    referenceDate: REF_DATE,
  });
  assert(!lockedSelf.ok, 'F4-16c: self-authorization blocked when verified MAL policy locks approval');

  // Succeed when confirmed === true, approval === not_applicable, and no governance lock
  const selfOk = startExecutionWithoutFormalApproval(pSelf, emptyCompanyKnowledgeState(), {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Approved internally under flexible lightweight workflow',
    confirmed: true,
    referenceDate: REF_DATE,
  });
  assert(selfOk.ok, 'F4-17a: self-authorization succeeds with explicit Need Confirmation');
  if (!selfOk.ok) throw new Error('unexpected');
  const pExec = selfOk.project;
  assert(
    pExec.workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval' &&
      pExec.workflowConfig.executionAuthorization.authorizedBy === 'Sandhy' &&
      Boolean(pExec.workflowConfig.executionAuthorization.authorizedAt) &&
      pExec.workflowConfig.executionAuthorization.reason === 'Approved internally under flexible lightweight workflow',
    'F4-17b: executionAuthorization records exact mode, authorizedBy, authorizedAt, and reason',
  );
  assert(
    pExec.workflowConfig?.auditLog.some((e) => e.changeType === 'execution_without_formal_approval') === true &&
      pExec.history.some((h) => /without formal approval/i.test(h.text.en)),
    'F4-17c: immutable audit event recorded in workflowConfig.auditLog and project.history',
  );

  // F4-18: NEVER fabricates approval records
  assert(pExec.approvedVersionId === undefined, 'F4-18a: approvedVersionId is NOT fabricated');
  assert(pExec.approvedBudget === undefined, 'F4-18b: approvedBudget is NOT fabricated');
  assert(pExec.approvals.length === 0, 'F4-18c: project.approvals[] remains empty (no fake approval record)');

  // F4-19: Monitoring access updates correctly
  assert(pExec.status === 'executing', 'F4-19a: project transitions to executing status');
  assert(canAccessProjectPhase(pExec, 'monitoring') === true, 'F4-19b: Monitoring access unlocked after self-authorization');
  assert(canAccessProjectPhase(p1, 'monitoring', { governanceLocked: ev1.isGovernanceLocked }) === false, 'F4-19c: Monitoring access remains locked when governance-locked without formal approval');

  // ---------------------------------------------------------------------------
  // F4-20: Legacy projects remain backward-compatible
  // ---------------------------------------------------------------------------
  const legacy = makeMalProject();
  delete legacy.workflowConfig;
  const legacySnap = JSON.stringify(legacy);
  const evLeg = evaluateApprovalGovernance(legacy, emptyCompanyKnowledgeState(), { referenceDate: REF_DATE });
  assert(evLeg.isGovernanceLocked === false && evLeg.effectiveApprovalRequirement === 'required', 'F4-20a: legacy project resolves virtually to required approval without governance lock');
  assert(JSON.stringify(legacy) === legacySnap, 'F4-20b: evaluating governance never mutates legacy project');

  // ---------------------------------------------------------------------------
  // F4-21: Existing Final Approval protections remain intact
  // ---------------------------------------------------------------------------
  const faBefore = getFinalApprovalSummary(p1);
  evaluateApprovalGovernance(p1, ck1, { referenceDate: REF_DATE });
  const faAfter = getFinalApprovalSummary(p1);
  assert(JSON.stringify(faBefore) === JSON.stringify(faAfter), 'F4-21: Final Approval summary remains completely intact');

  // ---------------------------------------------------------------------------
  // F4-22: Agent Proposed lifecycle & financial calculations unaffected by governance
  // ---------------------------------------------------------------------------
  const budBefore = JSON.stringify(budgetOf(p10));
  const totBefore = proposalTotal(p10.proposal);
  evaluateApprovalGovernance(p10, ck9, { referenceDate: REF_DATE });
  assert(
    JSON.stringify(budgetOf(p10)) === budBefore &&
      proposalTotal(p10.proposal) === totBefore &&
      p10.agentProposals?.[0]?.lifecycle === 'draft',
    'F4-22: Agent Proposed draft lifecycle and financial calculations remain completely unaffected',
  );

  console.log(`\n=== Phase F4 Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run();
