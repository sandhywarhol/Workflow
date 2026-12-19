import { newProject } from '../src/store';
import { Project } from '../src/types';
import { applyGuardedLlmPatch, ensureCanonicalFacts } from '../src/ai/agent/canonicalFacts';
import {
  buildTruthfulFlowBMessage,
  detectUnsupportedConversationalUpdate,
  parseAndApplyDeliverableCorrection,
  parseAndApplyKpiRevocation,
} from '../src/ai/agent/conversationalCorrections';
import { verifyProjectUpdates } from '../src/ai/agent/diff';
import { totalDeliverableOutputs } from '../src/ai/agent/facts';
import { finalizeDraftInPlace } from '../src/ai/agent/finalize';
import { detectIntent } from '../src/ai/agent/orchestrator';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeFixtureProject(): Project {
  const p = newProject({
    name: '[TEST DATA] Jasmine P0 Integrity Fixture',
    department: 'Marketing',
    owner: 'TBD',
    priority: 'high',
    origin: 'assigned',
    description: 'Ramadan Campaign test fixture',
  });
  p.status = 'drafting';
  p.assessment.background = 'Jasmine Eatery Ramadan Campaign 2027.';
  p.assessment.problem = 'Meningkatkan penjualan dan reservasi iftar.';
  p.assessment.objective = '• Increase Ramadan sales by 15%';
  p.assessment.includedScope =
    'Konten promosi Ramadan\nDeliverable: 1 Hero Video\nDeliverable: 3 Short Videos\nDeliverable: 8 Menu Photographs';
  p.assessment.kpis = [
    {
      id: 'kpi-sales',
      name: 'Sales Growth',
      target: 15,
      actual: 4,
      unit: '%',
      method: 'POS Report',
      direction: 'higher',
      category: 'business',
      authority: 'user_confirmed',
      status: 'confirmed',
      confirmedAt: '2026-12-14T00:00:00.000Z',
    },
    {
      id: 'kpi-views',
      name: 'Total Views',
      target: 150000,
      actual: 12000,
      unit: 'views',
      method: 'Social Analytics',
      direction: 'higher',
      category: 'awareness',
      authority: 'user_confirmed',
      status: 'confirmed',
      confirmedAt: '2026-12-14T00:00:00.000Z',
    },
    {
      id: 'kpi-deliv',
      name: 'Seluruh 12 output deliverables (3 tipe) selesai & disetujui',
      target: 12,
      unit: 'output',
      method: 'Delivery Sign-off',
      direction: 'higher',
      category: 'deliverable',
      authority: 'deterministic_calculation',
      status: 'confirmed',
    },
  ];
  p.proposal.approach = 'Pendekatan storytelling keluarga untuk iftar.';
  p.proposal.startDate = '2026-12-08';
  p.proposal.endDate = '2027-02-01';
  p.proposal.deliverables = [
    { id: 'd-hero', name: 'Hero Video', quantity: 1, format: 'Video', specs: '16:9 60s', status: 'confirmed' },
    { id: 'd-short', name: 'Short Videos', quantity: 3, format: 'Video', specs: '9:16 30s', status: 'confirmed' },
    { id: 'd-photo', name: 'Menu Photographs', quantity: 8, format: 'Photo', specs: 'High-res', status: 'confirmed' },
  ];
  p.proposal.budget = [
    {
      id: 'b-prod',
      category: 'Production',
      description: 'Video & photo production',
      amount: 3000000,
      costType: 'estimated',
      authority: 'ai_recommended',
      status: 'estimated',
    },
    {
      id: 'b-post',
      category: 'Post-Production',
      description: 'Editing & color grading',
      amount: 1410000,
      costType: 'estimated',
      authority: 'ai_recommended',
      status: 'estimated',
    },
  ];
  const facts = ensureCanonicalFacts(p, '2026-12-08');
  facts.budgetCeiling = 5000000;
  facts.deliverables = JSON.parse(JSON.stringify(p.proposal.deliverables));
  facts.deliverablesList = ['1 Hero Video', '3 Short Videos', '8 Menu Photographs'];
  facts.deliverableNotes = '1 Hero Video, 3 Short Videos, 8 Menu Photographs';
  facts.kpiSpecs = [
    { name: 'Sales Growth', target: 15, unit: '%', category: 'business', authority: 'user_confirmed', status: 'confirmed' },
    { name: 'Total Views', target: 150000, unit: 'views', category: 'awareness', authority: 'user_confirmed', status: 'confirmed' },
  ];
  return p;
}

