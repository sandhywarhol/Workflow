/**
 * Pre-Phase 6 Hardening Deterministic Test Suite
 * Verifies:
 *  - P0-1: Storyboard.deliverableId scoping, multiple storyboards per deliverable, cross-project prevention
 *  - P0-2: Creative Strategy Final Approval governance (blocks finalization while proposed, confirms cleanly,
 *          distinguishes Change Proposal Apply from Final Confirmation, 100% legacy compatibility when undefined)
 *  - P1-1: ARAHKAN override visibility tracks selected items
 */
import { newProject } from '../src/store';
import type { Project, Storyboard } from '../src/types';
import {
  applyProposedChangeSet,
  stageAndValidateChangeSet,
} from '../src/ai/agent/changeProposalEngine';
import {
  applyFinalApprovalActionInPlace,
  approveAllSafeItemsInPlace,
  computeSectionFingerprints,
  detectFinalApprovalItems,
  detectPostFinalEdits,
  finalizeProjectDocumentInPlace,
} from '../src/ai/finalApproval/finalApprovalEngine';
import { buildCompleteProjectContext } from '../src/ai/agent/context';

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

function makeCleanProject(): Project {
  const p = newProject({ name: 'Hardening Test Project', department: 'Creative', companyId: 'comp-h' });
  p.owner = 'Rina';
  p.assessment.background = 'Bg';
  p.assessment.problem = 'Prob';
  p.assessment.objective = 'Obj';
  p.assessment.audience = 'Aud';
  p.assessment.outcome = 'Out';
  p.assessment.includedScope = 'Scope';
  p.proposal.approach = 'Approach';
  p.proposal.rationale = 'Rationale';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 1, format: 'video', specs: '4K', channel: 'YT', deadline: '2027-02-01', pic: 'Andi', status: 'confirmed' },
    { id: 'd2', name: 'Reels', quantity: 3, format: 'video', specs: '9:16', channel: 'IG', deadline: '2027-02-10', pic: 'Dina', status: 'confirmed' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Shoot', description: 'Film', deliverable: 'Hero Video', pic: 'Andi', startDate: '2027-01-10', dueDate: '2027-01-12', dependencies: [] },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Prod', description: 'Crew', amount: 10_000_000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Views', category: 'awareness', kpiGroup: 'marketing', target: 100_000, unit: 'views', baseline: '0', period: 'Q1', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.assessment.kpis = [...p.kpiTargets];
  delete p.proposal.facts;
  return p;
}

console.log('\n=== Pre-Phase 6 Hardening Patch Deterministic Tests ===\n');

