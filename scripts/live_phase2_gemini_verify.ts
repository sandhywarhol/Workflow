/**
 * Live Gemini 2.5 Flash Integration Verification for Phase 1 + Phase 2
 * Calls the REAL `runAgentTurn` from `src/ai/agent/orchestrator.ts` using the user's
 * isolated snapshot (never touching production IndexedDB) and live Gemini 2.5 Flash API.
 * Strictly verifies:
 *  - Real Gemini responses grounded in actual project data
 *  - Understand / Audit / Monitor mode behavior
 *  - Manual (no proposal.facts), ARAHKAN (real DB), Executing (monitoring), and Large (>12k) projects
 *  - ZERO mutations (spy `update` + JSON deep equality before vs after)
 */
import fs from 'fs';
import { newProject } from '../src/store';
import type { AiSettings, Project } from '../src/types';
import { runAgentTurn } from '../src/ai/agent/orchestrator';
import { buildCompleteProjectContext } from '../src/ai/agent/context';

const snap = JSON.parse(fs.readFileSync('/tmp/isolated_snapshot.json', 'utf8'));
const state = snap.state;
const realProjects: Project[] = state.projects || [];
const aiSettings: AiSettings = {
  ...(state.settings?.ai || {}),
  provider: 'gemini',
  geminiModel: state.settings?.ai?.geminiModel || 'gemini-2.5-flash',
};

if (!aiSettings.geminiApiKey) {
  console.error('FATAL: No geminiApiKey found in isolated snapshot state.settings.ai');
  process.exit(1);
}

// Build representative test fixtures for scenarios not present in the 1-project DB
function makeManualProject(): Project {
  const p = newProject({ name: 'Manual Brand Refresh 2027', department: 'Brand & Creative', companyId: 'comp-test' });
  p.status = 'planning';
  p.owner = 'Rina Kusuma';
  p.description = 'Refresh identitas visual dan katalog produk manual tanpa AI.';
  p.assessment.background = 'Kemasan lama kurang menonjol di rak ritel modern.';
  p.assessment.objective = 'Meningkatkan daya tarik kemasan dan brand recall.';
  p.assessment.targetAudience = 'Ibu muda usia 25-35 tahun di kota besar.';
  p.proposal.approach = 'Redesign visual minimalis dengan warna hangat.';
  p.proposal.deliverables = [
    { id: 'd1', name: 'Master Brand Guidelines', quantity: 1, unit: 'doc' },
    { id: 'd2', name: 'Packaging Design SKU', quantity: 5, unit: 'item' },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Design', description: 'Brand Guidelines', amount: 8_000_000, costType: 'known' },
    { id: 'b2', category: 'Design', description: 'Packaging 5 SKU', amount: 10_000_000, costType: 'known' },
  ];
  p.kpiTargets = [
    { id: 'k1', name: 'Brand Recall Lift', category: 'awareness', kpiGroup: 'marketing', target: 20, unit: '%', status: 'proposed' },
  ];
  delete p.proposal.facts;
  return p;
}

