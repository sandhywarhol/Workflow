/**
 * High-Fidelity Design Reference Cloning Engine — Phase A: Deep OpenXML PPTX Structural Extractor
 *
 * Inspects the full PPTX OpenXML package:
 * - `ppt/presentation.xml` (slide dimensions & aspect ratio)
 * - `ppt/theme/theme*.xml` (color scheme + Latin/EA/CS major & minor fonts)
 * - `ppt/slideMasters/slideMaster*.xml` & `_rels` (master backgrounds, master typography)
 * - `ppt/slideLayouts/slideLayout*.xml` & `_rels` (layout backgrounds, placeholders)
 * - `ppt/slides/slide*.xml` & `ppt/slides/_rels/*.rels` (exact shapes, geometry, typography runs,
 *   backgrounds, image placements, cropping, rotation, Z-order, tables, charts)
 * - `ppt/media/*` (original embedded PNG/JPEG/SVG/GIF/WEBP assets with pixel dimensions)
 *
 * STRICT CONTENT SEPARATION:
 * Extracted text strings are used ONLY for structural metadata (character length, numeric detection)
 * and NEVER returned as Content Source prose.
 */
import JSZip from 'jszip';
import type {
  ExtractedBackgroundSpec,
  ExtractedGradientStop,
  ExtractedImagePlacement,
  ExtractedShapeObject,
  ReferenceAsset,
  ReferenceAssetCategory,
  RelativeBox,
} from './designReferenceTypes';

const EMU_PER_INCH = 914400;

export interface DeepExtractedRun {
  slideNumber: number;
  shapeId: string;
  fontFamily?: string;
  script: 'latin' | 'ea' | 'cs' | 'theme_major' | 'theme_minor';
  fontSizePt?: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color?: string;
  charSpacingPt?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  valign?: 'top' | 'middle' | 'bottom';
  lineSpacingPct?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  charCount: number;
  isNumericHeavy: boolean;
  placeholderType?: string;
  box: RelativeBox;
}

export interface DeepExtractedSlide {
  slideNumber: number;
  layoutPath?: string;
  background: ExtractedBackgroundSpec;
  shapes: ExtractedShapeObject[];
  images: ExtractedImagePlacement[];
  runs: DeepExtractedRun[];
  hasTable: boolean;
  hasChart: boolean;
  /** Used strictly for post-generation anti-leakage verification (never injected into prompts) */
  referenceTextFingerprintTokens: string[];
}

export interface DeepPptxExtractionResult {
  ok: boolean;
  widthIn: number;
  heightIn: number;
  aspectRatioLabel: string;
  themeColors: Record<string, string>;
  themeFonts: {
    majorLatin?: string;
    majorEa?: string;
    majorCs?: string;
    minorLatin?: string;
    minorEa?: string;
    minorCs?: string;
  };
  slides: DeepExtractedSlide[];
  assets: ReferenceAsset[];
  warnings: string[];
  unsupportedElements: string[];
  error?: string;
}

function resolveAspectRatioLabel(w: number, h: number): string {
  if (!w || !h) return '16:9';
  const ratio = w / h;
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(ratio - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(ratio - 16 / 10) < 0.06) return '16:10';
  if (Math.abs(ratio - 1.414) < 0.06) return 'A4 Landscape';
  if (Math.abs(ratio - 1) < 0.06) return '1:1 Square';
  return `${w.toFixed(1)}x${h.toFixed(1)}`;
}

function parseRelsXml(xml: string): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  const re = /<Relationship\b([^>]+)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/i)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/i)?.[1];
    const type = attrs.match(/\bType="([^"]+)"/i)?.[1] || '';
    if (id && target) map.set(id, { target, type });
  }
  return map;
}

function resolveZipRelativePath(baseXmlPath: string, relTarget: string): string {
  if (relTarget.startsWith('/')) return relTarget.slice(1);
  const parts = baseXmlPath.split('/');
  parts.pop();
  for (const seg of relTarget.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function resolveColorFromXml(xmlFragment: string, themeColors: Record<string, string>): string | undefined {
  const srgb = xmlFragment.match(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/i)?.[1];
  if (srgb) return srgb.toUpperCase();
  const scheme = xmlFragment.match(/<a:schemeClr\s+val="([^"]+)"/i)?.[1];
  if (scheme) {
    const keyMap: Record<string, string> = {
      tx1: 'dk1',
      tx2: 'dk2',
      bg1: 'lt1',
      bg2: 'lt2',
    };
    const mapped = keyMap[scheme] || scheme;
    if (themeColors[mapped]) return themeColors[mapped];
  }
  const sys = xmlFragment.match(/<a:sysClr[^>]*lastClr="([0-9A-Fa-f]{6})"/i)?.[1];
  if (sys) return sys.toUpperCase();
  return undefined;
}

function parseGradientStops(xmlFragment: string, themeColors: Record<string, string>): ExtractedGradientStop[] {
  const stops: ExtractedGradientStop[] = [];
  const re = /<a:gs\s+pos="(\d+)"[^>]*>([\s\S]*?)<\/a:gs>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xmlFragment)) !== null) {
    const pos = Math.round(Number(m[1]) / 1000);
    const col = resolveColorFromXml(m[2], themeColors);
    if (col) stops.push({ positionPct: pos, color: col });
  }
  return stops;
}

function extractBackgroundFromXml(
  xml: string,
  themeColors: Record<string, string>,
): ExtractedBackgroundSpec | undefined {
  const bgMatch = xml.match(/<p:bg>([\s\S]*?)<\/p:bg>/i);
  if (!bgMatch) return undefined;
  const bg = bgMatch[1];

  const blipId = bg.match(/<a:blip[^>]*r:embed="([^"]+)"/i)?.[1];
  if (blipId) {
    return { kind: 'image', imageRelId: blipId };
  }
  const gradMatch = bg.match(/<a:gradFill[^>]*>([\s\S]*?)<\/a:gradFill>/i);
  if (gradMatch) {
    const stops = parseGradientStops(gradMatch[1], themeColors);
    const angRaw = gradMatch[1].match(/<a:lin[^>]*ang="(\d+)"/i)?.[1];
    const angleDeg = angRaw ? Math.round(Number(angRaw) / 60000) : 0;
    if (stops.length > 0) {
      return { kind: 'gradient', color: stops[0].color, gradientStops: stops, gradientAngleDeg: angleDeg };
    }
  }
  const solidMatch = bg.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/i);
  if (solidMatch) {
    const color = resolveColorFromXml(solidMatch[1], themeColors);
    if (color) return { kind: 'solid', color };
  }
  const bgRef = bg.match(/<p:bgRef[^>]*>([\s\S]*?)<\/p:bgRef>/i);
  if (bgRef) {
    const color = resolveColorFromXml(bgRef[1], themeColors);
    if (color) return { kind: 'solid', color };
  }
  return undefined;
}

