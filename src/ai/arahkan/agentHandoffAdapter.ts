/**
 * ARAHKAN → Workflow Agent Isolated Handoff Adapter
 *
 * CRITICAL ARCHITECTURE BOUNDARY:
 * - Does NOT modify Workflow Agent core (`orchestrator.ts`, `runner.tsx`, `facts.ts`, `finalize.ts`).
 * - Converts explicitly approved ARAHKAN Strategic Directions and/or Work Plans into the
 *   exact structured brief input format already accepted by Workflow Agent's Flow A (`create_project`).
 * - Enforces explicit management approval, Campaign Necessity Gate, company isolation,
 *   duplicate-handoff prevention, and full traceability.
 */
import type { Lang } from '../../types';
import { formatScopeBadgeText } from './assessmentService';
import { getApprovedDecision } from './decisionService';
import { createAuditEvent, uid } from './storage';
import type { ArahkanSession, HandoverRecord } from './types';

export interface AgentHandoffValidation {
  ready: boolean;
  errors: string[];
  handoffKey?: string;
  sourceLabel?: string;
}

/**
 * Validates that an ARAHKAN session has an explicitly approved Strategic Decision or Work Plan
 * ready to be adapted and sent to Workflow Agent without violating governance or creating duplicates.
 */
export function validateAgentHandoffReadiness(session: ArahkanSession): AgentHandoffValidation {
  const errors: string[] = [];
  if (session.status === 'archived') {
    errors.push('Cannot hand over an archived session. Reopen the session first.');
  }

  const approvedDec = getApprovedDecision(session);
  const approvedWp = session.workPlan?.approvalStatus === 'approved' ? session.workPlan : undefined;
  const gate = session.campaignNecessityGate || session.analysis?.campaignNecessityGate;

  if (!approvedDec && !approvedWp) {
    errors.push(
      'Explicit user approval of a Strategic Decision or Work Plan is required before handing over to Workflow Agent.',
    );
  }

  // If handing over a campaign-oriented strategic decision (without an operational non-campaign Work Plan),
  // strictly respect the Campaign Necessity Gate.
  if (approvedDec && !approvedWp && gate && gate.campaignNecessity !== 'yes') {
    errors.push(
      `Campaign Necessity Gate is ${gate.campaignNecessity.toUpperCase()} — campaign handoff to Workflow Agent is blocked. Address non-marketing interventions or approve an operational Work Plan first.`,
    );
  }

  const handoffKey = approvedDec
    ? `agent-dec:${approvedDec.id}`
    : approvedWp
      ? `agent-wp:${approvedWp.id}`
      : undefined;

  if (handoffKey && session.handovers.some((h) => h.approvedDecisionId === handoffKey && h.status === 'active')) {
    errors.push(
      'This approved ARAHKAN direction/plan has already been handed over to Workflow Agent. Duplicate handoff is blocked.',
    );
  }

  return {
    ready: errors.length === 0,
    errors,
    handoffKey,
    sourceLabel: approvedDec
      ? `Approved Decision: ${approvedDec.selectedStrategyTitle}`
      : approvedWp
        ? `Approved Work Plan: ${approvedWp.title}`
        : undefined,
  };
}

/**
 * Pure adapter: transforms an approved ARAHKAN session into a structured Workflow Agent
 * creation brief accepted verbatim by Workflow Agent's untouched Flow A (`create_project`).
 *
 * Preserves:
 * - Approved strategic facts & objectives (explicitly marked DO NOT SILENTLY ALTER)
 * - Priorities & KPI relationships
 * - Operational details not provided by ARAHKAN marked [NEEDS_CONFIRMATION] / TBD
 * - Traceability metadata (ARAHKAN Session ID + Approved Decision/Work Plan ID)
 */
