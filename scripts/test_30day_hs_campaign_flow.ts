/**
 * End-to-End Flow Test: 30-Day HS Cigarette Campaign Request -> Draft -> Clarification -> Completion Status
 */
import assert from 'node:assert/strict';
import { detectIntent, runAgentTurn } from '../src/ai/agent/orchestrator';
import { analyzeUserMessageFeedback, buildCompletionFeedback } from '../src/ai/agent/conversationalFeedback';
import { GeminiReasoningService } from '../src/ai/services/geminiReasoningService';
import type { Project, State } from '../src/types';

function makeValidFlowAEnvelope() {
  return {
    fields: {
      'core.name': { fieldId: 'core.name', value: 'HS Cigarette — 30-Day Brand Campaign', status: 'complete' },
      'core.department': { fieldId: 'core.department', value: 'Creative & Marketing', status: 'complete' },
      'core.owner': { fieldId: 'core.owner', value: 'TBD', status: 'requires_user_input' },
      'core.assignedBy': { fieldId: 'core.assignedBy', value: '', status: 'unknown' },
      'core.priority': { fieldId: 'core.priority', value: 'high', status: 'assumption' },
      'core.description': {
        fieldId: 'core.description',
        value: 'A 30-day brand awareness and engagement campaign for HS Cigarette focused on compliant adult brand storytelling and visual identity.',
        status: 'complete',
      },
      'assessment.background': {
        fieldId: 'assessment.background',
        value: 'HS Cigarette is launching a focused 30-day campaign to strengthen brand visibility among adult consumers within regulatory guidelines.',
        status: 'complete',
      },
      'assessment.problem': {
        fieldId: 'assessment.problem',
        value: 'Brand recall and structured 30-day creative execution cadence require clear deliverables, channels, and ownership.',
        status: 'complete',
      },
      'assessment.objective': {
        fieldId: 'assessment.objective',
        value: 'Execute a cohesive 30-day HS Cigarette campaign to build brand awareness and measurable engagement.',
        status: 'complete',
      },
      'assessment.audience': {
        fieldId: 'assessment.audience',
        value: '[Proposed] Adult consumers aged 21+ in key urban markets (NEEDS_CONFIRMATION).',
        status: 'requires_user_input',
        assumptionNote: 'Target segment requires user confirmation.',
      },
      'assessment.outcome': {
        fieldId: 'assessment.outcome',
        value: 'Consistent 30-day campaign rollout with approved visual assets and tracked engagement indicators.',
        status: 'complete',
      },
      'assessment.includedScope': {
        fieldId: 'assessment.includedScope',
        value: '[Proposed] 30-day creative concept, key visuals, short-form video assets, and publishing calendar.',
        status: 'assumption',
      },
      'assessment.excludedScope': {
        fieldId: 'assessment.excludedScope',
        value: 'Paid media buying outside approved regulatory channels and offline event logistics.',
        status: 'assumption',
      },
      'core.origin': { fieldId: 'core.origin', value: 'self', status: 'assumption' },
      'core.opportunity': {
        fieldId: 'core.opportunity',
        value: 'Build compliant adult brand recall during a focused 30-day campaign window.',
        status: 'assumption',
      },
      'core.referenceBrief': {
        fieldId: 'core.referenceBrief',
        value: 'User request: Create a 30-day HS Cigarette Campaign.',
        status: 'complete',
      },
      'assessment.swot.strengths': {
        fieldId: 'assessment.swot.strengths',
        value: '[Proposed] Distinct brand positioning and focused 30-day sprint cadence.',
        status: 'assumption',
      },
      'assessment.swot.weaknesses': {
        fieldId: 'assessment.swot.weaknesses',
        value: '[NEEDS_CONFIRMATION] Historical baseline metrics and confirmed PIC capacity.',
        status: 'requires_user_input',
      },
      'assessment.swot.opportunities': {
        fieldId: 'assessment.swot.opportunities',
        value: '[Proposed] Compliant lifestyle storytelling and point-of-sale visual consistency.',
        status: 'assumption',
      },
      'assessment.swot.threats': {
        fieldId: 'assessment.swot.threats',
        value: 'Strict tobacco advertising regulations and channel restrictions.',
        status: 'assumption',
      },
      'proposal.targetDeadline': { fieldId: 'proposal.targetDeadline', value: '', status: 'requires_user_input' },
      'assessment.kpis': {
        fieldId: 'assessment.kpis',
        value: [
          { name: 'Campaign Reach', target: null, unit: 'impressions', category: 'awareness', direction: 'higher' },
          { name: 'Engagement Rate', target: null, unit: '%', category: 'engagement', direction: 'higher' },
        ],
        status: 'requires_user_input',
      },
      'proposal.approach': {
        fieldId: 'proposal.approach',
        value:
          '[Proposed] Creative Concept: Bold, compliant adult lifestyle storytelling across a structured 30-day sprint. Campaign Message: Craftsmanship and character. Visual Direction: Editorial contrast photography and clean typography. Content Pillars: Brand heritage, lifestyle moments, and product craft. Content Formats: Key visuals and short-form edits. Channel Distribution: [Proposed] Compliant owned channels and POS displays. CTA & Conversion Mechanism: [NEEDS_CONFIRMATION] Compliant retail/brand touchpoint. Content Calendar: 30-day phased rollout (Teaser, Main Wave, Sustaining). Audience Strategy: Adult 21+ urban audience. KPI & Measurement Plan: Reach and engagement tracked weekly.',
        status: 'assumption',
      },
      'proposal.rationale': {
        fieldId: 'proposal.rationale',
        value: 'A 30-day phased structure concentrates creative impact while keeping production and compliance review manageable.',
        status: 'complete',
      },
      'proposal.startDate': { fieldId: 'proposal.startDate', value: '', status: 'requires_user_input' },
      'proposal.endDate': { fieldId: 'proposal.endDate', value: '', status: 'requires_user_input' },
      'proposal.activities': {
        fieldId: 'proposal.activities',
        value: [
          { name: 'Brief Alignment & Regulatory Compliance Check', durationDays: 3, dependencies: [], pic: 'TBD', isApprovalOrReview: true },
          { name: 'Creative Concept & Key Visual Production', durationDays: 7, dependencies: ['1'], pic: 'TBD', isApprovalOrReview: false },
          { name: 'Asset Review & Client Approval', durationDays: 3, dependencies: ['2'], pic: 'TBD', isApprovalOrReview: true },
          { name: '30-Day Campaign Rollout & Monitoring', durationDays: 17, dependencies: ['3'], pic: 'TBD', isApprovalOrReview: false },
        ],
        status: 'assumption',
      },
      'proposal.milestones': {
        fieldId: 'proposal.milestones',
        value: [
          { name: 'Creative & Compliance Sign-off', targetDayOffset: 13 },
          { name: 'Campaign Launch', targetDayOffset: 14 },
        ],
        status: 'assumption',
      },
      'proposal.budget': {
        fieldId: 'proposal.budget',
        value: [
          { category: 'Creative Production', amount: 0, note: 'NEEDS_CONFIRMATION — budget ceiling not provided' },
          { category: 'Distribution & Adaptation', amount: 0, note: 'NEEDS_CONFIRMATION — budget ceiling not provided' },
        ],
        status: 'requires_user_input',
      },
    },
    missingInfo: ['PIC confirmation', 'Budget ceiling', 'Target KPI values', 'Exact launch start date'],
  };
}

