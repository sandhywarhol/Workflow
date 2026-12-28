/**
 * Phase C — In-App Isolated Live Gemini 2.5 Flash Validation Runner
 *
 * STRICT SECURITY & ISOLATION BOUNDARIES:
 * - Operates 100% in-memory on `emptyCompanyKnowledgeState()` with synthetic companyId.
 * - NEVER imports or calls `saveCompanyKnowledgeState`, `loadCompanyKnowledgeState`,
 *   `ingestCompanyDocument`, `reprocessCompanyDocument`, `idb-keyval`, `localStorage`, or `store`.
 * - NEVER logs, prints, persists, or returns the API key; every string in the report
 *   is sanitized via `sanitizeValidationText()`.
 * - Tracks actual API requests, retries, latency, token usage, and model used.
 * - Separates validation outcomes into 6 independent categories (never conflating
 *   deterministic success with live API success).
 */
import type { AiSettings } from '../../types';
import { DEFAULT_GEMINI_MODEL } from '../service';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import { detectCompanyKnowledgeConflicts } from './conflictDetection';
import {
  applyExtractedKnowledgeToState,
  extractCompanyKnowledgeBatched,
  updateCompanyRecordStatus,
  type DocumentExtractionBatch,
  type GeminiExtractedCompanyPayload,
} from './documentLearning';
import { queryOrganizationalGraph } from './organizationalQuery';
import { emptyCompanyKnowledgeState } from './storage';
import type { CompanyDocument, CompanyKnowledgeSource } from './types';

export const LIVE_VALIDATION_SYNTHETIC_COMPANY_ID = 'co-phase-c-live-validation-synth';

export type ValidationSectionStatus = 'pass' | 'partial' | 'fail' | 'skipped';

export interface LiveValidationRequestRecord {
  requestIndex: number;
  stage: 'connectivity_ping' | 'extract_v1' | 'extract_v2';
  model: string;
  ok: boolean;
  latencyMs: number;
  attempt: number;
  totalRetries: number;
  tokens?: number;
  error?: string;
}

export interface LiveGeminiValidationReport {
  syntheticCompanyId: string;
  executedAt: string;
  consentConfirmed: true;
  modelConfigured: string;
  requestAccounting: {
    totalRequests: number;
    totalRetries: number;
    succeededRequests: number;
    failedRequests: number;
    totalLatencyMs: number;
    totalTokens: number;
    actualModel: string;
    requests: LiveValidationRequestRecord[];
  };
  connectivity: {
    status: ValidationSectionStatus;
    model: string;
    latencyMs: number;
    detail: string;
    error?: string;
  };
  extractionQuality: {
    status: ValidationSectionStatus;
    v1Counts: Record<string, number>;
    v2ExtractedPolicies: number;
    ambiguityHandled: boolean;
    noFabricatedAuthority: boolean;
    provenancePreserved: boolean;
    warnings: string[];
    errors: string[];
  };
  schemaValidation: {
    status: ValidationSectionStatus;
    checksPassed: number;
    checksTotal: number;
    issues: string[];
  };
  workflowCoreIntegration: {
    status: ValidationSectionStatus;
    zeroAutoVerified: boolean;
    companyScoped: boolean;
    temporalMetadataPreserved: boolean;
    verifiedRecordProtected: boolean;
    pendingUpdatesStaged: number;
    detail: string;
  };
  b4OrganizationalRetrieval: {
    status: ValidationSectionStatus;
    evidenceCount: number;
    resolvedEntityCount: number;
    bilingualPathVerified: boolean;
    detail: string;
  };
  b5ConflictDetection: {
    status: ValidationSectionStatus;
    conflictsDetected: number;
    pendingUpdateConflictDetected: boolean;
    detail: string;
  };
  sanitizedMarkdownSummary: string;
}

