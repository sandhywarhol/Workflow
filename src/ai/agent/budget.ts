import { BudgetItem, BudgetSubItem, CostType, DataAuthorityLevel, DataStatus, Proposal, ProjectFacts } from '../../types';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * COST MODEL: Known / Planned Allocation (user-provided) vs Estimated (AI estimate) vs TBD (excluded from totals).
 * Budget ceiling, approved budget, planned allocation, estimated cost, actual cost, and TBD cost are strictly separated.
 * Budget ceiling is NEVER inferred from AI estimated costs.
 */
export function knownCostLines(f: ProjectFacts): BudgetItem[] {
  const out: BudgetItem[] = [];
  const mk = (
    category: string,
    description: string,
    amount: number,
    costType: CostType,
    source = 'User Brief',
    authority: DataAuthorityLevel = costType === 'known' ? 'user_confirmed' : 'needs_confirmation',
    status: DataStatus = costType === 'known' ? 'confirmed' : 'needs_confirmation',
  ): BudgetItem => ({ id: newId(), category, description, amount, costType, source, authority, status });

  // 1. Explicit itemized budget table/allocations from user brief take authoritative priority
  const explicitAllocs = f.budgetAllocations || [];
  const hasExplicitTable = explicitAllocs.length > 0;
  for (const alloc of explicitAllocs) {
    out.push(mk(alloc.category, alloc.description || `${alloc.category} (data pengguna)`, alloc.amount, 'known'));
  }
  const hasCat = (re: RegExp) => out.some((x) => re.test(x.category));

  const ext = f.talents.find((t) => t.kind === 'external');
  if (ext && !hasCat(/external\s*talent|talent/i)) {
    if (ext.count !== undefined && ext.feePerPerson !== undefined) out.push(mk('External Talent', `${ext.count} orang × Rp${ext.feePerPerson.toLocaleString('id-ID')} (data pengguna)`, ext.count * ext.feePerPerson, 'known'));
    else out.push(mk('External Talent', '[TBD] jumlah/fee talent eksternal belum lengkap', 0, 'tbd'));
  }
  const int = f.talents.find((t) => t.kind === 'internal');
  if (int && !int.paid && !hasExplicitTable) {
    out.push(mk('Internal Talent', `${int.count ?? ''} orang — unpaid (data pengguna)`.trim(), 0, 'known'));
  }

  if (f.mealPerPersonPerDay !== undefined && !hasCat(/meal|konsumsi|makan/i)) {
    const days = f.mealDays ?? f.shootDays;
    if (f.crewCount !== undefined && days !== undefined) out.push(mk('Crew Meals', `${f.crewCount} orang × Rp${f.mealPerPersonPerDay.toLocaleString('id-ID')} × ${days} hari (data pengguna)`, f.crewCount * f.mealPerPersonPerDay * days, 'known'));
    else out.push(mk('Crew Meals', '[TBD] jumlah crew/hari konsumsi belum lengkap', 0, 'tbd'));
  }
  if (f.additionalEquipmentCost !== undefined && !hasExplicitTable) {
    out.push(mk('Additional Equipment', `${f.equipment.length ? `Menggunakan ${f.equipment.join(', ')}. ` : ''}Biaya tambahan equipment (data pengguna)`, f.additionalEquipmentCost, 'known'));
  }
  if (f.transportCost !== undefined && !hasExplicitTable) {
    out.push(mk('Transport', 'Biaya transport (data pengguna)', f.transportCost, 'known'));
  }
  return out;
}

const COVERED: [RegExp, (f: ProjectFacts) => boolean][] = [
  [/talent|talen|pengisi/i, (f) => f.talents.length > 0],
  [/meal|makan|konsumsi|catering/i, (f) => f.mealPerPersonPerDay !== undefined],
  [/transport|akomodasi/i, (f) => f.transportCost !== undefined],
  [/equipment|peralatan|alat|sewa|kamera|lighting/i, (f) => f.additionalEquipmentCost !== undefined],
];

/**
 * Generates a realistic, bottom-up Estimated budget breakdown strictly computed from quantity × unitCost
 * (with explicit subItems & calculationBasis) targeting ~80% of remainingCeiling so estimates NEVER
 * artificially exhaust 100% of the budget ceiling or claim Rp0 remaining on an unapproved estimate.
 */
