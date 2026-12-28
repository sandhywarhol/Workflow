/**
 * Phase F5 — Adaptive Workflow-Aware PDF & Document Export Resolver
 *
 * Pure, deterministic Workflow Core module that resolves document export eligibility,
 * document status (Final vs Draft vs Draft with Pending), Pending Information Disclosure,
 * Not Applicable section omission, unaccepted Agent Proposed draft exclusion, financial
 * integrity boundaries, and approval vs self-authorization disclosures.
 *
 * Architectural Guarantees:
 * - Zero mutation to `project` (safe for preview and export).
 * - Never duplicates workflow rules inside PDF templates — Workflow Core is the single source of truth.
 * - Never fabricates missing values, `Rp 0` budgets, `0%` KPIs, or management approval records.
 * - Unaccepted `Agent Proposed` drafts are strictly excluded from authoritative content and totals.
 */
import type { Project, WorkflowComponentKey } from '../types';
import { budgetOf, proposalTotal } from '../calc';
import { getFinalApprovalSummary } from '../ai/finalApproval/finalApprovalEngine';
import {
  ALL_WORKFLOW_COMPONENTS,
  WORKFLOW_COMPONENT_METADATA,
  computeProjectWorkflowReadiness,
  isComponentApplicable,
  resolveProjectWorkflowConfig,
} from './adaptiveConfig';

export const CANONICAL_PENDING_BANNER = 'Draft — Pending items noted' as const;

export type ExportDocumentStatus = 'final' | 'draft_pending' | 'draft';

export interface PendingDisclosureItem {
  component: WorkflowComponentKey;
  componentLabel: { en: string; id: string };
  missingField: { en: string; id: string };
  pendingReason: string;
}

export interface DocumentVisibilityMap {
  objectives: boolean;
  scope: boolean;
  deliverables: boolean;
  budget: boolean;
  kpi: boolean;
  timeline: boolean;
  pic: boolean;
  resources: boolean;
  storyboard: boolean;
  approval: boolean;
  monitoring: boolean;
  reporting: boolean;
  documentation: boolean;
  evaluation: boolean;
  closure: boolean;
}

export interface DocumentFinancialSummary {
  applicable: boolean;
  proposedBudget: number;
  approvedBudget?: number;
  actualExpenditure: number;
  isFormallyApproved: boolean;
}

export interface DocumentAuthorizationDisclosure {
  mode: 'formal_management_approval' | 'self_authorized_no_formal_approval' | 'not_yet_approved';
  isFormalApproval: boolean;
  authorizedBy?: string;
  authorizedAt?: string;
  reason?: string;
  approvedVersionNumber?: number;
  reviewer?: string;
  decisionDate?: string;
  label: { en: string; id: string };
  detail: { en: string; id: string };
}

export interface DocumentAgentProposedDisclosure {
  excludedDraftCount: number;
  excludedComponents: WorkflowComponentKey[];
  appliedProposalCount: number;
  disclosureText?: { en: string; id: string };
}

export interface DocumentExportPlan {
  projectId: string;
  documentStatus: ExportDocumentStatus;
  isFinal: boolean;
  canExportPdf: boolean;
  pendingBannerText?: typeof CANONICAL_PENDING_BANNER;
  pendingDisclosures: PendingDisclosureItem[];
  visibility: DocumentVisibilityMap;
  omittedNotApplicableComponents: WorkflowComponentKey[];
  agentProposed: DocumentAgentProposedDisclosure;
  financial: DocumentFinancialSummary;
  authorization: DocumentAuthorizationDisclosure;
  finalApprovalSummary: ReturnType<typeof getFinalApprovalSummary>;
}

