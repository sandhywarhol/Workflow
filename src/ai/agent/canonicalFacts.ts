import {
  BudgetItem,
  DataStatus,
  FieldChangeRecord,
  FieldEditor,
  KeyDateKey,
  Kpi,
  KpiCategory,
  Milestone,
  PlanActivity,
  Project,
  ProjectFacts,
  SwotAnalysis,
} from '../../types';
import { ExtractedFacts, emptyFacts } from './facts';
import { sanitizeBudget, sanitizeKpis } from './validator';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

function inferKpiCategorySimple(k: Kpi): KpiCategory {
  if (k.category) return k.category;
  const n = (k.name || '').toLowerCase();
  if (/deliverable|output|jumlah|video|reels|foto|photograph|poster|aset|materi/.test(n)) return 'deliverable';
  if (/view|reach|impression|awareness|jangkauan|tayang/.test(n)) return 'awareness';
  if (/engagement|like|comment|share|retention|interaksi/.test(n)) return 'engagement';
  if (/publish|channel|distribusi|platform|upload/.test(n)) return 'distribution';
  if (/shoot|syuting|produksi|jadwal|tepat\s*waktu|on[- ]?time|budget|anggaran/.test(n)) return 'production';
  return 'business';
}

function activityRoleOf(name: string): 'prep' | 'shoot' | 'post' | 'review' | 'delivery' | 'publish' | 'extra' {
  const n = (name || '').toLowerCase();
  if (/final\s+asset\s+delivery|handover|serah\s+terima/.test(n)) return 'delivery';
  if (/post[- ]?prod|editing|pasca|\bedit\b/.test(n)) return 'post';
  if (/review|approval|revisi|persetujuan/.test(n)) return 'review';
  if (/publish|publikasi|distribusi|launch|tayang|upload|posting/.test(n)) return 'publish';
  if (/pre[- ]?prod|persiapan|brainstorm|riset|research|konsep|script|naskah|planning|perencanaan/.test(n)) return 'prep';
  if (/shoot|syuting|produksi|production|pengambilan/.test(n)) return 'shoot';
  return 'extra';
}

function splitObjectiveLines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length >= 2);
}

/**
 * Non-destructive canonical fact initializer for both new and legacy projects (projects created
 * before `proposal.facts` or `fieldProvenance` existed). Never discards existing project data.
 */
export function ensureCanonicalFacts(project: Project, referenceDate?: string): ProjectFacts {
  const refDate = referenceDate || project.createdAt?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  if (!project.proposal.facts) {
    const f = emptyFacts(refDate);
    if (project.name?.trim()) f.projectTitle = project.name.trim();
    if (project.owner?.trim()) f.projectOwner = project.owner.trim();
    if (project.assessment.background?.trim()) {
      f.productSummary = project.assessment.background.trim();
      f.businessContext = project.assessment.background.trim();
    }
    if (project.assessment.problem?.trim()) f.problemStatement = project.assessment.problem.trim();
    if (project.assessment.objective?.trim()) {
      const objs = splitObjectiveLines(project.assessment.objective);
      if (objs.length) f.objectivesList = objs;
    }
    if (project.assessment.audience?.trim() && !/proposed|needs_confirmation|\btbd\b/i.test(project.assessment.audience)) {
      f.targetAudience = project.assessment.audience.trim();
    }
    if (project.assessment.outcome?.trim()) f.expectedOutcome = project.assessment.outcome.trim();
    if (project.assessment.includedScope?.trim()) f.includedScope = project.assessment.includedScope.trim();
    if (project.assessment.excludedScope?.trim()) f.excludedScope = project.assessment.excludedScope.trim();
    if (project.assessment.swot) f.swot = { ...project.assessment.swot };
    if (project.proposal.approach?.trim()) f.strategicApproach = project.proposal.approach.trim();
    if (project.proposal.rationale?.trim()) f.strategicRationale = project.proposal.rationale.trim();
    if (project.proposal.startDate) f.keyDates.projectStart = project.proposal.startDate;
    project.proposal.facts = f;
  }
  const facts = project.proposal.facts;
  if (!facts.fieldProvenance) facts.fieldProvenance = {};
  if (!facts.fieldChangeHistory) facts.fieldChangeHistory = [];
  if (!facts.keyDates) facts.keyDates = {};
  if (!facts.assignments) facts.assignments = [];
  if (!facts.talents) facts.talents = [];
  if (!facts.channels) facts.channels = [];
  if (!facts.equipment) facts.equipment = [];
  if (!facts.notes) facts.notes = [];
  if (!facts.clarifications) facts.clarifications = [];
  if (!facts.changeLog) facts.changeLog = [];
  return facts;
}

export function recordCanonicalUserEdit(
  facts: ProjectFacts,
  field: string,
  previousValue: string,
  newValue: string,
  opts?: {
    projectId?: string;
    sessionId?: string;
    dataType?: string;
    source?: string;
    sourceType?: 'user_manual_edit' | 'user_update' | 'user_brief';
    sourceOfChange?: FieldChangeRecord['sourceOfChange'];
    editedBy?: FieldEditor;
    now?: string;
  },
): void {
  const now = opts?.now || new Date().toISOString();
  const editedBy: FieldEditor = opts?.editedBy || 'user';
  const sourceType = opts?.sourceType || 'user_manual_edit';
  const sourceOfChange: FieldChangeRecord['sourceOfChange'] = opts?.sourceOfChange || 'user_manual_edit';
  const sourceLabel =
    opts?.source ||
    (sourceType === 'user_manual_edit' ? 'Manual UI Edit' : sourceType === 'user_brief' ? 'User Brief' : 'User Update');

  if (!facts.fieldProvenance) facts.fieldProvenance = {};
  if (!facts.fieldChangeHistory) facts.fieldChangeHistory = [];

  if (previousValue !== newValue) {
    facts.fieldChangeHistory.push({
      id: newId(),
      field,
      previousValue: previousValue || '(empty)',
      newValue: newValue || '(empty)',
      sourceOfChange,
      timestamp: now,
      confirmationStatus: 'confirmed',
      editedBy,
    });
  }

  facts.fieldProvenance[field] = {
    value: newValue,
    dataType: opts?.dataType || 'string',
    source: sourceLabel,
    sourceProjectId: opts?.projectId,
    sourceSessionId: opts?.sessionId,
    updatedAt: now,
    confirmedAt: now,
    editedBy,
    sourceType,
    authority: 'user_confirmed',
    status: 'confirmed',
  };
}

