import {
  ClarificationQuestion,
  FactClarification,
  FieldChangeRecord,
  KeyDateKey,
  Project,
  ProjectFacts,
} from '../../types';
import { buildClarificationSemanticKey, findDates, findMoney } from './facts';
import {
  migrateClarificationState,
  resolveClarificationRecord,
  upsertSectionClarification,
} from './clarificationState';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * CONTEXT-AWARE CLARIFICATION RESPONSE BINDING (P0 Step 2)
 *
 * Maps user replies (including concise shorthand replies like "Pre-production",
 * "1. Pre-production\n2. Production", "15 juta", "Rangga", or "Pakai tanggal kedua")
 * directly to active clarification IDs using the question's own structured context
 * (referencedDates, fieldKey, code, dual-value conflict candidates) rather than
 * relying solely on context-blind regex over standalone text.
 */

export interface ActiveClarificationTarget {
  id: string;
  code: string;
  question: string;
  fieldKey?: string;
  referencedDates: string[];
  semanticKey: string;
  source: 'fact' | 'batch';
}

export interface BoundClarificationResolution {
  clarificationId: string;
  code: string;
  rawAnswer: string;
  extractedSummary: string;
  mappedFields: string[];
  keyDatesPatch: Partial<Record<KeyDateKey, string>>;
  shootDaysPatch?: number;
  scalarPatch: {
    budgetCeiling?: number;
    projectLead?: string;
    targetAudience?: string;
    businessContext?: string;
    deliverableNotes?: string;
    kpiTargetsNote?: string;
    channels?: string[];
  };
  forceConfirmDates?: KeyDateKey[];
}

export interface ClarificationBindingResult {
  activeTargets: ActiveClarificationTarget[];
  resolutions: BoundClarificationResolution[];
  consumedClauses: Set<string>;
  hasBoundAnswers: boolean;
}

/**
 * Collects all currently active (open or reopened) clarifications in stable presentation order:
 * critical batch items -> important batch items -> remaining open/reopened fact clarifications.
 */
export function collectActiveClarifications(
  project: Project | undefined,
  facts: ProjectFacts | undefined,
  referenceDate: string,
): ActiveClarificationTarget[] {
  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();
  const out: ActiveClarificationTarget[] = [];
  const seenIds = new Set<string>();
  const seenCodes = new Set<string>();
  const seenSem = new Set<string>();

  const pushTarget = (t: ActiveClarificationTarget) => {
    if (seenIds.has(t.id) || seenCodes.has(t.code) || (t.semanticKey && seenSem.has(t.semanticKey))) return;
    seenIds.add(t.id);
    seenCodes.add(t.code);
    if (t.semanticKey) seenSem.add(t.semanticKey);
    out.push(t);
  };

  // Build lookup of resolved codes/semanticKeys so we NEVER bind to already-resolved questions
  const resolvedCodes = new Set<string>();
  const resolvedSem = new Set<string>();
  for (const fc of facts?.clarifications || []) {
    if (fc.status === 'resolved' || fc.status === 'answered') {
      resolvedCodes.add(fc.code);
      if (fc.semanticKey) resolvedSem.add(fc.semanticKey);
    }
  }

  // 1. Active questions from the latest BatchClarification (exact order shown to user: critical -> important -> optional)
  const batch = project?.proposal.batchClarification;
  if (batch) {
    const ordered: ClarificationQuestion[] = [...(batch.critical || []), ...(batch.important || []), ...(batch.optional || [])];
    for (const q of ordered) {
      if (q.status === 'resolved' || q.status === 'answered' || q.status === 'deferred') continue;
      const quoted = q.question.match(/"([^"]+)"/)?.[1] || q.question;
      const refDates = q.referencedDates?.length ? q.referencedDates : findDates(quoted, refYear);
      const semKey = q.semanticKey || buildClarificationSemanticKey(q.code, q.question, refDates);
      if (q.status !== 'reopened' && (resolvedCodes.has(q.code) || resolvedSem.has(semKey))) continue;
      // Prefer persistent FactClarification ID if matching record exists
      const matchedFact = (facts?.clarifications || []).find(
        (fc) => (fc.status === 'open' || fc.status === 'reopened') && (fc.id === q.id || fc.code === q.code || fc.semanticKey === semKey),
      );
      pushTarget({
        id: matchedFact?.id || q.id,
        code: matchedFact?.code || q.code,
        question: matchedFact?.question || q.question,
        fieldKey: q.fieldKey || matchedFact?.fieldKey,
        referencedDates: matchedFact?.referencedDates?.length ? matchedFact.referencedDates : refDates,
        semanticKey: matchedFact?.semanticKey || semKey,
        source: matchedFact ? 'fact' : 'batch',
      });
    }
  }

  // 2. Any remaining open / reopened FactClarifications not yet in the batch list
  for (const fc of facts?.clarifications || []) {
    if (fc.status !== 'open' && fc.status !== 'reopened') continue;
    const quoted = fc.question.match(/"([^"]+)"/)?.[1] || fc.question;
    const refDates = fc.referencedDates?.length ? fc.referencedDates : findDates(quoted, refYear);
    const semKey = fc.semanticKey || buildClarificationSemanticKey(fc.code, fc.question, refDates);
    pushTarget({
      id: fc.id,
      code: fc.code,
      question: fc.question,
      fieldKey: fc.fieldKey,
      referencedDates: refDates,
      semanticKey: semKey,
      source: 'fact',
    });
  }

  return out;
}

