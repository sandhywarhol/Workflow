/**
 * Phase 3 Comprehensive Deterministic Regression Suite
 * Covers all 13 required verification areas:
 *  1. Direct user-requested edits (owner, activity PIC, timeline, budget within ceiling, activity deliverable)
 *  2. Ambiguous edit instructions (clarification, 0 mutations)
 *  3. AI recommendations without mutation (recommend_improvements)
 *  4. Single-section changes & before-and-after accuracy
 *  5. Multi-section optimization (optimize_project, clone validation, 0 mutation before Apply)
 *  6. ARAHKAN strategic anchor protection & provenance preservation
 *  7. Approved & finalized project protection + post-final reapproval detection
 *  8. Budget ceiling constraint protection
 *  9. Apply & Reject behavior + idempotency guard
 * 10. Safe rollback (no conflicts) + preservation of unrelated subsequent user edits
 * 11. Rollback conflict detection (refuses unsafe overwrite of newer edits)
 * 12. Workflow Core revalidation after Apply & Rollback
 * 13. Company & Project isolation on Apply & Rollback
 */

import { newProject } from '../src/store';
import type { Project } from '../src/types';
import {
  applyProposedChangeSet,
  rejectProposedChangeSet,
  rollbackAppliedChange,
  stageAndValidateChangeSet,
} from '../src/ai/agent/changeProposalEngine';
import { tryDirectProjectEdit } from '../src/ai/agent/directEditEngine';
import { detectIntent } from '../src/ai/agent/orchestrator';
import { classifyOperatingMode, parsePhase3ProposalResponse } from '../src/ai/agent/projectModes';
import { approveAllSafeItemsInPlace, detectFinalApprovalItems, finalizeProjectDocumentInPlace } from '../src/ai/finalApproval/finalApprovalEngine';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

/* ==================== FIXTURES ==================== */

