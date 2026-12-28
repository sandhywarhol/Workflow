/**
 * Phase D1.1 — Multi-Entity Extraction Architecture & Safeguards Deterministic Test Suite
 *
 * Covers ME-01 through ME-09 plus all 4 mandatory safeguards:
 *  A. Stable Entity Identity (subjectCompanyKey, no fuzzy merge, legal prefix guard)
 *  B. Structured External Context on documentFindings[] (zero new collections)
 *  C. Consistent Legacy Defaults (undefined -> primary/internal across all 7 paths + export/import)
 *  D. Conflict Classification (internal_company vs external_context vs cross_company_relationship)
 */
import assert from 'node:assert/strict';
import {
  applyExtractedKnowledgeToState,
  assembleKnowledgeContext,
  buildCompanyKnowledgeChunks,
  buildCompanyPortfolioContext,
  buildDocumentUnderstandingPrompt,
  detectCompanyKnowledgeConflicts,
  doesSubjectMatchPrimaryCompany,
  emptyCompanyKnowledgeState,
  formatCompanyKnowledgePromptBlock,
  isInternalPrimaryRecord,
  normalizeCompanyKnowledgeState,
  normalizeSubjectCompanyKey,
  partitionExternalEntitiesFromPayload,
  queryOrganizationalGraph,
  resolveDataScope,
  resolveEntityRole,
  retrieveCompanyKnowledge,
  type CompanyDocument,
  type CompanyKnowledgeSource,
  type CompanyKnowledgeState,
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

const COMPANY_MAL = 'co-test-d1-mal';
const COMPANY_OTHER = 'co-test-d1-other';
const PRIMARY_NAME = 'PT Mantra Aji Logistik (MAL)';
const NOW = '2026-06-15T10:00:00.000Z';

function makeDoc(companyId: string, id = 'doc-d1-1', fileName = 'multi_entity_brief.md'): CompanyDocument {
  return {
    id,
    companyId,
    entityType: 'company_document',
    title: fileName,
    fileName,
    format: 'md',
    ingestionStatus: 'processing',
    sourceType: 'company_document',
    status: 'needs_review',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    effectiveDate: '2026-01-01',
    documentDate: '2026-01-01',
    rawText: 'Multi-entity synthetic brief covering PT Mantra Aji Logistik (MAL) and PT Gisara Tantra Berkarya (GTB).',
  };
}

function makeSource(companyId: string, docId = 'doc-d1-1'): CompanyKnowledgeSource {
  return {
    id: `src-${docId}`,
    companyId,
    entityType: 'knowledge_source',
    name: 'multi_entity_brief.md',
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

function buildMixedMultiEntityPayload(): GeminiExtractedCompanyPayload {
  return {
    documentSummary: 'Multi-entity document describing MAL as distributor and GTB as manufacturer.',
    // Deliberately test defense-in-depth: Gemini puts GTB as companyProfile!
    companyProfile: {
      name: 'PT Gisara Tantra Berkarya',
      industry: 'Tobacco Manufacturing',
      businessModel: 'Manufacturer of HS cigarettes',
      description: 'Produsen/manufaktur rokok HS.',
      interCompanyRelation: 'manufacturer_partner',
      sourceLocation: 'Section 1: Overview',
      sourceExcerpt: 'PT Gisara Tantra Berkarya (GTB) adalah produsen rokok HS.',
    },
    departments: [
      {
        name: 'Creative Marketing & Distribution',
        description: 'Departemen kreatif internal MAL.',
        subjectCompanyName: 'PT Mantra Aji Logistik',
        sourceLocation: 'Section 2: MAL Org',
        sourceExcerpt: 'Departemen Creative Marketing & Distribution di PT Mantra Aji Logistik.',
      },
      {
        name: 'Factory Production & QA',
        description: 'Departemen produksi pabrik GTB.',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        interCompanyRelation: 'manufacturer_partner',
        sourceLocation: 'Section 3: GTB Org',
        sourceExcerpt: 'Factory Production & QA berada di bawah PT Gisara Tantra Berkarya.',
      },
    ],
    positions: [
      {
        title: 'Head of Distribution Marketing',
        departmentName: 'Creative Marketing & Distribution',
        level: 'head',
        sourceLocation: 'Section 2: MAL Org',
        sourceExcerpt: 'Head of Distribution Marketing memimpin pemasaran MAL.',
      },
      {
        title: 'Plant Director',
        departmentName: 'Factory Production & QA',
        level: 'director',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        interCompanyRelation: 'manufacturer_partner',
        sourceLocation: 'Section 3: GTB Org',
        sourceExcerpt: 'Plant Director memimpin operasional pabrik GTB.',
      },
    ],
    members: [
      {
        name: 'Raka Pratama',
        role: 'Head of Distribution Marketing',
        departmentName: 'Creative Marketing & Distribution',
        sourceLocation: 'Section 2: MAL Org',
        sourceExcerpt: 'Raka Pratama menjabat Head of Distribution Marketing MAL.',
      },
      {
        name: 'Budi Santoso (GTB Creator)',
        role: 'Internal Creator GTB',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        interCompanyRelation: 'manufacturer_partner',
        sourceLocation: 'Section 3: GTB Creators',
        sourceExcerpt: 'Budi Santoso adalah kreator internal PT Gisara Tantra Berkarya.',
      },
    ],
    sops: [
      {
        title: 'SOP Distribusi Promo Regional',
        sopCode: 'SOP-MAL-01',
        purpose: 'Mengatur alur distribusi materi promosi MAL.',
        steps: [{ stepNumber: 1, description: 'Verifikasi stok area office MAL.' }],
        sourceLocation: 'Section 4: MAL SOP',
        sourceExcerpt: 'SOP-MAL-01 berlaku untuk seluruh area office MAL.',
      },
      {
        title: 'SOP Produksi Cukai Pabrik',
        sopCode: 'SOP-GTB-99',
        purpose: 'Prosedur produksi internal pabrik GTB.',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        interCompanyRelation: 'manufacturer_partner',
        steps: [{ stepNumber: 1, description: 'Inspeksi pita cukai pabrik.' }],
        sourceLocation: 'Section 5: GTB SOP',
        sourceExcerpt: 'SOP-GTB-99 berlaku khusus di pabrik PT Gisara Tantra Berkarya.',
      },
    ],
    policies: [
      {
        title: 'Kebijakan Kepatuhan Distribusi MAL',
        policyCode: 'POL-MAL-01',
        category: 'compliance',
        policyStatements: ['Seluruh materi distribusi MAL wajib mencantumkan peringatan kesehatan.'],
        sourceLocation: 'Section 4: MAL Policy',
        sourceExcerpt: 'POL-MAL-01 wajib dipatuhi tim distribusi MAL.',
      },
      {
        title: 'Kebijakan Keselamatan Pabrik GTB',
        policyCode: 'POL-GTB-01',
        category: 'operations',
        policyStatements: ['Wajib APD di lantai produksi GTB.'],
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        sourceLocation: 'Section 5: GTB Policy',
        sourceExcerpt: 'POL-GTB-01 berlaku di area produksi GTB.',
      },
    ],
    approvalWorkflows: [
      {
        title: 'Alur Persetujuan Kampanye MAL',
        scope: 'Kampanye distribusi MAL',
        steps: [{ stepNumber: 1, action: 'Review Head of Distribution Marketing', approverPositionTitle: 'Head of Distribution Marketing', isFinalApproval: true }],
        sourceLocation: 'Section 4: MAL Workflow',
        sourceExcerpt: 'Alur persetujuan kampanye MAL disetujui Head of Distribution Marketing.',
      },
      {
        title: 'Alur Persetujuan Batch Pabrik GTB',
        scope: 'Batch produksi GTB',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        steps: [{ stepNumber: 1, action: 'Approve Plant Director', approverPositionTitle: 'Plant Director', isFinalApproval: true }],
        sourceLocation: 'Section 5: GTB Workflow',
        sourceExcerpt: 'Alur persetujuan batch pabrik GTB oleh Plant Director.',
      },
    ],
    findings: [
      {
        title: 'Hubungan Distribusi MAL dan GTB',
        summary: 'PT Mantra Aji Logistik bertindak sebagai distributor rokok HS yang diproduksi oleh PT Gisara Tantra Berkarya.',
        informationClass: 'operational_info',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        contextCategory: 'inter_company_relationship',
        interCompanyRelation: 'manufacturer_partner',
        sourceLocation: 'Section 1: Overview',
        sourceExcerpt: 'MAL adalah distributor rokok HS yang diproduksi oleh GTB.',
      },
      {
        title: 'Kontradiksi Jadwal Pasokan GTB ke MAL',
        summary: 'Bagian 1 menyebut pasokan mingguan sedangkan Bagian 6 menyebut pasokan dua mingguan antara GTB dan MAL.',
        informationClass: 'conflicting_information',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        contextCategory: 'inter_company_relationship',
        interCompanyRelation: 'manufacturer_partner',
        sourceLocation: 'Section 6: Supply Notes',
        sourceExcerpt: 'Jadwal pasokan GTB ke MAL berbeda antara Bagian 1 dan Bagian 6.',
      },
      {
        title: 'Ekosistem Holding Surya Group',
        summary: 'Surya Group Holding Company disebut sebagai entitas holding dalam ekosistem bisnis terkait.',
        informationClass: 'company_fact',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'Surya Group Holding Company',
        contextCategory: 'external_ecosystem',
        interCompanyRelation: 'holding_ecosystem',
        sourceLocation: 'Section 1: Ecosystem',
        sourceExcerpt: 'Surya Group Holding Company menaungi beberapa lini bisnis.',
      },
    ],
  };
}

async function main() {
  console.log('\n=== Phase D1.1 Multi-Entity Extraction Architecture Tests ===\n');

  await runTest('ME-01: buildDocumentUnderstandingPrompt includes Rule #14 and Primary Company anchor', () => {
    const prompt = buildDocumentUnderstandingPrompt('test.md', 'Sample content', PRIMARY_NAME);
    assert.ok(prompt.system.includes('14. MULTI-ENTITY SEPARATION'), 'System prompt must contain Rule #14');
    assert.ok(prompt.system.includes(PRIMARY_NAME), 'System prompt must anchor primaryCompanyName');
    assert.ok(prompt.user.includes(`Primary Company (Workspace Anchor): ${PRIMARY_NAME}`), 'User prompt must include primary company anchor');
    assert.ok(prompt.system.includes('entityRole'), 'JSON schema in prompt must include entityRole');
    assert.ok(prompt.system.includes('dataScope'), 'JSON schema in prompt must include dataScope');
    assert.ok(prompt.system.includes('contextCategory'), 'JSON schema in prompt must include contextCategory');
  });

  await runTest('ME-02: Deterministic rerouting guard prevents GTB entities from contaminating MAL internal collections', () => {
    const base = emptyCompanyKnowledgeState();
    const doc = makeDoc(COMPANY_MAL);
    const src = makeSource(COMPANY_MAL);
    const payload = buildMixedMultiEntityPayload();

    const part = partitionExternalEntitiesFromPayload(payload, PRIMARY_NAME);
    assert.equal(part.reroutedCount, 7, 'Must reroute 7 GTB items (profile, dept, pos, member, sop, policy, workflow)');
    assert.equal(part.sanitizedPayload.companyProfile, undefined, 'GTB companyProfile must be removed from primary companyProfile');
    assert.equal(part.sanitizedPayload.departments?.length, 1);
    assert.equal(part.sanitizedPayload.positions?.length, 1);
    assert.equal(part.sanitizedPayload.members?.length, 1);
    assert.equal(part.sanitizedPayload.sops?.length, 1);
    assert.equal(part.sanitizedPayload.policies?.length, 1);
    assert.equal(part.sanitizedPayload.approvalWorkflows?.length, 1);

    const applied = applyExtractedKnowledgeToState(base, {
      companyId: COMPANY_MAL,
      document: doc,
      source: src,
      payload,
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    const st = applied.nextState;
    // Internal MAL collections contain ONLY MAL items (0 GTB contamination!)
    assert.equal(st.companyProfiles.length, 0, 'GTB profile must NOT be in companyProfiles');
    assert.equal(st.departments.length, 1);
    assert.equal(st.departments[0].name, 'Creative Marketing & Distribution');
    assert.equal(st.positions.length, 1);
    assert.equal(st.positions[0].title, 'Head of Distribution Marketing');
    assert.equal(st.members.length, 1);
    assert.equal(st.members[0].name, 'Raka Pratama');
    assert.equal(st.sops.length, 1);
    assert.equal(st.sops[0].sopCode, 'SOP-MAL-01');
    assert.equal(st.policies.length, 1);
    assert.equal(st.policies[0].policyCode, 'POL-MAL-01');
    assert.equal(st.approvalWorkflows.length, 1);
    assert.equal(st.approvalWorkflows[0].title, 'Alur Persetujuan Kampanye MAL');

    // Rerouted GTB items + explicit external findings all preserved in documentFindings[] with structured metadata
    const extFindings = st.documentFindings.filter((f) => !isInternalPrimaryRecord(f));
    assert.equal(extFindings.length, 10, '7 rerouted GTB items + 3 explicit external findings = 10 external context findings');
    for (const f of extFindings) {
      assert.equal(f.companyId, COMPANY_MAL, 'companyId must remain the workspace tenant key');
      assert.equal(f.entityRole, 'related');
      assert.equal(f.dataScope, 'external_context');
      assert.ok(f.subjectCompanyKey && f.subjectCompanyKey.startsWith('related:'), 'Stable subjectCompanyKey required');
      assert.ok(f.subjectCompanyName, 'Verbatim subjectCompanyName required');
      assert.ok(f.contextCategory, 'Structured contextCategory required');
      assert.equal(f.status, 'needs_review', 'Extracted external context must NEVER auto-verify');
      assert.ok(f.sourceLocation && f.sourceExcerpt, 'Provenance must be preserved');
    }
    assert.ok(
      applied.warnings.some((w) => w.includes('Phase D1.1 Multi-Entity Guard')),
      'Guard must emit explicit rerouting warning',
    );
  });

  await runTest('ME-03 (Safeguard A): Stable entity identity & NO fuzzy entity merging across distinct legal entities', () => {
    // Legal prefix strictness
    assert.equal(doesSubjectMatchPrimaryCompany('PT Mantra Aji Logistik', PRIMARY_NAME), true);
    assert.equal(doesSubjectMatchPrimaryCompany('MAL', PRIMARY_NAME), true);
    assert.equal(doesSubjectMatchPrimaryCompany('Mantra Aji Logistik', PRIMARY_NAME), true);
    assert.equal(doesSubjectMatchPrimaryCompany('CV Mantra Aji Logistik', PRIMARY_NAME), false, 'Different legal prefix CV vs PT must NOT match');
    assert.equal(doesSubjectMatchPrimaryCompany('PT Gisara Tantra Berkarya', PRIMARY_NAME), false);

    // Deterministic key preserves legal entity distinction
    const keyPt = normalizeSubjectCompanyKey('PT Gisara Tantra Berkarya', 'related');
    const keyCv = normalizeSubjectCompanyKey('CV Gisara Tantra Berkarya', 'related');
    const keyHold = normalizeSubjectCompanyKey('Surya Group Holding Company', 'related');
    assert.equal(keyPt, 'related:pt-gisara-tantra-berkarya');
    assert.equal(keyCv, 'related:cv-gisara-tantra-berkarya');
    assert.notEqual(keyPt, keyCv, 'Distinct legal entities must get distinct subjectCompanyKeys');
    assert.notEqual(keyPt, keyHold);

    // Identical title for two distinct legal entities MUST NOT merge in documentFindings[]
    const base = emptyCompanyKnowledgeState();
    const res = applyExtractedKnowledgeToState(base, {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
      payload: {
        findings: [
          {
            title: 'Profil Perusahaan Terkait',
            summary: 'PT Gisara Tantra Berkarya adalah produsen rokok HS.',
            informationClass: 'company_fact',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'PT Gisara Tantra Berkarya',
            contextCategory: 'related_company_profile',
            sourceLocation: 'Sec 1',
            sourceExcerpt: 'PT Gisara Tantra Berkarya...',
          },
          {
            title: 'Profil Perusahaan Terkait',
            summary: 'CV Gisara Tantra Berkarya adalah entitas berbeda.',
            informationClass: 'company_fact',
            entityRole: 'related',
            dataScope: 'external_context',
            subjectCompanyName: 'CV Gisara Tantra Berkarya',
            contextCategory: 'related_company_profile',
            sourceLocation: 'Sec 2',
            sourceExcerpt: 'CV Gisara Tantra Berkarya...',
          },
        ],
      },
    });
    assert.equal(res.nextState.documentFindings.length, 2, 'Two distinct legal entities must NEVER be fuzzy-merged');
    const names = res.nextState.documentFindings.map((f) => f.subjectCompanyName).sort();
    assert.deepEqual(names, ['CV Gisara Tantra Berkarya', 'PT Gisara Tantra Berkarya']);
  });

  await runTest('ME-04 (Safeguard B): External context chunks are tagged and retrievable via BM25 without cross-company leak', () => {
    const applied = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      payload: buildMixedMultiEntityPayload(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    const chunks = buildCompanyKnowledgeChunks(applied.nextState, COMPANY_MAL);
    const extChunks = chunks.filter((c) => !isInternalPrimaryRecord(c));
    assert.ok(extChunks.length >= 10, 'External context findings must produce tagged chunks');
    for (const ch of extChunks) {
      assert.ok(ch.content.includes('EXTERNAL BUSINESS CONTEXT'), 'External chunk must carry explicit EXTERNAL BUSINESS CONTEXT tag');
      assert.equal(ch.companyId, COMPANY_MAL);
    }

    const malSearch = retrieveCompanyKnowledge({
      companyId: COMPANY_MAL,
      companyKnowledge: applied.nextState,
      query: 'PT Gisara Tantra Berkarya produsen rokok HS',
    });
    assert.ok(malSearch.hits.length > 0, 'External context must be retrievable in MAL workspace');
    assert.ok(
      malSearch.hits.some((h) => h.relevantContent.includes('EXTERNAL BUSINESS CONTEXT')),
      'Retrieved GTB hit must be explicitly tagged EXTERNAL BUSINESS CONTEXT',
    );

    // Strict tenant isolation: another company sees 0 hits
    const otherSearch = retrieveCompanyKnowledge({
      companyId: COMPANY_OTHER,
      companyKnowledge: applied.nextState,
      query: 'PT Gisara Tantra Berkarya produsen rokok HS',
    });
    assert.equal(otherSearch.hits.length, 0, 'Strict companyId isolation must hold');
  });

  await runTest('ME-05: Portfolio Context Sections A, E, F, G exclude external-context records', () => {
    const applied = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      payload: buildMixedMultiEntityPayload(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    const portfolio = buildCompanyPortfolioContext(applied.nextState, COMPANY_MAL, { asOfDate: '2026-06-15' });
    assert.ok(portfolio, 'Portfolio context must be built for MAL');
    assert.equal(portfolio.overview.companyName, undefined, 'GTB must NOT appear as MAL companyName in Section A');
    assert.ok(!portfolio.formattedText.includes('Factory Production & QA'), 'GTB dept must NOT appear in Section F');
    assert.ok(!portfolio.formattedText.includes('Plant Director'), 'GTB position must NOT appear in Section F');
    assert.ok(!portfolio.formattedText.includes('Budi Santoso'), 'GTB member must NOT appear in Section F');
    assert.ok(!portfolio.formattedText.includes('SOP-GTB-99'), 'GTB SOP must NOT appear in Section G');
    assert.ok(!portfolio.formattedText.includes('POL-GTB-01'), 'GTB policy must NOT appear in Section G');
    assert.ok(portfolio.formattedText.includes('Creative Marketing & Distribution'), 'MAL dept MUST appear in Section F');
    assert.ok(portfolio.formattedText.includes('SOP-MAL-01'), 'MAL SOP MUST appear in Section G');
  });

  await runTest('ME-06: B4 Organizational Query keeps internal MAL org pure while surfacing labeled External Context when asked', () => {
    const applied = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      payload: buildMixedMultiEntityPayload(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    // Query MAL internal SOP/org -> must NOT return GTB as internal org
    const malOrg = queryOrganizationalGraph(
      applied.nextState,
      COMPANY_MAL,
      'Apa struktur departemen dan SOP internal perusahaan?',
      { asOfDate: '2026-06-15' },
    );
    assert.ok(
      malOrg.evidence.every((e) => !e.displayLabel.includes('SOP-GTB-99') && !e.displayLabel.includes('Plant Director')),
      'Internal org query must NOT return GTB org/SOP as internal MAL records',
    );

    // Query specifically about GTB / produsen -> returns explicitly labeled [EXTERNAL BUSINESS CONTEXT] evidence
    const gtbQuery = queryOrganizationalGraph(
      applied.nextState,
      COMPANY_MAL,
      'Bagaimana hubungan PT Gisara Tantra Berkarya sebagai produsen rokok HS?',
      { asOfDate: '2026-06-15' },
    );
    assert.ok(gtbQuery.evidence.length > 0, 'External context query must return evidence');
    assert.ok(
      gtbQuery.evidence.some((e) => e.summary.includes('EXTERNAL BUSINESS CONTEXT — NOT INTERNAL PRIMARY COMPANY ORG')),
      'External context evidence must be explicitly labeled as NOT internal primary company org',
    );
  });

  await runTest('ME-07 (Safeguard D): Conflict Detection classifies internal_company vs external_context vs cross_company_relationship without cross-contamination', () => {
    const applied = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      payload: buildMixedMultiEntityPayload(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });
    const st: CompanyKnowledgeState = JSON.parse(JSON.stringify(applied.nextState));

    // Add a pure external-only conflict (not cross-company relationship)
    st.documentFindings.push({
      id: 'fn-ext-only-conflict',
      companyId: COMPANY_MAL,
      entityType: 'document_finding',
      entityRole: 'related',
      dataScope: 'external_context',
      subjectCompanyName: 'Surya Group Holding Company',
      subjectCompanyKey: 'related:surya-group-holding-company',
      contextCategory: 'external_conflict',
      title: 'Konflik Tahun Berdiri Surya Group',
      summary: 'Dokumen A menyebut 2010 sedangkan Dokumen B menyebut 2012 untuk Surya Group.',
      informationClass: 'conflicting_information',
      sourceType: 'company_document',
      status: 'needs_review',
      documentId: 'doc-d1-1',
      documentName: 'multi_entity_brief.md',
      sourceLocation: 'Section 7',
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    });

    // Inject a related-company conflicting SOP directly into sops[] to prove B5 ignores non-internal records during internal checks
    st.sops.push(
      {
        id: 'sop-ext-1',
        companyId: COMPANY_MAL,
        entityType: 'sop',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        title: 'Duplicate External SOP',
        sopCode: 'SOP-EXT-DUP',
        steps: [{ stepNumber: 1, description: 'Step 1' }],
        sourceType: 'company_document',
        status: 'verified',
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      {
        id: 'sop-ext-2',
        companyId: COMPANY_MAL,
        entityType: 'sop',
        entityRole: 'related',
        dataScope: 'external_context',
        subjectCompanyName: 'PT Gisara Tantra Berkarya',
        title: 'Duplicate External SOP',
        sopCode: 'SOP-EXT-DUP',
        steps: [{ stepNumber: 1, description: 'Step 1b' }],
        sourceType: 'company_document',
        status: 'verified',
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
    );

    // Also add 1 genuine internal MAL overlapping SOP conflict
    st.sops.push({
      id: 'sop-mal-dup',
      companyId: COMPANY_MAL,
      entityType: 'sop',
      title: 'SOP Distribusi Promo Regional',
      sopCode: 'SOP-MAL-01',
      steps: [{ stepNumber: 1, description: 'Verifikasi versi 2.' }],
      sourceType: 'company_document',
      status: 'verified',
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });

    const beforeSnapshot = JSON.stringify(st);
    const report = detectCompanyKnowledgeConflicts(st, COMPANY_MAL, { asOfDate: '2026-06-15' });
    assert.equal(JSON.stringify(st), beforeSnapshot, 'Conflict detection must NEVER mutate source state');

    const internalConflicts = report.conflicts.filter((c) => c.conflictScope === 'internal_company');
    const externalConflicts = report.conflicts.filter((c) => c.conflictScope === 'external_context');
    const crossCompanyConflicts = report.conflicts.filter((c) => c.conflictScope === 'cross_company_relationship');

    assert.equal(internalConflicts.length, 1, 'Only the genuine internal MAL overlapping SOP must be internal_company');
    assert.ok(internalConflicts[0].title.includes('SOP-MAL-01'));
    assert.ok(
      !internalConflicts.some((c) => c.title.includes('SOP-EXT-DUP')),
      'External-scoped SOP records must NEVER trigger internal_company conflicts',
    );
    assert.equal(externalConflicts.length, 1, 'External-only conflict must be classified as external_context');
    assert.ok(externalConflicts[0].title.includes('Konflik Tahun Berdiri Surya Group'));
    assert.equal(crossCompanyConflicts.length, 1, 'Inter-company conflict must be classified as cross_company_relationship');
    assert.ok(crossCompanyConflicts[0].title.includes('Kontradiksi Jadwal Pasokan GTB ke MAL'));
  });

  await runTest('ME-08: Workflow Agent prompt assembly includes Phase D1.1 Multi-Entity Separation governance rule', async () => {
    const applied = applyExtractedKnowledgeToState(emptyCompanyKnowledgeState(), {
      companyId: COMPANY_MAL,
      document: makeDoc(COMPANY_MAL),
      source: makeSource(COMPANY_MAL),
      payload: buildMixedMultiEntityPayload(),
      primaryCompanyName: PRIMARY_NAME,
      now: NOW,
    });

    const assembled = await assembleKnowledgeContext({
      companyId: COMPANY_MAL,
      taskIntent: 'general_consultation',
      query: 'Jelaskan PT Gisara Tantra Berkarya dan struktur MAL',
      professionalDocs: [],
      professionalChunks: [],
      companyKnowledge: applied.nextState,
      asOfDate: '2026-06-15',
    });

    const block = formatCompanyKnowledgePromptBlock(assembled.context);
    assert.ok(block.includes('MULTI-ENTITY SEPARATION (Phase D1.1)'), 'Prompt block must include Phase D1.1 governance rule');
    assert.ok(block.includes('EXTERNAL BUSINESS CONTEXT'), 'Prompt block must preserve EXTERNAL BUSINESS CONTEXT tags');
  });

  await runTest('ME-09 (Safeguard C): Consistent legacy defaults (undefined -> primary/internal) across all 7 paths & export/import', async () => {
    // Pure helpers
    assert.equal(resolveEntityRole(undefined), 'primary');
    assert.equal(resolveEntityRole({}), 'primary');
    assert.equal(resolveDataScope(undefined), 'internal');
    assert.equal(resolveDataScope({}), 'internal');
    assert.equal(isInternalPrimaryRecord({}), true);
    assert.equal(isInternalPrimaryRecord({ entityRole: 'related' }), false);
    assert.equal(isInternalPrimaryRecord({ dataScope: 'external_context' }), false);

    // Construct a pure legacy state (ZERO entityRole/dataScope/subjectCompanyKey fields anywhere!)
    const legacyState: CompanyKnowledgeState = {
      ...emptyCompanyKnowledgeState(),
      companyProfiles: [
        {
          id: 'cp-legacy',
          companyId: COMPANY_MAL,
          entityType: 'company',
          name: 'PT Mantra Aji Logistik',
          industry: 'Distribution',
          sourceType: 'manual',
          status: 'verified',
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
        },
      ],
      departments: [
        {
          id: 'dept-legacy',
          companyId: COMPANY_MAL,
          entityType: 'department',
          name: 'Logistik & Distribusi',
          sourceType: 'manual',
          status: 'verified',
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
        },
      ],
      sops: [
        {
          id: 'sop-legacy-1',
          companyId: COMPANY_MAL,
          entityType: 'sop',
          title: 'SOP Pengiriman Harian',
          sopCode: 'SOP-LEG-01',
          steps: [{ stepNumber: 1, description: 'Cek surat jalan.' }],
          sourceType: 'manual',
          status: 'verified',
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
        },
      ],
    };

    // 1. Export/Import round-trip via normalizeCompanyKnowledgeState
    const roundTripped = normalizeCompanyKnowledgeState(JSON.parse(JSON.stringify(legacyState)));
    assert.equal(roundTripped.schemaVersion, 1, 'schemaVersion must remain 1');
    assert.equal(roundTripped.companyProfiles[0].companyId, COMPANY_MAL);
    assert.equal(isInternalPrimaryRecord(roundTripped.companyProfiles[0]), true);

    // 2. Storage chunking
    const chunks = buildCompanyKnowledgeChunks(roundTripped, COMPANY_MAL);
    assert.ok(chunks.length >= 3);
    assert.ok(chunks.every((c) => !c.content.includes('EXTERNAL BUSINESS CONTEXT')), 'Legacy records must NOT be tagged external');

    // 3. BM25 retrieval
    const bm25 = retrieveCompanyKnowledge({
      companyId: COMPANY_MAL,
      companyKnowledge: roundTripped,
      query: 'SOP Pengiriman Harian surat jalan',
    });
    assert.ok(bm25.hits.length > 0);

    // 4. Portfolio Context
    const portfolio = buildCompanyPortfolioContext(roundTripped, COMPANY_MAL, { asOfDate: '2026-06-15' });
    assert.equal(portfolio?.overview.companyName, 'PT Mantra Aji Logistik');
    assert.ok(portfolio?.formattedText.includes('Logistik & Distribusi'));
    assert.ok(portfolio?.formattedText.includes('SOP-LEG-01'));

    // 5. Organizational Query
    const orgQ = queryOrganizationalGraph(roundTripped, COMPANY_MAL, 'SOP Pengiriman Harian', { asOfDate: '2026-06-15' });
    assert.ok(orgQ.evidence.some((e) => e.entityId === 'sop-legacy-1'));

    // 6. Conflict Detection
    const conf = detectCompanyKnowledgeConflicts(roundTripped, COMPANY_MAL, { asOfDate: '2026-06-15' });
    assert.equal(conf.conflicts.length, 0);

    // 7. Workflow Agent Context Assembly
    const assembled = await assembleKnowledgeContext({
      companyId: COMPANY_MAL,
      taskIntent: 'general_consultation',
      query: 'SOP Pengiriman Harian',
      professionalDocs: [],
      professionalChunks: [],
      companyKnowledge: roundTripped,
      asOfDate: '2026-06-15',
    });
    assert.ok(assembled.context.portfolioContext?.formattedText.includes('PT Mantra Aji Logistik'));
  });

  console.log(`\nSummary: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
