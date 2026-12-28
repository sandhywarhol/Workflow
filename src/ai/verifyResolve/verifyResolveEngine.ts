/**
 * Unified Verify & Resolve Center — Detection, Grouping, Context-Specific Actions,
 * Authoritative Project Synchronization & Audit Trail Engine.
 *
 * Reuses:
 * - `runPreflight()` (src/ai/agent/preflight.ts) for validation & conflict detection
 * - `detectFinalApprovalItems()` & `applyFinalApprovalActionInPlace()` (src/ai/finalApproval/finalApprovalEngine.ts)
 * - `proposal.finalApproval.decisions` & `project.history` for the single unified audit trail
 *
 * Never creates a parallel database or silently converts Proposed/Needs Confirmation into Confirmed.
 */
import type {
  FinalApprovalActionType,
  FinalApprovalDecisionRecord,
  PreflightReport,
  Project,
  TimelineGapKind,
  VerificationOutcomeStatus,
} from '../../types';
import { todayISO } from '../../calc';
import { runPreflight } from '../agent/preflight';
import { emptyFacts } from '../agent/facts';
import {
  applyFinalApprovalActionInPlace,
  detectFinalApprovalItems,
  stripInternalAiLabels,
  type FinalApprovalItem,
} from '../finalApproval/finalApprovalEngine';

export type VerifyResolveCategory =
  | 'clarification_required'
  | 'missing_information'
  | 'approval_required'
  | 'source_verification'
  | 'conflict_resolution';

export type VerifyResolveActionCommand =
  // Clarification Required
  | 'confirm_existing'
  | 'change_value'
  | 'provide_clarification'
  // Missing Information
  | 'fill_information'
  // Approval Required
  | 'approve'
  | 'reject'
  | 'revise'
  // Source Verification
  | 'verify'
  | 'mark_unverified'
  | 'replace_source'
  // Conflict Resolution
  | 'resolve';

export interface VerifyResolveItem {
  id: string;
  category: VerifyResolveCategory;
  severity: 'fail' | 'warn';
  mandatory: boolean;
  /** Only independently safe Approval Required items may be bulk-approved */
  canBulkApprove: boolean;
  section: string;
  planningStep: string;
  title: string;
  problemDescription: string;
  currentValue: string;
  whyRequired: string;
  recommendedAction?: string;
  sourceOrReference?: string;
  statusTag: VerificationOutcomeStatus;
  inputKind?: 'text' | 'textarea' | 'number' | 'gap_kind';
  inputPlaceholder?: string;
  /** Optional underlying FinalApprovalItem when reusing canonical mutation directly */
  baseItem?: FinalApprovalItem;
  /** Specialized conflict/clarification target when originating from Preflight */
  preflightTarget?: {
    kind:
      | 'preflight_clarification'
      | 'timeline_gap'
      | 'budget_ceiling_missing'
      | 'budget_known_mismatch'
      | 'project_lead_missing'
      | 'preflight_fail_check';
    refId?: string;
    checkId?: string;
  };
}

export interface VerifyResolveGroupSummary {
  category: VerifyResolveCategory;
  label: { en: string; id: string };
  count: number;
  mandatoryCount: number;
  items: VerifyResolveItem[];
}

export interface VerifyResolveState {
  projectId: string;
  projectName: string;
  preflight: PreflightReport;
  groups: VerifyResolveGroupSummary[];
  items: VerifyResolveItem[];
  totalActionable: number;
  mandatoryCount: number;
  optionalCount: number;
  bulkApprovableCount: number;
  resolvedAuditCount: number;
  progressPercent: number;
  canComplete: boolean;
}

export const CATEGORY_META: Record<VerifyResolveCategory, { en: string; id: string; order: number }> = {
  conflict_resolution: { en: 'Conflict Resolution', id: 'Resolusi Konflik', order: 1 },
  clarification_required: { en: 'Clarification Required', id: 'Perlu Klarifikasi', order: 2 },
  missing_information: { en: 'Missing Information', id: 'Informasi Belum Lengkap', order: 3 },
  source_verification: { en: 'Source Verification', id: 'Verifikasi Sumber', order: 4 },
  approval_required: { en: 'Approval Required', id: 'Perlu Persetujuan', order: 5 },
};

