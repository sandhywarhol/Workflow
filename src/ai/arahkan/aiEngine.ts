/**
 * ARAHKAN — Gemini Strategic AI Engine (Discovery, Analysis & Strategy Development)
 *
 * Uses ONLY the existing GeminiReasoningService (`gemini-2.5-flash`) and
 * existing Knowledge Context Assembly (`assembleKnowledgeContext`).
 * Strictly enforces AI vs Workflow Core governance:
 * - AI outputs are never automatically marked `confirmed` or `approved`.
 * - Guided questions are deduplicated against previously asked/answered questions.
 * - Injectable `llmCall` enables deterministic unit/integration testing.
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
import {
  buildAnalysisSystemPrompt,
  buildDiscoverySystemPrompt,
  buildStrategySystemPrompt,
} from './prompts';
import { createAuditEvent, uid } from './storage';
import {
  READINESS_DIMENSIONS,
  formatScopeBadgeText,
} from './assessmentService';
import { evaluateTobaccoCompliance } from '../../workflow/tobaccoCompliance';
import type {
  ArahkanFactItem,
  ArahkanInfoStatus,
  ArahkanSession,
  CampaignNecessityDecision,
  CampaignNecessityGate,
  GuidedQuestion,
  ReadinessDimensionItem,
  ReadinessStatus,
  SituationAnalysis,
  StrategyDevelopmentResult,
  StrategyOption,
} from './types';

export type ArahkanLlmCaller = (params: {
  requestId: string;
  messages: ChatMessage[];
  aiSettings: AiSettings;
  format?: 'json';
  temperature?: number;
}) => Promise<{ ok: boolean; text: string; error?: string; errorCode?: string }>;

const defaultLlmCaller: ArahkanLlmCaller = async (p) => {
  const res = await GeminiReasoningService.reason({
    requestId: p.requestId,
    messages: p.messages,
    aiSettings: p.aiSettings,
    format: p.format ?? 'json',
    temperature: p.temperature ?? 0.35,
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

import type { ArahkanAiPhase } from './ArahkanCompanion';

export interface ArahkanAiContextParams {
  session: ArahkanSession;
  aiSettings: AiSettings;
  lang: Lang;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  companyKnowledge?: CompanyKnowledgeState;
  llmCall?: ArahkanLlmCaller;
  onPhaseChange?: (phase: ArahkanAiPhase, detail?: string) => void;
}

/** Safe JSON sanitizer & parser handling common Gemini formatting glitches (fences, control chars, trailing commas) */
export function parseArahkanJson<T>(raw: string): T {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const slice = firstBrace >= 0 && lastBrace > firstBrace ? candidate.slice(firstBrace, lastBrace + 1) : candidate;
  // Strip invalid ASCII control chars (except \t, \n, \r) and trailing commas before } or ]
  const sanitized = slice
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(sanitized) as T;
}

/**
 * Calls LLM and parses JSON with AT MOST ONE bounded JSON repair retry when parsing or validation fails.
 */
async function callAndParseWithRepair<T>(params: {
  caller: ArahkanLlmCaller;
  requestPrefix: string;
  messages: ChatMessage[];
  aiSettings: AiSettings;
  temperature: number;
  validate?: (parsed: T) => string | null;
}): Promise<{ ok: true; data: T; repaired: boolean } | { ok: false; error: string }> {
  const res1 = await params.caller({
    requestId: `${params.requestPrefix}-${uid().slice(0, 8)}`,
    messages: params.messages,
    aiSettings: params.aiSettings,
    format: 'json',
    temperature: params.temperature,
  });
  if (!res1.ok) {
    return { ok: false, error: res1.error || 'Gemini request failed' };
  }

  let firstErr = '';
  try {
    const parsed1 = parseArahkanJson<T>(res1.text);
    const valErr = params.validate ? params.validate(parsed1) : null;
    if (!valErr) return { ok: true, data: parsed1, repaired: false };
    firstErr = valErr;
  } catch (err) {
    firstErr = err instanceof Error ? err.message : String(err);
  }

  // Exactly ONE bounded JSON repair retry
  const repairMessages: ChatMessage[] = [
    ...params.messages,
    { role: 'assistant', content: res1.text.slice(0, 6000) },
    {
      role: 'user',
      content: `Your previous JSON output failed parsing/validation (${firstErr}). Return ONLY a single valid, complete JSON object strictly matching the required schema (double-quoted keys, no trailing commas, no markdown fences, and all required fields populated).`,
    },
  ];
  const res2 = await params.caller({
    requestId: `${params.requestPrefix}-rep-${uid().slice(0, 6)}`,
    messages: repairMessages,
    aiSettings: params.aiSettings,
    format: 'json',
    temperature: 0.15,
  });
  if (!res2.ok) {
    return { ok: false, error: `JSON repair retry failed: ${res2.error || firstErr}` };
  }
  try {
    const parsed2 = parseArahkanJson<T>(res2.text);
    const valErr2 = params.validate ? params.validate(parsed2) : null;
    if (valErr2) return { ok: false, error: `Invalid output after repair retry: ${valErr2}` };
    return { ok: true, data: parsed2, repaired: true };
  } catch (err) {
    return { ok: false, error: `Invalid JSON after repair retry: ${err instanceof Error ? err.message : String(err)}` };
  }
}

const OPERATIONAL_KPI_RE =
  /\b(utili[sz]ation|on[- ]?time|delivery\s+rate|cycle\s+time|turnaround|lead\s+time|revisi(?:on)?|capacity|kapasitas|sla|defect|rework|wait\s+time|antrean|throughput|bottleneck|fulfillment\s+time|processing\s+time)\b/i;

const CREATIVE_PROD_KPI_RE =
  /\b(deliverable|creative\s+output|asset\s+produ|video\s+output|photo\s+output|design\s+output|produksi\s+kreatif|aset\s+visual|konten\s+selesai)\b/i;

