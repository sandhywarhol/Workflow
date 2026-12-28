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
