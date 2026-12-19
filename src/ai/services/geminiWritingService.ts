import { AiSettings, KnowledgeChunk, KnowledgeCitation, KnowledgeDoc, Lang, Project } from '../../types';
import { retrieveKnowledge, trimAtBoundary } from '../knowledge/rag';
import {
  AiFieldContextKey,
  WritingMode,
  buildSystemPrompt,
  buildUserPrompt,
  normalizeWritingMode,
} from '../prompts';
import {
  AiGenerateResult,
  DEFAULT_GEMINI_MODEL,
  resolveWritingLang,
} from '../service';
import { GeminiReasoningService, normalizeGeminiModelName, resolveGeminiConfig } from './geminiReasoningService';

/**
 * GeminiWritingService — Centralized Gemini-powered Writing Assistant.
 *
 * Uses GeminiReasoningService (gemini-2.5-flash by default) for text improvement,
 * rewriting, grammar correction, professional business language, shortening/expanding,
 * and Indonesian <-> English translation while strictly preserving original facts,
 * numbers, dates, names, KPIs, and budgets.
 */

export interface FactPreservationCheck {
  preserved: boolean;
  missingNumbers: string[];
  missingDates: string[];
  addedNumbers: string[];
  addedDates: string[];
  semanticDriftTerms: string[];
  warnings: string[];
}

export interface WritingImproveResult extends AiGenerateResult {
  provider: 'gemini';
  mode: Exclude<WritingMode, 'concise'>;
  /** Optional short limitation note if the model indicated missing source information */
  note?: string;
  /** Deterministic verification that original numerical values & dates remained intact */
  factCheck?: FactPreservationCheck;
  /** Read-only internal Knowledge Library sections used as supporting context */
  knowledgeCitations?: KnowledgeCitation[];
}

