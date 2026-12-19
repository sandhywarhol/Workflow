/**
 * Phase 2A — P0 Intent Routing & Conversation Safety Regression Suite
 *
 * Verifies that analytical, diagnostic, strategic, decision-oriented, and ambiguous prompts
 * NEVER default to automatic project creation (`create_project`), while preserving explicit
 * project creation, structured project briefs, and active-project Flow B / Flow C routing.
 *
 * Run with: npx tsx scripts/test_intent_routing_phase2a.ts
 */
import { detectIntent } from '../src/ai/agent/orchestrator';
import { newProject } from '../src/store';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const draftProject = newProject({
  name: 'Barakaya — Q1 Draft',
  brand: 'Barakaya',
  company: 'Barakaya',
  industry: 'E-commerce',
  objective: 'Increase organic store conversion',
});

const approvedProject = {
  ...newProject({
    name: 'Jasmine Eatery — Ramadan 2027',
    brand: 'Jasmine Eatery',
    company: 'Jasmine Group',
    industry: 'F&B',
    objective: 'Increase Ramadan sales',
  }),
  status: 'in_progress' as const,
};

console.log('\n=== PHASE 2A — INTENT ROUTING & CONVERSATION SAFETY TESTS ===\n');

// 1. Exact Phase 1 TEST-C and TEST-E prompts (No Active Project)
console.log('1. Exact Phase 1 TEST-C & TEST-E (No Active Project)');
const TEST_C =
  'Lakukan diagnosa masalah bisnis Barakaya berdasarkan data Company Knowledge. Pisahkan secara tegas antara masalah marketing, masalah produk/positioning, masalah pricing, masalah operasional/kapasitas kreatif, dan kesenjangan data (missing information). Jangan mengarang data yang tidak ada.';
const TEST_E =
  'Apakah Barakaya saat ini benar-benar membutuhkan kampanye marketing besar-besaran, atau justru intervensi lain (operasional, produk, data, atau optimasi toko) yang lebih mendesak? Berikan keputusan tegas (Ya / Tidak / Belum Sekarang) beserta justifikasi berbasis bukti Company Knowledge.';

assert(
  detectIntent(TEST_C, undefined) === 'analyze_or_chat',
  'TEST-C (no activeProject) routes to analyze_or_chat',
  `got ${detectIntent(TEST_C, undefined)}`,
);
assert(
  detectIntent(TEST_E, undefined) === 'analyze_or_chat',
  'TEST-E (no activeProject) routes to analyze_or_chat',
  `got ${detectIntent(TEST_E, undefined)}`,
);

// 2. Exact Phase 1 TEST-A, B, D, F prompts (No Active Project)
console.log('\n2. Phase 1 TEST-A, TEST-B, TEST-D, TEST-F (No Active Project)');
const TEST_A =
  'Berdasarkan Company Knowledge perusahaan aktif, jelaskan struktur bisnis Barakaya saat ini: apa perbedaan BM (BarakayaMockup), BD (BarakayaDaily), dan BARABEL, fakta mana yang bersifat historis vs aktif, status verifikasi data (verified vs needs_review vs proposed), dan informasi apa yang masih belum tersedia?';
const TEST_B =
  'Analisis performa keuangan Barakaya dari Mei hingga November 2026 berdasarkan Company Knowledge. Hitung total net profit September dan Oktober 2026 tanpa menghitung ganda angka gabungan dan komponen per toko, jelaskan perbandingan tren BM vs BD, serta jelaskan status atribusi data November 2026.';
const TEST_D =
  'Evaluasi peluang strategis Barakaya ke depan berdasarkan Company Knowledge. Bandingkan peluang dari lini produk inti saat ini vs ide produk potensial yang tercatat, dengan mempertimbangkan batasan positioning masing-masing toko dan keputusan owner yang sudah ada. Jangan perlakukan ide potensial sebagai keputusan yang sudah disetujui.';
const TEST_F =
  'Jika kita merancang strategi kampanye yang realistis dan proporsional untuk lini Barakaya yang paling siap (tetap menjaga pemisahan brand BM, BD, BARABEL serta seluruh batasan operasional dan data yang belum tersedia), susun rekomendasi strategi kampanye menggunakan framework Professional Knowledge yang relevan. Pisahkan dengan jelas antara fakta dari Company Knowledge, rekomendasi [Proposed], dan hal yang masih [NEEDS_CONFIRMATION].';

assert(detectIntent(TEST_A, undefined) === 'analyze_or_chat', 'TEST-A routes to analyze_or_chat');
assert(detectIntent(TEST_B, undefined) === 'analyze_or_chat', 'TEST-B routes to analyze_or_chat');
assert(detectIntent(TEST_D, undefined) === 'analyze_or_chat', 'TEST-D routes to analyze_or_chat');
assert(detectIntent(TEST_F, undefined) === 'analyze_or_chat', 'TEST-F routes to analyze_or_chat');

