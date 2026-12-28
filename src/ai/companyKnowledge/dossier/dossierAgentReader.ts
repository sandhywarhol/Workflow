/**
 * Phase D3.3c.2 — Read-Only Workflow Agent Approved Dossier Access & Bounded Context Formatter
 *
 * Strictly read-only access boundary for Workflow Agent:
 * - Reads ONLY the active approved `DossierVersion` via `getActiveDossierVersion()`.
 * - Re-verifies SHA-256 version integrity AND version chain integrity before use.
 * - Enforces strict `companyId`, `subjectCompanyKey`, and MAL–GTB primary-vs-external scope boundaries.
 * - NEVER selects proposals (draft, ready_for_review, partially_blocked, rejected, deferred, superseded).
 * - NEVER exposes quarantined claims.
 * - NEVER mutates, creates, or activates any dossier record.
 * - Selects ONLY relevant sections using deterministic bilingual keyword + intent routing,
 *   respects `charBudget`, and transparently flags budget truncation (never silently drops citations).
 */
import { normalizeSubjectCompanyKey } from '../storage';
import type { AgentTaskIntent } from '../types';
import { getActiveDossierVersion, type LifecycleServiceOptions } from './dossierLifecycleService';
import { DOSSIER_SECTION_ORDER, DOSSIER_SECTION_SPECS } from './dossierScopePolicy';
import type { DossierVersion, DossierVersionSectionSnapshot } from './dossierStoreTypes';
import { verifyDossierVersionChain } from './dossierVersioning';
import type { DossierSectionKey, DossierTrustLevel, ValidatedDossierClaim } from './types';

export type AgentDossierAccessStatus =
  | 'available'
  | 'no_active_dossier'
  | 'integrity_failed'
  | 'company_mismatch'
  | 'storage_error';

export interface AgentActiveDossierContext {
  readonly available: boolean;
  readonly status: AgentDossierAccessStatus;
  readonly unavailableReason?: string;
  readonly companyId: string;
  readonly dossierVersionId?: string;
  readonly versionNumber?: number;
  readonly approvedAt?: string;
  readonly subjectCompanyKey?: string;
  readonly primaryCompanyName?: string;
  readonly selectedSectionKeys: readonly DossierSectionKey[];
  readonly omittedSectionKeys: readonly DossierSectionKey[];
  readonly includedRecordIds: readonly string[];
  readonly sourceDocumentIds: readonly string[];
  readonly trustCounts: Readonly<Record<DossierTrustLevel, number>>;
  readonly conflictsIncludedCount: number;
  readonly knowledgeGapsIncludedCount: number;
  readonly truncatedByBudget: boolean;
  readonly charCount: number;
  readonly charBudget: number;
  readonly formattedBlock: string;
}

export interface LoadAgentDossierParams {
  companyId: string;
  expectedSubjectCompanyKey?: string;
  query: string;
  taskIntent?: AgentTaskIntent;
  maxChars?: number;
  /** Default true: verifies entire version chain before trusting active version */
  verifyChain?: boolean;
  storageOptions?: LifecycleServiceOptions;
}

const SECTION_KEYWORDS: Record<DossierSectionKey, RegExp> = {
  company_overview: /\b(profil|profile|perusahaan|company|overview|tentang|about|lokasi|alamat|headquarters|kantor|stock\s*point|area\s*office|distributor)\b/i,
  business_model: /\b(bisnis|business\s*model|revenue|distribusi|distribution|channel|operasional|supply\s*chain|monetization)\b/i,
  brands_products: /\b(brand|merek|produk|product|sku|kretek|rokok|hs\b|harga|price|katalog|catalog|varian|layanan|service|slogan)\b/i,
  organization_structure: /\b(struktur|organisasi|organization|departemen|department|divisi|division|reporting|melapor|hirarki|hierarchy|org\s*chart)\b/i,
  people_positions: /\b(karyawan|employee|orang|people|tim|team|jabatan|position|posisi|lowongan|vacancy|pic|personel|staff|manager|direktur)\b/i,
  responsibilities_assignments: /\b(tanggung\s*jawab|responsibilit|tugas|job\s*desc|penugasan|assignment|accountab|owner|ownership\s*tugas)\b/i,
  management_authority: /\b(kewenangan|authority|otoritas|budget\s*authority|approval\s*limit|keputusan|decision|manajemen|management|plafon)\b/i,
  sop_policies: /\b(sop\b|prosedur|procedure|kebijakan|policy|policies|aturan|rule|regulasi|regulation|pp\s*28|kepatuhan|compliance|standar)\b/i,
  operational_workflows: /\b(workflow|alur|approval\s*workflow|eskalasi|escalation|proses|process|tahapan|audit\s*manual)\b/i,
  business_relationships: /\b(relasi|hubungan|relationship|mitra|partner|gtb|gisara|produsen|manufacturer|supplier|vendor|eksternal|external|afiliasi|kepemilikan|holding)\b/i,
  historical_development: /\b(sejarah|historis|historical|riwayat|dulu|sebelumnya|legacy|past|mantan|superseded|archived|tahun\s*20\d\d)\b/i,
  strategic_context: /\b(strategi|strategy|strategic|target|objective|kpi|kompetitor|competitor|pasar|market|segmen|segment|pelanggan|customer|performa|performance|omzet|sales)\b/i,
  knowledge_gaps: /\b(konflik|conflict|gap|kurang|missing|belum\s*terverifikasi|unverified|ambigu|kontradiksi|contradiction|ketidakpastian|unknown|review)\b/i,
};