const budgetTotal = (p: Project) => p.proposal.budget.reduce((s, b) => s + (Number(b.amount) || 0), 0);

console.log('\n=== TEST SUITE: CONVERSATIONAL DATA PROPAGATION (P0-1, P0-2, P0-3) ===\n');

/* ==================== A. TRUTHFULNESS (P0-1) ==================== */
console.log('--- A. Truthfulness (P0-1) ---');
{
  const p = makeFixtureProject();
  const same = JSON.parse(JSON.stringify(p)) as Project;
  const noDiff = verifyProjectUpdates(p, same, 'id');
  assert(noDiff.hasAnyChange === false, 'A1: Identical snapshots yield hasAnyChange === false');

  const msgNoChange = buildTruthfulFlowBMessage({
    projectName: p.name,
    diff: noDiff,
    preservedConflicts: [],
    lang: 'id',
  });
  assert(
    /belum diterapkan|tidak berubah/i.test(msgNoChange) && !/berhasil diperbarui|perubahan terverifikasi diterapkan/i.test(msgNoChange),
    'A2: When hasAnyChange === false, response explicitly says no changes applied (never false success)',
  );

  const msgBlocked = buildTruthfulFlowBMessage({
    projectName: p.name,
    diff: noDiff,
    preservedConflicts: [
      { field: 'budget', label: 'Budget Plan', confirmedValue: 'Rp4.410.000', aiProposal: 'Rp3.011.000' },
    ],
    lang: 'id',
  });
  assert(
    /belum diterapkan/i.test(msgBlocked) && /Budget Plan/i.test(msgBlocked),
    'A3: Validator-rejected AI proposal reports preserved conflict without claiming success',
  );

  const afterPartial = JSON.parse(JSON.stringify(p)) as Project;
  afterPartial.proposal.approach = 'Pendekatan storytelling baru yang lebih hangat untuk keluarga.';
  const partialDiff = verifyProjectUpdates(p, afterPartial, 'id');
  const msgPartial = buildTruthfulFlowBMessage({
    projectName: p.name,
    diff: partialDiff,
    preservedConflicts: [
      { field: 'budget', label: 'Budget Plan', confirmedValue: 'Rp4.410.000', aiProposal: 'Rp2.900.000' },
    ],
    lang: 'id',
  });
  assert(
    /Sebagian perubahan terverifikasi/i.test(msgPartial) &&
      /Assessment & Strategi/i.test(msgPartial) &&
      /Budget Plan/i.test(msgPartial),
    'A4: Partial update reports changed section AND protected/unapplied section separately',
  );

  const msgPersistFail = buildTruthfulFlowBMessage({
    projectName: p.name,
    diff: partialDiff,
    preservedConflicts: [],
    lang: 'id',
    persistenceError: 'QuotaExceededError',
  });
  assert(
    /gagal disimpan/i.test(msgPersistFail) && /QuotaExceededError/.test(msgPersistFail) && !/berhasil/i.test(msgPersistFail),
    'A5: Persistence failure never reports success',
  );
}

