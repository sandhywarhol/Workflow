/**
 * Phase F1 — Adaptive Workflow Configuration Foundation
 *
 * Pure, deterministic workflow profile & requirement policy resolver.
 *
 * Architectural Guarantees (Finalized ADR):
 * - Separates Requirement (required | optional | not_applicable) from InformationStatus
 *   (empty | pending | completed) and AgentProposalLifecycle.
 * - New projects default to profile: 'flexible' (Project Name required; all 15 components optional).
 * - Legacy projects without `workflowConfig` resolve virtually to 'standard_full' in memory
 *   with ZERO automatic IndexedDB writes and ZERO data mutations.
 * - All profile and component requirement changes are reversible and never delete existing data.
 * - Deterministic data-integrity validation for populated values is never weakened.
 */
import type {
  InformationStatus,
  Project,
  ProjectWorkflowConfig,
  WorkflowComponentKey,
  WorkflowComponentPolicy,
  WorkflowConfigAuditEvent,
  WorkflowProfileId,
  WorkflowRequirement,
} from '../types';

export const ALL_WORKFLOW_COMPONENTS: readonly WorkflowComponentKey[] = [
  'objectives',
  'scope',
  'deliverables',
  'budget',
  'kpi',
  'timeline',
  'pic',
  'resources',
  'storyboard',
  'approval',
  'monitoring',
  'reporting',
  'documentation',
  'evaluation',
  'closure',
] as const;

export interface WorkflowProfileDefinition {
  id: WorkflowProfileId;
  label: { en: string; id: string };
  description: { en: string; id: string };
  defaults: Record<WorkflowComponentKey, WorkflowRequirement>;
}

function makeUniformRequirements(req: WorkflowRequirement): Record<WorkflowComponentKey, WorkflowRequirement> {
  const out = {} as Record<WorkflowComponentKey, WorkflowRequirement>;
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    out[key] = req;
  }
  return out;
}

export const WORKFLOW_PROFILE_PRESETS: Record<WorkflowProfileId, WorkflowProfileDefinition> = {
  flexible: {
    id: 'flexible',
    label: { en: 'Flexible (Default)', id: 'Fleksibel (Default)' },
    description: {
      en: 'Only Project Name is required. All 15 components start as optional and can be marked Required, Optional, or Not Applicable at any time.',
      id: 'Hanya Nama Proyek yang wajib. Seluruh 15 komponen bersifat opsional dan dapat diatur menjadi Wajib, Opsional, atau Tidak Berlaku kapan saja.',
    },
    defaults: makeUniformRequirements('optional'),
  },
  standard_full: {
    id: 'standard_full',
    label: { en: 'Standard Full Workflow', id: 'Workflow Standar Lengkap' },
    description: {
      en: 'Full structured lifecycle with objectives, scope, deliverables, timeline, budget, KPI, approval, monitoring, and closure.',
      id: 'Siklus hidup terstruktur lengkap meliputi tujuan, ruang lingkup, deliverable, jadwal, anggaran, KPI, persetujuan, monitoring, dan penutupan.',
    },
    defaults: {
      objectives: 'required',
      scope: 'required',
      deliverables: 'required',
      budget: 'required',
      kpi: 'required',
      timeline: 'required',
      pic: 'required',
      resources: 'optional',
      storyboard: 'optional',
      approval: 'required',
      monitoring: 'required',
      reporting: 'optional',
      documentation: 'optional',
      evaluation: 'required',
      closure: 'required',
    },
  },
  lightweight_execution: {
    id: 'lightweight_execution',
    label: { en: 'Lightweight Execution', id: 'Eksekusi Ringkas' },
    description: {
      en: 'Fast operational or creative tasks focused on deliverables and timeline without mandatory budget, KPI, or formal approval.',
      id: 'Tugas operasional atau kreatif cepat yang berfokus pada deliverable dan jadwal tanpa anggaran, KPI, atau persetujuan formal wajib.',
    },
    defaults: {
      objectives: 'optional',
      scope: 'optional',
      deliverables: 'optional',
      budget: 'not_applicable',
      kpi: 'not_applicable',
      timeline: 'optional',
      pic: 'optional',
      resources: 'not_applicable',
      storyboard: 'not_applicable',
      approval: 'not_applicable',
      monitoring: 'optional',
      reporting: 'not_applicable',
      documentation: 'optional',
      evaluation: 'not_applicable',
      closure: 'optional',
    },
  },
  strategy_only: {
    id: 'strategy_only',
    label: { en: 'Strategy & Proposal Only', id: 'Strategi & Proposal Saja' },
    description: {
      en: 'Briefing, research, or proposal-only work without execution monitoring, expenses, or formal project closure.',
      id: 'Pekerjaan riset, brief, atau penyusunan proposal tanpa monitoring eksekusi, pencatatan biaya, atau penutupan proyek.',
    },
    defaults: {
      objectives: 'optional',
      scope: 'optional',
      deliverables: 'optional',
      budget: 'optional',
      kpi: 'optional',
      timeline: 'optional',
      pic: 'optional',
      resources: 'optional',
      storyboard: 'optional',
      approval: 'optional',
      monitoring: 'not_applicable',
      reporting: 'not_applicable',
      documentation: 'optional',
      evaluation: 'not_applicable',
      closure: 'not_applicable',
    },
  },
  custom: {
    id: 'custom',
    label: { en: 'Custom Configuration', id: 'Konfigurasi Kustom' },
    description: {
      en: 'Tailored component-by-component workflow requirements.',
      id: 'Pengaturan kebutuhan komponen workflow yang disesuaikan per komponen.',
    },
    defaults: makeUniformRequirements('optional'),
  },
};

