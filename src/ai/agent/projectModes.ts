/**
 * Phase 2 — Read-Only Operating Mode Classification & Deterministic Project Reports
 * (Understand Project, Audit Project, Monitor Project)
 *
 * Strictly Read-Only:
 * - Never mutates Project data.
 * - Never alters Flow A (create_project) or Flow B (update_project) routing.
 * - Separates deterministic Workflow Core facts/calculations from AI analysis.
 */
import type {
  ChangeOperation,
  ChangeProposalSection,
  Lang,
  Project,
  ProposedChangeSet,
  Storyboard,
  StructuralCollectionKey,
} from '../../types';
import {
  activityProgress,
  budgetOf,
  deliverableCompletionSummary,
  healthOf,
  isApproved,
  kpiStatus,
  timelineStatus,
  todayISO,
} from '../../calc';
import { summarizeBudget } from './budget';
import { runPreflight } from './preflight';
import { buildVerifyResolveState } from '../verifyResolve/verifyResolveEngine';
import { getFinalApprovalSummary } from '../finalApproval/finalApprovalEngine';
import { stageAndValidateChangeSet, StageChangeItemInput } from './changeProposalEngine';

export type AgentOperatingMode =
  | 'create_project'
  | 'update_project'
  | 'understand_project'
  | 'audit_project'
  | 'monitor_project'
  | 'recommend_improvements'
  | 'optimize_project'
  | 'analyze_or_chat';

export interface ModeClassificationResult {
  mode: AgentOperatingMode;
  readOnly: boolean;
  ambiguous: boolean;
  reason: string;
}

const OPTIMIZE_RE =
  /\b(optimalkan|optimasi|optimize|optimization|review\s+(?:and|&|dan)\s+(?:optimize|optimalkan)|tingkatkan\s+(?:distribusi|alokasi|rencana|timeline|jadwal|budget|anggaran|kpi|tim|proyek)|improve\s+(?:the\s+)?(?:project\s+)?(?:timeline|deliverable\s+distribution|team\s+assignments?|budget\s+allocation|kpi\s+execution|entire\s+project)|optimasi\s+(?:timeline|jadwal|budget|anggaran|deliverable|tim|kpi|proyek)|revisi\s+proposal\s+perubahan)\b/i;

const RECOMMEND_RE =
  /\b(rekomendasi(?:kan)?\s+(?:perbaikan|perubahan|optimasi|peningkatan)|saran(?:kan)?\s+(?:perbaikan|perubahan)|recommend\s+(?:improvements?|changes?)|suggest\s+(?:improvements?|changes?)|propose\s+(?:improvements?|changes?)|peluang\s+perbaikan|usulkan\s+(?:perbaikan|perubahan)|prioritas\s+perbaikan)\b/i;

const MONITOR_RE =
  /\b(monitor(?:ing)?|progres(?:s)?|kemajuan|eksekusi|execution|terlambat|keterlambatan|delay(?:ed)?|overdue|realisasi|actual(?:\s+performance|\s+spend|\s+expense|\s+kpi)?|pengeluaran|expenses?|budget\s+(?:consumption|variance|burn|terpakai|realisasi)|deliverable\s+(?:completion|selesai|tercapai)|kpi\s+actual|capaian\s+kpi|kesehatan\s+proyek|project\s+health|kendala|open\s+issues?|workload\s+pic|beban\s+kerja\s+pic)\b/i;

const AUDIT_RE =
  /\b(audit|kelengkapan|completeness|inkonsisten(?:si)?|inconsisten(?:cy|cies)|kesiapan|readiness|preflight|validasi|validation|evaluasi\s+(?:kualitas|proyek|proposal|strategi|rencana)|review\s+(?:proyek|proposal|kelengkapan|menyeluruh)|temuan|findings?|kelemahan|weakness(?:es)?|risiko\s+(?:proyek|proposal)|gap\s+analisis|check\s+consistency|apa\s+yang\s+(?:kurang|salah|belum\s+lengkap|bermasalah)|what\s+is\s+missing|conflicts?|konflik)\b/i;

const UNDERSTAND_RE =
  /\b(jelaskan|ringkas(?:kan)?|rangkum(?:kan)?|summarize|summary|explain|status\s+proyek|project\s+status|apa\s+(?:objective|tujuan|strategi|target|budget|anggaran|deliverables?|timeline|jadwal|kpi|scope|audience)|what\s+(?:is|are)\s+(?:the\s+)?(?:status|objective|strategy|deliverables?|timeline|budget|kpi|target|audience|scope)|siapa\s+(?:pic|owner|lead)|who\s+is\s+(?:pic|owner|lead)|kapan\s+(?:mulai|selesai|deadline|launch|publish)|when\s+(?:is|does)|berapa\s+(?:budget|anggaran|target|jumlah)|bagaimana\s+(?:strategi|timeline|jadwal|alokasi|struktur))\b/i;

const VAGUE_ONLY_RE =
  /^\s*(?:tolong|bantu(?:\s+saya)?|help(?:\s+me)?|gimana|bagaimana|lanjut|cek|check|ok|oke|hmm|halo|hai|hi|hello)[\s?!.]*$/i;

/**
 * Classifies the operating mode while preserving 100% backward compatibility
 * with existing Phase 2A `detectIntent` (`create_project` and `update_project`).
 */
