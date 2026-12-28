/**
 * Phase 1 — Unified Project Context & Safe Project Resolution Test Suite
 *
 * Tests:
 * 1. ARAHKAN-originated project (with protected strategic anchors, no proposal.facts)
 * 2. Workflow Agent-created project (with proposal.facts, preflight, Verify & Resolve, Final Approval)
 * 3. Manually created project (sparse/optional fields omitted, no proposal.facts)
 * 4. Executing project with full monitoring data + linked storyboards
 * 5. Completed / Approved project with closure, evaluation, versions & history
 * 6. Strict immutability (zero mutation of original Project objects)
 * 7. Safe company-scoped project resolution (active selection, name match, company isolation, ambiguity, no silent switch)
 */
import type { Project, Storyboard } from '../src/types';
import { buildCompleteProjectContext, resolveTargetProject } from '../src/ai/agent/context';
import { emptyFacts } from '../src/ai/agent/facts';

let pass = 0;
let fail = 0;
function assert(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function baseProject(overrides: Partial<Project> = {}): Project {
  const now = '2026-12-26T08:00:00.000Z';
  return {
    id: 'p_base',
    companyId: 'co_a',
    origin: 'self',
    name: 'Base Project',
    department: 'Marketing',
    owner: 'Rina',
    description: 'Base description',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
    status: 'drafting',
    createdAt: now,
    assessment: {
      background: 'Market background',
      problem: 'Low awareness',
      objective: 'Increase awareness by 25%',
      audience: 'Urban young professionals',
      outcome: 'Higher inbound leads',
      includedScope: '1 Hero Video, 3 Reels',
      excludedScope: 'TV Ads',
      kpis: [
        {
          id: 'k1',
          name: 'Reach',
          target: 150000,
          unit: 'views',
          method: 'Social insights',
          direction: 'higher',
          kpiGroup: 'marketing',
          status: 'confirmed',
          authority: 'user_confirmed',
          baseline: '80,000 views',
          period: '30 days',
        },
      ],
      completed: true,
    },
    proposal: {
      approach: 'Creator-led digital storytelling',
      rationale: 'Best organic reach for budget',
      activities: [
        {
          id: 'a1',
          name: 'Pre-production',
          description: 'Script & storyboard',
          deliverable: 'Approved Script',
          pic: 'Budi',
          picStatus: 'confirmed',
          startDate: '2027-01-05',
          dueDate: '2027-01-10',
          scheduleStatus: 'confirmed',
          isCritical: true,
        },
        {
          id: 'a2',
          name: 'Video Shoot',
          description: 'Shoot hero video',
          deliverable: '1 Hero Video',
          pic: 'Sari',
          picStatus: 'proposed',
          startDate: '2027-01-12',
          dueDate: '2027-01-15',
          dependencies: ['a1'],
          scheduleStatus: 'proposed',
        },
      ],
      deliverables: [
        {
          id: 'd1',
          name: 'Hero Video',
          quantity: 1,
          format: '16:9 60s',
          specs: '4K MP4',
          specsStatus: 'confirmed',
          channel: 'YouTube',
          deadline: '2027-01-20',
          pic: 'Sari',
          status: 'confirmed',
        },
      ],
      startDate: '2027-01-05',
      endDate: '2027-01-31',
      scheduleStatus: 'proposed',
      milestones: [{ id: 'm1', name: 'Campaign Launch', date: '2027-01-25', scheduleStatus: 'confirmed' }],
      budget: [
        { id: 'b1', category: 'Production', description: 'Camera & crew', amount: 3000000, costType: 'known', status: 'confirmed', source: 'Vendor Quote' },
        { id: 'b2', category: 'Media', description: 'Boosted posts', amount: 1500000, costType: 'estimated', status: 'estimated' },
      ],
      riskRegister: [
        { id: 'r1', description: 'Weather delay', probability: 'Medium', impact: 'High', mitigation: 'Indoor backup studio', pic: 'Budi', status: 'open' },
      ],
      completed: true,
    },
    versions: [],
    approvals: [],
    kpiTargets: [],
    kpiTargetHistory: [],
    milestones: [],
    activities: [],
    activityHistory: [],
    expenses: [],
    overallProgress: 0,
    healthNote: '',
    progressReports: [],
    kpiResults: {},
    finalBudgetNote: '',
    evaluation: { achievement: '', wentWell: '', challenges: [], lessons: '', recommendations: '', rating: 0 },
    finalReport: { summary: '', conclusion: '', notes: '', photos: [] },
    history: [],
    ...overrides,
  };
}

// 1. ARAHKAN-originated project (no proposal.facts!)
{
  const p = baseProject({
    id: 'p_arahkan',
    name: 'Q1 Brand Repositioning',
    arahkanRef: {
      sessionId: 'ar_sess_01',
      sessionTitle: 'Q1 Strategic Growth Assessment',
      approvedDecisionId: 'dec_01',
      handedOverAt: '2026-12-20T10:00:00Z',
    },
  });
  const snapBefore = JSON.stringify(p);
  const ctx = buildCompleteProjectContext(p);
  assert('P1 ARAHKAN: originKind === arahan', ctx.originKind === 'arahkan');
  assert('P1 ARAHKAN: includes protected anchors & locked objective/KPI', ctx.includedSections.includes('arahkan_anchors') && ctx.text.includes('PROTECTED ARAHKAN STRATEGIC ANCHORS') && ctx.text.includes('Q1 Strategic Growth Assessment') && ctx.text.includes('Reach: 150000 views'));
  assert('P1 ARAHKAN: includes deliverables, milestones, dependencies, risks without proposal.facts', ctx.text.includes('1x Hero Video') && ctx.text.includes('Campaign Launch') && ctx.text.includes('deps: Pre-production') && ctx.text.includes('Weather delay'));
  assert('P1 ARAHKAN: zero mutation', JSON.stringify(p) === snapBefore);
}

// 2. Workflow Agent-created project (with proposal.facts + Final Approval)
{
  const p = baseProject({
    id: 'p_agent',
    name: 'Jasmine Ramadan Campaign 2027',
  });
  p.proposal.facts = {
    ...emptyFacts('2026-12-20'),
    projectLead: 'Dina',
    budgetCeiling: 5000000,
  };
  const snapBefore = JSON.stringify(p);
  const ctx = buildCompleteProjectContext(p);
  assert('P2 Agent: originKind === workflow_agent', ctx.originKind === 'workflow_agent');
  assert('P2 Agent: includes Preflight, Verify & Resolve, Final Approval, and canonical_facts', ctx.includedSections.includes('validation_governance') && ctx.includedSections.includes('canonical_facts') && ctx.text.includes('Preflight Validation:') && ctx.text.includes('Verify & Resolve Status:') && ctx.text.includes('Final Approval Status:'));
  assert('P2 Agent: zero mutation', JSON.stringify(p) === snapBefore);
}

// 3. Manually created project (sparse optional fields, no proposal.facts)
{
  const sparse = baseProject({
    id: 'p_manual',
    name: 'Manual Studio Photoshoot',
    description: '',
    assessment: {
      background: '',
      problem: '',
      objective: 'Produce 10 catalog photos',
      audience: '',
      outcome: '',
      includedScope: '10 Photos',
      excludedScope: '',
      kpis: [],
      completed: false,
    },
    proposal: {
      approach: '',
      rationale: '',
      activities: [],
      startDate: '',
      endDate: '',
      milestones: [],
      budget: [],
      completed: false,
    },
  });
  const snapBefore = JSON.stringify(sparse);
  const ctx = buildCompleteProjectContext(sparse);
  assert('P3 Manual: originKind === manual & does not crash on sparse fields', ctx.originKind === 'manual' && ctx.text.includes('Manual Studio Photoshoot'));
  assert('P3 Manual: marks missing audience without inventing value', ctx.text.includes('Target Audience: (missing)'));
  assert('P3 Manual: omits monitoring & arahan blocks when absent', !ctx.includedSections.includes('monitoring') && !ctx.includedSections.includes('arahkan_anchors'));
  assert('P3 Manual: zero mutation', JSON.stringify(sparse) === snapBefore);
}

// 4. Executing project with monitoring data + linked storyboards
{
  const p = baseProject({
    id: 'p_exec',
    name: 'HS Mild Mango Launch',
    status: 'executing',
    approvedBudget: 4800000,
    committedCost: 3500000,
    activities: [
      { id: 'a1', name: 'Pre-production', description: '', deliverable: 'Script', pic: 'Budi', startDate: '2026-12-01', dueDate: '2026-12-10', status: 'completed', progress: 100, notes: '' },
      { id: 'a2', name: 'Video Shoot', description: '', deliverable: 'Hero Video', pic: 'Sari', startDate: '2026-12-11', dueDate: '2026-12-20', status: 'in_progress', progress: 50, notes: '' },
    ],
    expenses: [
      { id: 'e1', date: '2026-12-12', category: 'Production', description: 'Studio deposit', amount: 2000000, notes: '' },
    ],
    kpiResults: {
      k1: { actual: 95000, period: 'Week 2', evidence: 'IG Insights', notes: 'On track' },
    },
    progressReports: [
      {
        id: 'pr1',
        createdAt: '2026-12-18T00:00:00Z',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-18',
        highlights: 'Script approved on time',
        challenges: 'Location permit pending',
        nextSteps: 'Finalize shoot',
        snap: { overall: 75, activityProgress: 75, healthLevel: 'attention', healthNote: '1 overdue', completed: [], totalActivities: 2, timeline: '2026-12-01..2026-12-31', budget: { proposed: 4500000, approved: 4800000, actual: 2000000, remaining: 2800000, utilization: 42, status: 'within' }, byCategory: [] },
      },
    ],
    approvals: [
      { id: 'ap1', versionId: 'v1', version: 1, reviewer: 'Director Andi', submissionDate: '2026-11-28', decision: 'Approved', comments: 'Go ahead', approvedBudget: 4800000, decisionDate: '2026-11-29' },
    ],
    versions: [{ id: 'v1', version: 1, createdAt: '2026-11-28', snapshot: { core: {} as never, assessment: baseProject().assessment, proposal: baseProject().proposal } }],
    approvedVersionId: 'v1',
    history: [{ id: 'h1', ts: '2026-11-29T00:00:00Z', text: { en: 'Approved by Director Andi', id: 'Disetujui oleh Director Andi' } }],
  });
  const storyboards: Storyboard[] = [
    { id: 'sb1', companyId: 'co_a', projectId: 'p_exec', title: 'Mango Hero TVC Storyboard', description: '', scenes: [{ id: 'sc1' } as never, { id: 'sc2' } as never], createdAt: '2026-12-02', updatedAt: '2026-12-05' },
    { id: 'sb2', companyId: 'co_a', projectId: 'other_proj', title: 'Unrelated Storyboard', description: '', scenes: [], createdAt: '2026-12-02', updatedAt: '2026-12-05' },
  ];
  const snapBefore = JSON.stringify(p);
  const ctx = buildCompleteProjectContext(p, { storyboards });
  assert('P4 Executing: includes monitoring, actuals, expenses, progress report, approvals', ctx.includedSections.includes('monitoring') && ctx.text.includes('EXECUTION & MONITORING SNAPSHOT') && ctx.text.includes('Committed=Rp 3.500.000') && ctx.text.includes('Actual=Rp 2.000.000') && ctx.text.includes('Actual: 95000 views') && ctx.text.includes('Location permit pending') && ctx.text.includes('Management Approval: v1 Approved'));
  assert('P4 Executing: includes ONLY linked storyboard (excludes unrelated)', ctx.text.includes('Mango Hero TVC Storyboard') && !ctx.text.includes('Unrelated Storyboard'));
  assert('P4 Executing: zero mutation', JSON.stringify(p) === snapBefore);
}

// 5. Completed / Approved project
{
  const p = baseProject({
    id: 'p_done',
    name: 'Year-End Retail Campaign 2026',
    status: 'completed',
    approvedBudget: 5000000,
    closure: { status: 'completed', date: '2026-12-25', note: 'All deliverables shipped', closureMode: 'full_completion' },
    evaluation: { achievement: 'Exceeded sales goal', wentWell: 'Fast production', challenges: [], lessons: 'Lock talent earlier', recommendations: 'Repeat in Q2', rating: 5 },
    versions: [{ id: 'v1', version: 1, createdAt: '2026-11-01', snapshot: { core: {} as never, assessment: baseProject().assessment, proposal: baseProject().proposal } }],
    approvedVersionId: 'v1',
    history: [{ id: 'h1', ts: '2026-12-25T00:00:00Z', text: { en: 'Project closed', id: 'Proyek ditutup' } }],
  });
  p.proposal.finalApproval = { status: 'final', finalizedBy: 'Rina', finalizedAt: '2026-11-01T00:00:00Z', decisions: [] };
  const snapBefore = JSON.stringify(p);
  const ctx = buildCompleteProjectContext(p);
  assert('P5 Completed: includes closure, evaluation, versions, history, and Final status', ctx.text.includes('Project Closure: COMPLETED') && ctx.text.includes('Evaluation (rating 5/5)') && ctx.text.includes('Proposal Versions: v1 (APPROVED)') && ctx.text.includes('Project closed'));
  assert('P5 Completed: zero mutation', JSON.stringify(p) === snapBefore);
}

// 6. Safe Project Resolution & Company Isolation
{
  const pA1 = baseProject({ id: 'pa1', companyId: 'co_a', name: 'Mantra Logistics Launch' });
  const pA2 = baseProject({ id: 'pa2', companyId: 'co_a', name: 'Mango Flavor Promo' });
  const pA3 = baseProject({ id: 'pa3', companyId: 'co_a', name: 'Mango Summer Promo' });
  const pB1 = baseProject({ id: 'pb1', companyId: 'co_b', name: 'Barakaya Etsy Refresh' });
  const all = [pA1, pA2, pA3, pB1];

  // Active selection preferred when no other project mentioned
  const r1 = resolveTargetProject({ instruction: 'Tolong cek timeline proyek ini', projects: all, activeProjectId: 'pa1', activeCompanyId: 'co_a' });
  assert('Res1: prefers explicitly selected active project', r1.status === 'resolved' && r1.project?.id === 'pa1' && r1.source === 'active_selection');

  // Name match when no activeProjectId selected
  const r2 = resolveTargetProject({ instruction: 'Analisis proyek Mantra Logistics Launch', projects: all, activeCompanyId: 'co_a' });
  assert('Res2: resolves single clear name match within active company', r2.status === 'resolved' && r2.project?.id === 'pa1' && r2.source === 'name_match');

  // Strict company isolation: cannot resolve company B project from company A
  const r3 = resolveTargetProject({ instruction: 'Cek proyek Barakaya Etsy Refresh', projects: all, activeCompanyId: 'co_a' });
  assert('Res3: NEVER resolves project outside activeCompanyId', r3.status === 'none' && !r3.project);

  // Ambiguous match: 2 projects match "Mango Promo"
  const r4 = resolveTargetProject({ instruction: 'Tolong cek proyek Mango Promo', projects: all, activeCompanyId: 'co_a' });
  assert('Res4: flags ambiguous match instead of guessing', r4.status === 'ambiguous' && r4.candidates.length === 2);

  // Never silently switch when activeProjectId is already set and user names another project
  const r5 = resolveTargetProject({ instruction: 'Cek budget Mango Flavor Promo', projects: all, activeProjectId: 'pa1', activeCompanyId: 'co_a' });
  assert('Res5: never silently switches active project context', r5.status === 'switch_confirmation_needed' && r5.project?.id === 'pa1' && r5.matchedProject?.id === 'pa2');
}

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
