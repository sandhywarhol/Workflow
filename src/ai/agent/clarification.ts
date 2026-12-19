import {
  AssessmentSectionKey,
  BatchClarification,
  ClarificationPriority,
  ClarificationQuestion,
  FactClarification,
  InfoClass,
  KnowledgeCitation,
  Lang,
  Project,
  ProjectFacts,
  SectionAssessment,
} from '../../types';
import {
  buildClarificationSemanticKey,
  classifyClause,
  collectProjectKnownDates,
  deriveFactConflicts,
  findDates,
  hasStructuredFacts,
  isDateCoveredByConfirmedFacts,
} from './facts';
import {
  migrateClarificationState,
  resolveClarificationRecord,
  syncTrackerFromClarifications,
} from './clarificationState';
import { summarizeBudget } from './budget';
import { scopeConflicts } from './preflight';
import { RetrievedReference } from './context';

export type ProjectProfile = 'campaign' | 'production' | 'branding' | 'content' | 'general';

export function detectProjectProfile(instruction: string, p: Pick<Project, 'name' | 'description' | 'department'>): ProjectProfile {
  const hay = `${instruction} ${p.name} ${p.description} ${p.department}`.toLowerCase();
  if (/launch|peluncuran|campaign|kampanye|promo|menu\s+baru|new\s+menu|grand\s+opening|aktivasi/.test(hay)) return 'campaign';
  if (/video|shoot|syuting|foto|photo|company\s+profile|iklan\s+tv|tvc|dokumenter|produksi/.test(hay)) return 'production';
  if (/brand|rebrand|identity|logo|positioning|visual\s+identity|brand\s+guideline/.test(hay)) return 'branding';
  if (/konten|content|instagram|tiktok|youtube|editorial|social\s+media|reels/.test(hay)) return 'content';
  return 'general';
}

/**
 * COMPREHENSIVE 15-SECTION PROJECT ASSESSMENT + BATCH CLARIFICATION ENGINE
 *
 * Implements PRD Addendum (Sections 3–9):
 * 1. Evaluates all 15 sections upfront (tailored to project type/complexity).
 * 2. Classifies every section as CONFIRMED / AVAILABLE / INFERRED / ASSUMPTION / NEEDS_CONFIRMATION / CONFLICT.
 * 3. Collects ALL identifiable NEEDS_CONFIRMATION & CONFLICT items in ONE deduplicated, topic-grouped,
 *    priority-ranked batch (Critical / Important / Optional) — NEVER asks sequentially one-by-one.
 * 4. Runs Clarification Completion Check before asking again:
 *    - Never repeats already-asked or already-answered questions.
 *    - Suppresses questions already available in facts, database, or Knowledge Library.
 *    - Never blocks draft creation for optional/important items.
 *    - Triggers a 2nd batch ONLY when user answers create a new CONFLICT or a genuinely new critical need.
 */
export interface BatchAssessmentInput {
  project: Project;
  facts: ProjectFacts;
  instruction: string;
  knowledgeRefs: KnowledgeCitation[];
  historicalRefs: RetrievedReference[];
  savedPicCount: number;
  referenceDate: string;
  lang: Lang;
  isFirstBatch: boolean;
}

export interface BatchAssessmentOutput {
  batch: BatchClarification;
  updatedTracker: NonNullable<ProjectFacts['clarificationTracker']>;
  updatedClarifications: FactClarification[];
  nextBatchCount: number;
  /** Flattened strings for backward compatibility with existing AgentMessage.missingInfo consumers */
  flatMissingInfo: string[];
}

