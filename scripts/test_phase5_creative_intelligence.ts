/**
 * Phase 5 Comprehensive Deterministic Regression Suite — Structured Creative Intelligence & Storyboard Alignment
 */
import { newProject } from '../src/store';
import type { Project, Storyboard } from '../src/types';
import { buildCompleteProjectContext } from '../src/ai/agent/context';
import {
  applyProposedChangeSet,
  checkForbiddenHumanControlledPath,
  rollbackAppliedChange,
  stageAndValidateChangeSet,
} from '../src/ai/agent/changeProposalEngine';
import { buildDeterministicAuditReport, buildEditableFieldCatalog } from '../src/ai/agent/projectModes';
import {
  approveAllSafeItemsInPlace,
  computeSectionFingerprints,
  detectPostFinalEdits,
  finalizeProjectDocumentInPlace,
} from '../src/ai/finalApproval/finalApprovalEngine';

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

function makeCreativeProject(): Project {
  const p = newProject({ name: 'Ramadan Visual Storytelling 2027', department: 'Creative', companyId: 'comp-p5' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.assessment.background = 'Meningkatkan relevansi brand saat Ramadan.';
  p.assessment.problem = 'Konten lama terlalu hard-sell.';
  p.assessment.objective = 'Meningkatkan awareness dan engagement Ramadan.';
  p.assessment.audience = 'Keluarga muda 25-38 tahun.';
  p.assessment.outcome = 'Engagement naik 30%.';
  p.assessment.includedScope = 'Hero Video & Reels.';
  p.proposal.startDate = '2027-02-01';
  p.proposal.endDate = '2027-03-15';
  p.proposal.approach = 'Pendekatan storytelling hangat bertema Kebersamaan Meja Makan dengan pilar Edukasi Resep.';
  p.proposal.rationale = 'Cerita keluarga mendorong share organik.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video 60s', quantity: 1, format: 'video', specs: '4K', channel: 'YouTube', deadline: '2027-02-20', pic: 'Andi', status: 'confirmed' },
    { id: 'd2', name: 'Reels Resep', quantity: 4, format: 'video', specs: '9:16', channel: 'Instagram', deadline: '2027-03-01', pic: 'Dina', status: 'confirmed' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Hero Video Shooting', description: 'Syuting utama', deliverable: 'Hero Video', pic: 'Andi', startDate: '2027-02-05', dueDate: '2027-02-07', dependencies: [] },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Crew', amount: 15_000_000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Views', category: 'awareness', kpiGroup: 'marketing', target: 200_000, unit: 'views', baseline: '50000', period: 'Ramadan 2027', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.assessment.kpis = [...p.kpiTargets];
  delete p.proposal.facts;
  return p;
}

function makeStoryboard(id: string, projectId: string, deliverableId?: string, sceneCount = 3): Storyboard {
  return {
    id,
    title: `SB ${id}`,
    description: 'Storyboard produksi utama untuk video kampanye.',
    companyId: 'comp-p5',
    projectId,
    deliverableId,
    createdBy: 'Rina',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    scenes: Array.from({ length: sceneCount }, (_, i) => ({
      id: `sc-${id}-${i + 1}`,
      timelineStart: `00:${String(i * 10).padStart(2, '0')}`,
      timelineEnd: `00:${String((i + 1) * 10).padStart(2, '0')}`,
      voiceOver: i === 0 ? 'Hangatnya momen berbuka bersama keluarga.' : '',
      description: i === 0 ? 'Wide shot meja makan keluarga saat senja.' : i === 1 ? 'Close up hidangan hangat.' : '',
      imageName: i === 0 ? 'frame_01.png' : undefined,
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    })),
  };
}

console.log('\n=== Phase 5 Regression Tests: Structured Creative Intelligence & Storyboard Alignment ===\n');

// 1. Optional Coexistence & Catalog Coverage (Legacy, Manual, ARAHKAN)
console.log('1. Optional Coexistence & Catalog Coverage');
{
  const p = makeCreativeProject();
  const cat = buildEditableFieldCatalog(p);
  assert(cat.includes('proposal.creativeStrategy.creativeConcept.bigIdea'), 'Catalog exposes creativeConcept.bigIdea');
  assert(cat.includes('proposal.creativeStrategy.creativeDirection.toneOfVoice'), 'Catalog exposes creativeDirection.toneOfVoice');
  assert(cat.includes('proposal.creativeStrategy.contentStrategy.channelRoles'), 'Catalog exposes contentStrategy.channelRoles');
  assert(cat.includes('proposal.creativeStrategy.productionRequirements.equipment'), 'Catalog exposes productionRequirements.equipment');
  assert(cat.includes('contentPillars'), 'Catalog documents contentPillars structural ops');

  // Legacy project without creativeStrategy works cleanly without migration
  const ctxLegacy = buildCompleteProjectContext(p, { lang: 'id' });
  assert(!ctxLegacy.includedSections.includes('creative_strategy'), 'Legacy project omits creative_strategy block when undefined');
  assert(ctxLegacy.text.includes('Kebersamaan Meja Makan'), 'Preserves proposal.approach narrative verbatim');
}

// 2. Content Pillar Structural Operations (Add, Update, Remove) & Provenance
console.log('\n2. Content Pillar Structural Operations & Provenance');
{
  const p = makeCreativeProject();
  const staged = stageAndValidateChangeSet({
    project: p,
    kind: 'optimization',
    title: 'Initialize Creative Strategy & Add Content Pillar',
    summary: 'Adds concept, direction, and a pillar linked to d2.',
    items: [
      { section: 'strategy', fieldPath: 'proposal.creativeStrategy.creativeConcept.bigIdea', label: 'Big Idea', afterValue: 'Kebersamaan Meja Makan', reason: 'r', evidence: 'e', expectedImpact: 'i' },
      { section: 'strategy', fieldPath: 'proposal.creativeStrategy.creativeDirection.toneOfVoice', label: 'Tone of Voice', afterValue: 'Hangat & autentik', reason: 'r', evidence: 'e', expectedImpact: 'i' },
      {
        op: 'add',
        collection: 'contentPillars',
        itemId: 'pl1',
        itemPayload: { name: 'Edukasi Resep', purpose: 'Inspirasi menu berbuka', keyMessage: 'Masak praktis 15 menit', channels: ['Instagram'], linkedDeliverableIds: ['d2'] },
        section: 'strategy',
        fieldPath: 'collection:contentPillars',
        label: 'Add Pillar: Edukasi Resep',
        afterValue: null,
        reason: 'r',
        evidence: 'e',
        expectedImpact: 'i',
      },
    ],
    lang: 'id',
  });
  assert(staged.items.length === 3, 'All 3 creative strategy + pillar items staged');
  assert(!p.proposal.creativeStrategy, 'Original project untouched before approval');

  const applied = applyProposedChangeSet(p, staged, { lang: 'id' });
  assert(applied.ok && applied.nextProject!.proposal.creativeStrategy?.contentPillars?.length === 1, 'Pillar pl1 added on apply');
  assert(applied.nextProject!.proposal.creativeStrategy!.contentPillars![0].status === 'proposed', 'AI-added pillar preserves status="proposed" (never silently confirmed)');
  assert(applied.nextProject!.proposal.approach === p.proposal.approach, 'proposal.approach preserved untouched alongside creativeStrategy');

  // Update pillar name & rollback
  const stagedUpd = stageAndValidateChangeSet({
    project: applied.nextProject!,
    kind: 'recommendation',
    title: 'Refine Pillar Key Message',
    summary: 'Updates pl1 keyMessage.',
    items: [
      { section: 'strategy', fieldPath: 'proposal.creativeStrategy.contentPillars[id=pl1].keyMessage', label: 'Pillar Key Message', afterValue: 'Resep keluarga praktis 15 menit', reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const updApplied = applyProposedChangeSet(applied.nextProject!, stagedUpd, { lang: 'id' });
  assert(updApplied.ok && updApplied.nextProject!.proposal.creativeStrategy!.contentPillars![0].keyMessage === 'Resep keluarga praktis 15 menit', 'Pillar update applied');

  const rbUpd = rollbackAppliedChange(updApplied.nextProject!, updApplied.record!, 'id');
  assert(rbUpd.ok && rbUpd.nextProject!.proposal.creativeStrategy!.contentPillars![0].keyMessage === 'Masak praktis 15 menit', 'Pillar update rollback restored exact prior keyMessage');

  // Remove pillar & rollback
  const stagedRem = stageAndValidateChangeSet({
    project: applied.nextProject!,
    kind: 'recommendation',
    title: 'Remove Pillar pl1',
    summary: 'Removes pl1.',
    items: [
      { op: 'remove', collection: 'contentPillars', itemId: 'pl1', section: 'strategy', fieldPath: 'collection:contentPillars[id=pl1]', label: 'Remove Edukasi Resep', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  const remApplied = applyProposedChangeSet(applied.nextProject!, stagedRem, { lang: 'id' });
  assert(remApplied.ok && remApplied.nextProject!.proposal.creativeStrategy!.contentPillars!.length === 0, 'Pillar remove applied');
  const rbRem = rollbackAppliedChange(remApplied.nextProject!, remApplied.record!, 'id');
  assert(rbRem.ok && rbRem.nextProject!.proposal.creativeStrategy!.contentPillars!.length === 1, 'Pillar remove rollback restored pl1 safely');
}

// 3. Relationship Validation (Invalid Deliverable IDs & Referential Integrity on Remove)
console.log('\n3. Relationship Validation');
{
  const p = makeCreativeProject();
  p.proposal.creativeStrategy = {
    contentPillars: [
      { id: 'pl1', name: 'Edukasi Resep', purpose: 'Inspirasi', keyMessage: 'Praktis', linkedDeliverableIds: ['d2'], status: 'proposed' },
    ],
  };

  // Reject adding pillar with nonexistent deliverable ID
  const badAdd = stageAndValidateChangeSet({
    project: p,
    kind: 'recommendation',
    title: 'Bad Pillar Link',
    summary: 'Invalid deliverable ID.',
    items: [
      { op: 'add', collection: 'contentPillars', itemId: 'pl_bad', itemPayload: { name: 'Ghost', purpose: 'p', keyMessage: 'k', linkedDeliverableIds: ['nonexistent_d'] }, section: 'strategy', fieldPath: 'collection:contentPillars', label: 'Bad Pillar', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(badAdd.items.length === 0 && badAdd.validationPreview.notes.some((n) => /nonexistent_d/.test(n)), 'Rejects adding Content Pillar with invalid linkedDeliverableIds');

  // Reject removing deliverable d2 while pl1 still references it!
  const badRemDeliv = stageAndValidateChangeSet({
    project: p,
    kind: 'recommendation',
    title: 'Remove Referenced Deliverable',
    summary: 'Should fail referential check.',
    items: [
      { op: 'remove', collection: 'deliverables', itemId: 'd2', section: 'deliverables', fieldPath: 'collection:deliverables[id=d2]', label: 'Remove d2', afterValue: null, reason: 'r', evidence: 'e', expectedImpact: 'i' },
    ],
    lang: 'id',
  });
  assert(badRemDeliv.items.length === 0 && badRemDeliv.validationPreview.notes.some((n) => /Edukasi Resep/.test(n)), 'Refuses removing deliverable still referenced by Content Pillar');
}

// 4. Storyboard Read-Only Context, Multiple Storyboards per Deliverable & Mutation Guard
console.log('\n4. Storyboard Read-Only Context & Mutation Guard');
{
  const p = makeCreativeProject();
  const sb1 = makeStoryboard('sb1', p.id, 'd1', 12); // >8 scenes to test bounded context!
  const sb2 = makeStoryboard('sb2', p.id, 'd1', 2);  // second storyboard referencing same deliverable d1!
  const ctx = buildCompleteProjectContext(p, { lang: 'id', storyboards: [sb1, sb2] });
  assert(ctx.includedSections.includes('storyboards'), 'Storyboards section included');
  assert(ctx.text.includes('Hero Video 60s (d1)') && ctx.text.includes('SB sb1') && ctx.text.includes('SB sb2'), 'Supports multiple storyboards referencing the same deliverable');
  assert(ctx.text.includes('Hangatnya momen berbuka bersama keluarga.') && ctx.text.includes('frame_01.png'), 'Includes stored voiceOver, description, and visual frame availability');
  assert(ctx.text.includes('omitted to respect context budget'), 'Respects bounded storyboard scene context budget');
  assert(checkForbiddenHumanControlledPath('storyboards[id=sb1].title').forbidden === true, 'Blocks AI storyboard mutation (read-only in Phase 5)');
}

// 5. Deterministic Creative Intelligence Audit & Narrative Divergence Detection
console.log('\n5. Deterministic Creative Intelligence Audit & Narrative Divergence');
{
  const p = makeCreativeProject();
  p.proposal.creativeStrategy = {
    creativeConcept: { bigIdea: 'Futuristic Cyberpunk Neon', status: 'proposed' }, // diverges from proposal.approach!
    contentPillars: [
      { id: 'pl_broken', name: 'Pilar Promo Kilat', purpose: 'Sales', keyMessage: 'Diskon', linkedDeliverableIds: ['deleted_d99'], status: 'proposed' },
      { id: 'pl_empty', name: 'Pilar Testimoni', purpose: 'Trust', keyMessage: 'Ulasan', linkedDeliverableIds: [], status: 'proposed' },
    ],
  };
  const sbBroken = makeStoryboard('sb_broken', p.id, 'missing_deliv_x', 3);

  const audit = buildDeterministicAuditReport(p, 'id', [sbBroken]);
  assert(audit.findings.some((f) => f.severity === 'HIGH' && /Pilar Promo Kilat/.test(f.finding)), 'Audit flags broken pillar-to-deliverable reference (HIGH)');
  assert(audit.findings.some((f) => f.severity === 'MEDIUM' && /Pilar Testimoni/.test(f.finding)), 'Audit flags pillar with 0 supporting deliverables (MEDIUM)');
  assert(audit.findings.some((f) => f.section === 'deliverables' && f.severity === 'LOW'), 'Audit flags unaligned deliverables (LOW)');
  assert(audit.findings.some((f) => f.severity === 'MEDIUM' && /proposal\.approach/.test(f.finding)), 'Audit detects narrative vs structured strategy divergence (MEDIUM) without overwriting either');
  assert(audit.findings.some((f) => f.severity === 'HIGH' && /sb_broken/.test(f.finding)), 'Audit flags storyboard linked to missing deliverable (HIGH)');
  assert(audit.findings.some((f) => f.section === 'storyboards' && f.severity === 'LOW'), 'Audit flags incomplete storyboard scenes (LOW)');
  assert(audit.findings.some((f) => /Production Requirements/.test(f.finding)), 'Audit flags missing productionRequirements when shooting activity exists');

  // Verify non-production minimal project does NOT get false-positive productionRequirements error
  const minimal = newProject({ name: 'Minimal Text Report', department: 'Admin', companyId: 'comp-p5' });
  const minAudit = buildDeterministicAuditReport(minimal, 'id', []);
  assert(!minAudit.findings.some((f) => /Production Requirements/.test(f.finding)), 'Does NOT flag missing productionRequirements on non-production project');
}

// 6. Final Approval Strategy Fingerprint (Backward Compatibility + Post-Final Detection)
console.log('\n6. Final Approval Strategy Fingerprint');
{
  const p = makeCreativeProject();
  const fpBefore = computeSectionFingerprints(p);
  approveAllSafeItemsInPlace(p, 'Manager');
  const fin = finalizeProjectDocumentInPlace(p, 'Manager');
  assert(fin.ok, 'Finalizes legacy project cleanly');
  assert(detectPostFinalEdits(p).length === 0, 'Zero post-final edits immediately after finalization');

  // Adding creativeStrategy post-final MUST trigger post-final strategy re-approval!
  p.proposal.creativeStrategy = { creativeConcept: { bigIdea: 'Updated Post-Final Idea', status: 'proposed' } };
  const fpAfter = computeSectionFingerprints(p);
  assert(fpAfter.strategy !== fpBefore.strategy, 'Strategy fingerprint changes when creativeStrategy is modified');
  assert(detectPostFinalEdits(p).includes('strategy'), 'detectPostFinalEdits flags "strategy" for re-approval');
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
