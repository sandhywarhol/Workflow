import { Activity, BudgetSnapshot, Direction, Kpi, Project, Proposal } from './types';
import { isComponentApplicable } from './workflow/adaptiveConfig';

export const WARN_THRESHOLD = 80;

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000);

export const sum = (a: number[]) => a.reduce((x, y) => x + (y || 0), 0);
export const proposalTotal = (pr: Proposal) =>
  sum(pr.budget.filter((b) => b.costType !== 'tbd').map((b) => b.amount || 0));

export function activityProgress(p: Pick<Project, 'activities'>) {
  if (!p.activities.length) return 0;
  return Math.round(sum(p.activities.map((a) => a.progress)) / p.activities.length);
}

export function budgetOf(p: Project): BudgetSnapshot {
  const hasApproved = p.approvedBudget != null;
  const approved = p.approvedBudget ?? 0;
  const ver = p.versions.find((v) => v.id === p.approvedVersionId);
  const proposed = ver ? proposalTotal(ver.snapshot.proposal) : proposalTotal(p.proposal);
  const ceiling = p.proposal.facts?.budgetCeiling;
  const committed = p.committedCost;
  const actual = sum(p.expenses.map((e) => e.amount));
  const utilization = approved > 0 ? (actual / approved) * 100 : actual > 0 ? 100 : 0;
  const status = hasApproved && actual > approved ? 'over' : approved > 0 && utilization >= WARN_THRESHOLD ? 'warning' : 'within';
  return {
    ceiling,
    proposed,
    approved,
    committed,
    actual,
    remaining: approved - actual,
    utilization,
    status,
    isApproved: hasApproved,
    remainingApproved: hasApproved ? approved - actual : undefined,
  };
}

export function deliverableCompletionSummary(p: Pick<Project, 'proposal' | 'deliverableProgress'>) {
  const deliverables = p.proposal.deliverables || [];
  const prog = p.deliverableProgress || {};
  const items = deliverables.map((d) => {
    const raw = prog[d.id]?.completedCount ?? 0;
    const completedCount = Math.max(0, Math.min(d.quantity, Math.round(raw)));
    return { ...d, completedCount };
  });
  const totalTarget = sum(items.map((x) => x.quantity));
  const totalCompleted = sum(items.map((x) => x.completedCount));
  return { totalTarget, totalCompleted, items };
}

export function categoryBreakdown(p: Project) {
  const ver = p.versions.find((v) => v.id === p.approvedVersionId);
  const items = ver ? ver.snapshot.proposal.budget : p.proposal.budget;
  const cats = Array.from(new Set(items.map((b) => b.category).filter(Boolean)));
  const extra = p.expenses.map((e) => e.category).filter((c) => !cats.includes(c));
  return Array.from(new Set([...cats, ...extra])).map((category) => ({
    category,
    planned: sum(items.filter((b) => b.category === category).map((b) => b.amount)),
    actual: sum(p.expenses.filter((e) => e.category === category).map((e) => e.amount)),
  }));
}

export type HealthReason = 'overdue' | 'milestone' | 'warning' | 'over';
export function healthOf(p: Project, today = todayISO()) {
  const overdue = p.activities.filter(
    (a) => a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'descoped' && a.dueDate && a.dueDate < today,
  );
  const soon = addDays(today, 7);
  const milestoneRisks = p.milestones.filter(
    (m) =>
      m.date &&
      m.date <= soon &&
      p.activities.some(
        (a) =>
          a.dueDate &&
          a.dueDate <= m.date &&
          a.status !== 'completed' &&
          a.status !== 'cancelled' &&
          a.status !== 'descoped',
      ),
  );
  const b = budgetOf(p);
  const budgetApplicable = isComponentApplicable(p, 'budget');
  const reasons: { key: HealthReason; count: number }[] = [];
  if (overdue.length) reasons.push({ key: 'overdue', count: overdue.length });
  if (milestoneRisks.length) reasons.push({ key: 'milestone', count: milestoneRisks.length });
  if (budgetApplicable && b.status === 'warning') reasons.push({ key: 'warning', count: 1 });
  if (budgetApplicable && b.status === 'over') reasons.push({ key: 'over', count: 1 });
  const level: 'good' | 'attention' | 'risk' =
    (budgetApplicable && b.status === 'over') || overdue.length >= 3 ? 'risk' : reasons.length ? 'attention' : 'good';
  return { level, reasons, overdue };
}

export function timelineStatus(p: Project, today = todayISO()) {
  if (!p.startDate || !p.endDate) return 'unknown';
  if (p.overallProgress >= 100) return 'completed';
  if (today < p.startDate) return 'not_started';
  if (today > p.endDate) return 'overdue';
  const total = Math.max(1, daysBetween(p.startDate, p.endDate));
  const expected = Math.min(100, (daysBetween(p.startDate, today) / total) * 100);
  return p.overallProgress >= expected - 10 ? 'on_schedule' : 'behind';
}

