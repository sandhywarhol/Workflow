import {
  BudgetAllocationSpec,
  DataAuthorityLevel,
  DataStatus,
  FactClarification,
  FieldChangeRecord,
  FieldProvenanceEntry,
  KeyDateKey,
  KpiCategory,
  KpiSpec,
  PicAssignment,
  Priority,
  Project,
  ProjectFacts,
  StructuredDeliverable,
  TalentGroup,
  TeamRoleCategory,
  TeamRoleSpec,
} from '../../types';
import { MONTH_MAP, isValidIsoDate, parseDateToken } from '../scheduler/engine';
import { addDays } from '../../calc';
import {
  migrateClarificationState,
  reopenClarificationOnContradiction,
  resolveClarificationRecord,
  syncTrackerFromClarifications,
} from './clarificationState';

/**
 * STRUCTURED FACT MEMORY
 * Every user message is parsed deterministically into typed facts. Facts are merged additively
 * (never silently overwritten) and stored on Proposal.facts, so later steps (LLM prompt, scheduler,
 * budget, validator, documents) all read the SAME source of truth. Raw user statements are kept verbatim in
 * facts.notes so nothing is ever discarded, even if it could not be parsed.
 */

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

export function emptyFacts(createdOn: string): ProjectFacts {
  return {
    createdOn,
    assignments: [],
    talents: [],
    keyDates: {},
    channels: [],
    equipment: [],
    notes: [],
    clarifications: [],
    changeLog: [],
  };
}

const MONTHS = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .join('|');

/* ---------------- helpers ---------------- */
export function findMoney(line: string): number | undefined {
  const num = (s: string, suffix?: string): number | undefined => {
    const sfx = (suffix || '').toLowerCase();
    let n: number;
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) n = Number(s.replace(/[.,]/g, ''));
    else n = Number(s.replace(',', '.'));
    if (!Number.isFinite(n)) return undefined;
    if (sfx === 'rb' || sfx === 'ribu' || sfx === 'k') n *= 1000;
    else if (sfx === 'juta' || sfx === 'jt') n *= 1_000_000;
    return Math.round(n);
  };
  let m = line.match(/rp\.?\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(rb|ribu|k|juta|jt)?/i);
  if (m) return num(m[1], m[2]);
  m = line.match(/(\d+(?:[.,]\d+)?)\s*(rb|ribu|juta|jt|k)\b/i);
  if (m) return num(m[1], m[2]);
  m = line.match(/\b(\d{1,3}(?:\.\d{3})+)\b/);
  if (m) return num(m[1]);
  return undefined;
}

export function findDates(clause: string, refYear: number): string[] {
  let rest = clause;
  const out: string[] = [];
  // 1. Cross-month ranges first (e.g. "21 December 2026 – 3 January 2027", "21 Des – 3 Jan 2027")
  const crossRe = new RegExp(
    `\\b(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?\\s*(?:-|–|—|s\\/?d|sampai|hingga|to)\\s*(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?`,
    'gi',
  );
  rest = rest.replace(crossRe, (_full, d1Str, m1Str, y1Str, d2Str, m2Str, y2Str) => {
    const mo1 = MONTH_MAP[String(m1Str).toLowerCase()];
    const mo2 = MONTH_MAP[String(m2Str).toLowerCase()];
    let y1 = y1Str ? Number(y1Str) : refYear;
    let y2 = y2Str ? Number(y2Str) : y1;
    if (!y1Str && y2Str && mo1 > mo2) y1 = y2 - 1;
    if (y1Str && !y2Str && mo2 < mo1) y2 = y1 + 1;
    if (!y1Str && !y2Str && mo2 < mo1) y2 = y1 + 1;
    const iso1 = `${y1}-${String(mo1).padStart(2, '0')}-${String(Number(d1Str)).padStart(2, '0')}`;
    const iso2 = `${y2}-${String(mo2).padStart(2, '0')}-${String(Number(d2Str)).padStart(2, '0')}`;
    if (isValidIsoDate(iso1)) out.push(iso1);
    if (isValidIsoDate(iso2)) out.push(iso2);
    return ' ';
  });
  // 2. Same-month ranges (strict \b after month token prevents "3 desain" matching "3 des"!)
  const rangeRe = new RegExp(`\\b(\\d{1,2})\\s*(?:-|–|—|s\\/?d|sampai|hingga|to)\\s*(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?`, 'gi');
  rest = rest.replace(rangeRe, (_full, d1Str, d2Str, mStr, yStr) => {
    const y = yStr ? Number(yStr) : refYear;
    const mo = MONTH_MAP[String(mStr).toLowerCase()];
    const iso1 = `${y}-${String(mo).padStart(2, '0')}-${String(Number(d1Str)).padStart(2, '0')}`;
    const iso2 = `${y}-${String(mo).padStart(2, '0')}-${String(Number(d2Str)).padStart(2, '0')}`;
    if (isValidIsoDate(iso1)) out.push(iso1);
    if (isValidIsoDate(iso2)) out.push(iso2);
    return ' ';
  });
  const re = new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?`, 'gi');
  for (const m of rest.matchAll(re)) {
    const d = parseDateToken(m[0], refYear);
    if (d) out.push(d);
  }
  for (const m of rest.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) if (isValidIsoDate(m[1])) out.push(m[1]);
  return Array.from(new Set(out)).sort();
}

/**
 * Canonical semantic fingerprint for a clarification item so differently-worded questions
 * about the same dates or field map to ONE persistent identity across batches and restarts.
 */
export function buildClarificationSemanticKey(code: string, question: string, dates?: string[]): string {
  const refYear = new Date().getFullYear();
  const sortedDates = Array.from(
    new Set(
      (dates && dates.length ? dates : findDates(question, refYear)).filter((d) => isValidIsoDate(d)),
    ),
  ).sort();
  if (code.startsWith('DATE_UNCLASSIFIED_')) {
    if (sortedDates.length > 0) return `date_role:${sortedDates.join(',')}`;
    const quoted = question.match(/"([^"]+)"/)?.[1] || question;
    return `date_role:${quoted.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48)}`;
  }
  if (/^DATE_[a-zA-Z]+$/.test(code)) {
    return `date_conflict:${code.slice(5)}`;
  }
  if (code.startsWith('CONFLICT_')) {
    return `conflict:${code.slice(9).toLowerCase()}`;
  }
  return `code:${code.toLowerCase()}`;
}

/**
 * Returns true when an ISO date is already accounted for by confirmed project keyDates
 * (either an exact match OR inside a confirmed phase range like Pre-production or Production/Shooting).
 */
export function isDateCoveredByConfirmedFacts(iso: string, facts?: ProjectFacts): boolean {
  if (!iso || !facts?.keyDates) return false;
  const k = facts.keyDates;
  for (const v of Object.values(k)) {
    if (v === iso) return true;
  }
  if (k.prepStart && k.prepEnd && iso >= k.prepStart && iso <= k.prepEnd) return true;
  if (k.shootStart && k.shootEnd && iso >= k.shootStart && iso <= k.shootEnd) return true;
  return false;
}

const isUpper = (s: string) => /^[A-Z]/.test(s);
const cleanName = (s: string) => s.replace(/[*_`]+/g, '').replace(/[.,;:]+$/, '').trim();
const stripMarkdown = (s: string) =>
  s
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1');

function splitClauses(text: string): string[] {
  return text
    .split(/\n|;|(?<=[a-z0-9)])\.\s+(?=[A-Z])/)
    .map((s) => stripMarkdown(s).replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Parses a human-formatted numeric value like "20.000", "4%", "300 porsi", "15%".
 */
export function parseHumanNumber(raw: string): number | undefined {
  const m = raw.match(
    /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)+|\d+)/,
  );
  if (!m) return undefined;
  const tok = m[1].trim();
  const hasComma = tok.includes(',');
  const hasDot = tok.includes('.');

  // Plain integer (e.g. 150000)
  if (!hasComma && !hasDot) {
    const n = Number(tok);
    return Number.isFinite(n) ? n : undefined;
  }

  // Mixed separators: must strictly match international (1,500,000.5) or Indonesian (1.500.000,5)
  if (hasComma && hasDot) {
    if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(tok)) {
      const n = Number(tok.replace(/,/g, ''));
      return Number.isFinite(n) ? n : undefined;
    }
    if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(tok)) {
      const n = Number(tok.replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined; // Ambiguous mixed format — do not silently corrupt
  }

  const sep = hasComma ? ',' : '.';
  const parts = tok.split(sep);

  // Multiple identical separators (e.g. 1,500,000 or 1.500.000)
  if (parts.length > 2) {
    const validThousands =
      /^[1-9]\d{0,2}$/.test(parts[0]) && parts.slice(1).every((p) => /^\d{3}$/.test(p));
    if (!validThousands) return undefined; // Ambiguous grouping — do not silently corrupt
    const n = Number(parts.join(''));
    return Number.isFinite(n) ? n : undefined;
  }

  // Single separator: distinguish thousands grouping (150,000 / 150.000) vs decimal (15,5 / 15.5 / 0,125)
  const [intPart, fracPart] = parts;
  if (/^[1-9]\d{0,2}$/.test(intPart) && /^\d{3}$/.test(fracPart)) {
    const n = Number(intPart + fracPart);
    return Number.isFinite(n) ? n : undefined;
  }
  const n = Number(`${intPart}.${fracPart}`);
  return Number.isFinite(n) ? n : undefined;
}

function classifyKpiSpecCategory(line: string): KpiCategory {
  const l = line.toLowerCase();
  if (/deliverable|output|selesai\s+maksimal|aset\s+final|semua\s+materi/.test(l)) return 'deliverable';
  if (/reach|view|impression|awareness|jangkauan|accounts?/.test(l)) return 'awareness';
  if (/engagement|like|comment|share|retention|interaksi/.test(l)) return 'engagement';
  if (/sales|penjualan|porsi|growth|omzet|revenue|konversi|conversion|inquiry|lead|reservasi|reservation|booking|pre[- ]?order|\bctr\b|redeem|voucher|signup|registrasi/.test(l)) return 'business';
  if (/publish|channel|distribusi|platform|tayang/.test(l)) return 'distribution';
  return 'production';
}

function inferKpiUnit(line: string): string {
  const l = line.toLowerCase();
  if (/%|persen|rate|growth/.test(l)) return '%';
  if (/accounts?/.test(l)) return 'accounts';
  if (/views?/.test(l)) return 'views';
  if (/\breach\b|jangkauan/.test(l)) return 'reach';
  if (/porsi/.test(l)) return 'porsi';
  if (/\bpax\b/.test(l)) return 'pax';
  if (/reservasi|reservation|booking/.test(l)) return 'reservasi';
  if (/leads?/.test(l)) return 'leads';
  if (/deliverable/.test(l)) return '%';
  return 'unit';
}

/**
 * Resolves a date token (e.g. "18 Januari") using explicit year if present,
 * otherwise matching any explicit month→year already seen in the same brief,
 * otherwise rolling over into refYear + 1 when month < refMonth (e.g. Jan after Dec).
 */
function resolveDateWithRollover(
  token: string,
  refYear: number,
  refMonth: number,
  monthYearHints: Map<number, number>,
): string | undefined {
  const explicitYear = /\b(20\d{2})\b/.test(token);
  if (explicitYear) return parseDateToken(token, refYear);
  const mMatch = token.match(new RegExp(`(\\d{1,2})\\s+(${MONTHS})`, 'i'));
  if (!mMatch) return parseDateToken(token, refYear);
  const mo = MONTH_MAP[mMatch[2].toLowerCase()];
  if (!mo) return undefined;
  const hintedYear = monthYearHints.get(mo);
  const y = hintedYear ?? (mo < refMonth ? refYear + 1 : refYear);
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(Number(mMatch[1])).padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : undefined;
}

const CHANNELS: [RegExp, string][] = [
  [/youtube/i, 'YouTube'],
  [/instagram|\big\b/i, 'Instagram'],
  [/tiktok/i, 'TikTok'],
  [/facebook/i, 'Facebook'],
  [/linkedin/i, 'LinkedIn'],
  [/website|situs\s*web/i, 'Website'],
  [/videotron/i, 'Videotron'],
  [/\boutlet\b|in[- ]?store/i, 'Outlet'],
];
export const PHYSICAL_CHANNELS = ['Videotron'];

/* ---------------- instruction & clause classification ---------------- */
export type ClauseKind =
  | 'project_fact'
  | 'analytical_instruction'
  | 'proposed_recommendation'
  | 'existing_data_reference';

export interface ClassifiedClause {
  clause: string;
  kind: ClauseKind;
  referencedDates: string[];
}

const ANALYTICAL_CLAUSE_RE =
  /\b(evaluasi|jelaskan|analisis|analisa|bandingkan|tinjau|review|periksa|cek\s+(?:ulang|aktivitas|jadwal|konflik|timeline|validasi|tanggal|kelayakan)|check\s+(?:again|activity|activities|schedule|timeline|conflicts?)|apakah\s+(?:ada|sudah|cukup|realistis|masuk\s+akal|memungkinkan)|mengapa|kenapa|apa\s+saja|bagaimana|selama\s+jeda|jeda\s+antara|gap\s+antara|evaluate|explain|analyze|analyse|compare|assess|inspect|why\s+is|what\s+happens)\b/i;

const RECOMMENDATION_CLAUSE_RE =
  /\b(usulkan|sarankan|rekomendasikan|bagaimana\s+jika|gimana\s+kalau|sebaiknya|opsi\s+aktivitas|propose|suggest|recommend|what\s+if)\b/i;

const MUTATION_DATE_VERB_RE =
  /\b(ubah|ganti|pindah(?:kan)?|majukan|mundurkan|geser|tetapkan|jadikan|set\s+to|reschedule|re-?schedule|jadwalkan\s+ulang|mulai\s+tanggal|mulai\s+pada|dilaksanakan\s+tanggal|shooting\s+tanggal|syuting\s+tanggal|publish\s+tanggal|tayang\s+tanggal|deadline\s+tanggal|target\s+editing)\b/i;

const WINDOW_REFERENCE_RE =
  /\b(selama\s+(?:jeda|periode|rentang|masa)|jeda\s+antara|antara\s+\d{1,2}\s+[a-z]+\s+\d{0,4}\s*(?:dan|hingga|sampai|s\/?d|-|–)|gap\s+antara|between\s+.+\s+and\s+|during\s+the\s+gap)\b/i;

/**
 * Collects all ISO dates already stored in an active project so references to existing dates
 * are recognized as EXISTING_DATA_REFERENCE rather than ambiguous new project dates.
 */
export function collectProjectKnownDates(project?: Pick<Project, 'proposal'>): Set<string> {
  const out = new Set<string>();
  if (!project?.proposal) return out;
  const pr = project.proposal;
  const push = (d?: string) => {
    if (d && isValidIsoDate(d)) out.add(d);
  };
  push(pr.startDate);
  push(pr.endDate);
  push(pr.targetDeadline);
  if (pr.keyDates) {
    push(pr.keyDates.projectStart);
    push(pr.keyDates.projectCompletion);
    push(pr.keyDates.finalDelivery);
    push(pr.keyDates.publishDate);
  }
  if (pr.facts?.keyDates) {
    Object.values(pr.facts.keyDates).forEach(push);
  }
  (pr.activities || []).forEach((a) => {
    push(a.startDate);
    push(a.dueDate);
  });
  (pr.milestones || []).forEach((m) => push(m.date));
  return out;
}

const FACT_ROLE_ASSERTION_RE =
  /\b(project\s*lead|pic\b|crew\b|talent|konsumsi|meal|transport|equipment|peralatan|budget|anggaran|video\s+siap|diperkirakan\s+siap|editing\s+target|target\s+editing|editing\s+selesai|shooting|syuting|pengambilan\s+gambar|persiapan|preparation|brainstorm|kick[- ]?off|mulai|start\b|publish|publikasi|tayang|rilis|launch|deadline|tenggat|diharapkan\s+selesai|target\s+selesai|target\s+audien|deliverable|konteks\s+bisnis|target\s+kpi)\b/i;

/**
 * Classifies a user clause into Project Fact, Analytical Instruction,
 * Proposed Recommendation, or Existing Data Reference BEFORE date/fact extraction.
 */
export function classifyClause(
  clause: string,
  existingDates?: Set<string>,
  clauseDates: string[] = [],
): ClauseKind {
  const hasMutation = MUTATION_DATE_VERB_RE.test(clause);
  const hasAnalytical = ANALYTICAL_CLAUSE_RE.test(clause);
  const hasRecommendation = RECOMMENDATION_CLAUSE_RE.test(clause);
  const hasWindowRef = WINDOW_REFERENCE_RE.test(clause);
  const hasFactRole = FACT_ROLE_ASSERTION_RE.test(clause);

  // Pure analytical / evaluative query (e.g. "Evaluasi timeline dan jelaskan aktivitas selama jeda antara 17 Desember 2026 dan 20 Januari 2027.")
  if (hasAnalytical && !hasMutation) return 'analytical_instruction';
  if (hasRecommendation && !hasMutation) return 'proposed_recommendation';

  // Window / interval references to dates (without assigning a fact role or mutating dates)
  if (hasWindowRef && !hasMutation && !hasFactRole) return 'existing_data_reference';
  if (
    clauseDates.length > 0 &&
    existingDates &&
    existingDates.size > 0 &&
    !hasMutation &&
    !hasFactRole &&
    clauseDates.every((d) => existingDates.has(d))
  ) {
    return 'existing_data_reference';
  }

  return 'project_fact';
}

/**
 * Detects technical specification / attribute-only lines that MUST be attached to a parent deliverable
 * instead of being emitted as standalone deliverables (e.g. "Video", "Durasi video", "Landscape 16:9",
 * "Resolusi 1920 × 1080", "Channel distribusi: YouTube", "Format: MP4").
 */
