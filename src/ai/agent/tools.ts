import { newProject, uid } from '../../store';
import {
  AiInfoStatus,
  BudgetItem,
  Kpi,
  Milestone,
  Origin,
  PlanActivity,
  Priority,
  Project,
  ProjectFacts,
  ScheduleMode,
  ScheduleStatus,
  State,
  SwotAnalysis,
} from '../../types';
import { isApproved } from '../../calc';

export type StoreUpdater = (recipe: (d: State) => void) => void;

export interface ToolResult<T = unknown> {
  ok: boolean;
  protected?: boolean;
  error?: string;
  data?: T;
}

function guardDraftWrite(p: Project | undefined): ToolResult | null {
  if (!p) return { ok: false, error: 'Project not found' };
  if (isApproved(p)) {
    return {
      ok: false,
      protected: true,
      error: `Project "${p.name}" is already ${p.status} (approved/protected). Autonomous agent cannot modify approved projects without manual revision.`,
    };
  }
  return null;
}

function setMeta(p: Project, key: string, status: AiInfoStatus, note?: string) {
  if (!p.aiMeta) p.aiMeta = {};
  p.aiMeta[key] = { status, note, updatedAt: new Date().toISOString() };
}

export function createProjectDraft(
  update: StoreUpdater,
  input: {
    companyId?: string;
    name: string;
    department: string;
    owner: string;
    description: string;
    priority: Priority;
    origin?: Origin;
    opportunity?: string;
  },
): ToolResult<{ projectId: string; name: string }> {
  const proj = newProject({
    companyId: input.companyId || undefined,
    origin: input.origin || 'self',
    name: input.name.trim() || 'Untitled AI Draft Project',
    department: input.department.trim() || 'Creative',
    owner: input.owner.trim() || 'TBD',
    description: input.description.trim(),
    priority: input.priority || 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: input.opportunity?.trim() || input.description.trim(),
  });
  setMeta(proj, 'core', 'derived', 'Created by Workflow AI Agent');
  proj.history.unshift({
    id: uid(),
    ts: new Date().toISOString(),
    text: {
      en: `Draft project "${proj.name}" created by Workflow AI Agent`,
      id: `Draft proyek "${proj.name}" dibuat oleh Workflow AI Agent`,
    },
  });
  update((d) => {
    d.projects.push(proj);
  });
  return { ok: true, data: { projectId: proj.id, name: proj.name } };
}

export function updateAssessmentDraft(
  stateProjects: Project[],
  update: StoreUpdater,
  projectId: string,
  patch: {
    background?: string;
    problem?: string;
    objective?: string;
    audience?: string;
    outcome?: string;
    includedScope?: string;
    excludedScope?: string;
    swot?: SwotAnalysis;
    meta?: Record<string, AiInfoStatus>;
  },
): ToolResult {
  const target = stateProjects.find((x) => x.id === projectId);
  const blocked = guardDraftWrite(target);
  if (blocked) return blocked;

  update((d) => {
    const p = d.projects.find((x) => x.id === projectId);
    if (!p || isApproved(p)) return;
    if (patch.background !== undefined) p.assessment.background = patch.background;
    if (patch.problem !== undefined) p.assessment.problem = patch.problem;
    if (patch.objective !== undefined) p.assessment.objective = patch.objective;
    if (patch.audience !== undefined) p.assessment.audience = patch.audience;
    if (patch.outcome !== undefined) p.assessment.outcome = patch.outcome;
    if (patch.includedScope !== undefined) p.assessment.includedScope = patch.includedScope;
    if (patch.excludedScope !== undefined) p.assessment.excludedScope = patch.excludedScope;
    if (patch.swot) p.assessment.swot = patch.swot;
    if (patch.meta) {
      Object.entries(patch.meta).forEach(([k, st]) => setMeta(p, k, st));
    }
    // Mark assessment ready so Proposal Builder is immediately accessible for editing
    if (p.assessment.background && p.assessment.objective && p.assessment.problem) {
      p.assessment.completed = true;
      if (p.status === 'assessment') p.status = 'drafting';
    }
    p.history.unshift({
      id: uid(),
      ts: new Date().toISOString(),
      text: {
        en: 'Assessment draft updated by Workflow AI Agent',
        id: 'Draft Assessment diperbarui oleh Workflow AI Agent',
      },
    });
  });
  return { ok: true };
}