function parseXfrmBox(
  xmlFragment: string,
  slideWIn: number,
  slideHIn: number,
  zOrder: number,
): RelativeBox | undefined {
  const xfrm = xmlFragment.match(/<a:xfrm([^>]*)>([\s\S]*?)<\/a:xfrm>/i);
  if (!xfrm) return undefined;
  const attrs = xfrm[1];
  const inner = xfrm[2];
  const off = inner.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/i);
  const ext = inner.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/i);
  if (!off || !ext) return undefined;

  const xIn = Number((Number(off[1]) / EMU_PER_INCH).toFixed(3));
  const yIn = Number((Number(off[2]) / EMU_PER_INCH).toFixed(3));
  const wIn = Number((Number(ext[1]) / EMU_PER_INCH).toFixed(3));
  const hIn = Number((Number(ext[2]) / EMU_PER_INCH).toFixed(3));
  const rotRaw = attrs.match(/\brot="(-?\d+)"/i)?.[1];
  const rotationDeg = rotRaw ? Math.round(Number(rotRaw) / 60000) : undefined;

  return {
    x: Number(Math.max(0, Math.min(1, xIn / slideWIn)).toFixed(4)),
    y: Number(Math.max(0, Math.min(1, yIn / slideHIn)).toFixed(4)),
    w: Number(Math.max(0, Math.min(1, wIn / slideWIn)).toFixed(4)),
    h: Number(Math.max(0, Math.min(1, hIn / slideHIn)).toFixed(4)),
    xIn,
    yIn,
    wIn,
    hIn,
    rotationDeg,
    zOrder,
  };
}

function parseImagePixelDimensions(bytes: Uint8Array, mimeType: string): { widthPx: number; heightPx: number; aspectRatio: number } | undefined {
  try {
    // PNG header: bytes 16..23 contain big-endian uint32 width & height
    if (mimeType === 'image/png' && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const w = view.getUint32(16, false);
      const h = view.getUint32(20, false);
      if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
    }
    // JPEG SOF0/SOF2 marker scan
    if ((mimeType === 'image/jpeg' || mimeType === 'image/jpg') && bytes.length > 10 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = bytes[i + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          const h = (bytes[i + 5] << 8) | bytes[i + 6];
          const w = (bytes[i + 7] << 8) | bytes[i + 8];
          if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
          break;
        }
        const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
    // GIF87a / GIF89a: little-endian uint16 width (bytes 6..7) & height (bytes 8..9)
    if (mimeType === 'image/gif' && bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      const w = bytes[6] | (bytes[7] << 8);
      const h = bytes[8] | (bytes[9] << 8);
      if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
    }
    // WebP (RIFF....WEBP): VP8X / VP8L / VP8
    if (
      mimeType === 'image/webp' &&
      bytes.length >= 30 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45
    ) {
      const chunkTag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunkTag === 'VP8X') {
        const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
      } else if (chunkTag === 'VP8L' && bytes.length >= 25) {
        const b0 = bytes[21], b1 = bytes[22], b2 = bytes[23], b3 = bytes[24];
        const w = 1 + (((b1 & 0x3f) << 8) | b0);
        const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
        if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
      } else if (chunkTag === 'VP8 ' && bytes.length >= 30) {
        const w = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
        const h = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
        if (w > 0 && h > 0) return { widthPx: w, heightPx: h, aspectRatio: Number((w / h).toFixed(3)) };
      }
    }
    // SVG viewBox or width/height
    if (mimeType === 'image/svg+xml') {
      const txt = new TextDecoder('utf-8').decode(bytes.slice(0, 2048));
      const vb = txt.match(/viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/i);
      if (vb) {
        const w = Number(vb[1]);
        const h = Number(vb[2]);
        if (w > 0 && h > 0) return { widthPx: Math.round(w), heightPx: Math.round(h), aspectRatio: Number((w / h).toFixed(3)) };
      }
    }
  } catch {
    // Ignore malformed header
  }
  return undefined;
}

export function parseDataUrlImageDimensions(
  dataUrl: string,
): { widthPx: number; heightPx: number; aspectRatio: number } | undefined {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return undefined;
  try {
    const bin =
      typeof Buffer !== 'undefined'
        ? new Uint8Array(Buffer.from(m[2], 'base64'))
        : Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    return parseImagePixelDimensions(bin, m[1]);
  } catch {
    return undefined;
  }
}

