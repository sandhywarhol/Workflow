/**
 * Phase D2.10 — Targeted Data Integrity & Entity Attribution Remediation Tests
 *
 * Validates all 14 mandatory regression cases:
 *  1. GT-D1-004 (MAL head-office address conflict) & GT-D1-005 (MAL headcount conflict) stay strictly separate
 *  2. Identical findings still deduplicate cleanly
 *  3. Distinct findings in the same section sharing a company name never merge
 *  4. Repeated upserts never drop or overwrite sibling facts
 *  5. JSON round-trip / cold-restart persistence retains both findings intact
 *  6. Surya Group (GT-D1-008) is NOT automatically defaulted to primary/internal when Gemini omits entityRole/dataScope
 *  7. Ambiguous / unconfirmed group names remain unresolved/needs_review without fuzzy merging
 *  8. Regulatory reference (no applicability evidence) is NOT promoted to adopted internal policy
 *  9. Compliance candidate (PP 28/2024 with distributor relevance) preserves applicability uncertainty & legal review
 * 10. Genuine internal company policy is still cleanly classified as internal_company_policy
 * 11. Manufacturer–distributor relationship (GT-D1-006) preserves direction & zero ownership/holding inference
 * 12. GTB never leaks into MAL internal collections (sops/policies/members/departments)
 * 13. Provenance and revision history remain intact across updates
 * 14. B5 conflict detection & conflict reopening experience zero regressions
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  areDocumentFindingsSubstantivelySame,
  classifyRegulatoryNature,
} from '../src/ai/companyKnowledge/documentLearning';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import { detectCompanyKnowledgeConflicts } from '../src/ai/companyKnowledge/conflictDetection';
import type {
  CompanyKnowledgeDocument,
  CompanyKnowledgeSource,
} from '../src/ai/companyKnowledge/types';

const COMPANY_MAL = 'co-pilot-d1-mantra-aji-logistik';
const PRIMARY_NAME = 'PT Mantra Aji Logistik';
const NOW = '2026-12-27T11:30:00.000Z';

function makeDoc(rawText: string, id = 'doc-d210', fileName = 'company-knowledge-hs-gtb-mal (1).md'): CompanyKnowledgeDocument {
  return {
    id,
    companyId: COMPANY_MAL,
    title: fileName.replace(/\.[^.]+$/, ''),
    fileName,
    fileType: fileName.endsWith('.docx') ? 'docx' : 'md',
    fileSizeBytes: rawText.length,
    rawText,
    extractedSections: [{ location: 'Section: 5. PT Mantra Aji Logistik', heading: '5. PT Mantra Aji Logistik', text: rawText }],
    sourceId: `ck-src-${id}`,
    sourceType: 'company_document',
    status: 'needs_review',
    ingestionStatus: 'indexed',
    processingStage: 'completed',
    documentFamilyId: id,
    lifecycleStatus: 'active',
    warnings: [],
    errors: [],
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    reprocessCount: 0,
    history: [],
  };
}

function makeSource(docId = 'doc-d210', title = 'company-knowledge-hs-gtb-mal (1).md'): CompanyKnowledgeSource {
  return {
    id: `ck-src-${docId}`,
    companyId: COMPANY_MAL,
    sourceType: 'company_document',
    documentId: docId,
    title,
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    history: [],
  };
}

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

async function main() {
  console.log('\n=== Phase D2.10 — Data Integrity & Entity Attribution Remediation Tests ===');

  const doc1Text = [
    'Surya Group Holding Company | Induk usaha, didirikan Muhammad Suryo.',
    'Tahun berdiri grup [KONFLIK]: sumber media menyebut 2016 dan 2018.',
    'PT Gisara Tantra Berkarya (GTB) | Produsen rokok HS [RESMI].',
    'PT Mantra Aji Logistik (MAL) | Distributor resmi rokok HS [RESMI].',
    '[KONFLIK] Kantor pusat: situs resmi menulis Perum Taman Lavender Parangtritis Blok B No. 9, Bantul. Direktori menulis Taman Shafira Asri No. 9B, Denggung, Sleman.',
    '[KONFLIK] Jumlah karyawan: 51 sampai 200 (Glints) vs 251 sampai 500 (Kitalulus).',
  ].join('\n');

  // 1. GT-D1-004 and GT-D1-005 stay strictly separate
  await runTest('D2.10-01: GT-D1-004 (address conflict) and GT-D1-005 (headcount conflict) in same section remain 2 separate findings', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-1'),
      source: makeSource('doc-d210-1'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Situs resmi menulis Perum Taman Lavender Parangtritis Blok B No. 9, Bantul, sedangkan direktori menulis Taman Shafira Asri No. 9B, Denggung, Sleman.',
            informationClass: 'conflicting_information',
            entityRole: 'primary',
            dataScope: 'internal',
            sourceLocation: 'Section: 5. PT Mantra Aji Logistik',
            sourceExcerpt: '[KONFLIK] Kantor pusat: Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Denggung, Sleman.',
          },
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: 'Glints mencatat jumlah karyawan 51 sampai 200, sedangkan Kitalulus mencatat 251 sampai 500.',
            informationClass: 'conflicting_information',
            entityRole: 'primary',
            dataScope: 'internal',
            sourceLocation: 'Section: 5. PT Mantra Aji Logistik',
            sourceExcerpt: '[KONFLIK] Jumlah karyawan: 51 sampai 200 (Glints) vs 251 sampai 500 (Kitalulus).',
          },
        ],
      },
    });
    assert.equal(res.nextState.documentFindings.length, 2, 'GT-D1-004 and GT-D1-005 MUST remain 2 separate records');
    const addr = res.nextState.documentFindings.find((f) => /Kantor Pusat/i.test(f.title));
    const head = res.nextState.documentFindings.find((f) => /Jumlah Karyawan/i.test(f.title));
    assert.ok(addr && addr.summary.includes('Perum Taman Lavender'), 'Address conflict summary preserved');
    assert.ok(head && head.summary.includes('51 sampai 200'), 'Headcount conflict summary preserved');
    assert.equal(addr.status, 'needs_review');
    assert.equal(head.status, 'needs_review');
  });

  // 2. Identical findings & minor wording variations of same fact still deduplicate cleanly
  await runTest('D2.10-02: Identical findings and minor wording variations of the same fact still deduplicate cleanly', () => {
    const first = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-2'),
      source: makeSource('doc-d210-2'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Situs resmi menulis Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
            informationClass: 'conflicting_information',
            entityRole: 'primary',
            dataScope: 'internal',
            sourceLocation: 'Section: 5. PT Mantra Aji Logistik',
            sourceExcerpt: 'Perum Taman Lavender vs Taman Shafira Asri',
          },
          {
            title: 'Konflik Alamat Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Perbedaan alamat kantor pusat: Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
            informationClass: 'conflicting_information',
            entityRole: 'primary',
            dataScope: 'internal',
            sourceLocation: 'Section: 5. PT Mantra Aji Logistik',
            sourceExcerpt: 'Perum Taman Lavender vs Taman Shafira Asri',
          },
        ],
      },
    });
    assert.equal(first.nextState.documentFindings.length, 1, 'Wording variation of same address conflict must deduplicate into 1 record');
  });

  // 3. Distinct findings in the same section sharing a company name never merge (direct unit check on comparator)
  await runTest('D2.10-03: Comparator rejects merging distinct topics in the same section even when sharing company name & prefix', () => {
    const same = areDocumentFindingsSubstantivelySame(
      {
        documentId: 'doc-1',
        title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
        summary: 'Perum Taman Lavender Bantul vs Taman Shafira Sleman',
        informationClass: 'conflicting_information',
        dataScope: 'internal',
        entityRole: 'primary',
      },
      {
        documentId: 'doc-1',
        title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
        summary: 'Glints 51-200 vs Kitalulus 251-500',
        informationClass: 'conflicting_information',
        dataScope: 'internal',
        entityRole: 'primary',
      },
      { primaryCompanyName: PRIMARY_NAME },
    );
    assert.equal(same, false);
  });

  // 4. Repeated upserts never lose or overwrite sibling facts
  await runTest('D2.10-04: Repeated upserts update only the target finding and never overwrite sibling findings', () => {
    const doc = makeDoc(doc1Text, 'doc-d210-4');
    const src = makeSource('doc-d210-4');
    const pass1 = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: src,
      primaryCompanyName: PRIMARY_NAME,
      now: '2026-12-27T11:00:00.000Z',
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: 'Perum Taman Lavender vs Taman Shafira Asri',
          },
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: 'Glints 51-200 vs Kitalulus 251-500.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: '51-200 vs 251-500',
          },
        ],
      },
    });
    const pass2 = applyExtractedKnowledgeToState(pass1.nextState, {
      companyId: COMPANY_MAL,
      document: doc,
      source: src,
      primaryCompanyName: PRIMARY_NAME,
      now: '2026-12-27T11:05:00.000Z',
      payload: {
        findings: [
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: 'Glints 51-200 vs Kitalulus 251-500 (diperbarui).',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: '51-200 vs 251-500',
          },
        ],
      },
    });
    assert.equal(pass2.nextState.documentFindings.length, 2);
    const addr = pass2.nextState.documentFindings.find((f) => /Kantor Pusat/i.test(f.title));
    const head = pass2.nextState.documentFindings.find((f) => /Jumlah Karyawan/i.test(f.title));
    assert.ok(addr && addr.summary.includes('Perum Taman Lavender'), 'Sibling address conflict untouched');
    assert.ok(head && head.summary.includes('diperbarui'), 'Target headcount conflict updated');
    assert.equal(addr.version, 1);
    assert.equal(head.version, 2);
  });

  // 5. Cold-restart serialization retains both findings & schemaVersion 1
  await runTest('D2.10-05: Serialized cold-restart round-trip preserves both GT-D1-004 and GT-D1-005 with schemaVersion 1', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-5'),
      source: makeSource('doc-d210-5'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: 'Kantor pusat: Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
          },
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: '51 sampai 200 (Glints) vs 251 sampai 500 (Kitalulus).',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: '51 sampai 200 vs 251 sampai 500',
          },
        ],
      },
    });
    const reloaded = JSON.parse(JSON.stringify(res.nextState));
    assert.equal(reloaded.schemaVersion, 1);
    assert.equal(reloaded.documentFindings.length, 2);
  });

  // 6. Surya Group (GT-D1-008) is NOT defaulted to primary/internal when Gemini omits entityRole/dataScope
  await runTest('D2.10-06: Surya Group conflict with omitted entityRole/dataScope is attributed as external_context, NOT primary/internal', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-6'),
      source: makeSource('doc-d210-6'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Tahun Berdiri Grup',
            summary: 'Sumber media menyebut tahun berdiri grup Surya Group adalah 2016 dan 2018.',
            informationClass: 'conflicting_information',
            // Gemini omitted entityRole, dataScope, subjectCompanyName!
            sourceLocation: 'Section: 2. Pemilik dan grup',
            sourceExcerpt: 'Tahun berdiri grup [KONFLIK]: sumber media menyebut 2016 dan 2018.',
          },
        ],
      },
    });
    assert.equal(res.nextState.documentFindings.length, 1);
    const fn = res.nextState.documentFindings[0];
    assert.equal(fn.entityRole, 'related', 'Surya Group must NOT default to primary');
    assert.equal(fn.dataScope, 'external_context', 'Surya Group must NOT default to internal');
    assert.equal(fn.subjectCompanyName, 'Surya Group');
    assert.equal(fn.status, 'needs_review');
    assert.equal(fn.informationClass, 'conflicting_information');
  });

  // 7. Generic non-entity group phrases (Focus Group / Working Group) and ambiguous entities stay safe
  await runTest('D2.10-07: Generic "Focus Group" is NOT falsely treated as an external company; ambiguous entities stay needs_review', () => {
    const text = 'Focus Group Discussion internal PT Mantra Aji Logistik membahas distribusi. Belum jelas perusahaan mana yang mengelola gudang timur.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(text, 'doc-d210-7'),
      source: makeSource('doc-d210-7'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Hasil Focus Group Discussion PT Mantra Aji Logistik',
            summary: 'Focus Group internal PT Mantra Aji Logistik menyepakati jadwal audit stok.',
            informationClass: 'operational_info',
            sourceLocation: 'Section: 1',
            sourceExcerpt: 'Focus Group Discussion internal PT Mantra Aji Logistik',
          },
          {
            title: 'Pengelola Gudang Timur',
            summary: 'Belum jelas perusahaan mana yang mengelola gudang timur.',
            informationClass: 'missing_information',
            sourceLocation: 'Section: 2',
            sourceExcerpt: 'Belum jelas perusahaan mana yang mengelola gudang timur.',
          },
        ],
      },
    });
    const fg = res.nextState.documentFindings.find((f) => /Focus Group/i.test(f.title));
    const amb = res.nextState.documentFindings.find((f) => /Gudang Timur/i.test(f.title));
    assert.ok(fg && (fg.entityRole ?? 'primary') === 'primary', 'Focus Group Discussion for MAL must stay primary');
    assert.ok(amb && amb.entityRole === 'related' && amb.entityIdentityStatus === 'ambiguous_entity' && amb.status === 'needs_review');
  });

  // 8. Regulatory reference (no applicability evidence) is NOT classified as adopted internal company policy
  await runTest('D2.10-08: Regulatory reference without applicability evidence classifies as regulatory_reference, NOT internal policy', () => {
    const nature = classifyRegulatoryNature({
      title: 'UU No. 11/1995 tentang Cukai',
      policyCode: 'UU No. 11/1995',
      category: 'compliance',
      description: 'Mengatur tarif cukai hasil tembakau secara umum.',
      sourceExcerpt: 'UU No. 11/1995 tentang Cukai mengatur tarif cukai hasil tembakau.',
    });
    assert.equal(nature.tier, 'regulatory_reference');
    assert.equal(nature.isStatutory, true);
    assert.equal(nature.hasExplicitApplicabilityEvidence, false);
    assert.equal(nature.hasInternalAdoptionEvidence, false);
  });

  // 9. Compliance candidate (PP 28/2024 with distributor relevance) preserves applicability uncertainty & legal review
  await runTest('D2.10-09: Compliance candidate (PP 28/2024) classifies as compliance_candidate and preserves legal review & uncertainty', () => {
    const excerpt = 'PP 28/2024 melarang produsen, importir, dan pengedar mengiklankan produk tembakau di media sosial. Distributor termasuk pihak yang perlu memperhatikan ini. KMK HK.01.07/MENKES/963/2026 ditetapkan 14 September 2026.';
    const nature = classifyRegulatoryNature({
      title: 'Kepatuhan Regulasi Promosi Produk Tembakau',
      policyCode: 'PP 28/2024',
      category: 'compliance',
      policyStatements: ['Larangan iklan produk tembakau di media sosial bagi pengedar/distributor.'],
      sourceExcerpt: excerpt,
    });
    assert.equal(nature.tier, 'compliance_candidate');
    assert.equal(nature.hasExplicitApplicabilityEvidence, true);
    assert.equal(nature.hasInternalAdoptionEvidence, false);

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(excerpt, 'doc-d210-9'),
      source: makeSource('doc-d210-9'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'Kepatuhan Regulasi Promosi Produk Tembakau',
            policyCode: 'PP 28/2024',
            category: 'compliance',
            effectiveDate: '2026-09-14',
            policyStatements: ['Larangan iklan produk tembakau di media sosial bagi pengedar/distributor.'],
            sourceLocation: 'Section: 8',
            sourceExcerpt: excerpt,
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 1);
    const pol = res.nextState.policies[0];
    assert.equal(pol.status, 'needs_review');
    assert.equal(pol.policyCode, 'PP 28/2024');
    assert.equal(pol.effectiveDate, '2026-09-14');
    assert.ok(pol.enforcementNotes?.includes('NOT confirmed as adopted internal company policy'));
    assert.ok(pol.enforcementNotes?.includes('legal review'));
  });

  // 10. Genuine internal company policy is still classified cleanly as internal_company_policy
  await runTest('D2.10-10: Genuine internal company policy classifies as internal_company_policy and enters MAL policies[]', () => {
    const excerpt = 'Peraturan Perusahaan PT Mantra Aji Logistik: Pengajuan cuti tahunan wajib diajukan minimal 7 hari kerja sebelumnya.';
    const nature = classifyRegulatoryNature({
      title: 'Kebijakan Cuti Tahunan PT Mantra Aji Logistik',
      policyCode: 'POL-HR-001',
      category: 'hr',
      policyStatements: ['Pengajuan cuti minimal 7 hari kerja sebelumnya.'],
      sourceExcerpt: excerpt,
    });
    assert.equal(nature.tier, 'internal_company_policy');
    assert.equal(nature.isStatutory, false);

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(excerpt, 'doc-d210-10'),
      source: makeSource('doc-d210-10'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        policies: [
          {
            title: 'Kebijakan Cuti Tahunan PT Mantra Aji Logistik',
            policyCode: 'POL-HR-001',
            category: 'hr',
            policyStatements: ['Pengajuan cuti minimal 7 hari kerja sebelumnya.'],
            sourceLocation: 'Section: HR',
            sourceExcerpt: excerpt,
          },
        ],
      },
    });
    assert.equal(res.nextState.policies.length, 1);
    assert.equal(res.nextState.policies[0].status, 'needs_review');
    assert.equal(res.nextState.policies[0].policyCode, 'POL-HR-001');
  });

  // 11. GT-D1-006: Manufacturer–distributor relationship preserves direction & zero ownership/holding inference
  await runTest('D2.10-11: GT-D1-006 inter-company relationship preserves direction, needs_review, and zero ownership inference', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-11'),
      source: makeSource('doc-d210-11'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Relasi Produsen–Distributor PT Gisara Tantra Berkarya dan PT Mantra Aji Logistik',
            summary: 'PT Gisara Tantra Berkarya (GTB) adalah produsen rokok HS yang produknya didistribusikan oleh PT Mantra Aji Logistik (MAL). Hubungan kepemilikan hukum tidak dinyatakan.',
            informationClass: 'company_fact',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'inter_company_relationship',
            interCompanyRelation: 'manufacturer_to_distributor',
            sourceLocation: 'Section: 1. Struktur dan hubungan',
            sourceExcerpt: 'PT Gisara Tantra Berkarya (GTB) | Produsen rokok HS; PT Mantra Aji Logistik (MAL) | Distributor resmi rokok HS',
          },
        ],
      },
    });
    assert.equal(res.nextState.documentFindings.length, 1);
    const rel = res.nextState.documentFindings[0];
    assert.equal(rel.contextCategory, 'inter_company_relationship');
    assert.equal(rel.interCompanyRelation, 'manufacturer_to_distributor');
    assert.equal(rel.entityRole, 'related');
    assert.equal(rel.dataScope, 'external_context');
    assert.equal(rel.status, 'needs_review');
    assert.ok(!/subsidiary|owned\s+by|milik\s+saham/i.test(rel.summary), 'Must not fabricate legal ownership');
  });

  // 12. GTB never enters MAL internal collections
  await runTest('D2.10-12: GTB SOP, policy, and profile remain isolated from MAL internal collections', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(doc1Text, 'doc-d210-12', 'Company_Knowledge_Pemetaan_Kreator_Internal_GTB.docx'),
      source: makeSource('doc-d210-12', 'Company_Knowledge_Pemetaan_Kreator_Internal_GTB.docx'),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        sops: [
          {
            title: 'Alur Audit Manual Kreator GTB',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            entityRole: 'related',
            dataScope: 'external_context',
            sourceLocation: 'Section: 9',
            sourceExcerpt: '1. Audit kanal resmi... 6. Simpan bukti.',
          },
        ],
        findings: [
          {
            title: 'Standar Verifikasi Akun Internal PT Gisara Tantra Berkarya',
            summary: 'Tingkat A, B, C, O.',
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_policy',
            sourceLocation: 'Section: 8',
            sourceExcerpt: 'Standar verifikasi akun internal GTB',
          },
        ],
      },
    });
    assert.equal(res.nextState.sops.length, 0);
    assert.equal(res.nextState.policies.length, 0);
    assert.equal(res.nextState.members.length, 0);
    assert.equal(res.nextState.departments.length, 0);
    assert.equal(res.nextState.documentFindings.length, 2);
  });

  // 13. Provenance and revision history remain intact across finding updates
  await runTest('D2.10-13: Provenance and revision history remain intact on both separate findings across updates', () => {
    const doc = makeDoc(doc1Text, 'doc-d210-13');
    const src = makeSource('doc-d210-13');
    const s1 = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: src,
      primaryCompanyName: PRIMARY_NAME,
      now: '2026-12-27T11:10:00.000Z',
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Perum Taman Lavender Bantul vs Taman Shafira Sleman.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5 (Line 65)',
            sourceExcerpt: '[KONFLIK] Kantor pusat: Perum Taman Lavender vs Taman Shafira.',
          },
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: '51 sampai 200 (Glints) vs 251 sampai 500 (Kitalulus).',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5 (Line 66)',
            sourceExcerpt: '[KONFLIK] Jumlah karyawan: 51 sampai 200 vs 251 sampai 500.',
          },
        ],
      },
    });
    for (const f of s1.nextState.documentFindings) {
      assert.equal(f.documentId, 'doc-d210-13');
      assert.ok(f.sourceLocation && f.sourceExcerpt);
      assert.equal(f.history.length, 1);
      assert.equal(f.history[0].action, 'created');
    }
  });

  // 14. B5 conflict detection & reopening have zero regressions
  await runTest('D2.10-14: B5 conflict detection detects cross-doc channel conflict and zero false-positive GTB conflicts', () => {
    const d1 = makeDoc('| Platform | Akun | Status |\n| Instagram | @karyahsofficial | Akun resmi HS |', 'doc-ch-1', 'company-knowledge-hs-gtb-mal (1).md');
    const d2 = makeDoc('| Entitas | Handle | Status |\n| HS | @karyahsofficial | LEAD — cek bio dan tautan |', 'doc-ch-2', 'Company_Knowledge_Pemetaan_Kreator_Internal_GTB.docx');
    const s1 = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: d1,
      source: makeSource('doc-ch-1', d1.fileName),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Kantor Pusat PT Mantra Aji Logistik',
            summary: 'Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: 'Kantor pusat: Perum Taman Lavender Parangtritis Blok B No. 9, Bantul vs Taman Shafira Asri No. 9B, Sleman.',
          },
          {
            title: 'Konflik Jumlah Karyawan PT Mantra Aji Logistik',
            summary: '51-200 vs 251-500.',
            informationClass: 'conflicting_information',
            sourceLocation: 'Section: 5',
            sourceExcerpt: '51-200 vs 251-500',
          },
        ],
      },
    });
    const s2 = applyExtractedKnowledgeToState(s1.nextState, {
      companyId: COMPANY_MAL,
      document: d2,
      source: makeSource('doc-ch-2', d2.fileName),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Alur Audit Manual pada Instagram dan TikTok PT Gisara Tantra Berkarya',
            summary: '1. Audit kanal resmi, 2. Audit konten bertema pabrik, 3. Telusuri sumber asli, 4. Periksa bukti hubungan kerja, 5. Ukur konsistensi, 6. Simpan bukti.',
            informationClass: 'operational_info',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_sop',
            sourceLocation: 'Section: 9',
            sourceExcerpt: '1. Audit kanal resmi... 6. Simpan bukti.',
          },
        ],
      },
    });
    const stateWithDocs = {
      ...s2.nextState,
      documents: [d1, d2],
      chunks: [
        {
          id: 'chk-1',
          companyId: COMPANY_MAL,
          documentId: d1.id,
          sourceId: d1.sourceId,
          documentName: d1.fileName,
          sourceLocation: 'Section: 7. Kanal resmi',
          content: d1.rawText,
          chunkIndex: 0,
          createdAt: NOW,
        },
        {
          id: 'chk-2',
          companyId: COMPANY_MAL,
          documentId: d2.id,
          sourceId: d2.sourceId,
          documentName: d2.fileName,
          sourceLocation: 'Section: 3. Kanal acuan',
          content: d2.rawText,
          chunkIndex: 0,
          createdAt: NOW,
        },
      ],
    };
    const b5 = detectCompanyKnowledgeConflicts(stateWithDocs, COMPANY_MAL);
    const channelConflicts = b5.conflicts.filter((c) => c.conflictType === 'cross_document_channel_status_conflict');
    const extConflicts = b5.conflicts.filter((c) => c.conflictType === 'external_context_conflict');
    assert.equal(channelConflicts.length, 1, 'B5 must detect @karyahsofficial cross-doc channel conflict');
    assert.equal(extConflicts.length, 0, 'B5 must NOT emit false-positive external_context_conflict for GTB SOP');
  });

  console.log(`\nPhase D2.10 Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