/* ==================== B. DELIVERABLES (P0-2) ==================== */
console.log('\n--- B. Deliverables Mutation & Scope Consistency (P0-2) ---');
{
  // B1: Ambiguous instruction ("Deliverable video kedua dihapus.") when Hero Video + Short Videos both exist
  const pAmb = makeFixtureProject();
  const bBeforeAmb = budgetTotal(pAmb);
  const resAmb = parseAndApplyDeliverableCorrection('Deliverable video kedua dihapus.', pAmb, { lang: 'id' });
  assert(resAmb.matched === true && resAmb.status === 'clarification_needed', 'B1a: Ambiguous "Deliverable video kedua dihapus." asks for clarification');
  assert(totalDeliverableOutputs(pAmb.proposal.facts?.deliverables) === 12, 'B1b: Ambiguous instruction performs ZERO deliverable mutations');
  assert(budgetTotal(pAmb) === bBeforeAmb, 'B1c: Ambiguous instruction leaves budget untouched');

  // B2: Decrease ("Kurangi satu short video.")
  const p = makeFixtureProject();
  const initBudget = budgetTotal(p);
  const beforeDec = JSON.parse(JSON.stringify(p)) as Project;
  const resDec = parseAndApplyDeliverableCorrection('Kurangi satu short video.', p, { lang: 'id' });
  assert(resDec.status === 'applied', 'B2a: "Kurangi satu short video." applied');
  assert(
    p.proposal.facts?.deliverables?.find((d) => d.name === 'Short Videos')?.quantity === 2,
    'B2b: Short Videos decremented 3 -> 2',
  );
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 11, 'B2c: deliverablesTotal recalculated to 11');
  assert(
    p.assessment.kpis.find((k) => k.category === 'deliverable')?.target === 11,
    'B2d: Deliverable KPI synchronized to 11',
  );
  assert(p.assessment.includedScope.includes('Deliverable: 2 Short Videos'), 'B2e: includedScope updated to 2 Short Videos');
  assert(budgetTotal(p) === initBudget, 'B2f: Budget untouched after deliverable decrease');
  assert(verifyProjectUpdates(beforeDec, p, 'id').hasAnyChange === true, 'B2g: verifyProjectUpdates detects deliverable & KPI diff');

  // B3: Set quantity ("Jumlah foto dikurangi menjadi enam.")
  const resSet = parseAndApplyDeliverableCorrection('Jumlah foto dikurangi menjadi enam.', p, { lang: 'id' });
  assert(resSet.status === 'applied', 'B3a: "Jumlah foto dikurangi menjadi enam." applied');
  assert(
    p.proposal.facts?.deliverables?.find((d) => d.name === 'Menu Photographs')?.quantity === 6,
    'B3b: Menu Photographs set to 6',
  );
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 9, 'B3c: deliverablesTotal recalculated to 9');
  assert(p.assessment.kpis.find((k) => k.category === 'deliverable')?.target === 9, 'B3d: Deliverable KPI synchronized to 9');
  assert(budgetTotal(p) === initBudget, 'B3e: Budget untouched after set quantity');

  // B4: Add to existing ("Tambahkan dua video pendek.")
  const resAddEx = parseAndApplyDeliverableCorrection('Tambahkan dua video pendek.', p, { lang: 'id' });
  assert(resAddEx.status === 'applied', 'B4a: "Tambahkan dua video pendek." applied');
  assert(
    p.proposal.facts?.deliverables?.find((d) => d.name === 'Short Videos')?.quantity === 4,
    'B4b: Short Videos incremented 2 -> 4',
  );
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 11, 'B4c: deliverablesTotal recalculated to 11');
  assert(budgetTotal(p) === initBudget, 'B4d: Budget untouched after adding existing deliverable');

  // B5: Add new deliverable type ("Tambahkan 2 Poster Promosi.")
  const resAddNew = parseAndApplyDeliverableCorrection('Tambahkan 2 Poster Promosi.', p, { lang: 'id' });
  assert(resAddNew.status === 'applied', 'B5a: "Tambahkan 2 Poster Promosi." applied');
  assert(
    p.proposal.facts?.deliverables?.some((d) => /poster promosi/i.test(d.name) && d.quantity === 2) === true,
    'B5b: New deliverable "2 Poster Promosi" added',
  );
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 13, 'B5c: deliverablesTotal recalculated to 13');
  assert(budgetTotal(p) === initBudget, 'B5d: Budget untouched after adding new deliverable');

  // B6: Full removal ("Hapus Hero Video.")
  const resRem = parseAndApplyDeliverableCorrection('Hapus Hero Video.', p, { lang: 'id' });
  assert(resRem.status === 'applied', 'B6a: "Hapus Hero Video." applied');
  assert(
    p.proposal.facts?.deliverables?.some((d) => /hero video/i.test(d.name)) === false,
    'B6b: Hero Video removed from canonical deliverables',
  );
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 12, 'B6c: deliverablesTotal recalculated to 12');
  assert(p.assessment.kpis.find((k) => k.category === 'deliverable')?.target === 12, 'B6d: Deliverable KPI synchronized to 12');
  assert(budgetTotal(p) === initBudget, 'B6e: Budget untouched after removing deliverable');

  // B7: Intent routing check
  assert(detectIntent('Kurangi satu short video.', p) === 'update_project', 'B7a: "Kurangi satu short video." routes to update_project');
  assert(detectIntent('Deliverable video kedua dihapus.', p) === 'update_project', 'B7b: "Deliverable video kedua dihapus." routes to update_project');
}