function makeManualProject(): Project {
  const p = newProject({ name: 'Manual Q2 Launch', department: 'Creative', companyId: 'comp-a' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.proposal.startDate = '2027-01-10';
  p.proposal.endDate = '2027-02-20';
  p.startDate = '2027-01-10';
  p.endDate = '2027-02-20';
  p.assessment.background = 'Peluncuran lini produk baru di kanal digital.';
  p.assessment.objective = 'Meningkatkan awareness produk Q2.';
  p.assessment.targetAudience = 'Profesional muda 25-35 tahun.';
  p.proposal.approach = 'Video pendek + aktivasi KOL.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 2, unit: 'video' },
    { id: 'd2', name: 'Instagram Reels', quantity: 6, unit: 'video' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Hero Video Shooting', deliverable: '2 Hero Video', pic: 'TBD', startDate: '2027-01-12', dueDate: '2027-01-18', dependsOn: [] },
    { id: 'a2', name: 'Reels Editing', deliverable: '6 Reels', pic: 'Dina', startDate: '2027-01-19', dueDate: '2027-01-25', dependsOn: ['a1'] },
  ];
  p.activities = p.proposal.activities.map((a) => ({
    ...a,
    status: 'not_started' as const,
    progress: 0,
    notes: '',
  }));
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Video Crew & Gear', amount: 12_000_000, costType: 'known' },
    { id: 'b2', category: 'Media', description: 'Paid Ads Boost', amount: 6_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Views', category: 'awareness', kpiGroup: 'marketing', target: 100_000, unit: 'views', status: 'proposed' },
  ];
  delete p.proposal.facts; // Explicitly manual without proposal.facts
  return p;
}

function makeArahkanProject(): Project {
  const p = makeManualProject();
  p.name = 'ARAHKAN Distribution Push';
  p.arahkanRef = {
    sessionId: 'arahkan-101',
    sessionTitle: 'Strategi Distribusi Q2',
    approvedDecisionId: 'dec-101',
    handedOverAt: '2026-12-15T08:00:00.000Z',
  };
  p.assessment.objective = 'Perluas distribusi aktif 25% di 3 kota utama';
  p.kpiTargets = [
    { id: 'ak1', name: 'Active Outlet Growth', category: 'business', kpiGroup: 'business', target: 25, unit: '%', status: 'confirmed', authority: 'user_confirmed' },
  ];
  return p;
}

console.log('\n=== Phase 3 Regression Tests: Direct Editing, Recommendations, Optimization & Safe Rollback ===\n');

// 1. Direct User-Requested Edits (Manual project without proposal.facts)
console.log('1. Direct User-Requested Edits (Manual project)');
{
  const p = makeManualProject();
  const snap0 = JSON.stringify(p);

  // 1a. Activity PIC assignment
  const rPic = tryDirectProjectEdit(p, 'Ganti PIC Hero Video Shooting menjadi Andi', 'id');
  assert(rPic.status === 'applied', `Activity PIC edit applied (got ${rPic.status})`);
  assert(JSON.stringify(p) === snap0, 'Original project object not mutated in place');
  if (rPic.status === 'applied') {
    assert(rPic.nextProject.proposal.activities[0].pic === 'Andi', 'Proposal activity PIC updated to Andi');
    assert(rPic.nextProject.activities[0].pic === 'Andi', 'Execution activity mirror PIC synced to Andi');
    assert(rPic.record.fieldSnapshots.length === 1 && rPic.record.fieldSnapshots[0].beforeValue === 'TBD', 'AppliedChangeRecord captures exact before/after');
    assert(Boolean(rPic.nextProject.proposal.preflight), 'Workflow Core preflight re-run after direct edit');
  }

  // 1b. Project Owner edit
  const rOwner = tryDirectProjectEdit(p, 'Ubah project lead menjadi Budi Santoso', 'id');
  assert(rOwner.status === 'applied' && rOwner.nextProject.owner === 'Budi Santoso', 'Owner/Lead updated to Budi Santoso');

  // 1c. Timeline start date edit
  const rDate = tryDirectProjectEdit(p, 'Ubah tanggal mulai proyek menjadi 2027-01-15', 'id');
  assert(rDate.status === 'applied' && rDate.nextProject.proposal.startDate === '2027-01-15' && rDate.nextProject.startDate === '2027-01-15', 'Start date synced across proposal & project');

  // 1d. Budget allocation within ceiling
  const pBudget = makeManualProject();
  pBudget.proposal.facts = { createdOn: '2026-12-26', budgetCeiling: 20_000_000, assignments: [], talents: [], keyDates: {}, channels: [], equipment: [] };
  const rBudOk = tryDirectProjectEdit(pBudget, 'Ubah budget Production menjadi Rp13.000.000', 'id');
  assert(rBudOk.status === 'applied' && rBudOk.nextProject.proposal.budget[0].amount === 13_000_000, 'Budget edit within ceiling (19M <= 20M) applied');

  // 1e. Budget over ceiling -> staged for approval (NOT silently applied!)
  const rBudOver = tryDirectProjectEdit(pBudget, 'Ubah budget Production menjadi Rp18.000.000', 'id');
  assert(rBudOver.status === 'staged_for_approval', `Budget edit over ceiling (24M > 20M) staged for approval (got ${rBudOver.status})`);

  // 1f. Activity deliverable edit
  const rDel = tryDirectProjectEdit(p, 'Ubah deliverable aktivitas Hero Video Shooting menjadi 3 Hero Video 4K', 'id');
  assert(rDel.status === 'applied' && rDel.nextProject.proposal.activities[0].deliverable === '3 Hero Video 4K', 'Activity deliverable updated');
}

// 2. Ambiguous Edit Instructions
console.log('\n2. Ambiguous Edit Instructions');
{
  const p = makeManualProject();
  const before = JSON.stringify(p);
  const a1 = tryDirectProjectEdit(p, 'Ubah PIC menjadi Andi', 'id');
  assert(a1.status === 'needs_clarification', `Ambiguous PIC edit asks clarification (got ${a1.status})`);
  const a2 = tryDirectProjectEdit(p, 'Ubah tanggal mulai proyek minggu depan', 'id');
  assert(a2.status === 'needs_clarification', `Ambiguous date edit asks clarification (got ${a2.status})`);
  const a3 = tryDirectProjectEdit(p, 'Ubah budget dong', 'id');
  assert(a3.status === 'needs_clarification', `Ambiguous budget edit asks clarification (got ${a3.status})`);
  assert(JSON.stringify(p) === before, 'Zero mutation on ambiguous edits');
}

// 3. AI Recommendations without Mutation
console.log('\n3. AI Recommendations without Mutation');
{
  const p = makeManualProject();
  const before = JSON.stringify(p);
  const q = 'Rekomendasikan perbaikan untuk proyek ini';
  const intent = detectIntent(q, p);
  const mode = classifyOperatingMode(q, p, intent, false);
  assert(intent === 'analyze_or_chat' && mode.mode === 'recommend_improvements' && mode.readOnly, 'Routes to read-only recommend_improvements');

  const mockGeminiJson = JSON.stringify({
    title: 'Perbaikan Penugasan PIC & Strategi',
    summary: 'Mengisi PIC kosong dan memperjelas strategi konten.',
    narrative: 'Berikut rekomendasi perbaikan berdasarkan audit Workflow Core.',
    changes: [
      {
        section: 'activities',
        fieldPath: 'proposal.activities[id=a1].pic',
        label: 'PIC — Hero Video Shooting',
        afterValue: 'Production Lead',
        reason: 'PIC masih TBD',
        evidence: 'Preflight WARN: PIC belum dikonfirmasi',
        expectedImpact: 'Menghilangkan hambatan eksekusi',
      },
    ],
  });
  const parsed = parsePhase3ProposalResponse(mockGeminiJson, p, 'recommend_improvements', 'id');
  assert(Boolean(parsed.proposal) && parsed.proposal!.status === 'pending', 'Staged ProposedChangeSet created with status=pending');
  assert(parsed.proposal!.items[0].beforeValue === 'TBD' && parsed.proposal!.items[0].afterValue === 'Production Lead', 'Accurate before/after preview');
  assert(JSON.stringify(p) === before, 'Authoritative project UNCHANGED before user approval');
}

// 4 & 5. Multi-Section Optimization & Clone Validation
console.log('\n4 & 5. Multi-Section Optimization & Clone Validation');
{
  const p = makeManualProject();
  const before = JSON.stringify(p);
  const q = 'Optimalkan timeline, tim, dan alokasi budget proyek ini';
  const intent = detectIntent(q, p);
  const mode = classifyOperatingMode(q, p, intent, false);
  assert(intent === 'analyze_or_chat' && mode.mode === 'optimize_project' && mode.readOnly, 'Routes to read-only optimize_project');

  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Multi-Section Optimization (Team + Budget + Timeline)',
    summary: 'Assigns missing PIC, rebalances budget, and adjusts end date.',
    items: [
      {
        section: 'activities',
        fieldPath: 'proposal.activities[id=a1].pic',
        label: 'PIC — Hero Video Shooting',
        afterValue: 'Andi (Producer)',
        reason: 'Resolve TBD PIC',
        evidence: 'Activity a1 PIC is TBD',
        expectedImpact: 'Clear ownership',
      },
      {
        section: 'budget',
        fieldPath: 'proposal.budget[id=b2].amount',
        label: 'Budget — Media',
        afterValue: 7_500_000,
        reason: 'Reallocate for stronger reach',
        evidence: 'Current media share 33%',
        expectedImpact: '+25% projected reach',
      },
      {
        section: 'timeline',
        fieldPath: 'proposal.endDate',
        label: 'Project End Date',
        afterValue: '2027-02-28',
        reason: 'Add review buffer',
        evidence: 'Tight post-production window',
        expectedImpact: 'Reduces delay risk',
      },
    ],
    lang: 'id',
  });
  assert(staged.items.length === 3, 'All 3 multi-section items staged');
  assert(staged.validationPreview.passCount + staged.validationPreview.warnCount + staged.validationPreview.failCount > 0, 'Clone validated via Workflow Core Preflight');
  assert(JSON.stringify(p) === before, 'Zero mutation during multi-section optimization staging');
}

