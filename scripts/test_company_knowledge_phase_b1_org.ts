/**
 * Phase B1 — Organizational Structure Deterministic Test Suite
 *
 * Strictly isolated synthetic data — NEVER touches production userData.
 * Covers all 15 required B1 test scenarios:
 *  1. Department hierarchy & non-org document zero fabrication
 *  2. Position creation & conservative matching (no fuzzy merge)
 *  3. Vacant positions (exists cleanly with 0 members)
 *  4. Position aliases & verified role-rename staging
 *  5. Position-to-position reporting relationships (solid_line, dotted_line, etc.)
 *  6. Circular department hierarchy rejection
 *  7. Self-reporting & circular reporting chain rejection
 *  8. Verified record protection across org entities
 *  9. Older document protection (2025 uploaded after 2026/2027)
 * 10. Temporal supersession & historical retrieval
 * 11. Future-effective org structure filtering
 * 12. Company isolation
 * 13. Professional Knowledge separation
 * 14. Portfolio Context Section F (budget, preserves A–E, no proposed->verified)
 * 15. Legacy pre-B1 schema compatibility
 */
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyKnowledgeChunks,
  buildCompanyPortfolioContext,
  emptyCompanyKnowledgeState,
  normalizeCompanyKnowledgeState,
  resolveKnowledgeUpdateCandidate,
  resolvePositionReportsTo,
  resolvePositionReportsToId,
  retrieveCompanyKnowledge,
  updateCompanyRecordStatus,
  wouldCreateDepartmentCycle,
  wouldCreateReportingCycle,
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
    sizeBytes: 1200,
    contentHash: `hash-${id}`,
    rawText: fileName,
    extractedSections: [{ location: 'Section 1', heading: 'Org', text: fileName }],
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
  /* ==================== 1–5. DEPT HIERARCHY, POSITIONS, VACANT, CONSERVATIVE MATCHING, REPORTING ==================== */
  let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
  const doc2026 = makeDoc('doc-org-2026', 'co-b1', '2026_Org_Structure.docx', '2026-01-01');
  const res2026 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b1',
    document: doc2026,
    source: makeSrc(doc2026),
    payload: {
      companyProfile: {
        name: 'Karya Nusantara',
        industry: 'Consumer Goods',
        businessModel: 'Omnichannel',
        description: 'Consumer brand group',
        sourceLocation: 'Page 1',
      },
      departments: [
        { name: 'Executive', code: 'EXEC', description: 'Board & executive leadership', sourceLocation: 'Page 1', sourceExcerpt: 'Executive Office' },
        { name: 'Marketing', code: 'MKT', parentDepartmentName: 'Executive', headPositionTitle: 'Head of Marketing', responsibilities: ['Brand growth'], sourceLocation: 'Page 2', sourceExcerpt: 'Marketing under Executive' },
        { name: 'Creative', code: 'CRV', parentDepartmentName: 'Marketing', headPositionTitle: 'Creative Head', responsibilities: ['Campaign production'], sourceLocation: 'Page 2', sourceExcerpt: 'Creative under Marketing' },
      ],
      positions: [
        { title: 'Director', departmentName: 'Executive', level: 'director', decisionScope: ['Company strategy'], sourceLocation: 'Page 1', sourceExcerpt: 'Director oversees all divisions' },
        { title: 'Head of Marketing', departmentName: 'Marketing', level: 'head', reportsToPositionTitle: 'Director', responsibilities: ['Marketing strategy'], sourceLocation: 'Page 2', sourceExcerpt: 'Head of Marketing reports to Director' },
        { title: 'Creative Head', departmentName: 'Creative', level: 'head', reportsToPositionTitle: 'Head of Marketing', responsibilities: ['Creative production'], accountabilities: ['Brand quality'], sourceLocation: 'Page 2', sourceExcerpt: 'Creative Head reports to Head of Marketing' },
        { title: 'Creative Lead', departmentName: 'Creative', level: 'lead', reportsToPositionTitle: 'Creative Head', description: 'Vacant seat for Q2', sourceLocation: 'Page 2', sourceExcerpt: 'Creative Lead (vacant)' },
      ],
      reportingRelationships: [
        { subordinatePositionTitle: 'Creative Head', managerPositionTitle: 'Head of Marketing', relationType: 'solid_line', departmentName: 'Creative', sourceLocation: 'Page 2', sourceExcerpt: 'Creative Head -> Head of Marketing' },
        { subordinatePositionTitle: 'Creative Head', managerPositionTitle: 'Director', relationType: 'dotted_line', departmentName: 'Creative', sourceLocation: 'Page 2', sourceExcerpt: 'Creative Head dotted line to Director' },
      ],
    },
    now: '2026-01-05T00:00:00Z',
  });
  st = res2026.nextState;

  assert(st.departments.length === 3, 'B1-1: 3 departments extracted');
  const execDept = st.departments.find((d) => d.name === 'Executive')!;
  const mktDept = st.departments.find((d) => d.name === 'Marketing')!;
  const crvDept = st.departments.find((d) => d.name === 'Creative')!;
  assert(mktDept.parentDepartmentId === execDept.id && crvDept.parentDepartmentId === mktDept.id, 'B1-2: Department parent hierarchy linked cleanly');
  assert((st.positions || []).length === 4, 'B1-3: 4 positions extracted (Creative Head & Creative Lead NOT falsely fuzzy-merged)');
  assert(st.members.length === 0, 'B1-4: Vacant positions exist cleanly without requiring OrganizationMember records');
  assert(st.departments.every((d) => d.status === 'needs_review') && st.positions!.every((p) => p.status === 'needs_review'), 'B1-5: AI extraction NEVER auto-verifies org entities');
  assert((st.reportingRelationships || []).length >= 4, 'B1-6: Explicit solid_line, dotted_line, and implicit solid_line reporting relationships created');

  // Verify chunking resolves human names & does not disguise unresolved IDs
  const chunks2026 = buildCompanyKnowledgeChunks(st, 'co-b1');
  const crvHeadChunk = chunks2026.find((c) => c.parentEntityType === 'position' && c.title === 'Creative Head');
  assert(
    Boolean(crvHeadChunk && crvHeadChunk.content.includes('Department: Creative') && crvHeadChunk.content.includes('Reports To: Head of Marketing')),
    'B1-7: Position chunk resolves Department & Reports To names clearly',
  );
  // Test explicit unresolved reference marker
  const stUnres = normalizeCompanyKnowledgeState(JSON.parse(JSON.stringify(st)));
  stUnres.positions![0].departmentId = 'missing-dept-id-999';
  const unresChunks = buildCompanyKnowledgeChunks(stUnres, 'co-b1');
  assert(
    unresChunks.some((c) => c.content.includes('[UNRESOLVED REFERENCE: missing-dept-id-999]')),
    'B1-8: Unresolved reference is explicitly surfaced (never disguised)',
  );

  // Non-org document must NOT fabricate org entities
  const nonOrgDoc = makeDoc('doc-non-org', 'co-nonorg', 'Product_Catalog.docx', '2026-01-01');
  const nonOrgRes = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
    companyId: 'co-nonorg',
    document: nonOrgDoc,
    source: makeSrc(nonOrgDoc),
    payload: {
      products: [{ name: 'Ceramic Mug', description: 'Handmade mug', sourceLocation: 'Page 1' }],
    },
  });
  assert(
    nonOrgRes.nextState.departments.length === 0 &&
      (nonOrgRes.nextState.positions || []).length === 0 &&
      (nonOrgRes.nextState.reportingRelationships || []).length === 0,
    'B1-9: Document without org info produces ZERO fabricated org entities',
  );

  /* ==================== 6 & 7. CIRCULAR HIERARCHY & SELF-REPORTING REJECTION ==================== */
  {
    assert(wouldCreateDepartmentCycle(st.departments, execDept.id, crvDept.id), 'B1-10: Cycle guard catches Executive -> Creative cycle');
    assert(wouldCreateDepartmentCycle(st.departments, crvDept.id, crvDept.id), 'B1-11: Cycle guard catches self-parent');

    const crvHeadPos = st.positions!.find((p) => p.title === 'Creative Head')!;
    const dirPos = st.positions!.find((p) => p.title === 'Director')!;
    assert(wouldCreateReportingCycle(st.reportingRelationships!, crvHeadPos.id, crvHeadPos.id), 'B1-12: Cycle guard catches self-reporting');
    assert(wouldCreateReportingCycle(st.reportingRelationships!, dirPos.id, crvHeadPos.id), 'B1-13: Cycle guard catches circular reporting chain Director -> Creative Head');

    // Attempt to ingest circular dept & self-reporting via applyExtractedKnowledgeToState
    const badDoc = makeDoc('doc-bad-cycles', 'co-b1', 'Bad_Org.docx', '2026-02-01');
    const badRes = applyExtractedKnowledgeToState(st, {
      companyId: 'co-b1',
      document: badDoc,
      source: makeSrc(badDoc),
      payload: {
        departments: [{ name: 'Executive', parentDepartmentName: 'Creative', sourceLocation: 'P1' }],
        reportingRelationships: [
          { subordinatePositionTitle: 'Director', managerPositionTitle: 'Director', relationType: 'solid_line', sourceLocation: 'P1' },
          { subordinatePositionTitle: 'Director', managerPositionTitle: 'Creative Head', relationType: 'solid_line', sourceLocation: 'P1' },
        ],
      },
    });
    assert(
      badRes.warnings.some((w) => w.includes('Rejected circular department hierarchy')) &&
        badRes.warnings.some((w) => w.includes('Rejected self-reporting')) &&
        badRes.warnings.some((w) => w.includes('Rejected circular reporting relationship')),
      'B1-14: Ingestion rejects circular dept, self-reporting, and circular reporting with explicit warnings',
    );
    const execAfterBad = badRes.nextState.departments.find((d) => d.id === execDept.id)!;
    assert(!execAfterBad.parentDepartmentId, 'B1-15: Executive parentDepartmentId remained unset (cycle blocked)');
  }

  /* ==================== 8, 9, 10. VERIFIED PROTECTION, ALIAS RENAME, OLDER DOC, TEMPORAL SUPERSESSION ==================== */
  // User verifies Creative Head position and its solid_line reporting relationship
  const crvHeadPos = st.positions!.find((p) => p.title === 'Creative Head')!;
  const crvSolidRel = st.reportingRelationships!.find(
    (r) => r.subordinatePositionId === crvHeadPos.id && r.relationType === 'solid_line',
  )!;
  st = updateCompanyRecordStatus(st, 'co-b1', 'position', crvHeadPos.id, 'verified', 'Owner');
  st = updateCompanyRecordStatus(st, 'co-b1', 'reporting_relationship', crvSolidRel.id, 'verified', 'Owner');

  // Upload 2027 doc renaming Creative Head -> Creative Director (with alias) AND changing reporting line to Director
  const doc2027 = makeDoc('doc-org-2027', 'co-b1', '2027_Org_Structure.docx', '2027-01-01');
  const res2027 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b1',
    document: doc2027,
    source: makeSrc(doc2027),
    payload: {
      positions: [
        {
          title: 'Creative Director',
          aliases: ['Creative Head'],
          departmentName: 'Creative',
          level: 'director',
          reportsToPositionTitle: 'Director',
          sourceLocation: 'Page 1',
          sourceExcerpt: 'Creative Head renamed to Creative Director reporting to Director.',
        },
      ],
      reportingRelationships: [
        {
          subordinatePositionTitle: 'Creative Director',
          managerPositionTitle: 'Director',
          relationType: 'solid_line',
          departmentName: 'Creative',
          effectiveDate: '2027-01-01',
          sourceLocation: 'Page 1',
        },
      ],
    },
    now: '2027-01-02T00:00:00Z',
  });
  st = res2027.nextState;

  const stillVerifiedPos = st.positions!.find((p) => p.id === crvHeadPos.id)!;
  const stillVerifiedRel = st.reportingRelationships!.find((r) => r.id === crvSolidRel.id)!;
  assert(
    stillVerifiedPos.title === 'Creative Head' && stillVerifiedPos.status === 'verified',
    'B1-16: Verified position "Creative Head" NOT silently overwritten by alias-matched 2027 "Creative Director"',
  );
  assert(
    stillVerifiedRel.managerPositionId === crvSolidRel.managerPositionId && stillVerifiedRel.status === 'verified',
    'B1-17: Verified 2026 reporting relationship NOT silently overwritten by 2027 doc',
  );
  const posCand = (st.pendingUpdates || []).find((u) => u.targetEntityId === crvHeadPos.id && u.status === 'pending');
  const relCand = (st.pendingUpdates || []).find((u) => u.targetEntityId === crvSolidRel.id && u.status === 'pending');
  assert(Boolean(posCand) && posCand!.temporalRelation === 'newer', 'B1-18: Position rename staged as pending update (newer)');
  assert(Boolean(relCand) && relCand!.temporalRelation === 'newer', 'B1-19: Reporting line change staged as pending update (newer)');

  // Upload OLDER 2025 doc -> must NOT overwrite verified 2026 position
  const doc2025 = makeDoc('doc-org-2025', 'co-b1', '2025_Org_Structure.docx', '2025-01-01');
  const res2025 = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b1',
    document: doc2025,
    source: makeSrc(doc2025),
    payload: {
      positions: [
        {
          title: 'Creative Head',
          departmentName: 'Creative',
          level: 'manager',
          description: '2025 legacy scope',
          sourceLocation: 'Page 1',
        },
      ],
    },
  });
  st = res2025.nextState;
  const olderCand = (st.pendingUpdates || []).find((u) => u.incomingDocumentId === 'doc-org-2025');
  assert(Boolean(olderCand) && olderCand!.temporalRelation === 'older', 'B1-20: Older 2025 org doc staged as temporalRelation=older without overwriting');

  // Confirm 2027 position rename & reporting line update
  const confPos = resolveKnowledgeUpdateCandidate(st, {
    companyId: 'co-b1',
    candidateId: posCand!.id,
    action: 'confirm_update',
    actorName: 'Owner',
    now: '2027-01-05T00:00:00Z',
  });
  st = confPos.nextState;
  const confRel = resolveKnowledgeUpdateCandidate(st, {
    companyId: 'co-b1',
    candidateId: relCand!.id,
    action: 'confirm_update',
    actorName: 'Owner',
    now: '2027-01-05T00:00:00Z',
  });
  st = confRel.nextState;

  const oldPos = st.positions!.find((p) => p.id === crvHeadPos.id)!;
  const newPos = st.positions!.find((p) => p.id === confPos.newVersionEntityId)!;
  assert(oldPos.status === 'superseded' && oldPos.supersededById === newPos.id, 'B1-21: Old 2026 Creative Head preserved as superseded');
  assert(
    newPos.status === 'verified' && newPos.title === 'Creative Director' && (newPos.aliases || []).includes('Creative Head'),
    'B1-22: New 2027 Creative Director verified with Creative Head preserved in aliases',
  );

  // Historical query retrieves superseded 2026 Creative Head; current query excludes superseded
  const histRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b1',
    query: '2026 previous Creative Head Head of Marketing',
    asOfDate: '2027-06-01',
  });
  assert(
    histRet.hits.some((h) => h.verificationStatus === 'superseded' && h.title === 'Creative Head'),
    'B1-23: Historical 2026 query retrieves superseded Creative Head',
  );
  const currRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b1',
    query: 'Creative Director Creative Head',
    asOfDate: '2027-06-01',
  });
  assert(
    currRet.hits.some((h) => h.verificationStatus === 'verified' && h.title === 'Creative Director') &&
      !currRet.hits.some((h) => h.verificationStatus === 'superseded'),
    'B1-24: Current query retrieves verified Creative Director and excludes superseded',
  );

  /* ==================== 11. FUTURE-EFFECTIVE ORG FILTERING ==================== */
  const doc2029 = makeDoc('doc-org-2029', 'co-b1', '2029_Future_Org.docx', '2029-01-01');
  st = applyExtractedKnowledgeToState(st, {
    companyId: 'co-b1',
    document: doc2029,
    source: makeSrc(doc2029),
    payload: {
      departments: [{ name: 'AI Innovation Lab 2029', sourceLocation: 'Page 1' }],
      positions: [{ title: 'Chief AI Creative Officer', departmentName: 'AI Innovation Lab 2029', level: 'executive', sourceLocation: 'Page 1' }],
    },
  }).nextState;

  const futureCurrRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-b1',
    query: 'Chief AI Creative Officer Innovation Lab',
    asOfDate: '2027-06-01',
  });
  assert(
    !futureCurrRet.hits.some(
      (h) => h.title.includes('Chief AI') || h.title.includes('AI Innovation Lab 2029'),
    ),
    'B1-25: Future-effective 2029 org entities excluded from current retrieval',
  );

  /* ==================== 14. PORTFOLIO CONTEXT SECTION F ==================== */
  // Also add a proposed position to confirm proposed is NEVER labeled verified
  st.positions!.push({
    id: 'pos-prop-1',
    companyId: 'co-b1',
    entityType: 'position',
    title: 'Proposed Brand Strategist',
    departmentId: mktDept.id,
    status: 'proposed',
    sourceType: 'company_document',
    createdAt: '2026-06-01T00:00:00Z',
    updatedAt: '2026-06-01T00:00:00Z',
    version: 1,
  });
  const portfolio = buildCompanyPortfolioContext(st, 'co-b1', { maxChars: 4200, asOfDate: '2027-06-01' });
  assert(Boolean(portfolio && portfolio.organization), 'B1-26: Portfolio Context includes structured organization object');
  assert(
    Boolean(
      portfolio &&
        portfolio.formattedText.includes('[F. ORGANIZATION]') &&
        portfolio.formattedText.includes('Creative (Parent: Marketing)') &&
        portfolio.formattedText.includes('Creative Director'),
    ),
    'B1-27: Portfolio Context Section F renders department hierarchy & active positions',
  );
  assert(
    Boolean(portfolio && !portfolio.formattedText.includes('AI Innovation Lab 2029') && !portfolio.formattedText.includes('Chief AI Creative Officer')),
    'B1-28: Future-effective 2029 org structure excluded from Portfolio Context Section F',
  );
  assert(
    Boolean(portfolio && portfolio.formattedText.includes('Proposed Brand Strategist') && !portfolio.formattedText.includes('Proposed Brand Strategist (Marketing) [verified]')),
    'B1-29: Proposed position retains [proposed] tag (never presented as verified)',
  );
  assert(Boolean(portfolio && portfolio.charCount <= 4200), 'B1-30: Portfolio Context strictly obeys maxChars budget');

  /* ==================== 12 & 13. COMPANY ISOLATION & PROFESSIONAL KB SEPARATION ==================== */
  const otherRet = retrieveCompanyKnowledge({
    companyKnowledge: st,
    companyId: 'co-other',
    query: 'Creative Director Marketing Department',
  });
  const otherPort = buildCompanyPortfolioContext(st, 'co-other');
  assert(otherRet.hits.length === 0 && otherPort === undefined, 'B1-31: Strict company isolation prevents org leakage to other company');

  const profDoc: KnowledgeDoc = {
    id: 'p1', filename: '01_ORG.md', title: 'Agency Roles Guide', category: 'general',
    priority: 1, status: 'indexed', content: 'General agency roles guide.', chunkCount: 1,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  };
  const profChunk: KnowledgeChunk = {
    id: 'pc1', docId: 'p1', title: 'Agency Roles', headingPath: 'Roles',
    content: 'General agency roles guide for creative teams.',
    tokens: ['general', 'agency', 'roles', 'creative'], chunkIndex: 0,
  };
  const assembled = await assembleKnowledgeContext({
    companyId: 'co-b1',
    taskIntent: 'consult',
    query: 'Creative Director agency roles',
    professionalDocs: [profDoc],
    professionalChunks: [profChunk],
    aiSettings: { geminiApiKey: '' } as any,
    companyKnowledge: st,
  });
  assert(
    assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional') &&
      assembled.context.companyKnowledge.every((h) => h.sourceDomain === 'company'),
    'B1-32: Professional Knowledge remains strictly separated from Company org knowledge',
  );

  /* ==================== 15. LEGACY PRE-B1 SCHEMA COMPATIBILITY ==================== */
  const preB1Raw: any = {
    schemaVersion: 1,
    updatedAt: '2026-06-01T00:00:00Z',
    companyProfiles: [{ id: 'cp1', companyId: 'co-leg', entityType: 'company', name: 'OldCo', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 }],
    departments: [],
    members: [],
    brands: [],
    brandGuidelines: [],
    products: [],
    services: [],
    customerSegments: [],
    competitors: [],
    businessObjectives: [],
    businessStrategies: [],
    businessMetrics: [],
    performanceRecords: [],
    documentFindings: [],
    documents: [],
    sources: [],
    chunks: [],
  };
  const normLeg = normalizeCompanyKnowledgeState(preB1Raw);
  assert(
    Array.isArray(normLeg.positions) &&
      normLeg.positions.length === 0 &&
      Array.isArray(normLeg.reportingRelationships) &&
      normLeg.reportingRelationships.length === 0 &&
      normLeg.companyProfiles[0].status === 'verified',
    'B1-33: Legacy pre-B1 state normalizes safely with zero destructive migration',
  );

  /* ==================== 16. CANONICAL REPORTING RELATIONSHIP (ZERO CONTRADICTION) ==================== */
  {
    // B1-34: Extraction NEVER independently mutates Position.reportsToPositionId
    const freshLead = st.positions!.find((p) => p.title === 'Creative Lead')!;
    assert(
      freshLead.reportsToPositionId === undefined,
      'B1-34: Extracted Position leaves reportsToPositionId undefined (ReportingRelationship is sole source of truth)',
    );

    // B1-35: Deliberately inject contradictory stale reportsToPositionId on Head of Marketing while canonical ReportingRelationship points to Director
    const stContra = normalizeCompanyKnowledgeState(JSON.parse(JSON.stringify(st)));
    const dirPos = stContra.positions!.find((p) => p.title === 'Director')!;
    const mktHeadPos = stContra.positions!.find((p) => p.title === 'Head of Marketing')!;
    const leadPos = stContra.positions!.find((p) => p.title === 'Creative Lead')!;
    mktHeadPos.reportsToPositionId = leadPos.id; // Stale contradictory value!
    const derivedMgr = resolvePositionReportsToId(mktHeadPos, stContra.reportingRelationships, { asOfDate: '2026-06-01' });
    const contraChunks = buildCompanyKnowledgeChunks(stContra, 'co-b1');
    const mktChunk = contraChunks.find((c) => c.parentEntityId === mktHeadPos.id);
    const contraPort = buildCompanyPortfolioContext(stContra, 'co-b1', { asOfDate: '2026-06-01' });
    const portMktHead = contraPort?.organization?.positions.find((p) => p.id === mktHeadPos.id);
    assert(
      derivedMgr === dirPos.id &&
        Boolean(mktChunk?.content.includes('Reports To: Director')) &&
        !Boolean(mktChunk?.content.includes('Reports To: Creative Lead')) &&
        portMktHead?.reportsToTitle === 'Director',
      'B1-35: Canonical ReportingRelationship overrides stale contradictory Position.reportsToPositionId across resolver, chunks & Portfolio Context',
    );

    // B1-36: Superseded ReportingRelationship does NOT resurrect stale Position.reportsToPositionId
    for (const r of stContra.reportingRelationships!) {
      if (r.subordinatePositionId === mktHeadPos.id) r.status = 'superseded';
    }
    assert(
      resolvePositionReportsToId(mktHeadPos, stContra.reportingRelationships, { asOfDate: '2026-06-01' }) === undefined,
      'B1-36: Superseded ReportingRelationship does NOT fall back to stale Position.reportsToPositionId',
    );

    // B1-37: Legacy read-only fallback works ONLY when ZERO ReportingRelationship records exist for that position
    const legacyOnlyPos = { id: 'leg-p1', companyId: 'co-leg', reportsToPositionId: 'leg-mgr' };
    assert(
      resolvePositionReportsToId(legacyOnlyPos, []) === 'leg-mgr',
      'B1-37: Read-only legacy fallback works when zero ReportingRelationship records exist',
    );
  }

  /* ==================== 17. AMBIGUOUS ACTIVE SOLID-LINE RELATIONSHIPS ==================== */
  {
    const mkRel = (
      id: string,
      companyId: string,
      subId: string,
      mgrId: string,
      relationType: 'solid_line' | 'dotted_line',
      status: 'verified' | 'proposed',
      validFrom?: string,
      validTo?: string,
      docName?: string,
    ) => ({
      id,
      companyId,
      entityType: 'reporting_relationship' as const,
      subordinatePositionId: subId,
      managerPositionId: mgrId,
      relationType,
      status,
      effectiveDate: validFrom,
      validFrom,
      validTo,
      documentName: docName || `${id}.docx`,
      sourceLocation: 'Page 1',
      sourceType: 'company_document' as const,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      version: 1,
    });

    const ambState = emptyCompanyKnowledgeState();
    ambState.positions = [
      { id: 'pos-x', companyId: 'co-amb', entityType: 'position', title: 'Position X', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
      { id: 'pos-mgr-a', companyId: 'co-amb', entityType: 'position', title: 'Manager A', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
      { id: 'pos-mgr-b', companyId: 'co-amb', entityType: 'position', title: 'Manager B', status: 'verified', sourceType: 'company_document', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', version: 1 },
    ];
    ambState.reportingRelationships = [
      mkRel('rel-a', 'co-amb', 'pos-x', 'pos-mgr-a', 'solid_line', 'verified', '2026-01-01', '2026-12-31', 'DocA.docx'),
      mkRel('rel-b', 'co-amb', 'pos-x', 'pos-mgr-b', 'solid_line', 'verified', '2026-06-01', '2027-06-01', 'DocB.docx'),
    ];

    // B1-38: Overlapping verified solid-line relationships -> ambiguous=true, managerPositionId=undefined (never arbitrary!)
    const ambRes = resolvePositionReportsTo(ambState.positions[0], ambState.reportingRelationships, { asOfDate: '2026-08-01' });
    assert(
      ambRes.ambiguous === true &&
        ambRes.managerPositionId === undefined &&
        ambRes.source === 'ambiguous_conflict' &&
        ambRes.conflictingManagerIds.includes('pos-mgr-a') &&
        ambRes.conflictingManagerIds.includes('pos-mgr-b') &&
        resolvePositionReportsToId(ambState.positions[0], ambState.reportingRelationships, { asOfDate: '2026-08-01' }) === undefined,
      'B1-38: Overlapping verified solid-line relationships return explicit ambiguity (never arbitrary manager)',
    );

    // B1-39: Chunks & Portfolio Context surface ambiguity and preserve both sources without auto-resolving
    const ambChunks = buildCompanyKnowledgeChunks(ambState, 'co-amb');
    const posXChunk = ambChunks.find((c) => c.parentEntityId === 'pos-x');
    const ambPort = buildCompanyPortfolioContext(ambState, 'co-amb', { asOfDate: '2026-08-01' });
    assert(
      Boolean(posXChunk?.content.includes('[AMBIGUOUS / CONFLICT — requires human review')) &&
        Boolean(ambPort?.formattedText.includes('AMBIGUOUS CONFLICT')) &&
        Boolean(ambPort?.formattedText.includes('CONFLICT: human review required')) &&
        ambState.reportingRelationships.length === 2 &&
        ambState.reportingRelationships[0].documentName === 'DocA.docx' &&
        ambState.reportingRelationships[1].documentName === 'DocB.docx',
      'B1-39: Chunks & Portfolio Context flag ambiguity without auto-resolving and preserve both sources + provenance',
    );

    // B1-40: Non-overlapping periods resolve unambiguously per date
    const nonOverlapRels = [
      mkRel('rel-2025', 'co-amb', 'pos-x', 'pos-mgr-a', 'solid_line', 'verified', '2025-01-01', '2025-12-31'),
      mkRel('rel-2026', 'co-amb', 'pos-x', 'pos-mgr-b', 'solid_line', 'verified', '2026-01-01', '2026-12-31'),
    ];
    const r2025 = resolvePositionReportsTo(ambState.positions[0], nonOverlapRels, { asOfDate: '2025-06-01' });
    const r2026 = resolvePositionReportsTo(ambState.positions[0], nonOverlapRels, { asOfDate: '2026-06-01' });
    assert(
      !r2025.ambiguous && r2025.managerPositionId === 'pos-mgr-a' && !r2026.ambiguous && r2026.managerPositionId === 'pos-mgr-b',
      'B1-40: Non-overlapping solid-line periods resolve unambiguously for each date',
    );

    // B1-41: One solid-line + one dotted-line -> solid-line resolves unambiguously
    const solidAndDotted = [
      mkRel('rel-s', 'co-amb', 'pos-x', 'pos-mgr-a', 'solid_line', 'verified', '2026-01-01'),
      mkRel('rel-d', 'co-amb', 'pos-x', 'pos-mgr-b', 'dotted_line', 'verified', '2026-01-01'),
    ];
    const rSD = resolvePositionReportsTo(ambState.positions[0], solidAndDotted, { asOfDate: '2026-06-01' });
    assert(!rSD.ambiguous && rSD.managerPositionId === 'pos-mgr-a', 'B1-41: Solid-line + dotted-line resolves solid-line unambiguously');

    // B1-42: One verified + one proposed solid-line -> verified wins cleanly
    const verAndProp = [
      mkRel('rel-v', 'co-amb', 'pos-x', 'pos-mgr-a', 'solid_line', 'verified', '2026-01-01'),
      mkRel('rel-p', 'co-amb', 'pos-x', 'pos-mgr-b', 'solid_line', 'proposed', '2026-01-01'),
    ];
    const rVP = resolvePositionReportsTo(ambState.positions[0], verAndProp, { asOfDate: '2026-06-01' });
    assert(!rVP.ambiguous && rVP.managerPositionId === 'pos-mgr-a', 'B1-42: Verified solid-line takes precedence over proposed without false ambiguity');

    // B1-43: Company isolation — Company B relationship never causes ambiguity for Company A
    const crossCoRels = [
      mkRel('rel-co-a', 'co-amb', 'pos-x', 'pos-mgr-a', 'solid_line', 'verified', '2026-01-01'),
      mkRel('rel-co-b', 'co-other-99', 'pos-x', 'pos-mgr-b', 'solid_line', 'verified', '2026-01-01'),
    ];
    const rIso = resolvePositionReportsTo(ambState.positions[0], crossCoRels, { asOfDate: '2026-06-01' });
    assert(!rIso.ambiguous && rIso.managerPositionId === 'pos-mgr-a', 'B1-43: Cross-company solid-line relationship strictly isolated');
  }

  console.log(`\n=== PHASE B1 ORGANIZATIONAL STRUCTURE SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
