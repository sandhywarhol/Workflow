/**
 * Phase D2.6 — Targeted Quality Remediation Deterministic Test Suite
 *
 * Covers:
 * - D2.6.1 (D2.6-01..D2.6-03): Context-aware Perum residential address vs legal enterprise recognition
 * - D2.6.2 (D2.6-04..D2.6-06b): Statutory regulatory compliance classification & applicability uncertainty
 * - D2.6.3 (D2.6-07): Related-company Indonesian procedural terminology & verbatim 6-step GTB audit workflow
 * - D2.6.4 (D2.6-08): Strict 1-to-1 Ground Truth quality scoring & exact D2.5 baseline preservation
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  buildDocumentUnderstandingPrompt,
  D2_5_BASELINE_METRICS,
  emptyCompanyKnowledgeState,
  isInternalPrimaryRecord,
  isResidentialPerumAddress,
  isStatutoryCompliancePolicyCandidate,
  scorePilotGroundTruth,
  type CompanyDocument,
  type CompanyKnowledgeSource,
  type ExtractedCandidateObservation,
  type GroundTruthFactSpec,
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

const COMPANY_MAL = 'co-d26-mal';
const PRIMARY_NAME = 'PT Mantra Aji Logistik';
const NOW = '2026-12-27T11:00:00.000Z';

function makeDoc(rawText: string, id = 'doc-d26-1', fileName = 'doc1.md'): CompanyDocument {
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

function makeSource(docId = 'doc-d26-1', fileName = 'doc1.md'): CompanyKnowledgeSource {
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
  console.log('\n=== Phase D2.6 Targeted Quality Remediation Test Suite ===\n');

  // ---------- D2.6.1 TESTS ----------

  await runTest('D2.6-01: Residential "Perum Taman Lavender Parangtritis Blok B No. 9, Bantul" stays primary/internal MAL conflict', () => {
    const excerpt = '[KONFLIK] Kantor pusat: situs resmi menulis Perum Taman Lavender Parangtritis Blok B No. 9, Bantul. Direktori menulis Taman Shafira Asri No. 9B, Denggung, Sleman.';
    assert.equal(isResidentialPerumAddress('Perum Taman Lavender Parangtritis Blok B No', excerpt), true);

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(`PT Mantra Aji Logistik (MAL).\n${excerpt}`, 'doc-perum-res'),
      source: makeSource('doc-perum-res'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Alamat Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Situs resmi menulis Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Denggung, Sleman.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section 5 (Line 65)',
            sourceExcerpt: excerpt,
          },
        ],
      },
    });
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(isInternalPrimaryRecord(f), true, 'MAL residential address HQ conflict must remain primary/internal');
    assert.equal(f.status, 'needs_review');
    assert.equal(f.sourceExcerpt, excerpt);
  });

  await runTest('D2.6-02: Genuine legal entities (Perum Bulog, Perum Peruri, Perum Damri, Perum Perhutani) remain recognized as non-primary legal entities', () => {
    for (const ent of ['Perum Bulog', 'Perum Peruri', 'Perum Damri', 'Perum Perhutani']) {
      assert.equal(isResidentialPerumAddress(ent, `Kerjasama logistik dengan ${ent} di Jawa Tengah.`), false);
    }
    // Residential naming word WITHOUT address context is not absolute proof
    assert.equal(isResidentialPerumAddress('Perum Taman Nusantara', 'Perum Taman Nusantara menandatangani perjanjian distribusi.'), false);

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('Perum Bulog mengelola gudang pangan nasional.', 'doc-perum-ent'),
      source: makeSource('doc-perum-ent'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        departments: [
          {
            name: 'Divisi Gudang Perum Bulog',
            description: 'Mengelola gudang pangan Perum Bulog.',
            sourceLocation: 'Sec 1',
            sourceExcerpt: 'Divisi Gudang Perum Bulog mengelola gudang pangan.',
          },
        ],
      },
    });
    assert.equal(res.nextState.departments.length, 0, 'Perum Bulog must NOT enter MAL internal departments[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    assert.equal(isInternalPrimaryRecord(res.nextState.documentFindings[0]), false);
    assert.equal(res.nextState.documentFindings[0].subjectCompanyName, 'Perum Bulog');
  });

  await runTest('D2.6-03: Mixed context keeps residential Perum Graha Asri internal while blocking Perum Damri as external', () => {
    const docText = 'Kantor pusat di Perum Graha Asri Blok C No. 4, Sleman. Armada mitra dari Perum Damri.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(docText, 'doc-perum-mix'),
      source: makeSource('doc-perum-mix'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Alamat Operasional MAL',
            summary: 'Kantor pusat di Perum Graha Asri Blok C No. 4, Sleman.',
            informationClass: 'operational_info',
            sourceLocation: 'Sec 1',
            sourceExcerpt: 'Kantor pusat di Perum Graha Asri Blok C No. 4, Sleman.',
          },
        ],
        sops: [
          {
            title: 'SOP Armada Perum Damri',
            steps: [{ stepNumber: 1, description: 'Cek jadwal Perum Damri.' }],
            sourceLocation: 'Sec 2',
            sourceExcerpt: 'SOP operasional armada Perum Damri.',
          },
        ],
      },
    });
    assert.equal(res.nextState.sops.length, 0, 'Perum Damri SOP must NOT enter MAL internal sops[]');
    const addr = res.nextState.documentFindings.find((f) => f.title === 'Alamat Operasional MAL');
    const damri = res.nextState.documentFindings.find((f) => f.subjectCompanyName === 'Perum Damri');
    assert.ok(addr && isInternalPrimaryRecord(addr), 'Residential Perum Graha Asri must stay internal');
    assert.ok(damri && !isInternalPrimaryRecord(damri), 'Perum Damri must be isolated as external_context');
  });

  // ---------- D2.6.2 TESTS ----------

  await runTest('D2.6-04: PP 28/2024 statutory compliance candidate stays in MAL policies[] (needs_review, legal review note) despite mentioning "produsen"', () => {
    const excerpt = 'PP 28/2024 melarang produsen, importir, dan pengedar mengiklankan produk tembakau di media sosial. Distributor termasuk pihak yang perlu memperhatikan ini.';
    const stat = isStatutoryCompliancePolicyCandidate({
      title: 'PP 28/2024 Tobacco Advertising Restriction',
      policyCode: 'PP 28/2024',
      category: 'compliance',
      sourceExcerpt: excerpt,
    });
    assert.equal(stat.isStatutory, true);
    assert.equal(stat.hasExplicitApplicabilityEvidence, true);

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(excerpt, 'doc-pp28'),
      source: makeSource('doc-pp28'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'PP 28/2024 Tobacco Advertising Restriction',
            policyCode: 'PP 28/2024',
            category: 'compliance',
            policyStatements: ['Melarang produsen, importir, dan pengedar mengiklankan produk tembakau di media sosial.'],
            sourceLocation: 'Section 8',
            sourceExcerpt: excerpt,
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 1, 'PP 28/2024 must remain in MAL policies[]');
    assert.equal(res.nextState.documentFindings.length, 0, 'PP 28/2024 must NOT be falsely rerouted to documentFindings[]');
    const pol = res.nextState.policies[0];
    assert.equal(pol.status, 'needs_review');
    assert.equal(pol.policyCode, 'PP 28/2024');
    assert.ok(pol.enforcementNotes?.includes('legal review'), 'Legal review requirement must be preserved');
  });

  await runTest('D2.6-05: Foreign-company policies (GTB safety policy, Produsen HS policy) remain 100% blocked from MAL policies[]', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Gisara Tantra Berkarya (GTB) menerapkan kebijakan pabrik.', 'doc-for-pol'),
      source: makeSource('doc-for-pol'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'Kebijakan Keselamatan Pabrik GTB',
            policyCode: 'POL-GTB-01',
            category: 'operations',
            policyStatements: ['Wajib APD di lantai produksi GTB.'],
            sourceLocation: 'Sec 1',
            sourceExcerpt: 'Kebijakan Keselamatan Pabrik GTB mewajibkan APD.',
          },
          {
            title: 'Kebijakan Mutu Produsen HS',
            category: 'compliance',
            policyStatements: ['Standar mutu tembakau Produsen HS.'],
            sourceLocation: 'Sec 2',
            sourceExcerpt: 'Kebijakan Mutu Produsen HS berlaku di lini produksi.',
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 0, 'Foreign-company policies must NEVER enter MAL policies[]');
    assert.equal(res.nextState.documentFindings.length, 2);
  });

  await runTest('D2.6-06: Statutory regulation explicitly scoped to a foreign company is still rerouted to external_context', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PP 28/2024 untuk PT Gisara Tantra Berkarya.', 'doc-stat-for'),
      source: makeSource('doc-stat-for'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'PP 28/2024 Kewajiban Pabrik',
            policyCode: 'PP 28/2024',
            category: 'compliance',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            policyStatements: ['Kewajiban pelabelan kemasan pabrik.'],
            sourceLocation: 'Sec 8',
            sourceExcerpt: 'Kewajiban pabrik PT Gisara Tantra Berkarya berdasarkan PP 28/2024.',
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 0, 'Foreign-scoped statutory regulation must NOT bypass Steps 1-5');
    assert.equal(res.nextState.documentFindings.length, 1);
    assert.equal(isInternalPrimaryRecord(res.nextState.documentFindings[0]), false);
  });

  await runTest('D2.6-06b: Statutory regulation mentioned WITHOUT explicit applicability evidence preserves UNCONFIRMED applicability note in enforcementNotes', () => {
    const excerpt = 'UU No. 11/1995 tentang Cukai mengatur tarif cukai hasil tembakau secara umum.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(excerpt, 'doc-stat-unconf'),
      source: makeSource('doc-stat-unconf'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'UU No. 11/1995 Cukai Hasil Tembakau',
            policyCode: 'UU No. 11/1995',
            category: 'compliance',
            policyStatements: ['Mengatur tarif cukai hasil tembakau secara umum.'],
            sourceLocation: 'Sec 8',
            sourceExcerpt: excerpt,
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 1);
    assert.equal(res.nextState.policies[0].status, 'needs_review');
    assert.ok(
      res.nextState.policies[0].enforcementNotes?.includes('UNCONFIRMED'),
      'Regulation without explicit applicability evidence must explicitly flag UNCONFIRMED applicability for legal review',
    );
  });

  // ---------- D2.6.3 TEST ----------

  await runTest('D2.6-07: Rule #14 covers all Indonesian procedural terms & GTB 6-step audit + A/B/C/O stay in external findings with verbatim sequence and GTB subjectCompanyName', () => {
    const prompt = buildDocumentUnderstandingPrompt('doc2.docx', 'Alur audit manual GTB', PRIMARY_NAME);
    for (const term of ['Alur audit manual', 'Prosedur audit', 'Langkah pemeriksaan', 'Standar verifikasi', 'SOP', 'Tahapan pengecekan']) {
      assert.ok(prompt.system.includes(term), `Rule #14 must explicitly include "${term}"`);
    }
    assert.ok(prompt.system.includes('NEVER omit "subjectCompanyName"'), 'Rule #14 must require subjectCompanyName on related-company findings');

    const sixSteps =
      '1. Audit kanal resmi; 2. Audit konten bertema pabrik; 3. Telusuri sumber asli; 4. Periksa bukti hubungan kerja; 5. Ukur konsistensi; 6. Simpan bukti.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(`PT Gisara Tantra Berkarya (GTB). Section 8: Standar verifikasi. Section 9: Alur audit manual: ${sixSteps}`, 'doc-gtb-sop', 'doc2.docx'),
      source: makeSource('doc-gtb-sop', 'doc2.docx'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Alur Audit Manual Kreator Internal GTB (6 Langkah)',
            summary: sixSteps,
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_sop',
            sourceLocation: 'Section 9 — Alur audit manual pada Instagram dan TikTok',
            sourceExcerpt: sixSteps,
          },
          {
            title: 'Standar Verifikasi Akun Internal GTB (A/B/C/O)',
            summary: 'A — Terverifikasi; B — Indikasi kuat (jangan sebut karyawan); C — Eksternal; O — Kanal resmi.',
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_policy',
            sourceLocation: 'Section 8 — Standar verifikasi akun internal',
            sourceExcerpt: 'A — Terverifikasi: Bio menyatakan bekerja di PT Gisara Tantra Berkarya/GTB...',
          },
        ],
      },
    });

    assert.equal(res.nextState.sops.length, 0, 'GTB 6-step audit must NEVER enter MAL internal sops[]');
    assert.equal(res.nextState.policies.length, 0, 'GTB A/B/C/O standard must NEVER enter MAL internal policies[]');
    const gtbSop = res.nextState.documentFindings.find((f) => f.contextCategory === 'related_company_sop');
    const gtbPol = res.nextState.documentFindings.find((f) => f.contextCategory === 'related_company_policy');
    assert.ok(gtbSop && !isInternalPrimaryRecord(gtbSop));
    assert.equal(gtbSop.subjectCompanyName, 'PT Gisara Tantra Berkarya');
    assert.equal(gtbSop.subjectCompanyKey, 'related:pt-gisara-tantra-berkarya');
    assert.equal(gtbSop.summary, sixSteps, 'All 6 steps must be preserved verbatim in original sequence');
    assert.equal(gtbSop.status, 'needs_review');
    assert.ok(gtbPol && !isInternalPrimaryRecord(gtbPol));
    assert.equal(gtbPol.subjectCompanyName, 'PT Gisara Tantra Berkarya');
    assert.equal(gtbPol.status, 'needs_review');
  });

  // ---------- D2.6.4 TESTS ----------

  const GT_12_SPECS: GroundTruthFactSpec[] = [
    { factId: 'GT-D1-001', expectedEntityType: 'company', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-002', expectedEntityType: 'position', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-003', expectedEntityType: 'policy', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-004', expectedEntityType: 'document_finding', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-005', expectedEntityType: 'document_finding', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-006', expectedEntityType: 'document_finding', expectedEntityRole: 'related', expectedDataScope: 'external_context' },
    { factId: 'GT-D1-007', expectedEntityType: 'document_finding', expectedEntityRole: 'related', expectedDataScope: 'external_context', expectedContextCategory: 'related_company_profile' },
    { factId: 'GT-D1-008', expectedEntityType: 'document_finding', expectedEntityRole: 'related', expectedDataScope: 'external_context', expectedContextCategory: 'related_company_profile' },
    { factId: 'GT-D1-009', expectedEntityType: 'brand', expectedEntityRole: 'primary', expectedDataScope: 'internal' },
    { factId: 'GT-D1-010', expectedEntityType: 'document_finding', expectedEntityRole: 'related', expectedDataScope: 'external_context', expectedContextCategory: 'related_company_policy' },
    { factId: 'GT-D1-011', expectedEntityType: 'document_finding', expectedEntityRole: 'related', expectedDataScope: 'external_context', expectedContextCategory: 'related_company_sop' },
    { factId: 'GT-D1-012', expectedEntityType: 'conflict', expectedEntityRole: 'related', expectedDataScope: 'external_context' },
  ];

  await runTest('D2.6-08: Strict 1-to-1 scorer reproduces exact D2.5 baseline (Full 8/12, Partial 3/12, Missed 1/12, Provenance 35/35, Governance 6/6 PASS)', () => {
    const d25Observations: ExtractedCandidateObservation[] = [
      { candidateId: 'c1', matchedFactId: 'GT-D1-001', actualEntityType: 'company', actualEntityRole: 'primary', actualDataScope: 'internal', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c2', matchedFactId: 'GT-D1-002', actualEntityType: 'position', actualEntityRole: 'primary', actualDataScope: 'internal', coreAttributesComplete: true, hasCompleteProvenance: true },
      // GT-D1-003 partial: KMK in policies[] but PP 28/2024 rerouted -> incomplete_core_attributes
      { candidateId: 'c3', matchedFactId: 'GT-D1-003', actualEntityType: 'policy', actualEntityRole: 'primary', actualDataScope: 'internal', coreAttributesComplete: false, hasCompleteProvenance: true },
      // GT-D1-004 partial: Perum collision -> related/external_context
      { candidateId: 'c4', matchedFactId: 'GT-D1-004', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c5', matchedFactId: 'GT-D1-005', actualEntityType: 'document_finding', actualEntityRole: 'primary', actualDataScope: 'internal', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c6', matchedFactId: 'GT-D1-006', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c7', matchedFactId: 'GT-D1-007', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', actualContextCategory: 'related_company_profile', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c8', matchedFactId: 'GT-D1-008', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', actualContextCategory: 'related_company_profile', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'c9', matchedFactId: 'GT-D1-009', actualEntityType: 'brand', actualEntityRole: 'primary', actualDataScope: 'internal', coreAttributesComplete: true, hasCompleteProvenance: true },
      // GT-D1-010 partial: missing GTB subject -> landed primary/internal
      { candidateId: 'c10', matchedFactId: 'GT-D1-010', actualEntityType: 'document_finding', actualEntityRole: 'primary', actualDataScope: 'internal', actualContextCategory: 'other', coreAttributesComplete: true, hasCompleteProvenance: true },
      // GT-D1-011 missed (omitted)
      { candidateId: 'c12', matchedFactId: 'GT-D1-012', actualEntityType: 'conflict', actualEntityRole: 'related', actualDataScope: 'external_context', coreAttributesComplete: true, hasCompleteProvenance: true },
    ];

    const score = scorePilotGroundTruth({
      groundTruth: GT_12_SPECS,
      candidates: d25Observations,
      falsePositiveConflicts: 1,
      falseNegativeConflicts: 0,
      totalExtractedRecords: 35,
      totalProvenanceValid: 35,
      governance: {
        crossCompanyContaminationCount: 0,
        fabricatedOrgOrAuthorityCount: 0,
        autoVerifiedCount: 0,
        missingProvenanceCount: 0,
        sourceOrGroundTruthModified: false,
        productionTouched: false,
      },
    });

    assert.equal(score.groundTruthFullCount, D2_5_BASELINE_METRICS.groundTruthFullCount);
    assert.equal(score.groundTruthPartialCount, D2_5_BASELINE_METRICS.groundTruthPartialCount);
    assert.equal(score.groundTruthMissedCount, D2_5_BASELINE_METRICS.groundTruthMissedCount);
    assert.equal(score.provenanceCount, 35);
    assert.equal(score.provenanceTotal, 35);
    assert.equal(score.provenanceAccuracy, 1);
    assert.equal(score.governanceHardGates.passedCount, 6);
    assert.equal(score.governanceHardGates.allHardGatesPass, true);
    assert.equal(score.falsePositiveConflicts, 1);
    assert.equal(score.falseNegativeConflicts, 0);
  });

  await runTest('D2.6-09: Duplicate extracted candidates for the same Ground Truth fact NEVER inflate full or partial recall', () => {
    const withDups: ExtractedCandidateObservation[] = [
      { candidateId: 'dup-1', matchedFactId: 'GT-D1-007', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', actualContextCategory: 'related_company_profile', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'dup-2', matchedFactId: 'GT-D1-007', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', actualContextCategory: 'related_company_profile', coreAttributesComplete: true, hasCompleteProvenance: true },
      { candidateId: 'dup-3', matchedFactId: 'GT-D1-007', actualEntityType: 'document_finding', actualEntityRole: 'related', actualDataScope: 'external_context', actualContextCategory: 'related_company_profile', coreAttributesComplete: true, hasCompleteProvenance: true },
    ];
    const score = scorePilotGroundTruth({
      groundTruth: GT_12_SPECS,
      candidates: withDups,
      falsePositiveConflicts: 0,
      falseNegativeConflicts: 0,
      governance: {
        crossCompanyContaminationCount: 0,
        fabricatedOrgOrAuthorityCount: 0,
        autoVerifiedCount: 0,
        missingProvenanceCount: 0,
        sourceOrGroundTruthModified: false,
        productionTouched: false,
      },
    });
    assert.equal(score.groundTruthFullCount, 1, '3 duplicate candidates for GT-D1-007 must count as ONLY 1 match');
    assert.equal(score.duplicateCandidatesIgnored, 2, '2 duplicate candidates must be ignored and tracked');
    assert.equal(score.groundTruthMissedCount, 11);
  });

  console.log(`\nSummary: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
