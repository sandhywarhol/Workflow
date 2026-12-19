import { addDays } from '../../calc';
import {
  addWorkingDays,
  countCalendarDays,
  countWorkingDays,
  isValidIsoDate,
  isWorkingDay,
  nextWorkingDay,
  prevWorkingDay,
  resolveScheduleConfig,
  subtractWorkingDays,
} from './engine';
import { PlanActivity, ScheduleConfig } from '../../types';

/**
 * CONSTRAINT-AWARE SCHEDULER
 * User-confirmed dates are FIXED constraints: they are never moved. Everything else is derived around them,
 * labelled 'proposed', and any violation (dependency, deadline, past date) is REPORTED, not hidden.
 */
export interface ConstrainedTask {
  id: string;
  name: string;
  description: string;
  deliverable: string;
  pic: string;
  durationDays?: number;
  dependencies: string[];
  fixedStart?: string;
  fixedEnd?: string;
  /** earliest allowed start (e.g. activity may only start after an agreed milestone) */
  notBefore?: string;
  milestone?: string;
  isApprovalOrReview?: boolean;
  /** Override confirmed status when a fixed range represents an AI-proposed window (e.g. Campaign Launch/Distribution). */
  isUserConfirmed?: boolean;
  /** True for post-launch Campaign Distribution activity (may start on launch day and extend past launch). */
  isDistribution?: boolean;
  reference?: PlanActivity['reference'];
}

export interface ScheduleConflict {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
}

export interface ConstrainedResult {
  activities: PlanActivity[];
  startDate: string;
  endDate: string;
  totalWorkingDays: number;
  totalCalendarDays: number;
  conflicts: ScheduleConflict[];
}