export function classifyOperatingMode(
  instruction: string,
  activeProject: Project | undefined,
  baseIntent: 'create_project' | 'update_project' | 'analyze_or_chat',
  crossIndustryConsult = false,
): ModeClassificationResult {
  if (baseIntent === 'create_project') {
    return { mode: 'create_project', readOnly: false, ambiguous: false, reason: 'Explicit project creation intent (Flow A).' };
  }
  if (baseIntent === 'update_project') {
    return { mode: 'update_project', readOnly: false, ambiguous: false, reason: 'Explicit project modification intent (Flow B).' };
  }

  // Ambiguous / underspecified prompt check (avoid guessing destructive actions)
  if (VAGUE_ONLY_RE.test(instruction.trim())) {
    return {
      mode: 'analyze_or_chat',
      readOnly: true,
      ambiguous: true,
      reason: 'Instruction is too vague to route to a specific project operation.',
    };
  }

  // Without an active project or when explicitly consulting on another industry -> general Flow C
  if (!activeProject || crossIndustryConsult) {
    return {
      mode: 'analyze_or_chat',
      readOnly: true,
      ambiguous: false,
      reason: crossIndustryConsult ? 'Cross-industry consultation.' : 'General consultation without active project.',
    };
  }

  // Phase 3 Staged Proposal modes (strictly READ-ONLY until explicit user approval!)
  if (OPTIMIZE_RE.test(instruction)) {
    return {
      mode: 'optimize_project',
      readOnly: true,
      ambiguous: false,
      reason: 'Multi-section project optimization requested (staged proposal only, requires approval).',
    };
  }

  if (RECOMMEND_RE.test(instruction)) {
    return {
      mode: 'recommend_improvements',
      readOnly: true,
      ambiguous: false,
      reason: 'Structured improvement recommendations requested (read-only staged proposal).',
    };
  }

  // Project-scoped read-only Phase 2 modes (order: Monitor -> Audit -> Understand)
  if (MONITOR_RE.test(instruction)) {
    return {
      mode: 'monitor_project',
      readOnly: true,
      ambiguous: false,
      reason: 'Execution / monitoring analysis requested on active project.',
    };
  }

  if (AUDIT_RE.test(instruction)) {
    return {
      mode: 'audit_project',
      readOnly: true,
      ambiguous: false,
      reason: 'Structured project audit / completeness / risk check requested.',
    };
  }

  if (UNDERSTAND_RE.test(instruction)) {
    return {
      mode: 'understand_project',
      readOnly: true,
      ambiguous: false,
      reason: 'Project understanding / summary / Q&A requested on active project.',
    };
  }

  return {
    mode: 'analyze_or_chat',
    readOnly: true,
    ambiguous: false,
    reason: 'General analytical/chat query with active project context.',
  };
}

/* ==================== DETERMINISTIC AUDIT REPORT (WORKFLOW CORE) ==================== */

export interface DeterministicAuditFinding {
  finding: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  section: string;
  evidence: string;
  whyItMatters: string;
  recommendedAction: string;
}

export interface DeterministicAuditReport {
  projectId: string;
  projectName: string;
  preflightReady: boolean;
  failCount: number;
  warnCount: number;
  passCount: number;
  verifyResolveActionable: number;
  verifyResolveMandatory: number;
  finalApprovalStatus: 'draft' | 'in_review' | 'final';
  findings: DeterministicAuditFinding[];
  formattedBlock: string;
}

