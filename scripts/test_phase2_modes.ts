/**
 * Phase 2 Deterministic Regression Suite — Project Understanding, Audit & Monitoring
 * Tests all 10 required scenarios:
 *  1. Understand mode routing & context/prompt assembly
 *  2. Audit mode routing & deterministic Workflow Core findings
 *  3. Monitor mode routing & deterministic execution metrics
 *  4. Manual project without proposal.facts
 *  5. ARAHKAN-originated project with protected strategic anchors
 *  6. Executing project with monitoring data (expenses, progress, delays, KPIs)
 *  7. Missing information project (flags gaps, never invents values)
 *  8. Large project context (>12,000 chars) — protected governance/KPI/risk/monitoring blocks preserved
 *  9. Ambiguous user instructions — flagged ambiguous, read-only
 * 10. Zero-mutation guarantee & Flow A / Flow B routing preservation
 */

import { newProject } from '../src/store';
import type { Project } from '../src/types';
import { buildCompleteProjectContext } from '../src/ai/agent/context';
import { detectIntent } from '../src/ai/agent/orchestrator';
import {
  buildDeterministicAuditReport,
  buildDeterministicMonitoringReport,
  buildPhase2ModePromptAddon,
  classifyOperatingMode,
} from '../src/ai/agent/projectModes';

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
  const p = newProject({ name: 'Manual Brand Refresh 2027', department: 'Brand & Creative', companyId: 'comp-a' });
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
    {
      id: 'k1',
      name: 'Brand Recall Lift',
      category: 'awareness',
      kpiGroup: 'marketing',
      target: 20,
      unit: '%',
      status: 'proposed',
    },
  ];
  delete p.proposal.facts;
  return p;
}

function makeArahkanProject(): Project {
  const p = newProject({ name: 'ARAHKAN Q3 Distribution Push', department: 'Marketing Strategy', companyId: 'comp-a' });
  p.status = 'active';
  p.owner = 'Budi Santoso';
  p.arahkanRef = {
    sessionId: 'arahkan-sess-99',
    sessionTitle: 'Strategi Distribusi Q3',
    sourceDecision: 'YES',
    approvedAt: '2026-12-10T10:00:00.000Z',
    approvedBy: 'VP Marketing',
    strategicObjective: 'Perluas distribusi aktif sebesar 25% di 3 area fokus',
    strategicPriorities: ['Aktivasi outlet prioritas', 'Program insentif grosir'],
    lockedKpis: [
      { name: 'Active Outlet Growth', target: '25%', unit: '%', status: 'Confirmed Target' },
      { name: 'Repeat Order Rate', target: '60%', unit: '%', status: 'Confirmed Target' },
    ],
  };
  p.kpiTargets = [
    {
      id: 'ak1',
      name: 'Active Outlet Growth',
      category: 'business',
      kpiGroup: 'business',
      target: 25,
      unit: '%',
      status: 'approved',
    },
  ];
  p.kpiResults = {
    ak1: { actual: 12, period: '2026-11', evidence: 'Sales log', notes: 'Mid-quarter actual' },
  };
  p.proposal.budget = [
    { id: 'ab1', category: 'Activation', description: 'POSM Kit (100 set)', amount: 15_000_000, costType: 'known' },
  ];
  return p;
}