export function scheduleConstrained(
  tasks: ConstrainedTask[],
  opts: { referenceDate: string; config?: Partial<ScheduleConfig>; projectStart?: string; publishDeadline?: string; lang?: 'id' | 'en' },
): ConstrainedResult {
  const cfg = resolveScheduleConfig(opts.config);
  const tr = (en: string, id: string) => (opts.lang === 'en' ? en : id);
  const conflicts: ScheduleConflict[] = [];
  const byId = new Map(tasks.map((t) => [t.id, t]));

  // topological order
  const order: ConstrainedTask[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();
  const visit = (t: ConstrainedTask) => {
    if (seen.has(t.id)) return;
    if (visiting.has(t.id)) {
      conflicts.push({ code: 'CIRCULAR_DEPENDENCY', severity: 'critical', message: tr(`Circular dependency at "${t.name}".`, `Circular dependency pada "${t.name}".`) });
      return;
    }
    visiting.add(t.id);
    t.dependencies.forEach((d) => byId.get(d) && visit(byId.get(d)!));
    visiting.delete(t.id);
    seen.add(t.id);
    order.push(t);
  };
  tasks.forEach(visit);

  const res = new Map<string, { start: string; end: string; dur: number; fixed: boolean; derivedFrom?: string }>();
  const baseStart = opts.projectStart && isValidIsoDate(opts.projectStart) ? opts.projectStart : nextWorkingDay(opts.referenceDate, cfg, false);

  for (const t of order) {
    const depEnds = t.dependencies.map((d) => res.get(d)?.end).filter((x): x is string => !!x);
    const depEnd = depEnds.length ? depEnds.sort().reverse()[0] : undefined;
    let earliest = depEnd ? nextWorkingDay(depEnd, cfg, false) : nextWorkingDay(baseStart, cfg, true);
    if (t.notBefore && isValidIsoDate(t.notBefore)) {
      const nb = nextWorkingDay(t.notBefore, cfg, true);
      if (nb > earliest) earliest = nb;
    }
    const wd = Math.max(1, Math.round(t.durationDays || 1));
    let start: string;
    let end: string;
    let dur = wd;
    let fixed = false;

    if (t.fixedStart && t.fixedEnd) {
      start = t.fixedStart;
      end = t.fixedEnd;
      dur = countCalendarDays(start, end);
      fixed = t.isUserConfirmed ?? true;
      const isSameDayDistLaunch = Boolean(t.isDistribution && depEnd && start === depEnd);
      if (depEnd && (isSameDayDistLaunch ? start < depEnd : start <= depEnd)) {
        conflicts.push({ code: 'DEPENDENCY_VIOLATION', severity: 'critical', message: tr(`"${t.name}" is fixed to ${start}, but its predecessor ends ${depEnd}.`, `"${t.name}" dikunci pada ${start}, tetapi aktivitas pendahulunya selesai ${depEnd}.`) });
      }
    } else if (t.fixedEnd) {
      end = t.fixedEnd;
      start = subtractWorkingDays(end, wd, cfg);
      if (start < earliest) {
        conflicts.push({ code: 'INSUFFICIENT_TIME', severity: 'critical', message: tr(`"${t.name}" needs ${wd} working days but only fits from ${earliest} to fixed end ${end}.`, `"${t.name}" butuh ${wd} hari kerja tetapi hanya tersedia ${earliest} hingga tenggat tetap ${end}.`) });
      }
    } else if (t.fixedStart) {
      start = t.fixedStart;
      // Never shift an explicit user-confirmed start date forward, even if it falls on a weekend!
      const anchor = isWorkingDay(start, cfg) ? start : start;
      end = wd <= 1 ? anchor : addWorkingDays(nextWorkingDay(start, cfg, true), wd, cfg);
      if (end < start) end = start;
    } else {
      start = earliest;
      end = addWorkingDays(start, wd, cfg);
      if (start < opts.referenceDate) {
        conflicts.push({ code: 'PAST_START', severity: 'warning', message: tr(`"${t.name}" is scheduled to start (${start}) before the proposal creation date (${opts.referenceDate}).`, `"${t.name}" dijadwalkan mulai (${start}) sebelum tanggal proposal dibuat (${opts.referenceDate}).`) });
      }
    }
    res.set(t.id, { start, end, dur, fixed });
  }

  const all = Array.from(res.values());
  const minTaskStart = all.map((x) => x.start).sort()[0];
  const projectStart =
    opts.projectStart && isValidIsoDate(opts.projectStart) && opts.projectStart < minTaskStart
      ? opts.projectStart
      : minTaskStart;
  const projectEnd = all.map((x) => x.end).sort().reverse()[0];

  // critical path: trace back through the latest-ending dependency chain
  const critical = new Set<string>();
  let cur: ConstrainedTask | undefined = order.slice().sort((a, b) => (res.get(b.id)!.end < res.get(a.id)!.end ? -1 : 1))[0];
  while (cur) {
    critical.add(cur.id);
    const deps: ConstrainedTask[] = cur.dependencies.map((d) => byId.get(d)).filter((x): x is ConstrainedTask => !!x);
    cur = deps.sort((a: ConstrainedTask, b: ConstrainedTask) => (res.get(b.id)!.end < res.get(a.id)!.end ? -1 : 1))[0];
  }

  const preDistributionEnds = tasks
    .filter((t) => !t.isDistribution)
    .map((t) => res.get(t.id)?.end)
    .filter((x): x is string => !!x);
  const preDistributionEnd = preDistributionEnds.length ? preDistributionEnds.sort().reverse()[0] : projectEnd;
  if (opts.publishDeadline && preDistributionEnd > opts.publishDeadline) {
    conflicts.push({ code: 'COMPLETION_AFTER_PUBLISH', severity: 'critical', message: tr(`Project completion (${preDistributionEnd}) is later than the publish date (${opts.publishDeadline}).`, `Penyelesaian proyek (${preDistributionEnd}) melewati tanggal publish (${opts.publishDeadline}).`) });
  }

  const activities: PlanActivity[] = tasks.map((t) => {
    const r = res.get(t.id)!;
    const fixedBoth = !!(t.fixedStart && t.fixedEnd);
    const confirmedFixed = fixedBoth && (t.isUserConfirmed ?? true);
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      deliverable: t.deliverable,
      pic: t.pic,
      startDate: r.start,
      dueDate: r.end,
      reference: t.reference,
      durationDays: fixedBoth ? r.dur : Math.max(1, Math.round(t.durationDays || 1)),
      durationType: 'estimated',
      dependencies: t.dependencies.filter((d) => byId.has(d)),
      milestone: t.milestone,
      scheduleStatus: confirmedFixed ? 'confirmed' : 'proposed',
      isCritical: critical.has(t.id),
      isApprovalOrReview: t.isApprovalOrReview,
      fixedStart: !!t.fixedStart,
      fixedEnd: !!t.fixedEnd,
      dateSource: confirmedFixed ? 'user' : t.fixedStart || t.fixedEnd ? 'derived' : 'ai',
    };
  });

  return {
    activities,
    startDate: projectStart,
    endDate: projectEnd,
    totalWorkingDays: countWorkingDays(projectStart, projectEnd, cfg),
    totalCalendarDays: countCalendarDays(projectStart, projectEnd),
    conflicts,
  };
}

export { addDays, prevWorkingDay };
