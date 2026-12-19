/**
 * Company Knowledge Architecture Foundation — Dedicated Company Retrieval Service
 *
 * Strictly separate from Professional Knowledge Library (`src/ai/knowledge/rag.ts`).
 * - Scoped strictly by `companyId` (zero cross-company leakage).
 * - Returns empty results when no company data exists (never substitutes Professional Knowledge).
 * - Deterministic local BM25 lexical scoring (no Ollama, no external vector DB).
 * - Detects conflicting company records and preserves verificationStatus / provenance.
 */
import { buildCompanyKnowledgeChunks, getCompanyScopedKnowledge } from './storage';
import type {
  CompanyEntityType,
  CompanyKnowledgeChunk,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
  KnowledgeConflict,
  UnifiedKnowledgeHit,
} from './types';

export interface CompanyRetrievalOptions {
  companyId?: string;
  query: string;
  companyKnowledge?: CompanyKnowledgeState;
  /** Filter by verification statuses (defaults to ['verified', 'needs_review', 'proposed']; archived excluded by default) */
  allowedStatuses?: CompanyVerificationStatus[];
  /** Optional filter by brandId */
  brandId?: string;
  /** Optional filter by entity types */
  entityTypes?: CompanyEntityType[];
  /** Maximum returned hits (default 6) */
  topK?: number;
}

export interface CompanyRetrievalResult {
  companyId?: string;
  hits: UnifiedKnowledgeHit[];
  conflicts: KnowledgeConflict[];
  totalScopedChunks: number;
  filteredOutCount: number;
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/** Detects conflicts among company-scoped records (e.g. differing values for same metric & period). */
export function detectCompanyConflicts(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
): KnowledgeConflict[] {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  if (!companyId) return [];
  const conflicts: KnowledgeConflict[] = [];

  // 1. Conflicting historical performance records for the same metric + period
  const byMetricPeriod = new Map<string, typeof scoped.performanceRecords>();
  const byMetricPeriodAnyBrand = new Map<string, typeof scoped.performanceRecords>();
  for (const rec of scoped.performanceRecords) {
    if (rec.status === 'archived') continue;
    const baseKey = `${rec.metric.trim().toLowerCase()}|${rec.periodStart}|${rec.periodEnd}`;
    const key = `${baseKey}|${rec.brandId || ''}`;
    const arr = byMetricPeriod.get(key) || [];
    arr.push(rec);
    byMetricPeriod.set(key, arr);
    if (!rec.isAggregate) {
      const arrAny = byMetricPeriodAnyBrand.get(baseKey) || [];
      arrAny.push(rec);
      byMetricPeriodAnyBrand.set(baseKey, arrAny);
    }
  }
  const reportedConflictTopics = new Set<string>();
  for (const [, recs] of byMetricPeriod.entries()) {
    if (recs.length < 2) continue;
    const distinctValues = new Set(recs.map((r) => `${r.value} ${r.unit}`));
    if (distinctValues.size > 1) {
      const sample = recs[0];
      const topic = `${sample.metric} (${sample.periodStart} – ${sample.periodEnd})`;
      reportedConflictTopics.add(topic);
      conflicts.push({
        id: `conflict-perf-${sample.metric.toLowerCase().replace(/\W+/g, '-')}-${sample.periodStart}`,
        domain: 'company',
        companyId,
        topic,
        description: `Conflicting company performance records for "${sample.metric}" (${sample.periodStart}–${sample.periodEnd}): ${Array.from(distinctValues).join(' vs ')} across sources (${recs.map((r) => r.source || r.sourceId || r.id).join(', ')}).`,
        sourceIds: recs.map((r) => r.sourceId || r.id),
        severity: 'critical',
      });
    }
  }
  // Cross-document conflict when an unattributed non-aggregate record conflicts with a brand record from another document
  for (const [, recs] of byMetricPeriodAnyBrand.entries()) {
    if (recs.length < 2) continue;
    const hasUnattributed = recs.some((r) => !r.brandId);
    const distinctDocs = new Set(recs.map((r) => r.documentId || r.sourceId || r.source || r.id));
    const distinctValues = new Set(recs.map((r) => `${r.value} ${r.unit}`));
    if (hasUnattributed && distinctDocs.size > 1 && distinctValues.size > 1) {
      const sample = recs[0];
      const topic = `${sample.metric} (${sample.periodStart} – ${sample.periodEnd})`;
      if (!reportedConflictTopics.has(topic)) {
        reportedConflictTopics.add(topic);
        conflicts.push({
          id: `conflict-perf-xdoc-${sample.metric.toLowerCase().replace(/\W+/g, '-')}-${sample.periodStart}`,
          domain: 'company',
          companyId,
          topic,
          description: `Conflicting cross-document performance records for "${sample.metric}" (${sample.periodStart}–${sample.periodEnd}): ${Array.from(distinctValues).join(' vs ')}.`,
          sourceIds: recs.map((r) => r.sourceId || r.id),
          severity: 'critical',
        });
      }
    }
  }

  // 2. Conflicting brand positioning / profile records with same name & different non-empty positioning
  const byBrandName = new Map<string, typeof scoped.brands>();
  for (const b of scoped.brands) {
    if (b.status === 'archived') continue;
    const key = b.name.trim().toLowerCase();
    const arr = byBrandName.get(key) || [];
    arr.push(b);
    byBrandName.set(key, arr);
  }
  for (const [, brands] of byBrandName.entries()) {
    if (brands.length < 2) continue;
    const positions = new Set(brands.map((b) => (b.positioning || '').trim()).filter(Boolean));
    if (positions.size > 1) {
      conflicts.push({
        id: `conflict-brand-${brands[0].name.toLowerCase().replace(/\W+/g, '-')}`,
        domain: 'company',
        companyId,
        topic: `Brand Positioning: ${brands[0].name}`,
        description: `Multiple conflicting brand positioning records found for "${brands[0].name}". User verification required.`,
        sourceIds: brands.map((b) => b.sourceId || b.id),
        severity: 'warning',
      });
    }
  }

  return conflicts;
}

/**
 * Deterministic, strictly company-scoped BM25 retrieval over Company Knowledge.
 * Returns empty hits when companyId is absent or no company records exist.
 */
export function retrieveCompanyKnowledge(opts: CompanyRetrievalOptions): CompanyRetrievalResult {
  const companyId = (opts.companyId || '').trim() || undefined;
  if (!companyId || !opts.companyKnowledge) {
    return { companyId, hits: [], conflicts: [], totalScopedChunks: 0, filteredOutCount: 0 };
  }

  const allChunks = buildCompanyKnowledgeChunks(opts.companyKnowledge, companyId);
  const conflicts = detectCompanyConflicts(opts.companyKnowledge, companyId);

  if (allChunks.length === 0) {
    return { companyId, hits: [], conflicts, totalScopedChunks: 0, filteredOutCount: 0 };
  }

  const allowedStatuses = new Set<CompanyVerificationStatus>(
    opts.allowedStatuses ?? ['verified', 'needs_review', 'proposed'],
  );
  const allowedEntityTypes = opts.entityTypes?.length ? new Set(opts.entityTypes) : undefined;

  let filteredOutCount = 0;
  const candidates: CompanyKnowledgeChunk[] = [];
  for (const ch of allChunks) {
    // Hard company isolation guard
    if (ch.companyId !== companyId) continue;
    if (!allowedStatuses.has(ch.status)) {
      filteredOutCount += 1;
      continue;
    }
    if (opts.brandId && ch.brandId && ch.brandId !== opts.brandId) {
      filteredOutCount += 1;
      continue;
    }
    if (allowedEntityTypes && !allowedEntityTypes.has(ch.parentEntityType)) {
      filteredOutCount += 1;
      continue;
    }
    candidates.push(ch);
  }

  if (candidates.length === 0) {
    return { companyId, hits: [], conflicts, totalScopedChunks: allChunks.length, filteredOutCount };
  }

  // Deterministic BM25 scoring
  const qTokens = Array.from(new Set(tokenize(opts.query)));
  const docsTokens = candidates.map((c) => tokenize(`${c.title} ${c.sectionHeading || ''} ${c.content}`));
  const N = candidates.length;
  const avgdl = docsTokens.reduce((s, d) => s + d.length, 0) / Math.max(1, N);
  const k1 = 1.5;
  const b = 0.75;

  const df = new Map<string, number>();
  for (const qt of qTokens) {
    let count = 0;
    for (const dt of docsTokens) {
      if (dt.includes(qt)) count += 1;
    }
    df.set(qt, count);
  }

  const perfById = new Map(
    getCompanyScopedKnowledge(opts.companyKnowledge, companyId).performanceRecords.map((r) => [r.id, r]),
  );

  const scored: UnifiedKnowledgeHit[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < candidates.length; i++) {
    const ch = candidates[i];
    const dt = docsTokens[i];
    let score = 0;

    if (qTokens.length === 0) {
      // If no lexical query terms, give small base relevance to verified company overview records
      score = ch.status === 'verified' ? 0.5 : 0.2;
    } else {
      const tfMap = new Map<string, number>();
      for (const tok of dt) tfMap.set(tok, (tfMap.get(tok) || 0) + 1);
      for (const qt of qTokens) {
        const tf = tfMap.get(qt) || 0;
        if (tf === 0) continue;
        const nqi = df.get(qt) || 0;
        const idf = Math.log(1 + (N - nqi + 0.5) / (nqi + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dt.length / Math.max(1, avgdl)))));
      }
    }