const MISSING_FIELD_LABELS: Record<WorkflowComponentKey, { en: string; id: string }> = {
  objectives: { en: 'Project objectives & expected outcomes', id: 'Tujuan proyek & hasil yang diharapkan' },
  scope: { en: 'Included / excluded project scope', id: 'Ruang lingkup proyek (included / excluded)' },
  deliverables: { en: 'Structured deliverables & output specs', id: 'Daftar deliverable & spesifikasi output' },
  budget: { en: 'Budget plan & cost items', id: 'Rencana anggaran & pos biaya' },
  kpi: { en: 'Success indicators (KPI) & targets', id: 'Indikator keberhasilan (KPI) & target' },
  timeline: { en: 'Project schedule, start/end dates & milestones', id: 'Jadwal proyek, tanggal mulai/selesai & milestone' },
  pic: { en: 'Project owner & activity PIC assignments', id: 'Project Owner & penugasan PIC aktivitas' },
  resources: { en: 'Production requirements & resource needs', id: 'Kebutuhan produksi & sumber daya' },
  storyboard: { en: 'Visual storyboard & scene breakdown', id: 'Storyboard visual & rincian adegan' },
  approval: { en: 'Formal management approval decision', id: 'Keputusan persetujuan manajemen formal' },
  monitoring: { en: 'Execution tracking & activity progress', id: 'Pelacakan eksekusi & progres aktivitas' },
  reporting: { en: 'Periodic progress reports', id: 'Laporan progres berkala' },
  documentation: { en: 'Reference brief & supporting documentation', id: 'Brief referensi & dokumentasi pendukung' },
  evaluation: { en: 'Post-project evaluation & rating', id: 'Evaluasi pascaproyek & penilaian' },
  closure: { en: 'Formal project closure record', id: 'Catatan penutupan proyek' },
};

/**
 * Resolves the complete adaptive document export plan for a project.
 * Pure & read-only — NEVER mutates `project` and NEVER creates audit records.
 */