type DatePhaseRole = 'pre_production' | 'production' | 'post_production' | 'final_delivery' | 'publish';

function detectDateRoleFromAnswer(text: string): DatePhaseRole | null {
  const s = text.toLowerCase();
  if (/\b(?:pre[- ]?prod(?:uction)?|pra[- ]?produksi|persiapan|preparation|brainstorm(?:ing)?)\b/.test(s)) {
    return 'pre_production';
  }
  if (/\b(?:post[- ]?prod(?:uction)?|pasca[- ]?produksi|edit(?:ing)?)\b/.test(s)) {
    return 'post_production';
  }
  if (
    /\b(?:final\s+(?:asset|campaign|material)s?\s+(?:delivery|ready)|asset\s+delivery|materi\s+siap|serah\s+terima|deliverables?\s+(?:siap|ready|selesai))\b/.test(
      s,
    )
  ) {
    return 'final_delivery';
  }
  if (/\b(?:publish|publikasi|launch|peluncuran|tayang|go[- ]?live)\b/.test(s)) {
    return 'publish';
  }
  // Standalone production / shooting (after stripping pre-/post-/pra-/pasca- prefixes)
  const stripped = s.replace(/\b(?:pre|post|pra|pasca)[- ]?prod(?:uction|uksi)?\b/gi, ' ');
  if (/\b(?:shoot(?:ing)?|syuting|pengambilan\s+gambar|production|produksi)\b/.test(stripped)) {
    return 'production';
  }
  return null;
}

function mapDateRoleToPatch(
  role: DatePhaseRole,
  dates: string[],
): { keyDatesPatch: Partial<Record<KeyDateKey, string>>; shootDaysPatch?: number; mappedFields: string[]; summary: string } | null {
  if (!dates.length) return null;
  const sorted = [...dates].sort();
  const d1 = sorted[0];
  const d2 = sorted[sorted.length - 1];
  if (role === 'pre_production') {
    const patch: Partial<Record<KeyDateKey, string>> = sorted.length >= 2 ? { prepStart: d1, prepEnd: d2 } : { prepStart: d1 };
    const fields = sorted.length >= 2 ? ['keyDates.prepStart', 'keyDates.prepEnd'] : ['keyDates.prepStart'];
    return {
      keyDatesPatch: patch,
      mappedFields: fields,
      summary: sorted.length >= 2 ? `Pre-production: ${d1} – ${d2}` : `Pre-production start: ${d1}`,
    };
  }
  if (role === 'production') {
    const patch: Partial<Record<KeyDateKey, string>> = sorted.length >= 2 ? { shootStart: d1, shootEnd: d2 } : { shootStart: d1 };
    const fields = sorted.length >= 2 ? ['keyDates.shootStart', 'keyDates.shootEnd'] : ['keyDates.shootStart'];
    const diff =
      sorted.length >= 2
        ? Math.round((new Date(d2 + 'T00:00:00').getTime() - new Date(d1 + 'T00:00:00').getTime()) / 86400000) + 1
        : undefined;
    return {
      keyDatesPatch: patch,
      shootDaysPatch: diff && diff >= 1 && diff <= 30 ? diff : undefined,
      mappedFields: fields,
      summary: sorted.length >= 2 ? `Production / Shooting: ${d1} – ${d2}` : `Production / Shooting start: ${d1}`,
    };
  }
  if (role === 'post_production') {
    return {
      keyDatesPatch: { editingTarget: d2 },
      mappedFields: ['keyDates.editingTarget'],
      summary: `Post-production / Editing target: ${d2}`,
    };
  }
  if (role === 'final_delivery') {
    return {
      keyDatesPatch: { videoReady: d2 },
      mappedFields: ['keyDates.videoReady'],
      summary: `Final Asset Delivery: ${d2}`,
    };
  }
  return {
    keyDatesPatch: { publish: d2 },
    mappedFields: ['keyDates.publish'],
    summary: `Campaign Publish: ${d2}`,
  };
}