function classifyArahkanKpiGroup(
  rawGroup: string | undefined,
  kpiName: string,
): 'business' | 'brand' | 'marketing' | 'campaign' | 'operational' | 'creative_production' {
  if (rawGroup === 'operational' || OPERATIONAL_KPI_RE.test(kpiName)) return 'operational';
  if (rawGroup === 'creative_production' || CREATIVE_PROD_KPI_RE.test(kpiName)) return 'creative_production';
  if (rawGroup === 'brand' || rawGroup === 'marketing' || rawGroup === 'campaign') return rawGroup;
  return 'business';
}

function hasConfirmedNumericTargetInFacts(session: ArahkanSession, rawTarget: string): boolean {
  const nums = String(rawTarget || '').match(/\d+(?:[.,]\d+)?/g);
  if (!nums || nums.length === 0) return false;
  const confirmedText = session.facts
    .filter((f) => f.status === 'confirmed')
    .map((f) => `${f.label} ${f.detail}`)
    .join(' ');
  return nums.every((n) => confirmedText.includes(n));
}

/** Defensively normalizes an LLM array field (handles string, null, or array of strings/objects) */
function toStrArr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}

/** Clamps any AI-generated status so AI can NEVER self-promote output to `confirmed` */
function clampAiStatus(raw?: string, fallback: ArahkanInfoStatus = 'proposed'): ArahkanInfoStatus {
  if (raw === 'proposed' || raw === 'assumption' || raw === 'needs_confirmation') return raw;
  return fallback;
}

function buildSessionContextSummary(session: ArahkanSession): string {
  const lines: string[] = [
    `Session Title: ${session.title}`,
    `Problem Category: ${session.problemCategory}`,
    `Selected Scope: ${formatScopeBadgeText(session.scope)}${session.scope?.excludedHistoricalBrands?.length ? ` (Excluded historical brands: ${session.scope.excludedHistoricalBrands.join(', ')})` : ''}`,
    `Initial Problem Description: ${session.problemDescription}`,
  ];
  const confirmed = session.facts.filter((f) => f.status === 'confirmed');
  const assumptions = session.facts.filter((f) => f.kind === 'assumption' || f.status === 'assumption');
  const missing = session.facts.filter((f) => f.kind === 'missing_info' || f.status === 'needs_confirmation');

  if (confirmed.length) {
    lines.push('\nConfirmed User/Company Facts:');
    confirmed.forEach((f) => lines.push(`- ${f.label}: ${f.detail} (source: ${f.source})`));
  }
  if (assumptions.length) {
    lines.push('\nCurrent Assumptions (NOT confirmed):');
    assumptions.forEach((f) => lines.push(`- ${f.label}: ${f.detail}`));
  }
  if (missing.length) {
    lines.push('\nKnown Missing Information:');
    missing.forEach((f) => lines.push(`- ${f.label}: ${f.detail}`));
  }
  const answered = session.guidedQuestions.filter((q) => q.answered && q.answer?.trim());
  if (answered.length) {
    lines.push('\nAlready Answered Guided Questions (DO NOT REPEAT):');
    answered.forEach((q) => lines.push(`- [${q.topic}] Q: ${q.question} -> A: ${q.answer}`));
  }
  if (session.messages.length) {
    lines.push('\nRecent Conversation:');
    session.messages.slice(-8).forEach((m) => lines.push(`${m.role.toUpperCase()}: ${m.content}`));
  }
  if (session.analysis) {
    lines.push(
      `\nCompleted Situation Analysis:\nProblem Statement: ${session.analysis.problemStatement}\nRecommended Intervention: ${session.analysis.recommendedInterventionType} (${session.analysis.interventionRationale})`,
    );
  }
  return lines.join('\n');
}

async function gatherKnowledgeBlocks(params: ArahkanAiContextParams, query: string) {
  const assembled = await assembleKnowledgeContext({
    companyId: params.session.companyId,
    taskIntent: 'consult',
    query,
    professionalDocs: params.professionalDocs,
    professionalChunks: params.professionalChunks,
    aiSettings: params.aiSettings,
    companyKnowledge: params.companyKnowledge,
    topKProfessional: 5,
    topKCompany: 6,
  });
  const profBlock = formatKnowledgePromptBlock(assembled.professionalResult.items, {
    maxChunkChars: params.aiSettings.ragMaxChunkChars,
    maxTotalChars: params.aiSettings.ragMaxTotalChars,
  });
  const compBlock = formatCompanyKnowledgePromptBlock(assembled.context);
  const missingCompanyNote = assembled.context.missingCompanyInformation.length
    ? `\n[MISSING COMPANY KNOWLEDGE]\n${assembled.context.missingCompanyInformation.map((m) => `- ${m}`).join('\n')}`
    : '';
  const combinedBlock = [profBlock, compBlock, missingCompanyNote].filter(Boolean).join('\n\n');
  return { assembled, combinedBlock };
}