export function isFieldUserConfirmed(facts: ProjectFacts | undefined, ...fieldKeys: string[]): boolean {
  if (!facts?.fieldProvenance) return false;
  return fieldKeys.some((k) => {
    const entry = facts.fieldProvenance![k];
    return Boolean(entry && (entry.authority === 'user_confirmed' || entry.editedBy === 'user'));
  });
}

export function isFieldManuallyEditedByUser(facts: ProjectFacts | undefined, ...fieldKeys: string[]): boolean {
  if (!facts?.fieldProvenance) return false;
  return fieldKeys.some((k) => {
    const entry = facts.fieldProvenance![k];
    return Boolean(
      entry &&
        entry.authority === 'user_confirmed' &&
        (entry.editedBy === 'user' || entry.sourceType === 'user_manual_edit'),
    );
  });
}

/**
 * Synchronizes every manual UI edit from `before` -> `after` into the canonical fact store
 * (`after.proposal.facts`) with `authority: 'user_confirmed'` and `editedBy: 'user'`.
 *
 * Covers Core, Assessment (background, problem, objective, audience, outcome, includedScope,
 * excludedScope, SWOT, KPIs), and Proposal (approach, rationale, activities, timeline dates,
 * milestones, budget). Idempotent and non-destructive for legacy projects.
 */
