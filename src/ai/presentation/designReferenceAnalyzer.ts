/**
 * Presentation Generator Phase B — Design Reference Analyzer (.pptx & .pdf)
 *
 * Strictly analyzes uploaded visual reference files (.pptx or .pdf) to extract:
 * - Palette tokens (primary, secondary, accent, background, dark/light text, chart palette)
 * - Typography pairing (heading & body fonts)
 * - Recommended cover archetype & DesignPresetSpec
 *
 * STRICT SEPARATION GUARANTEE:
 * A Design Reference is ALWAYS tagged `strictlyDesignOnly: true` and `optInAsContentSource: false`
 * by default. Its text NEVER leaks into Presentation Content Sources unless explicitly opted in.
 */
import { extractDeepPptxStructure } from './deepPptxExtractor';
import { analyzeDesignStructure } from './designStructureAnalyzer';
import { getBuiltInDesignPreset } from './designPresets';
import type { CoverArchetypeId, DesignPresetSpec, DesignReferenceAnalysis } from './types';
import type { DesignReferenceFidelityMode, DesignReferenceProfile } from './designReferenceTypes';

function makeRefId(): string {
  return `dref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function isValidHex6(v?: string): v is string {
  return Boolean(v && /^[0-9A-Fa-f]{6}$/.test(v));
}

function hexLuminance(hex: string): number {
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function pickDistinctColors(rawColors: string[]): {
  bg: string;
  text: string;
  primary: string;
  secondary: string;
  accent: string;
  coverBg: string;
  coverText: string;
  chartColors: string[];
} {
  const valid = Array.from(new Set(rawColors.map((c) => c.toUpperCase()).filter(isValidHex6)));
  const fallback = getBuiltInDesignPreset('modern_corporate').palette;

  if (valid.length === 0) {
    return {
      bg: fallback.bg,
      text: fallback.text,
      primary: fallback.primary,
      secondary: fallback.secondary,
      accent: fallback.accent,
      coverBg: fallback.coverBg,
      coverText: fallback.coverText,
      chartColors: [...fallback.chartColors],
    };
  }

  const sortedByLum = [...valid].sort((a, b) => hexLuminance(a) - hexLuminance(b));
  const darkest = sortedByLum[0];
  const lightest = sortedByLum[sortedByLum.length - 1];

  const bg = hexLuminance(lightest) > 0.8 ? lightest : 'F8FAFC';
  const text = hexLuminance(darkest) < 0.3 ? darkest : '1E293B';

  // Pick mid-tone saturated accents
  const midTones = valid.filter((c) => {
    const lum = hexLuminance(c);
    return lum >= 0.08 && lum <= 0.78 && c !== bg && c !== text;
  });

  const primary = midTones[0] || (hexLuminance(darkest) < 0.35 ? darkest : fallback.primary);
  const secondary = midTones[1] || fallback.secondary;
  const accent = midTones[2] || midTones[0] || fallback.accent;
  const coverBg = hexLuminance(primary) < 0.45 ? primary : darkest;
  const coverText = hexLuminance(coverBg) < 0.45 ? 'FFFFFF' : '111827';
  const chartColors = Array.from(new Set([primary, secondary, accent, ...midTones, ...fallback.chartColors])).slice(0, 5);

  return { bg, text, primary, secondary, accent, coverBg, coverText, chartColors };
}

function extractPdfVisualHints(bytes: Uint8Array): { colors: string[]; fonts: string[] } {
  // Deterministic lightweight inspection of PDF graphics operators (rg/RG RGB fills) and /BaseFont names
  const text = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 400_000)));
  const colors = new Set<string>();
  const rgbRe = /\b(0(?:\.\d+)?|1(?:\.0+)?)\s+(0(?:\.\d+)?|1(?:\.0+)?)\s+(0(?:\.\d+)?|1(?:\.0+)?)\s+(?:rg|RG)\b/g;
  let m: RegExpExecArray | null;
  while ((m = rgbRe.exec(text)) !== null && colors.size < 16) {
    const r = Math.round(Math.min(1, Math.max(0, Number(m[1]))) * 255)
      .toString(16)
      .padStart(2, '0');
    const g = Math.round(Math.min(1, Math.max(0, Number(m[2]))) * 255)
      .toString(16)
      .padStart(2, '0');
    const b = Math.round(Math.min(1, Math.max(0, Number(m[3]))) * 255)
      .toString(16)
      .padStart(2, '0');
    colors.add(`${r}${g}${b}`.toUpperCase());
  }

  const fonts = new Set<string>();
  const fontRe = /\/BaseFont\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9_-]+)/g;
  while ((m = fontRe.exec(text)) !== null && fonts.size < 6) {
    const clean = m[1].replace(/[-_](Bold|Italic|Regular|Medium|Light|SemiBold|Oblique)$/i, '').replace(/MT$/i, '');
    if (clean.length >= 3) fonts.add(clean);
  }
  return { colors: Array.from(colors), fonts: Array.from(fonts) };
}

function mapToSafePptxFont(rawFont?: string, fallback = 'Calibri'): string {
  if (!rawFont) return fallback;
  const lower = rawFont.toLowerCase();
  if (/georgia|garamond|times|playfair|merriweather|serif/.test(lower)) return 'Georgia';
  if (/helvetica|inter|roboto|open\s*sans|montserrat|lato|arial|sans/.test(lower)) return 'Arial';
  if (/trebuchet|futura|avenir|poppins/.test(lower)) return 'Trebuchet MS';
  if (/calibri|segoe|aptos/.test(lower)) return 'Calibri';
  return fallback;
}

export async function analyzeDesignReferenceFile(input: {
  fileName: string;
  bytes: Uint8Array;
  fidelityMode?: DesignReferenceFidelityMode;
}): Promise<DesignReferenceAnalysis> {
  const referenceId = makeRefId();
  const ext = (input.fileName.split('.').pop() || '').toLowerCase();
  const format: 'pptx' | 'pdf' = ext === 'pdf' ? 'pdf' : 'pptx';
  const warnings: string[] = [];
  let rawColors: string[] = [];
  let rawFonts: string[] = [];
  let profile: DesignReferenceProfile | undefined;
  let referenceTextFingerprints: string[] = [];

  if (format === 'pptx') {
    const deep = await extractDeepPptxStructure(input.bytes, referenceId, input.fileName);
    if (!deep.ok) {
      warnings.push(deep.error || 'Could not parse full PPTX structure; applied safe visual defaults.');
    } else {
      profile = analyzeDesignStructure(deep, {
        referenceId,
        originalFilename: input.fileName,
        fidelityMode: input.fidelityMode || 'high',
      });
      rawColors = [
        profile.colorSystem.coverBackground,
        profile.colorSystem.background,
        profile.colorSystem.primary,
        profile.colorSystem.secondary,
        profile.colorSystem.accent,
        ...profile.colorSystem.observedColors.map((c) => c.hex),
      ];
      // Preserve EXACT original font names (never silently discard them!)
      rawFonts = profile.extractedFonts.map((f) => f.family);
      warnings.push(...profile.extractionWarnings);
      referenceTextFingerprints = Array.from(
        new Set(deep.slides.flatMap((s) => s.referenceTextFingerprintTokens)),
      ).slice(0, 60);
    }
  } else {
    const pdfHints = extractPdfVisualHints(input.bytes);
    rawColors = pdfHints.colors;
    rawFonts = pdfHints.fonts;
    if (rawColors.length === 0) {
      warnings.push('No explicit RGB vector color operators found in PDF stream; derived balanced defaults.');
    }
  }

  const picked = profile
    ? {
        bg: profile.colorSystem.background,
        text: profile.colorSystem.textPrimary,
        primary: profile.colorSystem.primary,
        secondary: profile.colorSystem.secondary,
        accent: profile.colorSystem.accent,
        coverBg: profile.colorSystem.coverBackground,
        coverText: profile.colorSystem.coverText,
        chartColors: Array.from(
          new Set([
            profile.colorSystem.primary,
            profile.colorSystem.secondary,
            profile.colorSystem.accent,
            ...profile.colorSystem.observedColors.map((c) => c.hex).filter((h) => h !== profile!.colorSystem.background),
          ]),
        ).slice(0, 5),
      }
    : pickDistinctColors(rawColors);

  // Preserve exact extracted font family from PPTX profile; only map fallback for PDF hints
  const headingFont = profile
    ? profile.typographySystem.display_cover.fontFamily
    : mapToSafePptxFont(rawFonts[0], 'Calibri');
  const bodyFont = profile
    ? profile.typographySystem.body.fontFamily
    : mapToSafePptxFont(rawFonts[1] || rawFonts[0], 'Calibri');
  const isSerif = /georgia|garamond|times|playfair|merriweather|baskerville|serif/i.test(headingFont);
  const recommendedCoverArchetype: CoverArchetypeId = profile?.coverRules?.coverImages.length
    ? 'photography_dominant'
    : profile?.compositionRules.balanceStyle === 'asymmetric'
      ? 'editorial_asymmetric'
      : isSerif
        ? 'editorial_asymmetric'
        : hexLuminance(picked.coverBg) < 0.25
          ? 'geometric_composition'
          : 'minimalist_corporate';

  const visualTone = profile
    ? `${profile.compositionRules.balanceStyle} · ${profile.graphicLanguage.summary}`
    : isSerif
      ? 'Editorial Serif & Warm Contrast'
      : hexLuminance(picked.coverBg) < 0.25
        ? 'Bold Dark-Cover Modern Executive'
        : 'Clean Structured Modern';

  const baseName = input.fileName.replace(/\.(pptx|pdf)$/i, '').replace(/[_-]+/g, ' ').trim();
  const now = new Date().toISOString();

  const suggestedPresetSpec: DesignPresetSpec = {
    id: `custom-ref-${Date.now().toString(36)}`,
    name: `${baseName || 'Reference'} Style`,
    description: `Visual system extracted strictly from design reference "${input.fileName}" (${visualTone}).`,
    isBuiltIn: false,
    category: 'custom',
    palette: {
      bg: picked.bg,
      surface: profile?.colorSystem.surface || 'FFFFFF',
      surfaceAlt: picked.bg === 'FFFFFF' ? 'F3F4F6' : 'F1F5F9',
      text: picked.text,
      muted: profile?.colorSystem.textMuted || '64748B',
      primary: picked.primary,
      secondary: picked.secondary,
      accent: picked.accent,
      line: profile?.colorSystem.line || 'CBD5E1',
      coverBg: picked.coverBg,
      coverText: picked.coverText,
      coverMuted: hexLuminance(picked.coverBg) < 0.45 ? 'CBD5E1' : '64748B',
      coverAccent: picked.accent,
      tableHeaderBg: picked.primary,
      tableHeaderText: hexLuminance(picked.primary) < 0.5 ? 'FFFFFF' : '111827',
      tableStripeBg: hexLuminance(picked.bg) < 0.35 ? '1E293B' : 'F8FAFC',
      chartColors: picked.chartColors.length >= 3 ? picked.chartColors : [picked.primary, picked.secondary, picked.accent, '64748B'],
    },
    typography: {
      headingFont,
      bodyFont,
      titleSizePt: profile?.typographySystem.display_cover.fontSizePt || 34,
      slideTitleSizePt: profile?.typographySystem.slide_heading.fontSizePt || 22,
      bodySizePt: profile?.typographySystem.body.fontSizePt || 11.5,
      captionSizePt: profile?.typographySystem.caption.fontSizePt || 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.58,
      marginTop: 0.4,
      marginBottom: 0.36,
      cardRadius: isSerif ? 0.03 : 0.06,
      borderWidth: 0.75,
      density: (profile?.compositionRules.avgWhitespaceRatio || 0.4) >= 0.48 ? 'airy' : 'balanced',
    },
    defaultCoverArchetype: recommendedCoverArchetype,
    preferredLayouts: ['executive_summary', 'kpi_cards', 'two_column', 'table', 'chart', 'conclusion'],
    designFreedom: 'adaptive_editorial',
    createdAt: now,
    updatedAt: now,
    sourceReferenceName: input.fileName,
    referenceProfile: profile,
  };

  return {
    referenceId,
    fileName: input.fileName,
    format,
    analyzedAt: now,
    extractedColors: Array.from(new Set(rawColors)).slice(0, 10),
    extractedFonts: rawFonts.slice(0, 8),
    visualTone,
    recommendedCoverArchetype,
    suggestedPresetSpec,
    profile,
    referenceTextFingerprints,
    warnings,
    strictlyDesignOnly: true,
    optInAsContentSource: false,
  };
}