function mergeUniqueFacts(existing: ArahkanFactItem[], incoming: ArahkanFactItem[]): ArahkanFactItem[] {
  const seen = new Set(existing.map((f) => `${f.kind}|${f.label.trim().toLowerCase()}|${f.detail.trim().toLowerCase()}`));
  const out = [...existing];
  for (const item of incoming) {
    const key = `${item.kind}|${item.label.trim().toLowerCase()}|${item.detail.trim().toLowerCase()}`;
    if (!item.detail.trim() || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function mergeUniqueQuestions(existing: GuidedQuestion[], incoming: GuidedQuestion[]): GuidedQuestion[] {
  const seen = new Set(
    existing.map((q) => q.question.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()),
  );
  const out = [...existing];
  for (const q of incoming) {
    const norm = q.question.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(q);
  }
  return out;
}

export interface ArahkanDraftBudgetItem {
  item: string;
  amount: number;
  note?: string;
}

export interface ArahkanDraftPlan {
  tujuan: string;
  bigIdea: string;
  kegiatan: string[];
  jadwal: { periode: string; fokus: string }[];
  budgetBreakdown: ArahkanDraftBudgetItem[];
  picAllocation: { role: string; tanggungJawab: string }[];
  kpis: { metric: string; target: string; isAssumption?: boolean }[];
  assumptions?: string[];
}

export interface ArahkanConcreteOption {
  title: string;
  scope: string;
  budgetNote: string;
  timelineAndTeam: string;
  tradeOff: string;
}

interface DiscoveryOut {
  assistantReply?: string;
  problemCategory?: string;
  extractedFacts?: { label: string; detail: string; source?: string }[];
  observations?: { label: string; detail: string }[];
  assumptions?: { label: string; detail: string }[];
  missingInformation?: { label: string; detail: string }[];
  guidedQuestions?: { topic: string; question: string; reason: string; priority?: 'critical' | 'important' | 'optional' }[];
  concreteOptions?: ArahkanConcreteOption[];
  draftPlan?: ArahkanDraftPlan;
}

/**
 * Extracts the LATEST stated IDR budget ceiling from chronological user messages.
 * Handles formats like "Rp50.000.000", "Rp 30.000.000", "30 juta", "5jt", "Rp5.000.000".
 */
export function extractBudgetCeilingFromText(text: string): number | null {
  const re = /(?:rp\.?\s*([0-9]{1,3}(?:[.,][0-9]{3})+)(?:\s*(juta|jt|miliar|m))?|([0-9]+(?:[.,][0-9]+)?)\s*(juta|jt|miliar))/gi;
  let lastVal: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1]) {
      const cleaned = Number(m[1].replace(/[.,]/g, ''));
      const unit = (m[2] || '').toLowerCase();
      if (Number.isFinite(cleaned) && cleaned > 0) {
        if (unit === 'juta' || unit === 'jt') lastVal = cleaned * 1_000_000;
        else if (unit === 'miliar' || unit === 'm') lastVal = cleaned * 1_000_000_000;
        else lastVal = cleaned;
      }
    } else if (m[3] && m[4]) {
      const num = Number(m[3].replace(',', '.'));
      const unit = m[4].toLowerCase();
      if (Number.isFinite(num) && num > 0) {
        if (unit === 'juta' || unit === 'jt') lastVal = Math.round(num * 1_000_000);
        else if (unit === 'miliar') lastVal = Math.round(num * 1_000_000_000);
      }
    }
  }
  return lastVal;
}

/**
 * Deterministically detects extreme scope-vs-resource mismatches (e.g., national 10-city event
 * with Rp5M budget, 3 days prep, and 1 person) so ARAHKAN always surfaces >= 2 concrete options.
 */
export function detectUnrealisticBrief(text: string): { unrealistic: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const budget = extractBudgetCeilingFromText(text);
  const cityMatch = text.match(/\b([0-9]+)\s*kota\b/i);
  const cityCount = cityMatch ? Number(cityMatch[1]) : 0;
  const isNational = /\b(nasional|national|seluruh\s+indonesia)\b/i.test(text) || cityCount >= 5;
  const prepDaysMatch = text.match(/(?:persiapan|prep(?:aration)?|waktu|timeline|dalam)\s*([0-9]+)\s*hari\b/i);
  const prepDays = prepDaysMatch ? Number(prepDaysMatch[1]) : null;
  const soloTeam = /\b(1\s*orang|sendiri|solo|1\s*person|one\s*person)\b/i.test(text);

  if (isNational && budget !== null && budget <= 15_000_000) {
    reasons.push(`Skala ${cityCount >= 2 ? `${cityCount} kota / nasional` : 'nasional'} dengan budget Rp${budget.toLocaleString('id-ID')} tidak mencukupi untuk event offline serentak`);
  }
  if (isNational && prepDays !== null && prepDays <= 7) {
    reasons.push(`Waktu persiapan ${prepDays} hari terlalu singkat untuk koordinasi lintas kota/nasional`);
  }
  if (isNational && soloTeam) {
    reasons.push('Tenaga 1 orang tidak mungkin mengeksekusi operasional lapangan multi-kota secara bersamaan');
  }
  if (prepDays !== null && prepDays <= 3 && soloTeam && budget !== null && budget <= 10_000_000) {
    reasons.push('Kombinasi persiapan <= 3 hari, 1 orang, dan budget terbatas memerlukan penyederhanaan ruang lingkup');
  }
  return { unrealistic: reasons.length >= 2 || (isNational && reasons.length >= 1), reasons };
}

/**
 * Determines whether the brief already supplies enough core constraints (objective, audience,
 * timeline, budget, channel, team) to produce a usable 7-section draft immediately.
 */
export function hasSufficientBriefForImmediateDraft(text: string): boolean {
  const signals = [
    /\b(tujuan|objective|awareness|penjualan|sales|leads|konversi)\b/i,
    /\b(target|audiens|audience|usia|dewasa|umur|[0-9]{2}\s*[-–]\s*[0-9]{2})\b/i,
    /\b(periode|jadwal|timeline|tanggal|bulan|februari|januari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|[0-9]{4})\b/i,
    /(?:rp\.?\s*[0-9]|juta|jt|budget|anggaran)/i,
    /\b(kanal|channel|offline|online|instagram|event|aktivasi|komunitas)\b/i,
    /\b(tim|team|[0-9]+\s*orang)\b/i,
  ].filter((re) => re.test(text)).length;
  return signals >= 4;
}

/**
 * Deterministically enforces `sum(items.amount) <= budgetCeiling`.
 * If the AI's itemized breakdown exceeds the ceiling, scales items proportionally and
 * adjusts rounding so the total NEVER exceeds `budgetCeiling`.
 */
export function enforceDraftPlanBudgetCap(
  items: ArahkanDraftBudgetItem[],
  budgetCeiling: number | null,
): { items: ArahkanDraftBudgetItem[]; total: number; adjusted: boolean } {
  const clean = (items || [])
    .filter((i) => i && typeof i.item === 'string' && i.item.trim())
    .map((i) => ({
      item: i.item.trim(),
      amount: Math.max(0, Math.round(Number(i.amount) || 0)),
      note: i.note ? String(i.note).trim() : undefined,
    }));

  const rawTotal = clean.reduce((sum, i) => sum + i.amount, 0);
  if (budgetCeiling === null || budgetCeiling <= 0 || rawTotal <= budgetCeiling || rawTotal === 0) {
    return { items: clean, total: rawTotal, adjusted: false };
  }

  const ratio = budgetCeiling / rawTotal;
  const scaled = clean.map((i) => ({
    ...i,
    amount: Math.floor((i.amount * ratio) / 50_000) * 50_000,
  }));
  let newTotal = scaled.reduce((sum, i) => sum + i.amount, 0);
  if (newTotal > budgetCeiling && scaled.length > 0) {
    const diff = newTotal - budgetCeiling;
    scaled[0].amount = Math.max(0, scaled[0].amount - diff);
    newTotal = scaled.reduce((sum, i) => sum + i.amount, 0);
  }
  return { items: scaled, total: newTotal, adjusted: true };
}