function makeExecutingProject(): Project {
  const p = newProject({ name: 'Ramadan Campaign Execution 2027', department: 'Campaign', companyId: 'comp-a' });
  p.status = 'active';
  p.owner = 'Siti Rahma';
  p.startDate = '2026-11-01';
  p.endDate = '2026-12-31';
  p.proposal.deliverables = [
    { id: 'ed1', name: 'Hero Video', quantity: 2, unit: 'video' },
    { id: 'ed2', name: 'Short Reels', quantity: 6, unit: 'video' },
  ];
  p.proposal.activities = [
    {
      id: 'ea1',
      name: 'Pre-Production & Casting',
      deliverable: 'Casting Sheet',
      pic: 'Dina',
      startDate: '2026-11-01',
      endDate: '2026-11-10',
      dependsOn: [],
    },
    {
      id: 'ea2',
      name: 'Hero Video Shooting',
      deliverable: '2 Hero Video',
      pic: 'TBD',
      startDate: '2026-11-12',
      endDate: '2026-11-20',
      dependsOn: ['ea1'],
    },
    {
      id: 'ea3',
      name: 'Reels Editing & Delivery',
      deliverable: '6 Short Reels',
      pic: '',
      startDate: '2026-11-21',
      endDate: '2026-12-01',
      dependsOn: ['ea2'],
    },
  ];
  p.activities = [
    {
      id: 'ea1',
      name: 'Pre-Production & Casting',
      deliverable: 'Casting Sheet',
      pic: 'Dina',
      startDate: '2026-11-01',
      dueDate: '2026-11-10',
      dependsOn: [],
      status: 'completed',
      progress: 100,
      notes: '',
    },
    {
      id: 'ea2',
      name: 'Hero Video Shooting',
      deliverable: '2 Hero Video',
      pic: 'TBD',
      startDate: '2026-11-12',
      dueDate: '2026-11-20', // past due!
      dependsOn: ['ea1'],
      status: 'in_progress',
      progress: 40,
      notes: 'Waiting talent confirmation',
    },
    {
      id: 'ea3',
      name: 'Reels Editing & Delivery',
      deliverable: '6 Short Reels',
      pic: '',
      startDate: '2026-11-21',
      dueDate: '2026-12-01', // past due!
      dependsOn: ['ea2'],
      status: 'not_started',
      progress: 0,
      notes: '',
    },
  ];
  p.milestones = [
    { id: 'em1', name: 'Final Cut Approval', date: '2026-11-25', kind: 'editing' }, // overdue!
  ];
  p.proposal.milestones = [...p.milestones];
  p.milestoneCompletion = {
    em1: { completed: false },
  };
  p.proposal.budget = [
    { id: 'eb1', category: 'Production', description: 'Video Crew & Gear', amount: 20_000_000, costType: 'known' },
    { id: 'eb2', category: 'Media', description: 'Paid Social Boost', amount: 10_000_000, costType: 'known' },
  ];
  p.approvedBudget = 30_000_000;
  p.expenses = [
    {
      id: 'ex1',
      name: 'Camera rental & crew DP',
      category: 'Production',
      amount: 22_500_000,
      date: '2026-11-15',
      notes: 'Invoice #101',
      receiptId: '',
      receiptName: '',
      history: [],
    },
  ];
  p.proposal.riskRegister = [
    {
      id: 'r1',
      description: 'Talent schedule conflict',
      probability: 'high',
      impact: 'high',
      mitigation: 'Prepare backup talent',
      pic: 'Siti Rahma',
      status: 'open',
    },
  ];
  p.deliverableProgress = {
    ed1: { completedCount: 1 },
    ed2: { completedCount: 2 },
  };
  p.kpiTargets = [
    {
      id: 'ek1',
      name: 'Total Video Views',
      category: 'awareness',
      kpiGroup: 'marketing',
      target: 150_000,
      unit: 'views',
      status: 'approved',
    },
  ];
  p.kpiResults = {
    ek1: { actual: 45_000, period: '2026-11', evidence: 'IG Insights', notes: 'Early traction' },
  };
  return p;
}

function makeIncompleteProject(): Project {
  const p = newProject({ name: 'Draft Kosong Tanpa Data', department: 'Creative', companyId: 'comp-a' });
  p.status = 'planning';
  p.owner = '';
  p.description = '';
  p.assessment.background = '';
  p.assessment.objective = '';
  p.proposal.deliverables = [];
  p.proposal.budget = [];
  p.kpiTargets = [];
  p.proposal.activities = [];
  p.activities = [];
  delete p.proposal.facts;
  return p;
}