function bindSingleTargetAnswer(
  target: ActiveClarificationTarget,
  answerText: string,
  refYear: number,
): BoundClarificationResolution | null {
  const clean = answerText.trim();
  if (!clean) return null;

  // Case 1: Unclassified date role clarification (e.g. "21 December 2026 – 3 January 2027")
  if (target.code.startsWith('DATE_UNCLASSIFIED_')) {
    const role = detectDateRoleFromAnswer(clean);
    if (!role) return null;
    const answerDates = findDates(clean, refYear);
    // Prefer target's referencedDates when user gives a shorthand reply without repeating dates!
    const useDates = answerDates.length > 0 ? answerDates : target.referencedDates;
    if (!useDates.length) return null;
    // Guard: if user mentioned OTHER unrelated dates, do not accidentally bind them to this question
    if (
      answerDates.length > 0 &&
      target.referencedDates.length > 0 &&
      !answerDates.some((d) => target.referencedDates.includes(d))
    ) {
      return null;
    }
    const mapped = mapDateRoleToPatch(role, useDates);
    if (!mapped) return null;
    return {
      clarificationId: target.id,
      code: target.code,
      rawAnswer: clean,
      extractedSummary: mapped.summary,
      mappedFields: mapped.mappedFields,
      keyDatesPatch: mapped.keyDatesPatch,
      shootDaysPatch: mapped.shootDaysPatch,
      scalarPatch: {},
    };
  }

  // Case 2: Dual-value date conflict (`DATE_prepStart`, `DATE_shootStart`, `DATE_publish`, etc.)
  if (/^DATE_([a-zA-Z]+)$/.test(target.code)) {
    const dateKey = target.code.slice(5) as KeyDateKey;
    const candidates = target.referencedDates.length ? target.referencedDates : findDates(target.question, refYear);
    if (candidates.length >= 2) {
      const [firstVal, secondVal] = candidates;
      const answerDates = findDates(clean, refYear);
      let chosen: string | undefined;
      if (answerDates.length === 1) {
        chosen = answerDates[0];
      } else if (/\b(pertama|lama|sebelumnya|tetap|keep|first|old|original)\b/i.test(clean)) {
        chosen = firstVal;
      } else if (/\b(kedua|baru|terbaru|revisi|second|new|latest|updated)\b/i.test(clean)) {
        chosen = secondVal;
      }
      if (chosen) {
        return {
          clarificationId: target.id,
          code: target.code,
          rawAnswer: clean,
          extractedSummary: `${dateKey}: ${chosen} (konfirmasi resolusi konflik)`,
          mappedFields: [`keyDates.${dateKey}`],
          keyDatesPatch: { [dateKey]: chosen },
          scalarPatch: {},
          forceConfirmDates: [dateKey],
        };
      }
    }
  }

  // Case 3: Section-level clarification shorthand bindings (Budget, PIC, Audience, Channels, KPI, Context)
  if (target.code === 'BUDGET_CEILING') {
    const money = findMoney(clean);
    if (money && money > 0) {
      return {
        clarificationId: target.id,
        code: target.code,
        rawAnswer: clean,
        extractedSummary: `Budget ceiling: Rp${money.toLocaleString('id-ID')}`,
        mappedFields: ['budgetCeiling'],
        keyDatesPatch: {},
        scalarPatch: { budgetCeiling: money },
      };
    }
  }

  if (target.code === 'TEAM_PIC') {
    const cleanedPic = clean
      .replace(/^(?:project\s*lead|lead|pic(?:\s+utama)?)\s*[:=\-–]?\s*/i, '')
      .replace(/\.$/, '')
      .trim();
    if (cleanedPic.length >= 2 && cleanedPic.length <= 40 && !/\d{4}/.test(cleanedPic)) {
      return {
        clarificationId: target.id,
        code: target.code,
        rawAnswer: clean,
        extractedSummary: `Project Lead: ${cleanedPic}`,
        mappedFields: ['projectLead'],
        keyDatesPatch: {},
        scalarPatch: { projectLead: cleanedPic },
      };
    }
  }

  if (target.code === 'DISTRIBUTION_CHANNELS') {
    const chMap: [RegExp, string][] = [
      [/instagram|\big\b/i, 'Instagram'],
      [/tiktok/i, 'TikTok'],
      [/youtube/i, 'YouTube'],
      [/facebook/i, 'Facebook'],
      [/linkedin/i, 'LinkedIn'],
      [/website/i, 'Website'],
      [/videotron/i, 'Videotron'],
      [/\boutlet\b|in[- ]?store/i, 'Outlet'],
    ];
    const matchedCh = chMap.filter(([re]) => re.test(clean)).map(([, name]) => name);
    if (matchedCh.length > 0) {
      return {
        clarificationId: target.id,
        code: target.code,
        rawAnswer: clean,
        extractedSummary: `Channels: ${matchedCh.join(', ')}`,
        mappedFields: ['channels'],
        keyDatesPatch: {},
        scalarPatch: { channels: matchedCh },
      };
    }
  }

  if (target.code === 'TARGET_AUDIENCE' && clean.length >= 6) {
    const val = clean.replace(/^(?:target\s*audiens?|audience)\s*[:=\-–]\s*/i, '').trim();
    return {
      clarificationId: target.id,
      code: target.code,
      rawAnswer: clean,
      extractedSummary: `Target Audience: ${val}`,
      mappedFields: ['targetAudience'],
      keyDatesPatch: {},
      scalarPatch: { targetAudience: val },
    };
  }

  if (target.code === 'BUSINESS_CONTEXT' && clean.length >= 8) {
    const val = clean.replace(/^(?:konteks\s*bisnis|business\s*context|produk)\s*[:=\-–]\s*/i, '').trim();
    return {
      clarificationId: target.id,
      code: target.code,
      rawAnswer: clean,
      extractedSummary: `Business Context: ${val}`,
      mappedFields: ['businessContext'],
      keyDatesPatch: {},
      scalarPatch: { businessContext: val },
    };
  }

  return null;
}