function formatIdrPlain(n: number): string {
  return `Rp${Math.round(n).toLocaleString('id-ID')}`;
}

function formatVerifiedDraftPlanBlock(
  plan: ArahkanDraftPlan,
  budgetCeiling: number | null,
  lang: 'id' | 'en',
): string {
  const capped = enforceDraftPlanBudgetCap(plan.budgetBreakdown || [], budgetCeiling);
  const lines: string[] = [
    lang === 'en' ? '\n\n---\n### Actionable Draft Plan (ARAHKAN)' : '\n\n---\n### Draf Rencana Kerja (ARAHKAN)',
    `**1. ${lang === 'en' ? 'Objective' : 'Tujuan'}:** ${plan.tujuan}`,
    `**2. Big Idea:** ${plan.bigIdea}`,
  ];
  if (plan.kegiatan?.length) {
    lines.push(`**3. ${lang === 'en' ? 'Activities' : 'Kegiatan'}:**`);
    plan.kegiatan.forEach((k, idx) => lines.push(`${idx + 1}. ${k}`));
  }
  if (plan.jadwal?.length) {
    lines.push(`**4. ${lang === 'en' ? 'Schedule' : 'Jadwal'}:**`);
    plan.jadwal.forEach((j) => lines.push(`- **${j.periode}:** ${j.fokus}`));
  }
  if (capped.items.length > 0) {
    const capNote =
      budgetCeiling != null
        ? ` (${lang === 'en' ? 'Budget Ceiling' : 'Batas Budget'}: ${formatIdrPlain(budgetCeiling)}${capped.adjusted ? ' — disesuaikan otomatis agar tidak melebihi batas' : ''})`
        : '';
    lines.push(`**5. ${lang === 'en' ? 'Budget Breakdown' : 'Rincian Budget'}**${capNote}:`);
    capped.items.forEach((b) => {
      lines.push(`- ${b.item}: **${formatIdrPlain(b.amount)}**${b.note ? ` — ${b.note}` : ''}`);
    });
    lines.push(`- **Total Budget: ${formatIdrPlain(capped.total)}**${budgetCeiling != null ? ` (Sisa buffer: ${formatIdrPlain(Math.max(0, budgetCeiling - capped.total))})` : ''}`);
  }
  if (plan.picAllocation?.length) {
    lines.push(`**6. PIC:**`);
    const defaultRoleNames = [
      'Project Lead & Partnership',
      'Content & Social Media Lead',
      'Event Operations Lead',
      'Logistics & Administration Lead',
    ];
    plan.picAllocation.forEach((p, idx) => {
      const rec = p as Record<string, unknown>;
      let role = String(rec.role || rec.pic || rec.name || '').trim();
      // Ensure every PIC has an explicit functional role name (never bare "PIC 1" without a role)
      if (!role || /^pic\s*\d+\s*(?:\[asumsi\])?$/i.test(role)) {
        const fallbackRole = defaultRoleNames[idx % defaultRoleNames.length];
        role = `${fallbackRole} [Asumsi]`;
      }
      const duty = String(rec.tanggungJawab || rec.responsibility || rec.tugas || rec.description || rec.tasks || '').trim();
      lines.push(duty ? `- **${role}:** ${duty}` : `- **${role}**`);
    });
  }
  if (plan.kpis?.length) {
    lines.push(`**7. KPI:**`);
    plan.kpis.forEach((k) => {
      const hasBaselineTag = /belum\s+ada\s+baseline|no\s+baseline/i.test(k.target);
      const needsTag = k.isAssumption !== false && !hasBaselineTag;
      const cleanTarget = k.target.replace(/\s*`?\[asumsi\]`?/gi, '').trim();
      const tag = needsTag ? (lang === 'en' ? ' `[Assumption — no baseline yet]`' : ' `[Asumsi — belum ada baseline]`') : '';
      lines.push(`- **${k.metric}:** ${cleanTarget}${tag}`);
    });
  }
  if (plan.assumptions?.length) {
    lines.push(`**${lang === 'en' ? 'Key Assumptions [Assumption]' : 'Asumsi Utama [Asumsi]'}:**`);
    plan.assumptions.forEach((a) => lines.push(`- [Asumsi] ${a.replace(/^\[asumsi\]\s*/i, '')}`));
  }
  return lines.join('\n');
}

function formatConcreteOptionsBlock(options: ArahkanConcreteOption[], lang: 'id' | 'en'): string {
  if (!options || options.length === 0) return '';
  const lines: string[] = [
    lang === 'en' ? '\n\n---\n### Concrete Feasible Options' : '\n\n---\n### Opsi Konkret yang Realistis',
  ];
  options.forEach((o, idx) => {
    const cleanTitle = (o.title || '').replace(/^(?:opsi|option)\s*\d+\s*[:.\-–]\s*/i, '').trim();
    lines.push(
      `\n**Opsi ${idx + 1}: ${cleanTitle}**\n- Ruang Lingkup: ${o.scope}\n- Budget: ${o.budgetNote}\n- Jadwal & Tim: ${o.timelineAndTeam}\n- Trade-off: ${o.tradeOff}`,
    );
  });
  return lines.join('\n');
}

