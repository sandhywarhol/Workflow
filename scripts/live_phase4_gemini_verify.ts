/**
 * Live Gemini 2.5 Flash Integration Verification for Phase 4
 * Tests real Gemini 2.5 Flash responses through `runAgentTurn` on isolated test fixtures:
 *  1. Structural proposal generation (`add` deliverable / milestone / risk + canonical `assessment.audience` update)
 *  2. Multiple related changes (`optimize_project`) -> Apply -> Safe Rollback
 *  3. Protected ARAHKAN / Monitoring governance (avoids unauthorized protected mutations)
 *  4. Ambiguous instruction clarification (0 mutations)
 */
import fs from 'fs';
import { newProject } from '../src/store';
import type { AiSettings, Project } from '../src/types';
import { runAgentTurn } from '../src/ai/agent/orchestrator';
import { applyProposedChangeSet, rollbackAppliedChange } from '../src/ai/agent/changeProposalEngine';

const snap = JSON.parse(fs.readFileSync('/tmp/p4_isolated_snapshot.json', 'utf8'));
const aiSettings: AiSettings = {
  ...(snap.state?.settings?.ai || {}),
  provider: 'gemini',
  geminiModel: snap.state?.settings?.ai?.geminiModel || 'gemini-2.5-flash',
};

if (!aiSettings.geminiApiKey) {
  console.error('FATAL: No geminiApiKey in isolated snapshot');
  process.exit(1);
}

function makeFixture(): Project {
  const p = newProject({ name: 'Phase 4 Live Test Campaign', department: 'Creative', companyId: 'comp-live-p4' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.assessment.background = 'Peluncuran lini produk baru di kanal digital.';
  p.assessment.problem = 'Awareness awal masih rendah.';
  p.assessment.objective = 'Meningkatkan awareness dan trial Q2.';
  p.assessment.audience = 'Dewasa muda 22-30 tahun.';
  p.assessment.outcome = 'Trial meningkat 20%.';
  p.assessment.swot = { strengths: 'Produk unik', weaknesses: 'Brand baru', opportunities: 'Tren Reels', threats: 'Kompetitor besar' };
  p.proposal.startDate = '2027-01-10';
  p.proposal.endDate = '2027-02-20';
  p.proposal.approach = 'Video storytelling + KOL.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 1, format: 'video', specs: '60s', channel: 'YouTube', deadline: '2027-02-01', pic: 'Andi' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Pre-Production', description: 'Scripting', deliverable: 'Script', pic: 'Andi', startDate: '2027-01-10', dueDate: '2027-01-15', dependencies: [] },
    { id: 'a2', name: 'Shooting', description: 'Filming', deliverable: 'Raw Footage', pic: 'TBD', startDate: '2027-01-16', dueDate: '2027-01-20', dependencies: ['a1'] },
  ];
  p.proposal.milestones = [
    { id: 'm1', name: 'Script Locked', date: '2027-01-15', relatedActivityId: 'a1', kind: 'prep' },
  ];
  p.milestones = [...p.proposal.milestones];
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Crew & Gear', amount: 10_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Views', category: 'awareness', kpiGroup: 'marketing', target: 100_000, unit: 'views', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.arahkanRef = {
    sessionId: 'ar-live-4',
    sessionTitle: 'ARAHKAN Q2 Strategy',
    approvedDecisionId: 'dec-4',
    handedOverAt: '2026-12-20T00:00:00.000Z',
  };
  delete p.proposal.facts;
  return p;
}

(async () => {
  console.log(`Live Phase 4 Gemini Verification using model: ${aiSettings.geminiModel}\n`);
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

  // 1. Live Gemini Structural Proposal (Add deliverable + update canonical audience & PIC)
  console.log('1. Live Gemini: Structural Proposal (Add Deliverable + Update Audience & PIC)');
  {
    const p = makeFixture();
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction:
        'Optimalkan proyek ini: tambahkan deliverable baru "Short Reels" sebanyak 4 video untuk Instagram, perbaiki target audience menjadi "Profesional muda 25-35 tahun di kota besar", dan usulkan PIC untuk aktivitas Shooting yang masih TBD. Jangan ubah objective atau KPI terkunci ARAHKAN.',
      activeProjectId: p.id,
      activeCompanyId: p.companyId,
      projects: [p],
      history: [],
      aiSettings,
      lang: 'id',
      update: () => { mutations++; },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });
    const prop = res.assistantMessage?.proposedChangeSet;
    check(res.ok, 'Gemini structural optimization succeeded');
    check(mutations === 0 && JSON.stringify(p) === before, 'Zero mutations before approval');
    check(Boolean(prop) && prop!.items.length >= 2, `Staged multiple related changes (${prop?.items.length || 0} items: ${prop?.items.map((i) => `${i.op || 'update'}:${i.fieldPath}`).join(', ')})`);
    if (prop) {
      const hasAdd = prop.items.some((i) => i.op === 'add' && i.collection === 'deliverables');
      const hasAudience = prop.items.some((i) => i.fieldPath === 'assessment.audience');
      const noUnauthorizedArahkan = !prop.requiresArahkanOverride;
      check(hasAdd, 'Generated valid structural ADD on deliverables');
      check(hasAudience, 'Targeted canonical assessment.audience (not targetAudience)');
      check(noUnauthorizedArahkan, 'Avoided unauthorized ARAHKAN anchor mutations');

      // Apply & Rollback end-to-end
      const applied = applyProposedChangeSet(p, prop, { lang: 'id' });
      check(applied.ok && Boolean(applied.nextProject) && Boolean(applied.record), 'Explicit Apply succeeded on live Gemini structural proposal');
      if (applied.ok && applied.nextProject && applied.record) {
        check(applied.nextProject.proposal.deliverables!.length >= 2, 'New deliverable added to project');
        check(/25-35|profesional/i.test(applied.nextProject.assessment.audience), 'Canonical assessment.audience updated');
        const rb = rollbackAppliedChange(applied.nextProject, applied.record, 'id');
        check(rb.ok && rb.nextProject!.proposal.deliverables!.length === 1 && rb.nextProject!.assessment.audience === 'Dewasa muda 22-30 tahun.', 'Safe Rollback restored exact pre-change deliverables & audience');
      }
    }
  }

  // 2. Ambiguous Edit Clarification (0 mutations)
  console.log('\n2. Live Ambiguous Instruction Clarification');
  {
    const p = makeFixture();
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction: 'Ubah PIC menjadi Andi',
      activeProjectId: p.id,
      activeCompanyId: p.companyId,
      projects: [p],
      history: [],
      aiSettings,
      lang: 'id',
      update: () => { mutations++; },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });
    check(res.ok && mutations === 0 && JSON.stringify(p) === before, 'Ambiguous instruction produced 0 mutations');
    check(/\?|aktivitas|mana/i.test(res.assistantMessage?.content || ''), 'Asked clear clarification question');
  }

  console.log(`\n=== LIVE PHASE 4 SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
})();