function makeLargeProject(): Project {
  const p = makeArahkanProject();
  p.name = 'Large Enterprise Multi-Channel Campaign 2027';
  p.assessment.background = 'Latar belakang bisnis sangat detail. '.repeat(120);
  p.assessment.objective = 'Tujuan strategis multi-kuartal. '.repeat(80);
  p.proposal.approach = 'Pendekatan kampanye terintegrasi lintas kanal digital dan ritel. '.repeat(120);
  const planActs = Array.from({ length: 30 }, (_, i) => ({
    id: `la-${i}`,
    name: `Detailed Production & Activation Workstream Step ${i + 1} with Extended Scope Notes`,
    deliverable: `Deliverable ${i + 1}`,
    pic: i === 0 ? 'TBD' : `PIC-${i}`,
    startDate: '2026-11-01',
    endDate: '2026-11-15',
    dependsOn: [] as string[],
  }));
  p.proposal.activities = planActs;
  p.activities = planActs.map((a, i) => ({
    ...a,
    dueDate: a.endDate,
    status: i < 5 ? ('completed' as const) : ('in_progress' as const),
    progress: i < 5 ? 100 : 25,
    notes: 'Detailed operational notes for workstream tracking.',
  }));
  p.proposal.riskRegister = [
    {
      id: 'lr1',
      description: 'CRITICAL_GOVERNANCE_RISK_SENTINEL',
      probability: 'medium',
      impact: 'high',
      mitigation: 'Escalation required',
      pic: 'VP Marketing',
      status: 'open',
    },
  ];
  p.expenses = [
    {
      id: 'lex1',
      name: 'MONITORING_EXPENSE_SENTINEL',
      category: 'Production',
      amount: 5_000_000,
      date: '2026-11-18',
      notes: '',
      receiptId: '',
      receiptName: '',
      history: [],
    },
  ];
  return p;
}

/* ==================== TESTS ==================== */

console.log('\n=== Phase 2 Regression Tests: Understand, Audit & Monitor ===\n');

const manualProj = makeManualProject();
const arahkanProj = makeArahkanProject();
const execProj = makeExecutingProject();
const incompleteProj = makeIncompleteProject();
const largeProj = makeLargeProject();

// 1. Understand mode routing
console.log('1. Understand mode routing');
{
  const prompts = [
    'Jelaskan proyek ini dan apa target KPI-nya?',
    'Ringkas proyek aktif ini untuk saya',
    'What is the budget and deliverables of this project?',
    'Siapa PIC dan apa strategi proyek ini?',
  ];
  for (const q of prompts) {
    const intent = detectIntent(q, manualProj);
    const mode = classifyOperatingMode(q, manualProj, intent, false);
    assert(intent === 'analyze_or_chat', `detectIntent("${q.slice(0, 35)}...") === analyze_or_chat`, `got ${intent}`);
    assert(mode.mode === 'understand_project', `classifyOperatingMode -> understand_project`, `got ${mode.mode} (${mode.reason})`);
  }
}

// 2. Audit mode routing & deterministic findings
console.log('\n2. Audit mode routing & deterministic findings');
{
  const prompts = [
    'Audit proyek ini dan temukan inkonsistensinya',
    'Review kelemahan dan risiko proposal ini',
    'Find missing info and inconsistencies in this project',
  ];
  for (const q of prompts) {
    const intent = detectIntent(q, execProj);
    const mode = classifyOperatingMode(q, execProj, intent, false);
    assert(intent === 'analyze_or_chat', `detectIntent(audit) === analyze_or_chat`, `got ${intent}`);
    assert(mode.mode === 'audit_project', `classifyOperatingMode -> audit_project`, `got ${mode.mode}`);
  }
  const audit = buildDeterministicAuditReport(execProj, 'id');
  assert(audit.findings.length > 0, `Deterministic audit produces structured findings (${audit.findings.length})`);
  assert(
    audit.findings.every((f) => Boolean(f.finding && f.severity && f.section && f.evidence && f.whyItMatters && f.recommendedAction)),
    'Every audit finding has Finding, Severity, Section, Evidence, Why it matters, Recommended action',
  );
  const addon = buildPhase2ModePromptAddon('audit_project', execProj, 'id');
  assert(
    addon.deterministicBlock.includes('DETERMINISTIC WORKFLOW CORE AUDIT'),
    'Audit addon includes deterministic Workflow Core block',
  );
  assert(
    addon.instructionAddon.includes('Temuan Validasi Deterministik') && addon.instructionAddon.includes('Penilaian Strategis & Eksekusi AI'),
    'Audit prompt enforces separation of Deterministic Findings vs AI Strategic Assessment',
  );
}

