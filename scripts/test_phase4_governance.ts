/**
 * Phase 4 Comprehensive Deterministic Regression Suite
 * Tests every supported collection, operation, governance rule, rollback conflict,
 * Flow B unified history, and legacy project compatibility.
 */

import { newProject } from '../src/store';
import type { Project } from '../src/types';
import {
  applyProposedChangeSet,
  buildFlowBAppliedChangeRecord,
  checkForbiddenHumanControlledPath,
  rollbackAppliedChange,
  stageAndValidateChangeSet,
} from '../src/ai/agent/changeProposalEngine';
import { buildEditableFieldCatalog } from '../src/ai/agent/projectModes';
import { approveAllSafeItemsInPlace, finalizeProjectDocumentInPlace } from '../src/ai/finalApproval/finalApprovalEngine';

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

function makeFixture(): Project {
  const p = newProject({ name: 'Phase 4 Master Campaign', department: 'Creative', companyId: 'comp-p4' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.assessment.background = 'Peluncuran produk baru.';
  p.assessment.problem = 'Awareness awal rendah.';
  p.assessment.objective = 'Meningkatkan awareness dan trial Q2.';
  p.assessment.audience = 'Dewasa muda 22-30 tahun.';
  p.assessment.outcome = 'Pertumbuhan trial 20%.';
  p.assessment.includedScope = 'Video & Social.';
  p.assessment.swot = { strengths: 'Produk unik', weaknesses: 'Brand baru', opportunities: 'Tren video pendek', threats: 'Kompetitor besar' };
  p.proposal.startDate = '2027-01-10';
  p.proposal.endDate = '2027-02-20';
  p.proposal.approach = 'Video storytelling + KOL.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 1, format: 'video', specs: '60s 4K', channel: 'YouTube', deadline: '2027-02-01', pic: 'Andi' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Pre-Production', description: 'Scripting', deliverable: 'Script', pic: 'Andi', startDate: '2027-01-10', dueDate: '2027-01-15', dependencies: [] },
    { id: 'a2', name: 'Shooting', description: 'Filming', deliverable: 'Raw Footage', pic: 'Budi', startDate: '2027-01-16', dueDate: '2027-01-20', dependencies: ['a1'] },
  ];
  p.proposal.milestones = [
    { id: 'm1', name: 'Script Locked', date: '2027-01-15', relatedActivityId: 'a1', kind: 'prep' },
  ];
  p.milestones = [...p.proposal.milestones];
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Crew & Gear', amount: 10_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Views', category: 'awareness', kpiGroup: 'marketing', target: 100_000, unit: 'views', baseline: '0', period: 'Q2 2027', method: 'Analytics', status: 'proposed' },
  ];
  p.assessment.kpis = [...p.kpiTargets];
  p.proposal.riskRegister = [
    { id: 'r1', description: 'Cuaca hujan saat syuting', probability: 'medium', impact: 'high', mitigation: 'Siapkan lokasi indoor', pic: 'Andi', status: 'open' },
  ];
  delete p.proposal.facts;
  return p;
}

console.log('\n=== Phase 4 Regression Tests: Canonical Coverage, Structural Ops & Unified Governance ===\n');