export function syncManualProjectEditsToCanonicalFacts(
  before: Project,
  after: Project,
  opts?: { now?: string; source?: string },
): string[] {
  const now = opts?.now || new Date().toISOString();
  const changedFields: string[] = [];

  const ensureFacts = () => ensureCanonicalFacts(after);
  const record = (field: string, prevVal: string, nextVal: string, dataType = 'string') => {
    const f = ensureFacts();
    recordCanonicalUserEdit(f, field, prevVal, nextVal, {
      projectId: after.id,
      dataType,
      source: opts?.source || 'Manual UI Edit',
      sourceType: 'user_manual_edit',
      sourceOfChange: 'user_manual_edit',
      editedBy: 'user',
      now,
    });
    changedFields.push(field);
  };

  /* ---- 1. Core fields ---- */
  if (before.name !== after.name) {
    const f = ensureFacts();
    f.projectTitle = after.name.trim();
    record('projectTitle', before.name, after.name.trim());
  }
  if (before.owner !== after.owner) {
    const f = ensureFacts();
    f.projectOwner = after.owner.trim();
    record('projectOwner', before.owner, after.owner.trim());
  }

  /* ---- 2. Assessment fields ---- */
  if (before.assessment.background !== after.assessment.background) {
    const f = ensureFacts();
    const val = after.assessment.background.trim();
    f.productSummary = val;
    f.businessContext = val;
    record('assessment.background', before.assessment.background, val, 'text');
    record('productSummary', before.assessment.background, val, 'text');
    record('businessContext', before.assessment.background, val, 'text');
  }
  if (before.assessment.problem !== after.assessment.problem) {
    const f = ensureFacts();
    const val = after.assessment.problem.trim();
    f.problemStatement = val;
    record('assessment.problem', before.assessment.problem, val, 'text');
  }
  if (before.assessment.objective !== after.assessment.objective) {
    const f = ensureFacts();
    const val = after.assessment.objective.trim();
    f.objectivesList = splitObjectiveLines(val);
    record('assessment.objective', before.assessment.objective, val, 'text');
    record('objectivesList', before.assessment.objective, `${f.objectivesList.length} objectives`, 'array');
  }
  if (before.assessment.audience !== after.assessment.audience) {
    const f = ensureFacts();
    const val = after.assessment.audience.trim();
    f.targetAudience = val;
    record('assessment.audience', before.assessment.audience, val, 'text');
    record('targetAudience', before.assessment.audience, val, 'text');
  }
  if (before.assessment.outcome !== after.assessment.outcome) {
    const f = ensureFacts();
    const val = after.assessment.outcome.trim();
    f.expectedOutcome = val;
    record('assessment.outcome', before.assessment.outcome, val, 'text');
  }
  if (before.assessment.includedScope !== after.assessment.includedScope) {
    const f = ensureFacts();
    const val = after.assessment.includedScope.trim();
    f.includedScope = val;
    record('assessment.includedScope', before.assessment.includedScope, val, 'text');
  }
  if (before.assessment.excludedScope !== after.assessment.excludedScope) {
    const f = ensureFacts();
    const val = after.assessment.excludedScope.trim();
    f.excludedScope = val;
    record('assessment.excludedScope', before.assessment.excludedScope, val, 'text');
  }

  const swotKeys: (keyof SwotAnalysis)[] = ['strengths', 'weaknesses', 'opportunities', 'threats'];
  for (const sk of swotKeys) {
    const prevS = before.assessment.swot?.[sk] || '';
    const nextS = after.assessment.swot?.[sk] || '';
    if (prevS !== nextS) {
      const f = ensureFacts();
      f.swot = {
        strengths: after.assessment.swot?.strengths || '',
        weaknesses: after.assessment.swot?.weaknesses || '',
        opportunities: after.assessment.swot?.opportunities || '',
        threats: after.assessment.swot?.threats || '',
      };
      record(`assessment.swot.${sk}`, prevS, nextS, 'text');
    }
  }

  /* ---- 3. KPIs ---- */
  if (JSON.stringify(before.assessment.kpis) !== JSON.stringify(after.assessment.kpis)) {
    const f = ensureFacts();
    const prevById = new Map(before.assessment.kpis.map((k) => [k.id, k]));
    after.assessment.kpis = after.assessment.kpis.map((k) => {
      const prev = prevById.get(k.id);
      const changed = !prev || JSON.stringify(prev) !== JSON.stringify(k);
      if (!changed) return k;
      const hasTarget = k.target != null && !Number.isNaN(k.target);
      return {
        ...k,
        category: k.category || inferKpiCategorySimple(k),
        editedBy: 'user' as const,
        authority: hasTarget ? ('user_confirmed' as const) : ('needs_confirmation' as const),
        status: hasTarget ? ('confirmed' as const) : ('needs_confirmation' as const),
        confirmedAt: hasTarget ? k.confirmedAt || now : undefined,
      };
    });
    // Sync canonical kpiSpecs to reflect user's authoritative KPI list (prevents resurrecting deleted KPIs or reverting targets)
    f.kpiSpecs = after.assessment.kpis
      .filter((k) => k.name.trim().length > 0 && (k.authority === 'user_confirmed' || k.editedBy === 'user'))
      .map((k) => ({
        name: k.name.trim(),
        target: k.target,
        unit: k.unit || '',
        category: k.category || inferKpiCategorySimple(k),
        method: k.method || k.dataSource || undefined,
        period: k.period,
        pic: k.pic,
      }));
    f.kpiTargetsNote = f.kpiSpecs
      .map((k) => `${k.name}: ${k.target !== undefined ? `${k.target} ${k.unit}` : 'TBD'}`)
      .join('; ');
    record(
      'assessment.kpis',
      `${before.assessment.kpis.length} KPIs`,
      `${after.assessment.kpis.length} KPIs`,
      'array',
    );
  }

  /* ---- 4. Proposal Strategy ---- */
  if (before.proposal.approach !== after.proposal.approach) {
    const f = ensureFacts();
    const val = after.proposal.approach.trim();
    f.strategicApproach = val;
    record('proposal.approach', before.proposal.approach, val, 'text');
  }
  if (before.proposal.rationale !== after.proposal.rationale) {
    const f = ensureFacts();
    const val = after.proposal.rationale.trim();
    f.strategicRationale = val;
    record('proposal.rationale', before.proposal.rationale, val, 'text');
  }

  /* ---- 5. Proposal Timeline Dates ---- */
  if (before.proposal.startDate !== after.proposal.startDate && after.proposal.startDate) {
    const f = ensureFacts();
    f.keyDates.projectStart = after.proposal.startDate;
    record('keyDates.projectStart', before.proposal.startDate || '', after.proposal.startDate, 'date');
  }
  if (before.proposal.endDate !== after.proposal.endDate && after.proposal.endDate) {
    const f = ensureFacts();
    if (f.keyDates.publish && f.keyDates.publish === before.proposal.endDate) {
      f.keyDates.publish = after.proposal.endDate;
      record('keyDates.publish', before.proposal.endDate || '', after.proposal.endDate, 'date');
    } else {
      record('proposal.endDate', before.proposal.endDate || '', after.proposal.endDate, 'date');
    }
  }
  if (before.proposal.targetDeadline !== after.proposal.targetDeadline && after.proposal.targetDeadline) {
    record('proposal.targetDeadline', before.proposal.targetDeadline || '', after.proposal.targetDeadline, 'date');
  }

  /* ---- 6. Proposal Activities (PIC, Content, Dates) ---- */
  if (JSON.stringify(before.proposal.activities) !== JSON.stringify(after.proposal.activities)) {
    const f = ensureFacts();
    const prevActById = new Map(before.proposal.activities.map((a) => [a.id, a]));
    let anyActManual = false;
    after.proposal.activities = after.proposal.activities.map((act) => {
      const prev = prevActById.get(act.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(act)) return act;
      anyActManual = true;
      const nextAct: PlanActivity = { ...act, editedBy: 'user' };
      const role = activityRoleOf(act.name);

      // PIC changed manually -> mark user_confirmed and sync canonical PIC facts
      if (!prev || prev.pic !== act.pic) {
        const cleanPic = (act.pic || '').trim();
        if (cleanPic && !/^tbd$/i.test(cleanPic)) {
          nextAct.picStatus = 'confirmed';
          nextAct.picAuthority = 'user_confirmed';
          nextAct.picSource = 'Manual UI Edit';
          if (role === 'post') {
            f.postProductionPic = cleanPic.replace(/\s*\([^)]*\)\s*$/, '').trim();
            record('postProductionPic', prev?.pic || '', f.postProductionPic);
          }
          record(`activity.pic.${act.id}`, prev?.pic || '', cleanPic);
        } else {
          nextAct.picStatus = 'needs_confirmation';
          nextAct.picAuthority = 'needs_confirmation';
          nextAct.picSource = 'Pending User Input';
        }
      }

      // Dates changed manually -> mark fixedStart/fixedEnd + confirmed and sync keyDates where unambiguously mapped
      if (prev && (prev.startDate !== act.startDate || prev.dueDate !== act.dueDate)) {
        if (prev.startDate !== act.startDate && act.startDate) {
          nextAct.fixedStart = true;
          nextAct.dateSource = 'user';
          nextAct.scheduleStatus = 'confirmed';
          if (role === 'prep') {
            f.keyDates.prepStart = act.startDate;
            record('keyDates.prepStart', prev.startDate, act.startDate, 'date');
          } else if (role === 'shoot') {
            f.keyDates.shootStart = act.startDate;
            record('keyDates.shootStart', prev.startDate, act.startDate, 'date');
          } else if (role === 'delivery') {
            f.keyDates.videoReady = act.startDate;
            record('keyDates.videoReady', prev.startDate, act.startDate, 'date');
          } else if (role === 'publish') {
            f.keyDates.publish = act.startDate;
            record('keyDates.publish', prev.startDate, act.startDate, 'date');
          }
        }
        if (prev.dueDate !== act.dueDate && act.dueDate) {
          nextAct.fixedEnd = true;
          nextAct.dateSource = 'user';
          nextAct.scheduleStatus = 'confirmed';
          if (role === 'prep') {
            f.keyDates.prepEnd = act.dueDate;
            record('keyDates.prepEnd', prev.dueDate, act.dueDate, 'date');
          } else if (role === 'shoot') {
            f.keyDates.shootEnd = act.dueDate;
            record('keyDates.shootEnd', prev.dueDate, act.dueDate, 'date');
          } else if (role === 'post') {
            f.keyDates.editingTarget = act.dueDate;
            record('keyDates.editingTarget', prev.dueDate, act.dueDate, 'date');
          } else if (role === 'delivery') {
            f.keyDates.videoReady = act.dueDate;
            record('keyDates.videoReady', prev.dueDate, act.dueDate, 'date');
          } else if (role === 'publish') {
            f.keyDates.publish = act.dueDate;
            record('keyDates.publish', prev.dueDate, act.dueDate, 'date');
          }
        }
        record(`activity.dates.${act.id}`, `${prev.startDate}..${prev.dueDate}`, `${act.startDate}..${act.dueDate}`, 'date_range');
      }

      if (!prev || prev.name !== act.name || prev.description !== act.description || prev.deliverable !== act.deliverable) {
        record(`activity.content.${act.id}`, prev?.name || '(new)', act.name);
      }

      return nextAct;
    });
    if (anyActManual) {
      record(
        'proposal.activities',
        `${before.proposal.activities.length} activities`,
        `${after.proposal.activities.length} activities`,
        'array',
      );
    }
  }

  /* ---- 7. Milestones ---- */
  if (JSON.stringify(before.proposal.milestones) !== JSON.stringify(after.proposal.milestones)) {
    const f = ensureFacts();
    const prevMsById = new Map(before.proposal.milestones.map((m) => [m.id, m]));
    const kindToKeyDate: Partial<Record<NonNullable<Milestone['kind']>, KeyDateKey>> = {
      start: 'projectStart',
      prep: 'prepEnd',
      shooting: 'shootEnd',
      editing: 'editingTarget',
      final_delivery: 'videoReady',
      publish: 'publish',
    };
    after.proposal.milestones = after.proposal.milestones.map((m) => {
      const prev = prevMsById.get(m.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(m)) return m;
      const nextMs: Milestone = {
        ...m,
        scheduleStatus: 'confirmed',
        authority: 'user_confirmed',
        source: 'Manual UI Edit',
        editedBy: 'user',
      };
      if (m.date && m.kind && kindToKeyDate[m.kind]) {
        const kdKey = kindToKeyDate[m.kind]!;
        f.keyDates[kdKey] = m.date;
        record(`keyDates.${kdKey}`, prev?.date || '', m.date, 'date');
      }
      return nextMs;
    });
    record(
      'proposal.milestones',
      `${before.proposal.milestones.length} milestones`,
      `${after.proposal.milestones.length} milestones`,
      'array',
    );
  }

  /* ---- 8. Budget Items ---- */
  if (JSON.stringify(before.proposal.budget) !== JSON.stringify(after.proposal.budget)) {
    const f = ensureFacts();
    const prevBudgetById = new Map(before.proposal.budget.map((b) => [b.id, b]));
    after.proposal.budget = after.proposal.budget.map((item) => {
      const prev = prevBudgetById.get(item.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(item)) return item;
      const amountChanged = !prev || prev.amount !== item.amount;
      const explicitCostType = item.costType;
      // Editing an item's amount or explicitly setting costType='known' promotes it to user_confirmed
      const promoteKnown =
        explicitCostType === 'known' || (amountChanged && explicitCostType !== 'tbd' && item.amount >= 0);
      const nextCostType = explicitCostType === 'tbd' ? 'tbd' : promoteKnown ? 'known' : explicitCostType || 'estimated';
      const nextStatus: DataStatus =
        nextCostType === 'known' ? 'confirmed' : nextCostType === 'estimated' ? 'estimated' : 'needs_confirmation';
      return {
        ...item,
        costType: nextCostType,
        status: nextStatus,
        authority:
          nextCostType === 'known'
            ? 'user_confirmed'
            : nextCostType === 'estimated'
              ? 'ai_recommended'
              : 'needs_confirmation',
        source: nextCostType === 'known' ? 'Manual UI Edit' : item.source || 'AI Estimate',
        editedBy: 'user' as const,
      };
    });

    // If canonical budgetAllocations existed (from brief) or all items are now user-confirmed, keep budgetAllocations synced
    const hadExplicitAllocs = Boolean(f.budgetAllocations && f.budgetAllocations.length > 0);
    if (hadExplicitAllocs) {
      f.budgetAllocations = after.proposal.budget
        .filter((b) => b.costType === 'known' && b.category.trim().length > 0)
        .map((b) => ({
          category: b.category.trim(),
          amount: Math.max(0, Math.round(b.amount || 0)),
          description: b.description || `${b.category.trim()} (manual edit)`,
        }));
    }
    record(
      'proposal.budget',
      `${before.proposal.budget.length} items`,
      `${after.proposal.budget.length} items`,
      'array',
    );
  }

  return changedFields;
}

