/**
 * Phase F3B — Agent Proposed Generator (Gemini Primary + Deterministic Grounded Fallback)
 *
 * Identifies missing applicable project information and generates structured, non-authoritative
 * `Agent Proposed` drafts grounded in available project context.
 *
 * Strict Guardrails:
 * - Respects F3A `workflowConfig` (never proposes for `not_applicable` components).
 * - Never fabricates employee names, supplier quotations, approved budgets, or actual performance.
 * - Explicitly marks assumptions and missing information on every proposal.
 */
import type {
  AiSettings,
  AllowedProposalTargetKey,
  BudgetItem,
  Kpi,
  Lang,
  PlanActivity,
  Project,
  StructuredDeliverable,
  WorkflowComponentKey,
} from '../../types';
import { todayISO, addDays } from '../../calc';
import { getComponentInfoStatus, isComponentApplicable } from '../../workflow/adaptiveConfig';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import type { CompanyKnowledgeState } from '../companyKnowledge/types';
import { evaluateTobaccoCompliance } from '../../workflow/tobaccoCompliance';
import {
  canProposeForComponent,
  type StageAgentProposalInput,
} from './agentProposalEngine';

export interface ProposableComponentSpec {
  component: WorkflowComponentKey;
  defaultTargetKey: AllowedProposalTargetKey;
}

export const PROPOSABLE_COMPONENTS: readonly ProposableComponentSpec[] = [
  { component: 'objectives', defaultTargetKey: 'assessment.objective' },
  { component: 'scope', defaultTargetKey: 'assessment.includedScope' },
  { component: 'deliverables', defaultTargetKey: 'proposal.deliverables' },
  { component: 'budget', defaultTargetKey: 'proposal.budget' },
  { component: 'kpi', defaultTargetKey: 'assessment.kpis' },
  { component: 'timeline', defaultTargetKey: 'proposal.timeline' },
  { component: 'pic', defaultTargetKey: 'proposal.activities' },
  { component: 'resources', defaultTargetKey: 'proposal.creativeStrategy.productionRequirements' },
] as const;

/** Identifies empty or pending applicable components that can receive Agent Proposed drafts (skips N/A). */
export function detectMissingProposableComponents(project: Project): ProposableComponentSpec[] {
  return PROPOSABLE_COMPONENTS.filter((spec) => {
    if (!isComponentApplicable(project, spec.component)) return false;
    const status = getComponentInfoStatus(project, spec.component);
    return status === 'empty' || status === 'pending';
  });
}

function mkTempId(prefix: string, idx: number): string {
  return `${prefix}_prop_${Date.now()}_${idx}`;
}

