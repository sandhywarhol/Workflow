/**
 * Live Gemini 2.5 Flash Integration Verification for Phase 3
 * Tests real Gemini 2.5 Flash responses through `runAgentTurn` for:
 *  1. AI Recommendations (`recommend_improvements`) -> staged ProposedChangeSet, 0 mutations
 *  2. Multi-Section Optimization (`optimize_project`) -> staged ProposedChangeSet, 0 mutations before Apply,
 *     then Apply -> verify persistence -> Safe Rollback -> verify exact restoration
 *  3. Direct User-Requested Edit (`tryDirectProjectEdit` via `runAgentTurn`) -> persisted + AppliedChangeRecord + Undo
 */
import fs from 'fs';
import { newProject } from '../src/store';
import type { AiSettings, Project } from '../src/types';
import { runAgentTurn } from '../src/ai/agent/orchestrator';
import { applyProposedChangeSet, rollbackAppliedChange } from '../src/ai/agent/changeProposalEngine';

const snap = JSON.parse(fs.readFileSync('/tmp/p3_isolated_snapshot.json', 'utf8'));
const aiSettings: AiSettings = {
  ...(snap.state?.settings?.ai || {}),
  provider: 'gemini',
  geminiModel: snap.state?.settings?.ai?.geminiModel || 'gemini-2.5-flash',
};

if (!aiSettings.geminiApiKey) {
  console.error('FATAL: No geminiApiKey in isolated snapshot');
  process.exit(1);
}

function makeLiveFixture(): Project {
  const p = newProject({ name: 'Q2 Product Launch Campaign', department: 'Creative', companyId: 'comp-live' });
  p.status = 'drafting';
  p.owner = 'Rina';
  p.proposal.startDate = '2027-01-10';
  p.proposal.endDate = '2027-02-20';
  p.startDate = '2027-01-10';
  p.endDate = '2027-02-20';
  p.assessment.background = 'Peluncuran lini produk baru di kanal digital.';
  p.assessment.objective = 'Meningkatkan awareness dan trial produk Q2.';
  p.assessment.audience = 'Profesional muda usia 25-35 tahun.';
  p.proposal.approach = 'Video pendek dan aktivasi media sosial.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Hero Video', quantity: 2, unit: 'video' },
    { id: 'd2', name: 'Short Reels', quantity: 6, unit: 'video' },
  ];
  p.proposal.activities = [
    { id: 'a1', name: 'Hero Video Shooting', deliverable: '2 Hero Video', pic: 'TBD', startDate: '2027-01-12', dueDate: '2027-01-18', dependsOn: [] },
    { id: 'a2', name: 'Reels Editing', deliverable: '6 Short Reels', pic: 'TBD', startDate: '2027-01-19', dueDate: '2027-01-25', dependsOn: ['a1'] },
  ];
  p.activities = p.proposal.activities.map((a) => ({ ...a, status: 'not_started' as const, progress: 0, notes: '' }));
  p.proposal.budget = [
    { id: 'b1', category: 'Production', description: 'Video Crew & Gear', amount: 12_000_000, costType: 'known' },
    { id: 'b2', category: 'Media', description: 'Paid Social Boost', amount: 5_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Total Video Views', category: 'awareness', kpiGroup: 'marketing', target: 100_000, unit: 'views', status: 'proposed' },
  ];
  delete p.proposal.facts;
  return p;
}

(async () => {
  console.log(`Live Phase 3 Gemini Verification using model: ${aiSettings.geminiModel}\n`);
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

  // TEST 1: Live Gemini recommend_improvements (0 mutations before approval)
  console.log('1. Live Gemini: AI Recommendations (recommend_improvements)');
  {
    const p = makeLiveFixture();
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction: 'Rekomendasikan perbaikan untuk proyek ini, terutama untuk PIC yang masih TBD dan kejelasan strategi.',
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
    check(res.ok, 'Gemini recommend_improvements succeeded');
    check(mutations === 0 && JSON.stringify(p) === before, 'Zero mutations before user approval');
    check(Boolean(prop) && prop!.kind === 'recommendation' && prop!.status === 'pending', `Staged ProposedChangeSet returned (items=${prop?.items.length || 0})`);
    if (prop) {
      check(prop.items.length >= 1, `Contains actionable before/after items (${prop.items.map((i) => i.fieldPath).join(', ')})`);
    }
  }

  // TEST 2: Live Gemini optimize_project -> Apply -> Safe Rollback
  console.log('\n2. Live Gemini: Multi-Section Optimization -> Apply -> Safe Rollback');
  {
    const p = makeLiveFixture();
    const before = JSON.stringify(p);
    let mutations = 0;
    const res = await runAgentTurn({
      instruction: 'Optimalkan penugasan tim (isi PIC TBD), strategi pendekatan, dan timeline proyek ini.',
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
    check(res.ok, 'Gemini optimize_project succeeded');
    check(mutations === 0 && JSON.stringify(p) === before, 'Zero mutations during optimization staging');
    check(Boolean(prop) && prop!.kind === 'optimization' && prop!.items.length >= 1, `Staged optimization proposal returned (items=${prop?.items.length || 0})`);

    if (prop) {
      const applied = applyProposedChangeSet(p, prop, { lang: 'id' });
      check(applied.ok && Boolean(applied.nextProject) && Boolean(applied.record), 'Explicit Apply succeeded on Gemini optimization proposal');
      if (applied.ok && applied.nextProject && applied.record) {
        const rb = rollbackAppliedChange(applied.nextProject, applied.record, 'id');
        check(rb.ok && Boolean(rb.nextProject), 'Safe Rollback succeeded after Apply');
        if (rb.ok && rb.nextProject) {
          check(rb.nextProject.proposal.activities[0].pic === 'TBD', 'Rollback restored exact pre-change PIC');
        }
      }
    }
  }

  // TEST 3: Direct User-Requested Edit via runAgentTurn -> Persist -> Undo
  console.log('\n3. Direct User-Requested Edit via runAgentTurn -> Persist -> Undo');
  {
    const p = makeLiveFixture();
    const dbState = { projects: [p] };
    const res = await runAgentTurn({
      instruction: 'Ganti PIC Hero Video Shooting menjadi Andi',
      activeProjectId: p.id,
      activeCompanyId: p.companyId,
      projects: dbState.projects,
      history: [],
      aiSettings,
      lang: 'id',
      update: (mut: any) => { mut(dbState); },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });
    check(res.ok && dbState.projects[0].proposal.activities[0].pic === 'Andi', 'Direct edit persisted Andi to state');
    check(Boolean(res.assistantMessage?.appliedChangeRecord), 'Returned reversible AppliedChangeRecord for Undo');
    if (res.assistantMessage?.appliedChangeRecord) {
      const rb = rollbackAppliedChange(dbState.projects[0], res.assistantMessage.appliedChangeRecord, 'id');
      check(rb.ok && rb.nextProject?.proposal.activities[0].pic === 'TBD', 'Safe Undo restored PIC back to TBD');
    }
  }

  console.log(`\n=== LIVE PHASE 3 SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
})();
