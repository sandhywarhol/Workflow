/**
 * Company Knowledge Document Upload & Learning Pipeline
 *
 * Strictly generic, reusable, local-first pipeline:
 *   Upload -> File Validation -> Text Extraction -> Document Understanding (Gemini)
 *   -> Information Classification -> Structured Extraction -> Deterministic Schema & Governance Validation
 *   -> Deduplication & Conflict Detection -> Atomic Persistence -> Chunk Indexing
 *
 * Governance Invariants:
 * - Gemini NEVER writes directly to authoritative Company Knowledge state.
 * - All AI-extracted records default to `needs_review` (or `proposed` for ideas/proposals).
 * - Only explicit user UI confirmation promotes records to `verified`.
 * - Historical facts are explicitly flagged `isHistorical: true` (never merged as current facts).
 * - Unconfirmed attributions, missing info, and conflicts are explicitly preserved.
 * - Original uploaded document text & sections are preserved (never discarded) for reprocessing.
 * - Reprocessing updates existing records idempotently (zero duplicate records).
 */
import type { AiSettings } from '../../types';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import {
  extractDocumentContent,
  type DocumentExtractionResult,
} from './fileExtractor';
import { detectCompanyConflicts } from './retrieval';
import {
  buildCompanyKnowledgeChunks,
  normalizeCompanyKnowledgeState,
  promoteEntityVerificationStatus,
  saveCompanyKnowledgeState,
} from './storage';
import type {
  AnyCompanyKnowledgeEntity,
  Brand,
  BusinessMetric,
  BusinessObjective,
  BusinessStrategy,
  CompanyDocument,
  CompanyDocumentFinding,
  CompanyEntityType,
  CompanyInformationClass,
  CompanyKnowledgeSource,
  CompanyKnowledgeState,
  CompanyProfileRecord,
  CompanyVerificationStatus,
  Competitor,
  CustomerSegment,
  DocumentProcessingStage,
  KnowledgeConflict,
  PerformanceRecord,
  PerformanceRecordNature,
  Product,
  Service,
} from './types';

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ck-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;

export interface DocumentProgressUpdate {
  stage: DocumentProcessingStage;
  percent: number;
  detail: string;
}

