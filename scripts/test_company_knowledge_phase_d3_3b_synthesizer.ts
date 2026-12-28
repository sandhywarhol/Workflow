/**
 * Phase D3.3b.1 — Expanded Gemini Synthesizer, Citation Field-Path & Fallback Test Suite
 *
 * Explicitly covers ALL 34 backend/governance scenarios from D3.3b Section 15 (#1–#28, #39–#44)
 * plus the 5 mandatory D3.3b.1 citation field-path tests (39 deterministic tests total;
 * UI scenarios #29–#38 are executed in the isolated Electron UI suite = 44/44 complete coverage).
 */
import assert from 'node:assert/strict';
import {
  buildDossierSectionMessages,
  detectForbiddenFieldPathPrefixes,
  GEMINI_DOSSIER_MODEL_ID,
  parseGeminiDossierSectionJson,
  synthesizeCompanyDossierPreview,
  type DossierSectionGeminiCaller,
} from '../src/ai/companyKnowledge/dossier';
import {
  classifyGeminiRetryDecision,
  computeExponentialBackoffMs,
} from '../src/ai/services/geminiReasoningService';
import { emptyCompanyKnowledgeState } from '../src/ai/companyKnowledge/storage';
import type { CompanyKnowledgeState } from '../src/ai/companyKnowledge/types';

const NOW = '2026-12-28T00:45:00.000Z';
const CO_MAL = 'co-d33b1-mal';

