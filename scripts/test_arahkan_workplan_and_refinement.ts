/**
 * ARAHKAN Strategic Intelligence Enhancement & Work Plan Verification Suite
 *
 * Tests:
 * 1. Department Work Plan (90-day horizon) with governance labels (TBD / NEEDS_CONFIRMATION / draft)
 * 2. Project Work Plan (30-day & custom adaptive horizon)
 * 3. Draft editing & re-approval enforcement
 * 4. Explicit approval & operational handoff to Workflow Planning/Projects (plus duplicate-handoff block)
 * 5. Strict company isolation (zero Company A leakage into Company B Work Plan prompt)
 */
import assert from 'node:assert/strict';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge';
import {
  approveArahkanWorkPlan,
  createArahkanSession,
  executeWorkPlanHandover,
  generateArahkanWorkPlan,
  updateArahkanWorkPlan,
  validateWorkPlanHandoverReadiness,
  type ArahkanLlmCaller,
} from '../src/ai/arahkan';

async function main() {
  const now = new Date().toISOString();
  const ck = emptyCompanyKnowledgeState();
  ck.companyProfiles.push(
    {
      id: 'cp-a',
      companyId: 'comp-a',
      name: 'Aurora Coffee Roasters',
      industry: 'F&B',
      businessModel: 'Specialty Cafe Chain',
      description: 'Operates 10 espresso bars with Kintamani Reserve signature blend.',
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'cp-b',
      companyId: 'comp-b',
      name: 'Meridian Freight Logistics',
      industry: 'Logistics & Distribution',
      businessModel: 'B2B Regional Distribution Network',
      description: 'Operates 35 regional distribution hubs and B2B fleet services.',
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

  // 1a. Standalone Work Plan BEFORE Situation Analysis / Strategy MUST be blocked!
  const ungroundedSession = createArahkanSession({
    title: 'Creative Department Q2–Q3 Alignment',
    problemDescription: 'Align brand governance, production capacity, and B2B trade materials over 90 days.',
    problemCategory: 'Brand Communication',
    companyId: 'comp-b',
  });
  const blockedRes = await generateArahkanWorkPlan({
    session: ungroundedSession,
    planType: 'department',
    period: '90_days',
    aiSettings,
    lang: 'en',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: ck,
  });
  assert.equal(blockedRes.ok, false, 'Work Plan generation before Situation Analysis/Strategy must be blocked');

  // 1b. Attach ARAHKAN Situation Analysis (root causes, opportunities, risks, gate) + Strategy (objectives, KPIs)
  const sessionB = {
    ...ungroundedSession,
    currentStage: 'K_kpi' as const,
    analysis: {
      situationSummary: 'Meridian operates 35 regional hubs with fragmented B2B collateral and ad-hoc creative requests.',
      problemStatement: 'Lack of standardized brand collateral and capacity governance slows regional sales support.',
      problemCategory: 'Brand Communication' as const,
      recommendedInterventionType: 'Business Process Improvement' as const,
      interventionRationale: 'Operational creative governance and collateral standardization must precede any campaign.',
      rootCauseHypotheses: [
        { hypothesis: 'Unstructured ad-hoc requests consume >40% of designer hours', evidence: 'Hub feedback', status: 'assumption' as const },
      ],
      opportunities: [{ item: 'Modular B2B toolkit reused across 35 regional hubs', status: 'proposed' as const }],
      risks: [{ item: 'Unplanned sales rush orders', mitigation: 'Reserve 20% weekly buffer capacity', status: 'assumption' as const }],
      selectedFrameworks: [],
      limitationsNote: 'Budget ceiling pending finance confirmation.',
      generatedAt: now,
      sourceReferences: [],
      conflicts: [],
    },
    strategy: {
      objectives: [
        {
          id: 'obj-1',
          group: 'brand' as const,
          objective: 'Unify B2B collateral across 35 regional hubs',
          priority: 'High' as const,
          timeHorizon: '90 Days',
          constraints: 'Budget NEEDS_CONFIRMATION',
          status: 'proposed' as const,
        },
      ],
      options: [
        {
          id: 'opt-1',
          tier: 'recommended' as const,
          title: 'Governance-First B2B Collateral System',
          interventionType: 'Business Process Improvement' as const,
          positioningOrDirection: 'Standardize brand system and intake SLA before paid promotion.',
          keyMessages: ['Reliable regional distribution'],
          channelStrategy: ['B2B Sales Enablement', 'Regional Hubs'],
          strategicRationale: 'Eliminates rework and scales visual consistency across hubs.',
          expectedOutcome: 'Faster turnaround and consistent hub branding',
          requiredResources: 'Creative Lead + Senior Designer',
          advantages: ['Low media spend', 'High operational leverage'],
          limitations: ['Requires hub adoption'],
          risks: ['Ad-hoc requests'],
          dependencies: ['Hub asset inventory'],
          measurementApproach: 'Weekly SLA and adoption tracking',
          status: 'proposed' as const,
        },
      ],
      kpis: [
        {
          id: 'kpi-1',
          group: 'operational' as const,
          name: 'On-time Creative Delivery Rate',
          baseline: 'NEEDS_CONFIRMATION',
          target: 'NEEDS_CONFIRMATION',
          unit: '%',
          measurementMethod: 'Task tracker',
          dataSource: 'Workflow Monitoring',
          attributionLimitations: 'Requires baseline',
          status: 'needs_confirmation' as const,
        },
      ],
      actionPlan: [],
      budgetConsiderations: 'NEEDS_CONFIRMATION',
      evaluationFramework: {
        evaluationMethod: 'Monthly review',
        reviewCadence: 'Monthly',
        performanceIndicators: ['On-time delivery'],
        riskMonitoring: ['Ad-hoc queue'],
        adjustmentCriteria: ['SLA < 80%'],
        strategicAlternativesNote: 'Expand vendor pool if capacity exceeded',
        status: 'proposed' as const,
      },
      generatedAt: now,
      sourceReferences: [],
    },
  };

  const capturedPromptsB: string[] = [];
  const mockDeptCaller: ArahkanLlmCaller = async ({ messages }) => {
    capturedPromptsB.push(messages.map((m) => m.content).join('\n\n'));
    return {
      ok: true,
      text: JSON.stringify({
        title: 'Meridian Creative Department 90-Day Work Plan',
        objective: 'Standardize B2B brand collateral and establish predictable creative production capacity.',
        strategicPriorities: [
          'Establish brand governance and compliance review workflow',
          'Standardize B2B sales collateral and fleet visual guidelines',
          'Implement weekly capacity tracking and SLA monitoring',
        ],
        programs: [
          {
            title: 'Brand Governance & Collateral System',
            priority: 'High',
            objective: 'Unify visual identity across 35 regional hubs.',
            status: 'proposed',
            activities: [
              {
                name: 'Audit existing B2B visual assets & templates',
                description: 'Inventory current decks, brochures, and hub signage.',
                deliverable: 'Brand Asset Audit Matrix',
                timeline: 'Days 1–30',
                milestone: 'Audit Sign-off',
                pic: 'TBD',
                resources: 'Internal Creative Lead (capacity NEEDS_CONFIRMATION)',
                budgetNote: 'NEEDS_CONFIRMATION',
                status: 'proposed',
              },
              {
                name: 'Build modular B2B collateral toolkit',
                description: 'Create editable sales deck and trade marketing templates.',
                deliverable: 'B2B Collateral Kit v1',
                timeline: 'Days 31–60',
                milestone: 'Toolkit Release',
                pic: 'TBD',
                resources: 'Senior Designer + Copywriter',
                budgetNote: 'NEEDS_CONFIRMATION',
                status: 'assumption',
              },
            ],
          },
        ],
        milestones: [
          { name: 'Brand Audit Complete', targetTiming: 'Day 30', status: 'proposed' },
          { name: 'B2B Collateral Kit Live', targetTiming: 'Day 60', status: 'proposed' },
        ],
        kpis: [
          { name: 'On-time Creative Delivery Rate', target: 'TBD (est. 85%)', unit: '%', owner: 'TBD', status: 'needs_confirmation' },
          { name: 'Hub Collateral Adoption', target: 'NEEDS_CONFIRMATION', unit: 'hubs', owner: 'TBD', status: 'needs_confirmation' },
        ],
        budgetSummary: 'NEEDS_CONFIRMATION — no department budget ceiling recorded yet.',
        resourceSummary: 'Requires confirmation of internal designer headcount and vendor scope.',
        risks: [
          { risk: 'Ad-hoc sales requests disrupting planned sprints', mitigation: 'Reserve 20% weekly buffer capacity', status: 'assumption' },
        ],
        assumptions: ['Assumes 2-week review cycle with regional hub leads.'],
        missingInformation: ['Confirmed department budget ceiling', 'Named PIC per program'],
        clarificationQuestions: ['What is the approved Q2 creative department budget ceiling?'],
      }),
    };
  };

  const deptRes = await generateArahkanWorkPlan({
    session: sessionB,
    planType: 'department',
    departmentName: 'Creative Department',
    period: '90_days',
    aiSettings,
    lang: 'en',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: ck,
    llmCall: mockDeptCaller,
  });

  assert.equal(deptRes.ok, true);
  assert.ok(deptRes.workPlan);
  assert.equal(deptRes.workPlan!.planType, 'department');
  assert.equal(deptRes.workPlan!.periodLabel, '90 Days');
  assert.equal(deptRes.workPlan!.approvalStatus, 'draft', 'Generated Work Plan must start as draft');
  assert.equal(deptRes.session.currentStage, 'A_arrange');

  // Strict strategic grounding & company isolation checks
  assert.equal(capturedPromptsB[0].includes('ROOT CAUSE ANALYSIS:'), true, 'Work Plan prompt must include root cause analysis');
  assert.equal(capturedPromptsB[0].includes('STRATEGIC OBJECTIVES & PRIORITIES:'), true, 'Work Plan prompt must include strategic objectives');
  assert.equal(capturedPromptsB[0].includes('STRATEGIC KPIs'), true, 'Work Plan prompt must include strategic KPIs');
  assert.equal(capturedPromptsB[0].toLowerCase().includes('meridian'), true);
  assert.equal(capturedPromptsB[0].toLowerCase().includes('aurora'), false, 'Company A must NEVER leak into Company B Work Plan');
  assert.equal(capturedPromptsB[0].toLowerCase().includes('kintamani'), false);

  // 2. Unapproved Work Plan handover MUST be blocked
  const preCheck = validateWorkPlanHandoverReadiness(deptRes.session);
  assert.equal(preCheck.ready, false, 'Unapproved Work Plan must be blocked from handoff');

  // 3. Edit Work Plan draft + explicit approval + operational handoff to Workflow Planning/Projects
  const editedSession = updateArahkanWorkPlan(
    deptRes.session,
    (wp) => ({
      ...wp,
      title: 'Meridian Creative Department 90-Day Execution Plan (Reviewed)',
      programs: wp.programs.map((p) => ({
        ...p,
        activities: p.activities.map((a, idx) => (idx === 0 ? { ...a, pic: 'Head of Creative' } : a)),
      })),
    }),
    'User updated title and assigned initial PIC role',
  );
  assert.equal(editedSession.workPlan!.title, 'Meridian Creative Department 90-Day Execution Plan (Reviewed)');
  assert.equal(editedSession.workPlan!.programs[0].activities[0].pic, 'Head of Creative');

  const approvedSession = approveArahkanWorkPlan(editedSession, { role: 'user', approvedBy: 'Operations Director' });
  assert.equal(approvedSession.workPlan!.approvalStatus, 'approved');
  assert.equal(validateWorkPlanHandoverReadiness(approvedSession).ready, true);

  const { session: handedSession, project } = executeWorkPlanHandover(approvedSession, {
    role: 'user',
    confirmedBy: 'Operations Director',
  });
  assert.equal(project.companyId, 'comp-b', 'Handed-over project must preserve active companyId');
  assert.equal(project.status, 'assessment', 'Handed-over project must enter Workflow as editable draft/assessment');
  assert.equal(project.proposal.activities.length, 2, 'All Work Plan activities must transfer into Workflow proposal');
  assert.equal(project.proposal.activities[0].pic, 'Head of Creative');
  assert.equal(project.proposal.milestones.length, 2);
  assert.equal(project.assessment.kpis.length, 2);
  assert.equal(project.assessment.kpis[0].target, undefined, 'TBD/needs_confirmation KPI target must stay undefined after handoff');
  assert.equal(project.assessment.kpis[0].authority, 'needs_confirmation', 'Unconfirmed KPI must keep needs_confirmation authority');
  assert.equal(project.approvedBudget, undefined, 'Handoff must NEVER fabricate approvedBudget');
  assert.equal(handedSession.currentStage, 'N_navigate');

  // Editing the ARAHKAN Work Plan draft AFTER handoff must NOT silently modify the transferred operational project!
  const projectSnapshotBefore = JSON.stringify(project);
  const postHandoffEdited = updateArahkanWorkPlan(
    handedSession,
    (wp) => ({ ...wp, title: 'Mutated Draft Title After Handoff' }),
    'Post-handoff draft edit',
  );
  assert.equal(postHandoffEdited.workPlan!.title, 'Mutated Draft Title After Handoff');
  assert.equal(JSON.stringify(project), projectSnapshotBefore, 'Editing ARAHKAN draft must NEVER mutate transferred operational project');

  // Duplicate handoff must be blocked
  assert.equal(validateWorkPlanHandoverReadiness(handedSession).ready, false, 'Duplicate Work Plan handoff must be blocked');

  // 4. Project Work Plan with custom adaptive horizon (e.g. "6 Weeks")
  const projRes = await generateArahkanWorkPlan({
    session: sessionB,
    planType: 'project',
    period: 'custom',
    customPeriodLabel: '6 Weeks',
    aiSettings,
    lang: 'en',
    professionalDocs: [],
    professionalChunks: [],
    companyKnowledge: ck,
    llmCall: mockDeptCaller,
  });
  assert.equal(projRes.ok, true);
  assert.equal(projRes.workPlan!.planType, 'project');
  assert.equal(projRes.workPlan!.periodLabel, '6 Weeks');

  console.log('ALL ARAHKAN WORK PLAN, APPROVAL, HANDOFF & ISOLATION TESTS PASSED (100%)');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