export function updateProposalStrategyAndPlan(
  stateProjects: Project[],
  update: StoreUpdater,
  projectId: string,
  patch: {
    approach?: string;
    rationale?: string;
    activities?: PlanActivity[];
    startDate?: string;
    endDate?: string;
    milestones?: Milestone[];
    scheduleMode?: ScheduleMode;
    scheduleStatus?: ScheduleStatus;
    targetDeadline?: string;
    totalWorkingDays?: number;
    totalCalendarDays?: number;
    scheduleAssumptions?: string[];
    deadlineFeasible?: boolean;
    scheduleWarnings?: string[];
    meta?: Record<string, AiInfoStatus>;
  },
): ToolResult {
  const target = stateProjects.find((x) => x.id === projectId);
  const blocked = guardDraftWrite(target);
  if (blocked) return blocked;

  update((d) => {
    const p = d.projects.find((x) => x.id === projectId);
    if (!p || isApproved(p)) return;
    if (patch.approach !== undefined) p.proposal.approach = patch.approach;
    if (patch.rationale !== undefined) p.proposal.rationale = patch.rationale;
    if (patch.activities && patch.activities.length) p.proposal.activities = patch.activities;
    if (patch.startDate !== undefined) p.proposal.startDate = patch.startDate;
    if (patch.endDate !== undefined) p.proposal.endDate = patch.endDate;
    if (patch.milestones && patch.milestones.length) p.proposal.milestones = patch.milestones;
    if (patch.scheduleMode !== undefined) p.proposal.scheduleMode = patch.scheduleMode;
    if (patch.scheduleStatus !== undefined) p.proposal.scheduleStatus = patch.scheduleStatus;
    if (patch.targetDeadline !== undefined) p.proposal.targetDeadline = patch.targetDeadline;
    if (patch.totalWorkingDays !== undefined) p.proposal.totalWorkingDays = patch.totalWorkingDays;
    if (patch.totalCalendarDays !== undefined) p.proposal.totalCalendarDays = patch.totalCalendarDays;
    if (patch.scheduleAssumptions !== undefined) p.proposal.scheduleAssumptions = patch.scheduleAssumptions;
    if (patch.deadlineFeasible !== undefined) p.proposal.deadlineFeasible = patch.deadlineFeasible;
    if (patch.scheduleWarnings !== undefined) p.proposal.scheduleWarnings = patch.scheduleWarnings;
    if (patch.meta) {
      Object.entries(patch.meta).forEach(([k, st]) => setMeta(p, k, st));
    }
    p.history.unshift({
      id: uid(),
      ts: new Date().toISOString(),
      text: {
        en: 'Strategy, Action Plan & Timeline draft updated by Workflow AI Agent',
        id: 'Draft Strategi, Action Plan & Timeline diperbarui oleh Workflow AI Agent',
      },
    });
  });
  return { ok: true };
}

export function updateBudgetAndKpisDraft(
  stateProjects: Project[],
  update: StoreUpdater,
  projectId: string,
  patch: {
    budget?: BudgetItem[];
    kpis?: Kpi[];
    meta?: Record<string, AiInfoStatus>;
  },
): ToolResult {
  const target = stateProjects.find((x) => x.id === projectId);
  const blocked = guardDraftWrite(target);
  if (blocked) return blocked;

  update((d) => {
    const p = d.projects.find((x) => x.id === projectId);
    if (!p || isApproved(p)) return;
    if (patch.budget && patch.budget.length) p.proposal.budget = patch.budget;
    if (patch.kpis && patch.kpis.length) p.assessment.kpis = patch.kpis;
    if (patch.meta) {
      Object.entries(patch.meta).forEach(([k, st]) => setMeta(p, k, st));
    }
    p.history.unshift({
      id: uid(),
      ts: new Date().toISOString(),
      text: {
        en: 'Budget allocation & KPI draft updated by Workflow AI Agent',
        id: 'Draft alokasi anggaran & KPI diperbarui oleh Workflow AI Agent',
      },
    });
  });
  return { ok: true };
}

/**
 * Batch atomic draft creation & save: writes Core + Assessment + SWOT + Proposal + Action Plan + Timeline + Budget + KPI
 * in ONE single Immer/IndexedDB transaction (faster, atomic, zero intermediate re-renders).
 */