export const isContingencyItem = (b: Pick<BudgetItem, 'category' | 'description'>): boolean =>
  /contingen|kontingensi|buffer|cadangan|tak\s*terduga/i.test(`${b.category || ''} ${b.description || ''}`);

export function generateEstimatedBudgetBreakdown(f: ProjectFacts, remainingCeiling: number): BudgetItem[] {
  if (!remainingCeiling || remainingCeiling <= 0) return [];
  const hasOutletPrint =
    f.channels.some((c) => /outlet/i.test(c)) ||
    (f.deliverables || []).some((d) => /outlet|print|poster|menu|desain|banner/i.test(`${d.name} ${d.channel} ${d.format}`));
  const hasSocial = f.channels.some((c) => /instagram|tiktok|youtube|whatsapp/i.test(c));
  const hasEquip = (f.equipment || []).length > 0;
  const crewCount = Math.max(1, f.crewCount || 2);
  const talentCount = (f.talents || []).length;

  const shootDays = Math.max(1, Math.min(5, f.shootDays || 2));
  const videoQty = (f.deliverables || []).filter((d) => /video|reels|tiktok|youtube/i.test(`${d.name} ${d.format} ${d.channel}`)).reduce((s, d) => s + d.quantity, 0) || 2;
  const photoQty = (f.deliverables || []).filter((d) => /foto|photo/i.test(`${d.name} ${d.format}`)).reduce((s, d) => s + d.quantity, 0);
  const outletQty = (f.deliverables || []).filter((d) => /outlet|print|poster|menu|desain|banner/i.test(`${d.name} ${d.channel} ${d.format}`)).reduce((s, d) => s + d.quantity, 0) || (hasOutletPrint ? 3 : 2);

  // True bottom-up unit rates driven by project scope (never top-down % of ceiling so large ceilings retain realistic headroom!)
  const crewMult = crewCount >= 4 ? 1.25 : 1;
  const prodDailyRate = Math.round(450_000 * crewMult);
  const propsRate = photoQty + videoQty >= 6 ? 600_000 : 450_000;
  const editVideoRate = 300_000;
  const outletUnitRate = hasOutletPrint ? 200_000 : 150_000;
  const socialBoostWeeklyRate = 350_000;
  const logisticsDailyRate = Math.round(250_000 * crewMult);
  const equipDailyRate = 350_000;
  const talentUnitRate = 400_000;

  const mkEst = (
    category: string,
    desc: string,
    quantity: number,
    unit: string,
    unitCost: number,
    subItemName: string,
  ): BudgetItem => {
    const subtotal = Math.round(quantity * unitCost);
    const subItems: BudgetSubItem[] = [{ name: subItemName, quantity, unit, unitCost, subtotal }];
    const basis = `${quantity} ${unit} × Rp${unitCost.toLocaleString('id-ID')}/${unit}`;
    return {
      id: newId(),
      category,
      description: `[Estimated] ${desc} (${basis})`,
      amount: subtotal,
      quantity,
      unit,
      unitCost,
      calculationBasis: basis,
      subItems,
      costType: 'estimated',
      source: 'AI Budget Estimator (bottom-up unit cost)',
      authority: 'ai_recommended',
      status: 'estimated',
    };
  };

  const rows: BudgetItem[] = [
    mkEst(
      'Production & Preparation',
      'Persiapan bahan, menu produksi, dan operasional shooting',
      shootDays,
      'hari',
      prodDailyRate,
      'Operasional shooting & bahan produksi',
    ),
    mkEst(
      'Styling, Props & Visual Setup',
      'Properti set, dekorasi visual, dan perlengkapan styling',
      1,
      'paket',
      propsRate,
      'Paket properti & dekorasi set',
    ),
    mkEst(
      'Post-production & Creative Design',
      'Editing video, color grading, retouching foto, dan adaptasi grafis',
      videoQty,
      'aset video',
      editVideoRate,
      'Editing & adaptasi aset kreatif',
    ),
    hasOutletPrint
      ? mkEst(
          'Print & Outlet Promotional Materials',
          'Produksi cetak materi promosi outlet',
          outletQty,
          'desain',
          outletUnitRate,
          'Cetak materi promosi outlet',
        )
      : mkEst(
          'Digital Content Adaptation',
          'Adaptasi format multi-rasio konten digital',
          Math.max(1, outletQty),
          'paket',
          outletUnitRate,
          'Adaptasi aset digital',
        ),
    ...(hasEquip
      ? [
          mkEst(
            'Equipment & Lighting Support',
            'Sewa perlengkapan kamera, audio & lighting tambahan',
            shootDays,
            'hari',
            equipDailyRate,
            'Dukungan alat & lighting',
          ),
        ]
      : []),
    ...(talentCount > 0 && !knownCostLines(f).some((k) => /talent/i.test(k.category))
      ? [
          mkEst(
            'Talent & Casting Fees',
            'Fee talent sesuai jumlah talent & hari shooting',
            talentCount,
            'talent',
            talentUnitRate,
            'Honorarium talent',
          ),
        ]
      : []),
    hasSocial
      ? mkEst(
          'Digital Distribution & Paid Boost',
          'Distribusi & boosting iklan digital',
          2,
          'minggu',
          socialBoostWeeklyRate,
          'Paid boost media sosial',
        )
      : mkEst(
          'Crew Meals & Logistics',
          'Konsumsi dan logistik tim produksi',
          shootDays,
          'hari',
          logisticsDailyRate,
          'Konsumsi & logistik produksi',
        ),
  ].filter((x) => x.amount > 0);

  // Add modest justified Contingency (<= 8% of base estimated subtotal) only if headroom permits
  const baseTotal = rows.reduce((s, r) => s + r.amount, 0);
  const contAmt = Math.floor((baseTotal * 0.08) / 25_000) * 25_000;
  if (contAmt >= 50_000 && baseTotal + contAmt <= remainingCeiling * 0.92) {
    rows.push(
      mkEst(
        'Contingency (Revisi & Cadangan Produksi)',
        'Cadangan terukur (<= 10% biaya dasar) untuk penyesuaian properti/cuaca & revisi aset final',
        1,
        'paket',
        contAmt,
        'Cadangan produksi terstruktur (<= 10%)',
      ),
    );
  }

  // Guard: strictly stay under remainingCeiling when bottom-up estimate exceeds cap (leave >= 10% headroom!)
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (total > remainingCeiling * 0.9 && total > 0) {
    const ratio = (remainingCeiling * 0.85) / total;
    rows.forEach((r) => {
      const q = Math.max(1, r.quantity || 1);
      const nextUc = Math.max(5_000, Math.floor(((r.unitCost || r.amount) * ratio) / 5_000) * 5_000);
      r.unitCost = nextUc;
      r.amount = q * nextUc;
      r.calculationBasis = `${q} ${r.unit || 'unit'} × Rp${nextUc.toLocaleString('id-ID')}/${r.unit || 'unit'}`;
      if (r.subItems?.length) {
        r.subItems[0].unitCost = nextUc;
        r.subItems[0].subtotal = r.amount;
      }
    });
  }
  return rows;
}