/**
 * Splits a multi-answer reply like:
 *   "1. Pre-production\n2. Production"
 *   "1) Pre-production; 2) Production"
 *   "No 1: 15 juta\nNo 2: Rangga"
 * into indexed segments: [{ index: 1, text: "Pre-production" }, ...]
 */
function parseNumberedAnswers(text: string): { index: number; text: string }[] {
  const lines = text
    .split(/\n|;/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: { index: number; text: string }[] = [];
  for (const line of lines) {
    const m = line.match(/^(?:no\.?\s*|q|#)?(\d{1,2})\s*[.):\-–]\s*(.+)$/i);
    if (m) {
      const idx = Number(m[1]);
      if (idx >= 1 && idx <= 20) out.push({ index: idx, text: m[2].trim() });
    }
  }
  return out;
}

/**
 * Resolves a user's message against all active clarifications.
 * Never invents facts: binds ONLY when a clear contextual mapping exists.
 */
export function bindClarificationAnswers(
  project: Project | undefined,
  facts: ProjectFacts | undefined,
  instruction: string,
  referenceDate: string,
  opts?: { replyToClarificationId?: string },
): ClarificationBindingResult {
  const activeTargets = collectActiveClarifications(project, facts, referenceDate);
  const resolutions: BoundClarificationResolution[] = [];
  const consumedClauses = new Set<string>();
  if (!activeTargets.length || !instruction.trim()) {
    return { activeTargets, resolutions, consumedClauses, hasBoundAnswers: false };
  }

  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();
  const usedTargetIds = new Set<string>();

  // Strategy A: Explicit clarification ID binding (e.g. from direct UI reply action)
  if (opts?.replyToClarificationId) {
    const target = activeTargets.find((t) => t.id === opts.replyToClarificationId);
    if (target) {
      const bound = bindSingleTargetAnswer(target, instruction, refYear);
      if (bound) {
        resolutions.push(bound);
        usedTargetIds.add(target.id);
        consumedClauses.add(instruction.toLowerCase().trim());
      }
    }
    return { activeTargets, resolutions, consumedClauses, hasBoundAnswers: resolutions.length > 0 };
  }

  // Strategy B: Multi-question numbered reply ("1. Pre-production\n2. Production")
  const numbered = parseNumberedAnswers(instruction);
  if (numbered.length > 0) {
    for (const seg of numbered) {
      const target = activeTargets[seg.index - 1];
      if (!target || usedTargetIds.has(target.id)) continue;
      const bound = bindSingleTargetAnswer(target, seg.text, refYear);
      if (bound) {
        resolutions.push(bound);
        usedTargetIds.add(target.id);
        consumedClauses.add(seg.text.toLowerCase().trim());
      }
    }
  }

  // Strategy C: Clause-level matching (e.g. user replied with 2 lines or 1 concise shorthand reply)
  const clauses = instruction
    .split(/\n|;/)
    .map((s) => s.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);

  if (resolutions.length === 0) {
    // C1: If each clause mentions dates matching a specific active target, bind directly by referencedDates
    for (const clause of clauses) {
      const cDates = findDates(clause, refYear);
      if (cDates.length > 0) {
        const matchingTarget = activeTargets.find(
          (t) => !usedTargetIds.has(t.id) && t.referencedDates.length > 0 && cDates.some((d) => t.referencedDates.includes(d)),
        );
        if (matchingTarget) {
          const bound = bindSingleTargetAnswer(matchingTarget, clause, refYear);
          if (bound) {
            resolutions.push(bound);
            usedTargetIds.add(matchingTarget.id);
            consumedClauses.add(clause.toLowerCase().trim());
          }
        }
      }
    }
  }

  // C2: Concise shorthand reply when there is a single active date/conflict clarification (e.g. "Pre-production" or "Yang kedua")
  if (resolutions.length === 0 && clauses.length === 1 && instruction.trim().length <= 160) {
    const activeDateTargets = activeTargets.filter(
      (t) => t.code.startsWith('DATE_UNCLASSIFIED_') || /^DATE_[a-zA-Z]+$/.test(t.code),
    );
    if (activeDateTargets.length === 1) {
      const bound = bindSingleTargetAnswer(activeDateTargets[0], clauses[0], refYear);
      if (bound) {
        resolutions.push(bound);
        usedTargetIds.add(activeDateTargets[0].id);
        consumedClauses.add(clauses[0].toLowerCase().trim());
      }
    } else if (activeTargets.length === 1) {
      const bound = bindSingleTargetAnswer(activeTargets[0], clauses[0], refYear);
      if (bound) {
        resolutions.push(bound);
        usedTargetIds.add(activeTargets[0].id);
        consumedClauses.add(clauses[0].toLowerCase().trim());
      }
    }
  }

  return {
    activeTargets,
    resolutions,
    consumedClauses,
    hasBoundAnswers: resolutions.length > 0,
  };
}

/**
 * Applies bound clarification answers onto `facts` with `user_confirmed` authority,
 * recording audit trail (`fieldProvenance`, `fieldChangeHistory`) and transitioning
 * matched clarifications cleanly through `open -> answered -> resolved`.
 */
export function applyBoundClarificationsToFacts(
  facts: ProjectFacts,
  binding: ClarificationBindingResult,
  referenceDate: string,
  prov?: { projectId?: string; sessionId?: string },
): { applied: string[]; resolvedIds: string[] } {
  const applied: string[] = [];
  const resolvedIds: string[] = [];
  if (!binding.hasBoundAnswers) return { applied, resolvedIds };

  const now = new Date().toISOString();
  migrateClarificationState(facts, referenceDate);
  if (!facts.fieldProvenance) facts.fieldProvenance = {};
  if (!facts.fieldChangeHistory) facts.fieldChangeHistory = [];

  const recordUserConfirmed = (field: string, val: string, dataType = 'string') => {
    const prevVal = facts.fieldProvenance![field]?.value ?? '';
    if (prevVal !== val) {
      const rec: FieldChangeRecord = {
        id: newId(),
        field,
        previousValue: prevVal || '(empty)',
        newValue: val,
        sourceOfChange: 'user_clarification',
        timestamp: now,
        confirmationStatus: 'confirmed',
      };
      facts.fieldChangeHistory!.push(rec);
    }
    facts.fieldProvenance![field] = {
      value: val,
      dataType,
      source: 'User Clarification',
      sourceProjectId: prov?.projectId,
      sourceSessionId: prov?.sessionId,
      updatedAt: now,
      confirmedAt: now,
      sourceType: 'user_update',
      authority: 'user_confirmed',
      status: 'confirmed',
    };
  };

  for (const res of binding.resolutions) {
    // 1. Apply keyDates patches
    for (const [k, v] of Object.entries(res.keyDatesPatch) as [KeyDateKey, string][]) {
      if (!v) continue;
      const cur = facts.keyDates[k];
      const force = Boolean(res.forceConfirmDates?.includes(k));
      if (!cur || cur === v || force) {
        if (cur && cur !== v) {
          facts.changeLog.push({ ts: now, text: `${k}: ${cur} → ${v} (resolusi klarifikasi)` });
        }
        facts.keyDates[k] = v;
        recordUserConfirmed(`keyDates.${k}`, v);
        applied.push(`${res.extractedSummary}`);
      }
    }
    if (res.shootDaysPatch !== undefined) {
      facts.shootDays = res.shootDaysPatch;
    }

    // 2. Apply scalar patches
    const sp = res.scalarPatch;
    if (sp.budgetCeiling !== undefined) {
      facts.budgetCeiling = sp.budgetCeiling;
      recordUserConfirmed('budgetCeiling', String(sp.budgetCeiling), 'number');
      applied.push(res.extractedSummary);
    }
    if (sp.projectLead) {
      facts.projectLead = sp.projectLead;
      recordUserConfirmed('projectLead', sp.projectLead);
      applied.push(res.extractedSummary);
    }
    if (sp.targetAudience) {
      facts.targetAudience = sp.targetAudience;
      recordUserConfirmed('targetAudience', sp.targetAudience);
      applied.push(res.extractedSummary);
    }
    if (sp.businessContext) {
      facts.businessContext = sp.businessContext;
      recordUserConfirmed('businessContext', sp.businessContext);
      applied.push(res.extractedSummary);
    }
    if (sp.channels?.length) {
      for (const ch of sp.channels) {
        if (!facts.channels.includes(ch)) facts.channels.push(ch);
      }
      recordUserConfirmed('channels', facts.channels.join(', '), 'array');
      applied.push(res.extractedSummary);
    }

    // 3. Transition target clarification record through `open -> answered -> resolved`
    let targetRec: FactClarification | undefined = facts.clarifications.find(
      (c) => c.id === res.clarificationId || c.code === res.code,
    );
    if (!targetRec) {
      const targetMeta = binding.activeTargets.find((t) => t.id === res.clarificationId || t.code === res.code);
      targetRec = upsertSectionClarification(facts, {
        id: res.clarificationId,
        code: res.code,
        question: targetMeta?.question || res.code,
        fieldKey: targetMeta?.fieldKey,
        status: 'open',
        now,
      });
    }
    resolveClarificationRecord(facts, targetRec, {
      rawAnswer: res.rawAnswer,
      extractedSummary: res.extractedSummary,
      mappedFields: res.mappedFields,
      now,
    });
    resolvedIds.push(targetRec.id);
  }

  return { applied: Array.from(new Set(applied)), resolvedIds };
}