function makeAuditId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `wfc_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

/**
 * Builds a complete, deterministic `ProjectWorkflowConfig` for a given profile.
 * Defaults to `'flexible'` (all 15 components set to `'optional'`).
 */
export function createDefaultWorkflowConfig(
  profile: WorkflowProfileId = 'flexible',
  nowIso?: string,
): ProjectWorkflowConfig {
  const ts = nowIso || new Date().toISOString();
  const preset = WORKFLOW_PROFILE_PRESETS[profile] || WORKFLOW_PROFILE_PRESETS.flexible;
  const components: Partial<Record<WorkflowComponentKey, WorkflowComponentPolicy>> = {};

  for (const key of ALL_WORKFLOW_COMPONENTS) {
    components[key] = {
      component: key,
      requirement: preset.defaults[key],
      updatedAt: ts,
    };
  }

  return {
    configVersion: 1,
    profile: preset.id,
    components,
    auditLog: [],
    updatedAt: ts,
  };
}

export interface ResolvedProjectWorkflowConfig {
  /** True when the project has no persisted `workflowConfig` and was resolved virtually to `standard_full`. */
  isVirtualLegacy: boolean;
  profile: WorkflowProfileId;
  components: Record<WorkflowComponentKey, WorkflowComponentPolicy>;
  config: ProjectWorkflowConfig;
}

/**
 * Pure, side-effect-free resolver for any project's effective workflow configuration.
 *
 * - Legacy projects without `project.workflowConfig` resolve virtually to `'standard_full'`
 *   without mutating `project` and without triggering any IndexedDB write.
 * - Projects with `project.workflowConfig` normalize any missing component keys from their
 *   profile's defaults without mutating the source object.
 */
export function resolveProjectWorkflowConfig(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
): ResolvedProjectWorkflowConfig {
  const persisted = project.workflowConfig;
  if (!persisted) {
    const virtual = createDefaultWorkflowConfig('standard_full', project.createdAt || '1970-01-01T00:00:00.000Z');
    const components = {} as Record<WorkflowComponentKey, WorkflowComponentPolicy>;
    for (const key of ALL_WORKFLOW_COMPONENTS) {
      components[key] = { ...virtual.components[key]! };
    }
    return {
      isVirtualLegacy: true,
      profile: 'standard_full',
      components,
      config: virtual,
    };
  }

  const preset = WORKFLOW_PROFILE_PRESETS[persisted.profile] || WORKFLOW_PROFILE_PRESETS.flexible;
  const components = {} as Record<WorkflowComponentKey, WorkflowComponentPolicy>;
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const existing = persisted.components?.[key];
    components[key] = existing
      ? { ...existing, component: key }
      : {
          component: key,
          requirement: preset.defaults[key],
          updatedAt: persisted.updatedAt || project.createdAt || '1970-01-01T00:00:00.000Z',
        };
  }

  return {
    isVirtualLegacy: false,
    profile: persisted.profile,
    components,
    config: {
      ...persisted,
      configVersion: 1,
      components,
      auditLog: Array.isArray(persisted.auditLog) ? [...persisted.auditLog] : [],
    },
  };
}

export function getComponentPolicy(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
): WorkflowComponentPolicy {
  return resolveProjectWorkflowConfig(project).components[component];
}

export function getComponentRequirement(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
): WorkflowRequirement {
  return getComponentPolicy(project, component).requirement;
}

export function isComponentRequired(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
): boolean {
  return getComponentRequirement(project, component) === 'required';
}

export function isComponentApplicable(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
): boolean {
  return getComponentRequirement(project, component) !== 'not_applicable';
}

/**
 * Pure, reversible profile transition. Preserves any `governanceLocked` component policies
 * and appends an audit event. Never mutates or deletes project domain data.
 */
export function applyWorkflowProfileChange(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  nextProfile: WorkflowProfileId,
  actor: string,
  reason?: string,
  nowIso?: string,
): ProjectWorkflowConfig {
  const ts = nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const preset = WORKFLOW_PROFILE_PRESETS[nextProfile] || WORKFLOW_PROFILE_PRESETS.flexible;

  const nextComponents: Partial<Record<WorkflowComponentKey, WorkflowComponentPolicy>> = {};
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const prev = resolved.components[key];
    if (prev.governanceLocked) {
      nextComponents[key] = { ...prev };
    } else {
      nextComponents[key] = {
        ...prev,
        component: key,
        requirement: preset.defaults[key],
        updatedAt: ts,
        updatedBy: actor,
      };
    }
  }

  const event: WorkflowConfigAuditEvent = {
    id: makeAuditId(),
    ts,
    actor,
    changeType: 'profile_change',
    previousValue: resolved.profile,
    nextValue: preset.id,
    reason,
  };

  return {
    ...resolved.config,
    configVersion: 1,
    profile: preset.id,
    components: nextComponents,
    auditLog: [event, ...resolved.config.auditLog],
    updatedAt: ts,
  };
}

/**
 * Pure, reversible per-component requirement update.
 * Refuses to weaken a `governanceLocked` component and never deletes existing project data.
 */
export function applyComponentRequirementChange(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
  nextRequirement: WorkflowRequirement,
  opts: { actor: string; reason?: string; nowIso?: string },
): { ok: true; config: ProjectWorkflowConfig } | { ok: false; error: string } {
  const ts = opts.nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const prev = resolved.components[component];

  if (prev.governanceLocked && nextRequirement !== 'required') {
    return {
      ok: false,
      error: prev.governanceLockReason || `Component "${component}" is locked by governance policy.`,
    };
  }

  const nextPolicy: WorkflowComponentPolicy = {
    ...prev,
    component,
    requirement: nextRequirement,
    notApplicableReason: nextRequirement === 'not_applicable' ? opts.reason || prev.notApplicableReason : undefined,
    updatedAt: ts,
    updatedBy: opts.actor,
  };

  const nextComponents: Partial<Record<WorkflowComponentKey, WorkflowComponentPolicy>> = {
    ...resolved.components,
    [component]: nextPolicy,
  };

  const event: WorkflowConfigAuditEvent = {
    id: makeAuditId(),
    ts,
    actor: opts.actor,
    changeType: 'component_requirement_change',
    component,
    previousValue: prev.requirement,
    nextValue: nextRequirement,
    reason: opts.reason,
  };

  return {
    ok: true,
    config: {
      ...resolved.config,
      configVersion: 1,
      profile: 'custom',
      components: nextComponents,
      auditLog: [event, ...resolved.config.auditLog],
      updatedAt: ts,
    },
  };
}

/**
 * Deterministic data-integrity validator for values that users actually entered.
 * Flexible configuration NEVER weakens validation of populated records (Hardening #4).
 */
export function validatePopulatedProjectDataIntegrity(project: Project): string[] {
  const errors: string[] = [];

  if (!project.name || !project.name.trim()) {
    errors.push('Project Name is required.');
  }

  // Budget integrity when budget items exist
  (project.proposal?.budget || []).forEach((b, i) => {
    if (!b.category || !b.category.trim()) {
      errors.push(`Budget item #${i + 1} requires a category.`);
    }
    if (b.amount == null || !Number.isFinite(b.amount) || b.amount < 0) {
      errors.push(`Budget item #${i + 1} requires a finite non-negative amount.`);
    }
  });

  // Timeline integrity when start and end dates are both entered
  const start = project.proposal?.startDate;
  const end = project.proposal?.endDate;
  if (start && end && end < start) {
    errors.push('Timeline end date cannot precede start date.');
  }

  // Activity integrity when activities exist
  (project.proposal?.activities || []).forEach((a, i) => {
    if (!a.name || !a.name.trim()) {
      errors.push(`Activity #${i + 1} requires a non-empty name.`);
    }
    if (a.startDate && a.dueDate && a.dueDate < a.startDate) {
      errors.push(`Activity #${i + 1} due date cannot precede start date.`);
    }
  });

  // KPI integrity when KPIs exist
  (project.assessment?.kpis || []).forEach((k, i) => {
    if (!k.name || !k.name.trim()) {
      errors.push(`KPI #${i + 1} requires a non-empty name.`);
    }
  });

  // Expense integrity when expenses exist
  (project.expenses || []).forEach((ex, i) => {
    if (!ex.name || !ex.name.trim()) {
      errors.push(`Expense #${i + 1} requires a name.`);
    }
    if (!Number.isFinite(ex.amount) || ex.amount <= 0) {
      errors.push(`Expense #${i + 1} amount must be greater than 0.`);
    }
    if (!ex.date) {
      errors.push(`Expense #${i + 1} requires a date.`);
    }
  });

  return errors;
}

