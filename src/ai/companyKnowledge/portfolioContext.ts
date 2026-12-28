/**
 * Company Knowledge Phase 2B — Deterministic Company Portfolio Context & Safe Legacy Normalization
 *
 * Builds a compact, strictly company-isolated Company Portfolio Context header covering:
 *   A. Company Overview
 *   B. Brand Portfolio (Active vs Historical)
 *   C. Product Portfolio (Grouped by Brand; Active vs Historical vs Proposed)
 *   D. Business Performance (Safe legacy normalization + anti-double-counting relationships)
 *   E. Strategic Constraints (Owner decisions, positioning boundaries, operational constraints, missing info)
 *
 * Strict Data Governance:
 * - NEVER converts needs_review -> verified, proposed -> approved, estimated -> actual,
 *   historical -> active, or derived/reported aggregate -> independent source actual.
 * - NEVER guesses legacy performance classification from record names or amounts alone;
 *   uses explicit provenance/estimate flags and exact mathematical component-sum relationships,
 *   flagging ambiguous legacy records for review.
 * - NEVER mutates IndexedDB or input state objects.
 */
import { summarizeCompanyPerformanceNoDoubleCount } from './documentLearning';
import {
  detectOverlappingGovernanceIds,
  getCompanyScopedKnowledge,
  hasCircularApprovalWorkflow,
  isInternalPrimaryRecord,
  resolveMemberActiveAssignments,
  resolvePositionReportsTo,
} from './storage';
import type {
  Brand,
  CompanyKnowledgeState,
  CompanyPortfolioContext,
  CompanyVerificationStatus,
  LegacyPerformanceNormalizationEntry,
  PerformanceRecord,
  PerformanceRecordNature,
} from './types';

const UNCONFIRMED_PROVENANCE_RE =
  /\b(unconfirmed|not\s+explicitly\s+confirmed|attribution\s+not|belum\s+dikonfirmasi|atribusi.*belum|rough\s+estimate|estimasi\s+kasar|tanpa\s+iklan|without\s+ads|approx(?:imately)?|sekitar)\b/i;

