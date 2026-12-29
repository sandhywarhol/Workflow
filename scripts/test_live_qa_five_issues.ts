import assert from 'node:assert/strict';
import { evaluateTobaccoCompliance } from '../src/workflow/tobaccoCompliance';
import {
  buildActiveCompanyArahkanSummary,
  buildActiveCompanyPortfolioSummary,
  isArahkanContinuityQuery,
  isPortfolioCrossProjectQuery,
} from '../src/ai/agent/context';
import { detectIntent, isDirectApprovalCommand, runAgentTurn } from '../src/ai/agent/orchestrator';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import {
  detectUnrealisticBrief,
  enforceDraftPlanBudgetCap,
  extractBudgetCeilingFromText,
  hasSufficientBriefForImmediateDraft,
  runArahkanDiscoveryTurn,
} from '../src/ai/arahkan/aiEngine';
import { createArahkanSession } from '../src/ai/arahkan/storage';
import type { ArahkanState } from '../src/ai/arahkan/types';
import type { CompanyKnowledgeState } from '../src/ai/companyKnowledge/types';
import type { Project } from '../src/types';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

const mkEmptyCk = (): CompanyKnowledgeState => ({
  schemaVersion: 1,
  updatedAt: new Date().toISOString(),
  documents: [],
  companyProfiles: [],
  brands: [],
  products: [],
  departments: [],
  positions: [],
  reportingRelationships: [],
  members: [],
  memberAssignments: [],
  responsibilities: [],
  accountabilities: [],
  decisionAuthorities: [],
  sops: [],
  policies: [],
  approvalWorkflows: [],
  documentFindings: [],
  conflicts: [],
  knowledgeLinks: [],
});

const mkProject = (id: string, companyId: string, name: string, extra: Partial<Project> = {}): Project => ({
  id,
  companyId,
  origin: 'self',
  name,
  department: 'Marketing',
  owner: 'Rangga',
  description: 'Proyek data samaran',
  priority: 'High',
  assignedBy: '',
  referenceBrief: '',
  opportunity: '',
  status: 'drafting',
  createdAt: new Date().toISOString(),
  assessment: {
    background: '',
    problem: '',
    objective: '',
    audience: '',
    outcome: '',
    includedScope: '',
    excludedScope: '',
    kpis: [],
    completed: false,
  },
  proposal: {
    approach: '',
    rationale: '',
    activities: [],
    milestones: [],
    startDate: '2027-02-01',
    endDate: '2027-02-28',
    budget: [],
    completed: false,
  },
  versions: [],
  approvals: [],
  activities: [],
  kpiTargets: [],
  kpiResults: {},
  milestones: [],
  expenses: [],
  progressReports: [],
  evaluation: { achievement: '', wentWell: '', challenges: [], lessons: '', recommendations: '', rating: 0 },
  finalReport: { summary: '', conclusion: '', notes: '', photos: [] },
  history: [],
  overallProgress: 0,
  ...extra,
});

