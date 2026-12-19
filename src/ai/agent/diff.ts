import { Lang, Project, ProjectFacts } from '../../types';

export interface SectionDiffEntry {
  key: 'facts' | 'assessment' | 'timeline' | 'budget' | 'scope' | 'kpi';
  section: string;
  status: 'Updated' | 'No Change';
  changedFields: string[];
  unchangedFields: string[];
  reason: string;
}

export interface UpdateVerificationReport {
  sections: SectionDiffEntry[];
  updatedSections: string[];
  unchangedSections: string[];
  hasAnyChange: boolean;
}

const norm = (v: unknown) => JSON.stringify(v ?? null);

function stableFactsCore(f?: ProjectFacts) {
  if (!f) return {};
  return {
    projectLead: f.projectLead ?? null,
    postProductionPic: f.postProductionPic ?? null,
    assignments: (f.assignments || []).map((a) => ({ name: a.name, brands: a.brands })),
    crewCount: f.crewCount ?? null,
    talents: f.talents || [],
    keyDates: f.keyDates || {},
    shootDays: f.shootDays ?? null,
    deliverable: f.deliverable ?? null,
    deliverables: (f.deliverables || []).map((d) => ({
      name: d.name,
      quantity: d.quantity,
      format: d.format,
      specs: d.specs,
    })),
    deliverablesList: f.deliverablesList || [],
    deliverableNotes: f.deliverableNotes ?? null,
    targetAudience: f.targetAudience ?? null,
    businessContext: f.businessContext ?? null,
    kpiSpecs: (f.kpiSpecs || []).map((k) => ({
      name: k.name,
      target: k.target ?? null,
      unit: k.unit,
      authority: k.authority ?? null,
      status: k.status ?? null,
    })),
    kpiTargetsNote: f.kpiTargetsNote ?? null,
    channels: f.channels || [],
    equipment: f.equipment || [],
    additionalEquipmentCost: f.additionalEquipmentCost ?? null,
    transportCost: f.transportCost ?? null,
    mealPerPersonPerDay: f.mealPerPersonPerDay ?? null,
    mealDays: f.mealDays ?? null,
    budgetCeiling: f.budgetCeiling ?? null,
  };
}

function stableActivities(p: Project) {
  return (p.proposal.activities || []).map((a) => ({
    name: a.name,
    startDate: a.startDate,
    dueDate: a.dueDate,
    durationDays: a.durationDays,
    pic: a.pic,
    scheduleStatus: a.scheduleStatus,
  }));
}

function stableMilestones(p: Project) {
  return (p.proposal.milestones || []).map((m) => ({
    name: m.name,
    date: m.date,
  }));
}

function stableBudget(p: Project) {
  return (p.proposal.budget || []).map((b) => ({
    category: b.category,
    description: b.description,
    amount: b.amount,
    costType: b.costType || 'known',
  }));
}

function stableKpis(p: Project) {
  return (p.assessment.kpis || []).map((k) => ({
    name: k.name,
    target: k.target,
    unit: k.unit,
    category: k.category || '',
    authority: k.authority || '',
    status: k.status || '',
  }));
}

/**
 * Compares a project snapshot BEFORE and AFTER an update operation across every section.
 * Guarantees that Workflow Agent NEVER reports a section as "Updated" unless actual field values changed.
 */
