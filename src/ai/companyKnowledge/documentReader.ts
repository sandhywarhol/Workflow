/**
 * Phase D3.1 — Original Document Reader & Extracted Text Reader Model
 *
 * Pure, deterministic, read-only utilities for reading uploaded Company Knowledge documents
 * in full without depending on Gemini summaries:
 * - Preserves `rawText` and `extractedSections[]` verbatim (ZERO mutation).
 * - Honestly indicates `readingMode: 'extracted_text'` & `hasOriginalBinary: false`
 *   (binary file storage is intentionally deferred to a separate namespace in a future phase
 *   to avoid bloating the primary `creative-workflow-company-knowledge-v1` IndexedDB store).
 * - Supports Page / Heading / Sheet / Section navigation, Markdown table rendering,
 *   in-document search, unreadable location surfacing, and Click-to-Source resolution.
 * - Enforces strict `companyId` isolation.
 */
import type {
  CompanyDataScope,
  CompanyDocument,
  CompanyEntityRole,
  CompanyEntityType,
  CompanyKnowledgeState,
  CompanyVerificationStatus,
  DocumentUnreadableLocation,
} from './types';

export type ReaderSectionKind = 'page' | 'sheet' | 'section';

export interface DocumentReaderSection {
  index: number;
  id: string;
  location: string;
  heading: string;
  kind: ReaderSectionKind;
  text: string;
  charCount: number;
}

export interface DocumentReaderModel {
  documentId: string;
  companyId: string;
  title: string;
  fileName: string;
  format: CompanyDocument['format'];
  uploadedAt: string;
  lastProcessedAt?: string;
  sizeBytes?: number;
  status: CompanyVerificationStatus;
  ingestionStatus: CompanyDocument['ingestionStatus'];
  /** Honest disclosure: original binary bytes are not persisted in primary IndexedDB */
  hasOriginalBinary: boolean;
  readingMode: 'extracted_text';
  totalChars: number;
  completenessPercent: number | null;
  sections: DocumentReaderSection[];
  unreadableLocations: DocumentUnreadableLocation[];
  warnings: string[];
  errors: string[];
  hasReadableContent: boolean;
}

export type ReaderContentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] };

export interface DocumentSearchHit {
  sectionIndex: number;
  sectionId: string;
  location: string;
  heading: string;
  matchCount: number;
  snippet: string;
}

export interface DocumentSearchResult {
  query: string;
  totalMatches: number;
  hits: DocumentSearchHit[];
}

export interface SourceLocationResolution {
  matched: boolean;
  sectionIndex?: number;
  sectionId?: string;
  matchedBy?: 'exact_location' | 'exact_heading' | 'partial_location' | 'excerpt_match';
  /** Original reported location from provenance (never fabricated) */
  reportedLocation: string;
  note?: string;
}

export interface DocumentLinkedRecordSummary {
  id: string;
  entityType: CompanyEntityType;
  label: string;
  summary: string;
  status: CompanyVerificationStatus;
  entityRole: CompanyEntityRole;
  dataScope: CompanyDataScope;
  subjectCompanyName?: string;
  contextCategory?: string;
  documentId?: string;
  documentName?: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
  extractedAt?: string;
}