function ensureAuditDecisions(p: Project): FinalApprovalDecisionRecord[] {
  if (!p.proposal.finalApproval) {
    p.proposal.finalApproval = { status: 'in_review', decisions: [] };
  }
  if (!Array.isArray(p.proposal.finalApproval.decisions)) {
    p.proposal.finalApproval.decisions = [];
  }
  return p.proposal.finalApproval.decisions;
}

function appendAudit(
  p: Project,
  item: VerifyResolveItem,
  actionLabel: VerifyResolveActionCommand,
  outcomeStatus: VerificationOutcomeStatus,
  user: string,
  previousValue: string,
  newValue: string,
  note?: string,
) {
  const decisions = ensureAuditDecisions(p);
  const now = new Date().toISOString();
  const mappedType: FinalApprovalActionType =
    item.category === 'missing_information'
      ? 'manual_input_required'
      : item.category === 'source_verification'
        ? 'verification_required'
        : item.category === 'approval_required'
          ? 'approval_required'
          : 'review_edit_required';

  const rec: FinalApprovalDecisionRecord = {
    itemId: item.id,
    section: item.section,
    label: item.title,
    actionType: mappedType,
    outcomeStatus,
    actionLabel,
    approvedBy: user.trim() || p.owner || 'User',
    approvedAt: now,
    previousValue,
    newValue,
    note,
  };
  p.proposal.finalApproval!.decisions = [...decisions.filter((d) => d.itemId !== item.id), rec];
  p.history = [
    ...(p.history || []),
    {
      id: `vr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ts: now,
      text: {
        en: `[Verify & Resolve] ${item.title}: ${actionLabel} → ${outcomeStatus} by ${rec.approvedBy}`,
        id: `[Verify & Resolve] ${item.title}: ${actionLabel} → ${outcomeStatus} oleh ${rec.approvedBy}`,
      },
    },
  ];
}

function wasExplicitlyHandled(p: Project, itemId: string): boolean {
  const dec = (p.proposal.finalApproval?.decisions || []).find((d) => d.itemId === itemId);
  if (!dec) return false;
  return dec.outcomeStatus === 'resolved' || dec.outcomeStatus === 'confirmed' || dec.outcomeStatus === 'verified' || dec.outcomeStatus === 'approved' || dec.outcomeStatus === 'rejected';
}

/**
 * Builds the unified Verify & Resolve Center state by combining:
 * 1. Live `runPreflight()` validation checks, conflicts, and clarifications
 * 2. Canonical metadata items from `detectFinalApprovalItems()`
 * Without duplicating items or creating a parallel validation system.
 */
export function buildVerifyResolveState(p: Project, lang: 'en' | 'id' = 'id'): VerifyResolveState {
  const preflight = runPreflight({
    projectName: p.name,
    projectOwner: p.owner,
    assessment: p.assessment,
    proposal: p.proposal,
    referenceDate: p.proposal.facts?.createdOn || todayISO(),
  });

  const items: VerifyResolveItem[] = [];
  const seenIds = new Set<string>();
  const pushUnique = (item: VerifyResolveItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    items.push(item);
  };

  // A. Map canonical metadata items from Final Approval engine into the 5 Verify & Resolve categories
  const baseItems = detectFinalApprovalItems(p);
  for (const b of baseItems) {
    let category: VerifyResolveCategory;
    let statusTag: VerificationOutcomeStatus;
    let severity: 'fail' | 'warn' = 'warn';
    let canBulkApprove = false;

    if (b.actionType === 'manual_input_required') {
      // Missing info vs Needs Confirmation on existing value
      const hasExisting = Boolean(b.currentValue && b.currentValue.trim() && !/^(tbd|needs_confirmation)$/i.test(b.currentValue.trim()));
      category = hasExisting ? 'clarification_required' : 'missing_information';
      statusTag = 'needs_confirmation';
      severity = 'fail';
    } else if (b.actionType === 'verification_required') {
      category = 'source_verification';
      statusTag = 'proposed';
      severity = 'warn';
    } else if (b.actionType === 'review_edit_required') {
      category = b.targetRef.kind === 'assessment_audience' ? 'clarification_required' : 'approval_required';
      statusTag = b.targetRef.kind === 'assessment_audience' ? 'needs_confirmation' : 'proposed';
      severity = 'warn';
      canBulkApprove = false;
    } else {
      category = 'approval_required';
      statusTag = 'proposed';
      severity = 'warn';
      canBulkApprove = true;
    }

    pushUnique({
      id: b.id,
      category,
      severity,
      mandatory: b.mandatory,
      canBulkApprove,
      section: b.sectionLabel[lang],
      planningStep: b.planningStep,
      title: b.title,
      problemDescription: b.reason[lang],
      currentValue: b.currentValue || (lang === 'en' ? '(Empty / Not set)' : '(Kosong / Belum diisi)'),
      whyRequired:
        category === 'missing_information'
          ? lang === 'en'
            ? 'Required project information is missing and cannot be assumed by AI.'
            : 'Informasi wajib belum tersedia dan tidak boleh dikarang oleh AI.'
          : category === 'source_verification'
            ? lang === 'en'
              ? 'Estimated or AI-derived figure requires factual/source verification.'
              : 'Angka estimasi atau sumber AI memerlukan verifikasi faktual sebelum disahkan.'
            : category === 'clarification_required'
              ? lang === 'en'
                ? 'Requires explicit user confirmation or clarification.'
                : 'Membutuhkan konfirmasi atau klarifikasi eksplisit dari pengguna.'
              : lang === 'en'
                ? 'AI proposal must be explicitly approved, revised, or rejected by the user.'
                : 'Usulan AI harus disetujui, direvisi, atau ditolak secara eksplisit oleh pengguna.',
      recommendedAction:
        category === 'approval_required'
          ? lang === 'en'
            ? 'Review the proposed content and click Approve, Revise, or Reject.'
            : 'Tinjau usulan lalu klik Setujui, Revisi, atau Tolak.'
          : category === 'source_verification'
            ? lang === 'en'
              ? 'Check cost basis / data source, then Verify or Replace Source.'
              : 'Periksa dasar angka/sumber, lalu Verifikasi atau Ganti Sumber.'
            : undefined,
      sourceOrReference: `Section: ${b.sectionLabel[lang]}`,
      statusTag,
      inputKind: b.inputKind,
      inputPlaceholder: b.inputPlaceholder?.[lang],
      baseItem: b,
    });
  }

  // B. Map Preflight Conflicts (FAIL checks & unresolved timeline gaps / date conflicts / budget ceiling)
  // B1. Unexplained timeline gaps
  for (const g of p.proposal.timelineGaps || []) {
    if (!g.kind || !g.reason) {
      const gapId = `conflict:gap:${g.id}`;
      pushUnique({
        id: gapId,
        category: 'conflict_resolution',
        severity: 'fail',
        mandatory: true,
        canBulkApprove: false,
        section: lang === 'en' ? 'Timeline & Gaps' : 'Timeline & Jeda Jadwal',
        planningStep: 'proposal',
        title: `${lang === 'en' ? 'Timeline Gap' : 'Jeda Timeline'}: ${g.afterActivity} → ${g.beforeActivity}`,
        problemDescription:
          lang === 'en'
            ? `Unclassified gap (${g.startDate} to ${g.endDate}, ${g.calendarDays} days) between consecutive activities.`
            : `Jeda timeline (${g.startDate} s/d ${g.endDate}, ${g.calendarDays} hari) belum memiliki klasifikasi dan penjelasan.`,
        currentValue: `${g.startDate} → ${g.endDate} (${g.kind || 'Unclassified'})`,
        whyRequired:
          lang === 'en'
            ? 'Every timeline gap must be explicitly classified (waiting, approval, buffer, holiday, or idle) so schedule integrity is clear.'
            : 'Setiap jeda jadwal harus diklasifikasikan (waiting/approval/buffer/holiday/idle) agar konsistensi timeline terjaga.',
        recommendedAction:
          lang === 'en'
            ? 'Select a gap classification and add a short reason, then click Resolve.'
            : 'Pilih jenis jeda dan isi penjelasan singkat, lalu klik Selesaikan Konflik.',
        sourceOrReference: 'Preflight: timeline_schedule',
        statusTag: 'needs_confirmation',
        inputKind: 'gap_kind',
        preflightTarget: { kind: 'timeline_gap', refId: g.id },
      });
    }
  }

  // B2. Preflight clarifications (date conflicts, past-date warnings, ambiguous user constraints)
  preflight.clarifications.forEach((q, idx) => {
    const cid = `conflict:clar:${idx}:${q.slice(0, 24).replace(/\W+/g, '_')}`;
    if (wasExplicitlyHandled(p, cid)) return;
    const isConflict = /setelah|konflik|salah|bentrok|lewat|conflict|after|past/i.test(q);
    pushUnique({
      id: cid,
      category: isConflict ? 'conflict_resolution' : 'clarification_required',
      severity: 'fail',
      mandatory: true,
      canBulkApprove: false,
      section: lang === 'en' ? 'Timeline & Constraints' : 'Jadwal & Batasan Proyek',
      planningStep: 'proposal',
      title: isConflict
        ? lang === 'en'
          ? `Schedule / Date Conflict #${idx + 1}`
          : `Konflik Tanggal / Jadwal #${idx + 1}`
        : lang === 'en'
          ? `Clarification #${idx + 1}`
          : `Klarifikasi #${idx + 1}`,
      problemDescription: q,
      currentValue: `${p.proposal.startDate || 'TBD'} → ${p.proposal.endDate || 'TBD'}`,
      whyRequired:
        lang === 'en'
          ? 'Detected conflict between user dates, sequence order, or proposal creation date.'
          : 'Terdeteksi ketidaksesuaian antara tanggal instruksi, urutan aktivitas, atau tanggal pembuatan proposal.',
      recommendedAction:
        lang === 'en'
          ? 'Inspect the conflict, provide clarification or updated date, then Resolve.'
          : 'Periksa konflik, berikan klarifikasi atau konfirmasi tanggal yang benar, lalu Selesaikan.',
      sourceOrReference: 'Preflight: clarifications',
      statusTag: 'needs_confirmation',
      inputKind: 'textarea',
      inputPlaceholder:
        lang === 'en'
          ? 'Explain resolution (e.g. confirmed historical date / updated date to YYYY-MM-DD)…'
          : 'Jelaskan resolusi (mis. tanggal memang sudah berlangsung / ubah ke YYYY-MM-DD)…',
      preflightTarget: { kind: 'preflight_clarification', refId: q },
    });
  });

  // B3. Budget ceiling missing or known cost mismatch from preflight
  const budgetCheck = preflight.checks.find((c) => c.id === 'budget' && c.status === 'fail');
  if (budgetCheck) {
    if (/ceiling belum diberikan|ceiling.*missing/i.test(budgetCheck.detail)) {
      const id = 'missing:budget_ceiling';
      if (!wasExplicitlyHandled(p, id)) {
        pushUnique({
          id,
          category: 'missing_information',
          severity: 'fail',
          mandatory: true,
          canBulkApprove: false,
          section: lang === 'en' ? 'Budget & Ceiling' : 'Anggaran & Plafon',
          planningStep: 'proposal',
          title: lang === 'en' ? 'Budget Ceiling (Plafon Anggaran)' : 'Budget Ceiling (Plafon Anggaran)',
          problemDescription: budgetCheck.detail,
          currentValue: p.proposal.facts?.budgetCeiling != null ? `Rp${p.proposal.facts.budgetCeiling.toLocaleString('id-ID')}` : '(Not set)',
          whyRequired:
            lang === 'en'
              ? 'Budget ceiling establishes spending authority so proposed costs can be validated against the limit.'
              : 'Plafon anggaran dibutuhkan sebagai batas otoritas biaya agar usulan anggaran dapat divalidasi.',
          recommendedAction:
            lang === 'en'
              ? 'Enter the approved maximum budget ceiling (IDR).'
              : 'Masukkan plafon anggaran maksimal (Rp).',
          sourceOrReference: 'Preflight: budget',
          statusTag: 'needs_confirmation',
          inputKind: 'number',
          inputPlaceholder: lang === 'en' ? 'e.g. 5000000' : 'mis. 5000000',
          preflightTarget: { kind: 'budget_ceiling_missing', checkId: 'budget' },
        });
      }
    }
    if (/known cost seharusnya/i.test(budgetCheck.detail)) {
      const id = 'conflict:budget_known_mismatch';
      if (!wasExplicitlyHandled(p, id)) {
        pushUnique({
          id,
          category: 'conflict_resolution',
          severity: 'fail',
          mandatory: true,
          canBulkApprove: false,
          section: lang === 'en' ? 'Budget & Ceiling' : 'Anggaran & Plafon',
          planningStep: 'proposal',
          title: lang === 'en' ? 'Known Cost vs Estimated Cost Conflict' : 'Konflik Known Cost vs Estimasi Biaya',
          problemDescription: budgetCheck.detail,
          currentValue: `${p.proposal.budget.length} budget item(s)`,
          whyRequired:
            lang === 'en'
              ? 'Budget items marked "known" do not match user-confirmed cost records.'
              : 'Item anggaran berstatus "known" tidak cocok dengan catatan biaya terkonfirmasi pengguna.',
          recommendedAction:
            lang === 'en'
              ? 'Resolve by confirming current budget items as user-verified or reclassifying AI estimates.'
              : 'Selesaikan dengan mengonfirmasi item anggaran saat ini atau mengembalikan estimasi AI ke status Estimated.',
          sourceOrReference: 'Preflight: budget',
          statusTag: 'needs_confirmation',
          inputKind: 'text',
          preflightTarget: { kind: 'budget_known_mismatch', checkId: 'budget' },
        });
      }
    }
  }

  // B4. Project Lead missing (WARN in preflight -> Missing Information optional/warn)
  const picCheck = preflight.checks.find((c) => c.id === 'pic' && c.status !== 'pass');
  if (picCheck && /project lead belum disebutkan/i.test(picCheck.detail) && !p.proposal.facts?.projectLead) {
    const id = 'missing:project_lead';
    pushUnique({
      id,
      category: 'missing_information',
      severity: 'warn',
      mandatory: false,
      canBulkApprove: false,
      section: lang === 'en' ? 'Team & PIC' : 'Tim & PIC',
      planningStep: 'proposal',
      title: 'Project Lead',
      problemDescription:
        lang === 'en' ? 'Project Lead is not assigned yet.' : 'Project Lead belum ditentukan.',
      currentValue: '(Empty)',
      whyRequired:
        lang === 'en'
          ? 'Assigning a Project Lead clarifies day-to-day execution ownership.'
          : 'Menentukan Project Lead memperjelas penanggung jawab eksekusi harian.',
      sourceOrReference: 'Preflight: pic',
      statusTag: 'needs_confirmation',
      inputKind: 'text',
      inputPlaceholder: lang === 'en' ? 'Enter Project Lead name…' : 'Masukkan nama Project Lead…',
      preflightTarget: { kind: 'project_lead_missing', checkId: 'pic' },
    });
  }

  // Group into the 5 required categories in fixed order
  const orderedCats: VerifyResolveCategory[] = [
    'clarification_required',
    'missing_information',
    'approval_required',
    'source_verification',
    'conflict_resolution',
  ];

  const groups: VerifyResolveGroupSummary[] = orderedCats.map((cat) => {
    const catItems = items.filter((i) => i.category === cat);
    return {
      category: cat,
      label: CATEGORY_META[cat],
      count: catItems.length,
      mandatoryCount: catItems.filter((i) => i.mandatory).length,
      items: catItems,
    };
  });

  const totalActionable = items.length;
  const mandatoryCount = items.filter((i) => i.mandatory).length;
  const optionalCount = totalActionable - mandatoryCount;
  const bulkApprovableCount = items.filter((i) => i.canBulkApprove).length;
  const resolvedAuditCount = (p.proposal.finalApproval?.decisions || []).length;
  const denom = totalActionable + resolvedAuditCount;
  const progressPercent = totalActionable === 0 ? 100 : denom > 0 ? Math.round((resolvedAuditCount / denom) * 100) : 0;

  return {
    projectId: p.id,
    projectName: p.name,
    preflight,
    groups,
    items,
    totalActionable,
    mandatoryCount,
    optionalCount,
    bulkApprovableCount,
    resolvedAuditCount,
    progressPercent,
    canComplete: mandatoryCount === 0,
  };
}