/* ==================== C. KPI APPROVAL REVOCATION (P0-3) ==================== */
console.log('\n--- C. KPI Approval Revocation (P0-3) ---');
{
  // C1: Ambiguous instruction across multiple confirmed KPIs
  const p = makeFixtureProject();
  const initBudget = budgetTotal(p);
  const resAmb = parseAndApplyKpiRevocation('Target KPI ini belum disetujui.', p, { lang: 'id' });
  assert(resAmb.matched === true && resAmb.status === 'clarification_needed', 'C1a: Ambiguous KPI revocation with 2 confirmed KPIs asks clarification');
  assert(p.assessment.kpis.find((k) => k.id === 'kpi-sales')?.authority === 'user_confirmed', 'C1b: Sales Growth remains untouched on ambiguity');
  assert(budgetTotal(p) === initBudget, 'C1c: Budget untouched on ambiguous KPI revocation');

  // C2: Revoke single named KPI ("Saya belum menyetujui target sales.")
  const beforeRev = JSON.parse(JSON.stringify(p)) as Project;
  const resSales = parseAndApplyKpiRevocation('Saya belum menyetujui target sales.', p, { lang: 'id' });
  assert(resSales.status === 'applied', 'C2a: "Saya belum menyetujui target sales." applied');
  const kSales = p.assessment.kpis.find((k) => k.id === 'kpi-sales')!;
  const kViews = p.assessment.kpis.find((k) => k.id === 'kpi-views')!;
  assert(kSales.authority === 'needs_confirmation' && kSales.status === 'needs_confirmation', 'C2b: Sales Growth downgraded to needs_confirmation');
  assert(kSales.target === 15, 'C2c: Sales Growth target (15) preserved as historical/reference');
  assert(kSales.actual === 4, 'C2d: Sales Growth actual (4) preserved untouched');
  assert(kViews.authority === 'user_confirmed', 'C2e: Total Views remains user_confirmed');
  assert(budgetTotal(p) === initBudget, 'C2f: Budget untouched');
  assert(totalDeliverableOutputs(p.proposal.facts?.deliverables) === 12, 'C2g: Deliverables untouched');
  assert(verifyProjectUpdates(beforeRev, p, 'id').hasAnyChange === true, 'C2h: verifyProjectUpdates detects KPI authority change');

  // C3: finalizeDraftInPlace MUST NOT re-promote revoked KPI back to user_confirmed!
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });
  const kSalesAfterFin = p.assessment.kpis.find((k) => k.name === 'Sales Growth')!;
  assert(
    kSalesAfterFin.authority === 'needs_confirmation' && kSalesAfterFin.target === 15 && kSalesAfterFin.actual === 4,
    'C3: finalizeDraftInPlace preserves revoked KPI as needs_confirmation with target=15 & actual=4 intact',
  );

  // C4: Only 1 confirmed KPI left (Total Views) -> generic "Target KPI ini belum disetujui." revokes that single KPI
  const resSingle = parseAndApplyKpiRevocation('Target KPI ini belum disetujui.', p, { lang: 'id' });
  assert(resSingle.status === 'applied', 'C4a: With 1 confirmed KPI remaining, generic revocation applies to it');
  const kViewsAfter = p.assessment.kpis.find((k) => k.name === 'Total Views')!;
  assert(kViewsAfter.authority === 'needs_confirmation' && kViewsAfter.target === 150000 && kViewsAfter.actual === 12000, 'C4b: Total Views revoked with target=150000 & actual=12000 preserved');

  // C5: Revoke ALL KPIs ("Semua target KPI belum disetujui.")
  const pAll = makeFixtureProject();
  const resAll = parseAndApplyKpiRevocation('Semua target KPI belum disetujui.', pAll, { lang: 'id' });
  assert(resAll.status === 'applied', 'C5a: "Semua target KPI belum disetujui." applied');
  assert(
    pAll.assessment.kpis.find((k) => k.id === 'kpi-sales')?.authority === 'needs_confirmation' &&
      pAll.assessment.kpis.find((k) => k.id === 'kpi-views')?.authority === 'needs_confirmation',
    'C5b: All user-confirmed KPIs revoked to needs_confirmation',
  );
  assert(
    pAll.assessment.kpis.find((k) => k.id === 'kpi-sales')?.target === 15 &&
      pAll.assessment.kpis.find((k) => k.id === 'kpi-views')?.target === 150000,
    'C5c: All historical target values preserved',
  );
  assert(
    (pAll.proposal.facts?.changeLog || []).some((c) => /KPI Approval Revocation/i.test(c.text)),
    'C5d: Change recorded in changeLog',
  );
  assert(detectIntent('Batalkan persetujuan KPI views.', pAll) === 'update_project', 'C5e: KPI revocation routes to update_project');
}