/**
 * Convenience helper for applying a user manual edit atomically with canonical fact write-back.
 * Used both by UI forms and tests to guarantee 100% consistent write-back behavior.
 */
export function applyUserManualEdit(
  project: Project,
  mutator: (draft: Project) => void,
  opts?: { now?: string; source?: string },
): string[] {
  const before: Project = JSON.parse(JSON.stringify(project));
  mutator(project);
  return syncManualProjectEditsToCanonicalFacts(before, project, opts);
}

/* ---------------- Explicit User Field-Change Intent Detection ---------------- */

export type GuardableFieldKey =
  | 'name'
  | 'owner'
  | 'background'
  | 'problem'
  | 'objective'
  | 'audience'
  | 'outcome'
  | 'includedScope'
  | 'excludedScope'
  | 'swot'
  | 'approach'
  | 'rationale'
  | 'kpis'
  | 'budget'
  | 'activities'
  | 'milestones'
  | 'timeline';

const CHANGE_VERB_RE =
  /\b(ubah|diubah|ganti|diganti|revisi|direvisi|perbarui|diperbarui|perbaiki|diperbaiki|perkuat|diperkuat|sempurnakan|perjelas|pertajam|kembangkan|update|edit|change|modify|replace|set|koreksi|sesuaikan|tulis\s+ulang|rewrite|jadikan|tambahkan|tambah|hapus|remove|strengthen|refine|enhance|improve|expand|polish)\b/i;

