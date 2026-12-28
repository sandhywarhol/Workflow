/**
 * Presentation Generator Phase B — Built-in Design Style Presets & Precedence Resolver
 *
 * Provides 6 genuinely distinct built-in presentation design systems (palettes, font pairings,
 * spacing densities, cover archetypes, table/chart styling, and adaptive design freedom).
 * Also resolves deterministic precedence when Built-in Preset, Custom Preset, and/or
 * Uploaded Design Reference are combined.
 */
import type {
  CoverArchetypeId,
  DesignFreedomMode,
  DesignPresetId,
  DesignPresetSpec,
  DesignReferenceAnalysis,
} from './types';

export const BUILTIN_DESIGN_PRESETS: DesignPresetSpec[] = [
  {
    id: 'editorial_minimalist',
    name: 'Editorial Minimalist',
    description: 'Warm alabaster canvas, espresso charcoal ink, terracotta editorial accents, Georgia serif headings, generous whitespace.',
    isBuiltIn: true,
    category: 'editorial',
    palette: {
      bg: 'FBF9F6',
      surface: 'FFFFFF',
      surfaceAlt: 'F4EFE8',
      text: '1C1917',
      muted: '6B655E',
      primary: '292524',
      secondary: '78716C',
      accent: 'B45309',
      line: 'E7E0D6',
      coverBg: 'F5EFE6',
      coverText: '1C1917',
      coverMuted: '6B655E',
      coverAccent: 'B45309',
      tableHeaderBg: '292524',
      tableHeaderText: 'FBF9F6',
      tableStripeBg: 'F6F2EB',
      chartColors: ['B45309', '292524', '78716C', 'D97706', '57534E'],
    },
    typography: {
      headingFont: 'Georgia',
      bodyFont: 'Calibri',
      accentFont: 'Georgia',
      titleSizePt: 34,
      slideTitleSizePt: 22,
      bodySizePt: 11.5,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.65,
      marginTop: 0.45,
      marginBottom: 0.4,
      cardRadius: 0.04,
      borderWidth: 0.6,
      density: 'airy',
    },
    defaultCoverArchetype: 'editorial_asymmetric',
    preferredLayouts: ['executive_summary', 'two_column', 'kpi_cards', 'bullets', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
  {
    id: 'modern_corporate',
    name: 'Modern Corporate',
    description: 'Crisp slate-white canvas, authoritative executive navy, disciplined teal secondary accents, balanced boardroom hierarchy.',
    isBuiltIn: true,
    category: 'corporate',
    palette: {
      bg: 'F8FAFC',
      surface: 'FFFFFF',
      surfaceAlt: 'EEF4FA',
      text: '1E293B',
      muted: '64748B',
      primary: '1E3A5F',
      secondary: '0F766E',
      accent: '2563EB',
      line: 'CBD5E1',
      coverBg: '1E3A5F',
      coverText: 'FFFFFF',
      coverMuted: 'CBD5E1',
      coverAccent: '14B8A6',
      tableHeaderBg: '1E3A5F',
      tableHeaderText: 'FFFFFF',
      tableStripeBg: 'F1F5F9',
      chartColors: ['1E3A5F', '0F766E', '2563EB', '64748B', 'D97706'],
    },
    typography: {
      headingFont: 'Calibri',
      bodyFont: 'Calibri',
      titleSizePt: 32,
      slideTitleSizePt: 21,
      bodySizePt: 11.5,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.55,
      marginTop: 0.38,
      marginBottom: 0.35,
      cardRadius: 0.06,
      borderWidth: 0.75,
      density: 'balanced',
    },
    defaultCoverArchetype: 'minimalist_corporate',
    preferredLayouts: ['executive_summary', 'kpi_cards', 'table', 'chart', 'process', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
  {
    id: 'creative_agency',
    name: 'Creative Agency',
    description: 'High-contrast studio ink cover, vivid coral-crimson and electric indigo accents, bold asymmetric geometric framing.',
    isBuiltIn: true,
    category: 'creative',
    palette: {
      bg: 'FFFFFF',
      surface: 'FAFAFA',
      surfaceAlt: 'FFF1F2',
      text: '0F172A',
      muted: '475569',
      primary: '0F172A',
      secondary: '4F46E5',
      accent: 'E11D48',
      line: 'E2E8F0',
      coverBg: '0F172A',
      coverText: 'FFFFFF',
      coverMuted: '94A3B8',
      coverAccent: 'FB7185',
      tableHeaderBg: '0F172A',
      tableHeaderText: 'FFFFFF',
      tableStripeBg: 'F8FAFC',
      chartColors: ['E11D48', '4F46E5', '0EA5E9', '0F172A', 'F59E0B'],
    },
    typography: {
      headingFont: 'Trebuchet MS',
      bodyFont: 'Arial',
      accentFont: 'Trebuchet MS',
      titleSizePt: 36,
      slideTitleSizePt: 23,
      bodySizePt: 11.5,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.6,
      marginTop: 0.42,
      marginBottom: 0.38,
      cardRadius: 0.08,
      borderWidth: 1.0,
      density: 'balanced',
    },
    defaultCoverArchetype: 'geometric_composition',
    preferredLayouts: ['category_grid', 'two_column', 'info_cards', 'process', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
  {
    id: 'luxury_minimal',
    name: 'Luxury Minimal',
    description: 'Obsidian cover, ivory parchment content slides, muted champagne gold rules, classic Georgia serif typography.',
    isBuiltIn: true,
    category: 'luxury',
    palette: {
      bg: 'FAF8F5',
      surface: 'FFFFFF',
      surfaceAlt: 'F3EFE9',
      text: '18181B',
      muted: '71717A',
      primary: '18181B',
      secondary: '52525B',
      accent: '9A7B4F',
      line: 'E4DDD3',
      coverBg: '111111',
      coverText: 'FAF8F5',
      coverMuted: 'A1A1AA',
      coverAccent: 'C5A572',
      tableHeaderBg: '18181B',
      tableHeaderText: 'FAF8F5',
      tableStripeBg: 'F5F1EB',
      chartColors: ['9A7B4F', '18181B', '71717A', 'C5A572', '3F3F46'],
    },
    typography: {
      headingFont: 'Georgia',
      bodyFont: 'Calibri',
      accentFont: 'Georgia',
      titleSizePt: 35,
      slideTitleSizePt: 22,
      bodySizePt: 11,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.7,
      marginTop: 0.48,
      marginBottom: 0.42,
      cardRadius: 0.02,
      borderWidth: 0.5,
      density: 'airy',
    },
    defaultCoverArchetype: 'typography_dominant',
    preferredLayouts: ['executive_summary', 'two_column', 'kpi_cards', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
  {
    id: 'swiss_editorial',
    name: 'Swiss Editorial',
    description: 'Stark International Typographic Style: pure white canvas, Swiss black grid rules, vermilion red signal accent, crisp sans-serif.',
    isBuiltIn: true,
    category: 'swiss',
    palette: {
      bg: 'FFFFFF',
      surface: 'FFFFFF',
      surfaceAlt: 'F3F4F6',
      text: '111827',
      muted: '4B5563',
      primary: '111827',
      secondary: '374151',
      accent: 'DC2626',
      line: 'D1D5DB',
      coverBg: 'FFFFFF',
      coverText: '111827',
      coverMuted: '4B5563',
      coverAccent: 'DC2626',
      tableHeaderBg: '111827',
      tableHeaderText: 'FFFFFF',
      tableStripeBg: 'F9FAFB',
      chartColors: ['DC2626', '111827', '6B7280', '991B1B', '374151'],
    },
    typography: {
      headingFont: 'Arial',
      bodyFont: 'Arial',
      titleSizePt: 36,
      slideTitleSizePt: 23,
      bodySizePt: 11,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.55,
      marginTop: 0.4,
      marginBottom: 0.35,
      cardRadius: 0,
      borderWidth: 1.0,
      density: 'balanced',
    },
    defaultCoverArchetype: 'typography_dominant',
    preferredLayouts: ['two_column', 'table', 'kpi_cards', 'bullets', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
  {
    id: 'data_driven_pro',
    name: 'Data-Driven Pro',
    description: 'Analytical snow canvas, deep steel blue header, high-legibility multi-series chart palette, structured KPI and table density.',
    isBuiltIn: true,
    category: 'data',
    palette: {
      bg: 'F4F7FB',
      surface: 'FFFFFF',
      surfaceAlt: 'E8F0F8',
      text: '0F172A',
      muted: '475569',
      primary: '0F2942',
      secondary: '0284C7',
      accent: '059669',
      line: 'CBD5E1',
      coverBg: '0F2942',
      coverText: 'FFFFFF',
      coverMuted: '94A3B8',
      coverAccent: '38BDF8',
      tableHeaderBg: '0F2942',
      tableHeaderText: 'FFFFFF',
      tableStripeBg: 'EFF6FF',
      chartColors: ['0284C7', '059669', '0F2942', 'D97706', '7C3AED'],
    },
    typography: {
      headingFont: 'Calibri',
      bodyFont: 'Arial',
      titleSizePt: 31,
      slideTitleSizePt: 20.5,
      bodySizePt: 11,
      captionSizePt: 8.5,
      uppercaseEyebrow: true,
    },
    spacing: {
      marginX: 0.5,
      marginTop: 0.36,
      marginBottom: 0.34,
      cardRadius: 0.05,
      borderWidth: 0.75,
      density: 'compact',
    },
    defaultCoverArchetype: 'minimalist_corporate',
    preferredLayouts: ['kpi_cards', 'chart', 'table', 'two_column', 'conclusion'],
    designFreedom: 'adaptive_editorial',
  },
];

export function getBuiltInDesignPreset(id?: string): DesignPresetSpec {
  return (
    BUILTIN_DESIGN_PRESETS.find((p) => p.id === id) ||
    BUILTIN_DESIGN_PRESETS.find((p) => p.id === 'modern_corporate')!
  );
}

/**
 * Deterministic Design Precedence Resolution:
 * 1. Base Preset = Custom Preset (if selected & found) else Built-in Preset (defaults to `modern_corporate`).
 * 2. If a Design Reference (`designReference`) is active:
 *    - Reference palette & extracted fonts take precedence over base preset colors/fonts,
 *      while preserving base preset spacing & structural tokens.
 * 3. Explicit workspace `coverArchetype` and `designFreedom` override preset defaults.
 */
export function resolveActiveDesignPreset(params: {
  designPresetId?: DesignPresetId | string;
  customPresetId?: string;
  customPresets?: DesignPresetSpec[];
  designReference?: DesignReferenceAnalysis;
  coverArchetype?: CoverArchetypeId;
  designFreedom?: DesignFreedomMode;
}): {
  preset: DesignPresetSpec;
  coverArchetype: CoverArchetypeId;
  designFreedom: DesignFreedomMode;
  precedenceNote: string;
} {
  const customMatch = params.customPresetId
    ? (params.customPresets || []).find((p) => p.id === params.customPresetId && !p.archived)
    : undefined;
  const basePreset = customMatch || getBuiltInDesignPreset(params.designPresetId);

  let effective: DesignPresetSpec = {
    ...basePreset,
    palette: { ...basePreset.palette, chartColors: [...basePreset.palette.chartColors] },
    typography: { ...basePreset.typography },
    spacing: { ...basePreset.spacing },
  };
  let precedenceNote = customMatch
    ? `Custom preset "${customMatch.name}"`
    : `Built-in preset "${basePreset.name}"`;

  if (params.designReference?.suggestedPresetSpec) {
    const refSpec = params.designReference.suggestedPresetSpec;
    effective = {
      ...effective,
      id: `${effective.id}+ref`,
      name: `${refSpec.name} (ref: ${params.designReference.fileName})`,
      sourceReferenceName: params.designReference.fileName,
      palette: { ...refSpec.palette, chartColors: [...refSpec.palette.chartColors] },
      typography: {
        ...effective.typography,
        headingFont: refSpec.typography.headingFont || effective.typography.headingFont,
        bodyFont: refSpec.typography.bodyFont || effective.typography.bodyFont,
      },
      defaultCoverArchetype: refSpec.defaultCoverArchetype || effective.defaultCoverArchetype,
      referenceProfile: params.designReference.profile || refSpec.referenceProfile || effective.referenceProfile,
    };
    precedenceNote = `Design Reference "${params.designReference.fileName}" overrides palette & typography over ${precedenceNote}`;
  }

  const coverArchetype = params.coverArchetype || effective.defaultCoverArchetype;
  const designFreedom = params.designFreedom || effective.designFreedom || 'adaptive_editorial';

  return { preset: effective, coverArchetype, designFreedom, precedenceNote };
}