export function buildDeterministicAuditReport(
  p: Project,
  lang: Lang = 'en',
  storyboards: Storyboard[] = [],
): DeterministicAuditReport {
  const pf = runPreflight({
    projectName: p.name,
    projectOwner: p.owner,
    assessment: p.assessment,
    proposal: p.proposal,
    referenceDate: p.proposal.facts?.createdOn || todayISO(),
  });
  const vr = buildVerifyResolveState(p, lang);
  const fa = getFinalApprovalSummary(p);

  const findings: DeterministicAuditFinding[] = [];

  for (const ck of pf.checks) {
    if (ck.status === 'pass') continue;
    findings.push({
      finding: ck.label,
      severity: ck.status === 'fail' ? 'HIGH' : 'MEDIUM',
      section: ck.id,
      evidence: ck.detail,
      whyItMatters:
        ck.status === 'fail'
          ? lang === 'en'
            ? 'Critical validation failure blocks pre-submission readiness.'
            : 'Kegagalan validasi kritis menghalangi kesiapan pengajuan proposal.'
          : lang === 'en'
            ? 'Warning indicates incomplete or unconfirmed information that increases execution risk.'
            : 'Peringatan menandakan informasi belum lengkap atau belum dikonfirmasi sehingga meningkatkan risiko eksekusi.',
      recommendedAction:
        lang === 'en'
          ? 'Review and resolve via Verify & Resolve Center or update the corresponding Planning section.'
          : 'Tinjau dan selesaikan melalui Verify & Resolve Center atau perbarui bagian terkait di Planning.',
    });
  }

  // Add Verify & Resolve category breakdown if actionable items exist
  for (const g of vr.groups) {
    if (g.count === 0) continue;
    findings.push({
      finding: `${g.label[lang]} (${g.count} item${g.count > 1 ? 's' : ''})`,
      severity: g.mandatoryCount > 0 ? 'HIGH' : 'LOW',
      section: g.category,
      evidence: g.items.slice(0, 3).map((i) => `${i.title}: ${i.problemDescription}`).join(' | '),
      whyItMatters:
        lang === 'en'
          ? `${g.mandatoryCount} mandatory item(s) must be confirmed, verified, approved, or resolved before finalization.`
          : `${g.mandatoryCount} item wajib harus dikonfirmasi, diverifikasi, disetujui, atau diselesaikan sebelum finalisasi.`,
      recommendedAction:
        lang === 'en'
          ? 'Open Verify & Resolve Center in Planning → Proposal Preview.'
          : 'Buka Verify & Resolve Center di Planning → Proposal Preview.',
    });
  }

  // Phase 5: Deterministic Creative Intelligence, Relationship & Storyboard Alignment Audit
  // (Only flags contextually relevant issues; optional fields are NEVER treated as errors when irrelevant)
  const cs = p.proposal.creativeStrategy;
  const delivs = p.proposal.deliverables || [];
  const delivIdSet = new Set(delivs.map((d) => d.id));
  const linkedSbs = storyboards.filter((sb) => sb.projectId === p.id);

  if (cs) {
    const pillars = cs.contentPillars || [];
    // 1. Invalid / dangling deliverable IDs on Content Pillars
    for (const pl of pillars) {
      const invalidIds = (pl.linkedDeliverableIds || []).filter((id) => !delivIdSet.has(id));
      if (invalidIds.length > 0) {
        findings.push({
          finding:
            lang === 'en'
              ? `Broken Deliverable Reference on Content Pillar "${pl.name}"`
              : `Referensi Deliverable Tidak Valid pada Content Pillar "${pl.name}"`,
          severity: 'HIGH',
          section: 'creative_strategy',
          evidence: `Pillar "${pl.name}" (${pl.id}) references nonexistent/deleted deliverable ID(s): ${invalidIds.join(', ')}.`,
          whyItMatters:
            lang === 'en'
              ? 'Broken pillar-to-deliverable links invalidate execution coverage tracking.'
              : 'Tautan pillar-ke-deliverable yang rusak membuat pelacakan cakupan eksekusi tidak akurat.',
          recommendedAction:
            lang === 'en'
              ? 'Update linkedDeliverableIds on this pillar via Change Proposal or Planning.'
              : 'Perbarui linkedDeliverableIds pada pillar ini melalui Change Proposal atau Planning.',
        });
      }
      if ((pl.linkedDeliverableIds || []).length === 0 && delivs.length > 0) {
        findings.push({
          finding:
            lang === 'en'
              ? `Content Pillar "${pl.name}" has no supporting deliverables`
              : `Content Pillar "${pl.name}" belum memiliki deliverable pendukung`,
          severity: 'MEDIUM',
          section: 'creative_strategy',
          evidence: `Pillar "${pl.name}" (${pl.id}) has 0 linkedDeliverableIds while project has ${delivs.length} deliverable(s).`,
          whyItMatters:
            lang === 'en'
              ? 'A strategic content pillar without deliverables will not be executed in production.'
              : 'Pilar konten strategis tanpa deliverable tidak akan tereksekusi saat produksi.',
          recommendedAction:
            lang === 'en'
              ? 'Link existing deliverable(s) or propose a new deliverable supporting this pillar.'
              : 'Tautkan deliverable yang ada atau usulkan deliverable baru yang mendukung pilar ini.',
        });
      }
    }

    // 2. Deliverables without strategic pillar alignment (only when pillars exist)
    if (pillars.length > 0 && delivs.length > 0) {
      const coveredDelivIds = new Set(pillars.flatMap((pl) => pl.linkedDeliverableIds || []));
      const unaligned = delivs.filter((d) => !coveredDelivIds.has(d.id));
      if (unaligned.length > 0) {
        findings.push({
          finding:
            lang === 'en'
              ? `${unaligned.length} deliverable(s) not linked to any Content Pillar`
              : `${unaligned.length} deliverable belum ditautkan ke Content Pillar mana pun`,
          severity: 'LOW',
          section: 'deliverables',
          evidence: `Unlinked deliverables: ${unaligned.map((d) => `${d.name} (${d.id})`).join(', ')}.`,
          whyItMatters:
            lang === 'en'
              ? 'Deliverables without pillar mapping may lack clear strategic rationale.'
              : 'Deliverable tanpa pemetaan pilar berisiko kurang selaras dengan strategi konten.',
          recommendedAction:
            lang === 'en'
              ? 'Map these deliverables to relevant Content Pillars or verify if they are standalone assets.'
              : 'Petakan deliverable ini ke Content Pillar terkait atau pastikan apakah merupakan aset mandiri.',
        });
      }
    }

    // 3. Partial Creative Strategy sub-section completeness (only when creativeStrategy exists)
    const missingCsParts: string[] = [];
    if (!cs.creativeConcept?.bigIdea && !cs.creativeConcept?.coreMessage) missingCsParts.push('Creative Concept');
    if (!cs.creativeDirection?.visualTreatment && !cs.creativeDirection?.toneOfVoice) missingCsParts.push('Creative Direction');
    if (!cs.contentStrategy?.channelRoles && !cs.contentStrategy?.publishingCadence) missingCsParts.push('Content Strategy');
    if (missingCsParts.length > 0) {
      findings.push({
        finding:
          lang === 'en'
            ? `Incomplete Structured Creative Strategy (${missingCsParts.join(', ')})`
            : `Structured Creative Strategy Belum Lengkap (${missingCsParts.join(', ')})`,
        severity: 'LOW',
        section: 'creative_strategy',
        evidence: `Missing optional creative breakdown sub-sections: ${missingCsParts.join(', ')}.`,
        whyItMatters:
          lang === 'en'
            ? 'Completing structured creative direction improves execution alignment across creative & production teams.'
            : 'Melengkapi panduan kreatif terstruktur meningkatkan keselarasan eksekusi lintas tim kreatif & produksi.',
        recommendedAction:
          lang === 'en'
            ? 'Request Workflow Agent to propose structured Creative Concept/Direction/Content Strategy values.'
            : 'Minta Workflow Agent menyusun usulan nilai Creative Concept/Direction/Content Strategy.',
      });
    }

    // 4. Narrative (proposal.approach) vs Structured (proposal.creativeStrategy) divergence detection
    const approachLow = (p.proposal.approach || '').toLowerCase();
    if (approachLow.trim().length > 20) {
      const missingPillarNames = pillars
        .map((pl) => pl.name.trim())
        .filter((nm) => nm.length >= 4 && !approachLow.includes(nm.toLowerCase()));
      const bigIdea = (cs.creativeConcept?.bigIdea || '').trim();
      const bigIdeaTokens = bigIdea
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 5);
      const bigIdeaMentioned = bigIdeaTokens.length === 0 || bigIdeaTokens.some((w) => approachLow.includes(w));

      if (missingPillarNames.length > 0 || !bigIdeaMentioned) {
        const reasons: string[] = [];
        if (missingPillarNames.length > 0) reasons.push(`Content Pillars not mentioned in proposal.approach: ${missingPillarNames.join(', ')}`);
        if (!bigIdeaMentioned) reasons.push(`Creative Concept Big Idea ("${bigIdea.slice(0, 60)}") not reflected in proposal.approach`);
        findings.push({
          finding:
            lang === 'en'
              ? 'Narrative Strategy (proposal.approach) diverges from Structured Creative Strategy'
              : 'Inkonsistensi antara Narasi Strategi (proposal.approach) dan Structured Creative Strategy',
          severity: 'MEDIUM',
          section: 'creative_strategy',
          evidence: reasons.join(' | '),
          whyItMatters:
            lang === 'en'
              ? 'Executive narrative and structured creative breakdown should stay aligned without silently overwriting either.'
              : 'Ringkasan strategi eksekutif dan rincian kreatif terstruktur perlu selaras agar tidak membingungkan tim.',
          recommendedAction:
            lang === 'en'
              ? 'Review both representations and approve a targeted Change Proposal to align them.'
              : 'Tinjau kedua representasi lalu setujui Change Proposal untuk menyelaraskannya.',
        });
      }
    }
  }

  // 5. Production Requirements completeness (ONLY relevant when project has Shooting/Production activities)
  const hasProdActivity = (p.proposal.activities || []).some((a) =>
    /\b(shoot(?:ing)?|syuting|produksi|production|filming)\b/i.test(a.name),
  );
  if (hasProdActivity && !cs?.productionRequirements && !p.proposal.facts?.equipment?.length && !p.proposal.facts?.talents?.length) {
    findings.push({
      finding:
        lang === 'en'
          ? 'Production Requirements not documented for production activities'
          : 'Production Requirements belum terdokumentasi untuk aktivitas produksi',
      severity: 'LOW',
      section: 'creative_strategy',
      evidence: 'Project includes shooting/production activities, but proposal.creativeStrategy.productionRequirements is empty.',
      whyItMatters:
        lang === 'en'
          ? 'Documenting equipment, talents, locations, and shoot days prevents on-set delays and budget surprises.'
          : 'Mendokumentasikan peralatan, talent, lokasi, dan hari syuting mencegah kendala lapangan dan pembengkakan biaya.',
      recommendedAction:
        lang === 'en'
          ? 'Add structured productionRequirements via Change Proposal (equipment, talents, locations, shootDays).'
          : 'Tambahkan productionRequirements terstruktur melalui Change Proposal (equipment, talents, locations, shootDays).',
    });
  }

  // 6. Storyboard-to-Deliverable Alignment (Read-Only)
  for (const sb of linkedSbs) {
    if (sb.deliverableId && !delivIdSet.has(sb.deliverableId)) {
      findings.push({
        finding:
          lang === 'en'
            ? `Storyboard "${sb.title}" links to a missing/deleted Deliverable`
            : `Storyboard "${sb.title}" tertaut ke Deliverable yang sudah tidak ada`,
        severity: 'HIGH',
        section: 'storyboards',
        evidence: `Storyboard "${sb.title}" (${sb.id}) has deliverableId="${sb.deliverableId}", which does not exist in proposal.deliverables.`,
        whyItMatters:
          lang === 'en'
            ? 'Production storyboards must map to active project deliverables.'
            : 'Storyboard produksi harus terhubung ke deliverable proyek yang masih aktif.',
        recommendedAction:
          lang === 'en'
            ? 'Relink the storyboard to a valid deliverable in the Storyboard module.'
            : 'Hubungkan ulang storyboard ke deliverable yang valid di modul Storyboard.',
      });
    }
    const scenes = sb.scenes || [];
    if (scenes.length > 0) {
      const emptyScripts = scenes.filter((s) => !s.voiceOver?.trim() && !s.description?.trim()).length;
      if (emptyScripts > 0) {
        findings.push({
          finding:
            lang === 'en'
              ? `Storyboard "${sb.title}" has ${emptyScripts}/${scenes.length} incomplete scene(s)`
              : `Storyboard "${sb.title}" memiliki ${emptyScripts}/${scenes.length} adegan belum lengkap`,
          severity: 'LOW',
          section: 'storyboards',
          evidence: `${emptyScripts} scene(s) have empty voice-over and empty visual description.`,
          whyItMatters:
            lang === 'en'
              ? 'Incomplete scenes slow down pre-production sign-off and shooting execution.'
              : 'Adegan yang belum lengkap memperlambat persetujuan pra-produksi dan eksekusi syuting.',
          recommendedAction:
            lang === 'en'
              ? 'Complete the missing scene scripts/descriptions in the Storyboard module.'
              : 'Lengkapi naskah/deskripsi adegan yang kosong di modul Storyboard.',
        });
      }
    }
  }

  const failCount = pf.checks.filter((c) => c.status === 'fail').length;
  const warnCount = pf.checks.filter((c) => c.status === 'warn').length;
  const passCount = pf.checks.filter((c) => c.status === 'pass').length;

  const lines = [
    `[DETERMINISTIC WORKFLOW CORE AUDIT — AUTHORITATIVE FACTS]`,
    `Project: ${p.name} | Status: ${p.status} | Management Approved: ${isApproved(p) ? 'YES' : 'NO'}`,
    `Preflight: ${pf.ready ? 'READY' : 'BLOCKED'} (PASS=${passCount}, WARN=${warnCount}, FAIL=${failCount})`,
    `Verify & Resolve: ${vr.totalActionable} actionable (${vr.mandatoryCount} mandatory, ${vr.progressPercent}% handled)`,
    `Final Approval Status: ${fa.status.toUpperCase()}${fa.postFinalChangedSections.length ? ` (Modified after Final: ${fa.postFinalChangedSections.join(', ')})` : ''}`,
    findings.length > 0
      ? `Deterministic Findings (${findings.length}):\n` +
        findings
          .map(
            (f, i) =>
              `${i + 1}. [${f.severity}] (${f.section}) ${f.finding} — Evidence: ${f.evidence}`,
          )
          .join('\n')
      : 'Deterministic Findings: None — all automated Workflow Core checks passed.',
  ];

  return {
    projectId: p.id,
    projectName: p.name,
    preflightReady: pf.ready,
    failCount,
    warnCount,
    passCount,
    verifyResolveActionable: vr.totalActionable,
    verifyResolveMandatory: vr.mandatoryCount,
    finalApprovalStatus: fa.status,
    findings,
    formattedBlock: lines.join('\n'),
  };
}

