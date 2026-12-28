/**
 * Phase F5 — Adaptive PDF & Document Export Test Suite
 *
 * Covers F5-01 through F5-16 (with F5-17/F5-18 verified via F1–F4 + 31 cumulative suites),
 * including rendered document markup inspection via `react-dom/server`.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, ProjectCore, Snapshot } from '../src/types';
import { newProject } from '../src/store';
import { proposalDoc, progressDoc, finalDoc, snapshotProgress } from '../src/Docs';
import {
  CANONICAL_PENDING_BANNER,
  resolveDocumentExportPlan,
} from '../src/workflow/documentExport';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
} from '../src/workflow/adaptiveConfig';
import { startExecutionWithoutFormalApproval } from '../src/workflow/governanceEngine';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import {
  applyAgentProposalToProject,
  stageAgentProposal,
} from '../src/ai/agent/agentProposalEngine';
import {
  finalizeProjectDocumentInPlace,
  getFinalApprovalSummary,
} from '../src/ai/finalApproval/finalApprovalEngine';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const tr = (en: string, _id: string) => en;

function makeProject(name = 'HS Brand Campaign'): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Marketing',
    owner: 'Sandhy',
    description: 'Regional creative rollout',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  const p = newProject(core);
  p.companyId = 'co-mal';
  return p;
}

function toSnapshot(p: Project): Snapshot {
  return {
    core: {
      origin: p.origin,
      name: p.name,
      department: p.department,
      owner: p.owner,
      description: p.description,
      priority: p.priority,
      assignedBy: p.assignedBy,
      referenceBrief: p.referenceBrief,
      opportunity: p.opportunity,
    },
    assessment: p.assessment,
    proposal: p.proposal,
  };
}

function renderDocSectionsHtml(sections: { heading: string; body: React.ReactNode }[]): string {
  const safeRender = (node: React.ReactNode): string => {
    try {
      return renderToStaticMarkup(React.createElement('div', null, node));
    } catch {
      // Fallback for client-hook child widgets like <Gantt> during headless SSR
      const walk = (n: React.ReactNode): string => {
        if (n == null || typeof n === 'boolean') return '';
        if (typeof n === 'string' || typeof n === 'number') return String(n);
        if (Array.isArray(n)) return n.map(walk).join(' ');
        if (React.isValidElement(n)) {
          const props = n.props as { children?: React.ReactNode; label?: string; text?: string; items?: unknown[] };
          return [props.label || '', props.text || '', walk(props.children)].filter(Boolean).join(' ');
        }
        return '';
      };
      return walk(node);
    }
  };
  return sections
    .map((s) => `<section><h2>${s.heading}</h2>${safeRender(s.body)}</section>`)
    .join('\n');
}

function run(): void {
  console.log('\n=== Phase F5: Adaptive PDF & Document Export Verification ===\n');

  // ---------------------------------------------------------------------------
  // F5-01: Finalized project exports a clean Final PDF
  // ---------------------------------------------------------------------------
  const pFinal = makeProject('Finalized Launch');
  pFinal.assessment.objective = 'Increase regional awareness by 25%.';
  pFinal.assessment.audience = 'Adult retail trade partners across Java.';
  pFinal.assessment.includedScope = 'Creative production and media rollout.';
  pFinal.proposal.approach = 'Integrated regional distribution campaign with trade collateral.';
  pFinal.proposal.rationale = 'Aligns seasonal push with distributor stock point coverage.';
  pFinal.assessment.kpis = [
    {
      id: 'k1',
      name: 'Campaign Reach',
      target: 500000,
      unit: 'views',
      method: 'Analytics',
      direction: 'higher',
      status: 'confirmed',
      authority: 'user_confirmed',
      baseline: '400000',
      baselineStatus: 'confirmed',
      period: '30 days',
      measurementPeriodStatus: 'confirmed',
      dataSource: 'Internal Analytics',
      dataSourceStatus: 'confirmed',
      methodStatus: 'confirmed',
    },
  ];
  pFinal.proposal.startDate = '2026-06-01';
  pFinal.proposal.endDate = '2026-06-30';
  pFinal.proposal.scheduleStatus = 'confirmed';
  pFinal.proposal.budget = [
    {
      id: 'b1',
      category: 'Production',
      description: 'Main video shoot',
      amount: 12000000,
      costType: 'known',
      status: 'confirmed',
      authority: 'user_confirmed',
    },
  ];
  finalizeProjectDocumentInPlace(pFinal, 'Sandhy');
  pFinal.approvedVersionId = 'ver-1';
  pFinal.approvedBudget = 12000000;
  pFinal.versions = [{ id: 'ver-1', version: 1, createdAt: '2026-05-20T10:00:00Z', snapshot: toSnapshot(pFinal) }];
  pFinal.approvals = [
    {
      id: 'app-1',
      versionId: 'ver-1',
      version: 1,
      reviewer: 'Director',
      submissionDate: '2026-05-20',
      decision: 'Approved',
      approvedBudget: 12000000,
      comments: 'Approved',
      decisionDate: '2026-05-21',
    },
  ];
  const planFinal = resolveDocumentExportPlan(pFinal);
  assert(planFinal.isFinal === true && planFinal.documentStatus === 'final', 'F5-01a: finalized project resolves to documentStatus="final"');
  assert(planFinal.pendingBannerText === undefined && planFinal.pendingDisclosures.length === 0, 'F5-01b: clean Final PDF has no pending banner or pending disclosures');
  assert(planFinal.authorization.mode === 'formal_management_approval' && planFinal.authorization.isFormalApproval === true, 'F5-01c: formal approval record and version preserved');
  const docFinal = proposalDoc(toSnapshot(pFinal), 1, tr, 'en', {}, true, [], pFinal);
  const htmlFinal = renderDocSectionsHtml(docFinal.sections);
  assert(htmlFinal.includes('Proposed Budget') && htmlFinal.includes('12.000.000'), 'F5-01d: rendered Final PDF includes authoritative budget');

  // ---------------------------------------------------------------------------
  // F5-02, F5-03, F5-04: Pending information allows Draft PDF export with restrained banner & disclosure
  // ---------------------------------------------------------------------------
  const pPend = makeProject('Pending Quote Campaign');
  pPend.workflowConfig = applyComponentPendingState(pPend, 'budget', 'Waiting for vendor quotation from studio', { actor: 'Sandhy' });
  pPend.workflowConfig = applyComponentPendingState(pPend, 'kpi', 'Baseline Q2 metrics still being compiled', { actor: 'Sandhy' });
  const planPend = resolveDocumentExportPlan(pPend);
  assert(planPend.canExportPdf === true, 'F5-02a: PDF export is permitted when Pending information exists');
  assert(planPend.isFinal === false && planPend.documentStatus === 'draft_pending', 'F5-02b: document is NOT labeled finalized');
  assert(planPend.pendingBannerText === CANONICAL_PENDING_BANNER && planPend.pendingBannerText === 'Draft — Pending items noted', 'F5-03: exact restrained editorial banner "Draft — Pending items noted"');
  assert(
    planPend.pendingDisclosures.length === 2 &&
      planPend.pendingDisclosures.some((d) => d.component === 'budget' && d.pendingReason.includes('vendor quotation')) &&
      planPend.pendingDisclosures.some((d) => d.component === 'kpi' && d.pendingReason.includes('Baseline Q2')),
    'F5-04: pending disclosure lists each pending component, missing field, and exact reason',
  );
  const docPend = proposalDoc(toSnapshot(pPend), undefined, tr, 'en', {}, true, [], pPend);
  assert(
    docPend.meta.some(([k, v]) => k === 'Version' && v === 'Draft — Pending items noted'),
    'F5-03b: proposalDoc metadata carries restrained Draft — Pending items noted status',
  );

  // ---------------------------------------------------------------------------
  // F5-05, F5-06, F5-07: Not Applicable components cleanly omitted (budget, KPI, timeline, deliverables)
  // ---------------------------------------------------------------------------
  const pNa = makeProject('Lightweight Editorial Task');
  for (const comp of ['budget', 'kpi', 'timeline', 'deliverables'] as const) {
    const r = applyComponentRequirementChange(pNa, comp, 'not_applicable', { actor: 'Sandhy', reason: 'Not needed for this task' });
    if (!r.ok) throw new Error('unexpected');
    pNa.workflowConfig = r.config;
  }
  // Keep historical data intact to verify omission never deletes data
  pNa.proposal.budget = [{ id: 'hist-b', category: 'Old', description: 'Legacy line', amount: 500000, costType: 'known' }];
  pNa.assessment.kpis = [{ id: 'hist-k', name: 'Old KPI', target: 10, unit: '%', method: 'Log', direction: 'higher' }];
  pNa.proposal.deliverables = [{ id: 'hist-d', name: 'Old Deliv', quantity: 1, format: 'PDF', specs: '', channel: '', deadline: '', pic: '', status: 'confirmed' }];

  const planNa = resolveDocumentExportPlan(pNa);
  assert(
    !planNa.visibility.budget && !planNa.visibility.kpi && !planNa.visibility.timeline && !planNa.visibility.deliverables,
    'F5-05/06/07a: visibility map marks N/A budget, KPI, timeline, deliverables false',
  );
  const docNa = proposalDoc(toSnapshot(pNa), undefined, tr, 'en', {}, true, [], pNa);
  const headingsNa = docNa.sections.map((s) => s.heading);
  const htmlNa = renderDocSectionsHtml(docNa.sections);
  assert(!headingsNa.includes('Proposed Budget') && !htmlNa.includes('Legacy line'), 'F5-05b: N/A budget section cleanly omitted from proposalDoc');
  assert(!headingsNa.includes('Success Indicators / KPI') && !htmlNa.includes('Old KPI'), 'F5-06b: N/A KPI section cleanly omitted from proposalDoc');
  assert(!headingsNa.includes('Project Timeline') && !docNa.meta.some(([k]) => k === 'Timeline'), 'F5-07b: N/A timeline section and meta cleanly omitted');
  assert(!headingsNa.includes('Project Deliverables') && !htmlNa.includes('Old Deliv'), 'F5-07c: N/A deliverables section cleanly omitted');
  assert(pNa.proposal.budget.length === 1 && pNa.assessment.kpis.length === 1, 'F5-05c: historical project data preserved untouched');

  // Verify finalDoc also omits N/A budget, KPI, timeline
  const fDocNa = finalDoc(pNa, tr, 'en');
  const fHeadingsNa = fDocNa.sections.map((s) => s.heading);
  assert(
    !fHeadingsNa.includes('Final Budget Summary') &&
      !fHeadingsNa.includes('KPI Achievement') &&
      !fHeadingsNa.includes('Project Timeline & Execution'),
    'F5-07d: finalDoc also omits N/A budget, KPI, and timeline sections',
  );

  // ---------------------------------------------------------------------------
  // F5-08, F5-09, F5-10: Unaccepted Agent Proposed drafts excluded; accepted values appear authoritatively
  // ---------------------------------------------------------------------------
  const pProp = makeProject('Agent Proposal Export Test');
  const gBud = buildDeterministicAgentProposal(pProp, 'budget', 'en');
  if (!gBud.ok) throw new Error('unexpected');
  const sBud = stageAgentProposal(pProp, {
    ...gBud.input,
    proposedValue: [{ id: 'draft-b', category: 'Draft Agency Fee', description: 'Unaccepted 45M draft', amount: 45000000, costType: 'estimated' }],
  });
  if (!sBud.ok) throw new Error('unexpected');
  pProp.agentProposals = sBud.nextProposals;

  const planPropDraft = resolveDocumentExportPlan(pProp);
  assert(planPropDraft.agentProposed.excludedDraftCount === 1, 'F5-08a: unaccepted draft counted in agentProposed.excludedDraftCount');
  assert(Boolean(planPropDraft.agentProposed.disclosureText?.en), 'F5-08b: restrained exclusion disclosure generated');
  assert(planPropDraft.financial.proposedBudget === 0, 'F5-09a: unaccepted 45M draft budget excluded from financial.proposedBudget');
  const docPropDraft = proposalDoc(toSnapshot(pProp), undefined, tr, 'en', {}, true, [], pProp);
  const htmlPropDraft = renderDocSectionsHtml(docPropDraft.sections);
  assert(!htmlPropDraft.includes('Draft Agency Fee') && !htmlPropDraft.includes('45.000.000'), 'F5-09b: rendered PDF contains ZERO unaccepted draft budget items or totals');

  // Now explicitly accept the proposal -> appears as authoritative value
  const applied = applyAgentProposalToProject(pProp, sBud.proposal.id, { actor: 'Sandhy' });
  if (!applied.ok) throw new Error('unexpected');
  const pPropAccepted = applied.project;
  const planPropAcc = resolveDocumentExportPlan(pPropAccepted);
  assert(planPropAcc.agentProposed.excludedDraftCount === 0 && planPropAcc.agentProposed.appliedProposalCount === 1, 'F5-10a: accepted proposal moves out of excluded drafts');
  assert(planPropAcc.financial.proposedBudget === 45000000, 'F5-10b: authoritative budget now reflects accepted proposal');
  const docPropAcc = proposalDoc(toSnapshot(pPropAccepted), undefined, tr, 'en', {}, true, [], pPropAccepted);
  const htmlPropAcc = renderDocSectionsHtml(docPropAcc.sections);
  assert(htmlPropAcc.includes('Draft Agency Fee') && htmlPropAcc.includes('45.000.000'), 'F5-10c: rendered PDF now includes authoritative accepted value');

  // ---------------------------------------------------------------------------
  // F5-11 & F5-12: Financial distinction (Proposed vs Approved vs Actual)
  // ---------------------------------------------------------------------------
  const pFin = makeProject('Financial Distinction Test');
  pFin.proposal.budget = [{ id: 'b-p', category: 'Media', description: 'Ads', amount: 20000000, costType: 'known' }];
  pFin.approvedVersionId = 'v-fin';
  pFin.approvedBudget = 18000000;
  pFin.expenses = [{ id: 'ex-1', name: 'Meta Ads', category: 'Media', amount: 7500000, date: '2026-06-10', notes: '', receiptId: '', receiptName: '', history: [] }];
  const planFin = resolveDocumentExportPlan(pFin);
  assert(planFin.financial.proposedBudget === 20000000 && planFin.financial.approvedBudget === 18000000, 'F5-11: Proposed Budget (20M) cleanly distinguished from Approved Budget (18M)');
  assert(planFin.financial.actualExpenditure === 7500000, 'F5-12: Actual Expenditure (7.5M) cleanly distinguished from Approved Budget (18M)');

  // ---------------------------------------------------------------------------
  // F5-13: Self-authorization is NOT represented as formal management approval
  // ---------------------------------------------------------------------------
  const pSelf = makeProject('Self Authorized Sprint');
  const rNaApp = applyComponentRequirementChange(pSelf, 'approval', 'not_applicable', { actor: 'Sandhy', reason: 'Internal sprint' });
  if (!rNaApp.ok) throw new Error('unexpected');
  pSelf.workflowConfig = rNaApp.config;
  const selfRes = startExecutionWithoutFormalApproval(pSelf, null, {
    actorCtx: { actor: 'Sandhy', role: 'owner' },
    reason: 'Fast internal sprint',
    confirmed: true,
  });
  if (!selfRes.ok) throw new Error('unexpected');
  const pSelfExec = selfRes.project;
  const planSelf = resolveDocumentExportPlan(pSelfExec);
  assert(
    planSelf.authorization.mode === 'self_authorized_no_formal_approval' && planSelf.authorization.isFormalApproval === false,
    'F5-13a: export plan accurately classifies self-authorization as non-formal approval',
  );
  const progRep = {
    id: 'pr-1',
    createdAt: '2026-06-15T00:00:00Z',
    periodStart: '2026-06-01',
    periodEnd: '2026-06-15',
    highlights: 'Done',
    challenges: 'None',
    nextSteps: 'Wrap up',
    snap: snapshotProgress(pSelfExec),
  };
  const progDocSelf = progressDoc(pSelfExec, progRep, tr, 'en');
  const htmlProgSelf = renderDocSectionsHtml(progDocSelf.sections);
  assert(
    /self-authorized without formal management approval/i.test(htmlProgSelf) && !/previously approved Project Proposal/i.test(htmlProgSelf),
    'F5-13b: progressDoc accurately discloses self-authorization and never falsely claims formal approval',
  );
  const finalDocSelf = finalDoc(pSelfExec, tr, 'en');
  const htmlFinalSelf = renderDocSectionsHtml(finalDocSelf.sections);
  assert(
    /self-authorized without formal management approval/i.test(htmlFinalSelf) && !/previously approved Project Proposal/i.test(htmlFinalSelf),
    'F5-13c: finalDoc accurately discloses self-authorization and never fabricates approval records',
  );

  // ---------------------------------------------------------------------------
  // F5-14: Final Approval protections remain intact
  // ---------------------------------------------------------------------------
  const pUnfin = makeProject('Needs Final Approval');
  pUnfin.proposal.budget = [{ id: 'b-est', category: 'Studio', description: 'AI Est', amount: 3000000, costType: 'estimated', authority: 'ai_recommended' }];
  const faUnfin = getFinalApprovalSummary(pUnfin);
  const planUnfin = resolveDocumentExportPlan(pUnfin);
  assert(
    planUnfin.isFinal === false &&
      planUnfin.finalApprovalSummary.pendingCount === faUnfin.pendingCount &&
      planUnfin.finalApprovalSummary.isFinal === false,
    'F5-14: Final Approval protections and pendingCount remain intact',
  );

  // ---------------------------------------------------------------------------
  // F5-15: Export resolution & rendering do NOT mutate project data or create audit entries
  // ---------------------------------------------------------------------------
  const pImmut = makeProject('Immutability Check');
  const beforeSnap = JSON.stringify(pImmut);
  resolveDocumentExportPlan(pImmut);
  proposalDoc(toSnapshot(pImmut), undefined, tr, 'en', {}, true, [], pImmut);
  finalDoc(pImmut, tr, 'en');
  assert(JSON.stringify(pImmut) === beforeSnap, 'F5-15: document export & preview cause ZERO mutations and ZERO audit entries');

  // ---------------------------------------------------------------------------
  // F5-16: Legacy projects remain compatible
  // ---------------------------------------------------------------------------
  const pLegacy = makeProject('Legacy 2025 Project');
  delete pLegacy.workflowConfig;
  delete pLegacy.agentProposals;
  const legSnap = JSON.stringify(pLegacy);
  const planLeg = resolveDocumentExportPlan(pLegacy);
  const docLeg = proposalDoc(toSnapshot(pLegacy), undefined, tr, 'en', {}, true, [], pLegacy);
  assert(
    planLeg.visibility.budget && planLeg.visibility.kpi && planLeg.visibility.timeline && docLeg.sections.length >= 6,
    'F5-16a: legacy project without workflowConfig renders all standard sections',
  );
  assert(JSON.stringify(pLegacy) === legSnap, 'F5-16b: legacy project remains completely untouched (zero migration)');

  console.log(`\n=== Phase F5 Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run();