/* ==================== PHASE F2 — APPLICATION-WIDE WORKFLOW INTEGRATION ==================== */

/**
 * Pure helper to mark a component as `pending` with an explicit reason (never mutates project data).
 */
export function applyComponentPendingState(
  project: Pick<Project, 'workflowConfig' | 'createdAt'>,
  component: WorkflowComponentKey,
  pendingReason: string | undefined,
  opts: { actor: string; nowIso?: string },
): ProjectWorkflowConfig {
  const ts = opts.nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const prev = resolved.components[component];
  const trimmed = (pendingReason || '').trim();

  const nextPolicy: WorkflowComponentPolicy = {
    ...prev,
    component,
    pendingReason: trimmed || undefined,
    updatedAt: ts,
    updatedBy: opts.actor,
  };

  const event: WorkflowConfigAuditEvent = {
    id: makeAuditId(),
    ts,
    actor: opts.actor,
    changeType: 'pending_marked',
    component,
    previousValue: prev.pendingReason || '',
    nextValue: trimmed,
    reason: trimmed || 'Pending cleared',
  };

  return {
    ...resolved.config,
    configVersion: 1,
    components: { ...resolved.components, [component]: nextPolicy },
    auditLog: [event, ...resolved.config.auditLog],
    updatedAt: ts,
  };
}

/**
 * Deterministically computes the authoritative `InformationStatus` ('empty' | 'pending' | 'completed')
 * for any of the 15 workflow components.
 *
 * STRICT SEMANTICS:
 * - 'completed' means valid authoritative data is populated; it NEVER implies approval or verification.
 * - 'pending' is strictly distinct from 'empty' and 'completed'.
 * - Never mutates `project` or triggers IndexedDB writes.
 */