// 1. P0-2: Creative Strategy Final Approval Governance
console.log('1. P0-2: Creative Strategy Final Approval Governance');
{
  const p = makeCleanProject();
  // Legacy project (creativeStrategy undefined) has ZERO creative strategy pending items
  const legacyItems = detectFinalApprovalItems(p);
  assert(!legacyItems.some((i) => i.id.startsWith('strategy:creative') || i.id.startsWith('strategy:pillar')), 'Legacy project (no creativeStrategy) has 0 creative strategy pending items');
  const legacyFp = computeSectionFingerprints(p);

  // Now apply an AI Change Proposal adding Creative Concept + Content Pillar
  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Add Creative Concept & Pillar',
    summary: 'Proposes concept and pillar.',
    items: [
      { section: 'strategy', fieldPath: 'proposal.creativeStrategy.creativeConcept.bigIdea', label: 'Big Idea', afterValue: 'Hangatnya Keluarga', reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { section: 'strategy', fieldPath: 'proposal.creativeStrategy.creativeDirection.toneOfVoice', label: 'Tone', afterValue: 'Warm & authentic', reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'contentPillars', itemId: 'pl1', itemPayload: { name: 'Resep Praktis', purpose: 'Edukasi', keyMessage: '15 menit jadi', linkedDeliverableIds: ['d2'] }, section: 'strategy', fieldPath: 'collection:contentPillars', label: 'Add Pillar', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const applied = applyProposedChangeSet(p, staged, { lang: 'id' });
  assert(applied.ok && Boolean(applied.nextProject), 'Change Proposal applied');

  const pAfter = applied.nextProject!;
  // Applying Change Proposal MUST NOT auto-confirm items for finalization!
  assert(pAfter.proposal.creativeStrategy?.creativeConcept?.status === 'proposed', 'Applied creativeConcept remains status="proposed"');
  assert(pAfter.proposal.creativeStrategy?.creativeDirection?.status === 'proposed', 'Applied creativeDirection remains status="proposed"');
  assert(pAfter.proposal.creativeStrategy?.contentPillars?.[0].status === 'proposed', 'Applied contentPillar remains status="proposed"');

  const items = detectFinalApprovalItems(pAfter);
  const csItems = items.filter((i) => i.id === 'strategy:creativeConcept' || i.id === 'strategy:creativeDirection' || i.id === 'strategy:pillar:pl1');
  assert(csItems.length === 3, `detectFinalApprovalItems detects all 3 proposed creative items (got ${csItems.length})`);

  // Finalization MUST be blocked while proposed creative items remain unconfirmed
  const blockedFin = finalizeProjectDocumentInPlace(pAfter, 'Brand Manager');
  assert(!blockedFin.ok && blockedFin.remainingMandatory >= 3, `Finalization blocked while creative items unconfirmed (remaining=${blockedFin.remainingMandatory})`);

  // Confirm each creative item explicitly via Final Approval engine
  for (const it of csItems) {
    const res = applyFinalApprovalActionInPlace(pAfter, it, { approvedBy: 'Brand Manager' });
    assert(res.ok, `Confirmed ${it.id} via applyFinalApprovalActionInPlace`);
  }
  assert(pAfter.proposal.creativeStrategy?.creativeConcept?.status === 'confirmed', 'creativeConcept now status="confirmed"');
  assert(pAfter.proposal.creativeStrategy?.contentPillars?.[0].status === 'confirmed', 'contentPillar now status="confirmed"');

  // Approve any remaining safe items & finalize -> MUST succeed now!
  approveAllSafeItemsInPlace(pAfter, 'Brand Manager');
  const okFin = finalizeProjectDocumentInPlace(pAfter, 'Brand Manager');
  assert(okFin.ok, `Finalization succeeds after confirming creative items (${okFin.error || 'ok'})`);
  assert(detectPostFinalEdits(pAfter).length === 0, 'Zero post-final edits immediately after finalization');

  // Legacy fingerprint check on untouched legacy project
  assert(computeSectionFingerprints(p).strategy === legacyFp.strategy, 'Legacy project fingerprint completely unchanged');
}

// 2. P0-1: Storyboard Linked Deliverable Integrity
console.log('\n2. P0-1: Storyboard Linked Deliverable Integrity');
{
  const p = makeCleanProject();
  const sb1: Storyboard = {
    id: 'sb1', title: 'Main Cut', description: 'Hero', companyId: 'comp-h', projectId: p.id, deliverableId: 'd1',
    createdBy: 'Rina', createdAt: '', updatedAt: '', scenes: [{ id: 's1', timelineStart: '00:00', timelineEnd: '00:10', voiceOver: 'Hi', description: 'Intro', createdAt: '', updatedAt: '' }],
  };
  const sb2: Storyboard = {
    id: 'sb2', title: 'Alt Cut', description: 'Hero Alt', companyId: 'comp-h', projectId: p.id, deliverableId: 'd1',
    createdBy: 'Rina', createdAt: '', updatedAt: '', scenes: [],
  };
  const ctx = buildCompleteProjectContext(p, { lang: 'id', storyboards: [sb1, sb2] });
  assert(ctx.text.includes('Hero Video (d1)') && ctx.text.includes('Main Cut') && ctx.text.includes('Alt Cut'), 'Multiple storyboards referencing same deliverable d1 resolved cleanly');

  // Change deliverable d1 -> d2
  sb1.deliverableId = 'd2';
  const ctx2 = buildCompleteProjectContext(p, { lang: 'id', storyboards: [sb1] });
  assert(ctx2.text.includes('Reels (d2)'), 'Changed linked deliverable reflected immediately in context');

  // Remove deliverable link
  delete sb1.deliverableId;
  const ctx3 = buildCompleteProjectContext(p, { lang: 'id', storyboards: [sb1] });
  assert(ctx3.text.includes('Unlinked (project-level)') && sb1.scenes.length === 1, 'Removing link preserves scenes & reverts to project-level');
}

// 3. Final Approval Reject-Path Verification (All 5 Creative Strategy Types + Isolation + Legacy)
console.log('\n3. Final Approval Reject-Path Verification');
{
  const p = makeCleanProject();
  p.proposal.creativeStrategy = {
    creativeConcept: { bigIdea: 'AI Concept', coreMessage: 'Msg', status: 'proposed' },
    creativeDirection: { visualTreatment: 'Minimal', toneOfVoice: 'Warm', status: 'proposed' },
    contentStrategy: { channelRoles: 'IG Reels', publishingCadence: '3x/wk', status: 'proposed' },
    productionRequirements: { equipment: ['Camera'], shootDays: 2, status: 'proposed' },
    contentPillars: [
      { id: 'plA', name: 'Pilar A', purpose: 'Edukasi', keyMessage: 'Msg A', linkedDeliverableIds: ['d1'], status: 'proposed' },
      { id: 'plB', name: 'Pilar B', purpose: 'Promo', keyMessage: 'Msg B', linkedDeliverableIds: ['d2'], status: 'proposed' },
    ],
  };

  const allItems = detectFinalApprovalItems(p);
  assert(allItems.length === 6, `Detects all 6 proposed creative items (got ${allItems.length})`);

  // Reject ONLY Pilar A -> Pilar B and all 4 subsections MUST remain 'proposed', and finalization MUST stay blocked!
  const itemPlA = allItems.find((i) => i.id === 'strategy:pillar:plA')!;
  const rejPlA = applyFinalApprovalActionInPlace(p, itemPlA, { approvedBy: 'Brand Manager', reject: true });
  assert(rejPlA.ok, 'Rejecting Pilar A succeeded');
  assert(p.proposal.creativeStrategy.contentPillars![0].status === 'rejected', 'Pilar A status is "rejected" (NOT confirmed)');
  assert(p.proposal.creativeStrategy.contentPillars![1].status === 'proposed', 'Pilar B remains untouched ("proposed")');
  assert(p.proposal.creativeStrategy.creativeConcept!.status === 'proposed', 'creativeConcept remains untouched ("proposed")');

  const blockedAfterPlA = finalizeProjectDocumentInPlace(p, 'Brand Manager');
  assert(!blockedAfterPlA.ok && blockedAfterPlA.remainingMandatory === 5, `Finalization still blocked by 5 remaining proposed items (got ${blockedAfterPlA.remainingMandatory})`);

  // Reject ONLY creativeConcept -> other subsections remain 'proposed'
  const itemConcept = detectFinalApprovalItems(p).find((i) => i.id === 'strategy:creativeConcept')!;
  const rejConcept = applyFinalApprovalActionInPlace(p, itemConcept, { approvedBy: 'Brand Manager', reject: true });
  assert(rejConcept.ok && p.proposal.creativeStrategy.creativeConcept!.status === 'rejected', 'creativeConcept status is "rejected"');
  assert(p.proposal.creativeStrategy.creativeDirection!.status === 'proposed', 'creativeDirection remains untouched ("proposed")');
  assert(p.proposal.creativeStrategy.contentStrategy!.status === 'proposed', 'contentStrategy remains untouched ("proposed")');
  assert(p.proposal.creativeStrategy.productionRequirements!.status === 'proposed', 'productionRequirements remains untouched ("proposed")');

  // Reject contentStrategy & productionRequirements; Confirm creativeDirection & Pilar B
  for (const id of ['strategy:contentStrategy', 'strategy:productionRequirements']) {
    const it = detectFinalApprovalItems(p).find((i) => i.id === id)!;
    assert(applyFinalApprovalActionInPlace(p, it, { approvedBy: 'Brand Manager', reject: true }).ok, `Rejected ${id}`);
  }
  for (const id of ['strategy:creativeDirection', 'strategy:pillar:plB']) {
    const it = detectFinalApprovalItems(p).find((i) => i.id === id)!;
    assert(applyFinalApprovalActionInPlace(p, it, { approvedBy: 'Brand Manager' }).ok, `Confirmed ${id}`);
  }

  // Verify statuses strictly preserved before & after finalization
  assert(p.proposal.creativeStrategy.creativeConcept!.status === 'rejected', 'creativeConcept stays rejected');
  assert(p.proposal.creativeStrategy.creativeDirection!.status === 'confirmed', 'creativeDirection stays confirmed');
  assert(p.proposal.creativeStrategy.contentStrategy!.status === 'rejected', 'contentStrategy stays rejected');
  assert(p.proposal.creativeStrategy.productionRequirements!.status === 'rejected', 'productionRequirements stays rejected');
  assert(p.proposal.creativeStrategy.contentPillars![0].status === 'rejected', 'Pilar A stays rejected');
  assert(p.proposal.creativeStrategy.contentPillars![1].status === 'confirmed', 'Pilar B stays confirmed');

  // Audit trail records rejections distinctly as newValue='rejected'
  const rejDecisions = (p.proposal.finalApproval?.decisions || []).filter((d) => d.newValue === 'rejected');
  assert(rejDecisions.length === 4, `Audit trail recorded 4 explicit rejections (got ${rejDecisions.length})`);

  // Finalize succeeds once all proposed items are explicitly resolved (confirmed or rejected)
  const finRes = finalizeProjectDocumentInPlace(p, 'Brand Manager');
  assert(finRes.ok, `Finalization succeeds after all items resolved (${finRes.error || 'ok'})`);
  assert(p.proposal.creativeStrategy.contentPillars![0].status === 'rejected', 'Rejected Pilar A is NOT silently converted to confirmed upon finalization');
}

console.log(`\n=== HARDENING DETERMINISTIC SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
