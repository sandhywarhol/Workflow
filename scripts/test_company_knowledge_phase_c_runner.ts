/**
 * Phase C — In-App Isolated Live Gemini Validation Runner Deterministic Tests
 *
 * Covers:
 * - Explicit human consent gate
 * - Structural & dependency persistence isolation audit
 * - Credential redaction across errors, request logs & markdown report
 * - Connectivity failure isolation (no false downstream passes)
 * - Actual API request accounting (requests, retries, latency, tokens, model)
 * - 6 separated validation result categories
 * - Schema validation failure detection
 * - Verified-record protection & B4/B5 in-memory integration
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  LIVE_VALIDATION_SYNTHETIC_COMPANY_ID,
  runIsolatedLiveGeminiValidation,
  sanitizeValidationText,
  type GeminiExtractedCompanyPayload,
} from '../src/ai/companyKnowledge';
import type { AiSettings } from '../src/types';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, label: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.error(`  FAIL: ${label}`);
  }
}

const FAKE_SECRET = 'AIzaSyFakeSecretKeyForRedactionTest987654321';

const MOCK_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  geminiApiKey: FAKE_SECRET,
  geminiModel: 'gemini-2.5-flash',
  geminiBaseUrl: 'https://generativelanguage.googleapis.com',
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

const MOCK_V1_PAYLOAD: GeminiExtractedCompanyPayload = {
  companyProfile: { name: 'PT Nusantara Kreatif Digital', industry: 'Creative & Digital Marketing Services', sourceLocation: 'Section 1' },
  departments: [
    { name: 'Creative Department', code: 'DEPT-CRV', headPositionTitle: 'Creative Director', sourceLocation: 'Section 2' },
    { name: 'Finance Department', code: 'DEPT-FIN', headPositionTitle: 'Finance Director', sourceLocation: 'Section 2' },
  ],
  positions: [
    { title: 'VP Marketing', departmentName: 'Creative Department', level: 'vp', sourceLocation: 'Section 2' },
    { title: 'Creative Director', aliases: ['Head of Creative'], departmentName: 'Creative Department', level: 'director', reportsToPositionTitle: 'VP Marketing', accountabilities: ['Campaign production quality'], sourceLocation: 'Section 2' },
    { title: 'Finance Director', departmentName: 'Finance Department', level: 'director', sourceLocation: 'Section 2' },
  ],
  members: [
    { name: 'Rina Wijaya', employeeId: 'EMP-101', role: 'Creative Director', departmentName: 'Creative Department', sourceLocation: 'Section 3' },
  ],
  memberAssignments: [
    { memberName: 'Rina Wijaya', positionTitle: 'Creative Director', departmentName: 'Creative Department', assignmentType: 'primary', isPrimary: true, effectiveDate: '2025-01-15', sourceLocation: 'Section 3' },
  ],
  authorityRules: [
    { title: 'Campaign Production Budget Approval', authorityType: 'budget', holderPositionTitle: 'Creative Director', scope: 'Campaign production expenses up to Rp 25,000,000 IDR', maxAmount: 25000000, currency: 'IDR', escalationTarget: 'Finance Director', sourceLocation: 'Section 4' },
    { title: 'External Vendor Rush Fee Waiver', authorityType: 'decision', scope: 'Rush fee waiver (unassigned)', isAmbiguous: true, sourceLocation: 'Section 4' },
  ],
  policies: [
    { title: 'Campaign Spending Policy', policyCode: 'POL-FIN-01', category: 'finance', applicableDepartmentNames: ['Creative Department'], policyStatements: ['All campaign production expenses above Rp 25,000,000 IDR must be approved by Finance Director.'], versionLabel: 'v1.0', effectiveDate: '2025-01-15', sourceLocation: 'Section 5' },
    { title: 'Editorial Visual Guideline', policyCode: 'GDL-CRV-01', category: 'creative', policyStatements: [], recommendations: ['Prefer warm natural daylight photography.'], isRecommendationOnly: true, effectiveDate: '2025-01-15', sourceLocation: 'Section 5' },
  ],
  sops: [
    {
      title: 'Campaign Asset Production SOP', sopCode: 'SOP-CRV-01', departmentNames: ['Creative Department'],
      applicablePositionTitles: ['Creative Director'], accountablePositionTitles: ['Creative Director'],
      requiredAuthorityTitles: ['Campaign Production Budget Approval'], relatedPolicyCodesOrTitles: ['POL-FIN-01'],
      steps: [{ stepNumber: 1, description: 'Prepare creative brief', responsiblePositionTitle: 'Creative Director' }],
      versionLabel: 'v1.0', effectiveDate: '2025-01-15', sourceLocation: 'Section 6',
    },
  ],
  approvalWorkflows: [
    {
      title: 'Campaign Budget Sign-off Workflow', workflowType: 'budget_approval', departmentName: 'Creative Department',
      steps: [
        { stepNumber: 1, action: 'Creative budget review', approverPositionTitle: 'Creative Director', authorityRuleTitle: 'Campaign Production Budget Approval', escalationTarget: 'Finance Director' },
        { stepNumber: 2, action: 'Final budget release', approverPositionTitle: 'Finance Director', isFinalApproval: true },
      ],
      relatedSopCodesOrTitles: ['SOP-CRV-01'], relatedPolicyCodesOrTitles: ['POL-FIN-01'],
      effectiveDate: '2025-01-15', sourceLocation: 'Section 7',
    },
  ],
};

const MOCK_V2_PAYLOAD: GeminiExtractedCompanyPayload = {
  policies: [
    {
      title: 'Campaign Spending Policy', policyCode: 'POL-FIN-01', category: 'finance',
      applicableDepartmentNames: ['Creative Department'],
      policyStatements: ['All campaign production expenses above Rp 50,000,000 IDR must be approved by Finance Director.'],
      versionLabel: 'v2.0', effectiveDate: '2026-04-01', sourceLocation: 'Updated Policy',
    },
  ],
};

async function run(): Promise<void> {
  console.log('\n=== PHASE C — IN-APP ISOLATED LIVE VALIDATION RUNNER TESTS ===');

  // 1. Structural persistence isolation audit (static dependency check)
  const runnerSrc = fs.readFileSync(
    path.resolve('src/ai/companyKnowledge/liveValidationRunner.ts'),
    'utf8',
  );
  const codeWithoutComments = runnerSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  const forbiddenPersistence = [
    'saveCompanyKnowledgeState',
    'loadCompanyKnowledgeState',
    'ingestCompanyDocument',
    'reprocessCompanyDocument',
    'idb-keyval',
    'localStorage',
    'indexedDB',
  ];
  assert(
    forbiddenPersistence.every((tok) => !codeWithoutComments.includes(tok)),
    'C-01: Structural persistence isolation confirmed (zero IndexedDB/localStorage/save imports or calls)',
  );

  // 2. Explicit human consent gate
  let consentBlocked = false;
  let pingCalled = false;
  try {
    await runIsolatedLiveGeminiValidation(MOCK_AI_SETTINGS, {
      userConsentConfirmed: false,
      mockPing: async () => {
        pingCalled = true;
        return { ok: true, latencyMs: 10 };
      },
    });
  } catch (err) {
    consentBlocked = String(err).includes('explicit user consent');
  }
  assert(
    consentBlocked && !pingCalled,
    'C-02: Runner blocks execution with 0 API calls when explicit user consent is false',
  );

  // 3. Credential redaction test
  const redacted = sanitizeValidationText(`Auth failed for key ${FAKE_SECRET}`, FAKE_SECRET);
  assert(
    !redacted.includes(FAKE_SECRET) && redacted.includes('[REDACTED]'),
    'C-03: sanitizeValidationText redacts exact API key and AIza* patterns',
  );

  // 4. Connectivity failure isolation + secret redaction in report
  const failReport = await runIsolatedLiveGeminiValidation(MOCK_AI_SETTINGS, {
    userConsentConfirmed: true,
    mockPing: async () => ({
      ok: false,
      model: 'gemini-2.5-flash',
      latencyMs: 120,
      attempt: 1,
      totalRetries: 0,
      error: `HTTP 403 invalid key ${FAKE_SECRET}`,
    }),
  });
  const failReportJson = JSON.stringify(failReport);
  assert(
    failReport.connectivity.status === 'fail' &&
      failReport.extractionQuality.status === 'skipped' &&
      failReport.schemaValidation.status === 'skipped' &&
      failReport.workflowCoreIntegration.status === 'skipped' &&
      failReport.b4OrganizationalRetrieval.status === 'skipped' &&
      failReport.b5ConflictDetection.status === 'skipped' &&
      !failReportJson.includes(FAKE_SECRET) &&
      failReportJson.includes('[REDACTED]'),
    'C-04: Connectivity failure skips downstream live categories and redacts secrets from entire report',
  );

  // 5. Full 6-category mock run + actual request accounting + verified-record protection + B4/B5 integration
  const fullReport = await runIsolatedLiveGeminiValidation(MOCK_AI_SETTINGS, {
    userConsentConfirmed: true,
    mockPing: async () => ({
      ok: true,
      model: 'gemini-2.5-flash',
      text: '{"status":"ok"}',
      latencyMs: 145,
      attempt: 1,
      totalRetries: 0,
      tokens: 18,
    }),
    mockBatchExtractor: async (docLabel) => {
      if (docLabel.includes('v2')) {
        return { ok: true, data: MOCK_V2_PAYLOAD, warnings: [] };
      }
      return { ok: true, data: MOCK_V1_PAYLOAD, warnings: [] };
    },
  });
  assert(
    fullReport.syntheticCompanyId === LIVE_VALIDATION_SYNTHETIC_COMPANY_ID &&
      fullReport.requestAccounting.totalRequests === 3 &&
      fullReport.requestAccounting.succeededRequests === 3 &&
      fullReport.requestAccounting.failedRequests === 0 &&
      fullReport.requestAccounting.actualModel === 'gemini-2.5-flash' &&
      fullReport.requestAccounting.totalTokens === 18,
    'C-05: Actual API request accounting records all 3 requests, model, latency, and tokens',
  );
  assert(
    fullReport.connectivity.status === 'pass' &&
      fullReport.extractionQuality.status === 'pass' &&
      fullReport.extractionQuality.ambiguityHandled === true &&
      fullReport.extractionQuality.noFabricatedAuthority === true &&
      fullReport.extractionQuality.provenancePreserved === true,
    'C-06: Connectivity and Extraction Quality categories pass with provenance & ambiguity handling',
  );
  assert(
    fullReport.schemaValidation.status === 'pass' &&
      fullReport.schemaValidation.checksPassed === 6 &&
      fullReport.schemaValidation.checksTotal === 6,
    'C-07: Schema Validation passes all 6 structural checks',
  );
  assert(
    fullReport.workflowCoreIntegration.status === 'pass' &&
      fullReport.workflowCoreIntegration.zeroAutoVerified === true &&
      fullReport.workflowCoreIntegration.companyScoped === true &&
      fullReport.workflowCoreIntegration.temporalMetadataPreserved === true &&
      fullReport.workflowCoreIntegration.verifiedRecordProtected === true &&
      fullReport.workflowCoreIntegration.pendingUpdatesStaged >= 1,
    'C-08: Workflow Core Integration verifies zero auto-verify, company scoping & verified-record protection',
  );
  assert(
    fullReport.b4OrganizationalRetrieval.status === 'pass' &&
      fullReport.b4OrganizationalRetrieval.bilingualPathVerified === true &&
      fullReport.b5ConflictDetection.status === 'pass' &&
      fullReport.b5ConflictDetection.pendingUpdateConflictDetected === true,
    'C-09: B4 bilingual organizational retrieval and B5 pending-update conflict detection both pass',
  );
  assert(
    !JSON.stringify(fullReport).includes(FAKE_SECRET),
    'C-10: Zero API key leakage anywhere in full validation report or markdown summary',
  );

  // 6. Schema validation failure detection
  const badSchemaReport = await runIsolatedLiveGeminiValidation(MOCK_AI_SETTINGS, {
    userConsentConfirmed: true,
    mockPing: async () => ({ ok: true, model: 'gemini-2.5-flash', latencyMs: 50 }),
    mockBatchExtractor: async () => ({
      ok: true,
      data: { companyProfile: { name: 'Incomplete Co' } },
      warnings: [],
    }),
  });
  assert(
    badSchemaReport.schemaValidation.status === 'fail' &&
      badSchemaReport.schemaValidation.issues.length >= 3,
    'C-11: Incomplete extraction payload cleanly fails Schema Validation with explicit issues',
  );

  console.log(`\n=== PHASE C VALIDATION RUNNER SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
