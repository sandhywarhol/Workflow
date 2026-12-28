/**
 * Phase D3.3a — Claim-Level Entity Scope Policy & Nested Field Path Resolver
 *
 * Enforces strict multi-entity isolation at the individual claim/block level across all 13 sections:
 * - Sections 1–9: `internal_primary` ONLY (zero GTB org/SOP/policy/authority leakage).
 * - Section 10 (Business Relationships): `external_related` and `cross_company_relationship`.
 * - Section 11 (Historical Development): `internal_primary` and `external_related` (kept in separate claim blocks).
 * - Section 12 (Strategic Context): `internal_primary` (internal strategy) AND `external_market` (competitors/market),
 *   strictly separated at claim level so competitors are NEVER labeled internal MAL strategy.
 * - Section 13 (Knowledge Gaps): `internal_primary`, `external_related`, and `cross_company_relationship`
 *   (separating internal, external, and cross-company conflicts).
 */
import type { CompanyDataScope, CompanyEntityRole, CompanyEntityType } from '../types';
import type { DossierClaimScope, DossierSectionKey } from './types';

export interface DossierSectionPolicySpec {
  key: DossierSectionKey;
  title: string;
  allowedClaimScopes: DossierClaimScope[];
  emptyUnknownSignal: string;
}

export const DOSSIER_SECTION_ORDER: readonly DossierSectionKey[] = [
  'company_overview',
  'business_model',
  'brands_products',
  'organization_structure',
  'people_positions',
  'responsibilities_assignments',
  'management_authority',
  'sop_policies',
  'operational_workflows',
  'business_relationships',
  'historical_development',
  'strategic_context',
  'knowledge_gaps',
];

export const DOSSIER_SECTION_SPECS: Record<DossierSectionKey, DossierSectionPolicySpec> = {
  company_overview: {
    key: 'company_overview',
    title: 'Company Overview',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Company overview details are not yet documented in uploaded sources.',
  },
  business_model: {
    key: 'business_model',
    title: 'Business Model',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Business model and operational distribution structure are not yet documented.',
  },
  brands_products: {
    key: 'brands_products',
    title: 'Brands & Products',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Brand and product catalog records are not yet documented.',
  },
  organization_structure: {
    key: 'organization_structure',
    title: 'Organization Structure',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Internal department hierarchy and reporting lines are not yet documented.',
  },
  people_positions: {
    key: 'people_positions',
    title: 'People & Positions',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Active internal personnel and current structural positions are not yet documented.',
  },
  responsibilities_assignments: {
    key: 'responsibilities_assignments',
    title: 'Responsibilities & Assignments',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Member-to-position assignments and formal responsibilities are not yet documented.',
  },
  management_authority: {
    key: 'management_authority',
    title: 'Management & Authority',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Decision-making and budget authority rules are not yet documented.',
  },
  sop_policies: {
    key: 'sop_policies',
    title: 'SOP & Policies',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Internal Standard Operating Procedures and company policies are not yet documented.',
  },
  operational_workflows: {
    key: 'operational_workflows',
    title: 'Operational Workflows',
    allowedClaimScopes: ['internal_primary'],
    emptyUnknownSignal: 'Internal approval workflows and operational processes are not yet documented.',
  },
  business_relationships: {
    key: 'business_relationships',
    title: 'Business Relationships',
    allowedClaimScopes: ['external_related', 'cross_company_relationship'],
    emptyUnknownSignal: 'Related companies and inter-company business relationships are not yet documented.',
  },
  historical_development: {
    key: 'historical_development',
    title: 'Historical Development',
    allowedClaimScopes: ['internal_primary', 'external_related'],
    emptyUnknownSignal: 'Historical records, past postings, and prior superseded versions are not yet documented.',
  },
  strategic_context: {
    key: 'strategic_context',
    title: 'Strategic Context',
    allowedClaimScopes: ['internal_primary', 'external_market'],
    emptyUnknownSignal: 'Internal strategic objectives, decisions, and external market/competitor context are not yet documented.',
  },
  knowledge_gaps: {
    key: 'knowledge_gaps',
    title: 'Knowledge Gaps & Unverified Information',
    allowedClaimScopes: ['internal_primary', 'external_related', 'cross_company_relationship'],
    emptyUnknownSignal: 'No open conflicts or explicit missing-information findings recorded.',
  },
};

export function getAllowedClaimScopesForSection(sectionKey: DossierSectionKey): DossierClaimScope[] {
  return [...DOSSIER_SECTION_SPECS[sectionKey].allowedClaimScopes];
}

export function isClaimScopeAllowedInSection(
  sectionKey: DossierSectionKey,
  claimScope: DossierClaimScope,
): boolean {
  return DOSSIER_SECTION_SPECS[sectionKey].allowedClaimScopes.includes(claimScope);
}

/**
 * Resolves the canonical claim-level entity scope for an authoritative record,
 * strictly honoring Phase D1.1–D2.10 legacy defaults (`undefined -> primary/internal`).
 */
export function resolveRecordClaimScope(rec: {
  entityType: CompanyEntityType;
  entityRole?: CompanyEntityRole;
  dataScope?: CompanyDataScope;
  contextCategory?: string;
}): DossierClaimScope {
  if (rec.contextCategory === 'inter_company_relationship') {
    return 'cross_company_relationship';
  }
  if (rec.entityType === 'competitor') {
    return 'external_market';
  }
  if (rec.entityRole === 'related' || rec.dataScope === 'external_context') {
    if (rec.contextCategory === 'external_ecosystem') return 'external_market';
    return 'external_related';
  }
  return 'internal_primary';
}

/**
 * Validates and resolves a dot/bracket field path (e.g. `headquarters`, `policyStatements[0]`, `steps[2].description`)
 * against an object. Returns `{ exists: false, value: undefined }` for any missing segment or out-of-bounds index.
 */
export function resolveFieldPathValue(
  obj: Record<string, unknown> | undefined | null,
  fieldPath: string,
): { exists: boolean; value: unknown } {
  if (!obj || typeof obj !== 'object') return { exists: false, value: undefined };
  const cleaned = String(fieldPath || '').trim();
  if (!cleaned) return { exists: false, value: undefined };

  // Tokenize dot + bracket segments: e.g. "steps[2].description" -> ["steps", "2", "description"]
  const tokens: Array<{ key: string; isIndex: boolean }> = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  let matchedLen = 0;
  while ((m = re.exec(cleaned)) !== null) {
    if (m[1] !== undefined) {
      tokens.push({ key: m[1], isIndex: false });
    } else if (m[2] !== undefined) {
      tokens.push({ key: m[2], isIndex: true });
    }
    matchedLen += m[0].length;
  }
  // Reject malformed paths with invalid syntax
  const withoutDots = cleaned.replace(/\./g, '');
  if (tokens.length === 0 || matchedLen !== withoutDots.length) {
    return { exists: false, value: undefined };
  }

  let cur: unknown = obj;
  for (const tok of tokens) {
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return { exists: false, value: undefined };
    }
    if (tok.isIndex) {
      if (!Array.isArray(cur)) return { exists: false, value: undefined };
      const idx = Number(tok.key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
        return { exists: false, value: undefined };
      }
      cur = cur[idx];
    } else {
      if (Array.isArray(cur)) return { exists: false, value: undefined };
      const rec = cur as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, tok.key) || rec[tok.key] === undefined) {
        return { exists: false, value: undefined };
      }
      cur = rec[tok.key];
    }
  }

  return { exists: true, value: cur };
}