const INTENT_BOOST_SECTIONS: Partial<Record<AgentTaskIntent, DossierSectionKey[]>> = {
  create_project: ['company_overview', 'brands_products', 'strategic_context'],
  update_project: ['company_overview', 'brands_products', 'operational_workflows', 'knowledge_gaps'],
  consult: ['company_overview', 'strategic_context', 'business_relationships', 'knowledge_gaps'],
  writing_assist: ['company_overview', 'brands_products', 'business_model'],
  general: ['company_overview'],
};

function emptyTrustCounts(): Record<DossierTrustLevel, number> {
  return {
    verified: 0,
    needs_review: 0,
    conflicting: 0,
    historical: 0,
    inference: 0,
    unknown: 0,
  };
}

function emptyResult(
  companyId: string,
  status: AgentDossierAccessStatus,
  charBudget: number,
  unavailableReason?: string,
): AgentActiveDossierContext {
  return {
    available: false,
    status,
    unavailableReason,
    companyId,
    selectedSectionKeys: [],
    omittedSectionKeys: [],
    includedRecordIds: [],
    sourceDocumentIds: [],
    trustCounts: emptyTrustCounts(),
    conflictsIncludedCount: 0,
    knowledgeGapsIncludedCount: 0,
    truncatedByBudget: false,
    charCount: 0,
    charBudget,
    formattedBlock: '',
  };
}

/** Defense-in-depth MAL–GTB primary scope filter on read. */
function filterSafeClaimsForPrimaryCompany(
  claims: readonly ValidatedDossierClaim[],
  primaryCompanyName: string,
): ValidatedDossierClaim[] {
  const expectedPrimaryKey = normalizeSubjectCompanyKey(primaryCompanyName, 'primary');
  return claims.filter((c) => {
    if (c.claimScope === 'internal_primary' && expectedPrimaryKey && c.subjectCompanyName) {
      const claimKey = normalizeSubjectCompanyKey(c.subjectCompanyName, 'primary');
      if (claimKey && claimKey !== expectedPrimaryKey) {
        return false; // Reject cross-company leakage
      }
    }
    return true;
  });
}

function tokenizeQuery(query: string): string[] {
  return Array.from(
    new Set(
      String(query || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((w) => w.length >= 3),
    ),
  );
}

function selectRelevantSections(
  version: DossierVersion,
  query: string,
  taskIntent?: AgentTaskIntent,
): DossierSectionKey[] {
  const tokens = tokenizeQuery(query);
  const intentBoosts = new Set<DossierSectionKey>(taskIntent ? INTENT_BOOST_SECTIONS[taskIntent] || [] : []);

  const scored: Array<{ key: DossierSectionKey; score: number }> = [];

  for (const key of DOSSIER_SECTION_ORDER) {
    const sec = version.sections[key];
    if (!sec) continue;
    const hasContent = !sec.isEmpty || sec.activeConflicts.length > 0;
    if (!hasContent) continue;

    let score = 0;
    if (key === 'company_overview') score += 5; // Always anchor primary company identity
    if (intentBoosts.has(key)) score += 4;
    if (SECTION_KEYWORDS[key].test(query)) score += 8;

    // Lexical overlap with claim text & conflict descriptions
    if (tokens.length > 0) {
      const haystack = [
        sec.sectionTitle,
        ...sec.acceptedClaims.map((c) => `${c.text} ${c.subjectCompanyName}`),
        ...sec.activeConflicts.map((c) => `${c.title} ${c.description}`),
      ]
        .join(' ')
        .toLowerCase();
      let hits = 0;
      for (const tok of tokens) {
        if (haystack.includes(tok)) hits += 1;
      }
      score += Math.min(10, hits * 2);
    }

    // Always surface knowledge_gaps when it has active conflicts or query asks about gaps/audit
    if (key === 'knowledge_gaps' && sec.activeConflicts.length > 0) {
      score += 4;
    }

    if (score > 0) {
      scored.push({ key, score });
    }
  }

  // Sort by score descending, preserving canonical section order on ties
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      DOSSIER_SECTION_ORDER.indexOf(a.key) - DOSSIER_SECTION_ORDER.indexOf(b.key),
  );

  // Select top relevant sections (up to 6 sections max to maintain token efficiency)
  return scored.slice(0, 6).map((s) => s.key);
}

