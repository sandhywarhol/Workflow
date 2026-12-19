import { INDONESIA_HOLIDAYS } from '../../holidays-id';
import { addDays, daysBetween, todayISO } from '../../calc';
import {
  Activity,
  Milestone,
  PlanActivity,
  Project,
  ScheduleConfig,
  ScheduleMode,
  ScheduleStatus,
} from '../../types';

export const DEFAULT_SCHEDULE_CONFIG: ScheduleConfig = {
  workingDays: [1, 2, 3, 4, 5], // Mon - Fri
  respectPublicHolidays: true,
  includeCutiBersama: false,
  workingHoursPerDay: 8,
  defaultBufferPercent: 15,
  defaultApprovalDays: 2,
  customHolidays: [],
};

export function resolveScheduleConfig(cfg?: Partial<ScheduleConfig>): ScheduleConfig {
  return {
    workingDays: cfg?.workingDays && cfg.workingDays.length > 0 ? cfg.workingDays : DEFAULT_SCHEDULE_CONFIG.workingDays,
    respectPublicHolidays: cfg?.respectPublicHolidays ?? DEFAULT_SCHEDULE_CONFIG.respectPublicHolidays,
    includeCutiBersama: cfg?.includeCutiBersama ?? DEFAULT_SCHEDULE_CONFIG.includeCutiBersama,
    workingHoursPerDay: cfg?.workingHoursPerDay ?? DEFAULT_SCHEDULE_CONFIG.workingHoursPerDay,
    defaultBufferPercent: cfg?.defaultBufferPercent ?? DEFAULT_SCHEDULE_CONFIG.defaultBufferPercent,
    defaultApprovalDays: cfg?.defaultApprovalDays ?? DEFAULT_SCHEDULE_CONFIG.defaultApprovalDays,
    customHolidays: cfg?.customHolidays ?? DEFAULT_SCHEDULE_CONFIG.customHolidays,
  };
}

function buildHolidaySet(cfg: ScheduleConfig): Set<string> {
  const set = new Set<string>();
  if (cfg.respectPublicHolidays) {
    for (const h of INDONESIA_HOLIDAYS) {
      if (h.kind === 'holiday' || (h.kind === 'cuti' && cfg.includeCutiBersama)) {
        set.add(h.date);
      }
    }
  }
  if (cfg.customHolidays) {
    for (const d of cfg.customHolidays) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) set.add(d);
    }
  }
  return set;
}

export function isValidIsoDate(s?: string): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00');
  return !Number.isNaN(d.getTime());
}

export function isWorkingDay(iso: string, cfg: ScheduleConfig, holidaySet?: Set<string>): boolean {
  if (!isValidIsoDate(iso)) return false;
  const d = new Date(iso + 'T00:00:00');
  const dow = d.getDay(); // 0=Sun..6=Sat
  if (!cfg.workingDays.includes(dow)) return false;
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  if (hSet.has(iso)) return false;
  return true;
}

/** Find next working day. If inclusive=true and iso is already a working day, returns iso. */
export function nextWorkingDay(iso: string, cfg: ScheduleConfig, inclusive = false, holidaySet?: Set<string>): string {
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  let cur = inclusive ? iso : addDays(iso, 1);
  for (let i = 0; i < 60; i++) {
    if (isWorkingDay(cur, cfg, hSet)) return cur;
    cur = addDays(cur, 1);
  }
  return cur;
}

/** Find previous working day. If inclusive=true and iso is already a working day, returns iso. */
export function prevWorkingDay(iso: string, cfg: ScheduleConfig, inclusive = true, holidaySet?: Set<string>): string {
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  let cur = inclusive ? iso : addDays(iso, -1);
  for (let i = 0; i < 60; i++) {
    if (isWorkingDay(cur, cfg, hSet)) return cur;
    cur = addDays(cur, -1);
  }
  return cur;
}

/**
 * Given a start working day and inclusive duration in working days (e.g. 1 day -> same day, 3 days -> start + 2 more working days).
 */
export function addWorkingDays(startIso: string, durationWorkingDays: number, cfg: ScheduleConfig, holidaySet?: Set<string>): string {
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  let cur = nextWorkingDay(startIso, cfg, true, hSet);
  const steps = Math.max(1, Math.round(durationWorkingDays)) - 1;
  let moved = 0;
  let guard = 0;
  while (moved < steps && guard < 1000) {
    cur = addDays(cur, 1);
    if (isWorkingDay(cur, cfg, hSet)) moved++;
    guard++;
  }
  return cur;
}

/**
 * Given an end working day and inclusive duration in working days, compute the start working day.
 */
export function subtractWorkingDays(endIso: string, durationWorkingDays: number, cfg: ScheduleConfig, holidaySet?: Set<string>): string {
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  let cur = prevWorkingDay(endIso, cfg, true, hSet);
  const steps = Math.max(1, Math.round(durationWorkingDays)) - 1;
  let moved = 0;
  let guard = 0;
  while (moved < steps && guard < 1000) {
    cur = addDays(cur, -1);
    if (isWorkingDay(cur, cfg, hSet)) moved++;
    guard++;
  }
  return cur;
}

/** Count inclusive working days between startIso and endIso. */
export function countWorkingDays(startIso: string, endIso: string, cfg: ScheduleConfig, holidaySet?: Set<string>): number {
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return 0;
  const hSet = holidaySet ?? buildHolidaySet(cfg);
  let cur = startIso;
  let count = 0;
  let guard = 0;
  while (cur <= endIso && guard < 2000) {
    if (isWorkingDay(cur, cfg, hSet)) count++;
    cur = addDays(cur, 1);
    guard++;
  }
  return count;
}

/** Count inclusive calendar days between startIso and endIso. */
export function countCalendarDays(startIso: string, endIso: string): number {
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return 0;
  return daysBetween(startIso, endIso) + 1;
}

/* ---------------- Natural-Language Date Constraint Extraction ---------------- */