export const isLowerBetter = (direction?: string) => direction === 'lower' || direction === 'down';

export function achievement(k: Kpi, actual?: number): number | undefined {
  if (actual == null || Number.isNaN(actual)) return undefined;
  if (k.target == null || Number.isNaN(k.target)) return undefined;
  const t = k.target;
  let v: number;
  if (isLowerBetter(k.direction as string)) {
    if (actual === t) v = 100;
    else if (actual <= 0) v = t > 0 ? 200 : 100;
    else v = t <= 0 ? 0 : (t / actual) * 100;
  } else {
    if (t <= 0) v = actual >= 0 ? 100 : 0;
    else v = (actual / t) * 100;
  }
  return Math.round(Math.min(v, 999) * 10) / 10;
}
export type KpiStatus = 'achieved' | 'below' | 'exceeded' | 'not_measured';
export function kpiStatus(k: Kpi, actual?: number): KpiStatus {
  const a = achievement(k, actual);
  if (a == null) return 'not_measured';
  if (a > 100) return 'exceeded';
  if (a === 100) return 'achieved';
  return 'below';
}

export function finalBudget(p: Project) {
  const b = budgetOf(p);
  const variance = b.approved - b.actual;
  const status: 'under' | 'on' | 'over' = variance > 0 ? 'under' : variance === 0 ? 'on' : 'over';
  return { ...b, variance, finalStatus: status };
}

export interface ClosureAnalysis {
  refDate: string;
  activeActivities: Activity[];
  completedActivities: Activity[];
  incompleteActivities: Activity[];
  cancelledOrDescopedActivities: Activity[];
  overdueAtClosure: Activity[];
  upcomingAtClosure: Activity[];
  deliverablesCompleted: number;
  deliverablesTarget: number;
  deliverablesIncomplete: boolean;
  milestonesCompleted: number;
  milestonesTotal: number;
  milestonesIncomplete: boolean;
  isFullCompletion: boolean;
  closureMode: 'full_completion' | 'administrative_closure';
}

/**
 * Pure, deterministic analysis of project completion state at closure (or as of a reference date).
 * Never mutates activities, progress, or deliverables.
 */
export function analyzeClosureState(p: Project, asOfDate?: string): ClosureAnalysis {
  const refDate = asOfDate || p.closure?.date || todayISO();
  const activities = p.activities || [];
  const cancelledOrDescopedActivities = activities.filter(
    (a) => a.status === 'cancelled' || a.status === 'descoped',
  );
  const activeActivities = activities.filter(
    (a) => a.status !== 'cancelled' && a.status !== 'descoped',
  );
  const completedActivities = activeActivities.filter((a) => a.status === 'completed');
  const incompleteActivities = activeActivities.filter((a) => a.status !== 'completed');
  const overdueAtClosure = incompleteActivities.filter((a) => Boolean(a.dueDate && a.dueDate < refDate));
  const upcomingAtClosure = incompleteActivities.filter((a) => Boolean(a.dueDate && a.dueDate > refDate));

  const deliv = deliverableCompletionSummary(p);
  const delivApplicable = isComponentApplicable(p, 'deliverables');
  const deliverablesIncomplete = delivApplicable && deliv.totalTarget > 0 && deliv.totalCompleted < deliv.totalTarget;

  const effMilestones = p.milestones?.length ? p.milestones : p.proposal?.milestones || [];
  const milestonesTotal = effMilestones.length;
  const milestonesCompleted = effMilestones.filter((m) => Boolean(p.milestoneCompletion?.[m.id]?.completed)).length;
  const timelineApplicable = isComponentApplicable(p, 'timeline');
  const milestonesIncomplete = timelineApplicable && milestonesTotal > 0 && milestonesCompleted < milestonesTotal;

  const isFullCompletion =
    incompleteActivities.length === 0 &&
    !deliverablesIncomplete &&
    !milestonesIncomplete &&
    (activeActivities.length === 0 || p.overallProgress >= 100);

  const closureMode: 'full_completion' | 'administrative_closure' =
    p.closure?.status === 'cancelled'
      ? 'administrative_closure'
      : isFullCompletion
        ? 'full_completion'
        : 'administrative_closure';

  return {
    refDate,
    activeActivities,
    completedActivities,
    incompleteActivities,
    cancelledOrDescopedActivities,
    overdueAtClosure,
    upcomingAtClosure,
    deliverablesCompleted: deliv.totalCompleted,
    deliverablesTarget: deliv.totalTarget,
    deliverablesIncomplete,
    milestonesCompleted,
    milestonesTotal,
    milestonesIncomplete,
    isFullCompletion,
    closureMode,
  };
}

export const isApproved = (p: Project) => !!p.approvedVersionId;
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export type { Activity, Direction };
