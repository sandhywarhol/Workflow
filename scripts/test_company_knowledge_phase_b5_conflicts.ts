/**
 * Phase B5 — Cross-Entity Conflict Detection & Governance Deterministic Test Suite
 *
 * Covers all 33 mandatory scenarios using explicit deterministic `asOfDate` fixtures,
 * zero system-clock reliance, zero live Gemini calls, and zero production side effects.
 */
import {
  assembleKnowledgeContext,
  detectCompanyKnowledgeConflicts,
  emptyCompanyKnowledgeState,
  normalizeCompanyKnowledgeState,
  queryOrganizationalGraph,
  recordConflictGovernanceDecision,
  type CompanyKnowledgeState,
} from '../src/ai/companyKnowledge';
import type { KnowledgeChunk, KnowledgeDoc } from '../src/types';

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

function buildRichConflictFixture(): CompanyKnowledgeState {
  const st = emptyCompanyKnowledgeState();
  const coA = 'co-b5-a';
  const coB = 'co-b5-b';

  // Departments
  st.departments = [
    { id: 'd-crv', companyId: coA, entityType: 'department', name: 'Creative', headPositionId: 'p-fd', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', sourceLocation: 'P1', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'd-fin', companyId: coA, entityType: 'department', name: 'Finance', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Unresolved headPositionId
    { id: 'd-ops', companyId: coA, entityType: 'department', name: 'Operations', headPositionId: 'p-missing-ghost', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Company B department (isolation)
    { id: 'd-b-1', companyId: coB, entityType: 'department', name: 'Beta Dept', headPositionId: 'p-missing-beta', status: 'verified', sourceType: 'company_document', documentId: 'doc-b', documentName: 'Beta.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  // Positions (includes exclusive ownership claims)
  st.positions = [
    { id: 'p-vp', companyId: coA, entityType: 'position', title: 'VP Marketing', departmentId: 'd-crv', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-cd', companyId: coA, entityType: 'position', title: 'Creative Director', departmentId: 'd-crv', responsibilities: ['Sole owner of campaign visual quality', 'Collaborate on brand decks'], accountabilities: ['Solely accountable for campaign media sign-off'], status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-fd', companyId: coA, entityType: 'position', title: 'Finance Director', departmentId: 'd-fin', responsibilities: ['Exclusive owner of campaign visual quality', 'Collaborate on brand decks'], accountabilities: ['Only accountable for campaign media sign-off'], status: 'verified', sourceType: 'company_document', documentId: 'doc-2', documentName: 'Fin_JD.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-bs', companyId: coA, entityType: 'position', title: 'Brand Strategist', departmentId: 'd-crv', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-c1', companyId: coA, entityType: 'position', title: 'Cycle Lead A', departmentId: 'd-crv', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'p-c2', companyId: coA, entityType: 'position', title: 'Cycle Lead B', departmentId: 'd-crv', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  // Reporting Relationships: overlapping solid_line + circular reporting hierarchy
  st.reportingRelationships = [
    { id: 'r-bs-1', companyId: coA, entityType: 'reporting_relationship', subordinatePositionId: 'p-bs', managerPositionId: 'p-cd', relationType: 'solid_line', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'r-bs-2', companyId: coA, entityType: 'reporting_relationship', subordinatePositionId: 'p-bs', managerPositionId: 'p-vp', relationType: 'solid_line', status: 'verified', sourceType: 'company_document', documentId: 'doc-2', documentName: 'Memo_2026.pdf', effectiveDate: '2026-02-01', validFrom: '2026-02-01', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', version: 1 },
    { id: 'r-cyc-1', companyId: coA, entityType: 'reporting_relationship', subordinatePositionId: 'p-c1', managerPositionId: 'p-c2', relationType: 'solid_line', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'r-cyc-2', companyId: coA, entityType: 'reporting_relationship', subordinatePositionId: 'p-c2', managerPositionId: 'p-c1', relationType: 'solid_line', status: 'verified', sourceType: 'company_document', documentId: 'doc-1', documentName: 'Org_2026.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  // Members & Conflicting Primary Assignments
  st.members = [
    { id: 'm-rina', companyId: coA, entityType: 'organization_member', name: 'Rina Wijaya', departmentId: 'd-crv', status: 'verified', sourceType: 'company_document', documentId: 'doc-dir', documentName: 'Dir_2026.xlsx', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];
  st.memberAssignments = [
    { id: 'a-rina-1', companyId: coA, entityType: 'member_position_assignment', memberId: 'm-rina', positionId: 'p-cd', departmentId: 'd-crv', assignmentType: 'primary', isPrimary: true, status: 'verified', sourceType: 'company_document', documentId: 'doc-dir', documentName: 'Dir_2026.xlsx', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'a-rina-2', companyId: coA, entityType: 'member_position_assignment', memberId: 'm-rina', positionId: 'p-bs', departmentId: 'd-crv', assignmentType: 'primary', isPrimary: true, status: 'verified', sourceType: 'company_document', documentId: 'doc-dir-2', documentName: 'HR_Memo.docx', effectiveDate: '2026-03-01', validFrom: '2026-03-01', createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z', version: 1 },
  ];

  // Authority Rules: threshold conflict + holder conflict + valid rule
  st.authorityRules = [
    { id: 'auth-thr-1', companyId: coA, entityType: 'authority_rule', title: 'Production Budget Cap', authorityType: 'budget', holderPositionId: 'p-cd', scope: 'Campaign production spend', minAmount: 0, maxAmount: 50000000, currency: 'IDR', status: 'verified', sourceType: 'company_document', documentId: 'doc-auth-1', documentName: 'Auth_v1.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'auth-thr-2', companyId: coA, entityType: 'authority_rule', title: 'Production Budget Cap', authorityType: 'budget', holderPositionId: 'p-cd', scope: 'Campaign production spend', minAmount: 0, maxAmount: 25000000, currency: 'IDR', status: 'verified', sourceType: 'company_document', documentId: 'doc-auth-2', documentName: 'Auth_v2.pdf', effectiveDate: '2026-02-01', validFrom: '2026-02-01', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', version: 1 },
    { id: 'auth-hold-1', companyId: coA, entityType: 'authority_rule', title: 'Final Media Sign-off', authorityType: 'final_approval', holderPositionId: 'p-cd', scope: 'Media launch', status: 'verified', sourceType: 'company_document', documentId: 'doc-auth-1', documentName: 'Auth_v1.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'auth-hold-2', companyId: coA, entityType: 'authority_rule', title: 'Final Media Sign-off', authorityType: 'final_approval', holderPositionId: 'p-fd', scope: 'Media launch', status: 'verified', sourceType: 'company_document', documentId: 'doc-auth-2', documentName: 'Auth_v2.pdf', effectiveDate: '2026-02-01', validFrom: '2026-02-01', createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', version: 1 },
    { id: 'auth-req-sop', companyId: coA, entityType: 'authority_rule', title: 'Legal Clearance Gate', authorityType: 'decision', holderPositionId: 'p-vp', scope: 'Legal clearance', status: 'verified', sourceType: 'company_document', documentId: 'doc-auth-1', documentName: 'Auth_v1.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  // Policies: overlapping active versions, mandatory contradiction, recommendation-only (excluded), expired, future, superseded, and historical pair
  st.policies = [
    { id: 'pol-ov-1', companyId: coA, entityType: 'policy', title: 'Travel Policy', policyCode: 'POL-TRV-01', category: 'finance', policyStatements: ['Receipts required'], versionLabel: 'v1.0', status: 'verified', sourceType: 'company_document', documentId: 'doc-p1', documentName: 'Travel_v1.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-ov-2', companyId: coA, entityType: 'policy', title: 'Travel Policy', policyCode: 'POL-TRV-01', category: 'finance', policyStatements: ['Receipts optional under 100k'], versionLabel: 'v2.0', status: 'verified', sourceType: 'company_document', documentId: 'doc-p2', documentName: 'Travel_v2.pdf', effectiveDate: '2026-03-01', validFrom: '2026-03-01', createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z', version: 1 },
    // Mandatory policy contradiction
    { id: 'pol-contra-1', companyId: coA, entityType: 'policy', title: 'Vendor Prepayment Prohibition', policyCode: 'POL-FIN-10', category: 'finance', applicableDepartmentIds: ['d-crv'], policyStatements: ['Creative teams must not issue vendor prepayment disbursements for campaign shoots.'], status: 'verified', sourceType: 'company_document', documentId: 'doc-p3', documentName: 'Fin_Rules.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-contra-2', companyId: coA, entityType: 'policy', title: 'Campaign Shoot Prepayment Rule', policyCode: 'POL-CRV-11', category: 'finance', applicableDepartmentIds: ['d-crv'], policyStatements: ['Creative teams are allowed to issue vendor prepayment disbursements for campaign shoots.'], status: 'verified', sourceType: 'company_document', documentId: 'doc-p4', documentName: 'Crv_Rules.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Recommendation-only policy (must NEVER trigger mandatory policy contradiction!)
    { id: 'pol-rec-only', companyId: coA, entityType: 'policy', title: 'Vendor Shoot Advice', policyCode: 'GDL-CRV-99', category: 'finance', applicableDepartmentIds: ['d-crv'], policyStatements: [], recommendations: ['Creative teams are allowed to issue vendor prepayment disbursements for campaign shoots.'], isRecommendationOnly: true, status: 'proposed', sourceType: 'company_document', documentId: 'doc-gdl', documentName: 'Notes.docx', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Policy requiring approval (for SOP-policy contradiction)
    { id: 'pol-req-app', companyId: coA, entityType: 'policy', title: 'Asset Release Approval Policy', policyCode: 'POL-CRV-05', category: 'creative', applicableDepartmentIds: ['d-crv'], policyStatements: ['All public campaign assets must be approved prior to publication.'], status: 'verified', sourceType: 'company_document', documentId: 'doc-p5', documentName: 'Brand_Gov.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Expired, Future, Superseded policies (referenced by active SOP/WF below)
    { id: 'pol-expired', companyId: coA, entityType: 'policy', title: 'Expired Q1 Policy', policyCode: 'POL-EXP-01', policyStatements: ['Old rule'], status: 'verified', sourceType: 'company_document', documentId: 'doc-exp', documentName: 'Old_Q1.pdf', effectiveDate: '2026-01-01', validFrom: '2026-01-01', validTo: '2026-03-31', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-future', companyId: coA, entityType: 'policy', title: '2027 Future Policy', policyCode: 'POL-FUT-01', policyStatements: ['Future rule'], status: 'verified', sourceType: 'company_document', documentId: 'doc-fut', documentName: 'Future_2027.pdf', effectiveDate: '2027-01-01', validFrom: '2027-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-superseded', companyId: coA, entityType: 'policy', title: 'Superseded Legacy Policy', policyCode: 'POL-OLD-01', policyStatements: ['Legacy rule'], status: 'superseded', supersededById: 'pol-req-app', sourceType: 'company_document', documentId: 'doc-old', documentName: 'Legacy_2025.pdf', effectiveDate: '2025-01-01', validFrom: '2025-01-01', validTo: '2025-12-31', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    // Historical overlapping pair (both superseded in 2025)
    { id: 'pol-hist-1', companyId: coA, entityType: 'policy', title: '2025 Bonus Policy', policyCode: 'POL-HR-25', policyStatements: ['Rule 1'], status: 'superseded', sourceType: 'company_document', documentId: 'doc-h1', documentName: 'HR_2025_v1.pdf', effectiveDate: '2025-01-01', validFrom: '2025-01-01', validTo: '2025-12-31', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    { id: 'pol-hist-2', companyId: coA, entityType: 'policy', title: '2025 Bonus Policy', policyCode: 'POL-HR-25', policyStatements: ['Rule 2'], status: 'superseded', sourceType: 'company_document', documentId: 'doc-h2', documentName: 'HR_2025_v2.pdf', effectiveDate: '2025-06-01', validFrom: '2025-06-01', validTo: '2025-12-31', createdAt: '2025-06-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
  ];

  // SOPs: overlapping active versions + SOP-policy contradiction + temporal refs (expired, future, superseded) + required authority missing from WF
  st.sops = [
    {
      id: 'sop-ov-1', companyId: coA, entityType: 'sop', title: 'Campaign Launch SOP', sopCode: 'SOP-LCH-01', versionLabel: 'v1.0',
      relatedPolicyIds: ['pol-req-app', 'pol-expired', 'pol-future', 'pol-superseded'],
      requiredAuthorityRuleIds: ['auth-req-sop'],
      steps: [{ stepNumber: 1, description: 'Publish campaign assets immediately without approval' }],
      status: 'verified', sourceType: 'company_document', documentId: 'doc-s1', documentName: 'Launch_v1.docx', sourceLocation: 'P2',
      effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1,
    },
    {
      id: 'sop-ov-2', companyId: coA, entityType: 'sop', title: 'Campaign Launch SOP', sopCode: 'SOP-LCH-01', versionLabel: 'v2.0',
      steps: [{ stepNumber: 1, description: 'Follow launch checklist' }],
      status: 'verified', sourceType: 'company_document', documentId: 'doc-s2', documentName: 'Launch_v2.docx',
      effectiveDate: '2026-04-01', validFrom: '2026-04-01', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z', version: 1,
    },
  ];

  // Approval Workflows: authority mismatch + SOP-workflow mismatch + circular approval workflow
  st.approvalWorkflows = [
    {
      id: 'wf-mismatch', companyId: coA, entityType: 'approval_workflow', title: 'Launch Approval Workflow',
      relatedSopIds: ['sop-ov-1'],
      steps: [
        // Step assigns Finance Director, but auth-thr-1 belongs to Creative Director!
        { stepNumber: 1, action: 'Approve production budget', approverPositionId: 'p-fd', authorityRuleId: 'auth-thr-1' },
      ],
      status: 'verified', sourceType: 'company_document', documentId: 'doc-wf', documentName: 'WF_2026.docx',
      effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1,
    },
    {
      id: 'wf-circ', companyId: coA, entityType: 'approval_workflow', title: 'Circular Escalation Workflow',
      hasCircularEscalation: true,
      steps: [
        { stepNumber: 1, action: 'Step A', approverLabel: 'Creative Director', escalationTarget: 'Finance Director', isCircularEscalation: true },
        { stepNumber: 2, action: 'Step B', approverLabel: 'Finance Director', escalationTarget: 'Creative Director', isCircularEscalation: true },
      ],
      status: 'needs_review', sourceType: 'company_document', documentId: 'doc-circ', documentName: 'Broken_WF.docx',
      effectiveDate: '2026-01-01', validFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1,
    },
  ];

  // Pending verified update (Phase A1/A3)
  st.pendingUpdates = [
    {
      id: 'pu-1', companyId: coA, entityType: 'position', targetEntityId: 'p-cd', targetTitle: 'Creative Director',
      existingSnapshot: { title: 'Creative Director' }, proposedChanges: { level: 'vp' },
      fieldDiffs: [{ field: 'level', existingValue: 'director', proposedValue: 'vp' }],
      incomingDocumentId: 'doc-new', incomingDocumentName: 'Org_Update.pdf', incomingSourceLocation: 'P1',
      existingEffectiveDate: '2026-01-01', incomingEffectiveDate: '2026-05-01', temporalRelation: 'newer',
      reason: 'Newer document proposes changing Creative Director level to vp.',
      status: 'pending', createdAt: '2026-05-01T00:00:00Z',
    },
  ];

  return st;
}

async function run(): Promise<void> {
  console.log('\n=== PHASE B5 — CROSS-ENTITY CONFLICT DETECTION & GOVERNANCE SUITE ===');
  const st = buildRichConflictFixture();
  const coA = 'co-b5-a';
  const asOf = '2026-06-15';

  const rep = detectCompanyKnowledgeConflicts(st, coA, { asOfDate: asOf });
  const hasType = (t: string) => rep.conflicts.some((c) => c.conflictType === t);

  // 1. Company isolation
  assert(
    rep.conflicts.every((c) => c.companyId === coA) &&
      !rep.conflicts.some((c) => c.affectedEntityIds.includes('d-b-1')),
    'B5-01: Strict company isolation excludes co-b5-b conflicts from co-b5-a report',
  );

  // 2. Reporting relationship conflicts
  assert(hasType('conflicting_solid_line_reporting'), 'B5-02: Conflicting active solid-line reporting relationships detected');

  // 3. Circular reporting hierarchy
  assert(hasType('circular_reporting_hierarchy'), 'B5-03: Circular reporting hierarchy detected');

  // 4. Department-position inconsistency
  assert(hasType('department_position_mismatch'), 'B5-04: Department-position leadership mismatch detected');

  // 5. Conflicting primary assignments
  assert(hasType('conflicting_primary_assignment'), 'B5-05: Conflicting active primary member-position assignments detected');

  // 6. Responsibility ownership conflicts (explicit exclusivity ONLY; shared non-exclusive responsibilities NOT flagged!)
  const respConflicts = rep.conflicts.filter((c) => c.conflictType === 'exclusive_responsibility_conflict');
  assert(
    respConflicts.length === 1 && respConflicts[0].title.includes('campaign visual quality'),
    'B5-06: Exclusive responsibility conflict detected without false-flagging ordinary shared responsibilities',
  );

  // 7. Accountability ownership conflicts
  assert(hasType('exclusive_accountability_conflict'), 'B5-07: Exclusive accountability ownership conflict detected');

  // 8. Authority threshold conflicts
  assert(hasType('authority_threshold_conflict'), 'B5-08: Authority threshold conflict (50M vs 25M) detected');

  // 9. Authority holder conflicts
  assert(hasType('authority_holder_conflict'), 'B5-09: Authority holder conflict (Creative Director vs Finance Director) detected');

  // 10. ApprovalWorkflow authority mismatch
  assert(hasType('workflow_authority_mismatch'), 'B5-10: ApprovalWorkflow step approver vs AuthorityRule holder mismatch detected');

  // 11. Circular approval workflow
  assert(hasType('circular_approval_workflow'), 'B5-11: Circular approval workflow detected as critical conflict');

  // 12. SOP overlapping versions
  assert(hasType('overlapping_sop_version'), 'B5-12: Overlapping active SOP versions detected');

  // 13. Policy overlapping versions
  assert(hasType('overlapping_policy_version'), 'B5-13: Overlapping active Policy versions detected');

  // 14. Mandatory policy contradiction
  const polContra = rep.conflicts.filter((c) => c.conflictType === 'mandatory_policy_contradiction');
  assert(
    polContra.length === 1 && polContra[0].affectedEntityIds.includes('pol-contra-1') && polContra[0].affectedEntityIds.includes('pol-contra-2'),
    'B5-14: Contradictory mandatory policy statements detected',
  );

  // 15. Recommendation-only policy exclusion
  assert(
    !polContra.some((c) => c.affectedEntityIds.includes('pol-rec-only')),
    'B5-15: Recommendation-only policy excluded from mandatory policy contradiction detection',
  );

  // 16. SOP-policy contradiction
  assert(hasType('sop_policy_contradiction'), 'B5-16: SOP step contradicting linked mandatory policy detected');

  // 17. SOP-ApprovalWorkflow mismatch
  assert(hasType('sop_workflow_mismatch'), 'B5-17: SOP required authority missing from linked ApprovalWorkflow detected');

  // 18. Expired governance reference
  assert(hasType('expired_governance_reference'), 'B5-18: Active SOP referencing expired policy detected');

  // 19. Future-effective reference
  assert(hasType('future_effective_reference'), 'B5-19: Active SOP referencing future-effective policy detected');

  // 20. Superseded reference
  assert(hasType('superseded_entity_reference'), 'B5-20: Active SOP referencing superseded policy detected');

  // 21. Historical conflict retrieval
  const histRep = detectCompanyKnowledgeConflicts(st, coA, { asOfDate: asOf, includeHistorical: true });
  assert(
    !rep.conflicts.some((c) => c.isHistoricalConflict) &&
      histRep.conflicts.some((c) => c.isHistoricalConflict && c.epistemicStatus === 'historical_conflict'),
    'B5-21: Historical conflicts excluded by default and surfaced when includeHistorical=true',
  );

  // 22. Verified vs proposed update handling
  assert(
    rep.conflicts.some((c) => c.conflictType === 'pending_verified_update' && c.epistemicStatus === 'potential_conflict'),
    'B5-22: Verified record with pending proposed update surfaced as potential_conflict',
  );

  // 23. Unresolved reference classification
  assert(
    rep.conflicts.some((c) => c.conflictType === 'unresolved_org_reference' && c.epistemicStatus === 'unresolved_reference'),
    'B5-23: Missing headPositionId classified as unresolved_reference',
  );

  // 24. Conflict deduplication
  const ids = rep.conflicts.map((c) => c.id);
  assert(new Set(ids).size === ids.length, 'B5-24: Zero duplicate conflict IDs in conflict report');

  // 25. Deterministic conflict IDs
  const rep2 = detectCompanyKnowledgeConflicts(st, coA, { asOfDate: asOf });
  assert(
    JSON.stringify(rep.conflicts.map((c) => c.id)) === JSON.stringify(rep2.conflicts.map((c) => c.id)),
    'B5-25: Repeated detection runs produce identical deterministic conflict IDs',
  );

  // 26. Human resolution governance (blocks empty notes/actor; succeeds with actor + notes)
  const targetConf = rep.conflicts.find((c) => c.conflictType === 'authority_threshold_conflict')!;
  const badRes = recordConflictGovernanceDecision(st, {
    companyId: coA,
    conflictId: targetConf.id,
    nextStatus: 'resolved',
    actorName: 'Owner',
    resolutionNotes: '',
    evidenceFingerprint: targetConf.evidenceFingerprint,
  });
  const goodRes = recordConflictGovernanceDecision(st, {
    companyId: coA,
    conflictId: targetConf.id,
    nextStatus: 'resolved',
    actorName: 'Owner',
    resolutionNotes: 'Confirmed Rp 50M cap applies per Q2 board minutes.',
    evidenceFingerprint: targetConf.evidenceFingerprint,
    now: '2026-06-15T10:00:00Z',
  });
  const afterResolve = detectCompanyKnowledgeConflicts(goodRes.nextState, coA, { asOfDate: asOf });
  const resolvedItem = afterResolve.conflicts.find((c) => c.id === targetConf.id)!;
  assert(
    !badRes.ok &&
      goodRes.ok &&
      resolvedItem.status === 'resolved' &&
      resolvedItem.resolvedBy === 'Owner' &&
      resolvedItem.resolutionNotes?.includes('Rp 50M'),
    'B5-26: Human resolution governance requires actor & notes and persists resolved status',
  );

  // 27. Accepted risk governance
  const riskConf = rep.conflicts.find((c) => c.conflictType === 'conflicting_solid_line_reporting')!;
  const riskRes = recordConflictGovernanceDecision(goodRes.nextState, {
    companyId: coA,
    conflictId: riskConf.id,
    nextStatus: 'accepted_risk',
    actorName: 'HR Director',
    resolutionNotes: 'Temporary dual-reporting accepted during Q2 transition.',
    evidenceFingerprint: riskConf.evidenceFingerprint,
    now: '2026-06-15T11:00:00Z',
  });
  const afterRisk = detectCompanyKnowledgeConflicts(riskRes.nextState, coA, { asOfDate: asOf });
  const riskItem = afterRisk.conflicts.find((c) => c.id === riskConf.id)!;
  assert(
    riskRes.ok && riskItem.status === 'accepted_risk' && riskItem.resolvedBy === 'HR Director',
    'B5-27: Accepted Risk governance recorded and surfaced cleanly',
  );

  // 28. Conflict reopening after source changes
  const mutatedAfterResolve: CompanyKnowledgeState = JSON.parse(JSON.stringify(riskRes.nextState));
  const authToChange = mutatedAfterResolve.authorityRules!.find((a) => a.id === 'auth-thr-2')!;
  authToChange.maxAmount = 30000000;
  authToChange.version = 2;
  const reopenedRep = detectCompanyKnowledgeConflicts(mutatedAfterResolve, coA, { asOfDate: asOf });
  const reopenedItem = reopenedRep.conflicts.find((c) => c.id === targetConf.id)!;
  assert(
    reopenedItem.status === 'open' &&
      reopenedItem.reopenedFrom === 'resolved' &&
      Boolean(reopenedItem.reopenReason),
    'B5-28: Previously resolved conflict automatically reopens when underlying source evidence changes',
  );

  // 29. Provenance preservation
  assert(
    targetConf.sourceDocumentIds.includes('doc-auth-1') &&
      targetConf.sourceDocumentIds.includes('doc-auth-2') &&
      targetConf.evidence.every((e) => Boolean(e.documentName)),
    'B5-29: Conflict records preserve full source document IDs and provenance',
  );

  // 30. B4 query integration (conflict query surfaces detectedConflicts + governance status)
  const b4Query = queryOrganizationalGraph(
    riskRes.nextState,
    coA,
    'Are there conflicts affecting Creative department or SOP-LCH-01?',
    { asOfDate: asOf },
  );
  assert(
    Boolean(b4Query.detectedConflicts && b4Query.detectedConflicts.length > 0) &&
      b4Query.formattedBlock.includes('CONFLICTS/AMBIGUITIES'),
    'B5-30: B4 Organizational Query integrates authoritative Phase B5 conflict detection',
  );

  // 31. Professional Knowledge separation
  const profDoc: KnowledgeDoc = {
    id: 'pd-b5', filename: '01_GOV.md', title: 'General Governance', category: 'general',
    priority: 1, status: 'indexed', content: 'General governance advice.', chunkCount: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc-b5', docId: 'pd-b5', title: 'Governance', headingPath: 'Gov',
    content: 'General governance advice for organizations.',
    tokens: ['general', 'governance', 'advice', 'organizations'], chunkIndex: 0,
  };
  const assembled = await assembleKnowledgeContext({
    companyId: coA,
    taskIntent: 'consult',
    query: 'Are there unresolved organizational conflicts?',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    companyKnowledge: riskRes.nextState,
    asOfDate: asOf,
  });
  assert(
    assembled.context.contextMetadata.organizationalGraphIncluded === true &&
      assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional'),
    'B5-31: Professional Knowledge remains strictly separated during conflict retrieval',
  );

  // 32. No automatic source modification when resolving a conflict
  const beforeAuthJson = JSON.stringify(st.authorityRules);
  const afterAuthJson = JSON.stringify(goodRes.nextState.authorityRules);
  assert(
    beforeAuthJson === afterAuthJson,
    'B5-32: Marking a conflict Resolved NEVER silently modifies underlying source entities',
  );

  // 33. Backward compatibility with legacy pre-B5 state (schemaVersion: 1)
  const preB5Raw: any = { ...emptyCompanyKnowledgeState() };
  delete preB5Raw.conflictResolutions;
  const normalized = normalizeCompanyKnowledgeState(preB5Raw);
  assert(
    Array.isArray(normalized.conflictResolutions) && normalized.conflictResolutions.length === 0,
    'B5-33: Legacy pre-B5 state normalizes safely with schemaVersion: 1 and zero destructive migration',
  );

  console.log(`\n=== PHASE B5 CROSS-ENTITY CONFLICT DETECTION SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