/* ==================== D. BUDGET PROTECTION (SEQUENTIAL 5-STEP) ==================== */
console.log('\n--- D. Budget Protection Sequential 5-Step Verification ---');
{
  const p = makeFixtureProject();
  const initialBudgetJson = JSON.stringify(p.proposal.budget);
  const initTotal = budgetTotal(p);

  // Step 1: Remove one deliverable
  parseAndApplyDeliverableCorrection('Kurangi satu short video.', p, { lang: 'id' });
  assert(JSON.stringify(p.proposal.budget) === initialBudgetJson, 'D1: Step 1 (reduce deliverable) -> budget 100% unchanged');

  // Step 2: Simulated LLM patch for PIC/owner that sneaks in a mutated budget
  const g2 = applyGuardedLlmPatch(
    p,
    {
      proposal: {
        budget: [{ category: 'Production', description: 'Cut budget', amount: 2100000 }],
      },
    },
    { instruction: 'PIC untuk brand ini diganti menjadi Andi.', runFacts: ensureCanonicalFacts(p), budgetCeiling: 5000000 },
  );
  assert(JSON.stringify(p.proposal.budget) === initialBudgetJson, 'D2a: Step 2 (PIC instruction) -> budget 100% unchanged');
  assert(g2.preservedConflicts.some((c) => c.field === 'budget'), 'D2b: Step 2 -> unrequested AI budget proposal flagged in preservedConflicts');

  // Step 3: Revoke KPI approval
  parseAndApplyKpiRevocation('Batalkan persetujuan KPI views.', p, { lang: 'id' });
  assert(JSON.stringify(p.proposal.budget) === initialBudgetJson, 'D3: Step 3 (revoke KPI) -> budget 100% unchanged');

  // Step 4: Timeline instruction with sneaking AI budget patch
  applyGuardedLlmPatch(
    p,
    {
      proposal: {
        budget: [{ category: 'Production', description: 'Changed for timeline', amount: 2500000 }],
      },
    },
    { instruction: 'Ubah timeline produksi menjadi bulan depan.', runFacts: ensureCanonicalFacts(p), budgetCeiling: 5000000 },
  );
  assert(JSON.stringify(p.proposal.budget) === initialBudgetJson, 'D4: Step 4 (timeline instruction) -> budget 100% unchanged');

  // Step 5: Strategy description instruction with sneaking AI budget patch
  applyGuardedLlmPatch(
    p,
    {
      proposal: {
        approach: 'Strategi baru fokus pada storytelling buka puasa keluarga.',
        budget: [{ category: 'Production', description: 'Drifted', amount: 2911000 }],
      },
    },
    { instruction: 'Perkuat deskripsi strategi agar lebih emosional.', runFacts: ensureCanonicalFacts(p), budgetCeiling: 5000000 },
  );
  assert(p.proposal.approach.includes('storytelling buka puasa keluarga'), 'D5a: Step 5 -> strategy approach updated');
  assert(budgetTotal(p) === initTotal && JSON.stringify(p.proposal.budget) === initialBudgetJson, 'D5b: Step 5 (strategy instruction) -> budget 100% unchanged');
}

/* ==================== E. PERSISTENCE ROUND-TRIP ==================== */
console.log('\n--- E. Persistence Round-Trip Verification ---');
{
  const p = makeFixtureProject();
  parseAndApplyDeliverableCorrection('Kurangi satu short video.', p, { lang: 'id' });
  parseAndApplyKpiRevocation('Saya belum menyetujui target sales.', p, { lang: 'id' });
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });

  // Simulate IndexedDB cold-restart serialization round-trip
  const reloaded = JSON.parse(JSON.stringify(p)) as Project;
  assert(totalDeliverableOutputs(reloaded.proposal.facts?.deliverables) === 11, 'E1: Reloaded project preserves 11 deliverables');
  assert(reloaded.assessment.kpis.find((k) => k.name === 'Sales Growth')?.authority === 'needs_confirmation', 'E2: Reloaded project preserves revoked KPI authority');
  assert(reloaded.assessment.kpis.find((k) => k.name === 'Sales Growth')?.target === 15, 'E3: Reloaded project preserves KPI target value');
  assert(reloaded.assessment.kpis.find((k) => k.name === 'Sales Growth')?.actual === 4, 'E4: Reloaded project preserves KPI actual value');
  assert(budgetTotal(reloaded) === 4410000, 'E5: Reloaded project preserves exact untouched budget');
}

