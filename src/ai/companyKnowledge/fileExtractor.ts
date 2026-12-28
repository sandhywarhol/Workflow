/**
 * Local-First Company Knowledge File Validator & Text Extractor
 *
 * Strictly local processing (zero external document APIs, zero Ollama):
 * - DOCX: JSZip + XML structural parser preserving headings, paragraphs, and tables
 * - XLSX: SheetJS (`xlsx`) preserving every sheet name and row/column values
 * - PDF:  pdfjs-dist page-by-page extractor preserving page references
 * - TXT / MD / CSV: UTF-8 decoder with section splitting
 */
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { CompanyDocumentFormat, DocumentUnreadableLocation, ExtractedDocumentSection } from './types';

export const SUPPORTED_UPLOAD_FORMATS: CompanyDocumentFormat[] = ['pdf', 'docx', 'xlsx', 'txt', 'md', 'csv'];
export const MAX_DOCUMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

export interface FileValidationResult {
  ok: boolean;
  format?: CompanyDocumentFormat;
  error?: string;
  warnings: string[];
}

export interface DocumentExtractionResult {
  ok: boolean;
  format: CompanyDocumentFormat;
  rawText: string;
  sections: ExtractedDocumentSection[];
  /** Phase D3.1: Pages, sheets, or sections that contained no readable text or failed extraction */
  unreadableLocations: DocumentUnreadableLocation[];
  contentHash: string;
  charCount: number;
  warnings: string[];
  error?: string;
}

export function detectDocumentFormat(fileName: string, mimeType?: string): CompanyDocumentFormat | undefined {
  const ext = (fileName.split('.').pop() || '').trim().toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
  if (ext === 'txt') return 'txt';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'csv') return 'csv';

  const mime = (mimeType || '').toLowerCase();
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')) return 'xlsx';
  if (mime.includes('csv')) return 'csv';
  if (mime.includes('markdown')) return 'md';
  if (mime.includes('text/plain')) return 'txt';
  return undefined;
}

export function validateUploadFile(file: { name: string; size: number; type?: string }): FileValidationResult {
  const warnings: string[] = [];
  if (!file.name || !file.name.trim()) {
    return { ok: false, error: 'File name is empty.', warnings };
  }
  const format = detectDocumentFormat(file.name, file.type);
  if (!format || !SUPPORTED_UPLOAD_FORMATS.includes(format)) {
    return {
      ok: false,
      error: `Unsupported file format for "${file.name}". Supported formats: PDF, DOCX, XLSX, TXT, MD, CSV.`,
      warnings,
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: `File "${file.name}" is empty (0 bytes).`, warnings };
  }
  if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
    return {
      ok: false,
      error: `File "${file.name}" exceeds the 25 MB local processing limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
      warnings,
    };
  }
  if (file.size > 8 * 1024 * 1024) {
    warnings.push('Large document (>8 MB): extraction and semantic analysis may take longer.');
  }
  return { ok: true, format, warnings };
}

/** Deterministic content hash (works identically in Browser, Electron renderer, and Node.js). */
export function computeDeterministicHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}-${input.length.toString(16)}`;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function extractParagraphText(pXml: string): string {
  const tokens: string[] = [];
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pXml)) !== null) {
    if (m[1] !== undefined) tokens.push(decodeXmlEntities(m[1]));
    else if (m[0].startsWith('<w:tab')) tokens.push('\t');
    else tokens.push('\n');
  }
  return tokens.join('').replace(/[ \t]+/g, ' ').trim();
}

function isHeadingParagraph(pXml: string, text: string): boolean {
  if (!text || text.length > 140) return false;
  if (/<w:pStyle\b[^>]*w:val="(?:Heading\d|Title|Subtitle|TOC\s*Heading)"/i.test(pXml)) return true;
  if (/^\d+(?:\.\d+)*\.?\s+[A-Z]/.test(text) && text.length <= 90) return true;
  return false;
}