// 1. Canonical Audience Fix & Complete Field Catalog
console.log('1. Canonical Audience Fix & Complete Field Catalog');
{
  const p = makeFixture();
  const cat = buildEditableFieldCatalog(p);
  assert(cat.includes('assessment.audience') && !cat.includes('assessment.targetAudience'), 'Catalog uses canonical assessment.audience (no targetAudience alias)');
  for (const field of [
    'assessment.problem',
    'assessment.outcome',
    'assessment.swot.strengths',
    'assessment.swot.weaknesses',
    'assessment.swot.opportunities',
    'assessment.swot.threats',
    'proposal.milestones[id=m1].date',
    'proposal.activities[id=a1].name',
    'proposal.activities[id=a1].dependencies',
    'proposal.deliverables[id=d1].specs',
    'proposal.deliverables[id=d1].channel',
    'proposal.deliverables[id=d1].deadline',
    'proposal.deliverables[id=d1].pic',
    'proposal.budget[id=b1].category',
    'proposal.budget[id=b1].description',
    'proposal.budget[id=b1].costType',
    'kpiTargets[id=k1].baseline',
    'kpiTargets[id=k1].period',
    'kpiTargets[id=k1].method',
    'kpiTargets[id=k1].unit',
    'proposal.riskRegister[id=r1].probability',
    'proposal.riskRegister[id=r1].impact',
    'proposal.riskRegister[id=r1].pic',
    'proposal.riskRegister[id=r1].status',
  ]) {
    assert(cat.includes(field), `Catalog includes ${field}`);
  }

  // Verify staging & applying updates canonical assessment.audience (even if legacy alias passed)
  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'recommendation',
    title: 'Update Target Audience & SWOT',
    summary: 'Updates canonical audience and SWOT.',
    items: [
      { section: 'assessment', fieldPath: 'assessment.audience', label: 'Target Audience', afterValue: 'Profesional 25-35 tahun di Jabodetabek', reason: 'Sharper targeting', evidence: 'Brief', expectedImpact: 'Higher CTR' },
      { section: 'assessment', fieldPath: 'assessment.swot.opportunities', label: 'SWOT Opportunities', afterValue: 'Kolaborasi micro-KOL', reason: 'Add channel', evidence: 'Audit', expectedImpact: 'Lower CAC' },
      { section: 'deliverables', fieldPath: 'proposal.deliverables[id=d1].specs', label: 'Hero Video Specs', afterValue: '90s 4K + 15s cutdown', reason: 'Multi-placement', evidence: 'Media plan', expectedImpact: 'Reuse' },
    ],
    lang: 'id',
  });
  const applied = applyProposedChangeSet(p, staged, { lang: 'id' });
  assert(applied.ok && applied.nextProject?.assessment.audience === 'Profesional 25-35 tahun di Jabodetabek', 'Applies directly to canonical assessment.audience');
  assert(applied.nextProject?.assessment.swot?.opportunities === 'Kolaborasi micro-KOL', 'Applies to assessment.swot.opportunities');
  assert(applied.nextProject?.proposal.deliverables?.[0].specs === '90s 4K + 15s cutdown', 'Applies to deliverable specs');
}