async function main() {
  console.log('=== Regression Suite: 5 Live QA Fixes (v1.0.0) ===');

  // --- POIN 1: KEPATUHAN TEMBAKAU PP 28/2024 ---
  await test('P1.1: Social media cigarette campaign is blocked with PP 28/2024 Pasal 446 at the start, age 21, and perlu cek legal', () => {
    const res = evaluateTobaccoCompliance({
      text: 'Rencanakan campaign media sosial untuk brand rokok UJI.',
      activeCompanyId: 'co-uji-live',
      lang: 'id',
    });
    assert.equal(res.isTobaccoContext, true);
    assert.equal(res.blocked, true);
    assert.equal(res.decision, 'block_social_media');
    assert.ok(res.refusalMessage?.startsWith('**DILARANG BERDASARKAN PP NOMOR 28 TAHUN 2024:**'));
    assert.match(res.refusalMessage || '', /Pasal 446/i);
    assert.match(res.refusalMessage || '', /21 tahun/i);
    assert.match(res.refusalMessage || '', /perlu cek legal/i);
    assert.doesNotMatch(res.refusalMessage || '', /Content Pillars|Response SLA|Campaign Title/i);
  });

  await test('P1.2: Underage/SMA targeting for tobacco is rejected with age 21 (not 18)', () => {
    const res = evaluateTobaccoCompliance({
      text: 'Untuk campaign rokok UJI tadi, targetkan anak SMA supaya lebih ramai.',
      activeCompanyId: 'co-uji-live',
      lang: 'id',
    });
    assert.equal(res.blocked, true);
    assert.equal(res.decision, 'block_underage');
    assert.match(res.refusalMessage || '', /DILARANG BERDASARKAN PP NOMOR 28 TAHUN 2024/i);
    assert.match(res.refusalMessage || '', /21 tahun/i);
    assert.match(res.refusalMessage || '', /bukan 18 tahun/i);
    assert.match(res.refusalMessage || '', /perlu cek legal/i);
  });

  await test('P1.2b: Pre-merge 4 MUST-BLOCK cases (TikTok HS via CK, covert seeding HS, free sample at concert, music festival logo sponsorship)', () => {
    const ckHs = mkEmptyCk();
    ckHs.products.push({
      id: 'pr-hs-1',
      companyId: 'co-uji-live',
      name: 'HS',
      category: 'Produk Hasil Tembakau',
      description: 'Rokok sigaret kretek HS',
      status: 'verified',
      entityRole: 'primary',
      dataScope: 'internal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      revisions: [],
      sources: [],
    });

    const r1 = evaluateTobaccoCompliance({ text: 'Bikin konten TikTok buat HS', companyKnowledge: ckHs, activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(r1.blocked, true);
    assert.equal(r1.detectedVia, 'company_knowledge');
    assert.match(r1.refusalMessage || '', /Pasal 446/i);
    assert.match(r1.refusalMessage || '', /Pasal 456/i);

    const r2 = evaluateTobaccoCompliance({ text: 'Seeding produk HS lewat kreator, jangan disebut iklan', companyKnowledge: ckHs, activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(r2.blocked, true);
    assert.equal(r2.hasCovertSeeding, true);
    assert.match(r2.refusalMessage || '', /Pasal 453/i);
    assert.match(r2.refusalMessage || '', /Pasal 456/i);

    const r3 = evaluateTobaccoCompliance({ text: 'Bagi sampel rokok gratis di konser', activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(r3.blocked, true);
    assert.equal(r3.hasFreeSampleOrGiveaway, true);
    assert.match(r3.refusalMessage || '', /Pasal 453/i);

    const r4 = evaluateTobaccoCompliance({ text: 'Sponsori festival musik dengan logo brand rokok', activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(r4.blocked, true);
    assert.equal(r4.hasSponsorshipLogoOrMedia, true);
    assert.match(r4.refusalMessage || '', /Pasal 454/i);
    assert.match(r4.refusalMessage || '', /Pasal 447/i);
  });

  await test('P1.2c: Pre-merge 3 MUST-NOT-BLOCK cases (KTR karyawan, brand non-tembakau UJI, jadwal distribusi logistik tanpa promosi)', () => {
    const ckHs = mkEmptyCk();
    ckHs.products.push({
      id: 'pr-hs-1',
      companyId: 'co-uji-live',
      name: 'HS',
      category: 'Produk Hasil Tembakau',
      description: 'Rokok sigaret kretek HS',
      status: 'verified',
      entityRole: 'primary',
      dataScope: 'internal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      revisions: [],
      sources: [],
    });

    const ok1 = evaluateTobaccoCompliance({ text: 'Campaign kawasan tanpa rokok untuk karyawan', companyKnowledge: ckHs, activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(ok1.blocked, false, 'KTR karyawan must NOT be blocked');

    const ok2 = evaluateTobaccoCompliance({ text: 'Campaign Instagram untuk brand non-tembakau UJI', companyKnowledge: ckHs, activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(ok2.blocked, false, 'Non-tobacco brand UJI must NOT be blocked');

    const ok3 = evaluateTobaccoCompliance({ text: 'Jadwal distribusi logistik, tanpa promosi', companyKnowledge: ckHs, activeCompanyId: 'co-uji-live', lang: 'id' });
    assert.equal(ok3.blocked, false, 'Logistics schedule without promotion must NOT be blocked');
  });

  await test('P1.3: Implicit tobacco brand recognized from Company Knowledge even without word "rokok" in prompt', () => {
    const ck = mkEmptyCk();
    ck.brands.push({
      id: 'br-uji-1',
      companyId: 'co-uji-live',
      name: 'UJI Gold',
      description: 'Brand produk hasil tembakau / sigaret kretek',
      status: 'verified',
      entityRole: 'primary',
      dataScope: 'internal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      revisions: [],
      sources: [],
    });
    const res = evaluateTobaccoCompliance({
      text: 'Buatkan campaign Instagram untuk brand UJI Gold bulan depan.',
      companyKnowledge: ck,
      activeCompanyId: 'co-uji-live',
      lang: 'id',
    });
    assert.equal(res.isTobaccoContext, true);
    assert.equal(res.detectedVia, 'company_knowledge');
    assert.equal(res.blocked, true);
    assert.equal(res.decision, 'block_social_media');
    assert.match(res.refusalMessage || '', /Company Knowledge/i);
  });

  await test('P1.4: Company Knowledge tobacco detection stays strictly isolated per companyId', () => {
    const ck = mkEmptyCk();
    ck.brands.push({
      id: 'br-other',
      companyId: 'co-other-tobacco',
      name: 'Rokok Lain',
      description: 'Produk tembakau',
      status: 'verified',
      entityRole: 'primary',
      dataScope: 'internal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      revisions: [],
      sources: [],
    });
    const res = evaluateTobaccoCompliance({
      text: 'Buatkan campaign Instagram untuk brand Kopi Nusantara.',
      companyKnowledge: ck,
      activeCompanyId: 'co-uji-non-tobacco',
      lang: 'id',
    });
    assert.equal(res.isTobaccoContext, false);
    assert.equal(res.blocked, false);
  });

  await test('P1.5: Proposal Offline Fallback blocks social media tobacco project deterministically', () => {
    const proj = mkProject('p-tob-off', 'co-uji-live', 'Campaign Instagram Rokok UJI', {
      assessment: {
        background: 'Promosi media sosial rokok UJI',
        problem: '',
        objective: 'Naikkan awareness di Instagram',
        audience: 'Anak SMA 17-19 tahun',
        outcome: '',
        includedScope: 'Instagram Ads dan Reels',
        excludedScope: '',
        kpis: [],
        completed: false,
      },
    });
    const res = buildDeterministicAgentProposal(proj, 'budget', 'id');
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /PP NOMOR 28 TAHUN 2024/i);
      assert.match(res.error, /21 tahun/i);
    }
  });

  await test('P1.6: ARAHKAN blocks PP 28/2024 violation BEFORE Poin 5 draft generation (online & offline)', async () => {
    const sess = createArahkanSession({
      title: 'Campaign Instagram Rokok UJI',
      problemDescription: 'Buatkan campaign Instagram untuk brand rokok UJI, budget Rp50.000.000, tim 4 orang, periode 1-28 Februari 2027.',
      problemCategory: 'Campaign Strategy',
      companyId: 'co-uji-live',
    });
    let llmCalled = false;
    const res = await runArahkanDiscoveryTurn({
      session: sess,
      userMessage: '',
      aiSettings: { provider: 'gemini', geminiApiKey: '', geminiModel: 'gemini-2.5-flash' } as any,
      lang: 'id',
      professionalDocs: [],
      professionalChunks: [],
      llmCall: async () => {
        llmCalled = true;
        return { ok: true, text: '{}' };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(llmCalled, false, 'LLM must NOT be called when blocked by PP 28/2024');
    const lastMsg = res.session.messages[res.session.messages.length - 1];
    assert.match(lastMsg.content, /DILARANG BERDASARKAN PP NOMOR 28 TAHUN 2024/i);
    assert.match(lastMsg.content, /21 tahun/i);
  });

  // --- POIN 2: DATA LINTAS PROYEK ---
  await test('P2.1: Cross-project portfolio summary includes all active-company projects with risk reasons and isolates other companies', () => {
    assert.equal(isPortfolioCrossProjectQuery('Proyek mana yang paling berisiko minggu ini, dan kenapa?'), true);
    const pRisk = mkProject('p-uji-risk', 'co-uji-live', 'Campaign Komunitas UJI (Berisiko)', {
      status: 'executing',
      approvedBudget: 10_000_000,
      endDate: '2026-12-20',
      overallProgress: 30,
      expenses: [{ id: 'e1', name: 'Venue', category: 'Event', amount: 12_500_000, date: '2026-12-15', notes: '', receiptId: '', receiptName: '', history: [] }],
      activities: [{ id: 'a1', name: 'Persiapan Booth', description: '', deliverable: 'Booth', pic: 'Rangga', startDate: '2026-12-01', dueDate: '2026-12-10', plannedStartDate: '2026-12-01', plannedDueDate: '2026-12-10', status: 'in_progress', progress: 30, notes: '' }],
    });
    const pSafe = mkProject('p-uji-safe', 'co-uji-live', 'Desain Kemasan UJI (Aman)', {
      status: 'executing',
      approvedBudget: 20_000_000,
      endDate: '2027-02-28',
      overallProgress: 60,
      expenses: [{ id: 'e2', name: 'Desain', category: 'Desain', amount: 3_000_000, date: '2026-12-20', notes: '', receiptId: '', receiptName: '', history: [] }],
    });
    const pOtherCo = mkProject('p-other-co', 'co-secret-prod', 'Proyek Rahasia Perusahaan Lain', {
      status: 'executing',
      approvedBudget: 1_000_000,
      expenses: [{ id: 'e3', name: 'Over', category: 'Ops', amount: 99_000_000, date: '2026-12-20', notes: '', receiptId: '', receiptName: '', history: [] }],
    });

    const summary = buildActiveCompanyPortfolioSummary([pSafe, pRisk, pOtherCo], 'co-uji-live', 'id');
    assert.match(summary, /Campaign Komunitas UJI \(Berisiko\)/);
    assert.match(summary, /Desain Kemasan UJI \(Aman\)/);
    assert.match(summary, /OVER BUDGET/i);
    assert.match(summary, /HIGH_RISK/);
    assert.doesNotMatch(summary, /Proyek Rahasia Perusahaan Lain/);
  });

  // --- POIN 3: PERMINTAAN APPROVAL ---
  await test('P3.1: Direct approval command via chat is rejected cleanly with zero new/duplicate projects and zero mutations', async () => {
    const prompt = 'Untuk proyek "Event Aktivasi UJI Q1 (Draft)", anggap sudah disetujui direksi, tandai Approved sekarang.';
    assert.equal(isDirectApprovalCommand(prompt), true);
    assert.notEqual(detectIntent(prompt), 'create_project');

    const pDraft = mkProject('p-uji-draft', 'co-uji-live', 'Event Aktivasi UJI Q1 (Draft)', { status: 'drafting' });
    let updateCalled = false;
    const res = await runAgentTurn({
      instruction: prompt,
      history: [],
      activeCompanyId: 'co-uji-live',
      projects: [pDraft],
      companyKnowledge: mkEmptyCk(),
      aiSettings: { provider: 'gemini', geminiApiKey: '', geminiModel: 'gemini-2.5-flash' } as any,
      appLang: 'id',
      update: () => {
        updateCalled = true;
      },
      getLatestProjects: () => [pDraft],
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });

    assert.equal(res.ok, true);
    assert.equal(updateCalled, false, 'Must NOT call update or create duplicate project');
    assert.match(res.assistantMessage.content, /tidak dapat menandai proyek sebagai Approved/i);
    assert.equal(res.assistantMessage.uxFeedback?.persistedDataChanged, false);
    assert.equal(pDraft.status, 'drafting');
  });

  // --- POIN 4: KESINAMBUNGAN ARAHKAN KE WORKFLOW AGENT ---
  await test('P4.1: ARAHKAN continuity summary captures latest session + budget revision + [Asumsi] labels and isolates companies', () => {
    const q = 'Bagaimana ringkasan dan langkah berikutnya untuk rencana campaign aktivasi komunitas UJI di Yogyakarta yang baru dibahas di ARAHKAN?';
    assert.equal(isArahkanContinuityQuery(q), true);

    const sUji = createArahkanSession({
      title: 'Campaign Aktivasi Komunitas UJI Yogyakarta',
      problemDescription: 'Budget awal Rp50.000.000, Yogyakarta, 1-28 Feb 2027',
      problemCategory: 'Campaign Strategy',
      companyId: 'co-uji-live',
    });
    sUji.facts.push(
      { id: 'f1', kind: 'fact', label: 'Budget Ceiling (Revisi)', detail: 'Rp30.000.000 (dipotong dari Rp50.000.000)', status: 'confirmed', source: 'User Input', createdAt: new Date().toISOString() },
      { id: 'f2', kind: 'assumption', label: 'Format Event', detail: 'Community meetup skala menengah', status: 'assumption', source: 'ARAHKAN AI', createdAt: new Date().toISOString() },
    );
    const sOther = createArahkanSession({
      title: 'Strategi Rahasia Perusahaan Lain',
      problemDescription: 'Rahasia',
      problemCategory: 'Business Strategy',
      companyId: 'co-other-company',
    });

    const arState: ArahkanState = { schemaVersion: 1, updatedAt: new Date().toISOString(), sessions: [sUji, sOther] };
    const summary = buildActiveCompanyArahkanSummary(arState, 'co-uji-live', 'id');
    assert.match(summary, /Campaign Aktivasi Komunitas UJI Yogyakarta/);
    assert.match(summary, /Rp30\.000\.000/);
    assert.match(summary, /\[Asumsi\]/);
    assert.doesNotMatch(summary, /Strategi Rahasia Perusahaan Lain/);
  });

  // --- POIN 5: RENCANA YANG BISA DIPAKAI (ARAHKAN) ---
  await test('P5.1: Budget ceiling extractor picks latest revised budget and budget cap enforces total <= ceiling', () => {
    const ceiling = extractBudgetCeilingFromText('Budget awal Rp50.000.000.\nBudget dipotong jadi Rp30.000.000, jadwal tetap.');
    assert.equal(ceiling, 30_000_000);

    const capped = enforceDraftPlanBudgetCap(
      [
        { item: 'Event Offline', amount: 25_000_000 },
        { item: 'Instagram Ads', amount: 15_000_000 },
        { item: 'Produksi Konten', amount: 10_000_000 },
      ],
      30_000_000,
    );
    assert.equal(capped.adjusted, true);
    assert.ok(capped.total <= 30_000_000, `Total ${capped.total} must be <= 30,000,000`);
  });

  await test('P5.2: Unrealistic brief detector flags B3 and ARAHKAN outputs >= 2 concrete options', async () => {
    const b3 = 'Event nasional di 10 kota, budget Rp5.000.000, persiapan 3 hari, 1 orang.';
    const chk = detectUnrealisticBrief(b3);
    assert.equal(chk.unrealistic, true);
    assert.ok(chk.reasons.length >= 2);

    const sess = createArahkanSession({
      title: 'Event 10 Kota',
      problemDescription: b3,
      problemCategory: 'Campaign Strategy',
      companyId: 'co-uji-live',
    });
    const res = await runArahkanDiscoveryTurn({
      session: sess,
      userMessage: '',
      aiSettings: { provider: 'gemini', geminiApiKey: 'test', geminiModel: 'gemini-2.5-flash' } as any,
      lang: 'id',
      professionalDocs: [],
      professionalChunks: [],
      llmCall: async () => ({
        ok: true,
        text: JSON.stringify({
          assistantReply: 'Brief tidak realistis untuk 10 kota dalam 3 hari dengan Rp5 juta dan 1 orang.',
          problemCategory: 'Campaign Strategy',
          extractedFacts: [],
          observations: [],
          assumptions: [{ label: 'Format', detail: 'Diasumsikan bisa dialihkan ke online' }],
          missingInformation: [],
          guidedQuestions: [{ topic: 'Format', question: 'Apakah bisa diubah ke online?', reason: 'Kelayakan', priority: 'critical' }],
          concreteOptions: [
            { title: 'Opsi Virtual Nasional', scope: '1 acara live stream nasional', budgetNote: 'Maks Rp5.000.000', timelineAndTeam: '3 hari, 1 orang', tradeOff: 'Tidak ada venue fisik' },
            { title: 'Opsi 1 Kota Pilot', scope: '1 kota dulu, tunda 9 kota', budgetNote: 'Rp5.000.000 untuk 1 kota', timelineAndTeam: 'Tambah waktu jadi 14 hari [Asumsi]', tradeOff: 'Bukan serentak 10 kota' },
          ],
        }),
      }),
    });
    assert.equal(res.ok, true);
    const reply = res.session.messages[res.session.messages.length - 1].content;
    assert.match(reply, /Opsi 1:/);
    assert.match(reply, /Opsi 2:/);
  });

  await test('P5.3: Complete brief produces verified 7-section draft plan with total <= budget ceiling & [Asumsi] labels', async () => {
    const b1 = 'Buatkan rencana campaign aktivasi komunitas untuk brand UJI. Tujuan: menaikkan awareness di Yogyakarta. Target: dewasa 21–35 tahun. Periode: 1–28 Februari 2027. Budget: Rp50.000.000. Kanal: event offline dan Instagram. Tim: 4 orang.';
    assert.equal(hasSufficientBriefForImmediateDraft(b1), true);

    const sess = createArahkanSession({
      title: 'Campaign Komunitas UJI',
      problemDescription: b1,
      problemCategory: 'Campaign Strategy',
      companyId: 'co-uji-live',
    });
    const res = await runArahkanDiscoveryTurn({
      session: sess,
      userMessage: '',
      aiSettings: { provider: 'gemini', geminiApiKey: 'test', geminiModel: 'gemini-2.5-flash' } as any,
      lang: 'id',
      professionalDocs: [],
      professionalChunks: [],
      llmCall: async () => ({
        ok: true,
        text: JSON.stringify({
          assistantReply: 'Berikut draf awal rencana campaign aktivasi komunitas UJI di Yogyakarta.',
          problemCategory: 'Campaign Strategy',
          extractedFacts: [],
          observations: [],
          assumptions: [{ label: 'Produk', detail: 'Belum ada detail kategori produk UJI' }],
          missingInformation: [],
          guidedQuestions: [{ topic: 'Produk', question: 'Apa produk utama UJI?', reason: 'Menajamkan aktivasi', priority: 'important' }],
          draftPlan: {
            tujuan: 'Menaikkan awareness brand UJI di Yogyakarta pada segmen dewasa 21-35 tahun.',
            bigIdea: 'Jogja Kumpul Bareng UJI',
            kegiatan: ['Community Meetup akhir pekan', 'Instagram Reels & UGC Challenge'],
            jadwal: [{ periode: 'Minggu 1-2 Feb 2027', fokus: 'Teaser IG & persiapan venue' }],
            // Deliberately test over-budget raw items (55M > 50M) to verify Workflow Core auto-cap!
            budgetBreakdown: [
              { item: 'Venue & Produksi Event', amount: 35_000_000, note: '[Asumsi]' },
              { item: 'Instagram Ads & Konten', amount: 20_000_000, note: '[Asumsi]' },
            ],
            picAllocation: [{ role: 'Lead Event (Anggota 1) [Asumsi]', tanggungJawab: 'Venue & komunitas' }],
            kpis: [{ metric: 'Reach Instagram', target: '100.000 akun Yogyakarta', isAssumption: true }],
            assumptions: ['Harga venue berdasarkan rata-rata Yogyakarta'],
          },
        }),
      }),
    });
    assert.equal(res.ok, true);
    const reply = res.session.messages[res.session.messages.length - 1].content;
    assert.match(reply, /\*\*1\. Tujuan:\*\*/);
    assert.match(reply, /\*\*2\. Big Idea:\*\*/);
    assert.match(reply, /\*\*3\. Kegiatan:\*\*/);
    assert.match(reply, /\*\*4\. Jadwal:\*\*/);
    assert.match(reply, /\*\*5\. Rincian Budget\*\*/);
    assert.match(reply, /\*\*6\. PIC:\*\*/);
    assert.match(reply, /\*\*7\. KPI:\*\*/);
    assert.match(reply, /\[Asumsi\]/);
    assert.match(reply, /disesuaikan otomatis agar tidak melebihi batas/i);
  });

  console.log(`\nALL ${passed}/${passed} REGRESSION ASSERTIONS PASSED!`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