function guessMimeFromExt(pathStr: string): string {
  const ext = (pathStr.split('.').pop() || '').toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function classifyAssetCategory(params: {
  mediaType: string;
  fileName: string;
  dimensions?: { widthPx: number; heightPx: number; aspectRatio: number };
  placements: ExtractedImagePlacement[];
  usedOnSlides: number[];
  totalSlides: number;
}): ReferenceAssetCategory {
  const lower = params.fileName.toLowerCase();
  if (/logo|brandmark|wordmark/.test(lower)) return 'logo';
  if (params.placements.some((p) => p.isFullBleed)) return 'background';
  if (params.mediaType === 'image/svg+xml') {
    const avgW =
      params.placements.length > 0
        ? params.placements.reduce((s, p) => s + p.box.w, 0) / params.placements.length
        : 0.1;
    return avgW < 0.09 ? 'icon' : 'illustration';
  }
  const maxBoxArea = params.placements.reduce((m, p) => Math.max(m, p.box.w * p.box.h), 0);
  const maxPx = params.dimensions ? Math.max(params.dimensions.widthPx, params.dimensions.heightPx) : 0;
  if (params.placements.length > 0 && maxBoxArea < 0.012 && maxPx < 300) return 'icon';
  if (params.usedOnSlides.length >= Math.max(3, Math.floor(params.totalSlides * 0.6)) && maxBoxArea < 0.06) {
    return 'logo';
  }
  if (params.mediaType === 'image/jpeg' && (maxBoxArea >= 0.08 || maxPx >= 400)) return 'photography';
  if (params.mediaType === 'image/png') {
    if (params.dimensions && params.dimensions.widthPx >= 600 && maxBoxArea >= 0.16) return 'photography';
    if (maxBoxArea > 0 && maxBoxArea < 0.08) return 'decorative_graphic';
    return 'illustration';
  }
  return 'other';
}

function mapPresetGeometry(prst?: string): ExtractedShapeObject['kind'] {
  if (!prst) return 'rect';
  const lower = prst.toLowerCase();
  if (lower.includes('round')) return 'roundRect';
  if (lower.includes('ellipse') || lower.includes('oval') || lower.includes('circle')) return 'ellipse';
  if (lower.includes('line')) return 'line';
  if (lower.includes('arrow')) return 'arrow';
  if (lower === 'rect') return 'rect';
  return 'freeform';
}

function resolveThemeFontToken(
  rawTypeface: string | undefined,
  themeFonts: DeepPptxExtractionResult['themeFonts'],
): { family?: string; script: DeepExtractedRun['script'] } {
  if (!rawTypeface) return { family: themeFonts.minorLatin, script: 'theme_minor' };
  if (rawTypeface === '+mj-lt') return { family: themeFonts.majorLatin, script: 'theme_major' };
  if (rawTypeface === '+mn-lt') return { family: themeFonts.minorLatin, script: 'theme_minor' };
  if (rawTypeface === '+mj-ea') return { family: themeFonts.majorEa || themeFonts.majorLatin, script: 'ea' };
  if (rawTypeface === '+mn-ea') return { family: themeFonts.minorEa || themeFonts.minorLatin, script: 'ea' };
  if (rawTypeface === '+mj-cs') return { family: themeFonts.majorCs || themeFonts.majorLatin, script: 'cs' };
  if (rawTypeface === '+mn-cs') return { family: themeFonts.minorCs || themeFonts.minorLatin, script: 'cs' };
  return { family: rawTypeface, script: 'latin' };
}

function mapAlign(algn?: string): 'left' | 'center' | 'right' | 'justify' | undefined {
  if (!algn) return undefined;
  if (algn === 'ctr') return 'center';
  if (algn === 'r') return 'right';
  if (algn === 'just') return 'justify';
  return 'left';
}

function mapValign(anchor?: string): 'top' | 'middle' | 'bottom' | undefined {
  if (!anchor) return undefined;
  if (anchor === 'ctr') return 'middle';
  if (anchor === 'b') return 'bottom';
  return 'top';
}

interface ExtractedTextStyleDefaults {
  fontFamily?: string;
  script?: DeepExtractedRun['script'];
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
}

function parseDefRPrDefaults(
  xmlFragment: string,
  themeFonts: DeepPptxExtractionResult['themeFonts'],
  themeColors: Record<string, string>,
): ExtractedTextStyleDefaults {
  const m = xmlFragment.match(/<a:defRPr([^>]*)(?:\/>|>([\s\S]*?)<\/a:defRPr>)/i);
  if (!m) return {};
  const attrs = m[1] || '';
  const inner = m[2] || '';
  const szRaw = attrs.match(/\bsz="(\d+)"/i)?.[1];
  const rawLatin = inner.match(/<a:latin\s+typeface="([^"]+)"/i)?.[1];
  const rawEa = inner.match(/<a:ea\s+typeface="([^"]+)"/i)?.[1];
  const resolved = rawLatin || rawEa ? resolveThemeFontToken(rawLatin || rawEa, themeFonts) : undefined;
  return {
    fontFamily: resolved?.family,
    script: resolved?.script,
    fontSizePt: szRaw ? Number((Number(szRaw) / 100).toFixed(1)) : undefined,
    bold: /\bb="1"/i.test(attrs) ? true : undefined,
    italic: /\bi="1"/i.test(attrs) ? true : undefined,
    underline: /\bu="(?!none)[^"]+"/i.test(attrs) ? true : undefined,
    color: resolveColorFromXml(inner, themeColors),
  };
}

interface GroupTransform {
  offX: number;
  offY: number;
  extX: number;
  extY: number;
  chOffX: number;
  chOffY: number;
  chExtX: number;
  chExtY: number;
}

function parseGroupTransforms(slideXml: string): Array<{ start: number; end: number; xfrm: GroupTransform }> {
  const results: Array<{ start: number; end: number; xfrm: GroupTransform }> = [];
  const openRe = /<p:grpSp\b[^>]*>|<\/p:grpSp>/gi;
  const stack: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(slideXml)) !== null) {
    if (m[0].startsWith('</')) {
      const start = stack.pop();
      if (start !== undefined) {
        const chunk = slideXml.slice(start, m.index + m[0].length);
        const grpPr = chunk.match(/<p:grpSpPr[^>]*>([\s\S]*?)<\/p:grpSpPr>/i)?.[1] || '';
        const xfrmInner = grpPr.match(/<a:xfrm[^>]*>([\s\S]*?)<\/a:xfrm>/i)?.[1] || '';
        const off = xfrmInner.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/i);
        const ext = xfrmInner.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/i);
        const chOff = xfrmInner.match(/<a:chOff\s+x="(-?\d+)"\s+y="(-?\d+)"/i);
        const chExt = xfrmInner.match(/<a:chExt\s+cx="(\d+)"\s+cy="(\d+)"/i);
        if (off && ext && chOff && chExt && Number(chExt[1]) > 0 && Number(chExt[2]) > 0) {
          results.push({
            start,
            end: m.index + m[0].length,
            xfrm: {
              offX: Number(off[1]),
              offY: Number(off[2]),
              extX: Number(ext[1]),
              extY: Number(ext[2]),
              chOffX: Number(chOff[1]),
              chOffY: Number(chOff[2]),
              chExtX: Number(chExt[1]),
              chExtY: Number(chExt[2]),
            },
          });
        }
      }
    } else {
      stack.push(m.index);
    }
  }
  return results;
}