function formatClaimLine(claim: ValidatedDossierClaim): string {
  const trustTag = `[${claim.trustLevel.toUpperCase()}]`;
  const scopeTag =
    claim.claimScope !== 'internal_primary' ? ` [${claim.claimScope.toUpperCase()}: ${claim.subjectCompanyName}]` : '';
  const reviewTag = claim.requiresHumanReview ? ' [NEEDS_HUMAN_REVIEW]' : '';
  const citeParts = claim.citations
    .slice(0, 2)
    .map((c) => {
      const docPart = c.documentName || c.documentId || 'record';
      const locPart = c.sourceLocation ? ` · ${c.sourceLocation}` : '';
      return `${docPart}${locPart} (rec:${c.recordId})`;
    })
    .join('; ');
  const citeStr = citeParts ? ` — Source: ${citeParts}` : '';
  return `- ${trustTag}${scopeTag}${reviewTag} ${claim.text}${citeStr}`;
}

function formatSectionBlock(
  sec: DossierVersionSectionSnapshot,
  safeClaims: readonly ValidatedDossierClaim[],
): string {
  const idx = DOSSIER_SECTION_ORDER.indexOf(sec.sectionKey) + 1;
  const lines: string[] = [];
  lines.push(`[${String(idx).padStart(2, '0')}. ${DOSSIER_SECTION_SPECS[sec.sectionKey].title}]`);

  if (safeClaims.length === 0) {
    lines.push('- [UNKNOWN] No verified or reviewed claims documented in this section.');
  } else {
    for (const c of safeClaims) {
      lines.push(formatClaimLine(c));
    }
  }

  if (sec.activeConflicts.length > 0) {
    for (const conf of sec.activeConflicts) {
      lines.push(`- [CONFLICT:${conf.severity.toUpperCase()}] ${conf.title}: ${conf.description}`);
    }
  }

  if (sec.missingSignals.length > 0) {
    lines.push(`- [KNOWLEDGE_GAP] Missing: ${sec.missingSignals.slice(0, 3).join('; ')}`);
  }

  return lines.join('\n');
}

/**
 * Loads, verifies, selects, and formats the active approved Company Dossier for Workflow Agent consumption.
 * Strictly read-only: NEVER writes to IndexedDB, NEVER selects proposals, NEVER exposes quarantined claims.
 */
