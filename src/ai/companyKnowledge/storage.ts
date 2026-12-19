/**
 * Company Knowledge Architecture Foundation — Local-First Storage & Company Isolation
 *
 * Uses a dedicated IndexedDB namespace (`creative-workflow-company-knowledge-v1`)
 * via idb-keyval, completely independent from `creative-workflow-state-v1` and
 * from the Professional Knowledge Library (`knowledgeDocs` / `knowledgeChunks`).
 *
 * Strict Governance:
 * - Never seeds demo or fabricated company data.
 * - Never auto-assigns existing projects without companyId to an invented company.
 * - Only explicit user actions can promote proposed/needs_review records to verified.
 */
import { get, set } from 'idb-keyval';
import type { Project } from '../../types';
import type {
  AnyCompanyKnowledgeEntity,
  CompanyKnowledgeChunk,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
} from './types';

export const COMPANY_KNOWLEDGE_STORAGE_KEY = 'creative-workflow-company-knowledge-v1';

/** Returns a completely empty, valid CompanyKnowledgeState (ZERO demo/seed records). */
export function emptyCompanyKnowledgeState(): CompanyKnowledgeState {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    companyProfiles: [],
    departments: [],
    members: [],
    brands: [],
    brandGuidelines: [],
    products: [],
    services: [],
    customerSegments: [],
    competitors: [],
    businessObjectives: [],
    businessStrategies: [],
    businessMetrics: [],
    performanceRecords: [],
    documentFindings: [],
    documents: [],
    sources: [],
    chunks: [],
  };
}

/** Backward-compatible schema normalizer/migrator for local-first storage. */
export function normalizeCompanyKnowledgeState(raw: unknown): CompanyKnowledgeState {
  const base = emptyCompanyKnowledgeState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<CompanyKnowledgeState>;
  return {
    schemaVersion: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    companyProfiles: Array.isArray(obj.companyProfiles) ? obj.companyProfiles : [],
    departments: Array.isArray(obj.departments) ? obj.departments : [],
    members: Array.isArray(obj.members) ? obj.members : [],
    brands: Array.isArray(obj.brands) ? obj.brands : [],
    brandGuidelines: Array.isArray(obj.brandGuidelines) ? obj.brandGuidelines : [],
    products: Array.isArray(obj.products) ? obj.products : [],
    services: Array.isArray(obj.services) ? obj.services : [],
    customerSegments: Array.isArray(obj.customerSegments) ? obj.customerSegments : [],
    competitors: Array.isArray(obj.competitors) ? obj.competitors : [],
    businessObjectives: Array.isArray(obj.businessObjectives) ? obj.businessObjectives : [],
    businessStrategies: Array.isArray(obj.businessStrategies) ? obj.businessStrategies : [],
    businessMetrics: Array.isArray(obj.businessMetrics) ? obj.businessMetrics : [],
    performanceRecords: Array.isArray(obj.performanceRecords) ? obj.performanceRecords : [],
    documentFindings: Array.isArray(obj.documentFindings) ? obj.documentFindings : [],
    documents: Array.isArray(obj.documents) ? obj.documents : [],
    sources: Array.isArray(obj.sources) ? obj.sources : [],
    chunks: Array.isArray(obj.chunks) ? obj.chunks : [],
  };
}

export async function loadCompanyKnowledgeState(): Promise<CompanyKnowledgeState> {
  try {
    const raw = await get(COMPANY_KNOWLEDGE_STORAGE_KEY);
    return normalizeCompanyKnowledgeState(raw);
  } catch (err) {
    console.error('[Company Knowledge] Failed to load IndexedDB namespace:', err);
    return emptyCompanyKnowledgeState();
  }
}

export async function saveCompanyKnowledgeState(
  state: CompanyKnowledgeState,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const next: CompanyKnowledgeState = {
      ...normalizeCompanyKnowledgeState(state),
      updatedAt: new Date().toISOString(),
    };
    await set(COMPANY_KNOWLEDGE_STORAGE_KEY, next);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'Company Knowledge persist failed');
    console.error('[Company Knowledge] Failed to persist IndexedDB namespace:', err);
    return { ok: false, error: msg };
  }
}

/**
 * Resolves a project's linked companyId cleanly and backward-compatibly.
 * Existing projects without companyId return `undefined` — NEVER invents or auto-assigns a company.
 */
export function resolveProjectCompanyId(
  project?: Pick<Project, 'companyId'> | null,
  explicitCompanyId?: string,
): string | undefined {
  const fromProject = typeof project?.companyId === 'string' ? project.companyId.trim() : '';
  if (fromProject) return fromProject;
  const fromExplicit = typeof explicitCompanyId === 'string' ? explicitCompanyId.trim() : '';
  return fromExplicit || undefined;
}

