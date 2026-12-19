/**
 * Comprehensive Integration Validation Baseline Suite
 *
 * Validates all core modules in one coordinated deterministic suite:
 *  1. DEF-01: Unconfirmed financial attribution guard & duplicate cleanup (Barakaya Nov Rp12M)
 *  2. DEF-02: Portfolio Context zero-truncation across all 5 sections (A-E + Missing Info) on 19-record dataset
 *  3. Professional Knowledge v2.0 retrieval across 5 industries (F&B, Retail, Ecommerce, B2B SaaS, Creative Production)
 *  4. Intent routing & conversation safety (marketing & non-marketing)
 *  5. ARAHKAN strategic reasoning & non-campaign governance (mocked LLM — explicitly labeled)
 *  6. Project Lifecycle Core across 5 industries (budget hierarchy, conditional shooting, non-marketing timeline, KPI direction, closure integrity)
 */
import fs from 'fs';
import path from 'path';
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyPortfolioContext,
  emptyCompanyKnowledgeState,
  reconcilePerformanceAggregates,
  type CompanyDocument,
  type CompanyKnowledgeSource,
} from '../src/ai/companyKnowledge';
import { buildAllChunks, buildBuiltinDocs, retrieveKnowledge } from '../src/ai/knowledge/rag';
import { detectIntent } from '../src/ai/agent/orchestrator';
import { finalizeDraftInPlace } from '../src/ai/agent/finalize';
import { createArahkanSession, runArahkanAnalysis, runArahkanDiscoveryTurn, runArahkanStrategy } from '../src/ai/arahkan';
import { newProject } from '../src/store';
import { achievement, budgetOf } from '../src/calc';
import type { KnowledgeChunk, KnowledgeDoc } from '../src/types';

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

