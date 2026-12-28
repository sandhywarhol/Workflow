/**
 * Phase D3.3b — Gemini 2.5 Flash Editorial Dossier Synthesizer
 *
 * Strictly bounded, preview-only editorial synthesis built on Phase D3.3a:
 * - Uses existing `reasonWithGemini()` (`gemini-2.5-flash`, `format: 'json'`, bounded retries).
 * - Sends ONLY the bounded `DossierSectionFactPack` (NEVER reads IndexedDB directly).
 * - Skips empty sections (0 Gemini requests for empty sections).
 * - Passes EVERY Gemini section output through `validateDossierSectionOutput()` (Layer A + Layer B).
 * - Reconstructs all authoritative citation metadata & trust levels from the Fact Pack.
 * - Falls back cleanly per-section to `buildDeterministicCompanyDossier()` on any error/malformed JSON.
 * - NEVER persists or activates a dossier (`status: 'preview_not_persisted'`).
 */
import type { AiSettings } from '../../../types';
import type { AiGenerateResult, ChatMessage } from '../../service';
import { reasonWithGemini } from '../../services/geminiReasoningService';
import type { CompanyKnowledgeState } from '../types';
import { buildCompanyDossierFactPacks, type BuildFactPackOptions } from './canonicalFactPack';
import { buildDeterministicCompanyDossier } from './deterministicDossierEngine';
import { validateDossierSectionOutput } from './dossierClaimValidator';
import { buildDossierReproducibilityMetadata } from './dossierReproducibility';
import { DOSSIER_SECTION_ORDER } from './dossierScopePolicy';
import {
  DETERMINISTIC_DOSSIER_MODEL_ID,
  DETERMINISTIC_DOSSIER_PROMPT_VERSION,
  type CompanyDossierFactPackRoot,
  type DeterministicCompanyDossierDraft,
  type DossierClaimInput,
  type DossierClaimScope,
  type DossierFactPackConflict,
  type DossierFactPackRecord,
  type DossierReproducibilityMetadata,
  type DossierSectionFactPack,
  type DossierSectionKey,
  type DossierTrustLevel,
  type QuarantinedDossierClaim,
  type SectionValidationResult,
  type ValidatedDossierClaim,
} from './types';

export const GEMINI_DOSSIER_MODEL_ID = 'gemini-2.5-flash' as const;
export const GEMINI_DOSSIER_PROMPT_VERSION = 'd3.3b.1-editorial-v2' as const;

/** Phase D3.3b.1: Detects forbidden internal wrapper prefixes in citedFieldPaths WITHOUT silently stripping/normalizing them. */
export const FORBIDDEN_CITATION_PATH_PREFIX_RE = /^(?:factualFields|recordContent|attributes|fields|record|provenance|data)\./i;

export function detectForbiddenFieldPathPrefixes(paths?: readonly string[]): string[] {
  if (!Array.isArray(paths) || paths.length === 0) return [];
  return paths.filter((p) => typeof p === 'string' && FORBIDDEN_CITATION_PATH_PREFIX_RE.test(p.trim()));
}

export type SectionGenerationMode =
  | 'gemini_validated'
  | 'deterministic_fallback'
  | 'deterministic_empty';

export type DossierOverallGenerationMode =
  | 'gemini_editorial'
  | 'partial_gemini_with_fallback'
  | 'deterministic_offline';

export interface GeminiRawCitationInput {
  recordId: string;
  citedFieldPaths?: string[];
  documentId?: string;
}

export interface GeminiRawDossierBlock {
  blockId?: string;
  text: string;
  citations?: GeminiRawCitationInput[];
  claimScope?: DossierClaimScope;
  isInference?: boolean;
  supportingRecordIds?: string[];
  requiresHumanReview?: boolean;
  /** Model may attempt to emit trustLevel; Workflow Core NEVER trusts it blindly */
  trustLevel?: DossierTrustLevel;
}

export interface GeminiDossierSectionRawOutput {
  sectionKey?: string;
  blocks?: GeminiRawDossierBlock[];
}