/** Strictly filters any company-scoped entity array to a single companyId (prevents cross-company leakage). */
export function scopeEntitiesByCompany<T extends { companyId: string }>(
  items: readonly T[] | undefined,
  companyId: string | undefined,
): T[] {
  const target = (companyId || '').trim();
  if (!target || !Array.isArray(items) || items.length === 0) return [];
  return items.filter((item) => item.companyId === target);
}

/** Returns a strictly company-isolated view of CompanyKnowledgeState for a single companyId. */
export function getCompanyScopedKnowledge(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
): CompanyKnowledgeState {
  const empty = emptyCompanyKnowledgeState();
  const target = (companyId || '').trim();
  if (!state || !target) return empty;
  return {
    schemaVersion: 1,
    updatedAt: state.updatedAt,
    companyProfiles: scopeEntitiesByCompany(state.companyProfiles, target),
    departments: scopeEntitiesByCompany(state.departments, target),
    members: scopeEntitiesByCompany(state.members, target),
    brands: scopeEntitiesByCompany(state.brands, target),
    brandGuidelines: scopeEntitiesByCompany(state.brandGuidelines, target),
    products: scopeEntitiesByCompany(state.products, target),
    services: scopeEntitiesByCompany(state.services, target),
    customerSegments: scopeEntitiesByCompany(state.customerSegments, target),
    competitors: scopeEntitiesByCompany(state.competitors, target),
    businessObjectives: scopeEntitiesByCompany(state.businessObjectives, target),
    businessStrategies: scopeEntitiesByCompany(state.businessStrategies, target),
    businessMetrics: scopeEntitiesByCompany(state.businessMetrics, target),
    performanceRecords: scopeEntitiesByCompany(state.performanceRecords, target),
    documentFindings: scopeEntitiesByCompany(state.documentFindings, target),
    documents: scopeEntitiesByCompany(state.documents, target),
    sources: scopeEntitiesByCompany(state.sources, target),
    chunks: scopeEntitiesByCompany(state.chunks, target),
  };
}

/** Counts total stored records for a given companyId (excluding archived unless requested). */
export function countCompanyRecords(
  state: CompanyKnowledgeState | undefined,
  companyId: string | undefined,
  opts?: { includeArchived?: boolean },
): {
  total: number;
  verified: number;
  needsReview: number;
  proposed: number;
  archived: number;
  bySection: Record<string, number>;
} {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  const includeArchived = Boolean(opts?.includeArchived);
  const sections: Record<string, AnyCompanyKnowledgeEntity[]> = {
    companyProfiles: scoped.companyProfiles,
    departments: scoped.departments,
    members: scoped.members,
    brands: scoped.brands,
    brandGuidelines: scoped.brandGuidelines,
    products: scoped.products,
    services: scoped.services,
    customerSegments: scoped.customerSegments,
    competitors: scoped.competitors,
    businessObjectives: scoped.businessObjectives,
    businessStrategies: scoped.businessStrategies,
    businessMetrics: scoped.businessMetrics,
    performanceRecords: scoped.performanceRecords,
    documentFindings: scoped.documentFindings,
    documents: scoped.documents,
  };
  let total = 0;
  let verified = 0;
  let needsReview = 0;
  let proposed = 0;
  let archived = 0;
  const bySection: Record<string, number> = {};

  for (const [key, list] of Object.entries(sections)) {
    let secCount = 0;
    for (const item of list) {
      if (item.status === 'archived') {
        archived += 1;
        if (!includeArchived) continue;
      } else if (item.status === 'verified') {
        verified += 1;
      } else if (item.status === 'needs_review') {
        needsReview += 1;
      } else if (item.status === 'proposed') {
        proposed += 1;
      }
      total += 1;
      secCount += 1;
    }
    bySection[key] = secCount;
  }

  return { total, verified, needsReview, proposed, archived, bySection };
}

/**
 * Governance Rule #9: Only explicit user actions can promote proposed/needs_review
 * company records to `verified`. AI callers must never invoke this.
 */
export function promoteEntityVerificationStatus<T extends AnyCompanyKnowledgeEntity>(
  entity: T,
  nextStatus: CompanyVerificationStatus,
  actor: { role: 'user'; userName: string },
): T {
  if (actor.role !== 'user' || !actor.userName.trim()) {
    throw new Error('Governance violation: only explicit user actions may change Company Knowledge verification status.');
  }
  const now = new Date().toISOString();
  const updated: T = {
    ...entity,
    status: nextStatus,
    version: (entity.version || 1) + 1,
    updatedAt: now,
    ...(nextStatus === 'verified' ? { verifiedBy: actor.userName.trim(), verifiedAt: now } : {}),
  };
  if (updated.entityType === 'performance_record') {
    updated.verificationStatus = nextStatus;
  }
  return updated;
}