const DATE_TOKEN_RE =
  /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s*[–—-]\s*\d{1,2}\s+(?:jan(?:uari|uary)?|feb(?:ruari|ruary)?|mar(?:et|ch)?|apr(?:il)?|mei|may|jun(?:i|e)?|jul(?:i|y)?|agu(?:stus)?|aug(?:ust)?|sep(?:tember)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|des(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?|\d{1,2}\s+(?:jan(?:uari|uary)?|feb(?:ruari|ruary)?|mar(?:et|ch)?|apr(?:il)?|mei|may|jun(?:i|e)?|jul(?:i|y)?|agu(?:stus)?|aug(?:ust)?|sep(?:tember)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|des(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?)\b/gi;

const NUMBER_TOKEN_RE =
  /(?:Rp\.?\s*\d[\d.,]*(?:\s*(?:juta|jt|ribu|rb|miliar|m))?|\b\d[\d.,]*\s*(?:%|persen|hari|minggu|bulan|tahun|video|videos|reels|clip|clips|foto|photo|photos|design|designs|desain|poster|posters|outlet|outlets|menu|menus|hero|short|shorts|konten|aset|asset|assets|post|posts|unit|units|orang|pax|views|reach|sales|penjualan|juta|ribu|days|weeks|months|years)\b|\b\d+(?:[.,]\d+)?\b)/gi;

const SEMANTIC_DRIFT_CONCEPTS: { label: string; pattern: RegExp }[] = [
  { label: 'Instagram', pattern: /\binstagram\b/i },
  { label: 'TikTok Shop', pattern: /\btiktok\s+shop\b/i },
  { label: 'TikTok', pattern: /\btiktok\b/i },
  { label: 'YouTube', pattern: /\byoutube\b/i },
  { label: 'Facebook / Meta Ads', pattern: /\b(?:facebook|meta\s+ads|fb\s+ads|ig\s+ads)\b/i },
  { label: 'Google Ads', pattern: /\bgoogle\s+ads\b/i },
  { label: 'LinkedIn', pattern: /\blinkedin\b/i },
  { label: 'Twitter / X', pattern: /\btwitter\b/i },
  { label: 'Videotron', pattern: /\bvideotron\b/i },
  { label: 'Billboard / OOH', pattern: /\b(?:billboard|baliho|spanduk|ooh)\b/i },
  { label: 'Television / TV', pattern: /\b(?:televisi|television|tv\s+(?:ads?|commercials?|spots?))\b/i },
  { label: 'Radio', pattern: /\bradio(?:\s+(?:ads?|spots?|iklan))?\b/i },
  { label: 'Podcast', pattern: /\bpodcast\b/i },
  { label: 'WhatsApp', pattern: /\bwhatsapp\b/i },
  { label: 'Email / Newsletter', pattern: /\b(?:email\s+marketing|newsletter|edm)\b/i },
  { label: 'SEO / SEM', pattern: /\b(?:seo|sem)\b/i },
  { label: 'Influencer / KOL / Endorsement', pattern: /\b(?:influencer|influencers|kol|kols|endorse|endorsement|endorsements|selebgram|creator\s+seeding)\b/i },
  { label: 'Bazaar / Offline Expo / Pop-up', pattern: /\b(?:bazaar|expo|pop-up\s+(?:booth|store|event)|roadshow)\b/i },
  { label: 'Discount / Voucher / Cashback', pattern: /\b(?:diskon|discount|discounts|voucher|vouchers|cashback|promo\s+code|kupon)\b/i },
  { label: 'Giveaway / Contest', pattern: /\bgiveaway\b/i },
  { label: 'Affiliate Marketing', pattern: /\b(?:affiliate|afiliasi)\b/i },
  { label: 'Flash Sale / Bundling', pattern: /\b(?:flash\s+sale|bundling|bundle\s+promo)\b/i },
  { label: 'Press Conference / PR Event', pattern: /\b(?:press\s+conference|konferensi\s+pers|media\s+gathering)\b/i },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MONTH_CANON: [RegExp, string][] = [
  [/\bjanuari\b|\bjan\b/g, 'january'],
  [/\bfebruari\b|\bfeb\b/g, 'february'],
  [/\bmaret\b|\bmar\b/g, 'march'],
  [/\bapr\b/g, 'april'],
  [/\bmei\b/g, 'may'],
  [/\bjuni\b|\bjun\b/g, 'june'],
  [/\bjuli\b|\bjul\b/g, 'july'],
  [/\bagustus\b|\bagu\b|\baug\b/g, 'august'],
  [/\bsep\b/g, 'september'],
  [/\boktober\b|\bokt\b|\boct\b/g, 'october'],
  [/\bnov\b/g, 'november'],
  [/\bdesember\b|\bdes\b|\bdec\b/g, 'december'],
];

function normalizeDateToken(token: string): string {
  let s = token
    .toLowerCase()
    .replace(/\s*[–—-]\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, canon] of MONTH_CANON) s = s.replace(re, canon);
  return s;
}

function normalizeNumericDigits(token: string): string {
  return token
    .toLowerCase()
    .replace(/rp\.?\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCoreDigits(token: string): string {
  const m = token.match(/\d[\d.,]*/);
  return m ? m[0].replace(/[.,]+$/, '') : '';
}

function stripLeadingListNumbers(text: string): string {
  return text.replace(/^[ \t]*\d+[.)]\s+/gm, '');
}

function removeDateTokens(text: string, dates: string[]): string {
  let cleaned = text;
  for (const d of dates) {
    cleaned = cleaned.replace(new RegExp(escapeRegex(d), 'gi'), ' ');
  }
  return cleaned;
}

function containsBoundedDigits(haystack: string, haystackNoSep: string, digits: string): boolean {
  const re = new RegExp(`(?<!\\d)${escapeRegex(digits)}(?!\\d)`);
  if (re.test(haystack)) return true;
  const plain = digits.replace(/[.,]/g, '');
  if (!plain) return false;
  const rePlain = new RegExp(`(?<!\\d)${escapeRegex(plain)}(?!\\d)`);
  return rePlain.test(haystackNoSep);
}

export function detectSemanticDrift(originalText: string, revisedText: string): string[] {
  const drift: string[] = [];
  for (const concept of SEMANTIC_DRIFT_CONCEPTS) {
    if (concept.pattern.test(revisedText) && !concept.pattern.test(originalText)) {
      drift.push(concept.label);
    }
  }
  return drift;
}

/**
 * Deterministically verifies:
 * 1. Numbers, currency values, percentages, counts, and dates/ranges in `originalText` were NOT dropped/altered.
 * 2. Brand-new unsolicited numbers/currency/dates were NOT fabricated in `revisedText`.
 * 3. Unsolicited new strategic channels/tactics/mechanics were NOT introduced in `revisedText`.
 */
export function verifyWritingFactPreservation(
  originalText: string,
  revisedText: string,
  lang: Lang = 'id',
): FactPreservationCheck {
  const orig = originalText || '';
  const rev = revisedText || '';

  const origDates = Array.from(new Set((orig.match(DATE_TOKEN_RE) || []).map((d) => d.trim())));
  const revDates = Array.from(new Set((rev.match(DATE_TOKEN_RE) || []).map((d) => d.trim())));

  const normOrigDates = origDates.map(normalizeDateToken);
  const normRevDates = revDates.map(normalizeDateToken);

  const missingDates = origDates.filter((d) => {
    const nd = normalizeDateToken(d);
    return !normRevDates.some((rd) => rd === nd || rd.includes(nd));
  });

  const addedDates = revDates.filter((d) => {
    const nd = normalizeDateToken(d);
    return !normOrigDates.some((od) => od === nd || od.includes(nd));
  });

  const origStripped = stripLeadingListNumbers(removeDateTokens(orig, origDates));
  const revStripped = stripLeadingListNumbers(removeDateTokens(rev, revDates));
  const origLower = origStripped.toLowerCase();
  const origNoSep = origLower.replace(/[.,]/g, '');
  const revLower = revStripped.toLowerCase();
  const revNoSep = revLower.replace(/[.,]/g, '');

  const origNums = Array.from(new Set((origStripped.match(NUMBER_TOKEN_RE) || []).map((n) => n.trim())));
  const revNums = Array.from(new Set((revStripped.match(NUMBER_TOKEN_RE) || []).map((n) => n.trim())));

  const missingNumbers = origNums.filter((tok) => {
    const norm = normalizeNumericDigits(tok);
    const digits = extractCoreDigits(norm);
    if (!digits) return false;
    return !containsBoundedDigits(revLower, revNoSep, digits);
  });

  const addedNumbers = revNums.filter((tok) => {
    const norm = normalizeNumericDigits(tok);
    const digits = extractCoreDigits(norm);
    if (!digits) return false;
    return !containsBoundedDigits(origLower, origNoSep, digits);
  });

  const semanticDriftTerms = detectSemanticDrift(orig, rev);

  const warnings: string[] = [];
  if (missingNumbers.length) {
    warnings.push(
      lang === 'id'
        ? `Periksa angka/nilai asli yang mungkin berubah atau hilang: ${missingNumbers.join(', ')}`
        : `Check original numbers/figures that may have changed or been omitted: ${missingNumbers.join(', ')}`,
    );
  }
  if (missingDates.length) {
    warnings.push(
      lang === 'id'
        ? `Periksa tanggal asli yang mungkin berubah atau hilang: ${missingDates.join(', ')}`
        : `Check original dates that may have changed or been omitted: ${missingDates.join(', ')}`,
    );
  }
  if (addedNumbers.length) {
    warnings.push(
      lang === 'id'
        ? `Terdeteksi angka baru yang tidak ada di teks asli (potensi fabrikasi): ${addedNumbers.join(', ')}`
        : `New numerical figures detected that were not in the original text (possible fabrication): ${addedNumbers.join(', ')}`,
    );
  }
  if (addedDates.length) {
    warnings.push(
      lang === 'id'
        ? `Terdeteksi tanggal baru yang tidak ada di teks asli (potensi fabrikasi): ${addedDates.join(', ')}`
        : `New dates detected that were not in the original text (possible fabrication): ${addedDates.join(', ')}`,
    );
  }
  if (semanticDriftTerms.length) {
    warnings.push(
      lang === 'id'
        ? `AI menambahkan taktik/kanal baru di luar teks sumber: ${semanticDriftTerms.join(', ')}`
        : `AI introduced unsolicited new channels/tactics not present in the original text: ${semanticDriftTerms.join(', ')}`,
    );
  }

  return {
    preserved:
      missingNumbers.length === 0 &&
      missingDates.length === 0 &&
      addedNumbers.length === 0 &&
      addedDates.length === 0 &&
      semanticDriftTerms.length === 0,
    missingNumbers,
    missingDates,
    addedNumbers,
    addedDates,
    semanticDriftTerms,
    warnings,
  };
}

export function splitRevisionAndNote(rawText: string): { text: string; note?: string } {
  const trimmed = String(rawText || '').trim();
  const m = trimmed.match(/\n*\s*\[(?:Note|Catatan)\s*:\s*([^\]]+)\]\s*$/i);
  if (!m) return { text: trimmed };
  const text = trimmed.slice(0, m.index).trim();
  const note = m[1].trim();
  return { text: text || trimmed, note: note || undefined };
}

export function buildWritingProjectContext(project?: Project): string {
  if (!project) return '';
  const lines: string[] = [];
  if (project.name) lines.push(`Project: ${project.name}`);
  if (project.department) lines.push(`Department: ${project.department}`);
  if (project.owner) lines.push(`Owner: ${project.owner}`);
  if (project.assessment?.audience) lines.push(`Audience: ${project.assessment.audience.slice(0, 180)}`);
  if (project.assessment?.objective) lines.push(`Objective: ${project.assessment.objective.slice(0, 220)}`);
  if (project.proposal?.startDate && project.proposal?.endDate) {
    lines.push(`Timeline: ${project.proposal.startDate} to ${project.proposal.endDate}`);
  }
  if (project.assessment?.kpis?.length) {
    const kpiSummary = project.assessment.kpis
      .slice(0, 5)
      .map((k) => `${k.name}${k.target != null ? ` (${k.target} ${k.unit})` : ''}`)
      .join('; ');
    if (kpiSummary) lines.push(`KPIs: ${kpiSummary}`);
  }
  const ceiling = project.proposal?.facts?.budgetCeiling;
  if (ceiling && ceiling > 0) {
    lines.push(`Budget Ceiling: Rp${ceiling.toLocaleString('id-ID')}`);
  }
  return lines.join('\n');
}

function formatWritingKnowledgeContext(
  snippets: { title: string; heading: string; content: string }[],
  maxChunkChars = 1000,
): string {
  if (!snippets.length) return '';
  return snippets
    .map((s, i) => `[${i + 1}] ${s.title} — ${s.heading}:\n${trimAtBoundary(s.content, maxChunkChars)}`)
    .join('\n\n');
}

/**
 * Invokes centralized GeminiReasoningService (gemini-2.5-flash) for single-field writing improvement tasks.
 * Never mutates project state and never falls back to any local runtime.
 */
export async function improveWritingWithGemini(params: {
  requestId: string;
  text: string;
  mode: WritingMode;
  fieldContext: AiFieldContextKey;
  aiSettings: AiSettings;
  appLang: Lang;
  project?: Project;
  knowledgeDocs?: KnowledgeDoc[];
  knowledgeChunks?: KnowledgeChunk[];
  onChunk?: (partialText: string) => void;
}): Promise<WritingImproveResult> {
  const normalizedMode = normalizeWritingMode(params.mode);
  const language = resolveWritingLang(params.aiSettings, params.appLang);
  const cfg = resolveGeminiConfig(params.aiSettings);
  const model = normalizeGeminiModelName(cfg.model || DEFAULT_GEMINI_MODEL);

  if (!params.text?.trim()) {
    return {
      ok: false,
      provider: 'gemini',
      mode: normalizedMode,
      model,
      code: 'GENERATION_ERROR',
      detail: 'Empty input text',
    };
  }

  const projectContext = buildWritingProjectContext(params.project);
  let knowledgeContext = '';
  let knowledgeCitations: KnowledgeCitation[] | undefined;

  if (params.knowledgeDocs?.length) {
    try {
      const ragQuery = `${params.fieldContext.replace(/_/g, ' ')} ${params.project?.name || ''} ${params.text.slice(0, 220)}`;
      const kb = await retrieveKnowledge(
        ragQuery,
        params.knowledgeDocs,
        params.knowledgeChunks || [],
        params.aiSettings,
        2,
        `writing:${params.project?.id || 'global'}`,
      );
      if (kb.items.length) {
        const writingChunkLimit = Math.min(1200, Math.max(600, params.aiSettings.ragMaxChunkChars ?? 1000));
        knowledgeContext = formatWritingKnowledgeContext(
          kb.items.map((it) => ({
            title: it.chunk.docTitle,
            heading: it.chunk.headingPath,
            content: it.chunk.content,
          })),
          writingChunkLimit,
        );
        knowledgeCitations = kb.citations;
      }
    } catch {
      // Non-fatal
    }
  }

  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt({
    text: params.text,
    mode: normalizedMode,
    fieldContext: params.fieldContext,
    language,
    tone: params.aiSettings.tone,
    projectContext,
    knowledgeContext,
  });

  const temperature = normalizedMode === 'simplify' || normalizedMode === 'improve' ? 0.25 : 0.35;

  const rawRes = await GeminiReasoningService.reason({
    requestId: params.requestId,
    aiSettings: params.aiSettings,
    modelOverride: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    stream: Boolean(params.onChunk),
    numPredict: 2048,
    temperature,
    onChunk: params.onChunk,
  });

  if (!rawRes.ok) {
    return {
      ok: false,
      provider: 'gemini',
      mode: normalizedMode,
      model,
      code: rawRes.code,
      detail: rawRes.detail,
    };
  }

  const { text, note } = splitRevisionAndNote(rawRes.text || '');
  const factCheck = verifyWritingFactPreservation(params.text, text, language);

  return {
    ok: true,
    provider: 'gemini',
    mode: normalizedMode,
    model: rawRes.model || model,
    text,
    note,
    factCheck,
    knowledgeCitations,
    metrics: rawRes.metrics,
  };
}

export const GeminiWritingService = {
  provider: 'gemini' as const,
  improve: improveWritingWithGemini,
  checkStatus: GeminiReasoningService.checkStatus,
  verifyFactPreservation: verifyWritingFactPreservation,
  detectSemanticDrift,
  splitRevisionAndNote,
};