export function runComprehensiveAssessmentAndBatch(input: BatchAssessmentInput): BatchAssessmentOutput {
  const { project: p, facts: f, instruction, knowledgeRefs, historicalRefs, savedPicCount, referenceDate, lang, isFirstBatch } = input;
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const now = new Date().toISOString();
  const profile = detectProjectProfile(instruction, p);
  const a = p.assessment;
  const pr = p.proposal;
  const k = f.keyDates;

  const hasKb = knowledgeRefs.length > 0;
  const hasHist = historicalRefs.length > 0;
  const factConflicts = deriveFactConflicts(f, referenceDate);
  const critDateConflicts = factConflicts.filter((c) => c.severity === 'critical');
  const scConflicts = scopeConflicts(a.includedScope, a.excludedScope, f);
  const budgetSum = summarizeBudget(pr, { approved: p.approvedBudget });

  const hasProductionNeed = profile === 'campaign' || profile === 'production' || profile === 'content';
  const hasDistributionNeed = profile === 'campaign' || profile === 'content' || profile === 'production';
  const hasMarketingNeed = profile === 'campaign' || profile === 'branding' || profile === 'content';

  const sections: SectionAssessment[] = [];
  const candidates: ClarificationQuestion[] = [];
  const answeredCodes = new Set<string>();

  const addSec = (
    key: AssessmentSectionKey,
    label: string,
    applicable: boolean,
    classification: InfoClass,
    summary: string,
    source?: string,
  ) => {
    sections.push({ key, label, applicable, classification, summary, source });
  };

  const addQ = (
    code: string,
    topic: string,
    priority: ClarificationPriority,
    fieldKey: AssessmentSectionKey,
    question: string,
    extra?: { id?: string; status?: ClarificationQuestion['status']; semanticKey?: string; referencedDates?: string[] },
  ) => {
    candidates.push({
      id: extra?.id || `q-${code.toLowerCase()}`,
      code,
      topic,
      priority,
      question,
      fieldKey,
      status: extra?.status || 'open',
      semanticKey: extra?.semanticKey || buildClarificationSemanticKey(code, question, extra?.referencedDates),
      referencedDates: extra?.referencedDates,
    });
  };

  /* ---- 1. Project Background ---- */
  if (f.businessContext || a.background.trim().length > 20) {
    addSec('background', tr('Project Background', 'Latar Belakang Proyek'), true, f.businessContext ? 'CONFIRMED' : 'INFERRED', a.background.slice(0, 100) || f.businessContext || '', f.businessContext ? 'User' : 'Draft');
    answeredCodes.add('BACKGROUND_CONTEXT');
  } else {
    addSec('background', tr('Project Background', 'Latar Belakang Proyek'), true, 'ASSUMPTION', tr('Drafted from initial brief as temporary assumption.', 'Disusun dari brief awal sebagai asumsi sementara.'));
  }

  /* ---- 2. Business Context ---- */
  if (f.businessContext) {
    addSec('business_context', tr('Business Context', 'Konteks Bisnis'), true, 'CONFIRMED', f.businessContext, 'User');
    answeredCodes.add('BUSINESS_CONTEXT');
  } else if (hasHist) {
    addSec('business_context', tr('Business Context', 'Konteks Bisnis'), true, 'AVAILABLE', tr(`Historical context available from ${historicalRefs.length} prior project(s).`, `Konteks tersedia dari ${historicalRefs.length} proyek terdahulu.`), historicalRefs[0].projectName);
    answeredCodes.add('BUSINESS_CONTEXT');
  } else {
    addSec('business_context', tr('Business Context', 'Konteks Bisnis'), true, 'NEEDS_CONFIRMATION', tr('Product details, pricing tier, or key USP not yet confirmed.', 'Detail produk/menu, positioning harga, atau USP utama belum dikonfirmasi.'));
    addQ(
      'BUSINESS_CONTEXT',
      tr('Product & Business Context', 'Konteks Produk & Bisnis'),
      'important',
      'business_context',
      tr(
        'What are the specific products/menus, key selling points (USP), and price tier being promoted?',
        'Apa detail produk/menu baru, keunggulan utama (USP), dan kisaran harga yang dipromosikan?',
      ),
    );
  }

  /* ---- 3. Project Objective ---- */
  if (a.objective.trim().length > 12) {
    addSec('objective', tr('Project Objective', 'Tujuan Proyek'), true, 'INFERRED', a.objective.slice(0, 100));
    answeredCodes.add('OBJECTIVE');
  } else {
    addSec('objective', tr('Project Objective', 'Tujuan Proyek'), true, 'NEEDS_CONFIRMATION', tr('Primary business objective not specified.', 'Tujuan utama proyek belum dijelaskan.'));
    addQ('OBJECTIVE', tr('Objective', 'Tujuan'), 'critical', 'objective', tr('What is the primary goal of this project (awareness, foot traffic, direct sales)?', 'Apa tujuan utama proyek ini (brand awareness, kunjungan outlet, atau penjualan langsung)?'));
  }

  /* ---- 4. Target Audience ---- */
  const audienceConfirmed = Boolean(f.targetAudience) || (Boolean(a.audience.trim()) && !/proposed|needs_confirmation|tbd/i.test(a.audience));
  if (audienceConfirmed) {
    addSec('audience', tr('Target Audience', 'Target Audiens'), true, 'CONFIRMED', f.targetAudience || a.audience.slice(0, 100), 'User');
    answeredCodes.add('TARGET_AUDIENCE');
  } else {
    addSec('audience', tr('Target Audience', 'Target Audiens'), true, 'NEEDS_CONFIRMATION', tr('Proposed initial audience drafted; needs user confirmation.', 'Target audiens awal masih bersifat Proposed; perlu konfirmasi pengguna.'));
    addQ(
      'TARGET_AUDIENCE',
      tr('Audience & Distribution', 'Audiens & Distribusi'),
      'important',
      'audience',
      tr(
        'Who is the primary target audience (age range, lifestyle, location/radius, dining habits)?',
        'Siapa target audiens utamanya (usia, gaya hidup, lokasi/area, dan kebiasaan konsumsi)?',
      ),
    );
  }

  /* ---- 5. Creative Strategy & 6. Marketing Strategy ---- */
  const kbSource = hasKb ? knowledgeRefs.map((r) => r.docTitle).slice(0, 2).join(', ') : undefined;
  addSec(
    'creative_strategy',
    tr('Creative Strategy', 'Strategi Kreatif'),
    true,
    hasKb ? 'AVAILABLE' : 'INFERRED',
    hasKb ? tr('Framework retrieved from Workflow Knowledge Library.', 'Kerangka diambil dari Workflow Knowledge Library.') : tr('Initial creative direction drafted.', 'Arahan kreatif awal disusun.'),
    kbSource,
  );
  addSec(
    'marketing_strategy',
    tr('Marketing Strategy', 'Strategi Marketing'),
    hasMarketingNeed,
    hasKb ? 'AVAILABLE' : 'INFERRED',
    hasKb ? tr('Campaign & funnel framework available in Knowledge Library.', 'Kerangka kampanye & funnel tersedia di Knowledge Library.') : tr('Initial marketing approach drafted.', 'Pendekatan marketing awal disusun.'),
    kbSource,
  );

  /* ---- 7. Scope & Deliverables ---- */
  if (scConflicts.length > 0) {
    addSec('scope_deliverables', tr('Scope & Deliverables', 'Scope & Deliverable'), true, 'CONFLICT', scConflicts.map((c) => c.channel).join(', '));
    scConflicts.forEach((sc) => {
      addQ(
        `CONFLICT_SCOPE_${sc.channel.toUpperCase()}`,
        tr('Scope & Deliverables', 'Scope & Deliverable'),
        'critical',
        'scope_deliverables',
        tr(
          `Excluded Scope conflicts with distribution channel "${sc.channel}". Should "${sc.channel}" be included in project scope?`,
          `Excluded Scope bertentangan dengan channel "${sc.channel}". Apakah "${sc.channel}" termasuk scope proyek?`,
        ),
      );
    });
  } else if (f.deliverables?.length || f.deliverable || f.deliverableNotes) {
    const delivSummary =
      f.deliverables?.length
        ? f.deliverables.map((d) => `${d.quantity} ${d.name}`).join('; ')
        : f.deliverableNotes || `${f.deliverable?.count} video × ${f.deliverable?.durationMinutes}m`;
    addSec('scope_deliverables', tr('Scope & Deliverables', 'Scope & Deliverable'), true, 'CONFIRMED', delivSummary, 'User');
    answeredCodes.add('DELIVERABLES');
  } else {
    addSec('scope_deliverables', tr('Scope & Deliverables', 'Scope & Deliverable'), true, 'NEEDS_CONFIRMATION', tr('Exact deliverables/assets count not yet confirmed.', 'Daftar dan jumlah deliverable/aset belum dikonfirmasi.'));
    addQ(
      'DELIVERABLES',
      tr('Scope & Deliverables', 'Scope & Deliverable'),
      'critical',
      'scope_deliverables',
      tr(
        'What exact deliverables are required (e.g., number of Reels/TikTok videos, photo menu assets, POS/in-store collateral, KOL/influencer posts)?',
        'Apa saja deliverable pasti yang dibutuhkan (mis. jumlah video Reels/TikTok, foto menu, materi in-store/POS, atau kolaborasi KOL)?',
      ),
    );
  }

  /* ---- 8. Action Plan ---- */
  addSec(
    'action_plan',
    tr('Action Plan', 'Rencana Aktivitas'),
    true,
    pr.activities.length > 0 ? 'ASSUMPTION' : 'NEEDS_CONFIRMATION',
    pr.activities.length > 0 ? `${pr.activities.length} ${tr('planned activities drafted', 'aktivitas awal disusun')}` : tr('Activities not yet drafted.', 'Aktivitas belum disusun.'),
  );

  /* ---- 9. Production Requirements ---- */
  if (!hasProductionNeed) {
    addSec('production_requirements', tr('Production Requirements', 'Kebutuhan Produksi'), false, 'INFERRED', tr('Not required for this project type.', 'Tidak wajib untuk jenis proyek ini.'));
  } else if (f.equipment.length > 0 || f.talents.length > 0 || f.crewCount !== undefined) {
    addSec('production_requirements', tr('Production Requirements', 'Kebutuhan Produksi'), true, 'CONFIRMED', [...f.equipment, f.crewCount ? `Crew ${f.crewCount}` : ''].filter(Boolean).join(', ') || 'Confirmed', 'User');
    answeredCodes.add('PRODUCTION_SPECS');
  } else {
    addSec('production_requirements', tr('Production Requirements', 'Kebutuhan Produksi'), true, 'ASSUMPTION', tr('Production setup (location, talent/food stylist, equipment) not yet specified.', 'Kebutuhan produksi (lokasi, food stylist/talent, peralatan) belum ditentukan.'));
    addQ(
      'PRODUCTION_SPECS',
      tr('Production Requirements', 'Kebutuhan Produksi'),
      'optional',
      'production_requirements',
      tr(
        'Are there specific production requirements (in-house vs external photo/video team, shooting location, talent/KOL, or special props)?',
        'Apakah ada kebutuhan produksi khusus (tim foto/video internal atau vendor, lokasi shooting, talent/KOL, atau properti khusus)?',
      ),
    );
  }

  /* ---- 10. Timeline ---- */
  if (critDateConflicts.length > 0) {
    addSec('timeline', tr('Timeline', 'Timeline'), true, 'CONFLICT', critDateConflicts.map((c) => c.message).join(' | '));
    critDateConflicts.forEach((c) => {
      if (c.question) {
        addQ(`CONFLICT_${c.code}`, tr('Timeline & Schedule', 'Timeline & Jadwal'), 'critical', 'timeline', c.question);
      }
    });
  } else if (k.projectStart || k.publish || k.shootStart) {
    addSec('timeline', tr('Timeline', 'Timeline'), true, 'CONFIRMED', `${pr.startDate} → ${pr.endDate} (${pr.scheduleStatus || 'proposed'})`, 'User');
    answeredCodes.add('TIMELINE_DATES');
  } else {
    addSec('timeline', tr('Timeline', 'Timeline'), true, 'ASSUMPTION', tr(`Proposed schedule generated (${pr.startDate} → ${pr.endDate}); start/launch date needs confirmation.`, `Jadwal usulan dibuat (${pr.startDate} → ${pr.endDate}); tanggal mulai/launch perlu dikonfirmasi.`));
    addQ(
      'TIMELINE_DATES',
      tr('Timeline & Schedule', 'Timeline & Jadwal'),
      'critical',
      'timeline',
      tr(
        `When is the confirmed start date and target launch/publish date? (Temporary proposed schedule: ${pr.startDate || 'TBD'} → ${pr.endDate || 'TBD'})`,
        `Kapan tanggal pasti mulai proyek dan target launch/publish? (Jadwal usulan sementara: ${pr.startDate || 'TBD'} → ${pr.endDate || 'TBD'})`,
      ),
    );
  }

  /* ---- 11. Budget ---- */
  if (f.budgetCeiling !== undefined || (budgetSum.known > 0 && !budgetSum.partial)) {
    addSec('budget', tr('Budget', 'Anggaran'), true, 'CONFIRMED', f.budgetCeiling ? `Ceiling Rp${f.budgetCeiling.toLocaleString('id-ID')}` : `Known Rp${budgetSum.known.toLocaleString('id-ID')}`, 'User');
    answeredCodes.add('BUDGET_CEILING');
  } else {
    addSec('budget', tr('Budget', 'Anggaran'), true, 'NEEDS_CONFIRMATION', tr('Budget ceiling or cost breakdown not yet confirmed.', 'Plafon anggaran atau rincian biaya belum dikonfirmasi.'));
    addQ(
      'BUDGET_CEILING',
      tr('Budget & Cost', 'Anggaran & Biaya'),
      'critical',
      'budget',
      tr(
        'What is the maximum budget ceiling (including media/ads spend, production, and KOL/promo allocation if any)?',
        'Berapa batas anggaran maksimal (budget ceiling) proyek ini, termasuk alokasi produksi, iklan/ads, atau promo jika ada?',
      ),
    );
  }

  /* ---- 12. Team & PIC ---- */
  const hasAssignedPic = Boolean(f.projectLead) || f.assignments.length > 0 || pr.activities.some((act) => act.pic && !/^tbd$/i.test(act.pic.trim()) && !/stakeholder|owner/i.test(act.pic));
  if (hasAssignedPic) {
    addSec('team_pic', tr('Team & PIC', 'Tim & PIC'), true, 'CONFIRMED', f.projectLead || f.assignments.map((x) => x.name).join(', ') || 'Assigned', 'User');
    answeredCodes.add('TEAM_PIC');
  } else if (savedPicCount > 0) {
    addSec('team_pic', tr('Team & PIC', 'Tim & PIC'), true, 'AVAILABLE', tr(`${savedPicCount} PIC profile(s) available in PIC Library; confirm who leads this project.`, `${savedPicCount} profil PIC tersedia di Library; konfirmasi siapa PIC proyek ini.`), 'PIC Library');
    addQ(
      'TEAM_PIC',
      tr('Team & PIC', 'Tim & PIC'),
      'important',
      'team_pic',
      tr('Who is the Project Lead / main PIC and approval reviewer for this campaign?', 'Siapa Project Lead / PIC utama dan reviewer approval untuk proyek ini?'),
    );
  } else {
    addSec('team_pic', tr('Team & PIC', 'Tim & PIC'), true, 'NEEDS_CONFIRMATION', tr('Project Lead and activity PICs are still TBD.', 'Project Lead dan PIC aktivitas masih TBD.'));
    addQ(
      'TEAM_PIC',
      tr('Team & PIC', 'Tim & PIC'),
      'important',
      'team_pic',
      tr('Who is the Project Lead / PIC responsible for execution and who approves the final deliverables?', 'Siapa Project Lead / PIC penanggung jawab eksekusi dan siapa pemberi approval final?'),
    );
  }

  /* ---- 13. Distribution Plan ---- */
  if (!hasDistributionNeed) {
    addSec('distribution_plan', tr('Distribution Plan', 'Rencana Distribusi'), false, 'INFERRED', tr('Not required for this project type.', 'Tidak wajib untuk jenis proyek ini.'));
  } else if (f.channels.length > 0) {
    addSec('distribution_plan', tr('Distribution Plan', 'Rencana Distribusi'), true, 'CONFIRMED', f.channels.join(', '), 'User');
    answeredCodes.add('DISTRIBUTION_CHANNELS');
  } else {
    addSec('distribution_plan', tr('Distribution Plan', 'Rencana Distribusi'), true, 'NEEDS_CONFIRMATION', tr('Distribution channels not yet confirmed.', 'Channel distribusi belum dikonfirmasi.'));
    addQ(
      'DISTRIBUTION_CHANNELS',
      tr('Audience & Distribution', 'Audiens & Distribusi'),
      'important',
      'distribution_plan',
      tr(
        'Which distribution channels will be used (e.g., Instagram, TikTok, YouTube, WhatsApp/CRM, Google Maps, in-store/offline, paid ads)?',
        'Channel distribusi apa saja yang akan digunakan (mis. Instagram, TikTok, YouTube, WhatsApp/CRM, outlet/offline, atau paid ads)?',
      ),
    );
  }

  /* ---- 14. KPI & Expected Results ---- */
  const hasNumericOutcomeKpi =
    Boolean(f.kpiTargetsNote) ||
    a.kpis.some((kp) => kp.target != null && ['awareness', 'engagement', 'business'].includes(kp.category || ''));
  if (hasNumericOutcomeKpi) {
    addSec('kpi_results', tr('KPI & Expected Results', 'KPI & Target Hasil'), true, 'CONFIRMED', f.kpiTargetsNote || 'Numeric KPI targets set', 'User');
    answeredCodes.add('KPI_TARGETS');
  } else {
    addSec('kpi_results', tr('KPI & Expected Results', 'KPI & Target Hasil'), true, 'NEEDS_CONFIRMATION', tr('KPI structure drafted; quantitative targets need confirmation.', 'Struktur KPI disusun; angka target kuantitatif perlu dikonfirmasi.'));
    addQ(
      'KPI_TARGETS',
      tr('KPI & Success Targets', 'KPI & Target Keberhasilan'),
      'important',
      'kpi_results',
      tr(
        'Do you have specific numerical KPI targets (e.g., views/reach, engagement rate, menu portions sold, or revenue target)?',
        'Apakah ada angka target KPI spesifik (mis. target views/reach, engagement, jumlah porsi terjual, atau omzet)?',
      ),
    );
  }

  /* ---- 15. Risks & Dependencies ---- */
  addSec(
    'risks_dependencies',
    tr('Risks & Dependencies', 'Risiko & Ketergantungan'),
    true,
    'ASSUMPTION',
    tr('Standard approval buffer & dependency chain applied as initial assumption.', 'Buffer approval & rantai dependency standar diterapkan sebagai asumsi awal.'),
  );
  addQ(
    'RISKS_BRAND_GUIDELINES',
    tr('References & Constraints', 'Referensi & Batasan'),
    'optional',
    'risks_dependencies',
    tr(
      'Are there any brand guidelines, visual references, promo restrictions, or external dependencies we should follow?',
      'Apakah ada brand guideline, referensi visual, batasan promo, atau ketergantungan pihak luar yang wajib diikuti?',
    ),
  );

  // Sync & evaluate persistent unified clarifications (open / reopened vs answered / resolved):
  // Non-destructively migrates legacy records so there is ONE authoritative clarification state.
  const knownDates = collectProjectKnownDates(p);
  const refYear = Number(referenceDate.slice(0, 4)) || new Date().getFullYear();
  const workingFacts: ProjectFacts = JSON.parse(JSON.stringify(f));
  migrateClarificationState(workingFacts, referenceDate);
  const workingClarifications: FactClarification[] = workingFacts.clarifications;
  const resolvedCodes = new Set<string>();
  const resolvedSemanticKeys = new Set<string>();

  for (const fc of workingClarifications) {
    const quoted = fc.question.match(/"([^"]+)"/)?.[1] || '';
    const qDates = fc.referencedDates?.length ? fc.referencedDates : findDates(quoted || fc.question, refYear);
    if (qDates.length && !fc.referencedDates) fc.referencedDates = qDates;
    if (!fc.semanticKey) fc.semanticKey = buildClarificationSemanticKey(fc.code, fc.question, qDates);

    if (fc.status === 'resolved' || fc.status === 'answered') {
      resolvedCodes.add(fc.code);
      if (fc.semanticKey) resolvedSemanticKeys.add(fc.semanticKey);
      continue;
    }

    // Active ('open' | 'reopened') clarification check
    if (fc.code.startsWith('DATE_UNCLASSIFIED_')) {
      const kind = quoted ? classifyClause(quoted, knownDates, qDates) : 'project_fact';
      const coveredByConfirmed = qDates.length > 0 && qDates.every((d) => isDateCoveredByConfirmedFacts(d, f) || knownDates.has(d));
      if (kind !== 'project_fact' || coveredByConfirmed) {
        resolveClarificationRecord(workingFacts, fc, {
          rawAnswer: fc.resolvedByAnswer || `Dates confirmed: ${qDates.join(', ')}`,
          extractedSummary: coveredByConfirmed ? `Covered by confirmed dates (${qDates.join(', ')})` : 'Analytical clause (non-fact)',
          mappedFields: ['keyDates'],
          now,
        });
        resolvedCodes.add(fc.code);
        if (fc.semanticKey) resolvedSemanticKeys.add(fc.semanticKey);
        continue;
      }
    }

    addQ(fc.code, tr('Data Conflict', 'Konflik Data'), 'critical', 'timeline', fc.question, {
      id: fc.id,
      status: fc.status,
      semanticKey: fc.semanticKey,
      referencedDates: fc.referencedDates,
    });
  }

  /* ---- Clarification Completion Check (PRD Section 8 & 9): Never repeat asked/answered/resolved questions! ---- */
  syncTrackerFromClarifications(workingFacts);
  const tracker: NonNullable<ProjectFacts['clarificationTracker']> = { ...(workingFacts.clarificationTracker || {}) };

  // Mark newly answered section codes in tracker (and resolve any matching unified section record)
  for (const code of answeredCodes) {
    const matchingRec = workingClarifications.find((c) => c.code === code && (c.status === 'open' || c.status === 'reopened'));
    if (matchingRec) {
      resolveClarificationRecord(workingFacts, matchingRec, {
        rawAnswer: `${code} confirmed`,
        extractedSummary: `${code} confirmed in project facts`,
        mappedFields: [code],
        now,
      });
    }
    if (tracker[code]) {
      tracker[code] = { ...tracker[code], status: 'answered', answeredAt: now };
    } else {
      tracker[code] = { code, status: 'answered', askedAt: now, answeredAt: now };
    }
  }

  // Deduplicate candidates across validators by code, normalized question text, semanticKey, and (field + issue + source)
  const uniqueCandidates = deduplicateClarifications(candidates);

  let suppressedCount = 0;
  const toAsk: ClarificationQuestion[] = [];

  for (const q of uniqueCandidates) {
    const isConflict = q.code.startsWith('CONFLICT_') || q.code.startsWith('DATE_');
    const isReopened = q.status === 'reopened';
    const prev = tracker[q.code];
    const qSemKey = q.semanticKey || buildClarificationSemanticKey(q.code, q.question, q.referencedDates);

    // Rule 0: Already resolved in persistent clarification store -> NEVER ask again unless genuinely reopened by contradiction!
    if (
      !isReopened &&
      (resolvedCodes.has(q.code) ||
        (qSemKey && resolvedSemanticKeys.has(qSemKey)) ||
        prev?.status === 'resolved')
    ) {
      suppressedCount++;
      continue;
    }

    // Necessity Validation Gate (5 checks: DB presence, date context, analytical vs fact, inferability, blocking)
    if (!isReopened && !isClarificationNecessary(q, { project: p, facts: f, knownDates, refYear, answeredCodes })) {
      suppressedCount++;
      continue;
    }

    // Rule 1: Already answered -> never ask again!
    if (prev?.status === 'answered' && !isConflict) {
      suppressedCount++;
      continue;
    }

    // Rule 2: Already asked in an earlier batch -> do NOT repeat! Defer non-conflict items to assumptions/pending.
    if (!isFirstBatch && prev && (prev.status === 'asked' || prev.status === 'deferred')) {
      if (!isConflict) {
        tracker[q.code] = { ...prev, status: 'deferred' };
        suppressedCount++;
        continue;
      }
      // Even for conflicts: only re-surface if still genuinely open/reopened
    }

    // Rule 3: After batch #1, NEVER ask 'optional' questions (only truly new conflicts or newly discovered critical items!)
    if (!isFirstBatch && q.priority === 'optional') {
      suppressedCount++;
      continue;
    }

    // Rule 4: After batch #1, suppress 'important' items that were not newly caused by a conflict
    if (!isFirstBatch && !isConflict && prev) {
      suppressedCount++;
      continue;
    }

    toAsk.push({ ...q, status: isReopened ? 'reopened' : 'asked' });
    tracker[q.code] = {
      id: q.id,
      code: q.code,
      semanticKey: qSemKey,
      status: isReopened ? 'reopened' : 'asked',
      askedAt: prev?.askedAt || now,
      answeredAt: prev?.answeredAt,
      resolvedAt: prev?.resolvedAt,
      reopenedAt: isReopened ? now : prev?.reopenedAt,
      lastAnswer: prev?.lastAnswer,
    };
  }

  // Group & order by priority then topic
  const sortByTopic = (list: ClarificationQuestion[]) =>
    [...list].sort((x, y) => x.topic.localeCompare(y.topic));

  const critical = sortByTopic(toAsk.filter((q) => q.priority === 'critical'));
  const important = sortByTopic(toAsk.filter((q) => q.priority === 'important'));
  const optional = sortByTopic(toAsk.filter((q) => q.priority === 'optional'));

  const prevBatches = f.clarificationBatchesAsked || 0;
  const nextBatchCount = toAsk.length > 0 ? prevBatches + 1 : prevBatches;

  const batch: BatchClarification = {
    batchNumber: nextBatchCount,
    generatedAt: now,
    sections,
    critical,
    important,
    optional,
    suppressedCount,
    readyForDrafting: true, // Optional/important questions NEVER block draft creation
  };

  const flatMissingInfo = [...critical, ...important, ...optional].map((q) => `[${q.topic}] ${q.question}`);

  return {
    batch,
    updatedTracker: tracker,
    updatedClarifications: workingClarifications,
    nextBatchCount,
    flatMissingInfo,
  };
}