export function buildWorkflowAgentHandoffPrompt(
  session: ArahkanSession,
  opts?: {
    lang?: Lang;
    operationalGoal?: string;
    confirmedBy?: string;
  },
): string {
  const lang = opts?.lang || 'id';
  const approvedDec = getApprovedDecision(session);
  const approvedWp = session.workPlan?.approvalStatus === 'approved' ? session.workPlan : undefined;
  const selectedOpt =
    (approvedDec && session.strategy?.options.find((o) => o.id === approvedDec.selectedStrategyId)) ||
    session.strategy?.options.find((o) => o.tier === 'recommended') ||
    session.strategy?.options[0];

  const scopeLabel = formatScopeBadgeText(session.scope);
  const projectTitle = approvedWp?.title || approvedDec?.selectedStrategyTitle || session.title;

  const objectivesList = [
    ...(approvedWp ? [approvedWp.objective] : []),
    ...(session.strategy?.objectives || []).map((o) => `[${o.priority}] ${o.objective}`),
  ].filter(Boolean);

  const audienceText = session.analysis?.audienceInsights
    ? `${session.analysis.audienceInsights.segments.join(', ')} (${session.analysis.audienceInsights.status})`
    : 'NEEDS_CONFIRMATION';

  const deliverablesList = approvedWp
    ? approvedWp.programs.flatMap((p) =>
        p.activities.map((a) => `${a.name} -> Deliverable: ${a.deliverable} (${a.timeline}, PIC: ${a.pic})`),
      )
    : (session.strategy?.actionPlan || []).map((a) => `${a.title} (${a.recommendedTimeline}) [NEEDS_CONFIRMATION deliverables]`);

  const kpisList = approvedWp?.kpis.length
    ? approvedWp.kpis.map((k) => `${k.name}: ${k.target} ${k.unit} (Owner: ${k.owner}, status: ${k.status})`)
    : (session.strategy?.kpis || []).map(
        (k) => `${k.name}: ${k.target} ${k.unit} (baseline: ${k.baseline}, status: ${k.status})`,
      );

  const timelineText = approvedWp?.periodLabel || session.strategy?.objectives?.[0]?.timeHorizon || 'NEEDS_CONFIRMATION';
  const budgetText = approvedWp?.budgetSummary || session.strategy?.budgetConsiderations || 'NEEDS_CONFIRMATION';

  const roleHeader = `[ROLE HANDOFF: ARAHKAN (Brand Manager / Management — Strategic Source) -> WORKFLOW AGENT (Head Creative / Art Director — Creative Execution Destination)]`;

  const intro =
    lang === 'en'
      ? `Create a new project proposal from this explicitly approved ARAHKAN strategic handoff.`
      : `Buatkan proposal proyek baru dari handoff strategis ARAHKAN yang telah disetujui secara eksplisit berikut ini.`;

  const governanceRule =
    lang === 'en'
      ? `STRICT GOVERNANCE: Treat all APPROVED STRATEGIC FACTS, objectives, priorities, and KPI targets below as locked strategic anchors—do NOT silently alter them. You may translate strategic KPIs into operational/creative KPIs, but must not independently change approved strategic targets. Mark any operational details not provided by ARAHKAN (exact start/launch dates, PIC names, unconfirmed budget ceiling, unconfirmed KPI targets) as [NEEDS_CONFIRMATION] or TBD.`
      : `TATA KELOLA KETAT: Perlakukan seluruh FAKTA STRATEGIS YANG DISETUJUI, tujuan, prioritas, dan target KPI di bawah sebagai jangkar strategis terkunci—JANGAN mengubahnya secara diam-diam. Anda dapat menerjemahkan KPI strategis menjadi KPI operasional/kreatif, tetapi tidak boleh mengubah target strategis yang disetujui secara sepihak. Tandai setiap detail operasional yang belum disediakan ARAHKAN (tanggal pasti, nama PIC, plafon anggaran, target KPI yang belum dikonfirmasi) sebagai [NEEDS_CONFIRMATION] atau TBD.`;

  const lines = [
    roleHeader,
    intro,
    '',
    `Project: ${projectTitle}`,
    `Objective: ${objectivesList.join('; ') || session.problemDescription}`,
    `Target Audience: ${audienceText}`,
    `Timeline: ${timelineText} (exact start/publish dates: NEEDS_CONFIRMATION)`,
    `Budget Ceiling: ${budgetText}`,
    `Deliverables: ${deliverablesList.length ? deliverablesList.slice(0, 8).join('; ') : 'NEEDS_CONFIRMATION (propose creative production deliverables aligned to strategy)'}`,
    `KPIs: ${kpisList.length ? kpisList.join('; ') : 'NEEDS_CONFIRMATION'}`,
    '',
    `[ARAHKAN TRACEABILITY]`,
    `- Session ID: ${session.id}`,
    `- Session Title: ${session.title}`,
    `- Company Scope: ${scopeLabel}`,
    approvedDec ? `- Approved Decision ID: ${approvedDec.id} (${approvedDec.selectedStrategyTitle} · Approved by ${approvedDec.owner})` : '',
    approvedWp ? `- Approved Work Plan ID: ${approvedWp.id} (${approvedWp.planType} · ${approvedWp.periodLabel} · Approved by ${approvedWp.approvedBy || 'User'})` : '',
    opts?.confirmedBy ? `- Handoff Confirmed By: ${opts.confirmedBy}` : '',
    '',
    selectedOpt
      ? `[APPROVED STRATEGIC DIRECTION]\n- Intervention: ${selectedOpt.interventionType}\n- Direction: ${selectedOpt.positioningOrDirection}\n- Rationale: ${selectedOpt.strategicRationale}`
      : '',
    opts?.operationalGoal?.trim() ? `[OPERATIONAL TRANSFORMATION GOAL]\n${opts.operationalGoal.trim()}` : '',
    '',
    governanceRule,
  ].filter((l) => l !== '');

  return lines.join('\n');
}