/**
 * Executes a context-specific Verify & Resolve action directly on authoritative Project data
 * and records the exact outcome status (Confirmed / Verified / Approved / Rejected / Resolved / Unverified)
 * in the unified audit trail.
 */
export function executeVerifyResolveActionInPlace(
  p: Project,
  item: VerifyResolveItem,
  payload: {
    command: VerifyResolveActionCommand;
    user: string;
    value?: string;
    note?: string;
    gapKind?: TimelineGapKind;
  },
): { ok: boolean; outcomeStatus?: VerificationOutcomeStatus; error?: string } {
  const who = payload.user.trim() || p.owner || 'User';
  const val = (payload.value ?? '').trim();
  const note = (payload.note ?? '').trim();
  const now = new Date().toISOString();

  // 1. Handle Preflight-specialized targets directly on authoritative project fields
  if (item.preflightTarget) {
    const pt = item.preflightTarget;
    switch (pt.kind) {
      case 'timeline_gap': {
        const gap = (p.proposal.timelineGaps || []).find((g) => g.id === pt.refId);
        if (!gap) return { ok: false, error: 'Timeline gap not found.' };
        const kind = payload.gapKind || 'buffer';
        const reason = val || note || 'Confirmed by user';
        const prev = `${gap.kind || 'unclassified'}: ${gap.reason || ''}`;
        gap.kind = kind;
        gap.reason = reason;
        appendAudit(p, item, 'resolve', 'resolved', who, prev, `${kind}: ${reason}`, note);
        return { ok: true, outcomeStatus: 'resolved' };
      }
      case 'budget_ceiling_missing': {
        const parsed = Number(val.replace(/[^\d.-]/g, ''));
        if (!val || Number.isNaN(parsed) || parsed <= 0) {
          return { ok: false, error: 'Enter a valid positive Budget Ceiling amount.' };
        }
        if (!p.proposal.facts) {
          p.proposal.facts = emptyFacts(todayISO());
        }
        const prev = p.proposal.facts.budgetCeiling != null ? String(p.proposal.facts.budgetCeiling) : '';
        p.proposal.facts.budgetCeiling = parsed;
        p.proposal.facts.changeLog = [
          ...(p.proposal.facts.changeLog || []),
          { ts: now, text: `Budget ceiling set to Rp${parsed.toLocaleString('id-ID')} by ${who}` },
        ];
        appendAudit(p, item, 'fill_information', 'confirmed', who, prev, String(parsed), note);
        return { ok: true, outcomeStatus: 'confirmed' };
      }
      case 'budget_known_mismatch': {
        // Resolve mismatch by explicitly confirming current known items or reclassifying to estimated
        const reclassifyEstimated = /estimat/i.test(val) || /estimat/i.test(note);
        if (reclassifyEstimated) {
          for (const b of p.proposal.budget) {
            if (b.costType === 'known' && b.authority !== 'user_confirmed') {
              b.costType = 'estimated';
              b.status = 'estimated';
            }
          }
        } else {
          const knownItems = p.proposal.budget.filter((b) => b.costType === 'known');
          for (const b of knownItems) {
            b.authority = 'user_confirmed';
            b.status = 'confirmed';
            b.editedBy = 'user';
          }
          if (p.proposal.facts) {
            p.proposal.facts.budgetAllocations = knownItems.map((x) => ({
              category: x.category,
              description: x.description,
              amount: x.amount,
            }));
          }
        }
        appendAudit(p, item, 'resolve', 'resolved', who, item.currentValue, val || (reclassifyEstimated ? 'reclassified_to_estimated' : 'confirmed_known_costs'), note);
        return { ok: true, outcomeStatus: 'resolved' };
      }
      case 'project_lead_missing': {
        if (!val) return { ok: false, error: 'Enter Project Lead name.' };
        if (!p.proposal.facts) {
          p.proposal.facts = emptyFacts(todayISO());
        }
        const prev = p.proposal.facts.projectLead || '';
        p.proposal.facts.projectLead = val;
        appendAudit(p, item, 'fill_information', 'confirmed', who, prev, val, note);
        return { ok: true, outcomeStatus: 'confirmed' };
      }
      case 'preflight_clarification': {
        if ((payload.command === 'provide_clarification' || payload.command === 'resolve') && !val && !note) {
          return { ok: false, error: 'Provide a brief clarification or resolution note.' };
        }
        // Mark matching open fact clarifications as resolved
        if (p.proposal.facts?.clarifications) {
          for (const c of p.proposal.facts.clarifications) {
            if (c.status === 'open' && pt.refId && (pt.refId.includes(c.question) || c.question.includes(pt.refId))) {
              c.status = 'resolved';
              c.resolvedAt = now;
              c.resolvedByAnswer = val || note || 'Confirmed by user';
            }
          }
        }
        const outcome: VerificationOutcomeStatus = item.category === 'conflict_resolution' ? 'resolved' : 'confirmed';
        appendAudit(p, item, payload.command, outcome, who, item.currentValue, val || note || 'Confirmed', note);
        return { ok: true, outcomeStatus: outcome };
      }
    }
  }

  // 2. Delegate canonical field updates to `applyFinalApprovalActionInPlace` with strict Verification Rules
  if (!item.baseItem) {
    return { ok: false, error: 'No actionable target found for this item.' };
  }

  const base = item.baseItem;
  const cmd = payload.command;

  // Reject action (Approval Required) — does NOT convert to Confirmed/Approved; preserves rejection in audit
  if (cmd === 'reject') {
    if (!note) return { ok: false, error: 'Please provide a brief reason when rejecting.' };
    if (base.targetRef.kind === 'proposal_approach') {
      p.proposal.approach = '';
    } else if (base.targetRef.kind === 'proposal_rationale') {
      p.proposal.rationale = '';
    } else if (base.targetRef.kind === 'kpi_approval' && base.targetRef.entityId) {
      p.assessment.kpis = p.assessment.kpis.filter((k) => k.id !== base.targetRef.entityId);
    } else if (base.targetRef.kind === 'activity_pic' && base.targetRef.entityId) {
      const a = p.proposal.activities.find((x) => x.id === base.targetRef.entityId);
      if (a) {
        a.pic = 'TBD';
        a.picStatus = 'needs_confirmation';
      }
    }
    appendAudit(p, item, 'reject', 'rejected', who, item.currentValue, 'REJECTED', note);
    return { ok: true, outcomeStatus: 'rejected' };
  }

  // Mark Unverified (Source Verification) — explicitly flags as unverified without marking confirmed/verified
  if (cmd === 'mark_unverified') {
    if (!note) return { ok: false, error: 'Provide a brief note explaining why this source is unverified.' };
    if (base.targetRef.kind === 'budget_item' && base.targetRef.entityId) {
      const b = p.proposal.budget.find((x) => x.id === base.targetRef.entityId);
      if (b) {
        b.source = `Unverified: ${note}`;
        b.authority = 'needs_confirmation';
      }
    }
    appendAudit(p, item, 'mark_unverified', 'unverified', who, item.currentValue, `UNVERIFIED (${note})`, note);
    return { ok: true, outcomeStatus: 'unverified' };
  }

  // Require explicit value for change_value / fill_information / revise / replace_source
  if ((cmd === 'change_value' || cmd === 'fill_information' || cmd === 'revise' || cmd === 'replace_source') && !val) {
    return { ok: false, error: 'Please enter the updated value before saving.' };
  }

  // Determine exact outcomeStatus per Verification Rules (never conflate Approved with Verified!)
  const outcomeStatus: VerificationOutcomeStatus =
    cmd === 'verify' || cmd === 'replace_source'
      ? 'verified'
      : cmd === 'approve' || cmd === 'revise'
        ? 'approved'
        : cmd === 'resolve'
          ? 'resolved'
          : 'confirmed';

  const effectiveVal =
    cmd === 'confirm_existing' || cmd === 'approve' || cmd === 'verify'
      ? stripInternalAiLabels(base.currentValue || val)
      : val;

  const res = applyFinalApprovalActionInPlace(p, base, {
    approvedBy: who,
    value: effectiveVal,
    note,
    verified: cmd === 'verify' || cmd === 'replace_source' || cmd === 'resolve' || cmd === 'confirm_existing',
  });
  if (!res.ok) return { ok: false, error: res.error };

  // Enrich the recorded decision with exact VerificationOutcomeStatus and actionLabel
  const decisions = ensureAuditDecisions(p);
  const last = decisions.find((d) => d.itemId === base.id);
  if (last) {
    last.outcomeStatus = outcomeStatus;
    last.actionLabel = cmd;
    if (note) last.note = note;
  }

  // Synchronize dependent budget facts (including `facts.budgetAllocations` used by preflight `knownCostLines`)
  if (base.targetRef.kind === 'budget_item' && base.targetRef.entityId) {
    const b = p.proposal.budget.find((x) => x.id === base.targetRef.entityId);
    if (b && cmd === 'replace_source' && note) b.source = note;
    if (p.proposal.facts) {
      const knownItems = p.proposal.budget.filter((x) => x.costType === 'known');
      p.proposal.facts.budgetAllocations = knownItems.map((x) => ({
        category: x.category,
        description: x.description,
        amount: x.amount,
      }));
    }
  }

  p.history = [
    ...(p.history || []),
    {
      id: `vr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ts: now,
      text: {
        en: `[Verify & Resolve] ${item.title}: ${cmd} → ${outcomeStatus} by ${who}`,
        id: `[Verify & Resolve] ${item.title}: ${cmd} → ${outcomeStatus} oleh ${who}`,
      },
    },
  ];

  return { ok: true, outcomeStatus };
}

/**
 * Optional bulk approval: strictly approves ONLY independently safe `approval_required` items
 * (`canBulkApprove === true`). Never bulk-approves Missing Information, Clarifications,
 * Source Verification, or Conflict Resolution.
 */
export function bulkApproveSafeVerifyItemsInPlace(
  p: Project,
  user: string,
  lang: 'en' | 'id' = 'id',
): { approvedCount: number; skippedCount: number } {
  const state = buildVerifyResolveState(p, lang);
  let approvedCount = 0;
  let skippedCount = 0;
  for (const item of state.items) {
    if (item.category === 'approval_required' && item.canBulkApprove) {
      const r = executeVerifyResolveActionInPlace(p, item, { command: 'approve', user });
      if (r.ok) approvedCount++;
    } else {
      skippedCount++;
    }
  }
  return { approvedCount, skippedCount };
}
