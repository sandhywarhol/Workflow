/**
 * Phase 3 & Phase 4 — Complete Staged Change Proposal, Structural Add/Remove,
 * Governance Guards (Monitoring, ARAHKAN, Finalized, Approval), Clone Validation,
 * Controlled Apply, Unified Flow B Audit Record, and Conflict-Aware Safe Rollback Engine.
 *
 * Architectural Guarantees:
 * - Works on ARAHKAN, Workflow Agent, and manually created projects (never requires proposal.facts).
 * - Staging and validation NEVER mutate the authoritative project (operates strictly on deep clones).
 * - Monitoring actuals (expenses, kpiResults, deliverableProgress, progressReports, closure) and
 *   human-controlled approvals/finalApproval are strictly blocked from AI mutation.
 * - ARAHKAN strategic objectives and confirmed KPI targets cannot be modified/removed without explicit override.
 * - Finalized documents are never silently overwritten; post-final edits trigger re-approval tracking.
 * - Structural Add/Remove validates unique IDs, required fields, dependencies, and budget constraints.
 * - Rollback detects any subsequent user edits or conflicting references and refuses unsafe overwrites.
 * - Preserves company & project isolation at every boundary.
 */
import type {
  AppliedChangeFieldSnapshot,
  AppliedChangeRecord,
  AppliedChangeSource,
  ChangeOperation,
  ChangeProposalSection,
  Lang,
  Project,
  ProposedChangeItem,
  ProposedChangeSet,
  Storyboard,
  StructuralCollectionKey,
} from '../../types';
import { isApproved, todayISO } from '../../calc';
import { runPreflight } from './preflight';
import { verifyProjectUpdates, UpdateVerificationReport } from './diff';
import { getFinalApprovalSummary, isProjectDocumentFinal } from '../finalApproval/finalApprovalEngine';