export interface SynthesizedDossierSection {
  sectionKey: DossierSectionKey;
  sectionTitle: string;
  sectionInputHash: string;
  allowedClaimScopes: DossierClaimScope[];
  generationMode: SectionGenerationMode;
  fallbackReason?: string;
  /** Phase D3.3b.1: Adapter-detected forbidden wrapper prefixes in Gemini citedFieldPaths (passed un-mutated to Layer A validator) */
  detectedFieldPathPrefixViolations?: string[];
  latencyMs: number;
  acceptedClaims: ValidatedDossierClaim[];
  quarantinedClaims: QuarantinedDossierClaim[];
  activeConflicts: DossierFactPackConflict[];
  missingSignals: string[];
  isEmpty: boolean;
}

export interface DossierSynthesisTelemetry {
  requestCount: number;
  successCount: number;
  failureCount: number;
  fallbackCount: number;
  skippedEmptyCount: number;
  totalLatencyMs: number;
  /** Strictly null unless exposed by the underlying API response (never fabricated) */
  tokenUsage: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null;
}

export interface DossierPreviewSummaryCounts {
  totalSections: number;
  totalEvidenceRecords: number;
  verifiedCount: number;
  needsReviewCount: number;
  conflictingCount: number;
  historicalCount: number;
  inferenceCount: number;
  unknownSectionCount: number;
  quarantinedCount: number;
}

export interface CompanyDossierPreview {
  previewId: string;
  companyId: string;
  primaryCompanyName: string;
  /** Strictly preview-only in D3.3b — NEVER persisted or activated */
  status: 'preview_not_persisted';
  overallGenerationMode: DossierOverallGenerationMode;
  language: 'id' | 'en';
  factPackRoot: CompanyDossierFactPackRoot;
  sections: Record<DossierSectionKey, SynthesizedDossierSection>;
  orderedSectionKeys: DossierSectionKey[];
  counts: DossierPreviewSummaryCounts;
  telemetry: DossierSynthesisTelemetry;
  reproducibility: DossierReproducibilityMetadata;
}

export interface DossierSynthesisProgressEvent {
  sectionKey: DossierSectionKey;
  sectionTitle: string;
  index: number;
  total: number;
  stage: 'starting' | 'validating' | 'completed' | 'fallback' | 'skipped_empty';
  detail?: string;
}

export type DossierSectionGeminiCaller = (params: {
  requestId: string;
  messages: ChatMessage[];
  aiSettings: AiSettings;
  sectionKey: DossierSectionKey;
}) => Promise<AiGenerateResult>;

export interface SynthesizeCompanyDossierOptions extends BuildFactPackOptions {
  aiSettings?: AiSettings;
  language?: 'id' | 'en';
  /** Set true to intentionally build deterministic offline preview without calling Gemini */
  forceDeterministicOffline?: boolean;
  /** Injectable caller for deterministic unit tests (defaults to `reasonWithGemini`) */
  sectionCaller?: DossierSectionGeminiCaller;
  onProgress?: (event: DossierSynthesisProgressEvent) => void;
}

function stripJsonFences(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/** Parses Gemini structured JSON output safely; returns `{ ok: false }` on malformed JSON or missing `blocks[]`. */
export function parseGeminiDossierSectionJson(rawText: string): {
  ok: boolean;
  data?: GeminiDossierSectionRawOutput;
  error?: string;
} {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'Empty response from Gemini.' };
  }
  try {
    const cleaned = stripJsonFences(rawText);
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.blocks)) {
      return { ok: false, error: 'Malformed JSON schema: expected object with "blocks" array.' };
    }
    for (const blk of parsed.blocks) {
      if (!blk || typeof blk !== 'object' || typeof blk.text !== 'string' || !blk.text.trim()) {
        return { ok: false, error: 'Malformed block: every block must include non-empty "text".' };
      }
    }
    return { ok: true, data: parsed as GeminiDossierSectionRawOutput };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON from Gemini: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Builds a tightly bounded editorial synthesis prompt for a single non-empty Section Fact Pack. */