/* ==================== DETERMINISTIC MONITORING REPORT (WORKFLOW CORE) ==================== */

export interface DeterministicMonitoringReport {
  projectId: string;
  projectName: string;
  isExecutingOrCompleted: boolean;
  overallProgressPct: number;
  healthLevel: 'good' | 'attention' | 'risk';
  timelineState: string;
  delayedActivities: Array<{ name: string; dueDate: string; progress: number; pic: string }>;
  overdueMilestones: Array<{ name: string; date: string }>;
  budgetApproved: number | undefined;
  budgetActual: number;
  budgetCommitted: number | undefined;
  budgetVariance: number | undefined;
  deliverablesCompleted: number;
  deliverablesTarget: number;
  kpiComparisons: Array<{ name: string; target?: number; actual?: number; unit: string; status: string }>;
  openRisksCount: number;
  missingPicCount: number;
  formattedBlock: string;
}

export function buildDeterministicMonitoringReport(p: Project): DeterministicMonitoringReport {
  const today = todayISO();
  const acts = p.activities || [];
  const overallProgressPct = activityProgress(p);
  const hl = healthOf(p);
  const timelineState = timelineStatus(p);
  const bCalc = budgetOf(p);
  const bs = summarizeBudget(p.proposal, { approved: p.approvedBudget, actual: bCalc.actual });
  const delSum = deliverableCompletionSummary(p);

  const delayedActivities = acts
    .filter(
      (a) =>
        a.status !== 'completed' &&
        a.status !== 'cancelled' &&
        a.status !== 'descoped' &&
        Boolean(a.dueDate) &&
        a.dueDate < today,
    )
    .map((a) => ({ name: a.name, dueDate: a.dueDate, progress: a.progress, pic: a.pic || 'TBD' }));

  const miles = (p.milestones && p.milestones.length > 0 ? p.milestones : p.proposal.milestones) || [];
  const overdueMilestones = miles
    .filter((m) => Boolean(m.date) && m.date < today && !p.milestoneCompletion?.[m.id]?.completed)
    .map((m) => ({ name: m.name, date: m.date }));

  const kpiList = (p.kpiTargets && p.kpiTargets.length > 0 ? p.kpiTargets : p.assessment.kpis) || [];
  const kpiComparisons = kpiList.map((k) => {
    const actual = p.kpiResults?.[k.id]?.actual ?? k.actual;
    return {
      name: k.name,
      target: k.target,
      actual,
      unit: k.unit || '',
      status: actual != null ? kpiStatus(k, actual) : 'not_recorded',
    };
  });

  const openRisksCount = (p.proposal.riskRegister || []).filter((r) => r.status === 'open').length;
  const missingPicCount =
    acts.filter((a) => !a.pic || /^(tbd|needs_confirmation)$/i.test(a.pic.trim())).length +
    (acts.length === 0
      ? (p.proposal.activities || []).filter((a) => !a.pic || /^(tbd|needs_confirmation)$/i.test(a.pic.trim())).length
      : 0);

  const isExecutingOrCompleted =
    p.status === 'executing' ||
    p.status === 'completed' ||
    acts.length > 0 ||
    (p.expenses || []).length > 0 ||
    (p.progressReports || []).length > 0;

  const fmtRp = (v?: number) => (v != null ? `Rp ${Math.round(v).toLocaleString('id-ID')}` : 'Not Set / Pending');
  const budgetVariance = bs.approved != null ? bs.approved - bCalc.actual : undefined;

  const lines = [
    `[DETERMINISTIC WORKFLOW CORE MONITORING DATA — DO NOT FABRICATE NUMBERS]`,
    `Project: ${p.name} | Lifecycle Status: ${p.status} | Execution Started: ${isExecutingOrCompleted ? 'YES' : 'NO (still in planning/drafting)'}`,
    `Deterministic Calculations: Overall Progress=${overallProgressPct}% | Health=${hl.level.toUpperCase()} (${hl.reasons.map((r) => `${r.key}:${r.count}`).join(', ') || 'nominal'}) | Timeline=${timelineState}`,
    `Activities: ${acts.length} tracked | Delayed/Overdue=${delayedActivities.length}${delayedActivities.length ? ` (${delayedActivities.map((a) => `${a.name} due ${a.dueDate} [${a.progress}%, PIC: ${a.pic}]`).join('; ')})` : ''}`,
    `Milestones: ${miles.length} total | Overdue=${overdueMilestones.length}${overdueMilestones.length ? ` (${overdueMilestones.map((m) => `${m.name} due ${m.date}`).join('; ')})` : ''}`,
    `Budget Execution: Approved=${fmtRp(bs.approved)} | Committed=${fmtRp(p.committedCost)} | Actual Expenses=${fmtRp(bCalc.actual)} (${(p.expenses || []).length} record(s)) | Variance=${fmtRp(budgetVariance)}`,
    `Deliverables Completion: ${delSum.totalCompleted}/${delSum.totalTarget}`,
    `KPI Actual vs Target: ${kpiComparisons.map((k) => `${k.name}: actual=${k.actual ?? 'NOT RECORDED'} vs target=${k.target ?? 'TBD'} ${k.unit} [${k.status}]`).join('; ') || '(none)'}`,
    `Open Risks: ${openRisksCount} | Missing PIC Assignments: ${missingPicCount}`,
  ];

  return {
    projectId: p.id,
    projectName: p.name,
    isExecutingOrCompleted,
    overallProgressPct,
    healthLevel: hl.level,
    timelineState,
    delayedActivities,
    overdueMilestones,
    budgetApproved: bs.approved,
    budgetActual: bCalc.actual,
    budgetCommitted: p.committedCost,
    budgetVariance,
    deliverablesCompleted: delSum.totalCompleted,
    deliverablesTarget: delSum.totalTarget,
    kpiComparisons,
    openRisksCount,
    missingPicCount,
    formattedBlock: lines.join('\n'),
  };
}