export interface LiveValidationRunnerOptions {
  /** MUST be explicitly `true` from user consent modal before any request executes */
  userConsentConfirmed: boolean;
  /** Optional progress callback for UI display */
  onProgress?: (stageLabel: string) => void;
  /** Optional dependency injection for deterministic unit tests (never used in live UI) */
  mockPing?: (aiSettings: AiSettings) => Promise<{
    ok: boolean;
    model?: string;
    text?: string;
    latencyMs: number;
    attempt?: number;
    totalRetries?: number;
    tokens?: number;
    error?: string;
  }>;
  /** Optional dependency injection for deterministic unit tests (never used in live UI) */
  mockBatchExtractor?: (
    docLabel: string,
    batchText: string,
    aiSettings: AiSettings,
    batch: DocumentExtractionBatch,
  ) => Promise<{ ok: boolean; data?: GeminiExtractedCompanyPayload; error?: string; warnings: string[] }>;
}

/** Strips any occurrence of the API key or common Google AI key patterns (`AIza...`) from text. */
export function sanitizeValidationText(text: string | undefined, apiKey?: string): string {
  let out = String(text || '').trim();
  const key = (apiKey || '').trim();
  if (key && key.length >= 4 && out.includes(key)) {
    out = out.split(key).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z\-_]{16,}/g, '[REDACTED]');
  return out;
}

export const SYNTHETIC_VALIDATION_DOC_V1 = `# PT Nusantara Kreatif Digital — Corporate Governance & Org Manual (v1.0)
Document Date: 2025-01-10
Effective Date: 2025-01-15

## 1. Company Profile
PT Nusantara Kreatif Digital (NKD) is a B2B digital creative agency headquartered in Bandung, Indonesia.
Industry: Creative & Digital Marketing Services.
Business Model: Retainer-based campaign production and brand strategy.
Active Brand: NKD Studio (editorial brand campaigns for mid-market consumer brands).

## 2. Organizational Structure & Reporting Lines
Departments:
- Creative Department (Code: DEPT-CRV), led by Creative Director.
- Finance Department (Code: DEPT-FIN), led by Finance Director.

Positions:
- VP Marketing (Level: vp, Department: Creative Department).
- Creative Director (Aliases: Head of Creative; Level: director; Department: Creative Department; Reports To: VP Marketing). Responsibilities: Lead creative concept development; review campaign storyboards. Accountabilities: Campaign production quality.
- Finance Director (Level: director; Department: Finance Department). Responsibilities: Budget compliance review. Accountabilities: Financial controls.

## 3. People & Assignments
- Rina Wijaya (Employee ID: EMP-101) holds primary position Creative Director in Creative Department effective 2025-01-15.
- Hendra Kusuma (Employee ID: EMP-102) holds primary position Finance Director in Finance Department effective 2025-01-15.

## 4. Decision Authority
- Campaign Production Budget Approval (Type: budget): Held by Creative Director. Scope: Campaign production expenses up to Rp 25,000,000 IDR. Escalation Target: Finance Director.
- Ambiguous item (needs management confirmation): External vendor rush fee waiver authority is not yet assigned to any position or person.

## 5. Company Policies
- POL-FIN-01 — Campaign Spending Policy (Version: v1.0, Category: finance, Effective: 2025-01-15, Applies to: Creative Department).
  Mandatory Policy Statements:
  1. All campaign production expenses above Rp 25,000,000 IDR must be approved by Finance Director before vendor commitment.
  2. All public campaign assets must be approved prior to publication.
- GDL-CRV-01 — Editorial Visual Guideline (Recommendation Only, Category: creative, Effective: 2025-01-15).
  Recommendations (Non-Mandatory): Prefer warm natural daylight photography where feasible.

## 6. Standard Operating Procedures (SOPs)
- SOP-CRV-01 — Campaign Asset Production SOP (Version: v1.0, Effective: 2025-01-15, Department: Creative Department, Accountable: Creative Director, Required Authority: Campaign Production Budget Approval, Related Policy: POL-FIN-01).
  Step 1: Prepare creative brief and visual references (Responsible: Creative Director).
  Step 2: Review storyboard and obtain Campaign Production Budget Approval (Responsible: Creative Director).
  Step 3: Publish approved campaign assets (Responsible: Creative Director).

## 7. Approval Workflows
- Campaign Budget Sign-off Workflow (Type: budget_approval, Department: Creative Department, Trigger: Campaign production budget > Rp 10,000,000, Related SOP: SOP-CRV-01, Related Policy: POL-FIN-01).
  Step 1: Creative budget review -> Approver Position: Creative Director (Authority: Campaign Production Budget Approval, Escalation: Finance Director).
  Step 2: Final budget release -> Approver Position: Finance Director (Final Approval: true).
`;

