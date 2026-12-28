import {
  Assessment,
  KpiCategory,
  PlanActivity,
  PreflightCheck,
  PreflightReport,
  Proposal,
  ProjectFacts,
  ProjectWorkflowConfig,
  TimelineGapKind,
  WorkflowComponentKey,
} from '../../types';
import { resolveProjectWorkflowConfig } from '../../workflow/adaptiveConfig';
import {
  areKpisSemanticallyEquivalent,
  canonicalDeliverableKey,
  classifyClause,
  collectProjectKnownDates,
  deriveFactConflicts,
  findDates,
  hasStructuredFacts,
  isDateCoveredByConfirmedFacts,
  isSpecOnlyLine,
  PHYSICAL_CHANNELS,
  totalDeliverableOutputs,
} from './facts';
import { knownCostLines, summarizeBudget, typeOf, validateBudgetArithmetic } from './budget';
import { detectPicConflicts, validateSchedule } from '../scheduler/engine';
import { daysBetween } from '../../calc';

const VALID_GAP_KINDS = new Set<TimelineGapKind>([
  'waiting_period',
  'approval_period',
  'buffer',
  'holiday_break',
  'scheduled_idle_period',
]);

/**
 * Unified Shooting / Production activity matcher consistent with `facts.ts` (`hasStandaloneProduction`)
 * and `finalize.ts` (`ROLE_RE`). Recognizes Shooting, Shoot, Syuting, Photo & Video Production,
 * Video Production, Produksi Foto & Video, and Pengambilan Gambar while strictly excluding
 * Pre-production / Pra-produksi / Post-production / Pasca-produksi / Editing / Planning.
 */
export function isShootingOrProductionActivity(name: string): boolean {
  if (!name) return false;
  const stripped = name
    .replace(/\b(?:pre|post|pra|pasca)[- ]?prod(?:uction|uksi)?\b/gi, ' ')
    .replace(/\b(?:editing|pasca|persiapan|preparation|planning|brainstorm(?:ing)?)\b/gi, ' ');
  return /\b(?:shoot(?:ing)?|syuting|pengambilan\s+gambar|production|produksi)\b/i.test(stripped);
}

export const KPI_CATEGORIES: KpiCategory[] = ['deliverable', 'production', 'distribution', 'awareness', 'engagement', 'business'];
type ElementRequirement = 'Required' | 'Recommended' | 'Not Applicable';

const STRATEGY_EXECUTION_ELEMENTS: {
  name: string;
  re: RegExp;
  isConversionCritical?: boolean;
  requirement: (ctx: { isCampaign: boolean; hasConversionGoal: boolean; hasSocialChannels: boolean }) => ElementRequirement;
}[] = [
  {
    name: 'Campaign message',
    re: /campaign\s*message|pesan\s*(?:utama|kampanye|inti)|key\s*message|big\s*message|storytelling|narasi|core\s*message/i,
    requirement: (c) => (c.isCampaign ? 'Required' : 'Recommended'),
  },
  {
    name: 'Creative concept',
    re: /creative\s*concept|konsep\s*kreatif|big\s*idea|tema\s*(?:utama|kampanye)|konsep\s*kampanye|ide\s*utama/i,
    requirement: (c) => (c.isCampaign ? 'Required' : 'Recommended'),
  },
  {
    name: 'Content pillars',
    re: /content\s*pillars?|pilar\s*konten|tema\s*konten|editorial\s*pillars?|key\s*themes?|content\s*themes?/i,
    isConversionCritical: false,
    requirement: (c) => (c.isCampaign && c.hasSocialChannels ? 'Required' : c.isCampaign ? 'Recommended' : 'Not Applicable'),
  },
  {
    name: 'Content formats',
    re: /content\s*formats?|format\s*konten|video|reels|foto|photograph|story|stories|poster|carousel|visual\s*treatment/i,
    requirement: (c) => (c.isCampaign ? 'Required' : 'Recommended'),
  },
  {
    name: 'Deliverable quantity',
    re: /\b\d+\s*(?:video|short|reels|foto|photo|story|stories|frame|poster|insert|konten|aset|output|deliverable|desain|menu)|deliverable\s*quantity|jumlah\s*deliverable/i,
    requirement: () => 'Required',
  },
  {
    name: 'Distribution channels',
    re: /channel|distribusi|saluran|instagram|tiktok|youtube|whatsapp|outlet|marketplace|videotron|in[- ]?store/i,
    requirement: (c) => (c.isCampaign ? 'Required' : 'Not Applicable'),
  },
  {
    name: 'CTA',
    re: /\bcta\b|call[- ]?to[- ]?action|ajakan|ajak\s+audiens|pre[- ]?order|pesan\s*sekarang|reservasi\s*sekarang|book\s*now|order\s*now|klik\s*link|hubungi\s*kami/i,
    isConversionCritical: true,
    requirement: (c) => (c.hasConversionGoal ? 'Required' : c.isCampaign ? 'Recommended' : 'Not Applicable'),
  },
  {
    name: 'Conversion mechanism',
    re: /conversion(?:\s*(?:mechanism|funnel|flow|path))?|mekanisme\s*konversi|alur\s*(?:konversi|pemesanan|reservasi|booking)|pre[- ]?order|whatsapp|\bwa\b|link\s*(?:in\s*)?bio|landing\s*page|voucher|promo\s*code|qr\s*(?:code|meja)|outlet\s*order|pemesanan|booking\s*(?:link|form|flow)/i,
    isConversionCritical: true,
    requirement: (c) => (c.hasConversionGoal ? 'Required' : c.isCampaign ? 'Recommended' : 'Not Applicable'),
  },
  {
    name: 'Content calendar',
    re: /content\s*calendar|kalender\s*(?:konten|editorial|publikasi)|jadwal\s*(?:publikasi|konten|tayang|posting)|cadence|frekuensi\s*(?:posting|tayang|unggah)|rollout\s*(?:plan|schedule)|publishing\s*(?:schedule|cadence)|production\s*approach/i,
    requirement: (c) => (c.isCampaign && c.hasSocialChannels ? 'Required' : c.isCampaign ? 'Recommended' : 'Not Applicable'),
  },
  {
    name: 'Measurement plan',
    re: /measurement|pengukuran|\bkpi\b|analytics|insights|tracking|pelaporan|evaluasi/i,
    requirement: () => 'Required',
  },
];

export function scopeConflicts(included: string, excluded: string, f?: ProjectFacts): { sentence: string; channel: string }[] {
  if (!f || !excluded.trim()) return [];
  const out: { sentence: string; channel: string }[] = [];
  const sentences = excluded.split(/\n|;|(?<=[a-z0-9)])\.\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
  for (const ch of f.channels) {
    const re = PHYSICAL_CHANNELS.includes(ch) ? new RegExp(`${ch}|distribusi\\s*fisik|penayangan\\s*(?:fisik|di\\s*layar)|layar\\s*(?:digital|outdoor)`, 'i') : new RegExp(ch, 'i');
    sentences.forEach((s) => re.test(s) && out.push({ sentence: s, channel: ch }));
  }
  void included;
  return out;
}

interface PreflightInput {
  projectName?: string;
  projectOwner?: string;
  assessment: Pick<Assessment, 'includedScope' | 'excludedScope' | 'kpis' | 'objective'> &
    Partial<Pick<Assessment, 'background' | 'problem' | 'audience' | 'outcome'>>;
  proposal: Proposal;
  referenceDate: string;
  lang?: 'id' | 'en';
  autoCorrections?: string[];
  /** Optional rendered proposal PDF/HTML text for canonical-DB-vs-PDF parity verification */
  renderedProposalText?: string;
  /** Optional reported totals for external/rendered arithmetic integrity checks */
  reportedTotal?: number;
  reportedRemaining?: number;
  /** Optional adaptive workflow configuration (Phase F2; omitted for legacy virtual standard_full) */
  workflowConfig?: ProjectWorkflowConfig;
}

