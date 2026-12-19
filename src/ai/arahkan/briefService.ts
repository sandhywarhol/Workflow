/**
 * ARAHKAN — 16-Section Strategic Brief Generator & Editor Service
 *
 * Deterministically compiles session facts, Situation Analysis, Strategic Development,
 * and Decision state into the 16-section Strategic Brief specified in the PRD.
 * Preserves explicit information status (confirmed, proposed, assumption, needs_confirmation)
 * on every section — generating a brief NEVER approves a decision.
 */
import { getApprovedDecision } from './decisionService';
import { createAuditEvent, uid } from './storage';
import type { ArahkanSession, StrategicBrief, StrategicBriefSection } from './types';

export function generateStrategicBrief(session: ArahkanSession): ArahkanSession {
  const now = new Date().toISOString();
  const approved = getApprovedDecision(session);
  const selectedOpt =
    (approved && session.strategy?.options.find((o) => o.id === approved.selectedStrategyId)) ||
    session.strategy?.options.find((o) => o.tier === 'recommended') ||
    session.strategy?.options[0];

  const confirmedFacts = session.facts.filter((f) => f.status === 'confirmed');
  const assumptions = session.facts.filter((f) => f.kind === 'assumption' || f.status === 'assumption');
  const missingInfo = session.facts.filter((f) => f.kind === 'missing_info' || f.status === 'needs_confirmation');
  const openQuestions = session.guidedQuestions.filter((q) => !q.answered);

  const sections: StrategicBriefSection[] = [
    {
      number: 1,
      key: 'executive_summary',
      title: 'Executive Summary',
      // Governance (AQ-04): Decision approval does NOT promote AI-generated situationSummary into confirmed facts.
      // Section-level status remains 'proposed' whenever unconfirmed AI narrative is included alongside an approved direction.
      status: approved && !session.analysis?.situationSummary ? 'confirmed' : 'proposed',
      content: [
        `[CONFIRMED — Session] ${session.title} (${session.problemCategory}).`,
        approved
          ? `[CONFIRMED — Approved Strategic Direction] ${approved.selectedStrategyTitle} [${approved.selectedInterventionType}] (Approved by ${approved.owner} on ${approved.decisionDate}).`
          : `[PROPOSED — Pending User Decision] ${selectedOpt?.title || 'Pending strategy development'} (NOT YET APPROVED — pending explicit user decision).`,
        session.analysis?.situationSummary
          ? `[PROPOSED — AI Situation Summary (Not Confirmed Fact)] ${session.analysis.situationSummary}`
          : `[CONFIRMED — Initial Problem Description] ${session.problemDescription}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      number: 2,
      key: 'background_context',
      title: 'Background and Context',
      status: confirmedFacts.length > 0 ? 'confirmed' : 'needs_confirmation',
      content:
        confirmedFacts.length > 0
          ? confirmedFacts.map((f) => `- [${f.status.toUpperCase()}] ${f.label}: ${f.detail} (Source: ${f.source})`).join('\n')
          : session.problemDescription || 'NEEDS_CONFIRMATION: No confirmed background facts recorded.',
    },
    {
      number: 3,
      key: 'problem_statement',
      title: 'Problem Statement',
      status: session.analysis ? 'proposed' : 'confirmed',
      content: session.analysis?.problemStatement || session.problemDescription || 'NEEDS_CONFIRMATION',
    },
    {
      number: 4,
      key: 'situation_analysis',
      title: 'Situation Analysis',
      status: session.analysis ? 'proposed' : 'needs_confirmation',
      content: session.analysis
        ? [
            session.analysis.situationSummary,
            `Recommended Intervention: ${session.analysis.recommendedInterventionType} — ${session.analysis.interventionRationale}`,
            session.analysis.rootCauseHypotheses.length
              ? `Root Cause Hypotheses:\n${session.analysis.rootCauseHypotheses.map((r) => `- [${r.status}] ${r.hypothesis} (Evidence: ${r.evidence})`).join('\n')}`
              : '',
            session.analysis.selectedFrameworks.length
              ? `Frameworks Applied:\n${session.analysis.selectedFrameworks.map((fw) => `- ${fw.name}: ${fw.resultingInsight} (Why: ${fw.whyThisFramework}; Limitations: ${fw.limitations})`).join('\n')}`
              : '',
            `Limitations: ${session.analysis.limitationsNote}`,
          ]
            .filter(Boolean)
            .join('\n\n')
        : 'NEEDS_CONFIRMATION: Run Situation Analysis first.',
    },
    {
      number: 5,
      key: 'business_objectives',
      title: 'Business Objectives',
      status: session.strategy?.objectives.length ? 'proposed' : 'needs_confirmation',
      content: session.strategy?.objectives.length
        ? session.strategy.objectives
            .map((o) => `- [${o.group.toUpperCase()} | ${o.priority} | ${o.status}] ${o.objective} (Horizon: ${o.timeHorizon}; Constraints: ${o.constraints})`)
            .join('\n')
        : 'NEEDS_CONFIRMATION: Objectives not yet defined.',
    },
    {
      number: 6,
      key: 'audience_insights',
      title: 'Audience Insights',
      status: session.analysis?.audienceInsights?.status || 'needs_confirmation',
      content: session.analysis?.audienceInsights
        ? [
            `Segments: ${session.analysis.audienceInsights.segments.join(', ') || 'NEEDS_CONFIRMATION'}`,
            `Needs & Pain Points: ${session.analysis.audienceInsights.needsAndPainPoints.join('; ') || 'NEEDS_CONFIRMATION'}`,
            `Purchase Motivations: ${session.analysis.audienceInsights.purchaseMotivations.join('; ') || 'NEEDS_CONFIRMATION'}`,
            `Decision Factors: ${session.analysis.audienceInsights.decisionFactors.join('; ') || 'NEEDS_CONFIRMATION'}`,
            `Customer Journey Notes: ${session.analysis.audienceInsights.journeyNotes || 'NEEDS_CONFIRMATION'}`,
          ].join('\n')
        : 'NEEDS_CONFIRMATION: Audience insights not yet analyzed.',
    },
    {
      number: 7,
      key: 'strategic_direction',
      title: 'Strategic Direction',
      status: approved ? 'confirmed' : 'proposed',
      content: selectedOpt
        ? `${selectedOpt.title} (${selectedOpt.interventionType})\nPositioning / Direction: ${selectedOpt.positioningOrDirection}\nRationale: ${selectedOpt.strategicRationale}`
        : 'NEEDS_CONFIRMATION: No strategic direction generated yet.',
    },
    {
      number: 8,
      key: 'recommended_approach',
      title: 'Recommended Approach & Alternatives Considered',
      status: approved ? 'confirmed' : 'proposed',
      content: session.strategy?.options.length
        ? session.strategy.options
            .map(
              (o) =>
                `• [${o.tier.toUpperCase()} | ${o.status.toUpperCase()}] ${o.title} (${o.interventionType})\n  Expected Outcome: ${o.expectedOutcome}\n  Advantages: ${o.advantages.join('; ')}\n  Limitations: ${o.limitations.join('; ')}\n  Risks: ${o.risks.join('; ')}`,
            )
            .join('\n\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 9,
      key: 'key_messages',
      title: 'Key Messages',
      status: selectedOpt?.keyMessages.length ? 'proposed' : 'needs_confirmation',
      content: selectedOpt?.keyMessages.length
        ? selectedOpt.keyMessages.map((m) => `- ${m}`).join('\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 10,
      key: 'channel_strategy',
      title: 'Channel Strategy',
      status: selectedOpt?.channelStrategy.length ? 'proposed' : 'needs_confirmation',
      content: selectedOpt?.channelStrategy.length
        ? selectedOpt.channelStrategy.map((c) => `- ${c}`).join('\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 11,
      key: 'kpi_measurement',
      title: 'KPI and Measurement',
      status: session.strategy?.kpis.length ? 'proposed' : 'needs_confirmation',
      content: session.strategy?.kpis.length
        ? session.strategy.kpis
            .map(
              (k) =>
                `- [${k.group.toUpperCase()} | ${k.status}] ${k.name} | Baseline: ${k.baseline} | Confirmed Target: ${k.target}${k.target !== 'NEEDS_CONFIRMATION' && k.unit ? ` ${k.unit}` : ''}${k.proposedBenchmark ? ` | Proposed Benchmark (AI Proposal): ${k.proposedBenchmark}${k.unit ? ` ${k.unit}` : ''}` : ''} | Method: ${k.measurementMethod} | Data Source: ${k.dataSource} | Attribution Limitations: ${k.attributionLimitations}`,
            )
            .join('\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 12,
      key: 'strategic_action_plan',
      title: 'Strategic Action Plan',
      status: session.strategy?.actionPlan.length ? 'proposed' : 'needs_confirmation',
      content: session.strategy?.actionPlan.length
        ? session.strategy.actionPlan
            .map(
              (a) =>
                `- [${a.priority} | ${a.status}] ${a.title}: ${a.description} (Timeline: ${a.recommendedTimeline}; Resources: ${a.requiredResources}; Budget: ${a.budgetConsideration})`,
            )
            .join('\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 13,
      key: 'budget_considerations',
      title: 'Budget Considerations',
      status: 'needs_confirmation',
      content:
        session.strategy?.budgetConsiderations ||
        'NEEDS_CONFIRMATION: No approved budget exists yet. Budget ceiling and allocation must be confirmed in Workflow Proposal.',
    },
    {
      number: 14,
      key: 'risks_constraints',
      title: 'Risks and Constraints',
      status: session.analysis?.risks.length ? 'proposed' : 'assumption',
      content: [
        ...(session.analysis?.risks || []).map((r) => `- [${r.status}] Risk: ${r.item} | Mitigation: ${r.mitigation}`),
        ...assumptions.map((a) => `- [ASSUMPTION] ${a.label}: ${a.detail}`),
        ...session.conflicts.map((c) => `- [CONFLICT:${c.severity.toUpperCase()}] ${c.topic}: ${c.description}`),
      ].join('\n') || 'NEEDS_CONFIRMATION',
    },
    {
      number: 15,
      key: 'evaluation_framework',
      title: 'Evaluation Framework',
      status: session.strategy?.evaluationFramework ? 'proposed' : 'needs_confirmation',
      content: session.strategy?.evaluationFramework
        ? [
            `Method: ${session.strategy.evaluationFramework.evaluationMethod}`,
            `Review Cadence: ${session.strategy.evaluationFramework.reviewCadence}`,
            `Performance Indicators: ${session.strategy.evaluationFramework.performanceIndicators.join('; ')}`,
            `Risk Monitoring: ${session.strategy.evaluationFramework.riskMonitoring.join('; ')}`,
            `Adjustment Criteria: ${session.strategy.evaluationFramework.adjustmentCriteria.join('; ')}`,
          ].join('\n')
        : 'NEEDS_CONFIRMATION',
    },
    {
      number: 16,
      key: 'decisions_open_questions',
      title: 'Decisions and Open Questions',
      status: approved ? 'confirmed' : 'needs_confirmation',
      content: [
        session.decisions.length
          ? `Decisions:\n${session.decisions.map((d) => `- [${d.status.toUpperCase()}] ${d.title} (Owner: ${d.owner}, Date: ${d.decisionDate || 'Pending'}, Rationale: ${d.rationale})`).join('\n')}`
          : 'Decisions: None recorded yet (Pending explicit user approval).',
        missingInfo.length
          ? `\nMissing Information (NEEDS_CONFIRMATION):\n${missingInfo.map((m) => `- ${m.label}: ${m.detail}`).join('\n')}`
          : '',
        openQuestions.length
          ? `\nOpen Discovery Questions:\n${openQuestions.map((q) => `- [${q.priority}] ${q.question}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  const nextVersion = (session.brief?.version || 0) + 1;
  const brief: StrategicBrief = {
    id: session.brief?.id || uid(),
    version: nextVersion,
    title: `Strategic Brief — ${session.title}`,
    approvedDecisionId: approved?.id,
    sections,
    sourceReferences: session.sourceReferences,
    generatedAt: session.brief?.generatedAt || now,
    updatedAt: now,
  };

  return {
    ...session,
    updatedAt: now,
    brief,
    auditTrail: [
      createAuditEvent(session.currentStage, 'system', `Strategic Brief v${nextVersion} generated (${sections.length} sections)`),
      ...session.auditTrail,
    ],
  };
}

export function updateBriefSection(
  session: ArahkanSession,
  sectionKey: string,
  content: string,
): ArahkanSession {
  if (!session.brief) return session;
  const now = new Date().toISOString();
  const nextSections = session.brief.sections.map((s) =>
    s.key === sectionKey ? { ...s, content } : s,
  );
  return {
    ...session,
    updatedAt: now,
    brief: { ...session.brief, sections: nextSections, updatedAt: now },
    auditTrail: [
      createAuditEvent(session.currentStage, 'user', `Edited Strategic Brief section "${sectionKey}"`),
      ...session.auditTrail,
    ],
  };
}

export function formatStrategicBriefMarkdown(brief: StrategicBrief): string {
  const lines: string[] = [
    `# ${brief.title}`,
    `Version: v${brief.version} | Updated: ${brief.updatedAt}`,
    brief.approvedDecisionId ? `Approved Decision ID: ${brief.approvedDecisionId}` : 'Decision Status: NOT YET APPROVED',
    '',
  ];
  for (const s of brief.sections) {
    lines.push(`## ${s.number}. ${s.title} [${s.status.toUpperCase()}]`);
    lines.push(s.content);
    lines.push('');
  }
  if (brief.sourceReferences.length > 0) {
    lines.push('## Source References');
    for (const ref of brief.sourceReferences) {
      lines.push(`- [${ref.sourceDomain}${ref.companyId ? `:${ref.companyId}` : ''}] ${ref.title} (${ref.verificationStatus})`);
    }
  }
  return lines.join('\n');
}
