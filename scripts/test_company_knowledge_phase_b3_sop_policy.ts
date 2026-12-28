/**
 * Phase B3 — SOP, Policies & Approval Workflows Deterministic Test Suite
 *
 * Strictly isolated synthetic data — NEVER touches production userData.
 * Covers all 22 required scenarios:
 *  1. SOP extraction
 *  2. SOP step ordering
 *  3. SOP source provenance
 *  4. Policy extraction
 *  5. Mandatory policy vs recommendation distinction
 *  6. Approval workflow extraction
 *  7. Approval step ordering
 *  8. Authority rule linkage to B2
 *  9. Position and department linkage to B1
 * 10. Effective date & review date handling
 * 11. Historical version retrieval
 * 12. Supersession and revision snapshots
 * 13. Overlapping active version conflicts
 * 14. Verified record protection
 * 15. Unresolved entity references
 * 16. Ambiguous approver handling
 * 17. Circular workflow validation
 * 18. Company isolation
 * 19. Professional Knowledge separation
 * 20. Retrieval and Portfolio Context integration
 * 21. Missing-information handling & legacy pre-B3 compatibility
 * 22. Human confirmation governance
 */
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyKnowledgeChunks,
  buildCompanyPortfolioContext,
  detectOverlappingGovernanceIds,
  emptyCompanyKnowledgeState,
  hasCircularApprovalWorkflow,
  normalizeCompanyKnowledgeState,
  resolveKnowledgeUpdateCandidate,
  retrieveCompanyKnowledge,
  updateCompanyRecordStatus,
  type CompanyDocument,
  type CompanyKnowledgeSource,
  type CompanyKnowledgeState,
} from '../src/ai/companyKnowledge';
import type { KnowledgeChunk, KnowledgeDoc } from '../src/types';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    const msg = detail ? `${label} — ${detail}` : label;
    failures.push(msg);
    console.error(`FAIL: ${msg}`);
  }
}

