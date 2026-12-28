/**
 * Final Approval Workflow — 6-Scenario Automated Verification Suite
 *
 * Covers:
 * 1. Project with all Proposed content + Safe Approve All boundary
 * 2. Project with partial NEEDS_CONFIRMATION items
 * 3. Project with missing manual information (empty Objective, TBD PIC, TBD Budget)
 * 4. Project with zero pending approval items (no empty popup, ready to finalize)
 * 5. Project edited after Finalization (incremental re-approval of only modified section)
 * 6. Clean Final Document export (internal AI labels stripped, audit metadata preserved)
 */
import type { Project } from '../src/types';
import {
  applyFinalApprovalActionInPlace,
  approveAllSafeItemsInPlace,
  detectFinalApprovalItems,
  detectPostFinalEdits,
  finalizeProjectDocumentInPlace,
  getFinalApprovalSummary,
  isProjectDocumentFinal,
  stripInternalAiLabels,
} from '../src/ai/finalApproval/finalApprovalEngine';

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

function makeBaseProject(): Project {
  const now = new Date().toISOString();
  return {
    id: 'p_test_fa',
    origin: 'self',
    name: 'Ramadan Brand Campaign 2027',
    department: 'Marketing',
    owner: 'Rina',
    description: 'Campaign test fixture',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
    status: 'drafting',
    createdAt: now,
    updatedAt: now,
    assessment: {
      background: 'Baseline background',
      problem: 'Need seasonal growth',
      objective: 'Increase Ramadan sales by 15%',
      audience: 'Young families around store locations',
      outcome: 'Higher conversions',
      includedScope: '1 Hero Video, 3 Short Videos',
      excludedScope: 'Paid TV',
      kpis: [
        {
          id: 'k1',
          name: 'Sales Growth',
          target: 15,
          unit: '%',
          method: 'POS comparison',
          direction: 'higher',
          status: 'confirmed',
          baseline: 'Rp120jt/mo',
          baselineStatus: 'confirmed',
          period: '30 days',
          measurementPeriodStatus: 'confirmed',
        },
      ],
      completed: true,
    },
    proposal: {
      approach: 'Omnichannel storytelling with local creators',
      rationale: 'Proven high ROI for local F&B',
      activities: [
        {
          id: 'a1',
          name: 'Video Production',
          description: 'Shoot hero & short videos',
          deliverable: '1 Hero Video',
          pic: 'Budi',
          picStatus: 'confirmed',
          startDate: '2027-01-05',
          dueDate: '2027-01-12',
          scheduleStatus: 'confirmed',
        },
      ],
      deliverables: [
        {
          id: 'd1',
          name: 'Hero Video',
          quantity: 1,
          format: '16:9 60s',
          specs: '4K MP4',
          channel: 'YouTube',
          deadline: '2027-01-12',
          pic: 'Budi',
          status: 'confirmed',
          specsStatus: 'confirmed',
        },
      ],
      startDate: '2027-01-05',
      endDate: '2027-01-31',
      scheduleStatus: 'confirmed',
      milestones: [
        { id: 'm1', name: 'Launch', date: '2027-01-20', scheduleStatus: 'confirmed' },
      ],
      budget: [
        { id: 'b1', category: 'Production', description: 'Video shoot', amount: 3000000, costType: 'known', status: 'confirmed' },
      ],
      completed: false,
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

// ---------- SCENARIO 1: All Proposed Content + Safe Approve All ----------
{
  const p = makeBaseProject();
  p.proposal.approach = '[Proposed] Omnichannel storytelling';
  p.proposal.rationale = '[Proposed] High local ROI';
  p.proposal.scheduleStatus = 'proposed';
  p.proposal.activities[0].scheduleStatus = 'proposed';
  p.proposal.activities[0].picStatus = 'proposed';
  p.proposal.deliverables![0].specsStatus = 'proposed';
  p.proposal.budget[0].costType = 'estimated';
  p.proposal.budget[0].status = 'estimated';
  p.assessment.kpis[0].status = 'proposed';

  const before = getFinalApprovalSummary(p);
  assert('S1: detects all proposed + estimated items', before.pendingCount >= 6, `got ${before.pendingCount}`);
  assert('S1: cannot finalize while pending', !before.canFinalize);

  const approveRes = approveAllSafeItemsInPlace(p, 'Rina');
  assert('S1: Approve All approves safe approval_required items', approveRes.approvedCount >= 5, `approved=${approveRes.approvedCount}`);
  assert('S1: Approve All skips verification_required budget item', approveRes.skippedCount === 1, `skipped=${approveRes.skippedCount}`);

  const afterSafe = getFinalApprovalSummary(p);
  assert('S1: only estimated budget remains pending', afterSafe.pendingCount === 1 && afterSafe.items[0].actionType === 'verification_required');

  // Must require verified=true
  const failVerify = applyFinalApprovalActionInPlace(p, afterSafe.items[0], { approvedBy: 'Rina', verified: false });
  assert('S1: verification rejects without verified=true', !failVerify.ok);

  const okVerify = applyFinalApprovalActionInPlace(p, afterSafe.items[0], { approvedBy: 'Rina', verified: true });
  assert('S1: verification succeeds with verified=true', okVerify.ok);

  const fin = finalizeProjectDocumentInPlace(p, 'Rina');
  assert('S1: finalize succeeds after all resolved', fin.ok && isProjectDocumentFinal(p));
  assert('S1: [Proposed] stripped from canonical approach', !/\[Proposed\]/i.test(p.proposal.approach));
}

// ---------- SCENARIO 2: Partial NEEDS_CONFIRMATION ----------
{
  const p = makeBaseProject();
  p.assessment.kpis[0].baseline = 'NEEDS_CONFIRMATION';
  p.assessment.kpis[0].baselineStatus = 'needs_confirmation';
  p.assessment.kpis[0].period = 'NEEDS_CONFIRMATION';
  p.assessment.kpis[0].measurementPeriodStatus = 'needs_confirmation';

  const items = detectFinalApprovalItems(p);
  assert('S2: detects baseline & period NEEDS_CONFIRMATION', items.length === 2);
  assert('S2: both classified as manual_input_required', items.every((i) => i.actionType === 'manual_input_required'));

  const finFail = finalizeProjectDocumentInPlace(p, 'Rina');
  assert('S2: blocks finalization while NEEDS_CONFIRMATION remains', !finFail.ok && finFail.remainingMandatory === 2);

  applyFinalApprovalActionInPlace(p, items[0], { approvedBy: 'Rina', value: 'Rp100jt/bln' });
  applyFinalApprovalActionInPlace(p, items[1], { approvedBy: 'Rina', value: '30 hari Ramadan' });
  assert('S2: canonical KPI fields updated', p.assessment.kpis[0].baseline === 'Rp100jt/bln' && p.assessment.kpis[0].period === '30 hari Ramadan');
  assert('S2: finalize succeeds after confirmation', finalizeProjectDocumentInPlace(p, 'Rina').ok);
}

// ---------- SCENARIO 3: Missing Manual Information ----------
{
  const p = makeBaseProject();
  p.assessment.objective = '';
  p.proposal.activities[0].pic = 'TBD';
  p.proposal.budget[0].costType = 'tbd';
  p.proposal.budget[0].amount = 0;

  const items = detectFinalApprovalItems(p);
  assert('S3: detects 3 missing manual items', items.length === 3, `got ${items.length}`);

  const emptyReject = applyFinalApprovalActionInPlace(p, items[0], { approvedBy: 'Rina', value: '   ' });
  assert('S3: rejects empty manual input', !emptyReject.ok);

  applyFinalApprovalActionInPlace(p, items.find((i) => i.targetRef.kind === 'assessment_objective')!, { approvedBy: 'Rina', value: 'Grow Q1 revenue by 20%' });
  applyFinalApprovalActionInPlace(p, items.find((i) => i.targetRef.kind === 'activity_pic')!, { approvedBy: 'Rina', value: 'Dina' });
  applyFinalApprovalActionInPlace(p, items.find((i) => i.targetRef.kind === 'budget_item')!, { approvedBy: 'Rina', value: '4500000' });

  assert('S3: canonical budget amount & costType updated', p.proposal.budget[0].amount === 4500000 && p.proposal.budget[0].costType === 'known');
  assert('S3: zero pending items left', detectFinalApprovalItems(p).length === 0);
}

// ---------- SCENARIO 4: Zero Pending Approval Items ----------
{
  const p = makeBaseProject();
  const s = getFinalApprovalSummary(p);
  assert('S4: 0 pending items -> no popup needed, ready to finalize', s.pendingCount === 0 && s.canFinalize);
  assert('S4: direct finalize succeeds', finalizeProjectDocumentInPlace(p, 'Rina').ok && isProjectDocumentFinal(p));
}

// ---------- SCENARIO 5: Edited After Finalization ----------
{
  const p = makeBaseProject();
  finalizeProjectDocumentInPlace(p, 'Rina');
  assert('S5: starts Final', isProjectDocumentFinal(p));

  // Mutate ONLY budget amount after finalization
  p.proposal.budget[0].amount = 3500000;
  const changed = detectPostFinalEdits(p);
  assert('S5: detects ONLY budget section changed', changed.length === 1 && changed[0] === 'budget', JSON.stringify(changed));
  assert('S5: isProjectDocumentFinal becomes false until re-approved', !isProjectDocumentFinal(p));

  const postItems = detectFinalApprovalItems(p);
  assert('S5: creates 1 targeted re-approval item for budget', postItems.length === 1 && postItems[0].id === 'post_final:budget');

  applyFinalApprovalActionInPlace(p, postItems[0], { approvedBy: 'Rina' });
  assert('S5: returns to Final after re-approving modified section', isProjectDocumentFinal(p));
}

// ---------- SCENARIO 6: Clean Final Export + Audit Preservation ----------
{
  const cleaned = stripInternalAiLabels('[Proposed] Strategy (AI Proposed) [TBD] ready');
  assert('S6: stripInternalAiLabels removes internal tags', cleaned === 'Strategy ready', `got "${cleaned}"`);

  const p = makeBaseProject();
  p.proposal.approach = '[Proposed] Focused launch';
  const item = detectFinalApprovalItems(p)[0];
  applyFinalApprovalActionInPlace(p, item, { approvedBy: 'Director Andi' });
  finalizeProjectDocumentInPlace(p, 'Director Andi');

  const fa = p.proposal.finalApproval!;
  assert('S6: preserves audit metadata (finalizedBy, finalizedAt, decisions)', Boolean(fa.finalizedBy === 'Director Andi' && fa.finalizedAt && fa.decisions.length === 1));
  assert('S6: document is Final', isProjectDocumentFinal(p));
}

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