// 3. Required Cases A through G (No Active Project)
console.log('\n3. Required Phase 2A Test Matrix (Cases A–G, No Active Project)');
const casesNoProject: Array<{ id: string; prompt: string; expected: 'create_project' | 'analyze_or_chat' }> = [
  { id: 'A', prompt: 'Buatkan proposal campaign untuk Barakaya.', expected: 'create_project' },
  { id: 'B', prompt: 'Apakah Barakaya perlu campaign sekarang?', expected: 'analyze_or_chat' },
  { id: 'C', prompt: 'Analisis masalah bisnis Barakaya dan tentukan prioritasnya.', expected: 'analyze_or_chat' },
  { id: 'D', prompt: 'Saya ingin membuat project campaign untuk BM.', expected: 'create_project' },
  { id: 'E', prompt: 'Apa kelemahan strategi pemasaran Barakaya?', expected: 'analyze_or_chat' },
  { id: 'F', prompt: 'Tolong evaluasi apakah bisnis ini siap melakukan campaign.', expected: 'analyze_or_chat' },
  { id: 'G1', prompt: 'Kita mau bahas Barakaya untuk kuartal depan.', expected: 'analyze_or_chat' },
  { id: 'G2', prompt: 'Bantu saya memikirkan arah toko BM dan BD.', expected: 'analyze_or_chat' },
  { id: 'G3', prompt: 'Halo, saya butuh pandangan strategis tentang bisnis saya.', expected: 'analyze_or_chat' },
];

for (const c of casesNoProject) {
  const actual = detectIntent(c.prompt, undefined);
  assert(actual === c.expected, `Case ${c.id}: "${c.prompt}" -> ${c.expected}`, `got ${actual}`);
}

// 4. Evaluative Questions Containing Creation Words Must NOT Auto-Create
console.log('\n4. Interrogative / Evaluative Questions Containing Creation Keywords');
const questionTraps = [
  'Apakah Barakaya perlu membuat campaign baru?',
  'Perlukah kita mulai campaign sekarang atau fokus optimasi listing dulu?',
  'Should we create a new campaign for BM right now?',
  'Evaluasi apakah kita butuh buat proposal campaign bulan ini.',
  'Menurut Anda, apakah tepat jika kita mulai proyek baru sekarang? Berikan justifikasi.',
];
for (const q of questionTraps) {
  const actual = detectIntent(q, undefined);
  assert(actual === 'analyze_or_chat', `Trap: "${q}" -> analyze_or_chat`, `got ${actual}`);
}

// 5. Explicit Creation & Structured Project Briefs Still Route to create_project
console.log('\n5. Explicit Project Creation & Structured Project Briefs');
const explicitCreates = [
  'Buat project baru untuk peluncuran produk Q2.',
  'Create proposal for BarakayaDaily Q2 campaign.',
  'Mulai project optimasi visual BM.',
  'Susun project plan untuk produksi katalog baru.',
  `Project: Jasmine Eatery — Ramadan Campaign 2027
Objective: Increase Ramadan sales
Budget Ceiling: Rp5.000.000
Deliverables: 1 Hero Video, 3 Short Videos, 8 Menu Photos
KPI: Sales Growth 15%, Total Views 150,000`,
];
for (const p of explicitCreates) {
  const actual = detectIntent(p, undefined);
  assert(actual === 'create_project', `Create: "${p.slice(0, 55)}..." -> create_project`, `got ${actual}`);
}

// 6. Active-Project Routing Preservation (Flow B & Flow C)
console.log('\n6. Active-Project Condition (Flow B & Flow C Preservation)');
assert(detectIntent(TEST_C, draftProject) === 'analyze_or_chat', 'Active draft + TEST-C -> analyze_or_chat');
assert(detectIntent(TEST_E, draftProject) === 'analyze_or_chat', 'Active draft + TEST-E -> analyze_or_chat');
assert(
  detectIntent('Apa kelemahan strategi pemasaran Barakaya?', draftProject) === 'analyze_or_chat',
  'Active draft + Case E -> analyze_or_chat',
);
assert(
  detectIntent('Analisis masalah bisnis Barakaya dan tentukan prioritasnya.', draftProject) === 'analyze_or_chat',
  'Active draft + Case C -> analyze_or_chat',
);
assert(
  detectIntent('Kurangi satu short video.', draftProject) === 'update_project',
  'Active draft + deliverable reduction -> update_project',
);
assert(
  detectIntent('Batalkan persetujuan KPI views.', draftProject) === 'update_project',
  'Active draft + KPI revocation -> update_project',
);
assert(
  detectIntent('Perkuat strategi visual dan geser jadwal shooting ke 10 Januari.', draftProject) === 'update_project',
  'Active draft + explicit update -> update_project',
);
assert(
  detectIntent('Buatkan proposal campaign untuk Barakaya.', draftProject) === 'create_project',
  'Active draft + explicit new proposal creation -> create_project',
);
assert(
  detectIntent('Apakah Barakaya perlu campaign sekarang?', approvedProject) === 'analyze_or_chat',
  'Active approved + Case B -> analyze_or_chat',
);

console.log(`\n=== SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
if (failed > 0) process.exit(1);
