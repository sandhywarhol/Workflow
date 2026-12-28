/**
 * Unified Verify & Resolve Center — Automated Test Suite
 *
 * Tests all 5 action categories, strict status distinctions
 * (Confirmed vs Verified vs Approved vs Rejected vs Resolved vs Unverified),
 * safe bulk approval boundaries, authoritative project sync, preflight recalculation,
 * and unified audit trail.
 */
import type { Project } from '../src/types';
import { emptyFacts } from '../src/ai/agent/facts';
import {
  buildVerifyResolveState,
  bulkApproveSafeVerifyItemsInPlace,
  executeVerifyResolveActionInPlace,
} from '../src/ai/verifyResolve/verifyResolveEngine';

let pass = 0;
let fail = 0;
function assert(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeFixture(): Project {
  const now = new Date().toISOString();
  return {
    id: 'p_vr_test',
    origin: 'self',
    name: 'Verify & Resolve Test Project',
    department: 'Creative',
    owner: 'Nadia',
    description: 'Fixture',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
    status: 'drafting',
    createdAt: now,
    updatedAt: now,
    assessment: {
      background: 'BG',
      problem: 'Prob',
      objective: '', // Missing Information
      audience: '[Proposed] Young professionals in urban areas', // Clarification Required
      outcome: 'Growth',
      includedScope: '1 Hero Video',
      excludedScope: 'TV Ads',
      kpis: [
        {
          id: 'k1',
          name: 'Total Views',
          target: 100000,
          unit: 'views',
          method: 'Analytics',
          direction: 'higher',
          status: 'proposed', // Approval Required (safe bulk)
          baseline: '50,000 views',
          baselineStatus: 'confirmed',
          period: '30 days',
          measurementPeriodStatus: 'confirmed',
        },
      ],
      completed: true,
    },
    proposal: {
      approach: '[Proposed] Creator-led short-form video strategy', // Approval Required (safe bulk)
      rationale: '[Proposed] Highest organic reach', // Approval Required (safe bulk)
      activities: [
        {
          id: 'a1',
          name: 'Video Shoot',
          description: 'Production',
          deliverable: '1 Hero Video',
          pic: 'Budi',
          picStatus: 'confirmed',
          startDate: '2027-02-01',
          dueDate: '2027-02-05',
          scheduleStatus: 'confirmed',
        },
      ],
      deliverables: [
        {
          id: 'd1',
          name: 'Hero Video',
          quantity: 1,
          format: '16:9',
          specs: '4K',
          channel: 'YouTube',
          deadline: '2027-02-05',
          pic: 'Budi',
          status: 'confirmed',
          specsStatus: 'confirmed',
        },
      ],
      startDate: '2027-02-01',
      endDate: '2027-02-15',
      scheduleStatus: 'confirmed',
      milestones: [{ id: 'm1', name: 'Launch', date: '2027-02-15', scheduleStatus: 'confirmed' }],
      timelineGaps: [
        {
          id: 'gap1',
          startDate: '2027-02-06',
          endDate: '2027-02-14',
          calendarDays: 9,
          workingDays: 6,
          afterActivityId: 'a1',
          afterActivity: 'Video Shoot',
          beforeActivityId: 'm1',
          beforeActivity: 'Launch',
          kind: '' as never, // Conflict Resolution (unclassified gap)
          reason: '',
        },
      ],
      budget: [
        {
          id: 'b1',
          category: 'Production',
          description: 'Camera & crew estimate',
          amount: 4000000,
          costType: 'estimated', // Source Verification
          status: 'estimated',
          authority: 'ai_recommended',
        },
      ],
      facts: {
        ...emptyFacts('2026-12-22'),
        budgetCeiling: 5000000,
        projectLead: 'Nadia',
      },
      completed: true,
    },
    versions: [],
    approvals: [],
    activities: [],
    expenses: [],
    milestones: [],
    kpiTargets: [],
    kpiTargetHistory: [],
    progressReports: [],
    issues: [],
    risks: [],
    history: [],
    overallProgress: 0,
    finalSummary: '',
    finalConclusion: '',
    finalNotes: '',
    finalBudgetNote: '',
  };
}

const p = makeFixture();
const init = buildVerifyResolveState(p, 'en');

assert('Detects all 5 categories', init.groups.every((g) => g.count >= 1), init.groups.map((g) => `${g.category}:${g.count}`).join(', '));
assert('Cannot complete while mandatory items remain', !init.canComplete);

// 1. Bulk approve ONLY safe Approval Required items
const bulk = bulkApproveSafeVerifyItemsInPlace(p, 'Nadia', 'en');
assert('Bulk approve approves safe approval items', bulk.approvedCount === 3, `approved=${bulk.approvedCount}`);
assert('Bulk approve skips missing, clarification, source verification, and conflict', bulk.skippedCount >= 4, `skipped=${bulk.skippedCount}`);

// Verify audit outcomeStatus for bulk approved is 'approved' (NOT 'verified')
const approvedRec = p.proposal.finalApproval!.decisions.find((d) => d.itemId === 'strategy:approach');
assert('Approval records outcomeStatus="approved" (distinct from verified)', approvedRec?.outcomeStatus === 'approved');

// 2. Missing Information: Fill Information -> outcomeStatus = 'confirmed'
const afterBulk = buildVerifyResolveState(p, 'en');
const missingObj = afterBulk.items.find((i) => i.category === 'missing_information' && i.id === 'assessment:objective')!;
assert('Missing objective still pending after bulk approve', Boolean(missingObj));
const emptyFill = executeVerifyResolveActionInPlace(p, missingObj, { command: 'fill_information', user: 'Nadia', value: '' });
assert('Rejects empty Fill Information', !emptyFill.ok);
const okFill = executeVerifyResolveActionInPlace(p, missingObj, { command: 'fill_information', user: 'Nadia', value: 'Increase Q1 brand reach by 30%' });
assert('Fill Information succeeds with outcomeStatus="confirmed"', okFill.ok && okFill.outcomeStatus === 'confirmed');
assert('Authoritative project objective updated', p.assessment.objective === 'Increase Q1 brand reach by 30%');

// 3. Clarification Required: Change Value -> outcomeStatus = 'confirmed'
const clarItem = buildVerifyResolveState(p, 'en').items.find((i) => i.category === 'clarification_required' && i.id === 'assessment:audience')!;
const okClar = executeVerifyResolveActionInPlace(p, clarItem, { command: 'change_value', user: 'Nadia', value: 'Urban professionals aged 25-38' });
assert('Clarification Change Value succeeds with outcomeStatus="confirmed"', okClar.ok && okClar.outcomeStatus === 'confirmed');
assert('Authoritative audience updated & stripped', p.assessment.audience === 'Urban professionals aged 25-38');

// 4. Source Verification: Replace Source -> outcomeStatus = 'verified' (distinct from 'approved')
const srcItem = buildVerifyResolveState(p, 'en').items.find((i) => i.category === 'source_verification')!;
const okSrc = executeVerifyResolveActionInPlace(p, srcItem, { command: 'replace_source', user: 'Nadia', value: '3800000', note: 'Vendor Quote #88' });
assert('Replace Source succeeds with outcomeStatus="verified"', okSrc.ok && okSrc.outcomeStatus === 'verified');
assert('Authoritative budget amount & source updated', p.proposal.budget[0].amount === 3800000 && p.proposal.budget[0].source === 'Vendor Quote #88');

// 5. Conflict Resolution: Resolve timeline gap -> outcomeStatus = 'resolved'
const confItem = buildVerifyResolveState(p, 'en').items.find((i) => i.category === 'conflict_resolution' && i.id === 'conflict:gap:gap1')!;
const okConf = executeVerifyResolveActionInPlace(p, confItem, { command: 'resolve', user: 'Nadia', gapKind: 'approval_period', value: 'Client review window before launch' });
assert('Conflict Resolve succeeds with outcomeStatus="resolved"', okConf.ok && okConf.outcomeStatus === 'resolved');
assert('Authoritative timelineGap classified', p.proposal.timelineGaps![0].kind === 'approval_period' && p.proposal.timelineGaps![0].reason === 'Client review window before launch');

// 6. Test Reject action on a separate fixture (never converts to Approved/Confirmed)
{
  const p2 = makeFixture();
  const s2 = buildVerifyResolveState(p2, 'en');
  const kpiItem = s2.items.find((i) => i.id === 'kpi:approve:k1')!;
  const rejNoReason = executeVerifyResolveActionInPlace(p2, kpiItem, { command: 'reject', user: 'Nadia', note: '' });
  assert('Reject requires reason note', !rejNoReason.ok);
  const rejOk = executeVerifyResolveActionInPlace(p2, kpiItem, { command: 'reject', user: 'Nadia', note: 'Not relevant to campaign goal' });
  assert('Reject records outcomeStatus="rejected" and removes proposed KPI', rejOk.ok && rejOk.outcomeStatus === 'rejected' && p2.assessment.kpis.length === 0);
}

// 7. Re-validate final state & audit trail completeness
const finalState = buildVerifyResolveState(p, 'en');
assert('All mandatory items resolved -> canComplete === true', finalState.canComplete && finalState.mandatoryCount === 0, `mandatory=${finalState.mandatoryCount}`);
const decisions = p.proposal.finalApproval!.decisions;
assert('Unified audit trail records all actions with user & timestamp', decisions.length >= 7 && decisions.every((d) => Boolean(d.itemId && d.approvedBy === 'Nadia' && d.approvedAt && d.outcomeStatus)));
assert('Project history synced with Verify & Resolve entries', p.history.some((h) => h.text.en.includes('[Verify & Resolve]')));

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