/* ==================== MODE-SPECIFIC PROMPT ADDONS (READ-ONLY) ==================== */

export function buildPhase2ModePromptAddon(
  mode: AgentOperatingMode,
  p: Project,
  lang: Lang,
  storyboards: Storyboard[] = [],
): { deterministicBlock: string; instructionAddon: string } {
  if (mode === 'audit_project') {
    const audit = buildDeterministicAuditReport(p, lang, storyboards);
    const instructionAddon =
      lang === 'en'
        ? [
            'OPERATING MODE: AUDIT PROJECT (READ-ONLY).',
            'You MUST strictly separate:',
            '1. **Deterministic Validation Findings** (from Workflow Core Preflight, Verify & Resolve, and Final Approval — report accurately without altering or dismissing them).',
            '2. **AI Strategic & Execution Assessment** (your qualitative evaluation of strategic alignment, completeness, timeline feasibility, deliverables, budget adequacy, KPIs, PICs, dependencies, and risks).',
            'For every finding, include: Finding, Severity (HIGH/MEDIUM/LOW), Project Section, Evidence/Source, Why it matters, and Recommended Action.',
            'NEVER invent missing values, NEVER treat AI opinion as deterministic validation, and NEVER claim changes were saved.',
          ].join('\n')
        : [
            'MODE OPERASI: AUDIT PROYEK (READ-ONLY).',
            'Anda WAJIB memisahkan secara tegas:',
            '1. **Temuan Validasi Deterministik (Workflow Core)** — dari Preflight, Verify & Resolve, dan Final Approval (laporkan akurat apa adanya).',
            '2. **Penilaian Strategis & Eksekusi AI** — evaluasi kualitatif atas keselarasan strategi, kelengkapan, kelayakan timeline, deliverables, kecukupan anggaran, KPI, PIC, dependency, dan risiko.',
            'Untuk setiap temuan, wajib sertakan: Temuan, Severity (HIGH/MEDIUM/LOW), Bagian Proyek, Bukti/Sumber Data, Dampak/Kenapa Penting, dan Rekomendasi Tindakan.',
            'DILARANG mengarang data kosong, DILARANG menyamakan opini AI dengan hasil validasi deterministik, dan DILARANG mengklaim ada perubahan yang disimpan.',
          ].join('\n');
    return { deterministicBlock: audit.formattedBlock, instructionAddon };
  }

  if (mode === 'monitor_project') {
    const mon = buildDeterministicMonitoringReport(p);
    const instructionAddon =
      lang === 'en'
        ? [
            'OPERATING MODE: MONITOR PROJECT (READ-ONLY).',
            'Structure your response into 4 clearly labeled sections:',
            '1. **Actual Project Data** (only recorded progress, expenses, deliverables, KPI actuals, and issues).',
            '2. **Deterministic Calculations** (overall progress %, health level, timeline status, budget variance, overdue items from Workflow Core).',
            '3. **AI Analysis** (root-cause patterns, bottlenecks, PIC workload/missing assignments, and risk signals).',
            '4. **Recommendations** (concrete, prioritized next steps grounded strictly in actual monitoring data).',
            'NEVER fabricate progress percentages, expenses, KPI actuals, or events that are NOT recorded. If execution has not started yet, state that explicitly.',
          ].join('\n')
        : [
            'MODE OPERASI: MONITOR PROYEK (READ-ONLY).',
            'Susun jawaban dalam 4 bagian berlabel jelas:',
            '1. **Data Aktual Proyek** (hanya progres, pengeluaran, deliverable, KPI aktual, dan kendala yang benar-benar tercatat).',
            '2. **Kalkulasi Deterministik (Workflow Core)** (progres keseluruhan %, status kesehatan, status timeline, selisih anggaran, aktivitas/milestone terlambat).',
            '3. **Analisis AI** (pola hambatan, bottleneck, beban/kekosongan PIC, dan sinyal risiko).',
            '4. **Rekomendasi Tindakan** (langkah konkret berbasis data monitoring aktual).',
            'DILARANG mengarang progres, pengeluaran, realisasi KPI, atau kejadian yang tidak tercatat. Jika proyek belum masuk tahap eksekusi, nyatakan secara eksplisit.',
          ].join('\n');
    return { deterministicBlock: mon.formattedBlock, instructionAddon };
  }

  if (mode === 'understand_project') {
    const instructionAddon =
      lang === 'en'
        ? [
            'OPERATING MODE: UNDERSTAND PROJECT (READ-ONLY).',
            'Answer accurately using the Active Project Context provided.',
            'Explicitly distinguish between Confirmed/Approved values, Proposed/Estimated values, Actual execution values, and Missing/NEEDS_CONFIRMATION values.',
            'Respect Protected ARAHKAN Strategic Anchors when present. Never invent missing information or claim any edits were made.',
          ].join('\n')
        : [
            'MODE OPERASI: PEMAHAMAN PROYEK (READ-ONLY).',
            'Jawab secara akurat dan ringkas berdasarkan Konteks Proyek Aktif yang tersedia.',
            'Bedakan secara eksplisit antara nilai Terkonfirmasi/Disetujui (Confirmed/Approved), Usulan/Estimasi (Proposed/Estimated), Realisasi Aktual (Actual), dan Informasi Kosong (NEEDS_CONFIRMATION).',
            'Hormati Protected ARAHKAN Strategic Anchors bila ada. Jangan mengarang data yang kosong atau mengklaim perubahan disimpan.',
          ].join('\n');
    return { deterministicBlock: '', instructionAddon };
  }

  return { deterministicBlock: '', instructionAddon: '' };
}