export const MONTH_MAP: Record<string, number> = {
  januari: 1, jan: 1, january: 1,
  februari: 2, feb: 2, february: 2,
  maret: 3, mar: 3, march: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  agustus: 8, agt: 8, agu: 8, aug: 8, august: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10, october: 10,
  november: 11, nov: 11,
  desember: 12, des: 12, dec: 12, december: 12,
};

export function parseDateToken(raw: string, refYear: number): string | undefined {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const out = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isValidIsoDate(out) ? out : undefined;
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const out = `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
    return isValidIsoDate(out) ? out : undefined;
  }
  const named = s.match(/^(\d{1,2})\s+([a-zA-Z]+)(?:\s+(\d{4}))?$/);
  if (named) {
    const day = Number(named[1]);
    const month = MONTH_MAP[named[2].toLowerCase()];
    const year = named[3] ? Number(named[3]) : refYear;
    if (month && day >= 1 && day <= 31) {
      const out = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return isValidIsoDate(out) ? out : undefined;
    }
  }
  return undefined;
}

export interface DateConstraints {
  startDate?: string;
  deadline?: string;
  mode: ScheduleMode;
}

const DATE_PATTERN =
  '(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4}|\\b\\d{1,2}\\s+(?:januari|jan|january|februari|feb|february|maret|mar|march|april|apr|mei|may|juni|jun|june|juli|jul|july|agustus|agt|agu|aug|august|september|sep|sept|oktober|okt|oct|october|november|nov|desember|des|dec|december)\\b(?:\\s+\\d{4}\\b)?)';

export function extractDateConstraints(instruction: string, referenceDate = todayISO()): DateConstraints {
  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();

  const startRe = new RegExp(
    `(?:mulai|dimulai|dari|sejak|start(?:\\s+date)?|kick[\\s-]?off|awal(?:\\s+proyek)?)(?:\\s+(?:proyek|kerja|pengerjaan|pada|tanggal|tgl|on|di|per)){0,3}\\s*:?\\s*${DATE_PATTERN}`,
    'i',
  );
  const endRe = new RegExp(
    `(?:deadline|tenggat|batas\\s+waktu|selesai|target\\s+selesai|harus\\s+selesai|sampai|hingga|hingga\\s+tanggal|due(?:\\s+date)?|end(?:\\s+date)?|launch(?:ing)?|tayang|live|go[\\s-]?live)(?:\\s+(?:proyek|pada|sebelum|tanggal|tgl|by|on|before|di)){0,3}\\s*:?\\s*${DATE_PATTERN}`,
    'i',
  );

  const mStart = instruction.match(startRe);
  const mEnd = instruction.match(endRe);

  let startDate = mStart ? parseDateToken(mStart[1], refYear) : undefined;
  let deadline = mEnd ? parseDateToken(mEnd[1], refYear) : undefined;

  // Fallback: detect date range "DATE - DATE" or "DATE s/d DATE" or "DATE sampai DATE"
  if (!startDate && !deadline) {
    const rangeRe = new RegExp(`${DATE_PATTERN}\\s*(?:-|–|—|s\\/?d|sampai|hingga|to)\\s*${DATE_PATTERN}`, 'i');
    const mRange = instruction.match(rangeRe);
    if (mRange) {
      startDate = parseDateToken(mRange[1], refYear);
      deadline = parseDateToken(mRange[2], refYear);
    }
  }

  // Fallback: detect standalone "tanggal/tgl DATE" as startDate if no keyword matched
  if (!startDate && !deadline) {
    const plainDateRe = new RegExp(`(?:tanggal|tgl)\\s*:?\\s*${DATE_PATTERN}`, 'i');
    const mPlain = instruction.match(plainDateRe);
    if (mPlain) {
      startDate = parseDateToken(mPlain[1], refYear);
    }
  }

  // Fallback: relative Indonesian/English keywords ("besok", "tomorrow", "minggu depan", "next week")
  if (!startDate && !deadline) {
    if (/\b(besok|tomorrow)\b/i.test(instruction)) {
      startDate = addDays(referenceDate, 1);
    } else if (/\b(minggu\s+depan|pekan\s+depan|next\s+week)\b/i.test(instruction)) {
      startDate = addDays(referenceDate, 7);
    } else if (/\b(hari\s+ini|today)\b/i.test(instruction)) {
      startDate = referenceDate;
    }
  }

  // Fallback: bare ISO date anywhere in instruction
  if (!startDate && !deadline) {
    const bareIso = instruction.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (bareIso && isValidIsoDate(bareIso[1])) {
      startDate = bareIso[1];
    }
  }

  if (startDate) {
    return { startDate, deadline, mode: 'forward' };
  }
  if (deadline) {
    return { deadline, mode: 'backward' };
  }
  return { mode: 'proposed' };
}

/* ---------------- Duration Heuristics & Historical Data ---------------- */

export interface HistoricalDurationHint {
  keyword: string;
  avgWorkingDays: number;
  samples: number;
}

export function getHistoricalDurationHints(projects: Project[], cfg?: Partial<ScheduleConfig>): HistoricalDurationHint[] {
  const config = resolveScheduleConfig(cfg);
  const holidaySet = buildHolidaySet(config);
  const buckets = new Map<string, number[]>();

  const categorize = (name: string): string => {
    const n = name.toLowerCase();
    if (/riset|research|audit|brief|discovery|analisis|analysis/.test(n)) return 'Research & Discovery';
    if (/strategi|strategy|konsep|concept|creative direction|messaging|brand/.test(n)) return 'Strategy & Concept';
    if (/desain|design|visual|key visual|kv|ui|branding|logo|guideline/.test(n)) return 'Visual & Design Production';
    if (/copy|script|naskah|konten|content|editorial/.test(n)) return 'Content & Copywriting';
    if (/shoot|syuting|foto|photo|video|produksi|production|edit|motion/.test(n)) return 'Photo/Video Production & Editing';
    if (/review|approval|revisi|revision|qa|finalisasi/.test(n)) return 'Review, Approval & Revision';
    if (/launch|tayang|publikasi|publish|distribusi|ads|campaign|media/.test(n)) return 'Launch & Distribution';
    return 'General Creative Task';
  };

  for (const p of projects) {
    const acts = p.status === 'completed' ? p.activities : p.proposal.activities;
    for (const a of acts) {
      let dur = a.durationDays;
      if (!dur && isValidIsoDate(a.startDate) && isValidIsoDate(a.dueDate) && a.dueDate >= a.startDate) {
        dur = countWorkingDays(a.startDate, a.dueDate, config, holidaySet);
      }
      if (dur && dur >= 1 && dur <= 90) {
        const cat = categorize(a.name);
        const list = buckets.get(cat) || [];
        list.push(dur);
        buckets.set(cat, list);
      }
    }
  }

  return Array.from(buckets.entries()).map(([keyword, vals]) => ({
    keyword,
    avgWorkingDays: Math.max(1, Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)),
    samples: vals.length,
  }));
}

export function estimateDefaultDurationDays(name: string, deliverable = ''): number {
  const text = `${name} ${deliverable}`.toLowerCase();
  if (/review|approval|sign[\s-]?off|persetujuan|revisi/.test(text)) return 2;
  if (/riset|research|audit|discovery|brief|analisis/.test(text)) return 3;
  if (/strategi|strategy|konsep|concept|roadmap|messaging/.test(text)) return 4;
  if (/produksi|production|syuting|shooting|video|film|animasi|motion|web|landing/.test(text)) return 5;
  if (/desain|design|visual|key visual|konten|content|copy|script|editing|post[\s-]?prod/.test(text)) return 4;
  if (/launch|tayang|publikasi|distribusi|ads|iklan|monitoring|evaluasi|report/.test(text)) return 3;
  return 3;
}

function isReviewTask(name: string, isApprovalFlag?: boolean): boolean {
  if (isApprovalFlag) return true;
  return /review|approval|persetujuan|revisi|revision|qa|finalisasi|sign[\s-]?off/i.test(name);
}

/* ---------------- Core Deterministic Scheduling Engine ---------------- */

export interface ScheduleInputActivity {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  pic: string;
  durationDays?: number;
  durationType?: 'estimated' | 'actual';
  /** May be activity IDs, 1-based string/number indices, or task names */
  dependencies?: string[];
  milestone?: string;
  isApprovalOrReview?: boolean;
  startDate?: string;
  dueDate?: string;
  reference?: PlanActivity['reference'];
}

export interface ScheduleRequest {
  activities: ScheduleInputActivity[];
  milestones?: Milestone[];
  startDate?: string;
  deadline?: string;
  referenceDate?: string; // defaults to todayISO()
  mode?: ScheduleMode;
  config?: Partial<ScheduleConfig>;
  autoInjectApproval?: boolean;
  lang?: 'id' | 'en';
}

export interface ScheduleResult {
  mode: ScheduleMode;
  scheduleStatus: ScheduleStatus;
  startDate: string;
  endDate: string;
  targetDeadline?: string;
  deadlineFeasible: boolean;
  totalWorkingDays: number;
  totalCalendarDays: number;
  criticalPathIds: string[];
  activities: PlanActivity[];
  milestones: Milestone[];
  assumptions: string[];
  warnings: string[];
}

/** Resolve dependency references (by ID, 1-based index, or name) into valid activity IDs and break cycles. */
function resolveDependencies(tasks: { id: string; name: string; rawDeps: string[] }[]): {
  depMap: Map<string, string[]>;
  invalidRefs: string[];
  cyclesBroken: string[];
} {
  const idSet = new Set(tasks.map((t) => t.id));
  const byName = new Map(tasks.map((t) => [t.name.trim().toLowerCase(), t.id]));
  const depMap = new Map<string, string[]>();
  const invalidRefs: string[] = [];

  tasks.forEach((t, idx) => {
    const resolved: string[] = [];
    for (const raw of t.rawDeps) {
      const s = String(raw || '').trim();
      if (!s) continue;
      let targetId: string | undefined;
      if (idSet.has(s)) {
        targetId = s;
      } else if (/^\d+$/.test(s)) {
        const oneBased = Number(s) - 1;
        if (oneBased >= 0 && oneBased < tasks.length) targetId = tasks[oneBased].id;
      } else if (/^t\d+$/i.test(s)) {
        const oneBased = Number(s.slice(1)) - 1;
        if (oneBased >= 0 && oneBased < tasks.length) targetId = tasks[oneBased].id;
      } else {
        targetId = byName.get(s.toLowerCase());
        if (!targetId) {
          const partial = tasks.find((x) => x.name.toLowerCase().includes(s.toLowerCase()));
          if (partial) targetId = partial.id;
        }
      }
      if (!targetId) {
        invalidRefs.push(`${t.name} -> ${s}`);
      } else if (targetId === t.id) {
        invalidRefs.push(`${t.name} -> self`);
      } else if (!resolved.includes(targetId)) {
        resolved.push(targetId);
      }
    }
    // If no explicit dependencies were supplied on any task except first, keep as provided (allows parallel!)
    // Index reference kept for safety
    void idx;
    depMap.set(t.id, resolved);
  });

  // Cycle detection & breaking via DFS
  const cyclesBroken: string[] = [];
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const nameOf = new Map(tasks.map((t) => [t.id, t.name]));

  const dfs = (u: string) => {
    state.set(u, 1);
    const deps = depMap.get(u) || [];
    const safeDeps: string[] = [];
    for (const v of deps) {
      const st = state.get(v) || 0;
      if (st === 1) {
        cyclesBroken.push(`${nameOf.get(u)} <-> ${nameOf.get(v)}`);
        continue; // break back-edge
      }
      safeDeps.push(v);
      if (st === 0) dfs(v);
    }
    depMap.set(u, safeDeps);
    state.set(u, 2);
  };

  for (const t of tasks) {
    if ((state.get(t.id) || 0) === 0) dfs(t.id);
  }

  return { depMap, invalidRefs, cyclesBroken };
}

/** Topological order where every dependency appears before its dependent. */
function topoSort(ids: string[], depMap: Map<string, string[]>): string[] {
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  ids.forEach((id) => {
    inDegree.set(id, 0);
    children.set(id, []);
  });
  ids.forEach((id) => {
    for (const dep of depMap.get(id) || []) {
      children.get(dep)?.push(id);
      inDegree.set(id, (inDegree.get(id) || 0) + 1);
    }
  });
  const queue = ids.filter((id) => (inDegree.get(id) || 0) === 0);
  const order: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    order.push(u);
    for (const v of children.get(u) || []) {
      const nextDeg = (inDegree.get(v) || 1) - 1;
      inDegree.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }
  // Append any leftovers (shouldn't happen after cycle-breaking)
  for (const id of ids) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

export function scheduleProject(req: ScheduleRequest): ScheduleResult {
  const lang = req.lang ?? 'id';
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const cfg = resolveScheduleConfig(req.config);
  const holidaySet = buildHolidaySet(cfg);
  const refDate = isValidIsoDate(req.referenceDate) ? req.referenceDate : todayISO();

  const hasExplicitStart = isValidIsoDate(req.startDate);
  const hasExplicitDeadline = isValidIsoDate(req.deadline);
  const mode: ScheduleMode = req.mode || (hasExplicitStart ? 'forward' : hasExplicitDeadline ? 'backward' : 'proposed');
  const scheduleStatus: ScheduleStatus = mode === 'proposed' ? 'proposed' : 'confirmed';

  // Clone input activities
  const workingActs: ScheduleInputActivity[] = req.activities.map((a) => ({ ...a }));
  if (workingActs.length === 0) {
    const start = hasExplicitStart
      ? nextWorkingDay(req.startDate!, cfg, true, holidaySet)
      : nextWorkingDay(refDate, cfg, false, holidaySet);
    const end = addWorkingDays(start, 5, cfg, holidaySet);
    return {
      mode,
      scheduleStatus: 'proposed',
      startDate: start,
      endDate: end,
      targetDeadline: hasExplicitDeadline ? req.deadline : undefined,
      deadlineFeasible: !hasExplicitDeadline || end <= req.deadline!,
      totalWorkingDays: countWorkingDays(start, end, cfg, holidaySet),
      totalCalendarDays: countCalendarDays(start, end),
      criticalPathIds: [],
      activities: [],
      milestones: req.milestones || [],
      assumptions: [tr('No activities provided yet; default 5-working-day placeholder applied.', 'Belum ada aktivitas; diterapkan estimasi awal 5 hari kerja.')],
      warnings: [tr('Activity list is empty.', 'Daftar aktivitas masih kosong.')],
    };
  }

  // Ensure every activity has a positive estimated duration (working days)
  workingActs.forEach((a) => {
    if (!a.durationDays || a.durationDays < 1) {
      if (isValidIsoDate(a.startDate) && isValidIsoDate(a.dueDate) && a.dueDate >= a.startDate) {
        a.durationDays = Math.max(1, countWorkingDays(a.startDate, a.dueDate, cfg, holidaySet));
      } else {
        a.durationDays = estimateDefaultDurationDays(a.name, a.deliverable);
      }
    } else {
      a.durationDays = Math.max(1, Math.min(180, Math.round(a.durationDays)));
    }
    if (!a.durationType) a.durationType = 'estimated';
  });

  // Check if the ORIGINAL activities had any explicit dependencies BEFORE injecting approval task!
  const anyOriginalDeps = workingActs.some((a) => a.dependencies && a.dependencies.length > 0);
  if (!anyOriginalDeps && workingActs.length > 1) {
    // Default to sequential workflow (e.g. Pre-production -> Production -> Post-production)
    for (let i = 1; i < workingActs.length; i++) {
      workingActs[i].dependencies = [workingActs[i - 1].id];
    }
  }

  // Auto-inject Review/Approval task if none exists and autoInjectApproval !== false
  const hasApproval = workingActs.some((a) => isReviewTask(a.name, a.isApprovalOrReview));
  let injectedApproval = false;
  if (!hasApproval && req.autoInjectApproval !== false && cfg.defaultApprovalDays > 0) {
    const lastId = workingActs[workingActs.length - 1].id;
    workingActs.push({
      id: `rev-${workingActs.length + 1}`,
      name: tr('Review, Approval & Final Revision', 'Review, Approval & Revisi Final'),
      description: tr(
        'Stakeholder review, feedback consolidation, final adjustments, and sign-off before delivery.',
        'Review stakeholder, konsolidasi masukan, penyesuaian akhir, dan persetujuan sebelum rilis.',
      ),
      deliverable: tr('Approved final deliverables', 'Deliverable final yang telah disetujui'),
      pic: 'Project Owner / Stakeholder',
      durationDays: cfg.defaultApprovalDays,
      durationType: 'estimated',
      dependencies: [lastId],
      milestone: tr('Final Approval & Sign-off', 'Persetujuan & Sign-off Final'),
      isApprovalOrReview: true,
    });
    injectedApproval = true;
  }

  const rawTaskList = workingActs.map((a) => ({
    id: a.id,
    name: a.name,
    rawDeps: a.dependencies || [],
  }));

  const { depMap, invalidRefs, cyclesBroken } = resolveDependencies(rawTaskList);

  // Automatic PIC Resource Leveling: if the SAME named PIC is assigned to multiple independent tasks
  // that would otherwise run in parallel, chain them sequentially to prevent self-conflict.
  const isNamedPic = (pic?: string) => {
    const p = (pic || '').trim();
    return Boolean(p) && !/^tbd$/i.test(p) && !/stakeholder|owner|team|tim/i.test(p);
  };
  const lastTaskByPic = new Map<string, string>();
  const isReachable = (fromId: string, targetId: string, visited = new Set<string>()): boolean => {
    if (fromId === targetId) return true;
    if (visited.has(fromId)) return false;
    visited.add(fromId);
    for (const d of depMap.get(fromId) || []) {
      if (isReachable(d, targetId, visited)) return true;
    }
    return false;
  };
  for (const a of workingActs) {
    if (!isNamedPic(a.pic)) continue;
    const key = a.pic.trim().toLowerCase();
    const prevId = lastTaskByPic.get(key);
    if (prevId && prevId !== a.id) {
      const deps = depMap.get(a.id) || [];
      // Only chain if neither task already depends on the other (avoid cycles & redundant edges)
      if (!isReachable(a.id, prevId) && !isReachable(prevId, a.id)) {
        depMap.set(a.id, [...deps, prevId]);
      }
    }
    lastTaskByPic.set(key, a.id);
  }

  const order = topoSort(
    workingActs.map((a) => a.id),
    depMap,
  );
  const actMap = new Map(workingActs.map((a) => [a.id, a]));

  // CPM in relative working-day offsets (0-based integer working-day slots)
  // ES = Earliest Start offset, EF = ES + duration
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const id of order) {
    const deps = depMap.get(id) || [];
    const startOff = deps.length === 0 ? 0 : Math.max(...deps.map((d) => ef.get(d) || 0));
    const dur = actMap.get(id)!.durationDays || 1;
    es.set(id, startOff);
    ef.set(id, startOff + dur);
  }

  const rawTotalWorkingDays = Math.max(1, ...Array.from(ef.values()));
  const bufferDays =
    cfg.defaultBufferPercent > 0
      ? Math.max(1, Math.round((rawTotalWorkingDays * cfg.defaultBufferPercent) / 100))
      : 0;
  const totalSpanWorkingDays = rawTotalWorkingDays + bufferDays;

  // Backward pass for CPM slack & critical path
  const childrenMap = new Map<string, string[]>();
  order.forEach((id) => childrenMap.set(id, []));
  order.forEach((id) => {
    for (const d of depMap.get(id) || []) childrenMap.get(d)?.push(id);
  });

  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const ch = childrenMap.get(id) || [];
    const finishOff = ch.length === 0 ? rawTotalWorkingDays : Math.min(...ch.map((c) => ls.get(c) ?? rawTotalWorkingDays));
    const dur = actMap.get(id)!.durationDays || 1;
    lf.set(id, finishOff);
    ls.set(id, finishOff - dur);
  }

  const criticalSet = new Set<string>();
  for (const id of order) {
    const slack = (ls.get(id) ?? 0) - (es.get(id) ?? 0);
    if (slack <= 0) criticalSet.add(id);
  }

  // Determine project start date based on scheduling mode
  let projectStart: string;
  let projectEnd: string;
  let deadlineFeasible = true;
  const warnings: string[] = [];

  if (mode === 'backward' && hasExplicitDeadline) {
    const targetEndWork = prevWorkingDay(req.deadline!, cfg, true, holidaySet);
    projectStart = subtractWorkingDays(targetEndWork, totalSpanWorkingDays, cfg, holidaySet);
    projectEnd = addWorkingDays(projectStart, totalSpanWorkingDays, cfg, holidaySet);
    if (projectStart < refDate) {
      deadlineFeasible = false;
      const deficit = countWorkingDays(projectStart, refDate, cfg, holidaySet);
      warnings.push(
        tr(
          `Deadline ${req.deadline} is tight/infeasible: backward scheduling requires starting on ${projectStart} (~${deficit} working days earlier than ${refDate}). Consider reducing scope, running tasks in parallel, or moving the deadline.`,
          `Deadline ${req.deadline} terlalu ketat/tidak layak: perhitungan mundur membutuhkan mulai pada ${projectStart} (~${deficit} hari kerja lebih awal dari ${refDate}). Pertimbangkan mengurangi scope, menjalankan aktivitas paralel, atau menggeser deadline.`,
        ),
      );
    }
  } else if (mode === 'forward' && hasExplicitStart) {
    projectStart = nextWorkingDay(req.startDate!, cfg, true, holidaySet);
    projectEnd = addWorkingDays(projectStart, totalSpanWorkingDays, cfg, holidaySet);
    if (hasExplicitDeadline && projectEnd > req.deadline!) {
      deadlineFeasible = false;
      const over = countWorkingDays(req.deadline!, projectEnd, cfg, holidaySet);
      warnings.push(
        tr(
          `Estimated completion (${projectEnd}) exceeds target deadline (${req.deadline}) by ~${over} working days.`,
          `Estimasi selesai (${projectEnd}) melewati target deadline (${req.deadline}) sekitar ${over} hari kerja.`,
        ),
      );
    }
  } else {
    // Proposed Scheduling: next working day from project creation / reference date
    projectStart = nextWorkingDay(refDate, cfg, false, holidaySet);
    projectEnd = addWorkingDays(projectStart, totalSpanWorkingDays, cfg, holidaySet);
  }

  // Helper: map working-day offset (0-based) to actual calendar date
  const offsetToDate = (offset: number): string => {
    if (offset <= 0) return projectStart;
    return addWorkingDays(projectStart, offset + 1, cfg, holidaySet);
  };

  // Compute actual calendar dates for every activity
  const scheduledActivities: PlanActivity[] = workingActs.map((a) => {
    const startOff = es.get(a.id) ?? 0;
    const dur = a.durationDays || 1;
    const sDate = offsetToDate(startOff);
    const eDate = addWorkingDays(sDate, dur, cfg, holidaySet);
    return {
      id: a.id,
      name: a.name,
      description: a.description,
      deliverable: a.deliverable,
      pic: a.pic,
      startDate: sDate,
      dueDate: eDate,
      reference: a.reference,
      durationDays: dur,
      durationType: a.durationType || 'estimated',
      dependencies: depMap.get(a.id) || [],
      milestone: a.milestone,
      scheduleStatus,
      isCritical: criticalSet.has(a.id),
      isApprovalOrReview: isReviewTask(a.name, a.isApprovalOrReview),
    };
  });

  // Generate or align milestones
  const milestones: Milestone[] = [];
  if (req.milestones && req.milestones.length > 0) {
    req.milestones.forEach((m, idx) => {
      let mDate = isValidIsoDate(m.date) ? m.date : '';
      if (!mDate || mDate < projectStart || mDate > projectEnd) {
        const ratio = req.milestones!.length === 1 ? 1 : idx / Math.max(1, req.milestones!.length - 1);
        const targetOff = Math.round(ratio * (rawTotalWorkingDays - 1));
        mDate = offsetToDate(targetOff);
      }
      milestones.push({
        id: m.id,
        name: m.name,
        date: mDate,
        scheduleStatus,
      });
    });
  } else {
    // Auto-derive milestones from key activities
    milestones.push({
      id: `ms-kickoff`,
      name: tr('Project Kickoff', 'Kickoff Proyek'),
      date: projectStart,
      scheduleStatus,
    });
    const midIdx = Math.floor(scheduledActivities.length / 2);
    if (scheduledActivities.length >= 3 && scheduledActivities[midIdx]) {
      const midAct = scheduledActivities[midIdx];
      milestones.push({
        id: `ms-mid`,
        name: midAct.milestone || `${midAct.name} ${tr('Completed', 'Selesai')}`,
        date: midAct.dueDate,
        scheduleStatus,
      });
    }
    const lastAct = scheduledActivities[scheduledActivities.length - 1];
    milestones.push({
      id: `ms-final`,
      name: lastAct?.milestone || tr('Final Delivery & Project Completion', 'Serah Terima Final & Penyelesaian Proyek'),
      date: projectEnd,
      scheduleStatus,
    });
  }

  // Warnings from dependency resolution
  if (invalidRefs.length > 0) {
    warnings.push(
      tr(`Ignored invalid dependencies: ${invalidRefs.join(', ')}`, `Dependency tidak valid diabaikan: ${invalidRefs.join(', ')}`),
    );
  }
  if (cyclesBroken.length > 0) {
    warnings.push(
      tr(`Circular dependencies resolved automatically: ${cyclesBroken.join(', ')}`, `Circular dependency diselesaikan otomatis: ${cyclesBroken.join(', ')}`),
    );
  }

  // Check PIC resource overlaps
  const picWarnings = detectPicConflicts(scheduledActivities, lang);
  warnings.push(...picWarnings);

  // Build transparent Scheduling Assumptions
  const workingDayNames = cfg.workingDays
    .map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d])
    .join(', ');
  const assumptions: string[] = [
    mode === 'proposed'
      ? tr(
          `Proposed schedule: starts on the next working day (${projectStart}) since no confirmed start date or deadline was given.`,
          `Jadwal usulan (Proposed): dimulai pada hari kerja berikutnya (${projectStart}) karena tanggal mulai/deadline belum dikonfirmasi.`,
        )
      : mode === 'backward'
        ? tr(
            `Backward scheduled from target deadline ${req.deadline} -> required start date: ${projectStart}.`,
            `Dijadwalkan mundur (Backward Scheduling) dari deadline ${req.deadline} -> tanggal mulai yang dibutuhkan: ${projectStart}.`,
          )
        : tr(
            `Forward scheduled from start date ${projectStart} -> estimated completion: ${projectEnd}.`,
            `Dijadwalkan maju (Forward Scheduling) dari tanggal mulai ${projectStart} -> estimasi selesai: ${projectEnd}.`,
          ),
    tr(
      `Working calendar: ${workingDayNames} (${cfg.workingHoursPerDay}h/day)${cfg.respectPublicHolidays ? ', excluding Indonesian public holidays' : ''}${cfg.includeCutiBersama ? ' & joint leave (Cuti Bersama)' : ''}.`,
      `Kalender kerja: ${workingDayNames} (${cfg.workingHoursPerDay} jam/hari)${cfg.respectPublicHolidays ? ', mengecualikan hari libur nasional Indonesia' : ''}${cfg.includeCutiBersama ? ' & Cuti Bersama' : ''}.`,
    ),
    tr(
      `All task durations are marked [Estimated] (${rawTotalWorkingDays} working days execution + ${bufferDays} working days contingency buffer = ${totalSpanWorkingDays} working days / ${countCalendarDays(projectStart, projectEnd)} calendar days).`,
      `Seluruh durasi aktivitas berstatus [Estimated] (${rawTotalWorkingDays} hari kerja eksekusi + ${bufferDays} hari kerja buffer kontingensi = ${totalSpanWorkingDays} hari kerja / ${countCalendarDays(projectStart, projectEnd)} hari kalender).`,
    ),
  ];

  if (injectedApproval) {
    assumptions.push(
      tr(
        `Included ${cfg.defaultApprovalDays} working days for stakeholder review, approval, and final revision.`,
        `Menyertakan ${cfg.defaultApprovalDays} hari kerja untuk review stakeholder, approval, dan revisi final.`,
      ),
    );
  }

  return {
    mode,
    scheduleStatus,
    startDate: projectStart,
    endDate: projectEnd,
    targetDeadline: hasExplicitDeadline ? req.deadline : undefined,
    deadlineFeasible,
    totalWorkingDays: countWorkingDays(projectStart, projectEnd, cfg, holidaySet),
    totalCalendarDays: countCalendarDays(projectStart, projectEnd),
    criticalPathIds: Array.from(criticalSet),
    activities: scheduledActivities,
    milestones,
    assumptions,
    warnings,
  };
}

/**
 * Recalculate downstream tasks and project dates when a user edits a task's duration, date, or dependencies in Proposal Builder.
 */
export function recalculateProposalSchedule(
  activities: PlanActivity[],
  startDate: string,
  config?: Partial<ScheduleConfig>,
  mode: ScheduleMode = 'forward',
  deadline?: string,
  lang: 'id' | 'en' = 'id',
): ScheduleResult {
  return scheduleProject({
    activities: activities.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      deliverable: a.deliverable,
      pic: a.pic,
      durationDays: a.durationDays,
      durationType: a.durationType,
      dependencies: a.dependencies,
      milestone: a.milestone,
      isApprovalOrReview: a.isApprovalOrReview,
      startDate: a.startDate,
      dueDate: a.dueDate,
      reference: a.reference,
    })),
    startDate: isValidIsoDate(startDate) ? startDate : undefined,
    deadline: isValidIsoDate(deadline) ? deadline : undefined,
    mode,
    config,
    autoInjectApproval: false, // don't inject extra tasks on manual edit
    lang,
  });
}

/* ---------------- Schedule Validation ---------------- */

export function detectPicConflicts(activities: Pick<PlanActivity, 'name' | 'pic' | 'startDate' | 'dueDate'>[], lang: 'id' | 'en' = 'id'): string[] {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const warnings: string[] = [];
  const byPic = new Map<string, typeof activities>();

  for (const a of activities) {
    const pic = (a.pic || '').trim();
    if (!pic || /^tbd$/i.test(pic) || /stakeholder|owner|team|tim/i.test(pic)) continue;
    if (!isValidIsoDate(a.startDate) || !isValidIsoDate(a.dueDate)) continue;
    const key = pic.toLowerCase();
    const list = byPic.get(key) || [];
    list.push(a);
    byPic.set(key, list);
  }

  for (const [, list] of byPic.entries()) {
    const sorted = [...list].sort((x, y) => x.startDate.localeCompare(y.startDate));
    for (let i = 0; i < sorted.length - 1; i++) {
      const cur = sorted[i];
      const next = sorted[i + 1];
      if (next.startDate <= cur.dueDate) {
        warnings.push(
          tr(
            `PIC conflict (${cur.pic}): "${cur.name}" overlaps with "${next.name}" (${next.startDate} – ${cur.dueDate}).`,
            `Konflik kapasitas PIC (${cur.pic}): "${cur.name}" tumpang tindih dengan "${next.name}" (${next.startDate} – ${cur.dueDate}).`,
          ),
        );
      }
    }
  }
  return warnings;
}

export interface ScheduleValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export function validateSchedule(
  activities: PlanActivity[],
  startDate?: string,
  endDate?: string,
  deadline?: string,
  lang: 'id' | 'en' = 'id',
): ScheduleValidationIssue[] {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const issues: ScheduleValidationIssue[] = [];

  if (!isValidIsoDate(startDate)) {
    issues.push({ severity: 'error', code: 'MISSING_START', message: tr('Project start date is missing.', 'Tanggal mulai proyek belum diisi.') });
  }
  if (!isValidIsoDate(endDate)) {
    issues.push({ severity: 'error', code: 'MISSING_END', message: tr('Project completion date is missing.', 'Tanggal selesai proyek belum diisi.') });
  }
  if (isValidIsoDate(startDate) && isValidIsoDate(endDate) && endDate < startDate) {
    issues.push({ severity: 'error', code: 'INVALID_RANGE', message: tr('Completion date is before start date.', 'Tanggal selesai lebih awal dari tanggal mulai.') });
  }
  if (isValidIsoDate(deadline) && isValidIsoDate(endDate) && endDate > deadline) {
    issues.push({
      severity: 'warning',
      code: 'DEADLINE_EXCEEDED',
      message: tr(`Projected completion (${endDate}) exceeds deadline (${deadline}).`, `Estimasi selesai (${endDate}) melewati deadline (${deadline}).`),
    });
  }

  const byId = new Map(activities.map((a) => [a.id, a]));
  const hasApproval = activities.some((a) => isReviewTask(a.name, a.isApprovalOrReview));
  if (activities.length > 0 && !hasApproval) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_APPROVAL',
      message: tr('No review/approval or revision buffer activity detected.', 'Belum ada aktivitas review, approval, atau waktu revisi.'),
    });
  }

  // Check circular dependencies
  const { cyclesBroken, invalidRefs } = resolveDependencies(
    activities.map((a) => ({ id: a.id, name: a.name, rawDeps: a.dependencies || [] })),
  );
  if (invalidRefs.length > 0) {
    issues.push({
      severity: 'error',
      code: 'INVALID_DEPENDENCY',
      message: tr(`Invalid dependency reference: ${invalidRefs.join(', ')}`, `Referensi dependency tidak valid: ${invalidRefs.join(', ')}`),
    });
  }
  if (cyclesBroken.length > 0) {
    issues.push({
      severity: 'error',
      code: 'CIRCULAR_DEPENDENCY',
      message: tr(`Circular dependency detected: ${cyclesBroken.join(', ')}`, `Circular dependency terdeteksi: ${cyclesBroken.join(', ')}`),
    });
  }

  for (const a of activities) {
    if (!isValidIsoDate(a.startDate) || !isValidIsoDate(a.dueDate)) {
      issues.push({
        severity: 'error',
        code: 'MISSING_TASK_DATE',
        message: tr(`Activity "${a.name}" is missing start or end date.`, `Aktivitas "${a.name}" belum memiliki tanggal mulai atau selesai.`),
      });
      continue;
    }
    if (a.dueDate < a.startDate) {
      issues.push({
        severity: 'error',
        code: 'INVALID_TASK_RANGE',
        message: tr(`Activity "${a.name}" ends before it starts.`, `Aktivitas "${a.name}" selesai lebih awal dari tanggal mulainya.`),
      });
    }
    if ((a.durationDays ?? 1) > 90) {
      issues.push({
        severity: 'warning',
        code: 'UNREALISTIC_DURATION',
        message: tr(`Activity "${a.name}" has an unusually long duration (${a.durationDays} working days). Consider breaking it down.`, `Aktivitas "${a.name}" memiliki durasi sangat panjang (${a.durationDays} hari kerja). Pertimbangkan memecahnya.`),
      });
    }
    // Check impossible dependency overlap (allow Campaign Distribution starting on Campaign Launch day)
    for (const depId of a.dependencies || []) {
      const dep = byId.get(depId);
      const isDistOnLaunchDay =
        dep &&
        a.startDate === dep.dueDate &&
        /distribut|distribusi|rollout|tayang/i.test(a.name) &&
        /launch|publish|publikasi/i.test(dep.name);
      if (dep && isValidIsoDate(dep.dueDate) && !isDistOnLaunchDay && a.startDate <= dep.dueDate) {
        issues.push({
          severity: 'warning',
          code: 'DEPENDENCY_OVERLAP',
          message: tr(
            `"${a.name}" starts (${a.startDate}) before dependency "${dep.name}" finishes (${dep.dueDate}).`,
            `"${a.name}" mulai (${a.startDate}) sebelum dependency "${dep.name}" selesai (${dep.dueDate}).`,
          ),
        });
      }
    }
  }

  for (const w of detectPicConflicts(activities, lang)) {
    issues.push({ severity: 'warning', code: 'PIC_CONFLICT', message: w });
  }

  return issues;
}

/* ---------------- Monitoring Baseline vs Actual & Forecast ---------------- */

export interface MonitoringTaskForecast {
  id: string;
  plannedStart: string;
  plannedDue: string;
  forecastStart: string;
  forecastDue: string;
  delayDays: number;
  impactedByDelay: boolean;
}

export interface MonitoringScheduleSummary {
  baselineStart: string;
  baselineEnd: string;
  forecastEnd: string;
  projectDelayDays: number;
  delayedCount: number;
  impactedCount: number;
  tasks: Record<string, MonitoringTaskForecast>;
}

/**
 * Computes Planned vs Actual/Forecast for an executing project WITHOUT mutating the approved baseline.
 */
export function analyzeMonitoringSchedule(
  p: Pick<Project, 'startDate' | 'endDate' | 'baselineStartDate' | 'baselineEndDate' | 'activities'> & {
    proposal?: { startDate?: string; endDate?: string };
  },
  today = todayISO(),
  cfg?: Partial<ScheduleConfig>,
): MonitoringScheduleSummary {
  const config = resolveScheduleConfig(cfg);
  const holidaySet = buildHolidaySet(config);
  const baselineStart = p.baselineStartDate || p.startDate || p.proposal?.startDate || '';
  const baselineEnd = p.baselineEndDate || p.endDate || p.proposal?.endDate || '';

  const tasks: Record<string, MonitoringTaskForecast> = {};
  const shiftDaysById = new Map<string, number>();

  // Build dependency order
  const depMap = new Map<string, string[]>();
  p.activities.forEach((a) => depMap.set(a.id, a.dependencies || []));
  const order = topoSort(
    p.activities.map((a) => a.id),
    depMap,
  );
  const actById = new Map<string, Activity>(p.activities.map((a) => [a.id, a]));

  let latestForecastEnd = baselineEnd;
  let delayedCount = 0;
  let impactedCount = 0;

  for (const id of order) {
    const a = actById.get(id);
    if (!a) continue;
    const plannedStart = a.plannedStartDate || a.startDate || '';
    const plannedDue = a.plannedDueDate || a.dueDate || '';

    // Inherit max delay from dependencies
    let depShift = 0;
    for (const depId of a.dependencies || []) {
      depShift = Math.max(depShift, shiftDaysById.get(depId) || 0);
    }

    let ownDelay = 0;
    if (a.status === 'completed' && isValidIsoDate(a.actualEndDate) && isValidIsoDate(plannedDue)) {
      ownDelay = Math.max(0, daysBetween(plannedDue, a.actualEndDate));
    } else if (a.status !== 'completed' && isValidIsoDate(plannedDue) && today > plannedDue) {
      ownDelay = daysBetween(plannedDue, today);
    } else if (isValidIsoDate(a.dueDate) && isValidIsoDate(plannedDue) && a.dueDate > plannedDue) {
      ownDelay = daysBetween(plannedDue, a.dueDate);
    }

    const totalDelay = Math.max(ownDelay, depShift);
    const impactedByDelay = depShift > 0 && depShift > ownDelay;
    shiftDaysById.set(id, totalDelay);

    const forecastStart =
      isValidIsoDate(plannedStart) && depShift > 0
        ? nextWorkingDay(addDays(plannedStart, depShift), config, true, holidaySet)
        : plannedStart;
    const forecastDue =
      isValidIsoDate(plannedDue) && totalDelay > 0
        ? nextWorkingDay(addDays(plannedDue, totalDelay), config, true, holidaySet)
        : plannedDue;

    if (ownDelay > 0) delayedCount++;
    if (impactedByDelay) impactedCount++;
    if (isValidIsoDate(forecastDue) && (!latestForecastEnd || forecastDue > latestForecastEnd)) {
      latestForecastEnd = forecastDue;
    }

    tasks[id] = {
      id,
      plannedStart,
      plannedDue,
      forecastStart,
      forecastDue,
      delayDays: totalDelay,
      impactedByDelay,
    };
  }

  const projectDelayDays =
    isValidIsoDate(baselineEnd) && isValidIsoDate(latestForecastEnd)
      ? Math.max(0, daysBetween(baselineEnd, latestForecastEnd))
      : 0;

  return {
    baselineStart,
    baselineEnd,
    forecastEnd: latestForecastEnd,
    projectDelayDays,
    delayedCount,
    impactedCount,
    tasks,
  };
}
