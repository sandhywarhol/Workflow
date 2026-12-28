/**
 * Phase C — Isolated Live Gemini 2.5 Flash Extraction Validation Harness
 *
 * Strictly isolated & in-memory:
 * - Reads ONLY `process.env.GEMINI_API_KEY` (never accesses production userData or IndexedDB).
 * - Never prints, logs, or exposes the API key value.
 * - Uses synthetic company documents covering Phase A + B1–B5 (Profile, Org Structure,
 *   Reporting Lines, People/Assignments, Authority Rules, SOPs, Policies, Approval Workflows,
 *   Ambiguous info, and Historical Revision / Supersession).
 * - Runs connectivity check -> live Gemini 2.5 Flash extraction -> schema validation
 *   -> Workflow Core `applyExtractedKnowledgeToState()` -> verified-record protection
 *   -> Phase B4 query & Phase B5 conflict detection.
 */
import {
  applyExtractedKnowledgeToState,
  detectCompanyKnowledgeConflicts,
  emptyCompanyKnowledgeState,
  extractCompanyKnowledgeBatched,
  queryOrganizationalGraph,
  updateCompanyRecordStatus,
  type CompanyDocument,
  type CompanyKnowledgeSource,
} from '../src/ai/companyKnowledge';
import { DEFAULT_GEMINI_BASE_URL, DEFAULT_GEMINI_MODEL } from '../src/ai/service';
import type { AiSettings } from '../src/types';