function extractTableMarkdown(tblXml: string): string {
  const rows: string[][] = [];
  const rowMatches = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
  for (const rXml of rowMatches) {
    const cells: string[] = [];
    const cellMatches = rXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
    for (const cXml of cellMatches) {
      const pMatches = cXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      const cellText = pMatches
        .map(extractParagraphText)
        .filter(Boolean)
        .join(' ')
        .replace(/\|/g, '\\|')
        .trim();
      cells.push(cellText);
    }
    if (cells.some(Boolean)) rows.push(cells);
  }
  if (rows.length === 0) return '';
  const maxCols = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => {
    const copy = [...r];
    while (copy.length < maxCols) copy.push('');
    return `| ${copy.join(' | ')} |`;
  });
  if (padded.length >= 2) {
    const sep = `| ${Array(maxCols).fill('---').join(' | ')} |`;
    return [padded[0], sep, ...padded.slice(1)].join('\n');
  }
  return padded.join('\n');
}

/** Extracts structured sections (headings, paragraphs, and tables in exact order) from a DOCX buffer. */
async function extractDocx(bytes: Uint8Array): Promise<{ rawText: string; sections: ExtractedDocumentSection[]; warnings: string[] }> {
  const warnings: string[] = [];
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX archive: word/document.xml not found.');
  }
  const xml = await docFile.async('string');
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  // Walk top-level <w:p> and <w:tbl> blocks in exact document order
  const sections: ExtractedDocumentSection[] = [];
  let curHeading = 'Document Overview';
  let curLines: string[] = [];

  const flushSection = () => {
    const text = curLines.join('\n').trim();
    if (text) {
      sections.push({
        location: `Section: ${curHeading}`,
        heading: curHeading,
        text,
      });
    }
    curLines = [];
  };

  let pos = 0;
  while (pos < bodyXml.length) {
    const nextP = bodyXml.indexOf('<w:p', pos);
    const nextTbl = bodyXml.indexOf('<w:tbl', pos);
    if (nextP === -1 && nextTbl === -1) break;

    const isTbl = nextTbl !== -1 && (nextP === -1 || nextTbl < nextP);
    if (isTbl) {
      // Handle nested tables cleanly by counting depth
      let depth = 0;
      let cursor = nextTbl;
      let endIdx = -1;
      while (cursor < bodyXml.length) {
        const openIdx = bodyXml.indexOf('<w:tbl', cursor);
        const closeIdx = bodyXml.indexOf('</w:tbl>', cursor);
        if (closeIdx === -1) break;
        if (openIdx !== -1 && openIdx < closeIdx) {
          // Ensure it's <w:tbl> or <w:tbl ...>, not <w:tblPr> or <w:tblGrid>
          const chAfter = bodyXml[openIdx + 6];
          if (chAfter === '>' || chAfter === ' ') depth += 1;
          cursor = openIdx + 6;
        } else {
          depth -= 1;
          cursor = closeIdx + 8;
          if (depth <= 0) {
            endIdx = cursor;
            break;
          }
        }
      }
      if (endIdx === -1) break;
      const tblXml = bodyXml.slice(nextTbl, endIdx);
      const mdTbl = extractTableMarkdown(tblXml);
      if (mdTbl) curLines.push(mdTbl);
      pos = endIdx;
    } else {
      const chAfter = bodyXml[nextP + 4];
      if (chAfter !== '>' && chAfter !== ' ') {
        pos = nextP + 4;
        continue;
      }
      const endP = bodyXml.indexOf('</w:p>', nextP);
      if (endP === -1) break;
      const pXml = bodyXml.slice(nextP, endP + 6);
      const pText = extractParagraphText(pXml);
      if (pText) {
        if (isHeadingParagraph(pXml, pText)) {
          flushSection();
          curHeading = pText;
        } else {
          curLines.push(pText);
        }
      }
      pos = endP + 6;
    }
  }
  flushSection();

  if (sections.length === 0) {
    warnings.push('No readable text blocks found in DOCX body.');
  }
  const rawText = sections.map((s) => `## ${s.heading}\n${s.text}`).join('\n\n');
  return { rawText, sections, warnings };
}

