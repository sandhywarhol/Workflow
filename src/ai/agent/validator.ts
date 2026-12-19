import { uid } from '../../store';
import {
  AiInfoStatus,
  BudgetItem,
  Direction,
  Kpi,
  Milestone,
  PlanActivity,
  Priority,
  Project,
} from '../../types';
import { proposalTotal } from '../../calc';
import { validateSchedule } from '../scheduler/engine';

/**
 * Attempts to salvage a JSON object that was truncated mid-stream (e.g. hit num_predict).
 * Tracks open strings, arrays, and objects, trims an incomplete trailing token/key,
 * and closes all remaining open containers cleanly.
 */
function repairTruncatedJson(input: string): string | null {
  const start = input.indexOf('{');
  if (start === -1) return null;
  let s = input.slice(start).trim();
  if (!s) return null;

  // Walk characters to find nesting stack and whether we are inside a string
  let inString = false;
  let escaped = false;
  const stack: ('{' | '[')[] = [];
  let lastValidEnd = -1;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) {
        stack.pop();
        if (stack.length === 0) {
          lastValidEnd = i;
          break;
        }
      }
    }
  }

  if (lastValidEnd !== -1) {
    return s.slice(0, lastValidEnd + 1);
  }
  if (stack.length === 0) return null;

  // Close an unterminated string first (remove trailing lone backslash if any)
  if (inString) {
    if (escaped) s = s.slice(0, -1);
    s += '"';
  }

  // Strip dangling comma, colon, or incomplete property key at the tail
  s = s.replace(/,\s*$/, '');
  // If ending with `"key":` (missing value), drop the incomplete `"key":` pair
  s = s.replace(/,?\s*"[^"]*"\s*:\s*$/, '');
  // If ending with a lone `"key"` right after `{` or `,` inside an object (no colon yet), drop only that key
  if (stack[stack.length - 1] === '{') {
    s = s.replace(/([{,])\s*"[^"]*"\s*$/, '$1');
  }
  // Drop dangling partial primitive (e.g. `tru`, `nul`, `-`, `12.`)
  s = s.replace(/:\s*(?:t|tr|tru|f|fa|fal|fals|n|nu|nul|-|\d+\.)$/, ': null');
  s = s.replace(/,\s*$/, '');

  // Close all remaining open brackets/braces in reverse order
  const closing = stack
    .slice()
    .reverse()
    .map((c) => (c === '{' ? '}' : ']'))
    .join('');

  return s + closing;
}

export function safeParseJson<T>(raw: string): T | null {
  if (!raw) return null;
  const trimmed = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Attempt to extract first {...} JSON object
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1)) as T;
      } catch {
        // fall through to truncated recovery
      }
    }
    // Attempt truncated-JSON recovery (e.g. when local LLM hits num_predict right before final braces)
    const repaired = repairTruncatedJson(trimmed);
    if (repaired) {
      try {
        return JSON.parse(repaired) as T;
      } catch {
        // Last-ditch: backtrack to last comma or closing brace inside repaired prefix and re-close
        const cutPoints = [trimmed.lastIndexOf('},'), trimmed.lastIndexOf('],'), trimmed.lastIndexOf('",')];
        const cut = Math.max(...cutPoints);
        if (cut > first) {
          const retryRepaired = repairTruncatedJson(trimmed.slice(0, cut + 1));
          if (retryRepaired) {
            try {
              return JSON.parse(retryRepaired) as T;
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }
}

export function sanitizeDate(raw: unknown): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    if (y >= 2020 && y <= 2040 && m >= 1 && m <= 12 && d >= 1 && d <= 31) return s;
  }
  return '';
}

export function sanitizePriority(raw: unknown): Priority {
  const s = String(raw || '').toLowerCase();
  if (s.includes('high') || s.includes('tinggi')) return 'High';
  if (s.includes('low') || s.includes('rendah')) return 'Low';
  return 'Medium';
}

export function sanitizeStatus(raw: unknown): AiInfoStatus {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'confirmed' || s === 'derived' || s === 'proposed' || s === 'needs_confirmation' || s === 'not_applicable') {
    return s;
  }
  return 'derived';
}

