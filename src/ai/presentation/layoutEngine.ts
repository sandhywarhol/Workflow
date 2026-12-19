/**
 * Presentation Generator v1.1 — Shared Layout Engine & Deterministic Bounds Validator
 *
 * Single source of truth for slide canvas dimensions, safe margins, responsive card/column/table
 * geometry, bounded font fitting, and deterministic element-boundary validation.
 *
 * Prevents canvas-mismatch bugs (such as PptxGenJS LAYOUT_16x9 = 10x5.625 vs 13.333x7.5)
 * by explicitly defining custom layout dimensions and validating every placed element.
 */

import { getCuratedIcon, isApprovedIconColor, type IconRenderMethod } from './iconRegistry';

export interface CanvasMetrics {
  layoutName: string;
  width: number;
  height: number;
  safeMarginX: number;
  safeMarginTop: number;
  safeMarginBottom: number;
  contentX: number;
  contentW: number;
  headerY: number;
  headerH: number;
  dividerY: number;
  bodyBottomY: number;
  footerRuleY: number;
  footerY: number;
  footerH: number;
}

export interface TrackedSlideElement {
  slideNumber: number;
  kind: 'shape' | 'text' | 'table' | 'chart' | 'card' | 'badge' | 'line' | 'icon';
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fullBleed?: boolean;
}

export interface TrackedIconElement {
  slideNumber: number;
  iconId: string;
  renderMethod: IconRenderMethod;
  component: 'section_header' | 'kpi_card' | 'info_card' | 'process_step' | 'category_grid';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  validSvg?: boolean;
}

export interface IconAuditViolation {
  slideNumber: number;
  iconId: string;
  component: string;
  reason: string;
}

export interface IconAuditSummary {
  totalIcons: number;
  nativeShapeIcons: number;
  svgIcons: number;
  passed: boolean;
  violations: IconAuditViolation[];
}

export interface LayoutBoundsViolation {
  slideNumber: number;
  kind: string;
  label: string;
  reason: string;
  box: { x: number; y: number; w: number; h: number };
}

export interface PresentationLayoutAudit {
  passed: boolean;
  canvasWidth: number;
  canvasHeight: number;
  safeMarginX: number;
  safeMarginBottom: number;
  elementsChecked: number;
  violations: LayoutBoundsViolation[];
  iconAudit: IconAuditSummary;
}

export function getCanvasMetrics(layout: '16x9' | 'a4' = '16x9'): CanvasMetrics {
  if (layout === 'a4') {
    const width = 11.693;
    const height = 8.268;
    const safeMarginX = 0.6;
    const safeMarginTop = 0.28;
    const safeMarginBottom = 0.24;
    return {
      layoutName: 'CW_A4_LANDSCAPE',
      width,
      height,
      safeMarginX,
      safeMarginTop,
      safeMarginBottom,
      contentX: safeMarginX,
      contentW: Number((width - safeMarginX * 2).toFixed(3)),
      headerY: 0.28,
      headerH: 0.56,
      dividerY: 0.94,
      bodyBottomY: height - 0.78,
      footerRuleY: height - 0.58,
      footerY: height - 0.52,
      footerH: 0.28,
    };
  }

  // Standard 16:9 Widescreen (13.333" x 7.5")
  const width = 13.333;
  const height = 7.5;
  const safeMarginX = 0.65;
  const safeMarginTop = 0.26;
  const safeMarginBottom = 0.22;
  return {
    layoutName: 'CW_16x9_WIDE',
    width,
    height,
    safeMarginX,
    safeMarginTop,
    safeMarginBottom,
    contentX: safeMarginX,
    contentW: Number((width - safeMarginX * 2).toFixed(3)), // 12.033"
    headerY: 0.26,
    headerH: 0.56,
    dividerY: 0.92,
    bodyBottomY: 6.76,
    footerRuleY: 6.92,
    footerY: 6.98,
    footerH: 0.30,
  };
}

/**
 * Estimates wrapped line count for Calibri/sans-serif text inside a given width (inches) and font size (pt).
 */
export function estimateWrappedLines(text: string, widthInches: number, fontSizePt: number): number {
  if (!text) return 1;
  // Average character width for Calibri is ~0.48 * fontSizePt / 72 inches (conservative: 0.53 for safety)
  const avgCharInches = (fontSizePt * 0.53) / 72;
  const charsPerLine = Math.max(8, Math.floor(widthInches / avgCharInches));
  const paragraphs = String(text).split(/\r?\n/);
  let total = 0;
  for (const p of paragraphs) {
    total += Math.max(1, Math.ceil(p.length / charsPerLine));
  }
  return total;
}

/**
 * Computes a bounded, readable font size so a list of bullets fits inside (widthInches, heightInches).
 * Never shrinks below `minFontPt` (readable floor).
 */
