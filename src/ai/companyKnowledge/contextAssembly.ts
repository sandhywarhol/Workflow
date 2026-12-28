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
import { queryOrganizationalGraph } from './organizationalQuery';
import {
  loadApprovedDossierContextForAgent,
  type AgentActiveDossierContext,
} from './dossier/dossierAgentReader';
import type { LifecycleServiceOptions } from './dossier/dossierLifecycleService';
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
  /** Optional reference ISO date (YYYY-MM-DD) for deterministic temporal filtering */
  asOfDate?: string;
  /** Whether to include unverified (proposed / needs_review) company hits as clearly labeled non-confirmed context (default true for awareness, strictly separated from verified facts; set false to hard-filter to verified only) */
  includeUnverifiedCompany?: boolean;
  /** Precomputed Professional Knowledge result to avoid redundant RAG calls if already retrieved */
  precomputedProfessionalResult?: ProfessionalRetrievalResult;
  /** Phase D3.3c.2: Optional expected subjectCompanyKey for strict MAL–GTB dossier isolation */
  expectedSubjectCompanyKey?: string;
  /** Phase D3.3c.2: Optional injectable dossier storage/hash options for deterministic testing */
  dossierStorageOptions?: LifecycleServiceOptions;
  /** Phase D3.3c.2: Optional explicit dossier char budget override */
  dossierMaxChars?: number;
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

  // 2-pre. Phase D3.3c.2 (Priority #1): Read-Only Active Approved Company Dossier
  const dossierMaxChars = params.dossierMaxChars ?? Math.min(3200, Math.floor(charBudget * 0.34));
  const activeDossierContext: AgentActiveDossierContext | undefined = resolvedCompanyId
    ? await loadApprovedDossierContextForAgent({
        companyId: resolvedCompanyId,
        expectedSubjectCompanyKey: params.expectedSubjectCompanyKey,
        query: params.query,
        taskIntent: params.taskIntent,
        maxChars: dossierMaxChars,
        storageOptions: params.dossierStorageOptions,
      })
    : undefined;
  const dossierIncluded = Boolean(activeDossierContext?.available && activeDossierContext.formattedBlock);
  const dossierChars = dossierIncluded && activeDossierContext ? activeDossierContext.charCount : 0;
  const dossierRecordSet = new Set(dossierIncluded && activeDossierContext ? activeDossierContext.includedRecordIds : []);

  // 2a. Compact, deterministic Company Portfolio Context header (strictly company-isolated)
  const portfolioMaxChars = Math.min(
    dossierIncluded ? 2800 : 4600,
    Math.floor(Math.max(1200, charBudget - dossierChars) * 0.48),
  );
  const portfolioContext = resolvedCompanyId
    ? buildCompanyPortfolioContext(params.companyKnowledge, resolvedCompanyId, {
        allowedStatuses,
        maxChars: portfolioMaxChars,
        asOfDate: params.asOfDate,
      })
    : undefined;

  // 2a-bis. Phase B4: Deterministic Organizational Knowledge Graph Query (complementary to BM25)
  const orgGraphMaxChars = Math.min(2200, Math.floor(charBudget * 0.25));
  const rawOrgGraph =
    resolvedCompanyId && params.companyKnowledge
      ? queryOrganizationalGraph(params.companyKnowledge, resolvedCompanyId, params.query, {
          asOfDate: params.asOfDate,
          allowedStatuses,
          maxChars: orgGraphMaxChars,
        })
      : undefined;
  const hasOrgGraphEvidence = Boolean(
    rawOrgGraph &&
      (rawOrgGraph.evidence.length > 0 || (rawOrgGraph.detectedConflicts && rawOrgGraph.detectedConflicts.length > 0)) &&
      (rawOrgGraph.resolvedEntities.length > 0 || rawOrgGraph.normalizedQuery.detectedConcepts.length > 0),
  );
  const organizationalGraphBlock = hasOrgGraphEvidence && rawOrgGraph ? rawOrgGraph.formattedBlock : undefined;
  const orgGraphEntitySet = new Set(
    hasOrgGraphEvidence && rawOrgGraph ? rawOrgGraph.evidence.map((e) => e.entityId) : [],
  );

  // 2b. Detailed Company Knowledge BM25 retrieval (strictly company-isolated)
  const companyRes = resolvedCompanyId
    ? retrieveCompanyKnowledge({
        companyId: resolvedCompanyId,
        query: params.query,
        companyKnowledge: params.companyKnowledge,
        allowedStatuses,
        topK: params.topKCompany ?? 6,
        asOfDate: params.asOfDate,
      })
    : { companyId: undefined, hits: [], conflicts: [], totalScopedChunks: 0, filteredOutCount: 0 };

  // Hard isolation assertion: drop any hit that does not strictly match resolvedCompanyId
  const rawIsolatedCompanyHits = resolvedCompanyId
    ? companyRes.hits.filter((h) => h.sourceDomain === 'company' && h.companyId === resolvedCompanyId)
    : [];

  // Deduplicate BM25 hits already represented in the Approved Dossier, Portfolio Context header, OR Org Graph Evidence
  // (preserve `company_document` section chunks for detailed narrative depth)
  const portfolioEntitySet = new Set(portfolioContext?.includedEntityIds || []);
  let deduplicatedCompanyChunks = 0;
  const isolatedCompanyHits = rawIsolatedCompanyHits.filter((h) => {
    const eid = h.parentEntityId || h.documentId;
    if (
      h.entityType !== 'company_document' &&
      eid &&
      (dossierRecordSet.has(eid) || portfolioEntitySet.has(eid) || orgGraphEntitySet.has(eid))
    ) {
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
  const orgGraphChars = organizationalGraphBlock?.length ?? 0;
  let usedChars = dossierChars + portfolioChars + orgGraphChars;

  // Allocate remaining company budget (up to 65% total including dossier + portfolio + org graph) to BM25 depth chunks
  const remainingCompanyCap =
    isolatedCompanyHits.length > 0
      ? Math.max(0, Math.floor(charBudget * 0.65) - dossierChars - portfolioChars - orgGraphChars)
      : 0;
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

  // Surface org graph missing-evidence / conflict notices without duplicating existing messages
  if (rawOrgGraph && rawOrgGraph.normalizedQuery.detectedConcepts.length > 0) {
    for (const mi of rawOrgGraph.missingInformation) {
      if (!missingCompanyInformation.includes(mi)) missingCompanyInformation.push(mi);
    }
  }

  const orgSourceRefs: KnowledgeSourceReference[] =
    hasOrgGraphEvidence && rawOrgGraph
      ? rawOrgGraph.evidence.map((ev) => ({
          sourceDomain: 'company' as const,
          companyId: resolvedCompanyId,
          sourceId: ev.provenance.sourceDocumentId || ev.entityId,
          documentId: ev.provenance.sourceDocumentId || ev.entityId,
          parentEntityId: ev.entityId,
          chunkId: ev.id,
          title: ev.displayLabel,
          verificationStatus: ev.verificationStatus,
          retrievalScore: ev.relevanceScore,
        }))
      : [];

  // Surface dossier integrity/isolation unavailability transparently (never silently ignore corrupted/mismatched dossier)
  if (
    activeDossierContext &&
    !activeDossierContext.available &&
    (activeDossierContext.status === 'integrity_failed' || activeDossierContext.status === 'company_mismatch')
  ) {
    missingCompanyInformation.push(
      `Approved Company Dossier unavailable (${activeDossierContext.status}): ${activeDossierContext.unavailableReason || 'Failed integrity/scope verification'}. Falling back to existing Company Knowledge retrieval.`,
    );
  }

  const dossierSourceRefs: KnowledgeSourceReference[] =
    dossierIncluded && activeDossierContext
      ? activeDossierContext.includedRecordIds.map((rid) => ({
          sourceDomain: 'company' as const,
          companyId: resolvedCompanyId,
          sourceId: activeDossierContext.dossierVersionId || rid,
          documentId: activeDossierContext.sourceDocumentIds[0] || rid,
          parentEntityId: rid,
          chunkId: `dossier:${activeDossierContext.dossierVersionId || 'active'}:${rid}`,
          title: `Approved Dossier v${activeDossierContext.versionNumber} (${activeDossierContext.selectedSectionKeys.join(', ')})`,
          verificationStatus: 'verified',
          retrievalScore: 1,
        }))
      : [];

  const sourceReferences: KnowledgeSourceReference[] = [
    ...dossierSourceRefs,
    ...orgSourceRefs,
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
    activeDossierContext,
    portfolioContext,
    organizationalGraphBlock,
    organizationalEvidenceCount: hasOrgGraphEvidence && rawOrgGraph ? rawOrgGraph.evidence.length : 0,
    missingCompanyInformation,
    conflicts: companyRes.conflicts,
    sourceReferences,
    contextMetadata: {
      resolvedCompanyId,
      taskIntent: params.taskIntent,
      companyDataAvailable: counts.total > 0 || dossierIncluded,
      activeDossierIncluded: dossierIncluded,
      activeDossierVersionNumber: dossierIncluded ? activeDossierContext?.versionNumber : undefined,
      activeDossierVersionId: dossierIncluded ? activeDossierContext?.dossierVersionId : undefined,
      activeDossierCharsInjected: dossierChars,
      activeDossierTruncated: dossierIncluded ? activeDossierContext?.truncatedByBudget : false,
      activeDossierUnavailableReason: !dossierIncluded ? activeDossierContext?.unavailableReason : undefined,
      portfolioContextIncluded: Boolean(portfolioContext),
      portfolioCharsInjected: portfolioChars,
      organizationalGraphIncluded: Boolean(organizationalGraphBlock),
      organizationalGraphCharsInjected: orgGraphChars,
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
  const hasDossier = Boolean(ctx.activeDossierContext?.available && ctx.activeDossierContext.formattedBlock);
  const hasPortfolio = Boolean(ctx.portfolioContext && ctx.portfolioContext.formattedText);
  const hasOrgGraph = Boolean(ctx.organizationalGraphBlock);

  if (
    !hasDossier &&
    !hasPortfolio &&
    !hasOrgGraph &&
    verifiedFacts.length === 0 &&
    historicalFacts.length === 0 &&
    unverifiedItems.length === 0 &&
    ctx.conflicts.length === 0
  ) {
    return '';
  }

  const lines: string[] = [];

  if (hasDossier && ctx.activeDossierContext) {
    lines.push(ctx.activeDossierContext.formattedBlock);
  }

  if (hasPortfolio && ctx.portfolioContext) {
    lines.push(hasDossier ? `\n${ctx.portfolioContext.formattedText}` : ctx.portfolioContext.formattedText);
  }

  if (hasOrgGraph && ctx.organizationalGraphBlock) {
    lines.push(`\n${ctx.organizationalGraphBlock}`);
  }

  if (verifiedFacts.length > 0 || historicalFacts.length > 0 || unverifiedItems.length > 0 || ctx.conflicts.length > 0) {
    lines.push('\n=== DETAILED COMPANY KNOWLEDGE EXCERPTS (BM25 DEPTH — STRICTLY ISOLATED BY COMPANY) ===');
    lines.push('GOVERNANCE RULES:');
    lines.push('- Verified Company Facts & Historical Business Data may be cited as confirmed company context.');
    lines.push('- Proposed / Needs-Review Company Items MUST NOT be presented as confirmed company facts.');
    lines.push('- MULTI-ENTITY SEPARATION (Phase D1.1): Records tagged [EXTERNAL BUSINESS CONTEXT] belong to related/partner/external legal entities and MUST NEVER be presented as the primary company\'s internal organization, employees, positions, SOPs, or policies.');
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

export type KnowledgeSourceDomainTag =
  | 'professional_kb'
  | 'approved_dossier'
  | 'company_portfolio'
  | 'company_org_graph'
  | 'company_chunks';

export interface FlowCKnowledgeAttribution {
  sourceDomainsUsed: KnowledgeSourceDomainTag[];
  professionalCount: number;
  companyChunkCount: number;
  portfolioContextIncluded: boolean;
  /** Truthful prompt guidance for Flow C matching the exact retrieved domains */
  promptGuidance: string;
  /** Truthful bilingual UI summary for the Knowledge Retrieval task step */
  uiDetailEn: string;
  uiDetailId: string;
}

/**
 * Phase A4: Builds truthful, domain-separated Knowledge Attribution for Workflow Agent Flow C
 * (and UI task status), distinguishing Professional Knowledge Library, Company Portfolio Context,
 * and Company Knowledge BM25 document/entity chunks.
 */
export function buildFlowCKnowledgeAttribution(params: {
  professionalCount: number;
  assembledContext?: AssembledKnowledgeContext;
  useActiveProject?: boolean;
  ragCached?: boolean;
  ragElapsedMs?: number;
}): FlowCKnowledgeAttribution {
  const profCount = Math.max(0, params.professionalCount || 0);
  const companyChunkCount = params.assembledContext?.companyKnowledge?.length || 0;
  const dossierCtx = params.assembledContext?.activeDossierContext;
  const dossierIncluded = Boolean(dossierCtx?.available && dossierCtx.versionNumber);
  const portfolioIncluded = Boolean(params.assembledContext?.contextMetadata?.portfolioContextIncluded);
  const orgGraphIncluded = Boolean(params.assembledContext?.contextMetadata?.organizationalGraphIncluded);
  const orgGraphCount = params.assembledContext?.organizationalEvidenceCount || 0;

  const sourceDomainsUsed: KnowledgeSourceDomainTag[] = [];
  if (profCount > 0) sourceDomainsUsed.push('professional_kb');
  if (dossierIncluded) sourceDomainsUsed.push('approved_dossier');
  if (portfolioIncluded) sourceDomainsUsed.push('company_portfolio');
  if (orgGraphIncluded) sourceDomainsUsed.push('company_org_graph');
  if (companyChunkCount > 0) sourceDomainsUsed.push('company_chunks');

  // Prompt guidance — strictly truthful per domain
  const guidanceParts: string[] = [];
  if (profCount > 0) {
    guidanceParts.push(
      params.useActiveProject
        ? `Professional Knowledge Library: ${profCount} section(s) retrieved below — adapt them to the project context and cite ONLY those retrieved sections.`
        : `Professional Knowledge Library: ${profCount} section(s) retrieved below — apply them strictly to the user's question/industry context and cite ONLY those retrieved sections.`,
    );
  } else {
    guidanceParts.push(
      'Professional Knowledge Library: 0 sections retrieved — DO NOT claim you used the Professional Knowledge Library.',
    );
  }

  if (dossierIncluded && dossierCtx) {
    guidanceParts.push(
      `Approved Company Dossier v${dossierCtx.versionNumber} (${dossierCtx.dossierVersionId}, ${dossierCtx.selectedSectionKeys.length} section(s): ${dossierCtx.selectedSectionKeys.join(', ')}) is provided below as Priority #1 read-only company context — preserve trust tags ([VERIFIED], [NEEDS_REVIEW], [CONFLICTING], [HISTORICAL], [INFERENCE], [UNKNOWN]), external scope labels, and citations; NEVER modify the dossier.`,
    );
  }
  if (portfolioIncluded && companyChunkCount > 0) {
    guidanceParts.push(
      `Company Knowledge: Company Portfolio Context AND ${companyChunkCount} retrieved company chunk(s) are provided below — ground company-specific answers strictly in these Company Knowledge sources (preserving verification tags) and keep them separate from Professional Knowledge.`,
    );
  } else if (portfolioIncluded) {
    guidanceParts.push(
      'Company Knowledge: Company Portfolio Context (authoritative company orientation) is provided below without additional BM25 document chunks — ground company-specific answers in the Portfolio Context and DO NOT claim additional company document chunks were retrieved.',
    );
  } else if (companyChunkCount > 0) {
    guidanceParts.push(
      `Company Knowledge: ${companyChunkCount} retrieved company chunk(s) are provided below (no Company Portfolio Context header) — ground company-specific answers strictly in these retrieved chunks and preserve their verification status.`,
    );
  } else {
    guidanceParts.push(
      'Company Knowledge: none retrieved for this query — DO NOT fabricate company-specific facts or claim Company Knowledge was retrieved.',
    );
  }

  // UI detail strings — strictly truthful
  const enParts: string[] = [];
  const idParts: string[] = [];
  if (profCount > 0) {
    const timing =
      params.ragElapsedMs !== undefined
        ? ` · ${params.ragCached ? 'Cached' : 'BM25/Keyword'} (${params.ragElapsedMs}ms)`
        : '';
    enParts.push(`Professional KB: ${profCount} section${profCount === 1 ? '' : 's'}${timing}`);
    idParts.push(`Knowledge Library: ${profCount} bagian${timing}`);
  }
  if (dossierIncluded && dossierCtx) {
    const secCount = dossierCtx.selectedSectionKeys.length;
    const truncTag = dossierCtx.truncatedByBudget ? ' · budget-trimmed' : '';
    enParts.push(`Approved Dossier v${dossierCtx.versionNumber} (${secCount} sec${truncTag})`);
    idParts.push(`Dossier Disetujui v${dossierCtx.versionNumber} (${secCount} bagian${truncTag})`);
  }
  if (portfolioIncluded && companyChunkCount > 0) {
    enParts.push(`Company Knowledge: Portfolio Context + ${companyChunkCount} chunk${companyChunkCount === 1 ? '' : 's'}`);
    idParts.push(`Company Knowledge: Portfolio Context + ${companyChunkCount} chunk`);
  } else if (portfolioIncluded) {
    enParts.push('Company Knowledge: Portfolio Context');
    idParts.push('Company Knowledge: Portfolio Context');
  } else if (companyChunkCount > 0) {
    enParts.push(`Company Knowledge: ${companyChunkCount} chunk${companyChunkCount === 1 ? '' : 's'}`);
    idParts.push(`Company Knowledge: ${companyChunkCount} chunk`);
  }

  if (orgGraphIncluded) {
    enParts.push(`Org Graph: ${orgGraphCount} relation${orgGraphCount === 1 ? '' : 's'}`);
    idParts.push(`Graf Organisasi: ${orgGraphCount} relasi`);
  }
  const uiDetailEn = enParts.length ? enParts.join(' · ') : 'No matching Professional or Company Knowledge';
  const uiDetailId = idParts.length ? idParts.join(' · ') : 'Tidak ada Knowledge Library atau Company Knowledge yang cocok';

  return {
    sourceDomainsUsed,
    professionalCount: profCount,
    companyChunkCount,
    portfolioContextIncluded: portfolioIncluded,
    promptGuidance: guidanceParts.join(' '),
    uiDetailEn,
    uiDetailId,
  };
}
