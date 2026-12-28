/**
 * End-to-End Test: ARAHKAN Management Deliverables (all 6 types) + Isolated Workflow Agent Handoff
 *
 * Uses a realistic campaign scenario (Meridian Regional Launch Campaign) and verifies:
 * 1. All 5 document deliverables compile from the single ARAHKAN session source of truth & support editing.
 * 2. Management Presentation (.pptx) reuses Workflow's existing Presentation Generator with strict company isolation.
 * 3. Workflow Agent Handoff enforces explicit approval, blocks duplicates, preserves traceability/KPIs/NEEDS_CONFIRMATION,
 *    and produces a brief accepted directly by untouched Workflow Agent `detectIntent()` -> `create_project`.
 */
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge';
import { detectIntent } from '../src/ai/agent/orchestrator';
import {
  approveArahkanWorkPlan,
  approveDecision,
  createArahkanSession,
  formatDeliverableMarkdown,
  generateArahkanDocumentDeliverable,
  generateArahkanManagementPresentation,
  generateArahkanWorkPlan,
  proposeDecision,
  recordWorkflowAgentHandoff,
  updateArahkanDeliverableSection,
  validateAgentHandoffReadiness,
} from '../src/ai/arahkan';

async function main() {
  const now = new Date().toISOString();
  const ck = emptyCompanyKnowledgeState();
  ck.companyProfiles.push(
    {
      id: 'cp-other',
      companyId: 'comp-other',
      name: 'OtherCo Secret Bakery',
      industry: 'F&B',
      businessModel: 'Bakery',
      description: 'Secret croissant recipe and cafe revenue Rp99,000,000.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cp-meridian',
      companyId: 'comp-meridian',
      name: 'Meridian Mobility Group',
      industry: 'Retail & Consumer Products',
      businessModel: 'Omnichannel Urban Mobility Brand',
      description: 'Operates 14 retail flagship showrooms and direct ecommerce.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
  );

  const aiSettings = {
    provider: 'gemini' as const,
    geminiModel: 'gemini-2.5-flash',
    writingLang: 'en' as const,
    tone: 'professional' as const,
  };

  let session = createArahkanSession({
    title: 'Meridian Q3 Urban Commuter Launch Campaign',
    problemDescription: 'Launch the new urban commuter line across 14 showrooms and ecommerce over 60 days.',
    problemCategory: 'Campaign Strategy',
    companyId: 'comp-meridian',
  });

  // Populate ARAHKAN Analysis + Strategy (Campaign Necessity = YES, reviewed)
  session = {
    ...session,
    currentStage: 'K_kpi',
    campaignNecessityGate: {
      campaignNecessity: 'yes',
      recommendedByAi: 'yes',
      decisionRationale: 'Product, retail distribution, and creative capacity are ready for a focused launch campaign.',
      supportingEvidence: ['14 flagship showrooms stocked', 'Ecommerce landing pages live'],
      unresolvedQuestions: ['Final paid media budget ceiling'],
      readinessPrerequisites: ['Confirm launch date & PIC'],
      decisionTimestamp: now,
      assessmentStatus: 'approved',
      approvedBy: 'Brand Director',
      approvedAt: now,
    },
    analysis: {
      situationSummary: 'Meridian has strong showroom footfall but low awareness of the new commuter line.',
      problemStatement: 'Low launch awareness among urban professionals aged 25-40.',
      problemCategory: 'Campaign Strategy',
      recommendedInterventionType: 'Campaign Development',
      interventionRationale: 'Integrated digital + showroom launch campaign is justified.',
      rootCauseHypotheses: [
        { hypothesis: 'Commuter line lacks distinct visual storytelling vs legacy range', evidence: 'Showroom feedback', status: 'assumption' },
      ],
      opportunities: [{ item: 'Short-form commuter test-ride storytelling across social + showroom displays', status: 'proposed' }],
      risks: [{ item: 'Delayed video turnaround before launch week', mitigation: 'Lock pre-production 2 weeks prior', status: 'assumption' }],
      selectedFrameworks: [],
      audienceInsights: {
        segments: ['Urban professionals 25-40'],
        needsAndPainPoints: ['Reliable daily commute'],
        purchaseMotivations: ['Design and durability'],
        decisionFactors: ['Test ride experience'],
        journeyNotes: 'Social discovery -> showroom test ride',
        status: 'proposed',
      },
      limitationsNote: 'Paid media budget ceiling pending CFO sign-off.',
      generatedAt: now,
      sourceReferences: [],
      conflicts: [],
    },
    strategy: {
      objectives: [
        { id: 'o1', group: 'marketing', objective: 'Drive 500 showroom test-ride bookings in 60 days', priority: 'High', timeHorizon: '60 Days', constraints: 'Budget NEEDS_CONFIRMATION', status: 'proposed' },
      ],
      options: [
        {
          id: 'opt-launch',
          tier: 'recommended',
          title: 'Urban Commuter Omnichannel Launch',
          interventionType: 'Campaign Development',
          positioningOrDirection: 'Position Meridian Commuter as effortless daily design.',
          keyMessages: ['Built for the daily city rhythm'],
          channelStrategy: ['Instagram Reels', 'TikTok', 'Showroom POSM'],
          strategicRationale: 'Bridges digital discovery directly to showroom test rides.',
          expectedOutcome: 'Increased qualified test-ride bookings',
          requiredResources: 'Creative team + showroom staff',
          advantages: ['Clear attribution via booking link'],
          limitations: ['Requires showroom coordination'],
          risks: ['Media spend cap unconfirmed'],
          dependencies: ['Hero video asset'],
          measurementApproach: 'Weekly booking & reach tracking',
          status: 'proposed',
        },
      ],
      kpis: [
        { id: 'k1', group: 'campaign', name: 'Test-Ride Bookings', baseline: 'NEEDS_CONFIRMATION', target: 'NEEDS_CONFIRMATION', unit: 'bookings', measurementMethod: 'Booking form', dataSource: 'CRM', attributionLimitations: 'Walk-ins manual', status: 'needs_confirmation' },
      ],
      actionPlan: [],
      budgetConsiderations: 'NEEDS_CONFIRMATION',
      evaluationFramework: {
        evaluationMethod: 'Bi-weekly review',
        reviewCadence: 'Bi-weekly',
        performanceIndicators: ['Test-Ride Bookings'],
        riskMonitoring: ['Production timeline'],
        adjustmentCriteria: ['Bookings < 40% target at Day 30'],
        strategicAlternativesNote: 'Shift to showroom-only promo',
        status: 'proposed',
      },
      generatedAt: now,
      sourceReferences: [],
    },
  };

  // Generate & approve a 60-day Project Work Plan
  const wpRes = await generateArahkanWorkPlan({
    session,
    planType: 'project',
    period: '60_days',
    aiSettings,
    lang: 'en',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: ck,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        title: 'Meridian Commuter 60-Day Launch Work Plan',
        objective: 'Execute creative production and omnichannel rollout driving showroom test rides.',
        strategicPriorities: ['Hero video & visual kit', 'Showroom POSM rollout'],
        programs: [
          {
            title: 'Creative Production & Rollout',
            priority: 'High',
            objective: 'Deliver hero video and 14-showroom display kit.',
            status: 'proposed',
            activities: [
              { name: 'Produce Hero Commuter Video', description: '60s launch film + 3 vertical cutdowns', deliverable: '1 Hero Video + 3 Reels', timeline: 'Days 1–20', pic: 'TBD', resources: 'Internal video team', budgetNote: 'NEEDS_CONFIRMATION', status: 'proposed' },
            ],
          },
        ],
        milestones: [{ name: 'Launch Assets Approved', targetTiming: 'Day 20', status: 'proposed' }],
        kpis: [{ name: 'Test-Ride Bookings', target: 'NEEDS_CONFIRMATION', unit: 'bookings', owner: 'TBD', status: 'needs_confirmation' }],
        budgetSummary: 'NEEDS_CONFIRMATION',
        resourceSummary: 'Creative team + showroom coordinators',
        risks: [{ risk: 'Shoot weather delay', mitigation: 'Indoor backup location', status: 'assumption' }],
        assumptions: ['Showrooms ready by Day 25'],
        missingInformation: ['Confirmed budget ceiling', 'Named PIC'],
        clarificationQuestions: ['What is the approved campaign budget ceiling?'],
      }),
    }),
  });
  assert.equal(wpRes.ok, true);
  session = wpRes.session;

  // 1. Verify Workflow Agent handoff is BLOCKED before explicit approval!
  assert.equal(validateAgentHandoffReadiness(session).ready, false, 'Unapproved session must be blocked from Workflow Agent handoff');

  // Approve Strategic Decision + Work Plan explicitly as user
  session = proposeDecision(session, { strategyId: 'opt-launch', owner: 'Brand Director', rationale: 'Best omnichannel fit' });
  session = approveDecision(session, session.decisions[0].id, { role: 'user', owner: 'Brand Director' }, 'Approved for Q3 launch');
  session = approveArahkanWorkPlan(session, { role: 'user', approvedBy: 'Brand Director' });

  // 2. Generate all 5 structured document deliverables & test editing
  const docTypes = [
    'strategic_assessment',
    'strategic_recommendation',
    'business_strategy_proposal',
    'work_plan',
    'executive_summary',
  ] as const;

  for (const dt of docTypes) {
    const out = generateArahkanDocumentDeliverable(session, dt);
    session = out.session;
    assert.ok(out.deliverable.sections.length >= 1, `Deliverable ${dt} must contain sections`);
    assert.equal(out.deliverable.sourceSessionId, session.id);
    const md = formatDeliverableMarkdown(out.deliverable);
    assert.equal(md.toLowerCase().includes('otherco'), false, `Deliverable ${dt} must not leak other company data`);
  }

  const execDeliv = session.deliverables!.find((d) => d.type === 'executive_summary')!;
  session = updateArahkanDeliverableSection(session, execDeliv.id, execDeliv.sections[0].key, 'Edited executive summary text.');
  assert.equal(
    session.deliverables!.find((d) => d.id === execDeliv.id)!.sections[0].content,
    'Edited executive summary text.',
  );

  // 3. Generate Management Presentation (.pptx) reusing existing Presentation Generator + company isolation!
  const presPrompts: string[] = [];
  const presRes = await generateArahkanManagementPresentation({
    session,
    aiSettings,
    lang: 'en',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: ck,
    skipPersist: true,
    llmCall: async ({ messages }) => {
      presPrompts.push(messages.map((m) => m.content).join('\n\n'));
      return {
        ok: true,
        text: JSON.stringify({
          title: 'Meridian Q3 Launch Management Deck',
          subtitle: 'Approved ARAHKAN Strategic Direction',
          objective: 'Present approved omnichannel launch strategy',
          audience: 'Executive Board',
          language: 'en',
          mainNarrative: 'Omnichannel launch driving showroom test rides.',
          slides: [
            { slideNumber: 1, layout: 'title_cover', title: 'Meridian Q3 Launch Management Deck', subtitle: 'Board Review', keyMessage: 'Approved Strategy', bullets: [] },
            { slideNumber: 2, layout: 'executive_summary', title: 'Approved Direction & KPIs', keyMessage: 'Omnichannel launch across 14 showrooms', bullets: ['Hero video + 3 Reels', 'Budget ceiling: NEEDS_CONFIRMATION'], sourceNote: 'ARAHKAN Session' },
          ],
          missingInformation: ['Confirmed budget ceiling'],
          sourceReferences: ['ARAHKAN Session'],
        }),
      };
    },
  });
  assert.equal(presRes.ok, true);
  assert.ok(presRes.deliverable?.presentation?.pptxBase64);
  assert.equal(presPrompts[0].toLowerCase().includes('meridian'), true);
  assert.equal(presPrompts[0].toLowerCase().includes('otherco'), false, 'Presentation must enforce company isolation');
  const pptxZip = await JSZip.loadAsync(presRes.deliverable!.presentation!.pptxBase64!, { base64: true });
  assert.ok(pptxZip.file('ppt/slides/slide1.xml') && pptxZip.file('ppt/slides/slide2.xml'), 'Valid editable PPTX OpenXML');
  session = presRes.session;

  // 4. Isolated Workflow Agent Handoff -> untouched Workflow Agent detectIntent() -> create_project!
  assert.equal(validateAgentHandoffReadiness(session).ready, true);
  const handoff = recordWorkflowAgentHandoff(session, { role: 'user', confirmedBy: 'Brand Director' }, { lang: 'en' });
  session = handoff.session;
  assert.equal(
    detectIntent(handoff.handoffPrompt, undefined),
    'create_project',
    'Adapted ARAHKAN handoff brief must route directly to untouched Workflow Agent Flow A (create_project)',
  );
  assert.ok(
    handoff.handoffPrompt.includes('[ROLE HANDOFF: ARAHKAN (Brand Manager / Management — Strategic Source) -> WORKFLOW AGENT (Head Creative / Art Director — Creative Execution Destination)]'),
    'Handoff prompt must include explicit role-handoff header',
  );
  assert.ok(handoff.handoffPrompt.includes('[ARAHKAN TRACEABILITY]'));
  assert.ok(handoff.handoffPrompt.includes('[APPROVED STRATEGIC DIRECTION]'));
  assert.ok(handoff.handoffPrompt.includes('NEEDS_CONFIRMATION'));

  // Duplicate Workflow Agent handoff MUST be blocked!
  assert.equal(validateAgentHandoffReadiness(session).ready, false, 'Duplicate Workflow Agent handoff must be blocked');

  console.log('ALL ARAHKAN DELIVERABLES (6/6) & ISOLATED WORKFLOW AGENT HANDOFF TESTS PASSED (100%)');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