/* ==================== F. UNREQUESTED MUTATION GUARD (P0 FINAL PATCH) ==================== */
console.log('\n--- F. Unrequested Mutation Guard (P0 Final Patch) ---');
{
  // F1: Pre-LLM gate catches PIC reassignment cleanly
  const picCheck = detectUnsupportedConversationalUpdate('PIC untuk brand ini diganti menjadi Andi.', 'id');
  assert(picCheck.unsupported === true && picCheck.reasonCode === 'pic_assignment_unsupported', 'F1a: Pre-LLM gate intercepts PIC reassignment');
  assert(
    Boolean(picCheck.message && /belum didukung|belum diterapkan/i.test(picCheck.message) && /manual/i.test(picCheck.message)),
    'F1b: PIC rejection message states unsupported and directs user to manual UI',
  );

  // F2: Even if Gemini attempts to substitute `proposal.approach` / `rationale` / `background` / `budget` on a PIC instruction, applyGuardedLlmPatch blocks 100% of unauthorized edits!
  const pPic = makeFixtureProject();
  const fullBeforePic = JSON.stringify(pPic);
  const gPic = applyGuardedLlmPatch(
    pPic,
    {
      assessment: { background: 'Substituted background', problem: 'Substituted problem' },
      proposal: {
        approach: 'Substituted approach reworded by Gemini',
        rationale: 'Substituted rationale',
        budget: [{ category: 'Production', description: 'Cut', amount: 2500000 }],
      },
    },
    { instruction: 'PIC untuk brand ini diganti menjadi Andi.', runFacts: ensureCanonicalFacts(pPic), budgetCeiling: 5000000 },
  );
  assert(gPic.appliedFields.length === 0, 'F2a: PIC instruction applies 0 unauthorized fields from Gemini');
  assert(JSON.stringify(pPic) === fullBeforePic, 'F2b: Full-project state before === after (ZERO mutations, ZERO changeLog increment)');

  // F3: Arbitrary unmapped instruction ("Ubah warna logo jadi biru.") cannot substitute `proposal.approach`
  const pUnmapped = makeFixtureProject();
  const fullBeforeUnmapped = JSON.stringify(pUnmapped);
  const gUnmapped = applyGuardedLlmPatch(
    pUnmapped,
    {
      proposal: {
        approach: 'Gemini rewrote approach as a substitute for logo color',
      },
    },
    { instruction: 'Ubah warna logo jadi biru.', runFacts: ensureCanonicalFacts(pUnmapped), budgetCeiling: 5000000 },
  );
  assert(gUnmapped.appliedFields.length === 0, 'F3a: Unmapped instruction applies 0 substitute fields');
  assert(JSON.stringify(pUnmapped) === fullBeforeUnmapped, 'F3b: Full-project state before === after on unmapped instruction');

  // F4: Legitimate strategy instruction ("Perkuat deskripsi strategi agar lebih emosional...") STILL updates `approach` without touching budget/KPI/deliverables!
  const pStrat = makeFixtureProject();
  const stratBudgetBefore = JSON.stringify(pStrat.proposal.budget);
  const stratDelivBefore = JSON.stringify(pStrat.proposal.facts?.deliverables);
  const stratKpiBefore = JSON.stringify(pStrat.assessment.kpis);
  const gStrat = applyGuardedLlmPatch(
    pStrat,
    {
      proposal: {
        approach: 'Strategi baru yang lebih emosional berfokus pada kehangatan keluarga saat berbuka.',
        budget: [{ category: 'Production', description: 'Drifted', amount: 1900000 }],
      },
      assessment: {
        background: 'Unauthorized background rewrite',
      },
    },
    {
      instruction: 'Perkuat deskripsi strategi agar lebih emosional dan fokus pada kebersamaan keluarga.',
      runFacts: ensureCanonicalFacts(pStrat),
      budgetCeiling: 5000000,
    },
  );
  assert(gStrat.appliedFields.includes('proposal.approach'), 'F4a: Legitimate strategy instruction authorizes proposal.approach');
  assert(!gStrat.appliedFields.includes('assessment.background'), 'F4b: Strategy instruction blocks unauthorized assessment.background rewrite');
  assert(JSON.stringify(pStrat.proposal.budget) === stratBudgetBefore, 'F4c: Strategy instruction leaves budget 100% untouched');
  assert(JSON.stringify(pStrat.proposal.facts?.deliverables) === stratDelivBefore, 'F4d: Strategy instruction leaves deliverables 100% untouched');
  assert(JSON.stringify(pStrat.assessment.kpis) === stratKpiBefore, 'F4e: Strategy instruction leaves KPIs 100% untouched');
  assert(detectUnsupportedConversationalUpdate('Perkuat deskripsi strategi agar lebih emosional.', 'id').unsupported === false, 'F4f: Pre-LLM gate does NOT block legitimate strategy instructions');
}