export function saveFullProjectDraftBatch(
  update: StoreUpdater,
  input: {
    companyId?: string;
    name: string;
    department: string;
    owner: string;
    description: string;
    priority: Priority;
    origin?: Origin;
    opportunity?: string;
    assessment: {
      background: string;
      problem: string;
      objective: string;
      audience: string;
      outcome: string;
      includedScope: string;
      excludedScope: string;
      swot?: SwotAnalysis;
      kpis: Kpi[];
    };
    proposal: {
      approach: string;
      rationale: string;
      startDate: string;
      endDate: string;
      activities: PlanActivity[];
      milestones: Milestone[];
      budget: BudgetItem[];
      scheduleMode?: ScheduleMode;
      scheduleStatus?: ScheduleStatus;
      targetDeadline?: string;
      totalWorkingDays?: number;
      totalCalendarDays?: number;
      scheduleAssumptions?: string[];
      deadlineFeasible?: boolean;
      scheduleWarnings?: string[];
      facts?: ProjectFacts;
    };
    meta?: Record<string, AiInfoStatus>;
  },
): ToolResult<{ projectId: string; name: string }> {
  const proj = newProject({
    companyId: input.companyId || undefined,
    origin: input.origin || 'self',
    name: input.name.trim() || 'Untitled AI Draft Project',
    department: input.department.trim() || 'Creative',
    owner: input.owner.trim() || 'TBD',
    description: input.description.trim(),
    priority: input.priority || 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: input.opportunity?.trim() || input.description.trim(),
  });

  proj.assessment.background = input.assessment.background;
  proj.assessment.problem = input.assessment.problem;
  proj.assessment.objective = input.assessment.objective;
  proj.assessment.audience = input.assessment.audience;
  proj.assessment.outcome = input.assessment.outcome;
  proj.assessment.includedScope = input.assessment.includedScope;
  proj.assessment.excludedScope = input.assessment.excludedScope;
  if (input.assessment.swot) proj.assessment.swot = input.assessment.swot;
  if (input.assessment.kpis.length) proj.assessment.kpis = input.assessment.kpis;
  if (proj.assessment.background && proj.assessment.objective && proj.assessment.problem) {
    proj.assessment.completed = true;
    proj.status = 'drafting';
  }

  proj.proposal.approach = input.proposal.approach;
  proj.proposal.rationale = input.proposal.rationale;
  proj.proposal.startDate = input.proposal.startDate;
  proj.proposal.endDate = input.proposal.endDate;
  if (input.proposal.activities.length) proj.proposal.activities = input.proposal.activities;
  if (input.proposal.milestones.length) proj.proposal.milestones = input.proposal.milestones;
  if (input.proposal.budget.length) proj.proposal.budget = input.proposal.budget;
  if (input.proposal.scheduleMode) proj.proposal.scheduleMode = input.proposal.scheduleMode;
  if (input.proposal.scheduleStatus) proj.proposal.scheduleStatus = input.proposal.scheduleStatus;
  if (input.proposal.targetDeadline) proj.proposal.targetDeadline = input.proposal.targetDeadline;
  if (input.proposal.totalWorkingDays !== undefined) proj.proposal.totalWorkingDays = input.proposal.totalWorkingDays;
  if (input.proposal.totalCalendarDays !== undefined) proj.proposal.totalCalendarDays = input.proposal.totalCalendarDays;
  if (input.proposal.scheduleAssumptions) proj.proposal.scheduleAssumptions = input.proposal.scheduleAssumptions;
  if (input.proposal.deadlineFeasible !== undefined) proj.proposal.deadlineFeasible = input.proposal.deadlineFeasible;
  if (input.proposal.scheduleWarnings) proj.proposal.scheduleWarnings = input.proposal.scheduleWarnings;
  if (input.proposal.facts) proj.proposal.facts = input.proposal.facts;

  if (input.meta) {
    Object.entries(input.meta).forEach(([k, st]) => setMeta(proj, k, st));
  }
  setMeta(proj, 'core', 'derived', 'Created by Workflow AI Agent (Batch)');
  proj.history.unshift({
    id: uid(),
    ts: new Date().toISOString(),
    text: {
      en: `Full project draft "${proj.name}" created by Workflow AI Agent`,
      id: `Draft proyek lengkap "${proj.name}" dibuat oleh Workflow AI Agent`,
    },
  });

  update((d) => {
    d.projects.push(proj);
  });
  return { ok: true, data: { projectId: proj.id, name: proj.name } };
}
