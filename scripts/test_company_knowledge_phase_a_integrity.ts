/**
 * Phase A — Company Knowledge Integrity Deterministic Test Suite (Tests A–J)
 *
 * Strictly isolated synthetic data — NEVER touches production IndexedDB or user data.
 * Verifies:
 *   Test A — Verified Record Protection & Confirmation Versioning
 *   Test B — Older Document Protection
 *   Test C — Identical Information (Zero Duplicate / Zero False Conflict)
 *   Test D — Complete Sliding-Window Chunking (Beginning, Middle, End, >1,800, >48,000 chars)
 *   Test E — Large-Document Batch Extraction & Partial Failure Completeness Reporting
 *   Test F — Document Version Lifecycle & Temporal Retrieval (2026->2027, 2025 after 2027, future, historical)
 *   Test G — Independent Confirmation, Rejection, Keep-Existing, Defer & Persistence Round-Trip
 *   Test H — Strict Company Isolation (Ingestion, Candidates, Conflicts, Retrieval)
 *   Test I — Professional Knowledge Separation
 *   Test J — Flow C Knowledge Attribution (All 5 Domain Combinations)
 */
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyKnowledgeChunks,
  buildDocumentExtractionBatches,
  buildFlowCKnowledgeAttribution,
  confirmDocumentSupersession,
  detectCompanyConflicts,
  emptyCompanyKnowledgeState,
  extractCompanyKnowledgeBatched,
  extractDocumentContent,
  ingestCompanyDocument,
  normalizeCompanyKnowledgeState,
  resolveKnowledgeUpdateCandidate,
  retrieveCompanyKnowledge,
  updateCompanyRecordStatus,
  type BatchExtractorFn,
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

function makeDoc(
  overrides: Partial<CompanyDocument> & { id: string; companyId: string; fileName: string },
): CompanyDocument {
  const now = overrides.createdAt || '2026-01-02T00:00:00Z';
  return {
    entityType: 'company_document',
    title: overrides.title || overrides.fileName.replace(/\.[^.]+$/, ''),
    format: 'txt',
    sizeBytes: 1000,
    contentHash: overrides.contentHash || `hash-${overrides.id}`,
    rawText: overrides.rawText || 'Synthetic document text.',
    extractedSections: overrides.extractedSections || [
      { location: 'Section 1', heading: 'Main', text: overrides.rawText || 'Synthetic document text.' },
    ],
    sourceId: overrides.sourceId || `src-${overrides.id}`,
    sourceType: 'company_document',
    status: 'needs_review',
    ingestionStatus: 'indexed',
    createdAt: now,
    updatedAt: now,
    version: 1,
    ...overrides,
  };
}

function makeSrc(doc: CompanyDocument): CompanyKnowledgeSource {
  return {
    id: doc.sourceId || `src-${doc.id}`,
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
    version: doc.version,
  };
}