/* ========================= 1. HYBRID DISCOVERY ========================= */
export async function runArahkanDiscoveryTurn(
  params: ArahkanAiContextParams & { userMessage: string },
): Promise<{ ok: boolean; session: ArahkanSession; error?: string }> {
  const caller = params.llmCall ?? defaultLlmCaller;
  const now = new Date().toISOString();
  const trimmedMsg = params.userMessage.trim();

  const working: ArahkanSession = {
    ...params.session,
    messages: trimmedMsg
      ? [...params.session.messages, { id: uid(), role: 'user', content: trimmedMsg, ts: now, stage: params.session.currentStage }]
      : [...params.session.messages],
  };

  // Workflow Core PP 28/2024 Tobacco Compliance Gate (ALWAYS takes precedence over planning/drafting, online & offline)
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: trimmedMsg || working.problemDescription,
    additionalContextText: [working.title, working.problemDescription, ...working.messages.map((m) => m.content)].join('\n'),
    companyKnowledge: params.companyKnowledge,
    activeCompanyId: working.companyId,
    lang: params.lang,
  });
  if (tobaccoCheck.blocked && tobaccoCheck.refusalMessage) {
    const tsBlock = new Date().toISOString();
    const blockedSession: ArahkanSession = {
      ...working,
      updatedAt: tsBlock,
      messages: [
        ...working.messages,
        {
          id: uid(),
          role: 'assistant',
          content: tobaccoCheck.refusalMessage,
          ts: tsBlock,
          stage: working.currentStage,
        },
      ],
      auditTrail: [
        createAuditEvent(working.currentStage, 'system', `Blocked by Workflow Core PP 28/2024 tobacco compliance (${tobaccoCheck.decision})`),
        ...working.auditTrail,
      ],
    };
    return { ok: true, session: blockedSession };
  }

  // Chronological user text for budget ceiling (latest wins), unrealistic check, and max-1-round draft trigger
  const userTextChronological = [
    working.problemDescription,
    ...working.messages.filter((m) => m.role === 'user').map((m) => m.content),
  ].join('\n');
  const latestBudgetCeiling = extractBudgetCeilingFromText(userTextChronological);
  const unrealisticCheck = detectUnrealisticBrief(userTextChronological);
  const priorAssistantTurns = working.messages.filter((m) => m.role === 'assistant').length;
  const mustProduceDraftPlan =
    !unrealisticCheck.unrealistic &&
    (priorAssistantTurns >= 1 || hasSufficientBriefForImmediateDraft(userTextChronological));

  params.onPhaseChange?.('understanding');
  const query = `${working.title} ${working.problemDescription} ${trimmedMsg}`;
  params.onPhaseChange?.('retrieving_knowledge');
  const { assembled, combinedBlock } = await gatherKnowledgeBlocks({ ...params, session: working }, query);

  const sysPrompt = buildDiscoverySystemPrompt(params.lang, {
    mustProduceDraftPlan,
    budgetCeilingIdr: latestBudgetCeiling,
    isUnrealisticBrief: unrealisticCheck.unrealistic,
    unrealisticReasons: unrealisticCheck.reasons,
  });

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: tobaccoCheck.promptGuardrail ? `${sysPrompt}\n\n${tobaccoCheck.promptGuardrail}` : sysPrompt,
    },
    {
      role: 'user',
      content: `${buildSessionContextSummary(working)}\n\nLatest User Input:\n${trimmedMsg || working.problemDescription}\n\n${combinedBlock}`,
    },
  ];

  params.onPhaseChange?.('analyzing');
  const parsedRes = await callAndParseWithRepair<DiscoveryOut>({
    caller,
    requestPrefix: 'arahkan-disc',
    messages,
    aiSettings: params.aiSettings,
    temperature: 0.35,
    validate: (p) => {
      if (!p || typeof p.assistantReply !== 'string' || !p.assistantReply.trim()) {
        return 'Discovery JSON missing assistantReply';
      }
      if (unrealisticCheck.unrealistic) {
        const opts = (p.concreteOptions || []).filter((o) => o && o.title && o.scope);
        if (opts.length < 2) {
          return 'Unrealistic brief requires at least 2 concreteOptions in JSON';
        }
      }
      if (mustProduceDraftPlan) {
        const dp = p.draftPlan;
        if (
          !dp ||
          !dp.tujuan ||
          !dp.bigIdea ||
          !Array.isArray(dp.kegiatan) ||
          dp.kegiatan.length === 0 ||
          !Array.isArray(dp.budgetBreakdown) ||
          dp.budgetBreakdown.length === 0
        ) {
          return 'Actionable draftPlan missing required fields (tujuan, bigIdea, kegiatan, budgetBreakdown)';
        }
      } else if (!unrealisticCheck.unrealistic) {
        const validQs = (p.guidedQuestions || []).filter((q) => q && typeof q.question === 'string' && q.question.trim().length >= 5);
        if (validQs.length === 0) {
          return 'Discovery JSON missing valid guidedQuestions';
        }
      }
      return null;
    },
  });

  if (!parsedRes.ok) {
    params.onPhaseChange?.('error', parsedRes.error);
    return { ok: false, session: params.session, error: parsedRes.error };
  }
  params.onPhaseChange?.('validating');
  const parsed = parsedRes.data;

  // Assemble final assistantReply with deterministically budget-capped draftPlan & concreteOptions
  let finalReply = parsed.assistantReply?.trim() || 'Discovery updated.';
  if (parsed.concreteOptions && parsed.concreteOptions.length >= 2 && !/Opsi\s+2:/i.test(finalReply)) {
    finalReply += formatConcreteOptionsBlock(parsed.concreteOptions, params.lang);
  }
  if (parsed.draftPlan && parsed.draftPlan.tujuan && parsed.draftPlan.bigIdea) {
    // Always append the deterministically budget-verified 7-section draft block so total <= ceiling is guaranteed
    finalReply += formatVerifiedDraftPlanBlock(parsed.draftPlan, latestBudgetCeiling, params.lang);
  }

  const ts2 = new Date().toISOString();
  const newFacts: ArahkanFactItem[] = [
    ...(parsed.extractedFacts || []).map((f) => ({
      id: uid(),
      kind: 'fact' as const,
      label: f.label || 'Fact',
      detail: f.detail || '',
      status: 'confirmed' as const,
      source: f.source || 'User Input',
      createdAt: ts2,
    })),
    ...(parsed.observations || []).map((o) => ({
      id: uid(),
      kind: 'observation' as const,
      label: o.label || 'Observation',
      detail: o.detail || '',
      status: 'proposed' as const,
      source: 'ARAHKAN AI Observation',
      createdAt: ts2,
    })),
    ...(parsed.assumptions || []).map((a) => ({
      id: uid(),
      kind: 'assumption' as const,
      label: a.label || 'Assumption',
      detail: a.detail || '',
      status: 'assumption' as const,
      source: 'ARAHKAN AI Assumption',
      createdAt: ts2,
    })),
    ...(parsed.missingInformation || []).map((m) => ({
      id: uid(),
      kind: 'missing_info' as const,
      label: m.label || 'Missing Information',
      detail: m.detail || '',
      status: 'needs_confirmation' as const,
      source: 'Discovery Gap Analysis',
      createdAt: ts2,
    })),
  ];

  const newQuestions: GuidedQuestion[] = (parsed.guidedQuestions || []).map((q) => ({
    id: uid(),
    topic: q.topic || 'Context',
    question: q.question || '',
    reason: q.reason || '',
    priority: q.priority === 'critical' || q.priority === 'optional' ? q.priority : 'important',
    answered: false,
    createdAt: ts2,
  }));

  const updated: ArahkanSession = {
    ...working,
    problemCategory: parsed.problemCategory?.trim() || working.problemCategory,
    updatedAt: ts2,
    facts: mergeUniqueFacts(working.facts, newFacts),
    guidedQuestions: mergeUniqueQuestions(working.guidedQuestions, newQuestions),
    messages: [
      ...working.messages,
      {
        id: uid(),
        role: 'assistant',
        content: finalReply,
        ts: ts2,
        stage: working.currentStage,
        sourceReferences: assembled.context.sourceReferences,
      },
    ],
    sourceReferences: assembled.context.sourceReferences,
    conflicts: assembled.context.conflicts,
    auditTrail: [
      createAuditEvent(working.currentStage, 'agent', `Discovery turn completed (+${newFacts.length} items, +${newQuestions.length} guided questions)`),
      ...working.auditTrail,
    ],
  };

  return { ok: true, session: updated };
}

