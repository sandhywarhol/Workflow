/**
 * Final Approval Workflow — Detection, Canonical Mutation, Safe Approve-All,
 * Finalization Gate, and Post-Final Edit Re-evaluation Engine.
 *
 * Single source of truth: operates directly on canonical Project metadata
 * (never creates a parallel approval database).
 */
import type {
  FinalApprovalActionType,
  FinalApprovalAudit,
  FinalApprovalDecisionRecord,
  Project,
} from '../../types';

export type FinalApprovalSectionKey =
  | 'assessment'
  | 'strategy'
  | 'deliverables'
  | 'timeline'
  | 'team_pic'
  | 'budget'
  | 'kpis'
  | 'clarifications';

export interface FinalApprovalItem {
  id: string;
  section: FinalApprovalSectionKey;
  sectionLabel: { en: string; id: string };
  /** Route step inside /planning/:id/:step so clicking opens the exact section */
  planningStep: string;
  title: string;
  reason: { en: string; id: string };
  actionType: FinalApprovalActionType;
  mandatory: boolean;
  currentValue?: string;
  inputKind?: 'text' | 'textarea' | 'number';
  inputPlaceholder?: { en: string; id: string };
  /** Target entity reference for canonical mutation */
  targetRef: {
    kind:
      | 'assessment_audience'
      | 'assessment_objective'
      | 'proposal_approach'
      | 'proposal_rationale'
      | 'deliverable_specs'
      | 'deliverable_pic'
      | 'timeline_schedule'
      | 'activity_dates'
      | 'activity_pic'
      | 'budget_item'
      | 'kpi_target'
      | 'kpi_baseline'
      | 'kpi_period'
      | 'kpi_approval'
      | 'clarification_item'
      | 'post_final_section'
      | 'creative_strategy_part'
      | 'creative_strategy_pillar';
    entityId?: string;
    sectionKey?: FinalApprovalSectionKey;
    creativePartKey?: 'creativeConcept' | 'creativeDirection' | 'contentStrategy' | 'productionRequirements';
  };
}

export interface FinalApprovalSummary {
  projectId: string;
  projectName: string;
  status: 'draft' | 'in_review' | 'final';
  isFinal: boolean;
  items: FinalApprovalItem[];
  pendingCount: number;
  mandatoryPendingCount: number;
  safeApprovableCount: number;
  completedDecisionsCount: number;
  totalTrackedCount: number;
  progressPercent: number;
  canFinalize: boolean;
  postFinalChangedSections: FinalApprovalSectionKey[];
}

const PLACEHOLDER_RE = /^(|tbd|needs_confirmation|need_confirmation|belum diisi|belum ditentukan|n\/a|-)$/i;
const PROPOSED_TAG_RE = /\[(?:ai\s+)?proposed\]|\(ai proposed\)/i;

function isPlaceholder(val?: string | null): boolean {
  return PLACEHOLDER_RE.test(String(val ?? '').trim());
}