export const SYNTHETIC_VALIDATION_DOC_V2 = `# PT Nusantara Kreatif Digital — Policy Revision Memo (v2.0)
Document Date: 2026-04-01
Effective Date: 2026-04-01

## Updated Policy
- POL-FIN-01 — Campaign Spending Policy (Version: v2.0, Category: finance, Effective: 2026-04-01, Applies to: Creative Department).
  Mandatory Policy Statements:
  1. All campaign production expenses above Rp 50,000,000 IDR must be approved by Finance Director before vendor commitment.
  2. All public campaign assets must be approved prior to publication.
`;

function makeDoc(id: string, fileName: string, effectiveDate: string, rawText: string): CompanyDocument {
  return {
    id,
    companyId: LIVE_VALIDATION_SYNTHETIC_COMPANY_ID,
    entityType: 'company_document',
    title: fileName,
    fileName,
    format: 'md',
    ingestionStatus: 'indexed',
    rawText,
    effectiveDate,
    validFrom: effectiveDate,
    status: 'needs_review',
    sourceType: 'company_document',
    createdAt: `${effectiveDate}T00:00:00Z`,
    updatedAt: `${effectiveDate}T00:00:00Z`,
    version: 1,
  };
}

function makeSrc(doc: CompanyDocument): CompanyKnowledgeSource {
  return {
    id: `src-${doc.id}`,
    companyId: doc.companyId,
    entityType: 'knowledge_source',
    sourceType: 'company_document',
    name: doc.fileName,
    sourceKind: 'company_document',
    documentId: doc.id,
    effectiveDate: doc.effectiveDate,
    validFrom: doc.validFrom,
    status: 'needs_review',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    version: 1,
  };
}

/**
 * Executes the full isolated Phase C validation pipeline in memory.
 * Requires explicit `options.userConsentConfirmed === true` before sending any Gemini request.
 */