/* ========================= 2. SITUATION ANALYSIS ========================= */
export async function runArahkanAnalysis(
  params: ArahkanAiContextParams,
): Promise<{ ok: boolean; session: ArahkanSession; error?: string }> {
  const caller = params.llmCall ?? defaultLlmCaller;
  const s = params.session;
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: [s.title, s.problemDescription, ...s.messages.map((m) => m.content)].join('\n'),
    companyKnowledge: params.companyKnowledge,
    activeCompanyId: s.companyId,
    lang: params.lang,
  });
  if (tobaccoCheck.blocked && tobaccoCheck.refusalMessage) {
    return { ok: false, session: s, error: tobaccoCheck.refusalMessage };
  }
  params.onPhaseChange?.('understanding');
  const query = `${s.title} ${s.problemCategory} ${s.problemDescription} situation analysis framework audience`;
  params.onPhaseChange?.('retrieving_knowledge');
  const { assembled, combinedBlock } = await gatherKnowledgeBlocks(params, query);

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: tobaccoCheck.promptGuardrail
        ? `${buildAnalysisSystemPrompt(params.lang)}\n\n${tobaccoCheck.promptGuardrail}`
        : buildAnalysisSystemPrompt(params.lang),
    },
    { role: 'user', content: `${buildSessionContextSummary(s)}\n\n${combinedBlock}` },
  ];

  interface RawAnalysisOut extends Partial<SituationAnalysis> {
    campaignNecessity?: string;
    decisionRationale?: string;
    supportingEvidence?: string[];
    unresolvedQuestions?: string[];
    readinessPrerequisites?: string[];
  }

  params.onPhaseChange?.('analyzing');
  const parsedRes = await callAndParseWithRepair<RawAnalysisOut>({
    caller,
    requestPrefix: 'arahkan-anl',
    messages,
    aiSettings: params.aiSettings,
    temperature: 0.3,
    validate: (p) => (!p || !String(p.problemStatement || '').trim() ? 'Analysis JSON missing problemStatement' : null),
  });

  if (!parsedRes.ok) {
    params.onPhaseChange?.('error', parsedRes.error);
    return { ok: false, session: s, error: parsedRes.error };
  }
  params.onPhaseChange?.('validating');
  const raw = parsedRes.data;

  const now = new Date().toISOString();

  // Normalize Campaign Necessity Gate (AI recommendation ONLY — ALWAYS draft, NEVER auto-approved!)
  const rawNecessity = String(raw.campaignNecessity || '').trim().toLowerCase();
  const normalizedNecessity: CampaignNecessityDecision =
    rawNecessity === 'yes' || rawNecessity === 'no' || rawNecessity === 'not_yet'
      ? rawNecessity
      : /non[- ]?campaign|process|operational|capacity/i.test(raw.recommendedInterventionType || '')
        ? 'no'
        : 'not_yet';

  const campaignNecessityGate: CampaignNecessityGate = {
    campaignNecessity: normalizedNecessity,
    recommendedByAi: normalizedNecessity,
    decisionRationale: String(raw.decisionRationale || raw.interventionRationale || '').trim(),
    supportingEvidence: toStrArr(raw.supportingEvidence),
    unresolvedQuestions: toStrArr(raw.unresolvedQuestions),
    readinessPrerequisites: toStrArr(raw.readinessPrerequisites),
    decisionTimestamp: now,
    assessmentStatus: 'draft',
  };

  // Normalize 10-Dimension Readiness Assessment (guarantee all 10 dimensions present)
  const rawReadinessMap = new Map(
    (Array.isArray(raw.readinessAssessment) ? raw.readinessAssessment : []).map((item) => [
      String(item?.key || '').trim().toLowerCase(),
      item,
    ]),
  );
  const clampReadiness = (v: unknown): ReadinessStatus => {
    const s2 = String(v || '').trim().toUpperCase();
    if (s2 === 'READY' || s2 === 'PARTIALLY_READY' || s2 === 'NOT_READY' || s2 === 'UNKNOWN') return s2;
    return 'UNKNOWN';
  };
  const readinessAssessment: ReadinessDimensionItem[] = READINESS_DIMENSIONS.map((dim) => {
    const found = rawReadinessMap.get(dim.key);
    return {
      key: dim.key,
      label: params.lang === 'id' ? dim.labelId : dim.labelEn,
      status: clampReadiness(found?.status),
      evidence: String(found?.evidence || '').trim(),
      missingRequirements: toStrArr(found?.missingRequirements),
      updatedBy: 'ai',
    };
  });

  const analysis: SituationAnalysis = {
    situationSummary: raw.situationSummary || '',
    problemStatement: raw.problemStatement || s.problemDescription,
    problemCategory: raw.problemCategory || s.problemCategory,
    recommendedInterventionType: raw.recommendedInterventionType || 'Marketing Strategy',
    interventionRationale: raw.interventionRationale || '',
    marketingVsNonMarketingAnalysis: raw.marketingVsNonMarketingAnalysis || raw.interventionRationale || '',
    campaignNecessityGate,
    readinessAssessment,
    rootCauseHypotheses: (raw.rootCauseHypotheses || []).map((r) => ({
      hypothesis: r.hypothesis || '',
      evidence: r.evidence || '',
      status: clampAiStatus(r.status, 'assumption'),
    })),
    opportunities: (raw.opportunities || []).map((o) => ({
      item: o.item || '',
      status: clampAiStatus(o.status, 'proposed'),
    })),
    risks: (raw.risks || []).map((r) => ({
      item: r.item || '',
      mitigation: r.mitigation || '',
      status: clampAiStatus(r.status, 'proposed'),
    })),
    selectedFrameworks: (raw.selectedFrameworks || []).map((fw) => ({
      name: fw.name || '',
      whyThisFramework: fw.whyThisFramework || '',
      whatItAnalyzes: fw.whatItAnalyzes || '',
      requiredInformation: fw.requiredInformation || '',
      limitations: fw.limitations || '',
      resultingInsight: fw.resultingInsight || '',
    })),
    audienceInsights: raw.audienceInsights
      ? {
          segments: toStrArr(raw.audienceInsights.segments),
          needsAndPainPoints: toStrArr(raw.audienceInsights.needsAndPainPoints),
          purchaseMotivations: toStrArr(raw.audienceInsights.purchaseMotivations),
          decisionFactors: toStrArr(raw.audienceInsights.decisionFactors),
          journeyNotes: String(raw.audienceInsights.journeyNotes || ''),
          status: clampAiStatus(raw.audienceInsights.status, 'proposed'),
        }
      : undefined,
    limitationsNote:
      raw.limitationsNote ||
      (assembled.context.missingCompanyInformation.length
        ? assembled.context.missingCompanyInformation.join(' ')
        : 'Analysis reflects currently available information.'),
    generatedAt: now,
    sourceReferences: assembled.context.sourceReferences,
    conflicts: assembled.context.conflicts,
  };

  const updated: ArahkanSession = {
    ...s,
    problemCategory: analysis.problemCategory,
    status: s.status === 'approved' ? 'approved' : 'analysis',
    currentStage: 'A_analyze',
    updatedAt: now,
    analysis,
    campaignNecessityGate,
    readinessAssessment,
    sourceReferences: assembled.context.sourceReferences,
    conflicts: assembled.context.conflicts,
    auditTrail: [
      createAuditEvent(
        'A_analyze',
        'agent',
        `Situation Analysis generated (Campaign Necessity: ${campaignNecessityGate.campaignNecessity.toUpperCase()} [draft], Intervention: ${analysis.recommendedInterventionType}, Frameworks: ${analysis.selectedFrameworks.map((f) => f.name).join(', ')})`,
      ),
      ...s.auditTrail,
    ],
  };

  return { ok: true, session: updated };
}

