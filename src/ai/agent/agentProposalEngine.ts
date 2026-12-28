/**
 * Phase F3B — Agent Proposed Engine (Workflow Core Authority)
 *
 * Enforces strict separation between non-authoritative `Agent Proposed` drafts and
 * authoritative Project records.
 *
 * Guarantees:
 * - Canonical label is strictly `'Agent Proposed'`.
 * - Unaccepted proposals live exclusively in `project.agentProposals[]` and NEVER mutate
 *   authoritative budget, KPI, timeline, PIC, resources, approvals, expenses, or closure.
 * - Strict `AllowedProposalTargetKey` allowlist + explicit protected-field blocklist.
 * - Atomic deep-clone validation before applying `Use` or `Edit & Apply`.
 * - Preserves original `proposedValue`, records `appliedValue`, `origin: 'agent_proposed'`,
 *   actor, timestamp, and `project.history` audit entry.
 * - Respects F3A `workflowConfig`: blocks proposals for `not_applicable` components and never
 *   mutates requirement policy or clears `Pending` merely by staging a draft.
 */
import type {
  AgentProposalProvenanceRecord,
  AgentProposalRecord,
  AllowedProposalTargetKey,
  BudgetItem,
  ContentPillarItem,
  Kpi,
  Milestone,
  PlanActivity,
  Project,
  StructuredDeliverable,
  WorkflowComponentKey,
} from '../../types';
import { isComponentApplicable } from '../../workflow/adaptiveConfig';

export const CANONICAL_AGENT_PROPOSED_LABEL = 'Agent Proposed' as const;

export const ALLOWED_PROPOSAL_TARGET_KEYS: readonly AllowedProposalTargetKey[] = [
  'project.description',
  'assessment.background',
  'assessment.problem',
  'assessment.objective',
  'assessment.audience',
  'assessment.outcome',
  'assessment.includedScope',
  'assessment.excludedScope',
  'assessment.kpis',
  'proposal.approach',
  'proposal.rationale',
  'proposal.deliverables',
  'proposal.activities',
  'proposal.milestones',
  'proposal.timeline',
  'proposal.budget',
  'proposal.creativeStrategy.creativeConcept',
  'proposal.creativeStrategy.creativeDirection',
  'proposal.creativeStrategy.contentStrategy',
  'proposal.creativeStrategy.contentPillars',
  'proposal.creativeStrategy.productionRequirements',
  'evaluation.recommendations',
  'finalReport.summary',
] as const;

const ALLOWED_SET = new Set<string>(ALLOWED_PROPOSAL_TARGET_KEYS);

/** Explicitly prohibited protected governance, financial authorization, and monitoring actual fields. */
export const PROTECTED_PROPOSAL_FIELDS = [
  'approvedBudget',
  'approvedVersionId',
  'approvals',
  'versions',
  'expenses',
  'closure',
  'governanceLocked',
  'proposal.finalApproval',
  'arahkanRef',
  'kpiResults',
  'deliverableProgress',
  'progressReports',
  'milestoneCompletion',
  'overallProgress',
  'activityHistory',
  'workflowConfig',
  'companyId',
  'id',
  'status',
] as const;

const PLACEHOLDER_ONLY_RE = /^(?:|tbd|n\/a|na|-|—|\.+|belum diisi|belum ditentukan)$/i;

function mkId(prefix = 'agp'): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${prefix}_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

function deepClone<T>(v: T): T {
  if (v === undefined) return undefined as T;
  return JSON.parse(JSON.stringify(v));
}

export function isProtectedProposalPath(targetKey: string): boolean {
  const k = (targetKey || '').trim();
  if (!k) return true;
  return PROTECTED_PROPOSAL_FIELDS.some((p) => k === p || k.startsWith(`${p}.`) || k.startsWith(`${p}[`) || k.includes(`.${p}`));
}

export function isAllowedProposalTargetKey(targetKey: string): targetKey is AllowedProposalTargetKey {
  if (isProtectedProposalPath(targetKey)) return false;
  return ALLOWED_SET.has(targetKey);
}