export function computeBoundedBulletFontSize(
  bullets: string[],
  widthInches: number,
  heightInches: number,
  preferredPt = 14.5,
  minFontPt = 11.5,
): number {
  for (let pt = preferredPt; pt >= minFontPt; pt -= 0.5) {
    const lineH = (pt * 1.38) / 72;
    const paraGap = (pt * 0.65) / 72;
    let usedH = 0;
    for (const b of bullets) {
      usedH += estimateWrappedLines(b, Math.max(1, widthInches - 0.25), pt) * lineH + paraGap;
    }
    if (usedH <= heightInches) return pt;
  }
  return minFontPt;
}

/**
 * Computes responsive weighted column widths whose exact sum equals `totalWidth`.
 * Guarantees no table ever exceeds the slide content area.
 */
export function computeResponsiveTableColWidths(
  headers: string[],
  rows: string[][],
  totalWidth: number,
): number[] {
  const colCount = headers.length;
  if (colCount <= 0) return [];

  const weights = headers.map((h, colIdx) => {
    const cellLengths = rows.map((r) => String(r[colIdx] || '').length);
    const maxLen = Math.max(String(h || '').length, ...cellLengths, 6);
    // Dampen extreme differences with sqrt-like compression while preserving readable space for long columns
    return Math.min(48, Math.max(10, Math.round(Math.pow(maxLen, 0.72) * 3)));
  });

  const weightSum = weights.reduce((a, b) => a + b, 0) || colCount;
  const minColW = Math.min(1.15, totalWidth / (colCount * 1.4));
  const rawWidths = weights.map((w) => Math.max(minColW, (w / weightSum) * totalWidth));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  const scale = totalWidth / rawSum;

  const finalWidths = rawWidths.map((w) => Number((w * scale).toFixed(3)));
  // Adjust last column for rounding drift so sum === totalWidth exactly
  const drift = Number((totalWidth - finalWidths.reduce((a, b) => a + b, 0)).toFixed(3));
  finalWidths[finalWidths.length - 1] = Number((finalWidths[finalWidths.length - 1] + drift).toFixed(3));
  return finalWidths;
}

/**
 * Computes responsive KPI card grid boxes strictly inside `(contentX, startY, contentW, availH)`.
 * Automatically wraps into 2 rows if > 4 cards so cards never clip or become unreadably narrow.
 */
export function computeKpiCardBoxes(
  count: number,
  contentX: number,
  startY: number,
  contentW: number,
  maxRowH = 2.05,
  gapX = 0.22,
  gapY = 0.2,
): Array<{ x: number; y: number; w: number; h: number }> {
  if (count <= 0) return [];
  const cols = count <= 4 ? count : Math.ceil(count / 2);
  const rows = count <= 4 ? 1 : 2;
  const cardW = Number(((contentW - gapX * (cols - 1)) / cols).toFixed(3));
  const cardH = rows === 1 ? maxRowH : Number(Math.min(maxRowH, 1.85).toFixed(3));

  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = Number((contentX + c * (cardW + gapX)).toFixed(3));
    const y = Number((startY + r * (cardH + gapY)).toFixed(3));
    boxes.push({ x, y, w: cardW, h: cardH });
  }
  return boxes;
}

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  tol = 0.015,
): boolean {
  return (
    a.x < b.x + b.w - tol &&
    a.x + a.w > b.x + tol &&
    a.y < b.y + b.h - tol &&
    a.y + a.h > b.y + tol
  );
}

/**
 * Deterministic layout bounds validator across every registered slide element AND icon.
 * Verifies:
 *   x >= 0, y >= 0, x + w <= canvas.width - safeMarginX (or canvas.width if fullBleed),
 *   y + h <= canvas.height - safeMarginBottom (or canvas.height if fullBleed),
 *   plus icon registry membership, approved color, 1:1 aspect ratio, valid SVG,
 *   consistent sizing per component, and zero overlap with protected content boxes.
 */