/**
 * Determines which specific project fields the user EXPLICITLY requested to modify in `instruction`.
 * Unmentioned fields remain strictly protected if they carry `user_confirmed` authority.
 */
export function detectExplicitlyRequestedFields(
  instruction: string,
  extNow?: ExtractedFacts,
): Set<GuardableFieldKey> {
  const req = new Set<GuardableFieldKey>();
  const text = (instruction || '').trim();
  if (!text) return req;

  const hasVerb = CHANGE_VERB_RE.test(text);
  const directAssign = (re: RegExp) => re.test(text);

  if (extNow?.projectTitle || (hasVerb && /\b(nama\s+proyek|judul\s+proyek|project\s+name|project\s+title)\b/i.test(text))) {
    req.add('name');
  }
  if (extNow?.projectOwner || (hasVerb && /\b(project\s+owner|pemilik\s+proyek)\b/i.test(text))) {
    req.add('owner');
  }
  if (
    extNow?.productSummary ||
    extNow?.businessContext ||
    (hasVerb && /\b(background|latar\s+belakang|konteks\s+bisnis|business\s+context)\b/i.test(text)) ||
    directAssign(/^(?:background|latar\s+belakang|konteks\s+bisnis)\s*[:=-]/im)
  ) {
    req.add('background');
  }
  if (
    (hasVerb && /\b(problem|masalah|peluang|opportunity)\b/i.test(text)) ||
    directAssign(/^(?:problem|masalah|peluang)\s*[:=-]/im)
  ) {
    req.add('problem');
  }
  if (
    (extNow?.objectivesList && extNow.objectivesList.length > 0) ||
    (hasVerb && /\b(objective|objectives|tujuan\s+proyek|tujuan\s+kampanye|tujuan)\b/i.test(text)) ||
    directAssign(/^(?:objective|objectives|tujuan)\s*[:=-]/im)
  ) {
    req.add('objective');
  }
  if (
    extNow?.targetAudience ||
    (hasVerb && /\b(target\s*audien(?:ce|s)|audiens|audience|target\s+pasar|target\s+market|segmen)\b/i.test(text)) ||
    directAssign(/^(?:target\s*audien(?:ce|s)|audiens|audience)\s*[:=-]/im)
  ) {
    req.add('audience');
  }
  if (
    (hasVerb && /\b(expected\s+outcome|outcome|hasil\s+yang\s+diharapkan)\b/i.test(text)) ||
    directAssign(/^(?:expected\s+outcome|outcome|hasil\s+yang\s+diharapkan)\s*[:=-]/im)
  ) {
    req.add('outcome');
  }
  if (
    (hasVerb && /\b(included\s+scope|ruang\s+lingkup|lingkup\s+proyek|\bscope\b)\b/i.test(text)) ||
    directAssign(/^(?:included\s+scope|scope)\s*[:=-]/im)
  ) {
    req.add('includedScope');
  }
  if (
    (hasVerb && /\b(excluded\s+scope|di\s+luar\s+lingkup|pengecualian)\b/i.test(text)) ||
    directAssign(/^excluded\s+scope\s*[:=-]/im)
  ) {
    req.add('excludedScope');
  }
  if (hasVerb && /\b(swot|strengths?|weakness(?:es)?|opportunities|threats?)\b/i.test(text)) {
    req.add('swot');
  }
  if (
    extNow?.creativeDirection ||
    (hasVerb && /\b(strategi|strategy|strategic\s+approach|pendekatan(?:\s+strategis)?|creative\s+direction|konsep(?:\s+kreatif)?|storytelling|narasi|messaging|proposal|approach)\b/i.test(text))
  ) {
    req.add('approach');
    req.add('rationale');
  }
  if (hasVerb && /\b(rationale|alasan\s+pemilihan)\b/i.test(text)) {
    req.add('rationale');
  }
  if (
    (extNow?.kpiSpecs && extNow.kpiSpecs.length > 0) ||
    extNow?.kpiTargetsNote ||
    (hasVerb && /\b(kpi|target\s+kpi|indikator\s+keberhasilan)\b/i.test(text))
  ) {
    req.add('kpis');
  }
  if (
    extNow?.budgetCeiling !== undefined ||
    (extNow?.budgetAllocations && extNow.budgetAllocations.length > 0) ||
    (hasVerb && /\b(budget|anggaran|biaya|plafon)\b/i.test(text))
  ) {
    req.add('budget');
  }
  if (
    extNow?.postProductionPic ||
    (extNow?.assignments && extNow.assignments.length > 0) ||
    (hasVerb && /\b(aktivitas|activit(?:y|ies)|action\s+plan|pic)\b/i.test(text))
  ) {
    req.add('activities');
  }
  if (hasVerb && /\b(milestone|tonggak)\b/i.test(text)) {
    req.add('milestones');
  }
  if (
    (extNow?.keyDates && Object.keys(extNow.keyDates).length > 0) ||
    (hasVerb && /\b(timeline|jadwal|schedule|tanggal|deadline|tenggat|reschedule)\b/i.test(text))
  ) {
    req.add('timeline');
  }

  return req;
}