function normalizeWorkDesc(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/^\[(?:estimated|tbd|proposed)[^\]]*\]\s*/gi, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function areSameBudgetWorkScope(a: BudgetItem, b: BudgetItem): boolean {
  const catA = (a.category || '').trim().toLowerCase();
  const catB = (b.category || '').trim().toLowerCase();
  if (!catA || catA !== catB) return false;
  const dA = normalizeWorkDesc(a.description);
  const dB = normalizeWorkDesc(b.description);
  if (!dA || !dB) return dA === dB;
  if (dA === dB) return true;
  const tA = new Set(dA.split(' ').filter((w) => w.length >= 3));
  const tB = new Set(dB.split(' ').filter((w) => w.length >= 3));
  if (!tA.size || !tB.size) return false;
  let inter = 0;
  for (const w of tA) if (tB.has(w)) inter++;
  const union = tA.size + tB.size - inter;
  return union > 0 && inter / union >= 0.75;
}

/**
 * Merges duplicate AI-estimated budget lines ONLY when both category AND work scope represent
 * the same work. Never merges distinct work items that merely share a generic category label.
 */
export function deduplicateBudgetLines(items: BudgetItem[]): BudgetItem[] {
  const out: BudgetItem[] = [];
  for (const it of items) {
    if (it.editedBy === 'user' || it.costType !== 'estimated') {
      out.push(it);
      continue;
    }
    const matchIdx = out.findIndex(
      (existing) =>
        existing.editedBy !== 'user' &&
        existing.costType === 'estimated' &&
        areSameBudgetWorkScope(existing, it),
    );
    if (matchIdx < 0) {
      out.push(it);
      continue;
    }
    const prev = out[matchIdx];
    const mergedAmt = (prev.amount || 0) + (it.amount || 0);
    const sameUnitAndRate =
      (prev.unit || 'paket') === (it.unit || 'paket') &&
      prev.unitCost !== undefined &&
      it.unitCost !== undefined &&
      prev.unitCost === it.unitCost;
    const nextQty = sameUnitAndRate ? (prev.quantity || 1) + (it.quantity || 1) : 1;
    const nextUnitCost = sameUnitAndRate ? prev.unitCost! : mergedAmt;
    const nextUnit = sameUnitAndRate ? prev.unit || 'paket' : 'paket';
    out[matchIdx] = {
      ...prev,
      amount: mergedAmt,
      quantity: nextQty,
      unit: nextUnit,
      unitCost: nextUnitCost,
      calculationBasis: `${nextQty} ${nextUnit} × Rp${nextUnitCost.toLocaleString('id-ID')}/${nextUnit}`,
      subItems: [...(prev.subItems || []), ...(it.subItems || [])],
    };
  }
  return out;
}

