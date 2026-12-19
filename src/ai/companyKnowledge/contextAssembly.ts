/**
 * Company Knowledge Architecture Foundation — Centralized Knowledge Context Assembly Service
 *
 * Single entry point (`assembleKnowledgeContext`) for Workflow Agent to obtain
 * structured, governance-enforced context combining:
 *   1. Professional Knowledge Library v2.0 (untouched `src/ai/knowledge/rag.ts`)
 *   2. Company Knowledge (strictly company-isolated `src/ai/companyKnowledge/retrieval.ts`)
 *
 * Enforces all 10 Agent Governance Rules:
 * - Professional Knowledge guides methodology & recommendations.
 * - Company Knowledge provides company-specific facts (only when linked via companyId).
 * - Missing company facts are surfaced in `missingCompanyInformation[]` — NEVER invented.
 * - Proposed / needs_review records are NEVER represented as verified facts.
 * - Conflicting company sources are surfaced in `conflicts[]`.
 * - Every knowledge reference is traceable via `sourceReferences[]`.
 */
import type { AiSettings, KnowledgeChunk, KnowledgeDoc, Project } from '../../types';
import { retrieveKnowledge, type RetrievalOptions } from '../knowledge/rag';

export type ProfessionalRetrievalResult = Awaited<ReturnType<typeof retrieveKnowledge>>;
import { countCompanyRecords, resolveProjectCompanyId } from './storage';
import { retrieveCompanyKnowledge } from './retrieval';
import { buildCompanyPortfolioContext } from './portfolioContext';
import type {
  AgentTaskIntent,
  AssembledKnowledgeContext,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
  KnowledgeSourceReference,
  UnifiedKnowledgeHit,
} from './types';

export interface AssembleKnowledgeContextParams {
  project?: Project | null;
  companyId?: string;
  taskIntent: AgentTaskIntent;
  query: string;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  aiSettings?: AiSettings;
  sessionKey?: string;
  professionalOptions?: RetrievalOptions;
  companyKnowledge?: CompanyKnowledgeState;
  /** Optional Professional Knowledge retrieval tuning (forwarded to untouched rag.ts) */
  topKProfessional?: number;
  topKCompany?: number;
  /** Character budget across merged context (default 9500 chars) */
  charBudget?: number;
  /** Whether to include unverified (proposed / needs_review) company hits as clearly labeled non-confirmed context (default true for awareness, strictly separated from verified facts; set false to hard-filter to verified only) */
  includeUnverifiedCompany?: boolean;
  /** Precomputed Professional Knowledge result to avoid redundant RAG calls if already retrieved */
  precomputedProfessionalResult?: ProfessionalRetrievalResult;
}

export interface AssembledContextOutput {
  context: AssembledKnowledgeContext;
  professionalResult: ProfessionalRetrievalResult;
}

/**
 * Centralized Knowledge Context Assembly service.
 * Never mutates project or company records.
 */
