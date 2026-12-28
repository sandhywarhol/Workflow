/**
 * Phase 3 — Direct User-Requested Editing Engine
 *
 * Handles explicit, targeted edits on active projects (ARAHKAN, Workflow Agent, or Manual):
 * - Project owner / lead PIC
 * - Activity PIC assignment
 * - Activity deliverable / name adjustment
 * - Project timeline start/end dates
 * - Budget item allocation (validated against approvedBudget / budgetCeiling)
 *
 * Guarantees:
 * - Ambiguous edit instructions return `needs_clarification` (0 mutations).
 * - Edits touching protected ARAHKAN anchors, finalized/approved documents, or exceeding
 *   budget ceiling are automatically staged as `ProposedChangeSet` requiring explicit approval.
 * - Safe direct edits apply through `applyProposedChangeSet`, producing canonical diffs,
 *   Workflow Core preflight revalidation, history entries, and a reversible `AppliedChangeRecord`.
 */
import type { AppliedChangeRecord, Lang, Project, ProposedChangeSet } from '../../types';
import {
  applyProposedChangeSet,
  stageAndValidateChangeSet,
  StageChangeItemInput,
} from './changeProposalEngine';
import { isProjectDocumentFinal } from '../finalApproval/finalApprovalEngine';
import { isApproved } from '../../calc';

export type DirectEditOutcome =
  | { status: 'not_matched' }
  | { status: 'needs_clarification'; question: string }
  | { status: 'staged_for_approval'; proposal: ProposedChangeSet; reason: string }
  | {
      status: 'applied';
      nextProject: Project;
      record: AppliedChangeRecord;
      summary: string;
    };

function parseRpAmount(raw: string): number | undefined {
  const s = raw.trim().toLowerCase().replace(/^rp\.?\s*/i, '');
  const jt = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:juta|jt|m)\b/i);
  if (jt) return Math.round(parseFloat(jt[1].replace(',', '.')) * 1_000_000);
  const rb = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:ribu|rb|k)\b/i);
  if (rb) return Math.round(parseFloat(rb[1].replace(',', '.')) * 1_000);
  const digits = s.replace(/[.,\s]/g, '');
  if (/^\d{4,}$/.test(digits)) return parseInt(digits, 10);
  return undefined;
}

function normalizeIsoDate(raw: string): string | undefined {
  const m = raw.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return undefined;
}

/**
 * Attempts to parse and execute an explicit direct edit on the active project.
 * Never mutates `project` in place.
 */