/* ==================== G. BOUND-01: STABLE ACTIVITY & MILESTONE IDS ==================== */
console.log('\n--- G. BOUND-01: Stable Activity & Milestone IDs ---');
{
  const p = makeFixtureProject();
  const f = ensureCanonicalFacts(p, '2026-12-08');
  f.keyDates = {
    projectStart: '2026-12-08',
    prepStart: '2026-12-21',
    prepEnd: '2027-01-03',
    shootStart: '2027-01-04',
    shootEnd: '2027-01-10',
    videoReady: '2027-01-29',
    publish: '2027-02-01',
  };
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });

  const baseActIds = p.proposal.activities.map((a) => a.id);
  const baseActDeps = p.proposal.activities.map((a) => a.dependencies || []);
  const baseMsIds = p.proposal.milestones.map((m) => m.id);
  assert(baseActIds.length >= 6 && baseMsIds.length >= 4, 'G0: Baseline activities & milestones initialized');

  // G1: KPI revocation + finalize MUST NOT change any activity ID, dependency, or milestone ID
  parseAndApplyKpiRevocation('Saya belum menyetujui target sales.', p, { lang: 'id' });
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });
  assert(JSON.stringify(p.proposal.activities.map((a) => a.id)) === JSON.stringify(baseActIds), 'G1a: KPI revocation preserves 100% of activity IDs (including Final Asset Delivery)');
  assert(JSON.stringify(p.proposal.activities.map((a) => a.dependencies || [])) === JSON.stringify(baseActDeps), 'G1b: KPI revocation preserves 100% of activity dependencies');
  assert(JSON.stringify(p.proposal.milestones.map((m) => m.id)) === JSON.stringify(baseMsIds), 'G1c: KPI revocation preserves 100% of milestone IDs');

  // G2: Strategy narrative update + finalize MUST NOT change any activity ID, dependency, or milestone ID
  applyGuardedLlmPatch(
    p,
    { proposal: { approach: 'Pendekatan storytelling keluarga yang lebih emosional.' } },
    { instruction: 'Perkuat deskripsi strategi agar lebih emosional.', runFacts: ensureCanonicalFacts(p), budgetCeiling: 5000000 },
  );
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });
  assert(JSON.stringify(p.proposal.activities.map((a) => a.id)) === JSON.stringify(baseActIds), 'G2a: Strategy update preserves 100% of activity IDs');
  assert(JSON.stringify(p.proposal.milestones.map((m) => m.id)) === JSON.stringify(baseMsIds), 'G2b: Strategy update preserves 100% of milestone IDs');

  // G3: Deliverable quantity correction + finalize preserves IDs of logically identical activities & milestones
  parseAndApplyDeliverableCorrection('Kurangi satu short video.', p, { lang: 'id' });
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });
  assert(JSON.stringify(p.proposal.activities.map((a) => a.id)) === JSON.stringify(baseActIds), 'G3a: Deliverable quantity correction preserves 100% of activity IDs');
  assert(JSON.stringify(p.proposal.milestones.map((m) => m.id)) === JSON.stringify(baseMsIds), 'G3b: Deliverable quantity correction preserves 100% of milestone IDs');

  // G4: Genuinely new milestone gets a unique ID while existing milestones keep theirs
  p.proposal.facts!.keyDates.editingTarget = '2027-01-20';
  finalizeDraftInPlace(p, { referenceDate: '2026-12-08', lang: 'id' });
  const newMsIds = p.proposal.milestones.map((m) => m.id);
  const allBaseKept = baseMsIds.every((id) => newMsIds.includes(id));
  const uniqueMsIds = new Set(newMsIds).size === newMsIds.length;
  assert(allBaseKept && newMsIds.length === baseMsIds.length + 1 && uniqueMsIds, 'G4: Adding genuinely new milestone preserves existing IDs and generates unique new ID');

  // G5: No dangling dependency references exist
  const validIds = new Set(p.proposal.activities.map((a) => a.id));
  const noDangling = p.proposal.activities.every((a) => (a.dependencies || []).every((dep) => validIds.has(dep)));
  assert(noDangling, 'G5: Zero dangling activity dependency references');
}

