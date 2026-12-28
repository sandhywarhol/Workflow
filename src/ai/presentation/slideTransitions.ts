/**
 * Native PowerPoint OOXML Slide Transition Injector
 *
 * PptxGenJS v4 does not expose native `<p:transition>` generation, so this module
 * injects standards-compliant ECMA-376 + MS-PPTX `<p:transition>` metadata directly
 * into each `ppt/slides/slideN.xml` inside the exported `.pptx` archive via JSZip.
 *
 * Guarantees:
 * - Slide-to-slide transitions ONLY (never inserts `<p:timing>` or object animations).
 * - Preserves 100% of editable text, shapes, tables, charts, layouts, and media.
 * - Default: Fade, 0.7s (700ms via `p14:dur="700"`), manual On Click (`advClick="1"`).
 * - Morph uses MS-PPTX `p159:morph option="byObject"` wrapped in `<mc:AlternateContent>`
 *   with a clean `<p:fade/>` fallback for older PowerPoint / non-Morph viewers.
 */
import JSZip from 'jszip';
import type { SlideTransitionConfig, SlideTransitionType } from './types';

export const DEFAULT_SLIDE_TRANSITION: SlideTransitionConfig = {
  type: 'fade',
  durationSec: 0.7,
  advanceOnClick: true,
};

export const TRANSITION_DURATION_PRESETS: readonly number[] = [0.4, 0.7, 1.0, 1.5];

export function normalizeSlideTransition(cfg?: Partial<SlideTransitionConfig> | null): SlideTransitionConfig {
  const validTypes: SlideTransitionType[] = ['fade', 'morph', 'push', 'none'];
  const type: SlideTransitionType =
    cfg?.type && validTypes.includes(cfg.type) ? cfg.type : DEFAULT_SLIDE_TRANSITION.type;
  const rawDur = typeof cfg?.durationSec === 'number' && Number.isFinite(cfg.durationSec)
    ? cfg.durationSec
    : DEFAULT_SLIDE_TRANSITION.durationSec;
  const durationSec = Math.round(Math.min(3.0, Math.max(0.2, rawDur)) * 10) / 10;
  return {
    type,
    durationSec,
    advanceOnClick: cfg?.advanceOnClick !== false,
  };
}

/**
 * Builds valid ECMA-376 + MS-PPTX `<mc:AlternateContent>` slide transition XML.
 * Returns empty string when `type === 'none'`.
 */
export function buildSlideTransitionXml(rawCfg?: Partial<SlideTransitionConfig> | null): string {
  const cfg = normalizeSlideTransition(rawCfg);
  if (cfg.type === 'none') return '';

  const durMs = Math.round(cfg.durationSec * 1000);
  const spd = durMs <= 500 ? 'fast' : durMs <= 1000 ? 'med' : 'slow';
  const advClick = cfg.advanceOnClick ? '1' : '0';

  if (cfg.type === 'fade') {
    return (
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
      `<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">` +
      `<p:transition spd="${spd}" p14:dur="${durMs}" advClick="${advClick}"><p:fade/></p:transition>` +
      `</mc:Choice>` +
      `<mc:Fallback>` +
      `<p:transition spd="${spd}" advClick="${advClick}"><p:fade/></p:transition>` +
      `</mc:Fallback>` +
      `</mc:AlternateContent>`
    );
  }

  if (cfg.type === 'push') {
    return (
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
      `<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">` +
      `<p:transition spd="${spd}" p14:dur="${durMs}" advClick="${advClick}"><p:push dir="l"/></p:transition>` +
      `</mc:Choice>` +
      `<mc:Fallback>` +
      `<p:transition spd="${spd}" advClick="${advClick}"><p:push dir="l"/></p:transition>` +
      `</mc:Fallback>` +
      `</mc:AlternateContent>`
    );
  }

  // Morph (PowerPoint 2019+/365 native p159:morph with safe Fade fallback)
  return (
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
    `<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p159">` +
    `<p:transition spd="${spd}" p14:dur="${durMs}" advClick="${advClick}"><p159:morph option="byObject"/></p:transition>` +
    `</mc:Choice>` +
    `<mc:Fallback>` +
    `<p:transition spd="${spd}" advClick="${advClick}"><p:fade/></p:transition>` +
    `</mc:Fallback>` +
    `</mc:AlternateContent>`
  );
}

/**
 * Injects or removes `<p:transition>` on a single slide XML string following
 * ECMA-376 `CT_Slide` child order: `cSld` -> `clrMapOvr?` -> `transition?` -> `timing?` -> `extLst?`.
 */
export function injectTransitionIntoSlideXml(slideXml: string, transitionXml: string): string {
  // Strip any existing transition block (either wrapped in mc:AlternateContent or bare p:transition)
  let cleaned = slideXml
    .replace(/<mc:AlternateContent[^>]*>[\s\S]*?<p:transition[\s\S]*?<\/mc:AlternateContent>/g, '')
    .replace(/<p:transition\b[\s\S]*?(?:\/>|<\/p:transition>)/g, '');

  if (!transitionXml) return cleaned;

  // Insert right after </p:clrMapOvr> if present, otherwise after </p:cSld>, otherwise before </p:sld>
  if (cleaned.includes('</p:clrMapOvr>')) {
    return cleaned.replace('</p:clrMapOvr>', `</p:clrMapOvr>${transitionXml}`);
  }
  if (cleaned.includes('</p:cSld>')) {
    return cleaned.replace('</p:cSld>', `</p:cSld>${transitionXml}`);
  }
  return cleaned.replace('</p:sld>', `${transitionXml}</p:sld>`);
}

/**
 * Post-processes an exported PPTX base64 string to embed native PowerPoint
 * slide transitions consistently across all slides.
 */
export async function applySlideTransitionsToPptxBase64(
  base64: string,
  rawCfg?: Partial<SlideTransitionConfig> | null,
): Promise<{ base64: string; slideCount: number; config: SlideTransitionConfig }> {
  const config = normalizeSlideTransition(rawCfg);
  const transitionXml = buildSlideTransitionXml(config);

  const zip = await JSZip.loadAsync(base64, { base64: true });
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/)?.[1] || 0);
      return na - nb;
    });

  for (const slidePath of slidePaths) {
    const file = zip.file(slidePath);
    if (!file) continue;
    const xml = await file.async('string');
    const updated = injectTransitionIntoSlideXml(xml, transitionXml);
    zip.file(slidePath, updated);
  }

  const nextBase64 = await zip.generateAsync({
    type: 'base64',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    base64: nextBase64,
    slideCount: slidePaths.length,
    config,
  };
}