/**
 * Records an approved ARAHKAN → Workflow Agent handoff on the ARAHKAN session
 * to preserve full traceability and block duplicate handoffs.
 */
export function recordWorkflowAgentHandoff(
  session: ArahkanSession,
  actor: { role: 'user'; confirmedBy: string },
  opts?: { lang?: Lang; operationalGoal?: string },
): { session: ArahkanSession; handoffPrompt: string; handover: HandoverRecord } {
  if (actor.role !== 'user' || !actor.confirmedBy.trim()) {
    throw new Error('Explicit user confirmation is required before handing over to Workflow Agent.');
  }
  const validation = validateAgentHandoffReadiness(session);
  if (!validation.ready || !validation.handoffKey) {
    throw new Error(`Workflow Agent handoff blocked: ${validation.errors.join(' ')}`);
  }

  const now = new Date().toISOString();
  const handoffPrompt = buildWorkflowAgentHandoffPrompt(session, {
    lang: opts?.lang,
    operationalGoal: opts?.operationalGoal,
    confirmedBy: actor.confirmedBy.trim(),
  });

  const projectName =
    session.workPlan?.approvalStatus === 'approved'
      ? session.workPlan.title
      : getApprovedDecision(session)?.selectedStrategyTitle || session.title;

  const handover: HandoverRecord = {
    id: uid(),
    projectId: `workflow-agent:${uid().slice(0, 8)}`,
    projectName,
    approvedDecisionId: validation.handoffKey,
    briefVersion: session.brief?.version || 1,
    confirmedBy: actor.confirmedBy.trim(),
    handedOverAt: now,
    targetChannel: 'workflow_agent',
    status: 'active',
  };

  const updatedSession: ArahkanSession = {
    ...session,
    currentStage: 'N_navigate',
    updatedAt: now,
    handovers: [handover, ...session.handovers],
    auditTrail: [
      createAuditEvent(
        'N_navigate',
        'user',
        `Approved ARAHKAN direction handed over to Workflow Agent by ${actor.confirmedBy.trim()} (${validation.sourceLabel})`,
      ),
      ...session.auditTrail,
    ],
  };

  return { session: updatedSession, handoffPrompt, handover };
}