export function runPreflight(input: PreflightInput): PreflightReport {
  const { assessment: a, proposal: pr, referenceDate } = input;
  const lang = input.lang ?? 'id';
  const f = pr.facts;
  const checks: PreflightCheck[] = [];
  const add = (id: string, label: string, status: PreflightCheck['status'], detail: string) => checks.push({ id, label, status, detail });
  const acts: PlanActivity[] = pr.activities;
  const criticalIssues: string[] = [];
  const warnings: string[] = [];
  const proposedItems: string[] = [];
  const clarifications: string[] = [];

  /* 1. Semantic Integrity: User Confirmed Data vs Database vs Proposal Rendered Data */
  if (!f) {
    add('info', 'Informasi pengguna masuk ke proposal', 'warn', 'Belum ada memori fakta terstruktur untuk proposal ini (proyek manual/lama).');
  } else {
    const miss: string[] = [];
    const k = f.keyDates;
    if (f.projectTitle && input.projectName && input.projectName.trim().toLowerCase() !== f.projectTitle.trim().toLowerCase()) {
      miss.push(`judul proyek (seharusnya "${f.projectTitle}", tersimpan "${input.projectName}")`);
    }
    if (f.projectOwner && input.projectOwner && input.projectOwner.trim().toLowerCase() !== f.projectOwner.trim().toLowerCase()) {
      miss.push(`Project Owner (seharusnya "${f.projectOwner}", tersimpan "${input.projectOwner}")`);
    }
    if ((f.productSummary || f.businessContext) && a.background !== undefined && (!a.background.trim() || /needs_confirmation/i.test(a.background))) {
      miss.push('Background / Informasi Produk masih kosong atau NEEDS_CONFIRMATION padahal brief sudah menyediakannya');
    }
    if (a.problem !== undefined && /needs_confirmation/i.test(a.problem) && (f.productSummary || f.objectivesList?.length)) {
      miss.push('Problem / Opportunity masih NEEDS_CONFIRMATION padahal brief sudah menyediakan konteks');
    }
    if (f.objectivesList?.length) {
      const missingObjs = f.objectivesList.filter(
        (o) => !a.objective.toLowerCase().includes(o.slice(0, Math.min(18, o.length)).toLowerCase()),
      );
      if (missingObjs.length) miss.push(`${missingObjs.length} objective terkonfirmasi belum masuk`);
    }
    const audProvAuth = f.fieldProvenance?.['targetAudience']?.authority;
    const hasConfirmedAudienceFact = Boolean(
      f.targetAudience &&
        !/(?:needs_confirmation|\[proposed\]|\btbd\b)/i.test(f.targetAudience) &&
        audProvAuth !== 'ai_recommended' &&
        audProvAuth !== 'ai_assumption',
    );
    if (hasConfirmedAudienceFact && a.audience !== undefined && (!a.audience.trim() || /needs_confirmation/i.test(a.audience))) {
      miss.push('Target Audience belum sesuai brief / masih NEEDS_CONFIRMATION');
    } else if (
      !hasConfirmedAudienceFact &&
      a.audience !== undefined &&
      (!a.audience.trim() || /needs_confirmation|\[proposed\]|\btbd\b/i.test(a.audience))
    ) {
      proposedItems.push('Target Audience: masih bersifat rekomendasi AI / NEEDS_CONFIRMATION (perlu konfirmasi pengguna)');
      warnings.push('Target Audience berstatus NEEDS_CONFIRMATION / rekomendasi AI (Important pada Batch Clarification, bukan konflik kritis).');
    }
    const expectedStart =
      k.prepStart && k.prepEnd && k.projectStart && k.prepStart < k.projectStart
        ? k.prepStart
        : k.projectStart || k.prepStart;
    if (expectedStart && pr.keyDates?.projectStart !== expectedStart) miss.push(`mulai proyek ${expectedStart}`);
    if (k.prepStart && pr.timelineKeyDates?.prepStart !== k.prepStart) miss.push(`mulai persiapan ${k.prepStart}`);
    if (k.publish && pr.keyDates?.publishDate !== k.publish) miss.push(`publish ${k.publish}`);
    if (k.videoReady && pr.keyDates?.finalDelivery !== k.videoReady) miss.push(`final asset delivery ${k.videoReady}`);
    if (k.shootStart && !acts.some((x) => isShootingOrProductionActivity(x.name) && x.startDate === k.shootStart)) {
      miss.push(`aktivitas Shooting tersendiri mulai ${k.shootStart}`);
    }
    if (k.shootEnd && !acts.some((x) => isShootingOrProductionActivity(x.name) && x.dueDate === k.shootEnd)) {
      miss.push(`aktivitas Shooting selesai ${k.shootEnd}`);
    }
    if (k.videoReady && k.publish && k.videoReady !== k.publish) {
      const hasDelivMs = pr.milestones.some((m) => m.date === k.videoReady && (m.kind === 'final_delivery' || /delivery|siap/i.test(m.name)));
      const hasPubMs = pr.milestones.some((m) => m.date === k.publish && (m.kind === 'publish' || /publish|launch/i.test(m.name)));
      if (!hasDelivMs || !hasPubMs) miss.push(`pemisahan milestone Final Delivery (${k.videoReady}) & Publish (${k.publish})`);
    }
    if (f.projectLead && !acts.some((x) => x.pic.includes(f.projectLead!))) miss.push(`Project Lead ${f.projectLead}`);
    if (f.deliverables?.length) {
      const storedDelivs = pr.deliverables || [];
      const missingDelivs = f.deliverables.filter(
        (d) =>
          !storedDelivs.some(
            (sd) => canonicalDeliverableKey(sd.name) === canonicalDeliverableKey(d.name) && sd.quantity === d.quantity,
          ),
      );
      if (missingDelivs.length) miss.push(`${missingDelivs.length} deliverables terstruktur belum masuk proposal`);
    } else if (f.deliverablesList?.length && !(pr.deliverables && pr.deliverables.length > 0)) {
      miss.push('deliverables hanya tersimpan sebagai teks, belum dipetakan ke entitas canonical proposal.deliverables');
    }
    for (const known of knownCostLines(f)) {
      if (!pr.budget.some((b) => b.category.toLowerCase() === known.category.toLowerCase() && b.amount === known.amount)) {
        miss.push(`biaya ${known.category} (Rp${known.amount.toLocaleString('id-ID')})`);
      }
    }
    f.channels.forEach((c) => !new RegExp(c, 'i').test(a.includedScope) && miss.push(`channel ${c} di Included Scope`));
    f.equipment.forEach((e) => !a.includedScope.toLowerCase().includes(e.replace(/^\d+× /, '').toLowerCase()) && miss.push(`equipment ${e}`));
    if (input.renderedProposalText) {
      const pdfLow = input.renderedProposalText.replace(/&amp;/gi, '&').toLowerCase();
      if (f.projectTitle && !pdfLow.includes(f.projectTitle.toLowerCase())) {
        miss.push(`judul "${f.projectTitle}" tidak muncul di Proposal PDF`);
      }
      for (const del of pr.deliverables || []) {
        if (!pdfLow.includes(del.name.toLowerCase())) {
          miss.push(`deliverable "${del.name}" tidak muncul di Proposal PDF`);
        }
      }
      for (const role of f.teamRoles || []) {
        const needle = (role.person || role.role).toLowerCase();
        if (!pdfLow.includes(needle)) {
          miss.push(`role tim "${role.person ? `${role.person} (${role.role})` : role.role}" tidak muncul di Proposal PDF`);
        }
      }
    }
    add('info', 'Informasi pengguna masuk ke proposal', miss.length ? 'fail' : 'pass', miss.length ? `Belum masuk/berubah: ${miss.join('; ')}` : 'Semua fakta terkonfirmasi (judul, produk, objective, audiens, deliverables, tanggal, PIC, budget, channel, equipment) cocok antara Brief, Database, dan Proposal.');
    if (miss.length) criticalIssues.push(`Data terkonfirmasi belum sesuai di proposal: ${miss.join('; ')}`);
  }

  /* 1B. Semantic Validation 2.0 — Deliverables Normalization & Integrity */
  {
    const delivIssues: string[] = [];
    const storedDelivs = pr.deliverables || [];
    const specPolluted = storedDelivs.filter((d) => isSpecOnlyLine(d.name));
    if (specPolluted.length) {
      delivIssues.push(`Spesifikasi teknis salah tercatat sebagai deliverable terpisah: ${specPolluted.map((d) => `"${d.name}"`).join(', ')}`);
    }
    const seenKeys = new Map<string, string>();
    const dupes: string[] = [];
    for (const d of storedDelivs) {
      const ck = canonicalDeliverableKey(d.name);
      if (seenKeys.has(ck)) dupes.push(d.name);
      else seenKeys.set(ck, d.name);
    }
    if (dupes.length) {
      delivIssues.push(`Duplikasi deliverable terdeteksi: ${dupes.join(', ')}`);
    }
    if (f?.deliverablesList?.length && storedDelivs.length === 0) {
      delivIssues.push('Brief menyebut deliverables tetapi entitas canonical proposal.deliverables kosong (masih berbentuk teks saja)');
    }
    if (storedDelivs.some((d) => !d.quantity || d.quantity < 1)) {
      delivIssues.push('Ada deliverable dengan jumlah (quantity) tidak valid');
    }
    const missingSpecs = storedDelivs.filter(
      (d) =>
        !d.specs?.trim() &&
        !d.duration?.trim() &&
        !d.dimensions?.trim() &&
        !d.resolution?.trim() &&
        !d.fileFormat?.trim() &&
        !d.format?.trim(),
    );
    if (missingSpecs.length) {
      delivIssues.push(`Deliverable belum memiliki spesifikasi teknis: ${missingSpecs.map((d) => d.name).join(', ')}`);
    }
    const finalDeliveryBoundary =
      f?.keyDates.videoReady ||
      pr.keyDates?.finalDelivery ||
      pr.milestones.find((m) => m.kind === 'final_delivery')?.date;
    if (finalDeliveryBoundary) {
      const lateDelivs = storedDelivs.filter((d) => d.deadline && d.deadline > finalDeliveryBoundary);
      if (lateDelivs.length) {
        delivIssues.push(
          `Deliverables selesai setelah Final Asset Delivery (${finalDeliveryBoundary}): ${lateDelivs.map((d) => `${d.name} (${d.deadline})`).join(', ')}`,
        );
      }
    }
    const totalOut = totalDeliverableOutputs(storedDelivs);
    add(
      'deliverables',
      'Normalisasi & kelengkapan deliverables',
      delivIssues.length ? 'fail' : 'pass',
      delivIssues.length
        ? delivIssues.join(' | ')
        : storedDelivs.length
          ? `${storedDelivs.length} tipe deliverables terstruktur (${totalOut} total output aktual); bebas duplikasi & polusi spesifikasi.`
          : 'Tidak ada daftar deliverables terpisah yang melanggar aturan.',
    );
    delivIssues.forEach((msg) => criticalIssues.push(msg));
  }

  /* 2. dates & milestones match user fixed instructions + 9. conflicts */
  const factConflicts = f ? deriveFactConflicts(f, referenceDate) : [];
  const critFacts = factConflicts.filter((c) => c.severity === 'critical');
  if (f) {
    const k = f.keyDates;
    const dateIssues: string[] = [];
    const nonDistEnd = acts
      .filter((x) => !/campaign\s*distribut|distribusi\s*(?:kampanye|konten|materi)|rollout/i.test(x.name))
      .map((x) => x.dueDate)
      .filter(Boolean)
      .sort()
      .reverse()[0];
    const effectivePreDistEnd = nonDistEnd || pr.endDate;
    if (k.publish && effectivePreDistEnd > k.publish) {
      dateIssues.push(`Penyelesaian proyek sebelum distribusi (${effectivePreDistEnd}) melewati tanggal publish (${k.publish})`);
    }
    const prepAct = acts.find((x) => /pre[- ]?prod|persiapan|preparation|brainstorm/i.test(x.name));
    const expectedProjectStart =
      k.prepStart && k.prepEnd && k.projectStart && k.prepStart < k.projectStart
        ? k.prepStart
        : k.projectStart || k.prepStart;
    const expectedPrepStart =
      k.prepStart && (!k.projectStart || k.prepStart >= k.projectStart || Boolean(k.prepEnd))
        ? k.prepStart
        : k.projectStart || k.prepStart;
    if (expectedProjectStart && pr.startDate && pr.startDate !== expectedProjectStart) {
      dateIssues.push(`Project start berubah dari ${expectedProjectStart} menjadi ${pr.startDate}`);
    }
    if (expectedPrepStart && prepAct && prepAct.startDate !== expectedPrepStart) {
      dateIssues.push(`Preparation start berubah dari ${expectedPrepStart} menjadi ${prepAct.startDate}`);
    }
    if (k.prepEnd && prepAct && prepAct.dueDate !== k.prepEnd) {
      dateIssues.push(`Preparation end berubah dari ${k.prepEnd} menjadi ${prepAct.dueDate}`);
    }
    const post = acts.find((x) => /post[- ]?prod|editing|pasca/i.test(x.name));
    if (k.videoReady && post && post.dueDate > k.videoReady) dateIssues.push(`Post-production selesai ${post.dueDate}, setelah Final Asset Delivery ${k.videoReady}`);
    const shoot = acts.find((x) => isShootingOrProductionActivity(x.name));
    if (k.shootStart && k.shootEnd && shoot && (shoot.startDate !== k.shootStart || shoot.dueDate !== k.shootEnd)) {
      dateIssues.push(`Shooting berubah dari ${k.shootStart}–${k.shootEnd} menjadi ${shoot.startDate}–${shoot.dueDate}`);
    }
    if (k.videoReady && shoot && shoot.dueDate >= k.videoReady) {
      dateIssues.push(`Aktivitas Shooting selesai (${shoot.dueDate}) menyerap atau melewati Final Asset Delivery (${k.videoReady}); shooting harus selesai sebelum editing/delivery final`);
    }
    if (k.shootEnd && post && post.startDate <= k.shootEnd) {
      dateIssues.push(`Post-production/Editing (${post.startDate}) dimulai sebelum/bersamaan dengan selesai Shooting (${k.shootEnd})`);
    }
    // Milestone consistency checks (NEVER allow e.g. Shooting milestone 16 Des when Shooting ends 15 Des)
    const shootMs = pr.milestones.find((m) => m.kind === 'shooting' || isShootingOrProductionActivity(m.name));
    if (k.shootEnd && shootMs && shootMs.date !== k.shootEnd) {
      dateIssues.push(`Milestone Shooting (${shootMs.date}) tidak cocok dengan tanggal selesai Shooting (${k.shootEnd})`);
    }
    const delivMs = pr.milestones.find((m) => m.kind === 'final_delivery' || /final\s*asset\s*delivery|aset\s*siap/i.test(m.name));
    if (k.videoReady && (!delivMs || delivMs.date !== k.videoReady)) {
      dateIssues.push(`Milestone Final Asset Delivery (${delivMs?.date || 'tidak ada'}) tidak cocok dengan tanggal tetap (${k.videoReady})`);
    }
    const pubMs = pr.milestones.find((m) => m.kind === 'publish' || /publish|launch/i.test(m.name));
    if (k.publish && (!pubMs || pubMs.date !== k.publish)) {
      dateIssues.push(`Milestone Publish (${pubMs?.date || 'tidak ada'}) tidak cocok dengan tanggal tetap (${k.publish})`);
    }
    if (!k.publish) {
      if (
        (pr.timelineKeyDates?.publishDate && pr.timelineKeyDates?.publishDateStatus === 'confirmed') ||
        (pr.keyDates?.publishDate && pr.timelineKeyDates?.publishDateStatus !== 'proposed')
      ) {
        dateIssues.push(`Publish date (${pr.timelineKeyDates?.publishDate || pr.keyDates?.publishDate}) ditandai Confirmed padahal pengguna belum memberikan tanggal publish`);
      }
      if (pubMs && pubMs.scheduleStatus === 'confirmed') {
        dateIssues.push(`Milestone Publish (${pubMs.date}) dibuat sebagai Confirmed tanpa sumber tanggal publish dari pengguna`);
      }
      if (k.videoReady && pr.keyDates?.publishDate === k.videoReady) {
        dateIssues.push(`Tanggal materi siap (${k.videoReady}) salah disamakan dengan tanggal publish`);
      }
    }
    if (k.videoReady && k.publish && k.videoReady > k.publish) {
      dateIssues.push(`Campaign Publish (${k.publish}) mendahului Final Asset Delivery (${k.videoReady})`);
    }
    const delivAct = acts.find((x) => /final\s*asset\s*delivery|serah\s*terima/i.test(x.name));
    if (k.videoReady && delivAct && delivAct.dueDate > k.videoReady) {
      dateIssues.push(`Final Asset Delivery (${delivAct.dueDate}) melewati tanggal Materials Ready (${k.videoReady})`);
    }
    const startMs = pr.milestones.find((m) => m.kind === 'start');
    if (expectedProjectStart && (!startMs || startMs.date !== expectedProjectStart || startMs.scheduleStatus !== 'confirmed')) {
      dateIssues.push(`Milestone Start (${expectedProjectStart}) belum terkunci Confirmed (ditemukan: ${startMs?.date || 'kosong'} / ${startMs?.scheduleStatus || 'kosong'})`);
    }
    if (k.projectStart && k.prepStart && k.projectStart !== k.prepStart && expectedPrepStart === k.prepStart) {
      const prepStartMs = pr.milestones.find((m) => m.kind === 'prep' && m.date === k.prepStart);
      if (!prepStartMs || prepStartMs.scheduleStatus !== 'confirmed') {
        dateIssues.push(`Milestone Preparation Start terpisah (${k.prepStart}) wajib tercatat sebagai Confirmed (terpisah dari Project Start ${k.projectStart})`);
      }
    }
    if (k.prepEnd) {
      const prepEndMs = pr.milestones.find((m) => m.kind === 'prep' && m.date === k.prepEnd);
      if (!prepEndMs || prepEndMs.scheduleStatus !== 'confirmed') {
        dateIssues.push(`Milestone Preparation Complete (${k.prepEnd}) belum terkunci Confirmed`);
      }
    }
    if (k.videoReady && delivMs && delivMs.scheduleStatus !== 'confirmed') {
      dateIssues.push(`Fixed milestone Final Asset Delivery (${k.videoReady}) berubah menjadi Proposed`);
    }
    if (k.publish && pubMs && pubMs.scheduleStatus !== 'confirmed') {
      dateIssues.push(`Fixed milestone Publish (${k.publish}) berubah menjadi Proposed`);
    }
    if (k.videoReady && k.publish && k.videoReady !== k.publish && delivMs && pubMs && delivMs.id === pubMs.id) {
      dateIssues.push('Final Asset Delivery dan Publish digabung menjadi satu milestone');
    }
    if (input.renderedProposalText) {
      const pdfText = input.renderedProposalText;
      if (k.videoReady && !pdfText.includes(k.videoReady.slice(0, 4))) {
        dateIssues.push(`Tanggal Final Asset Delivery (${k.videoReady}) tidak terverifikasi di Proposal PDF`);
      }
      for (const m of pr.milestones) {
        if (m.scheduleStatus === 'confirmed' && !pdfText.toLowerCase().includes(m.name.toLowerCase())) {
          dateIssues.push(`Fixed milestone "${m.name}" (${m.date}) tidak tampil di Proposal PDF`);
        }
      }
    }
    add('dates', 'Tanggal & milestone sesuai instruksi pengguna', dateIssues.length || critFacts.length ? 'fail' : 'pass', [...dateIssues, ...critFacts.map((c) => c.message)].join(' | ') || 'Seluruh tanggal tetap aktivitas dan milestone konsisten dengan brief; tanggal turunan ditandai Proposed.');
    critFacts.forEach((c) => {
      criticalIssues.push(c.message);
      if (c.question) clarifications.push(c.question);
    });
    dateIssues.forEach((d) => criticalIssues.push(d));
    factConflicts.filter((c) => c.severity === 'warning').forEach((c) => warnings.push(c.message));
    factConflicts.filter((c) => c.severity === 'info').forEach((c) => warnings.push(c.message));
  } else {
    add('dates', 'Tanggal & milestone sesuai instruksi pengguna', pr.startDate && pr.endDate ? 'pass' : 'fail', pr.startDate && pr.endDate ? 'Tanggal terisi.' : 'Tanggal mulai/selesai kosong.');
  }

  /* 3. durations, dependencies & classified timeline gaps */
  const sIssues = validateSchedule(acts, pr.startDate, pr.endDate, pr.targetDeadline, lang);
  const postForCap = acts.find((x) => /post[- ]?prod|editing|pasca/i.test(x.name));
  const totalOutForCap = totalDeliverableOutputs(pr.deliverables);
  if (postForCap && (postForCap.durationDays ?? 0) <= 2 && totalOutForCap >= 8) {
    sIssues.push({
      severity: 'warning',
      code: 'CAPACITY_RISK_COMPRESSED_POST',
      message:
        lang === 'en'
          ? `Capacity risk: ${totalOutForCap} outputs in ${postForCap.durationDays} working day(s) of Post-production (${postForCap.startDate}–${postForCap.dueDate}). Downstream Review & Final Delivery depend on this; operational feasibility requires confirmed team capacity [NEEDS_CONFIRMATION].`
          : `Risiko kapasitas: ${totalOutForCap} output dalam ${postForCap.durationDays} hari kerja Post-production (${postForCap.startDate}–${postForCap.dueDate}). Aktivitas Review & Final Delivery bergantung pada tahap ini; kelayakan operasional belum terbukti tanpa konfirmasi kapasitas tim [NEEDS_CONFIRMATION].`,
    });
  }
  const sErr = sIssues.filter((i) => i.severity === 'error' || i.code === 'DEPENDENCY_OVERLAP');
  const gapErrors: string[] = [];
  if (f && acts.length >= 2) {
    const sortedActs = acts.slice().sort((x, y) => x.startDate.localeCompare(y.startDate) || x.dueDate.localeCompare(y.dueDate));
    const gaps = pr.timelineGaps || [];
    for (let i = 0; i < sortedActs.length - 1; i++) {
      const prev = sortedActs[i];
      const next = sortedActs[i + 1];
      if (!prev.dueDate || !next.startDate) continue;
      if (daysBetween(prev.dueDate, next.startDate) > 1) {
        const matched = gaps.find(
          (g) =>
            (g.afterActivityId === prev.id && g.beforeActivityId === next.id) ||
            (g.afterActivity === prev.name && g.beforeActivity === next.name),
        );
        if (!matched || !VALID_GAP_KINDS.has(matched.kind) || !matched.reason?.trim()) {
          gapErrors.push(`Jeda timeline antara "${prev.name}" (${prev.dueDate}) dan "${next.name}" (${next.startDate}) belum memiliki klasifikasi & penjelasan (waiting/approval/buffer/holiday/idle)`);
        }
      }
    }
  }
  add(
    'schedule',
    'Durasi, dependency & penjelasan jeda timeline',
    sErr.length || gapErrors.length ? 'fail' : sIssues.length ? 'warn' : 'pass',
    [...sErr.map((i) => i.message), ...gapErrors, ...(sErr.length || gapErrors.length ? [] : sIssues.map((i) => i.message))].join(' | ') || 'Dependency valid dan seluruh jeda timeline terklasifikasi.',
  );
  sErr.forEach((i) => criticalIssues.push(i.message));
  gapErrors.forEach((e) => criticalIssues.push(e));
  sIssues.filter((i) => !sErr.includes(i) && i.code !== 'MISSING_APPROVAL').forEach((i) => warnings.push(i.message));

  /* 4. PIC & Team Role completeness + Authority verification */
  const tbdPic = acts.filter((x) => !x.pic || /^tbd$/i.test(x.pic.trim()) || x.picStatus === 'needs_confirmation');
  const proposedPicActs = acts.filter((x) => x.picStatus === 'proposed' || x.picAuthority === 'ai_recommended');
  const picFails: string[] = [];
  const picNotes: string[] = [];
  if (f && !f.projectLead) picNotes.push('Project Lead belum disebutkan');
  if (f && f.assignments.length === 0) picNotes.push('PIC brand belum disebutkan');
  if (tbdPic.length) picNotes.push(`PIC TBD: ${tbdPic.map((x) => x.name).join(', ')}`);
  if (proposedPicActs.length) {
    picNotes.push(`PIC berstatus Proposed (belum dikonfirmasi pengguna): ${proposedPicActs.map((x) => `${x.name} → ${x.pic}`).join(', ')}`);
    proposedPicActs.forEach((x) => proposedItems.push(`PIC "${x.name}": ${x.pic} (Proposed)`));
  }
  // Never allow unconfirmed / AI-recommended PIC to be falsely marked Confirmed or overwrite a user-confirmed PIC!
  for (const act of acts) {
    if (act.picStatus === 'confirmed' && (act.picAuthority === 'ai_recommended' || act.picAuthority === 'ai_assumption' || /^tbd$/i.test(act.pic.trim()))) {
      picFails.push(`PIC "${act.pic}" pada aktivitas "${act.name}" tidak boleh berstatus Confirmed tanpa persetujuan pengguna`);
    }
  }
  if (f?.postProductionPic) {
    const postAct = acts.find((x) => /post[- ]?prod|editing|pasca/i.test(x.name));
    if (postAct && !postAct.pic.toLowerCase().includes(f.postProductionPic.toLowerCase())) {
      picFails.push(
        `PIC Post-production terkonfirmasi (${f.postProductionPic}) tertimpa pada "${postAct.name}" (tercatat: "${postAct.pic}")`,
      );
    }
  }
  if (f?.projectLead) {
    const prepActForPic = acts.find((x) => /pre[- ]?prod|persiapan|preparation|brainstorm/i.test(x.name));
    if (prepActForPic && !prepActForPic.pic.toLowerCase().includes(f.projectLead.toLowerCase())) {
      picFails.push(
        `Project Lead terkonfirmasi (${f.projectLead}) tertimpa pada "${prepActForPic.name}" (tercatat: "${prepActForPic.pic}")`,
      );
    }
  }
  if (f?.assignments?.length) {
    const reviewActForPic = acts.find((x) => /review|approval|qc/i.test(x.name));
    const confirmedBrandPic = f.assignments[0]?.name;
    if (
      confirmedBrandPic &&
      reviewActForPic &&
      !reviewActForPic.pic.toLowerCase().includes(confirmedBrandPic.toLowerCase()) &&
      reviewActForPic.picAuthority === 'ai_recommended'
    ) {
      picFails.push(
        `Brand PIC terkonfirmasi (${confirmedBrandPic}) tertimpa oleh AI pada "${reviewActForPic.name}" (tercatat: "${reviewActForPic.pic}")`,
      );
    }
  }
  const picOverlaps = detectPicConflicts(acts, lang);
  picOverlaps.forEach((msg) => picNotes.push(msg));
  if (pr.unconfirmedPics?.length) {
    picNotes.push(
      `${pr.unconfirmedPics.length} PIC aktivitas/deliverable belum dikonfirmasi (Proposed/TBD) — tersedia dalam daftar konsolidasi rekomendasi PIC`,
    );
  }
  if (f?.postProductionPic && f.projectLead !== f.postProductionPic && acts.filter((x) => x.pic.includes(f.postProductionPic!)).length >= 3) {
    picNotes.push('PIC post-production dipakai di hampir semua aktivitas');
  }
  if (f?.teamRoles?.length) {
    const missingResp = f.teamRoles.filter((r) => !r.responsibility?.trim());
    if (missingResp.length) {
      picFails.push(`${missingResp.length} role tim belum memiliki mapping responsibility (${missingResp.map((r) => r.role).join(', ')})`);
    }
    const prodRoles = f.teamRoles.filter((r) => r.category === 'production');
    if (f.crewCount && prodRoles.length > 0 && f.teamRoles.length < f.crewCount) {
      picFails.push(`Hanya ${f.teamRoles.length} dari ${f.crewCount} role tim terkonfirmasi yang dipetakan`);
    }
    if (f.projectLead && prodRoles.length >= 2 && acts.length >= 4) {
      const leadOnlyActs = acts.filter((x) => x.pic.includes(f.projectLead!) && !prodRoles.some((prRole) => x.pic.toLowerCase().includes(prRole.role.toLowerCase())));
      if (leadOnlyActs.length / acts.length >= 0.75) {
        picFails.push(`Project Lead (${f.projectLead}) menjadi PIC pada ${leadOnlyActs.length}/${acts.length} aktivitas padahal ${prodRoles.length} role produksi tersedia`);
      }
    }
    if (f.assignments.length > 0 && !f.teamRoles.some((r) => r.category === 'brand_pic')) {
      picFails.push('Brand PIC belum dipisahkan kategorinya dari Production PIC');
    }
  }
  if (f?.projectOwner && f?.projectLead && f.projectOwner.trim().toLowerCase() === f.projectLead.trim().toLowerCase()) {
    picFails.push('Project Owner dan Project Lead tercampur menjadi entitas yang sama');
  }
  add(
    'pic',
    'PIC & kelengkapan peran tim',
    picFails.length ? 'fail' : picNotes.length ? 'warn' : 'pass',
    [...picFails, ...picNotes].join('; ') || `Seluruh peran tim (${f?.teamRoles?.length || acts.length}), Project Lead, Brand PIC, dan PIC aktivitas lengkap & terdistribusi.`,
  );
  picFails.forEach((n) => criticalIssues.push(n));
  picNotes.forEach((n) => warnings.push(n));

  /* 5. budget (semantic ceiling + authority + bottom-up arithmetic + zero-substitution check) */
  const bs = summarizeBudget(pr);
  const arithIssues = validateBudgetArithmetic(pr, {
    reportedTotal: input.reportedTotal,
    reportedRemaining: input.reportedRemaining,
  });
  const bNotes: string[] = [];
  let bStatus: PreflightCheck['status'] = 'pass';
  if (arithIssues.length) {
    bStatus = 'fail';
    arithIssues.forEach((msg) => {
      bNotes.push(msg);
      criticalIssues.push(msg);
    });
  }
  if (bs.ceiling !== undefined && bs.proposedHeadroom === 0 && bs.approved == null && bs.estimated > 0 && bs.known < bs.ceiling) {
    if (bStatus === 'pass') bStatus = 'warn';
    const msg = `Estimasi biaya menghabiskan 100% Budget Ceiling (Rp${bs.ceiling.toLocaleString('id-ID')}); jangan menyatakan Remaining Rp0 untuk anggaran yang masih berstatus estimasi/belum disetujui.`;
    bNotes.push(msg);
    warnings.push(msg);
  }
  if (f) {
    const expectKnown = knownCostLines(f).filter((x) => x.costType === 'known').reduce((s, x) => s + x.amount, 0);
    const haveKnown = pr.budget.filter((b) => typeOf(b) === 'known').reduce((s, b) => s + b.amount, 0);
    if (expectKnown !== haveKnown) {
      bStatus = 'fail';
      bNotes.push(`Known cost seharusnya Rp${expectKnown.toLocaleString('id-ID')} tetapi tersimpan Rp${haveKnown.toLocaleString('id-ID')}`);
      criticalIssues.push(bNotes[bNotes.length - 1]);
    }
    // Unsupported budget ceiling check: ceiling MUST come from user, NEVER inferred from AI estimated total!
    if (f.budgetCeiling !== undefined) {
      const ceilProv = f.fieldProvenance?.['budgetCeiling'];
      const ceilingFromNonUser =
        (ceilProv && ceilProv.authority && ceilProv.authority !== 'user_confirmed') ||
        (!ceilProv && bs.known === 0 && bs.estimated > 0 && f.budgetCeiling === bs.estimated);
      if (ceilingFromNonUser) {
        bStatus = 'fail';
        bNotes.push(`Budget Ceiling (Rp${f.budgetCeiling.toLocaleString('id-ID')}) tidak didukung sumber pengguna (terindikasi diambil dari estimasi AI)`);
        criticalIssues.push(bNotes[bNotes.length - 1]);
      }
    }
    if (f.budgetCeiling !== undefined && bs.knownPlusEstimated > f.budgetCeiling) {
      bStatus = 'fail';
      bNotes.push(`Total anggaran (Rp${bs.knownPlusEstimated.toLocaleString('id-ID')}) melebihi Budget Ceiling (Rp${f.budgetCeiling.toLocaleString('id-ID')})`);
      criticalIssues.push(bNotes[bNotes.length - 1]);
    }
    if (f.budgetCeiling !== undefined && f.budgetCeiling > 0 && f.budgetEstimateRequested && bs.knownPlusEstimated === 0) {
      bStatus = 'fail';
      bNotes.push(`Pengguna meminta estimasi budget dalam plafon Rp${f.budgetCeiling.toLocaleString('id-ID')}, tetapi total estimasi masih Rp0`);
      criticalIssues.push(bNotes[bNotes.length - 1]);
    }
    if (f.budgetCeiling !== undefined && bs.known === 0 && pr.budget.filter((b) => b.costType === 'estimated' && b.amount > 0).length === 1) {
      const onlyEst = pr.budget.find((b) => b.costType === 'estimated' && b.amount > 0);
      if (onlyEst && Math.round(onlyEst.amount) === Math.round(f.budgetCeiling) && (onlyEst.quantity || 1) === 1 && (onlyEst.subItems?.length || 0) <= 1) {
        if (bStatus === 'pass') bStatus = 'warn';
        bNotes.push(`Estimasi 1 baris lump-sum (${onlyEst.category}: Rp${onlyEst.amount.toLocaleString('id-ID')}) sama persis dengan Budget Ceiling; pecah ke rincian biaya bottom-up agar Budget Ceiling tidak disamakan dengan Proposed Budget.`);
        warnings.push(bNotes[bNotes.length - 1]);
      }
    }
    if (f.budgetAllocations?.length && bs.tbdCount > 0) {
      bStatus = 'fail';
      bNotes.push(`Brief sudah memberikan ${f.budgetAllocations.length} alokasi budget lengkap, tetapi masih ada ${bs.tbdCount} item TBD`);
      criticalIssues.push(bNotes[bNotes.length - 1]);
    }
  }
  const fakeConfirmedBudget = pr.budget.filter(
    (b) => (b.authority === 'ai_recommended' || b.authority === 'ai_assumption') && (b.status === 'confirmed' || b.costType === 'known'),
  );
  if (fakeConfirmedBudget.length) {
    bStatus = 'fail';
    bNotes.push(`Item budget estimasi AI tidak boleh berstatus Confirmed/Known: ${fakeConfirmedBudget.map((b) => b.category).join(', ')}`);
    criticalIssues.push(bNotes[bNotes.length - 1]);
  }
  if (bs.estimated > 0) {
    proposedItems.push(`Estimated Cost (AI): Rp${bs.estimated.toLocaleString('id-ID')}`);
  }
  if (pr.budget.some((b) => b.amount === 0 && typeOf(b) === 'known' && /tbd/i.test(b.description))) {
    bStatus = 'fail';
    bNotes.push('Ada item TBD yang dihitung sebagai biaya Rp0');
    criticalIssues.push(bNotes[bNotes.length - 1]);
  }
  if (bs.tbdCount) {
    if (bStatus === 'pass') bStatus = 'warn';
    bNotes.push(`${bs.tbdCount} item TBD tidak dihitung — total masih parsial`);
    warnings.push(bNotes[bNotes.length - 1]);
  }
  if (bs.ceiling === undefined) bNotes.push('Budget ceiling belum diberikan; approved budget tidak disimpulkan');
  add('budget', 'Budget & otoritas plafon dihitung benar', bStatus, bNotes.join('; ') || `Known Rp${bs.known.toLocaleString('id-ID')}${bs.ceiling ? ` / Ceiling Rp${bs.ceiling.toLocaleString('id-ID')}` : ''}`);

  /* 6. scope */
  const sc = scopeConflicts(a.includedScope, a.excludedScope, f);
  add('scope', 'Scope konsisten', sc.length ? 'fail' : 'pass', sc.length ? sc.map((x) => `Excluded Scope "${x.sentence}" bertentangan dengan channel ${x.channel}`).join(' | ') : 'Included & Excluded Scope tidak bertentangan.');
  sc.forEach((x) => {
    criticalIssues.push(`Excluded Scope "${x.sentence}" bertentangan dengan channel ${x.channel}`);
    clarifications.push(`Apakah penayangan ${x.channel} termasuk scope? (instruksi Anda menyebutnya sebagai channel distribusi)`);
  });

  /* 7. KPI vs objective, actual deliverable output count & source authority */
  const cats = new Set(a.kpis.map((k) => k.category).filter(Boolean) as KpiCategory[]);
  const missingCats = KPI_CATEGORIES.filter((c) => !cats.has(c));
  const outcome = ['awareness', 'engagement', 'business'].some((c) => cats.has(c as KpiCategory));
  const nullTargets = a.kpis.filter((k) => k.target == null).length;
  const expectedDelivOutputs = totalDeliverableOutputs(pr.deliverables);
  const isCountableDelivKpi = (kp: { category?: KpiCategory; unit?: string }) => {
    if (kp.category !== 'deliverable') return false;
    const u = String(kp.unit || '').trim().toLowerCase();
    return u !== '%' && u !== 'percent' && u !== 'persen' && u !== 'hari' && u !== 'days' && u !== 'views';
  };
  const delivKpi =
    a.kpis.find((kp) => isCountableDelivKpi(kp) && kp.target === expectedDelivOutputs) ||
    a.kpis.find((kp) => isCountableDelivKpi(kp));
  const kpiDelivMismatch =
    expectedDelivOutputs > 0 &&
    (!delivKpi || delivKpi.target == null || delivKpi.target !== expectedDelivOutputs);
  const nonMarketingProdSvc = Boolean(
    f &&
      (/bukan\s+kampanye|not\s+a\s+(?:marketing|sales|performance)\s+campaign/i.test(
        [a.background, a.objective, pr.approach, ...(f.notes || []).map((n) => n.text)].filter(Boolean).join(' '),
      ) ||
        (/\b(corporate\s+profile|company\s+profile|jasa\s+produksi|executive\s+photography)\b/i.test(
          `${a.background || ''} ${a.objective || ''}`,
        ) &&
          !/\b(penjualan|sales\s+growth|roas|cac|mql|sql|lead\s+gen|store\s+traffic|reservasi)\b/i.test(
            `${a.background || ''} ${a.objective || ''}`,
          ))),
  );
  const kpiMatchesSpec = (kp: { name: string; category?: KpiCategory; target?: number; unit?: string }, spec: { name: string; category: KpiCategory; target?: number; unit: string }) =>
    areKpisSemanticallyEquivalent(kp, spec);
  const duplicateProposedKpis = a.kpis.filter(
    (kp) =>
      (kp.status === 'proposed' || kp.authority === 'ai_recommended') &&
      a.kpis.some((other) => other.id !== kp.id && other.authority === 'user_confirmed' && areKpisSemanticallyEquivalent(kp, other)),
  );
  const confirmedDerivedScheduleKpis = a.kpis.filter(
    (kp) => kp.category === 'production' && kp.authority === 'deterministic_calculation' && kp.status === 'confirmed',
  );
  const missingConfirmedKpis = (f?.kpiSpecs || []).filter(
    (spec) => spec.target !== undefined && !a.kpis.some((kp) => kpiMatchesSpec(kp, spec) && kp.target === spec.target),
  );
  const nulledConfirmedKpis = a.kpis.filter((kp) => kp.authority === 'user_confirmed' && kp.target == null);
  // Check unsupported numerical targets falsely elevated to Confirmed (e.g. AI "Sales growth 25%" marked Confirmed!)
  const unsupportedConfirmedKpis = a.kpis.filter((kp) => {
    if (kp.target == null || kp.status !== 'confirmed') return false;
    if (kp.authority === 'ai_recommended' || kp.authority === 'ai_assumption') return true;
    if (!f) return false;
    const isSpecMatch = (f.kpiSpecs || []).some((spec) => kpiMatchesSpec(kp, spec));
    const isDeterministicMatch =
      kp.authority === 'deterministic_calculation' &&
      ((kp.category === 'deliverable' && (kp.target === expectedDelivOutputs || (f.deliverable && kp.target === f.deliverable.count))) ||
        (kp.category === 'production' && f.shootDays !== undefined && kp.target === f.shootDays) ||
        (kp.category === 'distribution' && f.channels.length > 0 && kp.target === f.channels.length));
    return !isSpecMatch && !isDeterministicMatch;
  });
  const aiKpisMissingRationale = a.kpis.filter(
    (kp) => kp.target != null && (kp.authority === 'ai_recommended' || kp.status === 'proposed') && !kp.rationale?.trim(),
  );
  const proposedKpis = a.kpis.filter((kp) => kp.target != null && (kp.status === 'proposed' || kp.authority === 'ai_recommended'));
  proposedKpis.forEach((kp) => {
    proposedItems.push(`KPI "${kp.name}": ${kp.target} ${kp.unit} (Proposed — AI Recommended)`);
  });

  const kpiFail =
    (!outcome && !nonMarketingProdSvc && hasStructuredFacts(f)) ||
    missingConfirmedKpis.length > 0 ||
    nulledConfirmedKpis.length > 0 ||
    kpiDelivMismatch ||
    unsupportedConfirmedKpis.length > 0 ||
    aiKpisMissingRationale.length > 0 ||
    duplicateProposedKpis.length > 0 ||
    confirmedDerivedScheduleKpis.length > 0;
  const kpiFailDetails: string[] = [];
  if (duplicateProposedKpis.length) {
    kpiFailDetails.push(
      `KPI duplikat Proposed masih muncul untuk metrik yang sudah dikonfirmasi user: ${duplicateProposedKpis.map((x) => x.name).join(', ')}`,
    );
  }
  if (confirmedDerivedScheduleKpis.length) {
    kpiFailDetails.push(
      `Metrik turunan jadwal (schedule-derived) tidak boleh berstatus Confirmed sebagai target KPI: ${confirmedDerivedScheduleKpis.map((x) => x.name).join(', ')}`,
    );
  }
  if (nulledConfirmedKpis.length) {
    kpiFailDetails.push(
      `Target KPI terkonfirmasi berubah menjadi kosong/null: ${nulledConfirmedKpis.map((x) => x.name).join(', ')}`,
    );
  }
  if (unsupportedConfirmedKpis.length) {
    kpiFailDetails.push(
      `Target KPI numerik tanpa dukungan brief/manajemen tidak boleh berstatus Confirmed: ${unsupportedConfirmedKpis.map((x) => `${x.name} (${x.target} ${x.unit})`).join(', ')}`,
    );
  }
  if (aiKpisMissingRationale.length) {
    kpiFailDetails.push(
      `Target KPI usulan AI wajib menyertakan alasan (rationale): ${aiKpisMissingRationale.map((x) => x.name).join(', ')}`,
    );
  }
  if (kpiDelivMismatch) {
    kpiFailDetails.push(
      `KPI deliverable (${delivKpi?.target ?? 'kosong'}) tidak cocok dengan total output aktual (${expectedDelivOutputs} output)`,
    );
  }
  if (missingConfirmedKpis.length) {
    kpiFailDetails.push(
      `${missingConfirmedKpis.length} target KPI terkonfirmasi dari brief belum masuk / berubah jadi NEEDS_CONFIRMATION: ${missingConfirmedKpis.map((x) => x.name).join(', ')}`,
    );
  }
  if (!outcome && !nonMarketingProdSvc && hasStructuredFacts(f)) {
    kpiFailDetails.push('KPI hanya mengukur output (deliverable/produksi), belum ada KPI awareness/engagement/business.');
  }
  add(
    'kpi',
    'KPI sesuai objective, output aktual & otoritas sumber',
    kpiFail ? 'fail' : !outcome && !nonMarketingProdSvc ? 'warn' : missingCats.length || nullTargets || proposedKpis.length ? 'warn' : 'pass',
    kpiFailDetails.length
      ? kpiFailDetails.join(' | ')
      : [
          proposedKpis.length ? `${proposedKpis.length} KPI target berstatus Proposed (usulan AI — perlu persetujuan manajemen)` : '',
          missingCats.length ? `Kategori belum ada: ${missingCats.join(', ')}` : '',
          nullTargets ? `${nullTargets} KPI target NEEDS_CONFIRMATION` : '',
        ]
          .filter(Boolean)
          .join('; ') || 'Semua kategori & target KPI terkonfirmasi cocok dengan jumlah output aktual.',
  );
  if (!outcome && !nonMarketingProdSvc && hasStructuredFacts(f)) criticalIssues.push('KPI belum mengukur awareness/engagement/business.');
  if (unsupportedConfirmedKpis.length) {
    criticalIssues.push(`Target KPI numerik tanpa dukungan brief ditandai Confirmed: ${unsupportedConfirmedKpis.map((x) => `${x.name} (${x.target} ${x.unit})`).join(', ')}.`);
  }
  if (aiKpisMissingRationale.length) {
    criticalIssues.push(`Target KPI rekomendasi AI belum memiliki alasan: ${aiKpisMissingRationale.map((x) => x.name).join(', ')}.`);
  }
  if (kpiDelivMismatch) {
    criticalIssues.push(`KPI deliverable (${delivKpi?.target ?? 'kosong'}) tidak sesuai dengan jumlah output aktual (${expectedDelivOutputs} output).`);
  }
  if (duplicateProposedKpis.length) {
    criticalIssues.push(`KPI Proposed menduplikasi KPI terkonfirmasi user: ${duplicateProposedKpis.map((x) => x.name).join(', ')}`);
  }
  if (confirmedDerivedScheduleKpis.length) {
    criticalIssues.push(`Metrik jadwal (schedule-derived) berstatus Confirmed secara keliru: ${confirmedDerivedScheduleKpis.map((x) => x.name).join(', ')}`);
  }
  if (missingConfirmedKpis.length) {
    criticalIssues.push(`Target KPI terkonfirmasi belum masuk ke proposal: ${missingConfirmedKpis.map((x) => `${x.name} (${x.target} ${x.unit})`).join(', ')}`);
  }
  if (nulledConfirmedKpis.length) {
    criticalIssues.push(`Target KPI terkonfirmasi berubah menjadi null/kosong: ${nulledConfirmedKpis.map((x) => x.name).join(', ')}`);
  }
  if (proposedKpis.length) warnings.push(`${proposedKpis.length} KPI target masih berstatus Proposed (rekomendasi AI, bukan target resmi manajemen)`);
  if (nullTargets) warnings.push(`${nullTargets} KPI target belum ditentukan (NEEDS_CONFIRMATION)`);

  /* 8. Source Authority Integrity + Assumptions + Strategy-to-Execution Consistency */
  const authViolations: string[] = [];
  if (f?.fieldProvenance) {
    for (const [field, entry] of Object.entries(f.fieldProvenance)) {
      if ((entry.authority === 'ai_recommended' || entry.authority === 'ai_assumption') && entry.status === 'confirmed') {
        authViolations.push(`Field "${field}" (${entry.authority}) dinaikkan menjadi Confirmed tanpa persetujuan pengguna`);
      }
    }
  }
  add(
    'authority',
    'Keterlacakan sumber & hierarki otoritas data',
    authViolations.length ? 'fail' : proposedItems.length ? 'warn' : 'pass',
    authViolations.length
      ? authViolations.join(' | ')
      : proposedItems.length
        ? `Hierarki otoritas terjaga; ${proposedItems.length} item berstatus Proposed/Estimated ditandai eksplisit untuk review.`
        : 'Seluruh field mematuhi hierarki otoritas (User Confirmed > DB/KB > Deterministic > AI Recommended/Assumption > Needs Confirmation).',
  );
  authViolations.forEach((v) => criticalIssues.push(v));

  const proposedActs = acts.filter((x) => x.scheduleStatus !== 'confirmed').length;
  const flagged = !proposedActs || (pr.scheduleAssumptions && pr.scheduleAssumptions.length > 0);
  add('assumptions', 'Asumsi ditandai', flagged ? 'pass' : 'warn', flagged ? 'Tanggal/durasi Proposed & biaya Estimated/TBD ditandai.' : 'Ada tanggal Proposed tanpa daftar asumsi.');

  const combinedStrategyText = `${pr.approach}\n${a.includedScope}\n${(pr.deliverables || []).map((d) => `${d.quantity} ${d.name} ${d.channel} ${d.specs || ''}`).join('\n')}`;
  const kpiMeasurementText = a.kpis.map((k) => `${k.name} ${k.method || ''}`).join('\n');
  const hasSocialChannels =
    Boolean(f?.channels?.some((c) => /instagram|tiktok|youtube|whatsapp|facebook|social/i.test(c))) ||
    /\b(instagram|tiktok|youtube|social\s*media|reels)\b/i.test(`${a.includedScope} ${pr.approach}`);
  const isInternalOps =
    /\b(internal\s*(?:ops|operations?|sop|audit|tooling|workflow|system|documentation)|sistem\s+internal|dokumentasi\s+internal)\b/i.test(
      `${f?.projectType || ''} ${a.objective} ${a.includedScope}`,
    ) && !hasSocialChannels;
  const isCampaign =
    !isInternalOps &&
    Boolean(
      (f?.channels && f.channels.length > 0) ||
        /\b(campaign|kampanye|promo|promosi|marketing|branding|launch|ramadan|iftar|dining|sales|penjualan|reservasi|booking|awareness|engagement|konten|content)\b/i.test(
          `${f?.projectType || ''} ${a.objective} ${a.includedScope} ${pr.approach}`,
        ),
    );
  const hasConversionGoal =
    isCampaign &&
    Boolean(
      a.kpis.some(
        (k) =>
          k.target != null &&
          (k.kpiGroup === 'conversion' ||
            k.category === 'business' ||
            /\b(reservasi|reservations?|bookings?|pre[- ]?orders?|leads?|konversi|conversions?)\b/i.test(k.name)),
      ) ||
        /\b(reservasi|reservation|booking|pre[- ]?order|sales|penjualan|omzet|promo|diskon|konversi|conversion|lead|inquiry|customer|tamu|traffic\s*outlet)\b/i.test(
          `${a.objective} ${a.outcome || ''} ${a.includedScope} ${pr.approach}`,
        ),
    );
  const stratCtx = { isCampaign, hasConversionGoal, hasSocialChannels };
  const evaluatedElements = STRATEGY_EXECUTION_ELEMENTS.map((el) => ({
    name: el.name,
    requirement: el.requirement(stratCtx),
    present: el.name === 'Measurement plan' ? el.re.test(`${combinedStrategyText}\n${kpiMeasurementText}`) : el.re.test(combinedStrategyText),
    isConversionCritical: Boolean(el.isConversionCritical),
  }));
  const applicableElements = evaluatedElements.filter((e) => e.requirement !== 'Not Applicable');
  const matchedExecElements = applicableElements.filter((e) => e.present).map((e) => e.name);
  const missingRequired = evaluatedElements.filter((e) => e.requirement === 'Required' && !e.present);
  const missingRecommended = evaluatedElements.filter((e) => e.requirement === 'Recommended' && !e.present);
  const missingConversionCritical = missingRequired.filter((e) => e.isConversionCritical);
  const stratExecFails: string[] = [];
  if (pr.approach.trim().length > 20 && acts.length === 0) {
    stratExecFails.push('Strategic Approach belum diterjemahkan menjadi aktivitas eksekusi (Action Plan kosong)');
  }
  if (
    pr.approach.trim().length > 20 &&
    /\b(video|reels|foto|photo|story|stories|poster|hampers\s+content|konten\s+kampanye)\b/i.test(pr.approach) &&
    !(pr.deliverables && pr.deliverables.length > 0) &&
    !f?.deliverable &&
    acts.every((x) => !x.deliverable || /\btbd\b/i.test(x.deliverable))
  ) {
    stratExecFails.push('Strategi menjanjikan konten/materi tetapi belum memiliki turunan deliverables dengan kuantitas & spesifikasi');
  }
  const stratStatus: PreflightCheck['status'] =
    stratExecFails.length > 0
      ? 'fail'
      : missingConversionCritical.length > 0 || missingRequired.length > 0 || missingRecommended.length > 0
        ? 'warn'
        : 'pass';
  const stratDetailParts = [
    `${matchedExecElements.length}/${applicableElements.length} elemen wajib/rekomendasi strategi terpetakan`,
    missingRequired.length ? `Required belum eksplisit: ${missingRequired.map((x) => x.name).join(', ')}` : '',
    missingRecommended.length ? `Recommended: ${missingRecommended.map((x) => x.name).join(', ')}` : '',
  ].filter(Boolean);
  add(
    'strategy',
    'Kualitas strategi & konsistensi ke eksekusi',
    stratStatus,
    stratExecFails.length ? [...stratExecFails, ...stratDetailParts].join(' | ') : stratDetailParts.join(' · '),
  );
  stratExecFails.forEach((e) => criticalIssues.push(e));
  if (missingConversionCritical.length > 0 && stratExecFails.length === 0) {
    warnings.push(`Elemen konversi wajib belum eksplisit pada strategi kampanye (${missingConversionCritical.map((x) => x.name).join(', ')}) — jangan tandai PASS sebelum dilengkapi.`);
  } else if (missingRequired.length > 0 && stratExecFails.length === 0) {
    warnings.push(`Elemen strategi wajib belum eksplisit: ${missingRequired.map((x) => x.name).join(', ')}.`);
  } else if (missingRecommended.length > 0 && stratExecFails.length === 0) {
    warnings.push(`Strategi dapat diperkuat dengan elemen rekomendasi: ${missingRecommended.map((x) => x.name).join(', ')}.`);
  }

  /* 9. open & reopened clarifications (never re-trigger resolved/answered items; filter stale analytical/confirmed-date items) */
  const knownDates = collectProjectKnownDates({ proposal: pr });
  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();
  const open = (f?.clarifications || []).filter((c) => {
    if (c.status !== 'open' && c.status !== 'reopened') return false;
    if (c.code.startsWith('DATE_UNCLASSIFIED_')) {
      const quoted = c.question.match(/"([^"]+)"/)?.[1] || '';
      const qDates = c.referencedDates?.length ? c.referencedDates : findDates(quoted || c.question, refYear);
      if (qDates.length > 0 && qDates.every((d) => knownDates.has(d) || isDateCoveredByConfirmedFacts(d, f))) {
        return false;
      }
      if (quoted) {
        if (classifyClause(quoted, knownDates, qDates) !== 'project_fact') return false;
      }
    }
    return true;
  });
  const normQ = (s: string) => s.toLowerCase().replace(/["'“”‘’`.,!?;:()\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  const seenClarNorm = new Set<string>();
  const uniqClar: string[] = [];
  for (const q of [...clarifications, ...open.map((c) => c.question)]) {
    const k = normQ(q);
    if (!seenClarNorm.has(k)) {
      seenClarNorm.add(k);
      uniqClar.push(q);
    }
  }
  const seenCritNorm = new Set<string>();
  const uniqCrit: string[] = [];
  for (const issue of [...criticalIssues, ...open.map((c) => c.question)]) {
    const k = normQ(issue);
    if (!seenCritNorm.has(k)) {
      seenCritNorm.add(k);
      uniqCrit.push(issue);
    }
  }
  criticalIssues.length = 0;
  criticalIssues.push(...uniqCrit);
  add('conflicts', 'Tidak ada konflik belum selesai', open.length || critFacts.length || sc.length ? 'fail' : 'pass', open.length || critFacts.length ? `${uniqClar.length || (open.length + critFacts.length)} konflik menunggu klarifikasi pengguna` : 'Tidak ada konflik terbuka.');

  // Phase F2: Respect configured workflow requirements (Not Applicable / Optional empty) without altering legacy behavior
  if (input.workflowConfig) {
    const wf = resolveProjectWorkflowConfig({
      workflowConfig: input.workflowConfig,
      createdAt: referenceDate,
    });
    const checkToComp: Partial<Record<string, { comp: WorkflowComponentKey; isEmpty: boolean; issueRe: RegExp }>> = {
      budget: { comp: 'budget', isEmpty: pr.budget.length === 0, issueRe: /budget|anggaran|ceiling/i },
      kpi: { comp: 'kpi', isEmpty: a.kpis.length === 0, issueRe: /\bkpi\b/i },
      timeline: { comp: 'timeline', isEmpty: !pr.startDate && !pr.endDate && acts.length === 0, issueRe: /jadwal|timeline|tanggal|milestone/i },
      pic: { comp: 'pic', isEmpty: acts.length === 0, issueRe: /\bpic\b/i },
    };

    for (const ck of checks) {
      const mapping = checkToComp[ck.id];
      if (!mapping) continue;
      const req = wf.components[mapping.comp].requirement;
      if (req === 'not_applicable') {
        ck.status = 'pass';
        ck.detail = lang === 'en'
          ? 'Not Applicable (excluded by project workflow configuration).'
          : 'Tidak Berlaku (dikecualikan oleh konfigurasi workflow proyek).';
        for (let i = criticalIssues.length - 1; i >= 0; i--) {
          if (mapping.issueRe.test(criticalIssues[i])) criticalIssues.splice(i, 1);
        }
        for (let i = warnings.length - 1; i >= 0; i--) {
          if (mapping.issueRe.test(warnings[i])) warnings.splice(i, 1);
        }
      } else if (req === 'optional' && mapping.isEmpty && ck.status === 'fail') {
        ck.status = 'pass';
        ck.detail = lang === 'en'
          ? 'Optional (empty — does not block progression).'
          : 'Opsional (kosong — tidak menghambat progres).';
        for (let i = criticalIssues.length - 1; i >= 0; i--) {
          if (mapping.issueRe.test(criticalIssues[i])) criticalIssues.splice(i, 1);
        }
      }
    }
  }

  return {
    ready: !checks.some((c) => c.status === 'fail'),
    generatedAt: new Date().toISOString(),
    checks,
    criticalIssues: Array.from(new Set(criticalIssues)),
    warnings: Array.from(new Set(warnings)),
    proposedItems: Array.from(new Set(proposedItems)),
    clarifications: uniqClar,
    autoCorrections: input.autoCorrections || [],
  };
}