export interface LlmUpdatePatchLike {
  assessment?: {
    background?: string;
    problem?: string;
    objective?: string;
    audience?: string;
    outcome?: string;
    includedScope?: string;
    excludedScope?: string;
    swot?: { strengths?: string; weaknesses?: string; opportunities?: string; threats?: string };
  };
  proposal?: {
    approach?: string;
    rationale?: string;
    startDate?: string;
    endDate?: string;
    activities?: { name?: string; description?: string; deliverable?: string; pic?: string; startDate?: string; dueDate?: string }[];
    milestones?: { name?: string; date?: string }[];
    budget?: { category?: string; description?: string; amount?: number }[];
  };
  kpis?: { name?: string; target?: number | null; unit?: string; method?: string; direction?: string }[];
}

export interface GuardedPatchResult {
  appliedFields: string[];
  preservedConflicts: { field: string; label: string; confirmedValue: string; aiProposal: string }[];
}

/**
 * Authority-enforced merge for LLM update patches (Flow B).
 *
 * INVARIANT:
 * - Any field carrying `user_confirmed` authority (or `editedBy === 'user'`) is NEVER silently
 *   overwritten by an AI patch unless the user EXPLICITLY requested changing that specific field.
 * - When an AI recommendation conflicts with a user-confirmed fact, the confirmed value remains
 *   active and the AI proposal is returned in `preservedConflicts` so the Agent can present it
 *   transparently as a suggestion without applying it.
 */