// 3. Monitor mode routing & deterministic calculations
console.log('\n3. Monitor mode routing & deterministic calculations');
{
  const prompts = [
    'Bagaimana progres dan status eksekusi proyek ini?',
    'Cek keterlambatan, realisasi budget, dan kesehatan proyek ini',
    'Monitor project progress, delays, and budget variance',
  ];
  for (const q of prompts) {
    const intent = detectIntent(q, execProj);
    const mode = classifyOperatingMode(q, execProj, intent, false);
    assert(intent === 'analyze_or_chat', `detectIntent(monitor) === analyze_or_chat`, `got ${intent}`);
    assert(mode.mode === 'monitor_project', `classifyOperatingMode -> monitor_project`, `got ${mode.mode}`);
  }
  const mon = buildDeterministicMonitoringReport(execProj);
  assert(mon.delayedActivities.length >= 2, `Detects delayed activities (got ${mon.delayedActivities.length})`);
  assert(mon.overdueMilestones.length === 1, `Detects overdue milestone (got ${mon.overdueMilestones.length})`);
  assert(mon.missingPicCount === 2, `Detects missing/TBD PIC activities (got ${mon.missingPicCount})`);
  assert(mon.openRisksCount === 1, `Detects open risks (got ${mon.openRisksCount})`);
  assert(mon.budgetApproved === 30_000_000, `Budget approved exact (30,000,000, got ${mon.budgetApproved})`);
  assert(mon.budgetActual === 22_500_000, `Budget actual exact (22,500,000, got ${mon.budgetActual})`);
  assert(mon.deliverablesTarget === 8 && mon.deliverablesCompleted === 3, `Deliverables exact (3/8, got ${mon.deliverablesCompleted}/${mon.deliverablesTarget})`);
  const addonEn = buildPhase2ModePromptAddon('monitor_project', execProj, 'en');
  assert(
    addonEn.instructionAddon.includes('Actual Project Data') &&
      addonEn.instructionAddon.includes('Deterministic Calculations') &&
      addonEn.instructionAddon.includes('AI Analysis') &&
      addonEn.instructionAddon.includes('Recommendations'),
    'Monitor prompt (EN) enforces 4-section structure',
  );
  const addonId = buildPhase2ModePromptAddon('monitor_project', execProj, 'id');
  assert(
    addonId.instructionAddon.includes('Data Aktual Proyek') &&
      addonId.instructionAddon.includes('Kalkulasi Deterministik') &&
      addonId.instructionAddon.includes('Analisis AI') &&
      addonId.instructionAddon.includes('Rekomendasi Tindakan'),
    'Monitor prompt (ID) enforces 4-section structure',
  );
}

// 4. Manual project without proposal.facts
console.log('\n4. Manual project without proposal.facts');
{
  const ctx = buildCompleteProjectContext(manualProj, { lang: 'id' });
  assert(!manualProj.proposal.facts, 'Fixture truly has no proposal.facts');
  assert(ctx.text.includes('Manual Brand Refresh 2027'), 'Includes manual project identity');
  assert(ctx.text.includes('Master Brand Guidelines'), 'Includes manual deliverables');
  assert(ctx.text.includes('Brand Recall Lift'), 'Includes manual KPI');
  assert(ctx.text.includes('18,000,000') || ctx.text.includes('18.000.000'), 'Includes calculated budget');
  const audit = buildDeterministicAuditReport(manualProj, 'id');
  assert(audit.formattedBlock.includes('Preflight:'), 'Audit runs cleanly without proposal.facts');
}

// 5. ARAHKAN-originated project
console.log('\n5. ARAHKAN-originated project');
{
  const ctx = buildCompleteProjectContext(arahkanProj, { lang: 'id' });
  assert(ctx.originKind === 'arahkan', `originKind === 'arahkan' (got ${ctx.originKind})`);
  assert(ctx.text.includes('ARAHKAN') && ctx.text.includes('Strategi Distribusi Q3'), 'Includes ARAHKAN session & anchors');
  assert(ctx.text.includes('Active Outlet Growth'), 'Includes locked ARAHKAN KPIs');
  assert(ctx.includedSections.includes('arahkan_anchors'), 'arahkan_anchors section included');
}

// 6. Executing project with monitoring data
console.log('\n6. Executing project with monitoring data');
{
  const ctx = buildCompleteProjectContext(execProj, { lang: 'id' });
  assert(ctx.includedSections.includes('monitoring'), 'monitoring section included');
  assert(ctx.text.includes('Talent schedule conflict'), 'Includes open monitoring risk');
  assert(ctx.text.includes('45,000') || ctx.text.includes('45.000') || ctx.text.includes('45000'), 'Includes actual KPI value');
}