/** Deterministic grounded proposal builder (used offline or as safe fallback when Gemini is unavailable). */
export function buildDeterministicAgentProposal(
  project: Project,
  component: WorkflowComponentKey,
  lang: Lang = 'id',
  companyKnowledge?: CompanyKnowledgeState | null,
): { ok: true; input: StageAgentProposalInput } | { ok: false; error: string } {
  const check = canProposeForComponent(project, component);
  if (!check.allowed) return { ok: false, error: check.reason };

  // Workflow Core PP 28/2024 Tobacco Compliance Gate (applies in offline fallback & online mode)
  const projectComplianceText = [
    project.name,
    project.description,
    project.assessment?.background,
    project.assessment?.objective,
    project.assessment?.audience,
    project.assessment?.includedScope,
    project.proposal?.approach,
    project.proposal?.rationale,
  ]
    .filter(Boolean)
    .join('\n');
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: projectComplianceText,
    companyKnowledge,
    activeCompanyId: project.companyId,
    lang,
  });
  if (tobaccoCheck.blocked) {
    return { ok: false, error: tobaccoCheck.refusalMessage || 'Blocked by PP Nomor 28 Tahun 2024 tobacco compliance.' };
  }

  const pName = project.name || 'Project';
  const objHint = project.assessment?.objective?.trim() || project.description?.trim() || pName;
  const start = project.proposal?.startDate || addDays(todayISO(), 3);
  const end = project.proposal?.endDate || addDays(start, 28);
  const refs = [
    `Project: ${pName}`,
    project.department ? `Department: ${project.department}` : '',
    project.assessment?.objective ? 'Assessment Objective' : '',
  ].filter(Boolean);

  switch (component) {
    case 'budget': {
      const items: BudgetItem[] = [
        {
          id: mkTempId('bud', 1),
          category: lang === 'en' ? 'Creative & Production (Estimated)' : 'Kreatif & Produksi (Estimasi)',
          description: lang === 'en'
            ? `Estimated production allocation for ${pName} — confirm against vendor quote`
            : `Estimasi alokasi produksi untuk ${pName} — perlu dikonfirmasi dengan penawaran vendor`,
          amount: 5000000,
          costType: 'estimated',
        },
        {
          id: mkTempId('bud', 2),
          category: lang === 'en' ? 'Distribution & Operations (Estimated)' : 'Distribusi & Operasional (Estimasi)',
          description: lang === 'en'
            ? 'Estimated operational & channel support — placeholder range pending actual quotes'
            : 'Estimasi dukungan operasional & kanal — rentang sementara menunggu penawaran aktual',
          amount: 2500000,
          costType: 'estimated',
        },
      ];
      return {
        ok: true,
        input: {
          targetComponent: 'budget',
          targetKey: 'proposal.budget',
          originAction: 'propose_budget_estimate',
          proposedValue: items,
          rationale: lang === 'en'
            ? `Baseline two-line estimated budget structure for "${pName}" to help establish an initial cost range without fabricated vendor quotes.`
            : `Struktur estimasi anggaran awal dua pos untuk "${pName}" guna membantu menyusun rentang biaya awal tanpa mengarang penawaran vendor.`,
          assumptions: [
            lang === 'en' ? 'Assumes standard small-to-mid creative production scope.' : 'Mengasumsikan skala produksi kreatif kecil-menengah standar.',
            lang === 'en' ? 'Amounts are non-binding planning estimates, not confirmed supplier prices.' : 'Nominal bersifat estimasi perencanaan, bukan harga vendor terkonfirmasi.',
          ],
          missingInfo: [
            lang === 'en' ? 'Actual vendor quotations and approved budget ceiling.' : 'Penawaran harga vendor aktual dan pagu anggaran resmi.',
          ],
          uncertaintyNote: lang === 'en'
            ? 'Replace estimated figures once actual supplier quotes or finance limits are confirmed.'
            : 'Perbarui nominal estimasi setelah penawaran vendor atau pagu keuangan dikonfirmasi.',
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };
    }

    case 'kpi': {
      const kpis: Kpi[] = [
        {
          id: mkTempId('kpi', 1),
          name: lang === 'en' ? 'On-Time Deliverable Completion Rate' : 'Tingkat Penyelesaian Deliverable Tepat Waktu',
          unit: '%',
          target: 100,
          method: lang === 'en' ? 'Deliverable tracker & sign-off checklist' : 'Pelacak deliverable & daftar periksa serah terima',
          direction: 'higher',
          category: 'deliverable',
        },
        {
          id: mkTempId('kpi', 2),
          name: lang === 'en' ? 'Primary Audience Reach / Engagement Target' : 'Target Jangkauan / Engagement Audiens Utama',
          unit: '%',
          target: undefined,
          method: lang === 'en' ? 'Channel analytics report (pending baseline)' : 'Laporan analitik kanal (menunggu baseline)',
          direction: 'higher',
          category: 'engagement',
        },
      ];
      return {
        ok: true,
        input: {
          targetComponent: 'kpi',
          targetKey: 'assessment.kpis',
          originAction: 'propose_kpi_recommendations',
          proposedValue: kpis,
          rationale: lang === 'en'
            ? `Pairs one delivery-completion indicator with one outcome indicator tied to "${objHint}". Numeric outcome target is left null pending baseline data.`
            : `Memadukan satu indikator ketepatan deliverable dengan satu indikator hasil yang selaras dengan "${objHint}". Target numerik hasil dibiarkan kosong menunggu data baseline.`,
          assumptions: [
            lang === 'en' ? 'No historical baseline performance data was supplied.' : 'Belum ada data baseline performa historis yang tersedia.',
          ],
          missingInfo: [
            lang === 'en' ? 'Historical baseline metrics and management-approved numeric outcome targets.' : 'Data baseline historis dan target numerik resmi dari manajemen.',
          ],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };
    }

    case 'objectives':
      return {
        ok: true,
        input: {
          targetComponent: 'objectives',
          targetKey: 'assessment.objective',
          originAction: 'propose_project_objective',
          proposedValue: lang === 'en'
            ? `Deliver "${pName}" with measurable alignment to business priorities and clear stakeholder outcomes.`
            : `Menyelesaikan "${pName}" secara terukur selaras dengan prioritas bisnis dan hasil pemangku kepentingan yang jelas.`,
          rationale: lang === 'en'
            ? `Drafted an initial objective statement derived strictly from the project title "${pName}".`
            : `Menyusun draf tujuan awal berdasarkan nama proyek "${pName}".`,
          assumptions: [lang === 'en' ? 'Assumes standard business-aligned delivery goal.' : 'Mengasumsikan tujuan penyampaian selaras bisnis standar.'],
          missingInfo: [lang === 'en' ? 'Specific business KPI target and target audience segment.' : 'Target KPI bisnis spesifik dan segmen audiens sasaran.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };

    case 'scope':
      return {
        ok: true,
        input: {
          targetComponent: 'scope',
          targetKey: 'assessment.includedScope',
          originAction: 'propose_project_scope',
          proposedValue: lang === 'en'
            ? `Planning, core creative/production execution, internal review, and final delivery for "${pName}".`
            : `Perencanaan, eksekusi kreatif/produksi inti, tinjauan internal, dan penyerahan akhir untuk "${pName}".`,
          rationale: lang === 'en'
            ? `Baseline scope boundary covering core end-to-end execution for "${pName}".`
            : `Batasan ruang lingkup awal mencakup eksekusi inti untuk "${pName}".`,
          assumptions: [lang === 'en' ? 'Exclusions and external vendor dependencies are not yet specified.' : 'Pengecualian dan ketergantungan vendor eksternal belum ditentukan.'],
          missingInfo: [lang === 'en' ? 'Explicit out-of-scope items and channel constraints.' : 'Item di luar ruang lingkup (excluded scope) dan batasan kanal.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };

    case 'deliverables': {
      const delivs: StructuredDeliverable[] = [
        {
          id: mkTempId('deliv', 1),
          name: lang === 'en' ? `Core Deliverable Pack — ${pName}` : `Paket Deliverable Utama — ${pName}`,
          quantity: 1,
          format: lang === 'en' ? 'Final Master Package' : 'Paket Master Final',
          specs: lang === 'en' ? 'TBD — confirm resolution and channel specs' : 'TBD — konfirmasi resolusi dan spesifikasi kanal',
          channel: lang === 'en' ? 'Primary project channel (TBD)' : 'Kanal utama proyek (TBD)',
          deadline: end,
          pic: '',
          status: 'proposed',
        },
      ];
      return {
        ok: true,
        input: {
          targetComponent: 'deliverables',
          targetKey: 'proposal.deliverables',
          originAction: 'propose_deliverables',
          proposedValue: delivs,
          rationale: lang === 'en'
            ? `Initial deliverable placeholder structure for "${pName}" so output quantities and formats can be refined.`
            : `Struktur deliverable awal untuk "${pName}" agar kuantitas dan format output dapat diperinci.`,
          assumptions: [lang === 'en' ? 'Exact output counts and channel formats are not yet confirmed.' : 'Jumlah output pasti dan format kanal belum dikonfirmasi.'],
          missingInfo: [lang === 'en' ? 'Required output formats, resolutions, and exact quantities.' : 'Format output, resolusi, dan kuantitas pasti.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };
    }

    case 'timeline':
      return {
        ok: true,
        input: {
          targetComponent: 'timeline',
          targetKey: 'proposal.timeline',
          originAction: 'propose_timeline',
          proposedValue: { startDate: start, endDate: end },
          rationale: lang === 'en'
            ? `Estimated 4-week planning-to-delivery window (${start} → ${end}) as an adjustable baseline.`
            : `Estimasi jendela kerja 4 minggu (${start} → ${end}) sebagai acuan awal yang dapat disesuaikan.`,
          assumptions: [lang === 'en' ? 'Assumes a 28-day execution duration starting in 3 days.' : 'Mengasumsikan durasi 28 hari dimulai 3 hari dari sekarang.'],
          missingInfo: [lang === 'en' ? 'Fixed launch deadline, review buffer days, and external dependencies.' : 'Tenggat peluncuran pasti, hari buffer review, dan dependensi eksternal.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };

    case 'pic': {
      const roleOwner = project.owner?.trim() || (lang === 'en' ? 'Project Lead (Unassigned Role)' : 'Project Lead (Peran Belum Ditentukan)');
      const acts: PlanActivity[] = [
        {
          id: mkTempId('act', 1),
          name: lang === 'en' ? `Kickoff & Planning — ${pName}` : `Kickoff & Perencanaan — ${pName}`,
          description: lang === 'en' ? 'Align scope, deliverables, and responsibilities.' : 'Penyelarasan ruang lingkup, deliverable, dan tanggung jawab.',
          deliverable: lang === 'en' ? 'Aligned Brief' : 'Brief Terkonfirmasi',
          pic: roleOwner,
          startDate: start,
          dueDate: addDays(start, 7),
        },
      ];
      return {
        ok: true,
        input: {
          targetComponent: 'pic',
          targetKey: 'proposal.activities',
          originAction: 'propose_pic_allocation',
          proposedValue: acts,
          rationale: lang === 'en'
            ? 'Suggests role-based responsibility allocation without inventing unverified employee names.'
            : 'Mengusulkan alokasi tanggung jawab berbasis peran tanpa mengarang nama karyawan.',
          assumptions: [lang === 'en' ? 'Role assignment awaits confirmation from actual team members.' : 'Penugasan peran menunggu konfirmasi anggota tim aktual.'],
          missingInfo: [lang === 'en' ? 'Confirmed individual PIC names and availability.' : 'Nama PIC individu terkonfirmasi dan ketersediaan jadwal.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };
    }

    case 'resources':
      return {
        ok: true,
        input: {
          targetComponent: 'resources',
          targetKey: 'proposal.creativeStrategy.productionRequirements',
          originAction: 'propose_resources',
          proposedValue: {
            crewSummary: lang === 'en' ? 'Estimated: 1 Project Lead + core creative/execution support (unconfirmed)' : 'Estimasi: 1 Project Lead + dukungan tim kreatif/eksekusi inti (belum terkonfirmasi)',
            equipment: [lang === 'en' ? 'Standard production toolkit (to be confirmed)' : 'Peralatan produksi standar (perlu dikonfirmasi)'],
            specialNotes: lang === 'en' ? 'Distinguish internal available resources from external rentals before approval.' : 'Bedakan sumber daya internal yang tersedia dari sewa eksternal sebelum persetujuan.',
          },
          rationale: lang === 'en'
            ? `Estimated baseline resource checklist for "${pName}", separating assumed needs from confirmed inventory.`
            : `Daftar estimasi sumber daya awal untuk "${pName}", memisahkan kebutuhan asumsi dari inventaris terkonfirmasi.`,
          assumptions: [lang === 'en' ? 'Internal team capacity and equipment availability are unknown.' : 'Kapasitas tim internal dan ketersediaan alat belum diketahui.'],
          missingInfo: [lang === 'en' ? 'Available internal equipment, crew roster, and external rental needs.' : 'Peralatan internal tersedia, daftar kru, dan kebutuhan sewa eksternal.'],
          sourceReferences: refs,
          modelProvenance: { provider: 'deterministic_fallback' },
        },
      };

    default:
      return {
        ok: false,
        error: `Component "${component}" does not have a default proposal generator.`,
      };
  }
}

/**
 * Generates an `Agent Proposed` draft using Gemini 2.5 Flash (primary reasoning) when configured,
 * falling back cleanly to the deterministic grounded builder if offline or unconfigured.
 */
export async function generateAgentProposalWithGeminiOrFallback(params: {
  project: Project;
  component: WorkflowComponentKey;
  aiSettings?: AiSettings;
  lang?: Lang;
  useGemini?: boolean;
  companyKnowledge?: CompanyKnowledgeState | null;
}): Promise<{ ok: true; input: StageAgentProposalInput } | { ok: false; error: string }> {
  const lang = params.lang || 'id';
  const check = canProposeForComponent(params.project, params.component);
  if (!check.allowed) return { ok: false, error: check.reason };

  const fallback = buildDeterministicAgentProposal(params.project, params.component, lang, params.companyKnowledge);
  if (!fallback.ok) return fallback;

  const tobaccoCheck = evaluateTobaccoCompliance({
    text: [
      params.project.name,
      params.project.description,
      params.project.assessment?.objective,
      params.project.assessment?.audience,
      params.project.assessment?.includedScope,
    ]
      .filter(Boolean)
      .join('\n'),
    companyKnowledge: params.companyKnowledge,
    activeCompanyId: params.project.companyId,
    lang,
  });

  if (!params.useGemini || !params.aiSettings?.geminiApiKey?.trim()) {
    if (tobaccoCheck.isTobaccoContext && fallback.ok) {
      fallback.input.assumptions = [
        ...fallback.input.assumptions,
        lang === 'en'
          ? 'PP 28/2024 Tobacco Compliance: adult-only (21+), no social media advertising/promotion — [Perlu cek legal].'
          : 'Kepatuhan Tembakau PP 28/2024: khusus dewasa 21 tahun ke atas, tanpa iklan/promosi media sosial — [Perlu cek legal].',
      ];
    }
    return fallback;
  }

  try {
    const prompt = [
      `You are Workflow Agent generating a non-authoritative "Agent Proposed" draft for component "${params.component}" (targetKey: "${fallback.input.targetKey}").`,
      `Project: "${params.project.name}"`,
      params.project.description ? `Description: ${params.project.description}` : '',
      params.project.assessment?.objective ? `Objective: ${params.project.assessment.objective}` : '',
      `Language: ${lang === 'id' ? 'Indonesian' : 'English'}`,
      `STRICT RULES: Never fabricate employee names, confirmed supplier quotes, approved budgets, or actual performance results. Explicitly list assumptions and missingInfo.`,
      tobaccoCheck.promptGuardrail || '',
      `Return ONLY valid JSON matching: { "proposedValue": <same shape as example>, "rationale": string, "assumptions": string[], "missingInfo": string[], "uncertaintyNote": string }`,
      `Example proposedValue shape: ${JSON.stringify(fallback.input.proposedValue)}`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await GeminiReasoningService.reason({
      requestId: `agp_${Date.now()}`,
      messages: [
        { role: 'system', content: 'Return strict JSON only. No markdown fences.' },
        { role: 'user', content: prompt },
      ],
      aiSettings: params.aiSettings,
      stream: false,
      numPredict: 700,
      temperature: 0.3,
    });

    if (res.ok && res.text) {
      const cleaned = res.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as Partial<StageAgentProposalInput>;
      if (parsed && parsed.proposedValue !== undefined && typeof parsed.rationale === 'string') {
        return {
          ok: true,
          input: {
            ...fallback.input,
            proposedValue: parsed.proposedValue,
            rationale: parsed.rationale,
            assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions.map(String) : fallback.input.assumptions,
            missingInfo: Array.isArray(parsed.missingInfo) ? parsed.missingInfo.map(String) : fallback.input.missingInfo,
            uncertaintyNote: typeof parsed.uncertaintyNote === 'string' ? parsed.uncertaintyNote : fallback.input.uncertaintyNote,
            modelProvenance: {
              provider: 'gemini',
              model: params.aiSettings.geminiModel || 'gemini-2.5-flash',
            },
          },
        };
      }
    }
  } catch {
    // Graceful fallback to deterministic grounded builder
  }

  return fallback;
}