/* ==================== PHASE 3: STAGED RECOMMENDATION & OPTIMIZATION HELPERS ==================== */

/**
 * Lists valid canonical editable fieldPaths with real IDs from the active project
 * so Gemini can propose exact, machine-applicable Before -> After changes without inventing IDs.
 * Phase 4: Fixed assessment.audience canonical mapping + added complete field coverage across all sections.
 */
export function buildEditableFieldCatalog(p: Project): string {
  const lines: string[] = [
    '[VALID EDITABLE FIELD PATHS FOR PROPOSED CHANGES — USE ONLY THESE EXACT PATHS]',
    `- owner (Project Lead / Owner, current: "${p.owner || ''}")`,
    `- description (Project Description)`,
    `- assessment.background`,
    `- assessment.problem`,
    `- assessment.objective${p.arahkanRef?.sessionId ? ' [PROTECTED ARAHKAN ANCHOR — avoid modifying unless strictly necessary]' : ''}`,
    `- assessment.audience (Target Audience)`,
    `- assessment.outcome (Expected Outcome)`,
    `- assessment.includedScope`,
    `- assessment.excludedScope`,
    `- assessment.swot.strengths`,
    `- assessment.swot.weaknesses`,
    `- assessment.swot.opportunities`,
    `- assessment.swot.threats`,
    `- proposal.approach`,
    `- proposal.rationale`,
    `- proposal.startDate (current: "${p.proposal?.startDate || p.startDate || ''}")`,
    `- proposal.endDate (current: "${p.proposal?.endDate || p.endDate || ''}")`,
  ];

  for (const a of (p.proposal?.activities || []).slice(0, 20)) {
    lines.push(
      `- proposal.activities[id=${a.id}].name (current: "${a.name}")`,
      `- proposal.activities[id=${a.id}].pic (current: "${a.pic || ''}", activity: "${a.name}")`,
      `- proposal.activities[id=${a.id}].deliverable (current: "${a.deliverable || ''}")`,
      `- proposal.activities[id=${a.id}].startDate (current: "${a.startDate || ''}")`,
      `- proposal.activities[id=${a.id}].dueDate (current: "${a.dueDate || ''}")`,
      `- proposal.activities[id=${a.id}].dependencies (string[] of activity IDs, current: ${JSON.stringify(a.dependencies || [])})`,
    );
  }
  for (const m of (p.proposal?.milestones || []).slice(0, 15)) {
    lines.push(
      `- proposal.milestones[id=${m.id}].name (current: "${m.name}")`,
      `- proposal.milestones[id=${m.id}].date (YYYY-MM-DD, current: "${m.date || ''}")`,
    );
  }
  for (const d of (p.proposal?.deliverables || []).slice(0, 15)) {
    lines.push(
      `- proposal.deliverables[id=${d.id}].name (current: "${d.name}")`,
      `- proposal.deliverables[id=${d.id}].quantity (number, current: ${d.quantity})`,
      `- proposal.deliverables[id=${d.id}].specs (current: "${d.specs || ''}")`,
      `- proposal.deliverables[id=${d.id}].channel (current: "${d.channel || ''}")`,
      `- proposal.deliverables[id=${d.id}].deadline (YYYY-MM-DD, current: "${d.deadline || ''}")`,
      `- proposal.deliverables[id=${d.id}].pic (current: "${d.pic || ''}")`,
    );
  }
  for (const b of (p.proposal?.budget || []).slice(0, 15)) {
    lines.push(
      `- proposal.budget[id=${b.id}].category (current: "${b.category}")`,
      `- proposal.budget[id=${b.id}].description (current: "${b.description}")`,
      `- proposal.budget[id=${b.id}].amount (number in IDR, current: ${b.amount})`,
      `- proposal.budget[id=${b.id}].costType ('known'|'estimated'|'tbd', current: "${b.costType || 'known'}")`,
    );
  }
  const isArahkan = Boolean(p.arahkanRef?.sessionId);
  const kpiList = (p.kpiTargets && p.kpiTargets.length > 0 ? p.kpiTargets : p.assessment?.kpis) || [];
  for (const k of kpiList.slice(0, 15)) {
    const isLocked = isArahkan && (k.status === 'confirmed' || k.authority === 'user_confirmed');
    lines.push(
      `- kpiTargets[id=${k.id}].target (number, current: ${k.target ?? 'null'}, name: "${k.name}"${isLocked ? ' [LOCKED ARAHKAN KPI]' : ''})`,
      `- kpiTargets[id=${k.id}].unit (current: "${k.unit || ''}")`,
      `- kpiTargets[id=${k.id}].baseline (current: "${k.baseline || ''}")`,
      `- kpiTargets[id=${k.id}].period (current: "${k.period || ''}")`,
      `- kpiTargets[id=${k.id}].method (current: "${k.method || ''}")`,
    );
  }
  for (const r of (p.proposal?.riskRegister || []).slice(0, 10)) {
    lines.push(
      `- proposal.riskRegister[id=${r.id}].mitigation (risk: "${r.description}")`,
      `- proposal.riskRegister[id=${r.id}].probability ('low'|'medium'|'high', current: "${r.probability}")`,
      `- proposal.riskRegister[id=${r.id}].impact ('low'|'medium'|'high', current: "${r.impact}")`,
      `- proposal.riskRegister[id=${r.id}].pic (current: "${r.pic || ''}")`,
      `- proposal.riskRegister[id=${r.id}].status ('open'|'mitigated'|'closed', current: "${r.status}")`,
    );
  }
  // Phase 5: Structured Creative Strategy canonical paths
  lines.push(
    `- proposal.creativeStrategy.creativeConcept.bigIdea`,
    `- proposal.creativeStrategy.creativeConcept.coreMessage`,
    `- proposal.creativeStrategy.creativeConcept.emotionalHook`,
    `- proposal.creativeStrategy.creativeDirection.visualTreatment`,
    `- proposal.creativeStrategy.creativeDirection.toneOfVoice`,
    `- proposal.creativeStrategy.creativeDirection.artDirectionNotes`,
    `- proposal.creativeStrategy.creativeDirection.referenceStyle`,
    `- proposal.creativeStrategy.contentStrategy.channelRoles`,
    `- proposal.creativeStrategy.contentStrategy.publishingCadence`,
    `- proposal.creativeStrategy.contentStrategy.ctaAndConversion`,
    `- proposal.creativeStrategy.contentStrategy.distributionPlan`,
    `- proposal.creativeStrategy.productionRequirements.equipment (string[])`,
    `- proposal.creativeStrategy.productionRequirements.talents (string[])`,
    `- proposal.creativeStrategy.productionRequirements.locations (string[])`,
    `- proposal.creativeStrategy.productionRequirements.crewSummary`,
    `- proposal.creativeStrategy.productionRequirements.shootDays (number)`,
    `- proposal.creativeStrategy.productionRequirements.specialNotes`,
  );
  for (const pl of (p.proposal?.creativeStrategy?.contentPillars || []).slice(0, 15)) {
    lines.push(
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].name (current: "${pl.name}")`,
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].purpose (current: "${pl.purpose}")`,
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].keyMessage (current: "${pl.keyMessage}")`,
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].targetAudienceSegment (current: "${pl.targetAudienceSegment || ''}")`,
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].channels (string[], current: ${JSON.stringify(pl.channels || [])})`,
      `- proposal.creativeStrategy.contentPillars[id=${pl.id}].linkedDeliverableIds (string[] of valid deliverable IDs, current: ${JSON.stringify(pl.linkedDeliverableIds || [])})`,
    );
  }
  lines.push(
    '',
    '[SUPPORTED STRUCTURAL OPERATIONS: op="add" | op="remove" on collections: deliverables, activities, milestones, budget, kpis, riskRegister, contentPillars]',
    '[FORBIDDEN / PROTECTED: NEVER propose edits to monitoring actuals (expenses, kpiResults, deliverableProgress, progressReports, closure), approvals/finalApproval, or storyboards (read-only in Phase 5).]',
  );
  return lines.join('\n');
}

export function buildPhase3ProposalPromptAddon(
  mode: 'recommend_improvements' | 'optimize_project',
  p: Project,
  lang: Lang,
  storyboards: Storyboard[] = [],
): { deterministicBlock: string; instructionAddon: string } {
  const audit = buildDeterministicAuditReport(p, lang, storyboards);
  const catalog = buildEditableFieldCatalog(p);
  const modeLabel = mode === 'optimize_project' ? 'OPTIMIZE PROJECT' : 'RECOMMEND IMPROVEMENTS';

  const instructionAddon = `OPERATING MODE: ${modeLabel} (STAGED PROPOSAL ONLY — STRICTLY READ-ONLY UNTIL USER APPROVES).
