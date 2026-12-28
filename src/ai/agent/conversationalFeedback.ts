/**
 * Workflow Agent — Conversational UX & Understanding Feedback Engine
 *
 * Pure deterministic, zero-extra-API-call lifecycle & interpretation formatter.
 * - Extracts ONLY explicit user signals actually present in the message (never invents values).
 * - Preserves clear distinction between explicit user facts, Agent interpretations, and assumptions.
 * - Formats currency, timeline deltas, and KPI classifications into clean human-readable language.
 * - Detects ambiguity (e.g. "sekitar 15 juta") and surfaces concise clarification prompts.
 * - Builds verified completion summaries ONLY after Workflow Core confirms persistence.
 */
import type {
  AgentMessage,
  AgentUnderstandingItem,
  AgentUxFeedback,
  AgentUxPhase,
  Lang,
} from '../../types';

export interface ParsedUserFeedback {
  phase: Extract<AgentUxPhase, 'understood' | 'needs_clarification'>;
  hasMaterialUnderstanding: boolean;
  isCorrection: boolean;
  isAmbiguous: boolean;
  understandingHeading: string;
  understandingItems: AgentUnderstandingItem[];
  implication?: string;
  actionPreview: string[];
  clarificationQuestion?: string;
}

/** Formats IDR currency in natural Indonesian / English presentation without raw numbers. */
export function formatIdrHuman(amount: number, lang: Lang = 'id', compact = false): string {
  const n = Math.round(Number(amount) || 0);
  if (compact && n >= 1_000_000 && n % 100_000 === 0) {
    const millions = n / 1_000_000;
    const formatted = Number.isInteger(millions)
      ? String(millions)
      : lang === 'id'
        ? millions.toFixed(1).replace('.', ',')
        : millions.toFixed(1);
    return lang === 'id' ? `Rp${formatted} juta` : `Rp${formatted}M`;
  }
  const sep = lang === 'id' ? '.' : ',';
  const digits = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  return `${n < 0 ? '-' : ''}Rp${digits}`;
}

/** Humanizes timeline delta (e.g. +7 days) instead of exposing raw "timelineDelta: +7 days". */
export function formatTimelineDeltaHuman(deltaDays: number, lang: Lang = 'id'): string {
  const abs = Math.abs(Math.round(deltaDays));
  if (abs === 0) {
    return lang === 'id' ? 'Jadwal tetap sesuai rencana sebelumnya.' : 'Schedule remains unchanged.';
  }
  if (deltaDays > 0) {
    return lang === 'id'
      ? `Deadline bergeser ${abs} hari lebih lambat dari jadwal sebelumnya.`
      : `Deadline shifted ${abs} days later than the previous schedule.`;
  }
  return lang === 'id'
    ? `Deadline dipercepat ${abs} hari dari jadwal sebelumnya.`
    : `Deadline moved ${abs} days earlier than the previous schedule.`;
}

/** Humanizes KPI classification instead of exposing raw "KPI classification: BUSINESS". */
export function formatKpiClassificationHuman(kpiClass: string, lang: Lang = 'id'): string {
  const norm = kpiClass.trim().toLowerCase();
  if (norm === 'business' || norm === 'revenue') {
    return lang === 'id'
      ? 'KPI bisnis — mengukur hasil komersial yang ingin dicapai perusahaan.'
      : 'Business KPI — measures commercial outcomes the company wants to achieve.';
  }
  if (norm === 'marketing' || norm === 'awareness' || norm === 'engagement') {
    return lang === 'id'
      ? 'KPI pemasaran — mengukur jangkauan, interaksi, dan performa kampanye.'
      : 'Marketing KPI — measures reach, engagement, and campaign effectiveness.';
  }
  if (norm === 'conversion') {
    return lang === 'id'
      ? 'KPI konversi — mengukur jumlah prospek, reservasi, atau transaksi.'
      : 'Conversion KPI — measures leads, reservations, or transactions.';
  }
  if (norm === 'deliverable' || norm === 'operational' || norm === 'production') {
    return lang === 'id'
      ? 'KPI operasional & output — mengukur ketepatan produksi dan kelengkapan deliverable.'
      : 'Operational & output KPI — measures production timeliness and deliverable completion.';
  }
  return lang === 'id' ? 'Indikator performa proyek.' : 'Project performance indicator.';
}