    if (score <= 0) continue;

    // Verified company facts receive gentle priority over unverified/proposed records (never altering status)
    const statusWeight = ch.status === 'verified' ? 1.15 : ch.status === 'needs_review' ? 0.85 : 0.75;
    const finalScore = Math.round(score * statusWeight * 1000) / 1000;

    const dedupKey = `${ch.companyId}|${ch.parentEntityId}|${ch.chunkIndex}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const perfRec = ch.parentEntityType === 'performance_record' ? perfById.get(ch.parentEntityId) : undefined;
    scored.push({
      sourceDomain: 'company',
      companyId: ch.companyId,
      sourceId: ch.sourceId,
      documentId: ch.documentId || ch.parentEntityId,
      parentEntityId: ch.parentEntityId,
      chunkId: ch.id,
      title: ch.title,
      relevantContent: ch.content,
      verificationStatus: ch.status,
      confidence: ch.confidence,
      retrievalScore: finalScore,
      entityType: ch.parentEntityType,
      isHistoricalFact: Boolean(perfRec && !perfRec.isEstimate && perfRec.verificationStatus === 'verified'),
      periodStart: perfRec?.periodStart,
      periodEnd: perfRec?.periodEnd,
    });
  }

  scored.sort((a, b2) => b2.retrievalScore - a.retrievalScore);
  const topK = opts.topK ?? 6;
  return {
    companyId,
    hits: scored.slice(0, topK),
    conflicts,
    totalScopedChunks: allChunks.length,
    filteredOutCount,
  };
}