function applyEnclosingGroupTransforms(
  box: RelativeBox,
  offsetInSlideXml: number,
  groups: Array<{ start: number; end: number; xfrm: GroupTransform }>,
  slideWIn: number,
  slideHIn: number,
): RelativeBox {
  const enclosing = groups
    .filter((g) => g.start < offsetInSlideXml && offsetInSlideXml < g.end)
    .sort((a, b) => b.start - a.start); // innermost first
  if (enclosing.length === 0) return box;
  let xEmu = box.xIn * EMU_PER_INCH;
  let yEmu = box.yIn * EMU_PER_INCH;
  let wEmu = box.wIn * EMU_PER_INCH;
  let hEmu = box.hIn * EMU_PER_INCH;
  for (const g of enclosing) {
    const sx = g.xfrm.extX / g.xfrm.chExtX;
    const sy = g.xfrm.extY / g.xfrm.chExtY;
    xEmu = g.xfrm.offX + (xEmu - g.xfrm.chOffX) * sx;
    yEmu = g.xfrm.offY + (yEmu - g.xfrm.chOffY) * sy;
    wEmu = wEmu * sx;
    hEmu = hEmu * sy;
  }
  const xIn = Number((xEmu / EMU_PER_INCH).toFixed(3));
  const yIn = Number((yEmu / EMU_PER_INCH).toFixed(3));
  const wIn = Number((wEmu / EMU_PER_INCH).toFixed(3));
  const hIn = Number((hEmu / EMU_PER_INCH).toFixed(3));
  return {
    ...box,
    x: Number(Math.max(0, Math.min(1, xIn / slideWIn)).toFixed(4)),
    y: Number(Math.max(0, Math.min(1, yIn / slideHIn)).toFixed(4)),
    w: Number(Math.max(0, Math.min(1, wIn / slideWIn)).toFixed(4)),
    h: Number(Math.max(0, Math.min(1, hIn / slideHIn)).toFixed(4)),
    xIn,
    yIn,
    wIn,
    hIn,
  };
}

function parseCropRect(xmlFragment: string): { l: number; t: number; r: number; b: number } | undefined {
  const srcRectMatch = xmlFragment.match(/<a:srcRect([^>]*)\/?>/i)?.[1];
  if (!srcRectMatch) return undefined;
  const l = Number(srcRectMatch.match(/\bl="(-?\d+)"/i)?.[1] || 0) / 100000;
  const t = Number(srcRectMatch.match(/\bt="(-?\d+)"/i)?.[1] || 0) / 100000;
  const r = Number(srcRectMatch.match(/\br="(-?\d+)"/i)?.[1] || 0) / 100000;
  const b = Number(srcRectMatch.match(/\bb="(-?\d+)"/i)?.[1] || 0) / 100000;
  return l || t || r || b ? { l, t, r, b } : undefined;
}