/** Validates targetKey against strict allowlist and validates proposed/edited value schema & types. */
export function validateProposalTargetAndValue(
  targetKey: string,
  value: unknown,
): { ok: true } | { ok: false; errors: string[] } {
  if (isProtectedProposalPath(targetKey)) {
    return {
      ok: false,
      errors: [`Target "${targetKey}" is a protected governance or authoritative record field and cannot be modified by Agent Proposed.`],
    };
  }
  if (!isAllowedProposalTargetKey(targetKey)) {
    return {
      ok: false,
      errors: [`Target "${targetKey}" is not in the permitted Agent Proposed allowlist.`],
    };
  }

  const errors: string[] = [];

  // 1. String narrative fields
  const stringTargets: AllowedProposalTargetKey[] = [
    'project.description',
    'assessment.background',
    'assessment.problem',
    'assessment.objective',
    'assessment.audience',
    'assessment.outcome',
    'assessment.includedScope',
    'assessment.excludedScope',
    'proposal.approach',
    'proposal.rationale',
    'evaluation.recommendations',
    'finalReport.summary',
  ];
  if (stringTargets.includes(targetKey)) {
    if (typeof value !== 'string' || !value.trim()) {
      errors.push(`Target "${targetKey}" requires a non-empty text value.`);
    } else if (PLACEHOLDER_ONLY_RE.test(value.trim())) {
      errors.push(`Target "${targetKey}" cannot be a placeholder-only string.`);
    } else if (value.length > 8000) {
      errors.push(`Target "${targetKey}" exceeds maximum length of 8,000 characters.`);
    }
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 2. Budget items
  if (targetKey === 'proposal.budget') {
    if (!Array.isArray(value) || value.length === 0) {
      return { ok: false, errors: ['Budget proposal must contain at least one budget item.'] };
    }
    const seenIds = new Set<string>();
    (value as Partial<BudgetItem>[]).forEach((b, i) => {
      if (!b || typeof b !== 'object') {
        errors.push(`Budget item #${i + 1} is invalid.`);
        return;
      }
      if (!b.category || typeof b.category !== 'string' || !b.category.trim()) {
        errors.push(`Budget item #${i + 1} requires a category.`);
      }
      if (b.amount == null || typeof b.amount !== 'number' || !Number.isFinite(b.amount) || b.amount < 0) {
        errors.push(`Budget item #${i + 1} requires a finite non-negative amount.`);
      }
      if (b.id) {
        if (seenIds.has(b.id)) errors.push(`Duplicate budget item id "${b.id}".`);
        seenIds.add(b.id);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 3. KPIs
  if (targetKey === 'assessment.kpis') {
    if (!Array.isArray(value) || value.length === 0) {
      return { ok: false, errors: ['KPI proposal must contain at least one KPI item.'] };
    }
    (value as Partial<Kpi>[]).forEach((k, i) => {
      if (!k || typeof k !== 'object') {
        errors.push(`KPI #${i + 1} is invalid.`);
        return;
      }
      if (!k.name || typeof k.name !== 'string' || !k.name.trim()) {
        errors.push(`KPI #${i + 1} requires a non-empty name.`);
      }
      if (k.target != null && (typeof k.target !== 'number' || !Number.isFinite(k.target))) {
        errors.push(`KPI #${i + 1} target must be a finite number or null.`);
      }
      if (k.direction && k.direction !== 'higher' && k.direction !== 'lower') {
        errors.push(`KPI #${i + 1} direction must be "higher" or "lower".`);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 4. Deliverables
  if (targetKey === 'proposal.deliverables') {
    if (!Array.isArray(value) || value.length === 0) {
      return { ok: false, errors: ['Deliverables proposal must contain at least one deliverable.'] };
    }
    (value as Partial<StructuredDeliverable>[]).forEach((d, i) => {
      if (!d || typeof d !== 'object' || !d.name || typeof d.name !== 'string' || !d.name.trim()) {
        errors.push(`Deliverable #${i + 1} requires a non-empty name.`);
      }
      if (d.quantity == null || typeof d.quantity !== 'number' || !Number.isInteger(d.quantity) || d.quantity < 1) {
        errors.push(`Deliverable #${i + 1} requires a positive integer quantity.`);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 5. Activities
  if (targetKey === 'proposal.activities') {
    if (!Array.isArray(value) || value.length === 0) {
      return { ok: false, errors: ['Activities proposal must contain at least one activity.'] };
    }
    (value as Partial<PlanActivity>[]).forEach((a, i) => {
      if (!a || typeof a !== 'object' || !a.name || typeof a.name !== 'string' || !a.name.trim()) {
        errors.push(`Activity #${i + 1} requires a non-empty name.`);
      }
      if (a.startDate && a.dueDate && a.dueDate < a.startDate) {
        errors.push(`Activity #${i + 1} due date cannot precede start date.`);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 6. Milestones
  if (targetKey === 'proposal.milestones') {
    if (!Array.isArray(value)) {
      return { ok: false, errors: ['Milestones proposal must be an array.'] };
    }
    (value as Partial<Milestone>[]).forEach((m, i) => {
      if (!m || typeof m !== 'object' || !m.name || typeof m.name !== 'string' || !m.name.trim()) {
        errors.push(`Milestone #${i + 1} requires a non-empty name.`);
      }
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 7. Timeline
  if (targetKey === 'proposal.timeline') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, errors: ['Timeline proposal must be an object with startDate / endDate.'] };
    }
    const tl = value as { startDate?: string; endDate?: string };
    if (!tl.startDate && !tl.endDate) {
      errors.push('Timeline proposal must provide startDate and/or endDate.');
    }
    if (tl.startDate && tl.endDate && tl.endDate < tl.startDate) {
      errors.push('Timeline endDate cannot precede startDate.');
    }
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  // 8. Creative Strategy sections
  if (targetKey.startsWith('proposal.creativeStrategy.')) {
    if (targetKey === 'proposal.creativeStrategy.contentPillars') {
      if (!Array.isArray(value) || value.length === 0) {
        return { ok: false, errors: ['Content Pillars proposal must contain at least one pillar.'] };
      }
      (value as Partial<ContentPillarItem>[]).forEach((pl, i) => {
        if (!pl || typeof pl !== 'object' || !pl.name?.trim()) {
          errors.push(`Content Pillar #${i + 1} requires a non-empty name.`);
        }
      });
    } else if (!value || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`Target "${targetKey}" requires a structured object.`);
    }
    return errors.length ? { ok: false, errors } : { ok: true };
  }

  return { ok: true };
}

/** Checks F3A workflow configuration before staging or applying a proposal. */
export function canProposeForComponent(
  project: Project,
  component: WorkflowComponentKey,
): { allowed: true } | { allowed: false; reason: string } {
  if (!isComponentApplicable(project, component)) {
    return {
      allowed: false,
      reason: `Component "${component}" is marked Not Applicable. Re-enable it in Workflow Settings before requesting Agent Proposed drafts.`,
    };
  }
  return { allowed: true };
}

export interface StageAgentProposalInput {
  targetComponent: WorkflowComponentKey;
  targetKey: AllowedProposalTargetKey;
  originAction: string;
  proposedValue: unknown;
  rationale: string;
  assumptions: string[];
  missingInfo: string[];
  uncertaintyNote?: string;
  sourceReferences?: string[];
  modelProvenance?: { provider: 'gemini' | 'deterministic_fallback'; model?: string };
  nowIso?: string;
}

/**
 * Pure helper: creates and stages a non-authoritative `AgentProposalRecord` into a cloned
 * `agentProposals[]` array. NEVER modifies authoritative project fields or `workflowConfig`.
 */
export function stageAgentProposal(
  project: Project,
  input: StageAgentProposalInput,
): { ok: true; proposal: AgentProposalRecord; nextProposals: AgentProposalRecord[] } | { ok: false; errors: string[] } {
  const eligibility = canProposeForComponent(project, input.targetComponent);
  if (!eligibility.allowed) {
    return { ok: false, errors: [eligibility.reason] };
  }

  const valCheck = validateProposalTargetAndValue(input.targetKey, input.proposedValue);
  if (!valCheck.ok) {
    return { ok: false, errors: valCheck.errors };
  }

  const ts = input.nowIso || new Date().toISOString();
  const proposal: AgentProposalRecord = {
    id: mkId('agp'),
    companyId: project.companyId,
    projectId: project.id,
    targetComponent: input.targetComponent,
    targetKey: input.targetKey,
    label: CANONICAL_AGENT_PROPOSED_LABEL,
    originAction: input.originAction,
    proposedValue: deepClone(input.proposedValue),
    rationale: input.rationale.trim() || 'Grounded suggestion based on available project context.',
    assumptions: (input.assumptions || []).map((s) => s.trim()).filter(Boolean),
    missingInfo: (input.missingInfo || []).map((s) => s.trim()).filter(Boolean),
    uncertaintyNote: input.uncertaintyNote?.trim() || undefined,
    sourceReferences: (input.sourceReferences || []).map((s) => s.trim()).filter(Boolean),
    modelProvenance: input.modelProvenance,
    createdAt: ts,
    updatedAt: ts,
    lifecycle: 'draft',
  };

  const nextProposals = [proposal, ...(project.agentProposals || [])];
  return { ok: true, proposal, nextProposals };
}

/** Pure helper: discards a draft proposal with ZERO authoritative project mutations. */
export function discardAgentProposalInList(
  proposals: AgentProposalRecord[] | undefined,
  proposalId: string,
  nowIso?: string,
): { ok: true; nextProposals: AgentProposalRecord[] } | { ok: false; error: string } {
  const list = proposals || [];
  const idx = list.findIndex((x) => x.id === proposalId);
  if (idx === -1) return { ok: false, error: `Proposal "${proposalId}" not found.` };
  if (list[idx].lifecycle !== 'draft') {
    return { ok: false, error: `Proposal "${proposalId}" is already ${list[idx].lifecycle} and cannot be discarded.` };
  }

  const ts = nowIso || new Date().toISOString();
  const nextProposals = list.map((x) =>
    x.id === proposalId ? { ...x, lifecycle: 'discarded' as const, updatedAt: ts } : x,
  );
  return { ok: true, nextProposals };
}

/**
 * Pure helper: regenerates a proposal while preserving the superseded proposal in history
 * (linked via `supersededByProposalId`). Zero authoritative project mutations.
 */
export function regenerateAgentProposal(
  project: Project,
  previousProposalId: string,
  nextInput: StageAgentProposalInput,
): { ok: true; proposal: AgentProposalRecord; nextProposals: AgentProposalRecord[] } | { ok: false; errors: string[] } {
  const staged = stageAgentProposal(project, nextInput);
  if (!staged.ok) return staged;

  const ts = nextInput.nowIso || new Date().toISOString();
  const nextProposals = staged.nextProposals.map((item) =>
    item.id === previousProposalId
      ? {
          ...item,
          lifecycle: 'discarded' as const,
          supersededByProposalId: staged.proposal.id,
          updatedAt: ts,
        }
      : item,
  );

  return { ok: true, proposal: staged.proposal, nextProposals };
}

function writeAllowedTargetInPlace(draftProject: Project, targetKey: AllowedProposalTargetKey, value: unknown): void {
  switch (targetKey) {
    case 'project.description':
      draftProject.description = String(value).trim();
      break;
    case 'assessment.background':
      draftProject.assessment.background = String(value).trim();
      break;
    case 'assessment.problem':
      draftProject.assessment.problem = String(value).trim();
      break;
    case 'assessment.objective':
      draftProject.assessment.objective = String(value).trim();
      break;
    case 'assessment.audience':
      draftProject.assessment.audience = String(value).trim();
      break;
    case 'assessment.outcome':
      draftProject.assessment.outcome = String(value).trim();
      break;
    case 'assessment.includedScope':
      draftProject.assessment.includedScope = String(value).trim();
      break;
    case 'assessment.excludedScope':
      draftProject.assessment.excludedScope = String(value).trim();
      break;
    case 'assessment.kpis':
      draftProject.assessment.kpis = (value as Kpi[]).map((k) => ({
        ...k,
        id: k.id || mkId('kpi'),
        name: k.name.trim(),
        unit: (k.unit || '').trim(),
        direction: k.direction || 'higher',
        status: 'confirmed',
        authority: 'user_confirmed',
      }));
      break;
    case 'proposal.approach':
      draftProject.proposal.approach = String(value).trim();
      break;
    case 'proposal.rationale':
      draftProject.proposal.rationale = String(value).trim();
      break;
    case 'proposal.deliverables':
      draftProject.proposal.deliverables = (value as StructuredDeliverable[]).map((d) => ({
        ...d,
        id: d.id || mkId('deliv'),
        name: d.name.trim(),
        status: 'confirmed',
      }));
      break;
    case 'proposal.activities':
      draftProject.proposal.activities = (value as PlanActivity[]).map((a) => ({
        ...a,
        id: a.id || mkId('act'),
        name: a.name.trim(),
      }));
      break;
    case 'proposal.milestones':
      draftProject.proposal.milestones = (value as Milestone[]).map((m) => ({
        ...m,
        id: m.id || mkId('ms'),
        name: m.name.trim(),
      }));
      break;
    case 'proposal.timeline': {
      const tl = value as { startDate?: string; endDate?: string };
      if (tl.startDate) draftProject.proposal.startDate = tl.startDate;
      if (tl.endDate) draftProject.proposal.endDate = tl.endDate;
      break;
    }
    case 'proposal.budget':
      draftProject.proposal.budget = (value as BudgetItem[]).map((b) => ({
        ...b,
        id: b.id || mkId('bud'),
        category: b.category.trim(),
        description: (b.description || '').trim(),
        costType: b.costType || 'estimated',
        status: 'confirmed',
        authority: 'user_confirmed',
      }));
      break;
    case 'proposal.creativeStrategy.creativeConcept':
      draftProject.proposal.creativeStrategy = {
        ...(draftProject.proposal.creativeStrategy || {}),
        creativeConcept: { ...(value as Record<string, unknown>), status: 'confirmed' },
      };
      break;
    case 'proposal.creativeStrategy.creativeDirection':
      draftProject.proposal.creativeStrategy = {
        ...(draftProject.proposal.creativeStrategy || {}),
        creativeDirection: { ...(value as Record<string, unknown>), status: 'confirmed' },
      };
      break;
    case 'proposal.creativeStrategy.contentStrategy':
      draftProject.proposal.creativeStrategy = {
        ...(draftProject.proposal.creativeStrategy || {}),
        contentStrategy: { ...(value as Record<string, unknown>), status: 'confirmed' },
      };
      break;
    case 'proposal.creativeStrategy.contentPillars':
      draftProject.proposal.creativeStrategy = {
        ...(draftProject.proposal.creativeStrategy || {}),
        contentPillars: (value as ContentPillarItem[]).map((pl) => ({
          ...pl,
          id: pl.id || mkId('pil'),
          status: 'confirmed',
        })),
      };
      break;
    case 'proposal.creativeStrategy.productionRequirements':
      draftProject.proposal.creativeStrategy = {
        ...(draftProject.proposal.creativeStrategy || {}),
        productionRequirements: { ...(value as Record<string, unknown>), status: 'confirmed' },
      };
      break;
    case 'evaluation.recommendations':
      draftProject.evaluation.recommendations = String(value).trim();
      break;
    case 'finalReport.summary':
      draftProject.finalReport.summary = String(value).trim();
      break;
  }
}

/**
 * Atomically validates and applies an `Agent Proposed` draft (`Use` or `Edit & Apply`)
 * onto a deep clone of `project`.
 *
 * - Rejects invalid/protected targets, cross-company/cross-project mismatches, non-draft proposals,
 *   and Not Applicable components with ZERO mutations to the input `project`.
 * - Preserves original `proposal.proposedValue` untouched and records `appliedValue`,
 *   `origin: 'agent_proposed'` provenance, and `project.history` audit entry.
 */
export function applyAgentProposalToProject(
  project: Project,
  proposalId: string,
  opts: { actor: string; editedValue?: unknown; nowIso?: string },
): { ok: true; project: Project; provenance: AgentProposalProvenanceRecord } | { ok: false; errors: string[] } {
  const proposals = project.agentProposals || [];
  const proposal = proposals.find((p) => p.id === proposalId);
  if (!proposal) {
    return { ok: false, errors: [`Agent Proposed record "${proposalId}" not found.`] };
  }
  if (proposal.projectId !== project.id) {
    return { ok: false, errors: ['Proposal projectId does not match target project.'] };
  }
  if (proposal.companyId && project.companyId && proposal.companyId !== project.companyId) {
    return { ok: false, errors: ['Proposal companyId does not match target project company.'] };
  }
  if (proposal.lifecycle !== 'draft') {
    return { ok: false, errors: [`Proposal "${proposalId}" is already ${proposal.lifecycle} and cannot be re-applied.`] };
  }

  const eligibility = canProposeForComponent(project, proposal.targetComponent);
  if (!eligibility.allowed) {
    return { ok: false, errors: [eligibility.reason] };
  }

  const wasEdited = opts.editedValue !== undefined;
  const effectiveValue = wasEdited ? opts.editedValue : proposal.proposedValue;

  const valCheck = validateProposalTargetAndValue(proposal.targetKey, effectiveValue);
  if (!valCheck.ok) {
    return { ok: false, errors: valCheck.errors };
  }

  // Atomic deep-clone mutation
  const ts = opts.nowIso || new Date().toISOString();
  const actor = (opts.actor || 'User').trim() || 'User';
  const nextProject = deepClone(project);

  writeAllowedTargetInPlace(nextProject, proposal.targetKey, deepClone(effectiveValue));

  const nextLifecycle = wasEdited ? ('edited_and_applied' as const) : ('accepted' as const);
  nextProject.agentProposals = (nextProject.agentProposals || []).map((item) =>
    item.id === proposal.id
      ? {
          ...item,
          // Original proposedValue preserved strictly untouched!
          appliedValue: deepClone(effectiveValue),
          lifecycle: nextLifecycle,
          appliedAt: ts,
          appliedBy: actor,
          updatedAt: ts,
        }
      : item,
  );

  const provenance: AgentProposalProvenanceRecord = {
    id: mkId('agp_prov'),
    proposalId: proposal.id,
    origin: 'agent_proposed',
    targetComponent: proposal.targetComponent,
    targetKey: proposal.targetKey,
    originalProposedValue: deepClone(proposal.proposedValue),
    appliedValue: deepClone(effectiveValue),
    wasEdited,
    actor,
    appliedAt: ts,
    assumptions: [...proposal.assumptions],
  };

  nextProject.agentProposalProvenance = [provenance, ...(nextProject.agentProposalProvenance || [])];
  nextProject.history.unshift({
    id: mkId('hist'),
    ts,
    text: {
      en: `${wasEdited ? 'Edited & applied' : 'Accepted'} Agent Proposed draft for ${proposal.targetComponent} (${proposal.targetKey})`,
      id: `${wasEdited ? 'Mengedit & menerapkan' : 'Menerima'} usulan Agent Proposed untuk ${proposal.targetComponent} (${proposal.targetKey})`,
    },
  });

  return { ok: true, project: nextProject, provenance };
}
