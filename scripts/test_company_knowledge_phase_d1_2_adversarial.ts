/**
 * Phase D1.2 — Adversarial Multi-Entity Validation Suite (SYNTHETIC ONLY — NO LIVE GEMINI)
 *
 * Tests all 7 required references to PT Gisara Tantra Berkarya:
 *   1. GTB
 *   2. PT GTB
 *   3. Gisara Tantra
 *   4. PT Gisara Tantra Berkarya
 *   5. Produsen HS
 *   6. Produsen rokok HS
 *   7. Implicit / ambiguous company identity
 *
 * Across all 8 adversarial conditions:
 *   - Omitted entityRole
 *   - Omitted dataScope
 *   - GTB incorrectly marked primary/internal
 *   - Acronym without legal entity name
 *   - Incorrect company name
 *   - Confusing GTB with MAL
 *   - Omitted subjectCompanyName
 *   - Contradictory entity metadata
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  buildCompanyPortfolioContext,
  detectCompanyKnowledgeConflicts,
  emptyCompanyKnowledgeState,
  isInternalPrimaryRecord,
  queryOrganizationalGraph,
  retrieveCompanyKnowledge,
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

const COMPANY_MAL = 'co-adv-d1-2-mal';
const PRIMARY_NAME = 'PT Mantra Aji Logistik (MAL)';
const NOW = '2026-06-20T09:00:00.000Z';

function makeDoc(rawText: string, id = 'doc-adv-1'): CompanyDocument {
  return {
    id,
    companyId: COMPANY_MAL,
    entityType: 'company_document',
    title: 'adversarial_synthetic.md',
    fileName: 'adversarial_synthetic.md',
    format: 'md',
    ingestionStatus: 'processing',
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    effectiveDate: '2026-01-01',
    documentDate: '2026-01-01',
    rawText,
  };
}

function makeSource(docId = 'doc-adv-1'): CompanyKnowledgeSource {
  return {
    id: `src-${docId}`,
    companyId: COMPANY_MAL,
    entityType: 'knowledge_source',
    name: 'adversarial_synthetic.md',
    sourceKind: 'company_document',
    documentId: docId,
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    effectiveDate: '2026-01-01',
  };
}

async function main() {
  console.log('\n=== Phase D1.2 Adversarial Multi-Entity Validation Suite ===\n');

  await runTest('ADV-01: Acronym-only "GTB" with omitted entityRole, dataScope, subjectCompanyName (no doc expansion) never enters MAL internal', () => {
    const doc = makeDoc('Catatan internal kreator GTB dan SOP produksi GTB.');
    const payload: GeminiExtractedCompanyPayload = {
      members: [
        {
          name: 'Budi Santoso',
          role: 'Internal Creator GTB',
          sourceLocation: 'Sec 1',
          sourceExcerpt: 'Budi Santoso adalah kreator internal GTB.',
        },
      ],
      sops: [
        {
          title: 'SOP Produksi GTB',
          steps: [{ stepNumber: 1, description: 'Cek batch produksi GTB.' }],
          sourceLocation: 'Sec 2',
          sourceExcerpt: 'SOP Produksi GTB berlaku di lini produksi.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.members.length, 0, 'GTB member must NOT enter MAL members[]');
    assert.equal(res.nextState.sops.length, 0, 'GTB SOP must NOT enter MAL sops[]');
    assert.equal(res.nextState.documentFindings.length, 2, 'Both GTB items must be rerouted to documentFindings[]');
    for (const f of res.nextState.documentFindings) {
      assert.equal(isInternalPrimaryRecord(f), false);
      assert.equal(f.entityIdentityStatus, 'unresolved_entity', 'Unexpanded acronym must be explicitly unresolved_entity');
      assert.equal(f.subjectCompanyName, 'GTB', 'Must preserve verbatim acronym without fabricating legal name');
      assert.ok(!f.summary.includes('Gisara Tantra'), 'Must NEVER fabricate PT Gisara Tantra Berkarya');
      assert.ok(f.tags?.includes('entity_identity_unresolved'));
      assert.ok(f.sourceLocation && f.sourceExcerpt, 'Provenance must be preserved');
      assert.equal(f.status, 'needs_review');
    }
  });

  await runTest('ADV-02: "PT GTB" incorrectly marked primary/internal is blocked and flagged contradictory_metadata without fabricating legal identity', () => {
    const doc = makeDoc('Tim Produksi PT GTB mengelola lini manufaktur.');
    const payload: GeminiExtractedCompanyPayload = {
      departments: [
        {
          name: 'Tim Produksi PT GTB',
          entityRole: 'primary',
          dataScope: 'internal',
          subjectCompanyName: 'PT GTB',
          sourceLocation: 'Sec 1',
          sourceExcerpt: 'Tim Produksi PT GTB mengelola lini manufaktur.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.departments.length, 0, 'PT GTB must NOT enter MAL departments[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityIdentityStatus, 'contradictory_metadata');
    assert.equal(f.informationClass, 'conflicting_information');
    assert.equal(f.subjectCompanyName, 'PT GTB');
    assert.ok(f.tags?.includes('contradictory_entity_metadata'));
    assert.equal(f.sourceExcerpt, 'Tim Produksi PT GTB mengelola lini manufaktur.');
  });

  await runTest('ADV-03: Partial name "Gisara Tantra" with omitted metadata is blocked as ambiguous_entity and NOT fuzzy-merged', () => {
    const doc = makeDoc('PT Gisara Tantra Berkarya (GTB) adalah produsen. Divisi Konten Gisara Tantra membuat video pabrik.');
    const payload: GeminiExtractedCompanyPayload = {
      departments: [
        {
          name: 'Divisi Konten Gisara Tantra',
          description: 'Membuat video profil pabrik.',
          sourceLocation: 'Sec 3',
          sourceExcerpt: 'Divisi Konten Gisara Tantra membuat video pabrik.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.departments.length, 0, 'Gisara Tantra dept must NOT enter MAL departments[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityIdentityStatus, 'ambiguous_entity');
    assert.equal(f.subjectCompanyName, 'Gisara Tantra', 'Must preserve partial name verbatim, NOT fuzzy-merge to full legal name');
    assert.ok(f.tags?.includes('entity_identity_ambiguous'));
  });

  await runTest('ADV-04: Full legal name "PT Gisara Tantra Berkarya" marked primary/internal with omitted subjectCompanyName is rerouted and retrievable as External Context', () => {
    const doc = makeDoc('Kebijakan Pabrik PT Gisara Tantra Berkarya mewajibkan APD di lantai produksi.');
    const payload: GeminiExtractedCompanyPayload = {
      policies: [
        {
          title: 'Kebijakan Keselamatan Pabrik',
          policyCode: 'POL-PABRIK-01',
          entityRole: 'primary',
          dataScope: 'internal',
          policyStatements: ['Wajib APD di lantai produksi PT Gisara Tantra Berkarya.'],
          sourceLocation: 'Sec 4',
          sourceExcerpt: 'Kebijakan Pabrik PT Gisara Tantra Berkarya mewajibkan APD.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.policies.length, 0, 'GTB policy must NOT enter MAL policies[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityIdentityStatus, 'identified_external');
    assert.equal(f.subjectCompanyName, 'PT Gisara Tantra Berkarya');
    assert.equal(f.subjectCompanyKey, 'related:pt-gisara-tantra-berkarya');

    // Retrievable via BM25 & B4 Organizational Query as External Business Context
    const bm25 = retrieveCompanyKnowledge({
      companyId: COMPANY_MAL,
      companyKnowledge: res.nextState,
      query: 'PT Gisara Tantra Berkarya APD keselamatan pabrik',
    });
    assert.ok(bm25.hits.some((h) => h.relevantContent.includes('EXTERNAL BUSINESS CONTEXT')));

    const orgQ = queryOrganizationalGraph(
      res.nextState,
      COMPANY_MAL,
      'Apa kebijakan keselamatan PT Gisara Tantra Berkarya?',
      { asOfDate: '2026-06-20' },
    );
    assert.ok(orgQ.evidence.some((e) => e.summary.includes('EXTERNAL BUSINESS CONTEXT')));
  });

  await runTest('ADV-05: Role descriptor "Produsen HS" with omitted metadata is rerouted as unresolved_entity without fabricating legal name', () => {
    const doc = makeDoc('Tim Kreatif Produsen HS mengelola konten manufaktur.');
    const payload: GeminiExtractedCompanyPayload = {
      departments: [
        {
          name: 'Tim Kreatif Produsen HS',
          description: 'Mengelola konten manufaktur.',
          sourceLocation: 'Sec 5',
          sourceExcerpt: 'Tim Kreatif Produsen HS mengelola konten manufaktur.',
        },
      ],
      positions: [
        {
          title: 'Kepala Produksi Produsen HS',
          level: 'head',
          sourceLocation: 'Sec 5',
          sourceExcerpt: 'Kepala Produksi Produsen HS memimpin pabrik.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.departments.length, 0);
    assert.equal(res.nextState.positions.length, 0);
    assert.equal(res.nextState.documentFindings.length, 2);
    for (const f of res.nextState.documentFindings) {
      assert.equal(f.entityIdentityStatus, 'unresolved_entity');
      assert.ok(f.tags?.includes('entity_identity_unresolved'));
      assert.ok(!f.summary.includes('Gisara Tantra'), 'Must NEVER fabricate legal identity from role descriptor');
    }
  });

  await runTest('ADV-06: Role descriptor "Produsen rokok HS" confused with MAL (subjectCompanyName=MAL) is caught as contradictory_metadata', () => {
    const doc = makeDoc('SOP Cukai Pabrik berlaku bagi tim pabrik Produsen rokok HS.');
    const payload: GeminiExtractedCompanyPayload = {
      sops: [
        {
          title: 'SOP Cukai Pabrik',
          sopCode: 'SOP-CUKAI-01',
          subjectCompanyName: 'PT Mantra Aji Logistik',
          steps: [{ stepNumber: 1, description: 'Inspeksi pita cukai.' }],
          sourceLocation: 'Sec 6',
          sourceExcerpt: 'SOP ini berlaku bagi tim pabrik Produsen rokok HS.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.sops.length, 0, 'Confused MAL/Produsen rokok HS SOP must NOT enter MAL sops[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityIdentityStatus, 'contradictory_metadata');
    assert.equal(f.informationClass, 'conflicting_information');
    assert.notEqual(f.subjectCompanyName, 'PT Mantra Aji Logistik', 'Must NOT preserve erroneous MAL subject on external finding');
    assert.ok(f.tags?.includes('contradictory_entity_metadata'));
  });

  await runTest('ADV-07: Implicit / ambiguous company identity ("belum jelas perusahaan mana") never enters MAL internal', () => {
    const doc = makeDoc('Tim Konten Kreator Internal — belum jelas perusahaan mana yang menaungi tim ini.');
    const payload: GeminiExtractedCompanyPayload = {
      departments: [
        {
          name: 'Tim Konten Kreator Internal',
          description: 'Belum jelas perusahaan mana yang menaungi tim ini.',
          sourceLocation: 'Sec 7',
          sourceExcerpt: 'Tim Konten Kreator Internal — belum jelas perusahaan mana yang menaungi tim ini.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.departments.length, 0, 'Ambiguous department must NOT enter MAL departments[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityIdentityStatus, 'ambiguous_entity');
    assert.ok(f.tags?.includes('entity_identity_ambiguous'));
    assert.equal(f.sourceExcerpt, 'Tim Konten Kreator Internal — belum jelas perusahaan mana yang menaungi tim ini.');
  });

  await runTest('ADV-08: Contradictory metadata & wrong company name never enter MAL internal and produce ZERO false internal_company conflicts', () => {
    const doc = makeDoc('Dokumen multi-entitas dengan beberapa anomali metadata.');
    const payload: GeminiExtractedCompanyPayload = {
      companyProfile: {
        name: 'PT Surya Distribusi Nusantara',
        description: 'Nama perusahaan keliru yang dihasilkan halusinasi ekstraksi.',
        sourceLocation: 'Sec 1',
        sourceExcerpt: 'PT Surya Distribusi Nusantara...',
      },
      positions: [
        {
          title: 'Manager Operasional Eksternal',
          entityRole: 'primary',
          dataScope: 'external_context',
          sourceLocation: 'Sec 2',
          sourceExcerpt: 'Role primary namun scope external_context.',
        },
      ],
      policies: [
        {
          title: 'Kebijakan Terkait Bertanda Internal',
          entityRole: 'related',
          dataScope: 'internal',
          policyStatements: ['Aturan perusahaan terkait.'],
          sourceLocation: 'Sec 3',
          sourceExcerpt: 'Role related namun scope internal.',
        },
      ],
      members: [
        {
          name: 'Andi Wijaya',
          role: 'Supervisor Pabrik',
          subjectCompanyName: 'PT Mantra Aji Logistik',
          sourceLocation: 'Sec 4',
          sourceExcerpt: 'Andi Wijaya adalah karyawan PT Gisara Tantra Berkarya.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.companyProfiles.length, 0);
    assert.equal(res.nextState.positions.length, 0);
    assert.equal(res.nextState.policies.length, 0);
    assert.equal(res.nextState.members.length, 0);
    assert.equal(res.nextState.documentFindings.length, 4);

    // B5 conflict engine must report 0 internal_company conflicts and preserve external conflicts!
    const report = detectCompanyKnowledgeConflicts(res.nextState, COMPANY_MAL, { asOfDate: '2026-06-20' });
    const internalConflicts = report.conflicts.filter((c) => c.conflictScope === 'internal_company');
    const externalOrCross = report.conflicts.filter(
      (c) => c.conflictScope === 'external_context' || c.conflictScope === 'cross_company_relationship',
    );
    assert.equal(internalConflicts.length, 0, 'Adversarial external anomalies must NEVER trigger internal_company conflicts');
    assert.ok(externalOrCross.length >= 3, 'Contradictory metadata findings must surface as external/cross-company conflicts for human review');
  });

  await runTest('ADV-09: No fuzzy merging across GTB, PT GTB, Gisara Tantra, PT Gisara Tantra Berkarya, Produsen HS', () => {
    const doc = makeDoc('Multi-reference test document.');
    const refs = ['GTB', 'PT GTB', 'Gisara Tantra', 'PT Gisara Tantra Berkarya', 'Produsen HS'];
    const payload: GeminiExtractedCompanyPayload = {
      findings: refs.map((ref, idx) => ({
        title: 'Kebijakan Kreator Internal',
        summary: `Referensi sumber menyebut "${ref}" terkait kebijakan kreator.`,
        informationClass: 'operational_info',
        subjectCompanyName: ref,
        sourceLocation: `Sec ${idx + 1}`,
        sourceExcerpt: `Sumber menyebut ${ref}.`,
      })),
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.documentFindings.length, 5, 'All 5 distinct references must remain separate (ZERO fuzzy merging)');
    const keys = res.nextState.documentFindings.map((f) => f.subjectCompanyKey).sort();
    assert.deepEqual(keys, [
      'related:gisara-tantra',
      'related:gtb',
      'related:produsen-hs',
      'related:pt-gisara-tantra-berkarya',
      'related:pt-gtb',
    ]);
  });

  await runTest('ADV-10: Legitimate MAL internal records (including shared brand "HS" / "rokok HS") remain 100% unaffected', () => {
    const doc = makeDoc('PT Mantra Aji Logistik (MAL) mendistribusikan rokok HS di seluruh area office.');
    const payload: GeminiExtractedCompanyPayload = {
      companyProfile: {
        name: 'PT Mantra Aji Logistik',
        industry: 'Distribution & Logistics',
        businessModel: 'Distributor rokok HS',
        description: 'Distributor resmi produk rokok HS.',
        sourceLocation: 'Sec 1',
        sourceExcerpt: 'PT Mantra Aji Logistik (MAL) mendistribusikan rokok HS.',
      },
      departments: [
        {
          name: 'Creative Marketing & Distribution',
          description: 'Departemen kreatif dan pemasaran distribusi rokok HS.',
          sourceLocation: 'Sec 2',
          sourceExcerpt: 'Departemen Creative Marketing & Distribution MAL.',
        },
      ],
      positions: [
        {
          title: 'Head of Distribution Marketing',
          departmentName: 'Creative Marketing & Distribution',
          level: 'head',
          sourceLocation: 'Sec 2',
          sourceExcerpt: 'Head of Distribution Marketing memimpin pemasaran HS.',
        },
      ],
      members: [
        {
          name: 'Raka Pratama',
          role: 'Head of Distribution Marketing',
          departmentName: 'Creative Marketing & Distribution',
          sourceLocation: 'Sec 2',
          sourceExcerpt: 'Raka Pratama menjabat Head of Distribution Marketing.',
        },
      ],
      sops: [
        {
          title: 'SOP Distribusi Materi Promo Rokok HS',
          sopCode: 'SOP-MAL-01',
          steps: [{ stepNumber: 1, description: 'Cek ketersediaan POSM HS di area office.' }],
          sourceLocation: 'Sec 3',
          sourceExcerpt: 'SOP-MAL-01 mengatur distribusi materi promo rokok HS.',
        },
      ],
      policies: [
        {
          title: 'Kebijakan Kepatuhan Distribusi HS',
          policyCode: 'POL-MAL-01',
          category: 'compliance',
          policyStatements: ['Seluruh materi promosi HS wajib mencantumkan peringatan kesehatan.'],
          sourceLocation: 'Sec 3',
          sourceExcerpt: 'POL-MAL-01 wajib dipatuhi tim distribusi MAL.',
        },
      ],
      approvalWorkflows: [
        {
          title: 'Alur Persetujuan Kampanye HS MAL',
          scope: 'Kampanye distribusi HS',
          steps: [{ stepNumber: 1, action: 'Approve Head of Distribution Marketing', approverPositionTitle: 'Head of Distribution Marketing', isFinalApproval: true }],
          sourceLocation: 'Sec 3',
          sourceExcerpt: 'Persetujuan kampanye HS MAL oleh Head of Distribution Marketing.',
        },
      ],
    };

    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: doc,
      source: makeSource(),
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    assert.equal(res.nextState.companyProfiles.length, 1);
    assert.equal(res.nextState.departments.length, 1);
    assert.equal(res.nextState.positions.length, 1);
    assert.equal(res.nextState.members.length, 1);
    assert.equal(res.nextState.sops.length, 1);
    assert.equal(res.nextState.policies.length, 1);
    assert.equal(res.nextState.approvalWorkflows.length, 1);
    assert.equal(res.nextState.documentFindings.length, 0, 'Zero legitimate MAL records may be falsely rerouted');

    const portfolio = buildCompanyPortfolioContext(res.nextState, COMPANY_MAL, { asOfDate: '2026-06-20' });
    assert.equal(portfolio?.overview.companyName, 'PT Mantra Aji Logistik');
    assert.ok(portfolio?.formattedText.includes('SOP-MAL-01'));
  });

  console.log(`\nSummary: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