export function isSpecOnlyLine(raw: string): boolean {
  const s = raw
    .replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '')
    .replace(/\.$/, '')
    .trim();
  if (!s) return true;
  // Bare attribute headings / generic media type labels without quantity or deliverable identity
  if (
    /^(?:video|foto|photo|durasi(?:\s+video)?|duration|aspek\s*rasio|aspect\s*ratio|dimensi|dimensions?|ukuran|size|resolusi|resolution|format(?:\s+file)?|file\s+format|channel(?:\s+distribusi)?|distribusi|distribution|spesifikasi|specs?|orientasi|orientation|frame\s*rate|fps|codec|bitrate|deliverable\s+specs?)$/i.test(
      s,
    )
  ) {
    return true;
  }
  // Key-value technical attribute lines (e.g. "Durasi: 45–60 detik", "Resolusi: 1920 × 1080", "Channel distribusi: Instagram")
  if (
    /^(?:durasi(?:\s+video)?|duration|aspek\s*rasio|aspect\s*ratio|dimensi|dimensions?|ukuran|size|resolusi|resolution|format(?:\s+file)?|file\s+format|channel(?:\s+distribusi)?|distribusi|distribution|spesifikasi|specs?|orientasi|orientation|frame\s*rate|fps|codec|bitrate|pic|deadline|tenggat|catatan|notes?)\s*[:=\-–]/i.test(
      s,
    )
  ) {
    return true;
  }
  // Pure orientation / aspect ratio / resolution / duration / file format tokens
  if (/^(?:landscape|portrait|vertical|vertikal|horizontal|square)(?:\s+\d+\s*:\s*\d+)?$/i.test(s)) return true;
  if (/^\d+\s*:\s*\d+(?:\s*\([^)]+\))?$/i.test(s)) return true;
  if (/^(?:resolusi\s+|resolution\s+)?\d{3,4}\s*[x×]\s*\d{3,4}(?:\s*(?:px|p|dpi))?$/i.test(s)) return true;
  if (/^(?:full\s*hd|fhd|uhd|4k|1080p|720p|300\s*dpi)(?:\s*\([^)]+\))?$/i.test(s)) return true;
  if (/^(?:mp4|mov|jpg|jpeg|png|pdf|psd|ai|raw|h\.?264)(?:\s*[/,]\s*(?:mp4|mov|jpg|jpeg|png|pdf|raw|h\.?264))*$/i.test(s)) {
    return true;
  }
  if (/^\d+(?:\s*[-–—]\s*\d+)?\s*(?:detik|menit|sec|seconds?|min|minutes?|s)$/i.test(s)) return true;
  return false;
}

export function canonicalDeliverableKey(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[-_–—]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/hero\s+video/.test(s)) return 'hero video';
  if (/short(?:\s+form)?\s+videos?/.test(s)) return 'short video';
  if (/product\s+photo(?:graph)?s?|foto\s+produk/.test(s)) return 'product photography';
  if (/instagram\s+stor(?:y|ies)(?:\s+frames?)?/.test(s)) return 'instagram stories';
  if (/poster\s+a3/.test(s)) return 'poster a3';
  if (/menu\s+insert\s+a5/.test(s)) return 'menu insert a5';
  return s.replace(/s$/, '');
}

export function totalDeliverableOutputs(deliverables?: StructuredDeliverable[]): number {
  if (!deliverables?.length) return 0;
  return deliverables.reduce((sum, d) => sum + Math.max(1, Number(d.quantity) || 1), 0);
}

export function classifyTeamRoleCategory(
  role: string,
  person?: string,
  projectOwner?: string,
  projectLead?: string,
): TeamRoleCategory {
  const r = role.toLowerCase();
  if (/project\s*owner|management|sponsor/.test(r) || (person && projectOwner && person.toLowerCase() === projectOwner.toLowerCase())) {
    return 'owner';
  }
  if (/project\s*lead|lead\s+proyek/.test(r) || (person && projectLead && person.toLowerCase() === projectLead.toLowerCase())) {
    return 'lead';
  }
  if (/brand\s*pic|pic\s*brand|product\s*coord/.test(r)) {
    return 'brand_pic';
  }
  return 'production';
}

function extractDeliverableAttributes(text: string): {
  duration?: string;
  dimensions?: string;
  resolution?: string;
  fileFormat?: string;
  explicitChannel?: string;
} {
  const durM = text.match(/(\d+(?:\s*[-–—]\s*\d+)?\s*(?:detik|menit|sec|seconds?|min|minutes?))/i);
  const duration = durM ? durM[1].replace(/\s+/g, ' ').trim() : undefined;

  const resM = text.match(/(\d{3,4}\s*[x×]\s*\d{3,4}(?:\s*(?:px|dpi))?|\b4K\b|\b1080p\b|\b300\s*DPI\b)/i);
  const resolution = resM ? resM[1].replace(/\s*[x×]\s*/i, ' × ').trim() : undefined;

  let dimensions: string | undefined;
  const ratioM = text.match(/\b(16\s*:\s*9|9\s*:\s*16|4\s*:\s*5|1\s*:\s*1)\b/i);
  const ratio = ratioM ? ratioM[1].replace(/\s+/g, '') : undefined;
  const orientM = text.match(/\b(landscape|vertical|vertikal|portrait|square)\b/i);
  const paperM = text.match(/\b(A[1-6])\b/i);
  if (orientM && ratio) {
    const o = orientM[1].toLowerCase() === 'vertikal' ? 'Vertical' : orientM[1][0].toUpperCase() + orientM[1].slice(1).toLowerCase();
    dimensions = `${o} ${ratio}`;
  } else if (orientM) {
    const o = orientM[1].toLowerCase();
    dimensions = o === 'landscape' ? 'Landscape 16:9' : o === 'vertical' || o === 'vertikal' || o === 'portrait' ? 'Vertical 9:16' : 'Square 1:1';
  } else if (ratio) {
    dimensions = ratio === '16:9' ? 'Landscape 16:9' : ratio === '9:16' ? 'Vertical 9:16' : ratio;
  } else if (paperM) {
    const sz = paperM[1].toUpperCase();
    dimensions = sz === 'A3' ? 'A3 (297 × 420 mm)' : sz === 'A5' ? 'A5 (148 × 210 mm)' : sz;
  } else if (/story|stories/i.test(text)) {
    dimensions = 'Vertical 9:16';
  }

  const fmtM = text.match(/\b(MP4(?:\s*\(H\.?264\))?|MOV|JPG(?:\s*\/\s*PNG)?|JPEG|PNG|PDF(?:\s*Print[- ]Ready)?|H\.?264)\b/i);
  const fileFormat = fmtM ? fmtM[1].toUpperCase().replace(/\s+/g, ' ') : undefined;

  const chLineM = text.match(/(?:channel(?:\s+distribusi)?|distribusi|distribution)\s*[:=\-–]\s*([^;\n]+)/i);
  const explicitChannel = chLineM ? chLineM[1].trim() : undefined;

  return { duration, dimensions, resolution, fileFormat, explicitChannel };
}

/**
 * Parses a deliverable bullet line (plus any attached technical spec sub-lines) like:
 * - "1 hero video, 45–60 detik, landscape"
 * - "3 short videos, 15–30 detik, vertical"
 * - "8 product photographs"
 * - "5 Instagram Story frames"
 * - "1 poster A3"
 * - "1 menu insert A5"
 * into ONE canonical StructuredDeliverable entity with structured attributes.
 */
export function parseStructuredDeliverable(
  raw: string,
  channels: string[] = [],
  deadline = '',
  defaultPic = 'TBD',
  extraSpecLines: string[] = [],
): StructuredDeliverable {
  const clean = raw.replace(/\.$/, '').trim();
  const combinedText = [clean, ...extraSpecLines].join(', ');
  const lc = combinedText.toLowerCase();

  // Support "3 short videos...", "Hero Video (1)", "Short-form Video: 3", "Instagram Stories: 5 frame"
  let quantity = 1;
  let rest = clean;
  const leadQty = clean.match(/^(\d+)\s+(.+)$/);
  const trailParenQty = clean.match(/^(.+?)\s*\((\d+)(?:\s*(?:frame|frames|pcs|buah|unit|video|foto))?\)\s*$/i);
  const colonQty = clean.match(/^([^:]+?)\s*:\s*(\d+)(?:\s*(?:frame|frames|pcs|buah|unit|output))?(?:\s*,\s*(.*))?$/i);
  if (leadQty) {
    quantity = Math.max(1, Number(leadQty[1]));
    rest = leadQty[2].trim();
  } else if (trailParenQty) {
    quantity = Math.max(1, Number(trailParenQty[2]));
    rest = trailParenQty[1].trim();
  } else if (colonQty) {
    quantity = Math.max(1, Number(colonQty[2]));
    rest = [colonQty[1].trim(), colonQty[3]?.trim()].filter(Boolean).join(', ');
  }

  const parts = rest.split(/\s*,\s*/);
  const name = parts[0].trim();
  const inlineSpecs = parts.slice(1).join(', ').trim();

  const attrs = extractDeliverableAttributes(combinedText);

  let format = 'Digital Asset';
  if (/video|reels|tiktok/i.test(lc)) {
    format = /vertical|9:16|reels|short/i.test(lc) ? 'Video (Vertical)' : /landscape|16:9|hero/i.test(lc) ? 'Video (Landscape)' : 'Video';
  } else if (/photo|foto/i.test(lc)) {
    format = 'Photography';
  } else if (/story|stories/i.test(lc)) {
    format = 'Story Frame (Vertical)';
  } else if (/poster|\ba3\b|\ba4\b|\ba5\b|menu\s+insert|flyer|banner|print|table\s+tent|desain.*outlet|materi\s+promosi.*outlet/i.test(lc)) {
    const sz = combinedText.match(/\b(A[1-6])\b/i)?.[1]?.toUpperCase();
    format = sz ? `Print (${sz})` : 'Print / Outlet Collateral';
  } else if (/katalog|catalog|brochure|brosur/i.test(lc)) {
    format = 'Digital Catalog';
  }

  let channel = attrs.explicitChannel || channels.join(', ') || 'Multi-channel';
  if (!attrs.explicitChannel) {
    if (/poster|menu\s+insert|\ba3\b|\ba5\b|outlet|table\s+tent|standing\s+banner/i.test(lc)) channel = 'Outlet';
    else if (/instagram\s+stor(?:y|ies)/i.test(lc)) channel = 'Instagram';
    else if (/short(?:\s|-)?(?:form\s+)?video|vertical|reels/i.test(lc)) {
      channel = ['Instagram', 'TikTok'].filter((c) => !channels.length || channels.includes(c)).join(', ') || 'Instagram, TikTok';
    } else if (/hero\s+video|landscape/i.test(lc)) {
      channel = ['YouTube', 'Instagram'].filter((c) => !channels.length || channels.includes(c)).join(', ') || 'YouTube, Instagram';
    }
  }

  // Fill sensible recommended specs (tagged Proposed) ONLY when user did not provide them
  let duration = attrs.duration;
  let dimensions = attrs.dimensions;
  let resolution = attrs.resolution;
  let fileFormat = attrs.fileFormat;
  let usedRecommendedSpecs = false;

  if (/video|reels|tiktok/i.test(lc)) {
    const isShort = /vertical|9:16|reels|short|tiktok/i.test(lc);
    if (!duration) {
      duration = isShort ? '15–30 detik' : '45–60 detik';
      usedRecommendedSpecs = true;
    }
    if (!dimensions) {
      dimensions = isShort ? 'Vertical 9:16' : 'Landscape 16:9';
      usedRecommendedSpecs = true;
    }
    if (!resolution) {
      resolution = isShort ? '1080 × 1920' : '1920 × 1080';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'MP4 (H.264)';
      usedRecommendedSpecs = true;
    }
  } else if (/photo|foto/i.test(lc)) {
    if (!dimensions) {
      dimensions = '4:5 & 1:1';
      usedRecommendedSpecs = true;
    }
    if (!resolution) {
      resolution = '300 DPI (2048 × 2048 px)';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'JPG / PNG';
      usedRecommendedSpecs = true;
    }
  } else if (/story|stories/i.test(lc)) {
    if (!dimensions) {
      dimensions = 'Vertical 9:16';
      usedRecommendedSpecs = true;
    }
    if (!resolution) {
      resolution = '1080 × 1920';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'JPG / PNG';
      usedRecommendedSpecs = true;
    }
  } else if (/poster|\ba3\b|\ba4\b|\ba5\b|menu\s+insert|flyer|banner|print|table\s+tent|desain.*outlet|materi\s+promosi.*outlet/i.test(lc)) {
    if (!dimensions) {
      dimensions = 'A3 / A5 / Table Tent (Outlet)';
      usedRecommendedSpecs = true;
    }
    if (!resolution) {
      resolution = '300 DPI (CMYK)';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'PDF Print-Ready';
      usedRecommendedSpecs = true;
    }
  } else if (/katalog|catalog|brochure|brosur/i.test(lc)) {
    if (!dimensions) {
      dimensions = 'A4 / Mobile Portrait';
      usedRecommendedSpecs = true;
    }
    if (!resolution) {
      resolution = '150–300 DPI';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'PDF';
      usedRecommendedSpecs = true;
    }
  } else {
    if (!dimensions) {
      dimensions = '1080 × 1350 (4:5)';
      usedRecommendedSpecs = true;
    }
    if (!fileFormat) {
      fileFormat = 'PNG / PDF';
      usedRecommendedSpecs = true;
    }
  }

  let pic = defaultPic;
  if (/video/i.test(lc)) pic = 'Videographer & Video Editor';
  else if (/photo|foto/i.test(lc)) pic = 'Photographer & Food Stylist';
  else if (/story|stories/i.test(lc)) pic = 'Social Media PIC';
  else if (/poster|menu\s+insert|outlet|desain/i.test(lc)) pic = 'Art Director / Graphic Design';

  const specSummaryParts = [duration, dimensions, resolution, fileFormat].filter(Boolean);
  const specs =
    inlineSpecs ||
    specSummaryParts.join(' · ') ||
    combinedText.match(/\b(A[1-6])\b/i)?.[0]?.toUpperCase() ||
    (quantity > 1 ? `${quantity} ${format.toLowerCase()} assets` : format);

  return {
    id: newId(),
    name,
    quantity,
    format,
    specs,
    duration,
    dimensions,
    resolution,
    fileFormat,
    channel,
    deadline,
    pic,
    status: 'confirmed',
    authority: 'user_confirmed',
    specsStatus: usedRecommendedSpecs ? 'proposed' : 'confirmed',
    specsAuthority: usedRecommendedSpecs ? 'ai_recommended' : 'user_confirmed',
  };
}

/**
 * Normalizes a list of StructuredDeliverable records:
 * 1. Never allows technical specification lines ("Landscape 16:9", "Resolusi 1920 × 1080", "Durasi video")
 *    to stand alone as deliverables — merges their attributes onto the preceding parent deliverable.
 * 2. Deduplicates deliverables by canonical key so one output type = one record.
 */
export function normalizeDeliverables(items: StructuredDeliverable[]): StructuredDeliverable[] {
  const out: StructuredDeliverable[] = [];
  for (const item of items) {
    if (!item?.name?.trim()) continue;
    if (isSpecOnlyLine(item.name)) {
      const prev = out[out.length - 1];
      if (prev) {
        const attrs = extractDeliverableAttributes(`${item.name} ${item.specs || ''} ${item.channel || ''}`);
        if (attrs.duration && !prev.duration) prev.duration = attrs.duration;
        if (attrs.dimensions && !prev.dimensions) prev.dimensions = attrs.dimensions;
        if (attrs.resolution && !prev.resolution) prev.resolution = attrs.resolution;
        if (attrs.fileFormat && !prev.fileFormat) prev.fileFormat = attrs.fileFormat;
        if (attrs.explicitChannel) prev.channel = attrs.explicitChannel;
        const parts = [prev.duration, prev.dimensions, prev.resolution, prev.fileFormat].filter(Boolean);
        if (parts.length) prev.specs = parts.join(' · ');
      }
      continue;
    }
    const key = canonicalDeliverableKey(item.name);
    const ex = out.find((x) => canonicalDeliverableKey(x.name) === key);
    if (!ex) {
      out.push({ ...item, quantity: Math.max(1, Number(item.quantity) || 1) });
    } else {
      ex.quantity = Math.max(1, Number(item.quantity) || ex.quantity);
      if (item.format) ex.format = item.format;
      if (item.duration) ex.duration = item.duration;
      if (item.dimensions) ex.dimensions = item.dimensions;
      if (item.resolution) ex.resolution = item.resolution;
      if (item.fileFormat) ex.fileFormat = item.fileFormat;
      if (item.channel && item.channel !== 'Multi-channel') ex.channel = item.channel;
      if (item.deadline) ex.deadline = item.deadline;
      if (item.pic && item.pic !== 'TBD') ex.pic = item.pic;
      const parts = [ex.duration, ex.dimensions, ex.resolution, ex.fileFormat].filter(Boolean);
      if (parts.length) ex.specs = parts.join(' · ');
      else if (item.specs) ex.specs = item.specs;
    }
  }
  return out;
}