export function getComponentInfoStatus(project: Project, component: WorkflowComponentKey): InformationStatus {
  const policy = getComponentPolicy(project, component);
  const a = project.assessment;
  const pr = project.proposal;

  let hasData = false;
  switch (component) {
    case 'objectives':
      hasData = Boolean(
        a?.objective?.trim() || a?.background?.trim() || a?.problem?.trim() || a?.outcome?.trim(),
      );
      break;
    case 'scope':
      hasData = Boolean(a?.includedScope?.trim() || a?.excludedScope?.trim() || pr?.approach?.trim());
      break;
    case 'deliverables':
      hasData = Boolean(
        (pr?.deliverables && pr.deliverables.length > 0) ||
          (pr?.activities && pr.activities.some((x) => Boolean(x.deliverable?.trim()))),
      );
      break;
    case 'budget':
      hasData = Boolean((pr?.budget && pr.budget.length > 0) || project.approvedBudget != null);
      break;
    case 'kpi':
      hasData = Boolean(
        (a?.kpis && a.kpis.some((k) => Boolean(k.name?.trim()))) ||
          (project.kpiTargets && project.kpiTargets.length > 0),
      );
      break;
    case 'timeline':
      hasData = Boolean(
        (pr?.startDate && pr?.endDate) ||
          (project.startDate && project.endDate) ||
          (pr?.milestones && pr.milestones.length > 0),
      );
      break;
    case 'pic':
      hasData = Boolean(
        project.owner?.trim() ||
          (pr?.activities && pr.activities.some((x) => Boolean(x.pic?.trim() && !/^tbd$/i.test(x.pic.trim())))),
      );
      break;
    case 'resources':
      hasData = Boolean(
        (pr?.creativeStrategy?.productionRequirements?.equipment?.length ?? 0) > 0 ||
          (pr?.creativeStrategy?.productionRequirements?.talents?.length ?? 0) > 0 ||
          (pr?.creativeStrategy?.productionRequirements?.locations?.length ?? 0) > 0 ||
          pr?.creativeStrategy?.productionRequirements?.crewSummary?.trim() ||
          pr?.creativeStrategy?.productionRequirements?.specialNotes?.trim() ||
          (pr?.activities && pr.activities.length > 0),
      );
      break;
    case 'storyboard':
      hasData = Boolean(pr?.deliverables?.some((d) => Boolean(d.format?.trim())));
      break;
    case 'approval':
      hasData = Boolean(project.approvedVersionId || (project.approvals && project.approvals.some((ap) => ap.decision === 'Approved')));
      break;
    case 'monitoring':
      hasData = Boolean(
        (project.activities && project.activities.some((x) => x.progress > 0 || x.status !== 'not_started')) ||
          (project.expenses && project.expenses.length > 0),
      );
      break;
    case 'reporting':
      hasData = Boolean(
        (project.progressReports && project.progressReports.length > 0) ||
          Boolean(project.finalReport?.summary?.trim()) ||
          Boolean(project.finalReport?.generatedAt),
      );
      break;
    case 'documentation':
      hasData = Boolean(
        (project.finalReport?.photos && project.finalReport.photos.length > 0) ||
          Boolean(project.referenceBrief?.trim()),
      );
      break;
    case 'evaluation':
      hasData = Boolean(
        (project.evaluation?.rating ?? 0) > 0 || Boolean(project.evaluation?.achievement?.trim()),
      );
      break;
    case 'closure':
      hasData = Boolean(project.closure?.status === 'completed' || project.closure?.status === 'cancelled');
      break;
  }

  if (hasData) return 'completed';
  if (policy.pendingReason && policy.pendingReason.trim()) return 'pending';
  return 'empty';
}

export interface ProjectWorkflowReadiness {
  profile: WorkflowProfileId;
  isVirtualLegacy: boolean;
  requiredComponents: WorkflowComponentKey[];
  requiredCompleted: WorkflowComponentKey[];
  requiredMissing: WorkflowComponentKey[];
  optionalComponents: WorkflowComponentKey[];
  optionalPopulated: WorkflowComponentKey[];
  pendingComponents: Array<{ component: WorkflowComponentKey; reason: string }>;
  notApplicableComponents: WorkflowComponentKey[];
  /** Percentage of REQUIRED components populated (0..100). Optional empty & N/A never reduce readiness. */
  readinessPercent: number;
  /** True when all configured required components are populated (does NOT mean approved or verified). */
  allRequiredCompleted: boolean;
}

/**
 * Single cross-module readiness calculation shared across Dashboard, Assessment,
 * Proposal Builder, Preflight, Monitoring, and Reports.
 */
export function computeProjectWorkflowReadiness(project: Project): ProjectWorkflowReadiness {
  const resolved = resolveProjectWorkflowConfig(project);
  const requiredComponents: WorkflowComponentKey[] = [];
  const requiredCompleted: WorkflowComponentKey[] = [];
  const requiredMissing: WorkflowComponentKey[] = [];
  const optionalComponents: WorkflowComponentKey[] = [];
  const optionalPopulated: WorkflowComponentKey[] = [];
  const pendingComponents: Array<{ component: WorkflowComponentKey; reason: string }> = [];
  const notApplicableComponents: WorkflowComponentKey[] = [];

  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const policy = resolved.components[key];
    if (policy.requirement === 'not_applicable') {
      notApplicableComponents.push(key);
      continue;
    }

    const infoStatus = getComponentInfoStatus(project, key);
    if (infoStatus === 'pending' && policy.pendingReason) {
      pendingComponents.push({ component: key, reason: policy.pendingReason });
    }

    if (policy.requirement === 'required') {
      requiredComponents.push(key);
      if (infoStatus === 'completed') {
        requiredCompleted.push(key);
      } else {
        requiredMissing.push(key);
      }
    } else {
      optionalComponents.push(key);
      if (infoStatus === 'completed') {
        optionalPopulated.push(key);
      }
    }
  }

  const hasName = Boolean(project.name && project.name.trim());
  const readinessPercent =
    requiredComponents.length === 0
      ? hasName
        ? 100
        : 0
      : Math.round((requiredCompleted.length / requiredComponents.length) * 100);

  return {
    profile: resolved.profile,
    isVirtualLegacy: resolved.isVirtualLegacy,
    requiredComponents,
    requiredCompleted,
    requiredMissing,
    optionalComponents,
    optionalPopulated,
    pendingComponents,
    notApplicableComponents,
    readinessPercent,
    allRequiredCompleted: hasName && requiredMissing.length === 0,
  };
}

type TranslateFn = (en: string, id: string) => string;

/**
 * Adaptive Assessment validation:
 * - Enforces Objectives, Scope, and KPI ONLY when configured as `required`.
 * - Optional and Not Applicable components never block progression when empty.
 * - Always validates entered KPI rows so invalid data is never accepted.
 */