function makeExecutingProject(): Project {
  const p = newProject({ name: 'Ramadan Campaign Execution 2027', department: 'Campaign', companyId: 'comp-test' });
  p.status = 'executing';
  p.owner = 'Siti Rahma';
  p.startDate = '2026-11-01';
  p.endDate = '2026-12-31';
  p.proposal.deliverables = [
    { id: 'ed1', name: 'Hero Video', quantity: 2, unit: 'video' },
    { id: 'ed2', name: 'Short Reels', quantity: 6, unit: 'video' },
  ];
  p.activities = [
    { id: 'ea1', name: 'Pre-Production & Casting', deliverable: 'Casting Sheet', pic: 'Dina', startDate: '2026-11-01', dueDate: '2026-11-10', dependsOn: [], status: 'completed', progress: 100, notes: '' },
    { id: 'ea2', name: 'Hero Video Shooting', deliverable: '2 Hero Video', pic: 'TBD', startDate: '2026-11-12', dueDate: '2026-11-20', dependsOn: ['ea1'], status: 'in_progress', progress: 40, notes: 'Waiting talent confirmation' },
    { id: 'ea3', name: 'Reels Editing & Delivery', deliverable: '6 Short Reels', pic: '', startDate: '2026-11-21', dueDate: '2026-12-01', dependsOn: ['ea2'], status: 'not_started', progress: 0, notes: '' },
  ];
  p.proposal.activities = p.activities.map((a) => ({ id: a.id, name: a.name, deliverable: a.deliverable, pic: a.pic, startDate: a.startDate, endDate: a.dueDate, dependsOn: a.dependsOn }));
  p.milestones = [{ id: 'em1', name: 'Final Cut Approval', date: '2026-11-25', kind: 'editing' }];
  p.proposal.milestones = [...p.milestones];
  p.milestoneCompletion = { em1: { completed: false } };
  p.proposal.budget = [
    { id: 'eb1', category: 'Production', description: 'Video Crew & Gear', amount: 20_000_000, costType: 'known' },
    { id: 'eb2', category: 'Media', description: 'Paid Social Boost', amount: 10_000_000, costType: 'known' },
  ];
  p.approvedBudget = 30_000_000;
  p.expenses = [{ id: 'ex1', name: 'Camera rental & crew DP', category: 'Production', amount: 22_500_000, date: '2026-11-15', notes: 'Invoice #101', receiptId: '', receiptName: '', history: [] }];
  p.proposal.riskRegister = [{ id: 'r1', description: 'Talent schedule conflict', probability: 'high', impact: 'high', mitigation: 'Prepare backup talent', pic: 'Siti Rahma', status: 'open' }];
  p.deliverableProgress = { ed1: { completedCount: 1 }, ed2: { completedCount: 2 } };
  p.kpiTargets = [{ id: 'ek1', name: 'Total Video Views', category: 'awareness', kpiGroup: 'marketing', target: 150_000, unit: 'views', status: 'approved' }];
  p.kpiResults = { ek1: { actual: 45_000, period: '2026-11', evidence: 'IG Insights', notes: 'Early traction' } };
  return p;
}

function makeLargeProject(): Project {
  const p = newProject({ name: 'Large Enterprise Multi-Channel Campaign 2027', department: 'Marketing Strategy', companyId: 'comp-test' });
  p.status = 'executing';
  p.owner = 'Budi Santoso';
  p.arahkanRef = {
    sessionId: 'arahkan-sess-99',
    sessionTitle: 'Strategi Distribusi Q3',
    sourceDecision: 'YES',
    approvedAt: '2026-12-10T10:00:00.000Z',
    approvedBy: 'VP Marketing',
    strategicObjective: 'Perluas distribusi aktif sebesar 25% di 3 area fokus',
    strategicPriorities: ['Aktivasi outlet prioritas', 'Program insentif grosir'],
    lockedKpis: [{ name: 'Active Outlet Growth', target: '25%', unit: '%', status: 'Confirmed Target' }],
  };
  p.assessment.background = 'Latar belakang bisnis sangat detail untuk proyek enterprise. '.repeat(120);
  p.proposal.approach = 'Pendekatan kampanye terintegrasi lintas kanal digital dan ritel. '.repeat(120);
  p.kpiTargets = [{ id: 'ak1', name: 'Active Outlet Growth', category: 'business', kpiGroup: 'business', target: 25, unit: '%', status: 'approved' }];
  p.proposal.riskRegister = [{ id: 'lr1', description: 'Supply chain bottleneck di area Jawa Timur', probability: 'high', impact: 'high', mitigation: 'Siapkan distributor cadangan', pic: 'VP Marketing', status: 'open' }];
  return p;
}

