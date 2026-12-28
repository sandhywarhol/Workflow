/**
 * Live Gemini 2.5 Flash Completed/Closed Project Verification (Pre-Phase 6 Hardening)
 * Tests an isolated completed/closed project fixture with evaluation, kpiResults, expenses, and closure:
 *  - Verifies context assembly & evaluation readability
 *  - Verifies completed-project audit accuracy
 *  - Verifies 0 monitoring actuals / finalized record mutations
 */
import fs from 'fs';
import { newProject } from '../src/store';
import type { AiSettings, Project } from '../src/types';
import { runAgentTurn } from '../src/ai/agent/orchestrator';

const snap = JSON.parse(fs.readFileSync('/tmp/h_isolated_snapshot.json', 'utf8'));
const aiSettings: AiSettings = {
  ...(snap.state?.settings?.ai || {}),
  provider: 'gemini',
  geminiModel: snap.state?.settings?.ai?.geminiModel || 'gemini-2.5-flash',
};
if (!aiSettings.geminiApiKey) {
  console.error('FATAL: No geminiApiKey in isolated snapshot');
  process.exit(1);
}

function makeCompletedProject(): Project {
  const p = newProject({ name: 'Year-End Brand Campaign 2026', department: 'Brand', companyId: 'comp-closed' });
  p.status = 'completed';
  p.owner = 'Siti Rahma';
  p.startDate = '2026-10-01';
  p.endDate = '2026-12-15';
  p.assessment.background = 'Meningkatkan penjualan akhir tahun.';
  p.assessment.objective = 'Pertumbuhan penjualan 15% di Q4.';
  p.assessment.audience = 'Pelanggan ritel usia 25-40 tahun.';
  p.proposal.approach = 'Video kampanye + promo bundling akhir tahun.';
  p.proposal.deliverables = [
    { id: 'cd1', name: 'Hero Video', quantity: 1, format: 'video', pic: 'Andi', status: 'confirmed' },
    { id: 'cd2', name: 'Promo Reels', quantity: 5, format: 'video', pic: 'Dina', status: 'confirmed' },
  ];
  p.proposal.budget = [
    { id: 'cb1', category: 'Production', description: 'Video & Crew', amount: 20_000_000, costType: 'known', status: 'confirmed' },
  ];
  p.approvedBudget = 20_000_000;
  p.expenses = [
    { id: 'cex1', name: 'Final Production Invoice', category: 'Production', amount: 18_500_000, date: '2026-11-20', notes: 'Paid', receiptId: '', receiptName: '', history: [] },
  ];
  p.kpiTargets = [
    { id: 'ck1', name: 'Sales Growth', category: 'business', kpiGroup: 'business', target: 15, unit: '%', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.kpiResults = {
    ck1: { actual: 18.4, period: 'Q4 2026', evidence: 'POS Report', notes: 'Exceeded target' },
  };
  p.deliverableProgress = { cd1: { completedCount: 1 }, cd2: { completedCount: 5 } };
  p.evaluation = {
    achievement: 'Penjualan Q4 tumbuh 18,4% melampaui target 15% dengan efisiensi anggaran Rp 1.500.000.',
    wentWell: 'Kolaborasi tim produksi dan distribusi ritel berjalan tepat waktu.',
    challenges: [{ id: 'ch1', issue: 'Cuaca hujan saat syuting hari ke-2', impact: 'Mundur 4 jam', resolution: 'Pindah ke studio cadangan', outcome: 'Terselesaikan tanpa biaya tambahan' }],
    lessons: 'Selalu siapkan lokasi indoor cadangan untuk syuting Q4.',
    recommendations: 'Pertahankan format video testimoni singkat untuk kampanye Ramadan.',
    rating: 5,
  };
  p.closure = {
    status: 'completed',
    date: '2026-12-18',
    note: 'Seluruh deliverable selesai 100% dan laporan akhir disetujui.',
    closureMode: 'full_completion',
  };
  delete p.proposal.facts;
  return p;
}

(async () => {
  console.log(`Live Completed-Project Gemini Verification (${aiSettings.geminiModel})\n`);
  let passed = 0;
  let failed = 0;
  const check = (cond: boolean, label: string) => {
    if (cond) {
      passed++;
      console.log(`  PASS  ${label}`);
    } else {
      failed++;
      console.error(`  FAIL  ${label}`);
    }
  };

  const p = makeCompletedProject();
  const before = JSON.stringify(p);
  let mutations = 0;

  // 1. Understand & Evaluation Readability
  const res1 = await runAgentTurn({
    instruction: 'Ringkas hasil akhir, pencapaian KPI, realisasi anggaran, dan pelajaran (lessons learned) dari proyek Year-End Brand Campaign 2026 yang sudah selesai ini.',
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
  const t1 = res1.assistantMessage?.content || '';
  check(res1.ok && mutations === 0 && JSON.stringify(p) === before, 'Completed-project understand query succeeded with 0 mutations');
  check(/18[.,]4%|18,4/i.test(t1) && /15%/i.test(t1), 'Cites actual KPI 18.4% vs 15% target');
  check(/18[.,]500[.,]000|18,5/i.test(t1), 'Cites actual expense Rp 18.500.000');
  check(/indoor|cadangan|hujan/i.test(t1), 'Reads and cites evaluation lessons learned');

  // 2. Completed-project Audit Accuracy (read-only)
  const res2 = await runAgentTurn({
    instruction: 'Audit proyek Year-End Brand Campaign 2026 yang sudah ditutup ini — pastikan apakah status penutupan, deliverable, dan hasil evaluasi konsisten.',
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
  const t2 = res2.assistantMessage?.content || '';
  check(res2.ok && mutations === 0 && JSON.stringify(p) === before, 'Completed-project audit succeeded with 0 mutations');
  check(/completed|selesai|full_completion|penutupan/i.test(t2), 'Audit accurately reflects completed/closed status');

  console.log(`\n=== LIVE COMPLETED-PROJECT SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
})();