export function validateAssessmentForWorkflow(project: Project, tr: TranslateFn): string[] {
  const e: string[] = [];
  const a = project.assessment;

  if (isComponentRequired(project, 'objectives')) {
    const reqObj: [string, string][] = [
      [a.background, tr('Business Background', 'Latar Belakang Bisnis')],
      [a.problem, tr('Problem / Opportunity', 'Masalah / Peluang')],
      [a.objective, tr('Project Objective', 'Tujuan Proyek')],
      [a.audience, tr('Target Audience', 'Target Audiens')],
      [a.outcome, tr('Expected Outcome', 'Hasil yang Diharapkan')],
    ];
    reqObj.forEach(([v, l]) => !v.trim() && e.push(`${l} ${tr('is required', 'wajib diisi')}`));
  }

  if (isComponentRequired(project, 'scope')) {
    if (!a.includedScope.trim()) {
      e.push(`${tr('Included Scope', 'Included Scope')} ${tr('is required', 'wajib diisi')}`);
    }
  }

  if (isComponentRequired(project, 'kpi') && !a.kpis.length) {
    e.push(tr('Add at least one KPI', 'Tambahkan minimal satu KPI'));
  }

  // Always validate populated KPI rows (Hardening #4)
  if (isComponentApplicable(project, 'kpi')) {
    a.kpis.forEach((k, i) => {
      if (!k.name.trim() || (isComponentRequired(project, 'kpi') && k.target == null)) {
        e.push(
          tr(
            `KPI #${i + 1} needs a name and target value`,
            `KPI #${i + 1} perlu nama dan nilai target`,
          ),
        );
      }
    });
  }

  return e;
}

/**
 * Adaptive Proposal Builder step validation (Steps 1–5):
 * - Enforces step completeness ONLY when the corresponding component is `required`.
 * - Allows empty optional or Not Applicable components without fabricating dummy rows.
 * - Always enforces deterministic data integrity for any values the user actually enters.
 */
export function validateProposalStepForWorkflow(project: Project, step: number, tr: TranslateFn): string[] {
  const e: string[] = [];
  const pr = project.proposal;

  if (step === 1) {
    if (isComponentRequired(project, 'objectives') || isComponentRequired(project, 'scope')) {
      if (!pr.approach.trim()) e.push(tr('Describe the strategic approach', 'Jelaskan pendekatan strategis'));
      if (!pr.rationale.trim()) e.push(tr('Explain why this approach was chosen', 'Jelaskan alasan pemilihan pendekatan'));
    }
  }

  if (step === 2) {
    const reqDeliv = isComponentRequired(project, 'deliverables');
    const reqPic = isComponentRequired(project, 'pic');
    if (reqDeliv && !pr.activities.length) {
      e.push(tr('Add at least one activity', 'Tambahkan minimal satu aktivitas'));
    }
    pr.activities.forEach((a, i) => {
      if (!a.name.trim()) {
        e.push(tr(`Activity #${i + 1} needs a name`, `Aktivitas #${i + 1} perlu nama`));
      } else if ((reqDeliv && !a.deliverable.trim()) || (reqPic && !a.pic.trim())) {
        e.push(
          tr(
            `Activity #${i + 1} needs a name, deliverable, and PIC`,
            `Aktivitas #${i + 1} perlu nama, deliverable, dan PIC`,
          ),
        );
      }
    });
  }

  if (step === 3) {
    const reqTimeline = isComponentRequired(project, 'timeline');
    const appTimeline = isComponentApplicable(project, 'timeline');
    if (reqTimeline && (!pr.startDate || !pr.endDate)) {
      e.push(tr('Project start and end dates are required', 'Tanggal mulai dan selesai proyek wajib diisi'));
    }
    // Always preserve date ordering integrity when both dates are entered
    if (pr.startDate && pr.endDate && pr.endDate < pr.startDate) {
      e.push(tr('End date must be after start date', 'Tanggal selesai harus setelah tanggal mulai'));
    }
    if (appTimeline) {
      pr.activities.forEach((a, i) => {
        if (reqTimeline && (!a.startDate || !a.dueDate)) {
          e.push(tr(`Activity #${i + 1} needs start and due dates`, `Aktivitas #${i + 1} perlu tanggal mulai dan tenggat`));
        } else if (a.startDate && a.dueDate && a.dueDate < a.startDate) {
          e.push(tr(`Activity #${i + 1}: due date is before start date`, `Aktivitas #${i + 1}: tenggat sebelum tanggal mulai`));
        } else if (pr.startDate && pr.endDate && a.startDate && a.dueDate && (a.startDate < pr.startDate || a.dueDate > pr.endDate)) {
          e.push(tr(`Activity #${i + 1} is outside the project period`, `Aktivitas #${i + 1} di luar periode proyek`));
        }
      });
      pr.milestones.forEach((m, i) => {
        if (!m.name.trim() || (reqTimeline && !m.date)) {
          e.push(tr(`Milestone #${i + 1} needs a name and date`, `Milestone #${i + 1} perlu nama dan tanggal`));
        }
      });
    }
  }

  if (step === 4) {
    const reqBudget = isComponentRequired(project, 'budget');
    const appBudget = isComponentApplicable(project, 'budget');
    if (reqBudget && !pr.budget.length) {
      e.push(tr('Add at least one budget item (the total may be Rp0)', 'Tambahkan minimal satu item anggaran (total boleh Rp0)'));
    }
    if (appBudget) {
      pr.budget.forEach((b, i) => {
        if (!b.category.trim() || b.amount == null || Number.isNaN(b.amount) || b.amount < 0) {
          e.push(tr(`Budget item #${i + 1} needs a category and a valid amount`, `Item anggaran #${i + 1} perlu kategori dan jumlah valid`));
        }
      });
    }
  }

  if (step === 5) {
    const reqKpi = isComponentRequired(project, 'kpi');
    const appKpi = isComponentApplicable(project, 'kpi');
    if (reqKpi && !project.assessment.kpis.length) {
      e.push(tr('Every KPI needs a name; at least one KPI is required', 'Setiap KPI perlu nama; minimal satu KPI'));
    }
    if (appKpi && project.assessment.kpis.some((k) => !k.name.trim())) {
      e.push(tr('Every KPI needs a name', 'Setiap KPI perlu nama'));
    }
  }

  return e;
}