// 6. ARAHKAN Strategic Anchor Protection
console.log('\n6. ARAHKAN Strategic Anchor Protection');
{
  const p = makeArahkanProject();
  const origRef = JSON.stringify(p.arahkanRef);

  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'recommendation',
    title: 'Modify ARAHKAN Locked Objective & KPI',
    summary: 'Tests ARAHKAN anchor protection.',
    items: [
      {
        section: 'assessment',
        fieldPath: 'assessment.objective',
        label: 'Project Objective',
        afterValue: 'Ubah fokus ke awareness saja',
        reason: 'Test override',
        evidence: 'Test',
        expectedImpact: 'Test',
      },
      {
        section: 'kpis',
        fieldPath: 'kpiTargets[id=ak1].target',
        label: 'Active Outlet Growth Target',
        afterValue: 10,
        reason: 'Lower target',
        evidence: 'Test',
        expectedImpact: 'Test',
      },
    ],
    lang: 'id',
  });

  assert(staged.requiresArahkanOverride === true, 'Detects ARAHKAN strategic anchor touch');
  assert(staged.items.every((it) => it.touchesArahkanAnchor === true), 'Flags both objective and locked KPI as ARAHKAN anchors');

  const blocked = applyProposedChangeSet(p, staged, { authorizeArahkanOverride: false, lang: 'id' });
  assert(!blocked.ok && blocked.blockedBy === 'arahkan_anchor', 'Refuses apply without explicit ARAHKAN override');

  const allowed = applyProposedChangeSet(p, staged, { authorizeArahkanOverride: true, lang: 'id' });
  assert(allowed.ok && allowed.nextProject?.assessment.objective === 'Ubah fokus ke awareness saja', 'Applies when explicitly authorized');
  assert(JSON.stringify(allowed.nextProject?.arahkanRef) === origRef, 'Original ARAHKAN provenance & decision history preserved verbatim');
}

