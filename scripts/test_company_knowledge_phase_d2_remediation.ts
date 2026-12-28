/**
 * Phase D2 — Live Pilot Quality Remediation Deterministic Test Suite
 *
 * Incremental test coverage:
 * - D2.1 (D2-01..D2-05): Gated Primary Company Alias Safety + Auditable Provenance + Self-Pollution Fix
 * - D2.2 (D2-06..D2-08): Numeric SKU Deduplication + Prompt Refinements + Historical Positions + Regulatory Policy + GTB External SOP/Policy
 * - D2.3 (D2-09..D2-13): Cross-Document Social Channel Verification Conflict Detector + Evidence Boundaries + Ambiguity + Deduplication
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  buildDocumentUnderstandingPrompt,
  derivePrimaryCompanyAliases,
  detectCompanyKnowledgeConflicts,
  doesSubjectMatchPrimaryCompany,
  emptyCompanyKnowledgeState,
  extractCrossDocumentChannelEvidence,
  isInternalPrimaryRecord,
  recordConflictGovernanceDecision,
  type CompanyDocument,
  type CompanyKnowledgeSource,
  type GeminiExtractedCompanyPayload,
} from '../src/ai/companyKnowledge';

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

const COMPANY_MAL = 'co-d2-mal';
const PRIMARY_NO_ACRONYM = 'PT Mantra Aji Logistik';
const NOW = '2026-12-27T10:00:00.000Z';

function makeDoc(rawText: string, id = 'doc-d2-1', fileName = 'doc1.md'): CompanyDocument {
  return {
    id,
    companyId: COMPANY_MAL,
    entityType: 'company_document',
    title: fileName,
    fileName,
    format: fileName.endsWith('.docx') ? 'docx' : 'md',
    ingestionStatus: 'processing',
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    effectiveDate: '2026-12-26',
    documentDate: '2026-12-26',
    rawText,
  };
}

function makeSource(docId = 'doc-d2-1', fileName = 'doc1.md'): CompanyKnowledgeSource {
  return {
    id: `src-${docId}`,
    companyId: COMPANY_MAL,
    entityType: 'knowledge_source',
    name: fileName,
    sourceKind: 'company_document',
    documentId: docId,
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    effectiveDate: '2026-12-26',
  };
}

async function main() {
  console.log('\n=== Phase D2 Remediation Deterministic Test Suite ===\n');

  // ---------- D2.1 TESTS ----------

  await runTest('D2-01: Derived initialism "MAL" is NOT activated when undeclared in document and unconfigured', () => {
    const aliases = derivePrimaryCompanyAliases({
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      docText: 'Dokumen ini menyebut PT Mantra Aji Logistik tanpa deklarasi singkatan.',
      sourceDocumentId: 'doc-undeclared',
    });
    assert.equal(aliases.length, 0, 'Undeclared derived initialism must NOT become an active alias');
    assert.equal(
      doesSubjectMatchPrimaryCompany('MAL', PRIMARY_NO_ACRONYM, aliases),
      false,
      'Undeclared "MAL" must NOT match primary company',
    );
  });

  await runTest('D2-02: Explicitly declared "PT Mantra Aji Logistik (MAL)" activates MAL with auditable document_declaration provenance (needs_review, never auto-verified)', () => {
    const docText = 'PT Mantra Aji Logistik (MAL) | Distributor resmi rokok HS.\n[KONFLIK] Kantor pusat MAL: Bantul vs Sleman.\n[KONFLIK] Jumlah karyawan MAL: 51-200 vs 251-500.';
    const aliases = derivePrimaryCompanyAliases({
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      docText,
      sourceDocumentId: 'doc-d2-mal',
    });
    assert.equal(aliases.length, 1);
    assert.equal(aliases[0].alias, 'MAL');
    assert.equal(aliases[0].canonicalEntity, 'PT Mantra Aji Logistik');
    assert.equal(aliases[0].sourceType, 'document_declaration');
    assert.equal(aliases[0].sourceDocumentId, 'doc-d2-mal');
    assert.equal(aliases[0].verificationStatus, 'needs_review', 'Document-declared alias must NEVER be auto-verified');

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(docText, 'doc-d2-mal'),
      source: makeSource('doc-d2-mal'),
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Conflicting MAL Headquarters Location',
            summary: 'Bantul vs Sleman.',
            informationClass: 'conflicting_information',
            subjectCompanyName: 'MAL',
            sourceLocation: 'Section 5',
            sourceExcerpt: '[KONFLIK] Kantor pusat: Bantul vs Sleman.',
          },
          {
            title: 'Conflicting MAL Employee Count',
            summary: '51-200 vs 251-500.',
            informationClass: 'conflicting_information',
            subjectCompanyName: 'MAL',
            sourceLocation: 'Section 5',
            sourceExcerpt: '[KONFLIK] Jumlah karyawan: 51-200 vs 251-500.',
          },
        ],
      },
    });

    assert.equal(res.activatedPrimaryAliases.length, 1);
    assert.equal(res.nextState.documentFindings.length, 2);
    for (const f of res.nextState.documentFindings) {
      assert.equal(isInternalPrimaryRecord(f), true, 'MAL internal conflicts must remain primary/internal when (MAL) is declared in doc');
      assert.equal(f.status, 'needs_review');
    }
  });

  await runTest('D2-03: Explicitly configured primaryCompanyAliases activates MAL with explicit_configuration provenance across documents', () => {
    const aliases = derivePrimaryCompanyAliases({
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      docText: 'Dokumen kedua menyebut MAL tanpa deklarasi ulang.',
      configuredAliases: ['MAL'],
      configuredAliasVerificationStatus: 'verified',
    });
    assert.equal(aliases.length, 1);
    assert.equal(aliases[0].alias, 'MAL');
    assert.equal(aliases[0].sourceType, 'explicit_configuration');
    assert.equal(aliases[0].sourceDocumentId, undefined);
    assert.equal(aliases[0].verificationStatus, 'verified');
    assert.equal(doesSubjectMatchPrimaryCompany('MAL', PRIMARY_NO_ACRONYM, aliases), true);
  });

  await runTest('D2-04: Primary-core self-pollution fix preserves Doc 1 MAL companyProfile when text has "PT Mantra Aji Logistik | Distributor"', () => {
    const docText = 'PT Mantra Aji Logistik (MAL) | Distributor resmi rokok HS, terbuka untuk distribusi komoditas lain.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(docText, 'doc-d2-profile'),
      source: makeSource('doc-d2-profile'),
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      now: NOW,
      payload: {
        companyProfile: {
          name: 'PT Mantra Aji Logistik',
          industry: 'Logistics and Distribution',
          businessModel: 'Distributor resmi rokok HS, terbuka untuk distribusi komoditas lain',
          coreValues: ['Presisi', 'Kepercayaan', 'Kecepatan', 'Jangkauan'],
          description: 'Distributor resmi rokok HS.',
          sourceLocation: 'Section 5',
          sourceExcerpt: 'Distributor resmi rokok HS, terbuka untuk distribusi komoditas lain.',
        },
      },
    });
    assert.equal(res.nextState.companyProfiles.length, 1, 'Doc 1 MAL companyProfile must NOT be falsely rerouted');
    assert.equal(res.nextState.companyProfiles[0].name, 'PT Mantra Aji Logistik');
    assert.equal(res.nextState.documentFindings.length, 0, 'Zero false-positive external reroutes');
  });

  await runTest('D2-05: Legal-prefix protection and all D1.2 adversarial safeguards remain 100% intact', () => {
    const docText = 'PT Mantra Aji Logistik (MAL) adalah distributor. PT Gisara Tantra Berkarya (GTB) adalah produsen.';
    const aliases = derivePrimaryCompanyAliases({
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      docText,
      sourceDocumentId: 'doc-d2-adv',
    });
    assert.equal(doesSubjectMatchPrimaryCompany('CV Mantra Aji Logistik', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('UD Mantra Aji Logistik', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('PT Gisara Tantra Berkarya', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('GTB', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('PT GTB', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('Gisara Tantra', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('Produsen HS', PRIMARY_NO_ACRONYM, aliases), false);
    assert.equal(doesSubjectMatchPrimaryCompany('Produsen rokok HS', PRIMARY_NO_ACRONYM, aliases), false);
  });

  // ---------- D2.2 TESTS ----------

  await runTest('D2-06: Numeric SKU guard preserves Filter 12 and Filter 20 (and Bold 12 vs Bold 20) as distinct products', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('Varian HS: Filter 12, Filter 20, Bold 12, Bold 20.', 'doc-d2-sku'),
      source: makeSource('doc-d2-sku'),
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      now: NOW,
      payload: {
        brands: [{ name: 'HS', description: 'Merek rokok', sourceLocation: 'Sec 1', sourceExcerpt: 'HS' }],
        products: [
          { name: 'Filter 12', brandName: 'HS', description: 'Varian rokok Filter 12', sourceLocation: 'Sec 4', sourceExcerpt: 'Filter 12, Filter 20' },
          { name: 'Filter 20', brandName: 'HS', description: 'Varian rokok Filter 20', sourceLocation: 'Sec 4', sourceExcerpt: 'Filter 12, Filter 20' },
          { name: 'Bold 12', brandName: 'HS', description: 'Varian rokok Bold 12', sourceLocation: 'Sec 4', sourceExcerpt: 'Bold 12, Bold 20' },
          { name: 'Bold 20', brandName: 'HS', description: 'Varian rokok Bold 20', sourceLocation: 'Sec 4', sourceExcerpt: 'Bold 12, Bold 20' },
        ],
      },
    });
    assert.equal(res.nextState.products.length, 4, 'All 4 numeric SKU variants must remain separate');
    const names = res.nextState.products.map((p) => p.name).sort();
    assert.deepEqual(names, ['Bold 12', 'Bold 20', 'Filter 12', 'Filter 20']);
    const f12 = res.nextState.products.find((p) => p.name === 'Filter 12');
    const f20 = res.nextState.products.find((p) => p.name === 'Filter 20');
    assert.equal(f12?.description, 'Varian rokok Filter 12');
    assert.equal(f20?.description, 'Varian rokok Filter 20');
  });

  await runTest('D2-07: Historical job postings preserve wording & date as isHistorical=true (needs_review), never inferred currently vacant, 0 fabricated members/reporting', () => {
    const prompt = buildDocumentUnderstandingPrompt('doc1.md', 'Peran yang pernah dibuka: Sales Motoris, Head of Creative.', PRIMARY_NO_ACRONYM);
    assert.ok(prompt.system.includes('historical job postings'), 'Rule #11 must distinguish historical job postings');
    assert.ok(prompt.system.includes('NEVER infer a position is currently vacant'), 'Rule #11 must forbid inferring current vacancy');

    const titles = [
      'Sales Motoris',
      'Admin Logistik',
      'Admin Penjualan',
      'Logistik Staff',
      'Branch Sales Manager',
      'Staff Industrial Relation',
      'Head of Creative',
    ];
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Mantra Aji Logistik (MAL). Peran yang pernah dibuka per 26 Des 2026: ' + titles.join(', '), 'doc-d2-pos'),
      source: makeSource('doc-d2-pos'),
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      now: NOW,
      payload: {
        positions: titles.map((t) => ({
          title: t,
          description: 'Historical job posting ("pernah dibuka") as of 2026-12-26; current vacancy status unconfirmed.',
          isHistorical: true,
          sourceLocation: 'Section 5 (Line 69)',
          sourceExcerpt: 'Peran yang pernah dibuka: Sales Motoris, Admin Logistik, Admin Penjualan, Logistik Staff, Branch Sales Manager, Staff Industrial Relation, Head of Creative.',
        })),
      },
    });
    assert.equal(res.nextState.positions.length, 7);
    assert.equal(res.nextState.members.length, 0, 'Must NEVER fabricate members from job postings');
    assert.equal(res.nextState.reportingRelationships.length, 0, 'Must NEVER fabricate reporting lines from job postings');
    for (const pos of res.nextState.positions) {
      assert.equal(pos.status, 'needs_review');
      assert.equal(pos.isHistorical, true, 'Historical job posting must retain isHistorical=true');
      assert.ok(pos.description?.includes('pernah dibuka'), 'Must preserve source wording');
    }
  });

  await runTest('D2-08: Statutory compliance policy stays needs_review and GTB SOP/Policy stay in external_context findings (0 MAL internal SOP/Policy contamination)', () => {
    const prompt = buildDocumentUnderstandingPrompt('doc1.md', 'PP 28/2024', PRIMARY_NO_ACRONYM);
    assert.ok(prompt.system.includes('statutory/regulatory compliance'), 'Rule #13 must cover statutory compliance');
    assert.ok(prompt.system.includes('related_company_policy'), 'Rule #14 must cover related-company policy/SOP findings');

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Mantra Aji Logistik (MAL) tunduk pada PP 28/2024. PT Gisara Tantra Berkarya (GTB) memiliki standar A/B/C/O dan audit 6 langkah.', 'doc-d2-pol'),
      source: makeSource('doc-d2-pol'),
      primaryCompanyName: PRIMARY_NO_ACRONYM,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'Kepatuhan Regulasi Promosi Produk Tembakau (Distributor MAL)',
            policyCode: 'PP 28/2024 & KMK HK.01.07/MENKES/963/2026',
            category: 'compliance',
            policyStatements: ['Dilarang mengiklankan produk tembakau di media sosial.'],
            enforcementNotes: 'Materi promosi perlu ditinjau bagian legal.',
            effectiveDate: '2026-09-14',
            sourceLocation: 'Section 8',
            sourceExcerpt: 'PP 28/2024 melarang produsen, importir, dan pengedar mengiklankan produk tembakau di media sosial.',
          },
        ],
        findings: [
          {
            title: 'GTB Creator Verification Standard (A/B/C/O)',
            summary: 'A Terverifikasi, B Indikasi kuat (jangan sebut karyawan), C Eksternal, O Kanal resmi.',
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_policy',
            sourceLocation: 'Section 8',
            sourceExcerpt: 'A — Terverifikasi... B — Indikasi kuat: Jangan sebut karyawan.',
          },
          {
            title: 'GTB 6-Step Manual Creator Audit Workflow',
            summary: '1. Audit kanal resmi; 2. Audit konten pabrik; 3. Telusuri sumber; 4. Periksa bukti kerja; 5. Ukur konsistensi; 6. Simpan bukti.',
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_sop',
            sourceLocation: 'Section 9',
            sourceExcerpt: '1. Audit kanal resmi; 2. Audit konten bertema pabrik...',
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 1);
    assert.equal(res.nextState.policies[0].status, 'needs_review');
    assert.equal(res.nextState.policies[0].category, 'compliance');
    assert.equal(res.nextState.policies[0].effectiveDate, '2026-09-14');
    assert.equal(res.nextState.sops.length, 0, 'GTB 6-step audit must NEVER enter MAL internal sops[]');
    const extPolicy = res.nextState.documentFindings.find((f) => f.contextCategory === 'related_company_policy');
    const extSop = res.nextState.documentFindings.find((f) => f.contextCategory === 'related_company_sop');
    assert.ok(extPolicy && !isInternalPrimaryRecord(extPolicy));
    assert.ok(extSop && !isInternalPrimaryRecord(extSop));
  });

  // ---------- D2.3 TESTS ----------

  await runTest('D2-09: Cross-document channel conflict detected when Doc 1 calls handles official and Doc 2 classifies them as LEAD (dual provenance, open, potential_conflict)', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      {
        ...makeDoc('', 'doc-ch-1', 'company-knowledge-hs-gtb-mal (1).md'),
        extractedSections: [
          {
            location: 'Section 7',
            heading: 'Kanal Media Sosial',
            text: '| Platform | Akun | Status |\n| Instagram | @karyahsofficial | Akun resmi HS |\n| Instagram | @hsofficial_jatengdiy | Akun resmi regional |\n| Instagram | @mantraajilogistik_official | Akun resmi MAL |',
          },
        ],
      },
      {
        ...makeDoc('', 'doc-ch-2', 'Company_Knowledge_Pemetaan_Kreator_Internal_GTB.docx'),
        extractedSections: [
          {
            location: 'Section 3',
            heading: 'Kanal Acuan',
            text: '| Entitas | Handle | Status |\n| HS | @karyahsofficial | LEAD — perlu dikonfirmasi |\n| HS Jateng | @hsofficial_jatengdiy | LEAD — cek bio dan tautan |\n| PT Mantra Aji Logistik | @mantraajilogistik_official | LEAD — perlu dikonfirmasi |',
          },
        ],
      },
    );

    const report = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    const chConflicts = report.conflicts.filter((c) => c.conflictType === 'cross_document_channel_status_conflict');
    assert.equal(chConflicts.length, 3, 'All 3 conflicting handles must be detected across Doc 1 and Doc 2');
    for (const c of chConflicts) {
      assert.equal(c.status, 'open');
      assert.equal(c.epistemicStatus, 'potential_conflict');
      assert.deepEqual(c.sourceDocumentIds, ['doc-ch-1', 'doc-ch-2']);
      assert.equal(c.evidence.length, 2);
      assert.ok(c.evidence.some((e) => e.claim.includes('[table_row]') && e.sourceDocumentId === 'doc-ch-1'));
      assert.ok(c.evidence.some((e) => e.claim.includes('[table_row]') && e.sourceDocumentId === 'doc-ch-2'));
    }
  });

  await runTest('D2-10: Unrelated text near a social handle in adjacent row/paragraph does NOT create a false conflict', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      {
        ...makeDoc('', 'doc-near-1', 'docA.md'),
        extractedSections: [
          {
            location: 'Section 1',
            text: '| Handle | Catatan |\n| @karyahsofficial | Menyebut katalog produk |\n| @otherhandle | Akun resmi perusahaan lain |',
          },
        ],
      },
      {
        ...makeDoc('', 'doc-near-2', 'docB.md'),
        extractedSections: [
          {
            location: 'Section 2',
            text: '| Handle | Status |\n| @karyahsofficial | LEAD — perlu dikonfirmasi |',
          },
        ],
      },
    );

    const report = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    const chConflicts = report.conflicts.filter((c) => c.conflictType === 'cross_document_channel_status_conflict');
    assert.equal(chConflicts.length, 0, 'Unrelated "Akun resmi" in adjacent table row must NOT bleed onto @karyahsofficial');
  });

  await runTest('D2-11: Same-row official + LEAD signals are classified ambiguous_mixed and do NOT create a cross-document conflict alone', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      {
        ...makeDoc('', 'doc-mix-1', 'docA.md'),
        extractedSections: [
          {
            location: 'Section 3',
            text: '| Handle | Status |\n| @mantraajilogistik_official | Kanal resmi (LEAD — perlu dikonfirmasi) |',
          },
        ],
      },
      {
        ...makeDoc('', 'doc-mix-2', 'docB.md'),
        extractedSections: [
          {
            location: 'Section 3',
            text: '| Handle | Status |\n| @mantraajilogistik_official | LEAD — perlu dikonfirmasi |',
          },
        ],
      },
    );

    const units = extractCrossDocumentChannelEvidence(st, COMPANY_MAL, '2026-12-27');
    const docAUnit = units.find((u) => u.documentId === 'doc-mix-1' && u.normalizedHandle === '@mantraajilogistik_official');
    assert.equal(docAUnit?.interpretedStatusSignal, 'ambiguous_mixed');

    const report = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    const chConflicts = report.conflicts.filter((c) => c.conflictType === 'cross_document_channel_status_conflict');
    assert.equal(chConflicts.length, 0, 'Ambiguous same-row unit must NOT create a cross-document conflict');
  });

  await runTest('D2-12: Duplicate occurrences within one document deduplicate while preserving all distinct sourceLocations (0 false cross-doc conflict)', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push({
      ...makeDoc('', 'doc-dup-1', 'singleDoc.md'),
      extractedSections: [
        { location: 'Sec 3', text: '| @karyahsofficial | Akun resmi HS |' },
        { location: 'Sec 7', text: '| @karyahsofficial | Akun resmi pusat |' },
        { location: 'Sec 9', text: '| @karyahsofficial | Kanal resmi utama |' },
      ],
    });

    const units = extractCrossDocumentChannelEvidence(st, COMPANY_MAL, '2026-12-27');
    assert.equal(units.length, 1, 'Duplicate mentions in one doc must deduplicate to 1 per-doc claim');
    assert.equal(units[0].sourceLocation, 'Sec 3');
    assert.deepEqual(units[0].additionalLocations, ['Sec 7', 'Sec 9']);

    const report = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(
      report.conflicts.filter((c) => c.conflictType === 'cross_document_channel_status_conflict').length,
      0,
      'Single-document duplicates must NEVER create a cross-document conflict',
    );
  });

  await runTest('D2-13: Resolved cross-document conflict auto-reopens when underlying document excerpt changes (0 source mutation)', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      {
        ...makeDoc('', 'doc-re-1', 'doc1.md'),
        extractedSections: [{ location: 'Sec 7', text: '| @karyahsofficial | Akun resmi HS |' }],
      },
      {
        ...makeDoc('', 'doc-re-2', 'doc2.docx'),
        extractedSections: [{ location: 'Sec 3', text: '| @karyahsofficial | LEAD — perlu dikonfirmasi |' }],
      },
    );

    const r1 = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    const conf = r1.conflicts.find((c) => c.conflictType === 'cross_document_channel_status_conflict');
    assert.ok(conf);

    // Human explicitly resolves the conflict
    const resDecision = recordConflictGovernanceDecision(st, {
      companyId: COMPANY_MAL,
      conflictId: conf.id,
      evidenceFingerprint: conf.evidenceFingerprint,
      nextStatus: 'resolved',
      actorName: 'Brand Manager',
      resolutionNotes: 'Confirmed via internal social media admin.',
      now: NOW,
    });
    assert.equal(resDecision.ok, true);
    const r2 = detectCompanyKnowledgeConflicts(resDecision.nextState, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(r2.conflicts[0].status, 'resolved');

    // Underlying Doc 2 excerpt changes -> conflict must auto-reopen to 'open'
    const mutated = JSON.parse(JSON.stringify(resDecision.nextState));
    mutated.documents[1].extractedSections[0].text = '| @karyahsofficial | LEAD — belum terverifikasi per audit terbaru |';
    const r3 = detectCompanyKnowledgeConflicts(mutated, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(r3.conflicts[0].status, 'open', 'Changed evidence must auto-reopen resolved conflict');
    assert.equal(r3.conflicts[0].reopenedFrom, 'resolved');
  });

  console.log(`\nSummary: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