export function buildDossierSectionMessages(
  secPack: DossierSectionFactPack,
  language: 'id' | 'en' = 'id',
): ChatMessage[] {
  const langRule =
    language === 'en'
      ? 'Write clear, professional editorial English.'
      : 'Tulis dalam Bahasa Indonesia editorial yang jelas, profesional, dan lugas.';

  // Phase D3.3b.1: Do NOT expose internal wrapper key "factualFields" to Gemini; supply relative `validCitedFieldPaths` explicitly.
  const compactRecords = secPack.records.map((r) => {
    const topKeys = Object.keys(r.factualFields || {});
    const provPaths = r.fieldProvenance.map((fp) => fp.fieldPath);
    const validCitedFieldPaths = Array.from(new Set([...topKeys, ...provPaths]));
    return {
      recordId: r.recordId,
      entityType: r.entityType,
      subjectCompanyName: r.subjectCompanyName,
      claimScope: r.claimScope,
      verificationStatus: r.verificationStatus,
      isHistorical: r.temporal.isHistorical,
      effectiveDate: r.temporal.effectiveDate,
      recordContent: r.factualFields,
      validCitedFieldPaths,
      sourceLocation: r.provenance.sourceLocation,
      sourceExcerpt: r.provenance.sourceExcerpt,
    };
  });

  const system = `You are Creative Workflow's Company Dossier Editorial Synthesizer (${GEMINI_DOSSIER_PROMPT_VERSION}).
Primary Company: "${secPack.primaryCompanyName}".
Target Section: "${secPack.sectionTitle}" (${secPack.sectionKey}).
Allowed Claim Scopes for this section: ${secPack.allowedClaimScopes.join(', ')}.

MANDATORY INTEGRITY RULES:
1. ${langRule}
2. Synthesize ONLY from the supplied Fact Pack records below. NEVER invent facts, numbers, dates, recordIds, documentIds, source locations, or legal ownership/holding relationships.
3. Every block MUST cite at least one valid "recordId" from the Fact Pack in "citations": [{ "recordId": "...", "citedFieldPaths": ["..."] }].
   - Each entry in "citedFieldPaths" MUST be a relative path chosen strictly from that record's "validCitedFieldPaths" (e.g. "summary", "businessModel", "headquarters", "steps[0].description", "policyStatements[0]").
   - NEVER prepend wrapper prefixes such as "factualFields.", "recordContent.", "fields.", or "record." to any path in "citedFieldPaths". If unsure of a field path, omit "citedFieldPaths" rather than guessing.
4. Set "claimScope" strictly from [${secPack.allowedClaimScopes.join(', ')}] matching the cited record(s). NEVER put related/external company SOPs or org details into primary internal sections.
5. Preserve caveats (e.g., indicative retail price, legal review required, historical/vacant posting, open conflicts). Do NOT exaggerate capabilities or use generic marketing fluff.
6. If synthesizing across records, set "isInference": true and list "supportingRecordIds". NEVER claim ownership, holding, or legal affiliation without explicit proof.
7. Return STRICT JSON ONLY matching:
{
  "sectionKey": "${secPack.sectionKey}",
  "blocks": [
    {
      "blockId": "blk-1",
      "text": "string",
      "claimScope": "${secPack.allowedClaimScopes[0]}",
      "isInference": false,
      "supportingRecordIds": ["recordId"],
      "requiresHumanReview": false,
      "citations": [{ "recordId": "recordId", "citedFieldPaths": ["summary"] }]
    }
  ]
}`;

  const user = JSON.stringify(
    {
      companyHeader: {
        primaryCompanyName: secPack.primaryCompanyName,
        sectionKey: secPack.sectionKey,
        sectionTitle: secPack.sectionTitle,
        allowedClaimScopes: secPack.allowedClaimScopes,
      },
      records: compactRecords,
      activeConflicts: secPack.activeConflicts.map((c) => ({
        conflictId: c.conflictId,
        conflictScope: c.conflictScope,
        conflictType: c.conflictType,
        severity: c.severity,
        title: c.title,
        description: c.description,
      })),
    },
    null,
    2,
  );

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function deriveInitialTrustFromFactPack(
  rawBlock: GeminiRawDossierBlock,
  recordById: Map<string, DossierFactPackRecord>,
  conflictById: Map<string, DossierFactPackConflict>,
): DossierTrustLevel {
  if (rawBlock.isInference || rawBlock.trustLevel === 'inference') return 'inference';
  const cits = rawBlock.citations || [];
  if (cits.length === 0) return 'needs_review';

  let anyConflict = false;
  let anyHistorical = false;
  let allVerified = true;
  let foundRecord = false;

  for (const c of cits) {
    if (conflictById.has(c.recordId)) {
      anyConflict = true;
      allVerified = false;
      continue;
    }
    const rec = recordById.get(c.recordId);
    if (!rec) {
      allVerified = false;
      continue;
    }
    foundRecord = true;
    if (rec.factualFields.informationClass === 'conflicting_information') anyConflict = true;
    if (rec.temporal.isHistorical) anyHistorical = true;
    if (rec.verificationStatus !== 'verified') allVerified = false;
  }

  if (anyConflict) return 'conflicting';
  if (anyHistorical) return 'historical';
  if (foundRecord && allVerified) return 'verified';
  return 'needs_review';
}

function summarizeCounts(sections: Record<DossierSectionKey, SynthesizedDossierSection>, totalEvidenceRecords: number): DossierPreviewSummaryCounts {
  let verifiedCount = 0;
  let needsReviewCount = 0;
  let conflictingCount = 0;
  let historicalCount = 0;
  let inferenceCount = 0;
  let unknownSectionCount = 0;
  let quarantinedCount = 0;

  for (const k of DOSSIER_SECTION_ORDER) {
    const sec = sections[k];
    quarantinedCount += sec.quarantinedClaims.length;
    if (sec.isEmpty) unknownSectionCount += 1;
    for (const c of sec.acceptedClaims) {
      if (c.trustLevel === 'verified') verifiedCount += 1;
      else if (c.trustLevel === 'needs_review') needsReviewCount += 1;
      else if (c.trustLevel === 'conflicting') conflictingCount += 1;
      else if (c.trustLevel === 'historical') historicalCount += 1;
      else if (c.trustLevel === 'inference') inferenceCount += 1;
    }
  }

  return {
    totalSections: DOSSIER_SECTION_ORDER.length,
    totalEvidenceRecords,
    verifiedCount,
    needsReviewCount,
    conflictingCount,
    historicalCount,
    inferenceCount,
    unknownSectionCount,
    quarantinedCount,
  };
}

/**
 * Generates a read-only, non-persisted Company Dossier Preview using Gemini 2.5 Flash
 * bounded by D3.3a Fact Packs, Two-Layer Validation, Claim-Level Scope Policy, and Deterministic Offline Fallback.
 */
export async function synthesizeCompanyDossierPreview(
  state: CompanyKnowledgeState,
  companyId: string,
  opts: SynthesizeCompanyDossierOptions = {},
): Promise<CompanyDossierPreview> {
  const tStart = Date.now();
  const language: 'id' | 'en' = opts.language ?? 'id';

  const factPackRoot = await buildCompanyDossierFactPacks(state, companyId, opts);
  const deterministicDraft: Readonly<DeterministicCompanyDossierDraft> =
    await buildDeterministicCompanyDossier(state, companyId, opts);

  const caller: DossierSectionGeminiCaller =
    opts.sectionCaller ??
    (async ({ requestId, messages, aiSettings }) =>
      reasonWithGemini({
        requestId,
        messages,
        aiSettings,
        modelOverride: GEMINI_DOSSIER_MODEL_ID,
        format: 'json',
        numPredict: 2048,
        temperature: 0.2,
      }));

  const sections = {} as Record<DossierSectionKey, SynthesizedDossierSection>;
  const validationResults = {} as Record<DossierSectionKey, SectionValidationResult>;

  let requestCount = 0;
  let successCount = 0;
  let failureCount = 0;
  let fallbackCount = 0;
  let skippedEmptyCount = 0;

  const canCallGemini = Boolean(!opts.forceDeterministicOffline && (opts.sectionCaller || opts.aiSettings));

  for (let idx = 0; idx < DOSSIER_SECTION_ORDER.length; idx++) {
    const secKey = DOSSIER_SECTION_ORDER[idx];
    const secPack = factPackRoot.sections[secKey];
    const fallbackSec = deterministicDraft.sections[secKey];
    const prefixViolations: string[] = [];

    // 1. Empty sections: ZERO Gemini requests
    if (secPack.isEmpty) {
      skippedEmptyCount += 1;
      opts.onProgress?.({
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        index: idx + 1,
        total: DOSSIER_SECTION_ORDER.length,
        stage: 'skipped_empty',
        detail: 'No evidence records — skipped Gemini call.',
      });
      sections[secKey] = {
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        sectionInputHash: secPack.sectionInputHash,
        allowedClaimScopes: [...secPack.allowedClaimScopes],
        generationMode: 'deterministic_empty',
        latencyMs: 0,
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        activeConflicts: secPack.activeConflicts,
        missingSignals: secPack.missingSignals,
        isEmpty: true,
      };
      validationResults[secKey] = {
        sectionKey: secKey,
        validatorRuleVersion: 'd3.3a-validator-v1',
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        summary: {
          totalClaimsEvaluated: fallbackSec.claims.length,
          structuralPassed: fallbackSec.claims.length,
          structuralRejected: 0,
          supportFlaggedForReview: 0,
          quarantinedClaimsCount: 0,
        },
      };
      continue;
    }

    // 2. Offline deterministic mode if Gemini disabled/unavailable
    if (!canCallGemini) {
      fallbackCount += 1;
      sections[secKey] = {
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        sectionInputHash: secPack.sectionInputHash,
        allowedClaimScopes: [...secPack.allowedClaimScopes],
        generationMode: 'deterministic_fallback',
        fallbackReason: opts.forceDeterministicOffline
          ? 'Deterministic offline preview requested by user.'
          : 'Gemini AI settings not configured.',
        latencyMs: 0,
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        activeConflicts: secPack.activeConflicts,
        missingSignals: secPack.missingSignals,
        isEmpty: false,
      };
      validationResults[secKey] = {
        sectionKey: secKey,
        validatorRuleVersion: 'd3.3a-validator-v1',
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        summary: {
          totalClaimsEvaluated: fallbackSec.claims.length,
          structuralPassed: fallbackSec.claims.length,
          structuralRejected: 0,
          supportFlaggedForReview: fallbackSec.claims.filter((c) => c.requiresHumanReview).length,
          quarantinedClaimsCount: 0,
        },
      };
      continue;
    }

    // 3. Call Gemini 2.5 Flash on bounded Section Fact Pack
    opts.onProgress?.({
      sectionKey: secKey,
      sectionTitle: secPack.sectionTitle,
      index: idx + 1,
      total: DOSSIER_SECTION_ORDER.length,
      stage: 'starting',
    });

    const tSecStart = Date.now();
    requestCount += 1;
    let gemRes: AiGenerateResult;
    try {
      gemRes = await caller({
        requestId: `dossier-${companyId}-${secKey}-${Date.now()}`,
        messages: buildDossierSectionMessages(secPack, language),
        aiSettings: opts.aiSettings || {
          provider: 'gemini',
          geminiModel: GEMINI_DOSSIER_MODEL_ID,
          writingLang: language,
          tone: 'professional',
        },
        sectionKey: secKey,
      });
    } catch (err) {
      gemRes = {
        ok: false,
        code: 'GEMINI_NETWORK_ERROR',
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    const secLatencyMs = Date.now() - tSecStart;

    if (!gemRes.ok || !gemRes.text) {
      failureCount += 1;
      fallbackCount += 1;
      const reason = `${gemRes.code || 'GEMINI_ERROR'}: ${gemRes.detail || 'Gemini request failed.'}`;
      opts.onProgress?.({
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        index: idx + 1,
        total: DOSSIER_SECTION_ORDER.length,
        stage: 'fallback',
        detail: reason,
      });
      sections[secKey] = {
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        sectionInputHash: secPack.sectionInputHash,
        allowedClaimScopes: [...secPack.allowedClaimScopes],
        generationMode: 'deterministic_fallback',
        fallbackReason: reason,
        detectedFieldPathPrefixViolations: prefixViolations.length ? Array.from(new Set(prefixViolations)) : undefined,
        latencyMs: secLatencyMs,
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        activeConflicts: secPack.activeConflicts,
        missingSignals: secPack.missingSignals,
        isEmpty: false,
      };
      validationResults[secKey] = {
        sectionKey: secKey,
        validatorRuleVersion: 'd3.3a-validator-v1',
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        summary: {
          totalClaimsEvaluated: fallbackSec.claims.length,
          structuralPassed: fallbackSec.claims.length,
          structuralRejected: 0,
          supportFlaggedForReview: fallbackSec.claims.filter((c) => c.requiresHumanReview).length,
          quarantinedClaimsCount: 0,
        },
      };
      continue;
    }

    // 4. Parse structured JSON
    const parsed = parseGeminiDossierSectionJson(gemRes.text);
    if (!parsed.ok || !parsed.data || !parsed.data.blocks) {
      failureCount += 1;
      fallbackCount += 1;
      const reason = parsed.error || 'Malformed JSON output from Gemini.';
      opts.onProgress?.({
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        index: idx + 1,
        total: DOSSIER_SECTION_ORDER.length,
        stage: 'fallback',
        detail: reason,
      });
      sections[secKey] = {
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        sectionInputHash: secPack.sectionInputHash,
        allowedClaimScopes: [...secPack.allowedClaimScopes],
        generationMode: 'deterministic_fallback',
        fallbackReason: reason,
        detectedFieldPathPrefixViolations: prefixViolations.length ? Array.from(new Set(prefixViolations)) : undefined,
        latencyMs: secLatencyMs,
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        activeConflicts: secPack.activeConflicts,
        missingSignals: secPack.missingSignals,
        isEmpty: false,
      };
      validationResults[secKey] = {
        sectionKey: secKey,
        validatorRuleVersion: 'd3.3a-validator-v1',
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: [],
        summary: {
          totalClaimsEvaluated: fallbackSec.claims.length,
          structuralPassed: fallbackSec.claims.length,
          structuralRejected: 0,
          supportFlaggedForReview: fallbackSec.claims.filter((c) => c.requiresHumanReview).length,
          quarantinedClaimsCount: 0,
        },
      };
      continue;
    }

    // 5. Convert Gemini blocks to DossierClaimInput & run D3.3a Two-Layer Validator
    opts.onProgress?.({
      sectionKey: secKey,
      sectionTitle: secPack.sectionTitle,
      index: idx + 1,
      total: DOSSIER_SECTION_ORDER.length,
      stage: 'validating',
    });

    const recordById = new Map(secPack.records.map((r) => [r.recordId, r]));
    const conflictById = new Map(secPack.activeConflicts.map((c) => [c.conflictId, c]));

    const claimInputs: DossierClaimInput[] = parsed.data.blocks.map((blk, bIdx) => {
      const rawCits = Array.isArray(blk.citations) ? blk.citations : [];
      for (const rc of rawCits) {
        prefixViolations.push(...detectForbiddenFieldPathPrefixes(rc.citedFieldPaths));
      }
      const firstRec = rawCits.map((c) => recordById.get(c.recordId)).find(Boolean);
      const claimScope: DossierClaimScope =
        blk.claimScope || firstRec?.claimScope || secPack.allowedClaimScopes[0];
      // Workflow Core derives authoritative trust floor (NEVER trusts Gemini's trustLevel blindly)
      const trustLevel = deriveInitialTrustFromFactPack(blk, recordById, conflictById);

      return {
        claimId: blk.blockId || `${secKey}:gem-${bIdx + 1}`,
        text: blk.text,
        claimScope,
        trustLevel: blk.trustLevel === 'verified' && blk.isInference ? 'verified' : trustLevel,
        isInference: Boolean(blk.isInference || blk.trustLevel === 'inference'),
        isHistoricalClaim: trustLevel === 'historical' || secKey === 'historical_development',
        citations: rawCits.map((c) => ({
          recordId: c.recordId,
          documentId: c.documentId,
          // Passed un-mutated to Layer A validator (never silently auto-normalized!)
          citedFieldPaths: Array.isArray(c.citedFieldPaths) ? c.citedFieldPaths : undefined,
        })),
      };
    });

    const valRes = validateDossierSectionOutput(secPack, {
      sectionKey: secKey,
      claims: claimInputs,
    });
    validationResults[secKey] = valRes;

    // 6. Conflict non-suppression: guarantee open B5 conflicts remain visible in knowledge_gaps
    const finalAccepted = [...valRes.acceptedClaims];
    if (secKey === 'knowledge_gaps' && secPack.activeConflicts.length > 0) {
      const citedConflictIds = new Set(finalAccepted.flatMap((c) => c.citations.map((ct) => ct.recordId)));
      for (const fallbackConfClaim of fallbackSec.claims) {
        const cid = fallbackConfClaim.citations[0]?.recordId;
        if (cid && conflictById.has(cid) && !citedConflictIds.has(cid)) {
          finalAccepted.push(fallbackConfClaim);
        }
      }
    }

    // If ALL Gemini claims were quarantined on a non-empty section, fall back to deterministic draft
    // while STILL preserving quarantinedClaims for user inspection!
    if (finalAccepted.length === 0) {
      failureCount += 1;
      fallbackCount += 1;
      const reason = `All ${valRes.quarantinedClaims.length} generated claim(s) failed D3.3a validation; displaying deterministic fallback while preserving quarantined claims for inspection.`;
      opts.onProgress?.({
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        index: idx + 1,
        total: DOSSIER_SECTION_ORDER.length,
        stage: 'fallback',
        detail: reason,
      });
      sections[secKey] = {
        sectionKey: secKey,
        sectionTitle: secPack.sectionTitle,
        sectionInputHash: secPack.sectionInputHash,
        allowedClaimScopes: [...secPack.allowedClaimScopes],
        generationMode: 'deterministic_fallback',
        fallbackReason: reason,
        detectedFieldPathPrefixViolations: prefixViolations.length ? Array.from(new Set(prefixViolations)) : undefined,
        latencyMs: secLatencyMs,
        acceptedClaims: fallbackSec.claims,
        quarantinedClaims: valRes.quarantinedClaims,
        activeConflicts: secPack.activeConflicts,
        missingSignals: secPack.missingSignals,
        isEmpty: false,
      };
      continue;
    }

    successCount += 1;
    opts.onProgress?.({
      sectionKey: secKey,
      sectionTitle: secPack.sectionTitle,
      index: idx + 1,
      total: DOSSIER_SECTION_ORDER.length,
      stage: 'completed',
    });

    sections[secKey] = {
      sectionKey: secKey,
      sectionTitle: secPack.sectionTitle,
      sectionInputHash: secPack.sectionInputHash,
      allowedClaimScopes: [...secPack.allowedClaimScopes],
      generationMode: 'gemini_validated',
      detectedFieldPathPrefixViolations: prefixViolations.length ? Array.from(new Set(prefixViolations)) : undefined,
      latencyMs: secLatencyMs,
      acceptedClaims: finalAccepted,
      quarantinedClaims: valRes.quarantinedClaims,
      activeConflicts: secPack.activeConflicts,
      missingSignals: secPack.missingSignals,
      isEmpty: false,
    };
  }

  const overallGenerationMode: DossierOverallGenerationMode =
    successCount > 0 && fallbackCount === 0
      ? 'gemini_editorial'
      : successCount > 0 && fallbackCount > 0
        ? 'partial_gemini_with_fallback'
        : 'deterministic_offline';

  const reproducibility = buildDossierReproducibilityMetadata({
    factPackRoot,
    validationResults,
    modelId: successCount > 0 ? GEMINI_DOSSIER_MODEL_ID : DETERMINISTIC_DOSSIER_MODEL_ID,
    promptVersion: successCount > 0 ? GEMINI_DOSSIER_PROMPT_VERSION : DETERMINISTIC_DOSSIER_PROMPT_VERSION,
    generatedAt: opts.now ?? new Date().toISOString(),
  });

  return {
    previewId: `dossier-preview:${companyId}:${Date.now()}`,
    companyId,
    primaryCompanyName: factPackRoot.primaryCompanyName,
    status: 'preview_not_persisted',
    overallGenerationMode,
    language,
    factPackRoot,
    sections,
    orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
    counts: summarizeCounts(sections, factPackRoot.totalUniqueRecords),
    telemetry: {
      requestCount,
      successCount,
      failureCount,
      fallbackCount,
      skippedEmptyCount,
      totalLatencyMs: Date.now() - tStart,
      tokenUsage: null, // Never fabricate token usage when not exposed by API
    },
    reproducibility,
  };
}