async function main() {
  console.log('\n=== COMPREHENSIVE INTEGRATION VALIDATION BASELINE SUITE ===\n');

  // --- 1. DEF-01: Unconfirmed Financial Attribution Guard & Duplicate Cleanup ---
  console.log('1. DEF-01: Unconfirmed Attribution Guard & Duplicate Cleanup');
  const ck = emptyCompanyKnowledgeState();
  const cid = 'barakaya-def01';
  const now = '2026-12-18T00:00:00.000Z';
  const doc: CompanyDocument = {
    id: 'doc-b1',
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
  ck.documents.push(doc);

  const src: CompanyKnowledgeSource = {
    id: 'src-b1',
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
  // Simulate LLM emitting a brand-attributed November record WITH isUnconfirmedAttribution: true
  const applied = applyExtractedKnowledgeToState(ck, {
    companyId: cid,
    document: doc,
    source: src,
    payload: {
    companyProfile: {
      name: 'Barakaya',
      industry: 'Digital Products & E-commerce',
      businessModel: 'Digital wall-art mockups sold on Etsy',
    },
    brands: [
      { name: 'BarakayaMockup', positioning: 'Premium minimalist interior mockups', channels: ['Etsy'] },
      { name: 'BarakayaDaily', positioning: 'Casual lived-in mockups', channels: ['Etsy'] },
      { name: 'BARABEL', positioning: 'Flexible shop with gradual printable artwork tests', channels: ['Etsy'] },
      { name: 'JIKAYASTUDIO', description: 'Former name of BARABEL', isHistorical: true },
    ],
    products: [
      { name: 'Digital wall-art mockups', brandName: 'BarakayaMockup' },
      { name: 'Printable artwork', brandName: 'BARABEL', isProposedIdea: true },
      { name: 'Canva listing-image templates', isProposedIdea: true },
      { name: 'Canva listing-image templates for wall-art sellers', isProposedIdea: true },
    ],
    strategies: [
      { title: 'Flexible Testing in BARABEL', description: 'Keep BARABEL flexible and test artwork gradually alongside suitable mockups.' },
      { title: 'Gradual Testing on BARABEL', description: 'Keep BARABEL flexible and test artwork gradually alongside suitable mockups.' },
      { title: 'Maintain Premium Pricing for BM', description: 'Maintain premium pricing instead of cutting prices to chase US$2.80 competitors.' },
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
      {
        title: 'Missing Operational & Attribution Data',
        summary: 'Active listing counts, Etsy Ads spend & attributed revenue, software expenses, and BARABEL metrics are not available.',
        informationClass: 'missing_information',
      },
    ],
  },
  });

  const novActive = applied.nextState.performanceRecords.filter(
    (r) => r.status !== 'archived' && r.periodStart === '2026-11-01',
  );
  assert(novActive.length === 1, 'DEF-01a: Exactly 1 active November record exists');
  assert(!novActive[0]?.brandId && !novActive[0]?.brandName, 'DEF-01b: Unconfirmed November record has NO brandId/brandName (never assigned to BM/BD)');
  assert(novActive[0]?.status === 'needs_review' && novActive[0]?.isEstimate === true, 'DEF-01c: November remains estimated & needs_review');

  // Inject a legacy duplicate BM-attributed November record and verify reconcilePerformanceAggregates strips & archives it!
  applied.nextState.performanceRecords.push({
    ...novActive[0],
    id: 'legacy-dup-nov-bm',
    brandId: applied.nextState.brands[0].id,
    brandName: 'BarakayaMockup',
  });
  reconcilePerformanceAggregates(applied.nextState, cid);
  const novAfterReconcile = applied.nextState.performanceRecords.filter(
    (r) => r.status !== 'archived' && r.periodStart === '2026-11-01',
  );
  assert(novAfterReconcile.length === 1 && !novAfterReconcile[0].brandId, 'DEF-01d: reconcilePerformanceAggregates deduplicates & strips brandId from legacy unconfirmed November duplicate');

  // --- 2. DEF-02: Portfolio Context Zero-Truncation Across All 5 Sections ---
  console.log('\n2. DEF-02: Portfolio Context Compression & Guaranteed Section E');
  const portfolio = buildCompanyPortfolioContext(applied.nextState, cid, { maxChars: 4600 });
  assert(Boolean(portfolio), 'DEF-02a: Portfolio built cleanly');
  assert(
    Boolean(portfolio?.formattedText) &&
      !portfolio!.formattedText.includes('truncated to budget') &&
      portfolio!.formattedText.includes('[A. COMPANY OVERVIEW]') &&
      portfolio!.formattedText.includes('[B. BRAND PORTFOLIO]') &&
      portfolio!.formattedText.includes('[C. PRODUCT PORTFOLIO]') &&
      portfolio!.formattedText.includes('[D. BUSINESS PERFORMANCE') &&
      portfolio!.formattedText.includes('[E. STRATEGIC CONSTRAINTS & MISSING INFORMATION]') &&
      portfolio!.formattedText.includes('Missing Info [NEEDS_CONFIRMATION'),
    'DEF-02b: All 5 sections (A–E + Missing Info) present with ZERO truncation',
    `chars=${portfolio?.charCount}`,
  );
  assert(
    !(portfolio!.formattedText.includes('Flexible Testing in BARABEL') && portfolio!.formattedText.includes('Gradual Testing on BARABEL')),
    'DEF-02c: Near-duplicate Owner Decisions deduplicated in header',
  );
  assert(
    !portfolio!.formattedText.includes('Canva listing-image templates [proposed], Canva listing-image templates for wall-art sellers'),
    'DEF-02d: Prefix-duplicate Proposed products deduplicated in header',
  );

  // --- 3. Professional Knowledge Library v2.0 Retrieval Across 5 Industries ---
  console.log('\n3. Professional Knowledge v2.0 Retrieval Across 5 Industries');
  const kbDocs = buildBuiltinDocs();
  const kbChunks = buildAllChunks(kbDocs);
  const kbJson = { docs: kbDocs, chunks: kbChunks };
  assert(kbJson.docs.length === 42 && kbJson.chunks.length === 792, `KB-1: Builtin KB integrity (${kbJson.docs.length} docs, ${kbJson.chunks.length} chunks)`);

  const industryQueries: Array<{ industry: string; q: string; expectedDocId: string }> = [
    { industry: 'F&B', q: 'F&B restaurant Ramadan dining campaign promotion', expectedDocId: 'kb-industry-food-beverage' },
    { industry: 'Retail', q: 'Retail store rebranding and seasonal promotion strategy', expectedDocId: 'kb-industry-retail' },
    { industry: 'Ecommerce', q: 'Ecommerce customer acquisition and retention marketplace conversion', expectedDocId: 'kb-industry-ecommerce' },
    { industry: 'B2B SaaS', q: 'B2B SaaS lead generation product launch pipeline marketing', expectedDocId: 'kb-industry-technology-saas' },
    { industry: 'Creative Production', q: 'Creative production studio vendor governance capacity planning', expectedDocId: 'kb-advanced-creative-operations-vendor-governance-compliance' },
  ];
  for (const iq of industryQueries) {
    const r = await retrieveKnowledge(
      iq.q,
      kbJson.docs,
      kbJson.chunks,
      { provider: 'gemini', geminiModel: 'gemini-2.5-flash', writingLang: 'id', tone: 'professional' },
      6,
      `comp-${iq.industry}`,
    );
    const hitIds = r.items.map((x) => x.chunk.docId);
    assert(hitIds.includes(iq.expectedDocId), `KB-${iq.industry}: Retrieved expected doc (${iq.expectedDocId})`, `got ${hitIds.join(',')}`);
  }

  // --- 4. Intent Routing (Marketing & Non-Marketing) ---
  console.log('\n4. Intent Routing (Marketing & Non-Marketing)');
  assert(detectIntent('Apakah perusahaan produksi kreatif ini butuh kampanye iklan atau perbaikan kapasitas operasional?') === 'analyze_or_chat', 'IR-1: Non-marketing operational vs campaign question -> analyze_or_chat');
  assert(detectIntent('Buatkan project produksi corporate profile PT Nusantara Energi.') === 'create_project', 'IR-2: Explicit non-marketing production project creation -> create_project');

  // --- 5. ARAHKAN Strategic Reasoning & Non-Campaign Governance (Mocked LLM) ---
  console.log('\n5. ARAHKAN Strategic Reasoning & Non-Campaign Governance (Mocked LLM)');
  const session0 = createArahkanSession({
    title: 'Barakaya Strategic Evaluation',
    problemDescription: 'Should Barakaya run a large paid campaign or optimize Etsy listings & validate proposed products first?',
    problemCategory: 'Business Growth and Performance',
    companyId: cid,
  });
  const discRes = await runArahkanDiscoveryTurn({
    session: session0,
    userMessage: 'Evaluasi apakah Barakaya perlu kampanye besar sekarang.',
    aiSettings: { provider: 'gemini', geminiModel: 'gemini-2.5-flash', writingLang: 'id', tone: 'professional' },
    lang: 'id',
    professionalDocs: kbJson.docs,
    professionalChunks: kbJson.chunks,
    companyKnowledge: applied.nextState,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        assistantReply: 'Data menunjukkan performa organik kuat; perlu konfirmasi conversion rate.',
        problemCategory: 'Business Growth and Performance',
        extractedFacts: [{ label: 'Sales Channel', detail: 'Etsy multi-shop studio', source: 'Company Knowledge' }],
        observations: [{ label: 'Organic Profit', detail: 'Profitable without heavy paid ads' }],
        assumptions: [{ label: 'Listing CRO', detail: 'Listing optimization may outperform paid spend' }],
        missingInformation: [{ label: 'Conversion Rate', detail: 'Store conversion rate not recorded' }],
        guidedQuestions: [{ topic: 'Conversion', question: 'Berapa conversion rate toko BM & BD?', reason: 'Determines funnel bottleneck', priority: 'critical' }],
      }),
    }),
  });
  assert(discRes.ok && discRes.session.guidedQuestions.length === 1, 'AR-1: ARAHKAN Discovery extracts facts, missing info, and guided questions');

  const analRes = await runArahkanAnalysis({
    session: discRes.session,
    aiSettings: { provider: 'gemini', geminiModel: 'gemini-2.5-flash', writingLang: 'id', tone: 'professional' },
    lang: 'id',
    professionalDocs: kbJson.docs,
    professionalChunks: kbJson.chunks,
    companyKnowledge: applied.nextState,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        situationSummary: 'Profitable organic Etsy studio; paid campaign not urgently needed.',
        problemStatement: 'Missing conversion attribution and unvalidated proposed product ideas.',
        problemCategory: 'Business Growth and Performance',
        recommendedInterventionType: 'Channel Optimization & Operational Data Audit (Non-Campaign)',
        interventionRationale: 'Campaign is NOT needed before listing CRO and attribution clarity.',
        rootCauseHypotheses: [{ hypothesis: 'Single-channel Etsy concentration', evidence: 'Company Portfolio Context', status: 'proposed' }],
        opportunities: [{ item: 'Controlled pilot of proposed templates', status: 'proposed' }],
        risks: [{ item: 'Margin erosion from premature paid ads', mitigation: 'Defer large campaign', status: 'proposed' }],
        selectedFrameworks: [{ name: 'Issue Tree', whyThisFramework: 'Isolates bottlenecks', whatItAnalyzes: 'Funnel vs ops', requiredInformation: 'CR & CAC', limitations: 'No CR baseline', resultingInsight: 'Defer campaign' }],
        audienceInsights: { segments: ['Printable-art sellers'], needsAndPainPoints: ['Realistic mockups'], purchaseMotivations: ['Listing conversion'], decisionFactors: ['Visual quality'], journeyNotes: 'Etsy search', status: 'proposed' },
        limitationsNote: 'All company records are currently needs_review.',
      }),
    }),
  });
  assert(
    analRes.ok && /Non-Campaign|Channel Optimization/i.test(analRes.session.analysis?.recommendedInterventionType || ''),
    'AR-2: ARAHKAN Analysis recommends non-campaign intervention when appropriate',
  );

  const stratRes = await runArahkanStrategy({
    session: analRes.session,
    aiSettings: { provider: 'gemini', geminiModel: 'gemini-2.5-flash', writingLang: 'id', tone: 'professional' },
    lang: 'id',
    professionalDocs: kbJson.docs,
    professionalChunks: kbJson.chunks,
    companyKnowledge: applied.nextState,
    llmCall: async () => ({
      ok: true,
      text: JSON.stringify({
        objectives: [{ group: 'business', objective: 'Protect net margin while optimizing organic conversion', priority: 'High', timeHorizon: 'Q1', constraints: 'No price war', status: 'proposed' }],
        options: [
          { tier: 'recommended', title: 'Organic CRO & Pilot Validation', interventionType: 'Channel Optimization', positioningOrDirection: 'Preserve BM premium', keyMessages: ['Quality mockups'], channelStrategy: ['Etsy SEO'], strategicRationale: 'Highest ROI', expectedOutcome: 'Better organic CR', requiredResources: 'Owner time', advantages: ['Zero ad burn'], limitations: ['Slower reach'], risks: ['Bandwidth'], dependencies: ['CR tracking'], measurementApproach: 'Monthly profit' },
          { tier: 'alternative_a', title: 'Small-Budget Etsy Ads Test', interventionType: 'Controlled Experiment', positioningOrDirection: 'Test top SKU', keyMessages: ['Nursery'], channelStrategy: ['Etsy Ads'], strategicRationale: 'Validate ROAS', expectedOutcome: 'ROAS baseline', requiredResources: 'Capped test budget', advantages: ['Fast data'], limitations: ['Margin risk'], risks: ['Negative ROAS'], dependencies: ['Budget approval'], measurementApproach: 'Net profit delta' },
          { tier: 'alternative_b', title: 'Off-Platform Pinterest Funnel', interventionType: 'Channel Diversification', positioningOrDirection: 'Reduce Etsy dependency', keyMessages: ['Visual inspiration'], channelStrategy: ['Pinterest'], strategicRationale: 'Diversify traffic', expectedOutcome: 'New organic traffic', requiredResources: 'Content repurposing', advantages: ['Lower platform risk'], limitations: ['Delayed payoff'], risks: ['Solo capacity'], dependencies: ['Content schedule'], measurementApproach: 'Referral visits' },
        ],
        kpis: [
          { group: 'operational', name: 'Production Turnaround Cycle Time', baseline: 'NEEDS_CONFIRMATION', target: 'NEEDS_CONFIRMATION', proposedBenchmark: '3 days', unit: 'days', measurementMethod: 'Tracker', dataSource: 'Internal log', attributionLimitations: 'Manual', status: 'needs_confirmation' },
        ],
        actionPlan: [{ title: 'Audit Etsy listing conversion', description: 'Baseline top 20 listings', priority: 'High', dependencies: [], requiredResources: 'Owner', budgetConsideration: 'NEEDS_CONFIRMATION', recommendedTimeline: 'Week 1-2', executionRisks: 'Time constraint' }],
        evaluation: { evaluationMethod: 'Monthly review', reviewCadence: 'Monthly', performanceIndicators: ['Net profit per shop'], riskMonitoring: 'Margin check', adjustmentCriteria: 'Pause if margin drops', strategicAlternativesNote: 'Re-evaluate paid ads after CR audit' },
      }),
    }),
  });
  assert(
    stratRes.ok &&
      stratRes.session.strategy?.options.length === 3 &&
      stratRes.session.strategy.kpis[0].group === 'operational' &&
      stratRes.session.strategy.kpis[0].target === 'NEEDS_CONFIRMATION',
    'AR-3: ARAHKAN Strategy enforces 3 tiers, operational KPI group, and NEEDS_CONFIRMATION (no fabricated numeric target)',
  );

  // --- 6. Project Lifecycle Core (5 Industries: Conditional Shooting, Non-Marketing Timeline, Budget Hierarchy, KPI Direction, Closure) ---
  console.log('\n6. Project Lifecycle Core (5 Industries + Closure Integrity)');
  // 6a. B2B SaaS (digital, no shooting)
  const saasProj = newProject({
    name: 'CloudLedger HRIS — Lead Gen Q1',
    brand: 'CloudLedger',
    company: 'CloudLedger',
    industry: 'B2B SaaS',
    objective: 'Generate 150 SQLs via webinar and LinkedIn whitepaper',
  });
  saasProj.proposal.deliverables = [{ id: 'd1', name: 'Whitepaper PDF', qty: 1, category: 'design', status: 'user_confirmed' }];
  finalizeDraftInPlace(saasProj, {
    referenceDate: '2026-12-18',
    lang: 'id',
    briefText: 'B2B SaaS lead generation campaign with whitepaper and webinar, no physical shooting.',
  });
  assert(
    !saasProj.proposal.activities.some((a) => /shooting|produksi.*foto|video/i.test(a.name)),
    'LC-1: B2B SaaS digital campaign has ZERO physical shooting activity',
  );

  // 6b. Non-Marketing Creative Production (Corporate Profile — ends at Final Asset Delivery, no Campaign Launch/Distribution)
  const corpProj = newProject({
    name: 'PT Nusantara Energi — Corporate Profile Production',
    brand: 'PT Nusantara Energi',
    company: 'PT Nusantara Energi',
    industry: 'Creative Production',
    objective: 'Produce 1 corporate profile video and 20 executive portraits for internal handover',
  });
  corpProj.proposal.deliverables = [
    { id: 'd-cp1', name: 'Corporate Profile Video', qty: 1, category: 'video', status: 'user_confirmed' },
    { id: 'd-cp2', name: 'Executive Portraits', qty: 20, category: 'photo', status: 'user_confirmed' },
  ];
  finalizeDraftInPlace(corpProj, {
    referenceDate: '2026-12-18',
    lang: 'id',
    briefText: 'Jasa produksi corporate profile video dan foto eksekutif untuk serah terima internal, bukan campaign marketing.',
  });
  assert(
    !corpProj.proposal.activities.some((a) => /campaign\s+launch|campaign\s+distribution/i.test(a.name)),
    'LC-2: Non-marketing corporate production has ZERO Campaign Launch/Distribution activities',
  );

  // 6c. Budget Hierarchy (Proposed != Approved; Remaining Approved = 0 before approval)
  const fnbProj = newProject({
    name: 'Jasmine Eatery — Ramadan 2027',
    brand: 'Jasmine Eatery',
    company: 'Jasmine Group',
    industry: 'F&B',
    objective: 'Increase Ramadan sales',
  });
  fnbProj.proposal.budgetCeiling = 5000000;
  fnbProj.proposal.budget = [{ id: 'b1', category: 'Production', item: 'Video Crew', qty: 1, rate: 4000000, amount: 4000000, unit: 'paket' }];
  const bDraft = budgetOf(fnbProj);
  assert(
    bDraft.proposed === 4000000 && bDraft.approved === 0 && bDraft.remainingApproved === undefined && bDraft.isApproved === false,
    'LC-3: Unapproved proposed budget NEVER leaks into Approved or Remaining Approved',
    JSON.stringify(bDraft),
  );

  // 6d. KPI Direction ('higher' and 'up' normalized identically)
  const k1 = achievement({ id: 'k1', name: 'Sales Growth', target: 15, unit: '%', direction: 'higher', category: 'business' }, 18);
  const k2 = achievement({ id: 'k2', name: 'Total Views', target: 150000, unit: 'views', direction: 'up', category: 'awareness' }, 180000);
  assert(k1 === 120 && k2 === 120, 'LC-4: KPI direction "higher" and "up" normalize identically (120%)');

  // 6e. Assemble Knowledge Context end-to-end check
  const ctxOut = await assembleKnowledgeContext({
    companyId: cid,
    taskIntent: 'consult',
    query: 'Analisis performa keuangan dan diagnosa bisnis Barakaya',
    professionalDocs: kbJson.docs,
    professionalChunks: kbJson.chunks,
    companyKnowledge: applied.nextState,
  });
  assert(
    ctxOut.context.contextMetadata.portfolioContextIncluded === true &&
      ctxOut.context.professionalKnowledge.length > 0 &&
      ctxOut.context.portfolioContext!.performance.safePeriodRollups.every((s) => s.excludedAggregateCount <= 1),
    'LC-5: Unified assembleKnowledgeContext combines Portfolio Context + Professional Knowledge v2.0 with zero double-counting',
  );

  console.log(`\n=== COMPREHENSIVE BASELINE SUMMARY: ${passed} PASS, ${failed} FAIL ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
