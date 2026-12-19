import builtinRaw from './builtin_v1.json';
import { AiSettings, KnowledgeChunk, KnowledgeCitation, KnowledgeDoc, KnowledgeDocType } from '../../types';

interface BuiltinBundle {
  libraryName: string;
  version: string;
  language: string;
  documents: {
    id?: string;
    sourceFile: string;
    title: string;
    category: string;
    language: string;
    version: string;
    isGuideline?: boolean;
    contentHash: string;
    content: string;
    subcategory?: string;
    docType?: KnowledgeDocType;
    industries?: string[];
    businessModels?: string[];
    campaignTypes?: string[];
    workflowPhases?: string[];
    funnelStages?: string[];
    tags?: string[];
    frameworks?: string[];
    priority?: 'P0' | 'P1' | 'P2';
  }[];
}

const BUILTIN = builtinRaw as BuiltinBundle;

export function hashContent(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function compareSemver(a: string, b: string): number {
  const pa = String(a || '0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

/**
 * Parses optional YAML-like frontmatter from Markdown files (used by v2.0 docs & custom imports).
 * Returns stripped body + extracted metadata without throwing on malformed headers.
 */
export function parseKnowledgeFrontmatter(raw: string): {
  meta: Partial<KnowledgeDoc>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw };
  const yamlBlock = match[1];
  const body = match[2];
  const meta: Partial<KnowledgeDoc> = {};

  const parseList = (val: string): string[] =>
    val
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);

  for (const line of yamlBlock.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_]+)\s*:\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    const rawVal = kv[2].trim();
    const strVal = rawVal.replace(/^["']|["']$/g, '');
    switch (key) {
      case 'title':
        meta.title = strVal;
        break;
      case 'category':
        meta.category = strVal;
        break;
      case 'subcategory':
        meta.subcategory = strVal;
        break;
      case 'language':
        meta.language = strVal;
        break;
      case 'version':
        meta.version = strVal;
        break;
      case 'docType':
        if (strVal === 'industry_playbook') meta.docType = 'playbook_industry';
        else if (strVal === 'campaign_playbook') meta.docType = 'playbook_campaign';
        else meta.docType = strVal as KnowledgeDocType;
        break;
      case 'priority':
        if (strVal === 'P0' || strVal === 'P1' || strVal === 'P2') meta.priority = strVal;
        break;
      case 'isGuideline':
        meta.isGuideline = strVal === 'true';
        break;
      case 'industries':
        meta.industries = parseList(rawVal);
        break;
      case 'businessModels':
        meta.businessModels = parseList(rawVal);
        break;
      case 'campaignTypes':
        meta.campaignTypes = parseList(rawVal);
        break;
      case 'workflowPhases':
        meta.workflowPhases = parseList(rawVal);
        break;
      case 'funnelStages':
        meta.funnelStages = parseList(rawVal);
        break;
      case 'tags':
        meta.tags = parseList(rawVal);
        break;
      case 'frameworks':
        meta.frameworks = parseList(rawVal);
        break;
    }
  }
  return { meta, body };
}

/**
 * Infers backward-compatible metadata for v1.0 & plain custom Markdown docs that lack explicit metadata.
 */
function inferDefaultDocMetadata(doc: Partial<KnowledgeDoc>): {
  docType: KnowledgeDocType;
  industries: string[];
  businessModels: string[];
  campaignTypes: string[];
  workflowPhases: string[];
} {
  const cat = `${doc.category || ''} ${doc.sourceFile || ''} ${doc.title || ''}`.toUpperCase();
  let docType: KnowledgeDocType = doc.docType || 'framework';
  if (!doc.docType) {
    if (doc.isGuideline) docType = 'guideline';
    else if (cat.includes('TEMPLATE') || cat.includes('GLOSSARY')) docType = 'template';
    else if (cat.includes('PLAYBOOK')) docType = 'playbook_campaign';
    else if (cat.includes('WORKFLOW') || cat.includes('OPERATIONS') || cat.includes('MEASUREMENT')) docType = 'methodology';
  }

  const workflowPhases = doc.workflowPhases?.length
    ? doc.workflowPhases
    : cat.includes('MEASUREMENT') || cat.includes('ANALYTICS') || cat.includes('REPORT')
      ? ['kpi', 'monitoring', 'report']
      : cat.includes('VISUAL') || cat.includes('ART DIRECTION') || cat.includes('CONTENT') || cat.includes('DIGITAL')
        ? ['strategy', 'creative', 'execution']
        : cat.includes('WORKFLOW') || cat.includes('OPERATIONS')
          ? ['planning', 'execution', 'monitoring']
          : ['assessment', 'strategy', 'proposal'];

  return {
    docType,
    industries: doc.industries?.length ? doc.industries : ['all'],
    businessModels: doc.businessModels?.length ? doc.businessModels : ['all'],
    campaignTypes: doc.campaignTypes?.length ? doc.campaignTypes : ['all'],
    workflowPhases,
  };
}

export function buildBuiltinDocs(): KnowledgeDoc[] {
  const now = new Date().toISOString();
  return BUILTIN.documents.map((d) => {
    const hash = d.contentHash || hashContent(d.content);
    const inferred = inferDefaultDocMetadata(d);
    return {
      id: d.id || `kb-${d.sourceFile.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      sourceFile: d.sourceFile,
      title: d.title,
      category: d.category,
      language: d.language || 'id',
      version: d.version || '1.0',
      isGuideline: Boolean(d.isGuideline),
      contentHash: hash,
      builtinHash: hash,
      content: d.content,
      enabled: true,
      createdAt: now,
      updatedAt: now,
      subcategory: d.subcategory,
      docType: inferred.docType,
      industries: inferred.industries,
      businessModels: inferred.businessModels,
      campaignTypes: inferred.campaignTypes,
      workflowPhases: inferred.workflowPhases,
      funnelStages: d.funnelStages,
      tags: d.tags,
      frameworks: d.frameworks,
      priority: d.priority || 'P0',
    };
  });
}

/**
 * Version-aware, non-destructive merge of built-in documents into existing docs.
 * - Never duplicates by id, sourceFile, or contentHash.
 * - Upgrades existing built-in docs ONLY when builtin version advances AND user has not edited the content.
 * - Preserves all custom user-created/imported docs and user enabled/disabled preferences.
 */
export function mergeBuiltinDocs(existing: KnowledgeDoc[] = []): {
  docs: KnowledgeDoc[];
  added: number;
  updated: number;
  skipped: number;
} {
  const builtin = buildBuiltinDocs();
  const next = existing.map((d) => ({ ...d }));
  const byIdIdx = new Map<string, number>();
  const byFileIdx = new Map<string, number>();
  const byHash = new Set<string>();

  next.forEach((d, idx) => {
    byIdIdx.set(d.id, idx);
    byFileIdx.set(d.sourceFile.toLowerCase(), idx);
    byHash.add(d.contentHash);
  });

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  for (const doc of builtin) {
    const existingIdx = byIdIdx.get(doc.id) ?? byFileIdx.get(doc.sourceFile.toLowerCase());
    if (existingIdx !== undefined) {
      const cur = next[existingIdx];
      const userEdited = Boolean(cur.builtinHash && cur.contentHash !== cur.builtinHash);
      const newerVersion = compareSemver(doc.version, cur.version) > 0;
      const missingMetadata = !cur.docType || !cur.industries?.length;

      if (!userEdited && newerVersion) {
        next[existingIdx] = {
          ...doc,
          id: cur.id,
          enabled: cur.enabled,
          createdAt: cur.createdAt,
          updatedAt: now,
        };
        updated++;
      } else if (missingMetadata) {
        // Backfill non-destructive v2.0 metadata onto existing v1.0 records without altering content
        const inferred = inferDefaultDocMetadata(cur);
        next[existingIdx] = {
          ...cur,
          docType: cur.docType || inferred.docType,
          industries: cur.industries?.length ? cur.industries : inferred.industries,
          businessModels: cur.businessModels?.length ? cur.businessModels : inferred.businessModels,
          campaignTypes: cur.campaignTypes?.length ? cur.campaignTypes : inferred.campaignTypes,
          workflowPhases: cur.workflowPhases?.length ? cur.workflowPhases : inferred.workflowPhases,
          builtinHash: cur.builtinHash || (cur.contentHash === doc.contentHash ? doc.contentHash : undefined),
        };
        skipped++;
      } else {
        skipped++;
      }
      continue;
    }

    if (byHash.has(doc.contentHash)) {
      skipped++;
      continue;
    }

    next.push(doc);
    byIdIdx.set(doc.id, next.length - 1);
    byFileIdx.set(doc.sourceFile.toLowerCase(), next.length - 1);
    byHash.add(doc.contentHash);
    added++;
  }

  return { docs: next, added, updated, skipped };
}

function normalizeSectionKey(heading: string): string {
  const low = heading.toLowerCase();
  if (/ai agent application|aplikasi agent/.test(low)) return 'ai_agent_application';
  if (/references?\s*(?:&|\/|and)?\s*sources?|daftar\s+pustaka|referensi|sumber/.test(low)) return 'references_sources';
  if (/post-?mortem|after/.test(low)) return 'post_mortem';
  if (/when to use|kapan digunakan/.test(low)) return 'when_to_use';
  if (/when not to use|kapan tidak/.test(low)) return 'when_not_to_use';
  if (/budget|anggaran|cost/.test(low)) return 'budget';
  if (/kpi|metric|formula|measurement|evaluasi/.test(low)) return 'kpi';
  if (/visual|art direction|imagery|color|typography|photography|video/.test(low)) return 'visual';
  if (/channel|media|content|social/.test(low)) return 'channel_content';
  if (/audience|persona|consumer|jtbd|journey/.test(low)) return 'audience';
  return low
    .replace(/^\d+\.\s*/, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
}

/**
 * Heading-aware Markdown chunker (splits by ## and ###, preserves heading path & inherits doc metadata).
 * Skips isGuideline docs (README is operating instructions, injected separately via getAgentGuidelinesPromptBlock).
 */
export function chunkDocument(doc: KnowledgeDoc): KnowledgeChunk[] {
  if (!doc.enabled || doc.isGuideline) return [];
  const parsed = parseKnowledgeFrontmatter(doc.content);
  const effectiveDoc: KnowledgeDoc = {
    ...doc,
    ...parsed.meta,
    title: parsed.meta.title || doc.title,
    category: parsed.meta.category || doc.category,
  };
  const inferred = inferDefaultDocMetadata(effectiveDoc);
  const lines = parsed.body.split(/\r?\n/);

  let h1 = effectiveDoc.title;
  let h2 = '';
  let h3 = '';
  let buf: string[] = [];
  const sections: { headingPath: string; lastHeading: string; text: string }[] = [];

  const flush = () => {
    const text = buf.join('\n').trim();
    buf = [];
    if (!text || text.length < 30) return;
    const path = [h1, h2, h3].filter(Boolean).join(' > ');
    const lastHeading = h3 || h2 || h1;
    sections.push({ headingPath: path || effectiveDoc.title, lastHeading, text });
  };

  for (const line of lines) {
    if (line.startsWith('# ')) {
      flush();
      h1 = line.slice(2).trim() || effectiveDoc.title;
      h2 = '';
      h3 = '';
    } else if (line.startsWith('## ')) {
      flush();
      h2 = line.slice(3).trim();
      h3 = '';
    } else if (line.startsWith('### ')) {
      flush();
      h3 = line.slice(4).trim();
    } else {
      buf.push(line);
    }
  }
  flush();

  const MAX_LEN = 2200;
  const OVERLAP = 240;
  const chunks: KnowledgeChunk[] = [];
  let idx = 0;

  const baseMeta = {
    docVersion: effectiveDoc.version,
    docType: inferred.docType,
    industries: inferred.industries,
    businessModels: inferred.businessModels,
    campaignTypes: inferred.campaignTypes,
    workflowPhases: inferred.workflowPhases,
    funnelStages: effectiveDoc.funnelStages,
    tags: effectiveDoc.tags,
    priority: effectiveDoc.priority,
  };

  for (const sec of sections) {
    const sectionKey = normalizeSectionKey(sec.lastHeading);
    if (sec.text.length <= MAX_LEN) {
      chunks.push({
        id: `${doc.id}::c${idx++}`,
        docId: doc.id,
        docTitle: effectiveDoc.title,
        sourceFile: doc.sourceFile,
        category: effectiveDoc.category,
        headingPath: sec.headingPath,
        sectionKey,
        content: sec.text,
        ...baseMeta,
      });
    } else {
      let start = 0;
      let part = 1;
      while (start < sec.text.length) {
        const end = Math.min(sec.text.length, start + MAX_LEN);
        const slice = sec.text.slice(start, end).trim();
        if (slice.length >= 30) {
          chunks.push({
            id: `${doc.id}::c${idx++}`,
            docId: doc.id,
            docTitle: effectiveDoc.title,
            sourceFile: doc.sourceFile,
            category: effectiveDoc.category,
            headingPath: `${sec.headingPath} (Part ${part++})`,
            sectionKey,
            content: slice,
            ...baseMeta,
          });
        }
        if (end >= sec.text.length) break;
        start = Math.max(start + 1, end - OVERLAP);
      }
    }
  }

  return chunks;
}

export function buildAllChunks(docs: KnowledgeDoc[]): KnowledgeChunk[] {
  return docs.flatMap((d) => chunkDocument(d));
}

export async function reindexKnowledgeBase(
  docs: KnowledgeDoc[],
  _aiSettings?: AiSettings,
  onProgress?: (done: number, total: number) => void,
): Promise<{
  ok: boolean;
  chunks: KnowledgeChunk[];
  embeddedCount: number;
  errorCode?: string;
}> {
  const chunks = buildAllChunks(docs);
  clearRagCache();
  onProgress?.(chunks.length, chunks.length);
  return { ok: true, chunks, embeddedCount: chunks.length };
}

/**
 * Extracts active guideline rules (e.g. 00_README_AND_AGENT_GUIDELINES.md) so operating principles
 * reach Gemini's system prompt without polluting marketing knowledge chunks.
 */
export function getAgentGuidelinesPromptBlock(docs: KnowledgeDoc[], maxChars = 3500): string {
  const guidelines = docs.filter((d) => d.enabled && d.isGuideline && d.content.trim());
  if (!guidelines.length) return '';
  const merged = guidelines
    .map((g) => g.content.replace(/^#[^\n]*\n+/, '').trim())
    .join('\n\n')
    .trim();
  const trimmed = trimAtBoundary(merged, maxChars);
  return trimmed ? `\n\nWORKFLOW KNOWLEDGE LIBRARY OPERATING GUIDELINES:\n${trimmed}` : '';
}

/* ---------------- True Okapi BM25 + Bilingual Tokenization + Metadata Retrieval ---------------- */

const STOP = new Set([
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'pada', 'akan', 'atau', 'bisa', 'adalah', 'dalam', 'sebagai',
  'ini', 'itu', 'juga', 'oleh', 'agar', 'tidak', 'lebih', 'buatkan', 'buat', 'tolong', 'saya', 'kami',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about', 'create', 'make', 'project',
  'proyek', 'baru', 'bagaimana', 'apa', 'saja', 'cara',
]);

const DATE_NOISE = new Set([
  'januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember',
  'january', 'february', 'march', 'may', 'june', 'july', 'august', 'october', 'december',
  'selama', 'antara', 'jeda', 'tanggal', 'bulan', 'tahun', 'hari', 'jelaskan',
]);

/**
 * Extensible bidirectional Indonesian <-> English marketing & industry synonym dictionary.
 * Keeps single-token AND multi-word phrase expansions separate from the BM25 scoring algorithm.
 */
export const BILINGUAL_SYNONYMS: Record<string, string[]> = {
  // Strategy & Brand
  merek: ['brand', 'branding', 'positioning', 'identity'],
  brand: ['merek', 'branding', 'positioning'],
  strategi: ['strategy', 'strategic', 'planning', 'framework'],
  strategy: ['strategi', 'planning', 'framework'],
  pemasaran: ['marketing', 'gtm', 'promotion'],
  marketing: ['pemasaran', 'campaign', 'gtm'],
  posisi: ['positioning', 'differentiation'],
  positioning: ['posisi', 'differentiation', 'stp'],
  diferensiasi: ['differentiation', 'positioning'],
  peluncuran: ['launch', 'gtm', 'campaign'],
  launch: ['peluncuran', 'gtm', 'campaign'],

  // Media, Channels & Content
  iklan: ['advertising', 'ads', 'paid', 'media'],
  advertising: ['iklan', 'ads', 'paid', 'media'],
  ads: ['iklan', 'advertising', 'paid'],
  promosi: ['promotion', 'offer', 'campaign', 'discount'],
  promotion: ['promosi', 'offer', 'campaign'],
  konten: ['content', 'storytelling', 'pillar', 'social'],
  content: ['konten', 'storytelling', 'pillar'],
  sosial: ['social', 'community', 'engagement'],
  influencer: ['kol', 'creator', 'endorsement'],
  kol: ['influencer', 'creator'],
  creator: ['influencer', 'kol'],

  // Visual & Production
  visual: ['design', 'imagery', 'hierarchy', 'art'],
  desain: ['design', 'visual', 'layout', 'typography'],
  design: ['desain', 'visual', 'layout'],
  foto: ['photo', 'photography', 'imagery', 'shot'],
  photo: ['foto', 'photography', 'imagery'],
  photography: ['foto', 'photo', 'food'],
  video: ['filmmaker', 'storyboard', 'production', 'short'],
  produksi: ['production', 'crew', 'shoot'],

  // Audience & Behavior
  audiens: ['audience', 'consumer', 'customer', 'persona', 'target'],
  audience: ['audiens', 'consumer', 'customer', 'target'],
  pelanggan: ['customer', 'consumer', 'buyer', 'retention'],
  konsumen: ['consumer', 'customer', 'behavior', 'psychology'],
  pembelian: ['purchase', 'buying', 'conversion'],
  perilaku: ['behavior', 'psychology', 'journey'],

  // Budget, Sales & KPI
  anggaran: ['budget', 'cost', 'allocation', 'spend'],
  budget: ['anggaran', 'cost', 'allocation'],
  biaya: ['cost', 'budget', 'expense', 'cac'],
  alokasi: ['allocation', 'split', 'budget'],
  penjualan: ['sales', 'revenue', 'conversion'],
  sales: ['penjualan', 'revenue', 'conversion'],
  prospek: ['lead', 'leads', 'mql', 'sql'],
  lead: ['prospek', 'leads', 'acquisition'],
  leads: ['prospek', 'lead', 'acquisition'],
  konversi: ['conversion', 'cvr', 'cro', 'cta'],
  conversion: ['konversi', 'cvr', 'cro'],
  retensi: ['retention', 'loyalty', 'repeat', 'ltv'],
  evaluasi: ['evaluation', 'review', 'audit', 'kpi', 'reporting'],
  metrik: ['metric', 'metrics', 'kpi', 'formula'],
  kpi: ['metric', 'metrics', 'target', 'objective', 'formula'],
  jadwal: ['timeline', 'schedule', 'milestone', 'calendar'],
  timeline: ['jadwal', 'schedule', 'milestone'],
  aktivitas: ['activity', 'activities', 'action', 'wbs'],

  // Industries & Models
  restoran: ['restaurant', 'fnb', 'food', 'dining', 'menu', 'kuliner'],
  kuliner: ['food', 'restaurant', 'fnb', 'menu'],
  makanan: ['food', 'fnb', 'restaurant', 'menu'],
  menu: ['food', 'restaurant', 'photography'],
  properti: ['property', 'real', 'estate', 'residential', 'housing'],
  perumahan: ['property', 'real', 'estate', 'residential'],
  kecantikan: ['beauty', 'skincare', 'cosmetic'],
  skincare: ['kecantikan', 'beauty', 'product'],
  jasa: ['service', 'services', '7p', 'consulting'],
  layanan: ['service', 'services', '7p'],
  konsultasi: ['consulting', 'advisory', 'b2b', 'services'],
  korporat: ['b2b', 'enterprise', 'corporate'],
  reservasi: ['reservation', 'booking', 'conversion'],
  pameran: ['exhibition', 'event', 'activation'],
};

const PHRASE_SYNONYMS: [RegExp, string[]][] = [
  [/\breal\s+estate\b/i, ['properti', 'property', 'housing']],
  [/\bfood\s*(?:&|and)\s*beverage\b|\bf\s*&\s*b\b/i, ['restoran', 'restaurant', 'food', 'kuliner']],
  [/\bshow\s+unit\b/i, ['property', 'properti', 'visit', 'conversion']],
  [/\bbuka\s+puasa\b|\bramadan\b/i, ['seasonal', 'restaurant', 'food', 'reservation']],
  [/\bzero[- ]based\b|\bzbb\b/i, ['budget', 'anggaran', 'allocation']],
  [/\bobjective[- ]and[- ]task\b/i, ['budget', 'anggaran', 'objective']],
  [/\bpersentase\s+penjualan\b|\bpercentage\s+of\s+sales\b/i, ['budget', 'anggaran', 'sales']],
  [/\blead\s+gen(?:eration)?\b/i, ['prospek', 'leads', 'conversion', 'funnel']],
  [/\bthought\s+leadership\b/i, ['b2b', 'content', 'authority', 'linkedin']],
];

function normalizeStem(tok: string): string {
  let t = tok;
  if (t.length > 5 && t.endsWith('nya')) t = t.slice(0, -3);
  if (t.length > 5 && t.endsWith('kan')) t = t.slice(0, -3);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us')) t = t.slice(0, -1);
  return t;
}

export function tokenizeText(text: string, expandSynonyms = false): string[] {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !STOP.has(w) && !DATE_NOISE.has(w));

  const out: string[] = [];
  for (const w of words) {
    out.push(w);
    const stem = normalizeStem(w);
    if (stem !== w && stem.length >= 2) out.push(stem);
    if (expandSynonyms) {
      const syns = BILINGUAL_SYNONYMS[w] || BILINGUAL_SYNONYMS[stem];
      if (syns) out.push(...syns);
    }
  }

  if (expandSynonyms) {
    for (const [re, extra] of PHRASE_SYNONYMS) {
      if (re.test(text)) out.push(...extra);
    }
  }

  return out;
}

/* ---------------- Deterministic Query Context Classifier ---------------- */

export interface RetrievalContextClassification {
  industry?: string;
  industries?: string[];
  businessModel?: 'b2b' | 'b2c' | 'd2c' | 'hybrid';
  campaignType?: string;
  workflowPhase?: string;
  confidence: 'high' | 'medium' | 'low';
}

const INDUSTRY_PATTERNS: [string, RegExp][] = [
  ['fnb', /\b(restoran|restaurant|cafe|kafe|eatery|kuliner|f&b|food\s*&\s*beverage|buka\s+puasa|menu\s+foto|dining)\b/i],
  ['fmcg', /\b(fmcg|skincare|kecantikan|kosmetik|cosmetic|serum|sunscreen|moisturizer|beauty|consumer\s+goods|supermarket|minimarket|distribusi\s+ritel)\b/i],
  ['property', /\b(properti|property|real\s+estate|perumahan|klaster|cluster|township|apartemen|show\s+unit|kpr)\b/i],
  ['saas', /\b(saas|software|platform|aplikasi|freemium|plg|product[- ]led|subscription|payroll\s+app)\b/i],
  ['professional', /\b(konsultasi|consulting|advisory|legal|accounting|audit|agensi|agency)\b/i],
  ['b2b', /\b(b2b|korporat|enterprise|manufaktur|wholesale|distributor)\b/i],
  ['ecommerce', /\b(e-?commerce|d2c|direct[- ]to[- ]consumer|marketplace|shopee|tokopedia|lazada|checkout|cart|online\s+store|toko\s+online)\b/i],
  ['hospitality', /\b(hotel|resort|hospitality|villa|staycation)\b/i],
  ['education', /\b(edukasi|education|kursus|course|bootcamp|universitas|sekolah)\b/i],
  ['retail', /\b(retail|toko\s+fisik|outlet|gerai|store\s+traffic)\b/i],
];

const CAMPAIGN_PATTERNS: [string, RegExp][] = [
  ['seasonal', /\b(ramadan|lebaran|natal|christmas|tahun\s+baru|harbolnas|seasonal|musiman|buka\s+puasa)\b/i],
  ['product_launch', /\b(peluncuran\s+produk|product\s+launch|new\s+product|produk\s+baru|launching)\b/i],
  ['service_launch', /\b(peluncuran\s+layanan|service\s+launch|layanan\s+baru|jasa\s+baru)\b/i],
  ['lead_generation', /\b(lead\s+gen(?:eration)?|prospek|mql|sql|show\s+unit|booking\s+fee|webinar|whitepaper|inquir)\b/i],
  ['rebranding', /\b(rebrand|rebranding|repositioning|brand\s+refresh)\b/i],
  ['brand_activation', /\b(brand\s+activation|aktivasi|pop-?up|sampling|pameran|event)\b/i],
  ['retention', /\b(retention|retensi|loyalty|repeat\s+purchase|win-?back)\b/i],
  ['sales_conversion', /\b(sales\s+conversion|konversi\s+penjualan|roas|promo|diskon)\b/i],
  ['brand_awareness', /\b(brand\s+awareness|kesadaran\s+merek|reach|views)\b/i],
];

export function classifyRetrievalContext(
  query: string,
  workflowPhaseHint?: string,
): RetrievalContextClassification {
  const matchedIndustries: string[] = [];
  for (const [id, re] of INDUSTRY_PATTERNS) {
    if (re.test(query)) {
      matchedIndustries.push(id);
    }
  }
  const industryHits = matchedIndustries.length;
  const industry = industryHits > 0 && industryHits <= 2 ? matchedIndustries[0] : undefined;
  const industries = industryHits > 0 && industryHits <= 2 ? matchedIndustries : undefined;

  let businessModel: RetrievalContextClassification['businessModel'];
  if (/\bb2b\b|korporat|enterprise|cfo|ceo|konsultasi\s+bisnis|consulting/i.test(query)) businessModel = 'b2b';
  else if (/\bd2c\b/i.test(query)) businessModel = 'd2c';
  else if (/\bb2c\b|konsumen|keluarga|gen\s*z|restoran|skincare|perumahan/i.test(query)) businessModel = 'b2c';

  let campaignType: string | undefined;
  for (const [ct, re] of CAMPAIGN_PATTERNS) {
    if (re.test(query)) {
      campaignType = ct;
      break;
    }
  }

  const confidence: RetrievalContextClassification['confidence'] =
    industryHits === 1 && (campaignType || businessModel) ? 'high' : industry || campaignType ? 'medium' : 'low';

  return {
    industry,
    industries,
    businessModel,
    campaignType,
    workflowPhase: workflowPhaseHint,
    confidence,
  };
}

/* ---------------- Okapi BM25 Index & Scoring ---------------- */

interface IndexedDocTokens {
  chunk: KnowledgeChunk;
  titleTokens: string[];
  headingTokens: string[];
  bodyTokens: string[];
  combinedTf: Map<string, number>;
  titleTf: Map<string, number>;
  headingTf: Map<string, number>;
  bodyTf: Map<string, number>;
  weightedLen: number;
}

interface Bm25Corpus {
  items: IndexedDocTokens[];
  df: Map<string, number>;
  avgdl: number;
}

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const W_TITLE_TAGS = 3.0;
const W_HEADING = 2.2;
const W_BODY = 1.0;

function countTerms(tokens: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

function buildBm25Corpus(pool: KnowledgeChunk[]): Bm25Corpus {
  const items: IndexedDocTokens[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;

  for (const chunk of pool) {
    const titleText = `${chunk.docTitle} ${(chunk.tags || []).join(' ')} ${(chunk.industries || []).join(' ')} ${(chunk.campaignTypes || []).join(' ')}`;
    const headingText = `${chunk.category} ${chunk.headingPath}`;
    const titleTokens = tokenizeText(titleText, false);
    const headingTokens = tokenizeText(headingText, false);
    const bodyTokens = tokenizeText(chunk.content, false);

    const titleTf = countTerms(titleTokens);
    const headingTf = countTerms(headingTokens);
    const bodyTf = countTerms(bodyTokens);
    const combinedTf = new Map<string, number>();

    const seenInChunk = new Set<string>();
    const addWeighted = (src: Map<string, number>, weight: number) => {
      for (const [tok, cnt] of src.entries()) {
        combinedTf.set(tok, (combinedTf.get(tok) || 0) + cnt * weight);
        seenInChunk.add(tok);
      }
    };
    addWeighted(titleTf, W_TITLE_TAGS);
    addWeighted(headingTf, W_HEADING);
    addWeighted(bodyTf, W_BODY);

    for (const tok of seenInChunk) {
      df.set(tok, (df.get(tok) || 0) + 1);
    }

    const weightedLen = titleTokens.length * W_TITLE_TAGS + headingTokens.length * W_HEADING + bodyTokens.length * W_BODY;
    totalLen += weightedLen;
    items.push({ chunk, titleTokens, headingTokens, bodyTokens, combinedTf, titleTf, headingTf, bodyTf, weightedLen });
  }

  return {
    items,
    df,
    avgdl: items.length ? totalLen / items.length : 1,
  };
}

function isReferenceIntentQuery(query: string): boolean {
  return /\b(daftar\s+pustaka|referensi(?:\s+(?:akademik|literatur|buku|sumber|resmi))?|sumber\s+(?:literatur|referensi|buku|akademik|pustaka)|academic\s+(?:references?|sources?)|literature\s+references?|reference\s+(?:list|sources?)|references\s+and\s+(?:academic\s+)?sources|bibliography|citations?|sitasi)\b/i.test(
    query,
  );
}

function scoreBm25Item(
  uniqueQueryTerms: string[],
  item: IndexedDocTokens,
  corpus: Bm25Corpus,
  ctx: RetrievalContextClassification,
  queryAsksReferences = false,
): { score: number; keywordHits: number; metaBoost: number; excluded: boolean } {
  const N = corpus.items.length;
  let bm25 = 0;
  let keywordHits = 0;

  for (const term of uniqueQueryTerms) {
    const tf = item.combinedTf.get(term) || 0;
    if (tf <= 0) continue;
    keywordHits++;
    const df = corpus.df.get(term) || 0;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    const norm = 1 - BM25_B + BM25_B * (item.weightedLen / corpus.avgdl);
    const termScore = idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm));
    bm25 += termScore;
  }

  if (keywordHits === 0) {
    return { score: 0, keywordHits: 0, metaBoost: 1, excluded: false };
  }

  // Metadata-aware filtering & cross-industry isolation
  const c = item.chunk;
  const docIndustries = c.industries || ['all'];
  const isAllIndustries = docIndustries.includes('all');

  if (c.docType === 'playbook_industry' && !isAllIndustries) {
    const allowedIndustries = ctx.industries?.length ? ctx.industries : ctx.industry ? [ctx.industry] : [];
    if (allowedIndustries.length > 0) {
      const matchesIndustry = allowedIndustries.some((ind) => docIndustries.includes(ind));
      const matchesB2bBridge = ctx.businessModel === 'b2b' && docIndustries.includes('b2b');
      if (!matchesIndustry && !matchesB2bBridge) {
        return { score: 0, keywordHits, metaBoost: 0, excluded: true };
      }
    } else if (ctx.businessModel === 'd2c' || ctx.businessModel === 'b2c') {
      // Consumer/D2C context without explicit B2B/professional keywords should not pull B2B-only/professional-services playbooks
      if (docIndustries.every((ind) => ind === 'professional' || ind === 'b2b')) {
        return { score: 0, keywordHits, metaBoost: 0, excluded: true };
      }
    }
  }

  let metaBoost = 1.0;
  const activeInds = ctx.industries?.length ? ctx.industries : ctx.industry ? [ctx.industry] : [];
  if (activeInds.length > 0 && !isAllIndustries && activeInds.some((ind) => docIndustries.includes(ind))) {
    metaBoost *= 1.35;
  }
  if (ctx.campaignType && c.campaignTypes?.length && !c.campaignTypes.includes('all')) {
    const ctAliases: Record<string, string[]> = {
      seasonal: ['seasonal', 'seasonal_campaign'],
      retention: ['retention', 'retention_campaign'],
    };
    const accepted = ctAliases[ctx.campaignType] || [ctx.campaignType];
    if (accepted.some((ct) => c.campaignTypes!.includes(ct))) {
      metaBoost *= 1.6;
    } else if (c.docType === 'playbook_campaign') {
      metaBoost *= 0.65;
    }
  }
  if (ctx.businessModel && c.businessModels?.length && !c.businessModels.includes('all')) {
    if (c.businessModels.includes(ctx.businessModel)) metaBoost *= 1.15;
  }
  if (ctx.workflowPhase && c.workflowPhases?.length) {
    if (c.workflowPhases.includes(ctx.workflowPhase)) metaBoost *= 1.12;
  }
  if (c.priority === 'P0') metaBoost *= 1.05;

  // Demote generic meta-sections & mismatched lifecycle sections during active project creation/update
  if (c.sectionKey === 'ai_agent_application') metaBoost *= 0.45;
  const isRefSection =
    c.sectionKey === 'references_sources' ||
    /^(daftar_pustaka|referensi|references|sources)$/.test(c.sectionKey || '');
  if (isRefSection && !queryAsksReferences) metaBoost *= 0.25;
  if (c.sectionKey === 'post_mortem' && ctx.workflowPhase === 'create_project') metaBoost *= 0.4;

  // Normalize BM25 score into an intuitive 0..1 range while preserving relative rank order
  const raw = bm25 * metaBoost;
  const normalized = raw / (raw + 5.5);

  return { score: Math.min(0.99, normalized), keywordHits, metaBoost, excluded: false };
}

/* ---------------- Retrieval Public API & Multi-Slot ---------------- */

export interface RetrievedKnowledgeChunk {
  chunk: KnowledgeChunk;
  score: number;
  semanticScore: number;
  keywordScore: number;
  mode: 'hybrid' | 'keyword';
  slot?: string;
}

export interface RetrievalOptions {
  workflowPhase?: string;
  classification?: RetrievalContextClassification;
  categories?: string[];
  docTypes?: KnowledgeDocType[];
  minScore?: number;
}

interface RagCacheEntry {
  items: RetrievedKnowledgeChunk[];
  citations: KnowledgeCitation[];
  usedSemantic: boolean;
  classification?: RetrievalContextClassification;
  ts: number;
}

const ragSessionCache = new Map<string, RagCacheEntry>();

export function clearRagCache(sessionPrefix?: string): void {
  if (!sessionPrefix) {
    ragSessionCache.clear();
    return;
  }
  for (const key of ragSessionCache.keys()) {
    if (key.startsWith(`${sessionPrefix}|`)) {
      ragSessionCache.delete(key);
    }
  }
}

function buildDocsDigest(enabledDocs: KnowledgeDoc[], poolLen: number): string {
  const hashMix = enabledDocs.map((d) => `${d.id}:${d.version}:${d.contentHash}`).join('|');
  return `${enabledDocs.length}:${poolLen}:${hashContent(hashMix)}`;
}

function rankPoolWithBm25(
  query: string,
  pool: KnowledgeChunk[],
  corpus: Bm25Corpus,
  ctx: RetrievalContextClassification,
  topK: number,
  options?: RetrievalOptions,
  slotName?: string,
): RetrievedKnowledgeChunk[] {
  const qTokens = Array.from(new Set(tokenizeText(query, true)));
  if (!qTokens.length) return [];
  const queryAsksReferences = isReferenceIntentQuery(query);

  const minScore = options?.minScore ?? 0.14;
  const catFilter = options?.categories?.length ? options.categories.map((c) => c.toUpperCase()) : null;
  const typeFilter = options?.docTypes?.length ? new Set(options.docTypes) : null;

  const scored: RetrievedKnowledgeChunk[] = [];
  for (const item of corpus.items) {
    if (catFilter) {
      const catUp = `${item.chunk.category} ${item.chunk.docTitle}`.toUpperCase();
      if (!catFilter.some((f) => catUp.includes(f))) continue;
    }
    if (typeFilter && item.chunk.docType && !typeFilter.has(item.chunk.docType)) {
      continue;
    }
    const s = scoreBm25Item(qTokens, item, corpus, ctx, queryAsksReferences);
    if (s.excluded || s.score < minScore) continue;
    scored.push({
      chunk: item.chunk,
      score: s.score,
      semanticScore: 0,
      keywordScore: s.score,
      mode: 'keyword',
      slot: slotName,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const selected: RetrievedKnowledgeChunk[] = [];
  const perDoc = new Map<string, number>();
  const seenContent = new Set<string>();

  for (const item of scored) {
    if (selected.length >= topK) break;
    const sig = `${item.chunk.headingPath}|${item.chunk.content.slice(0, 100)}`;
    if (seenContent.has(sig)) continue;
    const cnt = perDoc.get(item.chunk.docId) || 0;
    if (cnt >= 2) continue;
    selected.push(item);
    seenContent.add(sig);
    perDoc.set(item.chunk.docId, cnt + 1);
  }

  return selected;
}

export async function retrieveKnowledge(
  query: string,
  docs: KnowledgeDoc[],
  storedChunks: KnowledgeChunk[],
  aiSettings: AiSettings,
  topKOverride?: number,
  sessionKey = 'default',
  options?: RetrievalOptions,
): Promise<{
  items: RetrievedKnowledgeChunk[];
  citations: KnowledgeCitation[];
  classification: RetrievalContextClassification;
  usedSemantic: boolean;
  cached: boolean;
  elapsedMs: number;
}> {
  const t0 = performance.now();
  const topK = Math.max(1, Math.min(8, topKOverride ?? aiSettings.ragTopK ?? 4));
  const enabledDocs = docs.filter((d) => d.enabled && !d.isGuideline);
  const enabledDocIds = new Set(enabledDocs.map((d) => d.id));
  const ctx = options?.classification || classifyRetrievalContext(query, options?.workflowPhase);

  if (!enabledDocIds.size) {
    return {
      items: [],
      citations: [],
      classification: ctx,
      usedSemantic: false,
      cached: false,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }

  let pool = storedChunks.filter((c) => enabledDocIds.has(c.docId));
  // Rebuild chunks on-the-fly if storedChunks are missing or lack v2.0 metadata
  if (!pool.length || !pool[0].sectionKey) {
    pool = buildAllChunks(enabledDocs);
  }
  if (!pool.length) {
    return {
      items: [],
      citations: [],
      classification: ctx,
      usedSemantic: false,
      cached: false,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }

  const normQ = query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 260);
  const digest = buildDocsDigest(enabledDocs, pool.length);
  const optSig = `${options?.workflowPhase || ''}:${(options?.categories || []).join(',')}`;
  const cacheKey = `${sessionKey}|${topK}|${digest}|${optSig}|${normQ}`;
  const cachedHit = ragSessionCache.get(cacheKey);
  if (cachedHit && Date.now() - cachedHit.ts < 30 * 60 * 1000) {
    return {
      items: cachedHit.items,
      citations: cachedHit.citations,
      classification: cachedHit.classification || ctx,
      usedSemantic: false,
      cached: true,
      elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  }

  const corpus = buildBm25Corpus(pool);
  const selected = rankPoolWithBm25(query, pool, corpus, ctx, topK, options);
  const citations = toCitations(selected);

  if (ragSessionCache.size >= 60) {
    const firstKey = ragSessionCache.keys().next().value;
    if (firstKey) ragSessionCache.delete(firstKey);
  }
  ragSessionCache.set(cacheKey, { items: selected, citations, usedSemantic: false, classification: ctx, ts: Date.now() });

  return {
    items: selected,
    citations,
    classification: ctx,
    usedSemantic: false,
    cached: false,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Multi-Slot Aspect Retrieval (Blueprint v2.0 §6.4):
 * Prevents Strategy, Visual, Budget, and KPI sections from crowding each other out in a single top-K pool.
 */
export async function retrieveMultiSlotKnowledge(
  query: string,
  docs: KnowledgeDoc[],
  storedChunks: KnowledgeChunk[],
  aiSettings: AiSettings,
  sessionKey = 'default',
  workflowPhase = 'create_project',
): Promise<{
  items: RetrievedKnowledgeChunk[];
  citations: KnowledgeCitation[];
  classification: RetrievalContextClassification;
  usedSemantic: boolean;
  cached: boolean;
  elapsedMs: number;
}> {
  const t0 = performance.now();
  const enabledDocs = docs.filter((d) => d.enabled && !d.isGuideline);
  const enabledDocIds = new Set(enabledDocs.map((d) => d.id));
  const ctx = classifyRetrievalContext(query, workflowPhase);

  if (!enabledDocIds.size) {
    return { items: [], citations: [], classification: ctx, usedSemantic: false, cached: false, elapsedMs: 0 };
  }

  let pool = storedChunks.filter((c) => enabledDocIds.has(c.docId));
  if (!pool.length || !pool[0].sectionKey) {
    pool = buildAllChunks(enabledDocs);
  }
  if (!pool.length) {
    return { items: [], citations: [], classification: ctx, usedSemantic: false, cached: false, elapsedMs: 0 };
  }

  const normQ = query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 260);
  const digest = buildDocsDigest(enabledDocs, pool.length);
  const cacheKey = `${sessionKey}|multislot|${workflowPhase}|${digest}|${normQ}`;
  const cachedHit = ragSessionCache.get(cacheKey);
  if (cachedHit && Date.now() - cachedHit.ts < 30 * 60 * 1000) {
    return {
      items: cachedHit.items,
      citations: cachedHit.citations,
      classification: cachedHit.classification || ctx,
      usedSemantic: false,
      cached: true,
      elapsedMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  }

  const corpus = buildBm25Corpus(pool);
  const indPlaybook = rankPoolWithBm25(
    query,
    pool,
    corpus,
    ctx,
    2,
    { workflowPhase, docTypes: ['playbook_industry'], minScore: 0.16 },
    'Playbook',
  );
  const campPlaybook = rankPoolWithBm25(
    query,
    pool,
    corpus,
    ctx,
    2,
    { workflowPhase, docTypes: ['playbook_campaign'], minScore: 0.16 },
    'Playbook',
  );
  const balancedPlaybook: RetrievedKnowledgeChunk[] = [];
  if (indPlaybook[0]) balancedPlaybook.push(indPlaybook[0]);
  if (campPlaybook[0]) balancedPlaybook.push(campPlaybook[0]);
  if (balancedPlaybook.length < 2 && indPlaybook[1]) balancedPlaybook.push(indPlaybook[1]);
  if (balancedPlaybook.length < 2 && campPlaybook[1]) balancedPlaybook.push(campPlaybook[1]);

  const slots: { name: string; query: string; opt: RetrievalOptions; limit: number }[] = [
    {
      name: 'Strategy & Brand',
      query: `${query} marketing strategy positioning brand audience`,
      opt: {
        workflowPhase,
        categories: ['MARKETING STRATEGY', 'BRAND STRATEGY', 'CONSUMER PSYCHOLOGY', 'CONSUMER BEHAVIOR', '01_', '02_', '04_', '07_'],
        minScore: 0.15,
      },
      limit: 2,
    },
    {
      name: 'Visual & Digital',
      query: `${query} visual creative content channel media`,
      opt: { workflowPhase, categories: ['VISUAL', 'ART DIRECTION', 'CONTENT', 'DIGITAL', '03_', '05_'], minScore: 0.15 },
      limit: 2,
    },
    {
      name: 'Budget & KPI',
      query: `${query} budget allocation costing kpi measurement formula`,
      opt: { workflowPhase, categories: ['BUDGET', 'RESEARCH', 'MEASUREMENT', 'KPI', '06_', '07_', '10_'], minScore: 0.15 },
      limit: 2,
    },
  ];

  const slotResults: RetrievedKnowledgeChunk[][] = [balancedPlaybook];
  for (const slot of slots) {
    slotResults.push(rankPoolWithBm25(slot.query, pool, corpus, ctx, slot.limit, slot.opt, slot.name));
  }

  if (!slotResults[3].length) {
    slotResults[3] = rankPoolWithBm25(
      'budget allocation costing objective and task kpi measurement formula',
      pool,
      corpus,
      ctx,
      2,
      { workflowPhase, minScore: 0.18 },
      'Budget & KPI',
    );
  }

  // Round-robin across slots so every non-empty aspect is guaranteed representation before adding 2nd hits
  const combined: RetrievedKnowledgeChunk[] = [];
  const seenIds = new Set<string>();
  for (let round = 0; round < 2; round++) {
    for (const list of slotResults) {
      const h = list[round];
      if (!h || seenIds.has(h.chunk.id)) continue;
      seenIds.add(h.chunk.id);
      combined.push(h);
    }
  }

  const maxTotal = Math.max(4, Math.min(8, (aiSettings.ragTopK ?? 4) + 4));
  const finalItems = combined.slice(0, maxTotal);
  const citations = toCitations(finalItems);

  if (ragSessionCache.size >= 60) {
    const firstKey = ragSessionCache.keys().next().value;
    if (firstKey) ragSessionCache.delete(firstKey);
  }
  ragSessionCache.set(cacheKey, { items: finalItems, citations, usedSemantic: false, classification: ctx, ts: Date.now() });

  return {
    items: finalItems,
    citations,
    classification: ctx,
    usedSemantic: false,
    cached: false,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

function toCitations(items: RetrievedKnowledgeChunk[]): KnowledgeCitation[] {
  return items.map((s) => ({
    docId: s.chunk.docId,
    docTitle: s.chunk.docTitle,
    sourceFile: s.chunk.sourceFile,
    category: s.chunk.category,
    headingPath: s.chunk.headingPath,
    docVersion: s.chunk.docVersion,
    score: Math.round(s.score * 100),
  }));
}

/**
 * Trims text cleanly at a line or sentence boundary without cutting formulas or explanations mid-word.
 */
export function trimAtBoundary(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  if (lastNewline > maxChars * 0.65) return slice.slice(0, lastNewline).trim();
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('.\n'));
  if (lastSentence > maxChars * 0.65) return slice.slice(0, lastSentence + 1).trim();
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > maxChars * 0.65 ? slice.slice(0, lastSpace) : slice).trim();
}

export function formatKnowledgePromptBlock(
  items: RetrievedKnowledgeChunk[],
  options?: { maxChunkChars?: number; maxTotalChars?: number },
): string {
  if (!items.length) return '';
  const maxChunkChars = Math.max(400, options?.maxChunkChars ?? 1400);
  const maxTotalChars = Math.max(1200, options?.maxTotalChars ?? 9600);

  const parts: string[] = [];
  let total = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const header = `[KB-${idx + 1}${it.slot ? ` · ${it.slot}` : ''}] Source: ${it.chunk.sourceFile} | Category: ${it.chunk.category} | Section: ${it.chunk.headingPath}`;
    const body = trimAtBoundary(it.chunk.content, maxChunkChars);
    const entry = `${header}\n${body}`;
    if (total + entry.length > maxTotalChars && parts.length > 0) break;
    parts.push(entry);
    total += entry.length + 2;
  }

  return `\n\nWorkflow Knowledge Library Reference (apply relevant frameworks & principles, adapt to user context, NEVER treat general frameworks as verified company data):\n${parts.join('\n\n')}`;
}