/**
 * Unified phase access check shared by `Shell.tsx`, `Projects.tsx`, and navigation.
 *
 * - Legacy (`standard_full`) projects with `approval: required` preserve the exact existing
 *   approval gate (`!!project.approvedVersionId`).
 * - Projects where `approval` is `optional` or `not_applicable` are NOT automatically locked
 *   out of Monitoring/Reports merely because formal approval is absent, provided the target
 *   phase is applicable.
 * - Does NOT introduce `Start Execution Without Formal Approval` (reserved for Phase F4).
 */
export function canAccessProjectPhase(
  project: Project,
  phase: 'planning' | 'monitoring' | 'reports',
  opts?: { governanceLocked?: boolean },
): boolean {
  if (phase === 'planning') return true;
  if (Boolean(project.approvedVersionId)) return true;

  const isLocked =
    Boolean(opts?.governanceLocked) ||
    Boolean(project.workflowConfig?.components?.approval?.governanceLocked) ||
    project.workflowConfig?.assignerRequiresApproval === true;

  // Phase F4: Explicit self-authorization unlocks Monitoring/Reports when not governance-locked
  if (
    !isLocked &&
    project.workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval'
  ) {
    if (phase === 'monitoring') return isComponentApplicable(project, 'monitoring');
    return (
      isComponentApplicable(project, 'reporting') ||
      isComponentApplicable(project, 'evaluation') ||
      isComponentApplicable(project, 'closure')
    );
  }

  if (isLocked) return false;

  // If formal approval is required (including all legacy virtual standard_full projects), keep locked
  if (isComponentRequired(project, 'approval')) return false;

  if (phase === 'monitoring') {
    return isComponentApplicable(project, 'monitoring');
  }

  return (
    isComponentApplicable(project, 'reporting') ||
    isComponentApplicable(project, 'evaluation') ||
    isComponentApplicable(project, 'closure')
  );
}

/**
 * Adaptive Project Closure validation:
 * - Requires `evaluation.rating` ONLY when closing as `completed` AND `evaluation` is `required`.
 * - Optional or Not Applicable Evaluation does not create an artificial closure blocker.
 */
export function validateProjectClosureForWorkflow(
  project: Project,
  status: 'completed' | 'cancelled',
  tr: TranslateFn,
): string[] {
  const e: string[] = [];
  if (status === 'completed' && isComponentRequired(project, 'evaluation') && !project.evaluation.rating) {
    e.push(
      tr(
        'Give the Overall Project Rating in Project Evaluation first',
        'Isi Overall Project Rating di Project Evaluation terlebih dahulu',
      ),
    );
  }
  return e;
}

/**
 * Phase H1-01 — Adaptive Draft Proposal Preview Eligibility
 *
 * Uses the resolved workflow configuration (never hardcoded profile names):
 * - Always allows preview when `proposal.completed` or a saved version exists.
 * - Otherwise allows Draft Preview whenever all genuinely `required` planning components
 *   are either populated (`completed`) or explicitly marked `pending` (optional & N/A never block).
 * - Never treats Draft Preview as Final Approval.
 */
export function canPreviewProposalDraft(project: Project): {
  allowed: boolean;
  mode: 'finalized' | 'versioned' | 'draft_preview' | 'blocked';
  missingRequiredComponents: WorkflowComponentKey[];
} {
  if (!project.name?.trim()) {
    return { allowed: false, mode: 'blocked', missingRequiredComponents: [] };
  }
  const hasVersions = (project.versions?.length || 0) > 0;
  const isFinalized = project.proposal?.finalApproval?.status === 'final';
  if (isFinalized) {
    return { allowed: true, mode: 'finalized', missingRequiredComponents: [] };
  }
  if (project.proposal?.completed || hasVersions) {
    return { allowed: true, mode: hasVersions ? 'versioned' : 'draft_preview', missingRequiredComponents: [] };
  }

  const planningComponents: WorkflowComponentKey[] = [
    'objectives',
    'scope',
    'deliverables',
    'budget',
    'kpi',
    'timeline',
  ];
  const missingRequiredComponents: WorkflowComponentKey[] = [];
  for (const comp of planningComponents) {
    if (!isComponentRequired(project, comp)) continue;
    const status = getComponentInfoStatus(project, comp);
    if (status === 'empty') {
      missingRequiredComponents.push(comp);
    }
  }

  if (missingRequiredComponents.length > 0) {
    return { allowed: false, mode: 'blocked', missingRequiredComponents };
  }
  return { allowed: true, mode: 'draft_preview', missingRequiredComponents: [] };
}

/* ==================== PHASE F3A — WORKFLOW CONFIGURATION UI ENGINE ==================== */

export interface WorkflowComponentDisplayMeta {
  key: WorkflowComponentKey;
  label: { en: string; id: string };
  description: { en: string; id: string };
}