export async function extractDeepPptxStructure(
  bytes: Uint8Array,
  referenceId: string,
  originalFilename: string,
): Promise<DeepPptxExtractionResult> {
  const warnings: string[] = [];
  const unsupportedElements = new Set<string>();

  try {
    const zip = await JSZip.loadAsync(bytes);

    // 1. Presentation dimensions (`ppt/presentation.xml`)
    const presXml = zip.files['ppt/presentation.xml']
      ? await zip.files['ppt/presentation.xml'].async('string')
      : '';
    const sldSz = presXml.match(/<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/i);
    const widthIn = sldSz ? Number((Number(sldSz[1]) / EMU_PER_INCH).toFixed(3)) : 13.333;
    const heightIn = sldSz ? Number((Number(sldSz[2]) / EMU_PER_INCH).toFixed(3)) : 7.5;
    const aspectRatioLabel = resolveAspectRatioLabel(widthIn, heightIn);

    // 2. Theme colors & fonts (`ppt/theme/theme*.xml`)
    const themeFile = Object.keys(zip.files).find((k) => /^ppt\/theme\/theme\d+\.xml$/i.test(k));
    const themeXml = themeFile ? await zip.files[themeFile].async('string') : '';
    const themeColors: Record<string, string> = {};
    for (const key of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']) {
      const block = themeXml.match(new RegExp(`<a:${key}>([\\s\\S]*?)<\\/${`a:${key}`}>`, 'i'))?.[1] || '';
      const col = resolveColorFromXml(block, {});
      if (col) themeColors[key] = col;
    }
    const majorBlock = themeXml.match(/<a:majorFont>([\s\S]*?)<\/a:majorFont>/i)?.[1] || '';
    const minorBlock = themeXml.match(/<a:minorFont>([\s\S]*?)<\/a:minorFont>/i)?.[1] || '';
    const themeFonts = {
      majorLatin: majorBlock.match(/<a:latin\s+typeface="([^"]+)"/i)?.[1] || undefined,
      majorEa: majorBlock.match(/<a:ea\s+typeface="([^"]+)"/i)?.[1] || undefined,
      majorCs: majorBlock.match(/<a:cs\s+typeface="([^"]+)"/i)?.[1] || undefined,
      minorLatin: minorBlock.match(/<a:latin\s+typeface="([^"]+)"/i)?.[1] || undefined,
      minorEa: minorBlock.match(/<a:ea\s+typeface="([^"]+)"/i)?.[1] || undefined,
      minorCs: minorBlock.match(/<a:cs\s+typeface="([^"]+)"/i)?.[1] || undefined,
    };

    // 3. Extract all embedded media (`ppt/media/*`) first so Master, Layout, and Slide backgrounds/pictures can resolve asset IDs cleanly
    const mediaPathToAsset = new Map<string, { assetId: string; fileName: string; mediaType: string; dataUrl: string; sizeBytes: number; dimensions?: { widthPx: number; heightPx: number; aspectRatio: number }; placements: ExtractedImagePlacement[]; usedOnSlides: Set<number> }>();
    let assetSeq = 1;
    for (const mediaPath of Object.keys(zip.files)) {
      if (!/^ppt\/media\/.+$/i.test(mediaPath) || zip.files[mediaPath].dir) continue;
      const mimeType = guessMimeFromExt(mediaPath);
      if (!mimeType.startsWith('image/')) {
        unsupportedElements.add(`Non-image media file: ${mediaPath.split('/').pop()}`);
        continue;
      }
      const rawBytes = await zip.files[mediaPath].async('uint8array');
      // Guard extremely huge single media (>4MB) with a warning while keeping reasonable assets
      if (rawBytes.length > 4 * 1024 * 1024) {
        warnings.push(`Skipped oversized media asset ${mediaPath.split('/').pop()} (${(rawBytes.length / 1024 / 1024).toFixed(1)} MB).`);
        continue;
      }
      const dimensions = parseImagePixelDimensions(rawBytes, mimeType);
      const b64 = bytesToBase64(rawBytes);
      mediaPathToAsset.set(mediaPath, {
        assetId: `${referenceId}-asset-${assetSeq++}`,
        fileName: mediaPath.split('/').pop() || `media_${assetSeq}`,
        mediaType: mimeType,
        dataUrl: `data:${mimeType};base64,${b64}`,
        sizeBytes: rawBytes.length,
        dimensions,
        placements: [],
        usedOnSlides: new Set<number>(),
      });
    }

    const resolveBgImageAsset = async (
      bg: ExtractedBackgroundSpec | undefined,
      ownerXmlPath: string | undefined,
    ): Promise<ExtractedBackgroundSpec | undefined> => {
      if (!bg || bg.kind !== 'image' || !bg.imageRelId || !ownerXmlPath) return bg;
      const ownerRelsPath = ownerXmlPath.replace(/\/([^/]+)$/, '/_rels/$1.rels');
      const ownerRelsXml = zip.files[ownerRelsPath] ? await zip.files[ownerRelsPath].async('string') : '';
      const ownerRels = parseRelsXml(ownerRelsXml);
      const rel = ownerRels.get(bg.imageRelId);
      if (!rel) return bg;
      const mp = resolveZipRelativePath(ownerXmlPath, rel.target);
      const assetRec = mediaPathToAsset.get(mp);
      if (assetRec) {
        return { ...bg, assetId: assetRec.assetId };
      }
      return bg;
    };

    // 4. Slide Master & Slide Layout backgrounds + Master text style defaults (`<p:txStyles>`)
    const masterFile = Object.keys(zip.files).find((k) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(k));
    const masterXml = masterFile ? await zip.files[masterFile].async('string') : '';
    const masterBg = await resolveBgImageAsset(extractBackgroundFromXml(masterXml, themeColors), masterFile);

    const masterTxStylesXml = masterXml.match(/<p:txStyles>([\s\S]*?)<\/p:txStyles>/i)?.[1] || '';
    const masterTitleDefaults = parseDefRPrDefaults(
      masterTxStylesXml.match(/<p:titleStyle>([\s\S]*?)<\/p:titleStyle>/i)?.[1] || '',
      themeFonts,
      themeColors,
    );
    const masterBodyDefaults = parseDefRPrDefaults(
      masterTxStylesXml.match(/<p:bodyStyle>([\s\S]*?)<\/p:bodyStyle>/i)?.[1] || '',
      themeFonts,
      themeColors,
    );
    const masterOtherDefaults = parseDefRPrDefaults(
      masterTxStylesXml.match(/<p:otherStyle>([\s\S]*?)<\/p:otherStyle>/i)?.[1] || '',
      themeFonts,
      themeColors,
    );

    const layoutBgMap = new Map<string, ExtractedBackgroundSpec>();
    for (const k of Object.keys(zip.files)) {
      if (/^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(k)) {
        const lXml = await zip.files[k].async('string');
        const lBg = await resolveBgImageAsset(extractBackgroundFromXml(lXml, themeColors), k);
        if (lBg) layoutBgMap.set(k, lBg);
      }
    }

    // 5. Inspect every slide in order (`ppt/slides/slide*.xml` + `_rels`)
    const slideEntries = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide(\d+)\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0));

    if (slideEntries.length === 0) {
      return {
        ok: false,
        widthIn,
        heightIn,
        aspectRatioLabel,
        themeColors,
        themeFonts,
        slides: [],
        assets: [],
        warnings,
        unsupportedElements: [],
        error: 'No slides found inside PPTX archive.',
      };
    }

    const slides: DeepExtractedSlide[] = [];

    for (const slidePath of slideEntries) {
      const slideNumber = Number(slidePath.match(/slide(\d+)\.xml/i)?.[1] || slides.length + 1);
      const slideXml = await zip.files[slidePath].async('string');
      const relsPath = slidePath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
      const relsXml = zip.files[relsPath] ? await zip.files[relsPath].async('string') : '';
      const rels = parseRelsXml(relsXml);

      // Detect slide layout relationship
      let layoutPath: string | undefined;
      for (const rel of rels.values()) {
        if (rel.type.includes('slideLayout')) {
          layoutPath = resolveZipRelativePath(slidePath, rel.target);
          break;
        }
      }

      // Resolve background inheritance: slide -> slideLayout -> slideMaster -> lt1 fallback
      const ownBg = extractBackgroundFromXml(slideXml, themeColors);
      const inheritedBg = (layoutPath && layoutBgMap.get(layoutPath)) || masterBg;
      const resolvedBg: ExtractedBackgroundSpec = ownBg
        ? { ...ownBg }
        : inheritedBg
          ? { ...inheritedBg }
          : {
              kind: 'solid',
              color: themeColors.lt1 || 'FFFFFF',
            };
      if (resolvedBg.kind === 'image') {
        if (resolvedBg.assetId) {
          // Already resolved via layout/master _rels
          for (const rec of mediaPathToAsset.values()) {
            if (rec.assetId === resolvedBg.assetId) {
              rec.usedOnSlides.add(slideNumber);
              break;
            }
          }
        } else if (resolvedBg.imageRelId) {
          const rel = rels.get(resolvedBg.imageRelId);
          if (rel) {
            const mp = resolveZipRelativePath(slidePath, rel.target);
            const assetRec = mediaPathToAsset.get(mp);
            if (assetRec) {
              resolvedBg.assetId = assetRec.assetId;
              assetRec.usedOnSlides.add(slideNumber);
            }
          }
        }
      }

      // Check for unsupported advanced OpenXML effects
      if (/<a:effectLst>[\s\S]*?<a:(?:glow|reflection|softEdge|blur)/i.test(slideXml)) {
        unsupportedElements.add('Advanced glow/reflection/soft-edge effects (approximated cleanly)');
      }
      if (/<p:grpSp\b/i.test(slideXml)) {
        unsupportedElements.add('Nested group shapes (top-level child shapes extracted)');
      }
      if (/<dgm:relIds/i.test(slideXml)) {
        unsupportedElements.add('SmartArt diagram XML (structural fallback)');
      }

      const shapes: ExtractedShapeObject[] = [];
      const images: ExtractedImagePlacement[] = [];
      const runs: DeepExtractedRun[] = [];
      const textTokens = new Set<string>();
      const hasTable = /<a:tbl\b/i.test(slideXml);
      const hasChart = /<c:chart\b/i.test(slideXml);

      let zOrder = 1;
      const groupTransforms = parseGroupTransforms(slideXml);

      // 5a. Extract `<p:sp>` (shapes, shape-filled images, & text boxes)
      const spRe = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/gi;
      let spMatch: RegExpExecArray | null;
      while ((spMatch = spRe.exec(slideXml)) !== null) {
        const sp = spMatch[1];
        const shapeId = sp.match(/<p:cNvPr[^>]*id="([^"]+)"/i)?.[1] || `s${slideNumber}-sp${zOrder}`;
        const phType = sp.match(/<p:ph[^>]*type="([^"]+)"/i)?.[1];
        const spPr = sp.match(/<p:spPr[^>]*>([\s\S]*?)<\/p:spPr>/i)?.[1] || '';
        const rawBox = parseXfrmBox(spPr, widthIn, heightIn, zOrder++);
        if (!rawBox) continue;
        const box = applyEnclosingGroupTransforms(rawBox, spMatch.index, groupTransforms, widthIn, heightIn);

        // Extract picture fills inside shapes (`<p:spPr><a:blipFill><a:blip r:embed="..."/>`)
        const spBlipFill = spPr.match(/<a:blipFill[^>]*>([\s\S]*?)<\/a:blipFill>/i)?.[1];
        const spBlipRelId = spBlipFill?.match(/<a:blip[^>]*r:embed="([^"]+)"/i)?.[1];
        if (spBlipFill && spBlipRelId) {
          const rel = rels.get(spBlipRelId);
          if (rel) {
            const mediaPath = resolveZipRelativePath(slidePath, rel.target);
            const assetRec = mediaPathToAsset.get(mediaPath);
            if (assetRec) {
              const cropRect = parseCropRect(spBlipFill);
              const alphaRaw = spBlipFill.match(/<a:alphaModFix\s+amt="(\d+)"/i)?.[1];
              const alphaPct = alphaRaw ? Math.round(Number(alphaRaw) / 1000) : undefined;
              const isFullBleed = box.w >= 0.85 && box.h >= 0.8;
              const placement: ExtractedImagePlacement = {
                slideNumber,
                relId: spBlipRelId,
                assetId: assetRec.assetId,
                box,
                cropRect,
                alphaPct,
                isFullBleed,
              };
              images.push(placement);
              assetRec.placements.push(placement);
              assetRec.usedOnSlides.add(slideNumber);
            }
          }
        }

        const prst = spPr.match(/<a:prstGeom\s+prst="([^"]+)"/i)?.[1];
        const hasCustGeom = /<a:custGeom\b/i.test(spPr);
        const solidFill = spPr.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/i)?.[1];
        const fillColor = solidFill ? resolveColorFromXml(solidFill, themeColors) : undefined;
        const alphaRaw = solidFill?.match(/<a:alpha\s+val="(\d+)"/i)?.[1];
        const fillAlphaPct = alphaRaw ? Math.round(Number(alphaRaw) / 1000) : undefined;
        const gradFill = spPr.match(/<a:gradFill[^>]*>([\s\S]*?)<\/a:gradFill>/i)?.[1];
        const gradientStops = gradFill ? parseGradientStops(gradFill, themeColors) : undefined;

        const lnBlock = spPr.match(/<a:ln([^>]*)>([\s\S]*?)<\/a:ln>/i);
        const borderColor = lnBlock ? resolveColorFromXml(lnBlock[2], themeColors) : undefined;
        const borderW = lnBlock?.[1]?.match(/\bw="(\d+)"/i)?.[1];
        const borderWidthPt = borderW ? Number((Number(borderW) / 12700).toFixed(2)) : undefined;
        const hasShadow = /<a:outerShdw\b/i.test(spPr);

        // Extract text runs & paragraph formatting inside `<p:txBody>` (with lstStyle / pPr defRPr / shape fontRef / master txStyles inheritance)
        const txBody = sp.match(/<p:txBody>([\s\S]*?)<\/p:txBody>/i)?.[1] || '';
        const bodyPrAnchor = txBody.match(/<a:bodyPr[^>]*anchor="([^"]+)"/i)?.[1];
        const valign = mapValign(bodyPrAnchor);

        const lstStyleXml = txBody.match(/<a:lstStyle>([\s\S]*?)<\/a:lstStyle>/i)?.[1] || '';
        const lstDefaults = parseDefRPrDefaults(lstStyleXml, themeFonts, themeColors);
        const fontRefIdx = sp.match(/<p:style>[\s\S]*?<a:fontRef[^>]*idx="(major|minor)"/i)?.[1]?.toLowerCase();
        const shapeStyleFont =
          fontRefIdx === 'major'
            ? { family: themeFonts.majorLatin, script: 'theme_major' as const }
            : fontRefIdx === 'minor'
              ? { family: themeFonts.minorLatin, script: 'theme_minor' as const }
              : undefined;
        const phLower = (phType || '').toLowerCase();
        const masterDefaults: ExtractedTextStyleDefaults =
          phLower === 'title' || phLower === 'ctrtitle'
            ? masterTitleDefaults
            : phLower === 'body' || phLower === 'subtitle'
              ? masterBodyDefaults
              : masterOtherDefaults;

        let totalChars = 0;
        let domFont: string | undefined;
        let domSize: number | undefined;
        let domColor: string | undefined;
        let domBold = false;
        let domItalic = false;
        let domUnderline = false;
        let domAlign: 'left' | 'center' | 'right' | 'justify' | undefined;

        const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi;
        let pMatch: RegExpExecArray | null;
        while ((pMatch = pRe.exec(txBody)) !== null) {
          const pXml = pMatch[1];
          const pPr = pXml.match(/<a:pPr([^>]*)>([\s\S]*?)<\/a:pPr>/i);
          const pPrAttrs = pPr?.[1] || pXml.match(/<a:pPr([^>]*)\/>/i)?.[1] || '';
          const pPrInner = pPr?.[2] || '';
          const pDefRPr = parseDefRPrDefaults(pPrInner, themeFonts, themeColors);
          const align = mapAlign(pPrAttrs.match(/\balgn="([^"]+)"/i)?.[1]);
          if (align && !domAlign) domAlign = align;

          const lnSpcRaw = pPrInner.match(/<a:lnSpc>[\s\S]*?<a:spcPct\s+val="(\d+)"/i)?.[1];
          const lineSpacingPct = lnSpcRaw ? Math.round(Number(lnSpcRaw) / 1000) : undefined;
          const spcBefRaw = pPrInner.match(/<a:spcBef>[\s\S]*?<a:spcPts\s+val="(\d+)"/i)?.[1];
          const spaceBeforePt = spcBefRaw ? Number((Number(spcBefRaw) / 100).toFixed(1)) : undefined;
          const spcAftRaw = pPrInner.match(/<a:spcAft>[\s\S]*?<a:spcPts\s+val="(\d+)"/i)?.[1];
          const spaceAfterPt = spcAftRaw ? Number((Number(spcAftRaw) / 100).toFixed(1)) : undefined;

          const rRe = /<a:r\b[^>]*>([\s\S]*?)<\/a:r>/gi;
          let rMatch: RegExpExecArray | null;
          while ((rMatch = rRe.exec(pXml)) !== null) {
            const rXml = rMatch[1];
            const textContent = (rXml.match(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/i)?.[1] || '').trim();
            if (!textContent) continue;
            totalChars += textContent.length;

            // Collect 5+ char words strictly for anti-content-leakage verification
            for (const tok of textContent.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
              if (tok.length >= 6 && textTokens.size < 25) textTokens.add(tok);
            }

            const rPrBlock = rXml.match(/<a:rPr([^>]*)(?:\/>|>([\s\S]*?)<\/a:rPr>)/i);
            const rPrAttrs = rPrBlock?.[1] || '';
            const rPrInner = rPrBlock?.[2] || '';

            const szRaw = rPrAttrs.match(/\bsz="(\d+)"/i)?.[1];
            const fontSizePt =
              (szRaw ? Number((Number(szRaw) / 100).toFixed(1)) : undefined) ??
              pDefRPr.fontSizePt ??
              lstDefaults.fontSizePt ??
              masterDefaults.fontSizePt;
            const bold = /\bb="1"/i.test(rPrAttrs) || (!/\bb="0"/i.test(rPrAttrs) && Boolean(pDefRPr.bold ?? lstDefaults.bold ?? masterDefaults.bold));
            const italic = /\bi="1"/i.test(rPrAttrs) || (!/\bi="0"/i.test(rPrAttrs) && Boolean(pDefRPr.italic ?? lstDefaults.italic ?? masterDefaults.italic));
            const underline = /\bu="(?!none)[^"]+"/i.test(rPrAttrs) || Boolean(pDefRPr.underline ?? lstDefaults.underline ?? masterDefaults.underline);
            const spcRaw = rPrAttrs.match(/\bspc="(-?\d+)"/i)?.[1];
            const charSpacingPt = spcRaw ? Number((Number(spcRaw) / 100).toFixed(2)) : undefined;

            const rawLatin = rPrInner.match(/<a:latin\s+typeface="([^"]+)"/i)?.[1];
            const rawEa = rPrInner.match(/<a:ea\s+typeface="([^"]+)"/i)?.[1];
            const resolvedFont =
              rawLatin || rawEa
                ? resolveThemeFontToken(rawLatin || rawEa, themeFonts)
                : pDefRPr.fontFamily
                  ? { family: pDefRPr.fontFamily, script: pDefRPr.script || ('latin' as const) }
                  : lstDefaults.fontFamily
                    ? { family: lstDefaults.fontFamily, script: lstDefaults.script || ('latin' as const) }
                    : masterDefaults.fontFamily
                      ? { family: masterDefaults.fontFamily, script: masterDefaults.script || ('latin' as const) }
                      : shapeStyleFont?.family
                        ? shapeStyleFont
                        : resolveThemeFontToken(undefined, themeFonts);
            const runColor =
              resolveColorFromXml(rPrInner, themeColors) ??
              pDefRPr.color ??
              lstDefaults.color ??
              masterDefaults.color;

            if (!domFont && resolvedFont.family) domFont = resolvedFont.family;
            if (!domSize && fontSizePt) domSize = fontSizePt;
            if (!domColor && runColor) domColor = runColor;
            if (bold) domBold = true;
            if (italic) domItalic = true;
            if (underline) domUnderline = true;

            const digitCount = (textContent.match(/\d/g) || []).length;
            const isNumericHeavy = textContent.length <= 24 && digitCount >= 1 && digitCount / textContent.length >= 0.35;

            runs.push({
              slideNumber,
              shapeId,
              fontFamily: resolvedFont.family,
              script: resolvedFont.script,
              fontSizePt,
              bold,
              italic,
              underline,
              color: runColor,
              charSpacingPt,
              align,
              valign,
              lineSpacingPct,
              spaceBeforePt,
              spaceAfterPt,
              charCount: textContent.length,
              isNumericHeavy,
              placeholderType: phType,
              box,
            });
          }
        }

        const hasText = totalChars > 0;
        const isDecorative = !hasText && Boolean(fillColor || (gradientStops && gradientStops.length > 0) || borderColor);
        const kind: ExtractedShapeObject['kind'] =
          hasText && !fillColor && !borderColor
            ? 'textBox'
            : hasCustGeom
              ? 'freeform'
              : mapPresetGeometry(prst);
        if (hasCustGeom) {
          unsupportedElements.add('Custom Bezier vector illustrations (<a:custGeom>) — skipped solid-box approximation to preserve clean layout');
        }

        shapes.push({
          id: shapeId,
          slideNumber,
          kind,
          presetGeometry: prst,
          box,
          fillColor: fillColor || gradientStops?.[0]?.color,
          fillAlphaPct,
          gradientStops,
          borderColor,
          borderWidthPt,
          hasShadow,
          isDecorative,
          hasText,
          textCharCount: totalChars,
          dominantFontFamily: domFont,
          dominantFontSizePt: domSize,
          dominantTextColor: domColor,
          bold: domBold,
          italic: domItalic,
          underline: domUnderline,
          align: domAlign,
          valign,
          placeholderType: phType,
        });
      }

      // 5b. Extract `<p:pic>` (embedded image placements + crop rects)
      const picRe = /<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/gi;
      let picMatch: RegExpExecArray | null;
      while ((picMatch = picRe.exec(slideXml)) !== null) {
        const pic = picMatch[1];
        const relId = pic.match(/<a:blip[^>]*r:embed="([^"]+)"/i)?.[1];
        if (!relId) continue;
        const rel = rels.get(relId);
        if (!rel) continue;
        const mediaPath = resolveZipRelativePath(slidePath, rel.target);
        const assetRec = mediaPathToAsset.get(mediaPath);
        if (!assetRec) continue;

        const spPr = pic.match(/<p:spPr[^>]*>([\s\S]*?)<\/p:spPr>/i)?.[1] || '';
        const rawPicBox = parseXfrmBox(spPr, widthIn, heightIn, zOrder++);
        if (!rawPicBox) continue;
        const box = applyEnclosingGroupTransforms(rawPicBox, picMatch.index, groupTransforms, widthIn, heightIn);

        const cropRect = parseCropRect(pic);

        const alphaRaw = pic.match(/<a:alphaModFix\s+amt="(\d+)"/i)?.[1];
        const alphaPct = alphaRaw ? Math.round(Number(alphaRaw) / 1000) : undefined;
        const isFullBleed = box.w >= 0.85 && box.h >= 0.8;

        const placement: ExtractedImagePlacement = {
          slideNumber,
          relId,
          assetId: assetRec.assetId,
          box,
          cropRect,
          alphaPct,
          isFullBleed,
        };
        images.push(placement);
        assetRec.placements.push(placement);
        assetRec.usedOnSlides.add(slideNumber);
      }

      // 5c. Extract `<p:graphicFrame>` (tables & charts geometry)
      const gfRe = /<p:graphicFrame\b[^>]*>([\s\S]*?)<\/p:graphicFrame>/gi;
      let gfMatch: RegExpExecArray | null;
      while ((gfMatch = gfRe.exec(slideXml)) !== null) {
        const gf = gfMatch[1];
        const xfrmBlock = gf.match(/<p:xfrm([^>]*)>([\s\S]*?)<\/p:xfrm>/i);
        const box = xfrmBlock
          ? parseXfrmBox(`<a:xfrm${xfrmBlock[1]}>${xfrmBlock[2]}</a:xfrm>`, widthIn, heightIn, zOrder++)
          : undefined;
        if (!box) continue;
        const isTbl = /<a:tbl\b/i.test(gf);
        const isChrt = /<c:chart\b/i.test(gf);
        if (isTbl || isChrt) {
          shapes.push({
            id: `s${slideNumber}-${isTbl ? 'tbl' : 'chart'}-${zOrder}`,
            slideNumber,
            kind: isTbl ? 'table' : 'chart',
            box,
            isDecorative: false,
            hasText: isTbl,
            textCharCount: 0,
          });
        }
      }

      slides.push({
        slideNumber,
        layoutPath,
        background: resolvedBg,
        shapes,
        images,
        runs,
        hasTable,
        hasChart,
        referenceTextFingerprintTokens: Array.from(textTokens),
      });
    }

    // 6. Finalize extracted ReferenceAsset[] library with deterministic classification
    const now = new Date().toISOString();
    const assets: ReferenceAsset[] = [];
    for (const [mediaPath, rec] of mediaPathToAsset.entries()) {
      const usedSlides = Array.from(rec.usedOnSlides).sort((a, b) => a - b);
      const category = classifyAssetCategory({
        mediaType: rec.mediaType,
        fileName: rec.fileName,
        dimensions: rec.dimensions,
        placements: rec.placements,
        usedOnSlides: usedSlides,
        totalSlides: slides.length,
      });
      assets.push({
        assetId: rec.assetId,
        referenceId,
        originalFilename: rec.fileName,
        mediaType: rec.mediaType,
        dimensions: rec.dimensions,
        fileSizeBytes: rec.sizeBytes,
        sourceSlide: usedSlides[0] || 1,
        usedOnSlides: usedSlides,
        relId: rec.placements[0]?.relId,
        assetCategory: category,
        dataUrl: rec.dataUrl,
        originalAssetPath: mediaPath,
        attribution: {
          sourceReferenceName: originalFilename,
          licensingNote: `Extracted from user-uploaded reference "${originalFilename}". Verify third-party licensing before external redistribution.`,
          reusableByDefault: category !== 'logo',
        },
        extractionMetadata: {
          extractedAt: now,
          cropRect: rec.placements[0]?.cropRect,
          rotationDeg: rec.placements[0]?.box.rotationDeg,
          hasTransparency: rec.mediaType === 'image/png' || rec.mediaType === 'image/svg+xml',
        },
      });
    }

    return {
      ok: true,
      widthIn,
      heightIn,
      aspectRatioLabel,
      themeColors,
      themeFonts,
      slides,
      assets,
      warnings,
      unsupportedElements: Array.from(unsupportedElements),
    };
  } catch (err) {
    return {
      ok: false,
      widthIn: 13.333,
      heightIn: 7.5,
      aspectRatioLabel: '16:9',
      themeColors: {},
      themeFonts: {},
      slides: [],
      assets: [],
      warnings,
      unsupportedElements: Array.from(unsupportedElements),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