function parseIndonesianAmount(rawNum: string, unitRaw?: string): number | null {
  const cleaned = rawNum.trim();
  if (!cleaned) return null;
  const unit = (unitRaw || '').toLowerCase();

  let val: number;
  if (unit.startsWith('jt') || unit.startsWith('juta') || unit === 'm' || unit.startsWith('million')) {
    val = Number(cleaned.replace(',', '.')) * 1_000_000;
  } else if (unit.startsWith('rb') || unit.startsWith('ribu') || unit === 'k') {
    val = Number(cleaned.replace(',', '.')) * 1_000;
  } else if (unit.startsWith('miliar') || unit.startsWith('milyar') || unit === 'b') {
    val = Number(cleaned.replace(',', '.')) * 1_000_000_000;
  } else {
    // Handle Indonesian dot thousands (15.000.000) or international comma thousands (15,000,000)
    if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
      val = Number(cleaned.replace(/[.,]/g, ''));
    } else {
      val = Number(cleaned.replace(',', '.'));
    }
  }
  return Number.isFinite(val) && val > 0 ? Math.round(val) : null;
}

/**
 * Deterministically interprets a user's chat message into a concise, transparent
 * Understanding Feedback card and conditional Action Preview.
 */
export function analyzeUserMessageFeedback(
  rawText: string,
  lang: Lang,
  hasActiveProject: boolean,
): ParsedUserFeedback {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const isId = lang === 'id';

  const isCorrection =
    /\b(bukan|maksud\s+saya|ralat|koreksi|salah\s+tangkap|belum\s+tepat|sebenarnya|not\s+quite|actually|i\s+meant|correction)\b/i.test(
      text,
    );

  const items: AgentUnderstandingItem[] = [];
  const actions: string[] = [];
  const implications: string[] = [];
  let isAmbiguous = false;
  let clarificationQuestion: string | undefined;

  // 1. Budget & Contingency extraction
  const approxBudgetMatch = text.match(
    /\b(?:sekitar|kira-?kira|kurang\s+lebih|estimasi|around|approx(?:imately)?|~)\s*(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|miliar|million|m|k)?\b/i,
  );
  const explicitBudgetMatch = text.match(
    /(?:budget|anggaran|plafon|dana|biaya)[^0-9]{0,28}(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|miliar|million|m|k)?/i,
  );
  const contingencyAfterMatch = text.match(
    /(?:sisakan|cadangan|contingency|contingencies|darurat|tak\s+terduga|reserve|reserved|buffer)[^0-9]{0,24}(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|miliar|million|m|k)?/i,
  );
  const contingencyBeforeMatch = text.match(
    /(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|miliar|million|m|k)?\s*(?:sebagai|untuk|dialokasikan\s+sebagai|reserved\s+for|for|as)\s+(?:dana\s+)?(?:cadangan|contingency|contingencies|darurat|tak\s+terduga|reserve|buffer)/i,
  );
  const contingencyMatch = contingencyBeforeMatch || contingencyAfterMatch;
  const prodOnlyMatch = /\b(untuk\s+produksi\s+saja|belum\s+termasuk\s+media|production\s+only|excluding\s+media)\b/i.test(text);

  let budgetTotal: number | null = null;
  let contingencyVal: number | null = null;

  const standaloneAmountMatch = text.match(/\b(?:rp\.?\s*)?(\d+(?:[.,]\d+)?)\s*(juta|jt|miliar|million)\b/i);

  if (explicitBudgetMatch) {
    budgetTotal = parseIndonesianAmount(explicitBudgetMatch[1], explicitBudgetMatch[2]);
  } else if (approxBudgetMatch) {
    budgetTotal = parseIndonesianAmount(approxBudgetMatch[1], approxBudgetMatch[2]);
  } else if ((isCorrection || prodOnlyMatch) && standaloneAmountMatch) {
    budgetTotal = parseIndonesianAmount(standaloneAmountMatch[1], standaloneAmountMatch[2]);
  }

  if (contingencyMatch) {
    contingencyVal = parseIndonesianAmount(contingencyMatch[1], contingencyMatch[2]);
  }

  const hasCeilingCue = /\b(maksimal|maks|ceiling|batas|cap|tidak\s+lebih|max)\b/i.test(text);
  if (budgetTotal) {
    if (approxBudgetMatch && !hasCeilingCue && !contingencyVal) {
      isAmbiguous = true;
      items.push({
        label: isId ? 'Anggaran perkiraan' : 'Approximate budget',
        value: `~${formatIdrHuman(budgetTotal, lang)}`,
        kind: 'assumption',
      });
      clarificationQuestion = isId
        ? `Apakah ${formatIdrHuman(budgetTotal, lang, true)} merupakan batas maksimal atau masih bisa berubah?`
        : `Is ${formatIdrHuman(budgetTotal, lang, true)} a hard ceiling or still flexible?`;
    } else {
      items.push({
        label: hasCeilingCue
          ? isId
            ? 'Batas anggaran'
            : 'Budget ceiling'
          : isId
            ? 'Anggaran proyek'
            : 'Project budget',
        value: formatIdrHuman(budgetTotal, lang),
        kind: 'explicit_fact',
      });
      if (prodOnlyMatch) {
        items.push({
          label: isId ? 'Cakupan anggaran' : 'Budget scope',
          value: isId ? 'Khusus produksi (belum termasuk media placement)' : 'Production only (excluding media placement)',
          kind: 'explicit_fact',
        });
      }
      if (contingencyVal && contingencyVal < budgetTotal) {
        const planned = budgetTotal - contingencyVal;
        items.push({
          label: isId ? 'Dana cadangan' : 'Contingency reserve',
          value: formatIdrHuman(contingencyVal, lang),
          kind: 'explicit_fact',
        });
        items.push({
          label: isId ? 'Alokasi perencanaan' : 'Planned allocation',
          value: formatIdrHuman(planned, lang),
          kind: 'interpretation',
        });
        implications.push(
          isId
            ? 'Selanjutnya, saya akan menggunakan batasan tersebut dalam penyusunan anggaran proyek tanpa menggunakan dana cadangan.'
            : 'Next, I will use these limits when preparing the project budget while preserving the contingency reserve.',
        );
        actions.push(
          isId ? 'Memperbarui anggaran proyek.' : 'Update the project budget.',
          isId
            ? `Mempertahankan dana cadangan sebesar ${formatIdrHuman(contingencyVal, lang)}.`
            : `Preserve the ${formatIdrHuman(contingencyVal, lang)} contingency reserve.`,
          isId ? 'Memeriksa konsistensi alokasi anggaran.' : 'Check budget allocation consistency.',
        );
      } else {
        actions.push(
          isId
            ? `Memperbarui anggaran proyek dalam batas ${formatIdrHuman(budgetTotal, lang, true)}.`
            : `Update the project budget within ${formatIdrHuman(budgetTotal, lang, true)}.`,
        );
      }
    }
  }

  // 2. KPI Targets extraction
  const pctKpiMatch = text.match(/(?:penjualan|sales|growth|pertumbuhan|konversi|engagement|target)[^0-9]{0,22}(\d+(?:[.,]\d+)?)\s*%/i);
  const viewsMatch = text.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:views|tayangan|impressions)/i);
  const paxMatch = text.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:pax|reservasi|leads|pelanggan|customers)/i);

  if (pctKpiMatch) {
    const pctVal = pctKpiMatch[1].replace(',', '.');
    items.push({
      label: isId ? 'Target KPI' : 'KPI target',
      value: `${pctVal}%`,
      kind: 'explicit_fact',
    });
    actions.push(isId ? 'Memperbarui target KPI pada assessment & proposal.' : 'Update KPI targets in assessment & proposal.');
  }
  if (viewsMatch) {
    const vNum = parseIndonesianAmount(viewsMatch[1]);
    if (vNum) {
      items.push({
        label: isId ? 'Target Total Views' : 'Total Views target',
        value: `${vNum.toLocaleString(isId ? 'id-ID' : 'en-US')} views`,
        kind: 'explicit_fact',
      });
    }
  }
  if (paxMatch) {
    const pNum = parseIndonesianAmount(paxMatch[1]);
    if (pNum) {
      items.push({
        label: isId ? 'Target Konversi / Reservasi' : 'Conversion / Reservation target',
        value: `${pNum.toLocaleString(isId ? 'id-ID' : 'en-US')}`,
        kind: 'explicit_fact',
      });
    }
  }

  // 3. Timeline / Schedule change extraction
  const shiftDaysMatch = text.match(
    /(?:undur|geser|tambah|perpanjang|maju|percepat|delay|extend|shift|move)[^0-9]{0,18}(\d+)\s*(hari|minggu|days?|weeks?)/i,
  );
  if (shiftDaysMatch) {
    const rawQty = Number(shiftDaysMatch[1]);
    const isWeeks = /minggu|week/i.test(shiftDaysMatch[2]);
    const isEarlier = /maju|percepat|earlier/i.test(shiftDaysMatch[0]);
    const deltaDays = (isEarlier ? -1 : 1) * (isWeeks ? rawQty * 7 : rawQty);
    items.push({
      label: isId ? 'Perubahan jadwal' : 'Schedule change',
      value: formatTimelineDeltaHuman(deltaDays, lang),
      kind: 'interpretation',
    });
    actions.push(isId ? 'Menyesuaikan jadwal aktivitas dan milestone proyek.' : 'Recalculate activity schedule and milestones.');
  }

  // 4. Deliverable / Scope adjustments
  const delivMatch = text.match(
    /(?:tambah|kurangi|ubah|jadi|buat|add|reduce|change)[^0-9]{0,16}(\d+)\s*(video|reels?|foto|photo|desain|design|konten|post)/i,
  );
  if (delivMatch) {
    items.push({
      label: isId ? 'Penyesuaian deliverable' : 'Deliverable adjustment',
      value: `${delivMatch[1]} ${delivMatch[2]}`,
      kind: 'explicit_fact',
    });
    actions.push(isId ? 'Menyelaraskan daftar deliverable dan aktivitas terkait.' : 'Sync deliverables list and dependent activities.');
  }

  // 5. Material project / document / presentation action cues
  const isProjectCreate = /\b(buat(?:kan)?\s+(?:proyek|project|kampanye|proposal)|create\s+(?:a\s+)?(?:project|campaign|proposal))\b/i.test(
    lower,
  );
  const isPresentationReq = /\b(presentasi|presentation|pptx|slide|deck)\b/i.test(lower);
  const isAnalyticalOnly = /\b(analisis|analisa|evaluasi|apakah\s+perlu|perlu\s+atau\s+tidak|bandingkan|diagnosa|explain|analyze)\b/i.test(
    lower,
  );

  if (isPresentationReq) {
    actions.push(
      isId ? 'Mengumpulkan sumber relevan dari dokumen & Knowledge Library.' : 'Gather relevant sources from documents & Knowledge Library.',
      isId ? 'Menyusun struktur slide dan mengekspor file PowerPoint (.pptx).' : 'Structure slide content and export editable PowerPoint (.pptx).',
    );
  } else if (isProjectCreate && actions.length === 0) {
    actions.push(
      isId ? 'Menyusun Project Assessment dan struktur strategi.' : 'Draft Project Assessment and strategic approach.',
      isId ? 'Membuat draft proposal, jadwal, dan rencana anggaran awal.' : 'Create initial proposal draft, timeline, and budget plan.',
    );
  } else if (hasActiveProject && items.length > 0 && !isAnalyticalOnly) {
    actions.push(isId ? 'Memperbarui draft proposal dan memeriksa konsistensi data.' : 'Update the proposal draft and verify data consistency.');
  }

  // Deduplicate actions & keep concise (max 3 items)
  const uniqueActions = Array.from(new Set(actions)).slice(0, 3);
  const hasMaterialUnderstanding = items.length > 0 || isCorrection || isAmbiguous;

  const understandingHeading = isAmbiguous
    ? isId
      ? `Saya menangkap ${items[0]?.label.toLowerCase() || 'informasi'} ${items[0]?.value || ''}, namun perlu kepastian.`
      : `I noted ${items[0]?.label.toLowerCase() || 'this input'} ${items[0]?.value || ''}, and need one clarification.`
    : isCorrection
      ? isId
        ? 'Terima kasih atas koreksinya — pemahaman saya telah diperbarui.'
        : 'Thank you for the correction — I have updated my understanding.'
      : isId
        ? 'Saya memahami kebutuhan Anda.'
        : 'I understand your requirements.';

  return {
    phase: isAmbiguous ? 'needs_clarification' : 'understood',
    hasMaterialUnderstanding,
    isCorrection,
    isAmbiguous,
    understandingHeading,
    understandingItems: items,
    implication: implications.join(' ') || undefined,
    actionPreview: isAmbiguous ? [] : uniqueActions,
    clarificationQuestion,
  };
}