/* ==================== H. BOUND-02: STALE DELIVERABLE NARRATIVE DETECTION ==================== */
console.log('\n--- H. BOUND-02: Stale Deliverable Narrative Detection ---');
{
  // H1: Explicit current-scope narrative reference is updated surgically without altering surrounding prose or other counts
  const p1 = makeFixtureProject();
  p1.proposal.approach = 'Konsep kampanye memproduksi 3 Short Videos untuk Reels dan 8 Menu Photographs untuk katalog.';
  p1.proposal.rationale = 'Sebelumnya tim merencanakan 3 Short Videos untuk tahap awal.';
  p1.assessment.background = 'Sebagai contoh, kompetitor biasanya membuat 3 Short Videos per bulan.';
  const r1 = parseAndApplyDeliverableCorrection('Kurangi satu short video.', p1, { lang: 'id' });
  assert(p1.proposal.approach.includes('2 Short Videos') && p1.proposal.approach.includes('8 Menu Photographs'), 'H1a: Explicit current-scope "3 Short Videos" updated to "2 Short Videos" while preserving "8 Menu Photographs"');
  assert(p1.proposal.rationale.includes('3 Short Videos'), 'H1b: Historical reference ("Sebelumnya... 3 Short Videos") preserved untouched');
  assert(p1.assessment.background.includes('3 Short Videos'), 'H1c: Illustrative example ("Sebagai contoh... 3 Short Videos") preserved untouched');
  assert((r1.narrativeAudit || []).some((a) => a.kind === 'explicit_current_scope' && a.action === 'updated'), 'H1d: Audit records explicit_current_scope updated');
  assert((r1.narrativeAudit || []).some((a) => a.kind === 'historical_reference' && a.action === 'preserved_historical'), 'H1e: Audit records historical_reference preserved');
  assert((r1.narrativeAudit || []).some((a) => a.kind === 'illustrative_example' && a.action === 'preserved_example'), 'H1f: Audit records illustrative_example preserved');

  // H2: Ambiguous qualifier/range reference is preserved AND surfaces a clear review warning
  const p2 = makeFixtureProject();
  p2.proposal.approach = 'Target produksi mencakup minimal 3 Short Videos untuk uji coba konten.';
  const r2 = parseAndApplyDeliverableCorrection('Kurangi satu short video.', p2, { lang: 'id' });
  assert(p2.proposal.approach.includes('minimal 3 Short Videos'), 'H2a: Ambiguous qualifier ("minimal 3 Short Videos") preserved untouched');
  assert((r2.narrativeWarnings || []).length > 0 && /Perlu Tinjauan Narasi/i.test(r2.narrativeWarnings![0]), 'H2b: Ambiguous reference surfaces clear narrative review warning');

  // H3: Removed deliverable referenced in narrative is preserved AND flagged for review (never silently mangles grammar)
  const p3 = makeFixtureProject();
  p3.proposal.approach = 'Cerita utama dibuka melalui 1 Hero Video berdurasi 60 detik.';
  const r3 = parseAndApplyDeliverableCorrection('Hapus Hero Video.', p3, { lang: 'id' });
  assert(p3.proposal.approach.includes('1 Hero Video'), 'H3a: Narrative mentioning removed "1 Hero Video" preserved verbatim');
  assert((r3.narrativeWarnings || []).length > 0 && /dihapus/i.test(r3.narrativeWarnings![0]), 'H3b: Removed deliverable in narrative emits clear review warning');
}

console.log(`\n=== SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
if (failed > 0) process.exit(1);