export function tryDirectProjectEdit(
  project: Project,
  instruction: string,
  lang: Lang = 'id',
): DirectEditOutcome {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const trimmed = instruction.trim();
  const items: StageChangeItemInput[] = [];
  let title = '';

  // 1. Project Owner / Project Lead PIC edit
  const ownerMatch = trimmed.match(
    /(?:ubah|ganti|set|tetapkan|update|change)\s+(?:project\s+lead|owner(?:\s+proyek)?|pic\s+(?:utama|proyek|brand)|penanggung\s+jawab\s+proyek)(?:\s+(?:proyek\s+ini|untuk\s+brand\s+ini|brand\s+ini))?\s+(?:menjadi|ke|jadi|to|=|:)\s+([A-Za-z][A-Za-z0-9 .'-]{1,45})/i,
  );
  if (ownerMatch) {
    const newOwner = ownerMatch[1].replace(/[.,;!?]+$/, '').trim();
    title = tr(`Update Project Lead / Owner to ${newOwner}`, `Ubah Project Lead / Owner menjadi ${newOwner}`);
    items.push({
      section: 'team',
      fieldPath: 'owner',
      label: tr('Project Lead / Owner', 'Project Lead / Owner'),
      afterValue: newOwner,
      reason: tr('Explicit user-requested owner/PIC update.', 'Permintaan langsung pengguna untuk memperbarui Project Lead / Owner.'),
      evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
      expectedImpact: tr('Updates project accountability owner across proposal and monitoring.', 'Memperbarui penanggung jawab utama proyek di proposal dan monitoring.'),
    });
  }

  // 2. Activity PIC edit (e.g. "Ganti PIC Shooting menjadi Andi" or "Set PIC untuk Hero Video Shooting ke Rina")
  if (items.length === 0 && /\bpic\b/i.test(trimmed) && /\b(ubah|ganti|set|assign|tetapkan|update|change)\b/i.test(trimmed)) {
    const actPicMatch = trimmed.match(
      /(?:ubah|ganti|set|assign|tetapkan|update|change)\s+pic\s+(?:(?:untuk|aktivitas|activity|tugas|task)\s+)?(.+?)\s+(?:menjadi|ke|jadi|to|=|:)\s+([A-Za-z][A-Za-z0-9 .'-]{1,45})/i,
    );
    const acts = project.proposal?.activities || [];
    if (!actPicMatch) {
      return {
        status: 'needs_clarification',
        question: tr(
          `Which activity or role should the PIC change apply to, and who is the new PIC? Available activities: ${acts.map((a) => a.name).join(', ') || '(none)'}.`,
          `Aktivitas atau peran mana yang ingin diubah PIC-nya, dan siapa nama PIC barunya? Aktivitas tersedia: ${acts.map((a) => a.name).join(', ') || '(belum ada)'}.`,
        ),
      };
    }
    const targetQuery = actPicMatch[1].replace(/^(?:untuk|aktivitas|activity|tugas|task)\s+/i, '').trim().toLowerCase();
    const newPic = actPicMatch[2].replace(/[.,;!?]+$/, '').trim();
    const matched = acts.filter((a) => a.name.toLowerCase().includes(targetQuery) || targetQuery.includes(a.name.toLowerCase()));

    if (matched.length === 0) {
      return {
        status: 'needs_clarification',
        question: tr(
          `I couldn't find an activity matching "${actPicMatch[1].trim()}" in "${project.name}". Available activities: ${acts.map((a) => a.name).join(', ') || '(none)'}.`,
          `Saya tidak menemukan aktivitas yang cocok dengan "${actPicMatch[1].trim()}" di proyek "${project.name}". Aktivitas tersedia: ${acts.map((a) => a.name).join(', ') || '(belum ada)'}.`,
        ),
      };
    }
    if (matched.length > 1) {
      return {
        status: 'needs_clarification',
        question: tr(
          `Multiple activities match "${actPicMatch[1].trim()}": ${matched.map((a) => `"${a.name}"`).join(', ')}. Please specify which one should be assigned to ${newPic}.`,
          `Ada beberapa aktivitas yang cocok dengan "${actPicMatch[1].trim()}": ${matched.map((a) => `"${a.name}"`).join(', ')}. Mohon sebutkan aktivitas mana yang ingin ditugaskan ke ${newPic}.`,
        ),
      };
    }
    const act = matched[0];
    title = tr(`Assign PIC "${newPic}" to "${act.name}"`, `Tetapkan PIC "${newPic}" untuk "${act.name}"`);
    items.push({
      section: 'activities',
      fieldPath: `proposal.activities[id=${act.id}].pic`,
      label: `PIC — ${act.name}`,
      afterValue: newPic,
      reason: tr('Explicit user-requested PIC assignment.', 'Penugasan PIC berdasarkan instruksi langsung pengguna.'),
      evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
      expectedImpact: tr('Resolves PIC assignment in both proposal plan and execution tracking.', 'Menetapkan PIC pada rencana proposal sekaligus pelacakan eksekusi.'),
    });
  }

  // 3. Project Timeline Start / End Date edit
  if (items.length === 0 && /\b(tanggal\s+(?:mulai|selesai)|start\s+date|end\s+date|deadline)\b/i.test(trimmed) && /\b(ubah|ganti|geser|pindah|set|update|change|move)\b/i.test(trimmed)) {
    const iso = normalizeIsoDate(trimmed);
    if (!iso) {
      return {
        status: 'needs_clarification',
        question: tr(
          'Please provide the exact date in YYYY-MM-DD format (e.g., 2027-02-01) so I can update the project timeline accurately.',
          'Mohon sebutkan tanggal pastinya dalam format YYYY-MM-DD (misal 2027-02-01) agar saya dapat memperbarui timeline proyek dengan akurat.',
        ),
      };
    }
    const isStart = /\b(mulai|start)\b/i.test(trimmed) && !/\b(selesai|end|deadline)\b/i.test(trimmed);
    const isEnd = /\b(selesai|end|deadline)\b/i.test(trimmed);
    if (isStart) {
      title = tr(`Update Project Start Date to ${iso}`, `Ubah Tanggal Mulai Proyek menjadi ${iso}`);
      items.push({
        section: 'timeline',
        fieldPath: 'proposal.startDate',
        label: tr('Project Start Date', 'Tanggal Mulai Proyek'),
        afterValue: iso,
        reason: tr('Explicit user-requested timeline start adjustment.', 'Penyesuaian tanggal mulai proyek sesuai instruksi pengguna.'),
        evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
        expectedImpact: tr('Updates canonical start date across proposal and project schedule.', 'Memperbarui tanggal mulai kanonis di proposal dan jadwal proyek.'),
      });
    } else if (isEnd) {
      title = tr(`Update Project End Date to ${iso}`, `Ubah Tanggal Selesai Proyek menjadi ${iso}`);
      items.push({
        section: 'timeline',
        fieldPath: 'proposal.endDate',
        label: tr('Project End Date', 'Tanggal Selesai Proyek'),
        afterValue: iso,
        reason: tr('Explicit user-requested timeline end/deadline adjustment.', 'Penyesuaian tanggal selesai/deadline proyek sesuai instruksi pengguna.'),
        evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
        expectedImpact: tr('Updates canonical end date across proposal and project schedule.', 'Memperbarui tanggal selesai kanonis di proposal dan jadwal proyek.'),
      });
    }
  }

  // 4. Budget item amount update within approved constraints
  if (items.length === 0 && /\b(budget|anggaran|biaya)\b/i.test(trimmed) && /\b(ubah|ganti|sesuaikan|set|update|change|adjust)\b/i.test(trimmed)) {
    const bMatch = trimmed.match(
      /(?:ubah|ganti|sesuaikan|set|update|change|adjust)\s+(?:budget|anggaran|biaya)\s+(?:pos\s+|item\s+|kategori\s+)?(.+?)\s+(?:menjadi|ke|jadi|to|=|:)\s+(rp\.?\s*[\d.,]+(?:\s*(?:juta|jt|ribu|rb|k|m))?|[\d.,]+\s*(?:juta|jt|ribu|rb|k|m))/i,
    );
    const budgetList = project.proposal?.budget || [];
    if (!bMatch) {
      return {
        status: 'needs_clarification',
        question: tr(
          `Please specify which budget item and the exact new amount (e.g., "Update Production budget to Rp15,000,000"). Existing items: ${budgetList.map((b) => `${b.category}: ${b.description}`).join('; ') || '(none)'}.`,
          `Mohon sebutkan pos anggaran mana dan nominal barunya secara spesifik (misal "Ubah budget Production menjadi Rp15.000.000"). Pos tersedia: ${budgetList.map((b) => `${b.category}: ${b.description}`).join('; ') || '(belum ada)'}.`,
        ),
      };
    }
    const query = bMatch[1].trim().toLowerCase();
    const newAmount = parseRpAmount(bMatch[2]);
    if (newAmount == null || newAmount < 0) {
      return {
        status: 'needs_clarification',
        question: tr(
          `I couldn't parse a valid numeric budget amount from "${bMatch[2]}". Please provide a clear amount (e.g., Rp15.000.000).`,
          `Nominal anggaran "${bMatch[2]}" belum terbaca jelas. Mohon sebutkan nominal yang pasti (misal Rp15.000.000).`,
        ),
      };
    }
    const matched = budgetList.filter(
      (b) =>
        b.category.toLowerCase().includes(query) ||
        b.description.toLowerCase().includes(query) ||
        query.includes(b.category.toLowerCase()),
    );
    if (matched.length === 0) {
      return {
        status: 'needs_clarification',
        question: tr(
          `No budget item matched "${bMatch[1].trim()}". Existing items: ${budgetList.map((b) => `${b.category} (${b.description})`).join('; ') || '(none)'}.`,
          `Tidak ada pos anggaran yang cocok dengan "${bMatch[1].trim()}". Pos tersedia: ${budgetList.map((b) => `${b.category} (${b.description})`).join('; ') || '(belum ada)'}.`,
        ),
      };
    }
    if (matched.length > 1) {
      return {
        status: 'needs_clarification',
        question: tr(
          `Multiple budget items matched "${bMatch[1].trim()}": ${matched.map((b) => `${b.category} — ${b.description}`).join('; ')}. Please specify which item to update.`,
          `Beberapa pos anggaran cocok dengan "${bMatch[1].trim()}": ${matched.map((b) => `${b.category} — ${b.description}`).join('; ')}. Mohon sebutkan pos yang spesifik.`,
        ),
      };
    }
    const targetBudget = matched[0];
    title = tr(
      `Update Budget "${targetBudget.description}" to Rp ${newAmount.toLocaleString('id-ID')}`,
      `Ubah Anggaran "${targetBudget.description}" menjadi Rp ${newAmount.toLocaleString('id-ID')}`,
    );
    items.push({
      section: 'budget',
      fieldPath: `proposal.budget[id=${targetBudget.id}].amount`,
      label: `${tr('Budget', 'Anggaran')} — ${targetBudget.category}: ${targetBudget.description}`,
      afterValue: newAmount,
      reason: tr('Explicit user-requested budget reallocation.', 'Penyesuaian alokasi anggaran sesuai permintaan pengguna.'),
      evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
      expectedImpact: tr('Recalculates total proposed budget and checks against ceiling/approved limit.', 'Menghitung ulang total anggaran dan memeriksa kesesuaian dengan plafon/batas disetujui.'),
    });
  }

  // 5. Activity deliverable / description update
  if (items.length === 0 && /\b(deliverable|deskripsi)\b/i.test(trimmed) && /\b(aktivitas|activity|tugas|task)\b/i.test(trimmed) && /\b(ubah|ganti|revisi|update|change|revise)\b/i.test(trimmed)) {
    const m = trimmed.match(
      /(?:ubah|ganti|revisi|update|change|revise)\s+(?:deliverable|deskripsi)\s+(?:aktivitas|activity|tugas|task)\s+(.+?)\s+(?:menjadi|ke|jadi|to|=|:)\s+(.+)/i,
    );
    const acts = project.proposal?.activities || [];
    if (m) {
      const q = m[1].trim().toLowerCase();
      const val = m[2].replace(/[.;]+$/, '').trim();
      const matched = acts.filter((a) => a.name.toLowerCase().includes(q) || q.includes(a.name.toLowerCase()));
      if (matched.length === 1) {
        const act = matched[0];
        title = tr(`Update deliverable for "${act.name}"`, `Ubah deliverable aktivitas "${act.name}"`);
        items.push({
          section: 'activities',
          fieldPath: `proposal.activities[id=${act.id}].deliverable`,
          label: `Deliverable — ${act.name}`,
          afterValue: val,
          reason: tr('Explicit user-requested activity deliverable revision.', 'Revisi deliverable aktivitas sesuai instruksi pengguna.'),
          evidence: `User instruction: "${trimmed.slice(0, 120)}"`,
          expectedImpact: tr('Updates activity output definition in proposal and execution tracker.', 'Memperbarui definisi output aktivitas di proposal dan pelacakan eksekusi.'),
        });
      } else if (matched.length > 1) {
        return {
          status: 'needs_clarification',
          question: tr(
            `Multiple activities match "${m[1].trim()}": ${matched.map((a) => a.name).join(', ')}. Please specify one.`,
            `Beberapa aktivitas cocok dengan "${m[1].trim()}": ${matched.map((a) => a.name).join(', ')}. Mohon sebutkan salah satunya.`,
          ),
        };
      }
    }
  }

  if (items.length === 0) return { status: 'not_matched' };

  // Stage and validate on clone first
  const staged = stageAndValidateChangeSet({
    project,
    kind: 'direct_edit',
    title,
    summary: tr(
      `Direct edit prepared for "${project.name}" (${items.length} field).`,
      `Perubahan langsung disiapkan untuk "${project.name}" (${items.length} field).`,
    ),
    items,
    lang,
  });

  if (staged.items.length === 0) {
    return { status: 'not_matched' };
  }

  // Check governance gates: if ARAHKAN anchor, finalized/approved doc, or budget over ceiling -> stage for explicit approval!
  const nextTotal = staged.items.some((i) => i.section === 'budget')
    ? (project.proposal?.budget || []).reduce((sum, b) => {
        const edit = staged.items.find((it) => it.fieldPath === `proposal.budget[id=${b.id}].amount`);
        return sum + (edit ? Number(edit.afterValue) : Number(b.amount) || 0);
      }, 0)
    : 0;
  const ceiling = project.approvedBudget ?? project.proposal?.facts?.budgetCeiling;
  const exceedsBudget = Boolean(ceiling && ceiling > 0 && nextTotal > ceiling);

  if (staged.requiresArahkanOverride || isProjectDocumentFinal(project) || isApproved(project) || exceedsBudget) {
    const reasons: string[] = [];
    if (staged.requiresArahkanOverride) reasons.push(tr('touches protected ARAHKAN strategic anchor', 'menyentuh jangkar strategis ARAHKAN yang dilindungi'));
    if (isProjectDocumentFinal(project) || isApproved(project)) reasons.push(tr('project is Approved/Finalized', 'proyek sudah berstatus Disetujui/Final'));
    if (exceedsBudget) reasons.push(tr(`budget exceeds approved/ceiling limit (Rp ${ceiling!.toLocaleString('id-ID')})`, `anggaran melebihi batas disetujui/plafon (Rp ${ceiling!.toLocaleString('id-ID')})`));
    return {
      status: 'staged_for_approval',
      proposal: staged,
      reason: tr(
        `This change requires your explicit approval before applying because: ${reasons.join('; ')}.`,
        `Perubahan ini memerlukan persetujuan eksplisit Anda sebelum diterapkan karena: ${reasons.join('; ')}.`,
      ),
    };
  }

  // Safe direct edit -> apply immediately with full verification, history, and rollback record
  const applied = applyProposedChangeSet(project, staged, { lang });
  if (!applied.ok || !applied.nextProject || !applied.record) {
    return {
      status: 'staged_for_approval',
      proposal: staged,
      reason: applied.error || tr('Explicit confirmation required.', 'Konfirmasi eksplisit diperlukan.'),
    };
  }

  const diffLines = applied.record.fieldSnapshots
    .map((s) => `• **${s.label}**: \`${s.beforeDisplay}\` → \`${s.afterDisplay}\``)
    .join('\n');

  return {
    status: 'applied',
    nextProject: applied.nextProject,
    record: applied.record,
    summary: tr(
      `✅ **Direct edit applied** to "${project.name}":\n${diffLines}\n\nWorkflow Core validation re-run automatically. You can click **Undo Changes** below if you want to revert safely.`,
      `✅ **Perubahan langsung diterapkan** pada "${project.name}":\n${diffLines}\n\nValidasi Workflow Core dijalankan ulang otomatis. Anda dapat menekan **Undo Perubahan** di bawah jika ingin mengembalikan dengan aman.`,
    ),
  };
}