/* ========================= 3. STRATEGIC DEVELOPMENT ========================= */
export async function runArahkanStrategy(
  params: ArahkanAiContextParams,
): Promise<{ ok: boolean; session: ArahkanSession; error?: string }> {
  const caller = params.llmCall ?? defaultLlmCaller;
  const s = params.session;
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: [s.title, s.problemDescription, ...s.messages.map((m) => m.content)].join('\n'),
    companyKnowledge: params.companyKnowledge,
    activeCompanyId: s.companyId,
    lang: params.lang,
  });
  if (tobaccoCheck.blocked && tobaccoCheck.refusalMessage) {
    return { ok: false, session: s, error: tobaccoCheck.refusalMessage };
  }
  params.onPhaseChange?.('understanding');
  const query = `${s.title} ${s.problemCategory} ${s.analysis?.recommendedInterventionType || ''} strategy alternatives KPI action plan`;
  params.onPhaseChange?.('retrieving_knowledge');
  const { assembled, combinedBlock } = await gatherKnowledgeBlocks(params, query);

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: tobaccoCheck.promptGuardrail
        ? `${buildStrategySystemPrompt(params.lang)}\n\n${tobaccoCheck.promptGuardrail}`
        : buildStrategySystemPrompt(params.lang),
    },
    { role: 'user', content: `${buildSessionContextSummary(s)}\n\n${combinedBlock}` },
  ];

  params.onPhaseChange?.('reasoning');
  const parsedRes = await callAndParseWithRepair<Partial<StrategyDevelopmentResult>>({
    caller,
    requestPrefix: 'arahkan-str',
    messages,
    aiSettings: params.aiSettings,
    temperature: 0.35,
    validate: (p) => (!p || !Array.isArray(p.options) || p.options.length === 0 ? 'Strategy JSON missing options[]' : null),
  });

  if (!parsedRes.ok) {
    params.onPhaseChange?.('error', parsedRes.error);
    return { ok: false, session: s, error: parsedRes.error };
  }
  params.onPhaseChange?.('validating');
  const raw = parsedRes.data;

  const now = new Date().toISOString();
  const options: StrategyOption[] = (raw.options || []).map((opt, idx) => ({
    id: opt.id || `opt-${idx + 1}-${uid().slice(0, 6)}`,
    tier:
      opt.tier === 'recommended' || opt.tier === 'alternative_a' || opt.tier === 'alternative_b'
        ? opt.tier
        : idx === 0
          ? 'recommended'
          : idx === 1
            ? 'alternative_a'
            : 'alternative_b',
    title: opt.title || `Strategy Option ${idx + 1}`,
    interventionType: opt.interventionType || s.analysis?.recommendedInterventionType || 'Marketing Strategy',
    positioningOrDirection: opt.positioningOrDirection || '',
    keyMessages: Array.isArray(opt.keyMessages) ? opt.keyMessages : [],
    channelStrategy: Array.isArray(opt.channelStrategy) ? opt.channelStrategy : [],
    strategicRationale: opt.strategicRationale || '',
    expectedOutcome: opt.expectedOutcome || '',
    requiredResources: opt.requiredResources || 'NEEDS_CONFIRMATION',
    advantages: Array.isArray(opt.advantages) ? opt.advantages : [],
    limitations: Array.isArray(opt.limitations) ? opt.limitations : [],
    risks: Array.isArray(opt.risks) ? opt.risks : [],
    dependencies: Array.isArray(opt.dependencies) ? opt.dependencies : [],
    measurementApproach: opt.measurementApproach || '',
    // Governance: AI options are ALWAYS proposed until user explicitly approves a decision
    status: 'proposed',
  }));

  const strategy: StrategyDevelopmentResult = {
    objectives: (raw.objectives || []).map((o) => ({
      id: uid(),
      group: o.group === 'brand' || o.group === 'marketing' ? o.group : 'business',
      objective: o.objective || '',
      priority: o.priority === 'High' || o.priority === 'Low' ? o.priority : 'Medium',
      timeHorizon: o.timeHorizon || 'NEEDS_CONFIRMATION',
      constraints: o.constraints || 'NEEDS_CONFIRMATION',
      status: clampAiStatus(o.status, 'proposed'),
    })),
    options,
    kpis: (raw.kpis || []).map((k) => {
      const name = String(k.name || '').trim();
      const rawTarget = String(k.target || '').trim();
      const rawBench = String((k as { proposedBenchmark?: string }).proposedBenchmark || '').trim();
      const targetIsUnconfirmed = !rawTarget || /NEEDS_CONFIRMATION/i.test(rawTarget);
      const userConfirmedTarget = !targetIsUnconfirmed && hasConfirmedNumericTargetInFacts(s, rawTarget);

      // Governance (AQ-02): If user did not provide a confirmed numeric target, keep target = NEEDS_CONFIRMATION
      // and preserve any AI-suggested numeric benchmark transparently in `proposedBenchmark`.
      let finalTarget = 'NEEDS_CONFIRMATION';
      let proposedBenchmark = rawBench || undefined;
      if (userConfirmedTarget) {
        finalTarget = rawTarget;
      } else if (!targetIsUnconfirmed) {
        proposedBenchmark = proposedBenchmark || rawTarget;
        finalTarget = 'NEEDS_CONFIRMATION';
      }

      return {
        id: uid(),
        group: classifyArahkanKpiGroup(k.group, name),
        name,
        definition: String((k as { definition?: string }).definition || '').trim() || undefined,
        requiredData: String((k as { requiredData?: string }).requiredData || '').trim() || undefined,
        baseline: k.baseline || 'NEEDS_CONFIRMATION',
        target: finalTarget,
        ...(proposedBenchmark ? { proposedBenchmark } : {}),
        unit: k.unit || '',
        measurementMethod: k.measurementMethod || 'NEEDS_CONFIRMATION',
        dataSource: k.dataSource || 'NEEDS_CONFIRMATION',
        attributionLimitations: k.attributionLimitations || '',
        status: userConfirmedTarget ? clampAiStatus(k.status, 'proposed') : 'needs_confirmation',
      };
    }),
    actionPlan: (raw.actionPlan || []).map((a) => ({
      id: uid(),
      title: a.title || '',
      description: a.description || '',
      priority: a.priority === 'High' || a.priority === 'Low' ? a.priority : 'Medium',
      dependencies: Array.isArray(a.dependencies) ? a.dependencies : [],
      requiredResources: a.requiredResources || 'NEEDS_CONFIRMATION',
      budgetConsideration: a.budgetConsideration || 'NEEDS_CONFIRMATION',
      recommendedTimeline: a.recommendedTimeline || 'NEEDS_CONFIRMATION',
      executionRisks: Array.isArray(a.executionRisks) ? a.executionRisks : [],
      status: 'proposed',
    })),
    budgetConsiderations: raw.budgetConsiderations || 'NEEDS_CONFIRMATION',
    evaluationFramework: {
      evaluationMethod: String(raw.evaluationFramework?.evaluationMethod || ''),
      reviewCadence: String(raw.evaluationFramework?.reviewCadence || 'Monthly'),
      performanceIndicators: toStrArr(raw.evaluationFramework?.performanceIndicators),
      riskMonitoring: toStrArr(raw.evaluationFramework?.riskMonitoring),
      adjustmentCriteria: toStrArr(raw.evaluationFramework?.adjustmentCriteria),
      strategicAlternativesNote: String(raw.evaluationFramework?.strategicAlternativesNote || ''),
      status: 'proposed',
    },
    generatedAt: now,
    sourceReferences: assembled.context.sourceReferences,
  };

  const updated: ArahkanSession = {
    ...s,
    status: s.status === 'approved' ? 'approved' : 'strategy_development',
    currentStage: 'H_highlight',
    updatedAt: now,
    strategy,
    sourceReferences: assembled.context.sourceReferences,
    auditTrail: [
      createAuditEvent(
        'H_highlight',
        'agent',
        `Strategic Development completed (${options.length} strategy options, ${strategy.kpis.length} KPIs, ${strategy.actionPlan.length} initiatives)`,
      ),
      ...s.auditTrail,
    ],
  };

  return { ok: true, session: updated };
}
