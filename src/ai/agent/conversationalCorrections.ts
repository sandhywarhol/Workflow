import {
  Kpi,
  Lang,
  Project,
  StructuredDeliverable,
} from '../../types';
import {
  ensureCanonicalFacts,
  formatPreservedConflictsNotice,
  GuardedPatchResult,
  recordCanonicalUserEdit,
} from './canonicalFacts';
import { formatUpdateVerification, UpdateVerificationReport } from './diff';
import { totalDeliverableOutputs } from './facts';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/* ==================== P0-1: TRUTHFUL FLOW B RESPONSE BUILDER ==================== */

export interface TruthfulFlowBResponseInput {
  projectName: string;
  diff: UpdateVerificationReport;
  preservedConflicts: GuardedPatchResult['preservedConflicts'];
  lang: Lang;
  extraNotes?: string[];
  persistenceError?: string;
}

/**
 * Builds a 100% verified, truthful assistant response strictly from `verifyProjectUpdates()`.
 * NEVER uses unverified LLM narrative claims (`u.summary` / `u.impactNote`) as proof of mutation.
 */
export function buildTruthfulFlowBMessage(input: TruthfulFlowBResponseInput): string {
  const { projectName, diff, preservedConflicts, lang, extraNotes, persistenceError } = input;
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);

  if (persistenceError) {
    return tr(
      `⛔ Update failed to persist to local database (${persistenceError}). Changes were NOT saved — please check storage and retry.`,
      `⛔ Pembaruan gagal disimpan ke database lokal (${persistenceError}). Perubahan BELUM tersimpan — silakan periksa penyimpanan lalu coba lagi.`,
    );
  }

  const preservedNotice = formatPreservedConflictsNotice(preservedConflicts, lang);
  const diffText = formatUpdateVerification(diff, lang);

  if (!diff.hasAnyChange) {
    const reasonLine =
      preservedConflicts.length > 0
        ? tr(
            `Reason: Requested changes conflicted with protected/user-confirmed project fields (${preservedConflicts.map((c) => c.label).join(', ')}) and were NOT applied automatically.`,
            `Alasan: Perubahan yang diusulkan bertentangan dengan field proyek yang dilindungi/terkonfirmasi (${preservedConflicts.map((c) => c.label).join(', ')}) sehingga TIDAK diterapkan secara otomatis.`,
          )
        : tr(
            `Reason: No canonical project fields were modified by this instruction. If you intended to change a specific field (deliverables, KPI status, dates, PIC, or budget), please specify the exact item or edit it directly in the relevant module.`,
            `Alasan: Tidak ada field kanonis proyek yang berubah dari instruksi ini. Jika Anda ingin mengubah field tertentu (deliverables, status KPI, jadwal, PIC, atau budget), mohon sebutkan item secara spesifik atau edit langsung pada modul terkait.`,
          );

    return [
      tr(
        `⚠️ **No changes were applied** to "${projectName}" — canonical project data remains unchanged.`,
        `⚠️ **Perubahan belum diterapkan** pada "${projectName}" — data kanonis proyek tidak berubah.`,
      ),
      reasonLine,
      preservedNotice,
      ...(extraNotes || []),
      diffText,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  const changedDetails = diff.sections
    .filter((s) => s.status === 'Updated')
    .map((s) => `• **${s.section}**: ${s.changedFields.join(', ')}`)
    .join('\n');

  const headline =
    preservedConflicts.length > 0
      ? tr(
          `⚠️ **Partial verified update applied** to "${projectName}" (${diff.updatedSections.join(', ')}). Some other fields were NOT changed and remain protected.`,
          `⚠️ **Sebagian perubahan terverifikasi diterapkan** pada "${projectName}" (${diff.updatedSections.join(', ')}). Beberapa field lain TIDAK diubah dan tetap dipertahankan.`,
        )
      : tr(
          `✅ **Verified update applied** to "${projectName}" on: **${diff.updatedSections.join(', ')}**.`,
          `✅ **Perubahan terverifikasi diterapkan** pada "${projectName}" untuk: **${diff.updatedSections.join(', ')}**.`,
        );

  return [
    headline,
    changedDetails,
    preservedNotice,
    ...(extraNotes || []),
    diffText,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/* ==================== NUMBER WORD PARSING ==================== */

const NUMBER_WORDS: Record<string, number> = {
  nol: 0, zero: 0,
  satu: 1, sebuah: 1, seunit: 1, one: 1, a: 1, an: 1,
  dua: 2, two: 2,
  tiga: 3, three: 3,
  empat: 4, four: 4,
  lima: 5, five: 5,
  enam: 6, six: 6,
  tujuh: 7, seven: 7,
  delapan: 8, eight: 8,
  sembilan: 9, nine: 9,
  sepuluh: 10, ten: 10,
  sebelas: 11, eleven: 11,
  'dua belas': 12, twelve: 12,
  'lima belas': 15, fifteen: 15,
  'dua puluh': 20, twenty: 20,
};

function parseQtyToken(raw?: string): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (s in NUMBER_WORDS) return NUMBER_WORDS[s];
  return undefined;
}

const QTY_TOKEN_RE = '(?:\\d+|dua\\s+puluh|lima\\s+belas|dua\\s+belas|sebelas|sepuluh|sembilan|delapan|tujuh|enam|lima|empat|tiga|dua|satu|sebuah|nol|twenty|fifteen|twelve|eleven|ten|nine|eight|seven|six|five|four|three|two|one|zero)';

/* ==================== P0-2: DELIVERABLE MUTATION HANDLER ==================== */

export type NarrativeDeliverableRefKind =
  | 'explicit_current_scope'
  | 'historical_reference'
  | 'illustrative_example'
  | 'ambiguous_reference';

export interface NarrativeDeliverableAuditItem {
  field: 'proposal.approach' | 'proposal.rationale' | 'assessment.background';
  matchedText: string;
  kind: NarrativeDeliverableRefKind;
  action: 'updated' | 'preserved_historical' | 'preserved_example' | 'flagged_for_review';
  replacementText?: string;
}

export interface DeliverableCorrectionResult {
  matched: boolean;
  status: 'none' | 'applied' | 'clarification_needed';
  summary?: string;
  clarificationMessage?: string;
  candidates?: string[];
  budgetNote?: string;
  changedDeliverable?: string;
  narrativeAudit?: NarrativeDeliverableAuditItem[];
  narrativeWarnings?: string[];
}

const DELIVERABLE_ACTION_RE =
  /\b(hapus(?:kan)?|dihapus|hilangkan|dibuang|buang|delete|remove|kurangi|dikurangi|turunkan|diturunkan|potong|reduce|decrease|tambah(?:kan)?|ditambah(?:kan)?|add|increase|ubah\s+jumlah|ganti\s+jumlah|set\s+(?:the\s+)?(?:quantity|count))\b/i;

const DELIVERABLE_NOUN_RE =
  /\b(deliverables?|output|luaran|video(?:\s+pendek|\s+utama|\s+hero)?|short\s+videos?|hero\s+video|reels?|foto(?:\s+menu|\s+produk)?|photo(?:graph)?s?|desain(?:\s+promosi)?|designs?|posters?|banners?|brochures?|articles?|whitepapers?|webinars?|landing\s+pages?|infographics?)\b/i;

const ORDINAL_RE = /\b(pertama|kedua|ketiga|keempat|kelima|ke-\d+|first|second|third|fourth|fifth|1st|2nd|3rd|\d+(?:st|nd|rd|th))\b/i;

function deliverableAliases(d: StructuredDeliverable): string[] {
  const low = d.name.toLowerCase();
  const out = new Set<string>([low]);
  if (/hero\s*video|video\s*utama/.test(low)) {
    out.add('hero video');
    out.add('video utama');
    out.add('main video');
    out.add('video');
  }
  if (/short\s*video|video\s*pendek|reel/.test(low)) {
    out.add('short video');
    out.add('short videos');
    out.add('video pendek');
    out.add('reel');
    out.add('reels');
    out.add('video');
  }
  if (/video/.test(low)) {
    out.add('video');
  }
  if (/photo|foto/.test(low)) {
    out.add('foto');
    out.add('photo');
    out.add('photos');
    out.add('photograph');
    out.add('photographs');
    if (/menu/.test(low)) {
      out.add('foto menu');
      out.add('menu photo');
      out.add('menu photos');
      out.add('menu photographs');
    }
    if (/produk|product/.test(low)) {
      out.add('foto produk');
      out.add('product photo');
      out.add('product photos');
    }
  }
  if (/design|desain|promo|poster|banner/.test(low)) {
    out.add('desain');
    out.add('design');
    out.add('designs');
    if (/promo|outlet/.test(low)) {
      out.add('desain promosi');
      out.add('promotional design');
      out.add('promotional designs');
      out.add('outlet promotional design');
      out.add('outlet promotional designs');
    }
    if (/poster/.test(low)) out.add('poster');
    if (/banner/.test(low)) out.add('banner');
  }
  return Array.from(out);
}

function matchDeliverableCandidates(
  instruction: string,
  deliverables: StructuredDeliverable[],
): { matches: StructuredDeliverable[]; isSpecific: boolean } {
  const low = instruction.toLowerCase();
  // 1. Specific multi-word or exact deliverable name matches first (excluding bare generic "video")
  const specificMatches = deliverables.filter((d) => {
    const aliases = deliverableAliases(d).filter((a) => a !== 'video');
    return aliases.some((a) => a.length >= 4 && low.includes(a));
  });
  if (specificMatches.length > 0) {
    return { matches: specificMatches, isSpecific: true };
  }
  // 2. Generic category match (e.g. bare "video", "foto", "desain")
  const genericMatches = deliverables.filter((d) => {
    const aliases = deliverableAliases(d);
    return aliases.some((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(low));
  });
  return { matches: genericMatches, isSpecific: false };
}

function inferFormatForNewDeliverable(name: string): string {
  const l = name.toLowerCase();
  if (/video|reel|teaser|bumper/.test(l)) return 'Video';
  if (/foto|photo/.test(l)) return 'Photo';
  if (/poster|banner|desain|design|flyer|brochure|infographic/.test(l)) return 'Graphic Design';
  if (/artikel|article|whitepaper|blog|ebook|copy/.test(l)) return 'Document / Copy';
  return 'Deliverable';
}

function syncProjectScopeAndDeliverableKpi(project: Project, deliverables: StructuredDeliverable[]): void {
  const facts = ensureCanonicalFacts(project);
  facts.deliverables = deliverables;
  facts.deliverablesList = deliverables.map((d) => `${d.quantity} ${d.name}`);
  facts.deliverableNotes = facts.deliverablesList.join(', ');
  project.proposal.deliverables = deliverables.map((d) => ({ ...d }));

  const totalOutputs = totalDeliverableOutputs(deliverables);
  const typeCount = deliverables.length;

  // Synchronize Deliverable KPI (never touch business/awareness/engagement KPIs or actuals)
  for (const kpi of project.assessment.kpis) {
    const isDelivKpi =
      kpi.category === 'deliverable' ||
      /output\s+deliverables?|seluruh\s+\d+\s+output|all\s+\d+\s+deliverable/i.test(kpi.name);
    if (isDelivKpi) {
      kpi.target = totalOutputs;
      if (/seluruh\s+\d+\s+output\s+deliverables?\s*\(\d+\s+tipe\)/i.test(kpi.name)) {
        kpi.name = kpi.name.replace(
          /seluruh\s+\d+\s+output\s+deliverables?\s*\(\d+\s+tipe\)/i,
          `Seluruh ${totalOutputs} output deliverables (${typeCount} tipe)`,
        );
      } else if (/all\s+\d+\s+deliverable\s+outputs?\s*\(\d+\s+types?\)/i.test(kpi.name)) {
        kpi.name = kpi.name.replace(
          /all\s+\d+\s+deliverable\s+outputs?\s*\(\d+\s+types?\)/i,
          `All ${totalOutputs} deliverable outputs (${typeCount} types)`,
        );
      }
    }
  }
  if (facts.kpiSpecs?.length) {
    for (const spec of facts.kpiSpecs) {
      if (spec.category === 'deliverable') {
        spec.target = totalOutputs;
      }
    }
  }

  // Synchronize assessment.includedScope deliverable lines cleanly
  if (project.assessment.includedScope) {
    const nonDelivLines = project.assessment.includedScope
      .split('\n')
      .filter((line) => !/^\s*(?:deliverables?(?:\s*\/\s*produk)?\s*:)/i.test(line.trim()));
    const newDelivLines = deliverables.map((d) => `Deliverable: ${d.quantity} ${d.name}`);
    project.assessment.includedScope = [...nonDelivLines, ...newDelivLines].filter(Boolean).join('\n');
  }
}

const HISTORICAL_CUE_RE =
  /\b(sebelumnya|awalnya|semula|historis|sejarah|direvisi\s+dari|dikurangi\s+dari|diubah\s+dari|berubah\s+dari|turun\s+dari|naik\s+dari|dari\s+\d+\s+menjadi|previously|originally|historically|was\s+\d+|reduced\s+from|changed\s+from|revised\s+from|down\s+from|up\s+from)\b/i;

const EXAMPLE_CUE_RE =
  /\b(misalnya|misal|contoh(?:nya)?|seperti|ilustrasi|umpama|seandainya|skenario\s+alternatif|for\s+example|e\.g\.|such\s+as|sample|illustration|for\s+instance|hypothetical)\b/i;

const AMBIGUOUS_QTY_CUE_RE =
  /\b(minimal|maksimal|hingga|sampai|sekitar|kurang\s+lebih|lebih\s+dari|at\s+least|at\s+most|up\s+to|around|approximately|more\s+than|between)\s*$/i;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * BOUND-02: Inspects free-text narrative fields (`proposal.approach`, `proposal.rationale`,
 * `assessment.background`) after a structured deliverable quantity change.
 *
 * - Distinguishes: explicit_current_scope, historical_reference, illustrative_example, ambiguous_reference.
 * - Never performs blind global number replacement.
 * - Updates ONLY unambiguous `explicit_current_scope` occurrences when `nextQty > 0`.
 * - Preserves historical & illustrative references untouched.
 * - Preserves ambiguous references (or removed deliverables where `nextQty === 0`) and emits clear review warnings.
 */
export function reconcileStaleDeliverableNarratives(
  project: Project,
  change: { deliverable: StructuredDeliverable; prevQty: number; nextQty: number },
  lang: Lang,
): { audit: NarrativeDeliverableAuditItem[]; warnings: string[] } {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const { deliverable, prevQty, nextQty } = change;
  const audit: NarrativeDeliverableAuditItem[] = [];
  const warnings: string[] = [];

  if (prevQty === nextQty || prevQty <= 0) return { audit, warnings };

  // Build specific aliases (exclude bare generic "video" when other video deliverables exist to avoid false positives)
  const rawAliases = deliverableAliases(deliverable)
    .filter((a) => a.length >= 4 && a !== 'video')
    .sort((a, b) => b.length - a.length);
  if (rawAliases.length === 0) return { audit, warnings };

  const aliasGroup = rawAliases.map(escapeRe).join('|');
  // Matches `<prevQty> <alias>` (not preceded by another digit, not followed by range like `-5` or `/`)
  const refRe = new RegExp(`(?<!\\d)(${prevQty})(\\s+(?:unit\\s+|buah\\s+)?)(${aliasGroup})\\b`, 'gi');

  const fields: {
    key: 'proposal.approach' | 'proposal.rationale' | 'assessment.background';
    get: () => string;
    set: (v: string) => void;
  }[] = [
    { key: 'proposal.approach', get: () => project.proposal.approach || '', set: (v) => { project.proposal.approach = v; } },
    { key: 'proposal.rationale', get: () => project.proposal.rationale || '', set: (v) => { project.proposal.rationale = v; } },
    { key: 'assessment.background', get: () => project.assessment.background || '', set: (v) => { project.assessment.background = v; } },
  ];

  for (const f of fields) {
    const original = f.get();
    if (!original.trim()) continue;

    let updated = original;
    let offsetDelta = 0;
    const matches = Array.from(original.matchAll(refRe));

    for (const m of matches) {
      if (m.index === undefined) continue;
      const fullMatch = m[0];
      const idx = m.index;
      // Extract surrounding sentence / clause window
      const sentStart = Math.max(0, original.lastIndexOf('\n', idx), original.lastIndexOf('.', idx) + 1);
      const nextDot = original.indexOf('.', idx + fullMatch.length);
      const nextNl = original.indexOf('\n', idx + fullMatch.length);
      const sentEnd = Math.min(
        original.length,
        nextDot === -1 ? original.length : nextDot + 1,
        nextNl === -1 ? original.length : nextNl,
      );
      const sentence = original.slice(sentStart, sentEnd);
      const beforeInSentence = original.slice(sentStart, idx);
      const afterSnippet = original.slice(idx + fullMatch.length, Math.min(original.length, idx + fullMatch.length + 12));

      const isHistorical = HISTORICAL_CUE_RE.test(sentence);
      const isExample = EXAMPLE_CUE_RE.test(sentence);
      const isRangeOrQual =
        AMBIGUOUS_QTY_CUE_RE.test(beforeInSentence) ||
        /^\s*[-–—\/]\s*\d+/.test(afterSnippet) ||
        /^\s*(?:sampai|hingga|to)\s+\d+/i.test(afterSnippet);

      if (isHistorical) {
        audit.push({ field: f.key, matchedText: fullMatch, kind: 'historical_reference', action: 'preserved_historical' });
        continue;
      }
      if (isExample) {
        audit.push({ field: f.key, matchedText: fullMatch, kind: 'illustrative_example', action: 'preserved_example' });
        continue;
      }
      if (isRangeOrQual || nextQty <= 0) {
        audit.push({ field: f.key, matchedText: fullMatch, kind: 'ambiguous_reference', action: 'flagged_for_review' });
        warnings.push(
          tr(
            `⚠️ **Narrative Review Needed (${f.key}):** Found reference "${fullMatch}" which may conflict with updated deliverables (${deliverable.name}: ${nextQty <= 0 ? 'removed' : nextQty}). Original text was preserved for your review.`,
            `⚠️ **Perlu Tinjauan Narasi (${f.key}):** Ditemukan referensi "${fullMatch}" yang berpotensi bertentangan dengan deliverable terbaru (${deliverable.name}: ${nextQty <= 0 ? 'dihapus' : nextQty}). Teks asli dipertahankan untuk tinjauan Anda.`,
          ),
        );
        continue;
      }

      // Unambiguous explicit_current_scope -> surgical replacement of ONLY `<prevQty>` -> `<nextQty>`
      const replacementText = `${nextQty}${m[2]}${m[3]}`;
      const adjIdx = idx + offsetDelta;
      updated = updated.slice(0, adjIdx) + replacementText + updated.slice(adjIdx + fullMatch.length);
      offsetDelta += replacementText.length - fullMatch.length;
      audit.push({
        field: f.key,
        matchedText: fullMatch,
        kind: 'explicit_current_scope',
        action: 'updated',
        replacementText,
      });
    }

    if (updated !== original) {
      f.set(updated);
    }
  }

  return { audit, warnings };
}

/**
 * Explicit P0-2 Deliverable Correction Handler.
 * Handles delete, decrease, increase/add, set-quantity, and ambiguity detection.
 * NEVER modifies proposal.budget, approvedBudget, or expenses.
 */
export function parseAndApplyDeliverableCorrection(
  instruction: string,
  project: Project,
  opts: { lang: Lang; now?: string; sessionId?: string },
): DeliverableCorrectionResult {
  const tr = (en: string, id: string) => (opts.lang === 'en' ? en : id);
  const text = instruction.trim();
  const now = opts.now || new Date().toISOString();

  // Do not trigger on pure KPI / budget / schedule instructions without deliverable action + noun
  if (!DELIVERABLE_ACTION_RE.test(text) || !DELIVERABLE_NOUN_RE.test(text)) {
    return { matched: false, status: 'none' };
  }
  // Guard against KPI revocation sentences that happen to mention "views" or "deliverable"
  if (/\b(kpi|persetujuan|disetujui|approval|revoke)\b/i.test(text) && !/\b(hapus|kurangi|tambah|ubah\s+jumlah)\b/i.test(text)) {
    return { matched: false, status: 'none' };
  }

  const facts = ensureCanonicalFacts(project);
  const existing: StructuredDeliverable[] = (facts.deliverables?.length
    ? facts.deliverables
    : project.proposal.deliverables || []
  ).map((d) => ({ ...d }));

  const { matches, isSpecific } = matchDeliverableCandidates(text, existing);

  // Detect operation type
  const isSetQty = new RegExp(`(?:menjadi|jadi|to|ke)\\s+(${QTY_TOKEN_RE})\\b`, 'i').exec(text);
  const isDelete = /\b(hapus(?:kan)?|dihapus|hilangkan|buang|delete|remove)\b/i.test(text);
  const isDecrease = /\b(kurangi|dikurangi|turunkan|diturunkan|potong|reduce|decrease)\b/i.test(text);
  const isAdd = /\b(tambah(?:kan)?|ditambah(?:kan)?|add|increase)\b/i.test(text);
  const hasOrdinal = ORDINAL_RE.test(text);

  // Ambiguity check: multiple deliverable categories match (e.g. "Deliverable video kedua dihapus" when Hero Video + Short Videos both exist)
  if (matches.length > 1) {
    const candidates = matches.map((m) => `${m.quantity} ${m.name}`);
    const listText = candidates.map((c, idx) => `${idx + 1}. **${c}**`).join('\n');
    return {
      matched: true,
      status: 'clarification_needed',
      candidates,
      clarificationMessage: tr(
        `⚠️ **Clarification required before modifying deliverables** — your instruction ("${text}") is ambiguous because this project has multiple matching deliverables:\n\n${listText}\n\nNo deliverables, KPIs, or budget were changed. Please specify which exact deliverable item and quantity you want to change (e.g., *"Reduce Short Videos by 1"* or *"Remove Hero Video"*).`,
        `⚠️ **Klarifikasi diperlukan sebelum mengubah deliverables** — instruksi Anda ("${text}") ambigu karena proyek ini memiliki beberapa kategori deliverable yang cocok:\n\n${listText}\n\nBelum ada perubahan pada deliverables, KPI, maupun budget. Mohon sebutkan kategori deliverable dan jumlah yang dimaksud secara spesifik (misalnya: *"Kurangi 1 Short Video"* atau *"Hapus Hero Video"*).`,
      ),
    };
  }

  // Also ambiguous if user says ordinal ("video kedua dihapus") on a single category with >1 units or unspecific match without clarifying whether they mean deleting the whole type or reducing by 1
  if (hasOrdinal && !isSpecific && matches.length === 0) {
    const candidates = existing.map((m) => `${m.quantity} ${m.name}`);
    const listText = candidates.map((c, idx) => `${idx + 1}. **${c}**`).join('\n');
    return {
      matched: true,
      status: 'clarification_needed',
      candidates,
      clarificationMessage: tr(
        `⚠️ **Clarification required** — could not unambiguously identify which deliverable "${text}" refers to:\n\n${listText}\n\nNo changes were applied. Please specify the exact deliverable name.`,
        `⚠️ **Klarifikasi diperlukan** — tidak dapat menentukan secara pasti deliverable mana yang dimaksud pada "${text}":\n\n${listText}\n\nBelum ada perubahan yang diterapkan. Mohon sebutkan nama deliverable yang dimaksud secara spesifik.`,
      ),
    };
  }

  const beforeSummary = existing.map((d) => `${d.quantity} ${d.name}`).join(', ') || '(none)';
  const nextDeliverables = existing.map((d) => ({ ...d }));
  let actionDesc = '';
  let narrativeChangeSpec: { deliverable: StructuredDeliverable; prevQty: number; nextQty: number } | null = null;

  if (matches.length === 1) {
    const targetIdx = nextDeliverables.findIndex((d) => d.id === matches[0].id);
    const target = nextDeliverables[targetIdx];
    const prevQty = target.quantity;

    if (isSetQty) {
      const nextQty = parseQtyToken(isSetQty[1]);
      if (nextQty === undefined) return { matched: false, status: 'none' };
      narrativeChangeSpec = { deliverable: { ...target }, prevQty, nextQty: Math.max(0, nextQty) };
      if (nextQty <= 0) {
        nextDeliverables.splice(targetIdx, 1);
        actionDesc = tr(
          `Removed deliverable "${target.name}" (previous quantity: ${prevQty}).`,
          `Deliverable "${target.name}" dihapus (jumlah sebelumnya: ${prevQty}).`,
        );
      } else {
        target.quantity = nextQty;
        actionDesc = tr(
          `Updated "${target.name}" quantity: ${prevQty} → ${nextQty}.`,
          `Jumlah "${target.name}" diubah: ${prevQty} → ${nextQty}.`,
        );
      }
    } else if (isDelete || isDecrease) {
      const qtyBeforeNoun = new RegExp(
        `(?:hapus(?:kan)?|dihapus|kurangi|dikurangi|turunkan|delete|remove|reduce|decrease)\\s+(?:sebanyak\\s+)?(${QTY_TOKEN_RE})\\b`,
        'i',
      ).exec(text);
      const delta = parseQtyToken(qtyBeforeNoun?.[1]);

      if (isDelete && delta === undefined && !hasOrdinal) {
        // Explicit full removal of the named deliverable category (e.g. "Hapus Hero Video")
        narrativeChangeSpec = { deliverable: { ...target }, prevQty, nextQty: 0 };
        nextDeliverables.splice(targetIdx, 1);
        actionDesc = tr(
          `Removed deliverable "${target.name}" (${prevQty} unit(s)).`,
          `Deliverable "${target.name}" (${prevQty} unit) dihapus.`,
        );
      } else {
        const reduceBy = delta ?? 1;
        const nextQty = Math.max(0, prevQty - reduceBy);
        narrativeChangeSpec = { deliverable: { ...target }, prevQty, nextQty };
        if (nextQty <= 0) {
          nextDeliverables.splice(targetIdx, 1);
          actionDesc = tr(
            `Removed deliverable "${target.name}" (${prevQty} → 0).`,
            `Deliverable "${target.name}" dihapus (${prevQty} → 0).`,
          );
        } else {
          target.quantity = nextQty;
          actionDesc = tr(
            `Reduced "${target.name}" quantity: ${prevQty} → ${nextQty}.`,
            `Jumlah "${target.name}" dikurangi: ${prevQty} → ${nextQty}.`,
          );
        }
      }
    } else if (isAdd) {
      const qtyMatch = new RegExp(
        `(?:tambah(?:kan)?|ditambah(?:kan)?|add|increase)\\s+(?:sebanyak\\s+)?(${QTY_TOKEN_RE})\\b`,
        'i',
      ).exec(text);
      const addBy = parseQtyToken(qtyMatch?.[1]) ?? 1;
      target.quantity = prevQty + addBy;
      narrativeChangeSpec = { deliverable: { ...target }, prevQty, nextQty: target.quantity };
      actionDesc = tr(
        `Increased "${target.name}" quantity: ${prevQty} → ${target.quantity}.`,
        `Jumlah "${target.name}" ditambah: ${prevQty} → ${target.quantity}.`,
      );
    } else {
      return { matched: false, status: 'none' };
    }
  } else if (isAdd && matches.length === 0) {
    // Adding a brand-new deliverable item (e.g., "Tambahkan 2 Poster Promosi" or "Tambah 1 Banner Outlet")
    const addNewRe = new RegExp(
      `(?:tambah(?:kan)?|ditambah(?:kan)?|add)\\s+(?:deliverable\\s+)?(${QTY_TOKEN_RE})\\s+([a-zA-Z0-9][a-zA-Z0-9\\s\\-/]{2,50})`,
      'i',
    );
    const m = addNewRe.exec(text);
    if (!m) return { matched: false, status: 'none' };
    const qty = Math.max(1, parseQtyToken(m[1]) ?? 1);
    const rawName = m[2].replace(/[.,;!?]+$/, '').trim();
    const formattedName = rawName
      .split(/\s+/)
      .map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : w))
      .join(' ');
    const newDeliv: StructuredDeliverable = {
      id: newId(),
      name: formattedName,
      quantity: qty,
      format: inferFormatForNewDeliverable(formattedName),
      specs: 'NEEDS_CONFIRMATION',
      channel: 'TBD',
      deadline: project.proposal.keyDates?.finalDelivery || project.proposal.endDate || '',
      pic: 'TBD',
      status: 'confirmed',
    };
    nextDeliverables.push(newDeliv);
    actionDesc = tr(
      `Added new deliverable: ${qty} ${formattedName}.`,
      `Deliverable baru ditambahkan: ${qty} ${formattedName}.`,
    );
  } else {
    // Unmatched delete/decrease -> ask clarification instead of guessing
    if (existing.length > 0) {
      const candidates = existing.map((m) => `${m.quantity} ${m.name}`);
      const listText = candidates.map((c, idx) => `${idx + 1}. **${c}**`).join('\n');
      return {
        matched: true,
        status: 'clarification_needed',
        candidates,
        clarificationMessage: tr(
          `⚠️ **Clarification required** — no deliverable matched "${text}". Current deliverables:\n\n${listText}\n\nNo changes were applied.`,
          `⚠️ **Klarifikasi diperlukan** — tidak ditemukan deliverable yang cocok dengan "${text}". Deliverable saat ini:\n\n${listText}\n\nBelum ada perubahan yang diterapkan.`,
        ),
      };
    }
    return { matched: false, status: 'none' };
  }

  // Apply synchronized canonical updates (NEVER mutating budget!)
  syncProjectScopeAndDeliverableKpi(project, nextDeliverables);

  // BOUND-02: Inspect & reconcile stale deliverable quantities in narrative fields without blind replacement
  const narrativeRes = narrativeChangeSpec
    ? reconcileStaleDeliverableNarratives(project, narrativeChangeSpec, opts.lang)
    : { audit: [], warnings: [] };
  const updatedNarrativeRefs = narrativeRes.audit.filter((a) => a.action === 'updated');

  const afterSummary = nextDeliverables.map((d) => `${d.quantity} ${d.name}`).join(', ') || '(none)';
  const totalOutputs = totalDeliverableOutputs(nextDeliverables);
  recordCanonicalUserEdit(facts, 'deliverables', beforeSummary, afterSummary, {
    projectId: project.id,
    sessionId: opts.sessionId,
    dataType: 'array',
    source: 'User Deliverable Correction',
    sourceType: 'user_update',
    sourceOfChange: 'user_correction',
    editedBy: 'user',
    now,
  });
  facts.changeLog.push({
    ts: now,
    text: `[User Deliverable Correction] ${actionDesc} Total outputs: ${totalOutputs}. Budget preserved unchanged.${updatedNarrativeRefs.length ? ` Synced ${updatedNarrativeRefs.length} narrative reference(s).` : ''}`,
  });

  const budgetNote = tr(
    `💰 **Budget Protection:** Existing proposal budget was **NOT** modified automatically. If this scope change requires a budget adjustment, please confirm explicitly.`,
    `💰 **Proteksi Anggaran:** Anggaran proposal yang ada **TIDAK** diubah secara otomatis. Jika perubahan scope ini memerlukan penyesuaian estimasi biaya, silakan berikan konfirmasi eksplisit.`,
  );

  return {
    matched: true,
    status: 'applied',
    summary: `${actionDesc} (${tr(`Total deliverables now: ${totalOutputs} outputs across ${nextDeliverables.length} types`, `Total deliverables kini: ${totalOutputs} output pada ${nextDeliverables.length} tipe`)}).`,
    budgetNote,
    changedDeliverable: actionDesc,
    narrativeAudit: narrativeRes.audit,
    narrativeWarnings: narrativeRes.warnings,
  };
}

/* ==================== P0-3: KPI APPROVAL REVOCATION HANDLER ==================== */

export interface KpiRevocationResult {
  matched: boolean;
  status: 'none' | 'applied' | 'clarification_needed';
  summary?: string;
  clarificationMessage?: string;
  revokedKpis?: string[];
  candidates?: string[];
}

const KPI_REVOCATION_RE =
  /(?:\b(?:target\s+)?kpi\b.*(?:belum\s+disetujui|belum\s+disepakati|belum\s+final|perlu\s+dikonfirmasi(?:\s+ulang)?|dibatalkan|dicabut|not\s+(?:yet\s+)?approved|unapproved|pending\s+approval|needs?\s+(?:re-?)?confirmation))|(?:(?:belum\s+menyetujui|batalkan\s+persetujuan|cabut\s+persetujuan|tidak\s+menyetujui|revoke\s+approval|cancel\s+approval|unapprove)\b.*(?:\bkpi\b|\btarget\b|\bsales\b|\bviews?\b|\breservas?i\b|\breservations?\b|\bengagement\b|\breach\b|\bleads?\b|\bconversion\b|\bpenjualan\b))/i;

const KPI_ALL_QUANTIFIER_RE = /\b(semua|seluruh|keseluruhan|all|every)\b/i;

function kpiMatchesInstruction(kpi: Kpi, lowInstruction: string): boolean {
  const kLow = kpi.name.toLowerCase();
  if (lowInstruction.includes(kLow)) return true;

  // Match meaningful domain keywords
  const synonyms: [RegExp, RegExp][] = [
    [/sales|penjualan|omzet|revenue/, /\b(sales|penjualan|omzet|revenue)\b/],
    [/views?|tayangan/, /\b(views?|tayangan)\b/],
    [/reservas?i|reservation|booking|iftar/, /\b(reservas?i|reservations?|booking|iftar|pax)\b/],
    [/engagement|interaksi/, /\b(engagement|interaksi)\b/],
    [/reach|jangkauan/, /\b(reach|jangkauan)\b/],
    [/leads?|prospek/, /\b(leads?|prospek)\b/],
    [/conversion|konversi/, /\b(conversion|konversi)\b/],
  ];
  for (const [kpiRe, instrRe] of synonyms) {
    if (kpiRe.test(kLow) && instrRe.test(lowInstruction)) return true;
  }
  return false;
}

/**
 * Explicit P0-3 KPI Approval Revocation Handler.
 * Downgrades KPI authority from `user_confirmed` to `needs_confirmation` while preserving
 * `kpi.target` (as historical/proposed reference) and `kpi.actual` untouched.
 * NEVER touches budget, deliverables, PIC, or timeline.
 */
export function parseAndApplyKpiRevocation(
  instruction: string,
  project: Project,
  opts: { lang: Lang; now?: string; sessionId?: string },
): KpiRevocationResult {
  const tr = (en: string, id: string) => (opts.lang === 'en' ? en : id);
  const text = instruction.trim();
  const now = opts.now || new Date().toISOString();

  if (!KPI_REVOCATION_RE.test(text)) {
    return { matched: false, status: 'none' };
  }

  const low = text.toLowerCase();
  const facts = ensureCanonicalFacts(project);

  // Candidate revocable KPIs (user-confirmed KPIs; exclude deterministic deliverable/schedule KPIs unless explicitly named)
  const confirmedUserKpis = project.assessment.kpis.filter(
    (k) =>
      k.authority === 'user_confirmed' ||
      (k.status === 'confirmed' && k.authority !== 'deterministic_calculation'),
  );

  if (confirmedUserKpis.length === 0) {
    return {
      matched: true,
      status: 'clarification_needed',
      candidates: [],
      clarificationMessage: tr(
        `ℹ️ There are currently no user-confirmed KPI targets on "${project.name}" to revoke — all KPI targets are already marked as needing confirmation or proposed.`,
        `ℹ️ Saat ini tidak ada target KPI berstatus terkonfirmasi (user-confirmed) pada "${project.name}" yang perlu dicabut — seluruh target KPI sudah berstatus perlu konfirmasi atau usulan.`,
      ),
    };
  }

  const explicitlyNamed = confirmedUserKpis.filter((k) => kpiMatchesInstruction(k, low));
  const revokeAll = KPI_ALL_QUANTIFIER_RE.test(low);

  let targetsToRevoke: Kpi[] = [];
  if (explicitlyNamed.length > 0) {
    targetsToRevoke = explicitlyNamed;
  } else if (revokeAll) {
    targetsToRevoke = confirmedUserKpis;
  } else if (confirmedUserKpis.length === 1) {
    targetsToRevoke = confirmedUserKpis;
  } else {
    // Ambiguous instruction across multiple confirmed KPIs -> ask clarification, zero mutations!
    const candidates = confirmedUserKpis.map(
      (k) => `${k.name}: ${k.target !== undefined ? `${k.target} ${k.unit}` : 'TBD'}`,
    );
    const listText = candidates.map((c, idx) => `${idx + 1}. **${c}**`).join('\n');
    return {
      matched: true,
      status: 'clarification_needed',
      candidates,
      clarificationMessage: tr(
        `⚠️ **Clarification required before revoking KPI approval** — this project has ${confirmedUserKpis.length} confirmed KPI targets:\n\n${listText}\n\nNo KPIs, budget, deliverables, or timeline were modified. Please specify which KPI you want to revoke (e.g., *"Revoke approval for Sales Growth KPI"*) or say *"All KPI targets are not approved yet"*.`,
        `⚠️ **Klarifikasi diperlukan sebelum mencabut persetujuan KPI** — proyek ini memiliki ${confirmedUserKpis.length} target KPI terkonfirmasi:\n\n${listText}\n\nBelum ada perubahan pada KPI, budget, deliverables, maupun jadwal. Mohon sebutkan KPI spesifik yang ingin dicabut persetujuannya (misalnya: *"Batalkan persetujuan KPI Sales Growth"*) atau nyatakan *"Semua target KPI belum disetujui"*.`,
      ),
    };
  }

  const revokedIds = new Set(targetsToRevoke.map((k) => k.id));
  const revokedLabels: string[] = [];

  for (const kpi of project.assessment.kpis) {
    if (!revokedIds.has(kpi.id)) continue;
    const prevAuth = kpi.authority || 'user_confirmed';
    kpi.authority = 'needs_confirmation';
    kpi.status = 'needs_confirmation';
    kpi.confirmedAt = undefined;
    // Preserve kpi.target AND kpi.actual untouched!
    const targetStr = kpi.target !== undefined ? `${kpi.target} ${kpi.unit}`.trim() : 'TBD';
    revokedLabels.push(`${kpi.name} (target referensi: ${targetStr})`);

    // Sync canonical facts.kpiSpecs so finalizeDraftInPlace NEVER re-promotes it to user_confirmed
    if (!facts.kpiSpecs) facts.kpiSpecs = [];
    const matchedSpec = facts.kpiSpecs.find(
      (s) => s.name.toLowerCase() === kpi.name.toLowerCase() || (s.category === kpi.category && s.target === kpi.target),
    );
    if (matchedSpec) {
      matchedSpec.authority = 'needs_confirmation';
      matchedSpec.status = 'needs_confirmation';
    } else {
      facts.kpiSpecs.push({
        name: kpi.name,
        target: kpi.target,
        unit: kpi.unit,
        category: kpi.category || 'business',
        method: kpi.method,
        period: kpi.period,
        pic: kpi.pic,
        authority: 'needs_confirmation',
        status: 'needs_confirmation',
      });
    }

    recordCanonicalUserEdit(
      facts,
      `kpi.authority.${kpi.name}`,
      `${prevAuth} (target: ${targetStr})`,
      `needs_confirmation (target preserved: ${targetStr})`,
      {
        projectId: project.id,
        sessionId: opts.sessionId,
        dataType: 'kpi_authority',
        source: 'User KPI Approval Revocation',
        sourceType: 'user_update',
        sourceOfChange: 'user_correction',
        editedBy: 'user',
        now,
      },
    );
  }

  facts.changeLog.push({
    ts: now,
    text: `[User KPI Approval Revocation] Status diubah menjadi needs_confirmation (target historis dipertahankan, KPI actual & budget tidak diubah): ${revokedLabels.join('; ')}.`,
  });

  return {
    matched: true,
    status: 'applied',
    revokedKpis: revokedLabels,
    summary: tr(
      `Revoked confirmation status to **Needs Confirmation** for: ${revokedLabels.join(', ')}. Previous target values and actual results were preserved; budget, deliverables, PIC, and timeline were not modified.`,
      `Status persetujuan diubah menjadi **Needs Confirmation** untuk: ${revokedLabels.join(', ')}. Nilai target sebelumnya dan hasil aktual tetap dipertahankan; budget, deliverables, PIC, dan timeline tidak diubah.`,
    ),
  };
}

/* ==================== P0 FINAL PATCH: UNSUPPORTED MUTATION GATE ==================== */

export interface UnsupportedMutationCheck {
  unsupported: boolean;
  reasonCode?: 'pic_assignment_unsupported';
  message?: string;
}

const PIC_REASSIGN_RE =
  /\b(pic|penanggung\s*jawab|person\s+in\s+charge|brand\s+pic|pic\s+brand)\b/i;

const PIC_MUTATION_VERB_RE =
  /\b(ganti|diganti|ubah|diubah|pindah(?:kan)?|tetapkan|tunjuk|assign|reassign|change|replace|update|set|jadi|menjadi|ke|to)\b/i;

const SUPPORTED_OTHER_FIELD_RE =
  /\b(strategi|strategy|approach|pendekatan|rationale|background|latar\s+belakang|problem|masalah|objective|tujuan|audience|audiens|outcome|scope|lingkup|swot|budget|anggaran|plafon|kpi|deliverables?|timeline|jadwal|schedule|deadline|milestone)\b/i;

/**
 * Pre-LLM gate that intercepts unsupported conversational mutations (e.g. PIC reassignment in P0)
 * BEFORE calling Gemini Flow B so ZERO unauthorized fields, ZERO changeLog entries, and ZERO
 * IndexedDB writes occur.
 */
export function detectUnsupportedConversationalUpdate(
  instruction: string,
  lang: Lang,
): UnsupportedMutationCheck {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const text = (instruction || '').trim();
  if (!text) return { unsupported: false };

  if (
    PIC_REASSIGN_RE.test(text) &&
    PIC_MUTATION_VERB_RE.test(text) &&
    !SUPPORTED_OTHER_FIELD_RE.test(text)
  ) {
    return {
      unsupported: true,
      reasonCode: 'pic_assignment_unsupported',
      message: tr(
        `⚠️ **No changes were applied** — PIC assignment or reassignment is not currently supported through conversational updates.\n\nNo project fields, strategy, budget, KPIs, deliverables, or changeLog were modified.\n\nPlease update the PIC manually in **Proposal / Planning (Activities)** or **Project Monitoring**.`,
        `⚠️ **Perubahan belum diterapkan** — penugasan atau pergantian PIC belum didukung melalui pembaruan percakapan saat ini.\n\nTidak ada field proyek, strategi, budget, KPI, deliverables, maupun riwayat perubahan (\`changeLog\`) yang diubah.\n\nSilakan perbarui PIC secara manual melalui halaman **Proposal / Planning (Activities)** atau **Project Monitoring**.`,
      ),
    };
  }

  return { unsupported: false };
}