/** Remove internal AI annotations from text when rendering a Final document */
export function stripInternalAiLabels(text: string): string {
  if (!text) return '';
  return text
    .replace(/\[(?:AI\s+)?Proposed\]\s*/gi, '')
    .replace(/\((?:AI\s+)?Proposed\)\s*/gi, '')
    .replace(/\[(?:NEEDS_CONFIRMATION|TBD)\]\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Deterministic lightweight fingerprint per section to detect post-final edits */
function hashStr(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function computeSectionFingerprints(p: Project): Record<FinalApprovalSectionKey, string> {
  const pr = p.proposal;
  const as = p.assessment;
  return {
    assessment: hashStr(JSON.stringify({ bg: as.background, obj: as.objective, aud: as.audience, scope: as.includedScope })),
    strategy: hashStr(
      pr.creativeStrategy
        ? JSON.stringify({ app: pr.approach, rat: pr.rationale, cs: pr.creativeStrategy })
        : JSON.stringify({ app: pr.approach, rat: pr.rationale }),
    ),
    deliverables: hashStr(JSON.stringify((pr.deliverables || []).map((d) => ({ id: d.id, n: d.name, q: d.quantity, sp: d.specs, pic: d.pic, dl: d.deadline })))),
    timeline: hashStr(JSON.stringify({ s: pr.startDate, e: pr.endDate, a: pr.activities.map((a) => ({ id: a.id, n: a.name, s: a.startDate, d: a.dueDate })), m: pr.milestones.map((m) => ({ id: m.id, n: m.name, d: m.date })) })),
    team_pic: hashStr(JSON.stringify(pr.activities.map((a) => ({ id: a.id, pic: a.pic })))),
    budget: hashStr(JSON.stringify(pr.budget.map((b) => ({ id: b.id, c: b.category, d: b.description, a: b.amount })))),
    kpis: hashStr(JSON.stringify(as.kpis.map((k) => ({ id: k.id, n: k.name, t: k.target, u: k.unit, b: k.baseline, p: k.period, m: k.method })))),
    clarifications: hashStr(
      JSON.stringify([
        ...(pr.batchClarification?.critical || []),
        ...(pr.batchClarification?.important || []),
      ].map((q) => ({ id: q.id, st: q.status }))),
    ),
  };
}

export function detectPostFinalEdits(p: Project): FinalApprovalSectionKey[] {
  const fa = p.proposal.finalApproval;
  if (!fa || fa.status !== 'final' || !fa.sectionFingerprints) return [];
  const current = computeSectionFingerprints(p);
  const changed: FinalApprovalSectionKey[] = [];
  (Object.keys(current) as FinalApprovalSectionKey[]).forEach((key) => {
    const prev = fa.sectionFingerprints?.[key];
    if (prev && prev !== current[key]) {
      changed.push(key);
    }
  });
  return changed;
}

export function isProjectDocumentFinal(p: Project): boolean {
  const fa = p.proposal.finalApproval;
  if (!fa || fa.status !== 'final') return false;
  if (detectPostFinalEdits(p).length > 0) return false;
  // Also ensure no new mandatory pending items were introduced
  return detectFinalApprovalItems(p).filter((i) => i.mandatory).length === 0;
}

const SECTION_LABELS: Record<FinalApprovalSectionKey, { en: string; id: string; step: string }> = {
  assessment: { en: 'Assessment & Audience', id: 'Assessment & Target Audience', step: 'assessment' },
  strategy: { en: 'Strategy & Rationale', id: 'Strategi & Alasan Pemilihan', step: 'proposal' },
  deliverables: { en: 'Deliverables', id: 'Deliverables', step: 'proposal' },
  timeline: { en: 'Timeline & Milestones', id: 'Jadwal & Milestone', step: 'proposal' },
  team_pic: { en: 'Team & PIC Assignment', id: 'Tim & PIC', step: 'proposal' },
  budget: { en: 'Budget & Cost Estimates', id: 'Anggaran & Estimasi Biaya', step: 'proposal' },
  kpis: { en: 'KPI & Measurement', id: 'KPI & Pengukuran', step: 'assessment' },
  clarifications: { en: 'Open Clarifications', id: 'Klarifikasi Terbuka', step: 'assessment' },
};

/**
 * Audit canonical project metadata across all sections and return all pending
 * items requiring approval, manual input, review/edit, or verification.
 */
export function detectFinalApprovalItems(p: Project): FinalApprovalItem[] {
  const items: FinalApprovalItem[] = [];
  const pr = p.proposal;
  const as = p.assessment;
  const facts = pr.facts;
  const prov = facts?.fieldProvenance;

  // 1. Assessment — Objective & Target Audience
  if (isPlaceholder(as.objective)) {
    items.push({
      id: 'assessment:objective',
      section: 'assessment',
      sectionLabel: SECTION_LABELS.assessment,
      planningStep: 'assessment',
      title: 'Project Objective',
      reason: {
        en: 'Project objective is empty and requires manual input before finalization.',
        id: 'Objective proyek masih kosong dan wajib diisi sebelum finalisasi.',
      },
      actionType: 'manual_input_required',
      mandatory: true,
      currentValue: as.objective || '',
      inputKind: 'textarea',
      inputPlaceholder: { en: 'Enter measurable project objective…', id: 'Masukkan objective proyek yang jelas…' },
      targetRef: { kind: 'assessment_objective' },
    });
  }

  const audienceMetaStatus =
    prov?.['assessment.audience']?.status ||
    prov?.audience?.status;
  if (isPlaceholder(as.audience)) {
    items.push({
      id: 'assessment:audience',
      section: 'assessment',
      sectionLabel: SECTION_LABELS.assessment,
      planningStep: 'assessment',
      title: 'Target Audience',
      reason: {
        en: 'Target audience is missing or marked NEEDS_CONFIRMATION.',
        id: 'Target audience belum tersedia atau berstatus NEEDS_CONFIRMATION.',
      },
      actionType: 'manual_input_required',
      mandatory: true,
      currentValue: '',
      inputKind: 'textarea',
      inputPlaceholder: { en: 'Describe the primary target audience…', id: 'Jelaskan target audience utama…' },
      targetRef: { kind: 'assessment_audience' },
    });
  } else if (
    audienceMetaStatus === 'proposed' ||
    audienceMetaStatus === 'recommended' ||
    audienceMetaStatus === 'needs_confirmation' ||
    PROPOSED_TAG_RE.test(as.audience)
  ) {
    items.push({
      id: 'assessment:audience',
      section: 'assessment',
      sectionLabel: SECTION_LABELS.assessment,
      planningStep: 'assessment',
      title: 'Target Audience',
      reason: {
        en: 'AI-recommended target audience requires your review or confirmation.',
        id: 'Rekomendasi target audience dari AI perlu ditinjau atau dikonfirmasi.',
      },
      actionType: 'review_edit_required',
      mandatory: true,
      currentValue: stripInternalAiLabels(as.audience),
      inputKind: 'textarea',
      targetRef: { kind: 'assessment_audience' },
    });
  }

  // 2. Strategy & Rationale
  const approachStatus = prov?.['proposal.approach']?.status || prov?.approach?.status;
  if (isPlaceholder(pr.approach)) {
    items.push({
      id: 'strategy:approach',
      section: 'strategy',
      sectionLabel: SECTION_LABELS.strategy,
      planningStep: 'proposal',
      title: 'Strategic Approach',
      reason: {
        en: 'Strategic approach is empty and requires input.',
        id: 'Pendekatan strategi masih kosong dan perlu diisi.',
      },
      actionType: 'manual_input_required',
      mandatory: true,
      currentValue: '',
      inputKind: 'textarea',
      targetRef: { kind: 'proposal_approach' },
    });
  } else if (approachStatus === 'proposed' || approachStatus === 'recommended' || PROPOSED_TAG_RE.test(pr.approach)) {
    items.push({
      id: 'strategy:approach',
      section: 'strategy',
      sectionLabel: SECTION_LABELS.strategy,
      planningStep: 'proposal',
      title: 'Strategic Approach',
      reason: {
        en: 'Strategy narrative is marked AI Proposed and awaits your approval.',
        id: 'Narasi strategi berstatus AI Proposed dan membutuhkan persetujuan Anda.',
      },
      actionType: 'approval_required',
      mandatory: true,
      currentValue: stripInternalAiLabels(pr.approach),
      inputKind: 'textarea',
      targetRef: { kind: 'proposal_approach' },
    });
  }

  const rationaleStatus = prov?.['proposal.rationale']?.status || prov?.rationale?.status;
  if (pr.rationale && (rationaleStatus === 'proposed' || rationaleStatus === 'recommended' || PROPOSED_TAG_RE.test(pr.rationale))) {
    items.push({
      id: 'strategy:rationale',
      section: 'strategy',
      sectionLabel: SECTION_LABELS.strategy,
      planningStep: 'proposal',
      title: 'Strategy Rationale',
      reason: {
        en: 'Strategy rationale is marked AI Proposed and awaits approval.',
        id: 'Alasan pemilihan strategi berstatus AI Proposed dan perlu disetujui.',
      },
      actionType: 'approval_required',
      mandatory: true,
      currentValue: stripInternalAiLabels(pr.rationale),
      inputKind: 'textarea',
      targetRef: { kind: 'proposal_rationale' },
    });
  }

  // 2b. Structured Creative Strategy (Phase 5 / P0-2 Hardening)
  // Strictly skipped when pr.creativeStrategy is undefined (100% legacy compatibility, zero false items)
  const cs = pr.creativeStrategy;
  if (cs) {
    if (
      cs.creativeConcept &&
      cs.creativeConcept.status === 'proposed' &&
      (cs.creativeConcept.bigIdea?.trim() || cs.creativeConcept.coreMessage?.trim())
    ) {
      items.push({
        id: 'strategy:creativeConcept',
        section: 'strategy',
        sectionLabel: SECTION_LABELS.strategy,
        planningStep: 'proposal',
        title: 'Creative Concept (Structured)',
        reason: {
          en: 'AI-proposed Creative Concept requires explicit confirmation before finalization.',
          id: 'Konsep Kreatif usulan AI memerlukan konfirmasi eksplisit sebelum finalisasi.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: [cs.creativeConcept.bigIdea, cs.creativeConcept.coreMessage].filter(Boolean).join(' — '),
        targetRef: { kind: 'creative_strategy_part', creativePartKey: 'creativeConcept' },
      });
    }
    if (
      cs.creativeDirection &&
      cs.creativeDirection.status === 'proposed' &&
      (cs.creativeDirection.visualTreatment?.trim() || cs.creativeDirection.toneOfVoice?.trim())
    ) {
      items.push({
        id: 'strategy:creativeDirection',
        section: 'strategy',
        sectionLabel: SECTION_LABELS.strategy,
        planningStep: 'proposal',
        title: 'Creative Direction (Structured)',
        reason: {
          en: 'AI-proposed Creative Direction requires explicit confirmation before finalization.',
          id: 'Arahan Kreatif usulan AI memerlukan konfirmasi eksplisit sebelum finalisasi.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: [cs.creativeDirection.visualTreatment, cs.creativeDirection.toneOfVoice].filter(Boolean).join(' · '),
        targetRef: { kind: 'creative_strategy_part', creativePartKey: 'creativeDirection' },
      });
    }
    if (
      cs.contentStrategy &&
      cs.contentStrategy.status === 'proposed' &&
      (cs.contentStrategy.channelRoles?.trim() || cs.contentStrategy.publishingCadence?.trim() || cs.contentStrategy.ctaAndConversion?.trim())
    ) {
      items.push({
        id: 'strategy:contentStrategy',
        section: 'strategy',
        sectionLabel: SECTION_LABELS.strategy,
        planningStep: 'proposal',
        title: 'Content Strategy (Structured)',
        reason: {
          en: 'AI-proposed Content Strategy requires explicit confirmation before finalization.',
          id: 'Strategi Konten usulan AI memerlukan konfirmasi eksplisit sebelum finalisasi.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: [cs.contentStrategy.channelRoles, cs.contentStrategy.publishingCadence].filter(Boolean).join(' · '),
        targetRef: { kind: 'creative_strategy_part', creativePartKey: 'contentStrategy' },
      });
    }
    if (
      cs.productionRequirements &&
      cs.productionRequirements.status === 'proposed' &&
      (cs.productionRequirements.equipment?.length ||
        cs.productionRequirements.talents?.length ||
        cs.productionRequirements.locations?.length ||
        cs.productionRequirements.crewSummary?.trim() ||
        cs.productionRequirements.shootDays != null)
    ) {
      items.push({
        id: 'strategy:productionRequirements',
        section: 'strategy',
        sectionLabel: SECTION_LABELS.strategy,
        planningStep: 'proposal',
        title: 'Production Requirements (Structured)',
        reason: {
          en: 'AI-proposed Production Requirements require explicit confirmation before finalization.',
          id: 'Kebutuhan Produksi usulan AI memerlukan konfirmasi eksplisit sebelum finalisasi.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: [
          cs.productionRequirements.equipment?.length ? `Equipment: ${cs.productionRequirements.equipment.join(', ')}` : '',
          cs.productionRequirements.talents?.length ? `Talents: ${cs.productionRequirements.talents.join(', ')}` : '',
          cs.productionRequirements.shootDays != null ? `Shoot Days: ${cs.productionRequirements.shootDays}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        targetRef: { kind: 'creative_strategy_part', creativePartKey: 'productionRequirements' },
      });
    }
    for (const pl of cs.contentPillars || []) {
      if (pl.status === 'proposed' || pl.status === 'recommended') {
        items.push({
          id: `strategy:pillar:${pl.id}`,
          section: 'strategy',
          sectionLabel: SECTION_LABELS.strategy,
          planningStep: 'proposal',
          title: `Content Pillar: ${pl.name}`,
          reason: {
            en: 'AI-proposed Content Pillar requires explicit confirmation before finalization.',
            id: 'Content Pillar usulan AI memerlukan konfirmasi eksplisit sebelum finalisasi.',
          },
          actionType: 'approval_required',
          mandatory: true,
          currentValue: `${pl.purpose} — ${pl.keyMessage}`,
          targetRef: { kind: 'creative_strategy_pillar', entityId: pl.id },
        });
      }
    }
  }

  // 3. Deliverables
  for (const d of pr.deliverables || []) {
    if (d.specsStatus === 'proposed' || d.specsStatus === 'recommended' || d.status === 'proposed' || d.status === 'recommended') {
      items.push({
        id: `deliverable:specs:${d.id}`,
        section: 'deliverables',
        sectionLabel: SECTION_LABELS.deliverables,
        planningStep: 'proposal',
        title: `${d.name} (${d.quantity}× ${d.format})`,
        reason: {
          en: 'Deliverable specifications are AI Proposed and require approval.',
          id: 'Spesifikasi deliverable masih berstatus Proposed dan perlu disetujui.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: d.specs || `${d.quantity}× ${d.format}`,
        inputKind: 'text',
        targetRef: { kind: 'deliverable_specs', entityId: d.id },
      });
    }
    if (isPlaceholder(d.pic)) {
      items.push({
        id: `deliverable:pic:${d.id}`,
        section: 'team_pic',
        sectionLabel: SECTION_LABELS.team_pic,
        planningStep: 'proposal',
        title: `PIC — ${d.name}`,
        reason: {
          en: 'Responsible PIC for this deliverable is missing (TBD).',
          id: 'PIC penanggung jawab deliverable ini masih kosong (TBD).',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: '',
        inputKind: 'text',
        inputPlaceholder: { en: 'Enter PIC name or role…', id: 'Masukkan nama PIC…' },
        targetRef: { kind: 'deliverable_pic', entityId: d.id },
      });
    }
  }

  // 4. Timeline & Milestones
  const hasProposedSchedule =
    pr.scheduleStatus === 'proposed' ||
    pr.activities.some((a) => a.scheduleStatus === 'proposed') ||
    pr.milestones.some((m) => m.scheduleStatus === 'proposed');

  if (hasProposedSchedule && (pr.activities.length > 0 || pr.milestones.length > 0)) {
    const proposedActs = pr.activities.filter((a) => a.scheduleStatus === 'proposed').length;
    items.push({
      id: 'timeline:schedule',
      section: 'timeline',
      sectionLabel: SECTION_LABELS.timeline,
      planningStep: 'proposal',
      title: `Project Schedule (${pr.startDate || 'TBD'} → ${pr.endDate || 'TBD'})`,
      reason: {
        en: `Timeline schedule (${proposedActs || pr.activities.length} activities) is currently Proposed and needs confirmation.`,
        id: `Jadwal proyek (${proposedActs || pr.activities.length} aktivitas) masih berstatus Proposed dan perlu disetujui.`,
      },
      actionType: 'approval_required',
      mandatory: true,
      currentValue: `${pr.startDate || 'TBD'} – ${pr.endDate || 'TBD'}`,
      targetRef: { kind: 'timeline_schedule' },
    });
  }

  for (const act of pr.activities) {
    if (!act.startDate || !act.dueDate) {
      items.push({
        id: `timeline:dates:${act.id}`,
        section: 'timeline',
        sectionLabel: SECTION_LABELS.timeline,
        planningStep: 'proposal',
        title: `Dates — ${act.name}`,
        reason: {
          en: 'Activity start or due date is missing.',
          id: 'Tanggal mulai atau selesai aktivitas masih kosong.',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: `${act.startDate || ''} / ${act.dueDate || ''}`.trim(),
        inputKind: 'text',
        inputPlaceholder: { en: 'YYYY-MM-DD to YYYY-MM-DD', id: 'YYYY-MM-DD s/d YYYY-MM-DD' },
        targetRef: { kind: 'activity_dates', entityId: act.id },
      });
    }
  }

  // 5. Team & PIC
  for (const act of pr.activities) {
    if (isPlaceholder(act.pic) || act.picStatus === 'needs_confirmation') {
      items.push({
        id: `pic:activity:${act.id}`,
        section: 'team_pic',
        sectionLabel: SECTION_LABELS.team_pic,
        planningStep: 'proposal',
        title: `PIC — ${act.name}`,
        reason: {
          en: 'Activity PIC is missing or needs manual confirmation.',
          id: 'PIC aktivitas belum diisi atau membutuhkan konfirmasi manual.',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: isPlaceholder(act.pic) ? '' : act.pic,
        inputKind: 'text',
        inputPlaceholder: { en: 'Enter PIC name…', id: 'Masukkan nama PIC…' },
        targetRef: { kind: 'activity_pic', entityId: act.id },
      });
    } else if (act.picStatus === 'proposed' || act.picStatus === 'recommended') {
      items.push({
        id: `pic:activity:${act.id}`,
        section: 'team_pic',
        sectionLabel: SECTION_LABELS.team_pic,
        planningStep: 'proposal',
        title: `PIC — ${act.name} (${act.pic})`,
        reason: {
          en: 'AI-proposed PIC assignment needs confirmation or adjustment.',
          id: 'Usulan PIC dari AI perlu dikonfirmasi atau disesuaikan.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: act.pic,
        inputKind: 'text',
        targetRef: { kind: 'activity_pic', entityId: act.id },
      });
    }
  }

  // 6. Budget Items
  for (const b of pr.budget) {
    if (b.costType === 'tbd' || (b.amount <= 0 && b.costType !== 'known')) {
      items.push({
        id: `budget:item:${b.id}`,
        section: 'budget',
        sectionLabel: SECTION_LABELS.budget,
        planningStep: 'proposal',
        title: `${b.category} — ${b.description}`,
        reason: {
          en: 'Budget amount is TBD and requires manual cost entry.',
          id: 'Nominal anggaran masih TBD dan wajib diisi secara manual.',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: b.amount > 0 ? String(b.amount) : '',
        inputKind: 'number',
        inputPlaceholder: { en: 'Enter amount (IDR)…', id: 'Masukkan nominal (Rp)…' },
        targetRef: { kind: 'budget_item', entityId: b.id },
      });
    } else if (b.costType === 'estimated' || b.status === 'proposed' || b.status === 'estimated') {
      items.push({
        id: `budget:item:${b.id}`,
        section: 'budget',
        sectionLabel: SECTION_LABELS.budget,
        planningStep: 'proposal',
        title: `${b.category} — ${b.description}`,
        reason: {
          en: 'Estimated budget figure requires verification before final approval.',
          id: 'Angka estimasi biaya perlu diperiksa & diverifikasi sebelum finalisasi.',
        },
        actionType: 'verification_required',
        mandatory: true,
        currentValue: String(b.amount),
        inputKind: 'number',
        targetRef: { kind: 'budget_item', entityId: b.id },
      });
    }
  }

  // 7. KPIs
  for (const k of as.kpis) {
    if (k.target == null || Number.isNaN(k.target)) {
      items.push({
        id: `kpi:target:${k.id}`,
        section: 'kpis',
        sectionLabel: SECTION_LABELS.kpis,
        planningStep: 'assessment',
        title: `KPI Target — ${k.name}`,
        reason: {
          en: 'KPI target value is empty and requires manual input.',
          id: 'Angka target KPI belum diisi dan membutuhkan input manual.',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: '',
        inputKind: 'number',
        inputPlaceholder: { en: `Enter target (${k.unit || 'value'})…`, id: `Masukkan target (${k.unit || 'nilai'})…` },
        targetRef: { kind: 'kpi_target', entityId: k.id },
      });
    }
    if (k.baselineStatus === 'needs_confirmation' || (k.baseline && isPlaceholder(k.baseline))) {
      items.push({
        id: `kpi:baseline:${k.id}`,
        section: 'kpis',
        sectionLabel: SECTION_LABELS.kpis,
        planningStep: 'assessment',
        title: `KPI Baseline — ${k.name}`,
        reason: {
          en: 'Baseline data is marked NEEDS_CONFIRMATION. Enter baseline or note "No baseline".',
          id: 'Data baseline berstatus NEEDS_CONFIRMATION. Isi baseline atau tulis "Tidak ada baseline".',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: isPlaceholder(k.baseline) ? '' : k.baseline || '',
        inputKind: 'text',
        inputPlaceholder: { en: 'e.g. Rp120jt/mo or No baseline', id: 'mis. Rp120jt/bln atau Tidak ada baseline' },
        targetRef: { kind: 'kpi_baseline', entityId: k.id },
      });
    }
    if (k.measurementPeriodStatus === 'needs_confirmation' || (k.period && isPlaceholder(k.period))) {
      items.push({
        id: `kpi:period:${k.id}`,
        section: 'kpis',
        sectionLabel: SECTION_LABELS.kpis,
        planningStep: 'assessment',
        title: `Measurement Period — ${k.name}`,
        reason: {
          en: 'Measurement period is marked NEEDS_CONFIRMATION.',
          id: 'Periode pengukuran KPI masih berstatus NEEDS_CONFIRMATION.',
        },
        actionType: 'manual_input_required',
        mandatory: true,
        currentValue: isPlaceholder(k.period) ? '' : k.period || '',
        inputKind: 'text',
        inputPlaceholder: { en: 'e.g. 30 days / Ramadan 2027', id: 'mis. 30 hari / Ramadan 2027' },
        targetRef: { kind: 'kpi_period', entityId: k.id },
      });
    }
    if (k.status === 'proposed' || k.status === 'recommended') {
      items.push({
        id: `kpi:approve:${k.id}`,
        section: 'kpis',
        sectionLabel: SECTION_LABELS.kpis,
        planningStep: 'assessment',
        title: `KPI — ${k.name} (${k.target ?? 'TBD'} ${k.unit || ''})`.trim(),
        reason: {
          en: 'AI-proposed KPI needs your approval.',
          id: 'Usulan KPI dari AI membutuhkan persetujuan Anda.',
        },
        actionType: 'approval_required',
        mandatory: true,
        currentValue: `${k.target ?? ''} ${k.unit || ''}`.trim(),
        targetRef: { kind: 'kpi_approval', entityId: k.id },
      });
    } else if (k.status === 'needs_confirmation' && k.target != null) {
      items.push({
        id: `kpi:approve:${k.id}`,
        section: 'kpis',
        sectionLabel: SECTION_LABELS.kpis,
        planningStep: 'assessment',
        title: `KPI Verification — ${k.name}`,
        reason: {
          en: 'KPI configuration is marked NEEDS_CONFIRMATION and needs verification.',
          id: 'Konfigurasi KPI berstatus NEEDS_CONFIRMATION dan perlu diverifikasi.',
        },
        actionType: 'verification_required',
        mandatory: true,
        currentValue: `${k.target} ${k.unit || ''}`.trim(),
        targetRef: { kind: 'kpi_approval', entityId: k.id },
      });
    }
  }

  // 8. Open Critical/Important Clarifications
  const openClarifications = [
    ...(pr.batchClarification?.critical || []),
    ...(pr.batchClarification?.important || []),
  ];
  for (const q of openClarifications) {
    if (q.status === 'open' || q.status === 'asked' || q.status === 'reopened') {
      items.push({
        id: `clarification:${q.id}`,
        section: 'clarifications',
        sectionLabel: SECTION_LABELS.clarifications,
        planningStep: 'assessment',
        title: q.topic || q.question.slice(0, 60),
        reason: {
          en: q.question,
          id: q.question,
        },
        actionType: 'verification_required',
        mandatory: q.priority === 'critical',
        currentValue: '',
        inputKind: 'text',
        inputPlaceholder: { en: 'Enter confirmation or verification note…', id: 'Masukkan konfirmasi atau catatan verifikasi…' },
        targetRef: { kind: 'clarification_item', entityId: q.id },
      });
    }
  }

  // 9. Post-Final Edits — only re-flag sections modified AFTER finalization
  const changedAfterFinal = detectPostFinalEdits(p);
  for (const sec of changedAfterFinal) {
    // Only add a post-final review item if this section doesn't already have pending items
    if (!items.some((i) => i.section === sec)) {
      items.push({
        id: `post_final:${sec}`,
        section: sec,
        sectionLabel: SECTION_LABELS[sec],
        planningStep: SECTION_LABELS[sec].step,
        title: `Modified after Final — ${SECTION_LABELS[sec].en}`,
        reason: {
          en: 'This section was edited after the document was finalized and requires re-approval.',
          id: 'Bagian ini diubah setelah dokumen berstatus Final dan membutuhkan persetujuan ulang.',
        },
        actionType: 'review_edit_required',
        mandatory: true,
        targetRef: { kind: 'post_final_section', sectionKey: sec },
      });
    }
  }

  return items;
}

export function getFinalApprovalSummary(p: Project): FinalApprovalSummary {
  const items = detectFinalApprovalItems(p);
  const changedAfterFinal = detectPostFinalEdits(p);
  const fa = p.proposal.finalApproval;
  const completedDecisionsCount = fa?.decisions?.length || 0;
  const pendingCount = items.length;
  const mandatoryPendingCount = items.filter((i) => i.mandatory).length;
  const safeApprovableCount = items.filter((i) => i.actionType === 'approval_required').length;
  const totalTrackedCount = pendingCount + completedDecisionsCount;
  const progressPercent =
    pendingCount === 0
      ? 100
      : totalTrackedCount > 0
        ? Math.round((completedDecisionsCount / totalTrackedCount) * 100)
        : 0;

  const isFinal = Boolean(fa?.status === 'final' && mandatoryPendingCount === 0 && changedAfterFinal.length === 0);
  const status: 'draft' | 'in_review' | 'final' = isFinal
    ? 'final'
    : completedDecisionsCount > 0 || changedAfterFinal.length > 0
      ? 'in_review'
      : 'draft';

  return {
    projectId: p.id,
    projectName: p.name,
    status,
    isFinal,
    items,
    pendingCount,
    mandatoryPendingCount,
    safeApprovableCount,
    completedDecisionsCount,
    totalTrackedCount,
    progressPercent,
    canFinalize: mandatoryPendingCount === 0,
    postFinalChangedSections: changedAfterFinal,
  };
}

function ensureAudit(p: Project): FinalApprovalAudit {
  if (!p.proposal.finalApproval) {
    p.proposal.finalApproval = { status: 'in_review', decisions: [] };
  }
  if (!Array.isArray(p.proposal.finalApproval.decisions)) {
    p.proposal.finalApproval.decisions = [];
  }
  return p.proposal.finalApproval;
}

function recordDecision(
  p: Project,
  item: FinalApprovalItem,
  approvedBy: string,
  previousValue?: string,
  newValue?: string,
  note?: string,
) {
  const fa = ensureAudit(p);
  const rec: FinalApprovalDecisionRecord = {
    itemId: item.id,
    section: item.section,
    label: item.title,
    actionType: item.actionType,
    approvedBy: approvedBy.trim() || 'User',
    approvedAt: new Date().toISOString(),
    previousValue,
    newValue,
    note,
  };
  // Replace previous decision for the same itemId so counts stay accurate
  fa.decisions = [...fa.decisions.filter((d) => d.itemId !== item.id), rec];
  if (fa.status !== 'final') fa.status = 'in_review';
}

/**
 * Mutates a draft Project in-place (for Immer / store `patch`) to resolve a single
 * Final Approval item directly on canonical project metadata.
 */
export function applyFinalApprovalActionInPlace(
  p: Project,
  item: FinalApprovalItem,
  payload: { approvedBy: string; value?: string; note?: string; verified?: boolean; reject?: boolean },
): { ok: boolean; error?: string } {
  const now = new Date().toISOString();
  const who = payload.approvedBy.trim() || p.owner || 'User';
  const val = (payload.value ?? '').trim();

  if (item.actionType === 'manual_input_required' && !val) {
    return { ok: false, error: 'Manual input is required before confirming this item.' };
  }
  if (item.actionType === 'verification_required' && !payload.verified) {
    return { ok: false, error: 'Please confirm verification before approving this item.' };
  }

  const pr = p.proposal;
  const as = p.assessment;
  const ref = item.targetRef;

  switch (ref.kind) {
    case 'assessment_objective': {
      const prev = as.objective;
      as.objective = stripInternalAiLabels(val || as.objective);
      recordDecision(p, item, who, prev, as.objective, payload.note);
      break;
    }
    case 'assessment_audience': {
      const prev = as.audience;
      as.audience = stripInternalAiLabels(val || as.audience);
      for (const k of ['assessment.audience', 'audience']) {
        if (pr.facts?.fieldProvenance?.[k]) {
          pr.facts.fieldProvenance[k].status = 'confirmed';
          pr.facts.fieldProvenance[k].authority = 'user_confirmed';
          pr.facts.fieldProvenance[k].confirmedAt = now;
          pr.facts.fieldProvenance[k].editedBy = 'user';
        }
      }
      recordDecision(p, item, who, prev, as.audience, payload.note);
      break;
    }
    case 'proposal_approach': {
      const prev = pr.approach;
      pr.approach = stripInternalAiLabels(val || pr.approach);
      for (const k of ['proposal.approach', 'approach']) {
        if (pr.facts?.fieldProvenance?.[k]) {
          pr.facts.fieldProvenance[k].status = 'confirmed';
          pr.facts.fieldProvenance[k].authority = 'user_confirmed';
          pr.facts.fieldProvenance[k].confirmedAt = now;
          pr.facts.fieldProvenance[k].editedBy = 'user';
        }
      }
      recordDecision(p, item, who, prev, pr.approach, payload.note);
      break;
    }
    case 'proposal_rationale': {
      const prev = pr.rationale;
      pr.rationale = stripInternalAiLabels(val || pr.rationale);
      for (const k of ['proposal.rationale', 'rationale']) {
        if (pr.facts?.fieldProvenance?.[k]) {
          pr.facts.fieldProvenance[k].status = 'confirmed';
          pr.facts.fieldProvenance[k].authority = 'user_confirmed';
          pr.facts.fieldProvenance[k].confirmedAt = now;
          pr.facts.fieldProvenance[k].editedBy = 'user';
        }
      }
      recordDecision(p, item, who, prev, pr.rationale, payload.note);
      break;
    }
    case 'deliverable_specs': {
      const d = (pr.deliverables || []).find((x) => x.id === ref.entityId);
      if (!d) return { ok: false, error: 'Deliverable not found.' };
      const prev = d.specs;
      if (val) d.specs = stripInternalAiLabels(val);
      d.specsStatus = 'confirmed';
      d.status = 'confirmed';
      d.authority = 'user_confirmed';
      d.specsAuthority = 'user_confirmed';
      recordDecision(p, item, who, prev, d.specs, payload.note);
      break;
    }
    case 'deliverable_pic': {
      const d = (pr.deliverables || []).find((x) => x.id === ref.entityId);
      if (!d) return { ok: false, error: 'Deliverable not found.' };
      const prev = d.pic;
      d.pic = val;
      recordDecision(p, item, who, prev, d.pic, payload.note);
      break;
    }
    case 'timeline_schedule': {
      pr.scheduleStatus = 'confirmed';
      for (const a of pr.activities) a.scheduleStatus = 'confirmed';
      for (const m of pr.milestones) m.scheduleStatus = 'confirmed';
      recordDecision(p, item, who, 'proposed', 'confirmed', payload.note);
      break;
    }
    case 'activity_dates': {
      const a = pr.activities.find((x) => x.id === ref.entityId);
      if (!a) return { ok: false, error: 'Activity not found.' };
      const parts = val.split(/\s*(?:to|s\/d|–|-|,|\/)\s*/i).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
      if (parts.length < 2) {
        return { ok: false, error: 'Use format YYYY-MM-DD to YYYY-MM-DD.' };
      }
      const prev = `${a.startDate} – ${a.dueDate}`;
      a.startDate = parts[0];
      a.dueDate = parts[1];
      a.scheduleStatus = 'confirmed';
      a.dateSource = 'user';
      a.editedBy = 'user';
      recordDecision(p, item, who, prev, `${a.startDate} – ${a.dueDate}`, payload.note);
      break;
    }
    case 'activity_pic': {
      const a = pr.activities.find((x) => x.id === ref.entityId);
      if (!a) return { ok: false, error: 'Activity not found.' };
      const prev = a.pic;
      if (val) a.pic = val;
      a.picStatus = 'confirmed';
      a.picAuthority = 'user_confirmed';
      a.editedBy = 'user';
      if (pr.unconfirmedPics) {
        pr.unconfirmedPics = pr.unconfirmedPics.filter((u) => u.targetName !== a.name);
      }
      recordDecision(p, item, who, prev, a.pic, payload.note);
      break;
    }
    case 'budget_item': {
      const b = pr.budget.find((x) => x.id === ref.entityId);
      if (!b) return { ok: false, error: 'Budget item not found.' };
      const prev = String(b.amount);
      if (val) {
        const parsed = Number(val.replace(/[^\d.-]/g, ''));
        if (Number.isNaN(parsed) || parsed < 0) {
          return { ok: false, error: 'Enter a valid non-negative amount.' };
        }
        b.amount = parsed;
      }
      b.costType = 'known';
      b.status = 'confirmed';
      b.authority = 'user_confirmed';
      b.editedBy = 'user';
      recordDecision(p, item, who, prev, String(b.amount), payload.note);
      break;
    }
    case 'kpi_target': {
      const k = as.kpis.find((x) => x.id === ref.entityId);
      if (!k) return { ok: false, error: 'KPI not found.' };
      const parsed = Number(val.replace(/[^\d.-]/g, ''));
      if (Number.isNaN(parsed)) return { ok: false, error: 'Enter a valid numeric KPI target.' };
      const prev = k.target != null ? String(k.target) : '';
      k.target = parsed;
      k.status = 'confirmed';
      k.authority = 'user_confirmed';
      k.confirmedAt = now;
      k.editedBy = 'user';
      recordDecision(p, item, who, prev, String(parsed), payload.note);
      break;
    }
    case 'kpi_baseline': {
      const k = as.kpis.find((x) => x.id === ref.entityId);
      if (!k) return { ok: false, error: 'KPI not found.' };
      const prev = k.baseline || '';
      k.baseline = val;
      k.baselineStatus = 'confirmed';
      k.editedBy = 'user';
      recordDecision(p, item, who, prev, val, payload.note);
      break;
    }
    case 'kpi_period': {
      const k = as.kpis.find((x) => x.id === ref.entityId);
      if (!k) return { ok: false, error: 'KPI not found.' };
      const prev = k.period || '';
      k.period = val;
      k.measurementPeriodStatus = 'confirmed';
      k.editedBy = 'user';
      recordDecision(p, item, who, prev, val, payload.note);
      break;
    }
    case 'kpi_approval': {
      const k = as.kpis.find((x) => x.id === ref.entityId);
      if (!k) return { ok: false, error: 'KPI not found.' };
      const prev = k.status || 'proposed';
      k.status = 'confirmed';
      k.authority = 'user_confirmed';
      k.confirmedAt = now;
      k.editedBy = 'user';
      recordDecision(p, item, who, prev, 'confirmed', payload.note);
      break;
    }
    case 'clarification_item': {
      const allQ = [
        ...(pr.batchClarification?.critical || []),
        ...(pr.batchClarification?.important || []),
      ];
      const q = allQ.find((x) => x.id === ref.entityId);
      if (!q) return { ok: false, error: 'Clarification item not found.' };
      const prev = q.status;
      q.status = 'resolved';
      recordDecision(p, item, who, prev, val || 'resolved', payload.note);
      break;
    }
    case 'creative_strategy_part': {
      const partKey = ref.creativePartKey;
      const part = partKey ? pr.creativeStrategy?.[partKey] : undefined;
      if (!part) return { ok: false, error: 'Creative strategy section not found.' };
      const prev = part.status || 'proposed';
      if (payload.reject) {
        part.status = 'rejected';
        recordDecision(p, item, who, prev, 'rejected', payload.note || 'Rejected by user');
      } else {
        part.status = 'confirmed';
        recordDecision(p, item, who, prev, 'confirmed', payload.note);
      }
      break;
    }
    case 'creative_strategy_pillar': {
      const pl = (pr.creativeStrategy?.contentPillars || []).find((x) => x.id === ref.entityId);
      if (!pl) return { ok: false, error: 'Content pillar not found.' };
      const prev = pl.status || 'proposed';
      if (payload.reject) {
        pl.status = 'rejected';
        recordDecision(p, item, who, prev, 'rejected', payload.note || 'Rejected by user');
      } else {
        pl.status = 'confirmed';
        pl.authority = 'user_confirmed';
        recordDecision(p, item, who, prev, 'confirmed', payload.note);
      }
      break;
    }
    case 'post_final_section': {
      const sec = ref.sectionKey;
      if (sec) {
        const fa = ensureAudit(p);
        const cur = computeSectionFingerprints(p);
        fa.sectionFingerprints = { ...(fa.sectionFingerprints || {}), [sec]: cur[sec] };
        recordDecision(p, item, who, 'modified_after_final', 're_approved', payload.note);
      }
      break;
    }
  }

  return { ok: true };
}

/**
 * Approve All — strictly approves ONLY `approval_required` items.
 * Never auto-approves `manual_input_required`, `verification_required`, or `review_edit_required`.
 */
export function approveAllSafeItemsInPlace(p: Project, approvedBy: string): { approvedCount: number; skippedCount: number } {
  const items = detectFinalApprovalItems(p);
  let approvedCount = 0;
  let skippedCount = 0;
  for (const item of items) {
    if (item.actionType === 'approval_required') {
      const res = applyFinalApprovalActionInPlace(p, item, { approvedBy });
      if (res.ok) approvedCount++;
    } else {
      skippedCount++;
    }
  }
  return { approvedCount, skippedCount };
}

/**
 * Finalize Project Document — only succeeds when zero mandatory items remain.
 * Captures section fingerprints and audit metadata.
 */
export function finalizeProjectDocumentInPlace(
  p: Project,
  finalizedBy: string,
): { ok: boolean; error?: string; remainingMandatory: number } {
  const items = detectFinalApprovalItems(p);
  const mandatoryRemaining = items.filter((i) => i.mandatory);
  if (mandatoryRemaining.length > 0) {
    return {
      ok: false,
      error: `${mandatoryRemaining.length} mandatory item(s) still require action before finalization.`,
      remainingMandatory: mandatoryRemaining.length,
    };
  }
  const now = new Date().toISOString();
  const fa = ensureAudit(p);
  fa.status = 'final';
  fa.finalizedAt = now;
  fa.finalizedBy = finalizedBy.trim() || p.owner || 'User';
  fa.sectionFingerprints = computeSectionFingerprints(p);
  p.proposal.completed = true;
  p.history = [
    ...(p.history || []),
    {
      id: `fa_${Date.now()}`,
      ts: now,
      text: {
        en: `Document finalized by ${fa.finalizedBy} (${fa.decisions.length} approvals recorded)`,
        id: `Dokumen difinalisasi oleh ${fa.finalizedBy} (${fa.decisions.length} persetujuan dicatat)`,
      },
    },
  ];
  return { ok: true, remainingMandatory: 0 };
}