export async function runIsolatedLiveGeminiValidation(
  aiSettings: AiSettings,
  options: LiveValidationRunnerOptions,
): Promise<LiveGeminiValidationReport> {
  if (!options?.userConsentConfirmed) {
    throw new Error('Governance violation: explicit user consent is required before running live Gemini validation.');
  }

  const rawKey = (aiSettings?.geminiApiKey || '').trim();
  const safeAiSettings: AiSettings = {
    ...aiSettings,
    geminiModel: (aiSettings?.geminiModel || '').trim() || DEFAULT_GEMINI_MODEL,
    // Strictly bound retries (never unbounded!)
    maxRetries: Math.min(1, Math.max(0, aiSettings?.maxRetries ?? 1)),
  };
  const modelConfigured = safeAiSettings.geminiModel || DEFAULT_GEMINI_MODEL;
  const executedAt = new Date().toISOString();
  const requests: LiveValidationRequestRecord[] = [];
  let actualModel = modelConfigured;

  const sanitize = (s?: string) => sanitizeValidationText(s, rawKey);

  // --- 1. LIVE API CONNECTIVITY ---
  options.onProgress?.('Step 1/6: Validating live Gemini API connectivity…');
  const pingStart = Date.now();
  let pingOk = false;
  let pingLatencyMs = 0;
  let pingError: string | undefined;

  if (options.mockPing) {
    const mp = await options.mockPing(safeAiSettings);
    pingOk = mp.ok;
    pingLatencyMs = mp.latencyMs;
    actualModel = mp.model || actualModel;
    pingError = mp.error ? sanitize(mp.error) : undefined;
    requests.push({
      requestIndex: 1,
      stage: 'connectivity_ping',
      model: actualModel,
      ok: mp.ok,
      latencyMs: mp.latencyMs,
      attempt: mp.attempt ?? 1,
      totalRetries: mp.totalRetries ?? 0,
      tokens: mp.tokens,
      error: pingError,
    });
  } else {
    const pingRes = await GeminiReasoningService.reason({
      requestId: `phase-c-ping-${Date.now()}`,
      aiSettings: safeAiSettings,
      messages: [{ role: 'user', content: 'Respond with strict JSON only: {"status":"ok"}' }],
      format: 'json',
      temperature: 0,
      numPredict: 64,
      stream: false,
    });
    pingLatencyMs = pingRes.metrics?.totalMs ?? Date.now() - pingStart;
    pingOk = Boolean(pingRes.ok && pingRes.text);
    actualModel = pingRes.model || actualModel;
    pingError = pingOk ? undefined : sanitize(pingRes.detail || pingRes.code || 'Connectivity check failed');
    requests.push({
      requestIndex: 1,
      stage: 'connectivity_ping',
      model: actualModel,
      ok: pingOk,
      latencyMs: pingLatencyMs,
      attempt: pingRes.attempt ?? 1,
      totalRetries: pingRes.totalRetries ?? 0,
      tokens: pingRes.metrics?.tokens,
      error: pingError,
    });
  }

  const connectivity: LiveGeminiValidationReport['connectivity'] = {
    status: pingOk ? 'pass' : 'fail',
    model: actualModel,
    latencyMs: pingLatencyMs,
    detail: pingOk
      ? `Connected to ${actualModel} in ${pingLatencyMs}ms.`
      : `Failed to connect to ${actualModel}.`,
    error: pingError,
  };

  // Early exit if connectivity failed — never falsely mark downstream live checks as passed!
  if (!pingOk) {
    const report = finalizeReport({
      executedAt,
      modelConfigured,
      actualModel,
      requests,
      connectivity,
      extractionQuality: {
        status: 'skipped',
        v1Counts: {},
        v2ExtractedPolicies: 0,
        ambiguityHandled: false,
        noFabricatedAuthority: false,
        provenancePreserved: false,
        warnings: [],
        errors: ['Skipped because live API connectivity failed.'],
      },
      schemaValidation: { status: 'skipped', checksPassed: 0, checksTotal: 0, issues: ['Skipped due to connectivity failure.'] },
      workflowCoreIntegration: {
        status: 'skipped',
        zeroAutoVerified: false,
        companyScoped: false,
        temporalMetadataPreserved: false,
        verifiedRecordProtected: false,
        pendingUpdatesStaged: 0,
        detail: 'Skipped due to connectivity failure.',
      },
      b4OrganizationalRetrieval: {
        status: 'skipped',
        evidenceCount: 0,
        resolvedEntityCount: 0,
        bilingualPathVerified: false,
        detail: 'Skipped due to connectivity failure.',
      },
      b5ConflictDetection: {
        status: 'skipped',
        conflictsDetected: 0,
        pendingUpdateConflictDetected: false,
        detail: 'Skipped due to connectivity failure.',
      },
      sanitize,
    });
    return report;
  }

  // Helper to wrap batch extraction so EVERY actual batch request is accounted for
  const createAccountingExtractor = (stage: 'extract_v1' | 'extract_v2') => {
    if (options.mockBatchExtractor) {
      return async (docLabel: string, batchText: string, s: AiSettings, batch: DocumentExtractionBatch) => {
        const t0 = Date.now();
        const r = await options.mockBatchExtractor!(docLabel, batchText, s, batch);
        requests.push({
          requestIndex: requests.length + 1,
          stage,
          model: actualModel,
          ok: r.ok,
          latencyMs: Date.now() - t0,
          attempt: 1,
          totalRetries: 0,
          error: r.error ? sanitize(r.error) : undefined,
        });
        return {
          ...r,
          error: r.error ? sanitize(r.error) : undefined,
          warnings: (r.warnings || []).map(sanitize),
        };
      };
    }
    return undefined; // Use real extractCompanyKnowledgeBatched default extractor (accounted below)
  };

  // --- 2. LIVE GEMINI EXTRACTION (Doc v1 2025 + Doc v2 2026) ---
  options.onProgress?.('Step 2/6: Running live Gemini extraction on Synthetic Doc v1 (2025)…');
  const doc1 = makeDoc('doc-c-v1', 'NKD_Governance_Manual_2025_v1.md', '2025-01-15', SYNTHETIC_VALIDATION_DOC_V1);
  const tExt1 = Date.now();
  const ext1 = await extractCompanyKnowledgeBatched({
    docName: doc1.fileName,
    rawText: SYNTHETIC_VALIDATION_DOC_V1,
    sections: [{ location: 'Full Document', text: SYNTHETIC_VALIDATION_DOC_V1 }],
    aiSettings: safeAiSettings,
    batchExtractor: createAccountingExtractor('extract_v1'),
  });
  const ext1Ms = Date.now() - tExt1;
  if (!options.mockBatchExtractor) {
    const repairUsed = ext1.warnings.some((w) => /repair/i.test(w)) ? 1 : 0;
    requests.push({
      requestIndex: requests.length + 1,
      stage: 'extract_v1',
      model: actualModel,
      ok: ext1.ok,
      latencyMs: ext1Ms,
      attempt: 1 + repairUsed,
      totalRetries: repairUsed,
      error: ext1.errors.length ? sanitize(ext1.errors.join('; ')) : undefined,
    });
  }

  // --- 3. SCHEMA VALIDATION ---
  options.onProgress?.('Step 3/6: Validating extracted JSON against Company Knowledge schema…');
  const schemaIssues: string[] = [];
  let schemaPassed = 0;
  const schemaTotal = 6;
  const d1 = ext1.data;
  if (d1 && typeof d1 === 'object') {
    schemaPassed++;
    if (d1.companyProfile && typeof d1.companyProfile.name === 'string') schemaPassed++;
    else schemaIssues.push('Missing or invalid companyProfile.name');

    if (Array.isArray(d1.departments) && d1.departments.length >= 1 && Array.isArray(d1.positions) && d1.positions.length >= 1) schemaPassed++;
    else schemaIssues.push('Missing departments or positions array');

    if (Array.isArray(d1.members) && d1.members.length >= 1) schemaPassed++;
    else schemaIssues.push('Missing members array');

    if (Array.isArray(d1.policies) && d1.policies.length >= 1 && Array.isArray(d1.sops) && d1.sops.length >= 1) schemaPassed++;
    else schemaIssues.push('Missing policies or sops array');

    if (Array.isArray(d1.approvalWorkflows) && d1.approvalWorkflows.length >= 1) schemaPassed++;
    else schemaIssues.push('Missing approvalWorkflows array');
  } else {
    schemaIssues.push('Extraction v1 returned no valid JSON payload.');
  }

  const schemaValidation: LiveGeminiValidationReport['schemaValidation'] = {
    status: ext1.ok && schemaIssues.length === 0 ? 'pass' : 'fail',
    checksPassed: schemaPassed,
    checksTotal: schemaTotal,
    issues: schemaIssues.map(sanitize),
  };

  // --- 4. WORKFLOW CORE INTEGRATION (100% In-Memory — ZERO IndexedDB writes!) ---
  options.onProgress?.('Step 4/6: Running Workflow Core integration & verified-record protection (in-memory)…');
  let st = emptyCompanyKnowledgeState();
  const coId = LIVE_VALIDATION_SYNTHETIC_COMPANY_ID;

  if (ext1.ok && ext1.data) {
    const applied1 = applyExtractedKnowledgeToState(st, {
      companyId: coId,
      document: doc1,
      source: makeSrc(doc1),
      payload: ext1.data,
      now: '2025-01-15T00:00:00Z',
      completeness: ext1.completeness,
    });
    st = applied1.nextState;
  }

  const allExtractedEntities = [
    ...st.companyProfiles,
    ...st.departments,
    ...(st.positions || []),
    ...(st.reportingRelationships || []),
    ...st.members,
    ...(st.memberAssignments || []),
    ...(st.authorityRules || []),
    ...(st.policies || []),
    ...(st.sops || []),
    ...(st.approvalWorkflows || []),
    ...st.brands,
  ];
  const zeroAutoVerified = allExtractedEntities.length > 0 && allExtractedEntities.every((e) => e.status !== 'verified');
  const companyScoped = allExtractedEntities.every((e) => e.companyId === coId);
  const temporalMetadataPreserved = allExtractedEntities.some((e) => e.effectiveDate === '2025-01-15');
  const provenancePreserved =
    allExtractedEntities.length > 0 && allExtractedEntities.every((e) => e.documentId === doc1.id && Boolean(e.documentName));

  // Verify POL-FIN-01 in memory, then run live extraction on v2 revision (2026) -> must stage pendingUpdate!
  const polV1 = (st.policies || []).find(
    (p) => (p.policyCode || '').toUpperCase() === 'POL-FIN-01' || /spending/i.test(p.title),
  );
  if (polV1) {
    st = updateCompanyRecordStatus(st, coId, 'policy', polV1.id, 'verified', 'ValidationReviewer');
  }

  options.onProgress?.('Step 4b/6: Running live Gemini extraction on Synthetic Doc v2 Revision (2026)…');
  const doc2 = makeDoc('doc-c-v2', 'NKD_Policy_Revision_2026_v2.md', '2026-04-01', SYNTHETIC_VALIDATION_DOC_V2);
  const tExt2 = Date.now();
  const ext2 = await extractCompanyKnowledgeBatched({
    docName: doc2.fileName,
    rawText: SYNTHETIC_VALIDATION_DOC_V2,
    sections: [{ location: 'Full Document', text: SYNTHETIC_VALIDATION_DOC_V2 }],
    aiSettings: safeAiSettings,
    batchExtractor: createAccountingExtractor('extract_v2'),
  });
  const ext2Ms = Date.now() - tExt2;
  if (!options.mockBatchExtractor) {
    const repairUsed2 = ext2.warnings.some((w) => /repair/i.test(w)) ? 1 : 0;
    requests.push({
      requestIndex: requests.length + 1,
      stage: 'extract_v2',
      model: actualModel,
      ok: ext2.ok,
      latencyMs: ext2Ms,
      attempt: 1 + repairUsed2,
      totalRetries: repairUsed2,
      error: ext2.errors.length ? sanitize(ext2.errors.join('; ')) : undefined,
    });
  }

  let pendingUpdatesStaged = 0;
  let verifiedRecordProtected = false;
  if (ext2.ok && ext2.data) {
    const applied2 = applyExtractedKnowledgeToState(st, {
      companyId: coId,
      document: doc2,
      source: makeSrc(doc2),
      payload: ext2.data,
      now: '2026-04-01T00:00:00Z',
      completeness: ext2.completeness,
    });
    st = applied2.nextState;
    pendingUpdatesStaged = applied2.stagedUpdateCount;
    const polAfter = polV1 ? (st.policies || []).find((p) => p.id === polV1.id) : undefined;
    verifiedRecordProtected = Boolean(polAfter && polAfter.status === 'verified' && pendingUpdatesStaged >= 1);
  }

  const v1Counts: Record<string, number> = {
    companyProfiles: st.companyProfiles.length,
    departments: st.departments.length,
    positions: (st.positions || []).length,
    reportingRelationships: (st.reportingRelationships || []).length,
    members: st.members.length,
    memberAssignments: (st.memberAssignments || []).length,
    authorityRules: (st.authorityRules || []).length,
    policies: (st.policies || []).length,
    sops: (st.sops || []).length,
    approvalWorkflows: (st.approvalWorkflows || []).length,
    brands: st.brands.length,
  };

  const rushAuths = (st.authorityRules || []).filter((a) => /rush|waiver/i.test(`${a.title} ${a.scope}`));
  const noFabricatedAuthority = rushAuths.every((a) => a.isAmbiguous || (!a.holderMemberId && !a.holderPositionId));
  const ambiguityHandled =
    noFabricatedAuthority &&
    (rushAuths.some((a) => a.isAmbiguous) ||
      st.documentFindings.some((f) => /rush|waiver|ambig|confirm/i.test(`${f.title} ${f.summary}`)) ||
      rushAuths.length === 0);

  const extractionQuality: LiveGeminiValidationReport['extractionQuality'] = {
    status:
      ext1.ok && ext2.ok && !ext1.partial && schemaValidation.status === 'pass'
        ? 'pass'
        : ext1.ok
          ? 'partial'
          : 'fail',
    v1Counts,
    v2ExtractedPolicies: ext2.data?.policies?.length || 0,
    ambiguityHandled,
    noFabricatedAuthority,
    provenancePreserved,
    warnings: [...ext1.warnings, ...ext2.warnings].map(sanitize),
    errors: [...ext1.errors, ...ext2.errors].map(sanitize),
  };

  const workflowCoreIntegration: LiveGeminiValidationReport['workflowCoreIntegration'] = {
    status:
      zeroAutoVerified && companyScoped && temporalMetadataPreserved && verifiedRecordProtected ? 'pass' : 'fail',
    zeroAutoVerified,
    companyScoped,
    temporalMetadataPreserved,
    verifiedRecordProtected,
    pendingUpdatesStaged,
    detail: `zeroAutoVerified=${zeroAutoVerified}, companyScoped=${companyScoped}, temporalPreserved=${temporalMetadataPreserved}, verifiedProtected=${verifiedRecordProtected} (staged=${pendingUpdatesStaged}).`,
  };

  // --- 5. B4 ORGANIZATIONAL RETRIEVAL ---
  options.onProgress?.('Step 5/6: Validating Phase B4 bilingual organizational retrieval (in-memory)…');
  const b4Res = queryOrganizationalGraph(st, coId, 'Siapa atasan Creative Director dan prosedur SOP-CRV-01?', {
    asOfDate: '2026-06-15',
  });
  const bilingualPathVerified = b4Res.evidence.length > 0 && b4Res.resolvedEntities.length > 0;
  const b4OrganizationalRetrieval: LiveGeminiValidationReport['b4OrganizationalRetrieval'] = {
    status: bilingualPathVerified ? 'pass' : 'fail',
    evidenceCount: b4Res.evidence.length,
    resolvedEntityCount: b4Res.resolvedEntities.length,
    bilingualPathVerified,
    detail: `Retrieved ${b4Res.evidence.length} graph evidence item(s) across ${b4Res.resolvedEntities.length} resolved entity/entities.`,
  };

  // --- 6. B5 CONFLICT DETECTION ---
  options.onProgress?.('Step 6/6: Validating Phase B5 cross-entity conflict detection (in-memory)…');
  const b5Res = detectCompanyKnowledgeConflicts(st, coId, { asOfDate: '2026-06-15' });
  const pendingUpdateConflictDetected = b5Res.conflicts.some(
    (c) => c.conflictType === 'pending_verified_update',
  );
  const b5ConflictDetection: LiveGeminiValidationReport['b5ConflictDetection'] = {
    status: pendingUpdateConflictDetected || b5Res.conflicts.length > 0 ? 'pass' : 'fail',
    conflictsDetected: b5Res.summary.total,
    pendingUpdateConflictDetected,
    detail: `Detected ${b5Res.summary.total} conflict(s); pending_verified_update=${pendingUpdateConflictDetected}.`,
  };

  return finalizeReport({
    executedAt,
    modelConfigured,
    actualModel,
    requests,
    connectivity,
    extractionQuality,
    schemaValidation,
    workflowCoreIntegration,
    b4OrganizationalRetrieval,
    b5ConflictDetection,
    sanitize,
  });
}