You MUST return a single valid JSON object (wrapped in \`\`\`json ... \`\`\` or raw JSON) with this exact schema:
{
  "title": "Short title of the improvement/optimization proposal",
  "summary": "2-3 sentence executive explanation of what will improve and why",
  "narrative": "Clear markdown explanation for the user in ${lang === 'en' ? 'English' : 'Indonesian'} summarizing findings, constraints respected, and proposed actions",
  "changes": [
    {
      "op": "update|add|remove",
      "section": "identity|assessment|strategy|deliverables|timeline|activities|milestones|budget|kpis|team|risks",
      "fieldPath": "EXACT path from [VALID EDITABLE FIELD PATHS] (for update), or collection path for add/remove",
      "collection": "deliverables|activities|milestones|budget|kpis|riskRegister (required for add/remove)",
      "itemId": "existing entity id (for remove) or unique new id (optional for add)",
      "itemPayload": { "...": "full new item object (required ONLY when op='add')" },
      "label": "Human-readable change title",
      "afterValue": "Proposed new value (required for op='update')",
      "reason": "Specific reason for this change",
      "evidence": "Concrete evidence from project data or Workflow Core validation",
      "expectedImpact": "Measurable expected impact"
    }
  ]
}
CRITICAL RULES:
- For op="update": use ONLY exact fieldPaths from [VALID EDITABLE FIELD PATHS]. Do NOT invent IDs.
- For op="add": provide collection + itemPayload with all required fields (e.g. deliverables: name, quantity, format; activities: name, deliverable, pic, startDate, dueDate; milestones: name, date; budget: category, description, amount, costType; kpis: name, category, target, unit; riskRegister: description, probability, impact, mitigation, pic, status; contentPillars: name, purpose, keyMessage, linkedDeliverableIds).
- For op="remove": provide collection + existing itemId from the active project.
- Respect approved budget ceiling/limits and do NOT touch unrelated sections outside the user's request.
- NEVER propose mutations to monitoring actuals (expenses, kpiResults, deliverableProgress, progressReports, closure) or approvals/finalApproval.
- NEVER silently alter protected ARAHKAN strategic objectives or locked KPI targets (if you recommend reconsidering one, explain clearly in narrative and reason).
- Do NOT claim changes have already been saved or applied — they are staged pending explicit user approval.`;

  return {
    deterministicBlock: `${audit.formattedBlock}\n\n${catalog}`,
    instructionAddon,
  };
}

