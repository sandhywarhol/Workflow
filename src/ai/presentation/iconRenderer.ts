/**
 * Presentation Generator v1.2 — Hybrid PowerPoint Icon Renderer
 *
 * Supports two rendering methods:
 *  A. Native PowerPoint Shapes (`native_shape`) — editable geometric icons built from native
 *     PowerPoint shapes/lines (`target`, `bar-chart`, `layers`, `calendar`, `clock`, `monitor`).
 *  B. SVG Vector Icons (`svg`) — valid, self-contained Lucide outline SVGs embedded cleanly as
 *     vector media (`image/svg+xml;base64`) with preserved 1:1 aspect ratio and zero network calls.
 *
 * Every rendered icon emits a TrackedIconElement for deterministic PresentationLayoutAudit.
 */
import PptxGenJS from 'pptxgenjs';
import {
  APPROVED_ICON_COLORS,
  ApprovedIconColor,
  CuratedIconDef,
  ICON_CONTAINER_BG,
  ICON_CONTAINER_BORDER,
  IconRenderMethod,
  buildLucideSvg,
  validateSvgVectorMarkup,
} from './iconRegistry';
import type { TrackedIconElement, TrackedSlideElement } from './layoutEngine';

export interface RenderIconParams {
  pptx: PptxGenJS;
  slide: PptxGenJS.Slide;
  slideNumber: number;
  icon: CuratedIconDef;
  x: number;
  y: number;
  size: number;
  color?: ApprovedIconColor;
  component: TrackedIconElement['component'];
  withContainer?: boolean;
  trackElement?: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void;
  trackIcon?: (ic: TrackedIconElement) => void;
}

function toBase64Utf8(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  // Browser / Electron renderer fallback
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Renders simple geometric icons using 100% native editable PowerPoint shapes & lines.
 * Returns true if handled natively, false to fall back to SVG vector embedding.
 */
function renderNativeShapeIcon(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  iconId: string,
  x: number,
  y: number,
  size: number,
  color: string,
): boolean {
  const s = size;
  const pt = Math.max(1.1, Number((s * 5.2).toFixed(2)));

  if (iconId === 'target') {
    // Outer ring
    slide.addShape(pptx.ShapeType.ellipse, {
      x: x + s * 0.08,
      y: y + s * 0.08,
      w: s * 0.84,
      h: s * 0.84,
      fill: { type: 'none' },
      line: { color, pt },
    });
    // Middle ring
    slide.addShape(pptx.ShapeType.ellipse, {
      x: x + s * 0.25,
      y: y + s * 0.25,
      w: s * 0.5,
      h: s * 0.5,
      fill: { type: 'none' },
      line: { color, pt },
    });
    // Center dot
    slide.addShape(pptx.ShapeType.ellipse, {
      x: x + s * 0.42,
      y: y + s * 0.42,
      w: s * 0.16,
      h: s * 0.16,
      fill: { color },
      line: { color, pt: 0 },
    });
    return true;
  }

  if (iconId === 'bar-chart') {
    // 3 ascending crisp native bars + baseline
    const barW = s * 0.16;
    const baseY = y + s * 0.86;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + s * 0.14,
      y: y + s * 0.54,
      w: barW,
      h: s * 0.32,
      rectRadius: 0.03,
      fill: { color },
      line: { color, pt: 0 },
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + s * 0.42,
      y: y + s * 0.36,
      w: barW,
      h: s * 0.5,
      rectRadius: 0.03,
      fill: { color },
      line: { color, pt: 0 },
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + s * 0.7,
      y: y + s * 0.16,
      w: barW,
      h: s * 0.7,
      rectRadius: 0.03,
      fill: { color },
      line: { color, pt: 0 },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.08,
      y: baseY,
      w: s * 0.84,
      h: 0,
      line: { color, pt },
    });
    return true;
  }

  if (iconId === 'layers') {
    // 3 stacked horizontal rounded bars representing portfolio layers
    const layerW = s * 0.76;
    const layerH = s * 0.16;
    const lx = x + s * 0.12;
    [0.18, 0.43, 0.68].forEach((offset, idx) => {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: lx,
        y: y + s * offset,
        w: layerW,
        h: layerH,
        rectRadius: 0.04,
        fill: idx === 0 ? { color } : { type: 'none' },
        line: { color, pt },
      });
    });
    return true;
  }

  if (iconId === 'clock') {
    slide.addShape(pptx.ShapeType.ellipse, {
      x: x + s * 0.08,
      y: y + s * 0.08,
      w: s * 0.84,
      h: s * 0.84,
      fill: { type: 'none' },
      line: { color, pt },
    });
    // Vertical 12->center hand
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.5,
      y: y + s * 0.25,
      w: 0,
      h: s * 0.25,
      line: { color, pt },
    });
    // Angled center->4 o'clock hand
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.5,
      y: y + s * 0.5,
      w: s * 0.18,
      h: s * 0.1,
      line: { color, pt },
    });
    return true;
  }

  if (iconId === 'calendar') {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + s * 0.1,
      y: y + s * 0.2,
      w: s * 0.8,
      h: s * 0.7,
      rectRadius: 0.06,
      fill: { type: 'none' },
      line: { color, pt },
    });
    // Header divider line
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.1,
      y: y + s * 0.42,
      w: s * 0.8,
      h: 0,
      line: { color, pt },
    });
    // Top binding pins
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.32,
      y: y + s * 0.1,
      w: 0,
      h: s * 0.16,
      line: { color, pt },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.68,
      y: y + s * 0.1,
      w: 0,
      h: s * 0.16,
      line: { color, pt },
    });
    return true;
  }

  if (iconId === 'monitor') {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: x + s * 0.08,
      y: y + s * 0.14,
      w: s * 0.84,
      h: s * 0.56,
      rectRadius: 0.05,
      fill: { type: 'none' },
      line: { color, pt },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.5,
      y: y + s * 0.7,
      w: 0,
      h: s * 0.16,
      line: { color, pt },
    });
    slide.addShape(pptx.ShapeType.line, {
      x: x + s * 0.3,
      y: y + s * 0.86,
      w: s * 0.4,
      h: 0,
      line: { color, pt },
    });
    return true;
  }

  return false;
}

