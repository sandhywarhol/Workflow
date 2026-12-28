/**
 * ARAHKAN — Strategic Handover & Final Report Feedback Service
 *
 * Enforces all Handover Rules (PRD Section 10):
 * 1. Explicit user confirmation required (`actor.role === 'user'`).
 * 2. Requires an explicitly Approved Strategic Decision (never auto-creates projects).
 * 3. Preserves Proposed / Assumption / Needs Confirmation labels — never converts AI proposals into confirmed facts.
 * 4. Establishes two-way references (`project.arahkanRef` <-> `session.handovers[]`).
 * 5. Imports Workflow Final Report actuals as read-only feedback without modifying prior decisions.
 */
import { newProject } from '../../store';
import { budgetOf, kpiStatus } from '../../calc';
import type { Project } from '../../types';
import { generateStrategicBrief } from './briefService';
import { getApprovedDecision } from './decisionService';
import { createAuditEvent, uid } from './storage';
import type { ArahkanSession, FinalReportFeedbackRef, HandoverRecord } from './types';

export interface HandoverValidationResult {
  ready: boolean;
  errors: string[];
  approvedDecisionId?: string;
}

export function validateHandoverReadiness(session: ArahkanSession): HandoverValidationResult {
  const errors: string[] = [];
  const gate = session.campaignNecessityGate || session.analysis?.campaignNecessityGate;
  if (gate) {
    if (gate.campaignNecessity !== 'yes') {
      errors.push(
        `Campaign Necessity is ${gate.campaignNecessity.toUpperCase()} — executable campaign handoff is not permitted. Preserve this assessment and address non-marketing interventions or readiness prerequisites first.`,
      );
    }
    if (gate.assessmentStatus !== 'reviewed' && gate.assessmentStatus !== 'approved') {
      errors.push('Strategic assessment must be explicitly reviewed or approved by an authorized user before handoff.');
    }
  }
  const approved = getApprovedDecision(session);
  if (!approved) {
    errors.push('An explicitly Approved strategic decision is required before handing over to Workflow.');
  } else if (session.handovers.some((h) => h.approvedDecisionId === approved.id && h.status === 'active')) {
    errors.push('This approved decision has already been handed over to Workflow Management. Duplicate project creation is blocked.');
  }
  if (session.status === 'archived') {
    errors.push('Cannot hand over an archived session. Reopen the session first.');
  }
  return {
    ready: errors.length === 0,
    errors,
    approvedDecisionId: approved?.id,
  };
}

