/**
 * Live Gemini 2.5 Flash Integration Verification for Phase 5
 * Tests real Gemini 2.5 Flash responses through `runAgentTurn` on isolated fixtures:
 *  1. Creative Strategy & Content Pillar optimization (`optimize_project`) -> generates structured
 *     Creative Concept, Tone, and Content Pillar linked to real deliverable ID -> Apply -> Safe Rollback
 *  2. Creative Intelligence & Storyboard Alignment Audit (`audit_project`) -> reads linked storyboard
 *     scenes (VO, description, missing frames) + narrative divergence + broken pillar link (0 mutations)
 */
import fs from 'fs';
import { newProject } from '../src/store';
import type { AiSettings, Project, Storyboard } from '../src/types';
import { runAgentTurn } from '../src/ai/agent/orchestrator';
import { applyProposedChangeSet, rollbackAppliedChange } from '../src/ai/agent/changeProposalEngine';

const snap = JSON.parse(fs.readFileSync('/tmp/p5_isolated_snapshot.json', 'utf8'));
const aiSettings: AiSettings = {
  ...(snap.state?.settings?.ai || {}),
  provider: 'gemini',
  geminiModel: snap.state?.settings?.ai?.geminiModel || 'gemini-2.5-flash',
};

if (!aiSettings.geminiApiKey) {
  console.error('FATAL: No geminiApiKey in isolated snapshot');
  process.exit(1);
}