/** Extracts sheet-by-sheet tabular data from XLSX/XLS workbooks. */
function extractXlsx(bytes: Uint8Array): {
  rawText: string;
  sections: ExtractedDocumentSection[];
  unreadableLocations: DocumentUnreadableLocation[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const unreadableLocations: DocumentUnreadableLocation[] = [];
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  const sections: ExtractedDocumentSection[] = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) {
      unreadableLocations.push({ location: `Sheet: ${sheetName}`, reason: 'Worksheet could not be read.' });
      continue;
    }
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' });
    const nonEmpty = rows.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim().length > 0));
    if (nonEmpty.length === 0) {
      unreadableLocations.push({
        location: `Sheet: ${sheetName}`,
        reason: 'Worksheet contains no non-empty cells.',
      });
      continue;
    }
    const lines = nonEmpty.map((r) =>
      `| ${r.map((cell) => String(cell ?? '').replace(/\|/g, '\\|').trim()).join(' | ')} |`,
    );
    sections.push({
      location: `Sheet: ${sheetName}`,
      heading: sheetName,
      text: lines.join('\n'),
    });
  }
  if (sections.length === 0) {
    warnings.push('No non-empty worksheets found in workbook.');
  }
  const rawText = sections.map((s) => `## Sheet: ${s.heading}\n${s.text}`).join('\n\n');
  return { rawText, sections, unreadableLocations, warnings };
}