export function executeStrategicHandover(
  session: ArahkanSession,
  actor: { role: 'user'; confirmedBy: string },
  opts?: { projectName?: string; department?: string; owner?: string },
): { session: ArahkanSession; project: Project; handover: HandoverRecord } {
  if (actor.role !== 'user' || !actor.confirmedBy.trim()) {
    throw new Error('Governance violation: explicit user confirmation is required for Strategic Handover.');
  }
  const validation = validateHandoverReadiness(session);
  if (!validation.ready) {
    throw new Error(`Handover blocked: ${validation.errors.join(' ')}`);
  }

  // Ensure a current Strategic Brief exists
  const withBrief = session.brief ? session : generateStrategicBrief(session);
  const approved = getApprovedDecision(withBrief)!;
  const selectedOpt = withBrief.strategy?.options.find((o) => o.id === approved.selectedStrategyId);
  const now = new Date().toISOString();

  const gate = withBrief.campaignNecessityGate || withBrief.analysis?.campaignNecessityGate;
  const scopeLabel = withBrief.scope?.selectedBrandNames?.length
    ? withBrief.scope.selectedBrandNames.join(', ')
    : 'Entire Company Portfolio';

  const projectName = opts?.projectName?.trim() || `${withBrief.title} — Execution`;
  const project = newProject({
    companyId: withBrief.companyId,
    arahkanRef: {
      sessionId: withBrief.id,
      sessionTitle: withBrief.title,
      approvedDecisionId: approved.id,
      briefVersion: withBrief.brief?.version,
      handedOverAt: now,
    },
    origin: 'assigned',
    name: projectName,
    department: opts?.department?.trim() || 'Marketing & Strategy',
    owner: opts?.owner?.trim() || approved.owner || 'TBD',
    description: `[ARAHKAN Approved Direction · Scope: ${scopeLabel} · ${approved.selectedInterventionType}] ${approved.selectedStrategyTitle} — ${withBrief.analysis?.problemStatement || withBrief.problemDescription}`,
    priority: 'High',
    assignedBy: actor.confirmedBy.trim(),
    referenceBrief: withBrief.brief
      ? withBrief.brief.sections.map((s) => `${s.number}. ${s.title} [${s.status.toUpperCase()}]\n${s.content}`).join('\n\n')
      : withBrief.problemDescription,
    opportunity: [
      withBrief.analysis?.situationSummary || withBrief.problemDescription,
      gate?.readinessPrerequisites?.length ? `Readiness Prerequisites: ${gate.readinessPrerequisites.join('; ')}` : '',
      gate?.supportingEvidence?.length ? `Supporting Evidence: ${gate.supportingEvidence.join('; ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  // Populate Assessment & Proposal draft cleanly while preserving governance labels (NEVER approvedBudget or actuals!)
  project.assessment = {
    ...project.assessment,
    background: withBrief.analysis?.situationSummary || withBrief.problemDescription,
    problem: withBrief.analysis?.problemStatement || withBrief.problemDescription,
    objective: (withBrief.strategy?.objectives || []).map((o) => `[${o.status}] ${o.objective}`).join('\n') || withBrief.problemDescription,
    audience: withBrief.analysis?.audienceInsights
      ? `[${withBrief.analysis.audienceInsights.status}] ${withBrief.analysis.audienceInsights.segments.join(', ')} — ${withBrief.analysis.audienceInsights.needsAndPainPoints.join('; ')}`
      : 'NEEDS_CONFIRMATION',
    outcome: selectedOpt?.expectedOutcome ? `[Proposed] ${selectedOpt.expectedOutcome}` : '',
    includedScope: selectedOpt
      ? `[Approved Direction] ${selectedOpt.title} (${selectedOpt.interventionType})\nKey Messages [Proposed]: ${selectedOpt.keyMessages.join('; ')}\nChannels [Proposed]: ${selectedOpt.channelStrategy.join(', ')}`
      : '',
    excludedScope: 'NEEDS_CONFIRMATION (confirm operational boundaries during Workflow Planning)',
    kpis: (withBrief.strategy?.kpis || []).map((k) => {
      const targetStr = String(k.target || '').trim();
      const numericTarget = Number(targetStr.replace(/[^0-9.-]/g, ''));
      const hasConfirmedNum =
        Number.isFinite(numericTarget) &&
        /\d/.test(targetStr) &&
        !/NEEDS_CONFIRMATION/i.test(targetStr) &&
        k.status !== 'needs_confirmation';
      const benchNote = k.proposedBenchmark ? ` · Proposed Benchmark (AI Proposal): ${k.proposedBenchmark}${k.unit ? ` ${k.unit}` : ''}` : '';
      return {
        id: uid(),
        name: k.name,
        target: hasConfirmedNum ? numericTarget : (undefined as unknown as number),
        unit: k.unit || '%',
        direction: 'higher' as const,
        kpiGroup: k.group === 'operational' ? ('operational' as const) : k.group === 'business' ? ('business' as const) : ('marketing' as const),
        authority: hasConfirmedNum ? ('ai_recommended' as const) : ('needs_confirmation' as const),
        method: `${k.measurementMethod || 'NEEDS_CONFIRMATION'}${benchNote}`,
        baseline: k.baseline || 'NEEDS_CONFIRMATION',
        measurementMethod: `${k.measurementMethod || 'NEEDS_CONFIRMATION'}${benchNote}`,
        dataSource: k.dataSource || 'NEEDS_CONFIRMATION',
      };
    }),
    completed: false,
  };

  project.proposal = {
    ...project.proposal,
    approach: selectedOpt
      ? `[Approved Strategic Direction] ${selectedOpt.positioningOrDirection}\n\n[Proposed Rationale] ${selectedOpt.strategicRationale}`
      : '',
    rationale: approved.rationale,
    activities:
      withBrief.workPlan?.approvalStatus === 'approved'
        ? withBrief.workPlan.programs.flatMap((prog) =>
            prog.activities.map((act) => ({
              id: uid(),
              name: `[${prog.title}] ${act.name}`,
              description: `[${act.status}] ${act.description} (Timeline: ${act.timeline} · Resources: ${act.resources} · Budget: ${act.budgetNote})`,
              deliverable: act.deliverable || 'NEEDS_CONFIRMATION',
              pic: act.pic || 'TBD',
              startDate: '',
              dueDate: '',
            })),
          )
        : (withBrief.strategy?.actionPlan || []).map((init) => ({
            id: uid(),
            name: init.title,
            description: `[Proposed Initiative · ${init.priority}] ${init.description} (Budget consideration: ${init.budgetConsideration})`,
            deliverable: 'NEEDS_CONFIRMATION',
            pic: 'TBD',
            startDate: '',
            dueDate: '',
          })),
    milestones:
      withBrief.workPlan?.approvalStatus === 'approved'
        ? withBrief.workPlan.milestones.map((m) => ({
            id: uid(),
            name: m.name,
            date: '',
            note: `[${m.status}] Target timing: ${m.targetTiming}`,
          }))
        : project.proposal.milestones,
    completed: false,
  };

  // Preserve traceable knowledge references from ARAHKAN
  if (withBrief.sourceReferences.length > 0) {
    project.knowledgeRefs = withBrief.sourceReferences
      .filter((r) => r.sourceDomain === 'professional')
      .map((r) => ({
        docId: r.documentId,
        docTitle: r.title,
        sourceFile: r.sourceId || r.documentId,
        chunkId: r.chunkId,
        headingPath: r.title,
        category: 'ARAHKAN_HANDOVER',
        score: r.retrievalScore,
      }));
  }

  if (session.sourceReferences.length > 0) {
    project.knowledgeRefs = session.sourceReferences
      .filter((r) => r.sourceDomain === 'professional')
      .map((r) => ({
        docId: r.documentId,
        docTitle: r.title,
        sourceFile: r.sourceId || r.documentId,
        chunkId: r.chunkId,
        headingPath: r.title,
        category: 'ARAHKAN_WORKPLAN_HANDOVER',
        score: r.retrievalScore,
      }));
  }

  project.history.unshift({
    id: uid(),
    ts: now,
    text: {
      en: `Project created via ARAHKAN Strategic Handover from "${withBrief.title}" (Decision: ${approved.title})`,
      id: `Proyek dibuat melalui Strategic Handover ARAHKAN dari "${withBrief.title}" (Keputusan: ${approved.title})`,
    },
  });

  const handover: HandoverRecord = {
    id: uid(),
    projectId: project.id,
    projectName: project.name,
    approvedDecisionId: approved.id,
    briefVersion: withBrief.brief?.version || 1,
    confirmedBy: actor.confirmedBy.trim(),
    handedOverAt: now,
    status: 'active',
  };

  const updatedSession: ArahkanSession = {
    ...withBrief,
    currentStage: 'N_navigate',
    updatedAt: now,
    handovers: [handover, ...withBrief.handovers],
    auditTrail: [
      createAuditEvent('N_navigate', 'user', `Strategic Handover confirmed by ${actor.confirmedBy.trim()} -> Workflow Project "${project.name}" (${project.id})`),
      ...withBrief.auditTrail,
    ],
  };

  return { session: updatedSession, project, handover };
}

/**
 * Feedback Loop (PRD Section 10.3):
 * Imports actual Workflow Final Report results as read-only evaluation reference for ARAHKAN.
 * NEVER fabricates actuals and NEVER modifies prior ARAHKAN decisions.
 */
export function importFinalReportFeedback(session: ArahkanSession, project: Project): ArahkanSession {
  const b = budgetOf(project);
  const now = new Date().toISOString();
  const feedback: FinalReportFeedbackRef = {
    projectId: project.id,
    projectName: project.name,
    projectStatus: project.status,
    closureDate: project.closure?.date,
    approvedBudget: project.approvedBudget,
    actualExpenditure: b.actual,
    kpiSummary: (project.kpiTargets || []).map((k) => {
      const actual = project.kpiResults[k.id]?.actual;
      return {
        name: k.name,
        target: k.target,
        actual,
        unit: k.unit,
        status: kpiStatus(k, actual),
      };
    }),
    lessonsLearned: project.evaluation?.lessons || '',
    importedAt: now,
  };

  const nextFeedbacks = [
    feedback,
    ...session.feedbackRefs.filter((f) => f.projectId !== project.id),
  ];
  const nextHandovers = session.handovers.map((h) =>
    h.projectId === project.id ? { ...h, status: 'feedback_received' as const } : h,
  );

  return {
    ...session,
    updatedAt: now,
    handovers: nextHandovers,
    feedbackRefs: nextFeedbacks,
    auditTrail: [
      createAuditEvent('N_navigate', 'user', `Imported Workflow Final Report feedback from "${project.name}" (status: ${project.status})`),
      ...session.auditTrail,
    ],
  };
}

/**
 * Validates whether an approved ARAHKAN Department or Project Work Plan is ready
 * for explicit operational handoff into Workflow Planning / Projects.
 */
export function validateWorkPlanHandoverReadiness(session: ArahkanSession): HandoverValidationResult {
  const errors: string[] = [];
  if (session.status === 'archived') {
    errors.push('Cannot hand over an archived session. Reopen the session first.');
  }
  const wp = session.workPlan;
  if (!wp) {
    errors.push('Generate a Department or Project Work Plan draft first.');
  } else if (wp.approvalStatus !== 'approved') {
    errors.push('Explicit user approval of the Work Plan is required before operational handoff.');
  } else if (session.handovers.some((h) => h.approvedDecisionId === `wp:${wp.id}` && h.status === 'active')) {
    errors.push('This approved Work Plan has already been handed over to Workflow Planning/Projects.');
  }
  return {
    ready: errors.length === 0,
    errors,
    approvedDecisionId: wp ? `wp:${wp.id}` : undefined,
  };
}

/**
 * Transfers an explicitly Approved ARAHKAN Department or Project Work Plan
 * into an executable Workflow Project draft inside Planning / Projects.
 */
export function executeWorkPlanHandover(
  session: ArahkanSession,
  actor: { role: 'user'; confirmedBy: string },
  opts?: { projectName?: string; department?: string; owner?: string },
): { session: ArahkanSession; project: Project; handover: HandoverRecord } {
  if (actor.role !== 'user' || !actor.confirmedBy.trim()) {
    throw new Error('Governance violation: explicit user confirmation is required for Work Plan handoff.');
  }
  const validation = validateWorkPlanHandoverReadiness(session);
  if (!validation.ready) {
    throw new Error(`Work Plan handover blocked: ${validation.errors.join(' ')}`);
  }

  const wp = session.workPlan!;
  const now = new Date().toISOString();
  const scopeLabel = session.scope?.selectedBrandNames?.length
    ? session.scope.selectedBrandNames.join(', ')
    : 'Entire Company Portfolio';

  const projectName = opts?.projectName?.trim() || wp.title;
  const project = newProject({
    companyId: session.companyId,
    arahkanRef: {
      sessionId: session.id,
      sessionTitle: session.title,
      approvedDecisionId: `wp:${wp.id}`,
      briefVersion: session.brief?.version || 1,
      handedOverAt: now,
    },
    origin: 'assigned',
    name: projectName,
    department: opts?.department?.trim() || wp.departmentName || 'Creative & Marketing',
    owner: opts?.owner?.trim() || 'TBD',
    description: `[ARAHKAN Approved ${wp.planType === 'department' ? 'Department' : 'Project'} Work Plan · Horizon: ${wp.periodLabel} · Scope: ${scopeLabel}] ${wp.objective}`,
    priority: 'High',
    assignedBy: actor.confirmedBy.trim(),
    referenceBrief: [
      `Work Plan: ${wp.title} (${wp.planType.toUpperCase()} · ${wp.periodLabel})`,
      `Objective: ${wp.objective}`,
      wp.strategicPriorities.length ? `Strategic Priorities:\n- ${wp.strategicPriorities.join('\n- ')}` : '',
      wp.risks.length ? `Risks & Mitigations:\n- ${wp.risks.map((r) => `${r.risk} (Mitigation: ${r.mitigation})`).join('\n- ')}` : '',
      wp.assumptions.length ? `Assumptions:\n- ${wp.assumptions.join('\n- ')}` : '',
      wp.missingInformation.length ? `Missing Information:\n- ${wp.missingInformation.join('\n- ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    opportunity: session.analysis?.situationSummary || session.problemDescription,
  });

  project.assessment = {
    ...project.assessment,
    background: session.analysis?.situationSummary || session.problemDescription,
    problem: session.analysis?.problemStatement || session.problemDescription,
    objective: wp.objective,
    audience: session.analysis?.audienceInsights
      ? `[${session.analysis.audienceInsights.status}] ${session.analysis.audienceInsights.segments.join(', ')}`
      : 'NEEDS_CONFIRMATION',
    outcome: wp.strategicPriorities.join('; '),
    includedScope: wp.programs.map((p) => `[${p.priority}] ${p.title}: ${p.objective}`).join('\n'),
    excludedScope: 'NEEDS_CONFIRMATION (confirm exclusions during Planning)',
    kpis: wp.kpis.map((k) => {
      const targetStr = String(k.target || '').trim();
      const numericTarget = Number(targetStr.replace(/[^0-9.-]/g, ''));
      const hasNum =
        Number.isFinite(numericTarget) &&
        /\d/.test(targetStr) &&
        !/NEEDS_CONFIRMATION|\bTBD\b/i.test(targetStr) &&
        k.status !== 'needs_confirmation';
      return {
        id: uid(),
        name: k.name,
        target: hasNum ? numericTarget : (undefined as unknown as number),
        unit: k.unit || '%',
        direction: 'higher' as const,
        kpiGroup: wp.planType === 'department' ? ('operational' as const) : ('marketing' as const),
        authority: hasNum ? ('ai_recommended' as const) : ('needs_confirmation' as const),
        method: `Owner: ${k.owner || 'TBD'}`,
        baseline: 'NEEDS_CONFIRMATION',
        measurementMethod: `Owner: ${k.owner || 'TBD'}`,
        dataSource: 'NEEDS_CONFIRMATION',
      };
    }),
    completed: false,
  };

  project.proposal = {
    ...project.proposal,
    approach: `[Approved ARAHKAN ${wp.planType === 'department' ? 'Department' : 'Project'} Work Plan · ${wp.periodLabel}]\n\nPriorities:\n${wp.strategicPriorities.map((p) => `- ${p}`).join('\n')}\n\nBudget Guidance: ${wp.budgetSummary}\nResource Guidance: ${wp.resourceSummary}`,
    rationale: session.analysis?.interventionRationale || wp.objective,
    activities: wp.programs.flatMap((prog) =>
      prog.activities.map((act) => ({
        id: uid(),
        name: `[${prog.title}] ${act.name}`,
        description: `[${act.status}] ${act.description} (Timeline: ${act.timeline} · Resources: ${act.resources} · Budget: ${act.budgetNote})`,
        deliverable: act.deliverable || 'NEEDS_CONFIRMATION',
        pic: act.pic || 'TBD',
        startDate: '',
        dueDate: '',
      })),
    ),
    milestones: wp.milestones.map((m) => ({
      id: uid(),
      name: m.name,
      date: '',
      note: `[${m.status}] Target timing: ${m.targetTiming}`,
    })),
    completed: false,
  };

  if (session.sourceReferences.length > 0) {
    project.knowledgeRefs = session.sourceReferences
      .filter((r) => r.sourceDomain === 'professional')
      .map((r) => ({
        docId: r.documentId,
        docTitle: r.title,
        sourceFile: r.sourceId || r.documentId,
        chunkId: r.chunkId,
        headingPath: r.title,
        category: 'ARAHKAN_WORKPLAN_HANDOVER',
        score: r.retrievalScore,
      }));
  }

  project.history.unshift({
    id: uid(),
    ts: now,
    text: {
      en: `Draft created via ARAHKAN Work Plan Handoff ("${wp.title}", ${wp.periodLabel})`,
      id: `Draft dibuat melalui Handoff Work Plan ARAHKAN ("${wp.title}", ${wp.periodLabel})`,
    },
  });

  const handover: HandoverRecord = {
    id: uid(),
    projectId: project.id,
    projectName: project.name,
    approvedDecisionId: `wp:${wp.id}`,
    briefVersion: session.brief?.version || 1,
    confirmedBy: actor.confirmedBy.trim(),
    handedOverAt: now,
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
        `Approved Work Plan "${wp.title}" handed over by ${actor.confirmedBy.trim()} -> Workflow Project "${project.name}" (${project.id})`,
      ),
      ...session.auditTrail,
    ],
  };

  return { session: updatedSession, project, handover };
}