export async function assembleKnowledgeContext(
  params: AssembleKnowledgeContextParams,
): Promise<AssembledContextOutput> {
  const resolvedCompanyId = resolveProjectCompanyId(params.project, params.companyId);
  const charBudget = params.charBudget ?? 9500;
  const includeUnverified = params.includeUnverifiedCompany ?? true;

  // 1. Professional Knowledge retrieval (existing v2.0 engine — completely untouched)
  const professionalResult =
    params.precomputedProfessionalResult ??
    (await retrieveKnowledge(
      params.query,
      params.professionalDocs || [],
      params.professionalChunks || [],
      params.aiSettings ?? { provider: 'gemini', geminiModel: 'gemini-2.5-flash', writingLang: 'id', tone: 'professional' },
      params.topKProfessional,
      params.sessionKey ?? 'default',
      params.professionalOptions,
    ));

  const professionalKnowledge: UnifiedKnowledgeHit[] = professionalResult.items.map((item) => ({
    sourceDomain: 'professional',
    sourceId: item.chunk.docId,
    documentId: item.chunk.docId,
    chunkId: item.chunk.id,
    title: item.chunk.docTitle,
    relevantContent: item.chunk.content,
    verificationStatus: 'methodology_reference',
    retrievalScore: item.score,
  }));

  // 2. Company Knowledge retrieval (ONLY if companyId exists — strict company isolation)
  const allowedStatuses: CompanyVerificationStatus[] = includeUnverified
    ? ['verified', 'needs_review', 'proposed']
    : ['verified'];

  // 2a. Compact, deterministic Company Portfolio Context header (strictly company-isolated)
  const portfolioMaxChars = Math.min(4600, Math.floor(charBudget * 0.48));
  const portfolioContext = resolvedCompanyId
    ? buildCompanyPortfolioContext(params.companyKnowledge, resolvedCompanyId, {
        allowedStatuses,
        maxChars: portfolioMaxChars,
      })
    : undefined;

  // 2b. Detailed Company Knowledge BM25 retrieval (strictly company-isolated)
  const companyRes = resolvedCompanyId
    ? retrieveCompanyKnowledge({
        companyId: resolvedCompanyId,
        query: params.query,
        companyKnowledge: params.companyKnowledge,
        allowedStatuses,
        topK: params.topKCompany ?? 6,
      })
    : { companyId: undefined, hits: [], conflicts: [], totalScopedChunks: 0, filteredOutCount: 0 };

  // Hard isolation assertion: drop any hit that does not strictly match resolvedCompanyId
  const rawIsolatedCompanyHits = resolvedCompanyId
    ? companyRes.hits.filter((h) => h.sourceDomain === 'company' && h.companyId === resolvedCompanyId)
    : [];

  // Deduplicate BM25 hits already represented in the Portfolio Context header
  // (preserve `company_document` section chunks for detailed narrative depth)
  const portfolioEntitySet = new Set(portfolioContext?.includedEntityIds || []);
  let deduplicatedCompanyChunks = 0;
  const isolatedCompanyHits = rawIsolatedCompanyHits.filter((h) => {
    const eid = h.parentEntityId || h.documentId;
    if (h.entityType !== 'company_document' && eid && portfolioEntitySet.has(eid)) {
      deduplicatedCompanyChunks++;
      return false;
    }
    return true;
  });

  // 3. Identify missing company information transparently (never substitute Professional Knowledge)
  const missingCompanyInformation: string[] = [];
  const counts = countCompanyRecords(params.companyKnowledge, resolvedCompanyId);
  if (!resolvedCompanyId) {
    missingCompanyInformation.push(
      'Project is not linked to a companyId; no Company Knowledge was retrieved. Do not invent company-specific facts.',
    );
  } else if (counts.total === 0) {
    missingCompanyInformation.push(
      `No Company Knowledge records exist yet for companyId "${resolvedCompanyId}". Do not fabricate company profile, brand guidelines, products, or historical performance.`,
    );
  } else {
    if (counts.bySection.companyProfiles === 0) missingCompanyInformation.push('Company Profile not yet recorded.');
    if (counts.bySection.brands === 0 && counts.bySection.brandGuidelines === 0) {
      missingCompanyInformation.push('Brand & Brand Guidelines not yet recorded.');
    }
    if (counts.bySection.products === 0 && counts.bySection.services === 0) {
      missingCompanyInformation.push('Products & Services catalog not yet recorded.');
    }
    if (counts.bySection.performanceRecords === 0) {
      missingCompanyInformation.push('Historical Business Performance records not yet recorded.');
    }
  }

  // 4. Merge within character budget (deduplicated, preserving domain separation)
  const budgetedProfessional: UnifiedKnowledgeHit[] = [];
  const budgetedCompany: UnifiedKnowledgeHit[] = [];
  const portfolioChars = portfolioContext?.charCount ?? 0;
  let usedChars = portfolioChars;

  // Allocate remaining company budget (up to 45% total including portfolio header) to BM25 depth chunks
  const remainingCompanyCap =
    isolatedCompanyHits.length > 0 ? Math.max(0, Math.floor(charBudget * 0.55) - portfolioChars) : 0;
  let companyUsed = 0;
  for (const ch of isolatedCompanyHits) {
    const len = ch.relevantContent.length;
    if (companyUsed + len > remainingCompanyCap && (budgetedCompany.length > 0 || portfolioChars > 0)) break;
    budgetedCompany.push(ch);
    companyUsed += len;
    usedChars += len;
  }

  for (const ph of professionalKnowledge) {
    const len = ph.relevantContent.length;
    if (usedChars + len > charBudget && budgetedProfessional.length > 0) break;
    budgetedProfessional.push(ph);
    usedChars += len;
  }

  const verifiedCompanyHits = budgetedCompany.filter((h) => h.verificationStatus === 'verified').length;
  const unverifiedCompanyHitsIncluded = budgetedCompany.filter((h) => h.verificationStatus !== 'verified').length;
  const legacyNormAudit = portfolioContext?.performance.legacyNormalization || [];
  const legacyPerformanceNormalizedCount = legacyNormAudit.filter((a) => a.beforeNature === null).length;
  const legacyPerformanceFlaggedCount = legacyNormAudit.filter((a) => a.flaggedForReview).length;

  const sourceReferences: KnowledgeSourceReference[] = [
    ...budgetedCompany.map((h) => ({
      sourceDomain: 'company' as const,
      companyId: h.companyId,
      sourceId: h.sourceId,
      documentId: h.documentId,
      chunkId: h.chunkId,
      title: h.title,
      verificationStatus: h.verificationStatus,
      retrievalScore: h.retrievalScore,
    })),
    ...budgetedProfessional.map((h) => ({
      sourceDomain: 'professional' as const,
      sourceId: h.sourceId,
      documentId: h.documentId,
      chunkId: h.chunkId,
      title: h.title,
      verificationStatus: h.verificationStatus,
      retrievalScore: h.retrievalScore,
    })),
  ];

  const context: AssembledKnowledgeContext = {
    professionalKnowledge: budgetedProfessional,
    companyKnowledge: budgetedCompany,
    portfolioContext,
    missingCompanyInformation,
    conflicts: companyRes.conflicts,
    sourceReferences,
    contextMetadata: {
      resolvedCompanyId,
      taskIntent: params.taskIntent,
      companyDataAvailable: counts.total > 0,
      portfolioContextIncluded: Boolean(portfolioContext),
      portfolioCharsInjected: portfolioChars,
      legacyPerformanceNormalizedCount,
      legacyPerformanceFlaggedCount,
      deduplicatedCompanyChunks,
      verifiedCompanyHits,
      unverifiedCompanyHitsFiltered: companyRes.filteredOutCount,
      unverifiedCompanyHitsIncluded,
      professionalHits: budgetedProfessional.length,
      totalCharsInjected: usedChars,
      charBudget,
      assembledAt: new Date().toISOString(),
    },
  };

  return { context, professionalResult };
}

