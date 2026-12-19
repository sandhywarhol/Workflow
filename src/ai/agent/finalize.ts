import {
  Assessment,
  DataAuthorityLevel,
  DataStatus,
  Kpi,
  KpiCategory,
  KpiGroup,
  Milestone,
  PlanActivity,
  PreflightReport,
  Priority,
  ProjectFacts,
  Proposal,
  RiskRegisterItem,
  ScheduleConfig,
  StructuredDeliverable,
  TeamRoleSpec,
  TimelineGap,
  TimelineGapKind,
  UnconfirmedPicItem,
} from '../../types';
import {
  areKpisSemanticallyEquivalent,
  classifyTeamRoleCategory,
  deriveFactConflicts,
  dayName,
  findDates,
  hasStructuredFacts,
  normalizeDeliverables,
  totalDeliverableOutputs,
} from './facts';
import { mergeBudget } from './budget';
import { isFieldManuallyEditedByUser } from './canonicalFacts';
import { runPreflight, scopeConflicts } from './preflight';
import { ConstrainedTask, scheduleConstrained } from '../scheduler/constrained';
import {
  countCalendarDays,
  countWorkingDays,
  nextWorkingDay,
  prevWorkingDay,
  resolveScheduleConfig,
} from '../scheduler/engine';
import { addDays, daysBetween } from '../../calc';
import { INDONESIA_HOLIDAYS } from '../../holidays-id';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

export interface DraftLike {
  name?: string;
  department?: string;
  owner?: string;
  priority?: Priority;
  assessment: Assessment;
  proposal: Proposal;
}

const ROLE_RE: [string, RegExp][] = [
  ['delivery', /final\s+asset|serah\s+terima|handover|asset\s+delivery|materi\s+siap/i],
  ['post', /post[- ]?prod|editing|pasca[- ]?prod|pasca|\bedit\b/i],
  ['review', /review|approval|revisi|persetujuan/i],
  ['distribution', /campaign\s*distribut|distribusi\s*(?:kampanye|konten|materi)|campaign\s*rollout|penayangan\s*kampanye/i],
  ['publish', /publish|publikasi|distribusi|launch|tayang|upload|posting/i],
  ['prep', /pre[- ]?prod|pra[- ]?prod|persiapan|brainstorm|riset|research|konsep|script|naskah|planning|perencanaan|kick[- ]?off/i],
  ['shoot', /shoot|syuting|produksi|production|pengambilan/i],
];
export const roleOf = (name: string) => ROLE_RE.find(([, re]) => re.test(name))?.[0] ?? 'extra';

function extractDistributionWindow(
  pr: Proposal,
  srcDist: PlanActivity | undefined,
  refDate: string,
): { start: string; end: string } | undefined {
  if (srcDist?.startDate && srcDist?.dueDate && srcDist.dueDate > srcDist.startDate) {
    return { start: srcDist.startDate, end: srcDist.dueDate };
  }
  const refYear = Number(refDate.slice(0, 4)) || new Date().getFullYear();
  const lines = (pr.approach || '').split(/\n+/);
  for (const line of lines) {
    if (/(?:jangan|tanpa|tidak|bukan|no|without|exclude)\s+(?:menambahkan\s+)?(?:distribusi|distribution|kampanye|campaign)/i.test(line)) {
      continue;
    }
    if (/(?:distribusi|distribution|rollout|tayang|penayangan|content\s*calendar|kalender\s*konten)/i.test(line)) {
      const dates = findDates(line, refYear).sort();
      if (dates.length >= 2 && dates[dates.length - 1] > dates[0]) {
        return { start: dates[0], end: dates[dates.length - 1] };
      }
    }
  }
  return undefined;
}

function classifyKpiBaselineProfile(kp: Pick<Kpi, 'name' | 'category'>): {
  needsBaseline: boolean;
  needsOrganicPaidSplit: boolean;
} {
  const n = kp.name.toLowerCase();
  const isCostOrEfficiency = /\b(cac|cpl|cpa|cpc|cpm|roas|roi|cost\s*per|biaya\s*per|efficiency)\b/i.test(n);
  if (isCostOrEfficiency) {
    return { needsBaseline: false, needsOrganicPaidSplit: false };
  }
  const needsBaseline = /\b(growth|pertumbuhan|retention|retensi|repeat\s*purchase|churn|lift|peningkatan)\b/i.test(n);
  const needsOrganicPaidSplit = /\b(views|tayangan|impressions|reach|jangkauan|traffic|kunjungan|leads|mql|sql)\b/i.test(n);
  return { needsBaseline, needsOrganicPaidSplit };
}

function requiresVisualShooting(f: ProjectFacts, pr: Proposal, srcHasPhysicalShoot: boolean): boolean {
  const k = f.keyDates;
  if (srcHasPhysicalShoot) return true;
  if (k.shootStart || k.shootEnd || f.shootDays || f.crewCount || f.talents.length > 0 || f.equipment.length > 0) {
    return true;
  }
  const delivs = pr.deliverables || [];
  if (
    delivs.some(
      (d) =>
        /\b(photo|foto|jpeg|jpg)\b/i.test(d.format || '') ||
        /\b(shoot|syuting|filming|photography|foto|menu\s*photo|portrait|corporate\s*profile|company\s*profile|tvc|hero\s*video|short\s*video|ugc\s*video|promo\s*reels?|reels|interview\s*footage)\b/i.test(
          d.name,
        ),
    )
  ) {
    return true;
  }
  if (/\b(shoot|syuting|pengambilan\s+gambar|photography|fotografi|video\s*production|produksi\s+foto)\b/i.test(`${f.creativeDirection || ''} ${f.productSummary || ''}`)) {
    return true;
  }
  return false;
}

export function isNonMarketingProductionService(f: ProjectFacts, a: Assessment, pr: Proposal): boolean {
  const corpus = [
    a.background,
    a.objective,
    a.outcome,
    pr.approach,
    ...(f.notes || []).map((n) => n.text),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/bukan\s+kampanye|not\s+a\s+(?:marketing|sales|performance)\s+campaign|jangan\s+(?:menambahkan|memaksakan)\s+(?:distribusi\s+kampanye|kpi\s+performance\s+marketing)/i.test(corpus)) {
    return true;
  }
  const isProdService = /\b(corporate\s+profile|company\s+profile|jasa\s+produksi|production\s+house|executive\s+photography|dokumentasi\s+acara|event\s+documentation)\b/i.test(corpus);
  const hasMarketingGoal = /\b(penjualan|sales\s+growth|roas|cac|mql|sql|lead\s+gen|store\s+traffic|reservasi|conversion\s+rate|repeat\s+purchase|paid\s+ads)\b/i.test(corpus);
  return isProdService && !hasMarketingGoal;
}

function isDeliverableOutputCountKpi(kp: Pick<Kpi, 'name' | 'category' | 'unit' | 'target'>): boolean {
  if (kp.category !== 'deliverable') return false;
  const u = String(kp.unit || '').trim().toLowerCase();
  const n = String(kp.name || '').trim().toLowerCase();
  if (u === '%' || u === 'percent' || u === 'persen' || u === 'hari' || u === 'days' || u === 'views' || u === 'impressions') {
    return false;
  }
  if (/ketepatan\s*waktu|on[- ]?time|timeliness|views|impressions|engagement\s*rate|conversion\s*rate|click\s*rate/i.test(n)) {
    return false;
  }
  return true;
}

function classifyKpi(k: Kpi): KpiCategory | undefined {
  if (k.category) return k.category;
  const n = k.name.toLowerCase();
  if (/\b(deliverable|output|jumlah|video|durasi|reels|foto|photograph\w*|portraits?|footage|segments?|master\s+assets?|story|poster|menu\s+insert|aset|materi|konten\s+terbit|episodes?|slides?|whitepapers?|walkthrough|posm)\b/.test(n)) return 'deliverable';
  if (/\b(views?|reach|impressions?|awareness|jangkauan|tayang|accounts?)\b/.test(n)) return 'awareness';
  if (/\b(engagement|likes?|comments?|shares?|retention|interaksi)\b/.test(n)) return 'engagement';
  if (/\b(leads?|inquir\w*|konversi|conversion|sales|penjualan|porsi|growth|revenue|omzet|kolaborasi|partnership|reservasi|booking|pre[- ]?order|mql|sql|roas|cac)\b/.test(n)) return 'business';
  if (/\b(publish|channel|distribusi|platform|upload)\b/.test(n)) return 'distribution';
  if (/\b(shoot\w*|syuting|produksi|jadwal|tepat\s*waktu|on[- ]?time|budget|anggaran)\b/.test(n)) return 'production';
  return undefined;
}

/**
 * Executive 5-group KPI classification (Business, Marketing, Conversion, Operational, Deliverable).
 * Preserves legacy `Kpi.category` intact for backward compatibility.
 */
export function classifyKpiGroup(k: Kpi): KpiGroup {
  if (k.kpiGroup) return k.kpiGroup;
  const n = (k.name || '').toLowerCase();
  const cat = k.category || classifyKpi(k);
  if (cat === 'deliverable') return 'deliverable';
  if (
    /\b(reservasi|reservations?|bookings?|pre[- ]?orders?|leads?|inquir(?:y|ies)|konversi|conversions?|ctr|click[- ]?through|whatsapp|dm|redeem|vouchers?|signups?|sign[- ]?ups?|registrasi|orders?)\b/.test(
      n,
    )
  ) {
    return 'conversion';
  }
  if (
    cat === 'production' ||
    /\b(jadwal|on[- ]?time|tepat\s*waktu|budget|anggaran|qc|quality\s*control|revisi|workflow|sla|produksi|shooting|syuting)\b/.test(n)
  ) {
    return 'operational';
  }
  if (cat === 'business' || /\b(sales|penjualan|omzet|revenue|growth|porsi|profit|roi|roas|aov|transaksi|basket)\b/.test(n)) {
    return 'business';
  }
  return 'marketing';
}

function estimateScopePrepDays(deliverables: StructuredDeliverable[] | undefined): number {
  const types = deliverables?.length || 0;
  const outputs = totalDeliverableOutputs(deliverables);
  if (types >= 4 || outputs >= 12) return 3;
  return 2;
}

function estimateScopeShootDays(deliverables: StructuredDeliverable[] | undefined, userShootDays?: number): number {
  if (userShootDays !== undefined && userShootDays >= 1) return userShootDays;
  if (!deliverables?.length) return 2;
  const hasVideo = deliverables.some((d) => /video|reels|tiktok|short/i.test(`${d.name} ${d.format}`));
  const hasPhoto = deliverables.some((d) => /photo|foto/i.test(`${d.name} ${d.format}`));
  const visualOutputs = deliverables
    .filter((d) => /video|reels|tiktok|short|photo|foto/i.test(`${d.name} ${d.format}`))
    .reduce((sum, d) => sum + Math.max(1, d.quantity || 1), 0);
  if (hasVideo && hasPhoto && visualOutputs >= 8) return 3;
  if (hasVideo || hasPhoto) return 2;
  return 1;
}

function estimateScopePostDays(deliverables: StructuredDeliverable[] | undefined, fallbackDur: number): number {
  if (!deliverables?.length) return fallbackDur;
  let wd = 0;
  for (const d of deliverables) {
    const qty = Math.max(1, d.quantity || 1);
    const nm = `${d.name} ${d.format}`.toLowerCase();
    if (/hero\s+video/.test(nm)) wd += qty * 3;
    else if (/short|reels|tiktok|video/.test(nm)) wd += Math.max(2, qty);
    else if (/photo|foto/.test(nm)) wd += Math.max(1, Math.ceil(qty / 4));
    else if (/story|stories/.test(nm)) wd += Math.max(1, Math.ceil(qty / 5));
    else if (/poster|menu\s+insert|print|flyer|banner/.test(nm)) wd += Math.max(1, Math.ceil(qty / 2));
    else wd += 1;
  }
  return Math.max(2, Math.min(15, wd));
}

