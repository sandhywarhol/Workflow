/**
 * Phase F4 — Organizational Governance & Approval Authorization Engine
 *
 * Pure, deterministic Workflow Core governance engine that evaluates when formal
 * management approval is mandatory based ONLY on verified, primary-company evidence,
 * explicit assigner mandates, or authorized manual management locks.
 *
 * Strict Architectural Guarantees:
 * - Never infers mandatory approval from `project.origin === 'assigned'`.
 * - Strict MAL/GTB company-boundary isolation: related-company (`entityRole === 'related'`)
 *   and external-context (`dataScope === 'external_context'`) records NEVER lock primary projects.
 * - Unverified (`needs_review` / `proposed`), superseded, expired, conflicting, circular,
 *   recommendation-only, or out-of-scope records NEVER lock approval.
 * - Financial threshold checks use authoritative project budget ONLY (`proposalTotal(project.proposal)`),
 *   NEVER unaccepted `Agent Proposed` drafts.
 * - Self-authorization (`Start Execution Without Formal Approval`) requires explicit Need Confirmation,
 *   records an immutable audit event, and NEVER fabricates `approvedVersionId`, `approvedBudget`,
 *   or fake `project.approvals[]` records.
 */
import type {
  ExecutionAuthorizationRecord,
  Project,
  ProjectWorkflowConfig,
  WorkflowConfigAuditEvent,
  WorkflowGovernanceEvidenceRef,
  WorkflowRequirement,
} from '../types';
import { proposalTotal, todayISO } from '../calc';
import type {
  ApprovalWorkflow,
  AuthorityRule,
  CompanyKnowledgeState,
  CompanyPolicy,
} from '../ai/companyKnowledge/types';
import { isInternalPrimaryRecord } from '../ai/companyKnowledge/storage';
import { detectCompanyKnowledgeConflicts } from '../ai/companyKnowledge/conflictDetection';
import {
  getComponentRequirement,
  resolveProjectWorkflowConfig,
} from './adaptiveConfig';

export type GovernanceActorRole = 'owner' | 'manager' | 'assigner' | 'member' | 'viewer';

export interface GovernanceActorContext {
  actor: string;
  role: GovernanceActorRole;
}

export interface GovernanceLockTrigger {
  condition: 'verified_primary_policy' | 'financial_authority_threshold' | 'explicit_assigner_mandate' | 'manual_management_lock';
  sourceType: WorkflowGovernanceEvidenceRef['sourceType'];
  companyId: string;
  recordId?: string;
  recordTitle: string;
  verificationStatus: 'verified' | 'explicit_mandate' | 'manual_lock';
  effectiveDate?: string;
  validFrom?: string;
  validTo?: string;
  scope?: string;
  reason: string;
  thresholdAmount?: number;
  authoritativeBudget?: number;
  currency?: string;
  evidenceRef: WorkflowGovernanceEvidenceRef;
}

export interface ExcludedGovernanceEvidence {
  recordId: string;
  recordTitle: string;
  entityType: 'policy' | 'approval_workflow' | 'authority_rule';
  companyId: string;
  exclusionReason:
    | 'different_company'
    | 'related_company_entity'
    | 'external_context_scope'
    | 'unverified_status'
    | 'superseded'
    | 'expired_or_not_yet_effective'
    | 'conflicting_policy'
    | 'circular_approval_workflow'
    | 'recommendation_only'
    | 'out_of_scope'
    | 'ambiguous_authority'
    | 'non_approval_policy'
    | 'below_financial_threshold';
}

export interface GovernanceEvaluationResult {
  projectId: string;
  companyId?: string;
  evaluatedAt: string;
  authoritativeBudget: number;
  isGovernanceLocked: boolean;
  configuredApprovalRequirement: WorkflowRequirement;
  effectiveApprovalRequirement: WorkflowRequirement;
  triggers: GovernanceLockTrigger[];
  excludedEvidence: ExcludedGovernanceEvidence[];
  canStartExecutionWithoutFormalApproval: boolean;
  selfAuthorizationBlockedReason?: string;
  summary: { en: string; id: string };
}

const APPROVAL_INTENT_RE =
  /\b(approv(?:al|e|ed|ing)|persetujuan|disetujui|otorisasi|authoriz(?:ation|e)|sign[- ]?off|manajemen|management review|wajib disetujui|mandatory review)\b/i;