export function renderHybridIcon(params: RenderIconParams): TrackedIconElement {
  const { pptx, slide, slideNumber, icon, x, y, size, component, withContainer = true } = params;
  const color: ApprovedIconColor = params.color || APPROVED_ICON_COLORS.navy;

  const boxX = Number(x.toFixed(3));
  const boxY = Number(y.toFixed(3));
  const boxSize = Number(size.toFixed(3));

  let innerX = boxX;
  let innerY = boxY;
  let innerSize = boxSize;

  if (withContainer) {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: boxX,
      y: boxY,
      w: boxSize,
      h: boxSize,
      rectRadius: 0.08,
      fill: { color: ICON_CONTAINER_BG },
      line: { color: ICON_CONTAINER_BORDER, pt: 0.6 },
    });
    const pad = Number((boxSize * 0.2).toFixed(3));
    innerX = Number((boxX + pad).toFixed(3));
    innerY = Number((boxY + pad).toFixed(3));
    innerSize = Number((boxSize - pad * 2).toFixed(3));
  }

  let method: IconRenderMethod = icon.preferredMethod;
  let validSvg = true;

  if (method === 'native_shape') {
    const ok = renderNativeShapeIcon(pptx, slide, icon.id, innerX, innerY, innerSize, color);
    if (!ok) method = 'svg';
  }

  if (method === 'svg') {
    const svgMarkup = buildLucideSvg(icon, color, 2);
    const check = validateSvgVectorMarkup(svgMarkup);
    validSvg = check.valid;
    if (check.valid) {
      const dataUri = `data:image/svg+xml;base64,${toBase64Utf8(svgMarkup)}`;
      slide.addImage({
        data: dataUri,
        x: innerX,
        y: innerY,
        w: innerSize,
        h: innerSize,
      });
    }
  }

  params.trackElement?.({
    kind: 'icon',
    label: `icon_${component}_${icon.id}`,
    x: boxX,
    y: boxY,
    w: boxSize,
    h: boxSize,
  });

  const tracked: TrackedIconElement = {
    slideNumber,
    iconId: icon.id,
    renderMethod: method,
    component,
    x: boxX,
    y: boxY,
    w: boxSize,
    h: boxSize,
    color,
    validSvg: method === 'svg' ? validSvg : true,
  };
  params.trackIcon?.(tracked);
  return tracked;
}