/* ---------------- extraction ---------------- */
export interface ExtractedFacts {
  projectTitle?: string;
  projectType?: string;
  department?: string;
  priority?: Priority;
  projectLead?: string;
  projectOwner?: string;
  postProductionPic?: string;
  assignments: { name: string; brands: string[] }[];
  teamRoles: TeamRoleSpec[];
  crewCount?: number;
  talents: TalentGroup[];
  keyDates: Partial<Record<KeyDateKey, string>>;
  shootDays?: number;
  deliverable?: { count: number; durationMinutes: number };
  deliverableNotes?: string;
  deliverablesList: string[];
  deliverables: StructuredDeliverable[];
  productSummary?: string;
  objectivesList: string[];
  creativeDirection?: string;
  targetAudience?: string;
  businessContext?: string;
  kpiTargetsNote?: string;
  kpiSpecs: KpiSpec[];
  channels: string[];
  equipment: string[];
  additionalEquipmentCost?: number;
  transportCost?: number;
  mealPerPersonPerDay?: number;
  mealDays?: number;
  budgetCeiling?: number;
  budgetEstimateRequested?: boolean;
  budgetAllocations: BudgetAllocationSpec[];
  unclassifiedDates: string[];
  referencedDates: string[];
  clauseClassifications: ClassifiedClause[];
  isPureAnalytical: boolean;
  fieldCount: number;
}

export const isCorrectionMessage = (t: string) =>
  /\b(ubah|ganti|revisi|koreksi|diubah|diganti|perbarui|perbaiki|sesuaikan|geser|pindah(?:kan)?|majukan|mundurkan|reschedule|re-?schedule|jadwalkan\s+ulang|change|fix|update|correction|correct|bukan|yang\s+benar|pakai\s+tanggal|gunakan\s+tanggal)\b/i.test(t);

const isConfirmChoiceMessage = (t: string) =>
  /\b(konfirmasi|confirm(?:ed)?|tetapkan|tetap\s+di|fixed\s+ke|setuju|pilih)\b/i.test(t);

const hasStandaloneProductionText = (s: string) => {
  const stripped = s.replace(/\b(?:pre|post|pra|pasca)[- ]?prod(?:uction|uksi)?\b/gi, ' ');
  return /\b(?:shoot(?:ing)?|syuting|pengambilan\s+gambar|production|produksi)\b/i.test(stripped);
};

/**
 * Field-scoped authority guard for deterministic fact updates (`mergeFacts`).
 * A global correction verb (e.g. "perbaiki", "sesuaikan", "ubah") MUST NOT grant permission to
 * overwrite an unrelated `user_confirmed` fact. Overwriting an existing confirmed fact is ONLY
 * allowed when the message BOTH contains a correction/update intent AND explicitly targets `fieldKey`.
 */
export function isExplicitFieldCorrection(message: string, fieldKey: string): boolean {
  if (!message || !isCorrectionMessage(message)) return false;
  const s = message;
  switch (fieldKey) {
    case 'keyDates.projectStart':
      return /(?:project\s*start(?:\s*date)?|tanggal\s+mulai\s+proyek|mulai\s+proyek|awal\s+proyek|start\s+proyek|kick[- ]?off|(?:project|proyek)(?:\s+ini)?\s+dilaksanakan(?:\s+tanggal)?)/i.test(s);
    case 'keyDates.prepStart':
    case 'keyDates.prepEnd':
      return /(?:pre[- ]?prod(?:uction)?|pra[- ]?produksi|persiapan|preparation)/i.test(s);
    case 'keyDates.shootStart':
    case 'keyDates.shootEnd':
    case 'shootDays':
      return hasStandaloneProductionText(s);
    case 'keyDates.editingTarget':
      return /(?:editing|post[- ]?prod(?:uction)?|pasca[- ]?produksi|target\s+editing)/i.test(s);
    case 'keyDates.videoReady':
      return /(?:final\s+(?:asset|campaign|material)s?\s+(?:delivery|ready)|asset\s+delivery|final\s+delivery|materi\s+siap|video\s+siap|aset\s+(?:final|siap)|serah\s+terima)/i.test(s);
    case 'keyDates.publish':
      return /(?:publish|publikasi|dipublikasi|launch|peluncuran|tayang|rilis|go[- ]?live)/i.test(s);
    case 'projectTitle':
      return /(?:nama\s+proyek|judul\s+proyek|project\s+name|project\s+title)/i.test(s);
    case 'projectType':
      return /(?:tipe\s+proyek|jenis\s+proyek|project\s+type)/i.test(s);
    case 'projectLead':
      return /(?:project\s*lead|lead\s+proyek|pic\s+utama|penanggung\s+jawab)/i.test(s);
    case 'projectOwner':
    case 'core.owner':
      return /(?:project\s*owner|pemilik\s+proyek|\bowner\b)/i.test(s);
    case 'department':
    case 'core.department':
      return /(?:department|departemen|divisi|division)/i.test(s);
    case 'priority':
    case 'core.priority':
      return /(?:priority|prioritas)/i.test(s);
    case 'postProductionPic':
      return /(?:post[- ]?prod(?:uction)?\s*pic|pic\s*post[- ]?prod(?:uction)?|pic\s+editing|editing\s+(?:dikerjakan|dipegang|ditangani))/i.test(s);
    case 'targetAudience':
      return /(?:target\s*audien(?:ce|s)|audiens|audience|target\s+pasar|target\s+market|segmen)/i.test(s);
    case 'productSummary':
    case 'businessContext':
      return /(?:background|latar\s+belakang|konteks\s+bisnis|business\s+context|produk|positioning)/i.test(s);
    case 'creativeDirection':
      return /(?:creative\s+direction|arahan\s+kreatif|konsep\s+kreatif)/i.test(s);
    case 'deliverable':
    case 'deliverableNotes':
      return /(?:deliverable|output|video|reels|foto|photo|poster|materi)/i.test(s);
    case 'kpiTargetsNote':
    case 'kpiSpecs':
      return /(?:\bkpi\b|target\s+kpi|sales\s+growth|reservasi|views|reach|engagement)/i.test(s);
    case 'budgetCeiling':
    case 'budgetAllocations':
      return /(?:budget|anggaran|plafon|ceiling|batas\s+biaya|alokasi\s+biaya)/i.test(s);
    case 'crewCount':
      return /\b(?:crew|kru|total\s+(?:tim|team)|jumlah\s+(?:tim|team|crew))\b/i.test(s);
    case 'talents':
      return /\b(?:talent|talen|pengisi)\b/i.test(s);
    case 'additionalEquipmentCost':
      return /(?:equipment|peralatan|alat|sewa)/i.test(s);
    case 'transportCost':
      return /transport/i.test(s);
    case 'mealPerPersonPerDay':
    case 'mealDays':
      return /(?:konsumsi|makan|meal)/i.test(s);
    default:
      return false;
  }
}