async function main() {
  // 1. Intent detection for intentional 30-day HS Cigarette Campaign phrasings (including exact real UI prompt)
  const createPrompts = [
    'buatkan saya rencana kerja departemen creative dalam mempromosikan dan mengeksekusi campaign rokok HS dalam 30 hari kedepan',
    'saya ingin bikin campaign tentang HS mangga',
    'Create a 30-day HS Cigarette Campaign',
    'Buatkan saya rencana campaign 30 hari untuk HS Cigarette',
    'Susun campaign 30 hari HS Cigarette',
    'Draft a 30-day campaign proposal for HS Cigarette',
  ];
  for (const p of createPrompts) {
    assert.equal(detectIntent(p, undefined), 'create_project', `Expected create_project for "${p}"`);
  }

  // 2. Full Flow A execution -> persisted draft + clarification questions + accurate needs_clarification status
  const projects: Project[] = [];
  const origReason = GeminiReasoningService.reason;
  let flowACallIdx = 0;
  try {
    GeminiReasoningService.reason = async (req) => {
      flowACallIdx += 1;
      if (flowACallIdx === 1) {
        assert.ok((req.numPredict || 0) >= 6144, `Flow A primary draft numPredict should be >= 6144, got ${req.numPredict}`);
      }
      return {
        ok: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        text: JSON.stringify(makeValidFlowAEnvelope()),
        metrics: { loadMs: 0, ttftMs: 800, promptMs: 0, genMs: 2500, totalMs: 3300, tokens: 1200 },
      };
    };

    const instruction = 'Create a 30-day HS Cigarette Campaign';
    const turn = await runAgentTurn({
      sessionId: 'sess-hs-30d',
      instruction,
      history: [{ id: 'u1', role: 'user', content: instruction, ts: new Date().toISOString() }],
      activeCompanyId: 'comp-hs',
      projects,
      knowledgeDocs: [],
      knowledgeChunks: [],
      aiSettings: {
        provider: 'gemini',
        geminiModel: 'gemini-2.5-flash',
        thinkingMode: 'auto',
        writingLang: 'en',
        tone: 'professional',
        contextRetrieval: true,
      },
      appLang: 'en',
      update: (recipe) => {
        const fakeState = { projects } as unknown as State;
        recipe(fakeState);
      },
      commitAtomic: async (recipe) => {
        const fakeState = { projects } as unknown as State;
        recipe(fakeState);
        return { ok: true, state: fakeState };
      },
      onTasksChange: () => {},
      onRegisterCancel: () => {},
    });

    assert.equal(turn.ok, true, `Flow A must succeed and persist draft. Got: ${turn.assistantMessage.content}`);
    assert.ok(turn.projectId, 'Flow A must return created projectId');
    assert.equal(projects.length, 1, 'Draft project must be persisted in Workflow projects');
    assert.equal(projects[0].companyId, 'comp-hs');
    assert.equal(projects[0].status, 'drafting', 'Created project must remain a draft (not approved)');
    assert.ok(projects[0].proposal.approach.includes('[Proposed]'), 'Assumptions must be clearly labeled [Proposed]');
    assert.ok(
      (turn.assistantMessage.batchClarification?.critical?.length || 0) > 0,
      'Missing essential info (PIC, budget, KPI, etc.) must produce critical clarification questions',
    );

    // 3. Verify UX feedback does NOT mark an incomplete draft as "completed"
    const parsed = analyzeUserMessageFeedback(instruction, 'en', false);
    const ux = buildCompletionFeedback({
      parsed,
      assistantMessage: turn.assistantMessage,
      ok: turn.ok,
      persistedOk: true,
      projectMutated: true,
      lang: 'en',
    });
    assert.equal(
      ux.phase,
      'needs_clarification',
      `Incomplete draft with critical missing info must be "needs_clarification", not "${ux.phase}"`,
    );
    assert.equal(ux.persistedDataChanged, true, 'UX feedback must truthfully confirm draft was saved');
    assert.ok(ux.clarificationQuestion && ux.clarificationQuestion.length > 10, 'Must surface clarification questions');
  } finally {
    GeminiReasoningService.reason = origReason;
  }

  console.log('ALL 30-DAY HS CIGARETTE CAMPAIGN FLOW TESTS PASSED (100%)');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
