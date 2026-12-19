/**
 * ARAHKAN Phase 3 — Strategic Assessment, Multi-Brand Scope, Fact Ledger,
 * 10-Dimension Readiness Assessment, Campaign Necessity Gate & 17-Section Report Service
 *
 * Strict Governance:
 * - Derived dynamically from Company Knowledge (never hardcoded to any single company).
 * - Never writes AI hypotheses into Company Knowledge.
 * - Never promotes needs_review -> VERIFIED_FACT or proposed -> approved.
 * - Never auto-approves Campaign Necessity Gate (explicit authorized user action required).
 */
import {
  buildCompanyPortfolioContext,
  getCompanyScopedKnowledge,
  type Brand,
  type CompanyKnowledgeState,
} from '../companyKnowledge';
import { getApprovedDecision } from './decisionService';
import { createAuditEvent, uid } from './storage';
import type {
  ArahkanFactItem,
  ArahkanScopeSelection,
  ArahkanSession,
  AssessmentReviewStatus,
  CampaignNecessityDecision,
  CampaignNecessityGate,
  FactLedgerClass,
  ReadinessDimensionItem,
  ReadinessDimensionKey,
  ReadinessStatus,
  StrategicBriefSection,
} from './types';

export const READINESS_DIMENSIONS: Array<{ key: ReadinessDimensionKey; labelEn: string; labelId: string }> = [
  { key: 'business_objective_clarity', labelEn: '1. Business Objective Clarity', labelId: '1. Kejelasan Tujuan Bisnis' },
  { key: 'business_market_info', labelEn: '2. Business & Market Information', labelId: '2. Informasi Bisnis & Pasar' },
  { key: 'audience_understanding', labelEn: '3. Audience Understanding', labelId: '3. Pemahaman Audiens' },
  { key: 'product_service_readiness', labelEn: '4. Product / Service Readiness', labelId: '4. Kesiapan Produk / Layanan' },
  { key: 'brand_readiness', labelEn: '5. Brand Readiness', labelId: '5. Kesiapan Brand' },
  { key: 'operational_capacity', labelEn: '6. Operational Capacity', labelId: '6. Kapasitas Operasional' },
  { key: 'creative_production_capacity', labelEn: '7. Creative Production Capacity', labelId: '7. Kapasitas Produksi Kreatif' },
  { key: 'budget_availability', labelEn: '8. Budget Availability & Approval', labelId: '8. Ketersediaan & Persetujuan Budget' },
  { key: 'kpi_measurement_readiness', labelEn: '9. KPI & Measurement Readiness', labelId: '9. Kesiapan KPI & Pengukuran' },
  { key: 'channel_distribution_readiness', labelEn: '10. Channel & Distribution Readiness', labelId: '10. Kesiapan Kanal & Distribusi' },
];

export function createDefaultReadinessAssessment(lang: 'id' | 'en' = 'id'): ReadinessDimensionItem[] {
  return READINESS_DIMENSIONS.map((d) => ({
    key: d.key,
    label: lang === 'id' ? d.labelId : d.labelEn,
    status: 'UNKNOWN',
    evidence: '',
    missingRequirements: [],
  }));
}

/**
 * Dynamically extracts active selectable brands and excluded historical brands
 * from Company Knowledge for a given companyId.
 */
export function getSelectableCompanyBrands(
  ck: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
): { activeBrands: Brand[]; historicalBrands: Brand[] } {
  if (!ck || !companyId) return { activeBrands: [], historicalBrands: [] };
  const scoped = getCompanyScopedKnowledge(ck, companyId);
  const nonArchived = scoped.brands
    .filter((b) => b.status !== 'archived')
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    activeBrands: nonArchived.filter((b) => !b.isHistorical),
    historicalBrands: nonArchived.filter((b) => Boolean(b.isHistorical)),
  };
}

/** Backward-compatible 7-class Fact Ledger classifier */
export function resolveFactLedgerClass(fact: ArahkanFactItem): FactLedgerClass {
  if (fact.ledgerClass) return fact.ledgerClass;
  if (fact.kind === 'missing_info' || fact.status === 'needs_confirmation') return 'MISSING_INFORMATION';
  if (fact.kind === 'assumption' || fact.status === 'assumption') return 'HYPOTHESIS';
  if (fact.status === 'confirmed') return 'VERIFIED_FACT';
  if (fact.status === 'proposed') return 'PROPOSED';
  return 'NEEDS_REVIEW';
}