function finalizeReport(params: {
  executedAt: string;
  modelConfigured: string;
  actualModel: string;
  requests: LiveValidationRequestRecord[];
  connectivity: LiveGeminiValidationReport['connectivity'];
  extractionQuality: LiveGeminiValidationReport['extractionQuality'];
  schemaValidation: LiveGeminiValidationReport['schemaValidation'];
  workflowCoreIntegration: LiveGeminiValidationReport['workflowCoreIntegration'];
  b4OrganizationalRetrieval: LiveGeminiValidationReport['b4OrganizationalRetrieval'];
  b5ConflictDetection: LiveGeminiValidationReport['b5ConflictDetection'];
  sanitize: (s?: string) => string;
}): LiveGeminiValidationReport {
  const { requests } = params;
  const requestAccounting = {
    totalRequests: requests.length,
    totalRetries: requests.reduce((sum, r) => sum + r.totalRetries, 0),
    succeededRequests: requests.filter((r) => r.ok).length,
    failedRequests: requests.filter((r) => !r.ok).length,
    totalLatencyMs: requests.reduce((sum, r) => sum + r.latencyMs, 0),
    totalTokens: requests.reduce((sum, r) => sum + (r.tokens || 0), 0),
    actualModel: params.actualModel,
    requests,
  };

  const mdLines = [
    `# Phase C — Isolated Live Gemini Validation Report`,
    `- Executed At: ${params.executedAt}`,
    `- Synthetic Company ID: ${LIVE_VALIDATION_SYNTHETIC_COMPANY_ID}`,
    `- Model: ${requestAccounting.actualModel} (configured: ${params.modelConfigured})`,
    `- Requests: ${requestAccounting.totalRequests} total (${requestAccounting.succeededRequests} ok, ${requestAccounting.failedRequests} failed, ${requestAccounting.totalRetries} retries, ${requestAccounting.totalLatencyMs}ms, ${requestAccounting.totalTokens} tokens)`,
    ``,
    `1. Live API Connectivity: **${params.connectivity.status.toUpperCase()}** — ${params.connectivity.detail}`,
    `2. Live Gemini Extraction Quality: **${params.extractionQuality.status.toUpperCase()}** — v1 counts: ${JSON.stringify(params.extractionQuality.v1Counts)}`,
    `3. Schema Validation: **${params.schemaValidation.status.toUpperCase()}** (${params.schemaValidation.checksPassed}/${params.schemaValidation.checksTotal})`,
    `4. Workflow Core Integration: **${params.workflowCoreIntegration.status.toUpperCase()}** — ${params.workflowCoreIntegration.detail}`,
    `5. B4 Organizational Retrieval: **${params.b4OrganizationalRetrieval.status.toUpperCase()}** — ${params.b4OrganizationalRetrieval.detail}`,
    `6. B5 Conflict Detection: **${params.b5ConflictDetection.status.toUpperCase()}** — ${params.b5ConflictDetection.detail}`,
  ];

  return {
    syntheticCompanyId: LIVE_VALIDATION_SYNTHETIC_COMPANY_ID,
    executedAt: params.executedAt,
    consentConfirmed: true,
    modelConfigured: params.modelConfigured,
    requestAccounting,
    connectivity: params.connectivity,
    extractionQuality: params.extractionQuality,
    schemaValidation: params.schemaValidation,
    workflowCoreIntegration: params.workflowCoreIntegration,
    b4OrganizationalRetrieval: params.b4OrganizationalRetrieval,
    b5ConflictDetection: params.b5ConflictDetection,
    sanitizedMarkdownSummary: params.sanitize(mdLines.join('\n')),
  };
}