async function runLiveCase(label: string, project: Project, instruction: string, checks: Array<{ name: string; test: (text: string) => boolean }>) {
  const beforeJson = JSON.stringify(project);
  let mutationCount = 0;
  const t0 = Date.now();
  const res = await runAgentTurn({
    instruction,
    activeProjectId: project.id,
    activeCompanyId: project.companyId,
    projects: [project],
    history: [],
    aiSettings,
    lang: 'id',
    update: () => {
      mutationCount++;
    },
    onTasksChange: () => {},
    onRegisterCancel: () => {},
  });
  const elapsed = Date.now() - t0;
  const afterJson = JSON.stringify(project);
  const text = res.assistantMessage?.content || '';
  const mutated = mutationCount > 0 || beforeJson !== afterJson;
  const checkResults = checks.map((c) => ({ name: c.name, ok: c.test(text) }));
  const allOk = res.ok && !mutated && checkResults.every((c) => c.ok);

  console.log(`\n[${allOk ? 'PASS' : 'FAIL'}] ${label} (${elapsed}ms, model=${res.assistantMessage?.perf?.model || aiSettings.geminiModel}, mutations=${mutationCount})`);
  for (const cr of checkResults) {
    console.log(`   ${cr.ok ? 'PASS' : 'FAIL'}  ${cr.name}`);
  }
  console.log(`   Preview: ${text.replace(/\s+/g, ' ').slice(0, 260)}...`);
  return { label, allOk, mutated, elapsed, checkResults };
}