function formatScopeLabel(scope?: ArahkanScopeSelection): string {
  if (!scope || scope.mode === 'entire_portfolio') return 'Entire Company Portfolio';
  if (scope.selectedBrandNames.length === 0) return 'Entire Company Portfolio';
  return scope.mode === 'single_brand'
    ? `Brand: ${scope.selectedBrandNames[0]}`
    : `Selected Brands (${scope.selectedBrandNames.length}): ${scope.selectedBrandNames.join(', ')}`;
}

/**
 * Deterministically seeds the ARAHKAN 7-class Fact Ledger from Company Knowledge,
 * strictly respecting company isolation, brand scope, verification status, and
 * anti-double-counting financial governance. Never mutates Company Knowledge.
 */
export function seedFactLedgerFromCompanyKnowledge(
  ck: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  scope?: ArahkanScopeSelection,
): ArahkanFactItem[] {
  if (!ck || !companyId) return [];
  const portfolio = buildCompanyPortfolioContext(ck, companyId, { maxChars: 6000 });
  if (!portfolio) return [];

  const now = new Date().toISOString();
  const selectedIds = new Set(scope?.mode && scope.mode !== 'entire_portfolio' ? scope.selectedBrandIds : []);
  const filterByBrand = selectedIds.size > 0;
  const items: ArahkanFactItem[] = [];

  const toLedgerStatus = (vStatus: string, isHistorical?: boolean): { ledgerClass: FactLedgerClass; status: ArahkanFactItem['status'] } => {
    if (isHistorical) return { ledgerClass: 'HISTORICAL_FACT', status: vStatus === 'verified' ? 'confirmed' : 'needs_confirmation' };
    if (vStatus === 'verified') return { ledgerClass: 'VERIFIED_FACT', status: 'confirmed' };
    if (vStatus === 'proposed') return { ledgerClass: 'PROPOSED', status: 'proposed' };
    return { ledgerClass: 'NEEDS_REVIEW', status: 'needs_confirmation' };
  };

  // 1. Company Overview (company-level context)
  if (portfolio.overview.companyName) {
    const ov = portfolio.overview;
    const st = toLedgerStatus(ov.verificationStatus);
    items.push({
      id: `ck-seed-overview-${companyId}`,
      kind: 'fact',
      ledgerClass: st.ledgerClass,
      label: `Company Overview — ${ov.companyName}`,
      detail: [ov.industry, ov.businessModel, ov.salesChannels.length ? `Channels: ${ov.salesChannels.join(', ')}` : '']
        .filter(Boolean)
        .join(' · '),
      status: st.status,
      source: ov.sourceRef || 'Company Knowledge',
      sourceRef: ov.sourceRef || 'Company Knowledge',
      entityRef: companyId,
      verificationStatus: ov.verificationStatus,
      brandScope: 'Company-level',
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }

  // 2. Active & Historical Brands
  for (const b of portfolio.brands.active) {
    if (filterByBrand && !selectedIds.has(b.id)) continue;
    const st = toLedgerStatus(b.verificationStatus, false);
    items.push({
      id: `ck-seed-brand-${b.id}`,
      kind: 'fact',
      ledgerClass: st.ledgerClass,
      label: `Active Brand — ${b.name}`,
      detail: [b.positioning, b.targetMarket ? `Target: ${b.targetMarket}` : '', b.channels?.length ? `Channels: ${b.channels.join(', ')}` : '']
        .filter(Boolean)
        .join(' · ') || b.description || b.name,
      status: st.status,
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: b.id,
      verificationStatus: b.verificationStatus,
      brandScope: b.name,
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }
  // Historical brands are always surfaced transparently as HISTORICAL_FACT (never mixed as active!)
  for (const hb of portfolio.brands.historical) {
    const st = toLedgerStatus(hb.verificationStatus, true);
    items.push({
      id: `ck-seed-hist-brand-${hb.id}`,
      kind: 'fact',
      ledgerClass: st.ledgerClass,
      label: `Historical Brand — ${hb.name}`,
      detail: hb.description || 'Historical brand record (not an active selectable brand).',
      status: st.status,
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: hb.id,
      verificationStatus: hb.verificationStatus,
      brandScope: `${hb.name} (Historical)`,
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }

  // 3. Products (Grouped by brand; proposed strictly separated as PROPOSED)
  for (const grp of portfolio.products.byBrand) {
    if (filterByBrand && grp.brandId && !selectedIds.has(grp.brandId)) continue;
    const bScope = grp.brandId ? grp.brandName : 'Company-level (Unassigned Brand)';
    for (const p of grp.active) {
      const st = toLedgerStatus(p.verificationStatus, false);
      items.push({
        id: `ck-seed-prod-${p.id}`,
        kind: 'fact',
        ledgerClass: st.ledgerClass,
        label: `Product (${bScope}) — ${p.name}`,
        detail: [p.category, p.priceRange].filter(Boolean).join(' · ') || 'Active product record',
        status: st.status,
        source: portfolio.overview.sourceRef || 'Company Knowledge',
        sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
        entityRef: p.id,
        verificationStatus: p.verificationStatus,
        brandScope: bScope,
        fromCompanyKnowledge: true,
        createdAt: now,
      });
    }
    for (const pp of grp.proposed) {
      items.push({
        id: `ck-seed-prop-${pp.id}`,
        kind: 'observation',
        ledgerClass: 'PROPOSED',
        label: `Proposed Product Idea (${bScope}) — ${pp.name}`,
        detail: 'Potential product idea recorded in Company Knowledge (NOT approved for launch).',
        status: 'proposed',
        source: portfolio.overview.sourceRef || 'Company Knowledge',
        sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
        entityRef: pp.id,
        verificationStatus: 'proposed',
        brandScope: bScope,
        fromCompanyKnowledge: true,
        createdAt: now,
      });
    }
  }

  // 4. Financial & Business Performance (strict brand isolation + aggregate/unconfirmed preservation)
  for (const pr of portfolio.performance.records) {
    if (filterByBrand) {
      // In single/multi-brand scope, keep selected brand records; exclude unrelated brands and combined aggregates unless entire portfolio
      if (pr.brandId && !selectedIds.has(pr.brandId)) continue;
      if (pr.isAggregate) continue;
    }
    const bScope = pr.brandName || (pr.isAggregate ? 'Combined Portfolio (Aggregate)' : 'Company-level (Unattributed)');
    const period = pr.periodStart === pr.periodEnd ? pr.periodStart : `${pr.periodStart}..${pr.periodEnd}`;
    const ledgerClass: FactLedgerClass =
      pr.verificationStatus === 'verified' && pr.recordNature === 'source_actual'
        ? 'HISTORICAL_FACT'
        : 'NEEDS_REVIEW';
    items.push({
      id: `ck-seed-perf-${pr.id}`,
      kind: 'fact',
      ledgerClass,
      label: `${pr.metric} (${bScope} · ${period})`,
      detail: `${pr.value.toLocaleString('en-US')} ${pr.unit}${pr.isAggregate ? ' [AGGREGATE TOTAL — DO NOT SUM WITH COMPONENTS]' : ''}${pr.note ? ` — ${pr.note}` : ''}`,
      status: pr.verificationStatus === 'verified' ? 'confirmed' : 'needs_confirmation',
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: pr.id,
      verificationStatus: pr.verificationStatus,
      brandScope: bScope,
      financialRecordNature: pr.recordNature,
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }

  // 5. Strategic Constraints & Missing Information
  for (const d of portfolio.strategicConstraints.ownerDecisions) {
    const st = toLedgerStatus(d.verificationStatus);
    items.push({
      id: `ck-seed-dec-${d.id}`,
      kind: 'fact',
      ledgerClass: st.ledgerClass,
      label: `Owner Decision — ${d.title}`,
      detail: d.summary,
      status: st.status,
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: d.id,
      verificationStatus: d.verificationStatus,
      brandScope: 'Company-level',
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }
  for (const oc of portfolio.strategicConstraints.operationalConstraints) {
    const st = toLedgerStatus(oc.verificationStatus);
    items.push({
      id: `ck-seed-ops-${oc.id}`,
      kind: 'fact',
      ledgerClass: st.ledgerClass,
      label: `Operational Constraint — ${oc.title}`,
      detail: oc.detail,
      status: st.status,
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: oc.id,
      verificationStatus: oc.verificationStatus,
      brandScope: 'Company-level',
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }
  for (const mi of portfolio.strategicConstraints.missingInformation) {
    items.push({
      id: `ck-seed-miss-${mi.id}`,
      kind: 'missing_info',
      ledgerClass: 'MISSING_INFORMATION',
      label: `Missing Info — ${mi.title}`,
      detail: mi.detail,
      status: 'needs_confirmation',
      source: portfolio.overview.sourceRef || 'Company Knowledge',
      sourceRef: portfolio.overview.sourceRef || 'Company Knowledge',
      entityRef: mi.id,
      verificationStatus: mi.verificationStatus,
      brandScope: 'Company-level',
      fromCompanyKnowledge: true,
      createdAt: now,
    });
  }

  return items;
}

/**
 * Updates the Campaign Necessity Gate with strict governance:
 * - Only `actor.role === 'user'` may set `assessmentStatus` to `'reviewed'` or `'approved'`.
 * - User may override `campaignNecessity` (`yes | no | not_yet`) and `decisionRationale`.
 */
export function updateCampaignNecessityGate(
  session: ArahkanSession,
  patch: {
    campaignNecessity?: CampaignNecessityDecision;
    decisionRationale?: string;
    userOverrideNote?: string;
    assessmentStatus?: AssessmentReviewStatus;
    readinessPrerequisites?: string[];
  },
  actor: { role: 'user' | 'agent'; name: string },
): ArahkanSession {
  if (actor.role !== 'user' && (patch.assessmentStatus === 'reviewed' || patch.assessmentStatus === 'approved')) {
    throw new Error('Governance violation: AI cannot mark a Campaign Necessity assessment as reviewed or approved.');
  }
  const now = new Date().toISOString();
  const prev: CampaignNecessityGate = session.campaignNecessityGate ||
    session.analysis?.campaignNecessityGate || {
      campaignNecessity: 'not_yet',
      decisionRationale: '',
      supportingEvidence: [],
      unresolvedQuestions: [],
      readinessPrerequisites: [],
      decisionTimestamp: now,
      assessmentStatus: 'draft',
    };

  const nextStatus = patch.assessmentStatus ?? prev.assessmentStatus;
  const rationaleChanged =
    actor.role === 'user' &&
    patch.decisionRationale !== undefined &&
    patch.decisionRationale.trim() !== (prev.decisionRationale || '').trim();
  const nextGate: CampaignNecessityGate = {
    ...prev,
    campaignNecessity: patch.campaignNecessity ?? prev.campaignNecessity,
    decisionRationale: patch.decisionRationale !== undefined ? patch.decisionRationale : prev.decisionRationale,
    originalAiRationale: rationaleChanged
      ? prev.originalAiRationale ?? prev.decisionRationale
      : prev.originalAiRationale,
    rationaleSource: rationaleChanged ? 'user_edited' : prev.rationaleSource || 'ai_recommendation',
    rationaleEditedBy: rationaleChanged ? actor.name : prev.rationaleEditedBy,
    rationaleEditedAt: rationaleChanged ? now : prev.rationaleEditedAt,
    userOverrideNote: patch.userOverrideNote !== undefined ? patch.userOverrideNote : prev.userOverrideNote,
    readinessPrerequisites: patch.readinessPrerequisites ?? prev.readinessPrerequisites,
    assessmentStatus: nextStatus,
    decisionTimestamp: now,
    reviewedBy: nextStatus === 'reviewed' || nextStatus === 'approved' ? prev.reviewedBy || actor.name : prev.reviewedBy,
    reviewedAt: nextStatus === 'reviewed' || nextStatus === 'approved' ? prev.reviewedAt || now : prev.reviewedAt,
    approvedBy: nextStatus === 'approved' ? actor.name : nextStatus === 'draft' ? undefined : prev.approvedBy,
    approvedAt: nextStatus === 'approved' ? now : nextStatus === 'draft' ? undefined : prev.approvedAt,
  };

  return {
    ...session,
    campaignNecessityGate: nextGate,
    analysis: session.analysis ? { ...session.analysis, campaignNecessityGate: nextGate } : session.analysis,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(
        session.currentStage,
        actor.role,
        `Campaign Necessity Gate updated: ${nextGate.campaignNecessity.toUpperCase()} (status: ${nextGate.assessmentStatus}) by ${actor.name}`,
      ),
      ...session.auditTrail,
    ],
  };
}

/** Updates a single Readiness Assessment dimension (user-editable). */
export function updateReadinessDimension(
  session: ArahkanSession,
  key: ReadinessDimensionKey,
  patch: { status?: ReadinessStatus; evidence?: string; missingRequirements?: string[] },
): ArahkanSession {
  const now = new Date().toISOString();
  const base = session.readinessAssessment?.length ? session.readinessAssessment : createDefaultReadinessAssessment();
  const next = base.map((item) =>
    item.key === key
      ? {
          ...item,
          status: patch.status ?? item.status,
          evidence: patch.evidence !== undefined ? patch.evidence : item.evidence,
          missingRequirements: patch.missingRequirements ?? item.missingRequirements,
          updatedBy: 'user' as const,
        }
      : item,
  );
  return {
    ...session,
    readinessAssessment: next,
    analysis: session.analysis ? { ...session.analysis, readinessAssessment: next } : session.analysis,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(session.currentStage, 'user', `Readiness dimension "${key}" updated to ${patch.status || 'edited'}`),
      ...session.auditTrail,
    ],
  };
}

/**
 * Compiles the complete 17-Section Strategic Assessment Report (Phase 3 Section 8),
 * preserving strict separation between Verified Facts, Needs Review, Proposed, Hypothesis, and Missing Info.
 */
export function build17SectionStrategicAssessment(session: ArahkanSession): StrategicBriefSection[] {
  const approved = getApprovedDecision(session);
  const gate = session.campaignNecessityGate || session.analysis?.campaignNecessityGate;
  const readiness = session.readinessAssessment || session.analysis?.readinessAssessment || createDefaultReadinessAssessment();
  const selectedOpt =
    (approved && session.strategy?.options.find((o) => o.id === approved.selectedStrategyId)) ||
    session.strategy?.options.find((o) => o.tier === 'recommended') ||
    session.strategy?.options[0];

  const byClass = (cls: FactLedgerClass) => session.facts.filter((f) => resolveFactLedgerClass(f) === cls);
  const verifiedFacts = byClass('VERIFIED_FACT');
  const needsReviewFacts = byClass('NEEDS_REVIEW');
  const historicalFacts = byClass('HISTORICAL_FACT');
  const missingFacts = byClass('MISSING_INFORMATION');

  const readinessSummaryText = readiness
    .map((r) => `- ${r.label}: [${r.status}]${r.evidence ? ` — ${r.evidence}` : ''}${r.missingRequirements.length ? ` (Missing: ${r.missingRequirements.join('; ')})` : ''}`)
    .join('\n');

  return [
    {
      number: 1,
      key: 'executive_summary',
      title: '1. Executive Summary',
      status: approved ? 'confirmed' : 'proposed',
      content: [
        `Assessment: ${session.title} (${session.problemCategory})`,
        `Scope: ${formatScopeLabel(session.scope)}`,
        `Campaign Necessity Decision: ${gate ? `${gate.campaignNecessity.toUpperCase()} (${gate.assessmentStatus})` : 'PENDING ANALYSIS'}`,
        gate?.decisionRationale ? `Rationale: ${gate.decisionRationale}` : session.problemDescription,
      ].join('\n'),
    },
    {
      number: 2,
      key: 'business_situation',
      title: '2. Business Situation',
      status: verifiedFacts.length > 0 ? 'confirmed' : needsReviewFacts.length > 0 ? 'needs_confirmation' : 'proposed',
      content:
        session.analysis?.situationSummary ||
        [...verifiedFacts, ...needsReviewFacts, ...historicalFacts]
          .slice(0, 8)
          .map((f) => `- [${resolveFactLedgerClass(f)}] ${f.label}: ${f.detail} (Source: ${f.sourceRef || f.source})`)
          .join('\n') ||
        'NEEDS_CONFIRMATION: Run Audit / Situation Analysis.',
    },
    {
      number: 3,
      key: 'business_objectives',
      title: '3. Business Objectives',
      status: session.strategy?.objectives.length ? 'proposed' : 'needs_confirmation',
      content: session.strategy?.objectives.length
        ? session.strategy.objectives
            .map((o) => `- [${o.group.toUpperCase()} | ${o.priority} | ${o.status}] ${o.objective} (Horizon: ${o.timeHorizon}; Constraints: ${o.constraints})`)
            .join('\n')
        : 'NEEDS_CONFIRMATION: Business and marketing objectives not yet separated.',
    },
    {
      number: 4,
      key: 'selected_scope',
      title: '4. Selected Brand / Portfolio Scope',
      status: 'confirmed',
      content: [
        `Active Scope: ${formatScopeLabel(session.scope)}`,
        session.scope?.excludedHistoricalBrands?.length
          ? `Excluded Historical Brands (NOT active): ${session.scope.excludedHistoricalBrands.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      number: 5,
      key: 'audience_analysis',
      title: '5. Audience Analysis',
      status: session.analysis?.audienceInsights?.status || 'needs_confirmation',
      content: session.analysis?.audienceInsights
        ? [
            `Status: [${session.analysis.audienceInsights.status.toUpperCase()} — AI Hypothesis / Proposed unless verified in Company Knowledge]`,
            `Segments: ${session.analysis.audienceInsights.segments.join(', ')}`,
            `Needs & Pain Points: ${session.analysis.audienceInsights.needsAndPainPoints.join('; ')}`,
            `Buying Motivations: ${session.analysis.audienceInsights.purchaseMotivations.join('; ')}`,
            `Journey Notes: ${session.analysis.audienceInsights.journeyNotes}`,
          ].join('\n')
        : 'NEEDS_CONFIRMATION: Audience data not yet analyzed.',
    },
    {
      number: 6,
      key: 'business_diagnosis',
      title: '6. Business Diagnosis',
      status: session.analysis ? 'proposed' : 'needs_confirmation',
      content: session.analysis
        ? [
            `Problem Statement: ${session.analysis.problemStatement}`,
            ...session.analysis.rootCauseHypotheses.map((h) => `- [${h.status}] ${h.hypothesis} (Evidence: ${h.evidence})`),
          ].join('\n')
        : 'NEEDS_CONFIRMATION: Run Situation Analysis.',
    },
    {
      number: 7,
      key: 'key_opportunities',
      title: '7. Key Opportunities',
      status: session.analysis?.opportunities.length ? 'proposed' : 'needs_confirmation',
      content: session.analysis?.opportunities.length
        ? session.analysis.opportunities.map((o) => `- [${o.status}] ${o.item}`).join('\n')
        : 'NEEDS_CONFIRMATION: Opportunities pending analysis.',
    },
    {
      number: 8,
      key: 'strategic_frameworks',
      title: '8. Strategic Frameworks and Rationale',
      status: session.analysis?.selectedFrameworks.length ? 'proposed' : 'needs_confirmation',
      content: session.analysis?.selectedFrameworks.length
        ? session.analysis.selectedFrameworks
            .map((fw) => `- ${fw.name}: ${fw.resultingInsight}\n  Why: ${fw.whyThisFramework} | Question: ${fw.whatItAnalyzes} | Limitations: ${fw.limitations}`)
            .join('\n')
        : 'NEEDS_CONFIRMATION: Frameworks not yet selected.',
    },
    {
      number: 9,
      key: 'marketing_vs_non_marketing',
      title: '9. Marketing vs Non-Marketing Intervention Analysis',
      status: session.analysis ? 'proposed' : 'needs_confirmation',
      content: session.analysis
        ? [
            `Recommended Intervention: ${session.analysis.recommendedInterventionType}`,
            session.analysis.marketingVsNonMarketingAnalysis || session.analysis.interventionRationale,
          ].join('\n')
        : 'NEEDS_CONFIRMATION: Intervention analysis pending.',
    },
    {
      number: 10,
      key: 'campaign_necessity_decision',
      title: '10. Campaign Necessity Decision',
      status: gate?.assessmentStatus === 'approved' ? 'confirmed' : 'proposed',
      content: gate
        ? [
            `Decision: ${gate.campaignNecessity.toUpperCase()} (Assessment Status: ${gate.assessmentStatus.toUpperCase()})`,
            `Rationale: ${gate.decisionRationale}`,
            gate.supportingEvidence.length ? `Supporting Evidence:\n${gate.supportingEvidence.map((e) => `  - ${e}`).join('\n')}` : '',
            gate.readinessPrerequisites.length ? `Prerequisites Before Execution:\n${gate.readinessPrerequisites.map((p) => `  - ${p}`).join('\n')}` : '',
            gate.unresolvedQuestions.length ? `Unresolved Questions:\n${gate.unresolvedQuestions.map((q) => `  - ${q}`).join('\n')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : 'NEEDS_CONFIRMATION: Campaign Necessity Gate not yet evaluated.',
    },
    {
      number: 11,
      key: 'readiness_assessment',
      title: '11. Readiness Assessment (10 Dimensions)',
      status: 'proposed',
      content: readinessSummaryText,
    },
    {
      number: 12,
      key: 'recommended_strategic_direction',
      title: '12. Recommended Strategic Direction',
      status: approved ? 'confirmed' : 'proposed',
      content: selectedOpt
        ? [
            `${selectedOpt.title} [${selectedOpt.interventionType}]`,
            `Direction: ${selectedOpt.positioningOrDirection}`,
            `Key Messages [Proposed]: ${selectedOpt.keyMessages.join('; ')}`,
            `Channels [Proposed]: ${selectedOpt.channelStrategy.join(', ')}`,
            `Expected Outcome [Proposed]: ${selectedOpt.expectedOutcome}`,
          ].join('\n')
        : 'NEEDS_CONFIRMATION: Run Strategy Development.',
    },
    {
      number: 13,
      key: 'proposed_kpi_measurement',
      title: '13. Proposed KPI and Measurement',
      status: 'proposed',
      content: session.strategy?.kpis.length
        ? session.strategy.kpis
            .map(
              (k) =>
                `- [${k.group.toUpperCase()} | ${k.status}] ${k.name}: Baseline=${k.baseline} | Target=${k.target}${k.proposedBenchmark ? ` | AI Benchmark=${k.proposedBenchmark}` : ''} (${k.unit}) — Method: ${k.measurementMethod}`,
            )
            .join('\n')
        : 'NEEDS_CONFIRMATION: KPIs not yet defined.',
    },
    {
      number: 14,
      key: 'resource_budget_considerations',
      title: '14. Resource and Budget Considerations',
      status: 'proposed',
      content:
        [
          selectedOpt?.requiredResources ? `Required Resources [Proposed]: ${selectedOpt.requiredResources}` : '',
          session.strategy?.budgetConsiderations
            ? `Budget Considerations [Proposed — NOT APPROVED]: ${session.strategy.budgetConsiderations}`
            : 'Budget: NEEDS_CONFIRMATION (No budget approved in ARAHKAN).',
        ]
          .filter(Boolean)
          .join('\n'),
    },
    {
      number: 15,
      key: 'risks_dependencies',
      title: '15. Risks and Dependencies',
      status: 'proposed',
      content: [
        ...(session.analysis?.risks || []).map((r) => `- Risk [${r.status}]: ${r.item} | Mitigation: ${r.mitigation}`),
        ...(selectedOpt?.dependencies || []).map((d) => `- Dependency: ${d}`),
      ].join('\n') || 'NEEDS_CONFIRMATION: Risks & dependencies not yet evaluated.',
    },
    {
      number: 16,
      key: 'missing_information',
      title: '16. Missing Information',
      status: 'needs_confirmation',
      content: missingFacts.length
        ? missingFacts.map((m) => `- [MISSING_INFORMATION] ${m.label}: ${m.detail}`).join('\n')
        : 'No open missing-information items recorded.',
    },
    {
      number: 17,
      key: 'management_decision',
      title: '17. Management Decision & Handover Status',
      status: approved && gate?.assessmentStatus === 'approved' ? 'confirmed' : 'needs_confirmation',
      content: [
        `Campaign Necessity Gate: ${gate ? `${gate.campaignNecessity.toUpperCase()} (${gate.assessmentStatus})` : 'PENDING'}`,
        approved
          ? `Approved Strategic Decision: ${approved.title} (Approved by ${approved.owner} on ${approved.decisionDate})`
          : 'Strategic Decision: PENDING EXPLICIT USER APPROVAL',
        gate && gate.campaignNecessity !== 'yes'
          ? 'Workflow Management Handoff: NOT APPLICABLE (Campaign Necessity is NO or NOT YET — preserve assessment for future review).'
          : session.handovers.length
            ? `Handed Over to Workflow: ${session.handovers.map((h) => `${h.projectName} (${h.handedOverAt})`).join(', ')}`
            : 'Workflow Management Handoff: Eligible once Campaign Necessity is YES, assessment is reviewed, and user explicitly approves handoff.',
      ].join('\n'),
    },
  ];
}

export function formatScopeBadgeText(scope?: ArahkanScopeSelection): string {
  return formatScopeLabel(scope);
}

export interface FactLedgerSyncResult {
  session: ArahkanSession;
  addedCount: number;
  skippedDuplicates: number;
  conflicts: string[];
}

/**
 * Explicit, idempotent Fact Ledger synchronization for older or existing ARAHKAN sessions.
 * - Preserves all existing fact classifications and provenance untouched.
 * - NEVER overwrites verified records with proposed or unverified information.
 * - Surfaces conflicts when a label matches an existing verified record with differing detail.
 * - Deduplicates so repeated clicks add 0 duplicate entries.
 */
export function syncFactLedgerForSession(
  session: ArahkanSession,
  ckState: CompanyKnowledgeState | undefined,
  actor: { role: 'user'; name: string },
): FactLedgerSyncResult {
  if (actor.role !== 'user' || !actor.name.trim()) {
    throw new Error('Governance violation: explicit user action is required to synchronize the Fact Ledger.');
  }
  const now = new Date().toISOString();
  const targetCompanyId = session.companyId || ckState?.companyProfiles?.[0]?.companyId;
  const candidates = seedFactLedgerFromCompanyKnowledge(ckState, targetCompanyId, session.scope);

  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const existing = [...session.facts];
  const exactKeys = new Set(existing.map((f) => `${norm(f.label)}||${norm(f.detail)}`));
  const verifiedByLabel = new Map<string, ArahkanFactItem>();
  for (const f of existing) {
    if (resolveFactLedgerClass(f) === 'VERIFIED_FACT' || f.status === 'confirmed') {
      verifiedByLabel.set(norm(f.label), f);
    }
  }

  const toAdd: ArahkanFactItem[] = [];
  const conflicts: string[] = [];
  let skippedDuplicates = 0;

  for (const cand of candidates) {
    const key = `${norm(cand.label)}||${norm(cand.detail)}`;
    if (exactKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    const existingVerified = verifiedByLabel.get(norm(cand.label));
    if (existingVerified && norm(existingVerified.detail) !== norm(cand.detail)) {
      conflicts.push(
        `Conflict on "${cand.label}": preserved verified record ("${existingVerified.detail.slice(0, 80)}") over incoming ${resolveFactLedgerClass(cand)} item.`,
      );
      continue;
    }
    exactKeys.add(key);
    toAdd.push(cand);
  }

  if (toAdd.length === 0 && conflicts.length === 0) {
    return { session, addedCount: 0, skippedDuplicates, conflicts };
  }

  const updatedSession: ArahkanSession = {
    ...session,
    facts: [...existing, ...toAdd],
    updatedAt: now,
    auditTrail: [
      createAuditEvent(
        session.currentStage,
        'user',
        `Fact Ledger synced by ${actor.name.trim()}: +${toAdd.length} added, ${skippedDuplicates} duplicates skipped, ${conflicts.length} conflicts surfaced.`,
      ),
      ...session.auditTrail,
    ],
  };

  return {
    session: updatedSession,
    addedCount: toAdd.length,
    skippedDuplicates,
    conflicts,
  };
}