/** Helper to index structured Company Knowledge entities into searchable chunks (pure, deterministic). */
export function buildCompanyKnowledgeChunks(
  state: CompanyKnowledgeState,
  companyId: string,
): CompanyKnowledgeChunk[] {
  const scoped = getCompanyScopedKnowledge(state, companyId);
  const out: CompanyKnowledgeChunk[] = [];
  const pushChunk = (
    entity: AnyCompanyKnowledgeEntity,
    title: string,
    sectionHeading: string,
    body: string,
    brandId?: string,
    documentId?: string,
  ) => {
    const trimmed = body.trim();
    if (!trimmed) return;
    const provenanceTail = [
      entity.informationClass ? `Class: ${entity.informationClass}` : '',
      entity.isHistorical ? 'Temporal: Historical Fact (not current)' : '',
      entity.documentName ? `Source Document: ${entity.documentName}${entity.sourceLocation ? ` (${entity.sourceLocation})` : ''}` : '',
      entity.sourceExcerpt ? `Excerpt: "${entity.sourceExcerpt.slice(0, 260)}"` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const fullContent = provenanceTail ? `${trimmed}\n[${provenanceTail}]` : trimmed;
    out.push({
      id: `ck-chunk-${entity.id}`,
      companyId: entity.companyId,
      entityType: 'knowledge_chunk',
      parentEntityId: entity.id,
      parentEntityType: entity.entityType,
      brandId,
      documentId: documentId || entity.documentId,
      title,
      sectionHeading,
      content: fullContent,
      tokenEstimate: Math.max(1, Math.ceil(fullContent.length / 4)),
      chunkIndex: 0,
      sourceId: entity.sourceId,
      sourceType: entity.sourceType,
      status: entity.status,
      confidence: entity.confidence,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
      version: entity.version,
    });
  };

  for (const cp of scoped.companyProfiles) {
    pushChunk(
      cp,
      cp.name,
      'Company Profile',
      [cp.description, cp.industry && `Industry: ${cp.industry}`, cp.businessModel && `Business Model: ${cp.businessModel}`, cp.mission && `Mission: ${cp.mission}`, cp.vision && `Vision: ${cp.vision}`]
        .filter(Boolean)
        .join('\n'),
    );
  }
  for (const d of scoped.departments) {
    pushChunk(d, d.name, 'Department', [d.description, d.responsibilities?.join('; ')].filter(Boolean).join('\n'));
  }
  for (const m of scoped.members) {
    pushChunk(m, `${m.name} (${m.role})`, 'Organization', [m.description, m.approvalAuthority && `Authority: ${m.approvalAuthority}`].filter(Boolean).join('\n'));
  }
  for (const b of scoped.brands) {
    pushChunk(b, b.name, 'Brand', [b.description, b.positioning && `Positioning: ${b.positioning}`, b.tagline && `Tagline: ${b.tagline}`, b.targetMarket && `Target Market: ${b.targetMarket}`].filter(Boolean).join('\n'), b.id);
  }
  for (const g of scoped.brandGuidelines) {
    pushChunk(g, g.title, 'Brand Guideline', [g.description, g.toneOfVoice && `Tone: ${g.toneOfVoice}`, g.visualIdentityNotes, g.doRules?.length && `Do: ${g.doRules.join('; ')}`, g.dontRules?.length && `Don't: ${g.dontRules.join('; ')}`].filter(Boolean).join('\n'), g.brandId);
  }
  const brandNameById = new Map<string, string>(
    scoped.brands.map((b) => [b.id, b.name]),
  );
  const brandLabelOf = (brandId?: string): string => (brandId ? brandNameById.get(brandId) || '' : '');

  for (const p of scoped.products) {
    const bName = brandLabelOf(p.brandId);
    pushChunk(
      p,
      bName ? `${p.name} (${bName})` : p.name,
      'Product',
      [
        bName && `Brand: ${bName}`,
        p.description,
        p.category && `Category: ${p.category}`,
        p.priceRange && `Price: ${p.priceRange}`,
        p.keyBenefits?.join('; '),
      ]
        .filter(Boolean)
        .join('\n'),
      p.brandId,
      p.documentId,
    );
  }
  for (const s of scoped.services) {
    const bName = brandLabelOf(s.brandId);
    pushChunk(
      s,
      bName ? `${s.name} (${bName})` : s.name,
      'Service',
      [
        bName && `Brand: ${bName}`,
        s.description,
        s.category && `Category: ${s.category}`,
        s.deliveryModel,
        s.pricingModel,
      ]
        .filter(Boolean)
        .join('\n'),
      s.brandId,
      s.documentId,
    );
  }
  for (const seg of scoped.customerSegments) {
    pushChunk(seg, seg.name, 'Customer Segment', [seg.description, seg.demographics, seg.behaviors, seg.painPoints?.join('; ')].filter(Boolean).join('\n'), seg.brandId);
  }
  for (const comp of scoped.competitors) {
    pushChunk(comp, comp.name, 'Competitor', [comp.description, comp.marketPosition, comp.strengths?.join('; '), comp.weaknesses?.join('; ')].filter(Boolean).join('\n'), comp.brandId);
  }
  for (const obj of scoped.businessObjectives) {
    pushChunk(obj, obj.title, 'Business Objective', [obj.description, obj.timeframe && `Timeframe: ${obj.timeframe}`, obj.targetSummary].filter(Boolean).join('\n'), obj.brandId);
  }
  for (const st of scoped.businessStrategies) {
    pushChunk(st, st.title, 'Business Strategy', [st.description, st.strategicPillars?.join('; '), st.channelFocus?.join(', '), st.constraints?.join('; ')].filter(Boolean).join('\n'), st.brandId);
  }
  for (const bm of scoped.businessMetrics) {
    pushChunk(bm, bm.name, 'Business Metric', [bm.description, `Unit: ${bm.unit}`, bm.formula && `Formula: ${bm.formula}`, bm.dataSourceSystem && `Source: ${bm.dataSourceSystem}`].filter(Boolean).join('\n'), bm.brandId);
  }
  for (const pr of scoped.performanceRecords) {
    const bName = pr.brandName || brandLabelOf(pr.brandId);
    const natureTag = pr.isAggregate
      ? `[AGGREGATE TOTAL — DO NOT SUM WITH INDIVIDUAL BRAND/SHOP COMPONENTS | Nature: ${pr.recordNature || 'source_reported_aggregate'}${pr.componentRecordIds?.length ? ` | Components: ${pr.componentRecordIds.length} linked records` : ''}]`
      : pr.recordNature === 'unconfirmed'
        ? '[UNCONFIRMED ATTRIBUTION/VALUE]'
        : pr.isEstimate || pr.recordNature === 'estimated'
          ? '[ESTIMATE]'
          : '[SOURCE ACTUAL — COMPONENT]';
    pushChunk(
      pr,
      `${pr.metric}${bName ? ` — ${bName}` : ''} (${pr.periodStart} – ${pr.periodEnd})`,
      pr.isAggregate ? 'Historical Business Performance (Aggregate Total)' : 'Historical Business Performance',
      `${pr.metric}${bName ? ` (${bName})` : ''}: ${pr.value} ${pr.unit} | Period: ${pr.periodStart} to ${pr.periodEnd} | ${natureTag} | Source: ${pr.source} | Verification: ${pr.verificationStatus}${pr.description ? ` | Notes: ${pr.description}` : ''}`,
      pr.brandId,
      pr.documentId,
    );
  }
  for (const fn of scoped.documentFindings) {
    pushChunk(
      fn,
      fn.title,
      `Document Finding (${fn.informationClass})`,
      [
        fn.summary,
        fn.description && fn.description !== fn.summary ? fn.description : '',
        fn.periodLabel ? `Period: ${fn.periodLabel}` : '',
        fn.relatedEntities?.length ? `Related: ${fn.relatedEntities.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      fn.brandId,
      fn.documentId,
    );
  }
  for (const doc of scoped.documents) {
    if (doc.status === 'archived') continue;
    if (doc.extractedSections?.length) {
      doc.extractedSections.forEach((sec, idx) => {
        const secText = (sec.text || '').trim();
        if (!secText) return;
        const body = `${sec.heading ? `${sec.heading}\n` : ''}${secText.slice(0, 1800)}`;
        out.push({
          id: `ck-chunk-${doc.id}-sec-${idx}`,
          companyId: doc.companyId,
          entityType: 'knowledge_chunk',
          parentEntityId: doc.id,
          parentEntityType: 'company_document',
          brandId: doc.brandId,
          documentId: doc.id,
          title: `${doc.title || doc.fileName} — ${sec.location}`,
          sectionHeading: sec.heading || sec.location,
          content: body,
          tokenEstimate: Math.max(1, Math.ceil(body.length / 4)),
          chunkIndex: idx,
          sourceId: doc.sourceId,
          sourceType: doc.sourceType,
          status: doc.status,
          confidence: doc.confidence,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
          version: doc.version,
        });
      });
    } else if (doc.rawText?.trim()) {
      pushChunk(doc, doc.title || doc.fileName, 'Company Document', doc.rawText.slice(0, 2000), doc.brandId, doc.id);
    }
  }
  // Include any pre-indexed custom chunks strictly belonging to this companyId ONLY if their parent entity still exists & is active
  const activeParentIds = new Set<string>(out.map((c) => c.parentEntityId));
  for (const c of scoped.chunks) {
    if (!out.some((x) => x.id === c.id) && activeParentIds.has(c.parentEntityId)) {
      out.push(c);
    }
  }
  return out;
}
