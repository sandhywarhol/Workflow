/**
 * Presentation Generator Phase A — Deterministic OpenXML (.pptx) Content & Theme Extractor
 *
 * Extracts:
 * 1. Slide text runs (`ppt/slides/slide*.xml`) in slide order.
 * 2. Speaker notes (`ppt/notesSlides/notesSlide*.xml`).
 * 3. Slide canvas dimensions (`ppt/presentation.xml`).
 * 4. Theme color scheme & font scheme (`ppt/theme/theme1.xml`) — reused by Phase B Design Reference Analyzer.
 */
import JSZip from 'jszip';

export interface ExtractedPptxTheme {
  majorFont?: string;
  minorFont?: string;
  colors: Record<string, string>; // e.g., dk1, lt1, dk2, lt2, accent1..accent6
  canvasWidthIn?: number;
  canvasHeightIn?: number;
}

export interface ExtractedPptxSlide {
  slideNumber: number;
  text: string;
  notes?: string;
}

export interface ExtractedPptxResult {
  ok: boolean;
  rawText: string;
  slides: ExtractedPptxSlide[];
  theme: ExtractedPptxTheme;
  warnings: string[];
  error?: string;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function extractTextFromSlideXml(xml: string): string {
  const paragraphs = xml.split(/<\/a:p>/i);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const runs: string[] = [];
    const re = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(p)) !== null) {
      const cleaned = decodeXmlEntities(m[1]).trim();
      if (cleaned) runs.push(cleaned);
    }
    if (runs.length > 0) lines.push(runs.join(' '));
  }
  return lines.join('\n').trim();
}

function extractThemeFromXml(themeXml: string, presXml: string): ExtractedPptxTheme {
  const colors: Record<string, string> = {};
  const colorKeys = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  for (const key of colorKeys) {
    const blockRe = new RegExp(`<a:${key}>([\\s\\S]*?)<\\/a:${key}>`, 'i');
    const block = themeXml.match(blockRe)?.[1] || '';
    const srgb = block.match(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/i)?.[1];
    const sys = block.match(/<a:sysClr[^>]*lastClr="([0-9A-Fa-f]{6})"/i)?.[1];
    if (srgb || sys) colors[key] = (srgb || sys)!.toUpperCase();
  }

  const majorFont =
    themeXml.match(/<a:majorFont>[\s\S]*?<a:latin\s+typeface="([^"]+)"/i)?.[1] || undefined;
  const minorFont =
    themeXml.match(/<a:minorFont>[\s\S]*?<a:latin\s+typeface="([^"]+)"/i)?.[1] || undefined;

  const sldSz = presXml.match(/<p:sldSz\s+cx="(\d+)"\s+cy="(\d+)"/i);
  const canvasWidthIn = sldSz ? Number((Number(sldSz[1]) / 914400).toFixed(3)) : undefined;
  const canvasHeightIn = sldSz ? Number((Number(sldSz[2]) / 914400).toFixed(3)) : undefined;

  return { majorFont, minorFont, colors, canvasWidthIn, canvasHeightIn };
}

export async function extractPptxContent(bytes: Uint8Array): Promise<ExtractedPptxResult> {
  const warnings: string[] = [];
  try {
    const zip = await JSZip.loadAsync(bytes);
    const slideEntries = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide(\d+)\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });

    if (slideEntries.length === 0) {
      return {
        ok: false,
        rawText: '',
        slides: [],
        theme: { colors: {} },
        warnings,
        error: 'No slides found inside PPTX archive.',
      };
    }

    const presXml = zip.files['ppt/presentation.xml']
      ? await zip.files['ppt/presentation.xml'].async('string')
      : '';
    const themeFile = Object.keys(zip.files).find((k) => /^ppt\/theme\/theme\d+\.xml$/i.test(k));
    const themeXml = themeFile ? await zip.files[themeFile].async('string') : '';
    const theme = extractThemeFromXml(themeXml, presXml);

    const slides: ExtractedPptxSlide[] = [];
    for (const entry of slideEntries) {
      const slideNumber = Number(entry.match(/slide(\d+)\.xml/i)?.[1] || slides.length + 1);
      const xml = await zip.files[entry].async('string');
      const text = extractTextFromSlideXml(xml);
      const notesPath = `ppt/notesSlides/notesSlide${slideNumber}.xml`;
      const notes = zip.files[notesPath]
        ? extractTextFromSlideXml(await zip.files[notesPath].async('string'))
        : undefined;
      slides.push({ slideNumber, text, notes: notes || undefined });
    }

    const rawText = slides
      .map((s) => `[Slide ${s.slideNumber}]\n${s.text}${s.notes ? `\nNotes: ${s.notes}` : ''}`)
      .filter((block) => block.trim().length > 0)
      .join('\n\n');

    return {
      ok: rawText.trim().length > 0,
      rawText,
      slides,
      theme,
      warnings,
      error: rawText.trim().length === 0 ? 'PPTX contains slides but no extractable text runs.' : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      rawText: '',
      slides: [],
      theme: { colors: {} },
      warnings,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