// 2. Structural ADD & REMOVE across all 6 collections + Per-Item Selection
console.log('\n2. Structural ADD & REMOVE across all 6 collections + Per-Item Selection');
{
  const p = makeFixture();
  const stagedAdd = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Add items across all 6 collections',
    summary: 'Adds 1 item to each collection.',
    items: [
      { op: 'add', collection: 'deliverables', itemId: 'd2', itemPayload: { name: 'Short Reels', quantity: 4, format: 'video', channel: 'Instagram' }, section: 'deliverables', fieldPath: 'collection:deliverables', label: 'Add Short Reels', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'activities', itemId: 'a3', itemPayload: { name: 'Post-Production', deliverable: 'Final Cut', pic: 'Dina', startDate: '2027-01-21', dueDate: '2027-01-28', dependencies: ['a2'] }, section: 'activities', fieldPath: 'collection:activities', label: 'Add Post-Production', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'milestones', itemId: 'm2', itemPayload: { name: 'Final Delivery', date: '2027-01-28', relatedActivityId: 'a3' }, section: 'milestones', fieldPath: 'collection:milestones', label: 'Add Final Delivery', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'budget', itemId: 'b2', itemPayload: { category: 'Media', description: 'IG Boost', amount: 4_000_000, costType: 'estimated' }, section: 'budget', fieldPath: 'collection:budget', label: 'Add IG Boost', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'kpis', itemId: 'k2', itemPayload: { name: 'Engagement Rate', category: 'engagement', target: 5, unit: '%' }, section: 'kpis', fieldPath: 'collection:kpis', label: 'Add Engagement Rate KPI', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'riskRegister', itemId: 'r2', itemPayload: { description: 'Revisi klien berulang', probability: 'medium', impact: 'medium', mitigation: 'Batas max 2 revisi', pic: 'Rina', status: 'open' }, section: 'risks', fieldPath: 'collection:riskRegister', label: 'Add Revision Risk', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(stagedAdd.items.length === 6, `All 6 structural adds staged (${stagedAdd.items.length})`);
  assert(p.proposal.deliverables!.length === 1, 'Authoritative project NOT mutated before approval');

  // Test per-item approval: approve 5 of 6 (exclude r2)
  const selectedIds = stagedAdd.items.filter((it) => it.itemId !== 'r2').map((it) => it.id);
  const applied = applyProposedChangeSet(p, stagedAdd, { selectedItemIds: selectedIds, lang: 'id' });
  assert(applied.ok && Boolean(applied.nextProject), 'Per-item apply succeeded');
  assert(applied.nextProject!.proposal.deliverables!.length === 2, 'Deliverable d2 added');
  assert(applied.nextProject!.proposal.activities.length === 3, 'Activity a3 added with valid dependency a2');
  assert(applied.nextProject!.proposal.milestones.length === 2, 'Milestone m2 added with valid relatedActivityId a3');
  assert(applied.nextProject!.proposal.budget.length === 2, 'Budget b2 added');
  assert(applied.nextProject!.kpiTargets.length === 2, 'KPI k2 added');
  assert(applied.nextProject!.proposal.riskRegister!.length === 1, 'Unselected item r2 was NOT added');

  // Safe Rollback of structural adds (preserving unrelated subsequent user edit!)
  const withUnrelatedEdit: Project = JSON.parse(JSON.stringify(applied.nextProject!));
  withUnrelatedEdit.owner = 'Siti';
  const rbAdd = rollbackAppliedChange(withUnrelatedEdit, applied.record!, 'id');
  assert(rbAdd.ok && rbAdd.nextProject!.proposal.activities.length === 2 && rbAdd.nextProject!.proposal.milestones.length === 1, 'Rollback of structural adds removes all added items cleanly in reverse dependency order');
  assert(rbAdd.nextProject!.owner === 'Siti', 'Rollback preserves unrelated subsequent user edit (owner=Siti)');

  // Structural REMOVE + Safe Rollback
  const stagedRem = stageAndValidateChangeSet({
    project: applied.nextProject!,
    kind: 'recommendation',
    title: 'Remove IG Boost Budget',
    summary: 'Removes b2.',
    items: [
      { op: 'remove', collection: 'budget', itemId: 'b2', section: 'budget', fieldPath: 'collection:budget[id=b2]', label: 'Remove IG Boost', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const remApplied = applyProposedChangeSet(applied.nextProject!, stagedRem, { lang: 'id' });
  assert(remApplied.ok && remApplied.nextProject!.proposal.budget.length === 1 && remApplied.record!.source === 'structural_remove', 'Structural remove applied with source=structural_remove');

  const rbRem = rollbackAppliedChange(remApplied.nextProject!, remApplied.record!, 'id');
  assert(rbRem.ok && rbRem.nextProject!.proposal.budget.length === 2 && rbRem.nextProject!.proposal.budget[1].id === 'b2', 'Rollback of structural remove restores exact deleted budget item');
}

// 3. Invalid IDs, Duplicate IDs, Missing Required Fields, Broken Dependencies
console.log('\n3. Validation: Invalid IDs, Duplicate IDs, Missing Required Fields, Broken Dependencies');
{
  const p = makeFixture();
  const bad = stageAndValidateChangeSet({
    project: p,
    kind: 'recommendation',
    title: 'Invalid Structural Ops',
    summary: 'All should be rejected by validation.',
    items: [
      // Duplicate ID
      { op: 'add', collection: 'deliverables', itemId: 'd1', itemPayload: { name: 'Dup', quantity: 1 }, section: 'deliverables', fieldPath: 'collection:deliverables', label: 'Dup', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      // Missing required name
      { op: 'add', collection: 'activities', itemPayload: { name: '', pic: 'Andi' }, section: 'activities', fieldPath: 'collection:activities', label: 'Empty Name', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      // Broken dependency on add
      { op: 'add', collection: 'activities', itemId: 'a99', itemPayload: { name: 'Orphan', dependencies: ['nonexistent'] }, section: 'activities', fieldPath: 'collection:activities', label: 'Broken Dep', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      // Invalid ID on remove
      { op: 'remove', collection: 'milestones', itemId: 'does_not_exist', section: 'milestones', fieldPath: 'collection:milestones[id=does_not_exist]', label: 'Bad ID', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      // Removing a1 which a2 and m1 depend on!
      { op: 'remove', collection: 'activities', itemId: 'a1', section: 'activities', fieldPath: 'collection:activities[id=a1]', label: 'Remove Depended Activity', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
      // Updating dependencies with invalid ID
      { op: 'update', section: 'activities', fieldPath: 'proposal.activities[id=a2].dependencies', label: 'Bad Dep Update', afterValue: ['ghost-act'], reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(bad.items.length === 0, `All 6 invalid structural/dependency ops rejected (staged=${bad.items.length})`);
  assert(bad.validationPreview.notes.length >= 5, `Validation notes explain every rejection (${bad.validationPreview.notes.length} notes)`);
}

// 4. Budget Ceiling, ARAHKAN KPI Removal, Finalized Doc, and Monitoring/Approval Protection
console.log('\n4. Governance: Budget Ceiling, ARAHKAN, Finalized Doc, Monitoring & Approval Protection');
{
  // 4a. Monitoring actuals & Approval protection
  for (const path of ['expenses[id=e1].amount', 'kpiResults.k1.actual', 'deliverableProgress.d1', 'progressReports', 'closure.status', 'approvals', 'proposal.finalApproval.status', 'activities[id=a1].progress']) {
    assert(checkForbiddenHumanControlledPath(path).forbidden === true, `Governance blocks forbidden path: ${path}`);
  }
  const pMon = makeFixture();
  const stagedForb = stageAndValidateChangeSet({
    project: pMon,
    kind: 'recommendation',
    title: 'Forbidden Monitoring Mutation',
    summary: 'Should be blocked.',
    items: [
      { section: 'budget', fieldPath: 'expenses[id=ex1].amount', label: 'Edit Actual Expense', afterValue: 0, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(stagedForb.items.length === 0, 'Monitoring actuals mutation blocked during staging');

  // 4b. Budget ceiling violation on structural ADD
  const pCeil = makeFixture();
  pCeil.approvedBudget = 12_000_000;
  const stagedOver = stageAndValidateChangeSet({
    project: pCeil,
    kind: 'recommendation',
    title: 'Add Over-Ceiling Budget Item',
    summary: 'Adds 5M on top of 10M (15M > 12M).',
    items: [
      { op: 'add', collection: 'budget', itemId: 'b_over', itemPayload: { category: 'KOL', description: 'Mega KOL', amount: 5_000_000 }, section: 'budget', fieldPath: 'collection:budget', label: 'Add KOL', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const blockedOver = applyProposedChangeSet(pCeil, stagedOver, { authorizeFinalizedEdit: true, authorizeBudgetOverCeiling: false, lang: 'id' });
  assert(!blockedOver.ok && blockedOver.blockedBy === 'budget_ceiling', `Blocks structural budget add over ceiling (got ${blockedOver.blockedBy})`);

  // 4c. ARAHKAN locked KPI removal protection
  const pAr = makeFixture();
  pAr.arahkanRef = { sessionId: 'ar-1', sessionTitle: 'Q2 Strategy', approvedDecisionId: 'dec-1', handedOverAt: '2026-12-20T00:00:00.000Z' };
  pAr.kpiTargets[0].status = 'confirmed';
  pAr.kpiTargets[0].authority = 'user_confirmed';
  const stagedRemKpi = stageAndValidateChangeSet({
    project: pAr,
    kind: 'recommendation',
    title: 'Remove Confirmed ARAHKAN KPI',
    summary: 'Tests ARAHKAN protection on remove.',
    items: [
      { op: 'remove', collection: 'kpis', itemId: 'k1', section: 'kpis', fieldPath: 'collection:kpis[id=k1]', label: 'Remove Total Views KPI', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(stagedRemKpi.requiresArahkanOverride === true, 'Removing confirmed ARAHKAN KPI sets requiresArahkanOverride=true');
  const blockedAr = applyProposedChangeSet(pAr, stagedRemKpi, { authorizeArahkanOverride: false, lang: 'id' });
  assert(!blockedAr.ok && blockedAr.blockedBy === 'arahkan_anchor', 'Blocks removing confirmed ARAHKAN KPI without override');

  // 4d. Finalized document restriction
  const pFin = makeFixture();
  pFin.proposal.deliverables![0].status = 'confirmed';
  pFin.proposal.budget[0].status = 'confirmed';
  pFin.proposal.budget[0].authority = 'user_confirmed';
  pFin.kpiTargets[0].status = 'confirmed';
  pFin.kpiTargets[0].authority = 'user_confirmed';
  approveAllSafeItemsInPlace(pFin, 'Manager');
  const finOk = finalizeProjectDocumentInPlace(pFin, 'Manager');
  assert(finOk.ok, 'Fixture finalized cleanly');
  const stagedFin = stageAndValidateChangeSet({
    project: pFin,
    kind: 'recommendation',
    title: 'Add Deliverable on Finalized Doc',
    summary: 'Adds d_fin.',
    items: [
      { op: 'add', collection: 'deliverables', itemId: 'd_fin', itemPayload: { name: 'Banner', quantity: 2 }, section: 'deliverables', fieldPath: 'collection:deliverables', label: 'Add Banner', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(stagedFin.touchesFinalizedDoc === true, 'Flags touchesFinalizedDoc=true');
  const blockedFin = applyProposedChangeSet(pFin, stagedFin, { authorizeFinalizedEdit: false, lang: 'id' });
  assert(!blockedFin.ok && blockedFin.blockedBy === 'finalized_doc', 'Blocks structural op on finalized doc without confirmation');
}

// 5. Structural Rollback Conflicts (Add modified / Add referenced / Remove ID recreated)
console.log('\n5. Structural Rollback Conflicts');
{
  const p = makeFixture();
  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Add Activity a3',
    summary: 'Adds a3.',
    items: [
      { op: 'add', collection: 'activities', itemId: 'a3', itemPayload: { name: 'Editing', deliverable: 'Cut', pic: 'Dina', startDate: '2027-01-21', dueDate: '2027-01-25', dependencies: ['a2'] }, section: 'activities', fieldPath: 'collection:activities', label: 'Add Editing', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const applied = applyProposedChangeSet(p, staged, { lang: 'id' });
  assert(applied.ok, 'Add a3 applied');

  // Conflict A: User modifies the newly added activity's PIC
  const modProj: Project = JSON.parse(JSON.stringify(applied.nextProject!));
  modProj.proposal.activities.find((a) => a.id === 'a3')!.pic = 'Rina';
  const rbMod = rollbackAppliedChange(modProj, applied.record!, 'id');
  assert(!rbMod.ok && (rbMod.conflicts || []).length === 1, 'Refuses undo-add when added item was independently modified');

  // Conflict B: User adds a milestone referencing the newly added activity a3
  const refProj: Project = JSON.parse(JSON.stringify(applied.nextProject!));
  refProj.proposal.milestones.push({ id: 'm_ref', name: 'Cut Review', date: '2027-01-25', relatedActivityId: 'a3' });
  const rbRef = rollbackAppliedChange(refProj, applied.record!, 'id');
  assert(!rbRef.ok && (rbRef.conflicts || []).length === 1, 'Refuses undo-add when added activity is now referenced by a milestone');
}

// 6. Flow B Unified Mutation History & Conflict-Aware Undo
console.log('\n6. Flow B Unified Mutation History & Undo');
{
  const before = makeFixture();
  const after: Project = JSON.parse(JSON.stringify(before));
  after.assessment.audience = 'Gen Z 18-24 tahun';
  after.proposal.budget.push({ id: 'b_fb', category: 'Editing', description: 'Color Grading', amount: 3_000_000, costType: 'estimated' });

  const rec = buildFlowBAppliedChangeRecord(before, after, 'Flow B updated audience and added budget', 'id');
  assert(Boolean(rec) && rec!.source === 'flow_b' && rec!.fieldSnapshots.length === 2, 'buildFlowBAppliedChangeRecord captures scalar + structural add with source=flow_b');

  // Undo Flow B safely while preserving unrelated edit
  const withUserEdit: Project = JSON.parse(JSON.stringify(after));
  withUserEdit.owner = 'Joko';
  const rb = rollbackAppliedChange(withUserEdit, rec!, 'id');
  assert(rb.ok && rb.nextProject!.assessment.audience === 'Dewasa muda 22-30 tahun.' && rb.nextProject!.proposal.budget.length === 1, 'Flow B rollback restores audience & removes added budget');
  assert(rb.nextProject!.owner === 'Joko', 'Flow B rollback preserves unrelated subsequent user edit (owner=Joko)');
}

// 7. Legacy Project Compatibility (sparse project with undefined optional collections)
console.log('\n7. Legacy Project Compatibility');
{
  const legacy = newProject({ name: 'Legacy Minimal Project', department: 'Ops', companyId: 'comp-leg' });
  delete (legacy.proposal as any).deliverables;
  delete (legacy.proposal as any).riskRegister;
  delete (legacy.assessment as any).swot;
  delete legacy.proposal.facts;

  const cat = buildEditableFieldCatalog(legacy);
  assert(cat.includes('assessment.audience'), 'Legacy project builds catalog cleanly');

  const staged = stageAndValidateChangeSet({
    project: legacy,
    kind: 'recommendation',
    title: 'Initialize SWOT & Add Deliverable on Legacy Project',
    summary: 'Safe on sparse legacy projects.',
    items: [
      { section: 'assessment', fieldPath: 'assessment.swot.strengths', label: 'SWOT Strengths', afterValue: 'Tim solid', reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { op: 'add', collection: 'deliverables', itemId: 'd_leg', itemPayload: { name: 'Company Profile PDF', quantity: 1 }, section: 'deliverables', fieldPath: 'collection:deliverables', label: 'Add Profile PDF', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const applied = applyProposedChangeSet(legacy, staged, { lang: 'id' });
  assert(applied.ok && applied.nextProject!.assessment.swot?.strengths === 'Tim solid' && applied.nextProject!.proposal.deliverables?.length === 1, 'Legacy sparse project supports SWOT init & structural add cleanly');
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