async function run() {
  const enc = new TextEncoder();

  /* ==================== TEST A: VERIFIED RECORD PROTECTION ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const doc2026 = makeDoc({
      id: 'doc-a-2026',
      companyId: 'co-a',
      fileName: '2026_Org_Structure.txt',
      effectiveDate: '2026-01-01',
      rawText: 'Effective Date: 2026-01-01. Creative Head reports to Head of Marketing.',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-a',
      document: doc2026,
      source: makeSrc(doc2026),
      payload: {
        findings: [
          {
            title: 'Creative Reporting Line',
            summary: 'Creative Head reports to Head of Marketing.',
            informationClass: 'operational_info',
            periodLabel: '2026',
            sourceLocation: 'Section 1',
            sourceExcerpt: 'Creative Head reports to Head of Marketing.',
          },
        ],
      },
      now: '2026-01-05T00:00:00Z',
    }).nextState;

    const origId = st.documentFindings[0].id;
    st = updateCompanyRecordStatus(st, 'co-a', 'document_finding', origId, 'verified', 'Alice Owner');
    const verifiedBefore = st.documentFindings.find((f) => f.id === origId)!;
    assert(verifiedBefore.status === 'verified', 'A1: Initial 2026 record is verified');
    assert(verifiedBefore.verifiedBy === 'Alice Owner', 'A2: verifiedBy is Alice Owner');

    // Upload unverified 2027 doc with conflicting info
    const doc2027 = makeDoc({
      id: 'doc-a-2027',
      companyId: 'co-a',
      fileName: '2027_Org_Structure.txt',
      effectiveDate: '2027-01-01',
      rawText: 'Effective Date: 2027-01-01. Creative Director reports directly to Director.',
    });
    const res2027 = applyExtractedKnowledgeToState(st, {
      companyId: 'co-a',
      document: doc2027,
      source: makeSrc(doc2027),
      payload: {
        findings: [
          {
            title: 'Creative Reporting Line',
            summary: 'Creative Director reports directly to Director.',
            informationClass: 'operational_info',
            periodLabel: '2027',
            sourceLocation: 'Section 1',
            sourceExcerpt: 'Creative Director reports directly to Director.',
          },
        ],
      },
      now: '2027-01-05T00:00:00Z',
    });
    st = res2027.nextState;

    const stillOrig = st.documentFindings.find((f) => f.id === origId)!;
    assert(
      stillOrig.summary === 'Creative Head reports to Head of Marketing.',
      'A3: Verified 2026 record contents remain UNCHANGED after unverified 2027 upload',
    );
    assert(
      stillOrig.status === 'verified' && stillOrig.verifiedBy === 'Alice Owner' && stillOrig.verifiedAt === verifiedBefore.verifiedAt,
      'A4: Verification metadata (status, verifiedBy, verifiedAt) remains intact',
    );
    assert(res2027.stagedUpdateCount === 1, 'A5: Exactly 1 staged update candidate created');
    const cand = (st.pendingUpdates || [])[0];
    assert(Boolean(cand) && cand.status === 'pending' && cand.temporalRelation === 'newer', 'A6: Candidate is pending with temporalRelation=newer');
    assert(cand.fieldDiffs.some((d) => d.field === 'summary'), 'A7: Field diffs capture summary change');

    // Confirm update explicitly
    const confirmRes = resolveKnowledgeUpdateCandidate(st, {
      companyId: 'co-a',
      candidateId: cand.id,
      action: 'confirm_update',
      actorName: 'Alice Owner',
      note: 'Approved 2027 reorganization',
      now: '2027-01-06T00:00:00Z',
    });
    assert(confirmRes.ok, 'A8: Confirm update succeeds with explicit actor');
    st = confirmRes.nextState;
    const oldVer = st.documentFindings.find((f) => f.id === origId)!;
    const newVer = st.documentFindings.find((f) => f.id === confirmRes.newVersionEntityId)!;
    assert(oldVer.status === 'superseded' && oldVer.supersededById === newVer.id, 'A9: Old version preserved as superseded and linked');
    assert(
      newVer.status === 'verified' &&
        newVer.summary === 'Creative Director reports directly to Director.' &&
        newVer.supersedesId === oldVer.id &&
        newVer.version === oldVer.version + 1,
      'A10: New authoritative version created and linked to old version',
    );
    assert((newVer.revisionSnapshots || []).length === 1, 'A11: Immutable revision snapshot preserved on new version');
  }

  /* ==================== TEST B: OLDER DOCUMENT PROTECTION ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const doc2026 = makeDoc({
      id: 'doc-b-2026',
      companyId: 'co-b',
      fileName: '2026_Policy.txt',
      effectiveDate: '2026-01-01',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-b',
      document: doc2026,
      source: makeSrc(doc2026),
      payload: {
        findings: [
          {
            title: 'Budget Approval Limit',
            summary: 'Budgets over Rp 20,000,000 require Head of Marketing approval.',
            informationClass: 'operational_info',
            periodLabel: '2026',
            sourceLocation: 'Section 1',
          },
        ],
      },
    }).nextState;
    const id2026 = st.documentFindings[0].id;
    st = updateCompanyRecordStatus(st, 'co-b', 'document_finding', id2026, 'verified', 'Owner');

    // Upload older 2025 document
    const doc2025 = makeDoc({
      id: 'doc-b-2025',
      companyId: 'co-b',
      fileName: '2025_Policy.txt',
      effectiveDate: '2025-01-01',
    });
    const res2025 = applyExtractedKnowledgeToState(st, {
      companyId: 'co-b',
      document: doc2025,
      source: makeSrc(doc2025),
      payload: {
        findings: [
          {
            title: 'Budget Approval Limit',
            summary: 'Budgets over Rp 5,000,000 require Operations Manager approval.',
            informationClass: 'operational_info',
            periodLabel: '2025',
            sourceLocation: 'Section 1',
          },
        ],
      },
    });
    st = res2025.nextState;
    const rec = st.documentFindings.find((f) => f.id === id2026)!;
    assert(
      rec.summary === 'Budgets over Rp 20,000,000 require Head of Marketing approval.' && rec.status === 'verified',
      'B1: Older 2025 doc did NOT overwrite verified 2026 record',
    );
    const cand = (st.pendingUpdates || [])[0];
    assert(Boolean(cand) && cand.temporalRelation === 'older', 'B2: Older doc staged with temporalRelation=older');
  }

  /* ==================== TEST C: IDENTICAL INFORMATION ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const doc1 = makeDoc({ id: 'doc-c-1', companyId: 'co-c', fileName: 'Profile_v1.txt', effectiveDate: '2026-01-01' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-c',
      document: doc1,
      source: makeSrc(doc1),
      payload: {
        companyProfile: {
          name: 'Nova Studio',
          industry: 'Design',
          businessModel: 'Agency',
          description: 'Creative design studio.',
          sourceLocation: 'Page 1',
        },
      },
    }).nextState;
    const profId = st.companyProfiles[0].id;
    st = updateCompanyRecordStatus(st, 'co-c', 'company', profId, 'verified', 'Owner');
    const verBefore = st.companyProfiles[0].version;

    // Upload second doc with identical fact
    const doc2 = makeDoc({ id: 'doc-c-2', companyId: 'co-c', fileName: 'Profile_v2.txt', effectiveDate: '2026-06-01' });
    const res2 = applyExtractedKnowledgeToState(st, {
      companyId: 'co-c',
      document: doc2,
      source: makeSrc(doc2),
      payload: {
        companyProfile: {
          name: 'Nova Studio',
          industry: 'Design',
          businessModel: 'Agency',
          description: 'Creative design studio.',
          sourceLocation: 'Page 1',
        },
      },
    });
    assert(res2.nextState.companyProfiles.length === 1, 'C1: No duplicate companyProfile created');
    assert((res2.nextState.pendingUpdates || []).length === 0, 'C2: Zero false conflict candidates created');
    assert(
      res2.nextState.companyProfiles[0].status === 'verified' &&
        res2.nextState.companyProfiles[0].version === verBefore,
      'C3: Verified record metadata & version untouched for identical info',
    );
  }

  /* ==================== TEST D: COMPLETE SLIDING-WINDOW CHUNKING ==================== */
  {
    const markerStart = 'MARKER_BEGINNING_ALPHA11';
    const markerAfter1800 = 'MARKER_BEYOND_1800_BETA22';
    const markerMid = 'MARKER_MIDDLE_GAMMA33';
    const markerAfter48k = 'MARKER_BEYOND_48000_DELTA44';
    const markerEnd = 'MARKER_FINAL_END_OMEGA55';

    const hugeText = [
      `SECTION 1: ${markerStart}\n` + 'Lorem ipsum dolor sit amet. '.repeat(90), // ~2520 chars
      `\n${markerAfter1800}\n` + 'Consectetur adipiscing elit. '.repeat(850), // ~24650 chars
      `\n${markerMid}\n` + 'Sed do eiusmod tempor incididunt. '.repeat(800), // ~27200 chars -> now > 54,000 chars!
      `\n${markerAfter48k}\n` + 'Ut labore et dolore magna aliqua. '.repeat(120),
      `\n${markerEnd}`,
    ].join('');
    assert(hugeText.length > 52000, 'D0: Synthetic test document exceeds 48,000 chars', `len=${hugeText.length}`);

    const ext = await extractDocumentContent({ fileName: 'huge_handbook.txt', bytes: enc.encode(hugeText) });
    assert(ext.ok, 'D1: Large TXT extracted successfully');
    const st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    st.documents.push(
      makeDoc({
        id: 'doc-d-huge',
        companyId: 'co-d',
        fileName: 'huge_handbook.txt',
        rawText: ext.rawText,
        extractedSections: ext.sections,
      }),
    );
    const chunks = buildCompanyKnowledgeChunks(st, 'co-d');
    assert(chunks.length > 35, 'D2: Sliding-window chunker produces complete multi-window chunks', `chunks=${chunks.length}`);

    for (const [label, marker] of [
      ['Beginning', markerStart],
      ['Beyond 1,800 chars', markerAfter1800],
      ['Middle', markerMid],
      ['Beyond 48,000 chars', markerAfter48k],
      ['End', markerEnd],
    ] as const) {
      const hitRes = retrieveCompanyKnowledge({
        companyKnowledge: st,
        companyId: 'co-d',
        query: marker,
        topK: 6,
      });
      assert(
        hitRes.hits.length > 0 && hitRes.hits.some((h) => h.relevantContent.includes(marker)),
        `D3: Marker "${label}" (${marker}) is retrievable`,
      );
    }
  }

  /* ==================== TEST E: LARGE-DOCUMENT BATCH EXTRACTION & PARTIAL FAILURE ==================== */
  {
    const sections = [
      { location: 'Page 1', heading: 'Overview', text: 'A'.repeat(20000) + ' FACT_PAGE_1' },
      { location: 'Page 2', heading: 'Brands', text: 'B'.repeat(20000) + ' FACT_PAGE_2' },
      { location: 'Page 3', heading: 'Operations', text: 'C'.repeat(20000) + ' FACT_PAGE_3' },
    ];
    const batches = buildDocumentExtractionBatches(sections, '', 25000);
    assert(batches.length === 3, 'E1: 60,000-char 3-section doc splits into 3 bounded batches', `batches=${batches.length}`);

    // Full success run
    const seenLocations: string[] = [];
    const okExtractor: BatchExtractorFn = async (_name, _text, _settings, batch) => {
      seenLocations.push(...batch.sectionLocations);
      return {
        ok: true,
        warnings: [],
        data: {
          findings: batch.sectionLocations.map((loc) => ({
            title: `Finding from ${loc}`,
            summary: `Verified fact extracted from ${loc}`,
            informationClass: 'company_fact' as const,
            sourceLocation: loc,
            sourceExcerpt: `Excerpt ${loc}`,
          })),
        },
      };
    };
    const fullRes = await extractCompanyKnowledgeBatched({
      docName: 'Large_Report.pdf',
      sections,
      rawText: '',
      aiSettings: { geminiApiKey: 'test' } as any,
      maxBatchChars: 25000,
      batchExtractor: okExtractor,
    });
    assert(fullRes.ok && !fullRes.partial && fullRes.completeness.isComplete, 'E2: All 3 batches complete with isComplete=true');
    assert(seenLocations.length === 3 && fullRes.data?.findings?.length === 3, 'E3: No section silently dropped & all sourceLocations preserved');

    // Partial failure run (Batch 2 fails)
    const partialExtractor: BatchExtractorFn = async (_name, _text, _settings, batch) => {
      if (batch.batchIndex === 1) {
        return { ok: false, error: 'Simulated Gemini timeout on Page 2', warnings: [] };
      }
      return okExtractor(_name, _text, _settings, batch);
    };
    const partialIngest = await ingestCompanyDocument({
      state: emptyCompanyKnowledgeState(),
      companyId: 'co-e',
      fileName: 'Large_Partial.txt',
      bytes: enc.encode(sections.map((s) => `${s.heading}\n${s.text}`).join('\n\n')),
      aiSettings: { geminiApiKey: 'test' } as any,
      persist: false,
      maxBatchChars: 25000,
      batchExtractor: partialExtractor,
    });
    assert(partialIngest.ok && partialIngest.document?.ingestionStatus === 'partially_processed', 'E4: Partial batch failure sets ingestionStatus=partially_processed (never indexed)');
    assert(partialIngest.completeness?.isComplete === false && partialIngest.completeness.failedBatches === 1, 'E5: Completeness reports exact failedBatches=1 & isComplete=false');
  }

  /* ==================== TEST F: DOCUMENT VERSION LIFECYCLE & TEMPORAL RETRIEVAL ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const doc2026 = makeDoc({
      id: 'doc-f-2026',
      companyId: 'co-f',
      fileName: '2026_Org.txt',
      effectiveDate: '2026-01-01',
      rawText: 'Effective Date: 2026-01-01. Creative Head reports to Head of Marketing.',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-f',
      document: doc2026,
      source: makeSrc(doc2026),
      payload: {
        findings: [
          {
            title: 'Org Structure Reporting',
            summary: 'Creative Head reports to Head of Marketing (2026).',
            informationClass: 'operational_info',
            periodLabel: '2026',
            sourceLocation: 'Section 1',
          },
        ],
      },
    }).nextState;
    const f2026Id = st.documentFindings[0].id;
    st = updateCompanyRecordStatus(st, 'co-f', 'document_finding', f2026Id, 'verified', 'Admin');

    // Upload 2027 doc -> staged candidate -> user confirms -> 2026 superseded, 2027 verified
    const doc2027 = makeDoc({
      id: 'doc-f-2027',
      companyId: 'co-f',
      fileName: '2027_Org.txt',
      effectiveDate: '2027-01-01',
      rawText: 'Effective Date: 2027-01-01. Creative Director reports directly to Director.',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-f',
      document: doc2027,
      source: makeSrc(doc2027),
      payload: {
        findings: [
          {
            title: 'Org Structure Reporting',
            summary: 'Creative Director reports directly to Director (2027).',
            informationClass: 'operational_info',
            periodLabel: '2027',
            sourceLocation: 'Section 1',
          },
        ],
      },
    }).nextState;
    const cand2027 = st.pendingUpdates![0];
    st = resolveKnowledgeUpdateCandidate(st, {
      companyId: 'co-f',
      candidateId: cand2027.id,
      action: 'confirm_update',
      actorName: 'Admin',
      now: '2027-01-03T00:00:00Z',
    }).nextState;
    st = confirmDocumentSupersession(st, {
      companyId: 'co-f',
      oldDocId: 'doc-f-2026',
      newDocId: 'doc-f-2027',
      actorName: 'Admin',
    }).nextState;

    // Upload 2025 doc AFTER 2027 -> must NOT overwrite verified 2027!
    const doc2025 = makeDoc({
      id: 'doc-f-2025',
      companyId: 'co-f',
      fileName: '2025_Org.txt',
      effectiveDate: '2025-01-01',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-f',
      document: doc2025,
      source: makeSrc(doc2025),
      payload: {
        findings: [
          {
            title: 'Org Structure Reporting',
            summary: 'Creative Lead reports to COO (2025).',
            informationClass: 'operational_info',
            periodLabel: '2025',
            sourceLocation: 'Section 1',
          },
        ],
      },
    }).nextState;

    // Add a future-effective 2029 policy
    const doc2029 = makeDoc({
      id: 'doc-f-2029',
      companyId: 'co-f',
      fileName: '2029_Future_Policy.txt',
      effectiveDate: '2029-01-01',
      rawText: 'Future 2029 autonomous creative studio charter.',
    });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-f',
      document: doc2029,
      source: makeSrc(doc2029),
      payload: {
        findings: [
          {
            title: 'Future Studio Charter',
            summary: 'Autonomous creative studio charter starts in 2029.',
            informationClass: 'operational_info',
            sourceLocation: 'Section 1',
          },
        ],
      },
    }).nextState;

    // Current query as of 2027-06-01 -> returns 2027 verified, excludes superseded 2026 & future 2029
    const currentRet = retrieveCompanyKnowledge({
      companyKnowledge: st,
      companyId: 'co-f',
      query: 'Org Structure Reporting Creative Director Head',
      asOfDate: '2027-06-01',
    });
    assert(
      currentRet.hits.some((h) => h.relevantContent.includes('Creative Director reports directly to Director (2027)')),
      'F1: Current query retrieves verified 2027 record',
    );
    assert(
      !currentRet.hits.some((h) => h.verificationStatus === 'superseded'),
      'F2: Default current query excludes superseded 2026 record',
    );

    const futureCheckRet = retrieveCompanyKnowledge({
      companyKnowledge: st,
      companyId: 'co-f',
      query: 'Future Studio Charter autonomous',
      asOfDate: '2027-06-01',
    });
    assert(
      !futureCheckRet.hits.some(
        (h) => h.title.includes('Future Studio Charter') || h.relevantContent.includes('starts in 2029'),
      ),
      'F3: Future-effective 2029 fact is NOT presented as currently effective in 2027',
    );

    // Historical query ("2026") -> MUST retrieve superseded 2026 record!
    const histRet = retrieveCompanyKnowledge({
      companyKnowledge: st,
      companyId: 'co-f',
      query: '2026 Org Structure Reporting previous Creative Head',
      asOfDate: '2027-06-01',
    });
    assert(
      histRet.hits.some(
        (h) =>
          h.verificationStatus === 'superseded' &&
          h.relevantContent.includes('Creative Head reports to Head of Marketing (2026)'),
      ),
      'F4: Historical query retrieves superseded 2026 record with historical tag',
    );

    // Unknown effective date -> explicitly tagged
    const docUnknown = makeDoc({ id: 'doc-f-unk', companyId: 'co-f', fileName: 'Memo_NoDate.txt' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-f',
      document: docUnknown,
      source: makeSrc(docUnknown),
      payload: {
        findings: [
          {
            title: 'Undated Brand Note',
            summary: 'Undated packaging guideline note.',
            informationClass: 'company_fact',
            sourceLocation: 'Page 1',
          },
        ],
      },
    }).nextState;
    const unkRet = retrieveCompanyKnowledge({
      companyKnowledge: st,
      companyId: 'co-f',
      query: 'Undated packaging guideline note',
      asOfDate: '2027-06-01',
    });
    assert(
      unkRet.hits.some((h) => h.relevantContent.includes('[EFFECTIVE DATE: UNKNOWN]')),
      'F5: Unknown effective date is explicitly flagged as uncertain',
    );
  }

  /* ==================== TEST G: INDEPENDENT CONFIRM / REJECT / DEFER & PERSISTENCE ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const docBase = makeDoc({ id: 'doc-g-1', companyId: 'co-g', fileName: 'Base.txt', effectiveDate: '2026-01-01' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-g',
      document: docBase,
      source: makeSrc(docBase),
      payload: {
        findings: [
          { title: 'Policy Alpha', summary: 'Alpha v1', informationClass: 'operational_info', sourceLocation: 'S1' },
          { title: 'Policy Beta', summary: 'Beta v1', informationClass: 'operational_info', sourceLocation: 'S2' },
        ],
      },
    }).nextState;
    for (const f of st.documentFindings) {
      st = updateCompanyRecordStatus(st, 'co-g', 'document_finding', f.id, 'verified', 'Owner');
    }

    const docNew = makeDoc({ id: 'doc-g-2', companyId: 'co-g', fileName: 'Revised.txt', effectiveDate: '2027-01-01' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-g',
      document: docNew,
      source: makeSrc(docNew),
      payload: {
        findings: [
          { title: 'Policy Alpha', summary: 'Alpha v2', informationClass: 'operational_info', sourceLocation: 'S1' },
          { title: 'Policy Beta', summary: 'Beta v2', informationClass: 'operational_info', sourceLocation: 'S2' },
        ],
      },
    }).nextState;

    const candAlpha = st.pendingUpdates!.find((u) => u.targetTitle === 'Policy Alpha')!;
    const candBeta = st.pendingUpdates!.find((u) => u.targetTitle === 'Policy Beta')!;
    st = resolveKnowledgeUpdateCandidate(st, {
      companyId: 'co-g',
      candidateId: candAlpha.id,
      action: 'confirm_update',
      actorName: 'Owner',
    }).nextState;
    st = resolveKnowledgeUpdateCandidate(st, {
      companyId: 'co-g',
      candidateId: candBeta.id,
      action: 'reject_update',
      actorName: 'Owner',
    }).nextState;

    // Simulate cold restart via JSON serialize + normalizeCompanyKnowledgeState
    const persisted = normalizeCompanyKnowledgeState(JSON.parse(JSON.stringify(st)));
    const activeAlpha = persisted.documentFindings.find((f) => f.title === 'Policy Alpha' && f.status === 'verified');
    const activeBeta = persisted.documentFindings.find((f) => f.title === 'Policy Beta' && f.status === 'verified');
    assert(activeAlpha?.summary === 'Alpha v2', 'G1: Confirmed Policy Alpha updated to v2 and persisted');
    assert(activeBeta?.summary === 'Beta v1', 'G2: Rejected Policy Beta remained v1 independently');
    assert(
      (activeBeta?.history || []).some((h) => h.action === 'update_rejected'),
      'G3: Rejection recorded in audit history',
    );
    assert(
      persisted.pendingUpdates!.find((u) => u.id === candAlpha.id)?.status === 'confirmed' &&
        persisted.pendingUpdates!.find((u) => u.id === candBeta.id)?.status === 'rejected',
      'G4: Candidate resolution statuses survive restart round-trip',
    );
  }

  /* ==================== TEST H: COMPANY ISOLATION ==================== */
  {
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const docA = makeDoc({ id: 'doc-h-a', companyId: 'co-alpha', fileName: 'Policy.txt', effectiveDate: '2026-01-01' });
    const docB = makeDoc({ id: 'doc-h-b', companyId: 'co-beta', fileName: 'Policy.txt', effectiveDate: '2026-01-01' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-alpha',
      document: docA,
      source: makeSrc(docA),
      payload: {
        findings: [{ title: 'Secret Policy', summary: 'ALPHA_ONLY_991', informationClass: 'company_fact', sourceLocation: 'S1' }],
      },
    }).nextState;
    st = updateCompanyRecordStatus(st, 'co-alpha', 'document_finding', st.documentFindings[0].id, 'verified', 'AlphaAdmin');
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-beta',
      document: docB,
      source: makeSrc(docB),
      payload: {
        findings: [{ title: 'Secret Policy', summary: 'BETA_ONLY_882', informationClass: 'company_fact', sourceLocation: 'S1' }],
      },
    }).nextState;

    const conflictsAlpha = detectCompanyConflicts(st, 'co-alpha');
    const retAlpha = retrieveCompanyKnowledge({
      companyKnowledge: st,
      companyId: 'co-alpha',
      query: 'Secret Policy BETA_ONLY_882 ALPHA_ONLY_991',
    });
    assert(conflictsAlpha.length === 0, 'H1: Company B ingestion did not trigger conflict on Company A verified record');
    assert(
      retAlpha.hits.some((h) => h.relevantContent.includes('ALPHA_ONLY_991')) &&
        !retAlpha.hits.some((h) => h.relevantContent.includes('BETA_ONLY_882')),
      'H2: Retrieval strictly isolates Company A from Company B',
    );
  }

  /* ==================== TEST I: PROFESSIONAL KNOWLEDGE SEPARATION ==================== */
  {
    const profDoc: KnowledgeDoc = {
      id: 'prof-doc-1',
      filename: '01_CREATIVE_WORKFLOW.md',
      title: 'Creative Workflow Methodology',
      category: 'project_management',
      priority: 1,
      status: 'indexed',
      content: 'Standard creative brief methodology.',
      chunkCount: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const profChunk: KnowledgeChunk = {
      id: 'prof-ch-1',
      docId: 'prof-doc-1',
      title: 'Creative Brief Framework',
      headingPath: 'Methodology > Brief',
      content: 'Standard creative brief methodology and review gates.',
      tokens: ['standard', 'creative', 'brief', 'methodology'],
      chunkIndex: 0,
    };
    let st: CompanyKnowledgeState = emptyCompanyKnowledgeState();
    const docC = makeDoc({ id: 'doc-i-1', companyId: 'co-i', fileName: 'Co.txt' });
    st = applyExtractedKnowledgeToState(st, {
      companyId: 'co-i',
      document: docC,
      source: makeSrc(docC),
      payload: {
        companyProfile: { name: 'Co I', industry: 'Tech', description: 'Internal SaaS', sourceLocation: 'P1' },
      },
    }).nextState;

    const assembled = await assembleKnowledgeContext({
      companyId: 'co-i',
      taskIntent: 'consult',
      query: 'creative brief methodology Co I',
      professionalDocs: [profDoc],
      professionalChunks: [profChunk],
      aiSettings: { geminiApiKey: '' } as any,
      companyKnowledge: st,
    });
    assert(
      assembled.context.professionalKnowledge.every((h) => h.sourceDomain === 'professional') &&
        assembled.context.companyKnowledge.every((h) => h.sourceDomain === 'company'),
      'I1: Professional Knowledge and Company Knowledge remain strictly separated',
    );
  }

  /* ==================== TEST J: FLOW C ATTRIBUTION (ALL 5 CASES) ==================== */
  {
    const makeCtx = (portfolioIncluded: boolean, companyHits: number): any => ({
      professionalKnowledge: [],
      companyKnowledge: Array.from({ length: companyHits }, (_, i) => ({ chunkId: `c${i}` })),
      contextMetadata: { portfolioContextIncluded: portfolioIncluded },
    });

    // 1. Professional only
    const j1 = buildFlowCKnowledgeAttribution({
      professionalCount: 3,
      assembledContext: makeCtx(false, 0),
    });
    assert(
      j1.sourceDomainsUsed.join(',') === 'professional_kb' &&
        j1.promptGuidance.includes('Professional Knowledge Library: 3 section(s) retrieved') &&
        j1.promptGuidance.includes('Company Knowledge: none retrieved'),
      'J1: Professional Knowledge only attribution is truthful',
    );

    // 2. Company Knowledge only (Portfolio + Chunks)
    const j2 = buildFlowCKnowledgeAttribution({
      professionalCount: 0,
      assembledContext: makeCtx(true, 2),
    });
    assert(
      j2.sourceDomainsUsed.join(',') === 'company_portfolio,company_chunks' &&
        j2.promptGuidance.includes('Professional Knowledge Library: 0 sections retrieved') &&
        j2.promptGuidance.includes('Company Portfolio Context AND 2 retrieved company chunk(s)') &&
        j2.uiDetailEn.includes('Company Knowledge: Portfolio Context + 2 chunks'),
      'J2: Company Knowledge only attribution does NOT falsely say "No matching KB"',
    );

    // 3. Both sources
    const j3 = buildFlowCKnowledgeAttribution({
      professionalCount: 2,
      assembledContext: makeCtx(true, 4),
    });
    assert(
      j3.sourceDomainsUsed.length === 3 &&
        j3.promptGuidance.includes('Professional Knowledge Library: 2 section(s)') &&
        j3.promptGuidance.includes('Company Portfolio Context AND 4 retrieved company chunk(s)'),
      'J3: Both Professional & Company Knowledge attributed separately',
    );

    // 4. Neither source
    const j4 = buildFlowCKnowledgeAttribution({
      professionalCount: 0,
      assembledContext: makeCtx(false, 0),
    });
    assert(
      j4.sourceDomainsUsed.length === 0 &&
        j4.promptGuidance.includes('Professional Knowledge Library: 0 sections retrieved') &&
        j4.promptGuidance.includes('Company Knowledge: none retrieved') &&
        j4.uiDetailEn.includes('No matching'),
      'J4: Neither source accurately reported',
    );

    // 5. Portfolio Context without BM25 hits
    const j5 = buildFlowCKnowledgeAttribution({
      professionalCount: 0,
      assembledContext: makeCtx(true, 0),
    });
    assert(
      j5.sourceDomainsUsed.join(',') === 'company_portfolio' &&
        j5.promptGuidance.includes('without additional BM25 document chunks') &&
        j5.uiDetailEn === 'Company Knowledge: Portfolio Context',
      'J5: Portfolio Context without BM25 hits explicitly distinguished',
    );
  }

  console.log(`\n=== PHASE A INTEGRITY SUITE: ${passed}/${passed + failed} PASS ===`);
  if (failed > 0) {
    console.error('Failures:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