function getHolidaysInRange(startIso: string, endIso: string, cfg: ScheduleConfig, lang: 'id' | 'en'): { date: string; name: string }[] {
  if (!startIso || !endIso || endIso < startIso) return [];
  const list: { date: string; name: string }[] = [];
  if (cfg.respectPublicHolidays) {
    for (const h of INDONESIA_HOLIDAYS) {
      if (h.date >= startIso && h.date <= endIso && (h.kind === 'holiday' || (h.kind === 'cuti' && cfg.includeCutiBersama))) {
        list.push({ date: h.date, name: lang === 'en' ? h.nameEn : h.nameId });
      }
    }
  }
  for (const ch of cfg.customHolidays || []) {
    if (ch >= startIso && ch <= endIso && !list.some((x) => x.date === ch)) {
      list.push({ date: ch, name: lang === 'en' ? 'Custom Holiday' : 'Hari Libur Khusus' });
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

function classifyTimelineGaps(activities: PlanActivity[], cfg: ScheduleConfig, lang: 'id' | 'en'): TimelineGap[] {
  const sorted = activities.slice().sort((a, b) => a.startDate.localeCompare(b.startDate) || a.dueDate.localeCompare(b.dueDate));
  const gaps: TimelineGap[] = [];
  const T = (en: string, id: string) => (lang === 'en' ? en : id);

  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    if (!prev.dueDate || !next.startDate) continue;
    const diff = daysBetween(prev.dueDate, next.startDate);
    if (diff <= 1) continue; // consecutive or overlapping

    const gapStart = addDays(prev.dueDate, 1);
    const gapEnd = addDays(next.startDate, -1);
    const calendarDays = countCalendarDays(gapStart, gapEnd);
    const workingDays = countWorkingDays(gapStart, gapEnd, cfg);
    const holidays = getHolidaysInRange(gapStart, gapEnd, cfg, lang);
    const holidayLabels = holidays.map((h) => `${h.date} (${h.name})`);

    let kind: TimelineGapKind;
    let reason: string;

    if (holidays.length > 0 && workingDays === 0) {
      kind = 'holiday_break';
      reason = T(
        `Public holiday break (${holidayLabels.join(', ')}) between "${prev.name}" and "${next.name}".`,
        `Libur nasional (${holidayLabels.join(', ')}) di antara "${prev.name}" dan "${next.name}".`,
      );
    } else if (workingDays === 0) {
      kind = 'scheduled_idle_period';
      reason = T(
        `Non-working weekend days (${calendarDays} calendar days) between "${prev.name}" and "${next.name}".`,
        `Akhir pekan / hari non-kerja (${calendarDays} hari kalender) di antara "${prev.name}" dan "${next.name}".`,
      );
    } else if (next.isApprovalOrReview) {
      kind = 'approval_period';
      reason = T(
        `Stakeholder review scheduling & approval preparation (${workingDays} working days${holidayLabels.length ? `, incl. ${holidayLabels.join(', ')}` : ''}) before "${next.name}".`,
        `Periode persiapan & antrean review stakeholder (${workingDays} hari kerja${holidayLabels.length ? `, termasuk ${holidayLabels.join(', ')}` : ''}) sebelum "${next.name}".`,
      );
    } else if (/final\s+asset\s+delivery|handover|serah\s+terima/i.test(next.name) && prev.isApprovalOrReview) {
      kind = 'buffer';
      reason = T(
        `Revision, final QC, and packaging contingency buffer (${workingDays} working days${holidayLabels.length ? `, incl. ${holidayLabels.join(', ')}` : ''}) before fixed Final Asset Delivery (${next.startDate}).`,
        `Buffer revisi, QC final, dan pengemasan aset (${workingDays} hari kerja${holidayLabels.length ? `, termasuk ${holidayLabels.join(', ')}` : ''}) sebelum Final Asset Delivery tetap (${next.startDate}).`,
      );
    } else if (/publish|launch/i.test(next.name)) {
      kind = 'waiting_period';
      reason = T(
        `Pre-launch waiting & staging period (${workingDays} working days: social scheduling & outlet print placement) ahead of fixed Launch/Publish (${next.startDate}).`,
        `Waiting period & pre-launch staging (${workingDays} hari kerja: penjadwalan media sosial & pemasangan materi cetak outlet) menjelang tanggal Launch/Publish tetap (${next.startDate}).`,
      );
    } else if (holidays.length > 0) {
      kind = 'holiday_break';
      reason = T(
        `Holiday & transition window (${workingDays} working days, incl. ${holidayLabels.join(', ')}) before "${next.name}".`,
        `Jeda libur & transisi (${workingDays} hari kerja, termasuk ${holidayLabels.join(', ')}) sebelum "${next.name}".`,
      );
    } else {
      kind = 'waiting_period';
      reason = T(
        `Scheduled waiting window (${workingDays} working days) awaiting fixed start of "${next.name}" (${next.startDate}).`,
        `Jeda menunggu terjadwal (${workingDays} hari kerja) menuju tanggal mulai tetap "${next.name}" (${next.startDate}).`,
      );
    }

    gaps.push({
      id: `gap-${i + 1}`,
      startDate: gapStart,
      endDate: gapEnd,
      calendarDays,
      workingDays,
      afterActivityId: prev.id,
      afterActivity: prev.name,
      beforeActivityId: next.id,
      beforeActivity: next.name,
      kind,
      reason,
      holidays: holidayLabels.length ? holidayLabels : undefined,
    });
  }
  return gaps;
}

function defaultRoleResponsibility(role: string, category: TeamRoleSpec['category'], lang: 'id' | 'en'): string {
  const r = role.toLowerCase();
  const T = (en: string, id: string) => (lang === 'en' ? en : id);
  if (category === 'owner' || /project\s*owner|management|sponsor/.test(r)) {
    return T('Executive sponsor, budget approval, and final business sign-off.', 'Sponsor proyek, persetujuan anggaran, dan sign-off bisnis akhir.');
  }
  if (category === 'lead' || /project\s*lead/.test(r)) {
    return T(
      'Overall project planning, cross-team coordination, schedule & budget control, and creative quality direction.',
      'Perencanaan menyeluruh, koordinasi lintas tim, kontrol jadwal & anggaran, serta arahan kualitas kreatif.',
    );
  }
  if (category === 'brand_pic' || /brand\s*pic|product\s*coord/.test(r)) {
    return T(
      'Brand alignment, product/outlet readiness coordination, stakeholder review liaison, and brand sign-off.',
      'Penyelarasan brand, koordinasi produk & kesiapan outlet, penghubung review stakeholder, dan persetujuan brand.',
    );
  }
  if (/photographer/.test(r)) {
    return T(
      'Commercial food photography, lighting setup, beauty shots, and high-res photo curation/retouching.',
      'Commercial food photography, penataan lighting, product beauty shot, dan kurasi/retouching foto resolusi tinggi.',
    );
  }
  if (/videographer/.test(r)) {
    return T(
      'Cinematic hero & short-form video capture, camera movement, lighting coordination, and raw footage handover.',
      'Pengambilan gambar cinematic hero & short-form video, pergerakan kamera, koordinasi lighting, dan serah terima footage.',
    );
  }
  if (/food\s*stylist/.test(r)) {
    return T(
      'Food preparation coordination, plating aesthetics, crispy texture & sauce styling, and props arrangement on set.',
      'Koordinasi penyiapan makanan, estetika plating, styling tekstur & saus, serta penataan properti saat shooting.',
    );
  }
  if (/video\s*editor|\beditor\b/.test(r)) {
    return T(
      'Video assembly, pacing, color grading, sound design, motion graphics, and multi-aspect master exports.',
      'Editing video, color grading, sound design, grafis/teks, serta ekspor master multi-rasio (landscape & vertical).',
    );
  }
  if (/social\s*media/.test(r)) {
    return T(
      'Instagram Story frames adaptation, captioning, multi-platform publishing schedule, and social KPI tracking.',
      'Adaptasi Instagram Story frames, penyusunan caption, penjadwalan publikasi lintas platform, dan pelaporan KPI sosial media.',
    );
  }
  if (/graphic|design|art\s*director/.test(r)) {
    return T(
      'Visual layout design and print-ready artwork adaptation (posters, menu inserts, and visual collateral).',
      'Desain tata letak visual dan adaptasi materi cetak siap produksi (poster, menu insert, dan kolateral visual).',
    );
  }
  return T(`Operational execution and support for ${role}.`, `Eksekusi operasional dan dukungan teknis untuk peran ${role}.`);
}

function buildEnrichedTeamRoles(
  f: ProjectFacts,
  activities: PlanActivity[],
  deliverables: StructuredDeliverable[],
  owner: string | undefined,
  lang: 'id' | 'en',
): TeamRoleSpec[] {
  const baseRoles: TeamRoleSpec[] = (f.teamRoles || []).map((r) => ({ ...r }));

  // Ensure Project Lead is represented if confirmed in facts but not yet in teamRoles
  if (f.projectLead && !baseRoles.some((r) => r.person?.toLowerCase() === f.projectLead!.toLowerCase() || /project\s*lead/i.test(r.role))) {
    baseRoles.unshift({ role: 'Project Lead', person: f.projectLead, category: 'lead' });
  }
  // Ensure confirmed Brand PICs are represented if not already in teamRoles
  for (const a of f.assignments) {
    if (!baseRoles.some((r) => r.person?.toLowerCase() === a.name.toLowerCase())) {
      baseRoles.push({ role: `${a.role} (${a.brands.join(', ')})`, person: a.name, category: 'brand_pic' });
    }
  }

  return baseRoles.map((roleSpec) => {
    const category = roleSpec.category || classifyTeamRoleCategory(roleSpec.role, roleSpec.person, owner || f.projectOwner, f.projectLead);
    const rLow = roleSpec.role.toLowerCase();
    const pLow = roleSpec.person?.toLowerCase();

    const matchedActs = activities
      .filter((act) => {
        const picLow = act.pic.toLowerCase();
        if (pLow && picLow.includes(pLow)) return true;
        if (picLow.includes(rLow.split('&')[0].trim())) return true;
        if (/photographer|videographer|food\s*stylist/.test(rLow) && /shoot|syuting|production/i.test(act.name)) return true;
        if (/video\s*editor|\beditor\b/.test(rLow) && /post[- ]?prod|editing/i.test(act.name)) return true;
        if (/social\s*media/.test(rLow) && /publish|launch/i.test(act.name)) return true;
        if (category === 'brand_pic' && /review|approval|delivery|handover/i.test(act.name)) return true;
        if (category === 'lead' && /prep|persiapan|delivery|handover/i.test(act.name)) return true;
        return false;
      })
      .map((a) => a.name);

    const matchedDelivs = deliverables
      .filter((del) => {
        const dPic = del.pic.toLowerCase();
        const dName = `${del.name} ${del.format}`.toLowerCase();
        if (pLow && dPic.includes(pLow)) return true;
        if (/photographer/.test(rLow) && (/photo|foto|poster|menu\s+insert/.test(dName) || /photographer/.test(dPic))) return true;
        if (/videographer/.test(rLow) && (/video/.test(dName) || /videographer/.test(dPic))) return true;
        if (/food\s*stylist/.test(rLow) && (/photo|foto|video/.test(dName) || /food\s*stylist/.test(dPic))) return true;
        if (/video\s*editor|\beditor\b/.test(rLow) && (/video/.test(dName) || /editor/.test(dPic))) return true;
        if (/social\s*media/.test(rLow) && (/story|stories|short/.test(dName) || /social\s*media/.test(dPic))) return true;
        if (/art\s*director|graphic|design/.test(rLow) && /poster|menu\s+insert/.test(dName)) return true;
        if (category === 'brand_pic' && (/poster|menu\s+insert/.test(dName) || /brand\s*pic/.test(dPic))) return true;
        return false;
      })
      .map((d) => `${d.quantity}× ${d.name}`);

    return {
      ...roleSpec,
      category,
      responsibility: roleSpec.responsibility || defaultRoleResponsibility(roleSpec.role, category, lang),
      assignedActivities: Array.from(new Set(matchedActs)),
      assignedDeliverables: Array.from(new Set(matchedDelivs)),
    };
  });
}

function assignDeliverablePic(del: StructuredDeliverable, f: ProjectFacts): string {
  // NEVER overwrite an already user-confirmed PIC
  const existingAuth = classifyPicAuthority(del.pic, f);
  if (existingAuth.picStatus === 'confirmed') return del.pic;
  const roles = f.teamRoles || [];
  const hasAnyConfirmedTeam = Boolean(roles.length || f.projectLead || f.postProductionPic || f.assignments.length);
  if (!hasAnyConfirmedTeam) return 'TBD';
  const findRoleLabel = (re: RegExp) => {
    const r = roles.find((x) => re.test(x.role));
    return r ? (r.person ? `${r.person} (${r.role})` : r.role) : undefined;
  };
  const lc = `${del.name} ${del.format}`.toLowerCase();
  if (/video/i.test(lc)) {
    const vg = findRoleLabel(/videographer/i);
    const ed = f.postProductionPic ? `${f.postProductionPic} (Post-production PIC)` : findRoleLabel(/video\s*editor|\beditor\b/i);
    if (vg && ed) return `${vg} & ${ed}`;
    if (ed) return ed;
    if (vg) return vg;
    return 'TBD';
  }
  if (/photo|foto/i.test(lc)) {
    const ph = findRoleLabel(/photographer/i);
    const fs = findRoleLabel(/food\s*stylist/i);
    if (ph && fs) return `${ph} & ${fs}`;
    if (ph) return ph;
    return 'TBD';
  }
  if (/story|stories/i.test(lc)) {
    return findRoleLabel(/social\s*media/i) || 'TBD';
  }
  if (/poster|menu\s+insert|\ba3\b|\ba5\b|desain|design|banner|flyer/i.test(lc)) {
    const ad = findRoleLabel(/art\s*director|graphic|design/i);
    const bp = findRoleLabel(/brand\s*pic/i);
    if (ad && bp) return `${ad} & ${bp}`;
    if (ad) return ad;
    return 'TBD';
  }
  return del.pic && del.pic !== 'TBD' ? del.pic : f.projectLead ? `${f.projectLead} (Project Lead)` : 'TBD';
}

function recommendRoleForTarget(targetName: string, f: ProjectFacts, lang: 'id' | 'en'): string {
  const lc = targetName.toLowerCase();
  const roles = f.teamRoles || [];
  const matchExisting = (re: RegExp) => {
    const r = roles.find((x) => re.test(x.role));
    return r ? (r.person ? `${r.person} (${r.role})` : r.role) : undefined;
  };
  const T = (en: string, id: string) => (lang === 'en' ? en : id);

  if (/prep|persiapan|brainstorm|konsep|brief|delivery|serah\s*terima|handover/.test(lc)) {
    return f.projectLead
      ? `${f.projectLead} (Project Lead)`
      : matchExisting(/lead|producer|pm/i) || T('Project Lead / Creative Producer', 'Project Lead / Creative Producer');
  }
  if (/shoot|syuting|produksi|production/.test(lc)) {
    const team = roles
      .filter((r) => /videographer|photographer|food\s*stylist|cameraman|dop/i.test(r.role))
      .map((r) => (r.person ? `${r.person} (${r.role})` : r.role));
    return team.length ? team.join(', ') : T('Videographer, Photographer & Food Stylist', 'Videographer, Photographer & Food Stylist');
  }
  if (/post[- ]?prod|editing|pasca|hero\s*video|reels|tiktok|short\s*video|video/.test(lc)) {
    if (f.postProductionPic) return `${f.postProductionPic} (Post-production PIC)`;
    return matchExisting(/editor|videographer/i) || T('Video Editor / Motion Designer', 'Video Editor / Motion Designer');
  }
  if (/photo|foto/.test(lc)) {
    return matchExisting(/photographer|food\s*stylist/i) || T('Photographer & Food Stylist', 'Photographer & Food Stylist');
  }
  if (/poster|menu\s+insert|desain|design|banner|flyer|outlet|promo/.test(lc)) {
    return matchExisting(/art\s*director|graphic|design/i) || T('Graphic Designer / Art Director', 'Graphic Designer / Art Director');
  }
  if (/review|approval|qc|revisi/.test(lc)) {
    if (f.projectOwner) return `${f.projectOwner} (Project Owner)`;
    return matchExisting(/brand\s*pic|owner|lead/i) || T('Brand PIC & Project Owner', 'Brand PIC & Project Owner');
  }
  if (/publish|launch|tayang|story|stories|social/.test(lc)) {
    return matchExisting(/social\s*media/i) || T('Social Media Specialist / Marketing PIC', 'Social Media Specialist / Marketing PIC');
  }
  return f.projectLead ? `${f.projectLead} (Project Lead)` : T('Project Lead / Assigned Specialist', 'Project Lead / Specialist Terkait');
}

export function buildUnconfirmedPicSummary(
  activities: PlanActivity[],
  deliverables: StructuredDeliverable[] | undefined,
  f: ProjectFacts,
  owner: string | undefined,
  lang: 'id' | 'en',
): UnconfirmedPicItem[] {
  const list: UnconfirmedPicItem[] = [];
  for (const act of activities) {
    const auth = act.picStatus ? { picStatus: act.picStatus } : classifyPicAuthority(act.pic, f, owner);
    if (auth.picStatus !== 'confirmed') {
      const isTbd = !act.pic || /^tbd$/i.test(act.pic.trim()) || auth.picStatus === 'needs_confirmation';
      list.push({
        targetType: 'activity',
        targetName: act.name,
        currentPic: act.pic || 'TBD',
        recommendedRole: recommendRoleForTarget(act.name, f, lang),
        status: isTbd ? 'tbd' : 'proposed',
      });
    }
  }
  for (const del of deliverables || []) {
    const auth = classifyPicAuthority(del.pic, f, owner);
    if (auth.picStatus !== 'confirmed') {
      const isTbd = !del.pic || /^tbd$/i.test(del.pic.trim()) || auth.picStatus === 'needs_confirmation';
      list.push({
        targetType: 'deliverable',
        targetName: `${del.quantity}× ${del.name}`,
        currentPic: del.pic || 'TBD',
        recommendedRole: recommendRoleForTarget(`${del.name} ${del.format}`, f, lang),
        status: isTbd ? 'tbd' : 'proposed',
      });
    }
  }
  return list;
}

function isOwnerUserConfirmed(f: ProjectFacts, owner?: string): boolean {
  const clean = (owner || f.projectOwner || '').trim();
  if (!clean || /^tbd(?:\s|$|\()/i.test(clean)) return false;
  const prov = f.fieldProvenance?.['core.owner'] || f.fieldProvenance?.['projectOwner'];
  if (prov) {
    return prov.authority === 'user_confirmed' && prov.status === 'confirmed';
  }
  return Boolean(f.projectOwner && f.projectOwner.trim() && !/^tbd(?:\s|$|\()/i.test(f.projectOwner.trim()));
}

function classifyPicAuthority(
  pic: string,
  f: ProjectFacts,
  owner?: string,
  existingAct?: Pick<PlanActivity, 'picAuthority' | 'picSource' | 'editedBy'>,
): { picStatus: DataStatus; picAuthority: DataAuthorityLevel; picSource: string } {
  const clean = (pic || '').trim();
  if (!clean || /^tbd$/i.test(clean) || /project\s*owner\s*\/\s*stakeholder/i.test(clean)) {
    return { picStatus: 'needs_confirmation', picAuthority: 'needs_confirmation', picSource: 'Pending User Input' };
  }
  if (existingAct?.editedBy === 'user' && existingAct?.picAuthority === 'user_confirmed') {
    return {
      picStatus: 'confirmed',
      picAuthority: 'user_confirmed',
      picSource: existingAct.picSource || 'Manual UI Edit',
    };
  }
  const low = clean.toLowerCase();
  const confirmedTokens: string[] = [];
  if (f.projectLead) confirmedTokens.push(f.projectLead.toLowerCase());
  if (f.postProductionPic) confirmedTokens.push(f.postProductionPic.toLowerCase());
  if (isOwnerUserConfirmed(f, owner) && f.projectOwner) {
    confirmedTokens.push(f.projectOwner.toLowerCase());
    if (owner && owner.toLowerCase() === f.projectOwner.toLowerCase()) {
      confirmedTokens.push(owner.toLowerCase());
    }
  }
  for (const a of f.assignments) confirmedTokens.push(a.name.toLowerCase());
  for (const r of f.teamRoles || []) {
    if (r.person) confirmedTokens.push(r.person.toLowerCase());
    if (r.role && r.authority !== 'ai_recommended') confirmedTokens.push(r.role.toLowerCase());
  }
  if (confirmedTokens.some((tok) => tok.length >= 2 && low.includes(tok))) {
    return { picStatus: 'confirmed', picAuthority: 'user_confirmed', picSource: 'User Brief' };
  }
  return { picStatus: 'proposed', picAuthority: 'ai_recommended', picSource: 'AI Recommendation' };
}

function buildRiskRegister(
  f: ProjectFacts,
  pr: Proposal,
  cfg: ScheduleConfig,
  lang: 'id' | 'en',
): RiskRegisterItem[] {
  const T = (en: string, id: string) => (lang === 'en' ? en : id);
  const k = f.keyDates;
  const leadPic = f.projectLead ? `${f.projectLead} (Project Lead)` : 'Project Lead (TBD)';
  const brandPic = f.assignments[0]?.name ? `${f.assignments[0].name} (Brand PIC)` : 'Brand PIC (TBD)';
  const risks: RiskRegisterItem[] = [];

  const holidays = pr.startDate && pr.endDate ? getHolidaysInRange(pr.startDate, pr.endDate, cfg, lang) : [];
  if (holidays.length > 0 || k.videoReady) {
    risks.push({
      id: 'risk-schedule',
      description: T(
        `Schedule compression ahead of Final Asset Delivery (${k.videoReady || pr.endDate})${holidays.length ? ` due to ${holidays.length} public holiday(s): ${holidays.map((h) => h.name).join(', ')}` : ''}.`,
        `Keterlambatan produksi menjelang Final Asset Delivery (${k.videoReady || pr.endDate})${holidays.length ? ` akibat ${holidays.length} hari libur nasional (${holidays.map((h) => h.name).join(', ')})` : ''}.`,
      ),
      probability: holidays.length > 0 ? 'Medium' : 'Low',
      impact: 'High',
      mitigation: T(
        'Lock shotlist & pre-production H-3 before shooting, run daily ingest/parallel rough-cut editing, and reserve dedicated QC buffer before delivery.',
        'Kunci shotlist & persiapan H-3 sebelum produksi, jalankan daily ingest/editing paralel, serta siapkan buffer QC sebelum tanggal serah terima.',
      ),
      pic: leadPic,
      status: 'monitoring',
      authority: 'deterministic_calculation',
    });
  }

  risks.push({
    id: 'risk-approval',
    description: T(
      'Delayed stakeholder feedback or excessive revision rounds pushing Final Asset Delivery past fixed deadline.',
      'Keterlambatan feedback stakeholder atau revisi berulang yang menggeser tenggat Final Asset Delivery.',
    ),
    probability: 'Medium',
    impact: 'High',
    mitigation: T(
      'Enforce consolidated review feedback within 48 hours and cap revisions to 2 structured rounds with Brand PIC sign-off.',
      'Terapkan konsolidasi feedback dalam 48 jam dan batasi maksimal 2 putaran revisi terstruktur dengan persetujuan Brand PIC.',
    ),
    pic: brandPic,
    status: 'open',
    authority: 'deterministic_calculation',
  });

  const hasEstBudget = pr.budget.some((b) => b.costType === 'estimated');
  if (f.budgetCeiling !== undefined || hasEstBudget) {
    risks.push({
      id: 'risk-budget',
      description: T(
        `Cost overrun against ${f.budgetCeiling ? `Budget Ceiling (Rp${f.budgetCeiling.toLocaleString('id-ID')})` : 'estimated production budget'} during execution or print production.`,
        `Pembengkakan biaya terhadap ${f.budgetCeiling ? `Plafon Anggaran (Rp${f.budgetCeiling.toLocaleString('id-ID')})` : 'estimasi biaya produksi'} saat eksekusi maupun cetak materi.`,
      ),
      probability: hasEstBudget ? 'Medium' : 'Low',
      impact: 'Medium',
      mitigation: T(
        'Lock vendor/print quotes before shooting, track expenses per category weekly, and require Project Lead approval before using contingency reserve.',
        'Kunci penawaran vendor/cetak sebelum produksi, pantau realisasi biaya mingguan per kategori, dan wajibkan persetujuan Project Lead untuk penggunaan dana cadangan.',
      ),
      pic: leadPic,
      status: 'monitoring',
      authority: 'deterministic_calculation',
    });
  }

  const hasOutlet = f.channels.some((c) => /outlet/i.test(c)) || (pr.deliverables || []).some((d) => /outlet|print|poster|menu/i.test(`${d.name} ${d.channel}`));
  if (hasOutlet) {
    risks.push({
      id: 'risk-outlet',
      description: T(
        'Outlet operational disruption during shooting or late installation of printed promotional materials before Campaign Launch.',
        'Gangguan operasional outlet saat produksi atau keterlambatan pemasangan materi cetak promosi sebelum Campaign Launch.',
      ),
      probability: 'Medium',
      impact: 'Medium',
      mitigation: T(
        'Schedule shooting during off-peak outlet hours, coordinate kitchen/menu readiness H-2, and deliver printed collateral 2 days prior to launch.',
        'Jadwalkan produksi di luar jam sibuk outlet, koordinasikan kesiapan dapur/menu H-2, dan kirim materi cetak minimal H-2 sebelum launch.',
      ),
      pic: brandPic,
      status: 'open',
      authority: 'deterministic_calculation',
    });
  }

  const hasProposedSpecsOrTbdPic =
    (pr.deliverables || []).some((d) => d.specsStatus === 'proposed') ||
    pr.activities.some((a) => a.picStatus === 'needs_confirmation' || a.picStatus === 'proposed');
  if (hasProposedSpecsOrTbdPic) {
    risks.push({
      id: 'risk-alignment',
      description: T(
        'Unconfirmed deliverable technical specifications or pending PIC assignments causing rework during production.',
        'Spesifikasi teknis deliverable berstatus Proposed atau PIC yang belum dikonfirmasi berpotensi menimbulkan pengerjaan ulang.',
      ),
      probability: 'Medium',
      impact: 'Medium',
      mitigation: T(
        'Confirm all Proposed deliverable specs (resolution, aspect ratio, print size) and lock PIC ownership during kickoff briefing.',
        'Konfirmasi seluruh spesifikasi deliverable berstatus Proposed (resolusi, rasio, ukuran cetak) dan kunci pembagian PIC pada kickoff briefing.',
      ),
      pic: leadPic,
      status: 'open',
      authority: 'deterministic_calculation',
    });
  }

  return risks;
}

/**
 * Deterministic finalization. Mutates the draft so proposal, timeline, budget, scope, KPI and validation all
 * read the SAME structured facts (single source of truth). Idempotent.
 */
/**
 * Deterministic Provenance Guard for Unsupported Business Claims (P0).
 * Preserves useful AI creative recommendations while ensuring unconfirmed business claims
 * (facilities, decor, promos/discounts, brand strength assertions, unconfirmed channels)
 * are explicitly labeled `[Proposed]` and recorded as `ai_recommended` — NEVER `user_confirmed`.
 */
export function guardUnsupportedBusinessClaims(
  d: DraftLike,
  f: ProjectFacts,
  lang: 'en' | 'id',
  autoCorrections: string[],
): void {
  const userCorpus = [
    ...(f.notes || []).map((n) => n.text),
    f.businessContext || '',
    f.productSummary || '',
    f.creativeDirection || '',
    f.targetAudience || '',
    ...(f.channels || []),
    ...(f.deliverablesList || []),
    ...(f.objectivesList || []),
  ]
    .join(' ')
    .toLowerCase();

  const alreadyLabeled = (txt: string) => /\[(?:proposed|needs_confirmation|estimated|assumption|ai\s*proposed)\]/i.test(txt);

  const claimDetectors: { label: string; re: RegExp; userCheck: RegExp }[] = [
    { label: 'facility/private room', re: /\b(?:ruang\s+privat|private\s+room|vip\s+room|musholla|parking\s+area|fasilitas\s+ruang)\b/i, userCheck: /\b(?:ruang\s+privat|private\s+room|vip\s+room|musholla|parking)\b/i },
    { label: 'thematic decor', re: /\b(?:dekorasi\s+tematik|thematic\s+decor|interior\s+tematik)\b/i, userCheck: /\b(?:dekorasi\s+tematik|thematic\s+decor|interior\s+tematik)\b/i },
    { label: 'promotional discount/offer', re: /\b(?:early\s*bird|diskon|discount|voucher|cashback|buy\s*1\s*get\s*1|free\s+takjil|promo\s+grup|harga\s+grosir)\b/i, userCheck: /\b(?:early\s*bird|diskon|discount|voucher|cashback|buy\s*1\s*get\s*1|free\s+takjil)\b/i },
    { label: 'brand/menu/location assertion', re: /\b(?:kualitas\s+menu(?:\s+makanan)?\s+yang\s+konsisten|kualitas\s+menu\s+konsisten|consistent\s+menu\s+quality|lokasi\s+strategis|strategic\s+location|reputasi\s+(?:kuat|baik)|loyal\s+customer)\b/i, userCheck: /\b(?:kualitas\s+menu|consistent\s+menu|lokasi\s+strategis|strategic\s+location|reputasi)\b/i },
    { label: 'Instagram channel', re: /\binstagram\b/i, userCheck: /\b(?:instagram|ig\b)\b/i },
    { label: 'TikTok channel', re: /\btiktok\b/i, userCheck: /\btiktok\b/i },
    { label: 'WhatsApp channel', re: /\b(?:whatsapp|wa\.link)\b/i, userCheck: /\b(?:whatsapp|wa\.link|\bwa\b)\b/i },
    { label: 'YouTube channel', re: /\byoutube\b/i, userCheck: /\byoutube\b/i },
  ];

  const hasUnconfirmedClaim = (line: string): string | null => {
    for (const det of claimDetectors) {
      if (det.re.test(line) && !det.userCheck.test(userCorpus)) {
        return det.label;
      }
    }
    return null;
  };

  const tagNarrativeLines = (text: string, fieldId: string): string => {
    if (!text.trim() || isFieldManuallyEditedByUser(f, fieldId)) return text;
    let touched = false;
    const matchedLabels = new Set<string>();
    const outLines = text.split('\n').map((line) => {
      const trimmed = line.trim();
      if (!trimmed || alreadyLabeled(trimmed)) return line;
      const hit = hasUnconfirmedClaim(trimmed);
      if (!hit) return line;
      touched = true;
      matchedLabels.add(hit);
      const bulletPrefix = line.match(/^(\s*(?:[-•*]|\d+[.)])\s+)/);
      if (bulletPrefix) {
        return `${bulletPrefix[1]}[Proposed] ${line.slice(bulletPrefix[1].length)}`;
      }
      return `[Proposed] ${line}`;
    });
    if (touched) {
      f.fieldProvenance = f.fieldProvenance || {};
      if (f.fieldProvenance[fieldId]?.sourceType !== 'user_manual_edit') {
        f.fieldProvenance[fieldId] = {
          value: outLines.join('\n'),
          authority: 'ai_recommended',
          status: 'proposed',
          sourceType: 'ai_recommended',
          updatedAt: new Date().toISOString(),
        };
      }
      autoCorrections.push(
        lang === 'en'
          ? `Tagged unconfirmed AI assumption(s) in ${fieldId} as [Proposed] (${Array.from(matchedLabels).join(', ')})`
          : `Memberi label [Proposed] pada asumsi AI belum terkonfirmasi di ${fieldId} (${Array.from(matchedLabels).join(', ')})`,
      );
    }
    return outLines.join('\n');
  };

  d.proposal.approach = tagNarrativeLines(d.proposal.approach, 'proposal.approach');
  d.proposal.rationale = tagNarrativeLines(d.proposal.rationale, 'proposal.rationale');
  if (d.assessment.swot) {
    d.assessment.swot.strengths = tagNarrativeLines(d.assessment.swot.strengths, 'assessment.swot.strengths');
    d.assessment.swot.weaknesses = tagNarrativeLines(d.assessment.swot.weaknesses, 'assessment.swot.weaknesses');
    d.assessment.swot.opportunities = tagNarrativeLines(d.assessment.swot.opportunities, 'assessment.swot.opportunities');
    d.assessment.swot.threats = tagNarrativeLines(d.assessment.swot.threats, 'assessment.swot.threats');
  }
}

export function finalizeDraftInPlace(
  d: DraftLike,
  opts: {
    referenceDate: string;
    config?: Partial<ScheduleConfig>;
    lang?: 'id' | 'en';
    polishedNarrativeFields?: Set<string>;
  },
): PreflightReport {
  const lang = opts.lang ?? 'id';
  const pr = d.proposal;
  const a = d.assessment;
  const f = pr.facts;
  const autoCorrections: string[] = [];
  const cfg = resolveScheduleConfig(opts.config);

  if (f && hasStructuredFacts(f)) {
    const k = f.keyDates;
    const nowIso = new Date().toISOString();

    /* ---- DATA AUTHORITY HIERARCHY: User Confirmed Data > Deterministic Logic > AI Generated Content ---- */
    if (f.projectTitle && d.name !== undefined) {
      d.name = f.projectTitle;
    }
    if (f.projectOwner && d.owner !== undefined) {
      d.owner = f.projectOwner;
    }
    if (f.department && d.department !== undefined) {
      d.department = f.department;
    }
    if (f.priority && d.priority !== undefined) {
      d.priority = f.priority;
    }
    if (!f.fieldProvenance) f.fieldProvenance = {};
    const ensureCoreMetaProv = (
      key: 'core.department' | 'core.owner' | 'core.priority',
      val: string | undefined,
      userExplicit: boolean,
      defaultVal: string,
    ) => {
      if (userExplicit && val) {
        f.fieldProvenance![key] = {
          value: val,
          dataType: key === 'core.priority' ? 'enum' : 'string',
          source: 'User Brief',
          updatedAt: nowIso,
          confirmedAt: nowIso,
          sourceType: 'user_brief',
          authority: 'user_confirmed',
          status: 'confirmed',
        };
      } else if (!f.fieldProvenance![key]) {
        const cleanV = (val || '').trim();
        const isPlaceholder = !cleanV || /^tbd(?:\s|$|\()/i.test(cleanV) || cleanV === defaultVal;
        f.fieldProvenance![key] = isPlaceholder
          ? {
              value: cleanV || defaultVal,
              dataType: key === 'core.priority' ? 'enum' : 'string',
              source: cleanV === defaultVal ? 'System Default' : 'Pending User Input',
              updatedAt: nowIso,
              sourceType: 'inferred',
              authority: 'needs_confirmation',
              status: 'needs_confirmation',
            }
          : {
              value: cleanV,
              dataType: key === 'core.priority' ? 'enum' : 'string',
              source: 'AI Recommendation',
              updatedAt: nowIso,
              sourceType: 'ai_recommended',
              authority: 'ai_recommended',
              status: 'proposed',
            };
      }
    };
    ensureCoreMetaProv('core.department', d.department, Boolean(f.department), 'Creative');
    ensureCoreMetaProv('core.owner', d.owner, isOwnerUserConfirmed(f, d.owner), 'TBD');
    ensureCoreMetaProv('core.priority', d.priority, Boolean(f.priority), 'Medium');

    // Background & Product summary: User Confirmed Data NEVER stays [NEEDS_CONFIRMATION],
    // and manual UI edits or Ollama-polished prose (verified fact-preserving) are never clobbered with raw prepends.
    const polished = opts.polishedNarrativeFields;
    const confirmedBg = f.productSummary || f.businessContext;
    const bgProv = f.fieldProvenance?.['assessment.background'];
    if (confirmedBg) {
      if (bgProv?.sourceType === 'user_manual_edit' && a.background.trim() === confirmedBg.trim()) {
        // Already synchronized with user's exact manual edit — preserve verbatim
      } else if (polished?.has('assessment.background') && a.background.trim() && !/needs_confirmation/i.test(a.background)) {
        // Preserve Ollama-polished narrative prose verified by Controller
      } else if (bgProv?.sourceType === 'user_update' && a.background.trim() !== confirmedBg.trim()) {
        a.background = confirmedBg;
      } else if (!a.background.trim() || /needs_confirmation/i.test(a.background)) {
        a.background = confirmedBg;
      } else if (!a.background.toLowerCase().includes(confirmedBg.slice(0, 24).toLowerCase())) {
        a.background = `${confirmedBg}\n\n${a.background.trim()}`;
      }
    }

    // Problem / Opportunity: replace bogus [NEEDS_CONFIRMATION] when user already supplied background/objectives
    // Never overwrite a manually edited Problem statement
    if (
      !isFieldManuallyEditedByUser(f, 'assessment.problem') &&
      (!a.problem.trim() || /needs_confirmation/i.test(a.problem)) &&
      (confirmedBg || f.objectivesList?.length)
    ) {
      a.problem =
        lang === 'en'
          ? `Build awareness and drive initial adoption/sales for ${f.projectTitle || 'the new product/campaign'} ahead of launch${k.publish ? ` (${k.publish})` : ''}.`
          : `Membangun awareness dan mendorong penjualan awal untuk ${f.projectTitle || 'produk/kampanye baru'} menjelang peluncuran${k.publish ? ` (${k.publish})` : ''}.`;
    }

    // Objectives: ensure ALL user-confirmed objective bullets are present while preserving manual UI edits & Ollama polish
    const objManual = f.fieldProvenance?.['assessment.objective']?.sourceType === 'user_manual_edit';
    if (f.objectivesList?.length && !(objManual && a.objective.trim())) {
      const objNumsMissing = f.objectivesList.some((obj) =>
        (obj.match(/\b\d+(?:[.,]\d+)?\b/g) || []).some((num) => !a.objective.includes(num)),
      );
      if (
        polished?.has('assessment.objective') &&
        a.objective.trim() &&
        !/needs_confirmation/i.test(a.objective) &&
        !objNumsMissing
      ) {
        // Preserve Ollama-polished objective prose when all numeric targets remain intact
      } else {
        const missingObj = f.objectivesList.filter(
          (obj) => !a.objective.toLowerCase().includes(obj.slice(0, Math.min(20, obj.length)).toLowerCase()),
        );
        if (!a.objective.trim() || /needs_confirmation/i.test(a.objective) || missingObj.length > 0) {
          a.objective = f.objectivesList.map((o) => `• ${o}`).join('\n');
        }
      }
    }

    // Target Audience: Canonical user-confirmed Target Audience (manual UI edit > existing valid localized prose > raw bullets)
    if (f.targetAudience) {
      const audManual = f.fieldProvenance?.['assessment.audience']?.sourceType === 'user_manual_edit';
      const audNumsMissing = (f.targetAudience.match(/\b\d+\b/g) || []).some((num) => !a.audience.includes(num));
      if (audManual && a.audience.trim() === f.targetAudience.trim()) {
        // Preserve user's exact manual edit formatting verbatim
      } else if (
        !audManual &&
        polished?.has('assessment.audience') &&
        a.audience.trim() &&
        !/needs_confirmation|\btbd\b/i.test(a.audience) &&
        !audNumsMissing
      ) {
        // Preserve polished / already-locked localized audience prose (prevents Flow B from flipping language back to raw brief string)
      } else {
        const audItems = f.targetAudience
          .split(/\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
        a.audience = audItems.length > 1 ? audItems.map((x) => `• ${x}`).join('\n') : f.targetAudience;
      }
    }

    // Creative Direction: ensure user-confirmed creative concept & visual focus appear in Strategy
    // Never prepend stale creativeDirection over user manual edit or Ollama-polished Strategic Approach
    if (
      f.creativeDirection &&
      !isFieldManuallyEditedByUser(f, 'proposal.approach') &&
      !(polished?.has('proposal.approach') && pr.approach.trim() && !/needs_confirmation/i.test(pr.approach)) &&
      !pr.approach.toLowerCase().includes(f.creativeDirection.slice(0, 20).toLowerCase())
    ) {
      pr.approach = pr.approach.trim()
        ? `Creative Direction: ${f.creativeDirection}\n\n${pr.approach.trim()}`
        : `Creative Direction: ${f.creativeDirection}`;
    }

    /* ---- scope: Included/Excluded must not contradict user's distribution channels ---- */
    const conflicts = scopeConflicts(a.includedScope, a.excludedScope, f);
    if (conflicts.length && !isFieldManuallyEditedByUser(f, 'assessment.excludedScope')) {
      let ex = a.excludedScope;
      conflicts.forEach((c) => {
        ex = ex.replace(c.sentence, '');
        autoCorrections.push(`Dihapus dari Excluded Scope: "${c.sentence}" (bertentangan dengan channel ${c.channel} dari pengguna)`);
      });
      a.excludedScope = ex.split('\n').map((s) => s.replace(/^[\s,;.-]+|[\s,;]+$/g, '')).filter(Boolean).join('\n');
    }
    const scopeAlreadyCoversItem = (scopeText: string, rawItem: string): boolean => {
      const lowScope = scopeText.toLowerCase();
      const rawPrefix = rawItem.slice(0, 24).toLowerCase().trim();
      if (rawPrefix && lowScope.includes(rawPrefix)) return true;

      // Require BOTH the quantity (if any) AND all distinctive content stems to co-occur inside the SAME clause,
      // preventing false positives when numbers and nouns appear in separate deliverables (e.g. "1 menu photo and 8 video reels").
      const coreClause = rawItem.split(',')[0].trim();
      const qtyM = coreClause.match(/^(\d+)\s+/);
      const qtyRe = qtyM ? new RegExp(`(?<!\\d)${qtyM[1]}(?!\\d)`) : null;
      const tokens = coreClause
        .replace(/^\d+\s+/, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !/^(and|dan|the|for|untuk|with|dengan|promotional|materi)$/i.test(w));
      if (!tokens.length) return false;

      const clauses = lowScope
        .split(/[,.;\n]+|\s+(?:and|dan|serta)\s+(?=\d+\b)/)
        .map((c) => c.trim())
        .filter(Boolean);

      return clauses.some((clause) => {
        if (qtyRe && !qtyRe.test(clause)) return false;
        return tokens.every((tok) => {
          const stem = tok.endsWith('s') && tok.length > 4 ? tok.slice(0, -1) : tok;
          return clause.includes(stem);
        });
      });
    };
    const ensure = (line: string, key: string) => {
      if (!a.includedScope.toLowerCase().includes(key.toLowerCase())) {
        a.includedScope = `${a.includedScope.trim()}${a.includedScope.trim() ? '\n' : ''}${line}`;
      }
    };
    if (!isFieldManuallyEditedByUser(f, 'assessment.includedScope')) {
      const isIncludedPolished = Boolean(
        polished?.has('assessment.includedScope') && a.includedScope.trim() && !/needs_confirmation/i.test(a.includedScope),
      );
      if (f.deliverable) {
        ensure(
          `Output: ${f.deliverable.count} video berdurasi ${f.deliverable.durationMinutes} menit`,
          `${f.deliverable.durationMinutes} menit`,
        );
      }
      if (f.deliverablesList?.length) {
        f.deliverablesList.forEach((item) => {
          if (isIncludedPolished && scopeAlreadyCoversItem(a.includedScope, item)) return;
          ensure(`Deliverable: ${item}`, item.slice(0, 24));
        });
      } else if (f.deliverableNotes) {
        const noteParts = f.deliverableNotes.split(/\s*[;,]\s*/).filter(Boolean);
        const alreadyCovered = isIncludedPolished && noteParts.length > 0 && noteParts.every((p) => scopeAlreadyCoversItem(a.includedScope, p));
        if (!alreadyCovered) {
          ensure(
            `${lang === 'en' ? 'Deliverables' : 'Deliverables / Produk'}: ${f.deliverableNotes}`,
            f.deliverableNotes.slice(0, 24),
          );
        }
      }
      if (f.channels.length) {
        const missingChannels = f.channels.filter((c) => !a.includedScope.toLowerCase().includes(c.toLowerCase()));
        if (missingChannels.length) {
          ensure(
            `${lang === 'en' ? 'Distribution' : 'Distribusi'}: ${f.channels.join(', ')}`,
            missingChannels[0],
          );
        }
      }
      if (f.equipment.length) {
        const missingEquip = f.equipment.filter(
          (e) => !a.includedScope.toLowerCase().includes(e.replace(/^\d+× /, '').toLowerCase()),
        );
        if (missingEquip.length) {
          ensure(
            `${lang === 'en' ? 'Equipment' : 'Peralatan'}: ${f.equipment.join(', ')}`,
            missingEquip[0].replace(/^\d+× /, ''),
          );
        }
      }
    }
    if (f.channels.includes('Videotron') && !/slot|sewa|penayangan videotron/i.test(a.includedScope + a.excludedScope)) {
      autoCorrections.push('Biaya/teknis penayangan videotron (slot, spesifikasi layar) belum ada informasi: NEEDS_CONFIRMATION');
    }

    /* ---- Canonical Separated Deliverables Entity (normalized, deduplicated, distinct from Activities & Milestones) ---- */
    if (f.deliverables?.length) {
      const normalizedDelivs = normalizeDeliverables(f.deliverables);
      const delivDl = k.videoReady || k.publish || pr.endDate || '';
      pr.deliverables = normalizedDelivs.map((item) => ({
        ...item,
        deadline: item.deadline || delivDl,
        pic: assignDeliverablePic(item, f),
        status: 'confirmed' as const,
      }));
      f.deliverables = pr.deliverables;
    }

    const actualTotalOutputs = totalDeliverableOutputs(pr.deliverables);

    const nonMarketingProd = isNonMarketingProductionService(f, a, pr);
    const defaultKpiPeriod = nonMarketingProd ? 'Periode Produksi' : 'Periode Campaign';
    const normalizeKpiPeriod = (rawPeriod: string | undefined, suffix = ''): string => {
      const cleaned = (rawPeriod || '').trim();
      if (!cleaned) return suffix ? `${defaultKpiPeriod} ${suffix}` : defaultKpiPeriod;
      if (nonMarketingProd && /^periode\s+campaign\b/i.test(cleaned)) {
        return cleaned.replace(/^periode\s+campaign\b/i, 'Periode Produksi');
      }
      return cleaned;
    };

    /* ---- KPI: merge authoritative user KPI specs first (preserving target, unit, period, dataSource, PIC, authority), then categorize ---- */
    const confirmedKpiNames = new Set<string>();
    if (f.kpiSpecs?.length) {
      for (const spec of f.kpiSpecs) {
        const isAllDeliverablesSpec =
          spec.category === 'deliverable' &&
          actualTotalOutputs > 0 &&
          (spec.target === undefined || /semua\s+deliverable|seluruh\s+deliverable|all\s+deliverable/i.test(spec.name));
        const resolvedTarget = isAllDeliverablesSpec ? actualTotalOutputs : spec.target;
        const resolvedUnit = isAllDeliverablesSpec ? 'output' : spec.unit;
        const isExplicitlyRevoked = spec.authority === 'needs_confirmation' || spec.status === 'needs_confirmation';
        const resolvedStatus: DataStatus = isExplicitlyRevoked
          ? 'needs_confirmation'
          : resolvedTarget !== undefined
            ? 'confirmed'
            : 'needs_confirmation';
        const resolvedAuthority: DataAuthorityLevel = isExplicitlyRevoked
          ? 'needs_confirmation'
          : resolvedTarget !== undefined
            ? (isAllDeliverablesSpec ? 'deterministic_calculation' : 'user_confirmed')
            : 'needs_confirmation';
        if (!isExplicitlyRevoked) confirmedKpiNames.add(spec.name.toLowerCase());
        const ex = a.kpis.find((x) =>
          areKpisSemanticallyEquivalent(x, {
            name: spec.name,
            category: spec.category,
            target: resolvedTarget,
            unit: resolvedUnit,
          }),
        );
        if (ex) {
          if (!isExplicitlyRevoked) confirmedKpiNames.add(ex.name.toLowerCase());
          if (resolvedTarget !== undefined) ex.target = resolvedTarget;
          ex.unit = resolvedUnit || ex.unit;
          ex.category = spec.category;
          if (spec.period) ex.period = spec.period;
          if (spec.pic) ex.pic = spec.pic;
          ex.dataSource = ex.dataSource || spec.method || 'User Brief / Analytics';
          ex.status = resolvedStatus;
          ex.authority = resolvedAuthority;
          if (resolvedStatus === 'confirmed') ex.confirmedAt = ex.confirmedAt || nowIso;
          else ex.confirmedAt = undefined;
        } else {
          a.kpis.push({
            id: newId(),
            name: spec.name,
            target: resolvedTarget,
            unit: resolvedUnit,
            method: spec.method || 'Platform / Outlet reporting',
            dataSource: spec.method || 'Platform / Outlet reporting',
            direction: 'higher',
            category: spec.category,
            period: normalizeKpiPeriod(spec.period),
            pic: spec.pic || 'TBD',
            status: resolvedStatus,
            authority: resolvedAuthority,
            confirmedAt: resolvedStatus === 'confirmed' ? nowIso : undefined,
          });
        }
      }
      // Remove stale placeholder [NEEDS_CONFIRMATION] KPIs for categories now covered by confirmed user KPIs
      const confirmedCats = new Set(f.kpiSpecs.map((x) => x.category));
      a.kpis = a.kpis.filter(
        (kp) => !(kp.target === undefined && /\[NEEDS_CONFIRMATION\]/i.test(kp.name) && kp.category && confirmedCats.has(kp.category)),
      );
    }

    // Enforce Data Authority Hierarchy on all existing KPIs: AI-generated KPIs MUST NEVER be promoted to Confirmed!
    a.kpis = a.kpis.map((kp) => {
      let category = classifyKpi(kp);
      if (
        nonMarketingProd &&
        (category === 'awareness' || category === 'engagement' || category === 'distribution') &&
        /\b(footage|segments?|video|photo\w*|foto|portraits?|master|aset|asset|deliverable|output|interview|wawancara)\b/i.test(kp.name)
      ) {
        category = 'deliverable';
      }
      const kpiGroup = classifyKpiGroup({ ...kp, category });
      const matchedSpec = (f.kpiSpecs || []).find((sp) => areKpisSemanticallyEquivalent(kp, sp));
      const isRevokedByUser =
        matchedSpec?.authority === 'needs_confirmation' ||
        matchedSpec?.status === 'needs_confirmation';
      const isUserConfirmed =
        !isRevokedByUser &&
        (confirmedKpiNames.has(kp.name.toLowerCase()) ||
          kp.authority === 'user_confirmed' ||
          Boolean(matchedSpec && matchedSpec.target !== undefined));
      const restoredTarget = kp.target ?? matchedSpec?.target;
      if (isRevokedByUser && restoredTarget != null) {
        return {
          ...kp,
          target: restoredTarget,
          unit: kp.unit || matchedSpec?.unit || '%',
          category,
          kpiGroup,
          authority: 'needs_confirmation' as const,
          status: 'needs_confirmation' as const,
          confirmedAt: undefined,
          actual: kp.actual,
        };
      }
      const isDeterministicFact =
        kp.authority === 'deterministic_calculation' ||
        (category === 'deliverable' &&
          ((f.deliverable && kp.target === f.deliverable.count) ||
            (actualTotalOutputs > 0 && kp.target === actualTotalOutputs))) ||
        (category === 'production' && f.shootDays !== undefined && kp.target === f.shootDays) ||
        (category === 'distribution' && f.channels.length > 0 && kp.target === f.channels.length);

      if (isUserConfirmed && restoredTarget != null) {
        const isStaleAiRationale = !kp.rationale || /estimasi\s+ai|rekomendasi\s+estimasi|belum\s+disetujui\s+manajemen|ai\s+estimate/i.test(kp.rationale);
        const profile = classifyKpiBaselineProfile(kp);
        const hasExistingBaseline = Boolean(kp.baseline && !/needs_confirmation|belum/i.test(kp.baseline));
        const baselineVal = hasExistingBaseline
          ? kp.baseline
          : kp.baseline || (profile.needsBaseline ? 'NEEDS_CONFIRMATION (baseline belum tersedia)' : undefined);
        const baselineSt: DataStatus | undefined = hasExistingBaseline
          ? kp.baselineStatus
          : kp.baselineStatus || (profile.needsBaseline ? 'needs_confirmation' : undefined);
        const periodStr =
          kp.period?.replace(/\s*\(Proposed\)/i, '').trim() ||
          (profile.needsBaseline && !hasExistingBaseline ? 'NEEDS_CONFIRMATION (periode pembanding belum tersedia)' : 'Periode Campaign');
        const periodSt: DataStatus | undefined =
          kp.measurementPeriodStatus || (/needs_confirmation|tbd|belum/i.test(periodStr) ? 'needs_confirmation' : undefined);
        const methodStr = kp.method || 'Platform / POS Analytics';
        const methodSt: DataStatus = kp.methodStatus || (/needs_confirmation|tbd/i.test(methodStr) ? 'needs_confirmation' : 'proposed');
        const dsStr = kp.dataSource || methodStr;
        const dsSt: DataStatus = kp.dataSourceStatus || (/needs_confirmation|tbd/i.test(dsStr) ? 'needs_confirmation' : 'proposed');
        const extraNotes =
          kp.notes ||
          (profile.needsOrganicPaidSplit ? 'Pembagian organic / paid: NEEDS_CONFIRMATION' : undefined);
        return {
          ...kp,
          target: restoredTarget,
          unit: kp.unit || matchedSpec?.unit || '%',
          category,
          kpiGroup,
          period: periodStr,
          dataSource: dsStr,
          pic: kp.pic || 'TBD',
          authority: 'user_confirmed' as const,
          status: 'confirmed' as const,
          baseline: baselineVal,
          baselineStatus: baselineSt,
          measurementPeriodStatus: periodSt,
          methodStatus: methodSt,
          dataSourceStatus: dsSt,
          actual: kp.actual,
          ...(extraNotes ? { notes: extraNotes } : {}),
          rationale: isStaleAiRationale
            ? lang === 'en'
              ? 'User-confirmed target from project brief.'
              : 'Target terkonfirmasi langsung dari brief pengguna.'
            : kp.rationale,
          confirmedAt: kp.confirmedAt || nowIso,
        };
      }
      if (isDeterministicFact && kp.target != null) {
        const isScheduleDerived = category === 'production';
        const isStaleAiRationale = !kp.rationale || /estimasi\s+ai|rekomendasi\s+estimasi|belum\s+disetujui\s+manajemen|ai\s+estimate/i.test(kp.rationale);
        return {
          ...kp,
          category,
          kpiGroup,
          period: normalizeKpiPeriod(kp.period?.replace(/\s*\(Proposed\)/i, '').trim()),
          dataSource: kp.dataSource || kp.method || 'Canonical Project Facts',
          pic: kp.pic || f.projectLead || 'TBD',
          authority: 'deterministic_calculation' as const,
          status: isScheduleDerived ? ('derived' as const) : ('confirmed' as const),
          rationale: isStaleAiRationale
            ? isScheduleDerived
              ? lang === 'en'
                ? 'Derived deterministically from confirmed schedule.'
                : 'Dihitung deterministik dari jadwal terkonfirmasi.'
              : lang === 'en'
                ? 'Derived deterministically from canonical project facts.'
                : 'Dihitung deterministik dari fakta proyek kanonis.'
            : kp.rationale,
          confirmedAt: isScheduleDerived ? undefined : kp.confirmedAt || nowIso,
        };
      }
      // AI-recommended numerical target (e.g. "Sales growth 25%"): keep as Proposed with explicit rationale, NEVER Confirmed!
      if (kp.target != null) {
        return {
          ...kp,
          category,
          kpiGroup,
          period: normalizeKpiPeriod(kp.period, '(Proposed)'),
          dataSource: kp.dataSource || kp.method || 'Platform / POS Analytics (TBD)',
          pic: kp.pic || 'TBD',
          authority: 'ai_recommended' as const,
          status: 'proposed' as const,
          confirmedAt: undefined,
          rationale:
            kp.rationale ||
            (lang === 'en'
              ? 'AI-recommended target based on campaign benchmark — requires management approval before confirmation.'
              : 'Rekomendasi target oleh AI berdasarkan benchmark kampanye — perlu persetujuan manajemen (bukan target resmi).'),
        };
      }
      return {
        ...kp,
        category,
        kpiGroup,
        period: normalizeKpiPeriod(kp.period, '(TBD)'),
        dataSource: kp.dataSource || kp.method || 'Analytics / Reporting (TBD)',
        pic: kp.pic || 'TBD',
        authority: 'needs_confirmation' as const,
        status: 'needs_confirmation' as const,
        confirmedAt: undefined,
      };
    });

    // Semantic deduplication pass: preserve highest authority (user_confirmed > deterministic_calculation > ai_recommended > needs_confirmation)
    const authRank = (kp: Kpi): number => {
      if (kp.authority === 'user_confirmed' || kp.status === 'confirmed') return 4;
      if (kp.authority === 'deterministic_calculation' || kp.status === 'derived') return 3;
      if (kp.authority === 'ai_recommended' || kp.status === 'proposed') return 2;
      return 1;
    };
    const dedupedKpis: Kpi[] = [];
    for (const kp of a.kpis) {
      const idx = dedupedKpis.findIndex((existing) => areKpisSemanticallyEquivalent(existing, kp));
      if (idx < 0) {
        dedupedKpis.push(kp);
      } else if (authRank(kp) > authRank(dedupedKpis[idx])) {
        dedupedKpis[idx] = {
          ...dedupedKpis[idx],
          ...kp,
          kpiGroup: classifyKpiGroup(kp),
        };
      }
    }
    a.kpis = dedupedKpis;

    const have = new Set(a.kpis.map((x) => x.category));
    const addKpi = (
      category: KpiCategory,
      name: string,
      target: number | undefined,
      unit: string,
      method: string,
      authority: DataAuthorityLevel = target !== undefined ? 'deterministic_calculation' : 'needs_confirmation',
    ) => {
      if (!have.has(category)) {
        const isScheduleDerived = authority === 'deterministic_calculation' && category === 'production';
        const status: DataStatus =
          target !== undefined
            ? authority === 'ai_recommended'
              ? 'proposed'
              : isScheduleDerived
                ? 'derived'
                : 'confirmed'
            : 'needs_confirmation';
        const draftKpi: Kpi = {
          id: newId(),
          name,
          target,
          unit,
          method,
          dataSource: method,
          period: defaultKpiPeriod,
          pic: f.projectLead || 'TBD',
          direction: 'higher',
          category,
          authority,
          status,
          confirmedAt: status === 'confirmed' ? nowIso : undefined,
        };
        draftKpi.kpiGroup = classifyKpiGroup(draftKpi);
        a.kpis.push(draftKpi);
        have.add(category);
      }
    };
    const hasPhysicalShootActivity = pr.activities.some((x) =>
      /\b(shoot(?:ing)?|syuting|pengambilan\s+gambar|filming|fotografi|photo\s*&?\s*video\s*production)\b/i.test(x.name),
    );
    const needsShoot = requiresVisualShooting(f, pr, hasPhysicalShootActivity);
    const kpiListManuallyCurated = f.fieldProvenance?.['assessment.kpis']?.sourceType === 'user_manual_edit';
    if (!kpiListManuallyCurated) {
      // P1 Deliverable KPI normalization: ensure a genuine countable output KPI matching actualTotalOutputs exists
      const hasCountableDeliverableKpi = a.kpis.some(
        (kp) => isDeliverableOutputCountKpi(kp) && (actualTotalOutputs > 0 ? kp.target === actualTotalOutputs : kp.target != null),
      );
      if (!hasCountableDeliverableKpi) {
        have.delete('deliverable');
        if (f.deliverable) addKpi('deliverable', `${f.deliverable.count} video ${f.deliverable.durationMinutes} menit selesai & disetujui`, f.deliverable.count, 'video', 'Checklist deliverable & approval', 'deterministic_calculation');
        else if (actualTotalOutputs > 0) addKpi('deliverable', `Seluruh ${actualTotalOutputs} output deliverables (${pr.deliverables!.length} tipe) selesai & disetujui`, actualTotalOutputs, 'output', 'Checklist deliverables & QC final', 'deterministic_calculation');
        else if (f.deliverablesList?.length) addKpi('deliverable', `Seluruh ${f.deliverablesList.length} deliverables selesai & disetujui`, f.deliverablesList.length, 'deliverables', 'Checklist deliverables & QC final', 'deterministic_calculation');
      }
      // P2 Conditional operational KPI: only emit shooting KPI when project actually requires physical visual shooting
      if (needsShoot) {
        const shootDays = f.shootDays ?? (k.shootStart && k.shootEnd ? Math.round((new Date(k.shootEnd).getTime() - new Date(k.shootStart).getTime()) / 86400000) + 1 : undefined);
        addKpi('production', 'Produksi & shooting selesai sesuai jadwal & anggaran', shootDays, 'hari', 'Jadwal shooting vs realisasi; biaya vs known cost', shootDays !== undefined ? 'deterministic_calculation' : 'needs_confirmation');
      }
      // P2 Non-marketing production services (e.g. corporate profile) MUST NOT be forced to carry marketing campaign KPIs
      if (!nonMarketingProd) {
        addKpi('distribution', `Seluruh materi terpublikasi di ${f.channels.length ? f.channels.join(', ') : 'channel terkonfirmasi'}`, f.channels.length || undefined, 'channel', 'Bukti publish per channel', f.channels.length ? 'deterministic_calculation' : 'needs_confirmation');
        const channelHint = f.channels.length ? f.channels.join(', ') : 'channel aktif';
        addKpi('awareness', `[NEEDS_CONFIRMATION] Total views / reach (${channelHint})`, undefined, 'views', `Analytics ${channelHint}`, 'needs_confirmation');
        addKpi('engagement', '[NEEDS_CONFIRMATION] Engagement rate (like, comment, share, watch time)', undefined, '%', 'Analytics platform', 'needs_confirmation');
        addKpi('business', '[NEEDS_CONFIRMATION] Konversi / penjualan / inquiry dari campaign', undefined, 'konversi', 'Pencatatan penjualan / inquiry', 'needs_confirmation');
      }
    }

    /* ---- budget: Known / Estimated / TBD ---- */
    pr.budget = mergeBudget(pr.budget, f);

    /* ---- timeline: user dates are FIXED constraints (NEVER fabricate confirmed Publish Date!) ---- */
    const projectSpanStart =
      k.prepStart && k.prepEnd && k.projectStart && k.prepStart < k.projectStart
        ? k.prepStart
        : k.projectStart || k.prepStart;
    const prepActualStart =
      k.prepStart && (!k.projectStart || k.prepStart >= k.projectStart || Boolean(k.prepEnd))
        ? k.prepStart
        : k.projectStart || k.prepStart;
    if (projectSpanStart || prepActualStart || k.shootStart || k.videoReady || k.publish) {
      const src = new Map<string, PlanActivity>();
      const extras: string[] = [];
      pr.activities.forEach((x) => {
        const r = roleOf(x.name);
        if (r === 'extra') extras.push(x.name);
        else if (!src.has(r)) src.set(r, x);
      });
      const lead = f.projectLead;
      const leadLabel = (fallback?: string) => (lead ? `${lead} (Project Lead)` : fallback && fallback !== f.postProductionPic ? fallback : 'TBD');
      const T = (l: string, id: string) => (lang === 'en' ? l : id);
      const brandCoord = f.assignments.map((x) => `${x.name} (${x.brands.join(', ')})`).join('; ');
      const prepDesc = (src.get('prep')?.description || T('Preparation, concept and brainstorming', 'Persiapan, konsep, dan brainstorming')) + (extras.length && !(src.get('prep')?.description || '').includes(extras[0]) ? ` — ${T('Includes', 'Termasuk')}: ${extras.join(', ')}` : '');
      const shootNames = [f.crewCount !== undefined ? `crew ${f.crewCount} orang` : '', ...f.talents.map((t) => `talent ${t.kind === 'external' ? 'eksternal' : 'internal'} ${t.count ?? '?'} orang${t.paid ? '' : ' (unpaid)'}`)].filter(Boolean).join(', ');

      const sameDayKickoffShoot = Boolean(prepActualStart && k.shootStart && prepActualStart === k.shootStart);
      const prepFixedEnd = k.prepEnd
        ? k.prepEnd
        : prepActualStart && k.shootStart
          ? sameDayKickoffShoot
            ? prepActualStart
            : prevWorkingDay(addDays(k.shootStart, -1), cfg) >= prepActualStart
              ? prevWorkingDay(addDays(k.shootStart, -1), cfg)
              : addDays(k.shootStart, -1)
          : undefined;
      let prepDur =
        prepActualStart && prepFixedEnd && prepFixedEnd >= prepActualStart
          ? Math.max(1, countWorkingDays(prepActualStart, prepFixedEnd, cfg))
          : 2;

      // Dedicated Final Asset Delivery activity when Final Delivery is distinct from Publish (even if shootEnd is derived!)
      const runwayStart = k.shootEnd || prepActualStart || projectSpanStart;
      const hasLongDeliveryRunway = Boolean(
        k.videoReady &&
          (!k.publish
            ? true
            : k.videoReady < k.publish && runwayStart && countWorkingDays(runwayStart, k.videoReady, cfg) >= 6),
      );

      // Estimate shooting duration: keep user's fixed shootDays (e.g. 2 or 3 days), or default 3 days when fitting before delivery/publish deadline
      let shootDur = f.shootDays || (k.shootStart && k.shootEnd ? Math.max(1, Math.round((new Date(k.shootEnd).getTime() - new Date(k.shootStart).getTime()) / 86400000) + 1) : 3);
      let reviewDur = hasLongDeliveryRunway && actualTotalOutputs >= 10 ? Math.max(cfg.defaultApprovalDays, 4) : cfg.defaultApprovalDays;

      // Scope-driven post-production duration (realistic for multi-deliverable campaigns while staying compact on tight runways)
      const fallbackPostDur = src.get('post')?.durationDays && src.get('post')!.durationDays! <= 4 ? src.get('post')!.durationDays! : 2;
      let postDur = hasLongDeliveryRunway ? estimateScopePostDays(pr.deliverables, fallbackPostDur) : fallbackPostDur;
      let compressedFrom: number | undefined;
      let deadlineInfeasibleNote: string | undefined;

      // When user specifies Materials Ready (videoReady) + Publish without explicit shootStart,
      // estimate durations from ACTUAL DELIVERABLE SCOPE (not arbitrary percentage slicing!),
      // compressing flexible Proposed stages ONLY when total scope exceeds available working days.
      const fitEndBoundary = hasLongDeliveryRunway && k.videoReady ? k.videoReady : k.publish || k.videoReady;
      const prepSchedStart = prepActualStart || projectSpanStart;
      if (prepSchedStart && fitEndBoundary && !k.shootStart) {
        const availWd = countWorkingDays(prepSchedStart, addDays(fitEndBoundary, -1), cfg);
        if (availWd < 4) {
          deadlineInfeasibleNote = T(
            `Window between start (${prepSchedStart}) and target date (${fitEndBoundary}) has only ${availWd} working days — insufficient for prep, shooting, editing, and review. Consider extending the target date, working weekends, or running phases in parallel.`,
            `Rentang mulai (${prepSchedStart}) hingga tanggal target (${fitEndBoundary}) hanya ${availWd} hari kerja — tidak cukup untuk persiapan, shooting, editing, dan review. Pertimbangkan menggeser tanggal target, kerja akhir pekan, atau menjalankan fase secara paralel.`,
          );
        } else {
          const scopePrep = k.prepEnd && prepActualStart ? prepDur : estimateScopePrepDays(pr.deliverables);
          const scopeShoot = estimateScopeShootDays(pr.deliverables, f.shootDays);
          const scopeReview = actualTotalOutputs >= 10 ? Math.max(cfg.defaultApprovalDays, 3) : cfg.defaultApprovalDays;
          const scopePost = postDur;
          const totalScope = scopePrep + scopeShoot + scopePost + scopeReview;

          prepDur = scopePrep;
          shootDur = scopeShoot;
          reviewDur = scopeReview;
          postDur = scopePost;

          if (totalScope > availWd) {
            // Compress flexible Proposed stages proportionally while respecting user-fixed constraints & sensible minimums
            const fixedPrep = Boolean(k.prepEnd && prepActualStart);
            const fixedShoot = Boolean(f.shootDays);
            let excess = totalScope - availWd;
            if (excess > 0 && postDur > 2) {
              const cut = Math.min(excess, postDur - 2);
              compressedFrom = postDur;
              postDur -= cut;
              excess -= cut;
            }
            if (excess > 0 && reviewDur > 1) {
              const cut = Math.min(excess, reviewDur - 1);
              reviewDur -= cut;
              excess -= cut;
            }
            if (excess > 0 && !fixedPrep && prepDur > 1) {
              const cut = Math.min(excess, prepDur - 1);
              prepDur -= cut;
              excess -= cut;
            }
            if (excess > 0 && !fixedShoot && shootDur > 1) {
              const cut = Math.min(excess, shootDur - 1);
              shootDur -= cut;
              excess -= cut;
            }
            if (excess > 0 && postDur > 1) {
              const cut = Math.min(excess, postDur - 1);
              compressedFrom = compressedFrom ?? scopePost;
              postDur -= cut;
            }
          }
        }
      } else {
        // Post-production must fit the user's own downstream dates (editing target if consistent, else before Final Delivery / publish)
        const postFrom = k.shootEnd ? nextWorkingDay(k.shootEnd, cfg, false) : undefined;
        const postDeadline =
          k.editingTarget && k.shootEnd && k.editingTarget > k.shootEnd
            ? k.editingTarget
            : hasLongDeliveryRunway && k.videoReady
              ? prevWorkingDay(addDays(k.videoReady, -1), cfg)
              : k.videoReady
                ? k.videoReady
                : k.publish
                  ? prevWorkingDay(addDays(k.publish, -(reviewDur + 1)), cfg)
                  : undefined;
        if (postFrom && postDeadline && postDeadline >= postFrom) {
          const win = countWorkingDays(postFrom, postDeadline, cfg);
          const maxPost = hasLongDeliveryRunway ? Math.max(2, win - reviewDur - 2) : win;
          if (maxPost >= 1 && postDur > maxPost) {
            compressedFrom = postDur;
            postDur = maxPost;
          }
        }
        // Ensure Review & Approval finishes before Final Asset Delivery / Publish date
        const revEndBoundary = hasLongDeliveryRunway && k.videoReady ? k.videoReady : k.publish;
        if (revEndBoundary) {
          const revStartAnchor = hasLongDeliveryRunway
            ? postFrom
              ? addDays(postFrom, postDur)
              : undefined
            : k.videoReady || (postFrom ? addDays(postFrom, postDur) : undefined);
          if (revStartAnchor && revStartAnchor < revEndBoundary) {
            const revWin = countWorkingDays(revStartAnchor, addDays(revEndBoundary, -1), cfg);
            if (revWin >= 1 && reviewDur > revWin) reviewDur = revWin;
          }
        }
      }

      const tasks: ConstrainedTask[] = [];
      const id = (r: string) => src.get(r)?.id || newId();
      const ids = {
        prep: id('prep'),
        shoot: id('shoot'),
        post: id('post'),
        review: id('review'),
        delivery: id('delivery'),
        publish: id('publish'),
        distribution: id('distribution'),
      };
      const hasRole = (re: RegExp) => f.teamRoles?.find((r) => re.test(r.role));
      const roleLabel = (r: TeamRoleSpec) => (r.person ? `${r.person} (${r.role})` : r.role);
      const shootSpecialists = (f.teamRoles || [])
        .filter((r) => /photographer|videographer|food\s*stylist|cameraman|lighting|dop/i.test(r.role))
        .map(roleLabel);
      const manualPicOf = (roleKey: string): string | undefined => {
        const a0 = src.get(roleKey);
        if (a0?.editedBy === 'user' && a0.picAuthority === 'user_confirmed' && a0.pic?.trim() && !/^tbd$/i.test(a0.pic.trim())) {
          return a0.pic.trim();
        }
        return undefined;
      };
      const shootPic = manualPicOf('shoot') || (shootSpecialists.length > 0 ? shootSpecialists.join(', ') : leadLabel(src.get('shoot')?.pic));

      const editorRole = hasRole(/video\s*editor|\beditor\b/i);
      const postActSrc = src.get('post');
      const postPicProvTs = f.fieldProvenance?.['postProductionPic']?.updatedAt || '';
      const manualPostActProvTs = postActSrc ? f.fieldProvenance?.[`activity.pic.${postActSrc.id}`]?.updatedAt || '' : '';
      const preferCanonicalPostPic = Boolean(f.postProductionPic && (!manualPostActProvTs || postPicProvTs >= manualPostActProvTs));
      const editorPic = preferCanonicalPostPic
        ? `${f.postProductionPic} (Post-production PIC)`
        : manualPicOf('post') ||
          (f.postProductionPic
            ? `${f.postProductionPic} (Post-production PIC)`
            : editorRole
              ? roleLabel(editorRole)
              : src.get('post')?.pic || 'TBD');

      const brandPicRole = (f.teamRoles || []).find((r) => r.category === 'brand_pic' || /brand\s*pic/i.test(r.role));
      const brandPicLabel = brandPicRole?.person
        ? `${brandPicRole.person} (Brand PIC)`
        : f.assignments[0]
          ? `${f.assignments[0].name} (Brand PIC)`
          : '';

      const socialRole = hasRole(/social\s*media/i);
      const publishPic = manualPicOf('publish') || (socialRole ? roleLabel(socialRole) : leadLabel(src.get('publish')?.pic));
      const ownerConfirmed = isOwnerUserConfirmed(f, d.owner);
      const reviewPic =
        manualPicOf('review') ||
        (brandPicLabel && ownerConfirmed && f.projectOwner
          ? `${brandPicLabel} & ${f.projectOwner}`
          : brandPicLabel || (ownerConfirmed && f.projectOwner ? f.projectOwner : 'Project Owner / Stakeholder (TBD)'));
      const deliveryPic = lead && brandPicLabel ? `${lead} (Project Lead) & ${brandPicLabel}` : leadLabel();

      tasks.push({
        id: ids.prep,
        name: src.get('prep')?.name || T('Preparation & Brainstorming', 'Persiapan & Brainstorming'),
        description: prepDesc,
        deliverable:
          src.get('prep')?.deliverable ||
          (needsShoot
            ? T('Concept, script and shooting plan', 'Konsep, naskah, dan rencana shooting')
            : T('Concept, content outline and production plan', 'Konsep, kerangka konten, dan rencana produksi')),
        pic: manualPicOf('prep') || leadLabel(src.get('prep')?.pic),
        durationDays: prepDur,
        dependencies: [],
        fixedStart: prepActualStart,
        fixedEnd: k.prepEnd ? k.prepEnd : sameDayKickoffShoot ? prepActualStart : undefined,
        reference: src.get('prep')?.reference,
      });
      if (needsShoot) {
        tasks.push({
          id: ids.shoot,
          name: src.get('shoot')?.name || T('Production (Shooting)', 'Production (Shooting)'),
          description: `${src.get('shoot')?.description || ''}${shootNames ? ` (${shootNames})` : ''}${shootSpecialists.length && lead ? ` — ${T('Coordinated by', 'Dikoordinasikan oleh')} ${lead} (Project Lead)` : ''}`.trim(),
          deliverable: src.get('shoot')?.deliverable || T('Raw footage & product photos', 'Footage mentah & foto produk'),
          pic: shootPic,
          durationDays: shootDur,
          dependencies: sameDayKickoffShoot ? [] : [ids.prep],
          fixedStart: k.shootStart,
          fixedEnd: k.shootEnd,
          reference: src.get('shoot')?.reference,
        });
      }
      tasks.push({
        id: ids.post,
        name:
          src.get('post')?.name ||
          (needsShoot
            ? T('Post-production & Editing', 'Post-production & Editing')
            : T('Content & Asset Production', 'Produksi Konten & Aset')),
        description:
          src.get('post')?.description ||
          (needsShoot
            ? T('Editing, color grading, sound, photo retouching, and graphic adaptation', 'Editing, color grading, sound, retouching foto, dan adaptasi grafis')
            : T('Copywriting, digital asset creation, layout, and channel adaptation', 'Penyusunan materi, pembuatan aset digital, desain, dan adaptasi channel')),
        deliverable: src.get('post')?.deliverable || (actualTotalOutputs > 0 ? T(`Edited master assets (${actualTotalOutputs} outputs)`, `Aset master hasil editing (${actualTotalOutputs} output)`) : T('Edited master assets', 'Aset master hasil editing')),
        pic: editorPic,
        durationDays: postDur,
        dependencies: [needsShoot ? ids.shoot : ids.prep],
        reference: src.get('post')?.reference,
      });
      tasks.push({
        id: ids.review,
        name: src.get('review')?.name || T('Review, Approval & QC', 'Review, Approval & QC'),
        description: src.get('review')?.description || T('Stakeholder & Brand PIC review, revision round, quality control, and sign-off', 'Review stakeholder & Brand PIC, putaran revisi, quality control, dan persetujuan'),
        deliverable: src.get('review')?.deliverable || T('Approved final assets', 'Aset final disetujui'),
        pic: reviewPic,
        durationDays: reviewDur,
        dependencies: [ids.post],
        notBefore: hasLongDeliveryRunway ? undefined : k.videoReady,
        isApprovalOrReview: true,
      });
      const isNonMarketingProd = isNonMarketingProductionService(f, a, pr);
      const shouldIncludeDeliveryTask = Boolean(k.videoReady && (hasLongDeliveryRunway || (isNonMarketingProd && !k.publish)));
      if (shouldIncludeDeliveryTask && k.videoReady) {
        tasks.push({
          id: ids.delivery,
          name: T('Final Asset Delivery & Handover', 'Final Asset Delivery & Serah Terima'),
          description: isNonMarketingProd
            ? T('Final QC, master packaging, and handover of all confirmed production deliverables to the client.', 'QC final, pengemasan master aset, dan serah terima seluruh deliverables produksi kepada klien.')
            : T('Final QC, packaging, and delivery of all confirmed deliverables before launch.', 'QC final, pengemasan, dan serah terima seluruh deliverables terkonfirmasi sebelum launch.'),
          deliverable: pr.deliverables?.length ? `${actualTotalOutputs} outputs (${pr.deliverables.length} confirmed deliverable types)` : T('All final deliverables', 'Seluruh deliverables final'),
          pic: deliveryPic,
          durationDays: 1,
          dependencies: [ids.review],
          fixedStart: k.videoReady,
          fixedEnd: k.videoReady,
        });
      }
      const rawDistWindow =
        isNonMarketingProd && !k.publish
          ? undefined
          : extractDistributionWindow(pr, src.get('distribution'), f.createdOn || opts.referenceDate);
      const distWindow =
        rawDistWindow && (!k.videoReady || rawDistWindow.start >= k.videoReady) ? rawDistWindow : undefined;
      const launchConfirmed = Boolean(k.publish);
      const proposedLaunchCandidate =
        isNonMarketingProd && !k.publish
          ? undefined
          : (pr.timelineKeyDates?.publishDateStatus === 'proposed' ? pr.timelineKeyDates.publishDate : undefined) ||
            src.get('publish')?.startDate ||
            distWindow?.start;
      const validProposedLaunch =
        proposedLaunchCandidate && (!k.videoReady || proposedLaunchCandidate >= k.videoReady)
          ? proposedLaunchCandidate
          : undefined;
      const launchDate = k.publish || validProposedLaunch;

      // NEVER fabricate a Campaign Launch / Publish date on non-marketing production services without a publish date,
      // or when a fallback date would precede Final Asset Delivery!
      if (launchDate) {
        tasks.push({
          id: ids.publish,
          name: distWindow ? T('Campaign Launch', 'Campaign Launch') : (src.get('publish')?.name || T('Campaign Launch & Publish', 'Campaign Launch & Publish')),
          description: `${src.get('publish')?.description || T('Campaign launch milestone & initial go-live across channels.', 'Milestone peluncuran kampanye & penayangan perdana pada channel.')}${f.channels.length ? ` ${T('Channels', 'Channel')}: ${f.channels.join(', ')}.` : ''}${brandCoord ? ` ${T('Brand PIC coordination', 'Koordinasi PIC brand')}: ${brandCoord}.` : ''}`.trim(),
          deliverable: src.get('publish')?.deliverable || T('Campaign live across all confirmed channels', 'Campaign tayang di seluruh channel terkonfirmasi'),
          pic: publishPic,
          durationDays: 1,
          dependencies: [shouldIncludeDeliveryTask ? ids.delivery : ids.review],
          fixedStart: launchDate,
          fixedEnd: launchDate,
          isUserConfirmed: launchConfirmed,
          reference: src.get('publish')?.reference,
        });
      }
      if (distWindow && distWindow.end > distWindow.start) {
        const distStart = launchDate && distWindow.start < launchDate ? launchDate : distWindow.start;
        const distWd = Math.max(1, countWorkingDays(distStart, distWindow.end, cfg));
        tasks.push({
          id: ids.distribution,
          name: src.get('distribution')?.name || T('Campaign Distribution', 'Campaign Distribution'),
          description: `${src.get('distribution')?.description || T('Scheduled campaign distribution & content rollout across target channels.', 'Pelaksanaan distribusi kampanye dan penayangan konten terjadwal pada channel target.')}${f.channels.length ? ` ${T('Channels', 'Channel')}: ${f.channels.join(', ')}.` : ''}`.trim(),
          deliverable: src.get('distribution')?.deliverable || T('Campaign distribution & content rollout', 'Distribusi kampanye & penayangan konten terjadwal'),
          pic: publishPic,
          durationDays: distWd,
          dependencies: launchDate ? [ids.publish] : [hasLongDeliveryRunway ? ids.delivery : ids.review],
          fixedStart: distStart,
          fixedEnd: distWindow.end,
          isUserConfirmed: false,
          isDistribution: true,
          reference: src.get('distribution')?.reference,
        });
      }

      const sched = scheduleConstrained(tasks, { referenceDate: f.createdOn || opts.referenceDate, config: cfg, projectStart: projectSpanStart, publishDeadline: launchDate, lang });
      const delivTypesCount = pr.deliverables?.length || 1;
      const rationaleFor = (act: PlanActivity): string => {
        if (act.id === ids.prep) {
          return k.prepEnd && prepActualStart
            ? T(`Fixed user preparation window (${act.startDate} – ${act.dueDate}, ${act.durationDays} wd).`, `Jadwal persiapan tetap dari pengguna (${act.startDate} – ${act.dueDate}, ${act.durationDays} hari kerja).`)
            : T(`Proposed (${act.durationDays} wd): brief alignment, concept, shotlist & pre-production for ${delivTypesCount} deliverable type(s), excluding weekends & holidays.`, `Proposed (${act.durationDays} hari kerja): penyelarasan brief, konsep, shotlist & pra-produksi untuk ${delivTypesCount} tipe deliverable, di luar akhir pekan & libur nasional.`);
        }
        if (act.id === ids.shoot) {
          return k.shootStart && k.shootEnd
            ? T(`Fixed user shooting dates (${act.startDate} – ${act.dueDate}) — never shifted automatically.`, `Tanggal shooting tetap dari pengguna (${act.startDate} – ${act.dueDate}) — tidak digeser otomatis.`)
            : T(`Proposed (${act.durationDays} wd): estimated from visual production scope (${actualTotalOutputs || 1} output(s)), excluding weekends & holidays.`, `Proposed (${act.durationDays} hari kerja): estimasi berdasarkan volume produksi visual (${actualTotalOutputs || 1} output), di luar akhir pekan & libur nasional.`);
        }
        if (act.id === ids.post) {
          return T(
            `Proposed (${act.durationDays} wd${compressedFrom ? `, compressed from ${compressedFrom} wd to fit fixed deadline` : ''}): editing, grading & design adaptation for ${actualTotalOutputs || 1} output(s) across ${delivTypesCount} format(s), excluding weekends & holidays.`,
            `Proposed (${act.durationDays} hari kerja${compressedFrom ? `, dipadatkan dari ${compressedFrom} hari kerja agar sesuai tenggat tetap` : ''}): editing, grading & adaptasi desain untuk ${actualTotalOutputs || 1} output pada ${delivTypesCount} format, di luar akhir pekan & libur nasional.`,
          );
        }
        if (act.id === ids.review) {
          return T(
            `Proposed (${act.durationDays} wd): stakeholder review, 1–2 structured revision rounds & final QC prior to asset handover.`,
            `Proposed (${act.durationDays} hari kerja): review stakeholder, 1–2 putaran revisi terstruktur & QC final sebelum serah terima aset.`,
          );
        }
        if (act.id === ids.delivery) {
          return T(`Fixed Final Asset Delivery milestone (${k.videoReady}) — all deliverables must complete on or before this date.`, `Milestone tetap Final Asset Delivery (${k.videoReady}) — seluruh deliverables wajib selesai pada atau sebelum tanggal ini.`);
        }
        if (act.id === ids.publish) {
          return launchConfirmed
            ? T(`Fixed Campaign Launch / Publish milestone (${launchDate}) from user brief.`, `Milestone tetap Campaign Launch / Publish (${launchDate}) dari brief pengguna.`)
            : T(`Proposed (1 day): Campaign Launch milestone on ${act.startDate} — awaiting user confirmation.`, `Proposed (1 hari): Milestone Campaign Launch pada ${act.startDate} — menunggu konfirmasi pengguna.`);
        }
        if (act.id === ids.distribution) {
          const distWd = countWorkingDays(act.startDate, act.dueDate, cfg);
          return T(
            `Proposed (${act.durationDays} cd / ${distWd} wd): Campaign distribution window (${act.startDate} – ${act.dueDate}).`,
            `Proposed (${act.durationDays} hari kalender / ${distWd} hari kerja): rentang distribusi kampanye (${act.startDate} – ${act.dueDate}).`,
          );
        }
        return T(`Proposed (${act.durationDays} wd) based on project scope.`, `Proposed (${act.durationDays} hari kerja) berdasarkan ruang lingkup proyek.`);
      };

      // Stamp explicit PIC authority, confirmation status & duration rationale on every scheduled activity
      const prevActById = new Map(pr.activities.map((x) => [x.id, x]));
      pr.activities = sched.activities.map((act) => {
        const orig = prevActById.get(act.id);
        return {
          ...act,
          editedBy: orig?.editedBy,
          durationRationale: act.durationRationale || rationaleFor(act),
          ...classifyPicAuthority(act.pic, f, d.owner, orig),
        };
      });
      pr.startDate = sched.startDate;
      pr.endDate = sched.endDate;
      pr.totalWorkingDays = sched.totalWorkingDays;
      pr.totalCalendarDays = sched.totalCalendarDays;
      pr.scheduleMode = 'forward';
      pr.scheduleStatus = sched.activities.every((x) => x.scheduleStatus === 'confirmed') ? 'confirmed' : 'proposed';
      pr.deadlineFeasible = !sched.conflicts.some((c) => c.code === 'COMPLETION_AFTER_PUBLISH');
      pr.targetDeadline = k.publish || k.videoReady || distWindow?.end;

      const prepAct = pr.activities.find((x) => x.id === ids.prep);
      const shootAct = pr.activities.find((x) => x.id === ids.shoot);
      const postAct = pr.activities.find((x) => x.id === ids.post);
      pr.keyDates = {
        projectStart: sched.startDate,
        projectCompletion: sched.endDate,
        finalDelivery: k.videoReady,
        publishDate: launchDate,
      };
      pr.timelineKeyDates = {
        projectStart: k.projectStart || sched.startDate,
        prepStart: k.prepStart || prepAct?.startDate,
        productionStart: k.shootStart || shootAct?.startDate,
        editingCompletion: k.editingTarget || postAct?.dueDate,
        finalDelivery: k.videoReady,
        publishDate: launchDate,
        publishDateStatus: launchConfirmed ? 'confirmed' : launchDate ? 'proposed' : 'needs_confirmation',
      };

      // BOUND-01: Prune any dangling dependency references when activities are removed or reconciled
      const validActIds = new Set(pr.activities.map((a) => a.id));
      pr.activities.forEach((a) => {
        if (Array.isArray(a.dependencies) && a.dependencies.length > 0) {
          a.dependencies = a.dependencies.filter((depId) => depId !== a.id && validActIds.has(depId));
        }
      });

      // Classify every gap between consecutive activities (holiday_break, approval_period, buffer, waiting_period, scheduled_idle_period)
      pr.timelineGaps = classifyTimelineGaps(pr.activities, cfg, lang);

      // Build Milestones strictly aligned with user fixed dates & explicit authority/status (NEVER mark derived dates Confirmed)
      // BOUND-01: Preserve existing milestone IDs by stable semantic identity (kind + normalized name / relatedActivityId)
      // so non-timeline updates (KPI revocation, strategy edits, deliverable count edits) never churn milestone UUIDs.
      const existingMilestones = [...(pr.milestones || [])];
      const usedMilestoneIds = new Set<string>();
      const resolveStableMilestoneId = (
        name: string,
        kind: Milestone['kind'],
        relatedActivityId: string | undefined,
      ): string => {
        const normName = name.trim().toLowerCase();
        const matchExact = existingMilestones.find(
          (m) => !usedMilestoneIds.has(m.id) && m.kind === kind && m.name.trim().toLowerCase() === normName,
        );
        if (matchExact) {
          usedMilestoneIds.add(matchExact.id);
          return matchExact.id;
        }
        if (relatedActivityId) {
          const matchByRel = existingMilestones.find(
            (m) => !usedMilestoneIds.has(m.id) && m.kind === kind && m.relatedActivityId === relatedActivityId,
          );
          if (matchByRel) {
            usedMilestoneIds.add(matchByRel.id);
            return matchByRel.id;
          }
        }
        const matchByKind = existingMilestones.find(
          (m) => !usedMilestoneIds.has(m.id) && m.kind === kind,
        );
        if (matchByKind) {
          usedMilestoneIds.add(matchByKind.id);
          return matchByKind.id;
        }
        const freshId = newId();
        usedMilestoneIds.add(freshId);
        return freshId;
      };
      const ms: Milestone[] = [];
      let finalDeliveryMsId: string | undefined;
      const addMs = (
        name: string,
        date: string | undefined,
        kind: Milestone['kind'],
        relatedActivityId: string | undefined,
        isUserConfirmed: boolean,
      ) => {
        if (!date) return;
        const mId = resolveStableMilestoneId(name, kind, relatedActivityId);
        if (kind === 'final_delivery') finalDeliveryMsId = mId;
        ms.push({
          id: mId,
          name,
          date,
          scheduleStatus: isUserConfirmed ? 'confirmed' : 'proposed',
          kind,
          relatedActivityId,
          source: isUserConfirmed ? 'User Brief' : 'Derived Schedule',
          authority: isUserConfirmed ? 'user_confirmed' : 'deterministic_calculation',
        });
      };
      if (k.projectStart && k.prepStart && k.projectStart !== k.prepStart && prepActualStart === k.prepStart) {
        addMs(T('Project Start (user)', 'Project Start (pengguna)'), k.projectStart, 'start', undefined, true);
        addMs(T('Preparation Start (user)', 'Mulai Persiapan (pengguna)'), k.prepStart, 'prep', ids.prep, true);
      } else if (k.projectStart && (!k.prepStart || prepActualStart === k.projectStart)) {
        addMs(T('Project Start / Preparation Start (user)', 'Project Start / Mulai Persiapan (pengguna)'), k.projectStart, 'start', ids.prep, true);
      } else {
        addMs(T('Preparation Start (user)', 'Mulai Persiapan (pengguna)'), prepActualStart, 'start', ids.prep, Boolean(prepActualStart));
      }
      if (k.prepEnd && prepAct) {
        addMs(T('Preparation Complete (user)', 'Persiapan Selesai (pengguna)'), k.prepEnd, 'prep', ids.prep, true);
      }
      if (needsShoot && (k.shootEnd || shootAct?.dueDate)) {
        addMs(
          k.shootEnd ? T('Shooting Complete (user)', 'Shooting Selesai (pengguna)') : T('Production / Shooting Complete (Proposed)', 'Produksi / Shooting Selesai (Proposed)'),
          k.shootEnd || shootAct?.dueDate,
          'shooting',
          ids.shoot,
          Boolean(k.shootEnd),
        );
      }
      addMs(T('Editing Target (user)', 'Target Editing Selesai (pengguna)'), k.editingTarget, 'editing', ids.post, Boolean(k.editingTarget));
      addMs(T('Final Asset Delivery (user)', 'Final Asset Delivery / Materi Siap (pengguna)'), k.videoReady, 'final_delivery', hasLongDeliveryRunway ? ids.delivery : ids.post, Boolean(k.videoReady));
      if (launchDate) {
        addMs(
          launchConfirmed
            ? T('Campaign Launch / Publish (user)', 'Campaign Launch / Publish (pengguna)')
            : T('Campaign Launch (Proposed)', 'Campaign Launch (Proposed)'),
          launchDate,
          'publish',
          ids.publish,
          launchConfirmed,
        );
      }
      pr.milestones = ms.sort((x, y) => x.date.localeCompare(y.date));

      // Wire explicit Activity & Milestone relations onto separated Deliverables entities
      // Guarantee ALL deliverables finish on or before Final Asset Delivery (k.videoReady)
      if (pr.deliverables?.length) {
        const relActId = hasLongDeliveryRunway ? ids.delivery : ids.post;
        const maxDl = k.videoReady || k.publish || pr.endDate;
        pr.deliverables = pr.deliverables.map((del) => {
          const rawDl = del.deadline || maxDl;
          const clampedDl = k.videoReady && rawDl && rawDl > k.videoReady ? k.videoReady : rawDl;
          return {
            ...del,
            deadline: clampedDl,
            relatedActivityId: relActId,
            milestoneId: finalDeliveryMsId,
          };
        });
        f.deliverables = pr.deliverables;
      }

      const factCrit = new Set(deriveFactConflicts(f, opts.referenceDate).filter((c) => c.severity === 'critical').map((c) => c.code));
      const post = sched.activities.find((x) => x.id === ids.post)!;
      const holidaysInProject = getHolidaysInRange(pr.startDate, pr.endDate, cfg, lang);
      const assumptions: string[] = [
        T('Dates marked Confirmed come directly from the user and are never moved automatically.', 'Tanggal berstatus Confirmed berasal langsung dari pengguna dan tidak pernah digeser otomatis.'),
        T(`Dates marked Proposed are derived around the fixed dates (post-production ${post.durationDays} working days based on deliverable scope, review ${reviewDur} working days) and are [Estimated].`, `Tanggal berstatus Proposed dihitung di sekitar tanggal tetap (post-production ${post.durationDays} hari kerja berdasarkan scope deliverables, review ${reviewDur} hari kerja) dan berstatus [Estimated].`),
      ];
      if (holidaysInProject.length) {
        assumptions.push(
          T(
            `Public holidays accounted for in working-day calculation: ${holidaysInProject.map((h) => `${h.date} (${h.name})`).join(', ')}.`,
            `Hari libur nasional yang diperhitungkan dalam hari kerja: ${holidaysInProject.map((h) => `${h.date} (${h.name})`).join(', ')}.`,
          ),
        );
      }
      if (pr.timelineGaps.length) {
        pr.timelineGaps.forEach((g) => {
          assumptions.push(`[${g.kind}] ${g.startDate}${g.endDate !== g.startDate ? ` – ${g.endDate}` : ''}: ${g.reason}`);
        });
      }
      if (!k.publish && launchDate) {
        assumptions.push(
          T(
            `Campaign Launch (${launchDate})${distWindow ? ` & Campaign Distribution (${distWindow.start} – ${distWindow.end})` : ''} are Proposed — awaiting user confirmation.`,
            `Tanggal Campaign Launch (${launchDate})${distWindow ? ` & Campaign Distribution (${distWindow.start} – ${distWindow.end})` : ''} berstatus Proposed — menunggu konfirmasi pengguna.`,
          ),
        );
      } else if (!k.publish && !isNonMarketingProd) {
        assumptions.push(
          T(
            'Campaign Launch / Publish date has not been provided by the user [NEEDS_CONFIRMATION] — not fabricated automatically.',
            'Tanggal Campaign Launch / Publish belum diberikan pengguna [NEEDS_CONFIRMATION] — tidak dibuat otomatis tanpa sumber.',
          ),
        );
      } else if (!k.publish && isNonMarketingProd) {
        assumptions.push(
          T(
            'Non-marketing production project: timeline concludes at Final Asset Delivery & Handover (no Campaign Launch or Distribution scheduled).',
            'Proyek jasa produksi non-marketing: timeline berakhir pada Final Asset Delivery & Serah Terima (tidak menambahkan Campaign Launch maupun Distribution).',
          ),
        );
      }
      if (compressedFrom) assumptions.push(T(`Post-production estimate (${compressedFrom} working days) was compressed to ${postDur} working days to fit the user's own dates; production capacity must be confirmed [NEEDS_CONFIRMATION].`, `Estimasi post-production (${compressedFrom} hari kerja) dipadatkan menjadi ${postDur} hari kerja agar muat dengan tanggal pengguna; kapasitas produksi perlu dikonfirmasi [NEEDS_CONFIRMATION].`));
      const capacityRiskMsg =
        postDur <= 2 && actualTotalOutputs >= 8
          ? T(
              `Capacity Risk: ${actualTotalOutputs} outputs compressed into ${postDur} working day(s) of Post-production (${post.startDate} – ${post.dueDate}). Downstream Review, Approval & QC and Final Asset Delivery (${k.videoReady || 'target'}) depend directly on editing finishing on time. Without confirmed multi-editor/parallel capacity, this risks bottleneck, truncated revisions, or delayed launch — schedule is NOT operationally feasible without capacity evidence [NEEDS_CONFIRMATION].`,
              `Risiko Kapasitas: ${actualTotalOutputs} output dipadatkan ke ${postDur} hari kerja Post-production (${post.startDate} – ${post.dueDate}). Aktivitas Review, Approval & QC serta Final Asset Delivery (${k.videoReady || 'target'}) bergantung langsung pada selesainya editing tepat waktu. Tanpa bukti kapasitas tim/editor paralel, hal ini berisiko menimbulkan bottleneck, putaran revisi terpotong, penurunan kualitas, atau keterlambatan launch — jadwal BELUM dapat dinyatakan layak secara operasional [NEEDS_CONFIRMATION].`,
            )
          : undefined;
      if (capacityRiskMsg) assumptions.push(capacityRiskMsg);
      if (sameDayKickoffShoot) assumptions.push(T(`Project start (${k.projectStart}) coincides with fixed Shooting start (${k.shootStart}); preparation/briefing runs on kickoff day without moving the fixed 3-day shooting schedule.`, `Tanggal mulai proyek (${k.projectStart}) bersamaan dengan awal shooting tetap (${k.shootStart}); persiapan/briefing berlangsung pada hari kickoff tanpa menggeser jadwal shooting tetap.`));
      if (deadlineInfeasibleNote) assumptions.push(deadlineInfeasibleNote);
      if (k.shootStart && k.shootEnd) {
        const wk = [k.shootStart, k.shootEnd, addDays(k.shootStart, 1)].filter((x, i, arr) => arr.indexOf(x) === i && [0, 6].includes(new Date(x + 'T00:00:00').getDay()));
        if (wk.length) assumptions.push(T(`Shooting ${k.shootStart} – ${k.shootEnd} includes non-working days (${wk.map((x) => dayName(x)).join(', ')}); kept as instructed.`, `Shooting ${k.shootStart} – ${k.shootEnd} mencakup hari non-kerja (${wk.map((x) => dayName(x)).join(', ')}); dipertahankan sesuai instruksi.`));
      }
      if (k.projectStart && k.projectStart < (f.createdOn || opts.referenceDate)) assumptions.push(T(`Preparation start ${k.projectStart} is before the proposal creation date (${f.createdOn}); treated as work already in progress.`, `Mulai persiapan ${k.projectStart} lebih awal dari tanggal proposal dibuat (${f.createdOn}); dianggap pekerjaan yang sudah berjalan.`));
      if (factCrit.has('EDITING_BEFORE_SHOOT_END') && k.editingTarget) assumptions.push(T(`User editing target (${k.editingTarget}) conflicts with the shooting end; the schedule shows a feasible PROPOSED post-production window (${post.startDate} – ${post.dueDate}) and awaits the user's clarification. The user date was NOT changed.`, `Target editing pengguna (${k.editingTarget}) bentrok dengan akhir shooting; jadwal menampilkan jendela post-production yang layak berstatus PROPOSED (${post.startDate} – ${post.dueDate}) dan menunggu klarifikasi pengguna. Tanggal pengguna TIDAK diubah.`));
      pr.scheduleAssumptions = assumptions;
      pr.scheduleWarnings = [
        ...sched.conflicts.map((c) => c.message),
        ...Array.from(factCrit).map((c) => deriveFactConflicts(f, opts.referenceDate).find((x) => x.code === c)!.message),
        ...(capacityRiskMsg ? [capacityRiskMsg] : []),
      ];
    } else if (pr.activities.length) {
      pr.activities = pr.activities.map((act) => ({
        ...act,
        ...classifyPicAuthority(act.pic, f, d.owner, act),
      }));
    }

    /* ---- Enrich ALL confirmed Team Roles with Category, Responsibility, Assigned Activities & Deliverables ---- */
    if (f.teamRoles?.length || f.projectLead || f.assignments.length) {
      f.teamRoles = buildEnrichedTeamRoles(f, pr.activities, pr.deliverables || [], d.owner, lang);
    }

    /* ---- Consolidated Unconfirmed PIC list across ALL activities & deliverables (never overwrites confirmed PICs) ---- */
    pr.unconfirmedPics = buildUnconfirmedPicSummary(pr.activities, pr.deliverables, f, d.owner, lang);

    /* ---- Build concrete structured Risk Register (description, probability, impact, mitigation, PIC, status) ---- */
    pr.riskRegister = buildRiskRegister(f, pr, cfg, lang);
    pr.risks = pr.riskRegister.map((r) => `[${r.probability}/${r.impact}] ${r.description} — Mitigasi: ${r.mitigation} (PIC: ${r.pic})`);
  } else if (f) {
    pr.budget = mergeBudget(pr.budget, f); // still classify Estimated vs TBD for AI-estimated lines
    if (pr.activities.length) {
      pr.activities = pr.activities.map((act) => ({
        ...act,
        ...classifyPicAuthority(act.pic, f, d.owner, act),
      }));
    }
    pr.unconfirmedPics = buildUnconfirmedPicSummary(pr.activities, pr.deliverables, f, d.owner, lang);
    if (a.kpis.length) {
      a.kpis = a.kpis.map((kp) => {
        const category = classifyKpi(kp);
        const kpiGroup = classifyKpiGroup({ ...kp, category });
        if (kp.authority === 'user_confirmed' && kp.target != null) return { ...kp, category, kpiGroup };
        if (kp.target != null) {
          return {
            ...kp,
            category,
            kpiGroup,
            period:
              kp.period ||
              (f && isNonMarketingProductionService(f, a, pr) ? 'Periode Produksi (Proposed)' : 'Periode Campaign (Proposed)'),
            dataSource: kp.dataSource || kp.method || 'Platform / Business Analytics (TBD)',
            pic: kp.pic || 'TBD',
            authority: 'ai_recommended' as const,
            status: 'proposed' as const,
            confirmedAt: undefined,
            rationale:
              kp.rationale ||
              (lang === 'en'
                ? 'AI-recommended target — requires management approval before confirmation.'
                : 'Rekomendasi target oleh AI — perlu persetujuan manajemen (bukan target resmi).'),
          };
        }
        return {
          ...kp,
          category,
          kpiGroup,
          authority: 'needs_confirmation' as const,
          status: 'needs_confirmation' as const,
          confirmedAt: undefined,
        };
      });
    }
  }

  if (f) {
    guardUnsupportedBusinessClaims(d, f, lang, autoCorrections);
  }

  const report = runPreflight({
    projectName: d.name,
    projectOwner: d.owner,
    assessment: a,
    proposal: pr,
    referenceDate: opts.referenceDate,
    lang,
    autoCorrections,
  });
  pr.preflight = report;
  return report;
}