export function verifyProjectUpdates(before: Project, after: Project, lang: Lang): UpdateVerificationReport {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const sections: SectionDiffEntry[] = [];

  // 1. Project Facts
  const bf = stableFactsCore(before.proposal.facts);
  const af = stableFactsCore(after.proposal.facts);
  const factKeys = Object.keys({ ...bf, ...af }) as (keyof typeof bf)[];
  const factChanged: string[] = [];
  const factUnchanged: string[] = [];
  for (const k of factKeys) {
    if (norm(bf[k]) !== norm(af[k])) factChanged.push(String(k));
    else factUnchanged.push(String(k));
  }
  sections.push({
    key: 'facts',
    section: tr('Project Facts', 'Fakta Proyek'),
    status: factChanged.length ? 'Updated' : 'No Change',
    changedFields: factChanged,
    unchangedFields: factUnchanged,
    reason: factChanged.length
      ? tr(`Updated ${factChanged.length} structured fact field(s).`, `${factChanged.length} field fakta terstruktur diperbarui.`)
      : tr('No new or modified project facts in this instruction.', 'Tidak ada fakta proyek baru atau berubah pada instruksi ini.'),
  });

  // 2. Assessment & Strategy
  const assessPairs: [string, unknown, unknown][] = [
    ['background', before.assessment.background, after.assessment.background],
    ['problem', before.assessment.problem, after.assessment.problem],
    ['objective', before.assessment.objective, after.assessment.objective],
    ['audience', before.assessment.audience, after.assessment.audience],
    ['outcome', before.assessment.outcome, after.assessment.outcome],
    ['swot', before.assessment.swot, after.assessment.swot],
    ['approach', before.proposal.approach, after.proposal.approach],
    ['rationale', before.proposal.rationale, after.proposal.rationale],
  ];
  const aChanged = assessPairs.filter(([, b, a]) => norm(b) !== norm(a)).map(([k]) => k);
  const aUnchanged = assessPairs.filter(([, b, a]) => norm(b) === norm(a)).map(([k]) => k);
  sections.push({
    key: 'assessment',
    section: tr('Assessment & Strategy', 'Assessment & Strategi'),
    status: aChanged.length ? 'Updated' : 'No Change',
    changedFields: aChanged,
    unchangedFields: aUnchanged,
    reason: aChanged.length
      ? tr(`Revised assessment/strategy field(s): ${aChanged.join(', ')}.`, `Field assessment/strategi diperbarui: ${aChanged.join(', ')}.`)
      : tr('Background, objective, audience, SWOT, and strategy remain unchanged.', 'Background, objective, audiens, SWOT, dan strategi tidak berubah.'),
  });

  // 3. Timeline
  const tlPairs: [string, unknown, unknown][] = [
    ['startDate', before.proposal.startDate, after.proposal.startDate],
    ['endDate', before.proposal.endDate, after.proposal.endDate],
    ['keyDates', before.proposal.keyDates, after.proposal.keyDates],
    ['scheduleStatus', before.proposal.scheduleStatus, after.proposal.scheduleStatus],
    ['activities', stableActivities(before), stableActivities(after)],
    ['milestones', stableMilestones(before), stableMilestones(after)],
  ];
  const tlChanged = tlPairs.filter(([, b, a]) => norm(b) !== norm(a)).map(([k]) => k);
  const tlUnchanged = tlPairs.filter(([, b, a]) => norm(b) === norm(a)).map(([k]) => k);
  sections.push({
    key: 'timeline',
    section: 'Timeline',
    status: tlChanged.length ? 'Updated' : 'No Change',
    changedFields: tlChanged,
    unchangedFields: tlUnchanged,
    reason: tlChanged.length
      ? tr(`Schedule recalculated (${after.proposal.startDate || 'TBD'} → ${after.proposal.endDate || 'TBD'}).`, `Jadwal diperbarui (${after.proposal.startDate || 'TBD'} → ${after.proposal.endDate || 'TBD'}).`)
      : tr('Start date, completion date, activities, and milestones did not change.', 'Tanggal mulai, selesai, aktivitas, dan milestone tidak berubah.'),
  });

  // 4. Budget
  const bdPairs: [string, unknown, unknown][] = [
    ['budgetItems', stableBudget(before), stableBudget(after)],
    ['budgetCeiling', before.proposal.facts?.budgetCeiling, after.proposal.facts?.budgetCeiling],
  ];
  const bdChanged = bdPairs.filter(([, b, a]) => norm(b) !== norm(a)).map(([k]) => k);
  const bdUnchanged = bdPairs.filter(([, b, a]) => norm(b) === norm(a)).map(([k]) => k);
  sections.push({
    key: 'budget',
    section: 'Budget',
    status: bdChanged.length ? 'Updated' : 'No Change',
    changedFields: bdChanged,
    unchangedFields: bdUnchanged,
    reason: bdChanged.length
      ? tr('Budget line items or ceiling changed.', 'Item anggaran atau budget ceiling diperbarui.')
      : tr('No budget line items, amounts, or ceiling changed.', 'Tidak ada item anggaran, nominal, atau plafon yang berubah.'),
  });

  // 5. Scope
  const scPairs: [string, unknown, unknown][] = [
    ['includedScope', before.assessment.includedScope, after.assessment.includedScope],
    ['excludedScope', before.assessment.excludedScope, after.assessment.excludedScope],
  ];
  const scChanged = scPairs.filter(([, b, a]) => norm(b) !== norm(a)).map(([k]) => k);
  const scUnchanged = scPairs.filter(([, b, a]) => norm(b) === norm(a)).map(([k]) => k);
  sections.push({
    key: 'scope',
    section: 'Scope',
    status: scChanged.length ? 'Updated' : 'No Change',
    changedFields: scChanged,
    unchangedFields: scUnchanged,
    reason: scChanged.length
      ? tr(`Scope updated (${scChanged.join(', ')}).`, `Scope diperbarui (${scChanged.join(', ')}).`)
      : tr('Included and excluded scope remain identical.', 'Included & Excluded Scope tetap sama.'),
  });

  // 6. KPI
  const kpiChanged = norm(stableKpis(before)) !== norm(stableKpis(after)) ? ['kpis'] : [];
  const kpiUnchanged = kpiChanged.length ? [] : ['kpis'];
  sections.push({
    key: 'kpi',
    section: 'KPI',
    status: kpiChanged.length ? 'Updated' : 'No Change',
    changedFields: kpiChanged,
    unchangedFields: kpiUnchanged,
    reason: kpiChanged.length
      ? tr(`KPI definitions or targets changed (${after.assessment.kpis.length} items).`, `Definisi atau target KPI diperbarui (${after.assessment.kpis.length} item).`)
      : tr('No KPI metrics or targets changed.', 'Tidak ada metrik atau target KPI yang berubah.'),
  });

  const updatedSections = sections.filter((s) => s.status === 'Updated').map((s) => s.section);
  const unchangedSections = sections.filter((s) => s.status === 'No Change').map((s) => s.section);

  return {
    sections,
    updatedSections,
    unchangedSections,
    hasAnyChange: updatedSections.length > 0,
  };
}

export function formatUpdateVerification(report: UpdateVerificationReport, lang: Lang): string {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const header = tr('**Verified Update Summary (Before vs After):**', '**Verifikasi Perubahan Aktual (Sebelum vs Sesudah):**');
  const lines = report.sections.map((s) =>
    [
      `Section: ${s.section}`,
      `Status: ${s.status}`,
      `Changed fields: ${s.changedFields.length ? s.changedFields.join(', ') : '—'}`,
      `Reason: ${s.reason}`,
    ].join('\n'),
  );
  return `${header}\n\n${lines.join('\n\n')}`;
}
