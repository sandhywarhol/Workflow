/**
 * ARAHKAN — Structured Work Plan Service (Department & Project Work Plans)
 *
 * Produces structured, adaptive-horizon operational work plans directly as an output
 * of an ARAHKAN strategic session (Stage A_arrange).
 *
 * Reuses:
 * - Existing GeminiReasoningService (`gemini-2.5-flash`)
 * - Existing centralized `assembleKnowledgeContext` (strictly company-isolated)
 * - Existing `parseArahkanJson` & audit trail helpers
 *
 * Governance:
 * - Always saved as `approvalStatus: 'draft'` — NEVER auto-approved.
 * - Never invents authoritative company facts, confirmed budgets, actual KPIs, or confirmed PICs.
 * - Clearly marks assumptions, proposed recommendations, and missing information.
 */
import type { AiSettings, KnowledgeChunk, KnowledgeDoc, Lang } from '../../types';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import type { ChatMessage } from '../service';
import {
  assembleKnowledgeContext,
  formatCompanyKnowledgePromptBlock,
  type CompanyKnowledgeState,
} from '../companyKnowledge';
import { formatKnowledgePromptBlock } from '../knowledge/rag';
import { parseArahkanJson, type ArahkanLlmCaller } from './aiEngine';
import { createAuditEvent, uid } from './storage';
import { formatScopeBadgeText } from './assessmentService';
import type {
  ArahkanInfoStatus,
  ArahkanSession,
  ArahkanWorkPlan,
  WorkPlanActivity,
  WorkPlanPeriod,
  WorkPlanProgram,
  WorkPlanType,
} from './types';

export const WORK_PLAN_PERIOD_LABELS: Record<WorkPlanPeriod, { en: string; id: string }> = {
  '30_days': { en: '30 Days', id: '30 Hari' },
  '60_days': { en: '60 Days', id: '60 Hari' },
  '90_days': { en: '90 Days', id: '90 Hari' },
  quarterly: { en: 'Quarterly (Q1–Q4)', id: 'Kuartalan (3 Bulan)' },
  semi_annual: { en: 'Semi-Annual (6 Months)', id: 'Semester (6 Bulan)' },
  annual: { en: 'Annual (12 Months)', id: 'Tahunan (12 Bulan)' },
  custom: { en: 'Custom Period', id: 'Periode Kustom' },
};

const defaultWorkPlanCaller: ArahkanLlmCaller = async (p) => {
  const res = await GeminiReasoningService.reason({
    requestId: p.requestId,
    messages: p.messages,
    aiSettings: p.aiSettings,
    format: 'json',
    temperature: p.temperature ?? 0.3,
    numPredict: 8192,
    stream: false,
  });
  return {
    ok: res.ok,
    text: res.text || '',
    error: res.ok ? undefined : res.detail || res.code || 'Gemini request failed',
    errorCode: res.ok ? undefined : res.code,
  };
};

function normalizeInfoStatus(raw?: string): ArahkanInfoStatus {
  const s = String(raw || '').toLowerCase();
  if (s === 'confirmed') return 'proposed'; // AI output may never self-certify as confirmed
  if (s === 'assumption' || s === 'needs_confirmation' || s === 'proposed') return s;
  return 'proposed';
}

function normalizePriority(raw?: string): 'High' | 'Medium' | 'Low' {
  const s = String(raw || '').toLowerCase();
  if (s.startsWith('h') || s === 'tinggi') return 'High';
  if (s.startsWith('l') || s === 'rendah') return 'Low';
  return 'Medium';
}

import type { ArahkanAiPhase } from './ArahkanCompanion';
import { evaluateTobaccoCompliance } from '../../workflow/tobaccoCompliance';

