/**
 * ARAHKAN — Management Deliverables Service
 *
 * Generates all 6 executive management deliverables strictly from the single
 * ARAHKAN session source of truth — reusing existing ARAHKAN builders and
 * Workflow's existing Presentation Generator (`generateOrRevisePresentation`).
 *
 * Deliverables:
 * 1. Strategic Assessment / Analysis Report
 * 2. Strategic Recommendation Report
 * 3. Business Strategy Proposal
 * 4. Department / Project Work Plan
 * 5. Executive Summary
 * 6. Management Presentation (.pptx via existing Presentation Generator)
 */
import type { AiSettings, KnowledgeChunk, KnowledgeDoc, Lang } from '../../types';
import type { CompanyKnowledgeState } from '../companyKnowledge';
import {
  generateOrRevisePresentation,
  type PresentationLlmCaller,
} from '../presentation';
import { build17SectionStrategicAssessment, formatScopeBadgeText } from './assessmentService';
import { generateStrategicBrief } from './briefService';
import { getApprovedDecision } from './decisionService';
import { createAuditEvent, uid } from './storage';
import type {
  ArahkanDeliverableRecord,
  ArahkanDeliverableType,
  ArahkanSession,
  StrategicBriefSection,
} from './types';

export const DELIVERABLE_TYPE_LABELS: Record<ArahkanDeliverableType, { en: string; id: string }> = {
  strategic_assessment: { en: 'Strategic Assessment / Analysis Report', id: 'Laporan Penilaian & Analisis Strategis' },
  strategic_recommendation: { en: 'Strategic Recommendation Report', id: 'Laporan Rekomendasi Strategis' },
  business_strategy_proposal: { en: 'Business Strategy Proposal', id: 'Proposal Strategi Bisnis' },
  work_plan: { en: 'Department / Project Work Plan', id: 'Work Plan Departemen / Proyek' },
  executive_summary: { en: 'Executive Summary', id: 'Ringkasan Eksekutif' },
  management_presentation: { en: 'Management Presentation (.pptx)', id: 'Presentasi Manajemen (.pptx)' },
};

function collectGovernanceLists(session: ArahkanSession): {
  assumptions: string[];
  missingInformation: string[];
} {
  const assumptions = Array.from(
    new Set([
      ...session.facts
        .filter((f) => f.kind === 'assumption' || f.status === 'assumption')
        .map((f) => `${f.label}: ${f.detail}`),
      ...(session.workPlan?.assumptions || []),
    ]),
  );
  const missingInformation = Array.from(
    new Set([
      ...session.facts
        .filter((f) => f.kind === 'missing_info' || f.status === 'needs_confirmation')
        .map((f) => `${f.label}: ${f.detail}`),
      ...(session.workPlan?.missingInformation || []),
      ...session.guidedQuestions.filter((q) => !q.answered).map((q) => q.question),
    ]),
  );
  return { assumptions, missingInformation };
}