export function sanitizeActivities(raw: unknown): PlanActivity[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PlanActivity[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const startDate = sanitizeDate(obj.startDate);
    let dueDate = sanitizeDate(obj.dueDate);
    if (startDate && dueDate && dueDate < startDate) dueDate = startDate;

    const rawDur = Number(obj.durationDays ?? obj.estimatedDurationDays ?? obj.duration);
    const durationDays = Number.isFinite(rawDur) && rawDur >= 1 ? Math.min(180, Math.round(rawDur)) : undefined;
    const rawDeps = Array.isArray(obj.dependencies)
      ? obj.dependencies.map((d) => String(d || '').trim()).filter(Boolean)
      : typeof obj.dependencies === 'string' && obj.dependencies.trim()
        ? obj.dependencies.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    const milestone = obj.milestone ? String(obj.milestone).trim() : undefined;
    const isApprovalOrReview = Boolean(obj.isApprovalOrReview);

    const picVal = String(obj.pic || '').trim() || 'TBD';
    const isTbdPic = /^tbd$/i.test(picVal);
    out.push({
      id: uid(),
      name,
      description: String(obj.description || '').trim(),
      deliverable: String(obj.deliverable || '').trim() || 'Draft deliverable (TBD)',
      pic: picVal,
      picStatus: isTbdPic ? 'needs_confirmation' : 'proposed',
      picAuthority: isTbdPic ? 'needs_confirmation' : 'ai_recommended',
      picSource: isTbdPic ? 'Pending User Input' : 'AI Recommendation',
      startDate,
      dueDate,
      ...(durationDays ? { durationDays, durationType: 'estimated' as const } : {}),
      ...(rawDeps && rawDeps.length ? { dependencies: rawDeps } : {}),
      ...(milestone ? { milestone } : {}),
      ...(isApprovalOrReview ? { isApprovalOrReview } : {}),
    });
  }
  return out.slice(0, 12);
}

export function sanitizeMilestones(raw: unknown): Milestone[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Milestone[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({
      id: uid(),
      name,
      date: sanitizeDate(obj.date),
    });
  }
  return out.slice(0, 8);
}

/**
 * Parses numeric values from LLM JSON that may come back as numbers OR formatted strings
 * like "Rp1.200.000", "20.000", "4%", "15%", "300 porsi", "1.5 juta".
 */
function parseNumericField(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const m = s.match(/(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(rb|ribu|k|juta|jt)?/i);
  if (!m) return undefined;
  const tok = m[1];
  let n: number;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(tok)) n = Number(tok.replace(/[.,]/g, ''));
  else n = Number(tok.replace(',', '.'));
  if (!Number.isFinite(n)) return undefined;
  const sfx = (m[2] || '').toLowerCase();
  if (sfx === 'rb' || sfx === 'ribu' || sfx === 'k') n *= 1000;
  else if (sfx === 'juta' || sfx === 'jt') n *= 1_000_000;
  return n;
}

export function sanitizeBudget(raw: unknown, budgetCeiling?: number): BudgetItem[] {
  if (!Array.isArray(raw)) return [];
  const out: BudgetItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const category = String(obj.category || '').trim();
    if (!category) continue;
    const num = parseNumericField(obj.amount);
    const amount = num !== undefined && num >= 0 ? Math.round(num) : 0;
    const rawDesc = String(obj.description || '').trim();
    const desc = rawDesc.toLowerCase().includes('estimat')
      ? rawDesc
      : rawDesc
        ? `[Estimated] ${rawDesc}`
        : '[Estimated] Initial allocation';
    out.push({
      id: uid(),
      category,
      description: desc,
      amount,
      costType: amount > 0 ? 'estimated' : 'tbd',
      source: amount > 0 ? 'AI Estimate' : 'Pending User Input',
      authority: amount > 0 ? 'ai_recommended' : 'needs_confirmation',
      status: amount > 0 ? 'estimated' : 'needs_confirmation',
    });
  }
  // Enforce budget ceiling if user gave an explicit maximum
  if (budgetCeiling && budgetCeiling > 0 && out.length > 0) {
    const total = out.reduce((a, b) => a + b.amount, 0);
    if (total > budgetCeiling && total > 0) {
      const ratio = budgetCeiling / total;
      out.forEach((b) => {
        b.amount = Math.floor((b.amount * ratio) / 10000) * 10000;
      });
    }
  }
  return out.slice(0, 16);
}