export function validateSlideLayoutBounds(
  elements: TrackedSlideElement[],
  canvas: CanvasMetrics,
  icons: TrackedIconElement[] = [],
): PresentationLayoutAudit {
  const EPS = 0.015;
  const violations: LayoutBoundsViolation[] = [];
  const iconViolations: IconAuditViolation[] = [];

  for (const el of elements) {
    const maxX = el.fullBleed ? canvas.width : canvas.width - canvas.safeMarginX;
    const maxY = el.fullBleed ? canvas.height : canvas.height - canvas.safeMarginBottom;
    const minX = el.fullBleed ? 0 : canvas.safeMarginX - 0.02;

    if (el.x < -EPS || (!el.fullBleed && el.x < minX - EPS)) {
      violations.push({
        slideNumber: el.slideNumber,
        kind: el.kind,
        label: el.label,
        reason: `Left overflow: x=${el.x.toFixed(3)} < minX=${minX.toFixed(3)}`,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
      });
    }
    if (el.y < -EPS) {
      violations.push({
        slideNumber: el.slideNumber,
        kind: el.kind,
        label: el.label,
        reason: `Top overflow: y=${el.y.toFixed(3)} < 0`,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
      });
    }
    if (el.w < 0 || el.h < 0) {
      violations.push({
        slideNumber: el.slideNumber,
        kind: el.kind,
        label: el.label,
        reason: `Negative dimension: w=${el.w.toFixed(3)}, h=${el.h.toFixed(3)}`,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
      });
    }
    if (el.x + el.w > maxX + EPS) {
      violations.push({
        slideNumber: el.slideNumber,
        kind: el.kind,
        label: el.label,
        reason: `Right overflow: x+w=${(el.x + el.w).toFixed(3)} > maxX=${maxX.toFixed(3)}`,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
      });
    }
    if (el.y + el.h > maxY + EPS) {
      violations.push({
        slideNumber: el.slideNumber,
        kind: el.kind,
        label: el.label,
        reason: `Bottom overflow: y+h=${(el.y + el.h).toFixed(3)} > maxY=${maxY.toFixed(3)}`,
        box: { x: el.x, y: el.y, w: el.w, h: el.h },
      });
    }
  }

  // Validate icons (registry, method, color, aspect ratio, SVG validity, safe bounds, protected overlap, sizing consistency)
  const componentSizeBySlide = new Map<string, number>();
  const protectedKinds = new Set<TrackedSlideElement['kind']>(['text', 'table', 'chart', 'badge']);

  for (const ic of icons) {
    if (!getCuratedIcon(ic.iconId)) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Unknown icon ID "${ic.iconId}" (not in curated registry)`,
      });
    }
    if (ic.renderMethod !== 'native_shape' && ic.renderMethod !== 'svg') {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Invalid renderMethod "${String(ic.renderMethod)}"`,
      });
    }
    if (!isApprovedIconColor(ic.color)) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Unapproved icon color "${ic.color}" (must be navy, charcoal, or medium grey)`,
      });
    }
    if (ic.w <= 0 || ic.h <= 0 || Math.abs(ic.w - ic.h) > EPS) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Broken 1:1 aspect ratio: w=${ic.w.toFixed(3)}, h=${ic.h.toFixed(3)}`,
      });
    }
    if (ic.renderMethod === 'svg' && ic.validSvg === false) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Invalid SVG markup for icon "${ic.iconId}"`,
      });
    }
    const maxX = canvas.width - canvas.safeMarginX;
    const maxY = canvas.height - canvas.safeMarginBottom;
    if (
      ic.x < canvas.safeMarginX - 0.02 - EPS ||
      ic.y < -EPS ||
      ic.x + ic.w > maxX + EPS ||
      ic.y + ic.h > maxY + EPS
    ) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Icon exceeds slide safe area: (${ic.x.toFixed(2)}, ${ic.y.toFixed(2)}, ${ic.w.toFixed(2)}x${ic.h.toFixed(2)})`,
      });
    }

    // Check overlap against protected content boxes on the same slide
    const sameSlideProtected = elements.filter(
      (e) => e.slideNumber === ic.slideNumber && protectedKinds.has(e.kind),
    );
    for (const pe of sameSlideProtected) {
      if (boxesOverlap(ic, pe)) {
        iconViolations.push({
          slideNumber: ic.slideNumber,
          iconId: ic.iconId,
          component: ic.component,
          reason: `Icon overlaps protected ${pe.kind} ("${pe.label}")`,
        });
      }
    }

    // Check consistent icon sizing within the same component type on a slide
    const sizeKey = `${ic.slideNumber}|${ic.component}`;
    const prevSize = componentSizeBySlide.get(sizeKey);
    if (prevSize == null) {
      componentSizeBySlide.set(sizeKey, ic.w);
    } else if (Math.abs(prevSize - ic.w) > EPS) {
      iconViolations.push({
        slideNumber: ic.slideNumber,
        iconId: ic.iconId,
        component: ic.component,
        reason: `Inconsistent icon size within ${ic.component}: ${ic.w.toFixed(3)}" vs ${prevSize.toFixed(3)}"`,
      });
    }
  }

  const iconAudit: IconAuditSummary = {
    totalIcons: icons.length,
    nativeShapeIcons: icons.filter((i) => i.renderMethod === 'native_shape').length,
    svgIcons: icons.filter((i) => i.renderMethod === 'svg').length,
    passed: iconViolations.length === 0,
    violations: iconViolations,
  };

  return {
    passed: violations.length === 0 && iconAudit.passed,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    safeMarginX: canvas.safeMarginX,
    safeMarginBottom: canvas.safeMarginBottom,
    elementsChecked: elements.length,
    violations,
    iconAudit,
  };
}