function buildDeliverableSections(
  session: ArahkanSession,
  type: Exclude<ArahkanDeliverableType, 'management_presentation'>,
): StrategicBriefSection[] {
  const approved = getApprovedDecision(session);
  const selectedOpt =
    (approved && session.strategy?.options.find((o) => o.id === approved.selectedStrategyId)) ||
    session.strategy?.options.find((o) => o.tier === 'recommended') ||
    session.strategy?.options[0];
  const gate = session.campaignNecessityGate || session.analysis?.campaignNecessityGate;
  const { assumptions, missingInformation } = collectGovernanceLists(session);

  if (type === 'strategic_assessment') {
    return build17SectionStrategicAssessment(session);
  }

  if (type === 'business_strategy_proposal') {
    const withBrief = generateStrategicBrief(session);
    return withBrief.brief?.sections || [];
  }

  if (type === 'work_plan') {
    const wp = session.workPlan;
    if (!wp) {
      return [
        {
          number: 1,
          key: 'work_plan_missing',
          title: 'Work Plan Status',
          status: 'needs_confirmation',
          content: 'NEEDS_CONFIRMATION: Generate a Department or Project Work Plan in Tab 4 (Work Plan) first.',
        },
      ];
    }
    return [
      {
        number: 1,
        key: 'wp_overview',
        title: `${wp.planType === 'department' ? 'Department' : 'Project'} Work Plan Overview (${wp.periodLabel})`,
        status: wp.approvalStatus === 'approved' ? 'confirmed' : 'proposed',
        content: [
          `Title: ${wp.title}`,
          wp.departmentName ? `Department: ${wp.departmentName}` : '',
          `Planning Horizon: ${wp.periodLabel}`,
          `Approval Status: ${wp.approvalStatus.toUpperCase()}${wp.approvedBy ? ` (Approved by ${wp.approvedBy})` : ''}`,
          `Objective: ${wp.objective}`,
          wp.strategicPriorities.length ? `Strategic Priorities:\n- ${wp.strategicPriorities.join('\n- ')}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      {
        number: 2,
        key: 'wp_programs',
        title: 'Programs, Activities, Deliverables & Timelines',
        status: 'proposed',
        content: wp.programs
          .map(
            (p) =>
              `### [${p.priority}] ${p.title}\nObjective: ${p.objective}\n${p.activities
                .map(
                  (a) =>
                    `- ${a.name} (${a.timeline} | PIC: ${a.pic} | Deliverable: ${a.deliverable} | Budget: ${a.budgetNote} | Resources: ${a.resources}) [${a.status}]`,
                )
                .join('\n')}`,
          )
          .join('\n\n'),
      },
      {
        number: 3,
        key: 'wp_milestones_kpis',
        title: 'Milestones, KPIs & Budget / Resource Guidance',
        status: 'needs_confirmation',
        content: [
          wp.milestones.length
            ? `Milestones:\n${wp.milestones.map((m) => `- ${m.name} (${m.targetTiming}) [${m.status}]`).join('\n')}`
            : '',
          wp.kpis.length
            ? `KPIs:\n${wp.kpis.map((k) => `- ${k.name}: ${k.target} ${k.unit} (Owner: ${k.owner}) [${k.status}]`).join('\n')}`
            : '',
          `Budget Summary: ${wp.budgetSummary}`,
          `Resource Summary: ${wp.resourceSummary}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      {
        number: 4,
        key: 'wp_risks_governance',
        title: 'Risks, Assumptions & Missing Information',
        status: 'assumption',
        content: [
          wp.risks.length
            ? `Risks & Mitigations:\n${wp.risks.map((r) => `- ${r.risk} → ${r.mitigation}`).join('\n')}`
            : '',
          assumptions.length ? `Assumptions:\n- ${assumptions.join('\n- ')}` : '',
          missingInformation.length ? `Missing Information:\n- ${missingInformation.join('\n- ')}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ];
  }

  if (type === 'strategic_recommendation') {
    return [
      {
        number: 1,
        key: 'rec_gate',
        title: 'Strategic Situation & Campaign Necessity Verdict',
        status: gate?.assessmentStatus === 'approved' ? 'confirmed' : 'proposed',
        content: [
          `Scope: ${formatScopeBadgeText(session.scope)}`,
          `Problem Statement: ${session.analysis?.problemStatement || session.problemDescription}`,
          gate
            ? `Campaign Necessity Gate: ${gate.campaignNecessity.toUpperCase()} (${gate.assessmentStatus}) — ${gate.decisionRationale}`
            : 'Campaign Necessity Gate: Not yet assessed.',
        ].join('\n\n'),
      },
      {
        number: 2,
        key: 'rec_direction',
        title: 'Recommended Strategic Direction & Alternatives',
        status: approved ? 'confirmed' : 'proposed',
        content: session.strategy?.options.length
          ? session.strategy.options
              .map(
                (o) =>
                  `- [${o.tier.toUpperCase()} · ${o.status}] ${o.title} (${o.interventionType})\n  Direction: ${o.positioningOrDirection}\n  Rationale: ${o.strategicRationale}\n  Expected Outcome: ${o.expectedOutcome}\n  Risks/Limitations: ${[...o.limitations, ...o.risks].join('; ')}`,
              )
              .join('\n\n')
          : 'NEEDS_CONFIRMATION: Run Strategy & KPI development first.',
      },
      {
        number: 3,
        key: 'rec_kpis',
        title: 'Success Metrics & Governance Boundaries',
        status: 'needs_confirmation',
        content: [
          session.strategy?.kpis.length
            ? session.strategy.kpis
                .map((k) => `- [${k.group} · ${k.status}] ${k.name}: Target=${k.target} ${k.unit} (Baseline: ${k.baseline})`)
                .join('\n')
            : 'NEEDS_CONFIRMATION: KPIs not yet defined.',
          assumptions.length ? `\nAssumptions:\n- ${assumptions.join('\n- ')}` : '',
          missingInformation.length ? `\nMissing Information:\n- ${missingInformation.join('\n- ')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];
  }

  // executive_summary
  const confirmedFacts = session.facts.filter((f) => f.status === 'confirmed');
  return [
    {
      number: 1,
      key: 'exec_headline',
      title: 'Executive Headline & Decision Status',
      status: approved ? 'confirmed' : 'proposed',
      content: [
        `Session: ${session.title} (${session.problemCategory} · Scope: ${formatScopeBadgeText(session.scope)})`,
        approved
          ? `Approved Strategic Decision: ${approved.selectedStrategyTitle} (${approved.selectedInterventionType}) — Approved by ${approved.owner} on ${approved.decisionDate || 'recorded date'}.`
          : `Recommended Direction (Pending Approval): ${selectedOpt?.title || 'Pending strategy stage'}.`,
        gate ? `Campaign Necessity: ${gate.campaignNecessity.toUpperCase()} — ${gate.decisionRationale}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      number: 2,
      key: 'exec_facts_findings',
      title: 'Key Verified Facts & Strategic Findings',
      status: confirmedFacts.length > 0 ? 'confirmed' : 'proposed',
      content: [
        confirmedFacts.length
          ? `Verified Facts:\n${confirmedFacts.slice(0, 6).map((f) => `- ${f.label}: ${f.detail} (${f.source})`).join('\n')}`
          : 'No verified Company Knowledge facts recorded yet.',
        session.analysis?.situationSummary ? `\nSituation Summary [Proposed]:\n${session.analysis.situationSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      number: 3,
      key: 'exec_next_steps',
      title: 'Priorities, Assumptions & Missing Information',
      status: 'needs_confirmation',
      content: [
        session.workPlan
          ? `Work Plan (${session.workPlan.planType} · ${session.workPlan.periodLabel} · ${session.workPlan.approvalStatus.toUpperCase()}): ${session.workPlan.title}`
          : '',
        assumptions.length ? `Assumptions:\n- ${assumptions.slice(0, 6).join('\n- ')}` : '',
        missingInformation.length ? `Missing Information:\n- ${missingInformation.slice(0, 6).join('\n- ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

/**
 * Deterministically compiles any of the 5 structured document deliverables from the
 * single ARAHKAN session source of truth and stores it as an editable draft on `session.deliverables`.
 */
export function generateArahkanDocumentDeliverable(
  session: ArahkanSession,
  type: Exclude<ArahkanDeliverableType, 'management_presentation'>,
): { session: ArahkanSession; deliverable: ArahkanDeliverableRecord } {
  const now = new Date().toISOString();
  const approved = getApprovedDecision(session);
  const existing = (session.deliverables || []).find((d) => d.type === type);
  const sections = buildDeliverableSections(session, type);
  const { assumptions, missingInformation } = collectGovernanceLists(session);

  const deliverable: ArahkanDeliverableRecord = {
    id: existing?.id || uid(),
    type,
    title: `${session.title} — ${DELIVERABLE_TYPE_LABELS[type].en}`,
    version: (existing?.version || 0) + 1,
    status: 'draft',
    sourceSessionId: session.id,
    sourceApprovedDecisionId: approved?.id,
    sourceWorkPlanId: session.workPlan?.id,
    sections,
    assumptions,
    missingInformation,
    generatedAt: existing?.generatedAt || now,
    updatedAt: now,
  };

  const prevList = session.deliverables || [];
  const nextList = existing
    ? prevList.map((d) => (d.id === deliverable.id ? deliverable : d))
    : [deliverable, ...prevList];

  const updatedSession: ArahkanSession = {
    ...session,
    deliverables: nextList,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(
        session.currentStage,
        'agent',
        `Generated Management Deliverable v${deliverable.version}: ${DELIVERABLE_TYPE_LABELS[type].en}`,
      ),
      ...session.auditTrail,
    ],
  };

  return { session: updatedSession, deliverable };
}

/**
 * Generates a Management Presentation (.pptx) directly from the ARAHKAN session
 * by reusing Workflow's existing Presentation Generator (`generateOrRevisePresentation`) —
 * zero duplicate presentation engine, strict company isolation preserved.
 */
export async function generateArahkanManagementPresentation(params: {
  session: ArahkanSession;
  aiSettings: AiSettings;
  lang: Lang;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  companyKnowledge?: CompanyKnowledgeState;
  llmCall?: PresentationLlmCaller;
  skipPersist?: boolean;
}): Promise<{ ok: boolean; session: ArahkanSession; deliverable?: ArahkanDeliverableRecord; error?: string }> {
  const { session, lang } = params;
  const { deliverable: execDraft } = generateArahkanDocumentDeliverable(session, 'business_strategy_proposal');
  const compiledText = formatDeliverableMarkdown(execDraft);

  const presRes = await generateOrRevisePresentation({
    instruction:
      lang === 'en'
        ? `Create an executive management presentation for "${session.title}" strictly grounded in the provided ARAHKAN strategic assessment, recommendations, KPIs, and work plan. Preserve all [Proposed], [Assumption], and [NEEDS_CONFIRMATION] governance labels without fabricating facts.`
        : `Buat presentasi manajemen eksekutif untuk "${session.title}" yang sepenuhnya bersumber dari hasil analisis strategis, rekomendasi, KPI, dan work plan ARAHKAN terlampir. Pertahankan seluruh penanda [Proposed], [Assumption], dan [NEEDS_CONFIRMATION] tanpa mengarang fakta.`,
    companyId: session.companyId,
    companyKnowledge: params.companyKnowledge,
    professionalDocs: params.professionalDocs,
    professionalChunks: params.professionalChunks,
    aiSettings: params.aiSettings,
    appLang: lang,
    extraUploadedTexts: [
      {
        name: `ARAHKAN_Source_${session.title.replace(/[^a-z0-9]+/gi, '_')}.md`,
        text: compiledText.slice(0, 9000),
      },
    ],
    llmCall: params.llmCall,
    skipPersist: params.skipPersist,
  });

  if (!presRes.ok || !presRes.record) {
    return { ok: false, session, error: presRes.error || 'Management presentation generation failed' };
  }

  const now = new Date().toISOString();
  const approved = getApprovedDecision(session);
  const existing = (session.deliverables || []).find((d) => d.type === 'management_presentation');
  const { assumptions, missingInformation } = collectGovernanceLists(session);

  const deliverable: ArahkanDeliverableRecord = {
    id: existing?.id || uid(),
    type: 'management_presentation',
    title: presRes.record.title || `${session.title} — Management Presentation`,
    version: (existing?.version || 0) + 1,
    status: 'draft',
    sourceSessionId: session.id,
    sourceApprovedDecisionId: approved?.id,
    sourceWorkPlanId: session.workPlan?.id,
    sections: presRes.record.plan.slides.map((s) => ({
      number: s.slideNumber,
      key: `slide_${s.slideNumber}`,
      title: `Slide ${s.slideNumber}: ${s.title}`,
      status: 'proposed',
      content: [s.keyMessage, ...(s.bullets || [])].filter(Boolean).join('\n'),
    })),
    assumptions,
    missingInformation: Array.from(new Set([...missingInformation, ...(presRes.record.missingInformation || [])])),
    presentation: {
      presentationId: presRes.record.id,
      fileName: presRes.record.fileName,
      slideCount: presRes.record.slideCount,
      revision: presRes.record.revision,
      outputFilePath: presRes.record.outputFilePath,
      pptxBase64: presRes.record.pptxBase64,
    },
    generatedAt: existing?.generatedAt || now,
    updatedAt: now,
  };

  const prevList = session.deliverables || [];
  const nextList = existing
    ? prevList.map((d) => (d.id === deliverable.id ? deliverable : d))
    : [deliverable, ...prevList];

  const updatedSession: ArahkanSession = {
    ...session,
    deliverables: nextList,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(
        session.currentStage,
        'agent',
        `Generated Management Presentation (.pptx) v${deliverable.version}: ${presRes.record.fileName} (${presRes.record.slideCount} slides)`,
      ),
      ...session.auditTrail,
    ],
  };

  return { ok: true, session: updatedSession, deliverable };
}

export function updateArahkanDeliverableSection(
  session: ArahkanSession,
  deliverableId: string,
  sectionKey: string,
  content: string,
): ArahkanSession {
  const now = new Date().toISOString();
  const nextList = (session.deliverables || []).map((d) =>
    d.id !== deliverableId
      ? d
      : {
          ...d,
          status: 'draft' as const,
          updatedAt: now,
          sections: d.sections.map((s) => (s.key === sectionKey ? { ...s, content } : s)),
        },
  );
  return {
    ...session,
    deliverables: nextList,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(session.currentStage, 'user', `Edited deliverable section "${sectionKey}"`),
      ...session.auditTrail,
    ],
  };
}

export function formatDeliverableMarkdown(deliverable: ArahkanDeliverableRecord): string {
  const header = [
    `# ${deliverable.title}`,
    `Version: v${deliverable.version} | Status: ${deliverable.status.toUpperCase()} | Source Session: ${deliverable.sourceSessionId}`,
    deliverable.sourceApprovedDecisionId ? `Approved Decision ID: ${deliverable.sourceApprovedDecisionId}` : '',
    '',
  ]
    .filter(Boolean)
    .join('\n');

  const body = deliverable.sections
    .map((s) => `## ${s.number}. ${s.title} [${s.status.toUpperCase()}]\n\n${s.content}`)
    .join('\n\n---\n\n');

  const gov = [
    deliverable.assumptions.length ? `## Recorded Assumptions\n- ${deliverable.assumptions.join('\n- ')}` : '',
    deliverable.missingInformation.length
      ? `## Missing Information / Needs Confirmation\n- ${deliverable.missingInformation.join('\n- ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return [header, body, gov].filter(Boolean).join('\n\n');
}