export interface GenerateWorkPlanParams {
  session: ArahkanSession;
  planType: WorkPlanType;
  period: WorkPlanPeriod;
  customPeriodLabel?: string;
  departmentName?: string;
  additionalGuidance?: string;
  aiSettings: AiSettings;
  lang: Lang;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  companyKnowledge?: CompanyKnowledgeState;
  llmCall?: ArahkanLlmCaller;
  onPhaseChange?: (phase: ArahkanAiPhase, detail?: string) => void;
}

export async function generateArahkanWorkPlan(
  params: GenerateWorkPlanParams,
): Promise<{ ok: boolean; session: ArahkanSession; workPlan?: ArahkanWorkPlan; error?: string }> {
  const { session, planType, period, lang } = params;

  // Workflow Core PP 28/2024 Tobacco Compliance Gate (runs BEFORE Work Plan generation, online & offline)
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: [session.title, session.problemDescription, params.additionalGuidance || '', ...session.messages.map((m) => m.content)].join('\n'),
    companyKnowledge: params.companyKnowledge,
    activeCompanyId: session.companyId,
    lang,
  });
  if (tobaccoCheck.blocked) {
    return {
      ok: false,
      session,
      error: tobaccoCheck.refusalMessage,
    };
  }

  if (!session.analysis && !session.strategy) {
    return {
      ok: false,
      session,
      error:
        lang === 'en'
          ? 'Complete Situation Analysis (Stage 2) or Strategy & KPIs (Stage 3) first so the Work Plan is derived from strategic findings rather than generated as a standalone task list.'
          : 'Selesaikan Analisis Situasi (Tahap 2) atau Strategi & KPI (Tahap 3) terlebih dahulu agar Work Plan diturunkan dari temuan strategis, bukan sekadar daftar tugas terpisah.',
    };
  }
  const caller = params.llmCall ?? defaultWorkPlanCaller;
  const periodLabel =
    period === 'custom' && params.customPeriodLabel?.trim()
      ? params.customPeriodLabel.trim()
      : WORK_PLAN_PERIOD_LABELS[period]?.[lang] || WORK_PLAN_PERIOD_LABELS['90_days'][lang];

  const scopeLabel = formatScopeBadgeText(session.scope);
  const queryText = [
    session.title,
    session.problemCategory,
    planType === 'department' ? `Department Work Plan ${params.departmentName || ''}` : 'Project Work Plan',
    periodLabel,
    session.analysis?.problemStatement || session.problemDescription,
    params.additionalGuidance || '',
  ]
    .filter(Boolean)
    .join(' ');

  params.onPhaseChange?.('understanding');
  params.onPhaseChange?.('retrieving_knowledge');
  const { context } = await assembleKnowledgeContext({
    companyId: session.companyId,
    taskIntent: 'consult',
    query: queryText,
    professionalDocs: params.professionalDocs,
    professionalChunks: params.professionalChunks,
    aiSettings: params.aiSettings,
    sessionKey: `arahkan-wp:${session.companyId || 'default'}:${session.id}`,
    companyKnowledge: params.companyKnowledge,
    topKProfessional: 4,
    topKCompany: 6,
    charBudget: 9500,
  });

  const companyBlock = formatCompanyKnowledgePromptBlock(context);
  const profBlock = context.professionalKnowledge.length
    ? formatKnowledgePromptBlock(
        context.professionalKnowledge.map((p) => ({
          score: p.retrievalScore,
          semanticScore: p.retrievalScore,
          keywordScore: p.retrievalScore,
          mode: 'keyword' as const,
          chunk: {
            id: p.chunkId || p.sourceId || p.documentId,
            docId: p.documentId,
            docTitle: p.title,
            sourceFile: p.sourceId || p.documentId,
            headingPath: p.title,
            category: 'PROFESSIONAL_KB',
            content: p.relevantContent,
          },
        })),
      )
    : '';

  const approvedOrRecommendedStrategy =
    session.strategy?.options.find((o) =>
      session.decisions.some((d) => d.status === 'approved' && d.selectedStrategyId === o.id),
    ) ||
    session.strategy?.options.find((o) => o.tier === 'recommended') ||
    session.strategy?.options[0];

  const langRule =
    lang === 'en'
      ? 'Write ALL text fields in clear, concise executive English.'
      : 'Tulis SELURUH field teks dalam Bahasa Indonesia manajemen yang jelas, ringkas, dan profesional.';

  const systemPrompt = `You are ARAHKAN's Strategic Work Planning synthesizer inside Creative Workflow, acting from a Brand Manager / Management perspective.
${langRule}
PURPOSE: Translate ARAHKAN's strategic analysis, priorities, and KPIs into a management-level ${planType === 'department' ? 'Department Work Plan' : 'Project Work Plan'} for the "${periodLabel}" horizon.
ROLE BOUNDARY: Keep this Work Plan at the strategic and program level (objectives, priorities, workstreams/programs, high-level deliverables, milestones, KPIs, resources, risks). Detailed creative concepts, art direction, granular production breakdowns, and operational campaign execution belong to Workflow Agent after explicit management approval.

STRICT GOVERNANCE RULES:
1. NEVER invent authoritative company facts, confirmed budgets, actual KPI numbers, or confirmed employee/PIC names.
2. Use "TBD" for unconfirmed PICs and "NEEDS_CONFIRMATION" for unconfirmed budgets or numeric KPI targets.
3. Clearly separate assumptions (assumptions[]) and missing data (missingInformation[]), and ask concise clarificationQuestions[] only for essential gaps.
4. Adapt program depth and timeline phasing naturally to "${periodLabel}" and "${planType}".
5. Return ONLY a single valid JSON object (no markdown fences) matching this schema:
{
  "title": "Clear work plan title",
  "objective": "Primary measurable objective aligned to the strategic direction",
  "strategicPriorities": ["Priority 1", "Priority 2", "Priority 3"],
  "programs": [
    {
      "title": "Program or workstream name",
      "priority": "High | Medium | Low",
      "objective": "Program goal",
      "status": "proposed | assumption | needs_confirmation",
      "activities": [
        {
          "name": "Actionable activity",
          "description": "Concise execution scope",
          "deliverable": "Concrete output or NEEDS_CONFIRMATION",
          "timeline": "Adaptive phase/window within ${periodLabel} (e.g. Week 1-2 or Days 1-30)",
          "milestone": "Key checkpoint if applicable",
          "pic": "Role or TBD (never invent names)",
          "resources": "Required team/tools/vendors or NEEDS_CONFIRMATION",
          "budgetNote": "Budget consideration or NEEDS_CONFIRMATION",
          "status": "proposed | assumption | needs_confirmation"
        }
      ]
    }
  ],
  "milestones": [{ "name": "Milestone", "targetTiming": "Timing", "status": "proposed | needs_confirmation" }],
  "kpis": [{ "name": "KPI", "target": "User target or NEEDS_CONFIRMATION", "unit": "% / units / IDR", "owner": "Role or TBD", "status": "proposed | needs_confirmation" }],
  "budgetSummary": "High-level budget guidance or NEEDS_CONFIRMATION",
  "resourceSummary": "Team & resource capacity summary",
  "risks": [{ "risk": "Execution risk", "mitigation": "Mitigation step", "status": "proposed | assumption" }],
  "assumptions": ["Explicit assumptions made due to incomplete data"],
  "missingInformation": ["Explicit missing company/operational information"],
  "clarificationQuestions": ["Concise, high-value clarification question for management"]
}`;

  const gate = session.campaignNecessityGate || session.analysis?.campaignNecessityGate;
  const userContextParts = [
    `SESSION: ${session.title} (${session.problemCategory} · Scope: ${scopeLabel})`,
    `WORK PLAN TYPE: ${planType === 'department' ? `Department Work Plan (${params.departmentName || 'Department TBD'})` : 'Project Work Plan'}`,
    `PLANNING HORIZON: ${periodLabel}`,
    `PROBLEM / OPPORTUNITY:\n${session.analysis?.problemStatement || session.problemDescription}`,
    session.analysis?.situationSummary ? `SITUATION SUMMARY:\n${session.analysis.situationSummary}` : '',
    session.analysis?.rootCauseHypotheses?.length
      ? `ROOT CAUSE ANALYSIS:\n${session.analysis.rootCauseHypotheses
          .map((rc) => `- [${rc.status}] ${rc.hypothesis} (Evidence: ${rc.evidence})`)
          .join('\n')}`
      : '',
    session.analysis?.opportunities?.length
      ? `STRATEGIC OPPORTUNITIES:\n${session.analysis.opportunities.map((o) => `- [${o.status}] ${o.item}`).join('\n')}`
      : '',
    session.analysis?.risks?.length
      ? `IDENTIFIED STRATEGIC RISKS:\n${session.analysis.risks.map((r) => `- [${r.status}] ${r.item} (Mitigation: ${r.mitigation})`).join('\n')}`
      : '',
    gate
      ? `CAMPAIGN NECESSITY GATE: ${gate.campaignNecessity.toUpperCase()} — ${gate.decisionRationale}${
          gate.campaignNecessity !== 'yes'
            ? '\nIMPORTANT: Because Campaign Necessity is NOT YES, focus this Work Plan strictly on operational/readiness prerequisites and non-marketing interventions rather than launching a marketing campaign.'
            : ''
        }`
      : '',
    session.strategy?.objectives?.length
      ? `STRATEGIC OBJECTIVES & PRIORITIES:\n${session.strategy.objectives
          .map((o) => `- [${o.priority} · ${o.group} · ${o.timeHorizon} · ${o.status}] ${o.objective}`)
          .join('\n')}`
      : '',
    approvedOrRecommendedStrategy
      ? `STRATEGIC DIRECTION:\n${approvedOrRecommendedStrategy.title} (${approvedOrRecommendedStrategy.interventionType})\n${approvedOrRecommendedStrategy.positioningOrDirection}\nRationale: ${approvedOrRecommendedStrategy.strategicRationale}`
      : '',
    session.strategy?.kpis?.length
      ? `STRATEGIC KPIs (derive Work Plan KPIs directly from these without fabricating confirmed targets):\n${session.strategy.kpis
          .map((k) => `- [${k.group} · ${k.status}] ${k.name}: target=${k.target} ${k.unit} (baseline=${k.baseline})`)
          .join('\n')}`
      : '',
    session.strategy?.actionPlan?.length
      ? `HIGH-LEVEL STRATEGIC INITIATIVES:\n${session.strategy.actionPlan
          .map((a) => `- [${a.priority}] ${a.title} (${a.recommendedTimeline}): ${a.description}`)
          .join('\n')}`
      : '',
    session.facts.length
      ? `RECORDED FACTS & MISSING INFO:\n${session.facts
          .slice(0, 14)
          .map((f) => `- [${f.ledgerClass || f.status}] ${f.label}: ${f.detail}`)
          .join('\n')}`
      : '',
    params.additionalGuidance?.trim() ? `ADDITIONAL USER GUIDANCE:\n${params.additionalGuidance.trim()}` : '',
    companyBlock,
    profBlock,
  ].filter(Boolean);

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContextParts.join('\n\n') },
  ];

  params.onPhaseChange?.('generating');
  const res = await caller({
    requestId: `arahkan-wp-${uid().slice(0, 8)}`,
    messages,
    aiSettings: params.aiSettings,
    format: 'json',
    temperature: 0.3,
  });

  if (!res.ok) {
    params.onPhaseChange?.('error', res.error);
    return { ok: false, session, error: res.error || 'Gemini work plan generation failed' };
  }
  params.onPhaseChange?.('validating');

  type RawWorkPlan = {
    title?: string;
    objective?: string;
    strategicPriorities?: string[];
    programs?: Array<{
      title?: string;
      priority?: string;
      objective?: string;
      status?: string;
      activities?: Array<Partial<WorkPlanActivity>>;
    }>;
    milestones?: Array<{ name?: string; targetTiming?: string; status?: string }>;
    kpis?: Array<{ name?: string; target?: string; unit?: string; owner?: string; status?: string }>;
    budgetSummary?: string;
    resourceSummary?: string;
    risks?: Array<{ risk?: string; mitigation?: string; status?: string }>;
    assumptions?: string[];
    missingInformation?: string[];
    clarificationQuestions?: string[];
  };

  let parsed: RawWorkPlan;
  try {
    parsed = parseArahkanJson<RawWorkPlan>(res.text);
  } catch (err) {
    return {
      ok: false,
      session,
      error: `Failed to parse work plan JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const now = new Date().toISOString();
  const programs: WorkPlanProgram[] = (Array.isArray(parsed.programs) ? parsed.programs : [])
    .filter((p) => p && p.title)
    .map((p) => ({
      id: uid(),
      title: String(p.title).trim(),
      priority: normalizePriority(p.priority),
      objective: String(p.objective || '').trim(),
      status: normalizeInfoStatus(p.status),
      activities: (Array.isArray(p.activities) ? p.activities : [])
        .filter((a) => a && a.name)
        .map((a) => ({
          id: uid(),
          name: String(a.name).trim(),
          description: String(a.description || '').trim(),
          deliverable: String(a.deliverable || 'NEEDS_CONFIRMATION').trim(),
          timeline: String(a.timeline || periodLabel).trim(),
          milestone: a.milestone ? String(a.milestone).trim() : undefined,
          pic: String(a.pic || 'TBD').trim() || 'TBD',
          resources: String(a.resources || 'NEEDS_CONFIRMATION').trim(),
          budgetNote: String(a.budgetNote || 'NEEDS_CONFIRMATION').trim(),
          status: normalizeInfoStatus(a.status),
        })),
    }))
    .filter((p) => p.activities.length > 0);

  if (programs.length === 0) {
    return { ok: false, session, error: 'Generated work plan did not include any structured programs.' };
  }

  const workPlan: ArahkanWorkPlan = {
    id: session.workPlan?.id || uid(),
    planType,
    departmentName: planType === 'department' ? params.departmentName?.trim() || 'Creative & Marketing' : undefined,
    period,
    periodLabel,
    title:
      String(parsed.title || '').trim() ||
      `${session.title} — ${planType === 'department' ? 'Department' : 'Project'} Work Plan (${periodLabel})`,
    objective: String(parsed.objective || session.analysis?.problemStatement || session.problemDescription).trim(),
    strategicPriorities: Array.isArray(parsed.strategicPriorities)
      ? parsed.strategicPriorities.map((x) => String(x).trim()).filter(Boolean)
      : [],
    programs,
    milestones: (Array.isArray(parsed.milestones) ? parsed.milestones : [])
      .filter((m) => m && m.name)
      .map((m) => ({
        name: String(m.name).trim(),
        targetTiming: String(m.targetTiming || 'TBD').trim(),
        status: normalizeInfoStatus(m.status),
      })),
    kpis: (Array.isArray(parsed.kpis) ? parsed.kpis : [])
      .filter((k) => k && k.name)
      .map((k) => ({
        name: String(k.name).trim(),
        target: String(k.target || 'NEEDS_CONFIRMATION').trim(),
        unit: String(k.unit || '%').trim(),
        owner: String(k.owner || 'TBD').trim() || 'TBD',
        status: normalizeInfoStatus(k.status),
      })),
    budgetSummary: String(parsed.budgetSummary || 'NEEDS_CONFIRMATION').trim(),
    resourceSummary: String(parsed.resourceSummary || 'NEEDS_CONFIRMATION').trim(),
    risks: (Array.isArray(parsed.risks) ? parsed.risks : [])
      .filter((r) => r && r.risk)
      .map((r) => ({
        risk: String(r.risk).trim(),
        mitigation: String(r.mitigation || '').trim(),
        status: normalizeInfoStatus(r.status),
      })),
    assumptions: Array.isArray(parsed.assumptions)
      ? parsed.assumptions.map((x) => String(x).trim()).filter(Boolean)
      : [],
    missingInformation: Array.from(
      new Set([
        ...(Array.isArray(parsed.missingInformation)
          ? parsed.missingInformation.map((x) => String(x).trim()).filter(Boolean)
          : []),
        ...(context.missingCompanyInformation || []),
      ]),
    ),
    clarificationQuestions: Array.isArray(parsed.clarificationQuestions)
      ? parsed.clarificationQuestions.map((x) => String(x).trim()).filter(Boolean)
      : [],
    approvalStatus: 'draft', // NEVER auto-approved
    sourceStrategyId: approvedOrRecommendedStrategy?.id,
    generatedAt: now,
    updatedAt: now,
  };

  const updatedSession: ArahkanSession = {
    ...session,
    workPlan,
    currentStage: 'A_arrange',
    updatedAt: now,
    auditTrail: [
      createAuditEvent(
        'A_arrange',
        'agent',
        `Generated ${planType === 'department' ? 'Department' : 'Project'} Work Plan draft "${workPlan.title}" (${periodLabel}, ${programs.length} program(s))`,
      ),
      ...session.auditTrail,
    ],
  };

  return { ok: true, session: updatedSession, workPlan };
}

/** Updates an ARAHKAN Work Plan draft after user review/editing; resets approval to draft/reviewed so re-approval is explicit. */
export function updateArahkanWorkPlan(
  session: ArahkanSession,
  updater: (wp: ArahkanWorkPlan) => ArahkanWorkPlan,
  actorNote = 'Work Plan draft edited by user',
): ArahkanSession {
  if (!session.workPlan) return session;
  const now = new Date().toISOString();
  const edited = updater(session.workPlan);
  const nextWp: ArahkanWorkPlan = {
    ...edited,
    approvalStatus: edited.approvalStatus === 'approved' ? 'reviewed' : edited.approvalStatus,
    approvedBy: edited.approvalStatus === 'approved' ? undefined : edited.approvedBy,
    approvedAt: edited.approvalStatus === 'approved' ? undefined : edited.approvedAt,
    updatedAt: now,
  };
  return {
    ...session,
    workPlan: nextWp,
    updatedAt: now,
    auditTrail: [createAuditEvent('A_arrange', 'user', actorNote), ...session.auditTrail],
  };
}

/** Explicitly approves an ARAHKAN Work Plan (user-only action; AI may never call this). */
export function approveArahkanWorkPlan(
  session: ArahkanSession,
  actor: { role: 'user'; approvedBy: string },
): ArahkanSession {
  if (actor.role !== 'user' || !actor.approvedBy.trim()) {
    throw new Error('Explicit user confirmation is required to approve an ARAHKAN Work Plan.');
  }
  if (!session.workPlan) {
    throw new Error('No Work Plan draft exists in this session to approve.');
  }
  const now = new Date().toISOString();
  const nextWp: ArahkanWorkPlan = {
    ...session.workPlan,
    approvalStatus: 'approved',
    approvedBy: actor.approvedBy.trim(),
    approvedAt: now,
    updatedAt: now,
  };
  return {
    ...session,
    workPlan: nextWp,
    updatedAt: now,
    auditTrail: [
      createAuditEvent('A_arrange', 'user', `Work Plan "${nextWp.title}" explicitly approved by ${actor.approvedBy.trim()}`),
      ...session.auditTrail,
    ],
  };
}
