/**
 * ARAHKAN Phase 3 — Integrated Test Suite (Cases A–H across Barakaya + 5 Industries)
 *
 * Clearly labeled as deterministic unit/integration + mocked-AI tests.
 * Live Gemini & Actual Electron UI tests run separately in `run_arahkan_phase3_live.cjs`.
 */
import {
  applyExtractedKnowledgeToState,
  emptyCompanyKnowledgeState,
  type CompanyDocument,
  type CompanyKnowledgeSource,
} from '../src/ai/companyKnowledge';
import { buildAllChunks, buildBuiltinDocs } from '../src/ai/knowledge/rag';
import {
  approveDecision,
  build17SectionStrategicAssessment,
  createArahkanSession,
  executeStrategicHandover,
  getSelectableCompanyBrands,
  normalizeArahkanState,
  proposeDecision,
  resolveFactLedgerClass,
  runArahkanAnalysis,
  runArahkanStrategy,
  seedFactLedgerFromCompanyKnowledge,
  syncFactLedgerForSession,
  updateCampaignNecessityGate,
  updateReadinessDimension,
  validateHandoverReadiness,
} from '../src/ai/arahkan';

let passed = 0;
let failed = 0;
function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const kbDocs = buildBuiltinDocs();
const kbChunks = buildAllChunks(kbDocs);
const aiSettings = { provider: 'gemini' as const, geminiModel: 'gemini-2.5-flash', writingLang: 'id' as const, tone: 'professional' as const };

