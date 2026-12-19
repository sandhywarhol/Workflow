import {
  ClarificationAnswerRecord,
  ClarificationStatus,
  FactClarification,
  ProjectFacts,
} from '../../types';
import { buildClarificationSemanticKey, findDates } from './facts';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * UNIFIED CLARIFICATION STATE MACHINE (P0 Step 3)
 *
 * Single authoritative lifecycle for all project clarifications:
 *   open -> answered -> resolved
 *   resolved -> reopened  (ONLY on a genuine new contradiction with explicit reopenReason)
 *
 * `facts.clarifications` is the canonical store; `facts.clarificationTracker` is projected
 * deterministically from it for backward compatibility with existing UI/tests.
 */

const VALID_TRANSITIONS: Record<ClarificationStatus, Set<ClarificationStatus>> = {
  open: new Set<ClarificationStatus>(['open', 'answered', 'resolved']),
  answered: new Set<ClarificationStatus>(['answered', 'resolved']),
  resolved: new Set<ClarificationStatus>(['resolved', 'reopened']),
  reopened: new Set<ClarificationStatus>(['reopened', 'answered', 'resolved']),
};

export function canTransitionClarification(from: ClarificationStatus, to: ClarificationStatus): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

export function stableSectionClarificationId(code: string): string {
  return `clar-${code.toLowerCase().replace(/[^a-z0-9_]+/g, '_')}`;
}

/**
 * Non-destructive migration for legacy projects:
 * - Backfills `semanticKey` and `referencedDates` on existing `facts.clarifications`.
 * - Deduplicates any legacy duplicate open entries sharing the same code or semanticKey.
 * - Reconciles `facts.clarificationTracker` so there is never drift between the two structures.
 */
export function migrateClarificationState(facts: ProjectFacts, referenceDate: string): void {
  if (!facts.clarifications) facts.clarifications = [];
  if (!facts.clarificationTracker) facts.clarificationTracker = {};

  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();
  const deduped: FactClarification[] = [];
  const bySem = new Map<string, FactClarification>();

  for (const raw of facts.clarifications) {
    const c: FactClarification = { ...raw };
    if (!c.id) c.id = stableSectionClarificationId(c.code);
    if (!c.referencedDates) {
      const quoted = c.question.match(/"([^"]+)"/)?.[1] || c.question;
      const ds = findDates(quoted, refYear);
      if (ds.length) c.referencedDates = ds;
    }
    if (!c.semanticKey) {
      c.semanticKey = buildClarificationSemanticKey(c.code, c.question, c.referencedDates);
    }
    // Preserve valid 4-state status; coerce unknown legacy strings safely to 'open'
    if (!['open', 'answered', 'resolved', 'reopened'].includes(c.status)) {
      c.status = 'open';
    }

    const key = c.semanticKey || `code:${c.code.toLowerCase()}`;
    const existing = bySem.get(key);
    if (!existing) {
      bySem.set(key, c);
      deduped.push(c);
    } else {
      // Merge deterministically: prefer resolved > answered > reopened > open, and preserve answerHistory
      const rank: Record<ClarificationStatus, number> = { open: 1, reopened: 2, answered: 3, resolved: 4 };
      const mergedHist = [...(existing.answerHistory || [])];
      for (const h of c.answerHistory || []) {
        if (!mergedHist.some((x) => x.rawAnswer === h.rawAnswer)) mergedHist.push(h);
      }
      if (rank[c.status] > rank[existing.status]) {
        existing.status = c.status;
        existing.answeredAt = c.answeredAt || existing.answeredAt;
        existing.resolvedAt = c.resolvedAt || existing.resolvedAt;
        existing.resolvedByAnswer = c.resolvedByAnswer || existing.resolvedByAnswer;
        existing.resolvedFields = Array.from(new Set([...(existing.resolvedFields || []), ...(c.resolvedFields || [])]));
      }
      if (mergedHist.length) existing.answerHistory = mergedHist;
    }
  }

  facts.clarifications = deduped;
  syncTrackerFromClarifications(facts);
}

/**
 * Transitions a clarification through `open -> answered -> resolved` cleanly,
 * recording authoritative user_confirmed answer history without duplicates.
 */