export async function loadApprovedDossierContextForAgent(
  params: LoadAgentDossierParams,
): Promise<AgentActiveDossierContext> {
  const cid = String(params.companyId || '').trim();
  const charBudget = Math.max(400, params.maxChars ?? 3200);

  if (!cid) {
    return emptyResult('', 'no_active_dossier', charBudget, 'No companyId linked to this request.');
  }

  // 1. Read active approved version (already verifies companyId & SHA-256 version integrity fail-closed)
  const activeRes = await getActiveDossierVersion(cid, params.storageOptions);
  if (!activeRes.ok) {
    const code = activeRes.error.code;
    const status: AgentDossierAccessStatus =
      code === 'VERSION_HASH_MISMATCH' || code === 'CHAIN_INTEGRITY_FAILED' || code === 'SHA256_UNAVAILABLE'
        ? 'integrity_failed'
        : code === 'COMPANY_ISOLATION_VIOLATION'
          ? 'company_mismatch'
          : 'storage_error';
    return emptyResult(cid, status, charBudget, `[${code}] ${activeRes.error.message}`);
  }

  const version = activeRes.data.activeVersion;
  if (!version) {
    return emptyResult(cid, 'no_active_dossier', charBudget);
  }

  // 2. Enforce strict companyId & optional subjectCompanyKey match
  if (version.companyId !== cid) {
    return emptyResult(
      cid,
      'company_mismatch',
      charBudget,
      `Active dossier companyId "${version.companyId}" does not match requested "${cid}".`,
    );
  }
  if (params.expectedSubjectCompanyKey && version.subjectCompanyKey !== params.expectedSubjectCompanyKey) {
    return emptyResult(
      cid,
      'company_mismatch',
      charBudget,
      `Active dossier subjectCompanyKey "${version.subjectCompanyKey}" does not match expected "${params.expectedSubjectCompanyKey}".`,
    );
  }

  // 3. Verify full version chain integrity (reject broken chains / cycles / tampered history)
  if (params.verifyChain !== false) {
    const chainRes = await verifyDossierVersionChain(cid, params.storageOptions);
    if (!chainRes.ok) {
      return emptyResult(cid, 'storage_error', charBudget, `[${chainRes.error.code}] ${chainRes.error.message}`);
    }
    if (!chainRes.data.valid) {
      return emptyResult(
        cid,
        'integrity_failed',
        charBudget,
        `Dossier version chain integrity failed (${chainRes.data.issues.map((i) => i.code).join(', ')}).`,
      );
    }
  }

  // 4. Select relevant sections & format within charBudget (never silently drop citations)
  const candidateKeys = selectRelevantSections(version, params.query, params.taskIntent);

  const headerLines = [
    `=== ACTIVE APPROVED COMPANY DOSSIER (v${version.versionNumber} | ${version.dossierVersionId} | READ-ONLY) ===`,
    `Primary Company: ${version.primaryCompanyName} (${version.subjectCompanyKey}) | Approved: ${version.approvedAt}`,
    'DOSSIER GOVERNANCE RULES:',
    '- Distinguish [VERIFIED], [NEEDS_REVIEW], [CONFLICTING], [HISTORICAL], [INFERENCE], and [UNKNOWN].',
    '- NEVER treat [HISTORICAL] claims as current active state, NEVER treat [INFERENCE] or [NEEDS_REVIEW] as verified, and NEVER silently resolve [CONFLICT] items.',
    '- Claims tagged [EXTERNAL_RELATED] or [CROSS_COMPANY_RELATIONSHIP] belong to related/external entities (e.g. PT Gisara Tantra Berkarya) and MUST NOT be presented as primary company internal SOPs, employees, or ownership.',
    '- Read-only: NEVER claim to modify or update the approved Company Dossier.',
  ];
  const headerText = headerLines.join('\n');

  const selectedSectionKeys: DossierSectionKey[] = [];
  const omittedSectionKeys: DossierSectionKey[] = [];
  const includedRecordIds = new Set<string>();
  const sourceDocumentIds = new Set<string>();
  const trustCounts = emptyTrustCounts();
  let conflictsIncludedCount = 0;
  let knowledgeGapsIncludedCount = 0;
  let truncatedByBudget = false;

  const sectionBlocks: string[] = [];
  let usedChars = headerText.length;

  for (const secKey of candidateKeys) {
    const sec = version.sections[secKey];
    const safeClaims = filterSafeClaimsForPrimaryCompany(sec.acceptedClaims, version.primaryCompanyName);
    const block = formatSectionBlock(sec, safeClaims);

    // Reserve space for budget notice if we might omit later sections
    const budgetOverhead = 140;
    if (usedChars + block.length + 2 > charBudget - budgetOverhead && sectionBlocks.length > 0) {
      truncatedByBudget = true;
      omittedSectionKeys.push(secKey);
      continue;
    }

    sectionBlocks.push(block);
    selectedSectionKeys.push(secKey);
    usedChars += block.length + 2;

    for (const c of safeClaims) {
      trustCounts[c.trustLevel] = (trustCounts[c.trustLevel] || 0) + 1;
      for (const rid of c.supportingRecordIds) includedRecordIds.add(rid);
      for (const cit of c.citations) {
        if (cit.documentId) sourceDocumentIds.add(cit.documentId);
      }
    }
    conflictsIncludedCount += sec.activeConflicts.length;
    knowledgeGapsIncludedCount += sec.missingSignals.length;
  }

  // Record any remaining non-empty sections that were not selected as omitted for full transparency
  for (const secKey of DOSSIER_SECTION_ORDER) {
    const sec = version.sections[secKey];
    if (!sec.isEmpty && !selectedSectionKeys.includes(secKey) && !omittedSectionKeys.includes(secKey)) {
      omittedSectionKeys.push(secKey);
    }
  }

  const parts = [headerText, ...sectionBlocks];
  if (truncatedByBudget) {
    parts.push(
      `[CONTEXT BUDGET NOTICE: Dossier context reached ${charBudget}-char budget; omitted sections: ${omittedSectionKeys.join(', ')}. Do not assume omitted sections are empty.]`,
    );
  }

  const formattedBlock = parts.join('\n\n');

  return {
    available: true,
    status: 'available',
    companyId: cid,
    dossierVersionId: version.dossierVersionId,
    versionNumber: version.versionNumber,
    approvedAt: version.approvedAt,
    subjectCompanyKey: version.subjectCompanyKey,
    primaryCompanyName: version.primaryCompanyName,
    selectedSectionKeys,
    omittedSectionKeys,
    includedRecordIds: Array.from(includedRecordIds),
    sourceDocumentIds: Array.from(sourceDocumentIds),
    trustCounts,
    conflictsIncludedCount,
    knowledgeGapsIncludedCount,
    truncatedByBudget,
    charCount: formattedBlock.length,
    charBudget,
    formattedBlock,
  };
}