// 7. Approved & Finalized Project Protection
console.log('\n7. Approved & Finalized Project Protection');
{
  const p = makeManualProject();
  // Cleanly satisfy mandatory fields so real Final Approval engine finalizes the document
  p.proposal.activities[0].pic = 'Andi';
  p.activities[0].pic = 'Andi';
  p.proposal.deliverables = p.proposal.deliverables!.map((d) => ({ ...d, pic: 'Andi', status: 'confirmed' as const }));
  p.kpiTargets[0] = {
    ...p.kpiTargets[0],
    status: 'confirmed',
    authority: 'user_confirmed',
    baseline: '0 views',
    period: 'Q2 2027',
  };
  p.assessment.problem = 'Awareness produk baru masih rendah.';
  p.assessment.audience = 'Profesional muda 25-35 tahun.';
  p.assessment.expectedOutcome = 'Meningkatkan awareness produk Q2 secara terukur.';
  p.assessment.includedScope = 'Produksi Hero Video dan Instagram Reels.';
  p.proposal.budget = p.proposal.budget.map((b) => ({ ...b, status: 'confirmed' as const, authority: 'user_confirmed' as const }));
  approveAllSafeItemsInPlace(p, 'Brand Manager');
  const finRes = finalizeProjectDocumentInPlace(p, 'Brand Manager');
  assert(finRes.ok, `Real finalizeProjectDocumentInPlace succeeded (${finRes.error || 'ok'})`);

  // Direct edit on finalized project must stage for approval instead of silently overwriting!
  const directOnFinal = tryDirectProjectEdit(p, 'Ubah budget Production menjadi Rp10.000.000', 'id');
  assert(directOnFinal.status === 'staged_for_approval', `Direct edit on finalized doc stages for approval (got ${directOnFinal.status})`);

  if (directOnFinal.status === 'staged_for_approval') {
    const blocked = applyProposedChangeSet(p, directOnFinal.proposal, { authorizeFinalizedEdit: false, lang: 'id' });
    assert(!blocked.ok && blocked.blockedBy === 'finalized_doc', 'Blocks finalized edit without explicit confirmation');

    const confirmed = applyProposedChangeSet(p, directOnFinal.proposal, { authorizeFinalizedEdit: true, lang: 'id' });
    assert(confirmed.ok && confirmed.nextProject?.proposal.budget[0].amount === 10_000_000, 'Applies finalized edit after explicit confirmation');
    assert(
      (confirmed.postFinalChangedSections || []).includes('budget'),
      `Detects post-final changed section for re-approval (got ${JSON.stringify(confirmed.postFinalChangedSections)})`,
    );
  }
}