/**
 * Builds the final persisted AgentUxFeedback attached to an assistant message
 * ONLY after Workflow Core & IndexedDB persistence complete.
 */
export function buildCompletionFeedback(args: {
  parsed: ParsedUserFeedback;
  assistantMessage: AgentMessage;
  ok: boolean;
  persistedOk: boolean;
  persistenceError?: string;
  projectMutated: boolean;
  lang: Lang;
}): AgentUxFeedback {
  const { parsed, assistantMessage, ok, persistedOk, persistenceError, projectMutated, lang } = args;
  const isId = lang === 'id';

  // 1. Persistence or execution failure — NEVER claim saved!
  if (!ok || !persistedOk || persistenceError) {
    return {
      phase: 'error',
      isCorrection: parsed.isCorrection,
      understandingHeading: parsed.hasMaterialUnderstanding ? parsed.understandingHeading : undefined,
      understandingItems: parsed.understandingItems.length ? parsed.understandingItems : undefined,
      errorRecovery: persistenceError
        ? isId
          ? `Perubahan belum tersimpan ke database (${persistenceError}). Data proyek sebelumnya tetap aman — silakan coba lagi.`
          : `Changes were not saved to the database (${persistenceError}). Prior project data remains safe — please retry.`
        : isId
          ? 'Permintaan belum dapat diselesaikan karena kendala layanan AI. Pesan Anda tetap tersimpan dan bisa dicoba kembali.'
          : 'The request could not be completed due to an AI service issue. Your message is preserved and can be retried.',
      persistedDataChanged: false,
    };
  }

  // 2. Clarification needed (either ambiguous user input or BatchClarification critical items)
  const criticalBatchItems = assistantMessage.batchClarification?.critical || [];
  const hasCriticalClarification = criticalBatchItems.length > 0 || parsed.isAmbiguous;
  const changes: string[] = [];

  if (parsed.understandingItems.length > 0 && projectMutated) {
    for (const it of parsed.understandingItems.slice(0, 4)) {
      changes.push(`${it.label}: ${it.value}`);
    }
  } else if (assistantMessage.completedSections && assistantMessage.completedSections.length > 0 && projectMutated) {
    for (const sec of assistantMessage.completedSections.slice(0, 4)) {
      changes.push(sec);
    }
  } else if (assistantMessage.presentation) {
    changes.push(
      `${assistantMessage.presentation.title} (${assistantMessage.presentation.slideCount} ${isId ? 'slide' : 'slides'} · .pptx)`,
    );
  }

  if (parsed.isAmbiguous && !projectMutated) {
    return {
      phase: 'needs_clarification',
      isCorrection: parsed.isCorrection,
      understandingHeading: parsed.understandingHeading,
      understandingItems: parsed.understandingItems,
      clarificationQuestion: parsed.clarificationQuestion,
      completionNote: isId
        ? 'Belum ada data proyek yang diubah sampai detail ini dikonfirmasi.'
        : 'No project data has been modified until this detail is confirmed.',
      persistedDataChanged: false,
    };
  }

  // Never mark a draft with unresolved critical missing information as fully completed
  if (hasCriticalClarification && projectMutated) {
    const topCriticalQuestions = criticalBatchItems
      .slice(0, 3)
      .map((q) => q.question)
      .filter(Boolean)
      .join(' ');
    return {
      phase: 'needs_clarification',
      isCorrection: parsed.isCorrection,
      understandingHeading: isId
        ? 'Draft proposal tersimpan — klarifikasi penting diperlukan sebelum finalisasi.'
        : 'Proposal draft saved — essential clarification is required before completion.',
      understandingItems: parsed.understandingItems.length ? parsed.understandingItems : undefined,
      actionPreview: parsed.actionPreview.length ? parsed.actionPreview : undefined,
      clarificationQuestion: parsed.clarificationQuestion || topCriticalQuestions || undefined,
      completionChanges: changes.length ? changes : undefined,
      completionNote: isId
        ? 'Draft tersimpan di Planning/Proposal, tetapi belum selesai sampai informasi penting yang kurang dikonfirmasi.'
        : 'Draft is saved in Planning/Proposal, but remains incomplete until missing essential information is confirmed.',
      persistedDataChanged: true,
    };
  }

  const completionHeading = assistantMessage.presentation
    ? isId
      ? 'Selesai. Presentasi PowerPoint siap dibuka.'
      : 'Completed. Your PowerPoint presentation is ready.'
    : projectMutated
      ? isId
        ? 'Selesai. Saya sudah memperbarui draft proyek.'
        : 'Completed. I have updated the project draft.'
      : isId
        ? 'Selesai. Rekomendasi & jawaban siap dibaca.'
        : 'Completed. Recommendation and analysis ready.';

  const completionNote = projectMutated
    ? isId
      ? 'Informasi ini sudah tersimpan di draft proposal.'
      : 'These updates are now saved in the project draft.'
    : assistantMessage.presentation
      ? isId
        ? 'File presentasi editable (.pptx) sudah tersimpan lokal.'
        : 'Editable presentation (.pptx) is saved locally.'
      : isId
        ? 'Ini adalah analisis/rekomendasi — tidak mengubah data proyek.'
        : 'This is an advisory analysis — no project data was modified.';

  return {
    phase: hasCriticalClarification ? 'needs_clarification' : 'completed',
    isCorrection: parsed.isCorrection,
    understandingHeading: parsed.hasMaterialUnderstanding ? parsed.understandingHeading : undefined,
    understandingItems: parsed.understandingItems.length ? parsed.understandingItems : undefined,
    implication: parsed.implication,
    actionPreview: parsed.actionPreview.length ? parsed.actionPreview : undefined,
    clarificationQuestion: parsed.clarificationQuestion,
    completionHeading,
    completionChanges: changes.length ? changes : undefined,
    completionNote,
    persistedDataChanged: projectMutated,
  };
}