export function isCeilingEchoLumpSum(items: BudgetItem[], budgetCeiling?: number): boolean {
  if (!budgetCeiling || budgetCeiling <= 0) return false;
  if (items.some((it) => it.editedBy === 'user')) return false;
  const estItems = items.filter((it) => it.costType === 'estimated' && (it.amount || 0) > 0);
  if (estItems.length !== 1) return false;
  const only = estItems[0];
  const isUnitemizedSingle = (only.quantity || 1) === 1 && (only.subItems?.length || 0) <= 1;
  return isUnitemizedSingle && Math.round(only.amount || 0) === Math.round(budgetCeiling);
}

function hasSufficientScopeForBottomUpBudget(f: ProjectFacts): boolean {
  return (
    (f.deliverables?.length || 0) > 0 ||
    (f.shootDays || 0) > 0 ||
    (f.channels?.length || 0) > 0 ||
    (f.equipment?.length || 0) > 0 ||
    (f.talents?.length || 0) > 0
  );
}

export function mergeBudget(llmItems: BudgetItem[], f: ProjectFacts): BudgetItem[] {
  const known = knownCostLines(f);
  const explicitAllocs = f.budgetAllocations || [];
  const hasManualBudgetEdits = llmItems.some((it) => it.editedBy === 'user');
  // When user supplied an explicit complete allocation table AND has not manually edited rows in UI,
  // keep those exact authoritative lines without injecting fake TBDs or LLM duplicates.
  // If user manually edited budget rows in UI (`editedBy === 'user'`), preserve every manual row!
  if (explicitAllocs.length > 0 && !hasManualBudgetEdits) {
    return known;
  }

  let kept: BudgetItem[] = [];
  for (const it of llmItems) {
    if (it.editedBy === 'user' && it.costType === 'known') {
      kept.push({
        ...it,
        costType: 'known',
        status: 'confirmed',
        authority: 'user_confirmed',
        source: it.source || 'Manual UI Edit',
        editedBy: 'user',
      });
      continue;
    }
    if (it.costType === 'known') {
      if (known.some((k) => k.category.toLowerCase() === it.category.toLowerCase())) continue; // regenerated from authoritative facts
      kept.push(it);
      continue;
    }
    if (COVERED.some(([re, covered]) => re.test(it.category) && covered(f))) continue; // replaced by authoritative user data

    // Recompute category amount deterministically from subItems or quantity × unitCost if supplied
    let computedAmt = Math.max(0, Math.round(it.amount || 0));
    let qty = it.quantity;
    let unit = it.unit || 'paket';
    let unitCost = it.unitCost;
    let subItems = it.subItems;

    if (subItems && subItems.length > 0) {
      subItems = subItems.map((si) => {
        const q = Math.max(1, Math.round(si.quantity || 1));
        const uc = Math.max(0, Math.round(si.unitCost || 0));
        return { ...si, quantity: q, unitCost: uc, subtotal: q * uc };
      });
      computedAmt = subItems.reduce((s, si) => s + si.subtotal, 0);
      qty = subItems.length === 1 ? subItems[0].quantity : 1;
      unitCost = subItems.length === 1 ? subItems[0].unitCost : computedAmt;
    } else if (qty !== undefined && unitCost !== undefined) {
      qty = Math.max(1, Math.round(qty));
      unitCost = Math.max(0, Math.round(unitCost));
      computedAmt = qty * unitCost;
    } else if (computedAmt > 0) {
      qty = 1;
      unitCost = computedAmt;
      subItems = [{ name: it.category, quantity: 1, unit, unitCost: computedAmt, subtotal: computedAmt }];
    }

    const clean = (it.description || '').replace(/^\[(?:Estimated|TBD)[^\]]*\]\s*/i, '');
    const basis =
      it.calculationBasis ||
      (computedAmt > 0 && qty !== undefined && unitCost !== undefined
        ? `${qty} ${unit} × Rp${unitCost.toLocaleString('id-ID')}/${unit}`
        : undefined);

    kept.push(
      computedAmt > 0
        ? {
            ...it,
            amount: computedAmt,
            quantity: qty,
            unit,
            unitCost,
            calculationBasis: basis,
            subItems,
            costType: 'estimated',
            source: it.source || 'AI Estimate',
            authority: 'ai_recommended',
            status: 'estimated',
            description: `[Estimated] ${clean || it.category}`,
          }
        : {
            ...it,
            amount: 0,
            costType: 'tbd',
            source: it.source || 'Pending User Input',
            authority: 'needs_confirmation',
            status: 'needs_confirmation',
            description: `[TBD] ${clean || 'nominal belum diberikan'}`,
          },
    );
  }

  // Conservative deduplication: merge identical AI-estimated work items while preserving distinct costs sharing a category label
  kept = deduplicateBudgetLines(kept);

  const knownSum = known.reduce((s, x) => s + x.amount, 0);
  const estSum = kept.filter((x) => x.costType === 'estimated').reduce((s, x) => s + x.amount, 0);

  // Guard against turning Budget Ceiling directly into a 1-line lump-sum Proposed Budget
  // (e.g., "1 paket × Rp5.000.000" echoing ceiling without bottom-up components).
  if (f.budgetCeiling !== undefined && f.budgetCeiling > knownSum && knownSum === 0 && isCeilingEchoLumpSum(kept, f.budgetCeiling)) {
    if (hasSufficientScopeForBottomUpBudget(f)) {
      kept = generateEstimatedBudgetBreakdown(f, f.budgetCeiling - knownSum);
    } else {
      kept = [
        {
          id: newId(),
          category: 'Rincian Anggaran [NEEDS_CONFIRMATION]',
          description: `[TBD] Informasi komponen biaya/scope belum cukup untuk menyusun estimasi bottom-up dalam Budget Ceiling Rp${f.budgetCeiling.toLocaleString('id-ID')}. Plafon anggaran tidak boleh langsung dianggap sebagai Proposed Budget.`,
          amount: 0,
          costType: 'tbd',
          source: 'Pending User Input',
          authority: 'needs_confirmation',
          status: 'needs_confirmation',
        },
      ];
    }
  } else if (f.budgetCeiling !== undefined && f.budgetCeiling > knownSum && estSum === 0 && (f.budgetEstimateRequested || kept.length === 0 || kept.every((x) => x.amount === 0))) {
    // If user gave a Budget Ceiling (and/or explicitly requested estimation) but LLM produced Rp0 / empty estimates,
    // deterministically build a realistic bottom-up Estimated breakdown (~80-85% of ceiling, never forced to 100%)
    // when scope inputs exist; otherwise flag as TBD / needs_confirmation!
    if (hasSufficientScopeForBottomUpBudget(f)) {
      kept = generateEstimatedBudgetBreakdown(f, f.budgetCeiling - knownSum);
    } else if (kept.length === 0) {
      kept = [
        {
          id: newId(),
          category: 'Rincian Anggaran [NEEDS_CONFIRMATION]',
          description: `[TBD] Informasi komponen biaya/scope belum cukup untuk estimasi bottom-up dalam Budget Ceiling Rp${f.budgetCeiling.toLocaleString('id-ID')}.`,
          amount: 0,
          costType: 'tbd',
          source: 'Pending User Input',
          authority: 'needs_confirmation',
          status: 'needs_confirmation',
        },
      ];
    }
  }

  // Deterministic Contingency Cap & Anti-Ceiling-Padding Guard:
  // AI-estimated contingency/buffer MUST NOT exceed 10% of base costs AND must NOT be sized
  // arbitrarily to exhaust ~100% of Budget Ceiling when base costs leave healthy headroom.
  const nonContEstSum = kept
    .filter((x) => x.costType === 'estimated' && !isContingencyItem(x))
    .reduce((s, x) => s + (x.amount || 0), 0);
  const contingencyBase = nonContEstSum > 0 ? nonContEstSum : knownSum;
  if (contingencyBase > 0) {
    const maxContAllowed = Math.floor((contingencyBase * 0.1) / 5_000) * 5_000;
    const preCapTotal = knownSum + kept.filter((x) => x.costType === 'estimated').reduce((s, x) => s + (x.amount || 0), 0);
    const isCeilingPadding =
      f.budgetCeiling !== undefined &&
      f.budgetCeiling > 0 &&
      preCapTotal >= f.budgetCeiling * 0.99 &&
      knownSum + nonContEstSum <= f.budgetCeiling * 0.95;
    const effectiveContCap = isCeilingPadding
      ? Math.min(maxContAllowed, Math.floor((contingencyBase * 0.05) / 5_000) * 5_000)
      : maxContAllowed;
    kept.forEach((item) => {
      if (item.costType !== 'estimated' || item.editedBy === 'user' || !isContingencyItem(item)) return;
      const cap = Math.max(0, effectiveContCap);
      if ((item.amount || 0) > cap && cap > 0) {
        item.quantity = 1;
        item.unit = item.unit || 'paket';
        item.unitCost = cap;
        item.amount = cap;
        item.calculationBasis = `1 ${item.unit} × Rp${cap.toLocaleString('id-ID')}/${item.unit} (${isCeilingPadding ? 'trimmed to prevent 100% ceiling padding' : 'capped <= 10% base costs'})`;
        if (item.subItems?.length === 1) {
          item.subItems[0].quantity = 1;
          item.subItems[0].unitCost = cap;
          item.subItems[0].subtotal = cap;
        }
      }
      const cleanDesc = (item.description || '').replace(/^\[(?:Estimated|TBD)[^\]]*\]\s*/i, '').trim();
      if (!cleanDesc || /^(?:contingency|kontingensi|buffer|cadangan)$/i.test(cleanDesc) || cleanDesc.length < 15) {
        item.description = '[Estimated] Cadangan operasional terstruktur (<= 10% biaya dasar) untuk penyesuaian produksi/revisi';
      }
    });
  }

  // Enforce ceiling strictly on AI-estimated items while keeping quantity × unitCost === amount exact!
  if (f.budgetCeiling !== undefined && f.budgetCeiling > 0) {
    const estItems = kept.filter((x) => x.costType === 'estimated' && x.amount > 0);
    const curEstSum = estItems.reduce((s, x) => s + x.amount, 0);
    const maxEstAllowed = Math.max(0, f.budgetCeiling - knownSum);
    if (curEstSum > maxEstAllowed && curEstSum > 0) {
      const ratio = (maxEstAllowed * 0.9) / curEstSum;
      const step = f.budgetCeiling >= 1_000_000 ? 10_000 : 1_000;
      estItems.forEach((item) => {
        const q = Math.max(1, item.quantity || 1);
        const scaledUc = Math.max(step, Math.floor(((item.unitCost || item.amount / q) * ratio) / step) * step);
        item.quantity = q;
        item.unitCost = scaledUc;
        item.amount = q * scaledUc;
        const u = item.unit || 'paket';
        item.calculationBasis = `${q} ${u} × Rp${scaledUc.toLocaleString('id-ID')}/${u}`;
        if (item.subItems?.length === 1) {
          item.subItems[0].quantity = q;
          item.subItems[0].unitCost = scaledUc;
          item.subItems[0].subtotal = item.amount;
        }
      });
    }
  }

  const finalKnownPlusEst = knownSum + kept.filter((x) => x.costType === 'estimated').reduce((s, x) => s + x.amount, 0);
  const fullyAllocatedToCeiling = f.budgetCeiling !== undefined && finalKnownPlusEst > 0 && finalKnownPlusEst >= f.budgetCeiling * 0.7;
  if (known.length && !fullyAllocatedToCeiling && !kept.some((k) => k.costType === 'tbd')) {
    kept.push({
      id: newId(),
      category: 'Production – Other Costs',
      description: '[TBD] Biaya produksi lain belum diberikan (NEEDS_CONFIRMATION)',
      amount: 0,
      costType: 'tbd',
      source: 'Pending User Input',
      authority: 'needs_confirmation',
      status: 'needs_confirmation',
    });
  }
  const keptCats = new Set(kept.map((x) => x.category.toLowerCase()));
  const dedupedKnown = known.filter((k) => !keptCats.has(k.category.toLowerCase()));
  return [...dedupedKnown, ...kept];
}

