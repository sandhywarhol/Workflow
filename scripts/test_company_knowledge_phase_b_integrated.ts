/**
 * Phase A–B5 Cumulative Cross-Phase Integration Verification Suite
 *
 * Independent end-to-end integration test verifying that:
 *   Phase A (Lifecycle, Temporal Validity, Verified Protection, Pending Updates, Supersession)
 * + Phase B1 (Departments, Positions, Canonical ReportingRelationship)
 * + Phase B2 (Members, Canonical MemberPositionAssignment, AuthorityRule)
 * + Phase B3 (SOPs, Policies, ApprovalWorkflows, Circular & Overlap Integrity)
 * + Phase B4 (Bilingual Organizational Knowledge Graph Query & Context Assembly)
 * + Phase B5 (Cross-Entity Conflict Detection, Human Governance & Auto-Reopen)
 * operate cohesively as one unified system with zero duplicated sources of truth.
 */
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildFlowCKnowledgeAttribution,
  detectCompanyKnowledgeConflicts,
  emptyCompanyKnowledgeState,
  formatCompanyKnowledgePromptBlock,
  queryOrganizationalGraph,
  recordConflictGovernanceDecision,
  resolveKnowledgeUpdateCandidate,
  updateCompanyRecordStatus,
  type CompanyDocument,
  type CompanyKnowledgeSource,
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

function makeDoc(id: string, companyId: string, fileName: string, effectiveDate: string): CompanyDocument {
  return {
    id,
    companyId,
    entityType: 'company_document',
    fileName,
    fileType: 'docx',
    rawText: `${fileName} content`,
    effectiveDate,
    validFrom: effectiveDate,
    status: 'verified',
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
    title: doc.fileName,
    documentId: doc.id,
    effectiveDate: doc.effectiveDate,
    validFrom: doc.validFrom,
    status: 'verified',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    version: 1,
  };
}

