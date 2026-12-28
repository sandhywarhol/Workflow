/**
 * Regression Test: Historical Reference Retrieval Scoping & Agent Execution Lifecycle
 *
 * Scenario: "buatkan saya rencana 90-day creative department execution plan untuk Mantra Aji Logistik"
 */
import assert from 'node:assert/strict';
import { retrieveRelevantContext } from '../src/ai/agent/context';
import { classifyTaskComplexity, routeModelTask } from '../src/ai/agent/router';
import { buildGeminiRequestBody, GeminiReasoningService } from '../src/ai/services/geminiReasoningService';
import { runAgentTurn } from '../src/ai/agent/orchestrator';
import { newProject } from '../src/store';

async function main() {
  const jasmineRamadan = newProject({
    name: 'Jasmine Eatery — Ramadan Campaign 2027',
    client: 'Jasmine Eatery',
    category: 'Campaign',
    department: 'Creative',
    companyId: 'comp-jasmine',
  });
  jasmineRamadan.description = 'Rencana creative campaign Ramadan untuk saya dan tim outlet F&B dengan plan konten iftar.';
  jasmineRamadan.assessment.objective = 'Increase Ramadan sales and iftar reservations';

  const jasmineChristmas = newProject({
    name: 'JASMINE GROUP CHRISTMAS HAMPERS CAMPAIGN 2026',
    client: 'Jasmine Group',
    category: 'Campaign',
    department: 'Creative',
    companyId: 'comp-jasmine',
  });
  jasmineChristmas.description = 'Creative hampers campaign untuk saya dan tim retail seasonal.';
  jasmineChristmas.assessment.objective = 'Sell Christmas gift hampers';

  const mantraExisting = newProject({
    name: 'Mantra Aji Logistik — Fleet & Warehouse B2B Launch',
    client: 'Mantra Aji Logistik',
    category: 'B2B Launch',
    department: 'Creative',
    companyId: 'comp-mantra',
  });
  mantraExisting.description = 'Armada logistik, freight forwarding, dan distribusi kargo antar pulau.';
  mantraExisting.assessment.objective = 'Generate B2B freight and warehouse leads';

  const allProjects = [jasmineRamadan, jasmineChristmas, mantraExisting];
  const instruction = 'buatkan saya rencana 90-day creative department execution plan untuk Mantra Aji Logistik';

  // 1. Historical reference retrieval: zero unrelated Jasmine projects, zero generic-word weak matches
  const refs = retrieveRelevantContext(instruction, allProjects, undefined, true, 'comp-mantra');
  assert.equal(
    refs.some((r) => /jasmine/i.test(r.projectName)),
    false,
    `Must NEVER retrieve unrelated Jasmine projects for Mantra Aji Logistik, got: ${JSON.stringify(refs)}`,
  );

  // Generic words alone must return zero historical matches even in same company
  const genericOnlyRefs = retrieveRelevantContext(
    'buatkan saya rencana plan creative department',
    allProjects,
    undefined,
    true,
    'comp-jasmine',
  );
  assert.equal(genericOnlyRefs.length, 0, 'Generic words (saya, rencana, plan, creative) must produce 0 matches');

  // Cross-company general reference only when explicitly requested AND >=3 domain keywords match
  const explicitCrossRefs = retrieveRelevantContext(
    'tolong referensi proyek terdahulu yang mirip untuk kampanye iftar ramadan outlet f&b sales',
    allProjects,
    undefined,
    true,
    'comp-mantra',
  );
  assert.equal(explicitCrossRefs.length, 1, 'Explicit cross-company domain query with >=3 keywords should surface general reference');
  assert.equal(explicitCrossRefs[0].isCrossCompany, true);
  assert.ok(
    explicitCrossRefs[0].summary.includes('General Cross-Company Reference (NOT active company facts'),
    'Cross-company reference must be explicitly labeled as general reference, never company facts',
  );

  // 2. Routing & Gemini thinkingBudget separation
  const complexity = classifyTaskComplexity('analyze_or_chat', instruction);
  assert.equal(complexity, 'deep_strategy', '90-day plan request must classify as deep_strategy');
  const route = routeModelTask(complexity, { provider: 'gemini', geminiModel: 'gemini-2.5-flash', thinkingMode: 'auto', writingLang: 'id', tone: 'professional' });
  assert.equal(route.mode, 'deep');
  assert.ok(route.numPredict >= 5120, `Expected numPredict >= 5120, got ${route.numPredict}`);

  const payload = buildGeminiRequestBody({
    messages: [{ role: 'user', content: instruction }],
    numPredict: route.numPredict,
  });
  const genCfg = payload.generationConfig as { maxOutputTokens: number; thinkingConfig?: { thinkingBudget: number } };
  assert.ok(genCfg.thinkingConfig && genCfg.thinkingConfig.thinkingBudget <= 1024, 'thinkingBudget must be capped so thinking never starves visible output');

  // 3. Full runAgentTurn lifecycle + truncated heading-only stub recovery
  const origReason = GeminiReasoningService.reason;
  let callCount = 0;
  try {
    GeminiReasoningService.reason = async (req) => {
      callCount += 1;
      if (callCount === 1) {
        // Simulate Gemini returning a truncated title-only stub
        return {
          ok: true,
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          text: '# 90-Day Creative Department Execution Plan',
          metrics: { loadMs: 0, ttftMs: 1200, promptMs: 0, genMs: 3500, totalMs: 4700, tokens: 12 },
        };
      }
      assert.equal(req.numPredict, 8192, 'Retry after truncated stub must use 8192 maxOutputTokens');
      return {
        ok: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        text: [
          '# 90-Day Creative Department Execution Plan — Mantra Aji Logistik',
          '',
          '## Days 1–30: Foundation & Brand Audit',
          '- Audit B2B logistics visual identity, fleet branding, and sales collateral.',
          '',
          '## Days 31–60: Content Production & Lead Engine',
          '- Produce company profile deck, warehouse capability video, and LinkedIn B2B series.',
          '',
          '## Days 61–90: Campaign Execution & KPI Review',
          '- Launch targeted B2B freight awareness campaign and evaluate qualified inquiry conversion.',
        ].join('\n'),
        metrics: { loadMs: 0, ttftMs: 900, promptMs: 0, genMs: 2800, totalMs: 3700, tokens: 240 },
      };
    };

    const turn = await runAgentTurn({
      sessionId: 'sess-mantra-test',
      instruction,
      history: [{ id: 'u1', role: 'user', content: instruction, ts: new Date().toISOString() }],
      activeCompanyId: 'comp-mantra',
      projects: allProjects,
      knowledgeDocs: [],
      knowledgeChunks: [],
      aiSettings: {
        provider: 'gemini',
        geminiModel: 'gemini-2.5-flash',
        thinkingMode: 'auto',
        writingLang: 'id',
        tone: 'professional',
        contextRetrieval: true,
      },
      appLang: 'id',
      update: () => {},
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });

    assert.equal(turn.ok, true);
    assert.equal(callCount, 2, 'Truncated heading-only stub must trigger automatic full-response completion retry');
    assert.ok(turn.assistantMessage.content.includes('Days 1–30'), 'Final response must include full 90-day plan content');
    assert.ok(turn.assistantMessage.content.includes('Days 61–90'), 'Final response must include Days 61–90');
    assert.equal(
      (turn.assistantMessage.references || []).some((r) => /jasmine/i.test(r.projectName)),
      false,
      'Assistant message references must NOT contain Jasmine Eatery or Jasmine Group',
    );
  } finally {
    GeminiReasoningService.reason = origReason;
  }

  console.log('ALL MANTRA AJI LOGISTIK ISOLATION & EXECUTION TESTS PASSED (100%)');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