export function extractFacts(
  text: string,
  refDate: string,
  opts?: { existingDates?: Iterable<string>; existingKeyDates?: Partial<Record<KeyDateKey, string>> },
): ExtractedFacts {
  const refYear = Number(refDate.slice(0, 4)) || new Date().getFullYear();
  const refMonth = Number(refDate.slice(5, 7)) || 1;
  const existingDates = opts?.existingDates ? new Set(opts.existingDates) : undefined;
  const existingKeyDates = opts?.existingKeyDates;
  const hasConfirmedKeyDates = Boolean(existingKeyDates && Object.keys(existingKeyDates).length > 0);
  const hasConfirmedProjectStart = Boolean(existingKeyDates?.projectStart);
  const hasConfirmedPublish = Boolean(existingKeyDates?.publish);
  const hasActiveProjectDates = Boolean(
    hasConfirmedKeyDates || (existingDates && existingDates.size > 0),
  );
  const out: ExtractedFacts = {
    assignments: [],
    teamRoles: [],
    talents: [],
    keyDates: {},
    deliverablesList: [],
    deliverables: [],
    objectivesList: [],
    kpiSpecs: [],
    channels: [],
    equipment: [],
    budgetAllocations: [],
    unclassifiedDates: [],
    referencedDates: [],
    clauseClassifications: [],
    isPureAnalytical: false,
    fieldCount: 0,
  };
  const seenUnclassified = new Set<string>();

  // Pre-scan explicit month+year pairs in the text so month-only dates like "18 Januari"
  // inherit the exact year from "20 Januari 2027" instead of defaulting to past 2026!
  const monthYearHints = new Map<number, number>();
  const hintRe = new RegExp(`\\b(${MONTHS})\\b\\s+(20\\d{2})\\b`, 'gi');
  for (const m of text.matchAll(hintRe)) {
    const mo = MONTH_MAP[m[1].toLowerCase()];
    if (mo) monthYearHints.set(mo, Number(m[2]));
  }

  // Detect explicit user request for AI budget estimation / breakdown
  if (
    /(?:buatkan|buat|susun|rekomendasikan|mohon|tolong|silakan|propose|estimate|create|generate)[^\n.]{0,45}(?:estimasi|breakdown|rincian|alokasi)\s*(?:budget|anggaran|biaya)|(?:budget|anggaran)\s*(?:breakdown|estimasi)\s*(?:oleh\s+ai|direkomendasikan|disusun)/i.test(
      text,
    )
  ) {
    out.budgetEstimateRequested = true;
  }

  /* ---- Pass 1: Section-aware Markdown parser (headings with values, tables, ### Background, ### Objectives, ### Creative Direction, ### Deliverables, ### Team, ### KPI, ### Distribution, ### Target Audience) ---- */
  let curSection = '';
  const audienceBullets: string[] = [];
  const backgroundLines: string[] = [];
  const creativeDirLines: string[] = [];
  const deliverableGroups: { raw: string; indent: number; specLines: string[] }[] = [];
  const rawLines = text.split(/\r?\n/);
  for (const rawLine of rawLines) {
    const indent = rawLine.match(/^(\s*)/)?.[1].length ?? 0;
    const line = stripMarkdown(rawLine).trim();
    if (!line) continue;

    // Detect Markdown heading (e.g. "### Deliverables", "### Team", "### KPI", "### Budget Ceiling: Rp5.000.000")
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const hBody = headingMatch[1].trim();
      curSection = hBody.toLowerCase();
      // Never lose inline values embedded inside headings like "### Budget Ceiling: Rp5.000.000"
      if (/(budget|anggaran)\s*(?:maksimal|maksimum|max|plafon|ceiling|batas|limit)/i.test(hBody)) {
        const m = findMoney(hBody);
        if (m !== undefined && m >= 100_000) out.budgetCeiling = m;
      }
      continue;
    }

    // Detect plain-text / stripped-bold section heading ending with ":" (e.g. "Deliverables:", "Timeline:", "Business KPI Targets:", "Target Audience:")
    const plainSectionMatch = line.match(
      /^(deliverables?|daftar\s+deliverables?|timeline|jadwal|schedule|(?:(?:business|marketing|campaign|project|performance)\s+)?kpis?(?:\s+targets?)?|target\s+kpi(?:\s+(?:bisnis|marketing|kampanye))?|key\s+performance\s+indicators?|success\s+metrics?|target\s+audien(?:ce|s)|(?:business\s+)?objectives?|tujuan(?:\s+bisnis)?|background|latar\s+belakang|team(?:\s*(?:&|dan)\s*pic)?|tim|distribution(?:\s+channels?)?|channels?|distribusi|creative\s+direction|arahan\s+kreatif|budget(?:\s+ceiling)?|anggaran)\s*:\s*$/i,
    );
    if (plainSectionMatch) {
      curSection = plainSectionMatch[1].trim().toLowerCase();
      continue;
    }
    // Reset curSection if an unrecognized standalone heading ending with ":" appears (prevents bullets from leaking into previous section)
    if (!/^\s*[-•*]\s+/.test(rawLine) && /^[A-Za-z][A-Za-z0-9\s&/-]{2,48}:\s*$/.test(line)) {
      curSection = '';
      continue;
    }

    // Parse Markdown budget table rows: "| Food ingredients & preparation | Rp1.200.000 |"
    if (line.startsWith('|') && line.includes('|')) {
      const cells = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      if (cells.length >= 2 && !/^[-:]+$/.test(cells[0]) && !/^(category|kategori|item|komponen)$/i.test(cells[0])) {
        const amt = findMoney(cells[1]);
        if (amt !== undefined) {
          out.budgetAllocations.push({
            category: cells[0],
            amount: amt,
            description: `${cells[0]} (alokasi brief pengguna)`,
          });
        }
      }
      continue;
    }

    // Explicit header metadata lines (e.g. "**Project:** Jasmine Eatery — Taste the New Experience", "**Type:** New Menu Launch Campaign")
    if (!curSection) {
      const titleM = line.match(/^(?:project(?:\s+name|\s+title)?|nama\s+proyek|judul\s+proyek)\s*(?::|-|=)\s*(.+)$/i);
      if (titleM && titleM[1].trim().length >= 3 && !/^(lead|owner|start|end|type)/i.test(titleM[1].trim())) {
        out.projectTitle = titleM[1].trim();
      }
      const typeM = line.match(/^(?:type|jenis\s+proyek|tipe\s+proyek)\s*(?::|-|=)\s*(.+)$/i);
      if (typeM && typeM[1].trim().length >= 3) {
        out.projectType = typeM[1].trim();
      }
      const deptHeaderM = line.match(/^(?:department|departemen|divisi|division)\s*(?::|-|=)\s*(.+)$/i);
      if (deptHeaderM && deptHeaderM[1].trim().length >= 2) {
        out.department = deptHeaderM[1].trim();
      }
      const ownerHeaderM = line.match(/^(?:project\s*owner|pemilik\s+proyek)\s*(?::|-|=)\s*(.+)$/i);
      if (ownerHeaderM && ownerHeaderM[1].trim().length >= 2) {
        out.projectOwner = cleanName(ownerHeaderM[1]);
      }
      const prioHeaderM = line.match(/^(?:priority|prioritas)\s*(?::|-|=)\s*(low|medium|high|rendah|sedang|tinggi)\b/i);
      if (prioHeaderM) {
        const pv = prioHeaderM[1].toLowerCase();
        out.priority = pv === 'high' || pv === 'tinggi' ? 'High' : pv === 'low' || pv === 'rendah' ? 'Low' : 'Medium';
      }
    }

    const isBullet = /^\s*[-•*]\s+/.test(rawLine);
    const bulletText = line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').replace(/\.$/, '').trim();

    if (/^background\b|latar\s+belakang/.test(curSection)) {
      backgroundLines.push(line);
    } else if (/^objectives?\b|tujuan/.test(curSection) && isBullet && bulletText.length >= 3) {
      out.objectivesList.push(bulletText);
    } else if (/creative\s+direction|arahan\s+kreatif|konsep\s+kreatif/.test(curSection)) {
      creativeDirLines.push(line);
    } else if (/deliverable/.test(curSection) && isBullet && bulletText.length >= 2) {
      const lastGroup = deliverableGroups[deliverableGroups.length - 1];
      const isIndentedSubBullet = Boolean(lastGroup && indent > lastGroup.indent);
      if (isSpecOnlyLine(bulletText) || isIndentedSubBullet) {
        if (lastGroup) {
          lastGroup.specLines.push(bulletText);
        }
      } else {
        const splitItems = bulletText
          .split(/\s*;\s*|\s*,\s*(?=\d+\s+(?!(?:detik|menit|jam|sec|seconds?|mins?|minutes?|hours?|dpi|px|mp|fps|kb|mb|gb|bit|bits|hz|cm|mm|gsm)\b)[A-Za-z])/i)
          .map((x) => x.trim())
          .filter(Boolean);
        const allLookLikeDeliverables =
          splitItems.length > 1 &&
          splitItems.every(
            (x) =>
              x.length >= 3 &&
              !isSpecOnlyLine(x) &&
              /^\d+\s+(?!(?:detik|menit|jam|sec|seconds?|mins?|minutes?|hours?|dpi|px|mp|fps|kb|mb|gb|bit|bits|hz|cm|mm|gsm)\b)[A-Za-z]/i.test(x),
          );
        const itemsToAdd = allLookLikeDeliverables ? splitItems : [bulletText];
        for (const item of itemsToAdd) {
          deliverableGroups.push({ raw: item, indent, specLines: [] });
          if (!out.deliverablesList.some((x) => x.toLowerCase() === item.toLowerCase())) {
            out.deliverablesList.push(item);
          }
        }
      }
    } else if (/^(?:team|tim)\b|team\s*(?:&|dan)\s*pic|pembagian\s+tugas|struktur\s+tim|roles?\s*(?:&|dan)\s*responsibilit/.test(curSection) && isBullet && bulletText.length >= 2) {
      const named = bulletText.match(/^([A-Z][A-Za-z]+)\s*(?::|-|–)\s*(.+)$/);
      if (named && !/^(?:photographer|videographer|editor|stylist|designer|director|social|brand|project|crew|talent)$/i.test(named[1])) {
        const person = cleanName(named[1]);
        const role = cleanName(named[2]);
        const category = classifyTeamRoleCategory(role, person, out.projectOwner, out.projectLead);
        out.teamRoles.push({ role, person, category });
        if (/project\s*lead/i.test(role) && !out.projectLead) out.projectLead = person;
        if (/brand\s*pic|\bpic\b/i.test(role) && !/post[- ]?prod|editing|social\s*media/i.test(role)) {
          if (!out.assignments.some((a) => a.name.toLowerCase() === person.toLowerCase())) {
            out.assignments.push({ name: person, brands: [role] });
          }
        }
      } else {
        // Also support "Photographer: TBD" or "Photographer (TBD)" or "Photographer"
        const roleClean = cleanName(bulletText.replace(/\s*(?::|-|–)\s*tbd\s*$/i, '').replace(/\s*\(\s*tbd\s*\)\s*$/i, ''));
        const category = classifyTeamRoleCategory(roleClean, undefined, out.projectOwner, out.projectLead);
        out.teamRoles.push({ role: roleClean, category });
      }
    } else if (/(?:\bkpis?\b|key\s+performance\s+indicators?|success\s+metrics?)/.test(curSection) && isBullet && bulletText.length >= 3) {
      const cat = classifyKpiSpecCategory(bulletText);
      const colonIdx = bulletText.indexOf(':');
      const kName = colonIdx > 0 ? bulletText.slice(0, colonIdx).trim() : bulletText;
      const kValPart = colonIdx > 0 ? bulletText.slice(colonIdx + 1).trim() : bulletText;
      const isAllDeliverablesKpi = cat === 'deliverable' && /semua\s+deliverable|seluruh\s+deliverable|all\s+deliverable/i.test(bulletText);
      const target = isAllDeliverablesKpi ? undefined : parseHumanNumber(kValPart);
      const unit = isAllDeliverablesKpi ? 'output' : inferKpiUnit(bulletText);
      const periodM = bulletText.match(/dalam\s+(\d+\s+(?:hari|minggu|bulan))|maksimal\s+(\d{1,2}\s+[A-Za-z]+(?:\s+\d{4})?)/i);
      const period = periodM ? (periodM[1] || `Maksimal ${periodM[2]}`) : 'Periode Campaign';
      const kpiPic =
        cat === 'awareness' || cat === 'engagement'
          ? 'Social Media PIC'
          : cat === 'business'
            ? 'Brand PIC / Outlet Management'
            : 'Project Lead';
      out.kpiSpecs.push({
        name: kName,
        target,
        unit,
        category: cat,
        period,
        pic: kpiPic,
        method:
          cat === 'awareness' || cat === 'engagement'
            ? 'Platform Insights (Instagram / TikTok / YouTube)'
            : cat === 'business'
              ? 'POS / Outlet Sales Report (14 hari)'
              : 'Checklist deliverables & QC final',
      });
    } else if (/target\s*audien|audiens/.test(curSection) && isBullet && bulletText.length >= 3) {
      audienceBullets.push(bulletText);
    } else if (/distribut|distribusi/.test(curSection)) {
      for (const [re, name] of CHANNELS) {
        if (re.test(line) && !out.channels.includes(name)) out.channels.push(name);
      }
    }
  }
  if (backgroundLines.length) {
    out.productSummary = backgroundLines.join(' ');
    if (!out.businessContext) out.businessContext = backgroundLines.join(' ');
  }
  if (creativeDirLines.length) {
    out.creativeDirection = creativeDirLines.join(' ');
  }
  if (out.deliverablesList.length && !out.deliverableNotes) {
    out.deliverableNotes = out.deliverablesList.join('; ');
  }
  if (audienceBullets.length && !out.targetAudience) {
    out.targetAudience = audienceBullets.join('; ');
  }
  if (out.kpiSpecs.length && !out.kpiTargetsNote) {
    out.kpiTargetsNote = out.kpiSpecs
      .map((k) => `${k.name}: ${k.target !== undefined ? `${k.target.toLocaleString('id-ID')} ${k.unit}` : 'TBD'}`)
      .join('; ');
  }

  let hasExplicitProjectStart = false;

  for (const clause of splitClauses(text)) {
    // Skip Markdown headings & table lines (already handled cleanly in Pass 1)
    if (/^#{1,4}\s+/.test(clause) || (clause.startsWith('|') && clause.includes('|'))) continue;
    const lc = clause.toLowerCase();
    const clauseDates = findDates(clause, refYear);
    const clauseKind = classifyClause(clause, existingDates, clauseDates);
    out.clauseClassifications.push({
      clause,
      kind: clauseKind,
      referencedDates: clauseDates,
    });

    // Analytical instructions, recommendations, and existing-data references MUST NOT
    // mutate project facts or spawn unclassified-date clarifications.
    if (clauseKind !== 'project_fact') {
      clauseDates.forEach((d) => {
        if (!out.referencedDates.includes(d)) out.referencedDates.push(d);
      });
      continue;
    }

    /* --- Project lead & Project owner --- */
    const lead =
      clause.match(/project\s*lead(?:er)?\s*(?:nya|adalah|:|-|=)?\s*([A-Za-z]+)/i) ||
      clause.match(/lead\s+proyek\s*(?:adalah|:|-)?\s*([A-Za-z]+)/i) ||
      clause.match(/^([A-Za-z]+)\s*(?::|-|–)\s*project\s*lead/i);
    if (lead && isUpper(lead[1]) && !/^(project|owner|type|budget|start|launch)$/i.test(lead[1])) {
      out.projectLead = cleanName(lead[1]);
    }
    const ownerM = clause.match(/^project\s*owner\s*(?:adalah|:|-|=)\s*(.+)$/i);
    if (ownerM && ownerM[1].trim().length >= 2) {
      out.projectOwner = cleanName(ownerM[1]);
    }
    const deptM = clause.match(/^(?:department|departemen|divisi|division)\s*(?:adalah|:|-|=)\s*(.+)$/i);
    if (deptM && deptM[1].trim().length >= 2) {
      out.department = deptM[1].trim();
    }
    const prioM = clause.match(/^(?:priority|prioritas)(?:\s+proyek)?\s*(?:adalah|:|-|=)\s*(low|medium|high|rendah|sedang|tinggi)\b/i);
    if (prioM) {
      const pv = prioM[1].toLowerCase();
      out.priority = pv === 'high' || pv === 'tinggi' ? 'High' : pv === 'low' || pv === 'rendah' ? 'Low' : 'Medium';
    }

    /* --- Post-production PIC (must stay scoped to post-production only) --- */
    const post =
      clause.match(/post[- ]?production\s*(?:PIC|pic)\s*(?::|-|adalah)?\s*([A-Za-z]+)/i) ||
      clause.match(/(?:PIC|pic)\s*post[- ]?production\s*(?::|-|adalah)?\s*([A-Za-z]+)/i) ||
      clause.match(/(?:editing|post[- ]?production|pasca[- ]?produksi)\s*(?:dikerjakan|dipegang|ditangani)\s*(?:oleh)?\s*([A-Za-z]+)/i);
    if (post && isUpper(post[1])) out.postProductionPic = cleanName(post[1]);

    /* --- Brand PIC assignments (supports "Herma: PIC Sayajo", "Brand PIC: Misa", "Misa: Brand PIC & Product Coordination") --- */
    if (!post) {
      const brandPicDirect = clause.match(/^(?:brand\s+pic|pic\s+brand)\s*(?:adalah|:|-|=)\s*([A-Za-z]+)/i);
      const personBrandPic = clause.match(/^([A-Za-z]+)\s*(?::|-|–|adalah|sebagai)\s*brand\s+pic(?:\s*(?:&|dan|\/|-)?\s*(.+))?$/i);
      const a = clause.match(/^([A-Za-z]+)\s*(?::|-|–|adalah|sebagai)?\s*PIC\s+(.+)$/i);
      const b = clause.match(/\bPIC\s+([^:]+?)\s*(?::|-|–|adalah)\s*([A-Za-z]+)\s*$/i);
      let name: string | undefined;
      let brandText: string | undefined;
      if (brandPicDirect && isUpper(brandPicDirect[1])) {
        name = brandPicDirect[1];
        brandText = 'Brand PIC';
      } else if (personBrandPic && isUpper(personBrandPic[1])) {
        name = personBrandPic[1];
        brandText = personBrandPic[2] ? `Brand PIC & ${personBrandPic[2]}` : 'Brand PIC';
      } else if (a && isUpper(a[1]) && !/^(project|post|the|brand|social)$/i.test(a[1])) {
        name = a[1];
        brandText = a[2];
      } else if (b && isUpper(b[2]) && !/^(brand|social|media)$/i.test(b[1].trim())) {
        name = b[2];
        brandText = b[1];
      }
      if (name && brandText && !/post|editing|produksi pasca/i.test(brandText)) {
        const brands = brandText
          .split(/\s*(?:,|&|\bdan\b|\band\b|\/)\s*/i)
          .map(cleanName)
          .filter((x) => x.length > 1);
        if (brands.length && !out.assignments.some((x) => x.name.toLowerCase() === cleanName(name!).toLowerCase())) {
          out.assignments.push({ name: cleanName(name), brands });
        }
      }
    }

    /* --- Crew / Team count (not talent, not meals) --- */
    if (!/konsumsi|makan|meal|talent|talen/.test(lc)) {
      const c =
        clause.match(/\b(?:crew|total\s+(?:tim|team)|tim|team)\b[^\n.\d]*?(\d+)\s*(?:orang|person|people|pax|role)/i) ||
        clause.match(/(\d+)\s*(?:orang|pax)\s*(?:crew|tim|team)/i);
      if (c) out.crewCount = Number(c[1]);
    }

    /* --- Talents --- */
    if (/talent|talen\b|pengisi/.test(lc)) {
      const count = clause.match(/(\d+)\s*(?:orang|person|pax|internal\s+staff|staff)?/i);
      const countN = clause.match(/(\d+)\s*(?:orang|person|pax|internal\s+staff|staff)/i);
      if (/external|eksternal/.test(lc)) {
        out.talents.push({ kind: 'external', count: countN ? Number(countN[1]) : count ? Number(count[1]) : undefined, feePerPerson: findMoney(clause), paid: true });
      } else if (/internal/.test(lc)) {
        const unpaid = /unpaid|tidak\s+(?:dibayar|berbayar)|gratis|tanpa\s+(?:bayaran|honor|fee)|tidak\s+ada\s+(?:fee|honor)/.test(lc);
        out.talents.push({ kind: 'internal', count: countN ? Number(countN[1]) : count ? Number(count[1]) : undefined, feePerPerson: unpaid ? 0 : findMoney(clause), paid: !unpaid });
      }
    }

    /* --- Meals --- */
    if (/konsumsi|makan|meal/.test(lc)) {
      const fee = findMoney(clause);
      if (fee !== undefined) out.mealPerPersonPerDay = fee;
      const days = clause.match(/(\d+)\s*hari/i);
      if (days) out.mealDays = Number(days[1]);
      const mealPeople = clause.match(/(\d+)\s*orang/i);
      if (mealPeople && out.crewCount === undefined) out.crewCount = Number(mealPeople[1]);
    }

    /* --- Transport --- */
    if (/transport/.test(lc)) {
      if (/tidak\s+ada|tanpa|gratis|nol|\bno\b|tidak\s+perlu|rp\.?\s*0\b/.test(lc)) out.transportCost = 0;
      else {
        const m = findMoney(clause);
        if (m !== undefined) out.transportCost = m;
      }
    }

    /* --- Equipment & Zero-rental checks --- */
    const cam = clause.match(/fujifilm\s*x[- ]?h\d/i);
    if (cam) out.equipment.push(cam[0].replace(/\s+/g, ' ').replace(/x[- ]?h/i, 'X-H').replace(/^fujifilm/i, 'Fujifilm'));
    for (const g of clause.matchAll(/(?:(\d+)\s*(?:unit\s*)?)?(godox\s*\d+\s*w)/gi)) {
      out.equipment.push(`${g[1] ? g[1] + '× ' : ''}${g[2].replace(/\s+/g, ' ').replace(/godox/i, 'Godox')}`);
    }
    if (/\btripod\b/i.test(lc)) out.equipment.push('Tripod');
    if (/\breflector\b/i.test(lc)) out.equipment.push('Reflector');
    if (
      (/(equipment|peralatan|alat|sewa|studio\s+rental|camera.*rental|lighting\s+rental)/.test(lc) &&
        /(biaya|cost|rental|sewa)/.test(lc) &&
        /(tidak\s+ada|tanpa|gratis|\b0\b|rp\.?\s*0\b|milik\s+sendiri|tidak\s+perlu)/.test(lc))
    ) {
      out.additionalEquipmentCost = 0;
    }

    /* --- Deliverable --- */
    if (/video/.test(lc)) {
      const mins = clause.match(/(\d+)\s*menit/i);
      const cnt = clause.match(/(\d+|satu|dua|tiga)\s*(?:buah\s*)?video/i);
      if (mins && cnt) {
        const word: Record<string, number> = { satu: 1, dua: 2, tiga: 3 };
        out.deliverable = { count: word[cnt[1].toLowerCase()] ?? Number(cnt[1]), durationMinutes: Number(mins[1]) };
      } else if (mins && /(output|durasi|berdurasi)/.test(lc)) {
        out.deliverable = { count: 1, durationMinutes: Number(mins[1]) };
      }
    }

    /* --- Distribution channels --- */
    if (/(distribusi|publish|tayang|posting|upload|channel|platform|publikasi|dipublikasi|ditayangkan|diposting)/.test(lc)) {
      for (const [re, name] of CHANNELS) if (re.test(clause) && !out.channels.includes(name)) out.channels.push(name);
    }

    /* --- Target audience, deliverables/menu, business context, KPI targets (batch clarification answers & explicit updates) --- */
    const aud = clause.match(/^(?:(?:ubah|ganti|revisi|perbarui|update|change|set)\s+)?(?:target\s*(?:audiens|audience|pasar|market)|audiens|segmen)\s*(?:adalah|:|-|=|menjadi|jadi|ke|to)\s*(.+)$/i);
    if (aud && aud[1].trim().length >= 3) out.targetAudience = aud[1].trim();

    const delivNote = clause.match(/^(?:(?:ubah|ganti|revisi|perbarui|update|change|set)\s+)?(?:deliverable(?:s)?|output|menu\s+baru|produk\s+baru|paket\s+konten|materi\s+konten)\s*(?:adalah|:|-|=|menjadi|jadi|ke|to)\s*(.+)$/i);
    if (delivNote && delivNote[1].trim().length >= 3) {
      const rawDelivBody = delivNote[1].replace(/\.$/, '').trim();
      out.deliverableNotes = rawDelivBody;
      // BUG-SEP-09: Parse inline comma/semicolon deliverable lists into structured deliverableGroups (supporting English & Indonesian)
      const splitDelivs = rawDelivBody
        .split(/\s*;\s*|\s*,\s*(?=\d+\s+(?!(?:detik|menit|jam|sec|seconds?|mins?|minutes?|hours?|dpi|px|mp|fps|kb|mb|gb|bit|bits|hz|cm|mm|gsm)\b)[A-Za-z]|hero\s|short\s|menu\s|poster|video|photo|foto|design|desain|outlet)/i)
        .map((x) => x.trim())
        .filter((x) => x.length >= 2 && !isSpecOnlyLine(x));
      const looksQuantityOrAssetList = splitDelivs.some((x) => /^\d+\s+[A-Za-z]/.test(x));
      if (looksQuantityOrAssetList || splitDelivs.length > 1) {
        for (const item of splitDelivs) {
          if (!deliverableGroups.some((g) => g.raw.toLowerCase() === item.toLowerCase())) {
            deliverableGroups.push({ raw: item, indent: 0, specLines: [] });
          }
          if (!out.deliverablesList.some((x) => x.toLowerCase() === item.toLowerCase())) {
            out.deliverablesList.push(item);
          }
        }
      }
    }

    const biz = clause.match(/^(?:(?:ubah|ganti|revisi|perbarui|update|change|set)\s+)?(?:business\s*context|konteks\s*bisnis|latar\s*belakang|background|tujuan\s*bisnis|positioning)\s*(?:adalah|:|-|=|menjadi|jadi|ke|to)\s*(.+)$/i);
    if (biz && biz[1].trim().length >= 3) out.businessContext = biz[1].trim();

    const kpiNote = clause.match(/^(?:(?:ubah|ganti|revisi|perbarui|update|change|set)\s+)?(?:target\s*kpis?|kpis?|target\s*(?:penjualan|views|reach|awareness|engagement|transaksi))\s*(?:adalah|:|-|=|menjadi|jadi|ke|to)\s*(.+)$/i);
    if (kpiNote && kpiNote[1].trim().length >= 3) {
      const rawKpiBody = kpiNote[1].replace(/\.$/, '').trim();
      out.kpiTargetsNote = rawKpiBody;
      // BUG-SEP-09: Parse multi-KPI inline lists ("Sales Growth 15%, Iftar Reservations 250 pax, Total Views 150,000")
      const kpiItems = rawKpiBody
        .split(/\s*(?:;|,(?!\d{3}\b))\s*/)
        .map((x) => x.trim())
        .filter((x) => x.length >= 3);
      for (const kItem of kpiItems) {
        const parseNum = (raw: string): number | undefined => {
          const cleaned = raw.replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.');
          const v = Number(cleaned);
          return Number.isFinite(v) && v > 0 ? v : undefined;
        };
        const cat = classifyKpiSpecCategory(kItem);
        const pctMatch = kItem.match(/^(.+?)\s*:?\s*(\d+(?:[.,]\d+)?)\s*%$/i);
        const labeledUnitMatch = kItem.match(
          /^(.+?)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s+(pax|porsi|paket|transaksi|box|hampers|reservations?|bookings?|guests?|views?|reach|impressions?|clicks?|leads?|followers?|customers?)\b(.*)$/i,
        );
        const labeledPlainMatch = kItem.match(
          /^(.+?)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)$/,
        );
        let kName = '';
        let kTarget: number | undefined;
        let kUnit = '';
        if (pctMatch) {
          kName = pctMatch[1].replace(/[:\-–]+$/, '').trim();
          kTarget = parseNum(pctMatch[2]);
          kUnit = '%';
        } else if (labeledUnitMatch) {
          kName = labeledUnitMatch[1].replace(/[:\-–]+$/, '').trim();
          kTarget = parseNum(labeledUnitMatch[2]);
          kUnit = labeledUnitMatch[3].toLowerCase();
        } else if (labeledPlainMatch) {
          kName = labeledPlainMatch[1].replace(/[:\-–]+$/, '').trim();
          kTarget = parseNum(labeledPlainMatch[2]);
          kUnit = inferKpiUnit(kItem);
        }
        if (kName && kTarget !== undefined) {
          const dup = out.kpiSpecs.some((x) =>
            areKpisSemanticallyEquivalent(x, { name: kName, category: cat, target: kTarget, unit: kUnit || inferKpiUnit(kItem) }),
          );
          if (!dup) {
            out.kpiSpecs.push({
              name: kName,
              target: kTarget,
              unit: kUnit || inferKpiUnit(kItem),
              category: cat,
              method:
                cat === 'awareness' || cat === 'engagement'
                  ? 'Platform Insights (Instagram / TikTok / YouTube)'
                  : cat === 'business'
                    ? 'POS / Outlet Sales Report'
                    : 'Project Tracking Report',
              period: 'Periode Campaign',
              pic:
                cat === 'awareness' || cat === 'engagement'
                  ? 'Social Media PIC'
                  : cat === 'business'
                    ? 'Brand PIC / Outlet Management'
                    : 'Project Lead',
            });
          }
        }
      }
    }

    /* --- Generic single PIC assignment ("PIC: Misa" or "PIC utama: Misa") --- */
    if (!out.projectLead) {
      const picOnly = clause.match(/^(?:pic(?:\s+(?:utama|proyek|campaign|kampanye))?|penanggung\s+jawab)\s*(?:adalah|:|-|=)\s*([A-Za-z]+)(?:\b|$)/i);
      if (picOnly && isUpper(picOnly[1])) out.projectLead = cleanName(picOnly[1]);
    }

    /* --- Budget ceiling (ONLY when explicitly stated as a ceiling / max budget — NEVER from AI estimates!) --- */
    if (/((budget|anggaran|biaya)\s*(?:maksimal|maksimum|max|plafon|ceiling|batas|limit|total|tersedia)?\s*(?::|-|=|sebesar|maksimal|maksimum|max|plafon|ceiling|batas|limit))|((maksimal|maks\.?|plafon|ceiling|batas)\s*(budget|anggaran))/.test(lc)) {
      if (!/talent|talen|konsumsi|makan|meal|transport|equipment|estimasi|estimated|perkiraan|proyeksi|asumsi/.test(lc)) {
        const m = findMoney(clause);
        if (m !== undefined && m >= 100_000) out.budgetCeiling = m;
      }
    }

    /* --- Quantitative KPI target stated inline or in Objectives (e.g. "Target Sales Growth: 15%", "Iftar Reservations 250 pax", "Total Views 150,000") --- */
    if (/(?:sales\s*growth|pertumbuhan\s*penjualan|meningkatkan\s+penjualan|target\s*penjualan|target\s*kpis?|kpis?|engagement\s*rate|instagram\s*reach|tiktok\s*views|youtube\s*views|total\s*views|campaign\s*views|reservations?|bookings?)/i.test(clause)) {
      const pctM = clause.match(/(\d+(?:[.,]\d+)?)\s*%/);
      const porsiM = clause.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(porsi|paket|transaksi|box|hampers|pax|reservations?|bookings?|guests?)/i);
      const reachM = clause.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(accounts?|views?|impressions?|reach)/i);
      const revReachM = clause.match(/(?:total\s*views|campaign\s*views|tiktok\s*views|youtube\s*views|instagram\s*reach|reach|impressions?)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)/i);
      const pushInlineKpi = (name: string, target: number, unit: string, category: KpiCategory, method: string, pic: string) => {
        const dup = out.kpiSpecs.some((x) => areKpisSemanticallyEquivalent(x, { name, category, target, unit }));
        if (!dup) {
          const periodM = clause.match(/dalam\s+(\d+\s+(?:hari|minggu|bulan))|selama\s+([^.,;]+)/i);
          out.kpiSpecs.push({
            name,
            target,
            unit,
            category,
            method,
            period: periodM ? (periodM[1] || periodM[2]).trim() : 'Periode Campaign',
            pic,
          });
        }
      };
      if (pctM && /sales|penjualan|omzet|revenue|growth/i.test(clause)) {
        const val = Number(pctM[1].replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          pushInlineKpi('Sales Growth', val, '%', 'business', 'POS / Outlet Sales Report', 'Brand PIC / Outlet Management');
        }
      } else if (pctM && /engagement/i.test(clause)) {
        const val = Number(pctM[1].replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          pushInlineKpi('Engagement Rate', val, '%', 'engagement', 'Platform Insights', 'Social Media PIC');
        }
      }
      if (porsiM && /sales|penjualan|target|reservations?|bookings?|pax|iftar|kpis?/i.test(clause)) {
        const val = Number(porsiM[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          const isReservation = /reservations?|bookings?|pax|guests?/i.test(clause);
          pushInlineKpi(
            isReservation ? 'Reservations / Pax' : 'Sales Volume',
            val,
            porsiM[2].toLowerCase(),
            'business',
            'POS / Outlet Sales Report',
            'Brand PIC / Outlet Management',
          );
        }
      }
      if (reachM && /reach|views|impression|awareness/i.test(clause)) {
        const val = Number(reachM[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          pushInlineKpi('Campaign Reach / Views', val, reachM[2].toLowerCase(), 'awareness', 'Platform Insights', 'Social Media PIC');
        }
      } else if (revReachM) {
        const val = Number(revReachM[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          const isReach = /reach/i.test(revReachM[0]);
          pushInlineKpi(
            isReach ? 'Campaign Reach' : 'Total Views',
            val,
            isReach ? 'reach' : 'views',
            'awareness',
            'Platform Insights',
            'Social Media PIC',
          );
        }
      }
    }

    /* --- Dates (supports CROSS-MONTH & SAME-MONTH ranges + MULTIPLE dates in the SAME clause; strict \b prevents "3 desain" matching "3 des"!) --- */
    const crossRangeRe = new RegExp(
      `\\b(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?\\s*(?:-|–|—|s\\/?d|sampai|hingga|to)\\s*(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?`,
      'gi',
    );
    const isoRangeRe = /\b(\d{4}-\d{2}-\d{2})\s*(?:-|–|—|s\/?d|sampai|hingga|to)\s*(\d{4}-\d{2}-\d{2})\b/gi;
    const rangeRe = new RegExp(`\\b(\\d{1,2})\\s*(?:-|–|—|s\\/?d|sampai|hingga|to)\\s*(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?`, 'gi');
    const singleRe = new RegExp(`\\b(\\d{1,2})\\s+(${MONTHS})\\b(?:\\s+(\\d{4})\\b)?|\\b(\\d{4}-\\d{2}-\\d{2})\\b`, 'gi');

    const consumedSpans: [number, number][] = [];
    const inConsumed = (idx: number) => consumedSpans.some(([a, b]) => idx >= a && idx < b);
    const overlapsConsumed = (s: number, e: number) => consumedSpans.some(([a, b]) => s < b && e > a);

    // Collect ALL date ranges first (cross-month, ISO range, then same-month) so context windows stay strictly bounded
    const rangeMatches: { d1: string; d2: string; idx: number; endIdx: number }[] = [];

    for (const m of clause.matchAll(crossRangeRe)) {
      const idx = m.index ?? 0;
      const endIdx = idx + m[0].length;
      if (overlapsConsumed(idx, endIdx)) continue;
      const mo1 = MONTH_MAP[m[2].toLowerCase()];
      const mo2 = MONTH_MAP[m[5].toLowerCase()];
      let y1 = m[3] ? Number(m[3]) : (monthYearHints.get(mo1) ?? (mo1 < refMonth ? refYear + 1 : refYear));
      let y2 = m[6] ? Number(m[6]) : (monthYearHints.get(mo2) ?? (mo2 < mo1 ? y1 + 1 : y1));
      if (!m[3] && m[6] && mo1 > mo2) y1 = y2 - 1;
      if (m[3] && !m[6] && mo2 < mo1) y2 = y1 + 1;
      const d1 = `${y1}-${String(mo1).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
      const d2 = `${y2}-${String(mo2).padStart(2, '0')}-${String(Number(m[4])).padStart(2, '0')}`;
      if (!isValidIsoDate(d1) || !isValidIsoDate(d2)) continue;
      consumedSpans.push([idx, endIdx]);
      rangeMatches.push({ d1, d2, idx, endIdx });
    }

    for (const m of clause.matchAll(isoRangeRe)) {
      const idx = m.index ?? 0;
      const endIdx = idx + m[0].length;
      if (overlapsConsumed(idx, endIdx)) continue;
      if (!isValidIsoDate(m[1]) || !isValidIsoDate(m[2])) continue;
      consumedSpans.push([idx, endIdx]);
      rangeMatches.push({ d1: m[1], d2: m[2], idx, endIdx });
    }

    for (const m of clause.matchAll(rangeRe)) {
      const idx = m.index ?? 0;
      const endIdx = idx + m[0].length;
      if (overlapsConsumed(idx, endIdx)) continue;
      const mo = MONTH_MAP[m[3].toLowerCase()];
      const y = m[4] ? Number(m[4]) : (monthYearHints.get(mo) ?? (mo < refMonth ? refYear + 1 : refYear));
      const d1 = `${y}-${String(mo).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
      const d2 = `${y}-${String(mo).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
      if (!isValidIsoDate(d1) || !isValidIsoDate(d2)) continue;
      consumedSpans.push([idx, endIdx]);
      rangeMatches.push({ d1, d2, idx, endIdx });
    }

    rangeMatches.sort((a, b) => a.idx - b.idx);

    const hasStandaloneProduction = (s: string) => {
      const stripped = s.replace(/\b(?:pre|post|pra|pasca)[- ]?prod(?:uction|uksi)?\b/gi, ' ');
      return /\b(?:shoot(?:ing)?|syuting|pengambilan\s+gambar|production|produksi)\b/i.test(stripped);
    };

    // 1. Classify every date range using bounded left/right context (prevents role bleed between adjacent ranges)
    for (let ri = 0; ri < rangeMatches.length; ri++) {
      const { d1, d2, idx, endIdx } = rangeMatches[ri];
      const prevEnd = ri > 0 ? rangeMatches[ri - 1].endIdx : 0;
      const nextStart = ri + 1 < rangeMatches.length ? rangeMatches[ri + 1].idx : clause.length;
      const rawLeft = clause.slice(Math.max(prevEnd, idx - 70), idx).toLowerCase();
      // Trim anything before the last comma/conjunction when another range preceded this one
      const leftParts = rawLeft.split(/[,;]|\s+(?:and|dan|serta|sedangkan|lalu|kemudian)\s+/i);
      const leftRangeCtx = ri > 0 ? leftParts[leftParts.length - 1] : rawLeft;
      const rawRight = clause.slice(endIdx, Math.min(nextStart, endIdx + 60)).toLowerCase();
      const rightRangeCtx = rawRight.split(/[,;]|\s+(?:and|dan|serta|sedangkan|lalu|kemudian)\s+/i)[0];
      // Ignore comparative phrases like "sebelum shooting" / "before production" on the right side
      const cleanedRightCtx = rightRangeCtx.replace(/(?:sebelum|before|prior\s+to|menjelang)\s+(?:shoot|syuting|produksi|production)\w*/gi, '');
      const ctx = `${leftRangeCtx} ${cleanedRightCtx}`;

      const prepRe = /persiapan|preparation|pre[- ]?prod(?:uction)?|pra[- ]?produksi|brainstorm/;
      const postRe = /post[- ]?prod(?:uction)?|pasca[- ]?produksi|\bedit(?:ing)?\b/;
      const reviewRe = /\breview\b|approval|revisi|\bqc\b/;

      const isPrepRange =
        prepRe.test(leftRangeCtx) || (!hasStandaloneProduction(leftRangeCtx) && !postRe.test(leftRangeCtx) && prepRe.test(ctx));
      const isPostRange =
        !isPrepRange &&
        (postRe.test(leftRangeCtx) || (!hasStandaloneProduction(leftRangeCtx) && postRe.test(ctx)));
      const isProdRange = !isPrepRange && !isPostRange && hasStandaloneProduction(ctx);
      const isReviewRange = !isPrepRange && !isPostRange && !isProdRange && reviewRe.test(ctx);

      if (isPrepRange) {
        out.keyDates.prepStart = d1;
        out.keyDates.prepEnd = d2;
        if (!out.keyDates.projectStart && !hasExplicitProjectStart) out.keyDates.projectStart = d1;
      } else if (isProdRange) {
        out.keyDates.shootStart = d1;
        out.keyDates.shootEnd = d2;
        const daysDiff = Math.round((new Date(d2 + 'T00:00:00').getTime() - new Date(d1 + 'T00:00:00').getTime()) / 86400000) + 1;
        if (daysDiff >= 1 && daysDiff <= 30) out.shootDays = daysDiff;
      } else if (isPostRange) {
        out.keyDates.editingTarget = d2;
      } else if (isReviewRange) {
        if (!out.referencedDates.includes(d1)) out.referencedDates.push(d1);
        if (!out.referencedDates.includes(d2)) out.referencedDates.push(d2);
      } else if (existingDates?.has(d1) && existingDates?.has(d2) && !MUTATION_DATE_VERB_RE.test(ctx)) {
        if (!out.referencedDates.includes(d1)) out.referencedDates.push(d1);
        if (!out.referencedDates.includes(d2)) out.referencedDates.push(d2);
      } else if (/campaign|kampanye|proyek|project|pelaksanaan|publish|launch|tayang|periode/.test(ctx)) {
        // On an active project with existing dates, NEVER map a generic "proyek/campaign" date range
        // (or known shootStart..shootEnd dates) into projectStart / publish unless explicitly stated.
        const isKnownShootSpan = existingKeyDates?.shootStart === d1 || existingKeyDates?.shootEnd === d2;
        const explicitProjRange = /(?:project\s*start|mulai\s+proyek|awal\s+proyek|kick[- ]?off)/.test(ctx);
        const explicitPubRange = /(?:publish|publikasi|launch|tayang|go[- ]?live)/.test(ctx);
        if (hasActiveProjectDates && (isKnownShootSpan || (!explicitProjRange && !explicitPubRange))) {
          if (!out.referencedDates.includes(d1)) out.referencedDates.push(d1);
          if (!out.referencedDates.includes(d2)) out.referencedDates.push(d2);
        } else {
          if (!hasExplicitProjectStart && (!hasActiveProjectDates || explicitProjRange)) out.keyDates.projectStart = d1;
          if (!hasActiveProjectDates || explicitPubRange) out.keyDates.publish = d2;
        }
      } else {
        const normClause = clause.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!seenUnclassified.has(normClause)) {
          seenUnclassified.add(normClause);
          out.unclassifiedDates.push(clause);
        }
      }
    }

    // 2. Handle each individual date token using its own local context window (left + right)
    const singleMatches: { iso: string; idx: number; endIdx: number }[] = [];
    for (const m of clause.matchAll(singleRe)) {
      const idx = m.index ?? 0;
      if (inConsumed(idx)) continue;
      const iso = m[4]
        ? (isValidIsoDate(m[4]) ? m[4] : undefined)
        : resolveDateWithRollover(m[0], refYear, refMonth, monthYearHints);
      if (iso) singleMatches.push({ iso, idx, endIdx: idx + m[0].length });
    }

    let lastSingleRole: 'shoot' | 'prep' | 'post' | null = null;
    for (let si = 0; si < singleMatches.length; si++) {
      const { iso, idx, endIdx } = singleMatches[si];
      // Bound context window by neighboring single dates, consumed date ranges, AND comma/semicolon clauses
      // so adjacent schedule items (e.g. "mulai proyek X, pre-production Y–Z, production A–B, final assets ready C")
      // NEVER bleed date roles across clause separators.
      const prevSingleEnd = si > 0 ? singleMatches[si - 1].endIdx : 0;
      const prevConsumedEnd = consumedSpans.reduce((max, [, e]) => (e <= idx && e > max ? e : max), 0);
      const prevEnd = Math.max(prevSingleEnd, prevConsumedEnd);
      const nextSingleStart = si + 1 < singleMatches.length ? singleMatches[si + 1].idx : clause.length;
      const nextConsumedStart = consumedSpans.reduce((min, [s]) => (s >= endIdx && s < min ? s : min), clause.length);
      const nextStart = Math.min(nextSingleStart, nextConsumedStart);

      const rawLeft = clause.slice(Math.max(prevEnd, idx - 70), idx).toLowerCase();
      const leftSegs = rawLeft.split(/[,;]/);
      const leftCtx = leftSegs[leftSegs.length - 1];
      const rawRight = clause.slice(endIdx, Math.min(nextStart, endIdx + 40)).toLowerCase();
      const rightCtx = rawRight.split(/[,;]|\s+(?:dan|serta|lalu|kemudian|sedangkan|hingga|sampai)\s+/)[0];
      const localCtx = `${leftCtx} ${rightCtx}`;
      const gapFromPrev = si > 0 ? clause.slice(prevSingleEnd, idx).toLowerCase() : '';

      const isExplicitOtherRoleInGap =
        /(?:publish|publikasi|dipublikasi|tayang|rilis|launch|go[- ]?live|final\s+(?:asset|campaign|material)|materi\s+siap|video\s+siap|serah\s+terima|editing|post[- ]?prod|pre[- ]?prod|persiapan|project\s*start|mulai\s+proyek)/i.test(
          gapFromPrev,
        );
      const isPairedEndConnector =
        si > 0 &&
        !isExplicitOtherRoleInGap &&
        /^\s*(?:,|;|dan|serta|hingga|sampai|s\/?d|-|–|—|to)?\s*(?:selesai|berakhir|sampai|hingga|s\/?d|end(?:s|ed)?|until)\b/i.test(
          gapFromPrev,
        );

      const isShoot =
        hasStandaloneProduction(localCtx) || (lastSingleRole === 'shoot' && isPairedEndConnector);
      // Final Asset Delivery / Materials Ready / Video Ready / Deliverables Done MUST NEVER be mapped to publish!
      const isFinalDelivery =
        /final\s+(?:campaign\s+)?(?:asset|material)s?\s+(?:delivery|ready)|asset\s+delivery|final\s+delivery|aset\s+final|penyerahan\s+aset|serah\s+terima|(?:materi|materials?|aset|assets?|konten|content|deliverables?)(?:\s+[a-z0-9]+){0,3}\s+(?:siap|ready|selesai|rampung|final|delivery)|(video|hasil|film).{0,30}(siap|jadi|ready|rampung|final)|(siap|ready).{0,15}(?:video|materi|materials?|aset|assets?|konten)|diperkirakan\s+siap/.test(
          localCtx,
        );
      const isEdit = /\bedit(?:ing)?\b|post[- ]?prod(?:uction)?|pasca[- ]?produksi/.test(localCtx);
      // Product launch / availability in outlet ("Produk mulai tersedia di outlet pada 20 Januari 2027") is PUBLISH/LAUNCH, NEVER projectStart!
      const isProductAvailability = /(?:produk|menu).{0,25}(?:mulai\s+)?tersedia|tersedia\s+di\s+outlet/.test(localCtx);
      const isPrepEndOnly =
        /(?:persiapan|preparation|pre[- ]?prod(?:uction)?|pra[- ]?produksi)\s+(?:selesai|berakhir|hingga|sampai)/.test(localCtx) ||
        (lastSingleRole === 'prep' && isPairedEndConnector);
      const isExplicitPublishKeyword =
        isProductAvailability ||
        /publish|publikasi|dipublikasi|tayang|rilis|upload|posting|go[- ]?live|launch/.test(localCtx);
      const isPublish =
        !isFinalDelivery &&
        !isPrepEndOnly &&
        (isExplicitPublishKeyword ||
          (!hasConfirmedPublish && /deadline|tenggat|diharapkan\s+selesai|target\s+selesai|\bselesai\b/.test(localCtx)));
      const isExplicitPrepStart = /persiapan|preparation|prepare|pre[- ]?prod(?:uction)?|pra[- ]?produksi|brainstorm/.test(localCtx) && !isPrepEndOnly;
      const isExplicitProjectStartOnly =
        /(?:project\s*start(?:\s*date)?|tanggal\s+mulai\s+proyek|mulai\s+proyek|awal\s+proyek|start\s+proyek|kick[- ]?off|dilaksanakan\s+tanggal)/.test(
          localCtx,
        );
      const isExplicitProjectStart = isExplicitProjectStartOnly || isExplicitPrepStart;
      // On an active project that already has confirmed date facts, generic "mulai"/"start" MUST NOT
      // automatically map to keyDates.projectStart (requires explicit Project Start phrasing).
      const isStart =
        !isProductAvailability &&
        !isPrepEndOnly &&
        (isExplicitProjectStart || (!hasConfirmedKeyDates && !hasActiveProjectDates && /dilaksanakan|\bmulai\b|\bstart\b/.test(localCtx)));

      if (isFinalDelivery) {
        lastSingleRole = null;
        out.keyDates.videoReady = iso;
      } else if (isShoot) {
        lastSingleRole = 'shoot';
        if (!out.keyDates.shootStart) out.keyDates.shootStart = iso;
        else if (iso >= out.keyDates.shootStart) out.keyDates.shootEnd = iso;
        const consecutive = localCtx.match(/(\d+)\s*hari\s*(?:berturut|beruntun)/i);
        if (consecutive) {
          out.shootDays = Number(consecutive[1]);
          if (!out.keyDates.shootEnd) out.keyDates.shootEnd = addDays(iso, Number(consecutive[1]) - 1);
        }
      } else if (isPrepEndOnly) {
        lastSingleRole = 'prep';
        out.keyDates.prepEnd = iso;
      } else if (isEdit) {
        lastSingleRole = 'post';
        out.keyDates.editingTarget = iso;
      } else if (isStart && !isPublish) {
        if (isExplicitPrepStart) {
          lastSingleRole = 'prep';
          out.keyDates.prepStart = iso;
        } else {
          lastSingleRole = null;
        }
        // Known shootStart MUST NEVER be remapped to projectStart unless explicitly asked to change Project Start
        const matchesExistingShootStart = existingKeyDates?.shootStart === iso;
        const allowProjectStartWrite =
          (!matchesExistingShootStart || isExplicitProjectStartOnly) &&
          (isExplicitProjectStartOnly ||
            (!hasExplicitProjectStart && !hasConfirmedProjectStart && (isExplicitPrepStart || !hasActiveProjectDates)));
        if (allowProjectStartWrite) {
          out.keyDates.projectStart = iso;
          if (isExplicitProjectStartOnly) hasExplicitProjectStart = true;
        } else if (!isExplicitPrepStart && existingDates?.has(iso)) {
          if (!out.referencedDates.includes(iso)) out.referencedDates.push(iso);
        }
      } else if (isPublish && !isStart) {
        lastSingleRole = null;
        // Known shootEnd MUST NEVER be remapped to publish unless explicitly asked to change Publish
        const matchesExistingShootEnd = existingKeyDates?.shootEnd === iso;
        if (!matchesExistingShootEnd || isExplicitPublishKeyword) {
          out.keyDates.publish = iso;
        } else if (existingDates?.has(iso)) {
          if (!out.referencedDates.includes(iso)) out.referencedDates.push(iso);
        }
      } else if (isStart && isPublish) {
        lastSingleRole = null;
        const startInLeftOrRight = /project\s*start|mulai\s+proyek|dilaksanakan|persiapan|preparation|mulai|\bstart\b/.test(leftCtx) || /mulai|\bstart\b/.test(rightCtx);
        const pubInLeft = /publish|publikasi|dipublikasi|tayang|selesai|deadline|tenggat|launch|go[- ]?live|tersedia\s+di\s+outlet/.test(leftCtx);
        if (startInLeftOrRight && !pubInLeft && (isExplicitProjectStartOnly || (!hasExplicitProjectStart && !hasActiveProjectDates))) {
          if (isExplicitPrepStart) out.keyDates.prepStart = iso;
          if ((!isExplicitPrepStart || !hasExplicitProjectStart) && (isExplicitProjectStartOnly || existingKeyDates?.shootStart !== iso)) {
            out.keyDates.projectStart = iso;
          }
          if (isExplicitProjectStartOnly) hasExplicitProjectStart = true;
        } else if (isExplicitPublishKeyword || existingKeyDates?.shootEnd !== iso) {
          out.keyDates.publish = iso;
        }
      } else {
        lastSingleRole = null;
        // If this date already matches a known date in the active project and has no explicit date-role mutation,
        // treat it as a reference to existing data rather than an ambiguous new date.
        if (existingDates?.has(iso) && (!MUTATION_DATE_VERB_RE.test(localCtx) || isExplicitProjectStartOnly === false)) {
          if (!out.referencedDates.includes(iso)) out.referencedDates.push(iso);
          continue;
        }
        const normClause = clause.toLowerCase().replace(/\s+/g, ' ').trim();
        if (!seenUnclassified.has(normClause)) {
          seenUnclassified.add(normClause);
          out.unclassifiedDates.push(clause);
        }
      }
    }
  }
  // Build normalized structured Deliverables entities (merging attached spec sub-lines & deduplicating)
  if (deliverableGroups.length) {
    const delivDeadline = out.keyDates.videoReady || out.keyDates.publish || '';
    const parsed = deliverableGroups.map((g) =>
      parseStructuredDeliverable(g.raw, out.channels, delivDeadline, out.projectLead || 'TBD', g.specLines),
    );
    out.deliverables = normalizeDeliverables(parsed);
    out.deliverablesList = out.deliverables.map((d) => `${d.quantity} ${d.name}${d.specs ? `, ${d.specs}` : ''}`);
    out.deliverableNotes = out.deliverablesList.join('; ');
    // Reconcile any "Semua deliverables selesai..." KPI extracted in the same message with actual total outputs
    const totalOutputs = totalDeliverableOutputs(out.deliverables);
    if (totalOutputs > 0) {
      out.kpiSpecs.forEach((ks) => {
        if (ks.category === 'deliverable' && ks.target === undefined) {
          ks.target = totalOutputs;
          ks.unit = 'output';
        }
      });
    }
  }
  out.equipment = Array.from(new Set(out.equipment));
  out.fieldCount =
    Number(!!out.projectTitle) + Number(!!out.projectType) + Number(!!out.projectLead) + Number(!!out.projectOwner) + Number(!!out.postProductionPic) +
    out.assignments.length + out.teamRoles.length + Number(out.crewCount !== undefined) +
    out.talents.length + Object.keys(out.keyDates).length + Number(!!out.deliverable) + Number(!!out.deliverableNotes) +
    out.deliverablesList.length + Number(!!out.productSummary) + out.objectivesList.length + Number(!!out.creativeDirection) +
    Number(!!out.targetAudience) + Number(!!out.businessContext) + Number(!!out.kpiTargetsNote) +
    out.kpiSpecs.length + out.channels.length + out.equipment.length + out.budgetAllocations.length +
    Number(out.additionalEquipmentCost !== undefined) + Number(out.transportCost !== undefined) + Number(out.mealPerPersonPerDay !== undefined) +
    Number(out.budgetCeiling !== undefined);
  out.isPureAnalytical =
    out.clauseClassifications.length > 0 &&
    out.fieldCount === 0 &&
    out.unclassifiedDates.length === 0 &&
    out.clauseClassifications.every((c) => c.kind !== 'project_fact');
  return out;
}

export function getMetadataAuthorityLabel(prov?: FieldProvenanceEntry, currentValue?: string): string {
  const val = (currentValue || prov?.value || '').trim();
  if (!val || /^tbd(?:\s|$|\()/i.test(val) || /unconfirmed/i.test(val)) return 'Needs Confirmation';
  if (!prov) return 'Default';
  if (prov.authority === 'user_confirmed' || (prov.status === 'confirmed' && (prov.sourceType === 'user_brief' || prov.sourceType === 'user_update' || prov.sourceType === 'user_manual_edit'))) {
    return 'User Confirmed';
  }
  if (prov.authority === 'deterministic_calculation' || prov.sourceType === 'deterministic' || prov.status === 'derived') {
    return 'Derived';
  }
  if (prov.authority === 'ai_recommended' || prov.sourceType === 'ai_recommended' || prov.sourceType === 'proposed' || prov.status === 'proposed') {
    return 'AI Proposed';
  }
  if (prov.sourceType === 'inferred') {
    return prov.authority === 'needs_confirmation' && /^tbd/i.test(val) ? 'Needs Confirmation' : 'Default';
  }
  if (prov.authority === 'needs_confirmation' || prov.status === 'needs_confirmation') {
    return 'Needs Confirmation';
  }
  return 'Default';
}

/* ---------------- Semantic KPI Normalization & Equivalency ---------------- */
const KPI_RESERVATION_UNITS = new Set([
  'pax',
  'orang',
  'people',
  'person',
  'persons',
  'tamu',
  'guest',
  'guests',
  'reservasi',
  'reservation',
  'reservations',
  'booking',
  'bookings',
  'meja',
  'table',
  'tables',
  'customer',
  'customers',
  'pelanggan',
  'peserta',
  'seats',
  'seat',
]);

export function normalizeKpiUnit(unit?: string): string {
  const u = (unit || '').trim().toLowerCase();
  if (!u) return '';
  if (KPI_RESERVATION_UNITS.has(u)) return 'booking_pax';
  if (/^(%|persen|percent|percentage)$/.test(u)) return '%';
  if (/^(views?|tayangan|penayangan|tontonan)$/.test(u)) return 'views';
  if (/^(reach|jangkauan)$/.test(u)) return 'reach';
  if (/^(impressions?|impresi)$/.test(u)) return 'impressions';
  if (/^(hari|day|days|wd|hk|working\s*days?)$/.test(u)) return 'days';
  if (/^(outputs?|aset|assets?|deliverables?)$/.test(u)) return 'outputs';
  if (/^(videos?|reels?)$/.test(u)) return 'video';
  if (/^(fotos?|photos?)$/.test(u)) return 'photo';
  if (/^(konversi|conversions?)$/.test(u)) return 'conversion';
  if (/^(clicks?|klik)$/.test(u)) return 'clicks';
  if (/^(leads?|inquir(?:y|ies))$/.test(u)) return 'leads';
  return u;
}

export function extractKpiConcept(name: string): string {
  const n = (name || '').toLowerCase();
  if (/\b(reservasi|reservations?|bookings?|table\s+bookings?|dining\s+reservations?|iftar\s+reservations?|pemesanan\s+meja)\b/i.test(n)) {
    return 'reservation_booking';
  }
  if (/\b(reach|jangkauan)\b/i.test(n)) return 'reach';
  if (/\b(views?|tayangan|penayangan)\b/i.test(n)) return 'views';
  if (/\b(impressions?|impresi)\b/i.test(n)) return 'impressions';
  if (/\b(engagement|interaksi)\b/i.test(n)) return 'engagement';
  if (/\b(sales\s*growth|pertumbuhan\s*penjualan|revenue|omzet|omset|penjualan)\b/i.test(n)) return 'sales_revenue';
  if (/\b(click[- ]?through|\bctr\b|clicks?|klik)\b/i.test(n)) return 'clicks_ctr';
  if (/\b(leads?|inquir(?:y|ies))\b/i.test(n)) return 'leads';
  if (/\b(pre[- ]?orders?)\b/i.test(n)) return 'preorder';
  if (/\b(reels?|videos?|teaser)\b/i.test(n)) return 'deliverable_video';
  if (/\b(foto|photo|photos)\b/i.test(n)) return 'deliverable_photo';
  return '';
}

const kpiPlatformToken = (n: string) =>
  n.toLowerCase().match(/\b(instagram|ig|tiktok|youtube|yt|whatsapp|wa|facebook|fb|outlet|website)\b/)?.[1] || '';

export function areKpisSemanticallyEquivalent(
  a: { name: string; category?: string; target?: number | null; unit?: string },
  b: { name: string; category?: string; target?: number | null; unit?: string },
): boolean {
  const nameA = (a.name || '').trim().toLowerCase();
  const nameB = (b.name || '').trim().toLowerCase();
  if (nameA && nameA === nameB) return true;

  const platA = kpiPlatformToken(a.name);
  const platB = kpiPlatformToken(b.name);
  if (platA && platB && platA !== platB) return false;

  const unitA = normalizeKpiUnit(a.unit);
  const unitB = normalizeKpiUnit(b.unit);
  const conceptA = extractKpiConcept(a.name);
  const conceptB = extractKpiConcept(b.name);
  const targetsMatch =
    a.target != null && b.target != null ? a.target === b.target : a.target == null || b.target == null;

  // Synonymous concepts (e.g., Business Reservations: 250 reservations === Iftar Reservations: 250 pax)
  if (conceptA && conceptA === conceptB && targetsMatch && (!unitA || !unitB || unitA === unitB)) {
    return true;
  }
  // Distinct non-empty concepts (e.g., reach vs views, video vs photo) NEVER merge
  if (conceptA && conceptB && conceptA !== conceptB) return false;

  return Boolean(
    a.category &&
      b.category &&
      a.category === b.category &&
      a.target != null &&
      b.target != null &&
      a.target === b.target &&
      unitA &&
      unitA === unitB,
  );
}

/* ---------------- merge (additive, never silent override) ---------------- */
export interface MergeResult {
  facts: ProjectFacts;
  newClarifications: string[];
  applied: string[];
}

export interface ProvenanceContext {
  projectId?: string;
  sessionId?: string;
  sourceType?: FieldProvenanceEntry['sourceType'];
}

export function mergeFacts(
  base: ProjectFacts | undefined,
  ext: ExtractedFacts,
  message: string,
  today: string,
  prov?: ProvenanceContext,
): MergeResult {
  const now = new Date().toISOString();
  const facts: ProjectFacts = base ? JSON.parse(JSON.stringify(base)) : emptyFacts(today);
  if (!facts.fieldProvenance) facts.fieldProvenance = {};
  if (!facts.fieldChangeHistory) facts.fieldChangeHistory = [];
  const correction = isCorrectionMessage(message);
  const newClarifications: string[] = [];
  const applied: string[] = [];
  const srcType = prov?.sourceType || (base ? 'user_update' : 'user_brief');
  const recordProv = (field: string, val: string, dataType = 'string', status: DataStatus = 'confirmed') => {
    const prevVal = facts.fieldProvenance![field]?.value ?? '';
    if (prevVal !== val) {
      const changeRec: FieldChangeRecord = {
        id: newId(),
        field,
        previousValue: prevVal || '(empty)',
        newValue: val,
        sourceOfChange: correction ? 'user_correction' : srcType === 'user_brief' ? 'user_brief' : 'user_update',
        timestamp: now,
        confirmationStatus: status,
      };
      facts.fieldChangeHistory!.push(changeRec);
    }
    facts.fieldProvenance![field] = {
      value: val,
      dataType,
      source: srcType === 'user_brief' ? 'User Brief' : srcType === 'user_update' ? 'User Update' : srcType,
      sourceProjectId: prov?.projectId,
      sourceSessionId: prov?.sessionId,
      updatedAt: now,
      confirmedAt: status === 'confirmed' ? now : undefined,
      editedBy: srcType === 'user_brief' || srcType === 'user_update' || srcType === 'user_manual_edit' ? 'user' : 'agent',
      sourceType: srcType,
      authority: status === 'confirmed' ? 'user_confirmed' : 'ai_recommended',
      status,
    };
  };

  const note = message.trim();
  const isDuplicateNote = Boolean(note && facts.notes.some((n) => n.text === note));
  if (note && !isDuplicateNote) facts.notes.push({ ts: now, text: note });

  const normalizeQuestion = (q: string) =>
    q
      .toLowerCase()
      .replace(/["'“”‘’`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const refYear = Number(today.slice(0, 4)) || new Date().getFullYear();
  migrateClarificationState(facts, today);

  const recordAnswerAndResolve = (
    c: FactClarification,
    mappedFields: string[],
    extractedSummary: string,
  ) => {
    resolveClarificationRecord(facts, c, {
      rawAnswer: note || extractedSummary,
      extractedSummary,
      mappedFields,
      now,
    });
  };

  /**
   * Persistent clarification creator / conflict reopener:
   * - Never duplicates an open, reopened, or semantically equivalent clarification.
   * - Never recreates a resolved DATE_UNCLASSIFIED_* question for dates already resolved/confirmed.
   * - For genuine contradictions (reopenOnContradiction=true), reopens a previously resolved conflict
   *   with both values clearly displayed instead of creating a duplicate record.
   */
  const ask = (
    code: string,
    question: string,
    opts?: {
      referencedDates?: string[];
      fieldKey?: string;
      reopenOnContradiction?: boolean;
      reopenReason?: string;
    },
  ) => {
    const normQ = normalizeQuestion(question);
    const refDates = opts?.referencedDates?.length
      ? Array.from(new Set(opts.referencedDates)).sort()
      : findDates(question, refYear);
    const semKey = buildClarificationSemanticKey(code, question, refDates);

    const existing = facts.clarifications.find(
      (c) =>
        c.code === code ||
        normalizeQuestion(c.question) === normQ ||
        (semKey && c.semanticKey === semKey),
    );

    if (existing) {
      if (existing.status === 'open' || existing.status === 'reopened') {
        // Already active — update wording only if a contradiction gives clearer dual-value context, NEVER duplicate!
        if (opts?.reopenOnContradiction && existing.question !== question) {
          existing.question = question;
          existing.reopenReason = opts.reopenReason;
        }
        return;
      }
      if (existing.status === 'resolved' || existing.status === 'answered') {
        if (opts?.reopenOnContradiction) {
          const reopened = reopenClarificationOnContradiction(facts, existing, {
            question,
            reopenReason: opts.reopenReason || 'New user statement contradicts previously confirmed fact',
            now,
          });
          if (reopened) newClarifications.push(question);
        }
        // Otherwise already resolved/answered — NEVER recreate!
        return;
      }
    }

    const item: FactClarification = {
      id: newId(),
      code,
      question,
      status: 'open',
      createdAt: now,
      semanticKey: semKey,
      referencedDates: refDates.length ? refDates : undefined,
      fieldKey: opts?.fieldKey,
    };
    facts.clarifications.push(item);
    syncTrackerFromClarifications(facts);
    newClarifications.push(question);
  };

  const resolve = (code: string, mappedFields: string[] = [], summary = '') => {
    const semKey = buildClarificationSemanticKey(code, '', []);
    facts.clarifications.forEach((c) => {
      const active = c.status === 'open' || c.status === 'reopened' || c.status === 'answered';
      if (active && (c.code === code || (semKey && c.semanticKey === semKey))) {
        recordAnswerAndResolve(c, mappedFields.length ? mappedFields : [code], summary || note || code);
      }
    });
  };

  function setScalar<K extends keyof ProjectFacts>(key: K, value: ProjectFacts[K] | undefined, label: string, show: (v: ProjectFacts[K]) => string) {
    if (value === undefined) return;
    const cur = facts[key];
    const fieldExplicitlyCorrected = isExplicitFieldCorrection(message, String(key));
    if (cur === undefined || JSON.stringify(cur) === JSON.stringify(value)) {
      if (cur === undefined) applied.push(`${label}: ${show(value)}`);
      facts[key] = value;
      resolve(`CONFLICT_${String(key)}`, [String(key)], `${label}: ${show(value)}`);
    } else if (fieldExplicitlyCorrected) {
      facts.changeLog.push({ ts: now, text: `${label}: ${show(cur)} → ${show(value)} (koreksi pengguna)` });
      facts[key] = value;
      applied.push(`${label}: ${show(value)} (dikoreksi)`);
      resolve(`CONFLICT_${String(key)}`, [String(key)], `${label}: ${show(cur)} → ${show(value)}`);
    } else {
      ask(
        `CONFLICT_${String(key)}`,
        `${label} sebelumnya "${show(cur)}", pesan terbaru menyebut "${show(value)}". Mana yang benar? (data lama dipertahankan sampai Anda konfirmasi)`,
        {
          fieldKey: String(key),
          reopenOnContradiction: true,
          reopenReason: `Confirmed "${show(cur)}" vs new "${show(value)}"`,
        },
      );
    }
  }

  setScalar('projectTitle', ext.projectTitle, 'Judul Proyek', String);
  if (ext.projectTitle && facts.projectTitle === ext.projectTitle) recordProv('projectTitle', ext.projectTitle, 'string');
  setScalar('projectType', ext.projectType, 'Tipe Proyek', String);
  if (ext.projectType && facts.projectType === ext.projectType) recordProv('projectType', ext.projectType, 'string');
  setScalar('projectLead', ext.projectLead, 'Project Lead', String);
  if (ext.projectLead && facts.projectLead === ext.projectLead) recordProv('projectLead', ext.projectLead, 'string');
  setScalar('projectOwner', ext.projectOwner, 'Project Owner', String);
  if (ext.projectOwner && facts.projectOwner === ext.projectOwner) {
    recordProv('projectOwner', ext.projectOwner, 'string');
    recordProv('core.owner', ext.projectOwner, 'string');
  }
  setScalar('department', ext.department, 'Departemen', String);
  if (ext.department && facts.department === ext.department) {
    recordProv('department', ext.department, 'string');
    recordProv('core.department', ext.department, 'string');
  }
  setScalar('priority', ext.priority, 'Prioritas', String);
  if (ext.priority && facts.priority === ext.priority) {
    recordProv('priority', ext.priority, 'enum');
    recordProv('core.priority', ext.priority, 'enum');
  }
  setScalar('productSummary', ext.productSummary, 'Informasi Produk & Background', String);
  if (ext.productSummary && facts.productSummary === ext.productSummary) {
    recordProv('productSummary', ext.productSummary, 'text');
    recordProv('assessment.background', ext.productSummary, 'text');
  }
  setScalar('creativeDirection', ext.creativeDirection, 'Creative Direction', String);
  if (ext.creativeDirection && facts.creativeDirection === ext.creativeDirection) recordProv('creativeDirection', ext.creativeDirection, 'text');
  setScalar('postProductionPic', ext.postProductionPic, 'PIC Post-production', String);
  if (ext.postProductionPic && facts.postProductionPic === ext.postProductionPic) recordProv('postProductionPic', ext.postProductionPic, 'string');
  setScalar('crewCount', ext.crewCount, 'Total crew/team', (v) => `${v} orang`);
  if (ext.crewCount !== undefined && facts.crewCount === ext.crewCount) recordProv('crewCount', String(ext.crewCount));
  setScalar('shootDays', ext.shootDays, 'Durasi shooting', (v) => `${v} hari`);
  setScalar('deliverable', ext.deliverable, 'Output', (v) => (v ? `${v.count} video × ${v.durationMinutes} menit` : ''));
  setScalar('deliverableNotes', ext.deliverableNotes, 'Deliverables / Produk', String);
  setScalar('targetAudience', ext.targetAudience, 'Target Audience', String);
  if (ext.targetAudience && facts.targetAudience === ext.targetAudience) {
    recordProv('targetAudience', ext.targetAudience, 'text');
    recordProv('assessment.audience', ext.targetAudience, 'text');
  }
  setScalar('businessContext', ext.businessContext, 'Konteks Bisnis', String);
  if (ext.businessContext && facts.businessContext === ext.businessContext) {
    if (correction) facts.productSummary = ext.businessContext;
    recordProv('businessContext', ext.businessContext, 'text');
    recordProv('assessment.background', ext.businessContext, 'text');
  }
  setScalar('kpiTargetsNote', ext.kpiTargetsNote, 'Target KPI', String);
  if (ext.kpiTargetsNote && facts.kpiTargetsNote === ext.kpiTargetsNote) recordProv('kpiTargetsNote', ext.kpiTargetsNote, 'text');
  setScalar('additionalEquipmentCost', ext.additionalEquipmentCost, 'Biaya tambahan equipment', (v) => `Rp${v}`);
  setScalar('transportCost', ext.transportCost, 'Biaya transport', (v) => `Rp${v}`);
  setScalar('mealPerPersonPerDay', ext.mealPerPersonPerDay, 'Konsumsi per orang/hari', (v) => `Rp${v}`);
  setScalar('mealDays', ext.mealDays, 'Hari konsumsi', (v) => `${v} hari`);
  setScalar('budgetCeiling', ext.budgetCeiling, 'Budget ceiling', (v) => `Rp${v}`);
  if (ext.budgetCeiling !== undefined && facts.budgetCeiling === ext.budgetCeiling) recordProv('budgetCeiling', String(ext.budgetCeiling));
  if (ext.budgetEstimateRequested) facts.budgetEstimateRequested = true;

  /* fixed dates: user-confirmed constraints */
  const dateLabel: Record<KeyDateKey, string> = {
    projectStart: 'Project Start',
    prepStart: 'Mulai persiapan (Pre-production)',
    prepEnd: 'Selesai persiapan (Pre-production)',
    shootStart: 'Mulai shooting',
    shootEnd: 'Selesai shooting',
    editingTarget: 'Target editing selesai',
    videoReady: 'Final Asset Delivery / Materi siap',
    publish: 'Tanggal publish / launch',
  };
  const confirmedDateFieldsThisTurn: string[] = [];
  (Object.keys(ext.keyDates) as KeyDateKey[]).forEach((k) => {
    const v = ext.keyDates[k]!;
    const cur = facts.keyDates[k];
    const explicitForKey = isExplicitFieldCorrection(message, `keyDates.${k}`);
    // When user specifies Pre-production range (prepStart..prepEnd) alongside an already-confirmed projectStart
    // that matches the start of Production (e.g. Project Start 4 Jan, Pre-production 21 Des - 3 Jan), do NOT raise a false projectStart conflict!
    if (k === 'projectStart' && cur && cur !== v && ext.keyDates.prepStart === v && ext.keyDates.prepEnd && ext.keyDates.prepEnd < cur) {
      return;
    }
    // Acceptance Criteria 3 & 4: Dates already known as shootStart / shootEnd MUST NEVER overwrite
    // confirmed projectStart / publish (or spawn false conflicts) unless explicitly requested!
    if (k === 'projectStart' && cur && cur !== v && facts.keyDates.shootStart === v && !explicitForKey) {
      return;
    }
    if (k === 'publish' && cur && cur !== v && facts.keyDates.shootEnd === v && !explicitForKey) {
      return;
    }
    if (!cur) {
      facts.keyDates[k] = v;
      applied.push(`${dateLabel[k]}: ${v}`);
      recordProv(`keyDates.${k}`, v);
      confirmedDateFieldsThisTurn.push(`keyDates.${k}`);
      resolve(`DATE_${k}`, [`keyDates.${k}`], `${dateLabel[k]}: ${v}`);
    } else if (cur !== v) {
      const hasActiveConflict = facts.clarifications.some(
        (c) => (c.status === 'open' || c.status === 'reopened') && c.code === `DATE_${k}`,
      );
      if (explicitForKey || (hasActiveConflict && isConfirmChoiceMessage(message))) {
        facts.changeLog.push({ ts: now, text: `${dateLabel[k]}: ${cur} → ${v} (koreksi pengguna)` });
        facts.keyDates[k] = v;
        applied.push(`${dateLabel[k]}: ${v} (dikoreksi)`);
        recordProv(`keyDates.${k}`, v);
        confirmedDateFieldsThisTurn.push(`keyDates.${k}`);
        resolve(`DATE_${k}`, [`keyDates.${k}`], `${dateLabel[k]}: ${cur} → ${v}`);
      } else {
        ask(
          `DATE_${k}`,
          `${dateLabel[k]} sebelumnya ${cur}, pesan terbaru menyebut ${v}. Mana yang benar? (tanggal lama dipertahankan, tidak diubah diam-diam)`,
          {
            referencedDates: [cur, v],
            fieldKey: `keyDates.${k}`,
            reopenOnContradiction: true,
            reopenReason: `Confirmed ${dateLabel[k]} (${cur}) contradicts new date (${v})`,
          },
        );
      }
    } else {
      recordProv(`keyDates.${k}`, v);
      confirmedDateFieldsThisTurn.push(`keyDates.${k}`);
      // User explicitly reconfirmed the existing value -> resolve any open/reopened conflict on this date
      resolve(`DATE_${k}`, [`keyDates.${k}`], `${dateLabel[k]}: ${v} (dikonfirmasi)`);
    }
  });

  // Answer-to-Question Mapping: resolve ANY open/reopened/answered DATE_UNCLASSIFIED_* clarifications
  // whose referenced dates are now accounted for by user-confirmed keyDates / confirmed phase ranges!
  facts.clarifications.forEach((c) => {
    if (c.status === 'resolved') return;
    if (!c.code.startsWith('DATE_UNCLASSIFIED_')) return;
    const quoted = c.question.match(/"([^"]+)"/)?.[1] || c.question;
    const cDates = c.referencedDates?.length ? c.referencedDates : findDates(quoted, refYear);
    if (cDates.length > 0 && cDates.every((d) => isDateCoveredByConfirmedFacts(d, facts))) {
      const mapped =
        confirmedDateFieldsThisTurn.length > 0
          ? confirmedDateFieldsThisTurn
          : (Object.keys(facts.keyDates) as KeyDateKey[])
            .filter((k) => {
              const v = facts.keyDates[k];
              return v && cDates.includes(v);
            })
            .map((k) => `keyDates.${k}`);
      const summary = applied.length ? applied.join('; ') : `Confirmed dates: ${cDates.join(', ')}`;
      recordAnswerAndResolve(c, mapped.length ? mapped : ['keyDates'], summary);
    }
  });

  // Stable semantic-keyed DATE_UNCLASSIFIED_* creation:
  // NEVER create a new question for dates already covered by confirmed facts or already resolved!
  const seenUnclassSem = new Set<string>();
  ext.unclassifiedDates.forEach((c) => {
    const cDates = findDates(c, refYear);
    if (cDates.length > 0 && cDates.every((d) => isDateCoveredByConfirmedFacts(d, facts))) {
      return; // Already confirmed in structured project facts — never ask again!
    }
    const slug = c
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32);
    const code = `DATE_UNCLASSIFIED_${slug}`;
    const qText = `Tanggal pada kalimat "${c}" belum jelas peruntukannya (persiapan, shooting, editing, siap, atau publish?).`;
    const semKey = buildClarificationSemanticKey(code, qText, cDates);
    if (seenUnclassSem.has(semKey)) return;
    seenUnclassSem.add(semKey);
    ask(code, qText, {
      referencedDates: cDates,
      fieldKey: 'timeline',
      reopenOnContradiction: false,
    });
  });

  /* assignments: one person may handle many brands; union, never delete */
  ext.assignments.forEach((a) => {
    const ex = facts.assignments.find((x) => x.name.toLowerCase() === a.name.toLowerCase());
    if (ex) {
      const before = ex.brands.length;
      a.brands.forEach((b) => {
        if (!ex.brands.some((x) => x.toLowerCase() === b.toLowerCase())) ex.brands.push(b);
      });
      if (ex.brands.length > before) applied.push(`PIC ${ex.name}: ${ex.brands.join(', ')}`);
    } else {
      const item: PicAssignment = { id: newId(), name: a.name, role: 'PIC Brand', brands: [...a.brands] };
      facts.assignments.push(item);
      applied.push(`PIC ${a.name}: ${a.brands.join(', ')}`);
    }
  });

  ext.talents.forEach((t) => {
    const ex = facts.talents.find((x) => x.kind === t.kind);
    if (!ex) {
      facts.talents.push(t);
      applied.push(`Talent ${t.kind}: ${t.count ?? '?'} orang${t.paid ? ` × Rp${t.feePerPerson ?? '?'}` : ' (unpaid)'}`);
    } else {
      const same = ex.count === (t.count ?? ex.count) && ex.feePerPerson === (t.feePerPerson ?? ex.feePerPerson);
      if (!same) {
        if (isExplicitFieldCorrection(message, 'talents')) {
          facts.changeLog.push({ ts: now, text: `Talent ${t.kind}: diperbarui (koreksi pengguna)` });
          Object.assign(ex, { count: t.count ?? ex.count, feePerPerson: t.feePerPerson ?? ex.feePerPerson, paid: t.paid });
        } else ask(`CONFLICT_talent_${t.kind}`, `Data talent ${t.kind} berbeda dari sebelumnya. Mana yang benar?`);
      }
    }
  });

  ext.channels.forEach((c) => {
    if (!facts.channels.includes(c)) {
      facts.channels.push(c);
      applied.push(`Channel: ${c}`);
    }
  });
  ext.equipment.forEach((e) => {
    if (!facts.equipment.includes(e)) {
      facts.equipment.push(e);
      applied.push(`Equipment: ${e}`);
    }
  });

  /* team roles (additive by role name, preserving category & responsibility metadata) */
  if (ext.teamRoles.length) {
    if (!facts.teamRoles) facts.teamRoles = [];
    ext.teamRoles.forEach((tr) => {
      const ex = facts.teamRoles!.find((x) => x.role.toLowerCase() === tr.role.toLowerCase());
      if (!ex) {
        facts.teamRoles!.push({
          ...tr,
          category: tr.category || classifyTeamRoleCategory(tr.role, tr.person, facts.projectOwner, facts.projectLead),
        });
        applied.push(`Role tim: ${tr.person ? `${tr.person} (${tr.role})` : tr.role}`);
      } else {
        if (tr.person && !ex.person) ex.person = tr.person;
        if (tr.category && !ex.category) ex.category = tr.category;
        if (tr.responsibility && !ex.responsibility) ex.responsibility = tr.responsibility;
      }
    });
    recordProv('teamRoles', `${facts.teamRoles.length} roles`);
  }

  /* objectives list (additive union) */
  if (ext.objectivesList.length) {
    if (!facts.objectivesList) facts.objectivesList = [];
    ext.objectivesList.forEach((obj) => {
      if (!facts.objectivesList!.some((x) => x.toLowerCase() === obj.toLowerCase())) {
        facts.objectivesList!.push(obj);
        applied.push(`Objective: ${obj}`);
      }
    });
    recordProv('objectivesList', `${facts.objectivesList.length} objectives`, 'array');
  }

  /* deliverables list & canonical structured deliverables (normalized, deduplicated, synced deadline) */
  if (ext.deliverables.length) {
    const mergedDelivs = normalizeDeliverables([...(facts.deliverables || []), ...ext.deliverables]);
    facts.deliverables = mergedDelivs;
    facts.deliverablesList = mergedDelivs.map((d) => `${d.quantity} ${d.name}${d.specs ? `, ${d.specs}` : ''}`);
    facts.deliverableNotes = facts.deliverablesList.join('; ');
    applied.push(`Deliverables terstruktur: ${mergedDelivs.length} tipe (${totalDeliverableOutputs(mergedDelivs)} total output)`);
    recordProv('deliverables', `${mergedDelivs.length} deliverables (${totalDeliverableOutputs(mergedDelivs)} outputs)`, 'array');
  } else if (ext.deliverablesList.length) {
    if (!facts.deliverablesList) facts.deliverablesList = [];
    ext.deliverablesList.forEach((d) => {
      if (!isSpecOnlyLine(d) && !facts.deliverablesList!.some((x) => x.toLowerCase() === d.toLowerCase())) {
        facts.deliverablesList!.push(d);
        applied.push(`Deliverable: ${d}`);
      }
    });
    facts.deliverableNotes = facts.deliverablesList.join('; ');
    recordProv('deliverablesList', `${facts.deliverablesList.length} deliverables`, 'array');
  }
  // Sync final delivery deadline onto existing structured deliverables when Stage 2 provides videoReady (18 Jan)
  if (facts.deliverables?.length && (facts.keyDates.videoReady || facts.keyDates.publish)) {
    const targetDl = facts.keyDates.videoReady || facts.keyDates.publish || '';
    facts.deliverables.forEach((del) => {
      if (!del.deadline || (facts.keyDates.videoReady && del.deadline === facts.keyDates.publish)) {
        del.deadline = targetDl;
      }
    });
  }

  /* explicit budget allocations table (update matching category or append) */
  if (ext.budgetAllocations.length) {
    if (!facts.budgetAllocations) facts.budgetAllocations = [];
    ext.budgetAllocations.forEach((b) => {
      const ex = facts.budgetAllocations!.find((x) => x.category.toLowerCase() === b.category.toLowerCase());
      if (!ex) {
        facts.budgetAllocations!.push(b);
        applied.push(`Budget ${b.category}: Rp${b.amount.toLocaleString('id-ID')}`);
      } else if (ex.amount !== b.amount && (!base || isExplicitFieldCorrection(message, 'budgetAllocations'))) {
        ex.amount = b.amount;
        applied.push(`Budget ${b.category}: Rp${b.amount.toLocaleString('id-ID')} (diperbarui)`);
      }
    });
    recordProv('budgetAllocations', `${facts.budgetAllocations.length} items`);
  }

  /* explicit KPI targets (update matching KPI name or semantic equivalent) */
  if (ext.kpiSpecs.length) {
    if (!facts.kpiSpecs) facts.kpiSpecs = [];
    ext.kpiSpecs.forEach((kp) => {
      const ex = facts.kpiSpecs!.find((x) => areKpisSemanticallyEquivalent(x, kp));
      if (!ex) {
        facts.kpiSpecs!.push(kp);
        applied.push(`KPI ${kp.name}: ${kp.target !== undefined ? `${kp.target} ${kp.unit}` : 'TBD'}`);
      } else {
        // Prefer more specific explicit KPI label (e.g. "Main course sales growth" over inline "Sales Growth")
        if (kp.name.length > ex.name.length) ex.name = kp.name;
        if (kp.target !== undefined && ex.target !== kp.target && (!base || isExplicitFieldCorrection(message, 'kpiSpecs'))) {
          ex.target = kp.target;
          ex.unit = kp.unit;
        }
        if (kp.period) ex.period = kp.period;
        if (kp.pic) ex.pic = kp.pic;
      }
    });
    recordProv('kpiSpecs', `${facts.kpiSpecs.length} KPIs`);
  }

  // Reconcile "Semua deliverables selesai..." KPI target with actual total output count (sum of deliverable quantities, e.g. 19)
  if (facts.deliverables?.length && facts.kpiSpecs?.length) {
    const totalOutputs = totalDeliverableOutputs(facts.deliverables);
    if (totalOutputs > 0) {
      facts.kpiSpecs.forEach((kp) => {
        if (kp.category === 'deliverable' && (kp.target === undefined || /semua\s+deliverable|seluruh\s+deliverable|all\s+deliverable/i.test(kp.name))) {
          kp.target = totalOutputs;
          kp.unit = 'output';
        }
      });
    }
  }

  return { facts, newClarifications, applied };
}

/* ---------------- derived conflicts (always recomputed from current facts) ---------------- */
export interface FactConflict {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  question?: string;
}

const DAY_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const dayName = (iso: string) => DAY_ID[new Date(iso + 'T00:00:00').getDay()];

export function deriveFactConflicts(f: ProjectFacts, today: string): FactConflict[] {
  const k = f.keyDates;
  const out: FactConflict[] = [];
  const C = (code: string, severity: FactConflict['severity'], message: string, question?: string) => out.push({ code, severity, message, question });

  if (k.shootStart && k.shootEnd && k.shootEnd < k.shootStart) C('SHOOT_RANGE', 'critical', `Shooting selesai (${k.shootEnd}) lebih awal dari mulai (${k.shootStart}).`, 'Rentang tanggal shooting terbalik. Mana tanggal mulai & selesai yang benar?');
  if (k.shootEnd && k.editingTarget && k.editingTarget <= k.shootEnd) {
    C(
      'EDITING_BEFORE_SHOOT_END',
      'critical',
      `Target editing selesai (${k.editingTarget}) bersamaan/lebih awal dari akhir shooting (${k.shootEnd})${k.videoReady ? `, sementara video diperkirakan siap ${k.videoReady}` : ''}. Editing final tidak dapat selesai sebelum seluruh footage tersedia kecuali menerapkan workflow editing paralel (on-set/daily ingest).`,
      `Target editing ${k.editingTarget} bentrok dengan shooting yang selesai ${k.shootEnd}${k.videoReady ? ` (video siap ${k.videoReady})` : ''}. Apakah editing paralel on-set memungkinkan, atau tanggal target editing perlu diubah (mis. 9–10 Desember)?`,
    );
  }
  if (k.videoReady && k.editingTarget && k.videoReady < k.editingTarget) C('READY_BEFORE_EDITING', 'critical', `Video siap (${k.videoReady}) lebih awal dari target editing (${k.editingTarget}).`, 'Video siap lebih awal dari target editing selesai. Mana yang benar?');
  if (k.videoReady && k.shootEnd && k.videoReady <= k.shootEnd) C('READY_BEFORE_SHOOT_END', 'critical', `Video siap (${k.videoReady}) tidak setelah shooting selesai (${k.shootEnd}).`, 'Video siap tidak boleh sebelum shooting selesai. Tanggal mana yang benar?');
  if (k.publish && k.videoReady && k.publish < k.videoReady) C('PUBLISH_BEFORE_READY', 'critical', `Publish (${k.publish}) lebih awal dari video siap (${k.videoReady}).`, 'Publish lebih awal dari video siap. Tanggal mana yang benar?');
  if (k.projectStart && k.shootStart && k.projectStart > k.shootStart) C('START_AFTER_SHOOT', 'critical', `Mulai persiapan (${k.projectStart}) setelah shooting mulai (${k.shootStart}).`, 'Persiapan dimulai setelah shooting. Tanggal mana yang benar?');
  const created = f.createdOn || today;
  (Object.keys(k) as KeyDateKey[]).forEach((key) => {
    const d = k[key]!;
    if (key === 'prepStart' && d === k.projectStart) return;
    if (d < created) {
      const isStartKey = key === 'projectStart' || key === 'prepStart';
      const critical = !isStartKey;
      C(`PAST_${key}`, critical ? 'critical' : 'warning', `Tanggal ${key} (${d}) sudah lewat dibanding tanggal proposal dibuat (${created})${isStartKey ? ' — dicatat sebagai pekerjaan yang sudah berjalan' : ''}.`, critical ? `Tanggal ${key} (${d}) sudah lewat saat proposal dibuat (${created}). Apakah tanggalnya salah atau memang sudah berlangsung?` : undefined);
    }
  });
  for (const key of ['shootStart', 'shootEnd'] as KeyDateKey[]) {
    const d = k[key];
    if (d && [0, 6].includes(new Date(d + 'T00:00:00').getDay())) C(`WEEKEND_${key}`, 'info', `${key} ${d} jatuh pada hari ${dayName(d)} (bukan hari kerja) — dipertahankan sesuai instruksi pengguna.`);
  }
  if (f.crewCount !== undefined && f.assignments.length + (f.projectLead ? 1 : 0) > f.crewCount) C('CREW_LT_PIC', 'warning', `Total crew (${f.crewCount}) lebih kecil dari jumlah PIC bernama.`);
  return out;
}

/* ---------------- prompt block ---------------- */
export function formatFactsBlock(f: ProjectFacts | undefined): string {
  if (!f) return '';
  const k = f.keyDates;
  const lines: string[] = [];
  if (f.projectTitle) lines.push(`- Project Title (EXACT, NEVER RENAME): ${f.projectTitle}`);
  if (f.projectType) lines.push(`- Project Type: ${f.projectType}`);
  if (f.projectLead) lines.push(`- Project Lead: ${f.projectLead}`);
  if (f.projectOwner) lines.push(`- Project Owner: ${f.projectOwner}`);
  if (f.productSummary) lines.push(`- Product & Background (user-confirmed): ${f.productSummary}`);
  if (f.objectivesList?.length) lines.push(`- Objectives (user-confirmed, ALL required): ${f.objectivesList.join('; ')}`);
  if (f.creativeDirection) lines.push(`- Creative Direction (user-confirmed): ${f.creativeDirection}`);
  f.assignments.forEach((a) => lines.push(`- PIC ${a.name}: ${a.brands.join(', ')}`));
  if (f.teamRoles?.length) lines.push(`- Team Roles (${f.teamRoles.length}): ${f.teamRoles.map((r) => (r.person ? `${r.person} (${r.role})` : r.role)).join(', ')}`);
  if (f.postProductionPic) lines.push(`- Post-production PIC (ONLY for post-production activity): ${f.postProductionPic}`);
  if (f.crewCount !== undefined) lines.push(`- Total team/crew: ${f.crewCount} orang (separate from talent)`);
  f.talents.forEach((t) => lines.push(`- Talent ${t.kind}: ${t.count ?? '?'} orang, ${t.paid ? `Rp${t.feePerPerson ?? '?'}/orang` : 'unpaid'}`));
  (Object.keys(k) as KeyDateKey[]).forEach((key) => lines.push(`- ${key}: ${k[key]} (USER-CONFIRMED FIXED DATE)`));
  if (f.deliverable) lines.push(`- Output: ${f.deliverable.count} video × ${f.deliverable.durationMinutes} menit`);
  if (f.deliverablesList?.length) lines.push(`- Deliverables (${f.deliverablesList.length}): ${f.deliverablesList.join('; ')}`);
  else if (f.deliverableNotes) lines.push(`- Deliverables / Product details: ${f.deliverableNotes}`);
  if (f.targetAudience) lines.push(`- Target Audience (user-confirmed): ${f.targetAudience}`);
  if (f.businessContext) lines.push(`- Business Context (user-confirmed): ${f.businessContext}`);
  if (f.kpiSpecs?.length) lines.push(`- KPI Targets (user-confirmed, ${f.kpiSpecs.length}): ${f.kpiSpecs.map((x) => `${x.name}=${x.target ?? 'TBD'} ${x.unit}`).join('; ')}`);
  else if (f.kpiTargetsNote) lines.push(`- KPI Targets (user-confirmed): ${f.kpiTargetsNote}`);
  if (f.channels.length) lines.push(`- Distribution channels (all INCLUDED in scope): ${f.channels.join(', ')}`);
  if (f.equipment.length) lines.push(`- Equipment: ${f.equipment.join(', ')}`);
  if (f.transportCost !== undefined) lines.push(`- Transport cost: Rp${f.transportCost}`);
  if (f.mealPerPersonPerDay !== undefined) lines.push(`- Crew meals: Rp${f.mealPerPersonPerDay}/orang/hari × ${f.mealDays ?? '?'} hari`);
  if (f.budgetAllocations?.length) lines.push(`- Explicit Budget Allocations (${f.budgetAllocations.length}): ${f.budgetAllocations.map((b) => `${b.category}=Rp${b.amount.toLocaleString('id-ID')}`).join('; ')}`);
  lines.push(f.budgetCeiling !== undefined ? `- Budget ceiling: Rp${f.budgetCeiling}` : '- Budget ceiling: NOT PROVIDED (never infer an approved budget)');
  return `\n\nLOCKED USER FACTS (authoritative; never change, drop, or contradict; never invent company history, brand facts, or audience data — write [NEEDS_CONFIRMATION: ...] for unknowns):\n${lines.join('\n')}`;
}

export function hasStructuredFacts(f?: ProjectFacts): boolean {
  if (!f) return false;
  return Boolean(
    Object.keys(f.keyDates).length ||
    f.channels.length ||
    f.deliverable ||
    f.deliverableNotes ||
    f.deliverablesList?.length ||
    f.targetAudience ||
    f.businessContext ||
    f.kpiTargetsNote ||
    f.kpiSpecs?.length ||
    f.budgetCeiling !== undefined ||
    f.budgetAllocations?.length ||
    f.assignments.length ||
    f.teamRoles?.length ||
    f.talents.length ||
    f.crewCount !== undefined ||
    f.projectLead ||
    f.projectOwner,
  );
}

/**
 * Hydrates structured facts from earlier user messages in the same conversation session
 * (for legacy drafts created before ProjectFacts existed), then merges the latest instruction on top
 * with highest priority for explicit user-confirmed dates.
 */
export function mergeFactsWithHistory(
  existing: ProjectFacts | undefined,
  historyUserMessages: string[],
  currentInstruction: string,
  createdOn: string,
  today: string,
  existingDates?: Iterable<string>,
  prov?: ProvenanceContext,
): MergeResult {
  let acc: ProjectFacts | undefined = existing ? JSON.parse(JSON.stringify(existing)) : undefined;
  const knownDates = new Set<string>(existingDates || []);
  if (acc?.keyDates) {
    Object.values(acc.keyDates).forEach((d) => d && knownDates.add(d));
  }

  // Auto-clean stale open/reopened DATE_UNCLASSIFIED_* entries that originated from analytical clauses
  // OR whose referenced dates are already confirmed in acc.keyDates (non-destructive migration)
  if (acc?.clarifications?.length) {
    const refYear = Number(today.slice(0, 4)) || new Date().getFullYear();
    const nowIso = new Date().toISOString();
    acc.clarifications.forEach((c) => {
      if (c.status !== 'open' && c.status !== 'reopened') return;
      if (!c.code.startsWith('DATE_UNCLASSIFIED_')) return;
      const quoted = c.question.match(/"([^"]+)"/)?.[1] || '';
      const qDates = c.referencedDates?.length ? c.referencedDates : quoted ? findDates(quoted, refYear) : [];
      if (qDates.length > 0 && qDates.every((d) => isDateCoveredByConfirmedFacts(d, acc))) {
        c.status = 'resolved';
        c.resolvedAt = c.resolvedAt || nowIso;
        return;
      }
      if (!quoted) return;
      const kind = classifyClause(quoted, knownDates, qDates);
      if (kind !== 'project_fact') {
        c.status = 'resolved';
        c.resolvedAt = c.resolvedAt || nowIso;
      }
    });
  }

  // Hydrate missing facts from earlier user messages without overwriting already-stored facts
  // or creating false conflicts against manual UI edits (`sourceType === 'user_manual_edit'`)
  for (const prevMsg of historyUserMessages) {
    const trimmed = prevMsg.trim();
    if (!trimmed || trimmed === currentInstruction.trim()) continue;
    if (acc?.notes.some((n) => n.text === trimmed)) continue;
    const prevExt = extractFacts(trimmed, today, { existingDates: knownDates });
    if (prevExt.fieldCount > 0) {
      if (acc?.fieldProvenance) {
        const isManualLocked = (k: string) => acc!.fieldProvenance?.[k]?.sourceType === 'user_manual_edit';
        if (isManualLocked('targetAudience') || isManualLocked('assessment.audience')) prevExt.targetAudience = undefined;
        if (isManualLocked('assessment.background') || isManualLocked('productSummary')) {
          prevExt.productSummary = undefined;
          prevExt.businessContext = undefined;
        }
        if (isManualLocked('assessment.objective') || isManualLocked('objectivesList')) prevExt.objectivesList = [];
        if (isManualLocked('projectTitle')) prevExt.projectTitle = undefined;
        if (isManualLocked('projectOwner')) prevExt.projectOwner = undefined;
        if (isManualLocked('postProductionPic')) prevExt.postProductionPic = undefined;
        if (isManualLocked('assessment.kpis')) {
          prevExt.kpiSpecs = [];
          prevExt.kpiTargetsNote = undefined;
        }
        if (isManualLocked('proposal.budget')) prevExt.budgetAllocations = [];
      }
      const m = mergeFacts(acc, prevExt, trimmed, createdOn, prov);
      acc = m.facts;
      Object.values(acc.keyDates).forEach((d) => d && knownDates.add(d));
    }
  }
  const curExt = extractFacts(currentInstruction, today, { existingDates: knownDates, existingKeyDates: acc?.keyDates });
  return mergeFacts(acc, curExt, currentInstruction, createdOn, prov);
}