function normKey(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function metricFamilyKey(metric: string | undefined): string {
  const m = normKey(metric);
  if (/net\s*profit|laba\s*bersih|profit/.test(m)) return 'net_profit';
  if (/gross\s*revenue|revenue|pendapatan|omzet/.test(m)) return 'revenue';
  if (/cumulative\s*sales|penjualan\s*kumulatif/.test(m)) return 'cumulative_sales';
  if (/monthly\s*sales|penjualan\s*bulanan/.test(m)) return 'monthly_sales';
  return m || 'metric';
}

function formatNumberId(value: number, unit: string): string {
  const u = (unit || '').trim();
  const absFormatted = Math.abs(value).toLocaleString('en-US');
  const sign = value < 0 ? '-' : '';
  if (/^(idr(?:\s*\(rp\))?|rp\.?)$/i.test(u)) return `${sign}Rp${absFormatted}`;
  if (/^(usd|\$)$/i.test(u)) return `${sign}$${absFormatted}`;
  return u ? `${sign}${absFormatted} ${u}` : `${sign}${absFormatted}`;
}

function formatCompactPeriod(start: string, end: string): string {
  const s = (start || '').trim();
  const e = (end || '').trim();
  if (!s || s.toUpperCase() === 'UNKNOWN') return e ? `≤${e}` : 'UNKNOWN';
  if (s === e) return s;
  const mStart = s.match(/^(\d{4}-\d{2})-01$/);
  const mEnd = e.match(/^(\d{4}-\d{2})-(28|29|30|31)$/);
  if (mStart && mEnd && mStart[1] === mEnd[1]) return mStart[1];
  return `${s}..${e}`;
}

function compactText(text: string | undefined, maxLen: number): string {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Safely normalizes legacy PerformanceRecords (`recordNature == null`) without mutating inputs.
 *
 * Rules (ZERO guessing from names or amounts alone):
 * 1. Already classified -> preserved untouched.
 * 2. Explicit `isEstimate === true` -> `estimated`, `isAggregate = false`.
 * 3. Explicit unconfirmed provenance/description -> `unconfirmed`, `isAggregate = false`.
 * 4. Exact mathematical component-sum relationship: `!brandId` record whose value equals the sum
 *    of `>= 2` distinct brand-attributed component records in the same `(period, unit, metricFamily)`
 *    (with shared document provenance or source confirmation) -> `source_reported_aggregate`,
 *    `isAggregate = true`, `componentRecordIds = [...]`.
 * 5. Brand-attributed record with explicit source provenance -> `source_actual`, `isAggregate = false`.
 * 6. Ambiguous legacy record -> preserved, classified conservatively as `unconfirmed`,
 *    and flagged `flaggedForReview = true` so it cannot bypass anti-double-counting safeguards.
 */
export function normalizeLegacyPerformanceRecords(
  records: readonly PerformanceRecord[],
  brands: readonly Brand[] = [],
): {
  normalized: PerformanceRecord[];
  audit: LegacyPerformanceNormalizationEntry[];
} {
  const active = records.filter((r) => r.status !== 'archived' && r.status !== 'superseded');
  const brandNameById = new Map(brands.map((b) => [b.id, b.name]));

  // Group by (periodStart, periodEnd, normalized unit, metricFamily) for exact component-sum matching
  const groups = new Map<string, PerformanceRecord[]>();
  for (const r of active) {
    const key = `${r.periodStart || ''}|${r.periodEnd || ''}|${normKey(r.unit)}|${metricFamilyKey(r.metric)}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  }

  const normalized: PerformanceRecord[] = [];
  const audit: LegacyPerformanceNormalizationEntry[] = [];

  for (const r of active) {
    const beforeNature = (r.recordNature ?? null) as PerformanceRecordNature | null;
    const beforeIsAggregate = Boolean(r.isAggregate);
    const provenanceText = `${r.description || ''} ${r.sourceExcerpt || ''}`.trim();
    const isUnconfirmedText = UNCONFIRMED_PROVENANCE_RE.test(provenanceText);
    const resolvedBrandId = isUnconfirmedText ? undefined : r.brandId;
    const resolvedBrandName = isUnconfirmedText
      ? undefined
      : r.brandName || (resolvedBrandId ? brandNameById.get(resolvedBrandId) : undefined);

    if (beforeNature) {
      normalized.push({ ...r, brandId: resolvedBrandId, brandName: resolvedBrandName });
      audit.push({
        recordId: r.id,
        metric: r.metric,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        value: r.value,
        unit: r.unit,
        beforeNature,
        afterNature: beforeNature,
        beforeIsAggregate,
        afterIsAggregate: beforeIsAggregate,
        componentRecordIds: r.componentRecordIds ? [...r.componentRecordIds] : undefined,
        reason: 'already_classified',
        flaggedForReview: false,
      });
      continue;
    }
    const key = `${r.periodStart || ''}|${r.periodEnd || ''}|${normKey(r.unit)}|${metricFamilyKey(r.metric)}`;
    const group = groups.get(key) || [];
    const brandComponents = group.filter(
      (c) =>
        c.id !== r.id &&
        Boolean(c.brandId) &&
        !c.isAggregate &&
        !c.isEstimate &&
        !UNCONFIRMED_PROVENANCE_RE.test(`${c.description || ''} ${c.sourceExcerpt || ''}`),
    );
    const distinctBrandIds = new Set(brandComponents.map((c) => c.brandId));
    const componentSum = brandComponents.reduce((sum, c) => sum + c.value, 0);
    const matchesExactComponentSum =
      !r.brandId &&
      distinctBrandIds.size >= 2 &&
      Math.abs(r.value - componentSum) <= Math.max(1, Math.abs(componentSum) * 0.0001) &&
      (Boolean(r.documentId && brandComponents.some((c) => c.documentId === r.documentId)) ||
        Boolean(r.source));

    let afterNature: PerformanceRecordNature;
    let afterIsAggregate = beforeIsAggregate;
    let componentRecordIds: string[] | undefined = r.componentRecordIds ? [...r.componentRecordIds] : undefined;
    let reason: LegacyPerformanceNormalizationEntry['reason'];
    let flaggedForReview = false;

    if (r.isEstimate) {
      afterNature = 'estimated';
      afterIsAggregate = false;
      reason = 'explicit_isEstimate_flag';
    } else if (UNCONFIRMED_PROVENANCE_RE.test(provenanceText)) {
      afterNature = 'unconfirmed';
      afterIsAggregate = false;
      reason = 'explicit_unconfirmed_provenance';
    } else if (matchesExactComponentSum) {
      afterNature = 'source_reported_aggregate';
      afterIsAggregate = true;
      componentRecordIds = brandComponents.map((c) => c.id);
      reason = 'exact_component_sum_relationship';
    } else if (Boolean(r.brandId) && Boolean(r.source || r.documentId || r.sourceExcerpt)) {
      afterNature = 'source_actual';
      afterIsAggregate = false;
      reason = 'brand_attributed_with_source_provenance';
    } else {
      // Cannot establish confidently from provenance or component relationships -> preserve & flag for review
      afterNature = 'unconfirmed';
      afterIsAggregate = beforeIsAggregate;
      reason = 'ambiguous_legacy_classification_requires_review';
      flaggedForReview = true;
    }

    normalized.push({
      ...r,
      brandId: resolvedBrandId,
      brandName: resolvedBrandName,
      recordNature: afterNature,
      isAggregate: afterIsAggregate,
      componentRecordIds,
    });
    audit.push({
      recordId: r.id,
      metric: r.metric,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      value: r.value,
      unit: r.unit,
      beforeNature,
      afterNature,
      beforeIsAggregate,
      afterIsAggregate,
      componentRecordIds,
      reason,
      flaggedForReview,
    });
  }

  return { normalized, audit };
}

export interface BuildPortfolioContextOptions {
  /** Allowed verification statuses (default includes verified, needs_review, proposed — each strictly labeled) */
  allowedStatuses?: CompanyVerificationStatus[];
  /** Character budget for formatted portfolio header (default 4200 chars) */
  maxChars?: number;
  /** Optional ISO reference date (YYYY-MM-DD) for temporal validity filtering (defaults to today) */
  asOfDate?: string;
}

/**
 * Builds a deterministic, strictly company-isolated Company Portfolio Context header.
 * Returns `undefined` when no active records exist for `companyId`.
 */
export function buildCompanyPortfolioContext(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  options?: BuildPortfolioContextOptions,
): CompanyPortfolioContext | undefined {
  const targetId = (companyId || '').trim();
  if (!state || !targetId) return undefined;

  const scoped = getCompanyScopedKnowledge(state, targetId);
  const allowed = new Set<CompanyVerificationStatus>(
    options?.allowedStatuses ?? ['verified', 'needs_review', 'proposed'],
  );
  const maxChars = options?.maxChars ?? 4200;

  let excludedArchivedCount = 0;
  const keep = <T extends { status: CompanyVerificationStatus }>(items: readonly T[]): T[] => {
    const out: T[] = [];
    for (const item of items) {
      if (item.status === 'archived') {
        excludedArchivedCount++;
        continue;
      }
      if (allowed.has(item.status)) out.push(item);
    }
    return out;
  };

  const todayIso = (options?.asOfDate || '').trim() || new Date().toISOString().slice(0, 10);
  const isCurrentlyEffective = (item: { effectiveDate?: string; validFrom?: string; validTo?: string }): boolean => {
    const start = item.effectiveDate || item.validFrom;
    if (start && start > todayIso) return false;
    if (item.validTo && item.validTo < todayIso) return false;
    return true;
  };

  const profiles = keep(scoped.companyProfiles).filter(isInternalPrimaryRecord);
  const brands = keep(scoped.brands).filter(isInternalPrimaryRecord);
  const guidelines = keep(scoped.brandGuidelines).filter(isInternalPrimaryRecord);
  const products = keep(scoped.products).filter(isInternalPrimaryRecord);
  const services = keep(scoped.services).filter(isInternalPrimaryRecord);
  const strategies = keep(scoped.businessStrategies).filter(isInternalPrimaryRecord);
  const findings = keep(scoped.documentFindings).filter(isInternalPrimaryRecord);
  const rawPerf = keep(scoped.performanceRecords).filter(isInternalPrimaryRecord);
  const docs = keep(scoped.documents);
  const activeDepartments = keep(scoped.departments).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activePositions = keep(scoped.positions || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeReportingLines = keep(scoped.reportingRelationships || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeMembers = keep(scoped.members).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeAssignments = keep(scoped.memberAssignments || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeAuthorities = keep(scoped.authorityRules || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeSops = keep(scoped.sops || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activePolicies = keep(scoped.policies || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);
  const activeWorkflows = keep(scoped.approvalWorkflows || []).filter(isInternalPrimaryRecord).filter(isCurrentlyEffective);

  const totalEligible =
    profiles.length +
    brands.length +
    guidelines.length +
    products.length +
    services.length +
    strategies.length +
    findings.length +
    rawPerf.length +
    activeDepartments.length +
    activePositions.length +
    activeReportingLines.length +
    activeMembers.length +
    activeAssignments.length +
    activeAuthorities.length +
    activeSops.length +
    activePolicies.length +
    activeWorkflows.length;

  if (totalEligible === 0) return undefined;

  const includedEntityIds: string[] = [];

  // --- A. Company Overview ---
  const primaryProfile = [...profiles].sort((a, b) => {
    const rank = (s: CompanyVerificationStatus) => (s === 'verified' ? 0 : s === 'needs_review' ? 1 : 2);
    return rank(a.status) - rank(b.status) || a.id.localeCompare(b.id);
  })[0];
  if (primaryProfile) includedEntityIds.push(primaryProfile.id);

  const channelSet = new Set<string>();
  for (const b of brands) {
    for (const ch of b.channels || []) {
      if (ch.trim()) channelSet.add(ch.trim());
    }
  }
  for (const s of strategies) {
    for (const ch of s.channelFocus || []) {
      if (ch.trim()) channelSet.add(ch.trim());
    }
  }
  // Extract sales channels mentioned explicitly in profile description if none in brands.channels
  if (channelSet.size === 0 && primaryProfile?.description) {
    const chMatches = primaryProfile.description.match(/\b(Etsy|Shopify|Shopee|Tokopedia|Instagram|Pinterest|TikTok|Amazon|Website)\b/gi);
    for (const m of chMatches || []) channelSet.add(m);
  }

  const overview = {
    companyName: primaryProfile?.name,
    legalName: primaryProfile?.legalName,
    industry: primaryProfile?.industry,
    businessModel: primaryProfile?.businessModel,
    salesChannels: [...channelSet].sort((a, b) => a.localeCompare(b)),
    operatingModel: primaryProfile?.description ? compactText(primaryProfile.description, 220) : undefined,
    verificationStatus: (primaryProfile?.status ?? 'not_recorded') as CompanyVerificationStatus | 'not_recorded',
    sourceRef: primaryProfile?.documentName || docs[0]?.fileName,
  };

  // --- B. Brand Portfolio (Active vs Historical, deterministic order) ---
  const sortedBrands = [...brands].sort((a, b) => a.name.localeCompare(b.name));
  const brandNameById = new Map(sortedBrands.map((b) => [b.id, b.name]));
  const activeBrands = sortedBrands
    .filter((b) => !b.isHistorical)
    .map((b) => {
      includedEntityIds.push(b.id);
      return {
        id: b.id,
        name: b.name,
        positioning: b.positioning ? compactText(b.positioning, 150) : undefined,
        targetMarket: b.targetMarket ? compactText(b.targetMarket, 120) : undefined,
        channels: b.channels && b.channels.length ? [...b.channels] : undefined,
        description: b.description ? compactText(b.description, 150) : undefined,
        verificationStatus: b.status,
      };
    });
  const historicalBrands = sortedBrands
    .filter((b) => Boolean(b.isHistorical))
    .map((b) => {
      includedEntityIds.push(b.id);
      return {
        id: b.id,
        name: b.name,
        positioning: b.positioning ? compactText(b.positioning, 120) : undefined,
        description: b.description ? compactText(b.description, 150) : undefined,
        verificationStatus: b.status,
      };
    });

  // --- C. Product Portfolio (Grouped by Brand; Active vs Historical vs Proposed) ---
  const groupMap = new Map<
    string,
    {
      brandId?: string;
      brandName: string;
      active: CompanyPortfolioContext['products']['byBrand'][number]['active'];
      historical: CompanyPortfolioContext['products']['byBrand'][number]['historical'];
      proposed: CompanyPortfolioContext['products']['byBrand'][number]['proposed'];
    }
  >();

  const ensureBrandGroup = (brandId?: string) => {
    const key = brandId && brandNameById.has(brandId) ? brandId : '__unassigned__';
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        brandId: key === '__unassigned__' ? undefined : key,
        brandName: key === '__unassigned__' ? 'Company-level / Unassigned Brand' : brandNameById.get(key)!,
        active: [],
        historical: [],
        proposed: [],
      });
    }
    return groupMap.get(key)!;
  };

  const sortedProducts = [...products].sort((a, b) => a.name.localeCompare(b.name));
  for (const p of sortedProducts) {
    includedEntityIds.push(p.id);
    const g = ensureBrandGroup(p.brandId);
    if (p.status === 'proposed') {
      g.proposed.push({ id: p.id, name: p.name, category: p.category, verificationStatus: p.status });
    } else if (p.isHistorical) {
      g.historical.push({ id: p.id, name: p.name, category: p.category, verificationStatus: p.status });
    } else {
      g.active.push({
        id: p.id,
        name: p.name,
        category: p.category,
        priceRange: p.priceRange,
        verificationStatus: p.status,
      });
    }
  }
  const sortedServices = [...services].sort((a, b) => a.name.localeCompare(b.name));
  for (const svc of sortedServices) {
    includedEntityIds.push(svc.id);
    const g = ensureBrandGroup(svc.brandId);
    if (svc.status === 'proposed') {
      g.proposed.push({ id: svc.id, name: `${svc.name} (Service)`, category: svc.category, verificationStatus: svc.status });
    } else if (svc.isHistorical) {
      g.historical.push({ id: svc.id, name: `${svc.name} (Service)`, category: svc.category, verificationStatus: svc.status });
    } else {
      g.active.push({ id: svc.id, name: `${svc.name} (Service)`, category: svc.category, verificationStatus: svc.status });
    }
  }
  const productsByBrand = [...groupMap.values()].sort((a, b) => {
    if (!a.brandId && b.brandId) return 1;
    if (a.brandId && !b.brandId) return -1;
    return a.brandName.localeCompare(b.brandName);
  });

  // --- D. Business Performance (Safe Legacy Normalization + Anti-Double-Counting) ---
  const { normalized: normPerf, audit: legacyNormalization } = normalizeLegacyPerformanceRecords(rawPerf, sortedBrands);
  const auditById = new Map(legacyNormalization.map((a) => [a.recordId, a]));

  const sortedPerf = [...normPerf].sort(
    (a, b) =>
      (a.periodStart || '').localeCompare(b.periodStart || '') ||
      (a.metric || '').localeCompare(b.metric || '') ||
      (a.isAggregate ? 1 : 0) - (b.isAggregate ? 1 : 0) ||
      (a.brandName || '').localeCompare(b.brandName || ''),
  );
  for (const pr of sortedPerf) includedEntityIds.push(pr.id);

  // Compute safe period rollups for financial currency records (IDR / IDR (Rp) / Rp / USD)
  const currencyRecords = sortedPerf.filter((r) => /^(idr(?:\s*\(rp\))?|rp\.?|usd|\$)$/i.test((r.unit || '').trim()));
  const safePeriodRollups = summarizeCompanyPerformanceNoDoubleCount(currencyRecords, {
    excludeUnconfirmed: false,
    excludeEstimates: false,
  }).periods;

  const performanceRecordsOut = sortedPerf.map((r) => {
    const aud = auditById.get(r.id);
    return {
      id: r.id,
      brandId: r.brandId,
      brandName: r.brandName,
      metric: r.metric,
      value: r.value,
      unit: r.unit,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      recordNature: r.recordNature || 'unconfirmed',
      isAggregate: Boolean(r.isAggregate),
      componentRecordIds: r.componentRecordIds,
      verificationStatus: r.verificationStatus || r.status,
      flaggedForReview: Boolean(aud?.flaggedForReview),
      note: r.description ? compactText(r.description, 110) : undefined,
    };
  });

  // --- E. Strategic Constraints ---
  const ownerDecisions: CompanyPortfolioContext['strategicConstraints']['ownerDecisions'] = [];
  const positioningBoundaries: CompanyPortfolioContext['strategicConstraints']['positioningBoundaries'] = [];
  const operationalConstraints: CompanyPortfolioContext['strategicConstraints']['operationalConstraints'] = [];
  const missingInformation: CompanyPortfolioContext['strategicConstraints']['missingInformation'] = [];

  for (const s of [...strategies].sort((a, b) => a.title.localeCompare(b.title))) {
    includedEntityIds.push(s.id);
    const summary = compactText(
      [s.description, ...(s.strategicPillars || [])].filter(Boolean).join('; '),
      180,
    );
    ownerDecisions.push({ id: s.id, title: s.title, summary: summary || s.title, verificationStatus: s.status });
    for (const c of s.constraints || []) {
      if (c.trim()) {
        positioningBoundaries.push({
          id: `${s.id}-c`,
          title: `${s.title} Constraint`,
          detail: compactText(c, 160),
          verificationStatus: s.status,
        });
      }
    }
  }

  for (const bg of [...guidelines].sort((a, b) => a.title.localeCompare(b.title))) {
    includedEntityIds.push(bg.id);
    const bName = brandNameById.get(bg.brandId) || bg.title;
    const parts = [
      bg.toneOfVoice ? `Tone: ${bg.toneOfVoice}` : '',
      bg.visualIdentityNotes ? `Visual: ${bg.visualIdentityNotes}` : '',
      bg.dontRules?.length ? `Don't: ${bg.dontRules.join('; ')}` : '',
    ].filter(Boolean);
    if (parts.length) {
      positioningBoundaries.push({
        id: bg.id,
        title: `${bName} Guideline`,
        detail: compactText(parts.join(' | '), 180),
        verificationStatus: bg.status,
      });
    }
  }

  for (const f of [...findings].sort((a, b) => a.title.localeCompare(b.title))) {
    includedEntityIds.push(f.id);
    const detail = compactText(f.summary || f.description || '', 200);
    if (f.informationClass === 'owner_approved_decision') {
      ownerDecisions.push({ id: f.id, title: f.title, summary: detail, verificationStatus: f.status });
    } else if (f.informationClass === 'missing_information') {
      missingInformation.push({ id: f.id, title: f.title, detail, verificationStatus: f.status });
    } else if (f.informationClass === 'operational_info') {
      operationalConstraints.push({ id: f.id, title: f.title, detail, verificationStatus: f.status });
    } else if (f.informationClass === 'company_fact' && /constraint|limit|capaci|batasa|operasional|pricing|harga/i.test(`${f.title} ${detail}`)) {
      operationalConstraints.push({ id: f.id, title: f.title, detail, verificationStatus: f.status });
    }
  }

  // --- Format compact deterministic text within maxChars (preserving ALL 5 sections A–E) ---
  const lines: string[] = [];
  lines.push('=== COMPANY PORTFOLIO CONTEXT (AUTHORITATIVE COMPANY ORIENTATION) ===');
  lines.push(
    'GOVERNANCE (ANTI-DOUBLE-COUNTING FINANCIAL RULE): Preserve exact status tags ([verified],[needs_review],[proposed],[historical],[source_actual],[source_reported_aggregate],[estimated],[unconfirmed]). Never promote needs_review->verified or proposed->approved. NEVER sum [AGGREGATE TOTAL] with brand components.',
  );

  // Section A
  lines.push('\n[A. COMPANY OVERVIEW]');
  const ovParts: string[] = [];
  if (overview.companyName) ovParts.push(`Company: ${overview.companyName}${overview.legalName ? ` (${overview.legalName})` : ''}`);
  if (overview.industry) ovParts.push(`Industry: ${overview.industry}`);
  if (overview.businessModel) ovParts.push(`Model: ${compactText(overview.businessModel, 140)}`);
  if (overview.salesChannels.length) ovParts.push(`Channels: ${overview.salesChannels.join(', ')}`);
  if (overview.operatingModel) ovParts.push(`Ops: ${compactText(overview.operatingModel, 170)}`);
  ovParts.push(`Status: [${overview.verificationStatus}]${overview.sourceRef ? ` (${overview.sourceRef})` : ''}`);
  lines.push(`- ${ovParts.join(' | ')}`);

  // Section B
  if (activeBrands.length || historicalBrands.length) {
    lines.push('\n[B. BRAND PORTFOLIO]');
    for (const b of activeBrands) {
      const desc = [
        b.positioning ? compactText(b.positioning, 110) : '',
        b.targetMarket ? `Target: ${compactText(b.targetMarket, 90)}` : '',
        b.channels?.length ? `Ch: ${b.channels.join(',')}` : '',
        !b.positioning && b.description ? compactText(b.description, 110) : '',
      ]
        .filter(Boolean)
        .join(' | ');
      lines.push(`- ACTIVE: ${b.name} [${b.verificationStatus}]${desc ? ` — ${desc}` : ''}`);
    }
    for (const hb of historicalBrands) {
      lines.push(
        `- HISTORICAL: ${hb.name} [${hb.verificationStatus}|historical]${hb.description ? ` — ${compactText(hb.description, 110)}` : ''}`,
      );
    }
  }

  // Section C (deduplicate near-identical proposed names within the same brand group)
  const secCLines: string[] = [];
  if (productsByBrand.length) {
    secCLines.push('\n[C. PRODUCT PORTFOLIO]');
    for (const grp of productsByBrand) {
      const segs: string[] = [];
      if (grp.active.length) {
        segs.push(`Active: ${grp.active.map((p) => `${p.name} [${p.verificationStatus}]`).join(', ')}`);
      }
      if (grp.historical.length) {
        segs.push(`Historical: ${grp.historical.map((p) => `${p.name} [${p.verificationStatus}|historical]`).join(', ')}`);
      }
      if (grp.proposed.length) {
        // Deduplicate strict prefix duplicates (e.g. "Canva listing-image templates" vs "... for wall-art sellers")
        const dedupedProposed = grp.proposed.filter((p, idx, arr) => {
          const pk = normKey(p.name);
          return !arr.some((other, j) => j !== idx && normKey(other.name).startsWith(pk) && normKey(other.name).length > pk.length);
        });
        segs.push(`Proposed (NOT APPROVED): ${dedupedProposed.map((p) => `${p.name} [proposed]`).join(', ')}`);
      }
      if (segs.length) secCLines.push(`- ${grp.brandName}: ${segs.join(' | ')}`);
    }
  }

  // Section D (deterministically grouped by brand + metric + recordNature + status)
  const secDLines: string[] = [];
  if (performanceRecordsOut.length) {
    secDLines.push('\n[D. BUSINESS PERFORMANCE (HISTORICAL — ANTI-DOUBLE-COUNTING ENFORCED)]');
    const groupedPerf = new Map<
      string,
      {
        owner: string;
        metric: string;
        recordNature: PerformanceRecordNature;
        verificationStatus: CompanyVerificationStatus;
        isAggregate: boolean;
        flaggedForReview: boolean;
        entries: string[];
      }
    >();

    for (const pr of performanceRecordsOut) {
      const owner = pr.brandName || (pr.isAggregate ? 'Combined (Aggregate)' : 'Unattributed');
      const gKey = `${owner}|${pr.metric}|${pr.recordNature}|${pr.verificationStatus}|${pr.isAggregate ? '1' : '0'}|${pr.flaggedForReview ? '1' : '0'}`;
      if (!groupedPerf.has(gKey)) {
        groupedPerf.set(gKey, {
          owner,
          metric: pr.metric,
          recordNature: pr.recordNature,
          verificationStatus: pr.verificationStatus,
          isAggregate: pr.isAggregate,
          flaggedForReview: pr.flaggedForReview,
          entries: [],
        });
      }
      const pLabel = formatCompactPeriod(pr.periodStart, pr.periodEnd);
      const valStr = formatNumberId(pr.value, pr.unit);
      const compNote = pr.isAggregate && pr.componentRecordIds?.length ? ` (sum of ${pr.componentRecordIds.length} components)` : '';
      const extra =
        (pr.recordNature === 'unconfirmed' || pr.recordNature === 'estimated') && pr.note
          ? ` (${compactText(pr.note, 52)})`
          : '';
      groupedPerf.get(gKey)!.entries.push(`${pLabel}: ${valStr}${compNote}${extra}`);
    }

    for (const grp of groupedPerf.values()) {
      const aggTag = grp.isAggregate ? ' [AGGREGATE TOTAL — DO NOT SUM WITH COMPONENTS]' : '';
      const revTag = grp.flaggedForReview ? ' [LEGACY_FLAGGED_FOR_REVIEW]' : '';
      secDLines.push(
        `- ${grp.owner} | ${grp.metric} [${grp.recordNature}|${grp.verificationStatus}]${aggTag}${revTag}: ${grp.entries.join('; ')}`,
      );
    }

    if (safePeriodRollups.length) {
      const rollupSummary = safePeriodRollups
        .filter((s) => s.excludedAggregateCount > 0 || s.includesUnconfirmed)
        .map((s) => {
          const p = formatCompactPeriod(s.periodStart, s.periodEnd);
          const tag = s.includesUnconfirmed
            ? 'unconfirmed'
            : `components=${formatNumberId(s.componentSum, s.unit)}, excluded_agg=${s.excludedAggregateCount}`;
          return `${p}: ${formatNumberId(s.safeTotal, s.unit)} (${tag})`;
        });
      if (rollupSummary.length) {
        secDLines.push(`- Safe Period Check (0 double-count): ${rollupSummary.join('; ')}`);
      }
    }
  }

  // Section E (deduplicate near-identical owner decisions & reserve guaranteed budget so Missing Info is NEVER clipped!)
  const dedupOwnerDecisions = ownerDecisions.filter((d, idx, arr) => {
    const tokensA = new Set(normKey(d.summary).split(' ').filter((w) => w.length > 3));
    return !arr.slice(0, idx).some((prev) => {
      const tokensB = new Set(normKey(prev.summary).split(' ').filter((w) => w.length > 3));
      if (tokensA.size === 0 || tokensB.size === 0) return false;
      let inter = 0;
      for (const t of tokensA) if (tokensB.has(t)) inter++;
      return inter / Math.min(tokensA.size, tokensB.size) >= 0.7;
    });
  });

  const secELines: string[] = [];
  if (
    dedupOwnerDecisions.length ||
    positioningBoundaries.length ||
    operationalConstraints.length ||
    missingInformation.length
  ) {
    secELines.push('\n[E. STRATEGIC CONSTRAINTS & MISSING INFORMATION]');
    for (const d of dedupOwnerDecisions.slice(0, 5)) {
      secELines.push(`- Owner Decision [${d.verificationStatus}]: ${d.title} — ${compactText(d.summary, 95)}`);
    }
    for (const pb of positioningBoundaries.slice(0, 4)) {
      secELines.push(`- Positioning Boundary [${pb.verificationStatus}]: ${pb.title} — ${compactText(pb.detail, 90)}`);
    }
    for (const oc of operationalConstraints.slice(0, 3)) {
      secELines.push(`- Operational Constraint [${oc.verificationStatus}]: ${oc.title} — ${compactText(oc.detail, 90)}`);
    }
    for (const mi of missingInformation.slice(0, 5)) {
      secELines.push(`- Missing Info [NEEDS_CONFIRMATION|${mi.verificationStatus}]: ${mi.title} — ${compactText(mi.detail, 110)}`);
    }
  }

  // --- F. Organization (Phase B1 — active, currently effective departments, positions & reporting lines) ---
  const deptNameById = new Map(activeDepartments.map((d) => [d.id, d.name]));
  const posTitleById = new Map(activePositions.map((p) => [p.id, p.title]));

  const orgDepartments = [...activeDepartments]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => {
      includedEntityIds.push(d.id);
      return {
        id: d.id,
        name: d.name,
        parentDepartmentName: d.parentDepartmentId ? deptNameById.get(d.parentDepartmentId) : undefined,
        verificationStatus: d.status,
      };
    });

  const ambiguousRelIds = new Set<string>();
  const orgPositions = [...activePositions]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((p) => {
      includedEntityIds.push(p.id);
      const repRes = resolvePositionReportsTo(p, scoped.reportingRelationships, { asOfDate: todayIso });
      if (repRes.ambiguous) {
        for (const rid of repRes.conflictingRelationshipIds) ambiguousRelIds.add(rid);
      }
      const reportsToTitle = repRes.ambiguous
        ? `[AMBIGUOUS CONFLICT: ${repRes.conflictingManagerIds.map((id) => posTitleById.get(id) || id).join(' vs ')} — human review required]`
        : repRes.managerPositionId
          ? posTitleById.get(repRes.managerPositionId)
          : undefined;
      return {
        id: p.id,
        title: p.title,
        departmentName: p.departmentId ? deptNameById.get(p.departmentId) : undefined,
        level: p.level,
        reportsToTitle,
        verificationStatus: p.status,
      };
    });

  const orgReportingLines = [...activeReportingLines]
    .map((r) => {
      includedEntityIds.push(r.id);
      const subTitle = r.subordinatePositionId ? posTitleById.get(r.subordinatePositionId) : undefined;
      const mgrTitle = r.managerPositionId ? posTitleById.get(r.managerPositionId) : undefined;
      if (!subTitle || !mgrTitle) return null;
      return {
        id: r.id,
        subordinateTitle: subTitle,
        managerTitle: mgrTitle,
        relationType: r.relationType,
        verificationStatus: r.status,
        isConflicting: ambiguousRelIds.has(r.id),
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.subordinateTitle.localeCompare(b.subordinateTitle));

  const memberNameById = new Map(activeMembers.map((m) => [m.id, m.name]));
  const orgMembers = [...activeMembers]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => {
      includedEntityIds.push(m.id);
      const aRes = resolveMemberActiveAssignments(m.id, targetId, scoped.memberAssignments, { asOfDate: todayIso });
      for (const a of aRes.activeAssignments) includedEntityIds.push(a.id);
      const positionTitles = aRes.activeAssignments
        .map((a) => posTitleById.get(a.positionId))
        .filter((x): x is string => Boolean(x));
      return {
        id: m.id,
        name: m.name,
        positionTitles,
        departmentName: m.departmentId ? deptNameById.get(m.departmentId) : undefined,
        hasAssignmentConflict: aRes.hasConflictingPrimary,
        verificationStatus: m.status,
      };
    });

  const orgAuthorities = [...activeAuthorities]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((ar) => {
      includedEntityIds.push(ar.id);
      const holderParts = [
        ar.holderMemberId ? memberNameById.get(ar.holderMemberId) : undefined,
        ar.holderPositionId ? posTitleById.get(ar.holderPositionId) : undefined,
      ].filter(Boolean);
      return {
        id: ar.id,
        title: ar.title,
        authorityType: ar.authorityType,
        holderLabel: holderParts.length ? holderParts.join(' / ') : 'Unspecified',
        scope: compactText(ar.scope, 90),
        isAmbiguous: ar.isAmbiguous,
        verificationStatus: ar.status,
      };
    });

  const hasOrgSection =
    orgDepartments.length > 0 ||
    orgPositions.length > 0 ||
    orgReportingLines.length > 0 ||
    orgMembers.length > 0 ||
    orgAuthorities.length > 0;
  const secFLines: string[] = [];
  if (hasOrgSection) {
    secFLines.push('\n[F. ORGANIZATION]');
    if (orgDepartments.length) {
      const deptSummary = orgDepartments
        .slice(0, 8)
        .map((d) => `${d.name}${d.parentDepartmentName ? ` (Parent: ${d.parentDepartmentName})` : ''} [${d.verificationStatus}]`)
        .join('; ');
      secFLines.push(`- Departments: ${deptSummary}`);
    }
    if (orgPositions.length) {
      const posSummary = orgPositions
        .slice(0, 8)
        .map(
          (p) =>
            `${p.title}${p.departmentName ? ` (${p.departmentName})` : ''}${p.reportsToTitle ? ` -> ${p.reportsToTitle}` : ''} [${p.verificationStatus}]`,
        )
        .join('; ');
      secFLines.push(`- Key Positions: ${posSummary}`);
    }
    if (orgReportingLines.length) {
      const relSummary = orgReportingLines
        .slice(0, 8)
        .map(
          (r) =>
            `${r.subordinateTitle} -> ${r.managerTitle} (${r.relationType}) [${r.verificationStatus}${r.isConflicting ? '|CONFLICT: human review required' : ''}]`,
        )
        .join('; ');
      secFLines.push(`- Reporting Lines: ${relSummary}`);
    }
    if (orgMembers.length) {
      const memSummary = orgMembers
        .slice(0, 8)
        .map(
          (m) =>
            `${m.name}${m.positionTitles.length ? ` (${m.positionTitles.join(', ')})` : ''}${m.hasAssignmentConflict ? ' [CONFLICTING PRIMARY ASSIGNMENTS]' : ''} [${m.verificationStatus}]`,
        )
        .join('; ');
      secFLines.push(`- People: ${memSummary}`);
    }
    if (orgAuthorities.length) {
      const authSummary = orgAuthorities
        .slice(0, 6)
        .map(
          (a) =>
            `${a.title} (${a.authorityType}, Holder: ${a.holderLabel}, Scope: ${a.scope}) [${a.verificationStatus}${a.isAmbiguous ? '|AMBIGUOUS' : ''}]`,
        )
        .join('; ');
      secFLines.push(`- Decision Authorities: ${authSummary}`);
    }
  }

  // --- G. SOPs, Policies & Approval Workflows (Phase B3 — cleanly separated from Section F) ---
  const overlapSopIds = detectOverlappingGovernanceIds(activeSops, targetId, { asOfDate: todayIso });
  const overlapPolicyIds = detectOverlappingGovernanceIds(activePolicies, targetId, { asOfDate: todayIso });

  const govSops = [...activeSops]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((s) => {
      includedEntityIds.push(s.id);
      return {
        id: s.id,
        sopCode: s.sopCode,
        title: s.title,
        versionLabel: s.versionLabel,
        stepCount: (s.steps || []).length,
        isExpiredReview: Boolean(s.reviewDate && s.reviewDate < todayIso),
        hasOverlapConflict: overlapSopIds.has(s.id),
        verificationStatus: s.status,
      };
    });

  const govPolicies = [...activePolicies]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((p) => {
      includedEntityIds.push(p.id);
      return {
        id: p.id,
        policyCode: p.policyCode,
        title: p.title,
        category: p.category,
        versionLabel: p.versionLabel,
        isExpiredReview: Boolean(p.reviewDate && p.reviewDate < todayIso),
        hasOverlapConflict: overlapPolicyIds.has(p.id),
        verificationStatus: p.status,
      };
    });

  const govWorkflows = [...activeWorkflows]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((w) => {
      includedEntityIds.push(w.id);
      const isCircular = Boolean(w.hasCircularEscalation || hasCircularApprovalWorkflow(w.steps));
      return {
        id: w.id,
        title: w.title,
        triggerCondition: w.triggerCondition ? compactText(w.triggerCondition, 80) : undefined,
        stepCount: (w.steps || []).length,
        hasAmbiguousApprover: (w.steps || []).some((st) => st.isAmbiguousApprover),
        hasCircularEscalation: isCircular || undefined,
        verificationStatus: w.status,
      };
    });

  const hasGovSection = govSops.length > 0 || govPolicies.length > 0 || govWorkflows.length > 0;
  const secGLines: string[] = [];
  if (hasGovSection) {
    secGLines.push('\n[G. SOPS, POLICIES & APPROVAL WORKFLOWS]');
    if (govSops.length) {
      secGLines.push(
        `- SOPs: ${govSops
          .slice(0, 6)
          .map(
            (s) =>
              `${s.sopCode ? `${s.sopCode} ` : ''}${s.title}${s.versionLabel ? ` (${s.versionLabel})` : ''} (${s.stepCount} steps) [${s.verificationStatus}${s.hasOverlapConflict ? '|OVERLAP CONFLICT' : ''}${s.isExpiredReview ? '|REVIEW OVERDUE' : ''}]`,
          )
          .join('; ')}`,
      );
    }
    if (govPolicies.length) {
      secGLines.push(
        `- Policies: ${govPolicies
          .slice(0, 6)
          .map(
            (p) =>
              `${p.policyCode ? `${p.policyCode} ` : ''}${p.title}${p.category ? ` (${p.category})` : ''}${p.versionLabel ? ` ${p.versionLabel}` : ''} [${p.verificationStatus}${p.hasOverlapConflict ? '|OVERLAP CONFLICT' : ''}${p.isExpiredReview ? '|REVIEW OVERDUE' : ''}]`,
          )
          .join('; ')}`,
      );
    }
    if (govWorkflows.length) {
      secGLines.push(
        `- Approval Workflows: ${govWorkflows
          .slice(0, 6)
          .map(
            (w) =>
              `${w.title}${w.triggerCondition ? ` (Trigger: ${w.triggerCondition})` : ''} (${w.stepCount} steps) [${w.verificationStatus}${w.hasCircularEscalation ? '|CIRCULAR ESCALATION CONFLICT — INVALID CHAIN' : ''}${w.hasAmbiguousApprover ? '|AMBIGUOUS APPROVER' : ''}]`,
          )
          .join('; ')}`,
      );
    }
  }

  // Assemble all sections A–E first (NEVER sacrifice Sections A–E for Section F or G)
  const headText = [...lines, ...secCLines].join('\n');
  const secDText = secDLines.join('\n');
  const secEText = secELines.join('\n');
  let secFText = secFLines.join('\n');
  if (secFText.length > 900) {
    secFText = `${secFText.slice(0, 895).trimEnd()}…`;
  }
  let secGText = secGLines.join('\n');
  if (secGText.length > 800) {
    secGText = `${secGText.slice(0, 795).trimEnd()}…`;
  }

  let baseAE = [headText, secDText, secEText].filter(Boolean).join('\n');
  if (baseAE.length > maxChars) {
    // Preserve Section E intact; compact Section D or head only if strictly needed
    const remainingForD = Math.max(400, maxChars - headText.length - secEText.length - 60);
    const trimmedD = secDText.length > remainingForD ? `${secDText.slice(0, remainingForD).trimEnd()}…` : secDText;
    baseAE = [headText, trimmedD, secEText].filter(Boolean).join('\n');
    if (baseAE.length > maxChars) {
      baseAE = `${baseAE.slice(0, maxChars - 45).trimEnd()}\n… [Portfolio header truncated to budget]`;
    }
  }

  let formattedText = baseAE;
  if (secFText) {
    const remainingForF = maxChars - formattedText.length - 2;
    if (remainingForF >= 120) {
      const fittedF = secFText.length <= remainingForF ? secFText : `${secFText.slice(0, remainingForF - 4).trimEnd()}…`;
      formattedText = `${formattedText}\n${fittedF}`;
    }
  }
  if (secGText) {
    const remainingForG = maxChars - formattedText.length - 2;
    if (remainingForG >= 120) {
      const fittedG = secGText.length <= remainingForG ? secGText : `${secGText.slice(0, remainingForG - 4).trimEnd()}…`;
      formattedText = `${formattedText}\n${fittedG}`;
    }
  }

  return {
    companyId: targetId,
    overview,
    brands: { active: activeBrands, historical: historicalBrands },
    products: { byBrand: productsByBrand },
    performance: {
      records: performanceRecordsOut,
      safePeriodRollups,
      legacyNormalization,
    },
    strategicConstraints: {
      ownerDecisions,
      positioningBoundaries,
      operationalConstraints,
      missingInformation,
    },
    ...(hasOrgSection
      ? {
          organization: {
            departments: orgDepartments,
            positions: orgPositions,
            reportingLines: orgReportingLines,
            ...(orgMembers.length ? { members: orgMembers } : {}),
            ...(orgAuthorities.length ? { authorities: orgAuthorities } : {}),
          },
        }
      : {}),
    ...(hasGovSection
      ? {
          governance: {
            sops: govSops,
            policies: govPolicies,
            approvalWorkflows: govWorkflows,
          },
        }
      : {}),
    includedEntityIds: [...new Set(includedEntityIds)],
    excludedArchivedCount,
    formattedText,
    charCount: formattedText.length,
  };
}