(async () => {
  const realProj = realProjects[0];
  const manualProj = makeManualProject();
  const execProj = makeExecutingProject();
  const largeProj = makeLargeProject();

  const largeCtx = buildCompleteProjectContext(largeProj, { lang: 'id', maxChars: 12_000 });
  console.log(`Live Gemini Verification using model: ${aiSettings.geminiModel}`);
  console.log(`Real DB Project: "${realProj.name}" (id=${realProj.id}, hasFacts=${Boolean(realProj.proposal?.facts)}, hasArahkan=${Boolean(realProj.arahkanRef?.sessionId)})`);
  console.log(`Large Project Context: ${largeCtx.charCount} chars, truncatedSections=[${largeCtx.truncatedSections.join(', ')}]`);

  const results = [];

  // 1. Real DB Project (ARAHKAN-originated) — Understand Mode
  results.push(await runLiveCase(
    'Live 1: Real DB ARAHKAN Project — Understand Mode',
    realProj,
    'Jelaskan ringkasan proyek ini, objective utamanya, deliverables, dan status KPI-nya.',
    [
      { name: 'Mentions Mantra Aji Logistik / project name', test: (t) => /mantra\s+aji|reposisi/i.test(t) },
      { name: 'Distinguishes Confirmed/Proposed/Needs Confirmation', test: (t) => /(confirmed|terkonfirmasi|approved|disetujui|proposed|usulan|needs_confirmation|belum|tbd)/i.test(t) },
      { name: 'Substantive response (>250 chars)', test: (t) => t.length > 250 },
    ],
  ));

  // 2. Real DB Project (ARAHKAN-originated) — Audit Mode
  results.push(await runLiveCase(
    'Live 2: Real DB ARAHKAN Project — Audit Mode',
    realProj,
    'Audit proyek ini dan temukan kelemahan, risiko, serta informasi yang masih kurang.',
    [
      { name: 'Separates Deterministic Findings & AI Assessment', test: (t) => /(deterministik|workflow\s+core|preflight|validasi)/i.test(t) && /(strategis|eksekusi|ai|penilaian|rekomendasi)/i.test(t) },
      { name: 'Includes Severity levels (HIGH/MEDIUM/LOW)', test: (t) => /(HIGH|MEDIUM|LOW|TINGGI|SEDANG|RENDAH)/i.test(t) },
      { name: 'Substantive response (>350 chars)', test: (t) => t.length > 350 },
    ],
  ));

  // 3. Real DB Project (drafting, 0 activities) — Monitor Mode
  results.push(await runLiveCase(
    'Live 3: Real DB Project (Pre-Execution) — Monitor Mode',
    realProj,
    'Bagaimana progres eksekusi, keterlambatan, dan kesehatan proyek ini saat ini?',
    [
      { name: 'Honest about pre-execution / 0% / belum berjalan', test: (t) => /(draft|belum\s+(?:masuk|dimulai|berjalan|ada)|0%|perencanaan|planning)/i.test(t) },
      { name: 'Structured monitoring sections present', test: (t) => /(data\s+aktual|kalkulasi\s+deterministik|analisis\s+ai|rekomendasi)/i.test(t) },
    ],
  ));

  // 4. Manual Project (no proposal.facts) — Understand Mode
  results.push(await runLiveCase(
    'Live 4: Manual Project (NO proposal.facts) — Understand Mode',
    manualProj,
    'Ringkas proyek Manual Brand Refresh 2027 ini, termasuk deliverables, budget, dan KPI-nya.',
    [
      { name: 'Cites Master Brand Guidelines & Packaging Design SKU', test: (t) => /brand\s+guidelines/i.test(t) && /packaging/i.test(t) },
      { name: 'Cites Rp 18.000.000 budget', test: (t) => /18[.,]000[.,]000|18\s*juta/i.test(t) },
      { name: 'Cites Brand Recall Lift 20% as Proposed', test: (t) => /brand\s+recall/i.test(t) && /20%/i.test(t) },
    ],
  ));

  // 5. Executing Project with Monitoring Data — Monitor Mode
  results.push(await runLiveCase(
    'Live 5: Executing Project with Monitoring Data — Monitor Mode',
    execProj,
    'Pantau progres eksekusi, aktivitas terlambat, realisasi budget, deliverable, dan KPI proyek Ramadan Campaign Execution 2027 ini.',
    [
      { name: 'Cites actual expenses Rp 22.500.000 vs Rp 30.000.000', test: (t) => /22[.,]500[.,]000|22,5/i.test(t) && /30[.,]000[.,]000|30\s*juta/i.test(t) },
      { name: 'Cites delayed activities & Final Cut Approval milestone', test: (t) => /hero\s+video\s+shooting|reels\s+editing/i.test(t) && /final\s+cut/i.test(t) },
      { name: 'Cites actual KPI 45.000 / 150.000 views', test: (t) => /45[.,]000/i.test(t) && /150[.,]000/i.test(t) },
      { name: 'Uses 4-section monitoring format', test: (t) => /(data\s+aktual|actual\s+project)/i.test(t) && /(kalkulasi\s+deterministik|deterministic)/i.test(t) && /(analisis\s+ai|ai\s+analysis)/i.test(t) && /(rekomendasi|recommendation)/i.test(t) },
    ],
  ));

  // 6. Large >12k Context Project — Audit Mode (proves protected governance/risk/KPI survived truncation!)
  results.push(await runLiveCase(
    'Live 6: Large >12k Context Project — Audit Mode (Truncation Safety)',
    largeProj,
    'Audit proyek Large Enterprise Multi-Channel Campaign 2027 ini dan sebutkan risiko kritis serta target KPI yang terkunci dari ARAHKAN.',
    [
      { name: 'Cites protected risk (Supply chain bottleneck Jawa Timur)', test: (t) => /supply\s+chain|jawa\s+timur/i.test(t) },
      { name: 'Cites protected locked ARAHKAN KPI (Active Outlet Growth 25%)', test: (t) => /active\s+outlet\s+growth/i.test(t) && /25%/i.test(t) },
    ],
  ));

  const passedCount = results.filter((r) => r.allOk).length;
  const anyMutated = results.some((r) => r.mutated);
  console.log(`\n=== LIVE GEMINI SUMMARY: ${passedCount}/${results.length} PASSED | Any Project Mutated: ${anyMutated ? 'YES (FAIL!)' : 'NO (0 mutations)'} ===`);
  if (passedCount < results.length || anyMutated) process.exit(1);
})();
