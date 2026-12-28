/**
 * Phase D2.8 — Micro Remediation: Contradictory Entity Metadata on Related-Company SOP/Policy Findings
 *
 * Covers all 8 mandatory test scenarios:
 *  1. GT-D1-010: Related-company policy with contradictory entityRole='primary'
 *  2. GT-D1-011: Related-company SOP with contradictory entityRole='primary'
 *  3. Genuine external business conflict still detected in B5
 *  4. Primary company metadata remains protected
 *  5. Foreign company without sufficient legal identity stays fail-safe needs_review + contradictory_metadata
 *  6. Related-company SOP never enters MAL internal sops[]
 *  7. Original raw payload and provenance remain 100% intact (zero mutation)
 *  8. Conflict detection and reopening behavior continue working identically
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  detectCompanyKnowledgeConflicts,
  emptyCompanyKnowledgeState,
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

const COMPANY_MAL = 'co-d28-mal';
const PRIMARY_NAME = 'PT Mantra Aji Logistik';
const NOW = '2026-12-27T12:00:00.000Z';

function makeDoc(rawText: string, id = 'doc-d28-1', fileName = 'doc2.docx'): CompanyDocument {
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

function makeSource(docId = 'doc-d28-1', fileName = 'doc2.docx'): CompanyKnowledgeSource {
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
  console.log('\n=== Phase D2.8 Micro Remediation Test Suite ===\n');

  await runTest('D2.8-01 (GT-D1-010): Related-company policy with contradictory entityRole=primary preserves related_company_policy, corrects to related/external_context, 0 false B5 conflict', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Gisara Tantra Berkarya (GTB) — Standar Verifikasi Akun Internal A/B/C/O.'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Standar Verifikasi Akun Internal',
            summary: 'Tingkat A (Terverifikasi), B (Indikasi kuat), C (Eksternal), O (Kanal resmi).',
            informationClass: 'operational_info',
            entityRole: 'primary',
            dataScope: 'internal',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_policy',
            sourceLocation: 'Section 8 — Standar verifikasi akun internal',
            sourceExcerpt: 'A — Terverifikasi | Bio menyatakan bekerja di PT Gisara Tantra Berkarya/GTB...',
          },
        ],
      },
    });

    assert.equal(res.nextState.policies.length, 0, 'GTB policy must NEVER enter MAL internal policies[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityRole, 'related');
    assert.equal(f.dataScope, 'external_context');
    assert.equal(isInternalPrimaryRecord(f), false);
    assert.equal(f.contextCategory, 'related_company_policy', 'Original related_company_policy must be preserved');
    assert.equal(f.informationClass, 'operational_info', 'Must NOT be overwritten to conflicting_information');
    assert.equal(f.subjectCompanyName, 'PT Gisara Tantra Berkarya');
    assert.equal(f.status, 'needs_review');
    assert.ok(f.tags?.includes('contradictory_entity_metadata'), 'Must record contradictory_entity_metadata tag');
    assert.ok(res.warnings.some((w) => w.includes('Phase D2.8 Metadata Correction')), 'Must record metadata correction warning');

    const conf = detectCompanyKnowledgeConflicts(res.nextState, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(conf.conflicts.length, 0, 'Must NOT create false-positive external_context_conflict in B5');
  });

  await runTest('D2.8-02 (GT-D1-011): Related-company 6-step SOP with contradictory entityRole=primary preserves related_company_sop & all 6 steps, 0 false B5 conflict', () => {
    const sixSteps =
      'Alur audit manual meliputi 6 langkah: 1. Audit kanal resmi, 2. Audit konten bertema pabrik, 3. Telusuri sumber asli, 4. Periksa bukti hubungan kerja, 5. Ukur konsistensi, 6. Simpan bukti.';
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(`PT Gisara Tantra Berkarya (GTB) — ${sixSteps}`),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Alur Audit Manual pada Instagram dan TikTok',
            summary: sixSteps,
            informationClass: 'operational_info',
            entityRole: 'primary',
            dataScope: 'internal',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_sop',
            sourceLocation: 'Section 9 — Alur audit manual pada Instagram dan TikTok',
            sourceExcerpt: '1. Audit kanal resmi — Buka profil perusahaan dan brand...',
          },
        ],
      },
    });

    assert.equal(res.nextState.sops.length, 0, 'GTB SOP must NEVER enter MAL internal sops[]');
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityRole, 'related');
    assert.equal(f.dataScope, 'external_context');
    assert.equal(f.contextCategory, 'related_company_sop');
    assert.equal(f.informationClass, 'operational_info');
    assert.equal(f.summary, sixSteps);
    assert.equal(f.status, 'needs_review');
    assert.ok(f.tags?.includes('contradictory_entity_metadata'));

    const conf = detectCompanyKnowledgeConflicts(res.nextState, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(conf.conflicts.length, 0, 'Must NOT create false-positive external_context_conflict in B5');
  });

  await runTest('D2.8-03: Genuine external business conflict (conflicting_information) STILL detected in B5', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('Tahun berdiri Surya Group Holding Company: 2016 vs 2018.'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Konflik Tahun Berdiri Surya Group',
            summary: 'Sumber media menyebut 2016 dan 2018.',
            informationClass: 'conflicting_information',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'Surya Group Holding Company',
            contextCategory: 'external_conflict',
            sourceLocation: 'Section 2',
            sourceExcerpt: 'Tahun berdiri grup [KONFLIK]: sumber media menyebut 2016 dan 2018.',
          },
        ],
      },
    });
    const conf = detectCompanyKnowledgeConflicts(res.nextState, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(conf.conflicts.length, 1, 'Genuine external conflict must STILL be detected');
    assert.equal(conf.conflicts[0].conflictScope, 'external_context');
  });

  await runTest('D2.8-04: Primary company metadata remains protected (legitimate MAL finding stays primary/internal)', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Mantra Aji Logistik (MAL) memiliki 46 stock point.'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Jaringan Distribusi PT Mantra Aji Logistik',
            summary: 'MAL memiliki 46 stock point dan 11 Area Office.',
            informationClass: 'operational_info',
            entityRole: 'primary',
            dataScope: 'internal',
            subjectCompanyName: 'PT Mantra Aji Logistik',
            sourceLocation: 'Section 5',
            sourceExcerpt: 'Jaringan: 46 stock point, 11 Area Office.',
          },
        ],
      },
    });
    const f = res.nextState.documentFindings[0];
    assert.equal(isInternalPrimaryRecord(f), true);
    assert.equal(f.status, 'needs_review');
  });

  await runTest('D2.8-05: Foreign company WITHOUT sufficient legal identity (acronym-only GTB / PT GTB) retains fail-safe contradictory_metadata & external_conflict', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('SOP Audit GTB.'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'SOP Audit PT GTB',
            summary: 'Langkah audit PT GTB.',
            informationClass: 'operational_info',
            entityRole: 'primary',
            dataScope: 'internal',
            subjectCompanyName: 'PT GTB',
            contextCategory: 'related_company_sop',
            sourceLocation: 'Section 9',
            sourceExcerpt: 'Langkah audit PT GTB.',
          },
        ],
      },
    });
    const f = res.nextState.documentFindings[0];
    assert.equal(f.entityRole, 'related');
    assert.equal(f.dataScope, 'external_context');
    assert.equal(f.entityIdentityStatus, 'contradictory_metadata', 'Acronym-only PT GTB must NOT bypass fail-safe');
    assert.equal(f.contextCategory, 'external_conflict');
    assert.equal(f.status, 'needs_review');
  });

  await runTest('D2.8-06: Related-company SOP placed in payload.sops[] NEVER enters MAL internal sops[]', () => {
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Gisara Tantra Berkarya (GTB) — Alur Audit Manual.'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        sops: [
          {
            title: 'Alur Audit Manual GTB',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            entityRole: 'primary',
            dataScope: 'internal',
            steps: [{ stepNumber: 1, description: 'Audit kanal resmi.' }],
            sourceLocation: 'Section 9',
            sourceExcerpt: '1. Audit kanal resmi.',
          },
        ],
      },
    });
    assert.equal(res.nextState.sops.length, 0, 'Related-company SOP must NEVER enter MAL internal sops[]');
    assert.equal(res.nextState.documentFindings.length, 1);
    assert.equal(isInternalPrimaryRecord(res.nextState.documentFindings[0]), false);
  });

  await runTest('D2.8-07: Original raw payload and provenance remain 100% intact (zero mutation of input payload)', () => {
    const rawPayload: GeminiExtractedCompanyPayload = {
      findings: [
        {
          title: 'Standar Verifikasi Akun Internal',
          summary: 'Level A/B/C/O.',
          informationClass: 'operational_info',
          entityRole: 'primary',
          dataScope: 'internal',
          subjectCompanyName: 'PT Gisara Tantra Berkarya',
          contextCategory: 'related_company_policy',
          sourceLocation: 'Section 8',
          sourceExcerpt: 'A — Terverifikasi...',
        },
      ],
    };
    const beforeSnapshot = JSON.stringify(rawPayload);
    const res = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc('PT Gisara Tantra Berkarya (GTB).'),
      source: makeSource(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: rawPayload,
    });
    assert.equal(JSON.stringify(rawPayload), beforeSnapshot, 'Original raw payload must NEVER be mutated');
    const f = res.nextState.documentFindings[0];
    assert.equal(f.documentId, 'doc-d28-1');
    assert.equal(f.documentName, 'doc2.docx');
    assert.equal(f.sourceLocation, 'Section 8');
    assert.equal(f.sourceExcerpt, 'A — Terverifikasi...');
  });

  await runTest('D2.8-08: Conflict detection and auto-reopen behavior continue working identically', () => {
    const st = emptyCompanyKnowledgeState();
    st.documents.push(
      {
        ...makeDoc('', 'doc-re-a', 'doc1.md'),
        extractedSections: [{ location: 'Sec 7', text: '| @karyahsofficial | Akun resmi HS |' }],
      },
      {
        ...makeDoc('', 'doc-re-b', 'doc2.docx'),
        extractedSections: [{ location: 'Sec 3', text: '| @karyahsofficial | LEAD — perlu dikonfirmasi |' }],
      },
    );
    const r1 = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(r1.conflicts.length, 1);
    const dec = recordConflictGovernanceDecision(st, {
      companyId: COMPANY_MAL,
      conflictId: r1.conflicts[0].id,
      evidenceFingerprint: r1.conflicts[0].evidenceFingerprint,
      nextStatus: 'resolved',
      actorName: 'Reviewer',
      resolutionNotes: 'Verified with team.',
      now: NOW,
    });
    assert.equal(dec.ok, true);
    const mutated = JSON.parse(JSON.stringify(dec.nextState));
    mutated.documents[1].extractedSections[0].text = '| @karyahsofficial | LEAD — status berubah setelah audit |';
    const r2 = detectCompanyKnowledgeConflicts(mutated, COMPANY_MAL, { asOfDate: '2026-12-27' });
    assert.equal(r2.conflicts[0].status, 'open');
    assert.equal(r2.conflicts[0].reopenedFrom, 'resolved');
  });

  console.log(`\nSummary: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