export const typeOf = (b: BudgetItem): CostType =>
  b.costType ??
  (b.authority === 'user_confirmed' || /data pengguna|alokasi brief/i.test(b.description)
    ? 'known'
    : b.amount === 0 && /tbd/i.test(b.description)
      ? 'tbd'
      : 'estimated');

export interface BudgetSummary {
  known: number;
  plannedAllocation: number;
  estimated: number;
  tbdCount: number;
  knownPlusEstimated: number;
  proposed: number;
  ceiling?: number;
  unallocatedCeiling?: number;
  proposedHeadroom?: number;
  remaining?: number;
  approved?: number;
  remainingApproved?: number;
  actual?: number;
  partial: boolean;
  arithmeticIssues: string[];
}

/**
 * Validates strict bottom-up budget arithmetic:
 * - Every subItem: quantity × unitCost === subtotal
 * - Every category with subItems: sum(subItems.subtotal) === category.amount
 * - Every category with quantity & unitCost: quantity × unitCost === category.amount
 * - Estimated items (amount > 0): must carry quantity, unitCost, calculationBasis
 * - Total === sum(non-TBD categories)
 * - Remaining === Budget Ceiling − Total Proposed Budget (if reported separately)
 */
export function validateBudgetArithmetic(
  pr: Pick<Proposal, 'budget' | 'facts'>,
  opts?: { reportedTotal?: number; reportedRemaining?: number },
): string[] {
  const issues: string[] = [];
  let sumNonTbd = 0;

  for (const b of pr.budget) {
    const ct = typeOf(b);
    if (ct !== 'tbd') sumNonTbd += b.amount || 0;

    if (b.subItems && b.subItems.length > 0) {
      let subSum = 0;
      for (const si of b.subItems) {
        const expectSi = Math.round((si.quantity || 0) * (si.unitCost || 0));
        if (expectSi !== Math.round(si.subtotal || 0)) {
          issues.push(
            `Selisih aritmetika sub-item "${si.name}" pada kategori "${b.category}": ${si.quantity} × Rp${si.unitCost.toLocaleString('id-ID')} = Rp${expectSi.toLocaleString('id-ID')}, tercatat Rp${si.subtotal.toLocaleString('id-ID')}`,
          );
        }
        subSum += si.subtotal || 0;
      }
      if (Math.round(subSum) !== Math.round(b.amount || 0)) {
        issues.push(
          `Subtotal kategori "${b.category}" (Rp${b.amount.toLocaleString('id-ID')}) tidak sama dengan jumlah item di dalamnya (Rp${subSum.toLocaleString('id-ID')})`,
        );
      }
    } else if (b.quantity !== undefined && b.unitCost !== undefined) {
      const expectAmt = Math.round(b.quantity * b.unitCost);
      if (expectAmt !== Math.round(b.amount || 0)) {
        issues.push(
          `Selisih aritmetika kategori "${b.category}": ${b.quantity} × Rp${b.unitCost.toLocaleString('id-ID')} = Rp${expectAmt.toLocaleString('id-ID')}, tercatat Rp${b.amount.toLocaleString('id-ID')}`,
        );
      }
    }

    if (ct === 'estimated' && (b.amount || 0) > 0) {
      if (b.quantity === undefined || b.unitCost === undefined || !b.calculationBasis?.trim()) {
        issues.push(`Budget Estimated "${b.category}" wajib memiliki quantity, unit cost, dan calculation basis`);
      }
    }
  }

  if (opts?.reportedTotal !== undefined && Math.round(opts.reportedTotal) !== Math.round(sumNonTbd)) {
    issues.push(
      `Total budget terlapor (Rp${opts.reportedTotal.toLocaleString('id-ID')}) tidak sama dengan penjumlahan seluruh kategori (Rp${sumNonTbd.toLocaleString('id-ID')})`,
    );
  }

  const ceiling = pr.facts?.budgetCeiling;
  let nonContingencyEst = 0;
  let nonContingencyKnown = 0;
  let contingencyAiEst = 0;
  for (const b of pr.budget) {
    const ct = typeOf(b);
    if (ct === 'tbd') continue;
    const isCont = isContingencyItem(b);
    if (ct === 'estimated') {
      if (isCont && b.authority !== 'user_confirmed') {
        contingencyAiEst += b.amount || 0;
        const cleanDesc = (b.description || '')
          .replace(/^\[(?:Estimated|TBD)[^\]]*\]\s*/i, '')
          .replace(/\([^)]*\)$/, '')
          .trim();
        if (!cleanDesc || /^(?:contingency|kontingensi|buffer|cadangan)$/i.test(cleanDesc) || cleanDesc.length < 12) {
          issues.push(`Contingency "${b.category}" wajib menyertakan justifikasi kebutuhan`);
        }
      } else if (!isCont) {
        nonContingencyEst += b.amount || 0;
      }
    } else if (!isCont) {
      nonContingencyKnown += b.amount || 0;
    }
  }
  const contingencyBase = nonContingencyEst > 0 ? nonContingencyEst : nonContingencyKnown;
  if (contingencyAiEst > 0 && contingencyBase > 0 && contingencyAiEst > Math.ceil(contingencyBase * 0.105)) {
    const pct = Math.round((contingencyAiEst / contingencyBase) * 100);
    issues.push(
      `Budget Contingency AI (Rp${contingencyAiEst.toLocaleString('id-ID')} / ${pct}%) melebihi batas maksimal 10% dari biaya dasar (Rp${contingencyBase.toLocaleString('id-ID')})`,
    );
  }
  if (
    ceiling !== undefined &&
    ceiling > 0 &&
    contingencyAiEst > 0 &&
    sumNonTbd >= ceiling * 0.99 &&
    nonContingencyEst + nonContingencyKnown < ceiling * 0.95
  ) {
    issues.push(
      `Arbitrary contingency padding terdeteksi menghabiskan ~100% Budget Ceiling (Rp${ceiling.toLocaleString('id-ID')})`,
    );
  }

  if (ceiling !== undefined && opts?.reportedRemaining !== undefined) {
    const expectedRemaining = ceiling - sumNonTbd;
    if (Math.round(opts.reportedRemaining) !== Math.round(expectedRemaining)) {
      issues.push(
        `Remaining budget terlapor (Rp${opts.reportedRemaining.toLocaleString('id-ID')}) tidak sesuai dengan Budget Ceiling − Total Proposed Budget (Rp${expectedRemaining.toLocaleString('id-ID')})`,
      );
    }
  }

  return issues;
}