export function sanitizeKpis(raw: unknown): Kpi[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Kpi[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());

    const target = parseNumericField(obj.target);
    const dirRaw = String(obj.direction || '').toLowerCase();
    const direction: Direction = dirRaw === 'lower' ? 'lower' : 'higher';

    const catRaw = String(obj.category || '').toLowerCase();
    const category = (['deliverable', 'production', 'distribution', 'awareness', 'engagement', 'business'] as const).find((c) => c === catRaw);
    const method = String(obj.method || '').trim() || 'Measurement method TBD';
    const dataSource = String(obj.dataSource || obj.source || '').trim() || method;
    const period = String(obj.period || '').trim() || 'Periode Campaign (Proposed)';
    const pic = String(obj.pic || '').trim() || 'TBD';
    const rationale = String(obj.rationale || '').trim() || (target !== undefined ? 'Rekomendasi estimasi AI berdasarkan benchmark kampanye (belum disetujui manajemen).' : undefined);
    out.push({
      id: uid(),
      name,
      target,
      unit: String(obj.unit || '%').trim() || '%',
      method,
      dataSource,
      period,
      pic,
      direction,
      status: target !== undefined ? 'proposed' : 'needs_confirmation',
      authority: target !== undefined ? 'ai_recommended' : 'needs_confirmation',
      ...(rationale ? { rationale } : {}),
      ...(category ? { category } : {}),
    });
  }
  return out.slice(0, 12);
}

export interface ValidationReport {
  completedSections: string[];
  missingInfo: string[];
  warnings: string[];
}

export function validateDraftProject(p: Project, lang: 'id' | 'en'): ValidationReport {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const completedSections: string[] = [];
  const missingInfo: string[] = [];
  const warnings: string[] = [];

  if (p.assessment.background.trim()) completedSections.push('Project Background');
  if (p.assessment.objective.trim()) completedSections.push('Project Objective');
  if (p.assessment.problem.trim()) completedSections.push('Problem Analysis');
  if (
    p.assessment.swot &&
    (p.assessment.swot.strengths || p.assessment.swot.weaknesses || p.assessment.swot.opportunities || p.assessment.swot.threats)
  ) {
    completedSections.push('SWOT Analysis');
  }
  if (p.assessment.audience.trim()) completedSections.push('Target Audience');
  if (p.proposal.approach.trim()) completedSections.push('Strategic Approach');
  if (p.proposal.activities.length > 0) completedSections.push('Action Plan');
  if (p.proposal.startDate || p.proposal.endDate || p.proposal.milestones.length > 0) completedSections.push('Timeline');
  if (p.proposal.budget.length > 0) completedSections.push('Budget Allocation');
  if (p.assessment.outcome.trim()) completedSections.push('Expected Results');
  if (p.assessment.kpis.length > 0) completedSections.push('KPI');

  if (!p.proposal.startDate || !p.proposal.endDate) {
    missingInfo.push(tr('Exact project start and end dates', 'Tanggal pasti mulai dan selesai proyek'));
  } else if (p.proposal.scheduleStatus === 'proposed') {
    missingInfo.push(
      tr(
        `Confirm proposed timeline (${p.proposal.startDate} – ${p.proposal.endDate}) or provide a fixed start date / deadline`,
        `Konfirmasi jadwal usulan (${p.proposal.startDate} – ${p.proposal.endDate}) atau tentukan tanggal mulai / deadline pasti`,
      ),
    );
  }
  const schedIssues = validateSchedule(
    p.proposal.activities,
    p.proposal.startDate,
    p.proposal.endDate,
    p.proposal.targetDeadline,
    lang,
  );
  for (const iss of schedIssues) {
    warnings.push(iss.message);
  }

  const totalBudget = proposalTotal(p.proposal);
  if (p.proposal.budget.length === 0 || totalBudget === 0) {
    missingInfo.push(tr('Budget ceiling or estimated budget allocation', 'Batas anggaran (budget ceiling) atau estimasi biaya'));
  }

  const undefinedKpis = p.assessment.kpis.filter((k) => k.target == null);
  if (!p.assessment.kpis.length) {
    missingInfo.push(tr('Quantitative KPI targets', 'Target KPI kuantitatif'));
  } else if (undefinedKpis.length > 0) {
    missingInfo.push(
      tr(
        `Numeric target value for KPI: ${undefinedKpis.map((k) => k.name).join(', ')}`,
        `Angka target untuk KPI: ${undefinedKpis.map((k) => k.name).join(', ')}`,
      ),
    );
  }

  const tbdPics = p.proposal.activities.filter((a) => !a.pic || a.pic === 'TBD');
  if (tbdPics.length > 0) {
    missingInfo.push(tr('Assigned PIC names for planned activities', 'Nama PIC penanggung jawab untuk aktivitas yang direncanakan'));
  }

  return { completedSections, missingInfo, warnings };
}