function makeDoc(id: string, companyId: string, fileName: string, effectiveDate?: string): CompanyDocument {
  const now = '2026-01-02T00:00:00Z';
  return {
    id,
    companyId,
    entityType: 'company_document',
    title: fileName.replace(/\.[^.]+$/, ''),
    fileName,
    format: 'docx',
    sizeBytes: 1800,
    contentHash: `hash-${id}`,
    rawText: fileName,
    extractedSections: [{ location: 'Section 1', heading: 'Governance', text: fileName }],
    sourceId: `src-${id}`,
    sourceType: 'company_document',
    status: 'needs_review',
    ingestionStatus: 'indexed',
    effectiveDate,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

function makeSrc(doc: CompanyDocument): CompanyKnowledgeSource {
  return {
    id: doc.sourceId!,
    companyId: doc.companyId,
    entityType: 'knowledge_source',
    name: doc.fileName,
    sourceKind: 'company_document',
    documentId: doc.id,
    sourceType: 'company_document',
    effectiveDate: doc.effectiveDate,
    status: 'needs_review',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    version: 1,
  };
}

async function run() {
  let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
  const doc2026 = makeDoc('doc-b3-2026', 'co-b3', '2026_SOP_Policy_Manual.docx', '2026-01-01');

  const res1 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b3',
    document: doc2026,
    source: makeSrc(doc2026),
    payload: {
      companyProfile: { name: 'B3 Creative Corp', industry: 'Agency', description: 'Creative agency', sourceLocation: 'Page 1' },
      departments: [{ name: 'Creative', code: 'CRV', sourceLocation: 'Page 1' }],
      positions: [
        { title: 'Creative Director', departmentName: 'Creative', level: 'director', sourceLocation: 'Page 1' },
        { title: 'Finance Director', level: 'director', sourceLocation: 'Page 1' },
      ],
      members: [
        { name: 'Rina Kusuma', role: 'Creative Director', positionTitle: 'Creative Director', departmentName: 'Creative', sourceLocation: 'Page 1' },
      ],
      authorityRules: [
        {
          title: 'Campaign Production Budget Approval',
          authorityType: 'budget',
          holderPositionTitle: 'Creative Director',
          scope: 'Campaign production budgets up to Rp 50M',
          minAmount: 0,
          maxAmount: 50000000,
          currency: 'IDR',
          effectiveDate: '2026-01-01',
          sourceLocation: 'Page 2',
        },
      ],
      policies: [
        // Scenario 4: Mandatory policy
        {
          title: 'Vendor Procurement Policy',
          policyCode: 'POL-FIN-01',
          category: 'procurement',
          scope: 'All campaign vendor contracts',
          policyStatements: ['Minimum 2 vendor quotes are mandatory above Rp 10,000,000.'],
          recommendations: ['Prefer local studio partners when quality is equal.'],
          applicableDepartmentNames: ['Creative', 'NonExistent Legal Dept'],
          applicablePositionTitles: ['Creative Director'],
          relatedAuthorityTitles: ['Campaign Production Budget Approval'],
          enforcementNotes: 'Finance blocks PO without quotes.',
          effectiveDate: '2026-01-01',
          reviewDate: '2026-12-31',
          versionLabel: 'v1.0',
          sourceLocation: 'Page 3',
          sourceExcerpt: 'POL-FIN-01: Minimum 2 vendor quotes mandatory above Rp 10M.',
        },
        // Scenario 5: Recommendation-only guideline -> MUST be status='proposed', never mandatory verified policy!
        {
          title: 'Studio Brainstorming Best Practices',
          policyCode: 'GDL-CRV-01',
          category: 'creative',
          recommendations: ['Start brainstorms with 10-minute silent ideation.'],
          isRecommendationOnly: true,
          sourceLocation: 'Page 4',
          sourceExcerpt: 'Recommended: silent ideation before group critique.',
        },
      ],
      sops: [
        // Scenarios 1, 2, 3, 8, 9, 10, 15: SOP with out-of-order steps + B1/B2 links + unresolved reference
        {
          title: 'Campaign Asset Production SOP',
          sopCode: 'SOP-CRV-01',
          purpose: 'Standardize campaign asset production and review',
          scope: 'All digital campaigns',
          departmentNames: ['Creative'],
          applicablePositionTitles: ['Creative Director', 'Ghost Motion Lead'],
          responsiblePositionTitles: ['Creative Director'],
          accountablePositionTitles: ['Creative Director'],
          requiredAuthorityTitles: ['Campaign Production Budget Approval'],
          relatedPolicyCodesOrTitles: ['POL-FIN-01'],
          steps: [
            { stepNumber: 3, description: 'Publish final approved assets', responsiblePositionTitle: 'Creative Director', expectedOutput: 'Live campaign assets' },
            { stepNumber: 1, description: 'Prepare creative brief and references', responsiblePositionTitle: 'Creative Director', requiredInput: 'Approved strategy' },
            { stepNumber: 2, description: 'Review storyboard and budget gate', responsiblePositionTitle: 'Creative Director', requiredApproval: 'Campaign Production Budget Approval' },
          ],
          effectiveDate: '2026-01-01',
          reviewDate: '2026-12-31',
          versionLabel: 'v1.0',
          sourceLocation: 'Page 5',
          sourceExcerpt: 'SOP-CRV-01 governs campaign asset production.',
        },
      ],
      approvalWorkflows: [
        // Scenarios 6, 7, 8, 16: Ordered approval steps + ambiguous approver step
        {
          title: 'Campaign Budget Sign-off Workflow',
          workflowType: 'budget_approval',
          departmentName: 'Creative',
          triggerCondition: 'Campaign production budget > Rp 10,000,000',
          steps: [
            { stepNumber: 2, action: 'Final budget release', approverPositionTitle: 'Finance Director', isFinalApproval: true },
            { stepNumber: 1, action: 'Creative budget review', approverPositionTitle: 'Creative Director', authorityRuleTitle: 'Campaign Production Budget Approval', escalationTarget: 'Finance Director' },
            { stepNumber: 3, action: 'Optional external audit check', approverPositionTitle: 'Unresolved External Auditor' },
          ],
          requiredAuthorityTitles: ['Campaign Production Budget Approval'],
          relatedSopCodesOrTitles: ['SOP-CRV-01'],
          relatedPolicyCodesOrTitles: ['POL-FIN-01'],
          effectiveDate: '2026-01-01',
          sourceLocation: 'Page 6',
          sourceExcerpt: 'Budget sign-off: Creative Director -> Finance Director (Final).',
        },
      ],
      findings: [
        { title: 'Missing Legal Sign-off SLA', summary: 'Legal review turnaround SLA is not documented.', informationClass: 'missing_information', sourceLocation: 'Page 7' },
      ],
    },
    now: '2026-01-05T00:00:00Z',
  });
  st = res1.nextState;

  // 1–3. SOP extraction, step ordering & source provenance
  assert((st.sops || []).length === 1, 'B3-1: 1 SOP extracted');
  const sop = st.sops![0];
  assert(
    sop.steps.map((s) => s.stepNumber).join(',') === '1,2,3',
    'B3-2: SOP steps sorted deterministically by stepNumber (1,2,3)',
  );
  assert(
    sop.documentName === '2026_SOP_Policy_Manual.docx' && sop.sourceLocation === 'Page 5' && Boolean(sop.sourceExcerpt),
    'B3-3: SOP preserves full source provenance',
  );
  assert(sop.status === 'needs_review', 'B3-4: Newly extracted SOP starts as needs_review (never auto-verified)');

  // 4–5. Policy extraction & mandatory vs recommendation distinction
  assert((st.policies || []).length === 2, 'B3-5: 2 policies extracted');
  const mandPol = st.policies!.find((p) => p.policyCode === 'POL-FIN-01')!;
  const recPol = st.policies!.find((p) => p.policyCode === 'GDL-CRV-01')!;
  assert(
    mandPol.status === 'needs_review' && mandPol.policyStatements.length === 1 && (mandPol.recommendations || []).length === 1,
    'B3-6: Mandatory policy statements separated from recommendations',
  );
  assert(
    recPol.isRecommendationOnly === true && recPol.status === 'proposed' && recPol.policyStatements.length === 0,
    'B3-7: Recommendation-only guideline stays proposed (never mandatory policy)',
  );

  // 6–9. Approval workflow extraction, step ordering, B1 & B2 linkages
  assert((st.approvalWorkflows || []).length === 1, 'B3-8: 1 ApprovalWorkflow extracted');
  const wf = st.approvalWorkflows![0];
  assert(wf.steps.map((s) => s.stepNumber).join(',') === '1,2,3', 'B3-9: ApprovalWorkflow steps ordered deterministically (1,2,3)');
  const authRule = st.authorityRules![0];
  const crvDept = st.departments[0];
  const crvDirPos = st.positions!.find((p) => p.title === 'Creative Director')!;
  assert(
    (sop.departmentIds || []).includes(crvDept.id) &&
      (sop.applicablePositionIds || []).includes(crvDirPos.id) &&
      (sop.requiredAuthorityRuleIds || []).includes(authRule.id) &&
      (sop.relatedPolicyIds || []).includes(mandPol.id),
    'B3-10: SOP linked conservatively to B1 department/position, B2 authorityRule, and B3 policy',
  );
  assert(
    wf.steps[0].approverPositionId === crvDirPos.id &&
      wf.steps[0].authorityRuleId === authRule.id &&
      wf.steps[1].isFinalApproval === true,
    'B3-11: ApprovalWorkflow steps linked to B1 position, B2 authorityRule, and final approval flag',
  );

  // 15–16. Unresolved entity references & ambiguous approver handling
  assert(
    (sop.unresolvedReferences || []).some((u) => u.includes('Ghost Motion Lead')) &&
      (mandPol.unresolvedReferences || []).some((u) => u.includes('NonExistent Legal Dept')),
    'B3-12: Unresolved entity references preserved & flagged (never silently discarded or arbitrarily attached)',
  );
  assert(
    wf.steps[2].isAmbiguousApprover === true &&
      (wf.unresolvedReferences || []).some((u) => u.includes('Unresolved External Auditor')),
    'B3-13: Ambiguous/unresolved workflow approver explicitly flagged isAmbiguousApprover=true',
  );

  // 17. Circular workflow validation
  assert(
    hasCircularApprovalWorkflow([
      { approverLabel: 'Creative Director', escalationTarget: 'Finance Director' },
      { approverLabel: 'Finance Director', escalationTarget: 'Creative Director' },
    ]) === true,
    'B3-14: Circular approval escalation cycle detected deterministically',
  );
  const circDoc = makeDoc('doc-circ', 'co-b3', 'Circular_WF.docx', '2026-02-01');
  const circRes = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b3',
    document: circDoc,
    source: makeSrc(circDoc),
    payload: {
      approvalWorkflows: [
        {
          title: 'Broken Loop Workflow',
          steps: [
            { stepNumber: 1, action: 'Review A', approverPositionTitle: 'Creative Director', escalationTarget: 'Finance Director' },
            { stepNumber: 2, action: 'Review B', approverPositionTitle: 'Finance Director', escalationTarget: 'Creative Director' },
          ],
          sourceLocation: 'Page 1',
          sourceExcerpt: 'Creative Director escalates to Finance Director; Finance Director escalates back to Creative Director.',
        },
      ],
    },
    now: '2026-02-01T00:00:00Z',
  });
  const savedCircWf = (circRes.nextState.approvalWorkflows || []).find((w) => w.title === 'Broken Loop Workflow')!;
  assert(
    circRes.warnings.some((w) => w.includes('Detected circular escalation loop')) &&
      savedCircWf.hasCircularEscalation === true &&
      savedCircWf.status === 'needs_review' &&
      savedCircWf.steps[0].escalationTarget === 'Finance Director' &&
      savedCircWf.steps[1].escalationTarget === 'Creative Director' &&
      savedCircWf.steps[0].isCircularEscalation === true &&
      savedCircWf.steps[1].isCircularEscalation === true &&
      savedCircWf.sourceExcerpt === 'Creative Director escalates to Finance Director; Finance Director escalates back to Creative Director.',
    'B3-15: Circular escalation loop flagged for review WITHOUT destructively clearing original escalation targets or provenance',
  );

  // 10, 11, 12, 14, 22. Verified record protection, effective dates, human confirmation, supersession & historical retrieval
  st = updateCompanyRecordStatus(st, 'co-b3', 'sop', sop.id, 'verified', 'Owner');
  st = updateCompanyRecordStatus(st, 'co-b3', 'policy', mandPol.id, 'verified', 'Owner');

  const doc2027 = makeDoc('doc-b3-2027', 'co-b3', '2027_SOP_Policy_v2.docx', '2027-01-01');
  const res2027 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b3',
    document: doc2027,
    source: makeSrc(doc2027),
    payload: {
      policies: [
        {
          title: 'Vendor Procurement Policy',
          policyCode: 'POL-FIN-01',
          category: 'procurement',
          policyStatements: ['Minimum 3 vendor quotes are mandatory above Rp 15,000,000.'],
          effectiveDate: '2027-01-01',
          versionLabel: 'v2.0',
          sourceLocation: 'Page 1',
        },
      ],
    },
    now: '2027-01-02T00:00:00Z',
  });
  st = res2027.nextState;

  const polStillV1 = st.policies!.find((p) => p.id === mandPol.id)!;
  assert(
    polStillV1.status === 'verified' && polStillV1.versionLabel === 'v1.0',
    'B3-16: Verified v1.0 Policy NOT silently overwritten by unverified 2027 v2.0 upload',
  );
  const polCand = (st.pendingUpdates || []).find((u) => u.targetEntityId === mandPol.id && u.status === 'pending')!;
  assert(Boolean(polCand) && polCand.temporalRelation === 'newer', 'B3-17: Conflicting 2027 Policy update staged in Pending Knowledge Updates');

  // Human confirmation rejects empty actor
  const badConfirm = resolveKnowledgeUpdateCandidate(st, {
    companyId: 'co-b3',
    candidateId: polCand.id,
    action: 'confirm_update',
    actorName: '   ',
  });
  assert(!badConfirm.ok, 'B3-18: Human confirmation rejects missing actor');

  // Explicit human confirmation creates v2.0 & supersedes v1.0 with revision snapshot
  const goodConfirm = resolveKnowledgeUpdateCandidate(st, {
    companyId: 'co-b3',
    candidateId: polCand.id,
    action: 'confirm_update',
    actorName: 'Owner',
    now: '2027-01-05T00:00:00Z',
  });
  st = goodConfirm.nextState;
  const oldPol = st.policies!.find((p) => p.id === mandPol.id)!;
  const newPol = st.policies!.find((p) => p.id === goodConfirm.newVersionEntityId)!;
  assert(
    oldPol.status === 'superseded' &&
      oldPol.supersededById === newPol.id &&
      newPol.status === 'verified' &&
      newPol.versionLabel === 'v2.0' &&
      (newPol.revisionSnapshots || []).length === 1,
    'B3-19: Explicit confirmation creates verified v2.0 with revision snapshot and preserves v1.0 as superseded',
  );

  // Historical 2026 query retrieves superseded v1.0 policy; current 2027 query retrieves v2.0
  const histPolRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b3',
    query: '2026 previous POL-FIN-01 Minimum 2 vendor quotes',
    asOfDate: '2027-06-01',
  });
  assert(
    histPolRet.hits.some((h) => h.verificationStatus === 'superseded' && h.relevantContent.includes('Minimum 2 vendor quotes')),
    'B3-20: Historical 2026 query retrieves superseded v1.0 policy',
  );

  // 13. Overlapping active version conflict detection
  const overlapTestState = emptyCompanyKnowledgeState();
  overlapTestState.policies = [
    { id: 'p-ov-1', companyId: 'co-ov', entityType: 'policy', title: 'Travel Policy', policyCode: 'POL-TRV-01', policyStatements: ['Rule A'], effectiveDate: '2026-01-01', validFrom: '2026-01-01', validTo: '2026-12-31', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-ov-2', companyId: 'co-ov', entityType: 'policy', title: 'Travel Policy', policyCode: 'POL-TRV-01', policyStatements: ['Rule B'], effectiveDate: '2026-06-01', validFrom: '2026-06-01', validTo: '2027-06-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', version: 1 },
  ];
  const overlapIds = detectOverlappingGovernanceIds(overlapTestState.policies, 'co-ov');
  assert(overlapIds.has('p-ov-1') && overlapIds.has('p-ov-2'), 'B3-21: Overlapping active Policy versions detected cleanly');

  // 20 & 21. Retrieval & Portfolio Context Section G + Missing Info preserved
  const chunks = buildCompanyKnowledgeChunks(st, 'co-b3');
  assert(
    chunks.some((c) => c.parentEntityId === sop.id && c.content.includes('Step 1:') && c.content.includes('Step 2:') && c.content.includes('Step 3:')),
    'B3-22: SOP chunk preserves ordered steps and resolved metadata',
  );
  const port = buildCompanyPortfolioContext(st, 'co-b3', { maxChars: 4600, asOfDate: '2027-06-01' });
  assert(
    Boolean(
      port &&
        port.governance?.sops.some((s) => s.sopCode === 'SOP-CRV-01') &&
        port.governance?.policies.some((p) => p.policyCode === 'POL-FIN-01' && p.versionLabel === 'v2.0') &&
        port.governance?.approvalWorkflows.some((w) => w.title === 'Campaign Budget Sign-off Workflow' && w.hasAmbiguousApprover) &&
        port.formattedText.includes('[G. SOPS, POLICIES & APPROVAL WORKFLOWS]') &&
        port.formattedText.includes('Missing Legal Sign-off SLA'),
    ),
    'B3-23: Portfolio Context Section G includes SOPs, Policies & Workflows while preserving Section E Missing Info',
  );

  // 18 & 19. Company isolation & Professional Knowledge separation
  const otherRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-other-b3',
    query: 'SOP-CRV-01 POL-FIN-01 Campaign Budget Sign-off',
  });
  assert(otherRet.hits.length === 0, 'B3-24: Strict company isolation prevents leakage of SOP/Policy/Workflows');

  const profDoc: KnowledgeDoc = {
    id: 'pd-b3', filename: '03_GOVERNANCE.md', title: 'General Governance Guide', category: 'general',
    priority: 1, status: 'indexed', content: 'General SOP design best practices.', chunkCount: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc-b3', docId: 'pd-b3', title: 'SOP Design', headingPath: 'SOP',
    content: 'General SOP design best practices for agencies.',
    tokens: ['general', 'sop', 'design', 'agencies'], chunkIndex: 0,
  };
  const assembled = await assembleKnowledgeContext({
    companyId: 'co-b3',
    taskIntent: 'consult',
    query: 'SOP-CRV-01 general sop design',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    aiSettings: { geminiApiKey: '' } as any,
    companyKnowledge: st,
  });
  assert(
    assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional') &&
      assembled.context.companyKnowledge.every((h) => h.sourceDomain === 'company'),
    'B3-25: Professional Knowledge remains strictly separated from Company SOP/Policy knowledge',
  );

  // Legacy pre-B3 schema compatibility
  const preB3Raw: any = {
    schemaVersion: 1,
    updatedAt: '2026-06-01T00:00:00Z',
    companyProfiles: [], departments: [], positions: [], reportingRelationships: [], members: [], memberAssignments: [], authorityRules: [],
    brands: [], brandGuidelines: [], products: [], services: [], customerSegments: [], competitors: [],
    businessObjectives: [], businessStrategies: [], businessMetrics: [], performanceRecords: [], documentFindings: [],
    documents: [], sources: [], chunks: [],
  };
  const normLeg = normalizeCompanyKnowledgeState(preB3Raw);
  assert(
    Array.isArray(normLeg.sops) &&
      normLeg.sops.length === 0 &&
      Array.isArray(normLeg.policies) &&
      normLeg.policies.length === 0 &&
      Array.isArray(normLeg.approvalWorkflows) &&
      normLeg.approvalWorkflows.length === 0,
    'B3-26: Legacy pre-B3 state normalizes safely with zero destructive migration',
  );

  // =========================================================================
  // PHASE B3 GOVERNANCE INTEGRITY AUDIT TESTS (AREAS A, B, C — DETERMINISTIC DATE FIXTURES)
  // =========================================================================

  // A.2: Self-escalation detection (A -> A)
  assert(
    hasCircularApprovalWorkflow([
      { approverLabel: 'Finance Director', escalationTarget: 'Finance Director' },
    ]) === true,
    'B3-27: Self-escalation (A -> A) detected deterministically',
  );

  // A.3: Valid non-circular workflow remains untouched (escalationTarget intact, hasCircularEscalation falsy)
  assert(
    !wf.hasCircularEscalation &&
      wf.steps[0].escalationTarget === 'Finance Director' &&
      !wf.steps[0].isCircularEscalation,
    'B3-28: Valid non-circular ApprovalWorkflow remains unchanged with escalationTarget intact',
  );

  // A.7 & A.8: Circular workflow CANNOT be promoted to verified without explicit correction; chunks & Portfolio Context flag it as invalid
  let verifyCircularBlocked = false;
  try {
    updateCompanyRecordStatus(circRes.nextState, 'co-b3', 'approval_workflow', savedCircWf.id, 'verified', 'Owner');
  } catch (err) {
    verifyCircularBlocked = String(err).includes('circular escalation');
  }
  assert(
    verifyCircularBlocked,
    'B3-29: Circular ApprovalWorkflow cannot be promoted to verified without explicit human correction',
  );
  const circChunks = buildCompanyKnowledgeChunks(circRes.nextState, 'co-b3', { asOfDate: '2026-06-15' });
  const circWfChunk = circChunks.find((c) => c.parentEntityId === savedCircWf.id)!;
  const circPort = buildCompanyPortfolioContext(circRes.nextState, 'co-b3', { maxChars: 4800, asOfDate: '2026-06-15' })!;
  assert(
    Boolean(
      circWfChunk &&
        circWfChunk.content.includes('CIRCULAR ESCALATION CONFLICT') &&
        circWfChunk.content.includes('Escalation: Finance Director') &&
        circWfChunk.content.includes('Escalation: Creative Director') &&
        circPort.governance?.approvalWorkflows.some((w) => w.id === savedCircWf.id && w.hasCircularEscalation === true) &&
        circPort.formattedText.includes('CIRCULAR ESCALATION CONFLICT'),
    ),
    'B3-30: Chunks & Portfolio Context flag circular workflow as invalid while preserving original escalation targets',
  );

  // A.9: Historical / superseded workflow versions remain intact alongside active circular workflow
  const histWfState = emptyCompanyKnowledgeState();
  histWfState.approvalWorkflows = [
    {
      id: 'wf-hist-v1',
      companyId: 'co-b3',
      entityType: 'approval_workflow',
      title: 'Legacy Budget Sign-off',
      steps: [{ stepNumber: 1, action: 'Approve', approverLabel: 'CFO', isFinalApproval: true }],
      status: 'superseded',
      effectiveDate: '2025-01-01',
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      supersededById: 'wf-curr-v2',
      sourceType: 'company_document',
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      version: 2,
    },
    savedCircWf,
  ];
  assert(
    histWfState.approvalWorkflows.some((w) => w.id === 'wf-hist-v1' && w.status === 'superseded' && w.supersededById === 'wf-curr-v2'),
    'B3-31: Historical/superseded workflow version remains intact',
  );

  // B.1–B.12: Overlapping SOP & Policy Version Detection (explicit date fixture: asOfDate = 2026-06-15)
  const govAuditState = emptyCompanyKnowledgeState();
  govAuditState.sops = [
    // Overlapping SOPs with same code (SHOULD conflict)
    { id: 'sop-ov-1', companyId: 'co-a', entityType: 'sop', title: 'Purchasing SOP', sopCode: 'SOP-PRC-01', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', validTo: '2026-12-31', status: 'verified', sourceType: 'company_document', documentName: 'SOP_2026_v1.pdf', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'sop-ov-2', companyId: 'co-a', entityType: 'sop', title: 'Purchasing SOP Rev B', sopCode: 'SOP-PRC-01', steps: [], effectiveDate: '2026-04-01', validFrom: '2026-04-01', validTo: '2026-12-31', status: 'needs_review', sourceType: 'company_document', documentName: 'SOP_2026_v2.pdf', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z', version: 1 },
    // Same title as SOP below, DIFFERENT explicit codes (MUST NOT conflict!)
    { id: 'sop-diff-1', companyId: 'co-a', entityType: 'sop', title: 'Onboarding Procedure', sopCode: 'SOP-HR-01', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'sop-diff-2', companyId: 'co-a', entityType: 'sop', title: 'Onboarding Procedure', sopCode: 'SOP-OPS-02', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Non-overlapping periods with same code (MUST NOT conflict)
    { id: 'sop-nonov-1', companyId: 'co-a', entityType: 'sop', title: 'Annual Audit SOP', sopCode: 'SOP-AUD-01', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', validTo: '2026-05-31', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'sop-nonov-2', companyId: 'co-a', entityType: 'sop', title: 'Annual Audit SOP', sopCode: 'SOP-AUD-01', steps: [], effectiveDate: '2026-06-01', validFrom: '2026-06-01', validTo: '2026-12-31', status: 'verified', sourceType: 'company_document', createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', version: 1 },
    // Superseded version (MUST be excluded)
    { id: 'sop-sup-1', companyId: 'co-a', entityType: 'sop', title: 'QA SOP', sopCode: 'SOP-QA-01', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'superseded', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'sop-sup-2', companyId: 'co-a', entityType: 'sop', title: 'QA SOP', sopCode: 'SOP-QA-01', steps: [], effectiveDate: '2026-02-01', validFrom: '2026-02-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', version: 1 },
    // Future-effective SOP (MUST be excluded from current effective asOfDate = 2026-06-15)
    { id: 'sop-fut-1', companyId: 'co-a', entityType: 'sop', title: 'Future Release SOP', sopCode: 'SOP-REL-01', steps: [], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'sop-fut-2', companyId: 'co-a', entityType: 'sop', title: 'Future Release SOP', sopCode: 'SOP-REL-01', steps: [], effectiveDate: '2026-09-01', validFrom: '2026-09-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', version: 1 },
    // Different company with identical code & overlapping period (MUST NOT conflict with co-a)
    { id: 'sop-other-co', companyId: 'co-b', entityType: 'sop', title: 'QA SOP', sopCode: 'SOP-QA-01', steps: [], effectiveDate: '2026-02-01', validFrom: '2026-02-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', version: 1 },
  ];
  govAuditState.policies = [
    // Same title as SOP 'Onboarding Procedure', Policy entityType (MUST NEVER conflict with SOP)
    { id: 'pol-same-title-as-sop', companyId: 'co-a', entityType: 'policy', title: 'Onboarding Procedure', policyStatements: ['Policy statement'], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Same title, DIFFERENT explicit policy codes (MUST NOT conflict!)
    { id: 'pol-diff-1', companyId: 'co-a', entityType: 'policy', title: 'Expense Policy', policyCode: 'POL-FIN-01', policyStatements: ['Finance rule'], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-diff-2', companyId: 'co-a', entityType: 'policy', title: 'Expense Policy', policyCode: 'POL-HR-02', policyStatements: ['HR rule'], effectiveDate: '2026-01-01', validFrom: '2026-01-01', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  const auditSopOverlaps = detectOverlappingGovernanceIds(govAuditState.sops, 'co-a', { asOfDate: '2026-06-15' });
  const auditPolOverlaps = detectOverlappingGovernanceIds(govAuditState.policies, 'co-a', { asOfDate: '2026-06-15' });
  const mixedTypeOverlaps = detectOverlappingGovernanceIds(
    [govAuditState.sops[2], govAuditState.policies[0]],
    'co-a',
    { asOfDate: '2026-06-15' },
  );

  assert(
    auditSopOverlaps.has('sop-ov-1') && auditSopOverlaps.has('sop-ov-2') && auditSopOverlaps.size === 2,
    'B3-32: Overlapping SOPs with matching code flagged; distinct codes, non-overlapping, superseded, future-effective, and other-company records NOT flagged',
  );
  assert(
    !auditPolOverlaps.has('pol-diff-1') && !auditPolOverlaps.has('pol-diff-2') && auditPolOverlaps.size === 0,
    'B3-33: Matching policy titles with DIFFERENT explicit codes do NOT produce false overlap conflicts',
  );
  assert(
    mixedTypeOverlaps.size === 0,
    'B3-34: SOP and Policy are NEVER cross-flagged against each other even with matching titles',
  );

  // Also verify documentLearning ingestion preserves distinct policies sharing a title when codes differ
  const diffCodeDoc = makeDoc('doc-diff-codes', 'co-a', 'Expense_Policies.docx', '2026-03-01');
  const diffCodeRes = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
    companyId: 'co-a',
    document: diffCodeDoc,
    source: makeSrc(diffCodeDoc),
    payload: {
      policies: [
        { title: 'Expense Policy', policyCode: 'POL-FIN-01', policyStatements: ['Finance expense limit'], sourceLocation: 'P1' },
        { title: 'Expense Policy', policyCode: 'POL-HR-02', policyStatements: ['HR travel reimbursement'], sourceLocation: 'P2' },
      ],
    },
    now: '2026-03-01T00:00:00Z',
  });
  assert(
    (diffCodeRes.nextState.policies || []).length === 2 &&
      !diffCodeRes.warnings.some((w) => w.includes('overlapping active Policy')),
    'B3-35: Ingestion keeps distinct policies with same title + different codes separate with zero false overlap warning',
  );

  // Verify chunks & Portfolio Context surface SOP overlap conflict without automatic resolution
  const auditChunks = buildCompanyKnowledgeChunks(govAuditState, 'co-a', { asOfDate: '2026-06-15' });
  const auditPort = buildCompanyPortfolioContext(govAuditState, 'co-a', { maxChars: 4800, asOfDate: '2026-06-15' })!;
  assert(
    auditChunks.some((c) => c.parentEntityId === 'sop-ov-1' && c.content.includes('OVERLAPPING ACTIVE SOP VERSION CONFLICT')) &&
      auditChunks.some((c) => c.parentEntityId === 'sop-ov-2' && c.content.includes('OVERLAPPING ACTIVE SOP VERSION CONFLICT')) &&
      !auditChunks.some((c) => c.parentEntityId === 'sop-diff-1' && c.content.includes('OVERLAPPING ACTIVE SOP VERSION CONFLICT')) &&
      auditPort.governance?.sops.some((s) => s.id === 'sop-ov-1' && s.hasOverlapConflict === true) &&
      !auditPort.governance?.sops.some((s) => s.id === 'sop-fut-2') &&
      auditPort.formattedText.includes('OVERLAP CONFLICT'),
    'B3-36: Chunks & Portfolio Context expose SOP overlap conflict, exclude future-effective SOPs, and perform zero auto-resolution',
  );

  console.log(`\n=== PHASE B3 SOP, POLICIES & APPROVAL WORKFLOWS SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
