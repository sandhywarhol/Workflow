/**
 * F6-B Step 1: Render the 7 real HTML print documents using the actual Docs.tsx builders,
 * Workflow Core `resolveDocumentExportPlan()`, `buildElectronPdfFooterTemplate()`, and
 * the built `dist/assets/index-*.css` stylesheet into `/tmp/f6b_pdf_verify/html/`.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, ProjectCore, Snapshot } from '../src/types';
import { newProject } from '../src/store';
import { proposalDoc, progressDoc, finalDoc, snapshotProgress, type DocData } from '../src/Docs';
import { resolveDocumentExportPlan } from '../src/workflow/documentExport';
import {
  applyComponentPendingState,
  applyComponentRequirementChange,
} from '../src/workflow/adaptiveConfig';
import { startExecutionWithoutFormalApproval } from '../src/workflow/governanceEngine';
import { buildDeterministicAgentProposal } from '../src/ai/agent/agentProposalGenerator';
import { stageAgentProposal } from '../src/ai/agent/agentProposalEngine';
import { finalizeProjectDocumentInPlace } from '../src/ai/finalApproval/finalApprovalEngine';
import { buildElectronPdfFooterTemplate, resolveDocumentBranding } from '../src/documentBranding';

const OUT_DIR = '/tmp/f6b_pdf_verify';
const HTML_DIR = path.join(OUT_DIR, 'html');
fs.mkdirSync(HTML_DIR, { recursive: true });

// Load built production CSS from dist/assets/
const distAssets = path.join(process.cwd(), 'dist', 'assets');
const cssFile = fs.readdirSync(distAssets).find((f) => f.startsWith('index-') && f.endsWith('.css'));
const appCss = cssFile ? fs.readFileSync(path.join(distAssets, cssFile), 'utf8') : '';

// Create a crisp minimal SVG data URL company logo for visual verification (no production data touched)
const sampleLogoSvg =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="36" viewBox="0 0 140 36">
      <rect x="0" y="2" width="32" height="32" rx="6" fill="#1e3a5f"/>
      <text x="16" y="23" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" fill="#ffffff" text-anchor="middle">MAL</text>
      <text x="42" y="16" font-family="Helvetica,Arial,sans-serif" font-size="10" font-weight="700" fill="#1e293b">PT MANTRA AJI</text>
      <text x="42" y="28" font-family="Helvetica,Arial,sans-serif" font-size="8.5" font-weight="500" fill="#64748b">LOGISTIK</text>
    </svg>`,
  ).toString('base64');

const tr = (en: string, _id: string) => en;

function makeBaseProject(name: string): Project {
  const core: ProjectCore = {
    origin: 'self',
    name,
    department: 'Marketing & Trade',
    owner: 'Sandhy',
    description: 'Regional distribution & creative communication campaign for HS product line.',
    priority: 'High',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  };
  const p = newProject(core);
  p.companyId = 'co-mal';
  p.assessment.background = 'Strengthen retail visibility across 46 stock points and 11 area offices.';
  p.assessment.problem = 'Inconsistent point-of-sale materials across DIY, Central Java, and West Java.';
  p.assessment.objective = 'Deliver unified trade collateral and launch campaign on schedule.';
  p.assessment.audience = 'Adult retail trade partners and area supervisors.';
  p.assessment.outcome = 'Consistent brand presence across all active distribution regions.';
  p.assessment.includedScope = 'Creative production, print kits, and regional trade rollout.';
  p.assessment.excludedScope = 'Paid television broadcasting.';
  p.proposal.approach = 'Centralized creative direction with regional stock-point print distribution.';
  p.proposal.rationale = 'Reduces logistics cost while maintaining strict brand consistency.';
  p.proposal.startDate = '2026-07-01';
  p.proposal.endDate = '2026-07-31';
  p.proposal.scheduleStatus = 'confirmed';
  p.proposal.activities = [
    { id: 'a1', name: 'Creative Key Visual', description: 'Finalize KV', deliverable: 'Master KV Pack', pic: 'Sandhy', startDate: '2026-07-01', dueDate: '2026-07-10' },
    { id: 'a2', name: 'Regional Print & Rollout', description: 'Distribute to 46 stock points', deliverable: '46 POS Kits', pic: 'Area Ops', startDate: '2026-07-11', dueDate: '2026-07-31' },
  ];
  p.proposal.deliverables = [
    { id: 'd1', name: 'POS Display Kit', quantity: 46, format: 'Print Pack', specs: 'A3 + Wobbler', channel: 'Retail Stock Points', deadline: '2026-07-25', pic: 'Sandhy', status: 'confirmed' },
  ];
  p.proposal.budget = [
    { id: 'b1', category: 'Creative Production', description: 'Master KV & layout adaptation', amount: 6000000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' },
    { id: 'b2', category: 'Print & Distribution', description: '46 stock point POS kits', amount: 12000000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' },
  ];
  p.assessment.kpis = [
    {
      id: 'k1',
      name: 'Stock Point Deployment Rate',
      target: 100,
      unit: '%',
      method: 'Field checklist audit',
      direction: 'higher',
      status: 'confirmed',
      authority: 'user_confirmed',
      baseline: '0%',
      baselineStatus: 'confirmed',
      period: '30 days',
      measurementPeriodStatus: 'confirmed',
      dataSource: 'Area Office Reports',
      dataSourceStatus: 'confirmed',
      methodStatus: 'confirmed',
    },
  ];
  return p;
}

function toSnap(p: Project): Snapshot {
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

function safeRenderNode(node: React.ReactNode): string {
  try {
    return renderToStaticMarkup(React.createElement(React.Fragment, null, node));
  } catch {
    // Minimal clean fallback for client-only <Gantt> hook inside SSR
    return `<div style="padding:10px 12px;border:1px solid #e2e0da;border-radius:6px;background:#faf9f6;font-size:8.5pt;color:#475569;">Timeline Gantt rendered in interactive workspace view (dates shown in schedule table below).</div>`;
  }
}

function buildPrintableHtml(doc: DocData, p: Project): string {
  const plan = resolveDocumentExportPlan(p);

  const pendingHtml = plan.pendingBannerText
    ? `<div style="margin:12px 0 8px;padding:12px 16px;background:#f8f8f6;border:1px solid #d6d5cf;border-left:3px solid #1e3a5f;border-radius:6px;">
        <div style="font-size:9.5pt;font-weight:700;color:#1e3a5f;letter-spacing:0.02em;margin-bottom:6px;">${plan.pendingBannerText}</div>
        <div style="font-size:8.2pt;color:#475569;margin-bottom:8px;">The following applicable components are currently marked Pending and remain unavailable in this draft export. Missing values have not been fabricated.</div>
        <table style="width:100%;font-size:8pt;">
          <thead><tr><th>Component</th><th>Missing Information</th><th>Pending Reason</th></tr></thead>
          <tbody>${plan.pendingDisclosures
            .map((pd) => `<tr><td><b>${pd.componentLabel.en}</b></td><td>${pd.missingField.en}</td><td>${pd.pendingReason}</td></tr>`)
            .join('')}</tbody>
        </table>
      </div>`
    : '';

  const agentDiscHtml =
    plan.agentProposed.excludedDraftCount > 0 && plan.agentProposed.disclosureText
      ? `<div style="margin:6px 0;padding:8px 14px;background:#f9f9f7;border:1px solid #e2e0da;border-radius:6px;font-size:8pt;color:#475569;">
          <b>Document Integrity Note:</b> ${plan.agentProposed.disclosureText.en}
        </div>`
      : '';

  const selfAuthHtml =
    plan.authorization.mode === 'self_authorized_no_formal_approval'
      ? `<div style="margin:6px 0;padding:8px 14px;background:#f8f8f6;border:1px solid #d6d5cf;border-left:3px solid #475569;border-radius:6px;font-size:8pt;color:#334155;">
          <b>${plan.authorization.label.en}:</b> ${plan.authorization.detail.en}
        </div>`
      : '';

  const metaHtml = doc.meta
    .map(([k, v]) => `<div class="doc-meta-item"><span>${k}</span><b>${v}</b></div>`)
    .join('');

  const sectionsHtml = doc.sections
    .map(
      (s, i) => `
      <div class="doc-sec-wrap">
        ${s.part ? `<div class="doc-part">${s.part}</div>` : ''}
        <section class="doc-sec">
          <h2><span class="doc-num">${String(i + 1).padStart(2, '0')}</span><span>${s.heading}</span></h2>
          ${safeRenderNode(s.body)}
        </section>
      </div>`,
    )
    .join('\n');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>${doc.title}</title>
<style>
${appCss}
body { background: #ffffff !important; margin: 0; padding: 0; }
.doc { box-shadow: none !important; border: none !important; margin: 0 auto !important; }
</style>
</head>
<body class="pdf-running-footer">
  <article class="doc">
    <div class="doc-cover">
      <header class="doc-top">
        <div class="doc-kicker"><span class="doc-kicker-dot"></span>${doc.kicker}</div>
        <div class="doc-brand"><img src="${sampleLogoSvg}" alt="PT Mantra Aji Logistik" style="max-height:40px;width:auto;object-fit:contain;"/></div>
      </header>
      <div class="doc-hero">
        <h1>${doc.title}</h1>
        ${doc.subtitle ? `<p class="doc-lead">${doc.subtitle}</p>` : ''}
      </div>
      <div class="doc-meta">${metaHtml}</div>
    </div>
    ${pendingHtml}
    ${agentDiscHtml}
    ${selfAuthHtml}
    ${sectionsHtml}
  </article>
</body>
</html>`;
}

// Build all 7 fixtures
const manifest: { id: string; title: string; htmlPath: string; pdfPath: string; footerTemplate: string }[] = [];
const resolvedBranding = resolveDocumentBranding({
  companyName: 'PT Mantra Aji Logistik',
  footerText: 'Confidential — Internal Project Document',
  logoDataUrl: sampleLogoSvg,
  showCompanyName: true,
  showFooterText: true,
  showLogo: true,
});
const footerTemplate = buildElectronPdfFooterTemplate(resolvedBranding, {
  generatedDateText: 'Generated 28 Dec 2026',
  lang: 'en',
});

function emit(id: string, title: string, doc: DocData, p: Project) {
  const htmlPath = path.join(HTML_DIR, `${id}.html`);
  const pdfPath = path.join(OUT_DIR, `${id}.pdf`);
  fs.writeFileSync(htmlPath, buildPrintableHtml(doc, p), 'utf8');
  manifest.push({ id, title, htmlPath, pdfPath, footerTemplate });
}

// 1. Finalized Proposal
const p1 = makeBaseProject('HS Q3 Regional POS Campaign');
finalizeProjectDocumentInPlace(p1, 'Sandhy');
p1.versions = [{ id: 'v1', version: 1, createdAt: '2026-06-20T00:00:00Z', snapshot: toSnap(p1) }];
p1.approvals = [{ id: 'ap1', versionId: 'v1', version: 1, reviewer: 'Director MAL', submissionDate: '2026-06-20', decision: 'Approved', approvedBudget: 18000000, comments: 'Approved', decisionDate: '2026-06-21' }];
p1.approvedVersionId = 'v1';
p1.approvedBudget = 18000000;
emit('01_finalized_proposal', 'Finalized Proposal', proposalDoc(toSnap(p1), 1, tr, 'en', {}, true, [], p1), p1);

// 2. Draft with Pending Information
const p2 = makeBaseProject('HS Q4 Trade Activation (Pending)');
p2.proposal.budget = [];
p2.assessment.kpis = [];
p2.workflowConfig = applyComponentPendingState(p2, 'budget', 'Awaiting vendor print quotations from 3 regional printers', { actor: 'Sandhy' });
p2.workflowConfig = applyComponentPendingState(p2, 'kpi', 'Q3 retail sell-out baseline pending finance sign-off', { actor: 'Sandhy' });
emit('02_draft_pending_proposal', 'Draft with Pending Information', proposalDoc(toSnap(p2), undefined, tr, 'en', {}, true, [], p2), p2);

// 3. Proposal with Not Applicable components
const p3 = makeBaseProject('Internal Brand Guidelines Refresh');
for (const c of ['budget', 'kpi', 'timeline', 'deliverables'] as const) {
  const r = applyComponentRequirementChange(p3, c, 'not_applicable', { actor: 'Sandhy', reason: 'Not applicable to internal refresh' });
  if (r.ok) p3.workflowConfig = r.config;
}
emit('03_na_omitted_proposal', 'Proposal with Not Applicable Components', proposalDoc(toSnap(p3), undefined, tr, 'en', {}, true, [], p3), p3);

// 4. Proposal with Unaccepted Agent Proposed Draft
const p4 = makeBaseProject('Digital Trade Portal Pilot');
p4.proposal.budget = [{ id: 'b-auth', category: 'Hosting', description: 'Confirmed cloud server', amount: 3000000, costType: 'known', status: 'confirmed', authority: 'user_confirmed' }];
const g4 = buildDeterministicAgentProposal(p4, 'budget', 'en');
if (g4.ok) {
  const s4 = stageAgentProposal(p4, {
    ...g4.input,
    proposedValue: [{ id: 'b-unacc', category: 'Unaccepted Agency Retainer', description: 'Should NOT appear in PDF', amount: 45000000, costType: 'estimated' }],
  });
  if (s4.ok) p4.agentProposals = s4.nextProposals;
}
emit('04_unaccepted_agent_proposed', 'Proposal with Unaccepted Agent Proposed', proposalDoc(toSnap(p4), undefined, tr, 'en', {}, true, [], p4), p4);

// 5. Progress Report
const p5 = makeBaseProject('HS Q3 Regional POS Campaign');
p5.approvedVersionId = 'v1';
p5.approvedBudget = 18000000;
p5.versions = [{ id: 'v1', version: 1, createdAt: '2026-06-20T00:00:00Z', snapshot: toSnap(p5) }];
p5.approvals = [{ id: 'ap1', versionId: 'v1', version: 1, reviewer: 'Director MAL', submissionDate: '2026-06-20', decision: 'Approved', approvedBudget: 18000000, comments: 'Approved', decisionDate: '2026-06-21' }];
p5.status = 'executing';
p5.activities = p5.proposal.activities.map((a, idx) => ({ ...a, plannedStartDate: a.startDate, plannedDueDate: a.dueDate, status: idx === 0 ? 'completed' : 'in_progress', progress: idx === 0 ? 100 : 50, notes: '' }));
p5.expenses = [{ id: 'e1', name: 'Creative KV Studio', category: 'Creative Production', amount: 5500000, date: '2026-07-08', notes: 'Invoice #102', receiptId: '', receiptName: '', history: [] }];
const pr5 = { id: 'pr1', createdAt: '2026-07-15T00:00:00Z', periodStart: '2026-07-01', periodEnd: '2026-07-15', highlights: 'Master KV completed ahead of schedule.', challenges: 'Minor print proof adjustment.', nextSteps: 'Complete delivery to remaining 20 stock points.', snap: snapshotProgress(p5) };
emit('05_progress_report', 'Progress Report', progressDoc(p5, pr5, tr, 'en'), p5);

// 6. Final Report
const p6 = JSON.parse(JSON.stringify(p5)) as Project;
p6.status = 'completed';
p6.overallProgress = 100;
p6.kpiTargets = p6.assessment.kpis;
p6.kpiResults = { k1: { actual: 100, period: 'Jul 2026', evidence: 'Field sign-off logs', notes: 'All 46 stock points verified' } };
p6.evaluation = { achievement: 'All 46 stock points deployed on schedule.', wentWell: 'Centralized KV QC eliminated reprints.', challenges: [], lessons: 'Lock print proofs 5 days earlier.', recommendations: 'Reuse modular display format for Q4.', rating: 5 };
p6.finalReport = { summary: 'Campaign completed within approved budget.', conclusion: 'Objectives achieved across all 3 provinces.', notes: '', photos: [] };
emit('06_final_report', 'Final Report', finalDoc(p6, tr, 'en'), p6);

// 7. Self-Authorized Project
const p7 = makeBaseProject('Internal Stock Point Photo Audit');
const r7a = applyComponentRequirementChange(p7, 'approval', 'not_applicable', { actor: 'Sandhy', reason: 'Internal audit' });
if (r7a.ok) p7.workflowConfig = r7a.config;
const r7b = applyComponentRequirementChange(p7, 'budget', 'not_applicable', { actor: 'Sandhy', reason: 'Zero external cost' });
if (r7b.ok) p7.workflowConfig = r7b.config;
const sa7 = startExecutionWithoutFormalApproval(p7, null, { actorCtx: { actor: 'Sandhy', role: 'owner' }, reason: 'Zero-budget internal documentation sprint', confirmed: true });
const p7Exec = sa7.ok ? sa7.project : p7;
emit('07_self_authorized_project', 'Self-Authorized Project Report', finalDoc(p7Exec, tr, 'en'), p7Exec);

fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Rendered ${manifest.length} printable HTML documents into ${HTML_DIR}`);