function normalizeMatchStr(s: string | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifySectionKind(location: string, format: CompanyDocument['format']): ReaderSectionKind {
  if (/^page\s+\d+/i.test(location) || format === 'pdf') return 'page';
  if (/^sheet:/i.test(location) || format === 'xlsx') return 'sheet';
  return 'section';
}

/**
 * Builds a deterministic read-only reader model from a persisted `CompanyDocument`.
 * Never mutates `doc`, `doc.rawText`, or `doc.extractedSections`.
 */
export function buildDocumentReaderModel(doc: CompanyDocument): DocumentReaderModel {
  const sections: DocumentReaderSection[] = [];
  const rawSections = Array.isArray(doc.extractedSections) ? doc.extractedSections : [];

  if (rawSections.length > 0) {
    rawSections.forEach((sec, idx) => {
      const location = (sec.location || sec.heading || `Section ${idx + 1}`).trim();
      const heading = (sec.heading || location).trim();
      const text = String(sec.text || '');
      sections.push({
        index: idx,
        id: `doc-sec-${idx}`,
        location,
        heading,
        kind: classifySectionKind(location, doc.format),
        text,
        charCount: text.length,
      });
    });
  } else if (doc.rawText && doc.rawText.trim()) {
    const text = doc.rawText;
    sections.push({
      index: 0,
      id: 'doc-sec-0',
      location: 'Full Document',
      heading: doc.title || doc.fileName,
      kind: 'section',
      text,
      charCount: text.length,
    });
  }

  const pc = doc.processingCompleteness;
  const completenessPercent =
    pc && pc.totalSections > 0
      ? Math.min(100, Math.round((pc.processedSections / pc.totalSections) * 100))
      : doc.ingestionStatus === 'indexed' || doc.ingestionStatus === 'processed'
        ? 100
        : null;

  const totalChars = doc.rawText
    ? doc.rawText.length
    : sections.reduce((sum, s) => sum + s.charCount, 0);

  return {
    documentId: doc.id,
    companyId: doc.companyId,
    title: doc.title || doc.fileName,
    fileName: doc.fileName,
    format: doc.format,
    uploadedAt: doc.createdAt,
    lastProcessedAt: doc.lastProcessedAt,
    sizeBytes: doc.sizeBytes,
    status: doc.status,
    ingestionStatus: doc.ingestionStatus,
    hasOriginalBinary: false,
    readingMode: 'extracted_text',
    totalChars,
    completenessPercent,
    sections,
    unreadableLocations: Array.isArray(doc.unreadableLocations) ? [...doc.unreadableLocations] : [],
    warnings: Array.isArray(doc.warnings) ? [...doc.warnings] : [],
    errors: Array.isArray(doc.errors) ? [...doc.errors] : [],
    hasReadableContent: sections.some((s) => s.text.trim().length > 0),
  };
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

function isMarkdownSeparatorRow(line: string): boolean {
  const cells = splitMarkdownTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/**
 * Parses a section's extracted text into structured paragraphs, bullet lists, and HTML-ready tables
 * while preserving 100% of source cell/line text verbatim.
 */
export function parseReaderBlocks(sectionText: string): ReaderContentBlock[] {
  const lines = String(sectionText || '').split('\n');
  const blocks: ReaderContentBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown pipe table (2+ consecutive pipe lines)
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      if (tableLines.length >= 2) {
        const firstCells = splitMarkdownTableRow(tableLines[0]);
        const hasSep = isMarkdownSeparatorRow(tableLines[1]);
        const dataLines = hasSep ? tableLines.slice(2) : tableLines.slice(1);
        const rows = dataLines
          .filter((l) => !isMarkdownSeparatorRow(l))
          .map(splitMarkdownTableRow);
        blocks.push({ type: 'table', headers: firstCells, rows });
        continue;
      }
      // Single pipe line falls through as paragraph
      blocks.push({ type: 'paragraph', text: tableLines[0] });
      continue;
    }

    // Bullet or numbered list block
    if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^(?:[-*•]|\d+[.)])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim());
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph block (accumulate consecutive non-blank, non-table, non-list lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !(lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|') && lines[i].trim().length > 2) &&
      !/^(?:[-*•]|\d+[.)])\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

/** Case-insensitive in-document full-text search across all sections. */
export function searchWithinDocument(model: DocumentReaderModel, query: string): DocumentSearchResult {
  const q = String(query || '').trim();
  if (!q) return { query: '', totalMatches: 0, hits: [] };

  const qLower = q.toLowerCase();
  const hits: DocumentSearchHit[] = [];
  let totalMatches = 0;

  for (const sec of model.sections) {
    const haystack = `${sec.heading}\n${sec.text}`;
    const hayLower = haystack.toLowerCase();
    let idx = hayLower.indexOf(qLower);
    if (idx === -1) continue;

    let count = 0;
    const firstIdx = idx;
    while (idx !== -1) {
      count += 1;
      idx = hayLower.indexOf(qLower, idx + qLower.length);
    }
    totalMatches += count;

    const start = Math.max(0, firstIdx - 48);
    const end = Math.min(haystack.length, firstIdx + q.length + 72);
    const snippet =
      (start > 0 ? '…' : '') +
      haystack.slice(start, end).replace(/\s+/g, ' ').trim() +
      (end < haystack.length ? '…' : '');

    hits.push({
      sectionIndex: sec.index,
      sectionId: sec.id,
      location: sec.location,
      heading: sec.heading,
      matchCount: count,
      snippet,
    });
  }

  return { query: q, totalMatches, hits };
}

/**
 * Deterministic Click-to-Source resolver: maps a provenance `sourceLocation` / `sourceExcerpt`
 * to the exact section or page in the document.
 * If location is not precise or cannot be matched, returns `matched: false` with the reported
 * location text — NEVER fabricates a page number or section index.
 */
export function resolveSourceLocationTarget(
  doc: CompanyDocument,
  sourceLocation?: string,
  sourceExcerpt?: string,
): SourceLocationResolution {
  const model = buildDocumentReaderModel(doc);
  const reportedLocation = String(sourceLocation || '').trim() || 'Location not specified in provenance';

  if (model.sections.length === 0) {
    return {
      matched: false,
      reportedLocation,
      note: 'Document has no readable sections to navigate to.',
    };
  }

  const normLoc = normalizeMatchStr(sourceLocation);

  // 1. Exact location match
  if (normLoc) {
    const exactLoc = model.sections.find((s) => normalizeMatchStr(s.location) === normLoc);
    if (exactLoc) {
      return {
        matched: true,
        sectionIndex: exactLoc.index,
        sectionId: exactLoc.id,
        matchedBy: 'exact_location',
        reportedLocation,
      };
    }

    // 2. Exact heading match
    const exactHead = model.sections.find((s) => normalizeMatchStr(s.heading) === normLoc);
    if (exactHead) {
      return {
        matched: true,
        sectionIndex: exactHead.index,
        sectionId: exactHead.id,
        matchedBy: 'exact_heading',
        reportedLocation,
      };
    }

    // 3. Partial location/heading match (e.g. "Section 5" <-> "Section: 5. PT Mantra Aji Logistik", "Page 2" <-> "Page 2")
    const strippedLoc = normLoc.replace(/^(?:section|bagian|sheet|page|halaman)\s+/, '').trim();
    const partial = model.sections.find((s) => {
      const sLoc = normalizeMatchStr(s.location);
      const sHead = normalizeMatchStr(s.heading);
      if (sLoc.includes(normLoc) || normLoc.includes(sLoc)) return true;
      if (strippedLoc.length >= 2 && (sHead === strippedLoc || sHead.startsWith(`${strippedLoc} `) || sHead.includes(strippedLoc))) {
        return true;
      }
      return false;
    });
    if (partial) {
      return {
        matched: true,
        sectionIndex: partial.index,
        sectionId: partial.id,
        matchedBy: 'partial_location',
        reportedLocation,
      };
    }
  }

  // 4. Excerpt substring fallback (first ~60 normalized chars of sourceExcerpt)
  const normEx = normalizeMatchStr(sourceExcerpt);
  if (normEx.length >= 16) {
    const probe = normEx.slice(0, 64);
    const byExcerpt = model.sections.find((s) => normalizeMatchStr(s.text).includes(probe));
    if (byExcerpt) {
      return {
        matched: true,
        sectionIndex: byExcerpt.index,
        sectionId: byExcerpt.id,
        matchedBy: 'excerpt_match',
        reportedLocation,
      };
    }
  }

  return {
    matched: false,
    reportedLocation,
    note: 'Exact section/page could not be matched automatically; showing full document with original provenance note.',
  };
}

/** Strictly company-scoped document list for the Document Library sidebar. */
export function listCompanyDocumentsForReader(
  state: CompanyKnowledgeState,
  companyId: string,
  searchQuery?: string,
): CompanyDocument[] {
  const q = String(searchQuery || '').trim().toLowerCase();
  return (state.documents || [])
    .filter((d) => d.companyId === companyId)
    .filter((d) => {
      if (!q) return true;
      return (
        (d.fileName || '').toLowerCase().includes(q) ||
        (d.title || '').toLowerCase().includes(q) ||
        (d.format || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/**
 * Returns all extracted Company Knowledge records strictly scoped to `(companyId, documentId)`
 * for the Extracted Records Side Panel.
 */
export function getExtractedRecordsForDocument(
  state: CompanyKnowledgeState,
  companyId: string,
  documentId: string,
): DocumentLinkedRecordSummary[] {
  const out: DocumentLinkedRecordSummary[] = [];

  const pushRec = (rec: any, label: string, summary: string) => {
    if (!rec || rec.companyId !== companyId) return;
    const linked =
      rec.documentId === documentId ||
      (Array.isArray(rec.additionalSourceIds) && rec.additionalSourceIds.includes(documentId));
    if (!linked) return;
    out.push({
      id: rec.id,
      entityType: rec.entityType,
      label: label || rec.entityType,
      summary: summary || '',
      status: rec.status || 'needs_review',
      entityRole: rec.entityRole || 'primary',
      dataScope: rec.dataScope || 'internal',
      subjectCompanyName: rec.subjectCompanyName,
      contextCategory: rec.contextCategory,
      documentId: rec.documentId,
      documentName: rec.documentName,
      sourceLocation: rec.sourceLocation,
      sourceExcerpt: rec.sourceExcerpt,
      extractedAt: rec.extractedAt,
    });
  };

  for (const r of state.companyProfiles || []) pushRec(r, r.name, r.businessModel || r.description || '');
  for (const r of state.brands || []) pushRec(r, r.name, r.tagline || r.description || '');
  for (const r of state.brandGuidelines || []) pushRec(r, r.title, r.description || '');
  for (const r of state.products || []) pushRec(r, r.name, [r.category, r.priceRange, r.description].filter(Boolean).join(' · '));
  for (const r of state.services || []) pushRec(r, r.name, r.description || '');
  for (const r of state.departments || []) pushRec(r, r.name, r.description || '');
  for (const r of state.positions || []) pushRec(r, r.title, r.description || '');
  for (const r of state.reportingRelationships || []) pushRec(r, `${r.subordinatePositionId} → ${r.managerPositionId}`, r.relationType || '');
  for (const r of state.members || []) pushRec(r, r.name, r.role || r.description || '');
  for (const r of state.memberAssignments || []) pushRec(r, `${r.memberId} → ${r.positionId}`, r.assignmentType || '');
  for (const r of state.authorityRules || []) pushRec(r, r.title, r.scope || r.description || '');
  for (const r of state.sops || []) pushRec(r, r.title, r.purpose || r.description || '');
  for (const r of state.policies || []) pushRec(r, r.policyCode ? `${r.policyCode} — ${r.title}` : r.title, r.enforcementNotes || r.description || '');
  for (const r of state.approvalWorkflows || []) pushRec(r, r.title, r.scope || r.description || '');
  for (const r of state.customerSegments || []) pushRec(r, r.name, r.description || '');
  for (const r of state.competitors || []) pushRec(r, r.name, r.description || '');
  for (const r of state.businessObjectives || []) pushRec(r, r.title, r.description || '');
  for (const r of state.businessStrategies || []) pushRec(r, r.title, r.description || '');
  for (const r of state.businessMetrics || []) pushRec(r, r.name, r.description || '');
  for (const r of state.performanceRecords || []) pushRec(r, r.metric, `${r.value} ${r.unit} (${r.periodStart} → ${r.periodEnd})`);
  for (const r of state.documentFindings || []) pushRec(r, r.title, r.summary || r.description || '');

  return out;
}