/** Extracts page-by-page text from PDF buffers using pdfjs-dist locally. */
async function extractPdf(bytes: Uint8Array): Promise<{
  rawText: string;
  sections: ExtractedDocumentSection[];
  unreadableLocations: DocumentUnreadableLocation[];
  warnings: string[];
}> {
  const warnings: string[] = [];
  const unreadableLocations: DocumentUnreadableLocation[] = [];
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
  });
  const pdf = await loadingTask.promise;
  const sections: ExtractedDocumentSection[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    try {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      for (const item of content.items as Array<{ str?: string; hasEOL?: boolean }>) {
        if (typeof item.str === 'string') {
          currentLine += item.str;
          if (item.hasEOL) {
            if (currentLine.trim()) lines.push(currentLine.trim());
            currentLine = '';
          } else {
            currentLine += ' ';
          }
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      const pageText = lines.join('\n').replace(/[ \t]+/g, ' ').trim();
      if (pageText) {
        sections.push({
          location: `Page ${pageNum}`,
          heading: `Page ${pageNum}`,
          text: pageText,
        });
      } else {
        unreadableLocations.push({
          location: `Page ${pageNum}`,
          reason: 'No extractable text layer on this page (blank or scanned image-only page).',
        });
      }
    } catch (pageErr) {
      unreadableLocations.push({
        location: `Page ${pageNum}`,
        reason: pageErr instanceof Error ? pageErr.message : 'Page text extraction failed.',
      });
    }
  }
  if (sections.length === 0) {
    warnings.push('PDF appears to contain no extractable text layer (may be scanned image-only PDF).');
  } else if (unreadableLocations.length > 0) {
    warnings.push(
      `${unreadableLocations.length} PDF page(s) had no extractable text layer (${unreadableLocations.map((u) => u.location).join(', ')}).`,
    );
  }
  const rawText = sections.map((s) => `## ${s.location}\n${s.text}`).join('\n\n');
  return { rawText, sections, unreadableLocations, warnings };
}

/** Extracts structured sections from TXT / MD / CSV buffers. */
function extractPlainText(
  bytes: Uint8Array,
  format: 'txt' | 'md' | 'csv',
): { rawText: string; sections: ExtractedDocumentSection[]; warnings: string[] } {
  const warnings: string[] = [];
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\r\n/g, '\n').trim();
  if (!raw) {
    warnings.push('Document contains no text.');
    return { rawText: '', sections: [], warnings };
  }
  const sections: ExtractedDocumentSection[] = [];
  if (format === 'md') {
    const parts = raw.split(/\n(?=#{1,3}\s+)/);
    parts.forEach((part, idx) => {
      const lines = part.split('\n');
      const headingMatch = lines[0]?.match(/^#{1,3}\s+(.+)$/);
      const heading = headingMatch ? headingMatch[1].trim() : `Section ${idx + 1}`;
      const body = headingMatch ? lines.slice(1).join('\n').trim() : part.trim();
      if (body || heading) {
        sections.push({ location: `Section: ${heading}`, heading, text: body || heading });
      }
    });
  } else {
    // Split into clean ~2500-char logical chunks by paragraph/line boundaries
    const lines = raw.split('\n');
    let buf: string[] = [];
    let len = 0;
    let secIdx = 1;
    for (const line of lines) {
      if (len + line.length > 2500 && buf.length > 0) {
        sections.push({
          location: format === 'csv' ? `Rows Block ${secIdx}` : `Section ${secIdx}`,
          heading: format === 'csv' ? `CSV Block ${secIdx}` : `Section ${secIdx}`,
          text: buf.join('\n').trim(),
        });
        buf = [];
        len = 0;
        secIdx += 1;
      }
      buf.push(line);
      len += line.length + 1;
    }
    if (buf.length > 0) {
      sections.push({
        location: format === 'csv' ? `Rows Block ${secIdx}` : `Section ${secIdx}`,
        heading: format === 'csv' ? `CSV Block ${secIdx}` : `Section ${secIdx}`,
        text: buf.join('\n').trim(),
      });
    }
  }
  return { rawText: raw, sections, warnings };
}

/**
 * Main local extraction entry point. Works identically in Electron renderer, Browser, and Node.js.
 */
export async function extractDocumentContent(input: {
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array;
}): Promise<DocumentExtractionResult> {
  const validation = validateUploadFile({
    name: input.fileName,
    size: input.bytes.byteLength,
    type: input.mimeType,
  });
  if (!validation.ok || !validation.format) {
    return {
      ok: false,
      format: 'txt',
      rawText: '',
      sections: [],
      unreadableLocations: [],
      contentHash: '',
      charCount: 0,
      warnings: validation.warnings,
      error: validation.error || 'File validation failed.',
    };
  }

  const format = validation.format;
  try {
    let extracted: {
      rawText: string;
      sections: ExtractedDocumentSection[];
      unreadableLocations?: DocumentUnreadableLocation[];
      warnings: string[];
    };
    if (format === 'docx') {
      extracted = await extractDocx(input.bytes);
    } else if (format === 'xlsx') {
      extracted = extractXlsx(input.bytes);
    } else if (format === 'pdf') {
      extracted = await extractPdf(input.bytes);
    } else {
      extracted = extractPlainText(input.bytes, format as 'txt' | 'md' | 'csv');
    }

    const warnings = [...validation.warnings, ...extracted.warnings];
    const unreadableLocations = extracted.unreadableLocations || [];
    if (!extracted.rawText.trim()) {
      const emptyUnreadable = unreadableLocations.length
        ? unreadableLocations
        : [{ location: 'Full Document', reason: `No readable text could be extracted from "${input.fileName}".` }];
      return {
        ok: false,
        format,
        rawText: '',
        sections: [],
        unreadableLocations: emptyUnreadable,
        contentHash: '',
        charCount: 0,
        warnings,
        error: `No readable text could be extracted from "${input.fileName}".`,
      };
    }

    return {
      ok: true,
      format,
      rawText: extracted.rawText,
      sections: extracted.sections,
      unreadableLocations,
      contentHash: computeDeterministicHash(extracted.rawText),
      charCount: extracted.rawText.length,
      warnings,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err || 'Text extraction failed.');
    return {
      ok: false,
      format,
      rawText: '',
      sections: [],
      unreadableLocations: [{ location: 'Full Document', reason: errMsg }],
      contentHash: '',
      charCount: 0,
      warnings: validation.warnings,
      error: errMsg,
    };
  }
}