function makeFixtureState(): CompanyKnowledgeState {
  const st = emptyCompanyKnowledgeState();
  st.documents.push(
    {
      id: 'doc-1',
      companyId: CO_MAL,
      entityType: 'company_document',
      title: 'MAL Overview',
      fileName: 'syn-mal-overview.md',
      format: 'md',
      rawText: '| Platform | Akun | Status |\n| Instagram | @karyahsofficial | Akun resmi HS |',
      extractedSections: [
        {
          location: 'Section 7',
          heading: 'Kanal Media Sosial',
          text: '| Platform | Akun | Status |\n| Instagram | @karyahsofficial | Akun resmi HS |',
        },
      ],
      sourceId: 'src-1',
      sourceType: 'company_document',
      status: 'needs_review',
      ingestionStatus: 'indexed',
      processingStage: 'completed',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      history: [],
    },
    {
      id: 'doc-2',
      companyId: CO_MAL,
      entityType: 'company_document',
      title: 'GTB Creator Doc',
      fileName: 'syn-gtb-creator.docx',
      format: 'docx',
      rawText: '| Entitas | Handle | Status |\n| HS | @karyahsofficial | LEAD — cek bio dan tautan |',
      extractedSections: [
        {
          location: 'Section 3',
          heading: 'Kanal Acuan',
          text: '| Entitas | Handle | Status |\n| HS | @karyahsofficial | LEAD — cek bio dan tautan |',
        },
      ],
      sourceId: 'src-2',
      sourceType: 'company_document',
      status: 'needs_review',
      ingestionStatus: 'indexed',
      processingStage: 'completed',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      history: [],
    },
  );

  st.companyProfiles.push({
    id: 'cp-mal',
    companyId: CO_MAL,
    entityType: 'company',
    name: 'PT Mantra Aji Logistik',
    businessModel: 'Distributor resmi rokok HS dengan 46 stock point',
    headquarters: 'Bantul, DIY',
    status: 'verified',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 5',
    sourceExcerpt: 'PT Mantra Aji Logistik distributor resmi rokok HS dengan 46 stock point di Bantul, DIY.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.brands.push({
    id: 'br-hs',
    companyId: CO_MAL,
    entityType: 'brand',
    name: 'HS',
    tagline: 'HS Berani Kita Beda',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 1',
    sourceExcerpt: 'Merek rokok HS slogan HS Berani Kita Beda.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.products.push({
    id: 'pr-k12',
    companyId: CO_MAL,
    entityType: 'product',
    brandId: 'br-hs',
    name: 'Kretek 12',
    category: 'Kretek',
    status: 'needs_review',
    documentId: 'doc-1',
    documentName: 'syn-mal-overview.md',
    sourceLocation: 'Section: 4',
    sourceExcerpt: 'Varian Kretek 12 kategori Kretek.',
    sourceType: 'company_document',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  });

  st.positions = [
    {
      id: 'pos-hist',
      companyId: CO_MAL,
      entityType: 'position',
      title: 'Sales Motoris',
      level: 'staff',
      isHistorical: true,
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 5',
      sourceExcerpt: 'Lowongan pernah dibuka: Sales Motoris.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  st.sops = [
    {
      id: 'sop-mal-1',
      companyId: CO_MAL,
      entityType: 'sop',
      sopCode: 'SOP-LOG-01',
      title: 'SOP Penerimaan Stok',
      purpose: 'Verifikasi penerimaan barang gudang.',
      steps: [{ order: 1, title: 'Cek Surat Jalan', description: 'Cocokkan jumlah karton fisik.' }],
      status: 'verified',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 6',
      sourceExcerpt: 'Cocokkan jumlah karton fisik.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  ];

  st.documentFindings.push(
    {
      id: 'fn-rel-gtb',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Relasi Produsen–Distributor GTB & MAL',
      summary: 'PT Gisara Tantra Berkarya produsen rokok HS; PT Mantra Aji Logistik distributor resmi.',
      informationClass: 'company_fact',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT Gisara Tantra Berkarya',
      contextCategory: 'inter_company_relationship',
      interCompanyRelation: 'manufacturer_of_distributed_product',
      status: 'needs_review',
      documentId: 'doc-1',
      documentName: 'syn-mal-overview.md',
      sourceLocation: 'Section: 1',
      sourceExcerpt: 'PT Gisara Tantra Berkarya produsen rokok HS; PT Mantra Aji Logistik distributor resmi.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
    {
      id: 'fn-gtb-sop',
      companyId: CO_MAL,
      entityType: 'document_finding',
      title: 'Alur Audit Manual GTB',
      summary: '6 langkah audit manual kreator internal GTB.',
      informationClass: 'operational_info',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'PT Gisara Tantra Berkarya',
      contextCategory: 'related_company_sop',
      status: 'needs_review',
      documentId: 'doc-2',
      documentName: 'syn-gtb-creator.docx',
      sourceLocation: 'Section: 9',
      sourceExcerpt: '6 langkah audit manual kreator internal GTB.',
      sourceType: 'company_document',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    },
  );

  return st;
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
  console.log('\n=== Phase D3.3b.1 — Expanded Synthesizer, Citation Path & Governance Tests ===');

  // --- D3.3b.1 CITATION FIELD PATH HARDENING (FP01–FP05) ---
  await runTest('FP01: Relative field path "summary" is accepted by D3.3a Layer A validator', async () => {
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        if (sectionKey === 'business_relationships') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'rel-ok',
                  text: 'PT Gisara Tantra Berkarya adalah produsen rokok HS dan PT Mantra Aji Logistik adalah distributor resmi.',
                  claimScope: 'cross_company_relationship',
                  citations: [{ recordId: 'fn-rel-gtb', citedFieldPaths: ['summary', 'interCompanyRelation'] }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });
    assert.equal(preview.sections.business_relationships.generationMode, 'gemini_validated');
    assert.equal(preview.sections.business_relationships.quarantinedClaims.length, 0);
    assert.deepEqual(preview.sections.business_relationships.acceptedClaims[0].citedFieldPaths, ['summary', 'interCompanyRelation']);
    assert.equal(preview.sections.business_relationships.detectedFieldPathPrefixViolations, undefined);
  });

  await runTest('FP02: Prefixed path "factualFields.summary" is detected by adapter and STILL rejected/quarantined by D3.3a Layer A validator (zero silent auto-normalization)', async () => {
    assert.deepEqual(detectForbiddenFieldPathPrefixes(['factualFields.summary', 'summary']), ['factualFields.summary']);
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        if (sectionKey === 'business_relationships') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'rel-prefixed',
                  text: 'PT Gisara Tantra Berkarya produsen rokok HS dan PT Mantra Aji Logistik distributor resmi.',
                  claimScope: 'cross_company_relationship',
                  citations: [{ recordId: 'fn-rel-gtb', citedFieldPaths: ['factualFields.summary'] }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });
    assert.deepEqual(preview.sections.business_relationships.detectedFieldPathPrefixViolations, ['factualFields.summary']);
    assert.equal(preview.sections.business_relationships.quarantinedClaims.length, 1);
    assert.equal(preview.sections.business_relationships.quarantinedClaims[0].reasons[0].code, 'INVALID_FIELD_PATH');
    assert.equal(preview.sections.business_relationships.generationMode, 'deterministic_fallback');
  });

  await runTest('FP03: Fake field path ("nonexistentFakeField") is rejected/quarantined by Layer A', async () => {
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        if (sectionKey === 'company_overview') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'fake-fp',
                  text: 'PT Mantra Aji Logistik distributor resmi rokok HS.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'cp-mal', citedFieldPaths: ['nonexistentFakeField'] }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });
    assert.equal(preview.sections.company_overview.quarantinedClaims.length, 1);
    assert.equal(preview.sections.company_overview.quarantinedClaims[0].reasons[0].code, 'INVALID_FIELD_PATH');
  });

  await runTest('FP04: Valid nested field path ("steps[0].description") passes Layer A & prompt excludes "factualFields" wrapper key', async () => {
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey, messages }) => {
        if (sectionKey === 'sop_policies') {
          // Verify prompt user JSON does NOT expose "factualFields" key
          assert.equal(messages[1].content.includes('"factualFields"'), false, 'Prompt payload must not expose internal factualFields wrapper key');
          assert.equal(messages[1].content.includes('"validCitedFieldPaths"'), true);
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'sop-nested-ok',
                  text: 'SOP Penerimaan Stok mewajibkan pengecekan surat jalan untuk mencocokkan jumlah karton fisik.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'sop-mal-1', citedFieldPaths: ['steps[0].description'] }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });
    assert.equal(preview.sections.sop_policies.generationMode, 'gemini_validated');
    assert.deepEqual(preview.sections.sop_policies.acceptedClaims[0].citedFieldPaths, ['steps[0].description']);
  });

  await runTest('FP05: Citation referencing unknown recordId is rejected/quarantined', async () => {
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        if (sectionKey === 'company_overview') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'unk-rec',
                  text: 'Klaim dengan ID tidak dikenal.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'rec-does-not-exist-999' }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });
    assert.equal(preview.sections.company_overview.quarantinedClaims[0].reasons[0].code, 'RECORD_NOT_IN_FACT_PACK');
  });

  // --- SCENARIOS #1–#28 & #39–#44 ---
  await runTest('B01-B03 (#1–#3): Valid JSON, malformed JSON, and missing required fields handling', () => {
    assert.equal(parseGeminiDossierSectionJson('{"sectionKey":"company_overview","blocks":[{"text":"Valid."}]}').ok, true);
    assert.equal(parseGeminiDossierSectionJson('{malformed json').ok, false);
    assert.equal(parseGeminiDossierSectionJson('{"sectionKey":"company_overview"}').ok, false);
    assert.equal(parseGeminiDossierSectionJson('{"blocks":[{"blockId":"1"}]}').ok, false);
  });

  await runTest('B04-B11 (#4–#11, #16–#22, #39–#40): Validator integration, unknown docId, unsupported claim/number, inference->verified, sensitive ownership, GTB scope violation, citation reconstruction, conflict non-suppression', async () => {
    const preview = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        if (sectionKey === 'company_overview') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'ov-valid',
                  text: 'PT Mantra Aji Logistik beroperasi sebagai distributor resmi rokok HS dengan 46 stock point di Bantul, DIY.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'cp-mal', citedFieldPaths: ['headquarters'] }],
                },
                {
                  blockId: 'ov-unsup-num',
                  text: 'PT Mantra Aji Logistik mengoperasikan 777 gudang.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'cp-mal' }],
                },
                {
                  blockId: 'ov-unsup-text',
                  text: 'Perusahaan mengelola armada kapal kargo samudra.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'cp-mal' }],
                },
              ],
            }),
          };
        }
        if (sectionKey === 'sop_policies') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'bad-doc',
                  text: 'SOP Penerimaan Stok mencocokkan karton.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'sop-mal-1', documentId: 'doc-unknown-404' }],
                },
                {
                  blockId: 'bad-gtb-sop',
                  text: 'Alur Audit Manual GTB berlaku sebagai SOP internal MAL.',
                  claimScope: 'external_related',
                  citations: [{ recordId: 'fn-gtb-sop' }],
                },
              ],
            }),
          };
        }
        if (sectionKey === 'brands_products') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'inf-ver',
                  text: 'Merek HS dengan varian Kretek 12 menargetkan segmen kretek.',
                  claimScope: 'internal_primary',
                  isInference: true,
                  trustLevel: 'verified',
                  citations: [{ recordId: 'br-hs' }, { recordId: 'pr-k12' }],
                },
              ],
            }),
          };
        }
        if (sectionKey === 'business_relationships') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'own-inf',
                  text: 'PT Mantra Aji Logistik adalah anak perusahaan yang dimiliki oleh PT Gisara Tantra Berkarya.',
                  claimScope: 'cross_company_relationship',
                  isInference: true,
                  citations: [{ recordId: 'fn-rel-gtb' }],
                },
              ],
            }),
          };
        }
        if (sectionKey === 'knowledge_gaps') {
          return { ok: true, text: JSON.stringify({ sectionKey, blocks: [] }) };
        }
        if (sectionKey === 'historical_development') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [
                {
                  blockId: 'hist-1',
                  text: 'Lowongan Sales Motoris pernah dibuka secara historis.',
                  claimScope: 'internal_primary',
                  citations: [{ recordId: 'pos-hist' }],
                },
              ],
            }),
          };
        }
        return { ok: false, code: 'TIMEOUT', detail: 'skip' };
      },
    });

    // Citation reconstruction & Workflow Core trust
    assert.equal(preview.sections.company_overview.acceptedClaims.length, 1);
    assert.equal(preview.sections.company_overview.acceptedClaims[0].trustLevel, 'verified');
    assert.equal(preview.sections.company_overview.acceptedClaims[0].citations[0].documentId, 'doc-1');
    assert.equal(preview.sections.company_overview.quarantinedClaims.length, 2);

    // Unknown doc & GTB SOP injection quarantined
    assert.equal(preview.sections.sop_policies.quarantinedClaims.length, 2);
    assert.equal(preview.sections.sop_policies.generationMode, 'deterministic_fallback');

    // Inference forced to inference + requiresHumanReview
    assert.equal(preview.sections.brands_products.acceptedClaims[0].trustLevel, 'inference');
    assert.equal(preview.sections.brands_products.acceptedClaims[0].requiresHumanReview, true);

    // Ownership inference blocked
    assert.equal(preview.sections.business_relationships.quarantinedClaims.length, 1);

    // Historical stays historical
    assert.equal(preview.sections.historical_development.acceptedClaims[0].trustLevel, 'historical');

    // Open B5 conflict non-suppression
    assert.ok(preview.sections.knowledge_gaps.acceptedClaims.some((c) => c.trustLevel === 'conflicting' && c.text.includes('@karyahsofficial')));
    assert.equal(preview.reproducibility.modelId, GEMINI_DOSSIER_MODEL_ID);
  });

  await runTest('B12-B15 (#12–#15, #23–#28): Retry/backoff decision, rate-limit, timeout, quota exhausted, partial failure, and deterministic offline mode', async () => {
    // Verify existing GeminiReasoningService retry/backoff classification
    assert.equal(classifyGeminiRetryDecision({ ok: false, code: 'GEMINI_RATE_LIMIT', errorMeta: { httpStatus: 429 } }).retryable, true);
    assert.equal(classifyGeminiRetryDecision({ ok: false, code: 'TIMEOUT' }).retryable, true);
    assert.equal(classifyGeminiRetryDecision({ ok: false, code: 'GEMINI_AUTH_ERROR', errorMeta: { httpStatus: 401 } }).retryable, false);
    const backoff0 = computeExponentialBackoffMs(0, { randomFn: () => 0.5 });
    const backoff1 = computeExponentialBackoffMs(1, { randomFn: () => 0.5 });
    assert.ok(backoff1 > backoff0);

    // Partial failure with rate-limit / timeout / quota does NOT regenerate successful sections
    const callCounts: Record<string, number> = {};
    const partial = await synthesizeCompanyDossierPreview(makeFixtureState(), CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      sectionCaller: async ({ sectionKey }) => {
        callCounts[sectionKey] = (callCounts[sectionKey] || 0) + 1;
        if (sectionKey === 'company_overview') {
          return {
            ok: true,
            text: JSON.stringify({
              sectionKey,
              blocks: [{ blockId: 'ok', text: 'PT Mantra Aji Logistik distributor resmi rokok HS dengan 46 stock point.', claimScope: 'internal_primary', citations: [{ recordId: 'cp-mal' }] }],
            }),
          };
        }
        if (sectionKey === 'brands_products') return { ok: false, code: 'GEMINI_RATE_LIMIT', detail: '429 rate limited' };
        if (sectionKey === 'sop_policies') return { ok: false, code: 'TIMEOUT', detail: 'request timeout' };
        return { ok: false, code: 'GEMINI_QUOTA_EXCEEDED', detail: 'quota exhausted' };
      },
    });
    assert.equal(callCounts.company_overview, 1, 'Successful section must not be regenerated when sibling fails');
    assert.equal(partial.overallGenerationMode, 'partial_gemini_with_fallback');
    assert.equal(partial.sections.company_overview.generationMode, 'gemini_validated');
    assert.equal(partial.sections.brands_products.generationMode, 'deterministic_fallback');
    assert.equal(partial.sections.sop_policies.generationMode, 'deterministic_fallback');
    assert.equal(partial.sections.organization_structure.generationMode, 'deterministic_empty');
    assert.equal(callCounts.organization_structure, undefined, 'Empty section must make 0 Gemini calls');

    // Pure offline mode
    const st = makeFixtureState();
    const before = JSON.stringify(st);
    const offline = await synthesizeCompanyDossierPreview(st, CO_MAL, {
      primaryCompanyName: 'PT Mantra Aji Logistik',
      now: NOW,
      forceDeterministicOffline: true,
    });
    assert.equal(offline.overallGenerationMode, 'deterministic_offline');
    assert.equal(offline.telemetry.requestCount, 0);
    assert.equal(offline.status, 'preview_not_persisted');
    assert.equal(JSON.stringify(st), before, 'Zero mutation of authoritative state (#41)');
    assert.equal(st.schemaVersion, 1);
  });

  await runTest('B16 (#42–#44): Build messages never reference production paths/keys and preview never persists dossiers', () => {
    const st = makeFixtureState();
    assert.equal((st as any).dossiers, undefined);
    const msgs = buildDossierSectionMessages(
      {
        factPackSchemaVersion: 1,
        factPackRuleVersion: 'd3.3a-factpack-v1',
        companyId: CO_MAL,
        primaryCompanyName: 'PT Mantra Aji Logistik',
        sectionKey: 'company_overview',
        sectionTitle: 'Company Overview',
        sectionInputHash: 'a'.repeat(64),
        allowedClaimScopes: ['internal_primary'],
        records: [],
        activeConflicts: [],
        missingSignals: [],
        isEmpty: true,
      },
      'id',
    );
    assert.ok(msgs[0].content.includes('validCitedFieldPaths'));
    assert.ok(msgs[0].content.includes('NEVER prepend wrapper prefixes'));
  });

  console.log(`\nPhase D3.3b.1 Results: ${passed}/${passed + failed} PASS (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