// 9, 10, 11, 12. Apply, Reject, Safe Rollback, Conflict Detection & Revalidation
console.log('\n9-12. Apply, Reject, Safe Rollback & Conflict Detection');
{
  const p = makeManualProject();
  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Assign PIC & Update Media Budget',
    summary: 'Assigns Andi and sets media budget to 7M.',
    items: [
      {
        section: 'activities',
        fieldPath: 'proposal.activities[id=a1].pic',
        label: 'PIC — Hero Video Shooting',
        afterValue: 'Andi',
        reason: 'Fill TBD PIC',
        evidence: 'Missing PIC',
        expectedImpact: 'Clear owner',
      },
      {
        section: 'budget',
        fieldPath: 'proposal.budget[id=b2].amount',
        label: 'Budget — Media',
        afterValue: 7_000_000,
        reason: 'Boost reach',
        evidence: 'Media allocation',
        expectedImpact: 'Higher impressions',
      },
    ],
    lang: 'id',
  });

  // Reject test
  const rejected = rejectProposedChangeSet(staged, 'Not needed');
  assert(rejected.status === 'rejected', 'Reject sets status=rejected');
  const applyRejected = applyProposedChangeSet(p, rejected, { lang: 'id' });
  assert(!applyRejected.ok && applyRejected.blockedBy === 'status', 'Cannot apply a rejected proposal');

  // Apply test
  const applied = applyProposedChangeSet(p, staged, { lang: 'id' });
  assert(applied.ok && Boolean(applied.nextProject) && Boolean(applied.record), 'Apply succeeds and returns AppliedChangeRecord');

  // Simulate subsequent user edit to an UNRELATED field (owner -> 'Siti')
  const withUnrelatedUserEdit: Project = JSON.parse(JSON.stringify(applied.nextProject!));
  withUnrelatedUserEdit.owner = 'Siti';

  // Safe rollback must succeed AND preserve subsequent user edit on unrelated field!
  const rbSafe = rollbackAppliedChange(withUnrelatedUserEdit, applied.record!, 'id');
  assert(rbSafe.ok && Boolean(rbSafe.nextProject), 'Safe rollback succeeds when affected fields have no conflicts');
  assert(rbSafe.nextProject!.proposal.activities[0].pic === 'TBD', 'Rollback restores PIC to TBD');
  assert(rbSafe.nextProject!.proposal.budget[1].amount === 6_000_000, 'Rollback restores Media budget to 6,000,000');
  assert(rbSafe.nextProject!.owner === 'Siti', 'Rollback preserves subsequent user edit on unrelated field (owner=Siti)');
  assert(
    rbSafe.nextProject!.history.some((h) => h.text.en.startsWith('Rollback applied:')),
    'Rollback recorded as a new history event',
  );
  assert(Boolean(rbSafe.nextProject!.proposal.preflight), 'Workflow Core preflight re-run after rollback');

  // Conflict test: user subsequently edits one of the affected fields (Media budget -> 9,000,000)
  const withConflictingUserEdit: Project = JSON.parse(JSON.stringify(applied.nextProject!));
  withConflictingUserEdit.proposal.budget[1].amount = 9_000_000;
  const rbConflict = rollbackAppliedChange(withConflictingUserEdit, applied.record!, 'id');
  assert(!rbConflict.ok && (rbConflict.conflicts || []).length === 1, 'Refuses unsafe rollback when affected field was subsequently edited');
  assert(rbConflict.conflicts![0].fieldPath === 'proposal.budget[id=b2].amount', 'Reports exact conflicting field');
  assert(withConflictingUserEdit.proposal.budget[1].amount === 9_000_000, 'Never overwrites newer user data');
}

// 13. Company & Project Isolation
console.log('\n13. Company & Project Isolation');
{
  const projA = makeManualProject();
  const projB = newProject({ name: 'Other Company Project', department: 'Ops', companyId: 'comp-b' });
  const stagedA = stageAndValidateChangeSet({
    project: projA,
    kind: 'recommendation',
    title: 'Edit Proj A',
    summary: 'Update owner',
    items: [
      { section: 'team', fieldPath: 'owner', label: 'Owner', afterValue: 'Andi', reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });

  const crossProj = applyProposedChangeSet(projB, stagedA, { lang: 'id' });
  assert(!crossProj.ok && crossProj.blockedBy === 'isolation', 'Blocks applying proposal across different project/company');

  const appliedA = applyProposedChangeSet(projA, stagedA, { lang: 'id' });
  const crossRb = rollbackAppliedChange(projB, appliedA.record!, 'id');
  assert(!crossRb.ok, 'Blocks rolling back record across different project/company');
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