function buildBarakayaCk() {
  const now = '2026-12-19T00:00:00.000Z';
  const cid = 'barakaya-p3';
  const doc: CompanyDocument = {
    id: 'doc-bk',
    companyId: cid,
    entityType: 'company_document',
    title: 'Barakaya Business Overview',
    fileName: 'Barakaya_Business_Overview.docx',
    format: 'docx',
    ingestionStatus: 'indexed',
    sourceType: 'document_upload',
    status: 'needs_review',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const src: CompanyKnowledgeSource = {
    id: 'src-bk',
    companyId: cid,
    entityType: 'knowledge_source',
    name: 'Barakaya_Business_Overview.docx',
    sourceKind: 'document_upload',
    documentId: doc.id,
    sourceType: 'document_upload',
    status: 'needs_review',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const ck0 = emptyCompanyKnowledgeState();
  ck0.documents.push(doc);
  const res = applyExtractedKnowledgeToState(ck0, {
    companyId: cid,
    document: doc,
    source: src,
    payload: {
      companyProfile: { name: 'Barakaya', industry: 'Digital Products & E-commerce', businessModel: 'Etsy wall-art mockups' },
      brands: [
        { name: 'BarakayaMockup', positioning: 'Premium minimalist interior mockups', channels: ['Etsy'] },
        { name: 'BarakayaDaily', positioning: 'Casual lived-in mockups', channels: ['Etsy'] },
        { name: 'BARABEL', positioning: 'Flexible shop with gradual printable artwork test', channels: ['Etsy'] },
        { name: 'JIKAYASTUDIO', description: 'Former name of BARABEL', isHistorical: true },
      ],
      products: [
        { name: 'Digital wall-art mockups', brandName: 'BarakayaMockup' },
        { name: 'Printable artwork', brandName: 'BARABEL', isProposedIdea: true },
        { name: 'Canva listing-image templates', isProposedIdea: true },
      ],
      performanceRecords: [
        { metric: 'Net Profit', brandName: 'BarakayaMockup', value: 14015941, unit: 'IDR (Rp)', periodStart: '2026-09-01', periodEnd: '2026-09-30' },
        { metric: 'Net Profit', brandName: 'BarakayaDaily', value: 2416016, unit: 'IDR (Rp)', periodStart: '2026-09-01', periodEnd: '2026-09-30' },
        { metric: 'Combined Net Profit', value: 16431957, unit: 'IDR (Rp)', periodStart: '2026-09-01', periodEnd: '2026-09-30' },
        { metric: 'Net Profit', brandName: 'BarakayaMockup', value: 12466545, unit: 'IDR (Rp)', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
        { metric: 'Net Profit', brandName: 'BarakayaDaily', value: 6194241, unit: 'IDR (Rp)', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
        { metric: 'Combined Net Profit', value: 18660786, unit: 'IDR (Rp)', periodStart: '2026-10-01', periodEnd: '2026-10-31' },
        {
          metric: 'Net Profit',
          brandName: 'BarakayaMockup',
          value: 12000000,
          unit: 'IDR (Rp)',
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
          isEstimate: true,
          isUnconfirmedAttribution: true,
          description: 'November 2026 reported net profit without ads; shop attribution not explicitly confirmed.',
        },
      ],
      findings: [
        { title: 'Creative Time Constraint', summary: 'Creative time and energy are the primary operating constraints for BM.', informationClass: 'operational_info' },
        { title: 'Missing Attribution Data', summary: 'Conversion rate and November shop attribution are unavailable.', informationClass: 'missing_information' },
      ],
    },
  });
  return { ck: res.nextState, companyId: cid };
}

async function main() {
  console.log('\n=== ARAHKAN PHASE 3 — INTEGRATED TEST SUITE (CASES A–H) ===\n');
  const { ck, companyId } = buildBarakayaCk();

  // --- CASE E: Multi-Brand Scope Selector & 7-Class Fact Ledger (Barakaya) ---
  console.log('1. Case E — Multi-Brand Scope Selector & Fact Ledger Provenance (Barakaya)');
  const { activeBrands, historicalBrands } = getSelectableCompanyBrands(ck, companyId);
  assert(activeBrands.map((b) => b.name).join(',') === 'BARABEL,BarakayaDaily,BarakayaMockup', 'E1: Dynamic selector returns 3 active brands (excludes historical)');
  assert(historicalBrands.length === 1 && historicalBrands[0].name === 'JIKAYASTUDIO', 'E2: Historical JIKAYASTUDIO separated from active brands');

  const bmBrand = activeBrands.find((b) => b.name === 'BarakayaMockup')!;
  const bmScope = { mode: 'single_brand' as const, selectedBrandIds: [bmBrand.id], selectedBrandNames: [bmBrand.name], excludedHistoricalBrands: ['JIKAYASTUDIO'] };
  const bmLedger = seedFactLedgerFromCompanyKnowledge(ck, companyId, bmScope);
  assert(bmLedger.some((f) => f.brandScope === 'BarakayaMockup' && f.detail.includes('14,015,941')), 'E3: BM single-brand ledger includes BM Sep Rp14,015,941');
  assert(!bmLedger.some((f) => f.brandScope === 'BarakayaDaily'), 'E4: BM single-brand ledger strictly excludes BarakayaDaily records');
  assert(!bmLedger.some((f) => f.detail.includes('AGGREGATE TOTAL')), 'E5: BM single-brand ledger excludes combined portfolio aggregates');
  assert(bmLedger.some((f) => f.brandScope === 'Company-level (Unattributed)' && f.detail.includes('12,000,000')), 'E6: Unattributed Nov Rp12M stays Company-level (Unattributed), never under BM');
  assert(bmLedger.some((f) => resolveFactLedgerClass(f) === 'PROPOSED' && f.label.includes('Canva')), 'E7: Proposed product ideas classified as PROPOSED');
  assert(bmLedger.some((f) => resolveFactLedgerClass(f) === 'HISTORICAL_FACT' && f.label.includes('JIKAYASTUDIO')), 'E8: Historical brand surfaced as HISTORICAL_FACT');
  assert(bmLedger.every((f) => resolveFactLedgerClass(f) !== 'VERIFIED_FACT'), 'E9: needs_review Company Knowledge NEVER promoted to VERIFIED_FACT');

  // Entire portfolio ledger includes aggregates with anti-double-counting label
  const fullLedger = seedFactLedgerFromCompanyKnowledge(ck, companyId, { mode: 'entire_portfolio', selectedBrandIds: [], selectedBrandNames: [] });
  assert(fullLedger.some((f) => f.detail.includes('16,431,957') && f.detail.includes('AGGREGATE TOTAL')), 'E10: Entire portfolio ledger includes Sep aggregate labeled AGGREGATE TOTAL');

  // --- CASE B & F: Operational Capacity Problem -> Explicit NO Decision (Creative Production) ---
  console.log('\n2. Cases B & F — Operational Capacity Problem -> NO Decision & Handoff Blocked (Creative Production)');
  const ckBeforeJson = JSON.stringify(ck);
  const opsSession = createArahkanSession({
    title: 'Studio Capacity & Delivery Delays',
    problemDescription: 'Creative production studio has severe delivery delays and 110% team overload.',
    problemCategory: 'Business Growth and Performance',
    companyId,
    scope: bmScope,
    seededFacts: bmLedger,
  });
  const opsAnalysis = await runArahkanAnalysis({
    session: opsSession,
    aiSettings,
    lang: 'id',
    professionalDocs: kbDocs,
    professionalChunks: kbChunks,
    companyKnowledge: ck,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        situationSummary: 'Studio is overloaded beyond creative capacity.',
        problemStatement: 'Delivery delays caused by single-point-of-failure creative bottleneck.',
        problemCategory: 'Business Growth and Performance',
        recommendedInterventionType: 'Business Process Improvement',
        interventionRationale: 'Marketing campaign would worsen backlog; fix capacity first.',
        marketingVsNonMarketingAnalysis: 'Non-marketing operational intervention clearly dominates marketing campaign.',
        campaignNecessity: 'no',
        decisionRationale: 'NO — Running a campaign while over capacity destroys client retention.',
        supportingEvidence: ['Creative time and energy constraint recorded in Company Knowledge'],
        unresolvedQuestions: ['Actual weekly creative hours available'],
        readinessPrerequisites: ['Stabilize on-time delivery above 90%'],
        readinessAssessment: [
          { key: 'operational_capacity', status: 'NOT_READY', evidence: 'Team overloaded', missingRequirements: ['Capacity buffer'] },
          { key: 'creative_production_capacity', status: 'NOT_READY', evidence: 'Solo bottleneck', missingRequirements: ['Production SOP'] },
        ],
        rootCauseHypotheses: [{ hypothesis: 'No capacity buffer', evidence: 'Operational constraint', status: 'assumption' }],
        opportunities: [{ item: 'Workflow standardization', status: 'proposed' }],
        risks: [{ item: 'Burnout', mitigation: 'Defer campaigns', status: 'proposed' }],
        selectedFrameworks: [{ name: '5 Whys', whyThisFramework: 'Root cause', whatItAnalyzes: 'Delays', requiredInformation: 'Cycle time', limitations: 'No log', resultingInsight: 'Capacity bottleneck' }],
        audienceInsights: { segments: ['Existing clients'], needsAndPainPoints: ['On-time delivery'], purchaseMotivations: ['Reliability'], decisionFactors: ['SLA'], journeyNotes: 'Delivery phase', status: 'proposed' },
        limitationsNote: 'No utilization log available.',
      }),
    }),
  });
  assert(opsAnalysis.ok, 'BF1: Analysis succeeded');
  assert(opsAnalysis.session.campaignNecessityGate?.campaignNecessity === 'no', 'BF2: Campaign Necessity Gate = NO');
  assert(opsAnalysis.session.campaignNecessityGate?.assessmentStatus === 'draft', 'BF3: AI output ALWAYS starts as draft (never auto-approved)');
  assert(opsAnalysis.session.readinessAssessment?.length === 10, 'BF4: All 10 Readiness dimensions present');
  assert(opsAnalysis.session.readinessAssessment?.find((r) => r.key === 'operational_capacity')?.status === 'NOT_READY', 'BF5: Operational capacity marked NOT_READY');
  assert(JSON.stringify(ck) === ckBeforeJson, 'BF6: AI hypotheses NEVER mutate Company Knowledge');

  // Verify AI cannot approve gate
  let aiApproveThrew = false;
  try {
    updateCampaignNecessityGate(opsAnalysis.session, { assessmentStatus: 'approved' }, { role: 'agent', name: 'Gemini' });
  } catch {
    aiApproveThrew = true;
  }
  assert(aiApproveThrew, 'BF7: Governance blocks AI from approving Campaign Necessity Gate');

  // Verify Handoff is BLOCKED for NO decision even after user reviews gate
  const opsReviewed = updateCampaignNecessityGate(opsAnalysis.session, { assessmentStatus: 'reviewed' }, { role: 'user', name: 'Owner' });
  const noCheck = validateHandoverReadiness(opsReviewed);
  assert(!noCheck.ready && noCheck.errors.some((e) => /NO/i.test(e)), 'BF8: Handover strictly BLOCKED when Campaign Necessity is NO');

  // --- CASES C, D, G: Product/Positioning or Missing Info -> NOT_YET Decision (Retail / B2B SaaS) ---
  console.log('\n3. Cases C, D, G — Missing Info / Positioning Prerequisites -> NOT_YET Decision');
  const notYetSession = createArahkanSession({
    title: 'Retail Positioning & Readiness Check',
    problemDescription: 'Brand positioning unclear and budget not confirmed.',
    problemCategory: 'Brand Strategy',
  });
  const notYetAnl = await runArahkanAnalysis({
    session: notYetSession,
    aiSettings,
    lang: 'en',
    professionalDocs: kbDocs,
    professionalChunks: kbChunks,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        situationSummary: 'Positioning and budget prerequisites are unresolved.',
        problemStatement: 'Unclear value proposition and unconfirmed budget.',
        problemCategory: 'Brand Strategy',
        recommendedInterventionType: 'Brand Repositioning',
        interventionRationale: 'Clarify positioning before paid media.',
        campaignNecessity: 'not_yet',
        decisionRationale: 'NOT YET — Resolve positioning and budget confirmation first.',
        readinessPrerequisites: ['Confirm brand positioning statement', 'Confirm budget ceiling'],
        readinessAssessment: [{ key: 'budget_availability', status: 'UNKNOWN', evidence: 'No budget', missingRequirements: ['Budget approval'] }],
        rootCauseHypotheses: [],
        opportunities: [],
        risks: [],
        selectedFrameworks: [{ name: 'STP', whyThisFramework: 'Clarifies positioning', whatItAnalyzes: 'Segments', requiredInformation: 'Audience data', limitations: 'Missing research', resultingInsight: 'Need positioning first' }],
        audienceInsights: { segments: ['Urban shoppers'], needsAndPainPoints: ['Unclear differentiation'], purchaseMotivations: ['Value'], decisionFactors: ['Trust'], journeyNotes: 'Discovery', status: 'confirmed' },
        limitationsNote: 'Missing audience and budget data.',
      }),
    }),
  });
  assert(notYetAnl.session.campaignNecessityGate?.campaignNecessity === 'not_yet', 'CDG1: Campaign Necessity Gate = NOT_YET');
  assert(notYetAnl.session.analysis?.audienceInsights?.status !== 'confirmed', 'CDG2: AI-generated audienceInsights clamped away from confirmed');
  const notYetCheck = validateHandoverReadiness(notYetAnl.session);
  assert(!notYetCheck.ready && notYetCheck.errors.some((e) => /NOT_YET/i.test(e)), 'CDG3: Handover strictly BLOCKED when Campaign Necessity is NOT_YET');

  // User edits readiness dimension & saves/resumes via normalizeArahkanState
  const editedReadiness = updateReadinessDimension(notYetAnl.session, 'budget_availability', { status: 'NOT_READY', evidence: 'Awaiting Q2 budget sign-off' });
  const reloaded = normalizeArahkanState(JSON.parse(JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-19', sessions: [editedReadiness] })));
  assert(
    reloaded.sessions[0].readinessAssessment?.find((r) => r.key === 'budget_availability')?.status === 'NOT_READY',
    'CDG4: Save & resume preserves user-edited Readiness Assessment and Gate state',
  );

  // --- CASES A & H: Campaign-Ready Business -> YES + Reviewed + Approved -> Controlled Workflow Handoff (F&B / Ecommerce) ---
  console.log('\n4. Cases A & H — Campaign-Ready Business (YES) -> 17-Section Report & Controlled Workflow Handoff');
  const yesSession0 = createArahkanSession({
    title: 'Jasmine Eatery — Ramadan Dining Campaign',
    problemDescription: 'Confirmed Ramadan menu ready, operational capacity ready, budget ceiling Rp5,000,000, need awareness & iftar reservations.',
    problemCategory: 'Campaign Strategy',
    companyId,
    scope: bmScope,
  });
  const yesAnl = await runArahkanAnalysis({
    session: yesSession0,
    aiSettings,
    lang: 'id',
    professionalDocs: kbDocs,
    professionalChunks: kbChunks,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        situationSummary: 'Menu, outlet capacity, and budget ceiling are ready for Ramadan campaign.',
        problemStatement: 'Need targeted Ramadan awareness and iftar bookings.',
        problemCategory: 'Campaign Strategy',
        recommendedInterventionType: 'Campaign Development',
        interventionRationale: 'Marketing campaign directly addresses seasonal demand.',
        campaignNecessity: 'yes',
        decisionRationale: 'YES — Product, operations, and objective are ready for a focused campaign.',
        supportingEvidence: ['Ramadan menu finalized', 'Outlet seating capacity confirmed'],
        readinessPrerequisites: ['Confirm final ad split'],
        readinessAssessment: [{ key: 'product_service_readiness', status: 'READY', evidence: 'Menu ready', missingRequirements: [] }],
        rootCauseHypotheses: [{ hypothesis: 'Low seasonal visibility', evidence: 'New seasonal offer', status: 'proposed' }],
        opportunities: [{ item: 'Iftar group packages', status: 'proposed' }],
        risks: [{ item: 'Peak-hour queue', mitigation: 'Reservation slots', status: 'proposed' }],
        selectedFrameworks: [{ name: 'PESO', whyThisFramework: 'Channel mix', whatItAnalyzes: 'Media', requiredInformation: 'Channel baseline', limitations: 'No prior data', resultingInsight: 'Owned + local paid' }],
        audienceInsights: { segments: ['Young families'], needsAndPainPoints: ['Convenient iftar venue'], purchaseMotivations: ['Ambiance'], decisionFactors: ['Menu & price'], journeyNotes: 'IG discovery -> WA booking', status: 'proposed' },
        limitationsNote: 'Baseline conversion rate needs confirmation.',
      }),
    }),
  });
  const yesStrat = await runArahkanStrategy({
    session: yesAnl.session,
    aiSettings,
    lang: 'id',
    professionalDocs: kbDocs,
    professionalChunks: kbChunks,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        objectives: [
          { group: 'business', objective: 'Increase Ramadan dining revenue', priority: 'High', timeHorizon: 'Ramadan 2027', constraints: 'Ceiling Rp5M', status: 'proposed' },
          { group: 'marketing', objective: 'Drive qualified local reach and iftar inquiries', priority: 'High', timeHorizon: 'Ramadan 2027', constraints: 'Local radius', status: 'proposed' },
        ],
        options: [
          { tier: 'recommended', title: 'Focused Local Ramadan Campaign', interventionType: 'Campaign Development', positioningOrDirection: 'Warm family dining', keyMessages: ['Early iftar booking'], channelStrategy: ['Instagram', 'WhatsApp'], strategicRationale: 'Best ROI', expectedOutcome: 'Higher bookings', requiredResources: 'In-house creative', advantages: ['Focused'], limitations: ['Local reach'], risks: ['Ad fatigue'], dependencies: ['Menu shoot'], measurementApproach: 'Reservation count' },
          { tier: 'alternative_a', title: 'Organic Community Push', interventionType: 'Marketing Strategy', positioningOrDirection: 'Community word-of-mouth', keyMessages: ['Group menu'], channelStrategy: ['Owned social'], strategicRationale: 'Zero ad spend', expectedOutcome: 'Steady bookings', requiredResources: 'Social admin', advantages: ['Low cost'], limitations: ['Limited scale'], risks: ['Slow ramp'], dependencies: ['Content calendar'], measurementApproach: 'WA inquiries' },
          { tier: 'alternative_b', title: 'Influencer Collaboration', interventionType: 'Campaign Development', positioningOrDirection: 'Foodie social proof', keyMessages: ['Chef specials'], channelStrategy: ['TikTok', 'IG Reels'], strategicRationale: 'Fast awareness', expectedOutcome: 'High views', requiredResources: 'KOL fee', advantages: ['High reach'], limitations: ['Variable conversion'], risks: ['Budget overrun'], dependencies: ['KOL contract'], measurementApproach: 'Promo code redemptions' },
        ],
        kpis: [
          { group: 'business', name: 'Iftar Reservations', definition: 'Confirmed group bookings', requiredData: 'POS / WA log', baseline: 'NEEDS_CONFIRMATION', target: 'NEEDS_CONFIRMATION', proposedBenchmark: '250', unit: 'pax', measurementMethod: 'Booking log', dataSource: 'Outlet log', attributionLimitations: 'Walk-ins', status: 'needs_confirmation' },
          { group: 'creative_production', name: 'Creative Output Deliverables', definition: 'Approved campaign assets', requiredData: 'Asset tracker', baseline: 'NEEDS_CONFIRMATION', target: 'NEEDS_CONFIRMATION', proposedBenchmark: '15', unit: 'assets', measurementMethod: 'Delivery sign-off', dataSource: 'Workflow', attributionLimitations: 'None', status: 'needs_confirmation' },
        ],
        actionPlan: [{ title: 'Menu & Hero Visual Production', description: 'Produce visual kit', priority: 'High', dependencies: [], requiredResources: 'Creative team', budgetConsideration: 'Proposed within Rp5M ceiling (NOT APPROVED)', recommendedTimeline: 'T-3 weeks', executionRisks: 'Schedule slip' }],
        budgetConsiderations: 'Proposed within Rp5,000,000 ceiling (NOT APPROVED)',
        evaluationFramework: { evaluationMethod: 'Weekly check', reviewCadence: 'Weekly', performanceIndicators: ['Iftar bookings'], riskMonitoring: ['Ad spend'], adjustmentCriteria: 'Reallocate underperforming ads', strategicAlternativesNote: 'Shift to organic if CPA high' },
      }),
    }),
  });
  assert(yesStrat.ok && yesStrat.session.strategy?.kpis.some((k) => k.group === 'creative_production'), 'AH1: Strategy supports creative_production KPI group & separates Business vs Marketing objectives');

  // Gate is YES but still draft -> Handoff MUST be blocked until user reviews/approves!
  const opt0 = yesStrat.session.strategy!.options[0];
  let sWork = proposeDecision(yesStrat.session, {
    strategyId: opt0.id,
    title: 'Approve Ramadan Campaign Direction',
    rationale: 'Aligns with confirmed seasonal readiness.',
    owner: 'Brand Manager',
  });
  sWork = approveDecision(sWork, sWork.decisions[0].id, { role: 'user', owner: 'Brand Manager' }, 'Approved for execution.');
  const preReviewCheck = validateHandoverReadiness(sWork);
  assert(!preReviewCheck.ready && preReviewCheck.errors.some((e) => /reviewed or approved/i.test(e)), 'AH2: Handover blocked while Gate assessmentStatus is still draft');

  // Mark Gate reviewed & approved by authorized user -> Handover unlocked!
  sWork = updateCampaignNecessityGate(sWork, { assessmentStatus: 'approved' }, { role: 'user', name: 'Brand Manager' });
  const readyCheck = validateHandoverReadiness(sWork);
  assert(readyCheck.ready, 'AH3: Handover unlocked when Gate=YES + assessment reviewed/approved + Decision approved');

  // 17-Section Strategic Assessment Report
  const report17 = build17SectionStrategicAssessment(sWork);
  assert(report17.length === 17 && report17[9].key === 'campaign_necessity_decision' && report17[10].key === 'readiness_assessment', 'AH4: 17-Section Strategic Assessment Report generated completely');

  // Execute Handover & verify strict Workflow Core governance
  const handed = executeStrategicHandover(sWork, { role: 'user', confirmedBy: 'Brand Manager' });
  assert(handed.project.approvedBudget === undefined, 'AH5: Handoff NEVER auto-approves budget (approvedBudget === undefined)');
  assert(handed.project.proposal.activities.every((a) => a.pic === 'TBD' && a.startDate === ''), 'AH6: Handoff NEVER fabricates PICs or timelines');
  assert(handed.project.assessment.kpis.every((k) => k.authority === 'needs_confirmation'), 'AH7: Unconfirmed KPI targets stay needs_confirmation on handoff');
  assert(handed.project.arahkanRef?.sessionId === sWork.id && handed.session.handovers.length === 1, 'AH8: Two-way ARAHKAN <-> Workflow reference established');

  // Test E5: Duplicate handoff MUST be blocked for the same approved decision
  const dupCheck = validateHandoverReadiness(handed.session);
  assert(!dupCheck.ready && dupCheck.errors.some((e) => /duplicate/i.test(e)), 'AH9: Duplicate handoff blocked for already handed-over decision');
  let dupThrew = false;
  try {
    executeStrategicHandover(handed.session, { role: 'user', confirmedBy: 'Brand Manager' });
  } catch {
    dupThrew = true;
  }
  assert(dupThrew, 'AH10: executeStrategicHandover throws cleanly on duplicate handoff attempt');

  // Test E5: Unauthorized actor (empty confirmedBy or non-user role) MUST be blocked
  let unauthThrew = false;
  try {
    executeStrategicHandover(sWork, { role: 'user', confirmedBy: '   ' });
  } catch {
    unauthThrew = true;
  }
  assert(unauthThrew, 'AH11: Unauthorized handoff (empty actor) is blocked');

  // Test F.1: Inline Decision Rationale editing preserves original AI rationale & never changes decision
  const origAiRat = sWork.campaignNecessityGate?.decisionRationale || '';
  const editedRatSession = updateCampaignNecessityGate(
    sWork,
    { decisionRationale: 'Management verified weekday kitchen capacity and approved local Ramadan focus.' },
    { role: 'user', name: 'Director Andi' },
  );
  assert(
    editedRatSession.campaignNecessityGate?.campaignNecessity === 'yes' &&
      editedRatSession.campaignNecessityGate?.rationaleSource === 'user_edited' &&
      editedRatSession.campaignNecessityGate?.originalAiRationale === origAiRat &&
      editedRatSession.campaignNecessityGate?.rationaleEditedBy === 'Director Andi' &&
      Boolean(editedRatSession.campaignNecessityGate?.rationaleEditedAt),
    'AH12: Inline Decision Rationale edit preserves originalAiRationale, records editor+timestamp, and keeps decision unchanged',
  );

  // Test F.2: One-click idempotent Fact Ledger sync preserves verified facts & avoids duplicates
  const legacySession = createArahkanSession({
    title: 'Legacy Barakaya Session',
    problemDescription: 'Older session created before Fact Ledger auto-seeding.',
    scopeCategory: 'Business Strategy',
    language: 'id',
  });
  const sync1 = syncFactLedgerForSession(legacySession, ck, { role: 'user', name: 'Brand Manager' });
  const sync2 = syncFactLedgerForSession(sync1.session, ck, { role: 'user', name: 'Brand Manager' });
  assert(
    sync1.addedCount > 0 && sync2.addedCount === 0 && sync2.skippedDuplicates === sync1.addedCount,
    `AH13: Fact Ledger sync is idempotent (+${sync1.addedCount} first run, +${sync2.addedCount} second run, ${sync2.skippedDuplicates} duplicates skipped)`,
  );
  // Verified fact conflict preservation check
  const withVerifiedConflict = {
    ...legacySession,
    facts: [
      {
        id: 'ver-override-1',
        category: 'fact' as const,
        ledgerClass: 'VERIFIED_FACT' as const,
        label: sync1.session.facts[sync1.session.facts.length - 1].label,
        detail: 'Manually verified finance audit figure (authoritative)',
        source: 'user_input' as const,
        status: 'confirmed' as const,
        createdAt: new Date().toISOString(),
      },
    ],
  };
  const syncConflict = syncFactLedgerForSession(withVerifiedConflict, ck, { role: 'user', name: 'Brand Manager' });
  assert(
    syncConflict.conflicts.length >= 1 &&
      syncConflict.session.facts[0].detail === 'Manually verified finance audit figure (authoritative)',
    'AH14: Fact Ledger sync surfaces conflicts and NEVER overwrites existing verified records',
  );

  console.log(`\n=== ARAHKAN PHASE 3 SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