const VALID_SECTIONS = new Set<ChangeProposalSection>([
  'identity',
  'assessment',
  'strategy',
  'deliverables',
  'timeline',
  'activities',
  'milestones',
  'budget',
  'kpis',
  'team',
  'risks',
]);

export function parsePhase3ProposalResponse(
  rawText: string,
  project: Project,
  mode: 'recommend_improvements' | 'optimize_project',
  lang: Lang,
): { narrative: string; proposal?: ProposedChangeSet } {
  const cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');

  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return { narrative: rawText };
  }

  const rawJson = candidate.slice(firstBrace, lastBrace + 1);
  let parsed: any = null;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    // Sanitize common Gemini JSON formatting quirks (trailing commas, literal newlines inside strings)
    try {
      const sanitized = rawJson
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/[\u0000-\u0019]+/g, (ch) => (ch === '\n' ? '\\n' : ch === '\t' ? '\\t' : ' '));
      parsed = JSON.parse(sanitized);
    } catch {
      return { narrative: rawText };
    }
  }

  try {
    const rawChanges = Array.isArray(parsed.changes) ? parsed.changes : [];
    const validItems: StageChangeItemInput[] = [];

    const VALID_COLLECTIONS = new Set<StructuralCollectionKey>([
      'deliverables',
      'activities',
      'milestones',
      'budget',
      'kpis',
      'riskRegister',
      'contentPillars',
    ]);

    for (const c of rawChanges) {
      if (!c) continue;
      const op: ChangeOperation = c.op === 'add' || c.op === 'remove' ? c.op : 'update';
      const section: ChangeProposalSection = VALID_SECTIONS.has(c.section) ? c.section : 'strategy';

      if (op === 'add') {
        const col = VALID_COLLECTIONS.has(c.collection) ? (c.collection as StructuralCollectionKey) : undefined;
        if (!col || !c.itemPayload || typeof c.itemPayload !== 'object') continue;
        validItems.push({
          op: 'add',
          collection: col,
          itemId: typeof c.itemId === 'string' && c.itemId.trim() ? c.itemId.trim() : undefined,
          itemPayload: c.itemPayload as Record<string, unknown>,
          section,
          fieldPath: `collection:${col}`,
          label: String(c.label || `Add ${col}`).trim(),
          afterValue: c.itemPayload,
          reason: String(c.reason || '').trim() || (lang === 'en' ? 'Recommended addition.' : 'Penambahan yang direkomendasikan.'),
          evidence: String(c.evidence || '').trim() || (lang === 'en' ? 'Active project context.' : 'Konteks proyek aktif.'),
          expectedImpact: String(c.expectedImpact || '').trim() || (lang === 'en' ? 'Improves project completeness.' : 'Meningkatkan kelengkapan proyek.'),
        });
        continue;
      }

      if (op === 'remove') {
        const col = VALID_COLLECTIONS.has(c.collection) ? (c.collection as StructuralCollectionKey) : undefined;
        const itemId = typeof c.itemId === 'string' ? c.itemId.trim() : '';
        if (!col || !itemId) continue;
        validItems.push({
          op: 'remove',
          collection: col,
          itemId,
          section,
          fieldPath: `collection:${col}[id=${itemId}]`,
          label: String(c.label || `Remove ${col} (${itemId})`).trim(),
          afterValue: null,
          reason: String(c.reason || '').trim() || (lang === 'en' ? 'Recommended removal.' : 'Penghapusan yang direkomendasikan.'),
          evidence: String(c.evidence || '').trim() || (lang === 'en' ? 'Active project context.' : 'Konteks proyek aktif.'),
          expectedImpact: String(c.expectedImpact || '').trim() || (lang === 'en' ? 'Streamlines project scope.' : 'Menyederhanakan ruang lingkup proyek.'),
        });
        continue;
      }

      if (typeof c.fieldPath !== 'string' || c.afterValue === undefined) continue;
      // Normalize accidental legacy alias assessment.targetAudience -> canonical assessment.audience
      const normalizedPath = String(c.fieldPath).trim().replace(/^assessment\.targetAudience$/, 'assessment.audience');
      validItems.push({
        op: 'update',
        section,
        fieldPath: normalizedPath,
        label: String(c.label || normalizedPath).trim(),
        afterValue: c.afterValue,
        reason: String(c.reason || '').trim() || (lang === 'en' ? 'Recommended improvement.' : 'Perbaikan yang direkomendasikan.'),
        evidence: String(c.evidence || '').trim() || (lang === 'en' ? 'Active project context.' : 'Konteks proyek aktif.'),
        expectedImpact: String(c.expectedImpact || '').trim() || (lang === 'en' ? 'Improves project readiness.' : 'Meningkatkan kesiapan proyek.'),
      });
    }

    const title =
      String(parsed.title || '').trim() ||
      (mode === 'optimize_project'
        ? lang === 'en'
          ? `Project Optimization Proposal — ${project.name}`
          : `Proposal Optimasi Proyek — ${project.name}`
        : lang === 'en'
          ? `Improvement Recommendations — ${project.name}`
          : `Rekomendasi Perbaikan — ${project.name}`);

    const summary = String(parsed.summary || '').trim() || title;
    const narrative = String(parsed.narrative || summary).trim();

    if (validItems.length === 0) {
      return { narrative };
    }

    const proposal = stageAndValidateChangeSet({
      project,
      kind: mode === 'optimize_project' ? 'optimization' : 'recommendation',
      title,
      summary,
      items: validItems,
      lang,
    });

    if (proposal.items.length === 0) {
      return { narrative };
    }

    return { narrative, proposal };
  } catch {
    return { narrative: rawText };
  }
}