export function applyGuardedLlmPatch(
  nextProject: Project,
  patch: LlmUpdatePatchLike,
  opts: {
    instruction: string;
    extNow?: ExtractedFacts;
    runFacts: ProjectFacts;
    budgetCeiling?: number;
    sessionId?: string;
    lang?: 'id' | 'en';
    now?: string;
  },
): GuardedPatchResult {
  const now = opts.now || new Date().toISOString();
  const explicitFields = detectExplicitlyRequestedFields(opts.instruction, opts.extNow);
  const facts = opts.runFacts;
  const appliedFields: string[] = [];
  const preservedConflicts: GuardedPatchResult['preservedConflicts'] = [];

  const canOverwriteScalar = (
    fieldKey: GuardableFieldKey,
    provKeys: string[],
    currentVal: string,
    proposedVal: string,
    label: string,
  ): boolean => {
    const curTrim = (currentVal || '').trim();
    const propTrim = (proposedVal || '').trim();
    if (!propTrim || curTrim === propTrim) return false;
    const locked = isFieldUserConfirmed(facts, ...provKeys);
    if (locked && !explicitFields.has(fieldKey)) {
      preservedConflicts.push({
        field: fieldKey,
        label,
        confirmedValue: curTrim,
        aiProposal: propTrim,
      });
      return false;
    }
    // P0 Unrequested Mutation Guard:
    // NEVER allow Gemini to mutate any field in Flow B unless the user's instruction
    // explicitly authorized that field (prevents substitute mutations like changing `approach`
    // or filling `rationale` when the user asked for an unsupported PIC change).
    if (!explicitFields.has(fieldKey)) {
      return false;
    }
    return true;
  };

  if (patch.assessment) {
    const a = patch.assessment;
    if (
      a.background !== undefined &&
      canOverwriteScalar('background', ['assessment.background', 'productSummary', 'businessContext'], nextProject.assessment.background, a.background, 'Background')
    ) {
      const prev = nextProject.assessment.background;
      nextProject.assessment.background = a.background;
      appliedFields.push('assessment.background');
      if (explicitFields.has('background')) {
        facts.productSummary = a.background.trim();
        facts.businessContext = a.background.trim();
        recordCanonicalUserEdit(facts, 'assessment.background', prev, a.background.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.problem !== undefined &&
      canOverwriteScalar('problem', ['assessment.problem'], nextProject.assessment.problem, a.problem, 'Problem / Opportunity')
    ) {
      const prev = nextProject.assessment.problem;
      nextProject.assessment.problem = a.problem;
      appliedFields.push('assessment.problem');
      if (explicitFields.has('problem')) {
        facts.problemStatement = a.problem.trim();
        recordCanonicalUserEdit(facts, 'assessment.problem', prev, a.problem.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.objective !== undefined &&
      canOverwriteScalar('objective', ['assessment.objective', 'objectivesList'], nextProject.assessment.objective, a.objective, 'Objective')
    ) {
      const prev = nextProject.assessment.objective;
      nextProject.assessment.objective = a.objective;
      appliedFields.push('assessment.objective');
      if (explicitFields.has('objective')) {
        facts.objectivesList = splitObjectiveLines(a.objective);
        recordCanonicalUserEdit(facts, 'assessment.objective', prev, a.objective.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.audience !== undefined &&
      canOverwriteScalar('audience', ['assessment.audience', 'targetAudience'], nextProject.assessment.audience, a.audience, 'Target Audience')
    ) {
      const prev = nextProject.assessment.audience;
      nextProject.assessment.audience = a.audience;
      appliedFields.push('assessment.audience');
      if (explicitFields.has('audience')) {
        facts.targetAudience = a.audience.trim();
        recordCanonicalUserEdit(facts, 'assessment.audience', prev, a.audience.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
        recordCanonicalUserEdit(facts, 'targetAudience', prev, a.audience.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.outcome !== undefined &&
      canOverwriteScalar('outcome', ['assessment.outcome'], nextProject.assessment.outcome, a.outcome, 'Expected Outcome')
    ) {
      const prev = nextProject.assessment.outcome;
      nextProject.assessment.outcome = a.outcome;
      appliedFields.push('assessment.outcome');
      if (explicitFields.has('outcome')) {
        facts.expectedOutcome = a.outcome.trim();
        recordCanonicalUserEdit(facts, 'assessment.outcome', prev, a.outcome.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.includedScope !== undefined &&
      canOverwriteScalar('includedScope', ['assessment.includedScope'], nextProject.assessment.includedScope, a.includedScope, 'Included Scope')
    ) {
      const prev = nextProject.assessment.includedScope;
      nextProject.assessment.includedScope = a.includedScope;
      appliedFields.push('assessment.includedScope');
      if (explicitFields.has('includedScope')) {
        facts.includedScope = a.includedScope.trim();
        recordCanonicalUserEdit(facts, 'assessment.includedScope', prev, a.includedScope.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      a.excludedScope !== undefined &&
      canOverwriteScalar('excludedScope', ['assessment.excludedScope'], nextProject.assessment.excludedScope, a.excludedScope, 'Excluded Scope')
    ) {
      const prev = nextProject.assessment.excludedScope;
      nextProject.assessment.excludedScope = a.excludedScope;
      appliedFields.push('assessment.excludedScope');
      if (explicitFields.has('excludedScope')) {
        facts.excludedScope = a.excludedScope.trim();
        recordCanonicalUserEdit(facts, 'assessment.excludedScope', prev, a.excludedScope.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (a.swot) {
      const curSwot: SwotAnalysis = {
        strengths: nextProject.assessment.swot?.strengths || '',
        weaknesses: nextProject.assessment.swot?.weaknesses || '',
        opportunities: nextProject.assessment.swot?.opportunities || '',
        threats: nextProject.assessment.swot?.threats || '',
      };
      const swotKeys: (keyof SwotAnalysis)[] = ['strengths', 'weaknesses', 'opportunities', 'threats'];
      let swotChanged = false;
      for (const sk of swotKeys) {
        const proposed = a.swot[sk];
        if (
          proposed !== undefined &&
          canOverwriteScalar('swot', [`assessment.swot.${sk}`], curSwot[sk], proposed, `SWOT (${sk})`)
        ) {
          const prev = curSwot[sk];
          curSwot[sk] = String(proposed);
          swotChanged = true;
          appliedFields.push(`assessment.swot.${sk}`);
          if (explicitFields.has('swot')) {
            recordCanonicalUserEdit(facts, `assessment.swot.${sk}`, prev, String(proposed), {
              projectId: nextProject.id,
              sessionId: opts.sessionId,
              sourceType: 'user_update',
              sourceOfChange: 'user_update',
              editedBy: 'user',
              now,
            });
          }
        }
      }
      if (swotChanged) {
        nextProject.assessment.swot = curSwot;
        if (explicitFields.has('swot')) facts.swot = { ...curSwot };
      }
    }
  }

  if (patch.proposal) {
    if (
      patch.proposal.approach !== undefined &&
      canOverwriteScalar('approach', ['proposal.approach'], nextProject.proposal.approach, patch.proposal.approach, 'Strategic Approach')
    ) {
      const prev = nextProject.proposal.approach;
      nextProject.proposal.approach = patch.proposal.approach;
      appliedFields.push('proposal.approach');
      if (explicitFields.has('approach')) {
        facts.strategicApproach = patch.proposal.approach.trim();
        recordCanonicalUserEdit(facts, 'proposal.approach', prev, patch.proposal.approach.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (
      patch.proposal.rationale !== undefined &&
      canOverwriteScalar('rationale', ['proposal.rationale'], nextProject.proposal.rationale, patch.proposal.rationale, 'Strategic Rationale')
    ) {
      const prev = nextProject.proposal.rationale;
      nextProject.proposal.rationale = patch.proposal.rationale;
      appliedFields.push('proposal.rationale');
      if (explicitFields.has('rationale')) {
        facts.strategicRationale = patch.proposal.rationale.trim();
        recordCanonicalUserEdit(facts, 'proposal.rationale', prev, patch.proposal.rationale.trim(), {
          projectId: nextProject.id,
          sessionId: opts.sessionId,
          sourceType: 'user_update',
          sourceOfChange: 'user_update',
          editedBy: 'user',
          now,
        });
      }
    }
    if (patch.proposal.budget && patch.proposal.budget.length > 0) {
      const bClean = sanitizeBudget(patch.proposal.budget, opts.budgetCeiling);
      if (bClean.length) {
        const hasExistingBudget = nextProject.proposal.budget.length > 0;
        const confirmedBudget = nextProject.proposal.budget.filter(
          (b) => b.authority === 'user_confirmed' || b.editedBy === 'user' || b.costType === 'known',
        );
        if (!explicitFields.has('budget') && hasExistingBudget) {
          // P0 Budget Protection: NEVER mutate existing proposal.budget on instructions unrelated to budget!
          // Record any differing AI budget suggestion transparently as an unapplied proposal requiring explicit user confirmation.
          const currentTotal = nextProject.proposal.budget.reduce((s, b) => s + (Number(b.amount) || 0), 0);
          const aiTotal = bClean.reduce((s, b) => s + (Number(b.amount) || 0), 0);
          if (currentTotal !== aiTotal) {
            preservedConflicts.push({
              field: 'budget',
              label: 'Budget Plan',
              confirmedValue: `Rp${currentTotal.toLocaleString('id-ID')} (${nextProject.proposal.budget.length} item dipertahankan)`,
              aiProposal: `Rp${aiTotal.toLocaleString('id-ID')} (${bClean.length} item — tidak diterapkan tanpa konfirmasi budget eksplisit)`,
            });
          }
        } else if (confirmedBudget.length > 0 && !explicitFields.has('budget')) {
          const confirmedCats = new Set(confirmedBudget.map((b) => b.category.toLowerCase()));
          const conflictingAi = bClean.filter((b) => confirmedCats.has(b.category.toLowerCase()));
          if (conflictingAi.length > 0) {
            preservedConflicts.push({
              field: 'budget',
              label: 'Budget Plan',
              confirmedValue: confirmedBudget.map((b) => `${b.category}: Rp${b.amount.toLocaleString('id-ID')}`).join('; '),
              aiProposal: conflictingAi.map((b) => `${b.category}: Rp${b.amount.toLocaleString('id-ID')}`).join('; '),
            });
          }
        } else {
          nextProject.proposal.budget = bClean;
          appliedFields.push('proposal.budget');
        }
      }
    }
  }

  if (patch.kpis && patch.kpis.length > 0) {
    const kClean = sanitizeKpis(patch.kpis);
    if (kClean.length) {
      const confirmedKpis = nextProject.assessment.kpis.filter(
        (k) => k.authority === 'user_confirmed' || k.editedBy === 'user',
      );
      if (confirmedKpis.length > 0 && !explicitFields.has('kpis')) {
        // Keep ALL user-confirmed KPIs intact; only append genuinely new AI-proposed KPIs (never overwrite user targets!)
        const confirmedNames = new Set(confirmedKpis.map((k) => k.name.toLowerCase()));
        const existingOther = nextProject.assessment.kpis.filter(
          (k) => k.authority !== 'user_confirmed' && k.editedBy !== 'user',
        );
        const conflicts = kClean.filter((k) => {
          const match = confirmedKpis.find((c) => c.name.toLowerCase() === k.name.toLowerCase());
          return Boolean(match && k.target != null && match.target !== k.target);
        });
        if (conflicts.length > 0) {
          preservedConflicts.push({
            field: 'kpis',
            label: 'KPI Targets',
            confirmedValue: confirmedKpis.map((k) => `${k.name}: ${k.target ?? 'TBD'} ${k.unit}`).join('; '),
            aiProposal: conflicts.map((k) => `${k.name}: ${k.target ?? 'TBD'} ${k.unit}`).join('; '),
          });
        }
        const newAiKpis: Kpi[] = kClean
          .filter((k) => !confirmedNames.has(k.name.toLowerCase()))
          .map((k) => ({
            ...k,
            authority: k.target != null ? 'ai_recommended' : 'needs_confirmation',
            status: k.target != null ? 'proposed' : 'needs_confirmation',
            editedBy: 'agent',
          }));
        nextProject.assessment.kpis = [
          ...confirmedKpis,
          ...existingOther.filter((e) => !newAiKpis.some((n) => n.name.toLowerCase() === e.name.toLowerCase())),
          ...newAiKpis,
        ];
        appliedFields.push('assessment.kpis');
      } else {
        nextProject.assessment.kpis = kClean;
        appliedFields.push('assessment.kpis');
      }
    }
  }

  return { appliedFields, preservedConflicts };
}

export function formatPreservedConflictsNotice(
  conflicts: GuardedPatchResult['preservedConflicts'],
  lang: 'id' | 'en',
): string {
  if (!conflicts.length) return '';
  const header =
    lang === 'en'
      ? '🔒 **User-Confirmed Facts Preserved** (AI recommendations were NOT applied automatically):'
      : '🔒 **Fakta Terkonfirmasi Pengguna Dipertahankan** (rekomendasi AI TIDAK diterapkan secara diam-diam):';
  const lines = conflicts.map((c) =>
    lang === 'en'
      ? `- **${c.label}**: Kept confirmed value (\`${c.confirmedValue.slice(0, 120)}\`). AI suggested: *${c.aiProposal.slice(0, 120)}* — reply explicitly if you want to adopt this change.`
      : `- **${c.label}**: Nilai terkonfirmasi dipertahankan (\`${c.confirmedValue.slice(0, 120)}\`). Usulan AI: *${c.aiProposal.slice(0, 120)}* — berikan instruksi eksplisit jika ingin menerapkan perubahan ini.`,
  );
  return `${header}\n${lines.join('\n')}`;
}