export const WORKFLOW_COMPONENT_METADATA: Record<WorkflowComponentKey, WorkflowComponentDisplayMeta> = {
  objectives: {
    key: 'objectives',
    label: { en: 'Objectives', id: 'Tujuan Proyek' },
    description: { en: 'Business background, problem, target audience, and expected outcomes.', id: 'Latar belakang bisnis, masalah, audiens target, dan hasil yang diharapkan.' },
  },
  scope: {
    key: 'scope',
    label: { en: 'Scope', id: 'Ruang Lingkup' },
    description: { en: 'Included/excluded scope boundaries and strategic approach.', id: 'Batasan ruang lingkup proyek dan pendekatan strategis.' },
  },
  deliverables: {
    key: 'deliverables',
    label: { en: 'Deliverables', id: 'Deliverables' },
    description: { en: 'Concrete outputs, formats, and quantities produced by the project.', id: 'Output nyata, format, dan kuantitas yang dihasilkan proyek.' },
  },
  budget: {
    key: 'budget',
    label: { en: 'Budget', id: 'Anggaran' },
    description: { en: 'Planned cost breakdown, budget ceiling, and financial tracking.', id: 'Rincian biaya rencana, pagu anggaran, dan pelacakan keuangan.' },
  },
  kpi: {
    key: 'kpi',
    label: { en: 'KPI', id: 'KPI' },
    description: { en: 'Measurable success indicators and target metrics.', id: 'Indikator keberhasilan terukur dan metrik target.' },
  },
  timeline: {
    key: 'timeline',
    label: { en: 'Timeline', id: 'Jadwal & Timeline' },
    description: { en: 'Start/end dates, activity schedule, and project milestones.', id: 'Tanggal mulai/selesai, jadwal aktivitas, dan milestone proyek.' },
  },
  pic: {
    key: 'pic',
    label: { en: 'PIC', id: 'PIC & Penanggung Jawab' },
    description: { en: 'Project owner and per-activity person-in-charge assignments.', id: 'Penanggung jawab proyek dan PIC untuk tiap aktivitas.' },
  },
  resources: {
    key: 'resources',
    label: { en: 'Resources', id: 'Sumber Daya' },
    description: { en: 'Production crew, equipment, talent, and operational resources.', id: 'Kru produksi, peralatan, talenta, dan sumber daya operasional.' },
  },
  storyboard: {
    key: 'storyboard',
    label: { en: 'Storyboard', id: 'Storyboard' },
    description: { en: 'Scene-by-scene visual storyboards linked to deliverables.', id: 'Storyboard visual per adegan yang terhubung ke deliverable.' },
  },
  approval: {
    key: 'approval',
    label: { en: 'Approval', id: 'Persetujuan Manajemen' },
    description: { en: 'Formal management review and approval before execution.', id: 'Tinjauan dan persetujuan manajemen formal sebelum eksekusi.' },
  },
  monitoring: {
    key: 'monitoring',
    label: { en: 'Monitoring', id: 'Monitoring Eksekusi' },
    description: { en: 'Ongoing progress updates, activity tracking, and expense logging.', id: 'Pembaruan progres, pelacakan aktivitas, dan pencatatan biaya.' },
  },
  reporting: {
    key: 'reporting',
    label: { en: 'Reporting', id: 'Pelaporan' },
    description: { en: 'Periodic progress reports and executive final reporting.', id: 'Laporan progres berkala dan laporan akhir eksekutif.' },
  },
  documentation: {
    key: 'documentation',
    label: { en: 'Documentation', id: 'Dokumentasi' },
    description: { en: 'Reference briefs, evidence attachments, and visual documentation.', id: 'Brief referensi, lampiran bukti, dan dokumentasi visual.' },
  },
  evaluation: {
    key: 'evaluation',
    label: { en: 'Evaluation', id: 'Evaluasi' },
    description: { en: 'Post-project reflection, lessons learned, and overall rating.', id: 'Refleksi pascaproyek, pembelajaran, dan penilaian keseluruhan.' },
  },
  closure: {
    key: 'closure',
    label: { en: 'Closure', id: 'Penutupan Proyek' },
    description: { en: 'Formal project completion or cancellation sign-off.', id: 'Penutupan resmi penyelesaian atau pembatalan proyek.' },
  },
};

export interface WorkflowComponentDraftEntry {
  component: WorkflowComponentKey;
  requirement: WorkflowRequirement;
  /** Separate from requirement: true only when user explicitly marks unavailable info as Pending */
  isPending: boolean;
  pendingReason: string;
  notApplicableReason: string;
  governanceLocked: boolean;
  governanceLockReason?: string;
}

export interface WorkflowSettingsDraft {
  profile: WorkflowProfileId;
  components: Record<WorkflowComponentKey, WorkflowComponentDraftEntry>;
  changeReason: string;
}

/**
 * Creates a pure in-memory editable draft from a project's effective workflow configuration.
 * NEVER mutates `project` and NEVER triggers IndexedDB writes on legacy projects.
 */
export function createWorkflowSettingsDraft(
  project: Project,
  externalApprovalLock?: { locked: boolean; reason?: string },
): WorkflowSettingsDraft {
  const resolved = resolveProjectWorkflowConfig(project);
  const components = {} as Record<WorkflowComponentKey, WorkflowComponentDraftEntry>;

  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const pol = resolved.components[key];
    const extLocked = key === 'approval' && Boolean(externalApprovalLock?.locked);
    const effectiveLocked = Boolean(pol.governanceLocked) || extLocked;
    components[key] = {
      component: key,
      requirement: effectiveLocked ? 'required' : pol.requirement,
      isPending: Boolean(pol.pendingReason && pol.pendingReason.trim()),
      pendingReason: pol.pendingReason || '',
      notApplicableReason: pol.notApplicableReason || '',
      governanceLocked: effectiveLocked,
      governanceLockReason: pol.governanceLockReason || (extLocked ? externalApprovalLock?.reason : undefined),
    };
  }

  return {
    profile: resolved.profile,
    components,
    changeReason: '',
  };
}

/**
 * Pure draft helper when user selects a workflow profile preset in the UI.
 * - Switching to `'custom'` preserves all current effective component requirements.
 * - Switching to any named preset applies its defaults to unlocked components while
 *   preserving `governanceLocked` components untouched.
 */
export function applyDraftProfileSelection(
  draft: WorkflowSettingsDraft,
  nextProfile: WorkflowProfileId,
): WorkflowSettingsDraft {
  if (nextProfile === 'custom') {
    return {
      ...draft,
      profile: 'custom',
      components: { ...draft.components },
    };
  }

  const preset = WORKFLOW_PROFILE_PRESETS[nextProfile] || WORKFLOW_PROFILE_PRESETS.flexible;
  const nextComponents = {} as Record<WorkflowComponentKey, WorkflowComponentDraftEntry>;
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const cur = draft.components[key];
    if (cur.governanceLocked) {
      nextComponents[key] = { ...cur };
    } else {
      const nextReq = preset.defaults[key];
      nextComponents[key] = {
        ...cur,
        requirement: nextReq,
        // Clear pending flag if component becomes N/A
        isPending: nextReq === 'not_applicable' ? false : cur.isPending,
      };
    }
  }

  return {
    ...draft,
    profile: preset.id,
    components: nextComponents,
  };
}

