/**
 * Phase B2 — People & Responsibilities Deterministic Test Suite
 *
 * Strictly isolated synthetic data — NEVER touches production userData.
 * Covers all 16 required scenarios:
 *  1. Member extraction (conservative matching, zero invented employeeId/status)
 *  2. Member-to-position assignment
 *  3. Multiple positions for one member
 *  4. Multiple members associated with one position
 *  5. Historical assignments and effective dates
 *  6. Responsibility extraction (distinct from accountability & authority)
 *  7. Accountability extraction
 *  8. Decision authority extraction
 *  9. Ambiguous authority handling
 * 10. Conflicting active primary assignments
 * 11. Verified record protection
 * 12. Supersession and revision history
 * 13. Company isolation
 * 14. Professional Knowledge separation
 * 15. Retrieval and Portfolio Context integration
 * 16. Missing-information handling & legacy pre-B2 compatibility
 */
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyKnowledgeChunks,
  buildCompanyPortfolioContext,
  emptyCompanyKnowledgeState,
  normalizeCompanyKnowledgeState,
  resolveKnowledgeUpdateCandidate,
  resolveMemberActiveAssignments,
  resolvePositionHolderAssignments,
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
    sizeBytes: 1400,
    contentHash: `hash-${id}`,
    rawText: fileName,
    extractedSections: [{ location: 'Section 1', heading: 'People', text: fileName }],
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
  const doc2026 = makeDoc('doc-b2-2026', 'co-b2', '2026_Directory_RACI.docx', '2026-01-01');

  const res1 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b2',
    document: doc2026,
    source: makeSrc(doc2026),
    payload: {
      companyProfile: { name: 'B2 Studio Group', industry: 'Media', description: 'Creative studio group', sourceLocation: 'Page 1' },
      departments: [
        { name: 'Creative', code: 'CRV', sourceLocation: 'Page 1' },
        { name: 'Marketing', code: 'MKT', sourceLocation: 'Page 1' },
      ],
      positions: [
        { title: 'Creative Director', departmentName: 'Creative', level: 'director', sourceLocation: 'Page 1' },
        { title: 'Art Director', departmentName: 'Creative', level: 'lead', sourceLocation: 'Page 1' },
        { title: 'Campaign Lead', departmentName: 'Marketing', level: 'lead', sourceLocation: 'Page 1' },
      ],
      members: [
        {
          name: 'Rina Kusuma',
          aliases: ['Rina K.'],
          employeeId: 'EMP-101',
          role: 'Creative Director',
          departmentName: 'Creative',
          employmentStatus: 'active',
          validFrom: '2026-01-01',
          responsibilities: ['Review campaign storyboards', 'Direct studio shoots'],
          accountabilities: ['Final brand visual consistency across all launches'],
          decisionScope: ['Approve creative concepts up to Rp 30,000,000'],
          sourceLocation: 'Page 2',
          sourceExcerpt: 'Rina Kusuma (EMP-101) — Creative Director',
        },
        {
          name: 'Andi Pratama',
          role: 'Art Director',
          departmentName: 'Creative',
          // No employeeId or employmentStatus in source -> must stay undefined (never invented!)
          responsibilities: ['Produce key visuals'],
          accountabilities: ['On-time asset delivery'],
          sourceLocation: 'Page 2',
          sourceExcerpt: 'Andi Pratama — Art Director',
        },
        {
          name: 'Andi Wijaya',
          role: 'Art Director',
          departmentName: 'Creative',
          responsibilities: ['Produce motion graphics'],
          sourceLocation: 'Page 2',
          sourceExcerpt: 'Andi Wijaya — Art Director',
        },
      ],
      memberAssignments: [
        // Scenario 3: Rina holds BOTH Creative Director (primary) AND Campaign Lead (secondary)
        { memberName: 'Rina Kusuma', positionTitle: 'Creative Director', departmentName: 'Creative', assignmentType: 'primary', isPrimary: true, validFrom: '2026-01-01', sourceLocation: 'Page 2' },
        { memberName: 'Rina Kusuma', positionTitle: 'Campaign Lead', departmentName: 'Marketing', assignmentType: 'secondary', isPrimary: false, validFrom: '2026-03-01', sourceLocation: 'Page 2' },
        // Scenario 5: Historical 2025 assignment for Rina as Art Director (ended 2025-12-31)
        { memberName: 'Rina Kusuma', positionTitle: 'Art Director', departmentName: 'Creative', assignmentType: 'primary', isPrimary: true, validFrom: '2025-01-01', validTo: '2025-12-31', sourceLocation: 'Page 2' },
        // Scenario 4: Multiple members (Andi Pratama & Andi Wijaya) hold Art Director
        { memberName: 'Andi Pratama', positionTitle: 'Art Director', departmentName: 'Creative', assignmentType: 'primary', isPrimary: true, validFrom: '2026-01-01', sourceLocation: 'Page 2' },
        { memberName: 'Andi Wijaya', positionTitle: 'Art Director', departmentName: 'Creative', assignmentType: 'primary', isPrimary: true, validFrom: '2026-01-01', sourceLocation: 'Page 2' },
      ],
      authorityRules: [
        // Scenario 8: Explicit documented budget & creative approval authority
        {
          title: 'Creative Campaign Budget Approval',
          authorityType: 'budget',
          holderMemberName: 'Rina Kusuma',
          holderPositionTitle: 'Creative Director',
          departmentName: 'Creative',
          scope: 'Approve campaign production budgets',
          minAmount: 0,
          maxAmount: 30000000,
          currency: 'IDR',
          escalationTarget: 'Director for budgets above Rp 30,000,000',
          effectiveDate: '2026-01-01',
          sourceLocation: 'Page 3',
          sourceExcerpt: 'Creative Director approves up to Rp 30M; escalate above Rp 30M to Director.',
        },
        // Scenario 9: Ambiguous authority -> must be flagged isAmbiguous=true & needs_review!
        {
          title: 'Emergency Vendor Sign-off',
          authorityType: 'final_approval',
          scope: 'Urgent weekend vendor contracts',
          isAmbiguous: true,
          sourceLocation: 'Page 3',
          sourceExcerpt: 'Senior staff may sign urgent vendor contracts (exact threshold unspecified).',
        },
      ],
      findings: [
        // Scenario 16: Explicit missing information
        {
          title: 'Missing CFO Budget Limit',
          summary: 'CFO final approval ceiling for annual retainers is not documented.',
          informationClass: 'missing_information',
          sourceLocation: 'Page 4',
        },
      ],
    },
    now: '2026-01-05T00:00:00Z',
  });
  st = res1.nextState;

  // Scenario 1: Member extraction, conservative matching (Andi Pratama != Andi Wijaya), no invented employeeId/status
  assert(st.members.length === 3, 'B2-1: All 3 distinct members extracted (similar first names NOT fuzzy-merged)');
  const rina = st.members.find((m) => m.name === 'Rina Kusuma')!;
  const andiP = st.members.find((m) => m.name === 'Andi Pratama')!;
  assert(rina.employeeId === 'EMP-101' && rina.employmentStatus === 'active', 'B2-2: Explicit employeeId & employmentStatus preserved');
  assert(andiP.employeeId === undefined && andiP.employmentStatus === undefined, 'B2-3: Unspecified employeeId & employmentStatus NEVER invented');
  assert(st.members.every((m) => m.status === 'needs_review'), 'B2-4: Newly extracted members start as needs_review (never auto-verified)');

  // Scenarios 6 & 7: Strict separation of Responsibilities vs Accountabilities vs Decision Scope
  assert(
    (rina.responsibilities || []).includes('Review campaign storyboards') &&
      (rina.accountabilities || []).includes('Final brand visual consistency across all launches') &&
      (rina.decisionScope || []).includes('Approve creative concepts up to Rp 30,000,000') &&
      !(rina.responsibilities || []).includes('Final brand visual consistency across all launches'),
    'B2-5: Responsibilities, Accountabilities, and Decision Scope strictly distinguished',
  );

  // Scenarios 2, 3, 4, 5: Member-to-position assignments (multi-position, multi-member, historical)
  const crvDirPos = st.positions!.find((p) => p.title === 'Creative Director')!;
  const artDirPos = st.positions!.find((p) => p.title === 'Art Director')!;
  const campLeadPos = st.positions!.find((p) => p.title === 'Campaign Lead')!;

  const rina2026Assigns = resolveMemberActiveAssignments(rina.id, 'co-b2', st.memberAssignments, { asOfDate: '2026-06-01' });
  assert(
    rina2026Assigns.activeAssignments.length === 2 &&
      rina2026Assigns.activeAssignments.some((a) => a.positionId === crvDirPos.id) &&
      rina2026Assigns.activeAssignments.some((a) => a.positionId === campLeadPos.id) &&
      !rina2026Assigns.hasConflictingPrimary,
    'B2-6: One member holds multiple positions (primary + secondary) cleanly with zero false conflict',
  );

  const rina2025Assigns = resolveMemberActiveAssignments(rina.id, 'co-b2', st.memberAssignments, { asOfDate: '2025-06-01' });
  assert(
    rina2025Assigns.activeAssignments.length === 1 && rina2025Assigns.activeAssignments[0].positionId === artDirPos.id,
    'B2-7: Historical 2025 assignment retrievable for 2025-06-01 without confusing with 2026 position',
  );

  const artDirHolders2026 = resolvePositionHolderAssignments(artDirPos.id, 'co-b2', st.memberAssignments, { asOfDate: '2026-06-01' });
  assert(
    artDirHolders2026.length === 2 &&
      artDirHolders2026.some((a) => a.memberId === andiP.id) &&
      artDirHolders2026.some((a) => a.memberId !== andiP.id),
    'B2-8: Multiple members (2) concurrently hold Art Director position in 2026',
  );

  // Scenarios 8 & 9: Explicit decision authority & ambiguous authority handling
  assert((st.authorityRules || []).length === 2, 'B2-9: 2 authority rules extracted');
  const budgetRule = st.authorityRules!.find((a) => a.title === 'Creative Campaign Budget Approval')!;
  const ambRule = st.authorityRules!.find((a) => a.title === 'Emergency Vendor Sign-off')!;
  assert(
    budgetRule.authorityType === 'budget' && budgetRule.maxAmount === 30000000 && budgetRule.currency === 'IDR' && !budgetRule.isAmbiguous,
    'B2-10: Structured budget authority limit & escalation preserved',
  );
  assert(
    ambRule.isAmbiguous === true &&
      ambRule.status === 'needs_review' &&
      res1.warnings.some((w) => w.includes('Emergency Vendor Sign-off')),
    'B2-11: Ambiguous authority explicitly flagged isAmbiguous=true & staged as needs_review with warning',
  );

  // Scenario 10: Conflicting active primary assignments flagged for human review
  const docConflict = makeDoc('doc-b2-conflict', 'co-b2', 'Conflicting_Assign.docx', '2026-05-01');
  const resConf = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b2',
    document: docConflict,
    source: makeSrc(docConflict),
    payload: {
      memberAssignments: [
        { memberName: 'Rina Kusuma', positionTitle: 'Campaign Lead', assignmentType: 'primary', isPrimary: true, validFrom: '2026-05-01', sourceLocation: 'Page 1' },
      ],
    },
  });
  st = resConf.nextState;
  const rinaConflictCheck = resolveMemberActiveAssignments(rina.id, 'co-b2', st.memberAssignments, { asOfDate: '2026-06-01' });
  assert(
    rinaConflictCheck.hasConflictingPrimary === true &&
      rinaConflictCheck.conflictingAssignmentIds.length >= 2 &&
      resConf.warnings.some((w) => w.includes('Conflicting active primary assignment')),
    'B2-12: Conflicting overlapping active primary assignments detected & flagged for human review (both preserved)',
  );

  // Scenarios 11 & 12: Verified record protection + supersession & revision history on AuthorityRule & Member
  st = updateCompanyRecordStatus(st, 'co-b2', 'organization_member', rina.id, 'verified', 'Owner');
  st = updateCompanyRecordStatus(st, 'co-b2', 'authority_rule', budgetRule.id, 'verified', 'Owner');

  const doc2027 = makeDoc('doc-b2-2027', 'co-b2', '2027_Authority_Update.docx', '2027-01-01');
  const res2027 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b2',
    document: doc2027,
    source: makeSrc(doc2027),
    payload: {
      members: [
        {
          name: 'Rina Kusuma',
          employeeId: 'EMP-101',
          role: 'VP Creative',
          responsibilities: ['Oversee multi-brand creative strategy'],
          sourceLocation: 'Page 1',
        },
      ],
      authorityRules: [
        {
          title: 'Creative Campaign Budget Approval',
          authorityType: 'budget',
          holderMemberName: 'Rina Kusuma',
          holderPositionTitle: 'Creative Director',
          scope: 'Approve campaign production budgets',
          minAmount: 0,
          maxAmount: 60000000,
          currency: 'IDR',
          effectiveDate: '2027-01-01',
          sourceLocation: 'Page 1',
        },
      ],
    },
    now: '2027-01-02T00:00:00Z',
  });
  st = res2027.nextState;

  const rinaStillV1 = st.members.find((m) => m.id === rina.id)!;
  const budgetStillV1 = st.authorityRules!.find((a) => a.id === budgetRule.id)!;
  assert(
    rinaStillV1.role === 'Creative Director' && rinaStillV1.status === 'verified',
    'B2-13: Verified member NOT silently overwritten by unverified 2027 doc',
  );
  assert(
    budgetStillV1.maxAmount === 30000000 && budgetStillV1.status === 'verified',
    'B2-14: Verified budget authority NOT silently overwritten by unverified 2027 doc',
  );

  const authCand = (st.pendingUpdates || []).find((u) => u.targetEntityId === budgetRule.id && u.status === 'pending')!;
  assert(Boolean(authCand) && authCand.temporalRelation === 'newer', 'B2-15: Budget authority update staged as newer pending candidate');

  const confAuth = resolveKnowledgeUpdateCandidate(st, {
    companyId: 'co-b2',
    candidateId: authCand.id,
    action: 'confirm_update',
    actorName: 'Owner',
    now: '2027-01-05T00:00:00Z',
  });
  st = confAuth.nextState;
  const oldAuth = st.authorityRules!.find((a) => a.id === budgetRule.id)!;
  const newAuth = st.authorityRules!.find((a) => a.id === confAuth.newVersionEntityId)!;
  assert(
    oldAuth.status === 'superseded' &&
      oldAuth.supersededById === newAuth.id &&
      newAuth.status === 'verified' &&
      newAuth.maxAmount === 60000000 &&
      (newAuth.revisionSnapshots || []).length === 1,
    'B2-16: Confirmed authority update creates verified v2 with revision snapshot and preserves v1 as superseded',
  );

  // Scenario 15: Retrieval & Portfolio Context integration
  const chunks = buildCompanyKnowledgeChunks(st, 'co-b2');
  assert(
    chunks.some((c) => c.parentEntityId === rina.id && c.content.includes('Responsibilities:') && c.content.includes('Accountabilities:') && c.content.includes('Decision Scope:')),
    'B2-17: Member chunk surfaces separated Responsibilities, Accountabilities & Decision Scope',
  );
  assert(
    chunks.some((c) => c.parentEntityId === ambRule.id && c.content.includes('[AMBIGUOUS AUTHORITY — requires human review]')),
    'B2-18: Ambiguous authority chunk explicitly flags ambiguity',
  );

  const retResp = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b2',
    query: 'Review campaign storyboards Rina Kusuma',
    asOfDate: '2026-06-01',
  });
  assert(
    retResp.hits.some((h) => h.parentEntityId === rina.id && h.verificationStatus === 'verified'),
    'B2-19: Retrieval answers responsibility query with verified status',
  );

  const retHistAuth = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b2',
    query: '2026 previous Creative Campaign Budget Approval 30000000',
    asOfDate: '2027-06-01',
  });
  assert(
    retHistAuth.hits.some((h) => h.verificationStatus === 'superseded' && h.relevantContent.includes('30000000')),
    'B2-20: Historical 2026 query retrieves superseded Rp 30M authority record',
  );

  const port = buildCompanyPortfolioContext(st, 'co-b2', { maxChars: 4200, asOfDate: '2027-06-01' });
  assert(
    Boolean(
      port &&
        port.organization?.members?.some((m) => m.name === 'Rina Kusuma') &&
        port.organization?.authorities?.some((a) => a.title === 'Creative Campaign Budget Approval') &&
        port.formattedText.includes('[F. ORGANIZATION]') &&
        port.formattedText.includes('Missing CFO Budget Limit'),
    ),
    'B2-21: Portfolio Context Section F includes People & Authorities while preserving Section E Missing Info',
  );

  // Scenarios 13 & 14: Company isolation & Professional Knowledge separation
  const otherRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-other-b2',
    query: 'Rina Kusuma Creative Campaign Budget Approval',
  });
  assert(otherRet.hits.length === 0, 'B2-22: Strict company isolation prevents leakage to other company');

  const profDoc: KnowledgeDoc = {
    id: 'pd-b2', filename: '02_RACI.md', title: 'RACI Methodology', category: 'project_management',
    priority: 1, status: 'indexed', content: 'RACI framework guide.', chunkCount: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc-b2', docId: 'pd-b2', title: 'RACI Guide', headingPath: 'RACI',
    content: 'RACI separates Responsible, Accountable, Consulted, Informed.',
    tokens: ['raci', 'responsible', 'accountable'], chunkIndex: 0,
  };
  const assembled = await assembleKnowledgeContext({
    companyId: 'co-b2',
    taskIntent: 'consult',
    query: 'Rina Kusuma RACI responsible accountable',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    aiSettings: { geminiApiKey: '' } as any,
    companyKnowledge: st,
  });
  assert(
    assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional') &&
      assembled.context.companyKnowledge.every((h) => h.sourceDomain === 'company'),
    'B2-23: Professional Knowledge remains strictly separated from Company Knowledge',
  );

  // Scenario 16: Legacy pre-B2 schema compatibility
  const preB2Raw: any = {
    schemaVersion: 1,
    updatedAt: '2026-06-01T00:00:00Z',
    companyProfiles: [],
    departments: [],
    positions: [],
    reportingRelationships: [],
    members: [{ id: 'm-leg', companyId: 'co-leg', entityType: 'organization_member', name: 'Legacy Person', role: 'Lead', status: 'verified', sourceType: 'manual_entry', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 }],
    brands: [], brandGuidelines: [], products: [], services: [], customerSegments: [], competitors: [],
    businessObjectives: [], businessStrategies: [], businessMetrics: [], performanceRecords: [], documentFindings: [],
    documents: [], sources: [], chunks: [],
  };
  const normLeg = normalizeCompanyKnowledgeState(preB2Raw);
  assert(
    Array.isArray(normLeg.memberAssignments) &&
      normLeg.memberAssignments.length === 0 &&
      Array.isArray(normLeg.authorityRules) &&
      normLeg.authorityRules.length === 0 &&
      normLeg.members[0].status === 'verified',
    'B2-24: Legacy pre-B2 state normalizes safely without destructive migration',
  );

  console.log(`\n=== PHASE B2 PEOPLE & RESPONSIBILITIES SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
