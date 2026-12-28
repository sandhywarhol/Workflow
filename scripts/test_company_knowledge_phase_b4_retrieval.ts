/**
 * Phase B4 — Organizational Retrieval & Knowledge Graph Query Deterministic Test Suite
 *
 * Covers all 32 mandatory scenarios with explicit deterministic `asOfDate` fixtures,
 * zero system-clock dependence, zero live Gemini calls, and zero production side effects.
 */
import {
  assembleKnowledgeContext,
  BILINGUAL_ORG_SYNONYMS,
  emptyCompanyKnowledgeState,
  formatCompanyKnowledgePromptBlock,
  normalizeBilingualQuery,
  queryOrganizationalGraph,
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

function buildFixtureState(): CompanyKnowledgeState {
  const st = emptyCompanyKnowledgeState();
  const coA = 'co-b4-alpha';
  const coB = 'co-b4-beta';

  // Departments
  st.departments = [
    {
      id: 'dept-crv',
      companyId: coA,
      entityType: 'department',
      name: 'Creative',
      code: 'DEPT-CRV',
      headPositionId: 'pos-cd',
      responsibilities: ['Brand campaign ideation', 'Visual production'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 1',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'dept-fin',
      companyId: coA,
      entityType: 'department',
      name: 'Finance',
      code: 'DEPT-FIN',
      headPositionId: 'pos-fd',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 2',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    // Other company department (isolation test)
    {
      id: 'dept-beta-crv',
      companyId: coB,
      entityType: 'department',
      name: 'Creative',
      code: 'DEPT-BETA',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-beta',
      documentName: 'Beta_Org.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
  ];

  // Positions
  st.positions = [
    {
      id: 'pos-vp',
      companyId: coA,
      entityType: 'position',
      title: 'VP Marketing',
      aliases: ['Marketing VP'],
      departmentId: 'dept-crv',
      level: 'vp',
      responsibilities: ['Overall marketing strategy'],
      accountabilities: ['Annual revenue growth'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 1',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'pos-cd',
      companyId: coA,
      entityType: 'position',
      title: 'Creative Director',
      aliases: ['Head of Creative', 'CD Lead'],
      departmentId: 'dept-crv',
      level: 'director',
      responsibilities: ['Lead creative concept development', 'Review campaign storyboards'],
      accountabilities: ['Campaign production quality'],
      decisionScope: ['Approve creative concepts'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 1',
      sourceExcerpt: 'Creative Director leads creative concept development and is accountable for campaign production quality.',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'pos-fd',
      companyId: coA,
      entityType: 'position',
      title: 'Finance Director',
      departmentId: 'dept-fin',
      level: 'director',
      responsibilities: ['Budget compliance review'],
      accountabilities: ['Financial controls'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 2',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'pos-ad',
      companyId: coA,
      entityType: 'position',
      title: 'Art Director',
      departmentId: 'dept-crv',
      level: 'manager',
      responsibilities: ['Visual design execution'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 2',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    // Position with ambiguous overlapping reporting line
    {
      id: 'pos-ambig',
      companyId: coA,
      entityType: 'position',
      title: 'Brand Strategist',
      departmentId: 'dept-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    // Future-effective position (must be excluded from current 2026-06-15 queries)
    {
      id: 'pos-future',
      companyId: coA,
      entityType: 'position',
      title: 'Chief AI Officer',
      departmentId: 'dept-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2027',
      documentName: 'Org_Plan_2027.pdf',
      effectiveDate: '2027-01-01',
      validFrom: '2027-01-01',
      createdAt: '2026-01-02T00:00:00Z', // Uploaded in 2026, effective in 2027!
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    // Needs-review & Proposed positions
    {
      id: 'pos-nr',
      companyId: coA,
      entityType: 'position',
      title: 'Motion Designer',
      departmentId: 'dept-crv',
      status: 'needs_review',
      sourceType: 'company_document',
      documentId: 'doc-draft',
      documentName: 'Draft_Roles.docx',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-02-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
      version: 1,
    },
    // Other company position (isolation)
    {
      id: 'pos-beta-cd',
      companyId: coB,
      entityType: 'position',
      title: 'Creative Director',
      departmentId: 'dept-beta-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-beta',
      documentName: 'Beta_Org.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
  ];

  // Canonical ReportingRelationships
  st.reportingRelationships = [
    {
      id: 'rel-cd-vp',
      companyId: coA,
      entityType: 'reporting_relationship',
      subordinatePositionId: 'pos-cd',
      managerPositionId: 'pos-vp',
      relationType: 'solid_line',
      departmentId: 'dept-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 1',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'rel-ad-cd',
      companyId: coA,
      entityType: 'reporting_relationship',
      subordinatePositionId: 'pos-ad',
      managerPositionId: 'pos-cd',
      relationType: 'solid_line',
      departmentId: 'dept-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      sourceLocation: 'Page 2',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    // Overlapping ambiguous solid_line reporting lines for Brand Strategist
    {
      id: 'rel-ambig-1',
      companyId: coA,
      entityType: 'reporting_relationship',
      subordinatePositionId: 'pos-ambig',
      managerPositionId: 'pos-cd',
      relationType: 'solid_line',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026',
      documentName: 'Org_Chart_2026.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
    {
      id: 'rel-ambig-2',
      companyId: coA,
      entityType: 'reporting_relationship',
      subordinatePositionId: 'pos-ambig',
      managerPositionId: 'pos-vp',
      relationType: 'solid_line',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-org-2026-alt',
      documentName: 'Org_Memo_2026.pdf',
      effectiveDate: '2026-02-01',
      validFrom: '2026-02-01',
      createdAt: '2026-02-02T00:00:00Z',
      updatedAt: '2026-02-02T00:00:00Z',
      version: 1,
    },
  ];

  // Members
  st.members = [
    {
      id: 'mem-rina',
      companyId: coA,
      entityType: 'organization_member',
      name: 'Rina Wijaya',
      aliases: ['Rina W.'],
      employeeId: 'EMP-101',
      departmentId: 'dept-crv',
      responsibilities: ['Oversee campaign creative direction'],
      accountabilities: ['Creative deliverable sign-off'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-dir-2026',
      documentName: 'Directory_2026.xlsx',
      sourceLocation: 'Sheet1 Row 4',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-01-03T00:00:00Z',
      version: 1,
    },
    {
      id: 'mem-budi-2025',
      companyId: coA,
      entityType: 'organization_member',
      name: 'Budi Santoso',
      employeeId: 'EMP-050',
      departmentId: 'dept-crv',
      status: 'superseded',
      isHistorical: true,
      supersededById: 'mem-rina',
      sourceType: 'company_document',
      documentId: 'doc-dir-2025',
      documentName: 'Directory_2025.xlsx',
      sourceLocation: 'Sheet1 Row 2',
      effectiveDate: '2025-01-01',
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      createdAt: '2025-01-05T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      version: 2,
    },
    {
      id: 'mem-beta-secret',
      companyId: coB,
      entityType: 'organization_member',
      name: 'Secret Beta Director',
      departmentId: 'dept-beta-crv',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-beta',
      documentName: 'Beta_Org.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
  ];

  // Canonical MemberPositionAssignments
  st.memberAssignments = [
    {
      id: 'asg-rina-cd',
      companyId: coA,
      entityType: 'member_position_assignment',
      memberId: 'mem-rina',
      positionId: 'pos-cd',
      departmentId: 'dept-crv',
      assignmentType: 'primary',
      isPrimary: true,
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-dir-2026',
      documentName: 'Directory_2026.xlsx',
      sourceLocation: 'Sheet1 Row 4',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-01-03T00:00:00Z',
      version: 1,
    },
    // Historical 2025 assignment
    {
      id: 'asg-budi-cd-2025',
      companyId: coA,
      entityType: 'member_position_assignment',
      memberId: 'mem-budi-2025',
      positionId: 'pos-cd',
      departmentId: 'dept-crv',
      assignmentType: 'primary',
      isPrimary: true,
      status: 'superseded',
      isHistorical: true,
      supersededById: 'asg-rina-cd',
      sourceType: 'company_document',
      documentId: 'doc-dir-2025',
      documentName: 'Directory_2025.xlsx',
      sourceLocation: 'Sheet1 Row 2',
      effectiveDate: '2025-01-01',
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      createdAt: '2025-01-05T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      version: 2,
    },
    {
      id: 'asg-beta',
      companyId: coB,
      entityType: 'member_position_assignment',
      memberId: 'mem-beta-secret',
      positionId: 'pos-beta-cd',
      assignmentType: 'primary',
      isPrimary: true,
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-beta',
      documentName: 'Beta_Org.pdf',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
      version: 1,
    },
  ];

  // AuthorityRules
  st.authorityRules = [
    {
      id: 'auth-budget-cd',
      companyId: coA,
      entityType: 'authority_rule',
      title: 'Campaign Production Budget Approval',
      authorityType: 'budget',
      holderPositionId: 'pos-cd',
      departmentId: 'dept-crv',
      scope: 'Campaign production expenses up to Rp 50,000,000',
      minAmount: 0,
      maxAmount: 50000000,
      currency: 'IDR',
      escalationTarget: 'Finance Director',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-auth-2026',
      documentName: 'Authority_Matrix_2026.pdf',
      sourceLocation: 'Table 2',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-04T00:00:00Z',
      updatedAt: '2026-01-04T00:00:00Z',
      version: 1,
    },
  ];

  // Policies (including historical v1.0, current v2.0, and proposed guideline)
  st.policies = [
    {
      id: 'pol-fin-v1',
      companyId: coA,
      entityType: 'policy',
      title: 'Campaign Spending Policy',
      policyCode: 'POL-FIN-01',
      category: 'finance',
      scope: 'All Creative department campaigns',
      policyStatements: ['Campaign spend above Rp 25M requires Finance Director approval.'],
      applicableDepartmentIds: ['dept-crv'],
      versionLabel: 'v1.0',
      status: 'superseded',
      isHistorical: true,
      supersededById: 'pol-fin-v2',
      sourceType: 'company_document',
      documentId: 'doc-pol-2026-v1',
      documentName: 'Finance_Policy_Jan2026.pdf',
      sourceLocation: 'Section 3.1',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      validTo: '2026-03-31',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
      version: 1,
    },
    {
      id: 'pol-fin-v2',
      companyId: coA,
      entityType: 'policy',
      title: 'Campaign Spending Policy',
      policyCode: 'POL-FIN-01',
      category: 'finance',
      scope: 'All Creative department campaigns',
      policyStatements: ['Campaign spend above Rp 50M requires Finance Director approval.'],
      applicableDepartmentIds: ['dept-crv'],
      versionLabel: 'v2.0',
      supersedesId: 'pol-fin-v1',
      revisionSnapshots: [
        { version: 1, recordedAt: '2026-04-01T00:00:00Z', actorName: 'Owner', reason: 'Updated threshold to Rp 50M', snapshot: { versionLabel: 'v1.0' } },
      ],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-pol-2026-v2',
      documentName: 'Finance_Policy_Apr2026.pdf',
      sourceLocation: 'Section 3.1',
      effectiveDate: '2026-04-01',
      validFrom: '2026-04-01',
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
      version: 2,
    },
    {
      id: 'pol-proposed',
      companyId: coA,
      entityType: 'policy',
      title: 'Social Media Tone Guideline',
      policyCode: 'GDL-CRV-01',
      category: 'creative',
      policyStatements: [],
      recommendations: ['Prefer warm editorial visuals'],
      isRecommendationOnly: true,
      applicableDepartmentIds: ['dept-crv'],
      status: 'proposed',
      sourceType: 'company_document',
      documentId: 'doc-gdl',
      documentName: 'Creative_Notes.docx',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-02-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
      version: 1,
    },
  ];

  // SOPs
  st.sops = [
    {
      id: 'sop-crv-01',
      companyId: coA,
      entityType: 'sop',
      title: 'Campaign Asset Production SOP',
      sopCode: 'SOP-CRV-01',
      aliases: ['Asset Production Procedure'],
      purpose: 'Govern creative campaign asset production from brief to release',
      scope: 'All digital campaigns',
      departmentIds: ['dept-crv'],
      applicablePositionIds: ['pos-cd', 'pos-ad'],
      responsiblePositionIds: ['pos-ad'],
      accountablePositionIds: ['pos-cd'],
      requiredAuthorityRuleIds: ['auth-budget-cd'],
      relatedPolicyIds: ['pol-fin-v2'],
      steps: [
        { stepNumber: 1, description: 'Draft creative brief', responsiblePositionId: 'pos-ad' },
        { stepNumber: 2, description: 'Approve production budget and storyboard', responsiblePositionId: 'pos-cd', requiredApproval: 'Campaign Production Budget Approval' },
      ],
      versionLabel: 'v1.0',
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-sop-2026',
      documentName: 'SOP_Manual_2026.docx',
      sourceLocation: 'Page 5',
      sourceExcerpt: 'SOP-CRV-01 governs campaign asset production.',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-05T00:00:00Z',
      updatedAt: '2026-01-05T00:00:00Z',
      version: 1,
    },
  ];

  // ApprovalWorkflows (1 valid + 1 circular loop for safety test)
  st.approvalWorkflows = [
    {
      id: 'wf-budget',
      companyId: coA,
      entityType: 'approval_workflow',
      title: 'Campaign Budget Sign-off Workflow',
      workflowType: 'budget_approval',
      departmentId: 'dept-crv',
      triggerCondition: 'Campaign production budget > Rp 10,000,000',
      steps: [
        { stepNumber: 1, action: 'Creative budget review', approverPositionId: 'pos-cd', authorityRuleId: 'auth-budget-cd', escalationTarget: 'Finance Director' },
        { stepNumber: 2, action: 'Final budget release', approverPositionId: 'pos-fd', isFinalApproval: true },
      ],
      requiredAuthorityRuleIds: ['auth-budget-cd'],
      relatedSopIds: ['sop-crv-01'],
      relatedPolicyIds: ['pol-fin-v2'],
      status: 'verified',
      sourceType: 'company_document',
      documentId: 'doc-sop-2026',
      documentName: 'SOP_Manual_2026.docx',
      sourceLocation: 'Page 6',
      effectiveDate: '2026-01-01',
      validFrom: '2026-01-01',
      createdAt: '2026-01-05T00:00:00Z',
      updatedAt: '2026-01-05T00:00:00Z',
      version: 1,
    },
    {
      id: 'wf-circular',
      companyId: coA,
      entityType: 'approval_workflow',
      title: 'Broken Loop Approval Workflow',
      hasCircularEscalation: true,
      steps: [
        { stepNumber: 1, action: 'Check A', approverLabel: 'Creative Director', escalationTarget: 'Finance Director', isCircularEscalation: true, isAmbiguousApprover: true },
        { stepNumber: 2, action: 'Check B', approverLabel: 'Finance Director', escalationTarget: 'Creative Director', isCircularEscalation: true, isAmbiguousApprover: true },
      ],
      status: 'needs_review',
      sourceType: 'company_document',
      documentId: 'doc-circ',
      documentName: 'Broken_WF.docx',
      effectiveDate: '2026-02-01',
      validFrom: '2026-02-01',
      createdAt: '2026-02-01T00:00:00Z',
      updatedAt: '2026-02-01T00:00:00Z',
      version: 1,
    },
  ];

  return st;
}

async function run(): Promise<void> {
  console.log('\n=== PHASE B4 — ORGANIZATIONAL RETRIEVAL & KNOWLEDGE GRAPH QUERY SUITE ===');
  const st = buildFixtureState();
  const coA = 'co-b4-alpha';
  const asOf = '2026-06-15';

  // 1. Indonesian query normalization
  const nId = normalizeBilingualQuery('Siapa atasan Creative Director dan apa tanggung jawab jabatan tersebut?', { asOfDate: asOf });
  assert(
    nId.detectedConcepts.includes('reporting_line') &&
      nId.detectedConcepts.includes('responsibility') &&
      nId.detectedConcepts.includes('position') &&
      nId.detectedConcepts.includes('member'),
    'B4-01: Indonesian query normalization maps atasan, tanggung jawab, jabatan, siapa',
  );

  // 2. English query normalization
  const nEn = normalizeBilingualQuery('Who is the manager of Creative Director and what is their accountability?', { asOfDate: asOf });
  assert(
    nEn.detectedConcepts.includes('reporting_line') &&
      nEn.detectedConcepts.includes('accountability') &&
      nEn.detectedConcepts.includes('member'),
    'B4-02: English query normalization maps manager, accountability, who',
  );

  // 3. Bilingual synonym mapping dictionary coverage
  assert(
    BILINGUAL_ORG_SYNONYMS.length >= 12 &&
      BILINGUAL_ORG_SYNONYMS.some((e) => e.concept === 'authority' && e.indonesian.includes('kewenangan') && e.english.includes('authority')),
    'B4-03: Controlled bilingual synonym dictionary covers all core ID-EN organizational concepts',
  );

  // 4. Proper-name preservation
  const nProp = normalizeBilingualQuery('Apa tanggung jawab Rina Wijaya di departemen Creative?', { asOfDate: asOf });
  assert(
    nProp.rawQuery.includes('Rina Wijaya') && nProp.normalizedText.includes('rina wijaya'),
    'B4-04: Proper names (Rina Wijaya) are preserved without translation',
  );

  // 5. Document-code preservation
  const nCode = normalizeBilingualQuery('Jelaskan prosedur SOP-CRV-01 dan kebijakan POL-FIN-01', { asOfDate: asOf });
  assert(
    nCode.preservedCodes.includes('SOP-CRV-01') && nCode.preservedCodes.includes('POL-FIN-01'),
    'B4-05: Document codes (SOP-CRV-01, POL-FIN-01) preserved verbatim',
  );

  // 6. Exact entity resolution
  const qExact = queryOrganizationalGraph(st, coA, 'Who is Creative Director?', { asOfDate: asOf });
  assert(
    qExact.resolvedEntities.some((r) => r.entityId === 'pos-cd' && r.matchedBy === 'exact'),
    'B4-06: Exact entity resolution resolves Creative Director',
  );

  // 7. Explicit alias resolution
  const qAlias = queryOrganizationalGraph(st, coA, 'Siapa atasan Head of Creative?', { asOfDate: asOf });
  assert(
    qAlias.resolvedEntities.some((r) => r.entityId === 'pos-cd' && r.matchedBy === 'alias'),
    'B4-07: Explicit alias resolution resolves "Head of Creative" -> Creative Director',
  );

  // 8. Department-to-position traversal
  const qDept = queryOrganizationalGraph(st, coA, 'Which positions belong to department Creative?', { asOfDate: asOf });
  assert(
    qDept.evidence.some((e) => e.entityId === 'dept-crv') &&
      qDept.evidence.some((e) => e.entityId === 'pos-cd' && e.relationshipPath.includes('Department: Creative')) &&
      qDept.evidence.some((e) => e.entityId === 'pos-ad'),
    'B4-08: Department-to-position traversal returns Creative positions with path',
  );

  // 9. Canonical reporting-line traversal (ReportingRelationship ONLY)
  const qRep = queryOrganizationalGraph(st, coA, 'Siapa atasan Creative Director?', { asOfDate: asOf });
  assert(
    qRep.evidence.some(
      (e) =>
        e.entityType === 'reporting_relationship' &&
        e.entityId === 'rel-cd-vp' &&
        e.summary.includes('Creative Director reports to VP Marketing'),
    ),
    'B4-09: Canonical reporting-line traversal resolves Creative Director -> VP Marketing',
  );

  // 10. Member-to-position assignment traversal
  const qMem = queryOrganizationalGraph(st, coA, 'Who holds Creative Director?', { asOfDate: asOf });
  assert(
    qMem.evidence.some(
      (e) =>
        e.entityType === 'member_position_assignment' &&
        e.entityId === 'asg-rina-cd' &&
        e.summary.includes('Rina Wijaya holds position "Creative Director"'),
    ),
    'B4-10: Canonical MemberPositionAssignment traversal resolves Rina Wijaya -> Creative Director',
  );

  // 11. Responsibility retrieval
  const qResp = queryOrganizationalGraph(st, coA, 'Apa tanggung jawab Rina Wijaya?', { asOfDate: asOf });
  assert(
    qResp.evidence.some((e) => e.entityId === 'mem-rina' && e.summary.includes('Oversee campaign creative direction')),
    'B4-11: Responsibility retrieval returns documented responsibilities for Rina Wijaya',
  );

  // 12. Accountability retrieval
  const qAcct = queryOrganizationalGraph(st, coA, 'Who is accountable for campaign production quality?', { asOfDate: asOf });
  assert(
    qAcct.evidence.some((e) => e.entityId === 'pos-cd' && e.summary.includes('Accountabilities: Campaign production quality')),
    'B4-12: Accountability retrieval finds accountable position for campaign production quality',
  );

  // 13. AuthorityRule retrieval
  const qAuth = queryOrganizationalGraph(st, coA, 'What is the budget authority of Creative Director?', { asOfDate: asOf });
  assert(
    qAuth.evidence.some(
      (e) =>
        e.entityType === 'authority_rule' &&
        e.entityId === 'auth-budget-cd' &&
        e.summary.includes('50000000 IDR'),
    ),
    'B4-13: AuthorityRule retrieval returns documented Rp 50M budget authority',
  );

  // 14. SOP retrieval
  const qSop = queryOrganizationalGraph(st, coA, 'Apa langkah prosedur SOP-CRV-01?', { asOfDate: asOf });
  assert(
    qSop.evidence.some(
      (e) => e.entityId === 'sop-crv-01' && e.summary.includes('1. Draft creative brief') && e.summary.includes('2. Approve production budget'),
    ),
    'B4-14: SOP retrieval returns ordered steps for SOP-CRV-01',
  );

  // 15. Policy retrieval
  const qPol = queryOrganizationalGraph(st, coA, 'Which policy applies to Creative department?', { asOfDate: asOf });
  assert(
    qPol.evidence.some((e) => e.entityId === 'pol-fin-v2' && e.summary.includes('Rp 50M')),
    'B4-15: Policy retrieval returns currently active POL-FIN-01 v2.0 for Creative department',
  );

  // 16. ApprovalWorkflow retrieval
  const qWf = queryOrganizationalGraph(st, coA, 'What approval workflow applies to SOP-CRV-01?', { asOfDate: asOf });
  assert(
    qWf.evidence.some(
      (e) =>
        e.entityType === 'approval_workflow' &&
        e.entityId === 'wf-budget' &&
        e.summary.includes('Final budget release -> Finance Director [FINAL]'),
    ),
    'B4-16: ApprovalWorkflow retrieval traverses SOP-CRV-01 -> Campaign Budget Sign-off Workflow',
  );

  // 17. Cross-entity query traversal (SOP + accountable position + reporting line + approval workflow)
  const qCross = queryOrganizationalGraph(
    st,
    coA,
    'For SOP-CRV-01, which position is accountable, who does it report to, and what approval workflow applies?',
    { asOfDate: asOf },
  );
  assert(
    qCross.normalizedQuery.detectedIntents.includes('cross_entity') &&
      qCross.evidence.some((e) => e.entityId === 'sop-crv-01') &&
      qCross.evidence.some((e) => e.entityId === 'pos-cd') &&
      qCross.evidence.some((e) => e.entityId === 'rel-cd-vp') &&
      qCross.evidence.some((e) => e.entityId === 'wf-budget'),
    'B4-17: Cross-entity query traverses SOP -> Accountable Position -> Reporting Line + Approval Workflow',
  );

  // 18. Historical retrieval (2025 position holder & Jan 2026 policy version)
  const qHistMember = queryOrganizationalGraph(st, coA, 'Who held Creative Director in 2025?', { asOfDate: asOf });
  const qHistPol = queryOrganizationalGraph(st, coA, 'Which policy POL-FIN-01 was effective in January 2026?', { asOfDate: asOf });
  assert(
    qHistMember.normalizedQuery.temporalContext.historicalMode === true &&
      qHistMember.evidence.some((e) => e.entityId === 'asg-budi-cd-2025' && e.epistemicStatus === 'verified_historical') &&
      qHistPol.evidence.some((e) => e.entityId === 'pol-fin-v1' && e.summary.includes('Rp 25M')),
    'B4-18: Historical retrieval returns 2025 Budi Santoso assignment & Jan 2026 POL-FIN-01 v1.0',
  );

  // 19. Current effective-date filtering (excludes superseded v1.0 & 2025 holder)
  const qCurrPol = queryOrganizationalGraph(st, coA, 'What is policy POL-FIN-01?', { asOfDate: asOf });
  assert(
    qCurrPol.evidence.some((e) => e.entityId === 'pol-fin-v2' && e.epistemicStatus === 'verified_current') &&
      !qCurrPol.evidence.some((e) => e.entityId === 'pol-fin-v1'),
    'B4-19: Current effective-date filtering returns POL-FIN-01 v2.0 and excludes superseded v1.0',
  );

  // 20. Future-effective exclusion (Chief AI Officer uploaded in 2026, effective 2027-01-01)
  const qFuture = queryOrganizationalGraph(st, coA, 'Who is Chief AI Officer?', { asOfDate: asOf });
  assert(
    !qFuture.evidence.some((e) => e.entityId === 'pos-future'),
    'B4-20: Future-effective position (effectiveDate 2027-01-01, createdAt 2026-01-02) excluded from current 2026-06-15 query',
  );

  // 21. Overlapping relationship ambiguity (Brand Strategist -> CD vs VP Marketing)
  const qAmbig = queryOrganizationalGraph(st, coA, 'Who is the manager of Brand Strategist?', { asOfDate: asOf });
  assert(
    qAmbig.evidence.some((e) => e.epistemicStatus === 'ambiguous' && e.summary.includes('Creative Director vs VP Marketing')) &&
      qAmbig.conflictsAndAmbiguities.length > 0,
    'B4-21: Overlapping active solid-line reporting relationships flagged as ambiguous without arbitrary selection',
  );

  // 22. Needs-review evidence labeling
  const qNr = queryOrganizationalGraph(st, coA, 'What is Motion Designer position?', { asOfDate: asOf });
  assert(
    qNr.evidence.some((e) => e.entityId === 'pos-nr' && e.epistemicStatus === 'needs_review') &&
      qNr.missingInformation.some((m) => m.includes('No verified company evidence')),
    'B4-22: Needs-review record explicitly labeled needs_review (never promoted to verified)',
  );

  // 23. Proposed evidence labeling
  const qProp = queryOrganizationalGraph(st, coA, 'Explain GDL-CRV-01 policy', { asOfDate: asOf });
  assert(
    qProp.evidence.some((e) => e.entityId === 'pol-proposed' && e.epistemicStatus === 'proposed'),
    'B4-23: Proposed recommendation-only policy explicitly labeled proposed',
  );

  // 24. Missing-information handling
  const qMissing = queryOrganizationalGraph(st, coA, 'Siapa atasan Chief Legal Officer?', { asOfDate: asOf });
  assert(
    qMissing.evidence.length === 0 &&
      qMissing.missingInformation.some((m) => m.includes('No documented Company Knowledge evidence')),
    'B4-24: Missing entity returns structured missing-information result without inventing links',
  );

  // 25. Source provenance preservation
  const cdEv = qExact.evidence.find((e) => e.entityId === 'pos-cd')!;
  assert(
    cdEv.provenance.sourceDocumentId === 'doc-org-2026' &&
      cdEv.provenance.documentName === 'Org_Chart_2026.pdf' &&
      cdEv.provenance.sourceLocation === 'Page 1' &&
      Boolean(cdEv.provenance.sourceExcerpt),
    'B4-25: Full source provenance (documentId, documentName, sourceLocation, excerpt) preserved on evidence',
  );

  // 26. Revision history references
  const polV2Ev = qCurrPol.evidence.find((e) => e.entityId === 'pol-fin-v2')!;
  assert(
    polV2Ev.revisionRef?.version === 2 &&
      polV2Ev.revisionRef?.versionLabel === 'v2.0' &&
      polV2Ev.revisionRef?.supersedesId === 'pol-fin-v1' &&
      polV2Ev.revisionRef?.revisionCount === 1,
    'B4-26: Revision history metadata (version, versionLabel, supersedesId, revisionCount) preserved',
  );

  // 27. Company isolation
  const qIso = queryOrganizationalGraph(st, coA, 'Who is Creative Director?', { asOfDate: asOf });
  assert(
    !qIso.evidence.some((e) => e.summary.includes('Secret Beta Director') || e.entityId === 'pos-beta-cd'),
    'B4-27: Strict company isolation prevents cross-company leakage from co-b4-beta',
  );

  // 28. Professional Knowledge separation in assembleKnowledgeContext
  const profDoc: KnowledgeDoc = {
    id: 'pd-b4', filename: '01_ORG.md', title: 'General Org Design', category: 'general',
    priority: 1, status: 'indexed', content: 'General organizational design methodology.', chunkCount: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc-b4', docId: 'pd-b4', title: 'Org Design', headingPath: 'Org',
    content: 'General organizational design methodology for creative teams.',
    tokens: ['general', 'organizational', 'design', 'creative', 'teams'], chunkIndex: 0,
  };
  const assembled = await assembleKnowledgeContext({
    companyId: coA,
    taskIntent: 'consult',
    query: 'Siapa atasan Creative Director dan prosedur SOP-CRV-01?',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    companyKnowledge: st,
    asOfDate: asOf,
    charBudget: 9500,
  });
  const promptBlock = formatCompanyKnowledgePromptBlock(assembled.context);
  assert(
    assembled.context.contextMetadata.organizationalGraphIncluded === true &&
      assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional') &&
      promptBlock.includes('=== ORGANIZATIONAL KNOWLEDGE GRAPH EVIDENCE'),
    'B4-28: Professional Knowledge remains strictly separated while Org Graph Evidence injects into Company prompt block',
  );

  // 29. Retrieval budget handling
  const qTight = queryOrganizationalGraph(st, coA, 'For SOP-CRV-01, who is accountable and what approval workflow applies?', {
    asOfDate: asOf,
    maxChars: 420,
  });
  assert(
    qTight.charCount <= 420 && qTight.formattedBlock.length <= 420,
    'B4-29: Formatted organizational graph block strictly respects maxChars budget',
  );

  // 30. Duplicate evidence suppression (both inside graph query and across BM25 + graph in contextAssembly)
  const evIds = qCross.evidence.map((e) => e.id);
  const bm25ParentIds = new Set(assembled.context.companyKnowledge.map((h) => h.parentEntityId));
  assert(
    new Set(evIds).size === evIds.length &&
      !bm25ParentIds.has('sop-crv-01') &&
      (assembled.context.contextMetadata.deduplicatedCompanyChunks || 0) >= 1,
    'B4-30: Duplicate evidence suppressed within graph query and across BM25/Portfolio/OrgGraph',
  );

  // 31. Circular reporting & circular workflow safety
  const circState = buildFixtureState();
  circState.reportingRelationships!.push({
    id: 'rel-vp-cd-cycle',
    companyId: coA,
    entityType: 'reporting_relationship',
    subordinatePositionId: 'pos-vp',
    managerPositionId: 'pos-cd',
    relationType: 'solid_line',
    status: 'verified',
    sourceType: 'company_document',
    effectiveDate: '2026-01-01',
    validFrom: '2026-01-01',
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    version: 1,
  });
  const qCircRep = queryOrganizationalGraph(circState, coA, 'Who is the manager of Creative Director?', { asOfDate: asOf });
  const qCircWf = queryOrganizationalGraph(st, coA, 'Show Broken Loop Approval Workflow', { asOfDate: asOf });
  assert(
    qCircRep.evidence.some((e) => e.epistemicStatus === 'conflicting' && e.summary.includes('CIRCULAR CHAIN DETECTED')) &&
      qCircWf.evidence.some((e) => e.entityId === 'wf-circular' && e.epistemicStatus === 'conflicting' && e.summary.includes('CIRCULAR ESCALATION CONFLICT')),
    'B4-31: Circular reporting chain terminates safely and circular approval workflow is flagged conflicting',
  );

  // 32. Deterministic output consistency (identical runs produce byte-identical output)
  const run1 = queryOrganizationalGraph(st, coA, 'For SOP-CRV-01, who is accountable and who approves?', { asOfDate: asOf });
  const run2 = queryOrganizationalGraph(st, coA, 'For SOP-CRV-01, who is accountable and who approves?', { asOfDate: asOf });
  assert(
    JSON.stringify(run1) === JSON.stringify(run2),
    'B4-32: Repeated organizational graph queries produce 100% deterministic byte-identical output',
  );

  console.log(`\n=== PHASE B4 ORGANIZATIONAL RETRIEVAL SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