export function normalizeClarificationText(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/["'“”‘’`.,!?;:()\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PRIORITY_RANK: Record<ClarificationPriority, number> = {
  critical: 3,
  important: 2,
  optional: 1,
};

/**
 * Deduplicates & merges clarification questions across multiple validators by:
 * 1. Exact question code
 * 2. Normalized question text (catches identical wording with different generated codes)
 * 3. Underlying (fieldKey + issueFamily + sourceReference) signature
 * When merging duplicates, keeps the higher-priority item.
 */
export function deduplicateClarifications(items: ClarificationQuestion[]): ClarificationQuestion[] {
  const result: ClarificationQuestion[] = [];
  const byCode = new Map<string, number>();
  const byNormText = new Map<string, number>();
  const bySemanticSig = new Map<string, number>();
  const bySemanticKey = new Map<string, number>();

  for (const q of items) {
    const normText = normalizeClarificationText(q.question);
    const quotedSource = q.question.match(/"([^"]+)"/)?.[1] || '';
    const issueFamily = q.code.replace(/^DATE_UNCLASSIFIED_\d+_/, 'DATE_UNCLASSIFIED_').replace(/^CONFLICT_/, '');
    const semanticSig = quotedSource
      ? `${q.fieldKey}|${issueFamily.split('_')[0]}|${normalizeClarificationText(quotedSource)}`
      : `${q.fieldKey}|${issueFamily}`;
    const semKey = q.semanticKey || buildClarificationSemanticKey(q.code, q.question, q.referencedDates);

    const existingIdx =
      byCode.get(q.code) ??
      byNormText.get(normText) ??
      (semKey ? bySemanticKey.get(semKey) : undefined) ??
      bySemanticSig.get(semanticSig);

    if (existingIdx !== undefined) {
      const existing = result[existingIdx];
      if (PRIORITY_RANK[q.priority] > PRIORITY_RANK[existing.priority]) {
        result[existingIdx] = q;
      }
      continue;
    }

    const idx = result.length;
    result.push(q);
    byCode.set(q.code, idx);
    byNormText.set(normText, idx);
    bySemanticSig.set(semanticSig, idx);
    if (semKey) bySemanticKey.set(semKey, idx);
  }
  return result;
}