export function summarizeBudget(pr: Pick<Proposal, 'budget' | 'facts'>, extra?: { approved?: number; actual?: number }): BudgetSummary {
  let known = 0;
  let estimated = 0;
  let tbdCount = 0;
  pr.budget.forEach((b) => {
    const t = typeOf(b);
    if (t === 'known') known += b.amount || 0;
    else if (t === 'estimated') estimated += b.amount || 0;
    else tbdCount++;
  });
  const total = known + estimated;
  const ceiling = pr.facts?.budgetCeiling;
  const unallocatedCeiling = ceiling !== undefined ? ceiling - known : undefined;
  const proposedHeadroom = ceiling !== undefined ? ceiling - total : undefined;
  const remaining = proposedHeadroom;
  const remainingApproved = extra?.approved !== undefined ? extra.approved - (extra.actual ?? 0) : undefined;
  return {
    known,
    plannedAllocation: known,
    estimated,
    tbdCount,
    knownPlusEstimated: total,
    proposed: total,
    ceiling,
    unallocatedCeiling,
    proposedHeadroom,
    remaining,
    approved: extra?.approved,
    remainingApproved,
    actual: extra?.actual,
    partial: tbdCount > 0,
    arithmeticIssues: validateBudgetArithmetic(pr),
  };
}