async function run(): Promise<void> {
  console.log('\n=== PHASE A–B5 CUMULATIVE CROSS-PHASE INTEGRATION SUITE ===');
  const coId = 'co-int-alpha';
  const otherCoId = 'co-int-beta';
  let st = emptyCompanyKnowledgeState();

  // 1. Ingest v1 (2025-01-01) covering B1 + B2 + B3 entities
  const doc2025 = makeDoc('doc-2025', coId, 'Handbook_2025.docx', '2025-01-01');
  const ing1 = applyExtractedKnowledgeToState(st, {
    companyId: coId,
    document: doc2025,
    source: makeSrc(doc2025),
    payload: {
      departments: [{ name: 'Creative', code: 'CRV', headPositionTitle: 'Creative Director', sourceLocation: 'P1' }],
      positions: [
        { title: 'VP Marketing', departmentName: 'Creative', level: 'vp', sourceLocation: 'P1' },
        { title: 'Creative Director', aliases: ['Head of Creative'], departmentName: 'Creative', level: 'director', reportsToPositionTitle: 'VP Marketing', accountabilities: ['Campaign production quality'], sourceLocation: 'P1' },
        { title: 'Finance Director', departmentName: 'Creative', level: 'director', sourceLocation: 'P1' },
      ],
      members: [
        { name: 'Rina Wijaya', role: 'Creative Director', departmentName: 'Creative', sourceLocation: 'P2' },
      ],
      memberAssignments: [
        { memberName: 'Rina Wijaya', positionTitle: 'Creative Director', departmentName: 'Creative', assignmentType: 'primary', isPrimary: true, sourceLocation: 'P2' },
      ],
      authorityRules: [
        { title: 'Campaign Production Budget Approval', authorityType: 'budget', holderPositionTitle: 'Creative Director', scope: 'Campaign production spend', minAmount: 0, maxAmount: 25000000, currency: 'IDR', escalationTarget: 'Finance Director', sourceLocation: 'P3' },
      ],
      policies: [
        { title: 'Campaign Spending Policy', policyCode: 'POL-FIN-01', category: 'finance', applicableDepartmentNames: ['Creative'], policyStatements: ['Campaign spend above Rp 25M must be approved by Finance Director.'], versionLabel: 'v1.0', effectiveDate: '2025-01-01', sourceLocation: 'P4' },
      ],
      sops: [
        {
          title: 'Campaign Asset Production SOP', sopCode: 'SOP-CRV-01', departmentNames: ['Creative'],
          applicablePositionTitles: ['Creative Director'], accountablePositionTitles: ['Creative Director'],
          requiredAuthorityTitles: ['Campaign Production Budget Approval'], relatedPolicyCodesOrTitles: ['POL-FIN-01'],
          steps: [{ stepNumber: 1, description: 'Prepare brief and obtain budget approval', responsiblePositionTitle: 'Creative Director' }],
          versionLabel: 'v1.0', effectiveDate: '2025-01-01', sourceLocation: 'P5',
        },
      ],
      approvalWorkflows: [
        {
          title: 'Campaign Budget Sign-off Workflow', workflowType: 'budget_approval', departmentName: 'Creative',
          triggerCondition: 'Budget > Rp 10M',
          steps: [
            { stepNumber: 1, action: 'Creative budget check', approverPositionTitle: 'Creative Director', authorityRuleTitle: 'Campaign Production Budget Approval', escalationTarget: 'Finance Director' },
            { stepNumber: 2, action: 'Final release', approverPositionTitle: 'Finance Director', isFinalApproval: true },
          ],
          requiredAuthorityTitles: ['Campaign Production Budget Approval'],
          relatedSopCodesOrTitles: ['SOP-CRV-01'],
          relatedPolicyCodesOrTitles: ['POL-FIN-01'],
          effectiveDate: '2025-01-01',
          sourceLocation: 'P6',
        },
      ],
    },
    now: '2025-01-05T00:00:00Z',
  });
  st = ing1.nextState;

  // Verify all initial records via explicit human governance
  for (const d of st.departments) st = updateCompanyRecordStatus(st, coId, 'department', d.id, 'verified', 'Owner');
  for (const p of st.positions || []) st = updateCompanyRecordStatus(st, coId, 'position', p.id, 'verified', 'Owner');
  for (const r of st.reportingRelationships || []) st = updateCompanyRecordStatus(st, coId, 'reporting_relationship', r.id, 'verified', 'Owner');
  for (const m of st.members) st = updateCompanyRecordStatus(st, coId, 'organization_member', m.id, 'verified', 'Owner');
  for (const a of st.memberAssignments || []) st = updateCompanyRecordStatus(st, coId, 'member_position_assignment', a.id, 'verified', 'Owner');
  for (const ar of st.authorityRules || []) st = updateCompanyRecordStatus(st, coId, 'authority_rule', ar.id, 'verified', 'Owner');
  for (const pol of st.policies || []) st = updateCompanyRecordStatus(st, coId, 'policy', pol.id, 'verified', 'Owner');
  for (const s of st.sops || []) st = updateCompanyRecordStatus(st, coId, 'sop', s.id, 'verified', 'Owner');
  for (const w of st.approvalWorkflows || []) st = updateCompanyRecordStatus(st, coId, 'approval_workflow', w.id, 'verified', 'Owner');

  assert(
    (st.reportingRelationships || []).length === 1 &&
      (st.memberAssignments || []).length === 1 &&
      (st.authorityRules || []).length === 1 &&
      (st.policies || []).length === 1 &&
      (st.sops || []).length === 1 &&
      (st.approvalWorkflows || []).length === 1,
    'INT-01: Unified B1–B3 ingestion + explicit human verification establishes canonical entities',
  );

  // 2. Phase A verified-record protection: ingest newer 2026-04-01 policy revision -> must STAGE pendingUpdate, NOT overwrite
  const doc2026 = makeDoc('doc-2026', coId, 'Policy_Update_2026.docx', '2026-04-01');
  const ing2 = applyExtractedKnowledgeToState(st, {
    companyId: coId,
    document: doc2026,
    source: makeSrc(doc2026),
    payload: {
      policies: [
        {
          title: 'Campaign Spending Policy', policyCode: 'POL-FIN-01', category: 'finance',
          applicableDepartmentNames: ['Creative'],
          policyStatements: ['Campaign spend above Rp 50M must be approved by Finance Director.'],
          versionLabel: 'v2.0', effectiveDate: '2026-04-01', sourceLocation: 'P1',
        },
      ],
    },
    now: '2026-04-02T00:00:00Z',
  });
  st = ing2.nextState;
  const pendingPolCand = (st.pendingUpdates || []).find((u) => u.entityType === 'policy' && u.status === 'pending');
  assert(
    Boolean(pendingPolCand) &&
      st.policies!.find((p) => p.policyCode === 'POL-FIN-01' && p.status === 'verified')!.policyStatements[0].includes('Rp 25M'),
    'INT-02: Newer 2026 policy update stages Pending Update without overwriting verified 2025 policy',
  );

  // 3. Phase B5 detects pending_verified_update BEFORE confirmation
  const preConfirmConflicts = detectCompanyKnowledgeConflicts(st, coId, { asOfDate: '2026-06-15' });
  assert(
    preConfirmConflicts.conflicts.some((c) => c.conflictType === 'pending_verified_update' && c.epistemicStatus === 'potential_conflict'),
    'INT-03: Phase B5 conflict engine surfaces pending verified policy update as potential_conflict',
  );

  // 4. Human confirms update -> Phase A supersedes v1.0, creates v2.0 with immutable revisionSnapshot
  const confirmed = resolveKnowledgeUpdateCandidate(st, {
    companyId: coId,
    candidateId: pendingPolCand!.id,
    action: 'confirm_update',
    actorName: 'Owner',
    now: '2026-04-03T00:00:00Z',
  });
  st = confirmed.nextState;
  const v1Superseded = st.policies!.find((p) => p.status === 'superseded');
  const v2Verified = st.policies!.find((p) => p.status === 'verified');
  assert(
    confirmed.ok &&
      Boolean(v1Superseded && v2Verified) &&
      v2Verified!.supersedesId === v1Superseded!.id &&
      (v2Verified!.revisionSnapshots || []).length >= 1,
    'INT-04: Confirming pending update supersedes v1.0 and preserves immutable revisionSnapshot on v2.0',
  );

  // 5. Cross-phase detection: SOP-CRV-01 still points to superseded v1.0 policy -> Phase B5 detects superseded_entity_reference!
  const sopId = st.sops![0].id;
  const postConfirmConflicts = detectCompanyKnowledgeConflicts(st, coId, { asOfDate: '2026-06-15' });
  const supRefConflict = postConfirmConflicts.conflicts.find(
    (c) => c.conflictType === 'superseded_entity_reference' && c.affectedEntityIds.includes(sopId),
  );
  assert(
    Boolean(supRefConflict) && supRefConflict!.affectedEntityIds.includes(v1Superseded!.id),
    'INT-05: Phase B5 detects active SOP/Workflow referencing newly superseded v1.0 policy',
  );

  // 6. Human governance decision on B5 conflict + zero source mutation + B4 query exposes governance status
  const govDecision = recordConflictGovernanceDecision(st, {
    companyId: coId,
    conflictId: supRefConflict!.id,
    nextStatus: 'accepted_risk',
    actorName: 'Compliance Lead',
    resolutionNotes: 'SOP-CRV-01 policy link scheduled for Q3 update; Rp 50M policy v2.0 governs.',
    evidenceFingerprint: supRefConflict!.evidenceFingerprint,
    now: '2026-06-15T09:00:00Z',
  });
  st = govDecision.nextState;
  const b4Integrated = queryOrganizationalGraph(
    st,
    coId,
    'For SOP-CRV-01, who is accountable, who does Head of Creative report to, and are there conflicts?',
    { asOfDate: '2026-06-15' },
  );
  assert(
    govDecision.ok &&
      b4Integrated.evidence.some((e) => e.entityType === 'sop') &&
      b4Integrated.evidence.some((e) => e.entityType === 'reporting_relationship' && e.summary.includes('VP Marketing')) &&
      b4Integrated.evidence.some((e) => e.entityType === 'approval_workflow') &&
      Boolean(b4Integrated.detectedConflicts?.some((c) => c.id === supRefConflict!.id && c.status === 'accepted_risk')) &&
      b4Integrated.formattedBlock.includes('ACCEPTED RISK by Compliance Lead'),
    'INT-06: B4 cross-entity query integrates B1 reporting + B3 SOP/Workflow + B5 accepted_risk conflict status',
  );

  // 7. Auto-reopen when underlying source entity changes after accepted_risk decision
  const stMutated = JSON.parse(JSON.stringify(st));
  const sopToBump = stMutated.sops.find((s: any) => s.sopCode === 'SOP-CRV-01');
  sopToBump.version = (sopToBump.version || 1) + 1;
  const reopenedReport = detectCompanyKnowledgeConflicts(stMutated, coId, { asOfDate: '2026-06-15' });
  const reopenedItem = reopenedReport.conflicts.find((c) => c.id === supRefConflict!.id);
  assert(
    Boolean(reopenedItem && reopenedItem.status === 'open' && reopenedItem.reopenedFrom === 'accepted_risk'),
    'INT-07: Accepted-risk conflict automatically reopens when underlying SOP version changes',
  );

  // 8. Workflow Agent context assembly + Flow C attribution + strict company isolation + Professional KB separation
  const profDoc: KnowledgeDoc = {
    id: 'pd-int', filename: '01_PM.md', title: 'PM Methodology', category: 'general',
    priority: 1, status: 'indexed', content: 'General campaign governance framework.', chunkCount: 1,
    createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc-int', docId: 'pd-int', title: 'Governance', headingPath: 'Gov',
    content: 'General campaign governance framework for agencies.',
    tokens: ['general', 'campaign', 'governance', 'framework', 'agencies'], chunkIndex: 0,
  };
  const assembledA = await assembleKnowledgeContext({
    companyId: coId,
    taskIntent: 'consult',
    query: 'Siapa atasan Head of Creative dan prosedur SOP-CRV-01?',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    companyKnowledge: st,
    asOfDate: '2026-06-15',
  });
  const attributionA = buildFlowCKnowledgeAttribution({
    professionalCount: assembledA.context.professionalKnowledge.length,
    assembledContext: assembledA.context,
  });
  const promptBlockA = formatCompanyKnowledgePromptBlock(assembledA.context);

  const assembledB = await assembleKnowledgeContext({
    companyId: otherCoId,
    taskIntent: 'consult',
    query: 'Siapa atasan Head of Creative dan prosedur SOP-CRV-01?',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    companyKnowledge: st,
    asOfDate: '2026-06-15',
  });

  assert(
    attributionA.sourceDomainsUsed.includes('company_portfolio') &&
      attributionA.sourceDomainsUsed.includes('company_org_graph') &&
      promptBlockA.includes('[F. ORGANIZATION]') &&
      promptBlockA.includes('[G. SOPS, POLICIES & APPROVAL WORKFLOWS]') &&
      promptBlockA.includes('=== ORGANIZATIONAL KNOWLEDGE GRAPH EVIDENCE') &&
      assembledB.context.companyKnowledge.length === 0 &&
      !assembledB.context.organizationalGraphBlock &&
      assembledB.context.missingCompanyInformation.some((m) => m.includes(otherCoId)),
    'INT-08: Workflow Agent context assembly, Flow C attribution, company isolation & Prof KB separation hold end-to-end',
  );

  console.log(`\n=== PHASE A–B5 INTEGRATED SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