/**
 * Formats the Company Knowledge portion of AssembledKnowledgeContext for prompt injection,
 * strictly enforcing Governance Rules #1–#10 (verified facts vs historical data vs proposed/unverified vs missing/conflicts).
 * Returns empty string when no companyId is linked and no company data exists, keeping legacy prompt behavior identical.
 */
export function formatCompanyKnowledgePromptBlock(ctx: AssembledKnowledgeContext): string {
  const verifiedFacts = ctx.companyKnowledge.filter((h) => h.verificationStatus === 'verified' && !h.isHistoricalFact);
  const historicalFacts = ctx.companyKnowledge.filter((h) => h.verificationStatus === 'verified' && h.isHistoricalFact);
  const unverifiedItems = ctx.companyKnowledge.filter((h) => h.verificationStatus !== 'verified');
  const hasPortfolio = Boolean(ctx.portfolioContext && ctx.portfolioContext.formattedText);

  if (
    !hasPortfolio &&
    verifiedFacts.length === 0 &&
    historicalFacts.length === 0 &&
    unverifiedItems.length === 0 &&
    ctx.conflicts.length === 0
  ) {
    return '';
  }

  const lines: string[] = [];

  if (hasPortfolio && ctx.portfolioContext) {
    lines.push(ctx.portfolioContext.formattedText);
  }

  if (verifiedFacts.length > 0 || historicalFacts.length > 0 || unverifiedItems.length > 0 || ctx.conflicts.length > 0) {
    lines.push('\n=== DETAILED COMPANY KNOWLEDGE EXCERPTS (BM25 DEPTH — STRICTLY ISOLATED BY COMPANY) ===');
    lines.push('GOVERNANCE RULES:');
    lines.push('- Verified Company Facts & Historical Business Data may be cited as confirmed company context.');
    lines.push('- Proposed / Needs-Review Company Items MUST NOT be presented as confirmed company facts.');
    lines.push('- ANTI-DOUBLE-COUNTING FINANCIAL RULE: NEVER sum records tagged [AGGREGATE TOTAL] with their individual brand/shop component records for the same period. Always distinguish source_actual, source_reported_aggregate, estimated, and unconfirmed values.');
    lines.push('- Never invent missing company information; mark missing company data as NEEDS_CONFIRMATION.');
    lines.push('- Surface any source conflicts explicitly to the user.');
    lines.push('- Cite sources by document/section name (NEVER print raw internal IDs like ck-chunk-...).');
  }

  if (verifiedFacts.length > 0) {
    lines.push('\n[VERIFIED COMPANY FACTS]');
    for (const h of verifiedFacts) {
      lines.push(`- (${h.entityType || 'company'} | verified) ${h.title}: ${h.relevantContent}`);
    }
  }
  if (historicalFacts.length > 0) {
    lines.push('\n[VERIFIED HISTORICAL BUSINESS DATA — NEVER MIX WITH AI ESTIMATES]');
    for (const h of historicalFacts) {
      lines.push(`- (${h.periodStart || '?'}..${h.periodEnd || '?'} | verified) ${h.title}: ${h.relevantContent}`);
    }
  }
  if (unverifiedItems.length > 0) {
    lines.push('\n[PROPOSED / NEEDS_REVIEW COMPANY EXCERPTS — NOT CONFIRMED]');
    for (const h of unverifiedItems) {
      lines.push(`- (${h.verificationStatus}) ${h.title}: ${h.relevantContent}`);
    }
  }
  if (ctx.conflicts.length > 0) {
    lines.push('\n[CONFLICTING COMPANY SOURCES — REQUIRE USER RESOLUTION]');
    for (const c of ctx.conflicts) {
      lines.push(`- [${c.severity.toUpperCase()}] ${c.topic}: ${c.description}`);
    }
  }
  if (ctx.missingCompanyInformation.length > 0) {
    lines.push('\n[MISSING COMPANY INFORMATION]');
    for (const m of ctx.missingCompanyInformation) {
      lines.push(`- ${m}`);
    }
  }

  return lines.join('\n');
}