/**
 * Clarification Necessity Validation Gate:
 * Verifies 5 checks before allowing a question into a clarification batch:
 * 1. Is the information already available in the project database?
 * 2. Does a referenced date already have clear context in the project timeline?
 * 3. Did the source clause come from an analytical instruction rather than a project fact?
 * 4. Can the information already be inferred from confirmed project data?
 * 5. Does it genuinely require confirmation instead of proceeding with a labeled assumption?
 */
export function isClarificationNecessary(
  q: ClarificationQuestion,
  ctx: {
    project: Project;
    facts: ProjectFacts;
    knownDates: Set<string>;
    refYear: number;
    answeredCodes: Set<string>;
  },
): boolean {
  const { project: p, facts: f, knownDates, refYear, answeredCodes } = ctx;

  // Check 1 & 4: Already confirmed / available in database or inferred from confirmed fields
  if (answeredCodes.has(q.code)) return false;
  if (q.code === 'TIMELINE_DATES' && p.proposal.startDate && p.proposal.endDate && p.proposal.activities.length > 0 && p.proposal.scheduleStatus === 'confirmed') {
    return false;
  }
  if (q.code === 'BUDGET_CEILING' && (f.budgetCeiling !== undefined || p.approvedBudget !== undefined)) {
    return false;
  }
  if (q.code === 'OBJECTIVE' && p.assessment.objective.trim().length > 12) {
    return false;
  }

  // Check 2 & 3: Unclassified date questions must NOT fire on analytical clauses or already-known/confirmed project dates
  if (q.code.startsWith('DATE_UNCLASSIFIED_')) {
    const quoted = q.question.match(/"([^"]+)"/)?.[1] || '';
    const qDates = q.referencedDates?.length ? q.referencedDates : findDates(quoted || q.question, refYear);
    if (qDates.length > 0 && qDates.every((d) => isDateCoveredByConfirmedFacts(d, f) || knownDates.has(d))) {
      return false;
    }
    if (quoted) {
      const kind = classifyClause(quoted, knownDates, qDates);
      if (kind !== 'project_fact') return false;
    }
  }

  return true;
}

