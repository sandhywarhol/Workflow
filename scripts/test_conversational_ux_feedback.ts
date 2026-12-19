/**
 * Automated Regression Suite — Workflow Agent Conversational UX & Understanding Feedback
 * Covers deterministic state transitions, honest signal extraction, human-readable formatters,
 * ambiguity handling, user corrections, persistence-verified completion, Enter/duplicate guards,
 * and reduced-motion accessibility.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  analyzeUserMessageFeedback,
  buildCompletionFeedback,
  formatIdrHuman,
  formatKpiClassificationHuman,
  formatTimelineDeltaHuman,
} from '../src/ai/agent/conversationalFeedback';
import { resolveAgentResponseLanguage } from '../src/ai/agent/orchestrator';
import type { AgentMessage } from '../src/types';

let passed = 0;
let failed = 0;

function assert(cond: boolean, id: string, msg: string) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id}: ${msg}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${id}: ${msg}`);
  }
}

function run() {
  console.log('\n=== WORKFLOW AGENT CONVERSATIONAL UX & UNDERSTANDING FEEDBACK TESTS ===\n');

  // 1. Simple text answer -> no fabricated understanding, no unnecessary action preview
  const s1 = analyzeUserMessageFeedback('Halo, terima kasih ya.', 'id', false);
  assert(
    !s1.hasMaterialUnderstanding && s1.understandingItems.length === 0 && s1.actionPreview.length === 0,
    'UX-01',
    'Simple greeting does not fabricate understanding items or unnecessary action preview',
  );

  // 2. Budget + Contingency answer
  const s2 = analyzeUserMessageFeedback(
    'Budget maksimal 15 juta, tapi sisakan 2 juta untuk kebutuhan tak terduga.',
    'id',
    true,
  );
  assert(
    s2.phase === 'understood' &&
      !s2.isAmbiguous &&
      s2.understandingItems.some((i) => i.value === 'Rp15.000.000' && i.kind === 'explicit_fact') &&
      s2.understandingItems.some((i) => i.value === 'Rp2.000.000' && i.kind === 'explicit_fact') &&
      s2.understandingItems.some((i) => i.value === 'Rp13.000.000' && i.kind === 'interpretation') &&
      Boolean(s2.implication && /dana cadangan/i.test(s2.implication)) &&
      s2.actionPreview.length >= 2,
    'UX-02',
    'Budget + contingency extracts Rp15M ceiling, Rp2M reserve, Rp13M derived allocation, implication, and action preview',
  );

  // 3. KPI answer + human formatter
  const s3 = analyzeUserMessageFeedback('Target kenaikan penjualan 15% dan 150.000 views serta 250 pax reservasi.', 'id', true);
  assert(
    s3.understandingItems.some((i) => i.value === '15%') &&
      s3.understandingItems.some((i) => /150\.000 views/.test(i.value)) &&
      s3.understandingItems.some((i) => /250/.test(i.value)),
    'UX-03',
    'KPI answer extracts percentage, thousands-formatted views, and reservation count cleanly',
  );
  assert(
    /KPI bisnis/i.test(formatKpiClassificationHuman('BUSINESS', 'id')) &&
      /Business KPI/i.test(formatKpiClassificationHuman('BUSINESS', 'en')),
    'UX-04',
    'formatKpiClassificationHuman translates raw KPI classification into natural ID & EN explanations',
  );

  // 4. Timeline shift
  const s4 = analyzeUserMessageFeedback('Tolong undur deadline 7 hari dari jadwal sebelumnya.', 'id', true);
  assert(
    s4.understandingItems.some((i) => /Deadline bergeser 7 hari/i.test(i.value)) &&
      s4.actionPreview.some((a) => /jadwal/i.test(a)),
    'UX-05',
    'Timeline shift produces natural Indonesian description and schedule action preview',
  );
  assert(
    formatTimelineDeltaHuman(7, 'id').includes('7 hari') &&
      formatTimelineDeltaHuman(-3, 'en').includes('3 days earlier'),
    'UX-06',
    'formatTimelineDeltaHuman handles positive and negative deltas cleanly',
  );

  // 5. Multiple constraints in one message
  const s5 = analyzeUserMessageFeedback(
    'Budget maksimal 20 juta, target penjualan 12%, tambah 3 video reels, dan perpanjang 1 minggu.',
    'id',
    true,
  );
  assert(
    s5.understandingItems.length >= 4 && s5.actionPreview.length === 3,
    'UX-07',
    `Multiple constraints parsed cleanly (${s5.understandingItems.length} items, ${s5.actionPreview.length} concise actions)`,
  );

  // 6. Ambiguous answer -> needs_clarification (never promoted to confirmed fact)
  const s6 = analyzeUserMessageFeedback('Budget-nya sekitar 15 juta.', 'id', true);
  assert(
    s6.phase === 'needs_clarification' &&
      s6.isAmbiguous &&
      s6.understandingItems[0]?.kind === 'assumption' &&
      Boolean(s6.clarificationQuestion && /batas maksimal/i.test(s6.clarificationQuestion)) &&
      s6.actionPreview.length === 0,
    'UX-08',
    'Ambiguous budget triggers needs_clarification with assumption tag and clarifying question',
  );

  // 7. User correction
  const s7 = analyzeUserMessageFeedback(
    'Bukan, 15 juta itu untuk produksi saja, belum termasuk media placement.',
    'id',
    true,
  );
  assert(
    s7.isCorrection &&
      s7.understandingItems.some((i) => /produksi/i.test(i.value)) &&
      /koreksi/i.test(s7.understandingHeading),
    'UX-09',
    'User correction detected and updates understanding with production-only scope',
  );

  // 8. Human currency formatting
  assert(
    formatIdrHuman(15000000, 'id') === 'Rp15.000.000' &&
      formatIdrHuman(15000000, 'id', true) === 'Rp15 juta' &&
      formatIdrHuman(15000000, 'en') === 'Rp15,000,000',
    'UX-10',
    'formatIdrHuman formats full and compact IDR cleanly in ID and EN',
  );

  // 9. Verified completion — persisted project update
  const dummyMsg: AgentMessage = {
    id: 'm1',
    role: 'assistant',
    content: 'Updated.',
    ts: new Date().toISOString(),
    completedSections: ['Budget Allocation'],
  };
  const cPersisted = buildCompletionFeedback({
    parsed: s2,
    assistantMessage: dummyMsg,
    ok: true,
    persistedOk: true,
    projectMutated: true,
    lang: 'id',
  });
  assert(
    cPersisted.phase === 'completed' &&
      cPersisted.persistedDataChanged === true &&
      Boolean(cPersisted.completionNote && /tersimpan di draft proposal/i.test(cPersisted.completionNote)),
    'UX-11',
    'Completion feedback confirms persistence ONLY when Workflow Core confirms save',
  );

  // 10. Verified completion — advisory-only response (no project data mutated)
  const cAdvisory = buildCompletionFeedback({
    parsed: s1,
    assistantMessage: { id: 'm2', role: 'assistant', content: 'Analysis.', ts: new Date().toISOString() },
    ok: true,
    persistedOk: true,
    projectMutated: false,
    lang: 'id',
  });
  assert(
    cAdvisory.phase === 'completed' &&
      cAdvisory.persistedDataChanged === false &&
      Boolean(cAdvisory.completionNote && /tidak mengubah data proyek/i.test(cAdvisory.completionNote)),
    'UX-12',
    'Advisory-only response explicitly states no project data was modified',
  );

  // 11. Gemini API failure & Workflow Core persistence failure
  const cApiErr = buildCompletionFeedback({
    parsed: s2,
    assistantMessage: dummyMsg,
    ok: false,
    persistedOk: true,
    projectMutated: false,
    lang: 'id',
  });
  const cPersistErr = buildCompletionFeedback({
    parsed: s2,
    assistantMessage: dummyMsg,
    ok: true,
    persistedOk: false,
    persistenceError: 'IndexedDB QuotaExceeded',
    projectMutated: true,
    lang: 'id',
  });
  assert(
    cApiErr.phase === 'error' &&
      cApiErr.persistedDataChanged === false &&
      cPersistErr.phase === 'error' &&
      cPersistErr.persistedDataChanged === false &&
      Boolean(cPersistErr.errorRecovery?.includes('IndexedDB QuotaExceeded')),
    'UX-13',
    'API failure and persistence failure both produce honest error recovery state without claiming saved',
  );

  // 12. UI / Runner architectural safeguards (Enter guard, duplicate lock, no fake percentage bar, reduced motion)
  const runnerSrc = fs.readFileSync(path.resolve('src/ai/agent/runner.tsx'), 'utf8');
  const assistantSrc = fs.readFileSync(path.resolve('src/pages/Assistant.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve('src/styles.css'), 'utf8');

  assert(
    runnerSrc.includes('submittingRef.current = true') &&
      runnerSrc.includes("setUxPhase('message_received')") &&
      runnerSrc.includes("setUxPhase('executing')"),
    'UX-14',
    'runner.tsx enforces synchronous duplicate-submit lock and real lifecycle phase transitions',
  );
  assert(
    assistantSrc.includes('e.nativeEvent.isComposing || e.repeat') &&
      !assistantSrc.includes('Math.max(\n                                10,') &&
      assistantSrc.includes('btn-correct-understanding'),
    'UX-15',
    'Assistant.tsx enforces IME/repeat Enter guard, removes fake 10% progress bar, and includes lightweight correction trigger',
  );
  assert(
    cssSrc.includes('@media (prefers-reduced-motion: reduce)') &&
      cssSrc.includes('.ux-fb-card') &&
      cssSrc.includes('max-width: 680px') &&
      cssSrc.includes('overflow-wrap: anywhere'),
    'UX-16',
    'styles.css implements calm Editorial × Corporate UX feedback styling with reduced-motion and responsive overflow guards',
  );

  // 13. Strict Bilingual Localization & General Audience Refinement Checks
  assert(
    resolveAgentResponseLanguage('en') === 'en' && resolveAgentResponseLanguage('id') === 'id',
    'UX-17',
    'resolveAgentResponseLanguage strictly enforces appLang as single source of truth',
  );

  // English app with Indonesian user input -> 100% English feedback (no mixed Indonesian sentences)
  const enWithIdInput = analyzeUserMessageFeedback(
    'Anggaran proyek dibatasi Rp15.000.000, dengan Rp2.000.000 sebagai dana cadangan.',
    'en',
    true,
  );
  const enCombined = [
    enWithIdInput.understandingHeading,
    ...enWithIdInput.understandingItems.map((i) => `${i.label} ${i.value}`),
    enWithIdInput.implication || '',
    ...enWithIdInput.actionPreview,
  ].join(' ');
  assert(
    enWithIdInput.understandingHeading === 'I understand your requirements.' &&
      !/\b(Selanjutnya|Memperbarui|Dana cadangan|Anggaran proyek|Saya memahami)\b/i.test(enCombined) &&
      enCombined.includes('Rp15,000,000') &&
      enCombined.includes('Rp2,000,000') &&
      enCombined.includes('Rp13,000,000'),
    'UX-18',
    'English app mode with Indonesian user input produces 100% English feedback with zero Indonesian sentences',
  );

  // Indonesian app with English user input -> 100% Indonesian feedback (no mixed English sentences)
  const idWithEnInput = analyzeUserMessageFeedback(
    'The project budget is capped at Rp15,000,000, with Rp2,000,000 reserved for contingencies.',
    'id',
    true,
  );
  const idCombined = [
    idWithEnInput.understandingHeading,
    ...idWithEnInput.understandingItems.map((i) => `${i.label} ${i.value}`),
    idWithEnInput.implication || '',
    ...idWithEnInput.actionPreview,
  ].join(' ');
  assert(
    idWithEnInput.understandingHeading === 'Saya memahami kebutuhan Anda.' &&
      !/\b(I understand|Next, I will|Update the project|Preserve the)\b/i.test(idCombined) &&
      idCombined.includes('Rp15.000.000') &&
      idCombined.includes('Rp2.000.000') &&
      idCombined.includes('Rp13.000.000'),
    'UX-19',
    'Indonesian app mode with English user input produces 100% Indonesian feedback with zero English sentences',
  );

  // General audience check: zero personal/company-specific examples in Assistant.tsx or conversationalFeedback.ts
  const fbSrc = fs.readFileSync(path.resolve('src/ai/agent/conversationalFeedback.ts'), 'utf8');
  assert(
    !/Jasmine|Barakaya/i.test(assistantSrc) && !/Jasmine|Barakaya/i.test(fbSrc),
    'UX-20',
    'Assistant.tsx and conversationalFeedback.ts contain zero hardcoded personal/company examples',
  );

  // Orchestrator enforces STRICT LANGUAGE RULE and removes idHints override
  const orchSrc = fs.readFileSync(path.resolve('src/ai/agent/orchestrator.ts'), 'utf8');
  assert(
    orchSrc.includes('STRICT LANGUAGE RULE') &&
      orchSrc.includes('ATURAN BAHASA KETAT') &&
      !orchSrc.includes('idHints.test(instruction)'),
    'UX-21',
    'orchestrator.ts enforces strict bilingual Gemini prompt rules and never overrides appLang via input hints',
  );

  console.log(`\n=== CONVERSATIONAL UX FEEDBACK SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

run();