/**
 * Pure draft helper for updating a single component's requirement (`required` | `optional` | `not_applicable`).
 * Rejects weakening a `governanceLocked` component. Automatically switches profile to `'custom'`
 * when the resulting map diverges from the selected preset.
 */
export function applyDraftComponentRequirement(
  draft: WorkflowSettingsDraft,
  component: WorkflowComponentKey,
  nextRequirement: WorkflowRequirement,
): { ok: true; draft: WorkflowSettingsDraft } | { ok: false; error: string } {
  const cur = draft.components[component];
  if (cur.governanceLocked && nextRequirement !== 'required') {
    return {
      ok: false,
      error: cur.governanceLockReason || `Component "${component}" is locked by governance policy.`,
    };
  }

  const nextEntry: WorkflowComponentDraftEntry = {
    ...cur,
    requirement: nextRequirement,
    isPending: nextRequirement === 'not_applicable' ? false : cur.isPending,
  };

  return {
    ok: true,
    draft: {
      ...draft,
      profile: 'custom',
      components: {
        ...draft.components,
        [component]: nextEntry,
      },
    },
  };
}

/**
 * Validates and atomically compiles a `WorkflowSettingsDraft` into a persisted `ProjectWorkflowConfig`
 * with exact diff-based audit entries.
 *
 * - Enforces that every `isPending` component (whose authoritative data is not already `completed`)
 *   provides a non-empty `pendingReason` (F3A-08).
 * - Enforces `governanceLocked` immutability (F3A-10).
 * - Preserves all existing project domain data untouched (F3A-03).
 * - Produces zero audit events if nothing actually changed.
 */
export function commitWorkflowSettingsDraft(
  project: Project,
  draft: WorkflowSettingsDraft,
  opts: {
    actor: string;
    nowIso?: string;
    externalApprovalLocked?: boolean;
    externalApprovalLockReason?: string;
  },
): { ok: true; config: ProjectWorkflowConfig; changedCount: number } | { ok: false; errors: string[] } {
  const ts = opts.nowIso || new Date().toISOString();
  const actor = (opts.actor || 'User').trim() || 'User';
  const resolved = resolveProjectWorkflowConfig(project);
  const errors: string[] = [];

  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const prev = resolved.components[key];
    const next = draft.components[key];
    const effectiveLocked =
      Boolean(prev.governanceLocked) || (key === 'approval' && Boolean(opts.externalApprovalLocked));
    if (effectiveLocked && next.requirement !== 'required') {
      errors.push(
        prev.governanceLockReason ||
          (key === 'approval' ? opts.externalApprovalLockReason : undefined) ||
          `Component "${WORKFLOW_COMPONENT_METADATA[key].label.en}" is locked by governance policy and cannot be changed.`,
      );
    }
    const infoStatus = getComponentInfoStatus(project, key);
    if (next.requirement !== 'not_applicable' && next.isPending && infoStatus !== 'completed' && !next.pendingReason.trim()) {
      errors.push(
        `Component "${WORKFLOW_COMPONENT_METADATA[key].label.en}" is marked Pending and requires a reason.`,
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const newAuditEvents: WorkflowConfigAuditEvent[] = [];
  const nextComponents: Partial<Record<WorkflowComponentKey, WorkflowComponentPolicy>> = {};
  const globalReason = draft.changeReason.trim() || undefined;

  if (draft.profile !== resolved.profile) {
    newAuditEvents.push({
      id: makeAuditId(),
      ts,
      actor,
      changeType: 'profile_change',
      previousValue: resolved.profile,
      nextValue: draft.profile,
      reason: globalReason,
    });
  }

  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const prev = resolved.components[key];
    const next = draft.components[key];
    const nextPendingReason =
      next.requirement !== 'not_applicable' && next.isPending ? next.pendingReason.trim() : undefined;
    const prevPendingReason = prev.pendingReason?.trim() || undefined;
    const nextNaReason =
      next.requirement === 'not_applicable' ? next.notApplicableReason.trim() || undefined : undefined;

    if (prev.requirement !== next.requirement) {
      newAuditEvents.push({
        id: makeAuditId(),
        ts,
        actor,
        changeType: 'component_requirement_change',
        component: key,
        previousValue: prev.requirement,
        nextValue: next.requirement,
        reason: nextNaReason || globalReason,
      });
    }

    if (prevPendingReason !== nextPendingReason) {
      newAuditEvents.push({
        id: makeAuditId(),
        ts,
        actor,
        changeType: 'pending_marked',
        component: key,
        previousValue: prevPendingReason || '',
        nextValue: nextPendingReason || '',
        reason: nextPendingReason || 'Pending cleared',
      });
    }

    const changedThisComp =
      prev.requirement !== next.requirement ||
      prevPendingReason !== nextPendingReason ||
      (prev.notApplicableReason?.trim() || undefined) !== nextNaReason;

    nextComponents[key] = {
      ...prev,
      component: key,
      requirement: next.requirement,
      pendingReason: nextPendingReason,
      notApplicableReason: nextNaReason,
      updatedAt: changedThisComp ? ts : prev.updatedAt,
      updatedBy: changedThisComp ? actor : prev.updatedBy,
    };
  }

  const config: ProjectWorkflowConfig = {
    ...resolved.config,
    configVersion: 1,
    profile: draft.profile,
    components: nextComponents,
    auditLog: [...newAuditEvents, ...resolved.config.auditLog],
    updatedAt: newAuditEvents.length > 0 ? ts : resolved.config.updatedAt,
  };

  return {
    ok: true,
    config,
    changedCount: newAuditEvents.length,
  };
}