export function formatBatchClarificationSummary(batch: BatchClarification, lang: Lang): string {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const totalQ = batch.critical.length + batch.important.length + batch.optional.length;
  const counts = batch.sections.filter((s) => s.applicable).reduce(
    (acc, s) => {
      acc[s.classification] = (acc[s.classification] || 0) + 1;
      return acc;
    },
    {} as Record<InfoClass, number>,
  );

  const assessLine = tr(
    `🧭 **Comprehensive Assessment (${batch.sections.filter((s) => s.applicable).length}/15 applicable sections)**: ${counts.CONFIRMED || 0} Confirmed · ${counts.AVAILABLE || 0} Available (DB/KB) · ${(counts.INFERRED || 0) + (counts.ASSUMPTION || 0)} Drafted/Assumed · ${counts.NEEDS_CONFIRMATION || 0} Needs Confirmation${counts.CONFLICT ? ` · ${counts.CONFLICT} Conflict` : ''}.`,
    `🧭 **Assessment Menyeluruh (${batch.sections.filter((s) => s.applicable).length}/15 section relevan)**: ${counts.CONFIRMED || 0} Confirmed · ${counts.AVAILABLE || 0} Tersedia (DB/KB) · ${(counts.INFERRED || 0) + (counts.ASSUMPTION || 0)} Disusun/Asumsi · ${counts.NEEDS_CONFIRMATION || 0} Perlu Konfirmasi${counts.CONFLICT ? ` · ${counts.CONFLICT} Konflik` : ''}.`,
  );

  if (totalQ === 0) {
    return `${assessLine}\n${tr('✅ No further clarification questions needed — all critical inputs are captured and any remaining details are tracked as assumptions.', '✅ Tidak ada pertanyaan klarifikasi tambahan — seluruh informasi penting sudah tercatat dan detail sisanya ditandai sebagai asumsi sementara.')}`;
  }

  return `${assessLine}\n${tr(
    `📋 **Batch Clarification #${batch.batchNumber}** (${batch.critical.length} Critical, ${batch.important.length} Important, ${batch.optional.length} Optional) — you can answer everything in a single reply below; your initial draft is already saved so you can review or edit anytime.`,
    `📋 **Klarifikasi Sekaligus (Batch #${batch.batchNumber})** (${batch.critical.length} Kritis, ${batch.important.length} Penting, ${batch.optional.length} Opsional) — silakan jawab sekaligus dalam satu balasan; draft awal sudah tersimpan mandiri sehingga tidak terhambat.`,
  )}`;
}