const UNIVERSAL_SCOPE_RE =
  /\b(all|semua|seluruh|general|umum|company[- ]?wide|perusahaan|organization[- ]?wide|project|proyek|creative|kreatif|campaign|kampanye|marketing|pemasaran|budget|anggaran|operational|operasional|proposal)\b/i;

function makeGovAuditId(): string {
  return `govaud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeDateOnly(iso?: string): string | undefined {
  if (!iso || typeof iso !== 'string') return undefined;
  const m = iso.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

function isWithinValidDateRange(
  rec: { effectiveDate?: string; validFrom?: string; validTo?: string },
  refDate: string,
): boolean {
  const start = normalizeDateOnly(rec.validFrom) || normalizeDateOnly(rec.effectiveDate);
  const end = normalizeDateOnly(rec.validTo);
  if (start && refDate < start) return false;
  if (end && refDate > end) return false;
  return true;
}

function doesScopeMatchProject(
  scopeText: string | undefined,
  category: string | undefined,
  project: Project,
): boolean {
  const combined = `${scopeText || ''} ${category || ''}`.trim();
  if (!combined) return true; // Unscoped primary policy applies broadly
  if (UNIVERSAL_SCOPE_RE.test(combined)) return true;

  const dept = (project.department || '').trim().toLowerCase();
  const name = (project.name || '').trim().toLowerCase();
  const desc = (project.description || '').trim().toLowerCase();
  const hay = combined.toLowerCase();

  if (dept && dept.length >= 2 && (hay.includes(dept) || dept.includes(hay))) return true;
  if (name && name.length >= 3 && hay.split(/[\s,;/]+/).some((tok) => tok.length >= 4 && name.includes(tok))) {
    return true;
  }
  if (desc && desc.length >= 4 && hay.split(/[\s,;/]+/).some((tok) => tok.length >= 4 && desc.includes(tok))) {
    return true;
  }
  return false;
}

function getConflictingRecordIds(
  ckState: CompanyKnowledgeState | null | undefined,
  companyId: string | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!ckState || !companyId) return ids;
  try {
    const report = detectCompanyKnowledgeConflicts(ckState, companyId);
    for (const c of report.conflicts) {
      if (c.status === 'open' || c.status === 'under_review') {
        for (const eid of c.affectedEntityIds || []) {
          ids.add(eid);
        }
      }
    }
  } catch {
    // Non-fatal: still check explicit record-level conflict markers below
  }
  return ids;
}

function hasExplicitConflictFlag(rec: { informationClass?: string; tags?: string[] }): boolean {
  if (rec.informationClass === 'conflicting_information') return true;
  if (Array.isArray(rec.tags) && rec.tags.some((t) => /conflict/i.test(t))) return true;
  return false;
}

function evaluatePrimaryPolicyRecord(
  rec: CompanyPolicy,
  project: Project,
  refDate: string,
  conflictingIds: Set<string>,
  triggers: GovernanceLockTrigger[],
  excluded: ExcludedGovernanceEvidence[],
): void {
  const base = {
    recordId: rec.id,
    recordTitle: rec.title,
    entityType: 'policy' as const,
    companyId: rec.companyId,
  };

  if (!project.companyId || rec.companyId !== project.companyId) {
    excluded.push({ ...base, exclusionReason: 'different_company' });
    return;
  }
  if (rec.entityRole === 'related') {
    excluded.push({ ...base, exclusionReason: 'related_company_entity' });
    return;
  }
  if (rec.dataScope === 'external_context' || !isInternalPrimaryRecord(rec)) {
    excluded.push({ ...base, exclusionReason: 'external_context_scope' });
    return;
  }
  if (rec.status === 'superseded' || Boolean(rec.supersededById)) {
    excluded.push({ ...base, exclusionReason: 'superseded' });
    return;
  }
  if (rec.status !== 'verified') {
    excluded.push({ ...base, exclusionReason: 'unverified_status' });
    return;
  }
  if (rec.isRecommendationOnly) {
    excluded.push({ ...base, exclusionReason: 'recommendation_only' });
    return;
  }
  if (conflictingIds.has(rec.id) || hasExplicitConflictFlag(rec)) {
    excluded.push({ ...base, exclusionReason: 'conflicting_policy' });
    return;
  }
  if (!isWithinValidDateRange(rec, refDate)) {
    excluded.push({ ...base, exclusionReason: 'expired_or_not_yet_effective' });
    return;
  }
  if (!doesScopeMatchProject(rec.scope, rec.category, project)) {
    excluded.push({ ...base, exclusionReason: 'out_of_scope' });
    return;
  }

  const statements = (rec.policyStatements || []).join(' ');
  const approvalText = `${rec.title} ${rec.scope || ''} ${statements}`;
  if (!APPROVAL_INTENT_RE.test(approvalText)) {
    excluded.push({ ...base, exclusionReason: 'non_approval_policy' });
    return;
  }

  const evidenceRef: WorkflowGovernanceEvidenceRef = {
    sourceType: 'company_policy',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: rec.status,
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope || rec.category,
  };

  triggers.push({
    condition: 'verified_primary_policy',
    sourceType: 'company_policy',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: 'verified',
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope || rec.category,
    reason: `Verified primary-company policy "${rec.title}" requires formal approval.`,
    evidenceRef,
  });
}

function evaluatePrimaryApprovalWorkflowRecord(
  rec: ApprovalWorkflow,
  project: Project,
  refDate: string,
  conflictingIds: Set<string>,
  triggers: GovernanceLockTrigger[],
  excluded: ExcludedGovernanceEvidence[],
): void {
  const base = {
    recordId: rec.id,
    recordTitle: rec.title,
    entityType: 'approval_workflow' as const,
    companyId: rec.companyId,
  };

  if (!project.companyId || rec.companyId !== project.companyId) {
    excluded.push({ ...base, exclusionReason: 'different_company' });
    return;
  }
  if (rec.entityRole === 'related') {
    excluded.push({ ...base, exclusionReason: 'related_company_entity' });
    return;
  }
  if (rec.dataScope === 'external_context' || !isInternalPrimaryRecord(rec)) {
    excluded.push({ ...base, exclusionReason: 'external_context_scope' });
    return;
  }
  if (rec.status === 'superseded' || Boolean(rec.supersededById)) {
    excluded.push({ ...base, exclusionReason: 'superseded' });
    return;
  }
  if (rec.status !== 'verified') {
    excluded.push({ ...base, exclusionReason: 'unverified_status' });
    return;
  }
  if (rec.hasCircularEscalation) {
    excluded.push({ ...base, exclusionReason: 'circular_approval_workflow' });
    return;
  }
  if (conflictingIds.has(rec.id) || hasExplicitConflictFlag(rec)) {
    excluded.push({ ...base, exclusionReason: 'conflicting_policy' });
    return;
  }
  if (!isWithinValidDateRange(rec, refDate)) {
    excluded.push({ ...base, exclusionReason: 'expired_or_not_yet_effective' });
    return;
  }
  if (!doesScopeMatchProject(rec.scope || rec.triggerCondition, rec.workflowType, project)) {
    excluded.push({ ...base, exclusionReason: 'out_of_scope' });
    return;
  }

  const evidenceRef: WorkflowGovernanceEvidenceRef = {
    sourceType: 'approval_workflow',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: rec.status,
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope || rec.workflowType,
  };

  triggers.push({
    condition: 'verified_primary_policy',
    sourceType: 'approval_workflow',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: 'verified',
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope || rec.workflowType,
    reason: `Verified primary-company approval workflow "${rec.title}" applies to this project.`,
    evidenceRef,
  });
}

function evaluateFinancialAuthorityRule(
  rec: AuthorityRule,
  project: Project,
  authoritativeBudget: number,
  refDate: string,
  conflictingIds: Set<string>,
  triggers: GovernanceLockTrigger[],
  excluded: ExcludedGovernanceEvidence[],
): void {
  const base = {
    recordId: rec.id,
    recordTitle: rec.title,
    entityType: 'authority_rule' as const,
    companyId: rec.companyId,
  };

  if (!project.companyId || rec.companyId !== project.companyId) {
    excluded.push({ ...base, exclusionReason: 'different_company' });
    return;
  }
  if (rec.entityRole === 'related') {
    excluded.push({ ...base, exclusionReason: 'related_company_entity' });
    return;
  }
  if (rec.dataScope === 'external_context' || !isInternalPrimaryRecord(rec)) {
    excluded.push({ ...base, exclusionReason: 'external_context_scope' });
    return;
  }
  if (rec.status === 'superseded' || Boolean(rec.supersededById)) {
    excluded.push({ ...base, exclusionReason: 'superseded' });
    return;
  }
  if (rec.status !== 'verified') {
    excluded.push({ ...base, exclusionReason: 'unverified_status' });
    return;
  }
  if (rec.isAmbiguous) {
    excluded.push({ ...base, exclusionReason: 'ambiguous_authority' });
    return;
  }
  if (conflictingIds.has(rec.id) || hasExplicitConflictFlag(rec)) {
    excluded.push({ ...base, exclusionReason: 'conflicting_policy' });
    return;
  }
  if (!isWithinValidDateRange(rec, refDate)) {
    excluded.push({ ...base, exclusionReason: 'expired_or_not_yet_effective' });
    return;
  }
  if (!doesScopeMatchProject(rec.scope, rec.authorityType, project)) {
    excluded.push({ ...base, exclusionReason: 'out_of_scope' });
    return;
  }

  const isFinancialType =
    rec.authorityType === 'budget' ||
    rec.authorityType === 'final_approval' ||
    rec.authorityType === 'creative_approval' ||
    rec.authorityType === 'decision';
  if (!isFinancialType) return;

  const hasMin = typeof rec.minAmount === 'number' && Number.isFinite(rec.minAmount) && rec.minAmount > 0;
  const hasMax = typeof rec.maxAmount === 'number' && Number.isFinite(rec.maxAmount) && rec.maxAmount > 0;
  if (!hasMin && !hasMax) return;

  // Threshold exceeded when authoritative budget meets/exceeds minAmount (approval floor)
  // OR exceeds maxAmount (delegated spending limit requiring escalation approval).
  const exceededByMin = hasMin && authoritativeBudget >= (rec.minAmount as number);
  const exceededByMax = hasMax && authoritativeBudget > (rec.maxAmount as number);
  if (!exceededByMin && !exceededByMax) {
    excluded.push({ ...base, exclusionReason: 'below_financial_threshold' });
    return;
  }

  const thresholdAmount = exceededByMin ? (rec.minAmount as number) : (rec.maxAmount as number);
  const currency = rec.currency || 'IDR';
  const evidenceRef: WorkflowGovernanceEvidenceRef = {
    sourceType: 'financial_threshold',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: rec.status,
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope,
    thresholdAmount,
    currency,
  };

  triggers.push({
    condition: 'financial_authority_threshold',
    sourceType: 'financial_threshold',
    companyId: rec.companyId,
    recordId: rec.id,
    recordTitle: rec.title,
    verificationStatus: 'verified',
    effectiveDate: rec.effectiveDate || rec.validFrom,
    validFrom: rec.validFrom,
    validTo: rec.validTo,
    scope: rec.scope,
    thresholdAmount,
    authoritativeBudget,
    currency,
    reason: `Authoritative project budget (${currency} ${authoritativeBudget.toLocaleString('en-US')}) exceeds verified financial threshold "${rec.title}" (${currency} ${thresholdAmount.toLocaleString('en-US')}).`,
    evidenceRef,
  });
}

/**
 * Deterministic Organizational Governance Evaluation Engine (Phase F4).
 *
 * Evaluates Conditions A, B, C, and D strictly from verified primary-company evidence,
 * authoritative project budget, explicit assigner mandate, and authorized manual lock.
 * NEVER infers approval from `project.origin === 'assigned'`.
 * NEVER reads unaccepted `Agent Proposed` drafts.
 */
export function evaluateApprovalGovernance(
  project: Project,
  companyKnowledgeState?: CompanyKnowledgeState | null,
  opts?: { referenceDate?: string },
): GovernanceEvaluationResult {
  const refDate = normalizeDateOnly(opts?.referenceDate) || todayISO();
  const triggers: GovernanceLockTrigger[] = [];
  const excludedEvidence: ExcludedGovernanceEvidence[] = [];

  // Authoritative project budget ONLY (ignores unaccepted Agent Proposed drafts)
  const authoritativeBudget = Math.max(0, proposalTotal(project.proposal));

  // Conditions A & B: Company Knowledge verified primary-company evidence
  if (companyKnowledgeState && project.companyId) {
    const conflictingIds = getConflictingRecordIds(companyKnowledgeState, project.companyId);

    for (const pol of companyKnowledgeState.policies || []) {
      evaluatePrimaryPolicyRecord(pol, project, refDate, conflictingIds, triggers, excludedEvidence);
    }
    for (const wf of companyKnowledgeState.approvalWorkflows || []) {
      evaluatePrimaryApprovalWorkflowRecord(wf, project, refDate, conflictingIds, triggers, excludedEvidence);
    }
    for (const rule of companyKnowledgeState.authorityRules || []) {
      evaluateFinancialAuthorityRule(
        rule,
        project,
        authoritativeBudget,
        refDate,
        conflictingIds,
        triggers,
        excludedEvidence,
      );
    }
  }

  // Condition C: Explicit Assigner Mandate (NEVER inferred from project.origin === 'assigned')
  if (project.workflowConfig?.assignerRequiresApproval === true) {
    const companyId = project.companyId || '';
    const evidenceRef: WorkflowGovernanceEvidenceRef = {
      sourceType: 'assigner_mandate',
      companyId,
      recordTitle: 'Explicit Assigner Approval Mandate',
      verificationStatus: 'explicit_mandate',
      effectiveDate: project.workflowConfig.updatedAt,
      scope: `Project: ${project.name}`,
    };
    triggers.push({
      condition: 'explicit_assigner_mandate',
      sourceType: 'assigner_mandate',
      companyId,
      recordTitle: 'Explicit Assigner Approval Mandate',
      verificationStatus: 'explicit_mandate',
      effectiveDate: project.workflowConfig.updatedAt,
      scope: `Project: ${project.name}`,
      reason: 'Formal approval was explicitly mandated by the project assigner.',
      evidenceRef,
    });
  }

  // Condition D: Manual Management Lock
  const approvalPolicy = project.workflowConfig?.components?.approval;
  if (approvalPolicy?.governanceLocked === true) {
    const existingRef = approvalPolicy.governanceEvidenceRef;
    const companyId = existingRef?.companyId || project.companyId || '';
    const evidenceRef: WorkflowGovernanceEvidenceRef = existingRef || {
      sourceType: 'manual_lock',
      companyId,
      recordTitle: 'Manual Management Governance Lock',
      verificationStatus: 'manual_lock',
      effectiveDate: approvalPolicy.updatedAt,
      scope: `Project: ${project.name}`,
    };
    triggers.push({
      condition: 'manual_management_lock',
      sourceType: 'manual_lock',
      companyId,
      recordId: existingRef?.recordId,
      recordTitle: existingRef?.recordTitle || 'Manual Management Governance Lock',
      verificationStatus: 'manual_lock',
      effectiveDate: existingRef?.effectiveDate || approvalPolicy.updatedAt,
      scope: existingRef?.scope || `Project: ${project.name}`,
      reason:
        approvalPolicy.governanceLockReason ||
        `Approval was manually locked by ${approvalPolicy.updatedBy || 'management'}.`,
      evidenceRef,
    });
  }

  const isGovernanceLocked = triggers.length > 0;
  const configuredApprovalRequirement = getComponentRequirement(project, 'approval');
  const effectiveApprovalRequirement: WorkflowRequirement = isGovernanceLocked
    ? 'required'
    : configuredApprovalRequirement;

  // Self-authorization eligibility: permitted ONLY when NOT governance-locked AND approval === 'not_applicable'
  let canStartExecutionWithoutFormalApproval = false;
  let selfAuthorizationBlockedReason: string | undefined;

  if (project.approvedVersionId) {
    selfAuthorizationBlockedReason = 'Project already has formal management approval.';
  } else if (project.status === 'rejected' || project.status === 'cancelled' || project.status === 'completed') {
    selfAuthorizationBlockedReason = `Project status "${project.status}" does not permit starting execution.`;
  } else if (project.workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval') {
    selfAuthorizationBlockedReason = 'Project is already self-authorized for execution without formal approval.';
  } else if (isGovernanceLocked) {
    selfAuthorizationBlockedReason = triggers[0].reason;
  } else if (effectiveApprovalRequirement !== 'not_applicable') {
    selfAuthorizationBlockedReason =
      effectiveApprovalRequirement === 'required'
        ? 'Approval requirement is set to Required. Obtain formal approval or update workflow settings if permitted.'
        : 'Approval requirement is Optional (not Not Applicable). Self-authorization without formal approval is only used when approval is marked Not Applicable.';
  } else {
    canStartExecutionWithoutFormalApproval = true;
  }

  const summary = isGovernanceLocked
    ? {
        en: `Formal approval is Governance Locked (${triggers.length} verified trigger${triggers.length > 1 ? 's' : ''}): ${triggers[0].recordTitle}.`,
        id: `Persetujuan formal terkunci oleh Governance (${triggers.length} dasar terverifikasi): ${triggers[0].recordTitle}.`,
      }
    : effectiveApprovalRequirement === 'required'
      ? {
          en: 'Formal approval is Required by the active project workflow configuration.',
          id: 'Persetujuan formal bersifat Wajib berdasarkan konfigurasi workflow proyek.',
        }
      : effectiveApprovalRequirement === 'optional'
        ? {
            en: 'Formal approval is Optional and not locked by company governance.',
            id: 'Persetujuan formal bersifat Opsional dan tidak dikunci oleh governance perusahaan.',
          }
        : {
            en: 'Approval is marked Not Applicable and not locked by company governance. Explicit self-authorization is available.',
            id: 'Persetujuan ditandai Tidak Berlaku dan tidak dikunci oleh governance perusahaan. Otorisasi mandiri eksplisit tersedia.',
          };

  return {
    projectId: project.id,
    companyId: project.companyId,
    evaluatedAt: new Date().toISOString(),
    authoritativeBudget,
    isGovernanceLocked,
    configuredApprovalRequirement,
    effectiveApprovalRequirement,
    triggers,
    excludedEvidence,
    canStartExecutionWithoutFormalApproval,
    selfAuthorizationBlockedReason,
    summary,
  };
}

/* ==================== WORKFLOW CORE AUTHORIZATION GUARDS ==================== */

export function canManageManualGovernanceLock(actorCtx: GovernanceActorContext): { allowed: boolean; reason?: string } {
  if (!actorCtx?.actor?.trim()) {
    return { allowed: false, reason: 'An identified actor name is required to modify governance locks.' };
  }
  if (actorCtx.role !== 'manager' && actorCtx.role !== 'owner') {
    return {
      allowed: false,
      reason: `Actor role "${actorCtx.role}" is not authorized to set or remove manual governance locks (requires manager or owner).`,
    };
  }
  return { allowed: true };
}

export function canManageAssignerMandate(actorCtx: GovernanceActorContext): { allowed: boolean; reason?: string } {
  if (!actorCtx?.actor?.trim()) {
    return { allowed: false, reason: 'An identified actor name is required to modify assigner approval mandates.' };
  }
  if (actorCtx.role !== 'assigner' && actorCtx.role !== 'manager' && actorCtx.role !== 'owner') {
    return {
      allowed: false,
      reason: `Actor role "${actorCtx.role}" is not authorized to configure assigner approval mandates.`,
    };
  }
  return { allowed: true };
}

export function canConfirmSelfAuthorization(actorCtx: GovernanceActorContext): { allowed: boolean; reason?: string } {
  if (!actorCtx?.actor?.trim()) {
    return { allowed: false, reason: 'An identified actor name is required to confirm self-authorized execution.' };
  }
  if (actorCtx.role === 'viewer') {
    return { allowed: false, reason: 'Viewer role is not authorized to start project execution.' };
  }
  return { allowed: true };
}

/* ==================== CONDITION C & D MUTATION HELPERS ==================== */

/** Sets or clears Condition C (`assignerRequiresApproval`) with Workflow Core authorization + audit log. */
export function setAssignerApprovalMandate(
  project: Project,
  required: boolean,
  opts: { actorCtx: GovernanceActorContext; reason?: string; nowIso?: string },
): { ok: true; config: ProjectWorkflowConfig } | { ok: false; error: string } {
  const auth = canManageAssignerMandate(opts.actorCtx);
  if (!auth.allowed) return { ok: false, error: auth.reason! };

  const ts = opts.nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const prevVal = Boolean(resolved.config.assignerRequiresApproval);

  const event: WorkflowConfigAuditEvent = {
    id: makeGovAuditId(),
    ts,
    actor: opts.actorCtx.actor.trim(),
    changeType: 'assigner_mandate_change',
    component: 'approval',
    previousValue: String(prevVal),
    nextValue: String(required),
    reason: opts.reason?.trim() || (required ? 'Assigner mandated formal approval.' : 'Assigner removed approval mandate.'),
  };

  return {
    ok: true,
    config: {
      ...resolved.config,
      configVersion: 1,
      assignerRequiresApproval: required,
      components: {
        ...resolved.components,
        approval: {
          ...resolved.components.approval,
          component: 'approval',
          requirement: required ? 'required' : resolved.components.approval.requirement,
          updatedAt: ts,
          updatedBy: opts.actorCtx.actor.trim(),
        },
      },
      auditLog: [event, ...resolved.config.auditLog],
      updatedAt: ts,
    },
  };
}

/** Sets Condition D (Manual Management Lock) with Workflow Core authorization + evidence + audit log. */
export function setManualGovernanceLock(
  project: Project,
  opts: {
    actorCtx: GovernanceActorContext;
    reason: string;
    referenceNote?: string;
    nowIso?: string;
  },
): { ok: true; config: ProjectWorkflowConfig } | { ok: false; error: string } {
  const auth = canManageManualGovernanceLock(opts.actorCtx);
  if (!auth.allowed) return { ok: false, error: auth.reason! };
  if (!opts.reason?.trim()) {
    return { ok: false, error: 'A clear reason is required when activating a manual governance lock.' };
  }

  const ts = opts.nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const actor = opts.actorCtx.actor.trim();

  const evidenceRef: WorkflowGovernanceEvidenceRef = {
    sourceType: 'manual_lock',
    companyId: project.companyId || '',
    recordTitle: `Manual Governance Lock by ${actor}`,
    verificationStatus: 'manual_lock',
    effectiveDate: ts,
    scope: `Project: ${project.name}`,
    referenceNote: opts.referenceNote?.trim() || undefined,
  };

  const event: WorkflowConfigAuditEvent = {
    id: makeGovAuditId(),
    ts,
    actor,
    changeType: 'manual_governance_lock',
    component: 'approval',
    previousValue: String(Boolean(resolved.components.approval.governanceLocked)),
    nextValue: 'locked',
    reason: opts.reason.trim(),
  };

  return {
    ok: true,
    config: {
      ...resolved.config,
      configVersion: 1,
      components: {
        ...resolved.components,
        approval: {
          ...resolved.components.approval,
          component: 'approval',
          requirement: 'required',
          governanceLocked: true,
          governanceLockReason: opts.reason.trim(),
          governanceEvidenceRef: evidenceRef,
          updatedAt: ts,
          updatedBy: actor,
        },
      },
      auditLog: [event, ...resolved.config.auditLog],
      updatedAt: ts,
    },
  };
}

/** Removes Condition D (Manual Management Lock) for authorized manager/owner only. */
export function removeManualGovernanceLock(
  project: Project,
  opts: {
    actorCtx: GovernanceActorContext;
    reason: string;
    nowIso?: string;
  },
): { ok: true; config: ProjectWorkflowConfig } | { ok: false; error: string } {
  const auth = canManageManualGovernanceLock(opts.actorCtx);
  if (!auth.allowed) return { ok: false, error: auth.reason! };
  if (!opts.reason?.trim()) {
    return { ok: false, error: 'A reason is required when removing a manual governance lock.' };
  }

  const ts = opts.nowIso || new Date().toISOString();
  const resolved = resolveProjectWorkflowConfig(project);
  const actor = opts.actorCtx.actor.trim();

  const event: WorkflowConfigAuditEvent = {
    id: makeGovAuditId(),
    ts,
    actor,
    changeType: 'manual_governance_unlock',
    component: 'approval',
    previousValue: 'locked',
    nextValue: 'unlocked',
    reason: opts.reason.trim(),
  };

  return {
    ok: true,
    config: {
      ...resolved.config,
      configVersion: 1,
      components: {
        ...resolved.components,
        approval: {
          ...resolved.components.approval,
          component: 'approval',
          governanceLocked: false,
          governanceLockReason: undefined,
          governanceEvidenceRef: undefined,
          updatedAt: ts,
          updatedBy: actor,
        },
      },
      auditLog: [event, ...resolved.config.auditLog],
      updatedAt: ts,
    },
  };
}

/* ==================== START EXECUTION WITHOUT FORMAL APPROVAL ==================== */

/**
 * Workflow Core authoritative action: `Start Execution Without Formal Approval`.
 *
 * Enforces:
 * 1. Explicit Need Confirmation (`confirmed === true`).
 * 2. Actor authorization check.
 * 3. Live re-evaluation of `evaluateApprovalGovernance(project, companyKnowledgeState)` —
 *    blocks if ANY governance lock is active or if approval !== 'not_applicable'.
 * 4. Immutable `execution_without_formal_approval` audit event + `executionAuthorization` record.
 * 5. NEVER fabricates `approvedVersionId`, `approvedBudget`, or fake `project.approvals[]` entries.
 */
export function startExecutionWithoutFormalApproval(
  project: Project,
  companyKnowledgeState: CompanyKnowledgeState | null | undefined,
  opts: {
    actorCtx: GovernanceActorContext;
    reason: string;
    confirmed: boolean;
    nowIso?: string;
    referenceDate?: string;
  },
): { ok: true; project: Project; authorization: ExecutionAuthorizationRecord; auditEvent: WorkflowConfigAuditEvent } | { ok: false; error: string } {
  if (!opts.confirmed) {
    return {
      ok: false,
      error: 'Explicit Need Confirmation is required before starting execution without formal approval.',
    };
  }
  const auth = canConfirmSelfAuthorization(opts.actorCtx);
  if (!auth.allowed) return { ok: false, error: auth.reason! };

  if (!opts.reason?.trim()) {
    return {
      ok: false,
      error: 'A reason is required to record self-authorized execution without formal approval.',
    };
  }

  const evalRes = evaluateApprovalGovernance(project, companyKnowledgeState, {
    referenceDate: opts.referenceDate,
  });
  if (!evalRes.canStartExecutionWithoutFormalApproval) {
    return {
      ok: false,
      error: evalRes.selfAuthorizationBlockedReason || 'Self-authorization is not permitted for this project.',
    };
  }

  const ts = opts.nowIso || new Date().toISOString();
  const actor = opts.actorCtx.actor.trim();
  const cloned = JSON.parse(JSON.stringify(project)) as Project;
  const resolved = resolveProjectWorkflowConfig(cloned);

  const authorization: ExecutionAuthorizationRecord = {
    mode: 'self_authorized_no_formal_approval',
    authorizedBy: actor,
    authorizedAt: ts,
    reason: opts.reason.trim(),
  };

  const auditEvent: WorkflowConfigAuditEvent = {
    id: makeGovAuditId(),
    ts,
    actor,
    changeType: 'execution_without_formal_approval',
    component: 'approval',
    previousValue: cloned.status,
    nextValue: 'self_authorized_no_formal_approval',
    reason: opts.reason.trim(),
  };

  cloned.workflowConfig = {
    ...resolved.config,
    configVersion: 1,
    components: resolved.components,
    executionAuthorization: authorization,
    auditLog: [auditEvent, ...resolved.config.auditLog],
    updatedAt: ts,
  };

  // Unlock Monitoring execution state WITHOUT fabricating formal management approval
  cloned.status = 'executing';
  if (!cloned.activities.length && cloned.proposal.activities.length) {
    cloned.activities = cloned.proposal.activities.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      deliverable: a.deliverable,
      pic: a.pic,
      startDate: a.startDate,
      dueDate: a.dueDate,
      durationDays: a.durationDays,
      durationType: a.durationType,
      dependencies: a.dependencies,
      milestone: a.milestone,
      isCritical: a.isCritical,
      plannedStartDate: a.startDate,
      plannedDueDate: a.dueDate,
      status: 'not_started',
      progress: 0,
      notes: '',
      reference: a.reference,
    }));
  }
  if (!cloned.kpiTargets.length && cloned.assessment.kpis.length) {
    cloned.kpiTargets = JSON.parse(JSON.stringify(cloned.assessment.kpis));
  }
  if (!cloned.milestones.length && cloned.proposal.milestones.length) {
    cloned.milestones = JSON.parse(JSON.stringify(cloned.proposal.milestones));
  }
  if (!cloned.startDate && cloned.proposal.startDate) cloned.startDate = cloned.proposal.startDate;
  if (!cloned.endDate && cloned.proposal.endDate) cloned.endDate = cloned.proposal.endDate;

  // CRITICAL: Explicitly preserve absence of fabricated formal approval
  // approvedVersionId remains undefined, approvedBudget remains undefined, approvals[] untouched.
  cloned.history = [
    {
      id: makeGovAuditId(),
      ts,
      text: {
        en: `Execution started without formal approval (self-authorized by ${actor}: ${opts.reason.trim()})`,
        id: `Eksekusi dimulai tanpa persetujuan formal (otorisasi mandiri oleh ${actor}: ${opts.reason.trim()})`,
      },
    },
    ...(cloned.history || []),
  ];

  return { ok: true, project: cloned, authorization, auditEvent };
}