export function resolveDocumentExportPlan(project: Project): DocumentExportPlan {
  const resolved = resolveProjectWorkflowConfig(project);
  const readiness = computeProjectWorkflowReadiness(project);
  const faSummary = getFinalApprovalSummary(project);

  // 1. Visibility map & N/A omission list
  const visibility = {} as DocumentVisibilityMap;
  const omittedNotApplicableComponents: WorkflowComponentKey[] = [];
  for (const key of ALL_WORKFLOW_COMPONENTS) {
    const applicable = isComponentApplicable(project, key);
    visibility[key] = applicable;
    if (!applicable) {
      omittedNotApplicableComponents.push(key);
    }
  }

  // 2. Pending Information Disclosures (applicable pending components with explicit reason)
  const pendingDisclosures: PendingDisclosureItem[] = readiness.pendingComponents.map((pc) => ({
    component: pc.component,
    componentLabel: WORKFLOW_COMPONENT_METADATA[pc.component].label,
    missingField: MISSING_FIELD_LABELS[pc.component],
    pendingReason: pc.reason || 'Information pending',
  }));

  // 3. Unaccepted Agent Proposed Drafts (strictly excluded from authoritative PDF tables & totals)
  const allProposals = project.agentProposals || [];
  const draftProposals = allProposals.filter((pr) => pr.lifecycle === 'draft');
  const appliedProposals = allProposals.filter(
    (pr) => pr.lifecycle === 'accepted' || pr.lifecycle === 'edited_and_applied',
  );
  const excludedComponents = Array.from(new Set(draftProposals.map((d) => d.targetComponent)));
  const agentProposed: DocumentAgentProposedDisclosure = {
    excludedDraftCount: draftProposals.length,
    excludedComponents,
    appliedProposalCount: appliedProposals.length,
    disclosureText:
      draftProposals.length > 0
        ? {
            en: `${draftProposals.length} unaccepted Agent Proposed draft${draftProposals.length > 1 ? 's were' : ' was'} excluded from authoritative tables and totals.`,
            id: `${draftProposals.length} draf Agent Proposed yang belum diterima dikecualikan dari tabel dan total resmi dokumen ini.`,
          }
        : undefined,
  };

  // 4. Financial Integrity (authoritative project data ONLY; never unaccepted drafts or fake approved values)
  const bSnap = budgetOf(project);
  const financial: DocumentFinancialSummary = {
    applicable: visibility.budget,
    proposedBudget: visibility.budget ? proposalTotal(project.proposal) : 0,
    approvedBudget: project.approvedBudget,
    actualExpenditure: visibility.budget ? bSnap.actual : 0,
    isFormallyApproved: Boolean(project.approvedVersionId),
  };

  // 5. Authorization vs Formal Management Approval Disclosure
  const approvedVer = project.versions.find((v) => v.id === project.approvedVersionId);
  const approvedRec = [...project.approvals].reverse().find((a) => a.decision === 'Approved');
  const selfAuth = resolved.config.executionAuthorization;

  let authorization: DocumentAuthorizationDisclosure;
  if (project.approvedVersionId) {
    authorization = {
      mode: 'formal_management_approval',
      isFormalApproval: true,
      approvedVersionNumber: approvedVer?.version,
      reviewer: approvedRec?.reviewer || undefined,
      decisionDate: approvedRec?.decisionDate || undefined,
      label: {
        en: `Formally Approved${approvedVer ? ` (v${approvedVer.version})` : ''}`,
        id: `Disetujui Secara Formal${approvedVer ? ` (v${approvedVer.version})` : ''}`,
      },
      detail: {
        en: `Approved by ${approvedRec?.reviewer || 'Management'}${approvedRec?.decisionDate ? ` on ${approvedRec.decisionDate}` : ''}.`,
        id: `Disetujui oleh ${approvedRec?.reviewer || 'Manajemen'}${approvedRec?.decisionDate ? ` pada ${approvedRec.decisionDate}` : ''}.`,
      },
    };
  } else if (selfAuth?.mode === 'self_authorized_no_formal_approval') {
    authorization = {
      mode: 'self_authorized_no_formal_approval',
      isFormalApproval: false,
      authorizedBy: selfAuth.authorizedBy,
      authorizedAt: selfAuth.authorizedAt,
      reason: selfAuth.reason,
      label: {
        en: 'Self-Authorized Execution (No Formal Management Approval)',
        id: 'Eksekusi Otorisasi Mandiri (Tanpa Persetujuan Manajemen Formal)',
      },
      detail: {
        en: `Execution was self-authorized by ${selfAuth.authorizedBy} without formal management approval${selfAuth.reason ? ` — Reason: ${selfAuth.reason}` : ''}. No management approval record or approved budget exists.`,
        id: `Eksekusi diotorisasi secara mandiri oleh ${selfAuth.authorizedBy} tanpa persetujuan manajemen formal${selfAuth.reason ? ` — Alasan: ${selfAuth.reason}` : ''}. Tidak ada catatan persetujuan manajemen maupun anggaran disetujui.`,
      },
    };
  } else {
    authorization = {
      mode: 'not_yet_approved',
      isFormalApproval: false,
      label: {
        en: 'Not Yet Formally Approved',
        id: 'Belum Disetujui Secara Formal',
      },
      detail: {
        en: 'This document has not received formal management approval.',
        id: 'Dokumen ini belum memperoleh persetujuan manajemen formal.',
      },
    };
  }

  // 6. Export Document Status (Final ONLY when Final Approval is complete AND 0 pending items AND 0 unaccepted drafts)
  const isFinal =
    faSummary.isFinal === true &&
    faSummary.pendingCount === 0 &&
    pendingDisclosures.length === 0 &&
    draftProposals.length === 0;

  const documentStatus: ExportDocumentStatus = isFinal
    ? 'final'
    : pendingDisclosures.length > 0
      ? 'draft_pending'
      : 'draft';

  return {
    projectId: project.id,
    documentStatus,
    isFinal,
    canExportPdf: true,
    pendingBannerText: pendingDisclosures.length > 0 ? CANONICAL_PENDING_BANNER : undefined,
    pendingDisclosures,
    visibility,
    omittedNotApplicableComponents,
    agentProposed,
    financial,
    authorization,
    finalApprovalSummary: faSummary,
  };
}