const mkId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `chg_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;

function deepClone<T>(v: T): T {
  if (v === undefined) return undefined as T;
  return JSON.parse(JSON.stringify(v));
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function formatFieldValueForDisplay(v: unknown): string {
  if (v === undefined || v === null || v === '') return '(kosong / empty)';
  if (typeof v === 'number') return v.toLocaleString('id-ID');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string') return v.length > 220 ? `${v.slice(0, 217)}...` : v;
  if (Array.isArray(v)) {
    if (v.length === 0) return '(kosong)';
    if (v.every((x) => typeof x === 'string' || typeof x === 'number')) {
      return v.join(', ');
    }
    return `[${v.length} item(s)]`;
  }
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const summaryParts = [
      obj.name || obj.description || obj.category,
      obj.quantity != null ? `qty: ${obj.quantity}` : undefined,
      obj.amount != null ? `Rp ${Number(obj.amount).toLocaleString('id-ID')}` : undefined,
      obj.target != null ? `target: ${obj.target}${obj.unit ? ` ${obj.unit}` : ''}` : undefined,
      obj.date ? `date: ${obj.date}` : undefined,
      obj.startDate || obj.dueDate ? `${obj.startDate || '?'}→${obj.dueDate || '?'}` : undefined,
      obj.pic ? `PIC: ${obj.pic}` : undefined,
    ].filter(Boolean);
    if (summaryParts.length > 0) return summaryParts.join(' · ');
  }
  try {
    const s = JSON.stringify(v);
    return s.length > 220 ? `${s.slice(0, 217)}...` : s;
  } catch {
    return String(v);
  }
}

/* ==================== MANDATORY GOVERNANCE: FORBIDDEN PATHS ==================== */

const FORBIDDEN_MONITORING_RE =
  /^(?:expenses|kpiResults|deliverableProgress|progressReports|closure|milestoneCompletion|overallProgress|activityHistory|activities(?:\[.*\])?\.(?:status|progress|actualStartDate|actualEndDate))(?:\.|\[|$)/;

const FORBIDDEN_APPROVAL_RE =
  /^(?:approvals|approvedVersionId|approvedBudget|versions|proposal\.finalApproval|arahkanRef|storyboards)(?:\.|\[|$)/;

export function checkForbiddenHumanControlledPath(
  fieldPath: string,
): { forbidden: boolean; reason?: string } {
  if (FORBIDDEN_MONITORING_RE.test(fieldPath)) {
    return {
      forbidden: true,
      reason: `Blocked by Monitoring Governance: "${fieldPath}" is a human-controlled execution/actuals record and cannot be mutated by Workflow Agent.`,
    };
  }
  if (/^storyboards(?:\.|\[|$)/.test(fieldPath)) {
    return {
      forbidden: true,
      reason: `Blocked by Storyboard Governance: "${fieldPath}" is read-only in Phase 5 — AI storyboard mutation is disabled.`,
    };
  }
  if (FORBIDDEN_APPROVAL_RE.test(fieldPath)) {
    return {
      forbidden: true,
      reason: `Blocked by Approval Governance: "${fieldPath}" is a human-controlled approval/verification record and cannot be mutated by Workflow Agent.`,
    };
  }
  return { forbidden: false };
}

/* ==================== CANONICAL FIELD PATH READER / WRITER ==================== */

interface ParsedSegment {
  prop: string;
  idLookup?: string;
}

function parseFieldPath(fieldPath: string): ParsedSegment[] {
  const parts = fieldPath.split('.').filter(Boolean);
  return parts.map((raw) => {
    const m = raw.match(/^([a-zA-Z0-9_]+)\[id=([^\]]+)\]$/);
    if (m) return { prop: m[1], idLookup: m[2] };
    return { prop: raw };
  });
}

export function readProjectField(project: Project, fieldPath: string): unknown {
  const segs = parseFieldPath(fieldPath);
  let cur: any = project;
  for (const seg of segs) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[seg.prop];
    if (seg.idLookup !== undefined) {
      if (!Array.isArray(cur)) return undefined;
      cur = cur.find((el: any) => el && String(el.id) === seg.idLookup);
    }
  }
  return cur;
}

export function writeProjectField(project: Project, fieldPath: string, value: unknown): boolean {
  if (checkForbiddenHumanControlledPath(fieldPath).forbidden) return false;
  const segs = parseFieldPath(fieldPath);
  if (segs.length === 0) return false;

  // Validate activity dependencies before writing
  const depMatch = fieldPath.match(/^proposal\.activities\[id=([^\]]+)\]\.dependencies$/);
  if (depMatch) {
    const actId = depMatch[1];
    if (!Array.isArray(value)) return false;
    const validIds = new Set((project.proposal?.activities || []).map((a) => a.id));
    for (const depId of value) {
      if (typeof depId !== 'string' || depId === actId || !validIds.has(depId)) {
        return false;
      }
    }
  }

  // Phase 5: Validate Content Pillar linkedDeliverableIds before writing
  const pillarDelivMatch = fieldPath.match(/^proposal\.creativeStrategy\.contentPillars\[id=([^\]]+)\]\.linkedDeliverableIds$/);
  if (pillarDelivMatch) {
    if (!Array.isArray(value)) return false;
    const validDelivIds = new Set((project.proposal?.deliverables || []).map((d) => d.id));
    for (const delivId of value) {
      if (typeof delivId !== 'string' || !validDelivIds.has(delivId)) {
        return false;
      }
    }
  }

  let cur: any = project;
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i];
    if (cur == null || typeof cur !== 'object') return false;
    if (cur[seg.prop] == null && seg.idLookup === undefined) {
      cur[seg.prop] = {};
    }
    cur = cur[seg.prop];
    if (seg.idLookup !== undefined) {
      if (!Array.isArray(cur)) return false;
      cur = cur.find((el: any) => el && String(el.id) === seg.idLookup);
    }
  }
  if (cur == null || typeof cur !== 'object') return false;
  const last = segs[segs.length - 1];
  if (last.idLookup !== undefined) return false;
  cur[last.prop] = deepClone(value);

  // Recalculate / synchronize dependent canonical mirrors cleanly (never touching execution actuals/progress)
  const actMatch = fieldPath.match(/^proposal\.activities\[id=([^\]]+)\]\.(pic|name|deliverable|startDate|dueDate)$/);
  if (actMatch && Array.isArray(project.activities)) {
    const [, actId, prop] = actMatch;
    const mirror = project.activities.find((a) => a.id === actId);
    if (mirror) (mirror as any)[prop] = deepClone(value);
  }
  const msMatch = fieldPath.match(/^proposal\.milestones\[id=([^\]]+)\]\.(name|date)$/);
  if (msMatch && Array.isArray(project.milestones)) {
    const [, msId, prop] = msMatch;
    const mirror = project.milestones.find((m) => m.id === msId);
    if (mirror) (mirror as any)[prop] = deepClone(value);
  }
  if (fieldPath === 'proposal.startDate') project.startDate = String(value ?? '');
  if (fieldPath === 'proposal.endDate') project.endDate = String(value ?? '');
  if (fieldPath === 'startDate') project.proposal.startDate = String(value ?? '');
  if (fieldPath === 'endDate') project.proposal.endDate = String(value ?? '');

  const kpiMatch = fieldPath.match(/^kpiTargets\[id=([^\]]+)\]\.([a-zA-Z0-9_]+)$/);
  if (kpiMatch && Array.isArray(project.assessment?.kpis)) {
    const [, kpiId, prop] = kpiMatch;
    const mirror = project.assessment.kpis.find((k) => k.id === kpiId);
    if (mirror) (mirror as any)[prop] = deepClone(value);
  }

  // P0-2: AI edits to proposal.creativeStrategy sub-sections stay 'proposed' until explicitly confirmed in Final Approval
  const csSubMatch = fieldPath.match(
    /^proposal\.creativeStrategy\.(creativeConcept|creativeDirection|contentStrategy|productionRequirements)\.([a-zA-Z0-9_]+)$/,
  );
  if (csSubMatch && csSubMatch[2] !== 'status') {
    const sub = (project.proposal.creativeStrategy as any)?.[csSubMatch[1]];
    if (sub && typeof sub === 'object' && sub.status !== 'confirmed') {
      sub.status = 'proposed';
    }
  }

  return true;
}

/* ==================== PHASE 4: STRUCTURAL COLLECTIONS (ADD / REMOVE) ==================== */

function getCollectionArray(project: Project, col: StructuralCollectionKey): any[] {
  switch (col) {
    case 'deliverables':
      if (!project.proposal.deliverables) project.proposal.deliverables = [];
      return project.proposal.deliverables;
    case 'activities':
      if (!project.proposal.activities) project.proposal.activities = [];
      return project.proposal.activities;
    case 'milestones':
      if (!project.proposal.milestones) project.proposal.milestones = [];
      return project.proposal.milestones;
    case 'budget':
      if (!project.proposal.budget) project.proposal.budget = [];
      return project.proposal.budget;
    case 'kpis':
      if (!project.kpiTargets) project.kpiTargets = [];
      return project.kpiTargets;
    case 'riskRegister':
      if (!project.proposal.riskRegister) project.proposal.riskRegister = [];
      return project.proposal.riskRegister;
    case 'contentPillars':
      if (!project.proposal.creativeStrategy) project.proposal.creativeStrategy = {};
      if (!project.proposal.creativeStrategy.contentPillars) project.proposal.creativeStrategy.contentPillars = [];
      return project.proposal.creativeStrategy.contentPillars;
  }
}

export function validateStructuralAdd(
  project: Project,
  col: StructuralCollectionKey,
  itemId: string | undefined,
  payload: Record<string, unknown> | undefined,
): { ok: boolean; error?: string; normalized?: Record<string, unknown> } {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: `Missing itemPayload for structural add on "${col}".` };
  }
  const arr = getCollectionArray(project, col);
  const rawId = (itemId || (typeof payload.id === 'string' ? payload.id : '')).trim();
  const id = rawId || mkId();

  if (arr.some((el) => el && String(el.id) === id)) {
    return { ok: false, error: `Duplicate ID "${id}" already exists in "${col}".` };
  }

  switch (col) {
    case 'deliverables': {
      const name = String(payload.name || '').trim();
      const qty = Number(payload.quantity);
      if (!name) return { ok: false, error: 'Deliverable requires a non-empty "name".' };
      if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: 'Deliverable requires a positive numeric "quantity".' };
      return {
        ok: true,
        normalized: {
          id,
          name,
          quantity: Math.round(qty),
          format: String(payload.format || payload.unit || 'item').trim(),
          specs: payload.specs ? String(payload.specs).trim() : '',
          channel: payload.channel ? String(payload.channel).trim() : '',
          deadline: payload.deadline ? String(payload.deadline).trim() : '',
          pic: payload.pic ? String(payload.pic).trim() : 'TBD',
          status: 'proposed',
        },
      };
    }
    case 'activities': {
      const name = String(payload.name || '').trim();
      if (!name) return { ok: false, error: 'Activity requires a non-empty "name".' };
      const deps = Array.isArray(payload.dependencies) ? payload.dependencies.map(String) : [];
      const validIds = new Set(arr.map((a) => String(a.id)));
      for (const depId of deps) {
        if (depId === id || !validIds.has(depId)) {
          return { ok: false, error: `Activity "${name}" references unknown/invalid dependency ID "${depId}".` };
        }
      }
      return {
        ok: true,
        normalized: {
          id,
          name,
          description: String(payload.description || '').trim(),
          deliverable: String(payload.deliverable || '').trim(),
          pic: String(payload.pic || 'TBD').trim(),
          startDate: String(payload.startDate || '').trim(),
          dueDate: String(payload.dueDate || payload.endDate || '').trim(),
          dependencies: deps,
          scheduleStatus: 'proposed',
        },
      };
    }
    case 'milestones': {
      const name = String(payload.name || '').trim();
      const date = String(payload.date || '').trim();
      if (!name) return { ok: false, error: 'Milestone requires a non-empty "name".' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { ok: false, error: `Milestone "${name}" requires a valid YYYY-MM-DD "date".` };
      }
      if (payload.relatedActivityId) {
        const actIds = new Set((project.proposal?.activities || []).map((a) => a.id));
        if (!actIds.has(String(payload.relatedActivityId))) {
          return { ok: false, error: `Milestone "${name}" references unknown relatedActivityId "${payload.relatedActivityId}".` };
        }
      }
      return {
        ok: true,
        normalized: {
          id,
          name,
          date,
          relatedActivityId: payload.relatedActivityId ? String(payload.relatedActivityId) : undefined,
          kind: payload.kind || 'other',
          scheduleStatus: 'proposed',
        },
      };
    }
    case 'budget': {
      const category = String(payload.category || '').trim();
      const description = String(payload.description || '').trim();
      const amount = Number(payload.amount);
      if (!category || !description) {
        return { ok: false, error: 'Budget item requires both "category" and "description".' };
      }
      if (!Number.isFinite(amount) || amount < 0) {
        return { ok: false, error: 'Budget item requires a non-negative numeric "amount".' };
      }
      return {
        ok: true,
        normalized: {
          id,
          category,
          description,
          amount: Math.round(amount),
          costType: payload.costType === 'known' || payload.costType === 'tbd' ? payload.costType : 'estimated',
          status: 'proposed',
        },
      };
    }
    case 'kpis': {
      const name = String(payload.name || '').trim();
      if (!name) return { ok: false, error: 'KPI requires a non-empty "name".' };
      return {
        ok: true,
        normalized: {
          id,
          name,
          category: payload.category || 'awareness',
          kpiGroup: payload.kpiGroup || 'marketing',
          target: payload.target != null && Number.isFinite(Number(payload.target)) ? Number(payload.target) : undefined,
          unit: String(payload.unit || '').trim(),
          baseline: payload.baseline ? String(payload.baseline).trim() : '',
          period: payload.period ? String(payload.period).trim() : '',
          method: payload.method ? String(payload.method).trim() : '',
          status: 'proposed',
        },
      };
    }
    case 'riskRegister': {
      const description = String(payload.description || '').trim();
      if (!description) return { ok: false, error: 'Risk item requires a non-empty "description".' };
      const validLvl = new Set(['low', 'medium', 'high']);
      return {
        ok: true,
        normalized: {
          id,
          description,
          probability: validLvl.has(String(payload.probability)) ? payload.probability : 'medium',
          impact: validLvl.has(String(payload.impact)) ? payload.impact : 'medium',
          mitigation: String(payload.mitigation || '').trim(),
          pic: String(payload.pic || 'TBD').trim(),
          status: payload.status === 'mitigated' || payload.status === 'closed' ? payload.status : 'open',
        },
      };
    }
    case 'contentPillars': {
      const name = String(payload.name || '').trim();
      const purpose = String(payload.purpose || '').trim();
      const keyMessage = String(payload.keyMessage || '').trim();
      if (!name || !purpose || !keyMessage) {
        return { ok: false, error: 'Content Pillar requires non-empty "name", "purpose", and "keyMessage".' };
      }
      const linkedIds = Array.isArray(payload.linkedDeliverableIds)
        ? payload.linkedDeliverableIds.map((x) => String(x).trim()).filter(Boolean)
        : [];
      const validDelivIds = new Set((project.proposal?.deliverables || []).map((d) => d.id));
      for (const dId of linkedIds) {
        if (!validDelivIds.has(dId)) {
          return {
            ok: false,
            error: `Content Pillar "${name}" references unknown/invalid deliverable ID "${dId}".`,
          };
        }
      }
      return {
        ok: true,
        normalized: {
          id,
          name,
          purpose,
          keyMessage,
          targetAudienceSegment: payload.targetAudienceSegment ? String(payload.targetAudienceSegment).trim() : undefined,
          channels: Array.isArray(payload.channels) ? payload.channels.map(String).filter(Boolean) : undefined,
          linkedDeliverableIds: linkedIds,
          // AI-generated pillars ALWAYS start as 'proposed' — never silently 'confirmed'
          status: 'proposed',
        },
      };
    }
  }
}

export function validateStructuralRemove(
  project: Project,
  col: StructuralCollectionKey,
  itemId: string | undefined,
): { ok: boolean; error?: string; existing?: Record<string, unknown> } {
  const id = (itemId || '').trim();
  if (!id) return { ok: false, error: `Missing itemId for structural remove on "${col}".` };
  const arr = getCollectionArray(project, col);
  const existing = arr.find((el) => el && String(el.id) === id);
  if (!existing) {
    return { ok: false, error: `Item ID "${id}" not found in "${col}".` };
  }

  // Prevent dangling references when removing a deliverable linked by Content Pillars
  if (col === 'deliverables') {
    const referencingPillars = (project.proposal?.creativeStrategy?.contentPillars || []).filter(
      (pl) => Array.isArray(pl.linkedDeliverableIds) && pl.linkedDeliverableIds.includes(id),
    );
    if (referencingPillars.length > 0) {
      return {
        ok: false,
        error: `Cannot remove deliverable "${existing.name}" because Content Pillar(s) ${referencingPillars.map((pl) => `"${pl.name}"`).join(', ')} reference it. Unlink the pillar relationship first.`,
      };
    }
  }

  // Prevent dangling references when removing an activity
  if (col === 'activities') {
    const dependentActs = (project.proposal?.activities || []).filter(
      (a) => a.id !== id && Array.isArray(a.dependencies) && a.dependencies.includes(id),
    );
    if (dependentActs.length > 0) {
      return {
        ok: false,
        error: `Cannot remove activity "${existing.name}" because ${dependentActs.map((a) => `"${a.name}"`).join(', ')} depend on it.`,
      };
    }
    const linkedMs = (project.proposal?.milestones || []).filter((m) => m.relatedActivityId === id);
    if (linkedMs.length > 0) {
      return {
        ok: false,
        error: `Cannot remove activity "${existing.name}" because milestone(s) ${linkedMs.map((m) => `"${m.name}"`).join(', ')} reference it.`,
      };
    }
  }

  return { ok: true, existing: deepClone(existing) };
}

function applyStructuralAddToProject(project: Project, col: StructuralCollectionKey, item: Record<string, unknown>) {
  const arr = getCollectionArray(project, col);
  arr.push(deepClone(item));
  if (col === 'milestones' && Array.isArray(project.milestones)) {
    project.milestones.push(deepClone(item) as any);
  }
  if (col === 'kpis' && Array.isArray(project.assessment?.kpis)) {
    project.assessment.kpis.push(deepClone(item) as any);
  }
}

function applyStructuralRemoveFromProject(project: Project, col: StructuralCollectionKey, itemId: string) {
  const arr = getCollectionArray(project, col);
  const idx = arr.findIndex((el) => el && String(el.id) === itemId);
  if (idx >= 0) arr.splice(idx, 1);
  if (col === 'milestones' && Array.isArray(project.milestones)) {
    const mIdx = project.milestones.findIndex((m) => m.id === itemId);
    if (mIdx >= 0) project.milestones.splice(mIdx, 1);
  }
  if (col === 'kpis' && Array.isArray(project.assessment?.kpis)) {
    const kIdx = project.assessment.kpis.findIndex((k) => k.id === itemId);
    if (kIdx >= 0) project.assessment.kpis.splice(kIdx, 1);
  }
}

/* ==================== ARAHKAN STRATEGIC ANCHOR PROTECTION ==================== */

export function detectArahkanAnchorTouch(
  project: Project,
  fieldPath: string,
  op: ChangeOperation = 'update',
  col?: StructuralCollectionKey,
  itemId?: string,
): { touches: boolean; reason?: string } {
  const ref = project.arahkanRef;
  if (!ref?.sessionId) return { touches: false };

  if (fieldPath === 'assessment.objective' && (project.assessment?.objective || '').trim()) {
    return {
      touches: true,
      reason: `Modifies protected ARAHKAN strategic objective ("${project.assessment.objective.slice(0, 80)}") approved from session "${ref.sessionTitle}".`,
    };
  }

  if (fieldPath.startsWith('arahkanRef')) {
    return {
      touches: true,
      reason: 'ARAHKAN provenance and decision history are immutable strategic records.',
    };
  }

  let kpiId: string | undefined;
  if (op === 'remove' && col === 'kpis' && itemId) {
    kpiId = itemId;
  } else {
    const kpiMatch = fieldPath.match(/^(?:kpiTargets|assessment\.kpis)\[id=([^\]]+)\]\.(target|name|unit|status)$/);
    if (kpiMatch) kpiId = kpiMatch[1];
  }

  if (kpiId) {
    const targetKpi =
      (project.kpiTargets || []).find((k) => k.id === kpiId) ||
      (project.assessment?.kpis || []).find((k) => k.id === kpiId);
    if (targetKpi) {
      const isConfirmedOrApproved =
        targetKpi.status === 'confirmed' ||
        targetKpi.authority === 'user_confirmed';
      if (isConfirmedOrApproved) {
        return {
          touches: true,
          reason: `${op === 'remove' ? 'Removes' : 'Modifies'} confirmed/approved ARAHKAN strategic KPI "${targetKpi.name}" (target: ${targetKpi.target ?? 'TBD'} ${targetKpi.unit || ''}).`,
        };
      }
    }
  }

  return { touches: false };
}

/* ==================== STAGE & CLONE VALIDATION (0 MUTATIONS) ==================== */

export interface StageChangeItemInput {
  op?: ChangeOperation;
  collection?: StructuralCollectionKey;
  itemId?: string;
  itemPayload?: Record<string, unknown>;
  section: ChangeProposalSection;
  fieldPath: string;
  label: string;
  afterValue: unknown;
  reason: string;
  evidence: string;
  expectedImpact: string;
}

export interface StageChangeSetInput {
  project: Project;
  kind: 'recommendation' | 'optimization' | 'direct_edit';
  title: string;
  summary: string;
  items: StageChangeItemInput[];
  lang?: Lang;
}

/**
 * Stages a ProposedChangeSet (supports update, add, remove) and validates it on a deep clone
 * using Workflow Core. Strictly READ-ONLY on `input.project` — zero mutations!
 */
export function stageAndValidateChangeSet(input: StageChangeSetInput): ProposedChangeSet {
  const { project, kind, title, summary, lang = 'id' } = input;
  const clone = deepClone(project);
  const validationNotes: string[] = [];
  const items: ProposedChangeItem[] = [];
  let requiresArahkanOverride = false;

  for (const raw of input.items) {
    const op: ChangeOperation = raw.op === 'add' || raw.op === 'remove' ? raw.op : 'update';

    // Mandatory Governance Gate (Monitoring Actuals & Human Approvals)
    const forb = checkForbiddenHumanControlledPath(raw.fieldPath);
    if (forb.forbidden) {
      validationNotes.push(forb.reason!);
      continue;
    }

    if (op === 'add') {
      if (!raw.collection) {
        validationNotes.push(`Skipped structural add without collection.`);
        continue;
      }
      const val = validateStructuralAdd(clone, raw.collection, raw.itemId, raw.itemPayload);
      if (!val.ok || !val.normalized) {
        validationNotes.push(`Validation failed (add ${raw.collection}): ${val.error}`);
        continue;
      }
      const newId = String(val.normalized.id);
      applyStructuralAddToProject(clone, raw.collection, val.normalized);
      items.push({
        id: mkId(),
        op: 'add',
        collection: raw.collection,
        itemId: newId,
        itemPayload: deepClone(val.normalized),
        selected: true,
        section: raw.section,
        fieldPath: `collection:${raw.collection}[id=${newId}]`,
        label: raw.label,
        beforeValue: null,
        afterValue: deepClone(val.normalized),
        beforeDisplay: '(baru / new item)',
        afterDisplay: formatFieldValueForDisplay(val.normalized),
        reason: raw.reason,
        evidence: raw.evidence,
        expectedImpact: raw.expectedImpact,
      });
      continue;
    }

    if (op === 'remove') {
      if (!raw.collection || !raw.itemId) {
        validationNotes.push(`Skipped structural remove without collection or itemId.`);
        continue;
      }
      const val = validateStructuralRemove(clone, raw.collection, raw.itemId);
      if (!val.ok || !val.existing) {
        validationNotes.push(`Validation failed (remove ${raw.collection}): ${val.error}`);
        continue;
      }
      const anchor = detectArahkanAnchorTouch(project, raw.fieldPath, 'remove', raw.collection, raw.itemId);
      if (anchor.touches) requiresArahkanOverride = true;

      applyStructuralRemoveFromProject(clone, raw.collection, raw.itemId);
      items.push({
        id: mkId(),
        op: 'remove',
        collection: raw.collection,
        itemId: raw.itemId,
        selected: true,
        section: raw.section,
        fieldPath: `collection:${raw.collection}[id=${raw.itemId}]`,
        label: raw.label,
        beforeValue: deepClone(val.existing),
        afterValue: null,
        beforeDisplay: formatFieldValueForDisplay(val.existing),
        afterDisplay: '(dihapus / removed)',
        reason: raw.reason,
        evidence: raw.evidence,
        expectedImpact: raw.expectedImpact,
        touchesArahkanAnchor: anchor.touches || undefined,
        arahkanAnchorReason: anchor.reason,
      });
      continue;
    }

    // Standard scalar/field update
    const normalizedPath = raw.fieldPath.replace(/^assessment\.targetAudience$/, 'assessment.audience');
    const beforeValue = readProjectField(project, normalizedPath);
    if (deepEqual(beforeValue, raw.afterValue)) {
      continue;
    }
    const anchor = detectArahkanAnchorTouch(project, normalizedPath, 'update');
    if (anchor.touches) requiresArahkanOverride = true;

    const written = writeProjectField(clone, normalizedPath, raw.afterValue);
    if (!written) {
      validationNotes.push(`Skipped invalid fieldPath or constraint failure on "${normalizedPath}".`);
      continue;
    }

    items.push({
      id: mkId(),
      op: 'update',
      selected: true,
      section: raw.section,
      fieldPath: normalizedPath,
      label: raw.label,
      beforeValue: deepClone(beforeValue),
      afterValue: deepClone(raw.afterValue),
      beforeDisplay: formatFieldValueForDisplay(beforeValue),
      afterDisplay: formatFieldValueForDisplay(raw.afterValue),
      reason: raw.reason,
      evidence: raw.evidence,
      expectedImpact: raw.expectedImpact,
      touchesArahkanAnchor: anchor.touches || undefined,
      arahkanAnchorReason: anchor.reason,
    });
  }

  // Budget ceiling / approved budget constraint check on clone
  const proposedTotal = (clone.proposal?.budget || []).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const ceiling = clone.approvedBudget ?? clone.proposal?.facts?.budgetCeiling;
  if (ceiling != null && ceiling > 0 && proposedTotal > ceiling) {
    validationNotes.push(
      lang === 'en'
        ? `Budget warning: Proposed total (Rp ${proposedTotal.toLocaleString('id-ID')}) exceeds approved/ceiling limit (Rp ${ceiling.toLocaleString('id-ID')}).`
        : `Peringatan anggaran: Total usulan (Rp ${proposedTotal.toLocaleString('id-ID')}) melebihi batas anggaran disetujui/plafon (Rp ${ceiling.toLocaleString('id-ID')}).`,
    );
  }

  // Re-run Workflow Core Preflight on the clone
  const pf = runPreflight({
    projectName: clone.name,
    projectOwner: clone.owner,
    assessment: clone.assessment,
    proposal: clone.proposal,
    referenceDate: clone.proposal.facts?.createdOn || todayISO(),
    lang,
    autoCorrections: clone.proposal.preflight?.autoCorrections,
  });

  const failCount = pf.checks.filter((c) => c.status === 'fail').length;
  const warnCount = pf.checks.filter((c) => c.status === 'warn').length;
  const passCount = pf.checks.filter((c) => c.status === 'pass').length;

  const touchesFinalizedDoc = isProjectDocumentFinal(project) || isApproved(project);
  if (touchesFinalizedDoc) {
    validationNotes.push(
      lang === 'en'
        ? 'This project is Approved/Finalized. Applying changes will trigger post-final change tracking and require re-approval for affected sections.'
        : 'Proyek ini berstatus Disetujui/Final. Menerapkan perubahan akan mencatat perubahan pasca-final dan memerlukan persetujuan ulang pada bagian terdampak.',
    );
  }
  if (requiresArahkanOverride) {
    validationNotes.push(
      lang === 'en'
        ? 'Contains changes touching protected ARAHKAN strategic anchors. Explicit authorization is required before applying.'
        : 'Mengandung perubahan pada jangkar strategis ARAHKAN yang dilindungi. Otorisasi eksplisit diperlukan sebelum menerapkan.',
    );
  }

  return {
    id: mkId(),
    projectId: project.id,
    companyId: project.companyId,
    kind,
    title,
    summary,
    items,
    validationPreview: {
      preflightReady: pf.ready,
      failCount,
      warnCount,
      passCount,
      notes: validationNotes,
    },
    requiresArahkanOverride,
    touchesFinalizedDoc,
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
}

/* ==================== APPLY PROPOSED CHANGE SET ==================== */

export interface ApplyProposalOptions {
  authorizeArahkanOverride?: boolean;
  authorizeFinalizedEdit?: boolean;
  authorizeBudgetOverCeiling?: boolean;
  /** Phase 4: Optional subset of item IDs approved by user (supports per-item approve/reject) */
  selectedItemIds?: string[];
  actor?: string;
  lang?: Lang;
}

export interface ApplyProposalResult {
  ok: boolean;
  error?: string;
  blockedBy?: 'isolation' | 'status' | 'empty' | 'forbidden_path' | 'validation' | 'arahkan_anchor' | 'finalized_doc' | 'budget_ceiling';
  nextProject?: Project;
  updatedProposal?: ProposedChangeSet;
  record?: AppliedChangeRecord;
  diff?: UpdateVerificationReport;
  postFinalChangedSections?: string[];
}

export function applyProposedChangeSet(
  project: Project,
  proposal: ProposedChangeSet,
  opts: ApplyProposalOptions = {},
): ApplyProposalResult {
  const lang = opts.lang || 'id';

  if (proposal.projectId !== project.id) {
    return {
      ok: false,
      blockedBy: 'isolation',
      error: `Proposal target project (${proposal.projectId}) does not match active project (${project.id}).`,
    };
  }
  if (proposal.companyId && project.companyId && proposal.companyId !== project.companyId) {
    return {
      ok: false,
      blockedBy: 'isolation',
      error: `Cross-company write blocked: proposal belongs to company ${proposal.companyId}, active project belongs to ${project.companyId}.`,
    };
  }
  if (proposal.status !== 'pending') {
    return {
      ok: false,
      blockedBy: 'status',
      error: `Proposal is already "${proposal.status}" and cannot be applied again.`,
    };
  }

  const selectedItems = opts.selectedItemIds
    ? proposal.items.filter((it) => opts.selectedItemIds!.includes(it.id))
    : proposal.items.filter((it) => it.selected !== false);

  if (selectedItems.length === 0) {
    return { ok: false, blockedBy: 'empty', error: 'No approved items selected to apply.' };
  }

  // Mandatory Governance check on every selected item
  for (const it of selectedItems) {
    const forb = checkForbiddenHumanControlledPath(it.fieldPath);
    if (forb.forbidden) {
      return { ok: false, blockedBy: 'forbidden_path', error: forb.reason };
    }
  }

  // ARAHKAN Strategic Anchor Guard (checked specifically against selected items)
  const hasAnchorTouch = selectedItems.some(
    (it) => it.touchesArahkanAnchor || detectArahkanAnchorTouch(project, it.fieldPath, it.op || 'update', it.collection, it.itemId).touches,
  );
  if (hasAnchorTouch && !opts.authorizeArahkanOverride) {
    return {
      ok: false,
      blockedBy: 'arahkan_anchor',
      error:
        lang === 'en'
          ? 'Blocked: Selected changes touch protected ARAHKAN strategic anchors. Explicit user authorization is required.'
          : 'Diblokir: Perubahan terpilih menyentuh jangkar strategis ARAHKAN yang dilindungi. Otorisasi eksplisit pengguna diperlukan.',
    };
  }

  // Finalized / Approved Document Guard
  const isFinalOrApproved = isProjectDocumentFinal(project) || isApproved(project);
  if (isFinalOrApproved && !opts.authorizeFinalizedEdit) {
    return {
      ok: false,
      blockedBy: 'finalized_doc',
      error:
        lang === 'en'
          ? 'Blocked: This project is Approved/Finalized. Explicit confirmation is required so post-final re-approval can be tracked.'
          : 'Diblokir: Proyek ini sudah Disetujui/Final. Konfirmasi eksplisit diperlukan agar pelacakan persetujuan ulang pasca-final tetap terjaga.',
    };
  }

  const beforeProject = deepClone(project);
  const nextProject = deepClone(project);
  const snapshots: AppliedChangeFieldSnapshot[] = [];

  for (const item of selectedItems) {
    const op: ChangeOperation = item.op || 'update';
    if (op === 'add' && item.collection && item.itemPayload) {
      const val = validateStructuralAdd(nextProject, item.collection, item.itemId, item.itemPayload);
      if (!val.ok || !val.normalized) {
        return { ok: false, blockedBy: 'validation', error: `Structural add failed: ${val.error}` };
      }
      applyStructuralAddToProject(nextProject, item.collection, val.normalized);
      snapshots.push({
        op: 'add',
        collection: item.collection,
        itemId: String(val.normalized.id),
        fieldPath: item.fieldPath,
        label: item.label,
        beforeValue: null,
        afterValue: deepClone(val.normalized),
        beforeDisplay: '(baru / new item)',
        afterDisplay: formatFieldValueForDisplay(val.normalized),
      });
    } else if (op === 'remove' && item.collection && item.itemId) {
      const val = validateStructuralRemove(nextProject, item.collection, item.itemId);
      if (!val.ok || !val.existing) {
        return { ok: false, blockedBy: 'validation', error: `Structural remove failed: ${val.error}` };
      }
      applyStructuralRemoveFromProject(nextProject, item.collection, item.itemId);
      snapshots.push({
        op: 'remove',
        collection: item.collection,
        itemId: item.itemId,
        fieldPath: item.fieldPath,
        label: item.label,
        beforeValue: deepClone(val.existing),
        afterValue: null,
        beforeDisplay: formatFieldValueForDisplay(val.existing),
        afterDisplay: '(dihapus / removed)',
      });
    } else {
      const liveBefore = readProjectField(nextProject, item.fieldPath);
      const written = writeProjectField(nextProject, item.fieldPath, item.afterValue);
      if (written && !deepEqual(liveBefore, item.afterValue)) {
        snapshots.push({
          op: 'update',
          fieldPath: item.fieldPath,
          label: item.label,
          beforeValue: deepClone(liveBefore),
          afterValue: deepClone(item.afterValue),
          beforeDisplay: formatFieldValueForDisplay(liveBefore),
          afterDisplay: formatFieldValueForDisplay(item.afterValue),
        });
      }
    }
  }

  // Budget ceiling constraint check
  const nextTotal = (nextProject.proposal?.budget || []).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const ceiling = nextProject.approvedBudget ?? nextProject.proposal?.facts?.budgetCeiling;
  if (ceiling != null && ceiling > 0 && nextTotal > ceiling && !opts.authorizeBudgetOverCeiling) {
    return {
      ok: false,
      blockedBy: 'budget_ceiling',
      error:
        lang === 'en'
          ? `Blocked: Updated budget total (Rp ${nextTotal.toLocaleString('id-ID')}) exceeds approved/ceiling limit (Rp ${ceiling.toLocaleString('id-ID')}).`
          : `Diblokir: Total anggaran baru (Rp ${nextTotal.toLocaleString('id-ID')}) melebihi plafon/anggaran disetujui (Rp ${ceiling.toLocaleString('id-ID')}).`,
    };
  }

  // Always preserve ARAHKAN provenance verbatim
  if (beforeProject.arahkanRef) {
    nextProject.arahkanRef = deepClone(beforeProject.arahkanRef);
  }

  nextProject.proposal.preflight = runPreflight({
    projectName: nextProject.name,
    projectOwner: nextProject.owner,
    assessment: nextProject.assessment,
    proposal: nextProject.proposal,
    referenceDate: nextProject.proposal.facts?.createdOn || todayISO(),
    lang,
    autoCorrections: nextProject.proposal.preflight?.autoCorrections,
  });

  const faSummary = getFinalApprovalSummary(nextProject);
  const postFinalChangedSections = faSummary.postFinalChangedSections || [];

  const diff = verifyProjectUpdates(beforeProject, nextProject, lang);
  const nowIso = new Date().toISOString();
  const recordId = mkId();
  const hasAdd = snapshots.some((s) => s.op === 'add');
  const hasRemove = snapshots.some((s) => s.op === 'remove');
  const source: AppliedChangeSource =
    proposal.kind === 'direct_edit'
      ? 'direct_edit'
      : hasAdd && !hasRemove && snapshots.every((s) => s.op === 'add')
        ? 'structural_add'
        : hasRemove && !hasAdd && snapshots.every((s) => s.op === 'remove')
          ? 'structural_remove'
          : 'staged_proposal';

  const summaryEn = `Workflow Agent applied "${proposal.title}" (${snapshots.map((s) => s.label).join(', ')})${
    hasAnchorTouch ? ' [ARAHKAN override authorized]' : ''
  }${postFinalChangedSections.length ? ` [Post-final re-approval needed: ${postFinalChangedSections.join(', ')}]` : ''}`;
  const summaryId = `Workflow Agent menerapkan "${proposal.title}" (${snapshots.map((s) => s.label).join(', ')})${
    hasAnchorTouch ? ' [Otorisasi perubahan ARAHKAN disetujui]' : ''
  }${postFinalChangedSections.length ? ` [Perlu persetujuan ulang pasca-final: ${postFinalChangedSections.join(', ')}]` : ''}`;

  nextProject.history = [
    ...(nextProject.history || []),
    {
      id: mkId(),
      ts: nowIso,
      text: { en: summaryEn, id: summaryId },
    },
  ];

  const record: AppliedChangeRecord = {
    id: recordId,
    proposalId: proposal.id,
    projectId: project.id,
    companyId: project.companyId,
    source,
    appliedAt: nowIso,
    summary: lang === 'en' ? summaryEn : summaryId,
    fieldSnapshots: snapshots,
    status: 'applied',
    postFinalReapprovalTriggered: postFinalChangedSections.length > 0,
  };

  const updatedProposal: ProposedChangeSet = {
    ...proposal,
    items: proposal.items.map((it) => ({
      ...it,
      selected: selectedItems.some((s) => s.id === it.id),
    })),
    status: 'applied',
    appliedAt: nowIso,
    appliedChangeRecordId: recordId,
  };

  return {
    ok: true,
    nextProject,
    updatedProposal,
    record,
    diff,
    postFinalChangedSections,
  };
}

export function rejectProposedChangeSet(
  proposal: ProposedChangeSet,
  reason?: string,
): ProposedChangeSet {
  return {
    ...proposal,
    status: 'rejected',
    rejectedAt: new Date().toISOString(),
    rejectReason: reason?.trim() || undefined,
  };
}

/* ==================== PHASE 4: UNIFIED FLOW B APPLIED CHANGE RECORD BUILDER ==================== */

const TRACKED_SCALAR_PATHS: Array<{ path: string; label: string }> = [
  { path: 'owner', label: 'Project Lead / Owner' },
  { path: 'description', label: 'Project Description' },
  { path: 'assessment.background', label: 'Background' },
  { path: 'assessment.problem', label: 'Problem' },
  { path: 'assessment.objective', label: 'Objective' },
  { path: 'assessment.audience', label: 'Target Audience' },
  { path: 'assessment.outcome', label: 'Expected Outcome' },
  { path: 'assessment.includedScope', label: 'Included Scope' },
  { path: 'assessment.excludedScope', label: 'Excluded Scope' },
  { path: 'assessment.swot.strengths', label: 'SWOT Strengths' },
  { path: 'assessment.swot.weaknesses', label: 'SWOT Weaknesses' },
  { path: 'assessment.swot.opportunities', label: 'SWOT Opportunities' },
  { path: 'assessment.swot.threats', label: 'SWOT Threats' },
  { path: 'proposal.approach', label: 'Strategy Approach' },
  { path: 'proposal.rationale', label: 'Strategy Rationale' },
  { path: 'proposal.startDate', label: 'Project Start Date' },
  { path: 'proposal.endDate', label: 'Project End Date' },
];

const TRACKED_COLLECTIONS: Array<{ col: StructuralCollectionKey; label: string }> = [
  { col: 'deliverables', label: 'Deliverable' },
  { col: 'activities', label: 'Activity' },
  { col: 'milestones', label: 'Milestone' },
  { col: 'budget', label: 'Budget Item' },
  { col: 'kpis', label: 'KPI' },
  { col: 'riskRegister', label: 'Risk' },
  { col: 'contentPillars', label: 'Content Pillar' },
];

/**
 * Phase 4 P1: Generates a unified, reversible `AppliedChangeRecord` (`source: 'flow_b'`)
 * by comparing canonical scalar fields and entity collections BEFORE vs AFTER a Flow B mutation.
 * Enables conflict-aware Undo for legacy Flow B edits without rewriting Flow B.
 */
export function buildFlowBAppliedChangeRecord(
  beforeProject: Project,
  afterProject: Project,
  summary: string,
  lang: Lang = 'id',
): AppliedChangeRecord | undefined {
  const snapshots: AppliedChangeFieldSnapshot[] = [];

  for (const f of TRACKED_SCALAR_PATHS) {
    const bVal = readProjectField(beforeProject, f.path);
    const aVal = readProjectField(afterProject, f.path);
    if (!deepEqual(bVal, aVal)) {
      snapshots.push({
        op: 'update',
        fieldPath: f.path,
        label: f.label,
        beforeValue: deepClone(bVal),
        afterValue: deepClone(aVal),
        beforeDisplay: formatFieldValueForDisplay(bVal),
        afterDisplay: formatFieldValueForDisplay(aVal),
      });
    }
  }

  for (const { col, label } of TRACKED_COLLECTIONS) {
    const bArr = getCollectionArray(deepClone(beforeProject), col);
    const aArr = getCollectionArray(deepClone(afterProject), col);
    const bMap = new Map(bArr.map((x) => [String(x.id), x]));
    const aMap = new Map(aArr.map((x) => [String(x.id), x]));

    // Added items
    for (const [id, item] of aMap.entries()) {
      if (!bMap.has(id)) {
        snapshots.push({
          op: 'add',
          collection: col,
          itemId: id,
          fieldPath: `collection:${col}[id=${id}]`,
          label: `Add ${label}: ${item.name || item.description || id}`,
          beforeValue: null,
          afterValue: deepClone(item),
          beforeDisplay: '(baru / new item)',
          afterDisplay: formatFieldValueForDisplay(item),
        });
      }
    }
    // Removed items
    for (const [id, item] of bMap.entries()) {
      if (!aMap.has(id)) {
        snapshots.push({
          op: 'remove',
          collection: col,
          itemId: id,
          fieldPath: `collection:${col}[id=${id}]`,
          label: `Remove ${label}: ${item.name || item.description || id}`,
          beforeValue: deepClone(item),
          afterValue: null,
          beforeDisplay: formatFieldValueForDisplay(item),
          afterDisplay: '(dihapus / removed)',
        });
      }
    }
    // Updated items (field-level diff on matching IDs)
    for (const [id, aItem] of aMap.entries()) {
      const bItem = bMap.get(id);
      if (!bItem || deepEqual(bItem, aItem)) continue;
      const keys = Array.from(new Set([...Object.keys(bItem), ...Object.keys(aItem)]));
      const colPrefix =
        col === 'kpis'
          ? 'kpiTargets'
          : col === 'contentPillars'
            ? 'proposal.creativeStrategy.contentPillars'
            : `proposal.${col}`;
      for (const k of keys) {
        if (k === 'id' || k === 'editedBy') continue;
        if (!deepEqual(bItem[k], aItem[k])) {
          snapshots.push({
            op: 'update',
            fieldPath: `${colPrefix}[id=${id}].${k}`,
            label: `${label} (${aItem.name || aItem.description || id}) · ${k}`,
            beforeValue: deepClone(bItem[k]),
            afterValue: deepClone(aItem[k]),
            beforeDisplay: formatFieldValueForDisplay(bItem[k]),
            afterDisplay: formatFieldValueForDisplay(aItem[k]),
          });
        }
      }
    }
  }

  if (snapshots.length === 0) return undefined;

  const fa = getFinalApprovalSummary(afterProject);
  return {
    id: mkId(),
    projectId: afterProject.id,
    companyId: afterProject.companyId,
    source: 'flow_b',
    appliedAt: new Date().toISOString(),
    summary: summary || (lang === 'en' ? `Flow B update (${snapshots.length} change(s))` : `Pembaruan Flow B (${snapshots.length} perubahan)`),
    fieldSnapshots: snapshots,
    status: 'applied',
    postFinalReapprovalTriggered: (fa.postFinalChangedSections || []).length > 0,
  };
}

/* ==================== SAFE ROLLBACK WITH CONFLICT DETECTION ==================== */

export interface RollbackConflict {
  fieldPath: string;
  label: string;
  expectedAfterDisplay: string;
  currentActualDisplay: string;
}

export interface RollbackResult {
  ok: boolean;
  error?: string;
  conflicts?: RollbackConflict[];
  nextProject?: Project;
  updatedRecord?: AppliedChangeRecord;
}

/**
 * Safely rolls back an agent-applied change record (supports update, structural add, structural remove):
 * - Update: refuses if live field !== snap.afterValue.
 * - Add: refuses if added item was independently modified, removed, or is now referenced by another activity/milestone.
 * - Remove: refuses if an item with the same ID now exists, or if restoring an activity/milestone would create broken dependencies.
 * - Preserves all subsequent user edits to unrelated fields/items.
 * - Re-runs Workflow Core Preflight and appends a new Rollback history event.
 */
export function rollbackAppliedChange(
  currentProject: Project,
  record: AppliedChangeRecord,
  lang: Lang = 'id',
): RollbackResult {
  if (record.projectId !== currentProject.id) {
    return {
      ok: false,
      error: `Rollback target mismatch: record belongs to project ${record.projectId}, current project is ${currentProject.id}.`,
    };
  }
  if (record.companyId && currentProject.companyId && record.companyId !== currentProject.companyId) {
    return {
      ok: false,
      error: `Cross-company rollback blocked (${record.companyId} !== ${currentProject.companyId}).`,
    };
  }
  if (record.status === 'rolled_back') {
    return {
      ok: false,
      error: lang === 'en' ? 'This change has already been rolled back.' : 'Perubahan ini sudah di-rollback sebelumnya.',
    };
  }

  const conflicts: RollbackConflict[] = [];
  const rollingBackAddedIds = new Set(
    record.fieldSnapshots.filter((s) => s.op === 'add' && s.itemId).map((s) => s.itemId!),
  );

  for (const snap of record.fieldSnapshots) {
    const op: ChangeOperation = snap.op || 'update';

    if (op === 'add' && snap.collection && snap.itemId) {
      const arr = getCollectionArray(deepClone(currentProject), snap.collection);
      const liveItem = arr.find((el) => el && String(el.id) === snap.itemId);
      if (!liveItem) {
        conflicts.push({
          fieldPath: snap.fieldPath,
          label: snap.label,
          expectedAfterDisplay: snap.afterDisplay,
          currentActualDisplay: '(already removed)',
        });
        continue;
      }
      if (!deepEqual(liveItem, snap.afterValue)) {
        conflicts.push({
          fieldPath: snap.fieldPath,
          label: snap.label,
          expectedAfterDisplay: snap.afterDisplay,
          currentActualDisplay: formatFieldValueForDisplay(liveItem),
        });
        continue;
      }
      // Check conflicting references if undoing an added activity (excluding sibling items being rolled back together)
      if (snap.collection === 'activities') {
        const depBy = (currentProject.proposal?.activities || []).filter(
          (a) =>
            a.id !== snap.itemId &&
            !rollingBackAddedIds.has(a.id) &&
            Array.isArray(a.dependencies) &&
            a.dependencies.includes(snap.itemId!),
        );
        const msBy = (currentProject.proposal?.milestones || []).filter(
          (m) => m.relatedActivityId === snap.itemId && !rollingBackAddedIds.has(m.id),
        );
        if (depBy.length > 0 || msBy.length > 0) {
          conflicts.push({
            fieldPath: snap.fieldPath,
            label: snap.label,
            expectedAfterDisplay: 'Unreferenced added activity',
            currentActualDisplay: `Referenced by ${[...depBy.map((a) => a.name), ...msBy.map((m) => m.name)].join(', ')}`,
          });
        }
      }
    } else if (op === 'remove' && snap.collection && snap.itemId) {
      const arr = getCollectionArray(deepClone(currentProject), snap.collection);
      const existing = arr.find((el) => el && String(el.id) === snap.itemId);
      if (existing) {
        conflicts.push({
          fieldPath: snap.fieldPath,
          label: snap.label,
          expectedAfterDisplay: '(removed)',
          currentActualDisplay: `ID "${snap.itemId}" now exists again`,
        });
        continue;
      }
      // Check that restoring an activity/milestone does not create broken references
      const beforeObj = snap.beforeValue as Record<string, unknown> | null;
      if (snap.collection === 'activities' && beforeObj && Array.isArray(beforeObj.dependencies)) {
        const currentActIds = new Set((currentProject.proposal?.activities || []).map((a) => a.id));
        const missingDeps = beforeObj.dependencies.filter((d) => !currentActIds.has(String(d)));
        if (missingDeps.length > 0) {
          conflicts.push({
            fieldPath: snap.fieldPath,
            label: snap.label,
            expectedAfterDisplay: 'Valid activity dependencies',
            currentActualDisplay: `Missing dependency ID(s): ${missingDeps.join(', ')}`,
          });
        }
      }
      if (snap.collection === 'milestones' && beforeObj?.relatedActivityId) {
        const currentActIds = new Set((currentProject.proposal?.activities || []).map((a) => a.id));
        if (!currentActIds.has(String(beforeObj.relatedActivityId))) {
          conflicts.push({
            fieldPath: snap.fieldPath,
            label: snap.label,
            expectedAfterDisplay: `Activity ${beforeObj.relatedActivityId}`,
            currentActualDisplay: 'Referenced activity no longer exists',
          });
        }
      }
      if (snap.collection === 'contentPillars' && beforeObj && Array.isArray(beforeObj.linkedDeliverableIds)) {
        const currentDelivIds = new Set((currentProject.proposal?.deliverables || []).map((d) => d.id));
        const missingDelivs = beforeObj.linkedDeliverableIds.filter((d) => !currentDelivIds.has(String(d)));
        if (missingDelivs.length > 0) {
          conflicts.push({
            fieldPath: snap.fieldPath,
            label: snap.label,
            expectedAfterDisplay: 'Valid linked deliverables',
            currentActualDisplay: `Missing deliverable ID(s): ${missingDelivs.join(', ')}`,
          });
        }
      }
    } else {
      const liveVal = readProjectField(currentProject, snap.fieldPath);
      if (!deepEqual(liveVal, snap.afterValue)) {
        conflicts.push({
          fieldPath: snap.fieldPath,
          label: snap.label,
          expectedAfterDisplay: snap.afterDisplay,
          currentActualDisplay: formatFieldValueForDisplay(liveVal),
        });
      }
    }
  }

  if (conflicts.length > 0) {
    const list = conflicts
      .map((c) => `${c.label} (expected "${c.expectedAfterDisplay}", now "${c.currentActualDisplay}")`)
      .join('; ');
    return {
      ok: false,
      conflicts,
      error:
        lang === 'en'
          ? `Unsafe rollback refused: ${conflicts.length} conflict(s) detected (${list}). Newer project data was preserved.`
          : `Rollback ditolak demi keamanan data: terdeteksi ${conflicts.length} konflik (${list}). Data proyek terbaru tetap dipertahankan.`,
    };
  }

  // Safe to roll back: reverse operations in reverse order so dependencies stay intact
  const nextProject = deepClone(currentProject);
  for (let i = record.fieldSnapshots.length - 1; i >= 0; i--) {
    const snap = record.fieldSnapshots[i];
    const op: ChangeOperation = snap.op || 'update';
    if (op === 'add' && snap.collection && snap.itemId) {
      applyStructuralRemoveFromProject(nextProject, snap.collection, snap.itemId);
    } else if (op === 'remove' && snap.collection && snap.beforeValue && typeof snap.beforeValue === 'object') {
      applyStructuralAddToProject(nextProject, snap.collection, snap.beforeValue as Record<string, unknown>);
    } else {
      writeProjectField(nextProject, snap.fieldPath, snap.beforeValue);
    }
  }

  nextProject.proposal.preflight = runPreflight({
    projectName: nextProject.name,
    projectOwner: nextProject.owner,
    assessment: nextProject.assessment,
    proposal: nextProject.proposal,
    referenceDate: nextProject.proposal.facts?.createdOn || todayISO(),
    lang,
    autoCorrections: nextProject.proposal.preflight?.autoCorrections,
  });

  const nowIso = new Date().toISOString();
  const fieldsStr = record.fieldSnapshots.map((s) => s.label).join(', ');
  nextProject.history = [
    ...(nextProject.history || []),
    {
      id: mkId(),
      ts: nowIso,
      text: {
        en: `Rollback applied: restored ${fieldsStr} to pre-change state.`,
        id: `Rollback diterapkan: mengembalikan ${fieldsStr} ke kondisi sebelum perubahan.`,
      },
    },
  ];

  return {
    ok: true,
    nextProject,
    updatedRecord: {
      ...record,
      status: 'rolled_back',
      rolledBackAt: nowIso,
    },
  };
}