// 7. Missing information project
console.log('\n7. Missing information project');
{
  const ctx = buildCompleteProjectContext(incompleteProj, { lang: 'id' });
  assert(ctx.text.includes('Draft Kosong Tanpa Data'), 'Includes incomplete project name');
  const audit = buildDeterministicAuditReport(incompleteProj, 'id');
  assert(audit.findings.length > 0, `Audit flags missing data on incomplete project (${audit.findings.length} findings)`);
  const mon = buildDeterministicMonitoringReport(incompleteProj);
  assert(mon.budgetActual === 0 && mon.deliverablesTarget === 0, 'Monitor reports 0/empty without inventing values');
}

// 8. Large project context (>12,000 chars) — protected governance/KPI/risk/monitoring blocks preserved
console.log('\n8. Large project context (>12,000 chars) priority-preserving truncation');
{
  const fullUntruncated = buildCompleteProjectContext(largeProj, { lang: 'id', maxChars: 100_000 });
  assert(fullUntruncated.charCount > 12_000, `Large project exceeds 12,000 chars untruncated (${fullUntruncated.charCount} chars)`);

  const bounded = buildCompleteProjectContext(largeProj, { lang: 'id', maxChars: 12_000 });
  assert(bounded.truncatedSections.length > 0, `truncatedSections explicitly reported (${bounded.truncatedSections.join(', ')})`);
  assert(bounded.text.includes('[Context Budget Notice:'), 'Explicit Context Budget Notice included');
  assert(bounded.text.includes('Large Enterprise Multi-Channel Campaign 2027'), 'Protected: identity preserved');
  assert(bounded.text.includes('Strategi Distribusi Q3'), 'Protected: arahkan_anchors preserved');
  assert(bounded.text.includes('Active Outlet Growth'), 'Protected: kpis preserved');
  assert(bounded.text.includes('CRITICAL_GOVERNANCE_RISK_SENTINEL'), 'Protected: risks preserved');
  assert(
    bounded.includedSections.includes('validation_governance') &&
      bounded.text.includes('Preflight') &&
      bounded.text.includes('Verify & Resolve'),
    'Protected: validation_governance preserved',
  );
  assert(bounded.text.includes('MONITORING'), 'Protected: monitoring preserved');
  assert(bounded.charCount <= 12_200, `Final charCount stays within budget (${bounded.charCount} chars)`);
}

// 9. Ambiguous user instructions
console.log('\n9. Ambiguous user instructions');
{
  for (const q of ['tolong', 'gimana?', 'cek', 'help']) {
    const intent = detectIntent(q, manualProj);
    const mode = classifyOperatingMode(q, manualProj, intent, false);
    assert(intent === 'analyze_or_chat', `Ambiguous "${q}" does not trigger create/update (got ${intent})`);
    assert(mode.ambiguous === true, `Ambiguous "${q}" flagged ambiguous: true`);
  }
}

// 10. Zero-mutation guarantee & Flow A / Flow B preservation
console.log('\n10. Zero-mutation guarantee & Flow A / Flow B preservation');
{
  const fixtures = [manualProj, arahkanProj, execProj, incompleteProj, largeProj];
  for (const p of fixtures) {
    const before = JSON.stringify(p);
    buildCompleteProjectContext(p, { lang: 'id' });
    buildDeterministicAuditReport(p, 'id');
    buildDeterministicMonitoringReport(p);
    buildPhase2ModePromptAddon('understand_project', p, 'id');
    buildPhase2ModePromptAddon('audit_project', p, 'id');
    buildPhase2ModePromptAddon('monitor_project', p, 'id');
    const after = JSON.stringify(p);
    assert(before === after, `Zero mutation on "${p.name}"`);
  }

  // Flow A preserved
  const createIntent = detectIntent('Buatkan proyek baru kampanye Ramadan 2027 dengan budget 10 juta', undefined);
  const createMode = classifyOperatingMode('Buatkan proyek baru kampanye Ramadan 2027 dengan budget 10 juta', undefined, createIntent, false);
  assert(createIntent === 'create_project' && createMode.mode === 'create_project', 'Flow A create_project preserved');

  // Flow B preserved
  const updateIntent = detectIntent('Kurangi jumlah short video menjadi 4.', execProj);
  const updateMode = classifyOperatingMode('Kurangi jumlah short video menjadi 4.', execProj, updateIntent, false);
  assert(updateIntent === 'update_project' && updateMode.mode === 'update_project', 'Flow B update_project preserved');
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