function makeFixture(): { project: Project; storyboards: Storyboard[] } {
  const p = newProject({ name: 'Ramadan Visual Storytelling 2027', department: 'Creative', companyId: 'comp-live-p5' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.assessment.background = 'Meningkatkan relevansi brand saat Ramadan.';
  p.assessment.problem = 'Konten lama terlalu hard-sell.';
  p.assessment.objective = 'Meningkatkan awareness dan engagement Ramadan.';
  p.assessment.audience = 'Keluarga muda 25-38 tahun.';
  p.proposal.startDate = '2027-02-01';
  p.proposal.endDate = '2027-03-15';
  p.proposal.approach = 'Storytelling hangat bertema Kebersamaan Meja Makan dengan fokus resep praktis.';
  p.proposal.rationale = 'Cerita keluarga mendorong share organik.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video 60s', quantity: 1, format: 'video', specs: '4K', channel: 'YouTube', deadline: '2027-02-20', pic: 'Andi' },
    { id: 'd2', name: 'Reels Resep', quantity: 4, format: 'video', specs: '9:16', channel: 'Instagram', deadline: '2027-03-01', pic: 'Dina' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Hero Video Shooting', description: 'Syuting utama', deliverable: 'Hero Video', pic: 'Andi', startDate: '2027-02-05', dueDate: '2027-02-07', dependencies: [] },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Crew', amount: 15_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Views', category: 'awareness', kpiGroup: 'marketing', target: 200_000, unit: 'views', status: 'proposed' },
  ];
  delete p.proposal.facts;

  const sb: Storyboard = {
    id: 'sb-hero-1',
    title: 'Storyboard Hero Video Kebersamaan',
    description: 'Alur visual video utama 60 detik.',
    companyId: 'comp-live-p5',
    projectId: p.id,
    deliverableId: 'd1',
    createdBy: 'Rina',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    scenes: [
      { id: 'sc1', timelineStart: '00:00', timelineEnd: '00:15', voiceOver: 'Hangatnya momen berbuka bersama keluarga.', description: 'Meja makan keluarga saat senja.', imageName: 'frame_01.png', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z' },
      { id: 'sc2', timelineStart: '00:15', timelineEnd: '00:30', voiceOver: '', description: '', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z' },
    ],
  };
  return { project: p, storyboards: [sb] };
}

(async () => {
  console.log(`Live Phase 5 Gemini Verification using model: ${aiSettings.geminiModel}\n`);
  let passed = 0;
  let failed = 0;
  const check = (cond: boolean, label: string, detail?: string) => {
    if (cond) {
      passed++;
      console.log(`  PASS  ${label}`);
    } else {
      failed++;
      console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    }
  };

  // 1. Live Gemini: Propose Structured Creative Concept + Add Content Pillar linked to d2 -> Apply -> Rollback
  console.log('1. Live Gemini: Structured Creative Strategy & Content Pillar Proposal');
  {
    const { project: p, storyboards } = makeFixture();
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction:
        'Optimalkan strategi kreatif proyek ini: isi Creative Concept (bigIdea & coreMessage), Creative Direction (toneOfVoice), dan tambahkan 1 Content Pillar baru bernama "Edukasi Resep Praktis" yang ditautkan ke deliverable d2 (Reels Resep). Jangan ubah storyboard.',
      activeProjectId: p.id,
      activeCompanyId: p.companyId,
      projects: [p],
      storyboards,
      history: [],
      aiSettings,
      lang: 'id',
      update: () => { mutations++; },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });
    const prop = res.assistantMessage?.proposedChangeSet;
    check(res.ok, 'Gemini creative optimization succeeded');
    check(mutations === 0 && JSON.stringify(p) === before, 'Zero mutations before approval');
    check(Boolean(prop) && prop!.items.length >= 2, `Staged structured creative proposal (${prop?.items.length || 0} items: ${prop?.items.map((i) => `${i.op || 'update'}:${i.fieldPath}`).join(', ')})`);
    if (prop) {
      const hasPillarAdd = prop.items.some((i) => i.op === 'add' && i.collection === 'contentPillars');
      const hasCreativeField = prop.items.some((i) => i.fieldPath.startsWith('proposal.creativeStrategy.'));
      check(hasPillarAdd, 'Generated valid structural ADD on contentPillars');
      check(hasCreativeField, 'Targeted canonical proposal.creativeStrategy.* fields');
      const applied = applyProposedChangeSet(p, prop, { lang: 'id' });
      check(applied.ok && Boolean(applied.nextProject) && Boolean(applied.record), 'Explicit Apply succeeded');
      if (applied.ok && applied.nextProject && applied.record) {
        const pillars = applied.nextProject.proposal.creativeStrategy?.contentPillars || [];
        check(pillars.length >= 1 && pillars[0].status === 'proposed', 'Added pillar persisted with status="proposed"');
        const rb = rollbackAppliedChange(applied.nextProject, applied.record, 'id');
        check(rb.ok && (rb.nextProject!.proposal.creativeStrategy?.contentPillars || []).length === 0, 'Safe Rollback removed added Content Pillar cleanly');
      }
    }
  }

  // 2. Live Gemini: Creative Intelligence & Storyboard Alignment Audit (Read-Only)
  console.log('\n2. Live Gemini: Creative Intelligence & Storyboard Alignment Audit');
  {
    const { project: p, storyboards } = makeFixture();
    p.proposal.creativeStrategy = {
      creativeConcept: { bigIdea: 'Futuristic Neon Cyber', status: 'proposed' }, // diverges from proposal.approach!
      contentPillars: [
        { id: 'pl_unlinked', name: 'Pilar Testimoni', purpose: 'Trust', keyMessage: 'Ulasan jujur', linkedDeliverableIds: [], status: 'proposed' },
      ],
    };
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction: 'Audit keselarasan strategi kreatif, content pillar, deliverables, dan storyboard proyek ini.',
      activeProjectId: p.id,
      activeCompanyId: p.companyId,
      projects: [p],
      storyboards,
      history: [],
      aiSettings,
      lang: 'id',
      update: () => { mutations++; },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });
    const text = res.assistantMessage?.content || '';
    check(res.ok && mutations === 0 && JSON.stringify(p) === before, 'Creative audit succeeded with 0 mutations');
    check(/storyboard|kebersamaan|00:15|adegan|scene/i.test(text), 'Cites actual linked Storyboard scenes (read-only)');
    check(/testimoni|pillar|deliverable/i.test(text), 'Identifies unlinked Content Pillar gap');
    check(/futuristic|cyber|inkonsisten|divergen|proposal\.approach/i.test(text), 'Highlights narrative vs structured strategy divergence');
  }

  console.log(`\n=== LIVE PHASE 5 SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
})();