/** Raw structured JSON payload returned by Gemini Document Understanding */
export interface GeminiExtractedCompanyPayload {
  documentSummary?: string;
  companyProfile?: {
    name?: string;
    legalName?: string;
    industry?: string;
    businessModel?: string;
    headquarters?: string;
    website?: string;
    mission?: string;
    vision?: string;
    coreValues?: string[];
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  };
  brands?: Array<{
    name: string;
    description?: string;
    positioning?: string;
    tagline?: string;
    targetMarket?: string;
    channels?: string[];
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  products?: Array<{
    name: string;
    brandName?: string;
    category?: string;
    priceRange?: string;
    description?: string;
    keyBenefits?: string[];
    differentiators?: string[];
    isProposedIdea?: boolean;
    isHistorical?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  services?: Array<{
    name: string;
    brandName?: string;
    category?: string;
    deliveryModel?: string;
    pricingModel?: string;
    description?: string;
    isProposedIdea?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  customerSegments?: Array<{
    name: string;
    brandName?: string;
    demographics?: string;
    behaviors?: string;
    painPoints?: string[];
    buyingTriggers?: string[];
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  competitors?: Array<{
    name: string;
    brandName?: string;
    marketPosition?: string;
    strengths?: string[];
    weaknesses?: string[];
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessObjectives?: Array<{
    title: string;
    brandName?: string;
    timeframe?: string;
    priority?: 'Low' | 'Medium' | 'High';
    targetSummary?: string;
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessStrategies?: Array<{
    title: string;
    brandName?: string;
    description?: string;
    strategicPillars?: string[];
    channelFocus?: string[];
    constraints?: string[];
    isProposedIdea?: boolean;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  businessMetrics?: Array<{
    name: string;
    brandName?: string;
    unit?: string;
    direction?: 'higher' | 'lower';
    formula?: string;
    dataSourceSystem?: string;
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  performanceRecords?: Array<{
    metric: string;
    brandName?: string;
    value: number;
    unit: string;
    periodStart: string;
    periodEnd: string;
    isEstimate?: boolean;
    isUnconfirmedAttribution?: boolean;
    description?: string;
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  findings?: Array<{
    title: string;
    summary: string;
    informationClass: CompanyInformationClass;
    brandName?: string;
    periodLabel?: string;
    isHistorical?: boolean;
    relatedEntities?: string[];
    sourceLocation?: string;
    sourceExcerpt?: string;
  }>;
  warnings?: string[];
}

export interface DocumentReconciliationSummary {
  matchedCount: number;
  createdCount: number;
  preservedOmittedCount: number;
  flaggedUnsupportedCount: number;
  preservedMultiSourceCount: number;
  contentChanged: boolean;
}

export interface DocumentLearningResult {
  ok: boolean;
  document?: CompanyDocument;
  state: CompanyKnowledgeState;
  extractedCount: number;
  createdCount: number;
  updatedCount: number;
  reconciliation?: DocumentReconciliationSummary;
  conflicts: KnowledgeConflict[];
  warnings: string[];
  errors: string[];
}

/* ==================== SAFE JSON PARSING & GEMINI UNDERSTANDING ==================== */

function sanitizeAndParseJson<T>(raw: string): T | null {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  let candidate = cleaned.slice(start, end + 1);
  // Strip trailing commas before } or ] and non-printable control chars (except \n \r \t)
  candidate = candidate
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

function buildDocumentUnderstandingPrompt(docName: string, docText: string): { system: string; user: string } {
  const system = `You are Workflow's Company Knowledge Extraction Engine.
Your ONLY job is to read an uploaded company document and extract structured, factual JSON records with exact provenance.

STRICT INTEGRITY RULES (MANDATORY):
1. NEVER invent, estimate, or extrapolate missing numbers, dates, brands, or facts.
2. Preserve exact financial values, currencies, percentages, quantities, and dates verbatim as written in the document.
3. Keep every distinct brand, sub-brand, acronym, or business unit strictly separate (NEVER merge distinct brands or acronyms into one).
4. Explicitly separate HISTORICAL facts from CURRENT facts by setting "isHistorical": true on past/historical items (and preserving exact period dates in periodStart/periodEnd).
5. Preserve UNCERTAINTY: if a performance cause, attribution, or metric is described as uncertain, unconfirmed, or hypothesis in the document, set "isUnconfirmedAttribution": true or record it in "findings" with clear note — NEVER present unconfirmed attributions as proven facts.
6. Separate POTENTIAL IDEAS / PROPOSALS from APPROVED DECISIONS:
   - Potential product ideas, explorations, or unapproved proposals MUST have "isProposedIdea": true (or informationClass: "proposed_idea"). NEVER classify them as owner_approved_decision.
   - Explicitly approved owner/management decisions use informationClass: "owner_approved_decision".
7. Extract EXPLICITLY MISSING INFORMATION / data gaps mentioned in the document into "findings" with informationClass: "missing_information".
8. Extract any internal contradictions into "findings" with informationClass: "conflicting_information".
9. Extract operational facts/constraints into "findings" with informationClass: "operational_info".
10. EVERY extracted item MUST include "sourceLocation" (the section heading, page, or sheet name from the document) and a short verbatim "sourceExcerpt" (exact quote <= 220 chars).

Return ONLY a single valid JSON object matching this exact structure (omit empty arrays if none found):
{
  "documentSummary": "string (2-3 sentence factual overview)",
  "companyProfile": {
    "name": "string", "legalName": "string?", "industry": "string?", "businessModel": "string?",
    "headquarters": "string?", "website": "string?", "mission": "string?", "vision": "string?",
    "coreValues": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string"
  },
  "brands": [{ "name": "string", "description": "string", "positioning": "string?", "tagline": "string?", "targetMarket": "string?", "channels": ["string"], "isHistorical": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "products": [{ "name": "string", "brandName": "string?", "category": "string?", "priceRange": "string?", "description": "string", "keyBenefits": ["string"], "differentiators": ["string"], "isProposedIdea": false, "isHistorical": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "services": [{ "name": "string", "brandName": "string?", "category": "string?", "deliveryModel": "string?", "pricingModel": "string?", "description": "string", "isProposedIdea": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "customerSegments": [{ "name": "string", "brandName": "string?", "demographics": "string?", "behaviors": "string?", "painPoints": ["string"], "buyingTriggers": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "competitors": [{ "name": "string", "brandName": "string?", "marketPosition": "string?", "strengths": ["string"], "weaknesses": ["string"], "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessObjectives": [{ "title": "string", "brandName": "string?", "timeframe": "string?", "priority": "High|Medium|Low", "targetSummary": "string?", "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessStrategies": [{ "title": "string", "brandName": "string?", "description": "string", "strategicPillars": ["string"], "channelFocus": ["string"], "constraints": ["string"], "isProposedIdea": false, "sourceLocation": "string", "sourceExcerpt": "string" }],
  "businessMetrics": [{ "name": "string", "brandName": "string?", "unit": "string", "direction": "higher|lower", "formula": "string?", "dataSourceSystem": "string?", "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "performanceRecords": [{ "metric": "string", "brandName": "string?", "value": 12345, "unit": "string", "periodStart": "YYYY-MM-DD", "periodEnd": "YYYY-MM-DD", "isEstimate": false, "isUnconfirmedAttribution": false, "description": "string", "sourceLocation": "string", "sourceExcerpt": "string" }],
  "findings": [{ "title": "string", "summary": "string", "informationClass": "company_fact|operational_info|owner_approved_decision|proposed_idea|missing_information|conflicting_information|historical_performance", "brandName": "string?", "periodLabel": "string?", "isHistorical": false, "relatedEntities": ["string"], "sourceLocation": "string", "sourceExcerpt": "string" }],
  "warnings": ["string"]
}`;

  // Cap raw text safely at 48,000 chars while preserving full sections
  const clippedText = docText.length > 48000 ? `${docText.slice(0, 48000)}\n\n[Document truncated at 48,000 chars]` : docText;
  const user = `Document Name: ${docName}\n\nDocument Content:\n${clippedText}\n\nExtract all structured Company Knowledge entities strictly following the integrity rules above. Return ONLY valid JSON.`;
  return { system, user };
}

export async function extractCompanyKnowledgeWithGemini(
  docName: string,
  docText: string,
  aiSettings: AiSettings,
): Promise<{ ok: boolean; data?: GeminiExtractedCompanyPayload; error?: string; warnings: string[] }> {
  const warnings: string[] = [];
  if (!aiSettings?.geminiApiKey?.trim()) {
    return { ok: false, error: 'Gemini API key is not configured. Configure Gemini in Settings before uploading documents.', warnings };
  }

  const prompt = buildDocumentUnderstandingPrompt(docName, docText);
  const res = await GeminiReasoningService.reason({
    requestId: newId(),
    aiSettings,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    temperature: 0.1,
    numPredict: 8192,
    format: 'json',
    stream: false,
  });

  if (!res.ok || !res.text) {
    return { ok: false, error: res.detail || res.code || 'Gemini document understanding failed.', warnings };
  }

  let parsed = sanitizeAndParseJson<GeminiExtractedCompanyPayload>(res.text);
  if (!parsed) {
    // Exactly 1 bounded JSON repair retry
    warnings.push('Initial Gemini JSON required one bounded repair pass.');
    const repairRes = await GeminiReasoningService.reason({
      requestId: newId(),
      aiSettings,
      messages: [
        { role: 'system', content: 'Fix the following malformed JSON so it is strictly valid JSON matching the exact same data. Return ONLY the repaired JSON object.' },
        { role: 'user', content: res.text.slice(0, 24000) },
      ],
      temperature: 0,
      numPredict: 8192,
      format: 'json',
      stream: false,
    });
    if (repairRes.ok && repairRes.text) {
      parsed = sanitizeAndParseJson<GeminiExtractedCompanyPayload>(repairRes.text);
    }
  }

  if (!parsed) {
    return { ok: false, error: 'Gemini returned invalid JSON that could not be parsed after repair.', warnings };
  }
  if (Array.isArray(parsed.warnings)) {
    warnings.push(...parsed.warnings.filter((w) => typeof w === 'string' && w.trim()));
  }
  return { ok: true, data: parsed, warnings };
}

/* ==================== DETERMINISTIC WORKFLOW CORE VALIDATION & MERGE ==================== */

const VALID_INFO_CLASSES = new Set<CompanyInformationClass>([
  'company_fact',
  'brand_info',
  'product_service',
  'customer_segment',
  'business_objective',
  'business_strategy',
  'business_metric',
  'historical_performance',
  'operational_info',
  'owner_approved_decision',
  'proposed_idea',
  'missing_information',
  'conflicting_information',
]);

function normKey(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactKey(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Extracts compact alias keys for brand names including parenthetical forms like "BM (BarakayaMockup)". */
function brandAliasKeys(name: string | undefined): string[] {
  const raw = String(name || '').trim();
  if (!raw) return [];
  const keys = new Set<string>();
  const full = compactKey(raw);
  if (full) keys.add(full);
  const parenMatch = raw.match(/^([^(]+)\(([^)]+)\)/);
  if (parenMatch) {
    const outer = compactKey(parenMatch[1]);
    const inner = compactKey(parenMatch[2]);
    if (outer.length >= 2) keys.add(outer);
    if (inner.length >= 2) keys.add(inner);
  }
  return Array.from(keys);
}

function brandsSemanticallyMatch(a: string | undefined, b: string | undefined): boolean {
  const ka = brandAliasKeys(a);
  const kb = new Set(brandAliasKeys(b));
  return ka.some((k) => kb.has(k));
}

function compatibleBrand(existingBrandId: string | undefined, incomingBrandId: string | undefined): boolean {
  if (!existingBrandId || !incomingBrandId) return true;
  return existingBrandId === incomingBrandId;
}

function singularCompactKey(s: string | undefined): string {
  return normKey(s)
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t))
    .join('');
}

function semanticTokens(s: string | undefined): Set<string> {
  return new Set(
    normKey(s)
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !/^(the|and|for|with|from|dan|untuk|yang|dari|atau|pada|ini|itu)$/.test(t))
      .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t)),
  );
}

function tokenJaccard(a: string | undefined, b: string | undefined): number {
  const ta = semanticTokens(a);
  const tb = semanticTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

function cleanStr(s: unknown, maxLen = 2000): string {
  return typeof s === 'string' ? s.trim().slice(0, maxLen) : '';
}

function cleanStrArr(arr: unknown): string[] | undefined {
  if (!Array.isArray(arr)) return undefined;
  const out = arr.map((x) => cleanStr(x, 300)).filter(Boolean);
  return out.length ? Array.from(new Set(out)) : undefined;
}

/**
 * Deterministic Workflow Core merger:
 * - Validates every extracted item against Company Knowledge schema.
 * - Enforces verification governance (proposed_idea -> 'proposed'; all others -> 'needs_review'; NEVER auto-'verified').
 * - Deduplicates idempotently by canonical fingerprint so reprocessing NEVER creates duplicates!
 * - Preserves existing user-verified status if an existing record was already verified by user.
 * - Attaches complete provenance (documentId, documentName, sourceLocation, sourceExcerpt, extractedAt, history).
 */
export function applyExtractedKnowledgeToState(
  prevState: CompanyKnowledgeState,
  opts: {
    companyId: string;
    document: CompanyDocument;
    source: CompanyKnowledgeSource;
    payload: GeminiExtractedCompanyPayload;
    now?: string;
    isReprocess?: boolean;
    previousContentHash?: string;
  },
): {
  nextState: CompanyKnowledgeState;
  extractedCount: number;
  createdCount: number;
  updatedCount: number;
  reconciliation: DocumentReconciliationSummary;
  conflicts: KnowledgeConflict[];
  warnings: string[];
} {
  const now = opts.now || new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  const { companyId, document: doc, source, payload } = opts;
  const contentChanged = Boolean(
    opts.previousContentHash && doc.contentHash && opts.previousContentHash !== doc.contentHash,
  );
  const warnings: string[] = [];
  let createdCount = 0;
  let updatedCount = 0;
  const matchedEntityIds = new Set<string>();

  // Snapshot existing active entity IDs originating from `doc.id` BEFORE non-destructive reconciliation
  const priorDocEntityIds = new Set<string>();
  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    for (const item of next[key] as AnyCompanyKnowledgeEntity[]) {
      if (
        item.companyId === companyId &&
        item.status !== 'archived' &&
        (item.documentId === doc.id || (item.additionalSourceIds || []).includes(doc.id))
      ) {
        priorDocEntityIds.add(item.id);
      }
    }
  }

  // Upsert CompanyDocument & CompanyKnowledgeSource
  const existingDocIdx = next.documents.findIndex((d) => d.id === doc.id);
  if (existingDocIdx >= 0) next.documents[existingDocIdx] = { ...doc };
  else next.documents.push({ ...doc });

  const existingSrcIdx = next.sources.findIndex((s) => s.id === source.id);
  if (existingSrcIdx >= 0) next.sources[existingSrcIdx] = { ...source };
  else next.sources.push({ ...source });

  // Helper: deterministic, non-destructive idempotent upsert preserving entity IDs,
  // user-verified status, historical flags, and multi-document provenance.
  function upsertEntity<T extends AnyCompanyKnowledgeEntity>(
    list: T[],
    matcher: (item: T) => boolean,
    buildNew: () => T,
    mergeInto: (existing: T) => T,
  ): T {
    const idx = list.findIndex((item) => item.companyId === companyId && item.status !== 'archived' && matcher(item));
    if (idx >= 0) {
      const existing = list[idx];
      matchedEntityIds.add(existing.id);
      const merged = mergeInto(existing);
      // Preserve explicit user verification if already verified! Never downgrade verified silently, never auto-promote to verified.
      const finalStatus: CompanyVerificationStatus =
        existing.status === 'verified' ? 'verified' : merged.status === 'verified' ? 'needs_review' : merged.status;
      const additional = new Set<string>(existing.additionalSourceIds || []);
      if (existing.documentId && existing.documentId !== doc.id) {
        additional.add(doc.id);
      }
      // Clear stale source-changed review tag now that the record matched the latest extraction
      const cleanedTags = (existing.tags || []).filter((t) => t !== 'needs_review_source_changed');
      const nextHist = [
        ...(existing.history || []),
        {
          ts: now,
          action: (opts.isReprocess ? 'reprocessed' : 'updated') as 'reprocessed' | 'updated',
          actor: 'Workflow Core (Document Learning)',
          note: `Synced from ${doc.fileName}${merged.sourceLocation ? ` (${merged.sourceLocation})` : ''}`,
        },
      ];
      list[idx] = {
        ...merged,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now,
        version: (existing.version || 1) + 1,
        status: finalStatus,
        verifiedBy: existing.verifiedBy,
        verifiedAt: existing.verifiedAt,
        isHistorical: existing.isHistorical || merged.isHistorical || false,
        tags: cleanedTags.length ? cleanedTags : undefined,
        additionalSourceIds: additional.size ? Array.from(additional) : undefined,
        history: nextHist,
      };
      updatedCount += 1;
      return list[idx];
    }
    const created = buildNew();
    // Governance enforcement: AI extraction NEVER auto-verifies!
    const enforcedStatus: CompanyVerificationStatus = created.status === 'proposed' ? 'proposed' : 'needs_review';
    const finalized: T = {
      ...created,
      status: enforcedStatus,
      verifiedBy: undefined,
      verifiedAt: undefined,
      history: [
        {
          ts: now,
          action: 'created',
          actor: 'Workflow Core (Document Learning)',
          note: `Extracted from ${doc.fileName}${created.sourceLocation ? ` (${created.sourceLocation})` : ''}`,
        },
      ],
    };
    list.push(finalized);
    createdCount += 1;
    return finalized;
  }

  const baseProv = (
    infoClass: CompanyInformationClass,
    loc?: string,
    excerpt?: string,
    isHistorical?: boolean,
  ) => ({
    companyId,
    sourceId: source.id,
    sourceType: 'company_document' as const,
    documentId: doc.id,
    documentName: doc.fileName,
    sourceLocation: cleanStr(loc, 160) || 'Document',
    sourceExcerpt: cleanStr(excerpt, 280) || undefined,
    extractedAt: now,
    informationClass: infoClass,
    isHistorical: Boolean(isHistorical),
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  // 1. Company Profile
  if (payload.companyProfile && cleanStr(payload.companyProfile.name)) {
    const cp = payload.companyProfile;
    const name = cleanStr(cp.name, 160);
    upsertEntity<CompanyProfileRecord>(
      next.companyProfiles,
      (x) => normKey(x.name) === normKey(name),
      () => ({
        id: newId(),
        entityType: 'company',
        name,
        legalName: cleanStr(cp.legalName, 160) || undefined,
        industry: cleanStr(cp.industry, 120) || undefined,
        businessModel: cleanStr(cp.businessModel, 160) || undefined,
        headquarters: cleanStr(cp.headquarters, 160) || undefined,
        website: cleanStr(cp.website, 200) || undefined,
        mission: cleanStr(cp.mission, 500) || undefined,
        vision: cleanStr(cp.vision, 500) || undefined,
        coreValues: cleanStrArr(cp.coreValues),
        description: cleanStr(cp.description, 1200) || undefined,
        status: 'needs_review',
        ...baseProv('company_fact', cp.sourceLocation, cp.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        legalName: cleanStr(cp.legalName, 160) || ex.legalName,
        industry: cleanStr(cp.industry, 120) || ex.industry,
        businessModel: cleanStr(cp.businessModel, 160) || ex.businessModel,
        headquarters: cleanStr(cp.headquarters, 160) || ex.headquarters,
        website: cleanStr(cp.website, 200) || ex.website,
        mission: cleanStr(cp.mission, 500) || ex.mission,
        vision: cleanStr(cp.vision, 500) || ex.vision,
        coreValues: cleanStrArr(cp.coreValues) || ex.coreValues,
        description: cleanStr(cp.description, 1200) || ex.description,
        sourceLocation: cleanStr(cp.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(cp.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 2. Brands (strictly distinct per brand name — never merge distinct brands/acronyms)
  const brandIdByAliasKey = new Map<string, string>();
  for (const existingB of next.brands) {
    if (existingB.companyId === companyId && existingB.status !== 'archived') {
      for (const ak of brandAliasKeys(existingB.name)) brandIdByAliasKey.set(ak, existingB.id);
    }
  }
  for (const b of payload.brands || []) {
    const name = cleanStr(b?.name, 140);
    if (!name) continue;
    const saved = upsertEntity<Brand>(
      next.brands,
      (x) => brandsSemanticallyMatch(x.name, name),
      () => ({
        id: newId(),
        entityType: 'brand',
        name,
        description: cleanStr(b.description, 1000) || undefined,
        positioning: cleanStr(b.positioning, 400) || undefined,
        tagline: cleanStr(b.tagline, 200) || undefined,
        targetMarket: cleanStr(b.targetMarket, 300) || undefined,
        channels: cleanStrArr(b.channels),
        status: 'needs_review',
        ...baseProv('brand_info', b.sourceLocation, b.sourceExcerpt, b.isHistorical),
      }),
      (ex) => ({
        ...ex,
        description: cleanStr(b.description, 1000) || ex.description,
        positioning: cleanStr(b.positioning, 400) || ex.positioning,
        tagline: cleanStr(b.tagline, 200) || ex.tagline,
        targetMarket: cleanStr(b.targetMarket, 300) || ex.targetMarket,
        channels: cleanStrArr(b.channels) || ex.channels,
        isHistorical: Boolean(ex.isHistorical || b.isHistorical),
        sourceLocation: cleanStr(b.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(b.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
    for (const ak of brandAliasKeys(name)) brandIdByAliasKey.set(ak, saved.id);
    for (const ak of brandAliasKeys(saved.name)) brandIdByAliasKey.set(ak, saved.id);
  }

  const resolveBrandId = (brandName?: string): string | undefined => {
    for (const ak of brandAliasKeys(brandName)) {
      const hit = brandIdByAliasKey.get(ak);
      if (hit) return hit;
    }
    return undefined;
  };

  // 3. Products
  for (const p of payload.products || []) {
    const name = cleanStr(p?.name, 160);
    if (!name) continue;
    const isIdea = Boolean(p.isProposedIdea);
    const bId = resolveBrandId(p.brandName);
    upsertEntity<Product>(
      next.products,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (singularCompactKey(x.name) === singularCompactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'product',
        brandId: bId,
        name,
        category: cleanStr(p.category, 120) || undefined,
        priceRange: cleanStr(p.priceRange, 120) || undefined,
        description: cleanStr(p.description, 1000) || undefined,
        keyBenefits: cleanStrArr(p.keyBenefits),
        differentiators: cleanStrArr(p.differentiators),
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'product_service', p.sourceLocation, p.sourceExcerpt, p.isHistorical),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        category: cleanStr(p.category, 120) || ex.category,
        priceRange: cleanStr(p.priceRange, 120) || ex.priceRange,
        description: cleanStr(p.description, 1000) || ex.description,
        keyBenefits: cleanStrArr(p.keyBenefits) || ex.keyBenefits,
        differentiators: cleanStrArr(p.differentiators) || ex.differentiators,
        status: isIdea ? 'proposed' : ex.status,
        informationClass: isIdea ? 'proposed_idea' : 'product_service',
        isHistorical: Boolean(ex.isHistorical || p.isHistorical),
        sourceLocation: cleanStr(p.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(p.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 4. Services
  for (const s of payload.services || []) {
    const name = cleanStr(s?.name, 160);
    if (!name) continue;
    const isIdea = Boolean(s.isProposedIdea);
    const bId = resolveBrandId(s.brandName);
    upsertEntity<Service>(
      next.services,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (singularCompactKey(x.name) === singularCompactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'service',
        brandId: bId,
        name,
        category: cleanStr(s.category, 120) || undefined,
        deliveryModel: cleanStr(s.deliveryModel, 160) || undefined,
        pricingModel: cleanStr(s.pricingModel, 160) || undefined,
        description: cleanStr(s.description, 1000) || undefined,
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'product_service', s.sourceLocation, s.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        category: cleanStr(s.category, 120) || ex.category,
        deliveryModel: cleanStr(s.deliveryModel, 160) || ex.deliveryModel,
        pricingModel: cleanStr(s.pricingModel, 160) || ex.pricingModel,
        description: cleanStr(s.description, 1000) || ex.description,
        sourceLocation: cleanStr(s.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(s.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 5. Customer Segments
  for (const seg of payload.customerSegments || []) {
    const name = cleanStr(seg?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(seg.brandName);
    upsertEntity<CustomerSegment>(
      next.customerSegments,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.name) === compactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'customer_segment',
        brandId: bId,
        name,
        demographics: cleanStr(seg.demographics, 400) || undefined,
        behaviors: cleanStr(seg.behaviors, 400) || undefined,
        painPoints: cleanStrArr(seg.painPoints),
        buyingTriggers: cleanStrArr(seg.buyingTriggers),
        description: cleanStr(seg.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('customer_segment', seg.sourceLocation, seg.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        demographics: cleanStr(seg.demographics, 400) || ex.demographics,
        behaviors: cleanStr(seg.behaviors, 400) || ex.behaviors,
        painPoints: cleanStrArr(seg.painPoints) || ex.painPoints,
        buyingTriggers: cleanStrArr(seg.buyingTriggers) || ex.buyingTriggers,
        description: cleanStr(seg.description, 800) || ex.description,
        sourceLocation: cleanStr(seg.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(seg.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 6. Competitors
  for (const comp of payload.competitors || []) {
    const name = cleanStr(comp?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(comp.brandName);
    upsertEntity<Competitor>(
      next.competitors,
      (x) => normKey(x.name) === normKey(name),
      () => ({
        id: newId(),
        entityType: 'competitor',
        brandId: bId,
        name,
        marketPosition: cleanStr(comp.marketPosition, 300) || undefined,
        strengths: cleanStrArr(comp.strengths),
        weaknesses: cleanStrArr(comp.weaknesses),
        description: cleanStr(comp.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('company_fact', comp.sourceLocation, comp.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        marketPosition: cleanStr(comp.marketPosition, 300) || ex.marketPosition,
        strengths: cleanStrArr(comp.strengths) || ex.strengths,
        weaknesses: cleanStrArr(comp.weaknesses) || ex.weaknesses,
        description: cleanStr(comp.description, 800) || ex.description,
        extractedAt: now,
      }),
    );
  }

  // 7. Business Objectives
  for (const obj of payload.businessObjectives || []) {
    const title = cleanStr(obj?.title, 200);
    if (!title) continue;
    const bId = resolveBrandId(obj.brandName);
    upsertEntity<BusinessObjective>(
      next.businessObjectives,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.title) === compactKey(title) ||
          (x.documentId === doc.id && tokenJaccard(x.title, title) >= 0.65)),
      () => ({
        id: newId(),
        entityType: 'business_objective',
        brandId: bId,
        title,
        timeframe: cleanStr(obj.timeframe, 120) || undefined,
        priority: obj.priority === 'High' || obj.priority === 'Medium' || obj.priority === 'Low' ? obj.priority : undefined,
        targetSummary: cleanStr(obj.targetSummary, 300) || undefined,
        description: cleanStr(obj.description, 800) || undefined,
        status: 'needs_review',
        ...baseProv('business_objective', obj.sourceLocation, obj.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        timeframe: cleanStr(obj.timeframe, 120) || ex.timeframe,
        targetSummary: cleanStr(obj.targetSummary, 300) || ex.targetSummary,
        description: cleanStr(obj.description, 800) || ex.description,
        sourceLocation: cleanStr(obj.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(obj.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 8. Business Strategies
  for (const st of payload.businessStrategies || []) {
    const title = cleanStr(st?.title, 200);
    if (!title) continue;
    const isIdea = Boolean(st.isProposedIdea);
    const bId = resolveBrandId(st.brandName);
    upsertEntity<BusinessStrategy>(
      next.businessStrategies,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.title) === compactKey(title) ||
          (x.documentId === doc.id && tokenJaccard(x.title, title) >= 0.65)),
      () => ({
        id: newId(),
        entityType: 'business_strategy',
        brandId: bId,
        title,
        description: cleanStr(st.description, 1000) || undefined,
        strategicPillars: cleanStrArr(st.strategicPillars),
        channelFocus: cleanStrArr(st.channelFocus),
        constraints: cleanStrArr(st.constraints),
        status: isIdea ? 'proposed' : 'needs_review',
        ...baseProv(isIdea ? 'proposed_idea' : 'business_strategy', st.sourceLocation, st.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        description: cleanStr(st.description, 1000) || ex.description,
        strategicPillars: cleanStrArr(st.strategicPillars) || ex.strategicPillars,
        channelFocus: cleanStrArr(st.channelFocus) || ex.channelFocus,
        constraints: cleanStrArr(st.constraints) || ex.constraints,
        sourceLocation: cleanStr(st.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(st.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 9. Business Metrics
  for (const bm of payload.businessMetrics || []) {
    const name = cleanStr(bm?.name, 160);
    if (!name) continue;
    const bId = resolveBrandId(bm.brandName);
    upsertEntity<BusinessMetric>(
      next.businessMetrics,
      (x) =>
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.name) === compactKey(name) ||
          (x.documentId === doc.id && tokenJaccard(x.name, name) >= 0.7)),
      () => ({
        id: newId(),
        entityType: 'business_metric',
        brandId: bId,
        name,
        unit: cleanStr(bm.unit, 60) || 'unit',
        direction: bm.direction === 'lower' ? 'lower' : 'higher',
        formula: cleanStr(bm.formula, 200) || undefined,
        dataSourceSystem: cleanStr(bm.dataSourceSystem, 120) || undefined,
        description: cleanStr(bm.description, 600) || undefined,
        status: 'needs_review',
        ...baseProv('business_metric', bm.sourceLocation, bm.sourceExcerpt),
      }),
      (ex) => ({
        ...ex,
        unit: cleanStr(bm.unit, 60) || ex.unit,
        formula: cleanStr(bm.formula, 200) || ex.formula,
        description: cleanStr(bm.description, 600) || ex.description,
        extractedAt: now,
      }),
    );
  }

  // 10. Historical Performance Records (preserve exact numbers & dates; NEVER auto-verify!)
  for (const pr of payload.performanceRecords || []) {
    const metric = cleanStr(pr?.metric, 180);
    const val = typeof pr?.value === 'number' ? pr.value : Number(pr?.value);
    if (!metric || !Number.isFinite(val)) {
      if (metric) warnings.push(`Skipped performance record "${metric}" due to non-numeric value.`);
      continue;
    }
    const unit = cleanStr(pr.unit, 60) || 'unit';
    const periodStart = cleanStr(pr.periodStart, 32) || 'UNKNOWN';
    const periodEnd = cleanStr(pr.periodEnd, 32) || periodStart;
    const rawDesc = cleanStr(pr.description, 600);
    const isUnconfirmedAttr = Boolean(pr.isUnconfirmedAttribution) || UNCONFIRMED_DESC_RE.test(rawDesc);
    // Strict Governance (DEF-01): An unconfirmed-attribution financial record MUST NEVER be assigned a brandId.
    const bId = isUnconfirmedAttr ? undefined : resolveBrandId(pr.brandName);
    const resolvedBrandName = isUnconfirmedAttr
      ? undefined
      : bId
        ? next.brands.find((b) => b.id === bId)?.name || cleanStr(pr.brandName, 120) || undefined
        : cleanStr(pr.brandName, 120) || undefined;
    const unconfNote = isUnconfirmedAttr
      ? '[UNCONFIRMED ATTRIBUTION — requires verification]'
      : '';
    const desc = [rawDesc, unconfNote].filter(Boolean).join(' ');

    // Deduplicate deterministically within the SAME document while NEVER colliding an aggregate
    // (company-wide combined total) with a brand-scoped component record!
    const incomingIsAgg = !bId && AGGREGATE_METRIC_RE.test(`${metric} ${desc}`);
    upsertEntity<PerformanceRecord>(
      next.performanceRecords,
      (x) => {
        const existingIsAgg = Boolean(x.isAggregate) || (!x.brandId && AGGREGATE_METRIC_RE.test(`${x.metric} ${x.description || ''}`));
        if (existingIsAgg !== incomingIsAgg) return false;
        if (Boolean(x.brandId) !== Boolean(bId)) return false;
        return (
          x.periodStart === periodStart &&
          x.periodEnd === periodEnd &&
          compatibleBrand(x.brandId, bId) &&
          (x.documentId === doc.id
            ? x.value === val || compactKey(x.metric) === compactKey(metric) || tokenJaccard(x.metric, metric) >= 0.6
            : compactKey(x.metric) === compactKey(metric) && x.value === val)
        );
      },
      () => ({
        id: newId(),
        entityType: 'performance_record',
        brandId: bId,
        brandName: resolvedBrandName,
        metric,
        value: val,
        unit,
        periodStart,
        periodEnd,
        source: `${doc.fileName}${pr.sourceLocation ? ` (${pr.sourceLocation})` : ''}`,
        verificationStatus: 'needs_review',
        status: 'needs_review',
        isEstimate: Boolean(pr.isEstimate),
        description: desc || undefined,
        ...baseProv('historical_performance', pr.sourceLocation, pr.sourceExcerpt, true),
      }),
      (ex) => ({
        ...ex,
        brandId: ex.brandId || bId,
        brandName: ex.brandName || resolvedBrandName,
        value: val,
        unit,
        isEstimate: Boolean(pr.isEstimate),
        description: desc || ex.description,
        verificationStatus: ex.status === 'verified' ? 'verified' : 'needs_review',
        sourceLocation: cleanStr(pr.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(pr.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // 11. Structured Document Findings (operational info, owner-approved decisions, proposed ideas, missing info, conflicts)
  for (const fn of payload.findings || []) {
    const title = cleanStr(fn?.title, 200);
    const summary = cleanStr(fn?.summary, 1200);
    if (!title || !summary) continue;
    const infoClass: CompanyInformationClass = VALID_INFO_CLASSES.has(fn.informationClass)
      ? fn.informationClass
      : 'company_fact';
    const bId = resolveBrandId(fn.brandName);
    const initialStatus: CompanyVerificationStatus = infoClass === 'proposed_idea' ? 'proposed' : 'needs_review';
    upsertEntity<CompanyDocumentFinding>(
      next.documentFindings,
      (x) =>
        x.informationClass === infoClass &&
        compatibleBrand(x.brandId, bId) &&
        (compactKey(x.title) === compactKey(title) ||
          (x.documentId === doc.id && tokenJaccard(x.title, title) >= 0.5)),
      () => ({
        id: newId(),
        entityType: 'document_finding',
        brandId: bId,
        title,
        summary,
        description: summary,
        periodLabel: cleanStr(fn.periodLabel, 80) || undefined,
        relatedEntities: cleanStrArr(fn.relatedEntities),
        status: initialStatus,
        ...baseProv(infoClass, fn.sourceLocation, fn.sourceExcerpt, fn.isHistorical || infoClass === 'historical_performance'),
      }),
      (ex) => ({
        ...ex,
        summary,
        description: summary,
        periodLabel: cleanStr(fn.periodLabel, 80) || ex.periodLabel,
        relatedEntities: cleanStrArr(fn.relatedEntities) || ex.relatedEntities,
        isHistorical: fn.isHistorical ?? ex.isHistorical,
        sourceLocation: cleanStr(fn.sourceLocation, 160) || ex.sourceLocation,
        sourceExcerpt: cleanStr(fn.sourceExcerpt, 280) || ex.sourceExcerpt,
        extractedAt: now,
      }),
    );
  }

  // Non-Destructive Post-Merge Reconciliation for Omitted / Unsupported Records:
  // NEVER blindly delete records omitted by Gemini!
  // - If document content did NOT change (`!contentChanged`): preserve omitted records intact (LLM variance protection).
  // - If document content DID change (`contentChanged`): preserve multi-source records; preserve sole-source records
  //   and flag them `needs_review` with `'needs_review_source_changed'` so user can review explicitly.
  let preservedOmittedCount = 0;
  let flaggedUnsupportedCount = 0;
  let preservedMultiSourceCount = 0;

  if (opts.isReprocess && priorDocEntityIds.size > 0) {
    for (const key of ALL_ENTITY_COLLECTION_KEYS) {
      const arr = next[key] as AnyCompanyKnowledgeEntity[];
      for (const item of arr) {
        if (!priorDocEntityIds.has(item.id) || matchedEntityIds.has(item.id)) continue;
        const hasOtherSource =
          (item.documentId && item.documentId !== doc.id) ||
          (item.additionalSourceIds || []).some((sid) => sid !== doc.id);

        if (!contentChanged) {
          preservedOmittedCount += 1;
        } else if (hasOtherSource) {
          preservedMultiSourceCount += 1;
        } else {
          flaggedUnsupportedCount += 1;
          item.status = 'needs_review';
          if (item.entityType === 'performance_record') item.verificationStatus = 'needs_review';
          item.tags = Array.from(new Set([...(item.tags || []), 'needs_review_source_changed']));
          item.updatedAt = now;
          item.history = [
            ...(item.history || []),
            {
              ts: now,
              action: 'status_changed',
              actor: 'Workflow Core (Reconciliation)',
              note: `Document "${doc.fileName}" content changed and this record was not present in the latest extraction; preserved and flagged for user review.`,
            },
          ];
        }
      }
    }
    if (flaggedUnsupportedCount > 0) {
      warnings.push(
        `${flaggedUnsupportedCount} existing record(s) from "${doc.fileName}" were not found after document content changed; preserved and flagged Needs Review.`,
      );
    }
  }

  // Deterministic Anti-Double-Counting Aggregate Classification on PerformanceRecords
  reconcilePerformanceAggregates(next, companyId);

  // Rebuild company-scoped BM25 chunks deterministically (ZERO orphan chunks!)
  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = otherCompanyChunks;
  const rebuiltChunks = buildCompanyKnowledgeChunks(next, companyId);
  next.chunks = [...otherCompanyChunks, ...rebuiltChunks];

  // Update document summary counters
  const extractedCount = createdCount + updatedCount;
  const docIdx = next.documents.findIndex((d) => d.id === doc.id);
  if (docIdx >= 0) {
    next.documents[docIdx] = {
      ...next.documents[docIdx],
      ingestionStatus: 'indexed',
      processingStage: 'completed',
      extractedItemCount: extractedCount,
      indexedAt: now,
      lastProcessedAt: now,
      updatedAt: now,
      warnings: Array.from(new Set([...(next.documents[docIdx].warnings || []), ...warnings])),
    };
  }

  const reconciliation: DocumentReconciliationSummary = {
    matchedCount: updatedCount,
    createdCount,
    preservedOmittedCount,
    flaggedUnsupportedCount,
    preservedMultiSourceCount,
    contentChanged,
  };
  const conflicts = detectCompanyConflicts(next, companyId);
  return { nextState: next, extractedCount, createdCount, updatedCount, reconciliation, conflicts, warnings };
}

/* ==================== END-TO-END ORCHESTRATED UPLOAD & REPROCESS ==================== */

export async function ingestCompanyDocument(params: {
  state: CompanyKnowledgeState;
  companyId: string;
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array;
  aiSettings: AiSettings;
  onProgress?: (p: DocumentProgressUpdate) => void;
  persist?: boolean;
}): Promise<DocumentLearningResult> {
  const { state, companyId, fileName, mimeType, bytes, aiSettings, onProgress } = params;
  const persist = params.persist !== false;
  const now = new Date().toISOString();
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!companyId?.trim()) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings,
      errors: ['No active company selected. Please select or create a company first.'],
    };
  }

  onProgress?.({ stage: 'validating', percent: 10, detail: `Validating ${fileName}...` });
  onProgress?.({ stage: 'extracting', percent: 25, detail: `Extracting text & structure from ${fileName}...` });

  const ext: DocumentExtractionResult = await extractDocumentContent({ fileName, mimeType, bytes });
  warnings.push(...ext.warnings);
  if (!ext.ok) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings,
      errors: [ext.error || 'Document extraction failed.'],
    };
  }

  // Reuse existing document record if identical contentHash or same fileName exists for this company (idempotent upload!)
  const existingDoc = state.documents.find(
    (d) =>
      d.companyId === companyId &&
      d.status !== 'archived' &&
      (d.contentHash === ext.contentHash || d.fileName.toLowerCase() === fileName.toLowerCase()),
  );
  const docId = existingDoc ? existingDoc.id : newId();
  const srcId = existingDoc?.sourceId || `ck-src-${docId}`;
  const isReprocess = Boolean(existingDoc);

  const docRecord: CompanyDocument = {
    id: docId,
    companyId,
    entityType: 'company_document',
    title: fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || fileName,
    fileName,
    format: ext.format,
    mimeType,
    sizeBytes: bytes.byteLength,
    contentHash: ext.contentHash,
    rawText: ext.rawText,
    extractedSections: ext.sections,
    sourceId: srcId,
    sourceType: 'company_document',
    status: existingDoc?.status === 'verified' ? 'verified' : 'needs_review',
    ingestionStatus: 'processing',
    processingStage: 'understanding',
    warnings,
    errors: [],
    createdAt: existingDoc?.createdAt || now,
    updatedAt: now,
    version: existingDoc ? (existingDoc.version || 1) + 1 : 1,
    reprocessCount: existingDoc ? (existingDoc.reprocessCount || 0) + 1 : 0,
    history: [
      ...(existingDoc?.history || []),
      { ts: now, action: isReprocess ? 'reprocessed' : 'created', actor: 'User Upload', note: `${fileName} (${ext.format.toUpperCase()})` },
    ],
  };

  const sourceRecord: CompanyKnowledgeSource = {
    id: srcId,
    companyId,
    entityType: 'knowledge_source',
    name: fileName,
    sourceKind: 'company_document',
    documentId: docId,
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: existingDoc?.createdAt || now,
    updatedAt: now,
    version: docRecord.version,
  };

  onProgress?.({ stage: 'understanding', percent: 45, detail: 'Analyzing document with Gemini...' });
  const gemRes = await extractCompanyKnowledgeWithGemini(fileName, ext.rawText, aiSettings);
  warnings.push(...gemRes.warnings);
  if (!gemRes.ok || !gemRes.data) {
    errors.push(gemRes.error || 'Semantic extraction failed.');
    // Preserve uploaded document even if Gemini failed so user can retry reprocessing later!
    const failedDoc: CompanyDocument = {
      ...docRecord,
      ingestionStatus: 'failed',
      processingStage: 'failed',
      warnings,
      errors,
    };
    const nextFail = normalizeCompanyKnowledgeState(state);
    const idx = nextFail.documents.findIndex((d) => d.id === failedDoc.id);
    if (idx >= 0) nextFail.documents[idx] = failedDoc;
    else nextFail.documents.push(failedDoc);
    if (persist) await saveCompanyKnowledgeState(nextFail);
    onProgress?.({ stage: 'failed', percent: 100, detail: errors[0] });
    return {
      ok: false,
      document: failedDoc,
      state: nextFail,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings,
      errors,
    };
  }

  onProgress?.({ stage: 'validating_schema', percent: 75, detail: 'Validating schema, provenance & duplicates...' });
  const merged = applyExtractedKnowledgeToState(state, {
    companyId,
    document: docRecord,
    source: sourceRecord,
    payload: gemRes.data,
    now,
    isReprocess,
    previousContentHash: existingDoc?.contentHash,
  });
  warnings.push(...merged.warnings);

  onProgress?.({ stage: 'persisting', percent: 88, detail: 'Persisting to local Company Knowledge IndexedDB...' });
  if (persist) {
    const saveRes = await saveCompanyKnowledgeState(merged.nextState);
    if (!saveRes.ok) {
      errors.push(saveRes.error || 'Failed to persist Company Knowledge state.');
      onProgress?.({ stage: 'failed', percent: 100, detail: errors[0] });
      return {
        ok: false,
        document: docRecord,
        state,
        extractedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        conflicts: merged.conflicts,
        warnings,
        errors,
      };
    }
  }

  onProgress?.({ stage: 'indexing', percent: 96, detail: 'Indexing searchable Company Knowledge chunks...' });
  const finalDoc = merged.nextState.documents.find((d) => d.id === docId);
  onProgress?.({
    stage: 'completed',
    percent: 100,
    detail: `Completed: ${merged.extractedCount} items (${merged.createdCount} new, ${merged.updatedCount} updated).`,
  });

  return {
    ok: true,
    document: finalDoc,
    state: merged.nextState,
    extractedCount: merged.extractedCount,
    createdCount: merged.createdCount,
    updatedCount: merged.updatedCount,
    reconciliation: merged.reconciliation,
    conflicts: merged.conflicts,
    warnings: Array.from(new Set(warnings)),
    errors,
  };
}

/** Reprocesses an already-uploaded document using its preserved `rawText` (zero duplicate records). */
export async function reprocessCompanyDocument(params: {
  state: CompanyKnowledgeState;
  companyId: string;
  documentId: string;
  aiSettings: AiSettings;
  onProgress?: (p: DocumentProgressUpdate) => void;
  persist?: boolean;
}): Promise<DocumentLearningResult> {
  const { state, companyId, documentId, aiSettings, onProgress, persist = true } = params;
  const doc = state.documents.find((d) => d.id === documentId && d.companyId === companyId);
  if (!doc || !doc.rawText?.trim()) {
    return {
      ok: false,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings: [],
      errors: ['Original document text is not available for reprocessing.'],
    };
  }
  const now = new Date().toISOString();
  const updatedDoc: CompanyDocument = {
    ...doc,
    ingestionStatus: 'processing',
    processingStage: 'understanding',
    reprocessCount: (doc.reprocessCount || 0) + 1,
    updatedAt: now,
    history: [
      ...(doc.history || []),
      { ts: now, action: 'reprocessed', actor: 'User Action', note: `Reprocess #${(doc.reprocessCount || 0) + 1}` },
    ],
  };
  const source: CompanyKnowledgeSource =
    state.sources.find((s) => s.id === doc.sourceId) || {
      id: doc.sourceId || `ck-src-${doc.id}`,
      companyId,
      entityType: 'knowledge_source',
      name: doc.fileName,
      sourceKind: 'company_document',
      documentId: doc.id,
      sourceType: 'company_document',
      status: 'needs_review',
      createdAt: doc.createdAt,
      updatedAt: now,
      version: doc.version,
    };

  onProgress?.({ stage: 'understanding', percent: 45, detail: `Re-analyzing ${doc.fileName} with Gemini...` });
  const gemRes = await extractCompanyKnowledgeWithGemini(doc.fileName, doc.rawText, aiSettings);
  if (!gemRes.ok || !gemRes.data) {
    return {
      ok: false,
      document: doc,
      state,
      extractedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      conflicts: [],
      warnings: gemRes.warnings,
      errors: [gemRes.error || 'Reprocessing failed.'],
    };
  }

  onProgress?.({ stage: 'validating_schema', percent: 75, detail: 'Deduplicating & merging records...' });
  const merged = applyExtractedKnowledgeToState(state, {
    companyId,
    document: updatedDoc,
    source,
    payload: gemRes.data,
    now,
    isReprocess: true,
    previousContentHash: doc.contentHash,
  });

  onProgress?.({ stage: 'persisting', percent: 90, detail: 'Saving updated Company Knowledge...' });
  if (persist) await saveCompanyKnowledgeState(merged.nextState);
  onProgress?.({ stage: 'completed', percent: 100, detail: `Reprocessed: ${merged.updatedCount} updated, ${merged.createdCount} new.` });

  return {
    ok: true,
    document: merged.nextState.documents.find((d) => d.id === doc.id),
    state: merged.nextState,
    extractedCount: merged.extractedCount,
    createdCount: merged.createdCount,
    updatedCount: merged.updatedCount,
    reconciliation: merged.reconciliation,
    conflicts: merged.conflicts,
    warnings: Array.from(new Set([...gemRes.warnings, ...merged.warnings])),
    errors: [],
  };
}

/* ==================== SAFE DOCUMENT & RECORD MANAGEMENT ==================== */

const ALL_ENTITY_COLLECTION_KEYS = [
  'companyProfiles',
  'departments',
  'members',
  'brands',
  'brandGuidelines',
  'products',
  'services',
  'customerSegments',
  'competitors',
  'businessObjectives',
  'businessStrategies',
  'businessMetrics',
  'performanceRecords',
  'documentFindings',
] as const;

/** Lists all extracted Company Knowledge records traceable back to a specific documentId. */
export function getRecordsByDocumentId(
  state: CompanyKnowledgeState,
  companyId: string,
  documentId: string,
): AnyCompanyKnowledgeEntity[] {
  const out: AnyCompanyKnowledgeEntity[] = [];
  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = state[key] as AnyCompanyKnowledgeEntity[];
    for (const item of arr) {
      if (
        item.companyId === companyId &&
        (item.documentId === documentId || (item.additionalSourceIds || []).includes(documentId))
      ) {
        out.push(item);
      }
    }
  }
  return out;
}

/**
 * Safely archives a document:
 * - Marks the document `status: 'archived'`.
 * - Archives ONLY records whose sole source is `documentId`.
 * - Preserves records that also have other supporting sources (`additionalSourceIds`) by detaching `documentId`.
 */
export function archiveCompanyDocumentSafe(
  prevState: CompanyKnowledgeState,
  companyId: string,
  documentId: string,
  actorName = 'User',
): { nextState: CompanyKnowledgeState; archivedRecords: number; preservedMultiSourceRecords: number } {
  const now = new Date().toISOString();
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  let archivedRecords = 0;
  let preservedMultiSourceRecords = 0;

  for (const doc of next.documents) {
    if (doc.companyId === companyId && doc.id === documentId) {
      doc.status = 'archived';
      doc.updatedAt = now;
      doc.history = [...(doc.history || []), { ts: now, action: 'archived', actor: actorName, note: 'Document archived by user' }];
    }
  }

  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = next[key] as AnyCompanyKnowledgeEntity[];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (item.companyId !== companyId) continue;
      const isPrimary = item.documentId === documentId;
      const hasInAdditional = (item.additionalSourceIds || []).includes(documentId);
      if (!isPrimary && !hasInAdditional) continue;

      const otherSources = [
        ...(isPrimary ? [] : item.documentId ? [item.documentId] : []),
        ...(item.additionalSourceIds || []).filter((id) => id !== documentId),
      ];
      if (otherSources.length > 0) {
        // Safe preservation: record is still backed by another document
        item.documentId = otherSources[0];
        item.additionalSourceIds = otherSources.slice(1);
        item.updatedAt = now;
        item.history = [
          ...(item.history || []),
          { ts: now, action: 'updated', actor: actorName, note: `Detached archived document ${documentId}; preserved via other source(s)` },
        ];
        preservedMultiSourceRecords += 1;
      } else {
        item.status = 'archived';
        if (item.entityType === 'performance_record') item.verificationStatus = 'archived';
        item.updatedAt = now;
        item.history = [
          ...(item.history || []),
          { ts: now, action: 'archived', actor: actorName, note: `Archived with sole source document ${documentId}` },
        ];
        archivedRecords += 1;
      }
    }
  }

  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, companyId)];
  return { nextState: next, archivedRecords, preservedMultiSourceRecords };
}

/** Explicit user verification status update across any Company Knowledge record (never called by AI). */
export function updateCompanyRecordStatus(
  prevState: CompanyKnowledgeState,
  companyId: string,
  entityType: CompanyEntityType,
  entityId: string,
  nextStatus: CompanyVerificationStatus,
  userName: string,
): CompanyKnowledgeState {
  const next: CompanyKnowledgeState = JSON.parse(JSON.stringify(normalizeCompanyKnowledgeState(prevState)));
  const now = new Date().toISOString();

  for (const key of ALL_ENTITY_COLLECTION_KEYS) {
    const arr = next[key] as AnyCompanyKnowledgeEntity[];
    const idx = arr.findIndex((x) => x.companyId === companyId && x.entityType === entityType && x.id === entityId);
    if (idx >= 0) {
      const updated = promoteEntityVerificationStatus(arr[idx], nextStatus, { role: 'user', userName });
      updated.history = [
        ...(arr[idx].history || []),
        {
          ts: now,
          action: nextStatus === 'verified' ? 'verified' : 'status_changed',
          actor: userName,
          note: `Status set to ${nextStatus}`,
        },
      ];
      arr[idx] = updated;
      break;
    }
  }

  const otherCompanyChunks = next.chunks.filter((c) => c.companyId !== companyId);
  next.chunks = [...otherCompanyChunks, ...buildCompanyKnowledgeChunks(next, companyId)];
  return next;
}

/* ==================== DETERMINISTIC ANTI-DOUBLE-COUNTING FINANCIAL AGGREGATION ==================== */

const AGGREGATE_METRIC_RE =
  /\b(combined|total|gabungan|keseluruhan|all\s+shops?|all\s+brands?|company[- ]?wide|konsolidasi|consolidated|overall)\b/i;

const UNCONFIRMED_DESC_RE =
  /\b(unconfirmed|not\s+(?:explicitly\s+)?confirmed|belum\s+terkonfirmasi|belum\s+dipastikan|attribution\s+uncertain)\b/i;

/**
 * Classifies every active PerformanceRecord for `companyId` into:
 * - `source_actual` (individual brand/shop component record)
 * - `source_reported_aggregate` (combined/consolidated total reported in document; linked to its `componentRecordIds` when sum matches!)
 * - `estimated` (forecast/estimate)
 * - `unconfirmed` (unconfirmed attribution or value)
 *
 * Guarantees aggregate totals are explicitly tagged `isAggregate = true` so neither UI rollups
 * nor Workflow Agent financial analysis can ever double-count an aggregate with its components.
 */
export function reconcilePerformanceAggregates(state: CompanyKnowledgeState, companyId: string): void {
  // 1. Enforce unconfirmed-attribution governance & deduplicate duplicate unconfirmed records (DEF-01)
  const seenUnconfirmed = new Set<string>();
  for (const r of state.performanceRecords) {
    if (r.companyId !== companyId || r.status === 'archived') continue;
    const textSignal = `${r.metric} ${r.description || ''}`;
    if (UNCONFIRMED_DESC_RE.test(textSignal)) {
      r.brandId = undefined;
      r.brandName = undefined;
      const uKey = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}|${r.value}`;
      if (seenUnconfirmed.has(uKey)) {
        r.status = 'archived';
        continue;
      }
      seenUnconfirmed.add(uKey);
    }
  }

  const active = state.performanceRecords.filter((r) => r.companyId === companyId && r.status !== 'archived');
  const byPeriodUnit = new Map<string, PerformanceRecord[]>();
  for (const r of active) {
    const k = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}`;
    const arr = byPeriodUnit.get(k) || [];
    arr.push(r);
    byPeriodUnit.set(k, arr);
  }

  for (const [, group] of byPeriodUnit.entries()) {
    const brandComponents = group.filter(
      (r) => Boolean(r.brandId) && !AGGREGATE_METRIC_RE.test(r.metric),
    );
    const componentSum = brandComponents.reduce((s, r) => s + r.value, 0);

    for (const r of group) {
      const textSignal = `${r.metric} ${r.description || ''}`;
      const isUnconfirmed = UNCONFIRMED_DESC_RE.test(textSignal);
      const isLexicalAggregate = !r.brandId && AGGREGATE_METRIC_RE.test(textSignal);
      const matchesComponentSum =
        !r.brandId &&
        brandComponents.length >= 2 &&
        Math.abs(r.value - componentSum) <= Math.max(1, Math.abs(componentSum) * 0.0001);

      const isAgg = Boolean(isLexicalAggregate || matchesComponentSum);
      r.isAggregate = isAgg;
      if (isAgg && matchesComponentSum) {
        r.componentRecordIds = brandComponents.map((c) => c.id);
      } else if (!isAgg) {
        r.componentRecordIds = undefined;
      }

      let nature: PerformanceRecordNature;
      if (r.isEstimate) nature = 'estimated';
      else if (isUnconfirmed) nature = 'unconfirmed';
      else if (isAgg) nature = 'source_reported_aggregate';
      else nature = 'source_actual';
      r.recordNature = nature;
    }
  }
}

export interface SafeFinancialPeriodSummary {
  periodStart: string;
  periodEnd: string;
  unit: string;
  /** Authoritative period total computed WITHOUT double-counting aggregates + components */
  safeTotal: number;
  /** Sum of individual component records (0 if only an aggregate exists for this period) */
  componentSum: number;
  /** Source-reported aggregate value if present in document */
  reportedAggregate?: number;
  /** True if reportedAggregate matches componentSum within rounding tolerance */
  aggregateMatchesComponents?: boolean;
  componentCount: number;
  excludedAggregateCount: number;
  includesUnconfirmed: boolean;
  includesEstimate: boolean;
}

/**
 * Deterministic financial rollup across PerformanceRecords that NEVER double-counts
 * aggregate totals (`isAggregate === true`) together with their individual components.
 */
export function summarizeCompanyPerformanceNoDoubleCount(
  records: readonly PerformanceRecord[],
  opts?: { metricFilter?: RegExp; excludeUnconfirmed?: boolean; excludeEstimates?: boolean },
): {
  grandTotal: number;
  excludedAggregateCount: number;
  periods: SafeFinancialPeriodSummary[];
} {
  const filtered = records.filter((r) => {
    if (r.status === 'archived') return false;
    if (opts?.metricFilter && !opts.metricFilter.test(r.metric)) return false;
    if (opts?.excludeUnconfirmed && r.recordNature === 'unconfirmed') return false;
    if (opts?.excludeEstimates && (r.isEstimate || r.recordNature === 'estimated')) return false;
    return true;
  });

  const byPeriodUnit = new Map<string, PerformanceRecord[]>();
  for (const r of filtered) {
    const k = `${r.periodStart}|${r.periodEnd}|${compactKey(r.unit)}`;
    const arr = byPeriodUnit.get(k) || [];
    arr.push(r);
    byPeriodUnit.set(k, arr);
  }

  const periods: SafeFinancialPeriodSummary[] = [];
  let grandTotal = 0;
  let totalExcludedAggs = 0;

  for (const [, group] of byPeriodUnit.entries()) {
    const components = group.filter((r) => !r.isAggregate);
    const aggregates = group.filter((r) => r.isAggregate);
    const componentSum = components.reduce((s, r) => s + r.value, 0);
    const reportedAggregate = aggregates[0]?.value;

    let safeTotal: number;
    let excludedAggregateCount = 0;
    if (components.length > 0) {
      // Use individual component sum as ground truth; exclude aggregate records from summation!
      safeTotal = componentSum;
      excludedAggregateCount = aggregates.length;
    } else if (aggregates.length > 0) {
      // No individual components exist for this period -> use single reported aggregate
      safeTotal = aggregates[0].value;
      excludedAggregateCount = Math.max(0, aggregates.length - 1);
    } else {
      safeTotal = 0;
    }

    const aggregateMatchesComponents =
      components.length > 0 && reportedAggregate !== undefined
        ? Math.abs(reportedAggregate - componentSum) <= Math.max(1, Math.abs(componentSum) * 0.0001)
        : undefined;

    grandTotal += safeTotal;
    totalExcludedAggs += excludedAggregateCount;
    periods.push({
      periodStart: group[0].periodStart,
      periodEnd: group[0].periodEnd,
      unit: group[0].unit,
      safeTotal,
      componentSum,
      reportedAggregate,
      aggregateMatchesComponents,
      componentCount: components.length,
      excludedAggregateCount,
      includesUnconfirmed: group.some((r) => r.recordNature === 'unconfirmed'),
      includesEstimate: group.some((r) => r.isEstimate || r.recordNature === 'estimated'),
    });
  }

  periods.sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  return { grandTotal, excludedAggregateCount: totalExcludedAggs, periods };
}