export function resolveClarificationRecord(
  facts: ProjectFacts,
  target: FactClarification,
  opts: {
    rawAnswer: string;
    extractedSummary: string;
    mappedFields: string[];
    now?: string;
  },
): void {
  const now = opts.now || new Date().toISOString();
  // Explicit state-machine progression: open/reopened -> answered -> resolved
  if (target.status === 'open' || target.status === 'reopened') {
    target.status = 'answered';
    target.answeredAt = target.answeredAt || now;
  }
  if (canTransitionClarification(target.status, 'resolved')) {
    target.status = 'resolved';
    target.answeredAt = target.answeredAt || now;
    target.resolvedAt = now;
  }
  if (opts.rawAnswer) target.resolvedByAnswer = opts.rawAnswer;
  target.resolvedFields = Array.from(new Set([...(target.resolvedFields || []), ...opts.mappedFields]));
  if (!target.answerHistory) target.answerHistory = [];
  const trimmedRaw = (opts.rawAnswer || opts.extractedSummary).trim();
  if (trimmedRaw && !target.answerHistory.some((h) => h.rawAnswer === trimmedRaw)) {
    const rec: ClarificationAnswerRecord = {
      id: newId(),
      answeredAt: now,
      rawAnswer: trimmedRaw,
      extractedSummary: opts.extractedSummary,
      mappedFields: opts.mappedFields,
      authority: 'user_confirmed',
    };
    target.answerHistory.push(rec);
  }
  syncTrackerFromClarifications(facts);
}

/**
 * Reopens a resolved clarification ONLY on a genuine contradiction (shows both values).
 */
export function reopenClarificationOnContradiction(
  facts: ProjectFacts,
  target: FactClarification,
  opts: { question: string; reopenReason: string; now?: string },
): boolean {
  if (!opts.reopenReason.trim()) return false;
  if (!canTransitionClarification(target.status, 'reopened')) return false;
  const now = opts.now || new Date().toISOString();
  target.status = 'reopened';
  target.question = opts.question;
  target.reopenedAt = now;
  target.reopenReason = opts.reopenReason;
  syncTrackerFromClarifications(facts);
  return true;
}

/**
 * Projects `facts.clarificationTracker` deterministically from `facts.clarifications`
 * (while preserving section-level tracker entries like BUDGET_CEILING / TARGET_AUDIENCE / TEAM_PIC
 * so existing callers and backward-compatibility tests remain 100% consistent).
 */
export function syncTrackerFromClarifications(facts: ProjectFacts): void {
  if (!facts.clarificationTracker) facts.clarificationTracker = {};
  for (const c of facts.clarifications || []) {
    const prev = facts.clarificationTracker[c.code];
    const mappedStatus =
      c.status === 'resolved'
        ? 'resolved'
        : c.status === 'answered'
          ? 'answered'
          : c.status === 'reopened'
            ? 'reopened'
            : prev?.status === 'asked'
              ? 'asked'
              : 'open';
    facts.clarificationTracker[c.code] = {
      id: c.id,
      code: c.code,
      semanticKey: c.semanticKey,
      status: mappedStatus,
      askedAt: prev?.askedAt || c.createdAt,
      answeredAt: c.answeredAt || prev?.answeredAt,
      resolvedAt: c.resolvedAt || prev?.resolvedAt,
      reopenedAt: c.reopenedAt || prev?.reopenedAt,
      lastAnswer: c.resolvedByAnswer || prev?.lastAnswer,
    };
  }
}

/**
 * Ensures a section-level clarification (e.g. BUDGET_CEILING, TEAM_PIC) also exists in
 * `facts.clarifications` with a stable ID once asked or resolved, unifying both stores.
 */
export function upsertSectionClarification(
  facts: ProjectFacts,
  entry: {
    id?: string;
    code: string;
    question: string;
    fieldKey?: string;
    status: ClarificationStatus;
    now: string;
    rawAnswer?: string;
    mappedFields?: string[];
  },
): FactClarification {
  if (!facts.clarifications) facts.clarifications = [];
  const semKey = buildClarificationSemanticKey(entry.code, entry.question, []);
  let rec = facts.clarifications.find((c) => c.code === entry.code || (entry.id && c.id === entry.id) || c.semanticKey === semKey);
  if (!rec) {
    rec = {
      id: entry.id || stableSectionClarificationId(entry.code),
      code: entry.code,
      question: entry.question,
      status: entry.status,
      createdAt: entry.now,
      semanticKey: semKey,
      fieldKey: entry.fieldKey,
    };
    facts.clarifications.push(rec);
  } else if (entry.status === 'resolved' && rec.status !== 'resolved') {
    resolveClarificationRecord(facts, rec, {
      rawAnswer: entry.rawAnswer || entry.code,
      extractedSummary: `${entry.code} confirmed`,
      mappedFields: entry.mappedFields || [entry.fieldKey || entry.code],
      now: entry.now,
    });
  } else if (entry.status === 'answered' && (rec.status === 'open' || rec.status === 'reopened')) {
    rec.status = 'answered';
    rec.answeredAt = entry.now;
  }
  return rec;
}