function makeSyntheticDoc(
  id: string,
  companyId: string,
  fileName: string,
  effectiveDate: string,
  rawText: string,
): CompanyDocument {
  return {
    id,
    companyId,
    entityType: 'company_document',
    fileName,
    fileType: 'md',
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

function makeSyntheticSrc(doc: CompanyDocument): CompanyKnowledgeSource {
  return {
    id: `src-${doc.id}`,
    companyId: doc.companyId,
    entityType: 'knowledge_source',
    sourceType: 'company_document',
    title: doc.fileName,
    documentId: doc.id,
    effectiveDate: doc.effectiveDate,
    validFrom: doc.validFrom,
    status: 'needs_review',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    version: 1,
  };
}

const SYNTHETIC_DOC_V1 = `# PT Nusantara Kreatif Digital — Corporate Governance & Org Manual (v1.0)
Document Date: 2025-01-10
Effective Date: 2025-01-15

## 1. Company Profile
PT Nusantara Kreatif Digital (NKD) is a B2B digital creative agency headquartered in Bandung, Indonesia.
Industry: Creative & Digital Marketing Services.
Business Model: Retainer-based campaign production and brand strategy.
Active Brand: NKD Studio (positioning: editorial brand campaigns for mid-market consumer brands).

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
- Note (Ambiguous): External vendor rush fee waiver authority is not clearly assigned and requires management confirmation.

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

const SYNTHETIC_DOC_V2_REVISION = `# PT Nusantara Kreatif Digital — Policy Revision Memo (v2.0)
Document Date: 2026-04-01
Effective Date: 2026-04-01

## Updated Policy
- POL-FIN-01 — Campaign Spending Policy (Version: v2.0, Category: finance, Effective: 2026-04-01, Applies to: Creative Department).
  Mandatory Policy Statements:
  1. All campaign production expenses above Rp 50,000,000 IDR must be approved by Finance Director before vendor commitment.
  2. All public campaign assets must be approved prior to publication.
`;

async function run(): Promise<void> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error('NOT_VERIFIED: GEMINI_API_KEY environment variable is not set. Aborting without making API calls.');
    process.exit(2);
  }

  const model = DEFAULT_GEMINI_MODEL;
  const baseUrl = DEFAULT_GEMINI_BASE_URL;
  console.log(`=== PHASE C — ISOLATED LIVE GEMINI VALIDATION (${model}) ===`);

  // Phase C2 Step 3: Connectivity & Authentication Check
  const pingStart = Date.now();
  const pingUrl = `${baseUrl}/v1beta/models/${model}:generateContent`;
  const pingRes = await fetch(pingUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Respond with JSON: {"status":"ok"}' }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: 64 },
    }),
  });
  const pingMs = Date.now() - pingStart;
  if (!pingRes.ok) {
    console.error(`CONNECTIVITY_FAIL: HTTP ${pingRes.status} (${pingMs}ms)`);
    process.exit(1);
  }
  const pingJson: any = await pingRes.json();
  console.log(
    `CONNECTIVITY_OK: model=${model}, latencyMs=${pingMs}, usage=${JSON.stringify(pingJson?.usageMetadata || {})}`,
  );

  // Phase C2–C3: Structured Extraction on Synthetic Doc v1 via real extractCompanyKnowledgeBatched()
  const aiSettings: AiSettings = {
    provider: 'gemini',
    geminiApiKey: apiKey,
    geminiModel: model,
    geminiBaseUrl: baseUrl,
    thinkingMode: 'auto',
    ragTopK: 4,
    ragMaxChunkChars: 1400,
    ragMaxTotalChars: 9600,
    writingLang: 'en',
    tone: 'Professional & Business',
    autonomousDrafting: true,
    contextRetrieval: true,
    autoSaveDraft: true,
    clarificationMode: 'after_draft',
    maxRetries: 2,
    contextLength: 5120,
  };

  const coId = 'co-phase-c-synth';
  const doc1 = makeSyntheticDoc('doc-c-v1', coId, 'NKD_Governance_Manual_2025_v1.md', '2025-01-15', SYNTHETIC_DOC_V1);
  const t1 = Date.now();
  const ext1 = await extractCompanyKnowledgeBatched({
    docName: doc1.fileName,
    sections: [{ location: 'Full Document', text: SYNTHETIC_DOC_V1 }],
    aiSettings,
  });
  const ext1Ms = Date.now() - t1;
  console.log(
    `EXTRACTION_V1: ok=${ext1.ok}, partial=${ext1.partial}, latencyMs=${ext1Ms}, batches=${ext1.completeness.completedBatches}/${ext1.completeness.totalBatches}, warnings=${ext1.warnings.length}, errors=${ext1.errors.length}`,
  );
  if (!ext1.ok || !ext1.data) {
    console.error('EXTRACTION_V1_FAILED:', ext1.errors);
    process.exit(1);
  }

  // Phase C4: Apply to isolated in-memory CompanyKnowledgeState
  let st = emptyCompanyKnowledgeState();
  const applied1 = applyExtractedKnowledgeToState(st, {
    companyId: coId,
    document: doc1,
    source: makeSyntheticSrc(doc1),
    payload: ext1.data,
    now: '2025-01-15T00:00:00Z',
    completeness: ext1.completeness,
  });
  st = applied1.nextState;

  console.log('EXTRACTED_COUNTS_V1:', JSON.stringify({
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
    autoVerifiedViolationCount: [
      ...st.companyProfiles, ...st.departments, ...(st.positions || []), ...(st.reportingRelationships || []),
      ...st.members, ...(st.memberAssignments || []), ...(st.authorityRules || []),
      ...(st.policies || []), ...(st.sops || []), ...(st.approvalWorkflows || []),
    ].filter((x) => x.status === 'verified').length,
  }));

  // Verify extracted POL-FIN-01 manually, then ingest v2 revision to prove verified-record protection -> pendingUpdates!
  const polV1 = (st.policies || []).find((p) => (p.policyCode || '').toUpperCase() === 'POL-FIN-01' || /spending/i.test(p.title));
  if (polV1) {
    st = updateCompanyRecordStatus(st, coId, 'policy', polV1.id, 'verified', 'TestOwner');
  }

  const doc2 = makeSyntheticDoc('doc-c-v2', coId, 'NKD_Policy_Revision_2026_v2.md', '2026-04-01', SYNTHETIC_DOC_V2_REVISION);
  const t2 = Date.now();
  const ext2 = await extractCompanyKnowledgeBatched({
    docName: doc2.fileName,
    sections: [{ location: 'Full Document', text: SYNTHETIC_DOC_V2_REVISION }],
    aiSettings,
  });
  const ext2Ms = Date.now() - t2;
  console.log(`EXTRACTION_V2: ok=${ext2.ok}, latencyMs=${ext2Ms}, errors=${ext2.errors.length}`);
  if (ext2.ok && ext2.data) {
    const applied2 = applyExtractedKnowledgeToState(st, {
      companyId: coId,
      document: doc2,
      source: makeSyntheticSrc(doc2),
      payload: ext2.data,
      now: '2026-04-01T00:00:00Z',
      completeness: ext2.completeness,
    });
    st = applied2.nextState;
    console.log('VERIFIED_PROTECTION_CHECK:', JSON.stringify({
      stagedUpdateCount: applied2.stagedUpdateCount,
      pendingUpdatesTotal: (st.pendingUpdates || []).length,
      verifiedPolStillUntouched: Boolean(polV1 && st.policies?.find((p) => p.id === polV1.id)?.status === 'verified'),
    }));
  }

  const b4Query = queryOrganizationalGraph(st, coId, 'Siapa atasan Creative Director dan prosedur SOP-CRV-01?', {
    asOfDate: '2026-06-15',
  });
  const b5Report = detectCompanyKnowledgeConflicts(st, coId, { asOfDate: '2026-06-15' });
  console.log('INTEGRATION_CHECK:', JSON.stringify({
    b4EvidenceCount: b4Query.evidence.length,
    b5ConflictsTotal: b5Report.summary.total,
  }));
}

run().catch((err) => {
  console.error('PHASE_C_ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
