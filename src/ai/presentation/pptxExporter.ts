/**
 * Presentation Generator v1.1 — Editable PowerPoint (.pptx) Exporter via PptxGenJS
 *
 * Design System (Creative Workflow Minimal Management-Report Aesthetic):
 * - Explicit Widescreen 16:9 canvas (13.333" x 7.5") via defineLayout('CW_16x9_WIDE') —
 *   NEVER relies on PptxGenJS's ambiguous 'LAYOUT_16x9' (10" x 5.625").
 * - Shared CanvasMetrics & deterministic bounds validation for EVERY placed element.
 * - Background: Off-white (#F8FAFC) / White (#FFFFFF) cards.
 * - Typography: Dark Charcoal (#1E293B), Muted Slate (#64748B), Font: Calibri.
 * - Primary Accent: Deep Navy Blue (#1E3A5F), Secondary Teal (#0F766E), Border (#CBD5E1).
 * - Human-readable visual status badges (no raw technical identifiers in executive body text).
 * - 100% Native Editable PowerPoint Elements (Text boxes, Shapes, Tables, Native Charts, KPI Cards).
 */
import PptxGenJS from 'pptxgenjs';
import type {
  CoverArchetypeId,
  DesignPresetSpec,
  PresentationPlan,
  PresentationSlideSpec,
  SlideTransitionConfig,
} from './types';
import { applySlideTransitionsToPptxBase64 } from './slideTransitions';
import { getBuiltInDesignPreset } from './designPresets';
import { renderCoverSlide } from './coverRenderer';
import {
  reconstructContentSlideFromReference,
  reconstructCoverFromReference,
  type ReconstructedSlideTrace,
} from './referenceReconstructor';
import { planReferenceMatches } from './layoutMatcher';
import { detectThemeMismatch } from './assetIntelligence';
import type {
  DesignReferenceFidelityMode,
  DesignReferenceProfile,
} from './designReferenceTypes';
import {
  CanvasMetrics,
  PresentationLayoutAudit,
  TrackedIconElement,
  TrackedSlideElement,
  computeBoundedBulletFontSize,
  computeKpiCardBoxes,
  computeResponsiveTableColWidths,
  estimateWrappedLines,
  getCanvasMetrics,
  validateSlideLayoutBounds,
} from './layoutEngine';
import { formatStatusBadge, humanizeInlineStatusTokens } from './statusLabels';
import { APPROVED_ICON_COLORS, resolveSemanticIcon } from './iconRegistry';
import { renderHybridIcon } from './iconRenderer';

let COLORS = {
  bg: 'F8FAFC',
  white: 'FFFFFF',
  navy: '1E3A5F',
  navyLight: 'E8EEF5',
  teal: '0F766E',
  charcoal: '1E293B',
  slate: '64748B',
  border: 'CBD5E1',
  zebra: 'F1F5F9',
  accent: '2563EB',
  chartColors: ['1E3A5F', '0F766E', '2563EB', '64748B', 'D97706'],
};

let FONT = 'Calibri';
let HEADING_FONT = 'Calibri';

function applyDesignPresetToExporterTheme(preset: DesignPresetSpec) {
  COLORS = {
    bg: preset.palette.bg,
    white: preset.palette.surface,
    navy: preset.palette.primary,
    navyLight: preset.palette.surfaceAlt,
    teal: preset.palette.secondary,
    charcoal: preset.palette.text,
    slate: preset.palette.muted,
    border: preset.palette.line,
    zebra: preset.palette.tableStripeBg,
    accent: preset.palette.accent,
    chartColors: preset.palette.chartColors.length > 0 ? [...preset.palette.chartColors] : ['1E3A5F', '0F766E', '2563EB'],
  };
  FONT = preset.typography.bodyFont || 'Calibri';
  HEADING_FONT = preset.typography.headingFont || FONT;
}

function slugifyFileName(title: string, revision: number): string {
  const slug = String(title || 'Presentation')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return `${slug || 'Presentation'}_v${revision}.pptx`;
}

function addSlideHeaderAndFooter(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  totalSlides: number,
  deckTitle: string,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
  trackIcon: (ic: TrackedIconElement) => void,
): number {
  slide.background = { color: COLORS.bg };

  // Full-bleed top navy decorative accent bar (explicitly documented fullBleed)
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: canvas.width,
    h: 0.08,
    fill: { color: COLORS.navy },
    line: { color: COLORS.navy, pt: 0 },
  });
  track({ kind: 'shape', label: 'top_accent_bar', x: 0, y: 0, w: canvas.width, h: 0.08, fullBleed: true });

  // Compact human-readable status pills (top right, strictly inside safe area, max 2 pills)
  const rawBadges = Array.from(new Set(spec.statusLabels || [])).slice(0, 2);
  let reservedRightW = 0;
  if (rawBadges.length > 0) {
    const pillGap = 0.1;
    const pillH = 0.28;
    const pillY = canvas.headerY + 0.13;
    const styledBadges = rawBadges.map((b) => formatStatusBadge(b, lang));
    const pillWidths = styledBadges.map((sb) =>
      Number(Math.min(1.85, Math.max(1.05, sb.label.length * 0.082 + 0.28)).toFixed(3)),
    );
    const totalPillW = pillWidths.reduce((a, b) => a + b, 0) + pillGap * (pillWidths.length - 1);
    reservedRightW = totalPillW + 0.2;

    let cursorX = Number((canvas.contentX + canvas.contentW - totalPillW).toFixed(3));
    styledBadges.forEach((sb, idx) => {
      const pw = pillWidths[idx];
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cursorX,
        y: pillY,
        w: pw,
        h: pillH,
        rectRadius: 0.08,
        fill: { color: sb.bgColor },
        line: { color: sb.borderColor, pt: 0.6 },
      });
      track({ kind: 'badge', label: `status_badge_${idx}`, x: cursorX, y: pillY, w: pw, h: pillH });

      slide.addText(sb.label, {
        x: cursorX + 0.04,
        y: pillY,
        w: pw - 0.08,
        h: pillH,
        fontFace: FONT,
        fontSize: 8.5,
        bold: true,
        color: sb.textColor,
        align: 'center',
        valign: 'middle',
        wrap: false,
      });
      cursorX = Number((cursorX + pw + pillGap).toFixed(3));
    });
  }

  // Optional Icon Section Header (Component B) — omitted on dense financial tables or when no semantic match exists
  let titleOffsetX = 0;
  if (spec.layout !== 'table') {
    const headerIcon = resolveSemanticIcon(spec.icon, spec.title);
    if (headerIcon) {
      const iconSize = 0.36;
      const iconY = Number((canvas.headerY + (canvas.headerH - iconSize) / 2).toFixed(3));
      renderHybridIcon({
        pptx,
        slide,
        slideNumber: spec.slideNumber,
        icon: headerIcon,
        x: canvas.contentX,
        y: iconY,
        size: iconSize,
        color: APPROVED_ICON_COLORS.navy,
        component: 'section_header',
        withContainer: true,
        trackElement: track,
        trackIcon,
      });
      titleOffsetX = 0.48;
    }
  }

  // Slide Title (width dynamically bounded so it NEVER collides with left icon or top-right badges)
  const titleText = humanizeInlineStatusTokens(spec.title, lang);
  const titleX = Number((canvas.contentX + titleOffsetX).toFixed(3));
  const titleW = Number((canvas.contentW - titleOffsetX - reservedRightW).toFixed(3));
  const titleFontSize = estimateWrappedLines(titleText, titleW, 22) > 1 ? 19 : 22;
  slide.addText(titleText, {
    x: titleX,
    y: canvas.headerY,
    w: titleW,
    h: canvas.headerH,
    fontFace: HEADING_FONT,
    fontSize: titleFontSize,
    bold: true,
    color: COLORS.navy,
    valign: 'middle',
    wrap: true,
  });
  track({ kind: 'text', label: 'slide_title', x: titleX, y: canvas.headerY, w: titleW, h: canvas.headerH });

  // Thin divider under title
  slide.addShape(pptx.ShapeType.line, {
    x: canvas.contentX,
    y: canvas.dividerY,
    w: canvas.contentW,
    h: 0,
    line: { color: COLORS.border, pt: 1 },
  });
  track({ kind: 'line', label: 'header_divider', x: canvas.contentX, y: canvas.dividerY, w: canvas.contentW, h: 0 });

  // Key Message callout banner (auto-sized height so wrapped 2-line messages never clip)
  let bodyStartY = Number((canvas.dividerY + 0.16).toFixed(3));
  if (spec.keyMessage) {
    const cleanMsg = humanizeInlineStatusTokens(spec.keyMessage, lang);
    const calloutTextW = Number((canvas.contentW - 0.34).toFixed(3));
    const linesAt13 = estimateWrappedLines(cleanMsg, calloutTextW, 13);
    const calloutFont = linesAt13 > 2 ? 11.5 : 13;
    const estLines = estimateWrappedLines(cleanMsg, calloutTextW, calloutFont);
    const calloutH = estLines <= 1 ? 0.56 : estLines === 2 ? 0.78 : 0.94;
    const calloutY = Number((canvas.dividerY + 0.12).toFixed(3));

    slide.addShape(pptx.ShapeType.rect, {
      x: canvas.contentX,
      y: calloutY,
      w: canvas.contentW,
      h: calloutH,
      fill: { color: COLORS.navyLight },
      line: { color: COLORS.navyLight, pt: 0 },
    });
    track({ kind: 'shape', label: 'key_message_bg', x: canvas.contentX, y: calloutY, w: canvas.contentW, h: calloutH });

    slide.addShape(pptx.ShapeType.rect, {
      x: canvas.contentX,
      y: calloutY,
      w: 0.08,
      h: calloutH,
      fill: { color: COLORS.navy },
      line: { color: COLORS.navy, pt: 0 },
    });
    track({ kind: 'shape', label: 'key_message_accent', x: canvas.contentX, y: calloutY, w: 0.08, h: calloutH });

    slide.addText(cleanMsg, {
      x: Number((canvas.contentX + 0.2).toFixed(3)),
      y: Number((calloutY + 0.04).toFixed(3)),
      w: calloutTextW,
      h: Number((calloutH - 0.08).toFixed(3)),
      fontFace: FONT,
      fontSize: calloutFont,
      bold: true,
      color: COLORS.charcoal,
      valign: 'middle',
      wrap: true,
    });
    track({
      kind: 'text',
      label: 'key_message_text',
      x: Number((canvas.contentX + 0.2).toFixed(3)),
      y: Number((calloutY + 0.04).toFixed(3)),
      w: calloutTextW,
      h: Number((calloutH - 0.08).toFixed(3)),
    });

    bodyStartY = Number((calloutY + calloutH + 0.16).toFixed(3));
  }

  // Footer rule, source note & slide number (strictly inside safe area)
  slide.addShape(pptx.ShapeType.line, {
    x: canvas.contentX,
    y: canvas.footerRuleY,
    w: canvas.contentW,
    h: 0,
    line: { color: COLORS.border, pt: 0.75 },
  });
  track({ kind: 'line', label: 'footer_rule', x: canvas.contentX, y: canvas.footerRuleY, w: canvas.contentW, h: 0 });

  const sourcePrefix = lang === 'en' ? 'Source: ' : 'Sumber: ';
  const footerLeft = humanizeInlineStatusTokens(
    spec.sourceNote ? `${sourcePrefix}${spec.sourceNote}` : deckTitle,
    lang,
  );
  const numW = 1.2;
  const footerLeftW = Number((canvas.contentW - numW - 0.15).toFixed(3));
  slide.addText(footerLeft, {
    x: canvas.contentX,
    y: canvas.footerY,
    w: footerLeftW,
    h: canvas.footerH,
    fontFace: FONT,
    fontSize: 9,
    color: COLORS.slate,
    valign: 'middle',
    wrap: false,
  });
  track({ kind: 'text', label: 'footer_source', x: canvas.contentX, y: canvas.footerY, w: footerLeftW, h: canvas.footerH });

  const numX = Number((canvas.contentX + canvas.contentW - numW).toFixed(3));
  slide.addText(`${spec.slideNumber} / ${totalSlides}`, {
    x: numX,
    y: canvas.footerY,
    w: numW,
    h: canvas.footerH,
    fontFace: FONT,
    fontSize: 9,
    bold: true,
    color: COLORS.navy,
    align: 'right',
    valign: 'middle',
    wrap: false,
  });
  track({ kind: 'text', label: 'footer_page_num', x: numX, y: canvas.footerY, w: numW, h: canvas.footerH });

  return bodyStartY;
}

function renderTitleSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  plan: PresentationPlan,
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const lang = plan.language;
  slide.background = { color: COLORS.bg };

  // Full-bleed left structural navy pillar (explicitly documented fullBleed)
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 0.42,
    h: canvas.height,
    fill: { color: COLORS.navy },
    line: { color: COLORS.navy, pt: 0 },
  });
  track({ kind: 'shape', label: 'title_left_pillar', x: 0, y: 0, w: 0.42, h: canvas.height, fullBleed: true });

  const textX = 1.05;
  const textW = Number((canvas.width - canvas.safeMarginX - textX).toFixed(3));

  const kicker =
    lang === 'en' ? 'CREATIVE WORKFLOW · MANAGEMENT BRIEFING' : 'CREATIVE WORKFLOW · RINGKASAN MANAJEMEN';
  slide.addText(kicker, {
    x: textX,
    y: 1.25,
    w: textW,
    h: 0.36,
    fontFace: FONT,
    fontSize: 11,
    bold: true,
    color: COLORS.slate,
    charSpacing: 1.4,
    wrap: true,
  });
  track({ kind: 'text', label: 'title_kicker', x: textX, y: 1.25, w: textW, h: 0.36 });

  const mainTitle = humanizeInlineStatusTokens(spec.title || plan.title, lang);
  const titleSize = mainTitle.length > 52 ? 30 : 34;
  slide.addText(mainTitle, {
    x: textX,
    y: 1.72,
    w: textW,
    h: 1.65,
    fontFace: FONT,
    fontSize: titleSize,
    bold: true,
    color: COLORS.navy,
    valign: 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'title_main', x: textX, y: 1.72, w: textW, h: 1.65 });

  const sub = humanizeInlineStatusTokens(spec.subtitle || plan.subtitle || spec.keyMessage || plan.objective, lang);
  if (sub) {
    slide.addText(sub, {
      x: textX,
      y: 3.52,
      w: textW,
      h: 1.05,
      fontFace: FONT,
      fontSize: 16.5,
      color: COLORS.charcoal,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'title_subtitle', x: textX, y: 3.52, w: textW, h: 1.05 });
  }

  slide.addShape(pptx.ShapeType.rect, {
    x: textX,
    y: 4.78,
    w: 2.2,
    h: 0.07,
    fill: { color: COLORS.navy },
    line: { color: COLORS.navy, pt: 0 },
  });
  track({ kind: 'shape', label: 'title_divider', x: textX, y: 4.78, w: 2.2, h: 0.07 });

  const today = new Date().toISOString().slice(0, 10);
  const metaLines = [
    `${lang === 'en' ? 'Audience' : 'Audiens'}: ${plan.audience}`,
    `${lang === 'en' ? 'Date' : 'Tanggal'}: ${today}`,
    spec.sourceNote ? `${lang === 'en' ? 'Sources' : 'Sumber'}: ${humanizeInlineStatusTokens(spec.sourceNote, lang)}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');

  slide.addText(metaLines, {
    x: textX,
    y: 5.12,
    w: textW,
    h: 0.65,
    fontFace: FONT,
    fontSize: 11,
    color: COLORS.slate,
    valign: 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'title_metadata', x: textX, y: 5.12, w: textW, h: 0.65 });
}

function renderBulletsContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const rawBullets =
    spec.bullets && spec.bullets.length > 0
      ? spec.bullets
      : [spec.keyMessage || (lang === 'en' ? 'No additional points recorded.' : 'Tidak ada poin tambahan.')];
  const bullets = rawBullets.map((b) => humanizeInlineStatusTokens(b, lang));

  const maxCardH = Number(Math.max(1.2, canvas.bodyBottomY - startY).toFixed(3));
  const padX = 0.28;
  const padY = 0.22;
  const textX = Number((canvas.contentX + padX).toFixed(3));
  const textW = Number((canvas.contentW - padX * 2).toFixed(3));
  const maxTextH = Number((maxCardH - padY * 2).toFixed(3));

  const fontSize = computeBoundedBulletFontSize(bullets, textW, maxTextH, 14.5, 11.5);
  const paraSpaceAfter = fontSize <= 12 ? 7 : 10;

  // VIS-DEF-09: Content-proportional card height so short bullet lists never sit in giant empty boxes
  const lineH = (fontSize * 1.42) / 72;
  const paraGap = (paraSpaceAfter * 1.15) / 72;
  const estContentH = bullets.reduce(
    (sum, b) => sum + estimateWrappedLines(b, Math.max(1, textW - 0.25), fontSize) * lineH + paraGap,
    0,
  );
  const cardH = Number(Math.min(maxCardH, Math.max(1.85, estContentH + padY * 2 + 0.25)).toFixed(3));
  const textY = Number((startY + padY).toFixed(3));
  const textH = Number((cardH - padY * 2).toFixed(3));

  slide.addShape(pptx.ShapeType.rect, {
    x: canvas.contentX,
    y: startY,
    w: canvas.contentW,
    h: cardH,
    fill: { color: COLORS.white },
    line: { color: COLORS.border, pt: 0.75 },
  });
  track({ kind: 'card', label: 'bullets_card', x: canvas.contentX, y: startY, w: canvas.contentW, h: cardH });

  const textRuns = bullets.map((b) => ({
    text: b,
    options: {
      bullet: { code: '2022', color: COLORS.navy },
      paraSpaceAfter,
      fontFace: FONT,
      fontSize,
      color: COLORS.charcoal,
      breakLine: true,
    },
  }));

  slide.addText(textRuns, {
    x: textX,
    y: textY,
    w: textW,
    h: textH,
    valign: 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'bullets_text', x: textX, y: textY, w: textW, h: textH });
}

function renderTwoColumnContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const colGap = 0.28;
  const colW = Number(((canvas.contentW - colGap) / 2).toFixed(3));
  const colH = Number(Math.max(1.5, canvas.bodyBottomY - startY).toFixed(3));
  const cols = [
    { x: canvas.contentX, data: spec.leftColumn, key: 'left' },
    { x: Number((canvas.contentX + colW + colGap).toFixed(3)), data: spec.rightColumn, key: 'right' },
  ];

  for (const c of cols) {
    if (!c.data) continue;
    slide.addShape(pptx.ShapeType.rect, {
      x: c.x,
      y: startY,
      w: colW,
      h: colH,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: `col_${c.key}_card`, x: c.x, y: startY, w: colW, h: colH });

    const headH = 0.44;
    slide.addShape(pptx.ShapeType.rect, {
      x: c.x,
      y: startY,
      w: colW,
      h: headH,
      fill: { color: COLORS.navy },
      line: { color: COLORS.navy, pt: 0 },
    });
    track({ kind: 'shape', label: `col_${c.key}_header`, x: c.x, y: startY, w: colW, h: headH });

    const headText = humanizeInlineStatusTokens(c.data.heading, lang);
    slide.addText(headText, {
      x: Number((c.x + 0.16).toFixed(3)),
      y: Number((startY + 0.04).toFixed(3)),
      w: Number((colW - 0.32).toFixed(3)),
      h: Number((headH - 0.08).toFixed(3)),
      fontFace: FONT,
      fontSize: 13,
      bold: true,
      color: COLORS.white,
      valign: 'middle',
      wrap: true,
    });
    track({
      kind: 'text',
      label: `col_${c.key}_heading`,
      x: Number((c.x + 0.16).toFixed(3)),
      y: Number((startY + 0.04).toFixed(3)),
      w: Number((colW - 0.32).toFixed(3)),
      h: Number((headH - 0.08).toFixed(3)),
    });

    const items = (c.data.items || []).map((it) => humanizeInlineStatusTokens(it, lang));
    const bodyX = Number((c.x + 0.2).toFixed(3));
    const bodyY = Number((startY + headH + 0.14).toFixed(3));
    const bodyW = Number((colW - 0.4).toFixed(3));
    const bodyH = Number((colH - headH - 0.26).toFixed(3));
    const fontSize = computeBoundedBulletFontSize(items, bodyW, bodyH, 13, 11);

    const runs = items.map((it) => ({
      text: it,
      options: {
        bullet: { code: '2022', color: COLORS.navy },
        paraSpaceAfter: fontSize <= 11.5 ? 6 : 8,
        fontFace: FONT,
        fontSize,
        color: COLORS.charcoal,
        breakLine: true,
      },
    }));
    slide.addText(runs, {
      x: bodyX,
      y: bodyY,
      w: bodyW,
      h: bodyH,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: `col_${c.key}_body`, x: bodyX, y: bodyY, w: bodyW, h: bodyH });
  }
}

function renderTableContent(
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  if (!spec.table) return;
  const cleanHeaders = spec.table.headers.map((h) => humanizeInlineStatusTokens(h, lang));
  const cleanRows = spec.table.rows.map((row) => row.map((cell) => humanizeInlineStatusTokens(cell, lang)));

  const colW = computeResponsiveTableColWidths(cleanHeaders, cleanRows, canvas.contentW);
  const availH = Number(Math.max(1.5, canvas.bodyBottomY - startY).toFixed(3));

  // Estimate row font size so all rows fit comfortably within availH
  const totalRows = 1 + cleanRows.length;
  const maxCellLen = Math.max(...cleanRows.flat().map((c) => c.length), 10);
  const bodyFontSize = totalRows >= 7 || maxCellLen > 95 ? 10 : 11;
  const headerFontSize = bodyFontSize + 0.5;

  const headerRow: PptxGenJS.TableCell[] = cleanHeaders.map((h) => ({
    text: h,
    options: {
      bold: true,
      color: COLORS.white,
      fill: { color: COLORS.navy },
      fontFace: FONT,
      fontSize: headerFontSize,
      valign: 'middle',
      wrap: true,
    },
  }));
  const bodyRows: PptxGenJS.TableCell[][] = cleanRows.map((row, rIdx) =>
    row.map((cell) => ({
      text: cell,
      options: {
        color: COLORS.charcoal,
        fill: { color: rIdx % 2 === 0 ? COLORS.white : COLORS.zebra },
        fontFace: FONT,
        fontSize: bodyFontSize,
        valign: 'middle',
        wrap: true,
      },
    })),
  );

  // Estimate bounded table height for layout auditing
  const estRowH = Math.min(availH / Math.max(1, totalRows), 0.72);
  const estTableH = Number(Math.min(availH, estRowH * totalRows).toFixed(3));

  slide.addTable([headerRow, ...bodyRows], {
    x: canvas.contentX,
    y: startY,
    w: canvas.contentW,
    colW,
    border: { type: 'solid', pt: 0.75, color: COLORS.border },
    autoPage: false,
    margin: [5, 7, 5, 7],
  });
  track({ kind: 'table', label: 'data_table', x: canvas.contentX, y: startY, w: canvas.contentW, h: estTableH });
}

function renderChartContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  if (!spec.chart) return;
  const chartData = spec.chart.series.map((s) => ({
    name: humanizeInlineStatusTokens(s.name, lang),
    labels: spec.chart!.categories.map((c) => humanizeInlineStatusTokens(c, lang)),
    values: s.values,
  }));
  const chartType =
    spec.chart.type === 'line'
      ? pptx.ChartType.line
      : spec.chart.type === 'pie'
        ? pptx.ChartType.pie
        : spec.chart.type === 'doughnut'
          ? pptx.ChartType.doughnut
          : pptx.ChartType.bar;
  const isCircular = spec.chart.type === 'pie' || spec.chart.type === 'doughnut';
  const hasNotes = Array.isArray(spec.bullets) && spec.bullets.length > 0;
  const sideGap = 0.28;
  const chartW = hasNotes ? Number((canvas.contentW * 0.62).toFixed(3)) : canvas.contentW;
  const chartH = Number(Math.max(2.0, canvas.bodyBottomY - startY).toFixed(3));

  slide.addChart(chartType, isCircular ? chartData.slice(0, 1) : chartData, {
    x: canvas.contentX,
    y: startY,
    w: chartW,
    h: chartH,
    showTitle: true,
    title: humanizeInlineStatusTokens(spec.chart.title, lang),
    titleColor: COLORS.navy,
    titleFontFace: HEADING_FONT,
    titleFontSize: 13,
    showLegend: isCircular || spec.chart.series.length > 1,
    legendPos: isCircular ? 'r' : 'b',
    showPercent: isCircular,
    chartColors: COLORS.chartColors,
    ...(isCircular ? {} : { valGridLine: { color: COLORS.border, style: 'dash' } }),
  });
  track({ kind: 'chart', label: 'native_chart', x: canvas.contentX, y: startY, w: chartW, h: chartH });

  if (hasNotes) {
    const notesX = Number((canvas.contentX + chartW + sideGap).toFixed(3));
    const notesW = Number((canvas.contentW - chartW - sideGap).toFixed(3));
    slide.addShape(pptx.ShapeType.rect, {
      x: notesX,
      y: startY,
      w: notesW,
      h: chartH,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: 'chart_notes_card', x: notesX, y: startY, w: notesW, h: chartH });

    const cleanBullets = spec.bullets!.slice(0, 5).map((b) => humanizeInlineStatusTokens(b, lang));
    const txtX = Number((notesX + 0.18).toFixed(3));
    const txtY = Number((startY + 0.18).toFixed(3));
    const txtW = Number((notesW - 0.36).toFixed(3));
    const txtH = Number((chartH - 0.36).toFixed(3));
    const fontSize = computeBoundedBulletFontSize(cleanBullets, txtW, txtH, 12.5, 11);

    const runs = cleanBullets.map((b) => ({
      text: b,
      options: {
        bullet: { code: '2022', color: COLORS.navy },
        paraSpaceAfter: 7,
        fontFace: FONT,
        fontSize,
        color: COLORS.charcoal,
        breakLine: true,
      },
    }));
    slide.addText(runs, {
      x: txtX,
      y: txtY,
      w: txtW,
      h: txtH,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'chart_notes_text', x: txtX, y: txtY, w: txtW, h: txtH });
  }
}

function renderKpiCardsContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
  trackIcon: (ic: TrackedIconElement) => void,
) {
  const cards = spec.kpiCards || [];
  if (cards.length === 0) {
    renderBulletsContent(pptx, slide, spec, startY, lang, canvas, track);
    return;
  }

  const hasBullets = Boolean(spec.bullets && spec.bullets.length > 0);
  const maxCardH = hasBullets ? 2.05 : 2.38;
  const boxes = computeKpiCardBoxes(cards.length, canvas.contentX, startY, canvas.contentW, maxCardH, 0.22, 0.2);

  cards.forEach((c, idx) => {
    const box = boxes[idx];
    slide.addShape(pptx.ShapeType.rect, {
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: `kpi_card_${idx}`, x: box.x, y: box.y, w: box.w, h: box.h });

    slide.addShape(pptx.ShapeType.rect, {
      x: box.x,
      y: box.y,
      w: box.w,
      h: 0.08,
      fill: { color: COLORS.navy },
      line: { color: COLORS.navy, pt: 0 },
    });
    track({ kind: 'shape', label: `kpi_card_bar_${idx}`, x: box.x, y: box.y, w: box.w, h: 0.08 });

    const innerX = Number((box.x + 0.16).toFixed(3));
    const innerW = Number((box.w - 0.32).toFixed(3));

    // Component A: Icon KPI Card — small consistent icon in top-right corner when semantically matched
    const kpiIcon = resolveSemanticIcon(c.icon, `${c.label} ${c.note || ''}`);
    let labelW = innerW;
    if (kpiIcon) {
      const iconSize = 0.36;
      const iconX = Number((box.x + box.w - 0.16 - iconSize).toFixed(3));
      const iconY = Number((box.y + 0.16).toFixed(3));
      renderHybridIcon({
        pptx,
        slide,
        slideNumber: spec.slideNumber,
        icon: kpiIcon,
        x: iconX,
        y: iconY,
        size: iconSize,
        color: APPROVED_ICON_COLORS.navy,
        component: 'kpi_card',
        withContainer: true,
        trackElement: track,
        trackIcon,
      });
      labelW = Number((innerW - iconSize - 0.1).toFixed(3));
    }

    const cleanLabel = humanizeInlineStatusTokens(c.label, lang);
    slide.addText(cleanLabel, {
      x: innerX,
      y: Number((box.y + 0.15).toFixed(3)),
      w: labelW,
      h: 0.42,
      fontFace: FONT,
      fontSize: cleanLabel.length > 28 ? 10.5 : 11.5,
      bold: true,
      color: COLORS.slate,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: `kpi_label_${idx}`, x: innerX, y: Number((box.y + 0.15).toFixed(3)), w: labelW, h: 0.42 });

    const cleanVal = humanizeInlineStatusTokens(c.value, lang);
    const valFontSize = cleanVal.length > 16 ? 17 : cleanVal.length > 12 ? 19 : 21;
    slide.addText(cleanVal, {
      x: innerX,
      y: Number((box.y + 0.62).toFixed(3)),
      w: innerW,
      h: 0.52,
      fontFace: FONT,
      fontSize: valFontSize,
      bold: true,
      color: COLORS.navy,
      valign: 'middle',
      wrap: true,
    });
    track({ kind: 'text', label: `kpi_value_${idx}`, x: innerX, y: Number((box.y + 0.62).toFixed(3)), w: innerW, h: 0.52 });

    // Clean human-readable status pill inside card (if status provided)
    let noteY = Number((box.y + 1.2).toFixed(3));
    if (c.status) {
      const sb = formatStatusBadge(c.status, lang);
      const pillW = Number(Math.min(innerW, Math.max(1.0, sb.label.length * 0.078 + 0.24)).toFixed(3));
      const pillH = 0.24;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: innerX,
        y: noteY,
        w: pillW,
        h: pillH,
        rectRadius: 0.06,
        fill: { color: sb.bgColor },
        line: { color: sb.borderColor, pt: 0.5 },
      });
      track({ kind: 'badge', label: `kpi_status_${idx}`, x: innerX, y: noteY, w: pillW, h: pillH });

      slide.addText(sb.label, {
        x: innerX + 0.03,
        y: noteY,
        w: pillW - 0.06,
        h: pillH,
        fontFace: FONT,
        fontSize: 8.5,
        bold: true,
        color: sb.textColor,
        align: 'center',
        valign: 'middle',
        wrap: false,
      });
      noteY = Number((noteY + pillH + 0.07).toFixed(3));
    }

    if (c.note) {
      const cleanNote = humanizeInlineStatusTokens(c.note, lang);
      const noteH = Number(Math.max(0.32, box.y + box.h - noteY - 0.1).toFixed(3));
      slide.addText(cleanNote, {
        x: innerX,
        y: noteY,
        w: innerW,
        h: noteH,
        fontFace: FONT,
        fontSize: 9.5,
        color: COLORS.charcoal,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: `kpi_note_${idx}`, x: innerX, y: noteY, w: innerW, h: noteH });
    }
  });

  if (hasBullets) {
    const lowestCardBottom = Math.max(...boxes.map((b) => b.y + b.h));
    const bulletsY = Number((lowestCardBottom + 0.22).toFixed(3));
    if (bulletsY + 1.0 <= canvas.bodyBottomY) {
      renderBulletsContent(pptx, slide, spec, bulletsY, lang, canvas, track);
    }
  }
}

/**
 * Component C (Icon Information Cards) & Component E (Icon Category Grid)
 */
function renderCardGridContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  items: Array<{ heading: string; description: string; icon?: string; status?: string }>,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  component: 'info_card' | 'category_grid',
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
  trackIcon: (ic: TrackedIconElement) => void,
) {
  if (!items || items.length === 0) {
    renderBulletsContent(pptx, slide, spec, startY, lang, canvas, track);
    return;
  }

  const availH = Number(Math.max(2.0, canvas.bodyBottomY - startY).toFixed(3));
  const cols = items.length <= 3 ? items.length : items.length === 4 ? 2 : 3;
  const rows = Math.ceil(items.length / cols);
  const gapX = 0.24;
  const gapY = 0.22;
  const cardW = Number(((canvas.contentW - gapX * (cols - 1)) / cols).toFixed(3));
  const maxRowH = Number(Math.min(rows === 1 ? 3.2 : 2.18, (availH - gapY * (rows - 1)) / rows).toFixed(3));
  const innerEstW = Math.max(1.5, cardW - 0.36);
  const maxItemNeededH = Math.max(
    ...items.map((it) => {
      const lines = estimateWrappedLines(humanizeInlineStatusTokens(it.description, lang), innerEstW, 11.5);
      const statusExtra = it.status ? 0.32 : 0;
      return 0.78 + statusExtra + lines * 0.22 + 0.26;
    }),
  );
  // VIS-DEF-09: Responsive card height fitted to actual content (bounded cleanly)
  const cardH = Number(Math.min(maxRowH, Math.max(1.65, maxItemNeededH)).toFixed(3));
  const iconSize = 0.38;

  items.forEach((item, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = Number((canvas.contentX + c * (cardW + gapX)).toFixed(3));
    const y = Number((startY + r * (cardH + gapY)).toFixed(3));

    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: cardW,
      h: cardH,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: `${component}_${idx}`, x, y, w: cardW, h: cardH });

    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: cardW,
      h: 0.06,
      fill: { color: COLORS.navy },
      line: { color: COLORS.navy, pt: 0 },
    });
    track({ kind: 'shape', label: `${component}_bar_${idx}`, x, y, w: cardW, h: 0.06 });

    const padX = 0.18;
    const innerX = Number((x + padX).toFixed(3));
    const innerW = Number((cardW - padX * 2).toFixed(3));
    const topY = Number((y + 0.16).toFixed(3));

    const resolvedIcon = resolveSemanticIcon(item.icon, `${item.heading} ${item.description}`);
    let headX = innerX;
    let headW = innerW;
    if (resolvedIcon) {
      renderHybridIcon({
        pptx,
        slide,
        slideNumber: spec.slideNumber,
        icon: resolvedIcon,
        x: innerX,
        y: topY,
        size: iconSize,
        color: APPROVED_ICON_COLORS.navy,
        component,
        withContainer: true,
        trackElement: track,
        trackIcon,
      });
      headX = Number((innerX + iconSize + 0.12).toFixed(3));
      headW = Number((innerW - iconSize - 0.12).toFixed(3));
    }

    const cleanHead = humanizeInlineStatusTokens(item.heading, lang);
    slide.addText(cleanHead, {
      x: headX,
      y: topY,
      w: headW,
      h: 0.42,
      fontFace: FONT,
      fontSize: cleanHead.length > 28 ? 11.5 : 13,
      bold: true,
      color: COLORS.navy,
      valign: 'middle',
      wrap: true,
    });
    track({ kind: 'text', label: `${component}_heading_${idx}`, x: headX, y: topY, w: headW, h: 0.42 });

    let descY = Number((topY + 0.52).toFixed(3));
    if (item.status) {
      const sb = formatStatusBadge(item.status, lang);
      const pillW = Number(Math.min(innerW, Math.max(0.95, sb.label.length * 0.075 + 0.22)).toFixed(3));
      const pillH = 0.22;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: innerX,
        y: descY,
        w: pillW,
        h: pillH,
        rectRadius: 0.06,
        fill: { color: sb.bgColor },
        line: { color: sb.borderColor, pt: 0.5 },
      });
      track({ kind: 'badge', label: `${component}_status_${idx}`, x: innerX, y: descY, w: pillW, h: pillH });
      slide.addText(sb.label, {
        x: innerX + 0.03,
        y: descY,
        w: pillW - 0.06,
        h: pillH,
        fontFace: FONT,
        fontSize: 8,
        bold: true,
        color: sb.textColor,
        align: 'center',
        valign: 'middle',
        wrap: false,
      });
      descY = Number((descY + pillH + 0.08).toFixed(3));
    }

    const cleanDesc = humanizeInlineStatusTokens(item.description, lang);
    const descH = Number(Math.max(0.45, y + cardH - descY - 0.12).toFixed(3));
    const descFont = estimateWrappedLines(cleanDesc, innerW, 11.5) * 0.22 > descH ? 10.5 : 11.5;
    slide.addText(cleanDesc, {
      x: innerX,
      y: descY,
      w: innerW,
      h: descH,
      fontFace: FONT,
      fontSize: descFont,
      color: COLORS.charcoal,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: `${component}_desc_${idx}`, x: innerX, y: descY, w: innerW, h: descH });
  });
}

/**
 * Component D: Icon Process Diagram (3-5 horizontal stages with native connectors/arrows)
 */
function renderProcessDiagramContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
  trackIcon: (ic: TrackedIconElement) => void,
) {
  const steps = spec.processSteps || [];
  if (steps.length < 2) {
    renderBulletsContent(pptx, slide, spec, startY, lang, canvas, track);
    return;
  }

  const arrowGap = 0.28;
  const stageW = Number(((canvas.contentW - arrowGap * (steps.length - 1)) / steps.length).toFixed(3));
  const maxStageH = Number(Math.min(3.3, Math.max(2.0, canvas.bodyBottomY - startY - 0.25)).toFixed(3));
  const stageInnerW = Math.max(1.4, stageW - 0.28);
  const maxStageNeededH = Math.max(
    ...steps.map((st) => {
      const dLines = estimateWrappedLines(humanizeInlineStatusTokens(st.description, lang), stageInnerW, 10.5);
      return 1.32 + dLines * 0.2 + 0.25;
    }),
  );
  // VIS-DEF-09: Content-proportional stage card height
  const stageH = Number(Math.min(maxStageH, Math.max(1.95, maxStageNeededH)).toFixed(3));
  const iconSize = 0.4;

  steps.forEach((st, idx) => {
    const x = Number((canvas.contentX + idx * (stageW + arrowGap)).toFixed(3));
    const y = startY;

    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: stageW,
      h: stageH,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: `process_stage_${idx}`, x, y, w: stageW, h: stageH });

    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: stageW,
      h: 0.07,
      fill: { color: COLORS.navy },
      line: { color: COLORS.navy, pt: 0 },
    });
    track({ kind: 'shape', label: `process_bar_${idx}`, x, y, w: stageW, h: 0.07 });

    const padX = 0.14;
    const innerX = Number((x + padX).toFixed(3));
    const innerW = Number((stageW - padX * 2).toFixed(3));

    // Step number badge top-left
    const numLabel = String(st.stepNumber || idx + 1).padStart(2, '0');
    slide.addText(numLabel, {
      x: innerX,
      y: Number((y + 0.15).toFixed(3)),
      w: 0.42,
      h: 0.28,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: COLORS.slate,
      valign: 'middle',
      wrap: false,
    });
    track({ kind: 'text', label: `process_num_${idx}`, x: innerX, y: Number((y + 0.15).toFixed(3)), w: 0.42, h: 0.28 });

    // Optional semantic icon centered/right at top
    const stageIcon = resolveSemanticIcon(st.icon, `${st.title} ${st.description}`);
    if (stageIcon) {
      const iconX = Number((x + stageW - padX - iconSize).toFixed(3));
      const iconY = Number((y + 0.14).toFixed(3));
      renderHybridIcon({
        pptx,
        slide,
        slideNumber: spec.slideNumber,
        icon: stageIcon,
        x: iconX,
        y: iconY,
        size: iconSize,
        color: APPROVED_ICON_COLORS.navy,
        component: 'process_step',
        withContainer: true,
        trackElement: track,
        trackIcon,
      });
    }

    const cleanTitle = humanizeInlineStatusTokens(st.title, lang);
    slide.addText(cleanTitle, {
      x: innerX,
      y: Number((y + 0.64).toFixed(3)),
      w: innerW,
      h: 0.52,
      fontFace: FONT,
      fontSize: 12.5,
      bold: true,
      color: COLORS.navy,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: `process_title_${idx}`, x: innerX, y: Number((y + 0.64).toFixed(3)), w: innerW, h: 0.52 });

    const cleanDesc = humanizeInlineStatusTokens(st.description, lang);
    const descY = Number((y + 1.22).toFixed(3));
    const descH = Number(Math.max(0.6, stageH - 1.36).toFixed(3));
    slide.addText(cleanDesc, {
      x: innerX,
      y: descY,
      w: innerW,
      h: descH,
      fontFace: FONT,
      fontSize: 10.5,
      color: COLORS.charcoal,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: `process_desc_${idx}`, x: innerX, y: descY, w: innerW, h: descH });

    // Native PowerPoint right arrow connector between stages
    if (idx < steps.length - 1) {
      const arrowX = Number((x + stageW + 0.05).toFixed(3));
      const arrowY = Number((y + stageH / 2 - 0.1).toFixed(3));
      slide.addShape(pptx.ShapeType.rightArrow, {
        x: arrowX,
        y: arrowY,
        w: 0.18,
        h: 0.2,
        fill: { color: COLORS.slate },
        line: { color: COLORS.slate, pt: 0 },
      });
      track({ kind: 'shape', label: `process_arrow_${idx}`, x: arrowX, y: arrowY, w: 0.18, h: 0.2 });
    }
  });
}

function renderBigMetricFocusContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const bm = spec.bigMetric || (spec.kpiCards?.[0] ? { value: spec.kpiCards[0].value, label: spec.kpiCards[0].label, context: spec.kpiCards[0].note, supportingPoints: spec.bullets } : undefined);
  if (!bm) {
    renderBulletsContent(pptx, slide, spec, startY, lang, canvas, track);
    return;
  }
  const bodyH = Number(Math.max(2.2, canvas.bodyBottomY - startY).toFixed(3));
  const leftW = Number((canvas.contentW * 0.42).toFixed(3));
  const gap = 0.3;
  const rightX = Number((canvas.contentX + leftW + gap).toFixed(3));
  const rightW = Number((canvas.contentW - leftW - gap).toFixed(3));

  // Hero Metric Panel
  slide.addShape(pptx.ShapeType.roundRect, {
    x: canvas.contentX,
    y: startY,
    w: leftW,
    h: bodyH,
    rectRadius: 0.06,
    fill: { color: COLORS.navy },
    line: { color: COLORS.navy, pt: 0 },
  });
  track({ kind: 'card', label: 'big_metric_panel', x: canvas.contentX, y: startY, w: leftW, h: bodyH });

  slide.addShape(pptx.ShapeType.rect, {
    x: canvas.contentX + 0.3,
    y: startY + 0.35,
    w: 0.9,
    h: 0.08,
    fill: { color: COLORS.accent },
    line: { color: COLORS.accent, pt: 0 },
  });

  const valText = humanizeInlineStatusTokens(bm.value, lang);
  const valFontSize = valText.length > 10 ? 34 : 44;
  slide.addText(valText, {
    x: canvas.contentX + 0.3,
    y: startY + 0.65,
    w: leftW - 0.6,
    h: 1.55,
    fontFace: HEADING_FONT,
    fontSize: valFontSize,
    bold: true,
    color: 'FFFFFF',
    valign: 'middle',
    wrap: true,
  });
  track({ kind: 'text', label: 'big_metric_value', x: canvas.contentX + 0.3, y: startY + 0.65, w: leftW - 0.6, h: 1.55 });

  slide.addText(humanizeInlineStatusTokens(bm.label, lang), {
    x: canvas.contentX + 0.3,
    y: startY + 2.25,
    w: leftW - 0.6,
    h: Math.max(0.8, bodyH - 2.55),
    fontFace: FONT,
    fontSize: 13.5,
    bold: true,
    color: 'E2E8F0',
    valign: 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'big_metric_label', x: canvas.contentX + 0.3, y: startY + 2.25, w: leftW - 0.6, h: Math.max(0.8, bodyH - 2.55) });

  // Right context & supporting points
  slide.addShape(pptx.ShapeType.rect, {
    x: rightX,
    y: startY,
    w: rightW,
    h: bodyH,
    fill: { color: COLORS.white },
    line: { color: COLORS.border, pt: 0.75 },
  });
  track({ kind: 'card', label: 'big_metric_context_card', x: rightX, y: startY, w: rightW, h: bodyH });

  const points = (bm.supportingPoints && bm.supportingPoints.length > 0 ? bm.supportingPoints : spec.bullets || []).slice(0, 5);
  let cursorY = startY + 0.25;
  if (bm.context) {
    slide.addText(humanizeInlineStatusTokens(bm.context, lang), {
      x: rightX + 0.28,
      y: cursorY,
      w: rightW - 0.56,
      h: 0.85,
      fontFace: HEADING_FONT,
      fontSize: 13,
      bold: true,
      color: COLORS.navy,
      valign: 'top',
      wrap: true,
    });
    cursorY += 0.95;
  }
  if (points.length > 0) {
    const remH = Number(Math.max(1.0, startY + bodyH - cursorY - 0.2).toFixed(3));
    const cleanPts = points.map((p) => humanizeInlineStatusTokens(p, lang));
    const fs = computeBoundedBulletFontSize(cleanPts, rightW - 0.56, remH, 13, 11);
    slide.addText(
      cleanPts.map((b) => ({
        text: b,
        options: { bullet: { code: '2022', color: COLORS.accent }, paraSpaceAfter: 8, fontFace: FONT, fontSize: fs, color: COLORS.charcoal, breakLine: true },
      })),
      { x: rightX + 0.28, y: cursorY, w: rightW - 0.56, h: remH, valign: 'top', wrap: true },
    );
  }
}

function renderAsymmetricEditorialContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const bodyH = Number(Math.max(2.2, canvas.bodyBottomY - startY).toFixed(3));
  const leftW = Number((canvas.contentW * 0.36).toFixed(3));
  const gap = 0.35;
  const rightX = Number((canvas.contentX + leftW + gap).toFixed(3));
  const rightW = Number((canvas.contentW - leftW - gap).toFixed(3));

  // Left editorial pull-thesis column with accent bar
  slide.addShape(pptx.ShapeType.rect, {
    x: canvas.contentX,
    y: startY,
    w: 0.08,
    h: bodyH,
    fill: { color: COLORS.accent },
    line: { color: COLORS.accent, pt: 0 },
  });
  track({ kind: 'shape', label: 'editorial_accent_bar', x: canvas.contentX, y: startY, w: 0.08, h: bodyH });

  const thesis = humanizeInlineStatusTokens(spec.keyMessage || spec.subtitle || spec.title, lang);
  slide.addText(thesis, {
    x: canvas.contentX + 0.26,
    y: startY + 0.12,
    w: leftW - 0.32,
    h: bodyH - 0.24,
    fontFace: HEADING_FONT,
    fontSize: 16,
    italic: true,
    color: COLORS.navy,
    valign: 'top',
    wrap: true,
  });
  track({ kind: 'text', label: 'editorial_thesis', x: canvas.contentX + 0.26, y: startY + 0.12, w: leftW - 0.32, h: bodyH - 0.24 });

  // Right structured narrative bullets
  const items = (spec.bullets || []).slice(0, 6).map((b) => humanizeInlineStatusTokens(b, lang));
  const fs = computeBoundedBulletFontSize(items, rightW - 0.2, bodyH - 0.2, 13.5, 11);
  if (items.length > 0) {
    slide.addText(
      items.map((b) => ({
        text: b,
        options: { bullet: { code: '2014', color: COLORS.accent }, paraSpaceAfter: 10, fontFace: FONT, fontSize: fs, color: COLORS.charcoal, breakLine: true },
      })),
      { x: rightX, y: startY + 0.1, w: rightW, h: bodyH - 0.2, valign: 'top', wrap: true },
    );
    track({ kind: 'text', label: 'editorial_body', x: rightX, y: startY + 0.1, w: rightW, h: bodyH - 0.2 });
  }
}

function renderMinimalStatementContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const bodyH = Number(Math.max(2.2, canvas.bodyBottomY - startY).toFixed(3));
  const statement = humanizeInlineStatusTokens(spec.keyMessage || spec.bullets?.[0] || spec.title, lang);
  const subNotes = (spec.bullets || []).slice(0, 3).map((b) => humanizeInlineStatusTokens(b, lang));

  slide.addShape(pptx.ShapeType.rect, {
    x: canvas.contentX + canvas.contentW * 0.42,
    y: startY + 0.35,
    w: canvas.contentW * 0.16,
    h: 0.08,
    fill: { color: COLORS.accent },
    line: { color: COLORS.accent, pt: 0 },
  });
  track({ kind: 'shape', label: 'minimal_rule', x: canvas.contentX + canvas.contentW * 0.42, y: startY + 0.35, w: canvas.contentW * 0.16, h: 0.08 });

  slide.addText(statement, {
    x: canvas.contentX + 0.8,
    y: startY + 0.65,
    w: canvas.contentW - 1.6,
    h: 1.9,
    fontFace: HEADING_FONT,
    fontSize: 24,
    bold: true,
    color: COLORS.navy,
    align: 'center',
    valign: 'middle',
    wrap: true,
  });
  track({ kind: 'text', label: 'minimal_statement', x: canvas.contentX + 0.8, y: startY + 0.65, w: canvas.contentW - 1.6, h: 1.9 });

  if (subNotes.length > 0 && bodyH > 2.8) {
    slide.addText(subNotes.join('   ·   '), {
      x: canvas.contentX + 0.9,
      y: startY + 2.7,
      w: canvas.contentW - 1.8,
      h: Math.max(0.8, bodyH - 2.85),
      fontFace: FONT,
      fontSize: 12,
      color: COLORS.slate,
      align: 'center',
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'minimal_subnotes', x: canvas.contentX + 0.9, y: startY + 2.7, w: canvas.contentW - 1.8, h: Math.max(0.8, bodyH - 2.85) });
  }
}

function renderTimelineContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const steps = (spec.processSteps || []).slice(0, 5);
  if (steps.length < 2) {
    renderBulletsContent(pptx, slide, spec, startY, lang, canvas, track);
    return;
  }
  const bodyH = Number(Math.max(2.2, canvas.bodyBottomY - startY).toFixed(3));
  const trackY = Number((startY + 0.45).toFixed(3));
  const gap = 0.2;
  const colW = Number(((canvas.contentW - gap * (steps.length - 1)) / steps.length).toFixed(3));

  // Horizontal timeline spine
  slide.addShape(pptx.ShapeType.line, {
    x: canvas.contentX + colW * 0.5,
    y: trackY,
    w: canvas.contentW - colW,
    h: 0,
    line: { color: COLORS.accent, pt: 2 },
  });
  track({ kind: 'line', label: 'timeline_spine', x: canvas.contentX + colW * 0.5, y: trackY, w: canvas.contentW - colW, h: 0 });

  steps.forEach((st, idx) => {
    const x = Number((canvas.contentX + idx * (colW + gap)).toFixed(3));
    const nodeSize = 0.42;
    const nodeX = Number((x + colW / 2 - nodeSize / 2).toFixed(3));
    const nodeY = Number((trackY - nodeSize / 2).toFixed(3));
    slide.addShape(pptx.ShapeType.ellipse, {
      x: nodeX,
      y: nodeY,
      w: nodeSize,
      h: nodeSize,
      fill: { color: idx === 0 ? COLORS.accent : COLORS.navy },
      line: { color: COLORS.white, pt: 1.5 },
    });
    slide.addText(String(st.stepNumber || idx + 1), {
      x: nodeX,
      y: nodeY,
      w: nodeSize,
      h: nodeSize,
      fontFace: FONT,
      fontSize: 11,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });
    track({ kind: 'shape', label: `timeline_node_${idx}`, x: nodeX, y: nodeY, w: nodeSize, h: nodeSize });

    const cardY = Number((trackY + 0.42).toFixed(3));
    const cardH = Number(Math.max(1.5, startY + bodyH - cardY).toFixed(3));
    slide.addShape(pptx.ShapeType.roundRect, {
      x,
      y: cardY,
      w: colW,
      h: cardH,
      rectRadius: 0.05,
      fill: { color: COLORS.white },
      line: { color: COLORS.border, pt: 0.75 },
    });
    track({ kind: 'card', label: `timeline_card_${idx}`, x, y: cardY, w: colW, h: cardH });

    slide.addText(humanizeInlineStatusTokens(st.title, lang), {
      x: x + 0.12,
      y: cardY + 0.14,
      w: colW - 0.24,
      h: 0.56,
      fontFace: HEADING_FONT,
      fontSize: 12,
      bold: true,
      color: COLORS.navy,
      align: 'center',
      valign: 'top',
      wrap: true,
    });
    slide.addText(humanizeInlineStatusTokens(st.description, lang), {
      x: x + 0.12,
      y: cardY + 0.74,
      w: colW - 0.24,
      h: Math.max(0.6, cardH - 0.88),
      fontFace: FONT,
      fontSize: 10.5,
      color: COLORS.charcoal,
      align: 'center',
      valign: 'top',
      wrap: true,
    });
  });
}

function renderSplitVisualContent(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  spec: PresentationSlideSpec,
  startY: number,
  lang: 'id' | 'en',
  canvas: CanvasMetrics,
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void,
) {
  const bodyH = Number(Math.max(2.2, canvas.bodyBottomY - startY).toFixed(3));
  const leftW = Number((canvas.contentW * 0.54).toFixed(3));
  const gap = 0.28;
  const rightX = Number((canvas.contentX + leftW + gap).toFixed(3));
  const rightW = Number((canvas.contentW - leftW - gap).toFixed(3));

  // Left narrative panel
  const items = (spec.bullets || []).slice(0, 6).map((b) => humanizeInlineStatusTokens(b, lang));
  if (items.length > 0) {
    const fs = computeBoundedBulletFontSize(items, leftW - 0.15, bodyH - 0.2, 13.5, 11);
    slide.addText(
      items.map((b) => ({
        text: b,
        options: { bullet: { code: '2022', color: COLORS.accent }, paraSpaceAfter: 9, fontFace: FONT, fontSize: fs, color: COLORS.charcoal, breakLine: true },
      })),
      { x: canvas.contentX, y: startY + 0.1, w: leftW, h: bodyH - 0.2, valign: 'top', wrap: true },
    );
    track({ kind: 'text', label: 'split_visual_text', x: canvas.contentX, y: startY + 0.1, w: leftW, h: bodyH - 0.2 });
  }

  // Right visual frame (renders real uploaded/source image if attached, else clean structured highlight panel)
  const captionH = spec.visualAssetCaption ? 0.34 : 0;
  const visualH = Number((bodyH - captionH).toFixed(3));
  if (spec.visualAssetDataUrl) {
    slide.addImage({
      data: spec.visualAssetDataUrl,
      x: rightX,
      y: startY,
      w: rightW,
      h: visualH,
      sizing: { type: 'contain', w: rightW, h: visualH },
    });
    track({ kind: 'shape', label: 'split_visual_image', x: rightX, y: startY, w: rightW, h: visualH });
  } else {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: rightX,
      y: startY,
      w: rightW,
      h: visualH,
      rectRadius: 0.06,
      fill: { color: COLORS.navyLight },
      line: { color: COLORS.border, pt: 0.8 },
    });
    track({ kind: 'card', label: 'split_visual_panel', x: rightX, y: startY, w: rightW, h: visualH });
    slide.addText(humanizeInlineStatusTokens(spec.keyMessage || spec.title, lang), {
      x: rightX + 0.3,
      y: startY + 0.4,
      w: rightW - 0.6,
      h: visualH - 0.8,
      fontFace: HEADING_FONT,
      fontSize: 15,
      italic: true,
      color: COLORS.navy,
      align: 'center',
      valign: 'middle',
      wrap: true,
    });
  }
  if (spec.visualAssetCaption) {
    slide.addText(humanizeInlineStatusTokens(spec.visualAssetCaption, lang), {
      x: rightX,
      y: Number((startY + visualH + 0.04).toFixed(3)),
      w: rightW,
      h: 0.3,
      fontFace: FONT,
      fontSize: 8.5,
      italic: true,
      color: COLORS.slate,
      align: 'center',
    });
  }
}

export interface CompanyLogoPptxAsset {
  dataUrl: string;
  width: number;
  height: number;
  companyName?: string;
}

function stampCompanyLogoOnSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  isCover: boolean,
  canvas: CanvasMetrics,
  logo?: CompanyLogoPptxAsset,
) {
  if (!logo?.dataUrl || !logo.dataUrl.startsWith('data:image/')) return;
  const maxW = isCover ? 1.35 : 0.85;
  const maxH = isCover ? 0.48 : 0.28;
  const natW = Math.max(1, logo.width || 1);
  const natH = Math.max(1, logo.height || 1);
  const scale = Math.min(maxW / natW, maxH / natH);
  const w = Number((natW * scale).toFixed(3));
  const h = Number((natH * scale).toFixed(3));
  const x = Number((canvas.width - w - (isCover ? 0.45 : 0.35)).toFixed(3));
  const y = isCover ? 0.32 : 0.14;

  if (isCover) {
    const padX = 0.08;
    const padY = 0.05;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: Number((x - padX).toFixed(3)),
      y: Number((y - padY).toFixed(3)),
      w: Number((w + padX * 2).toFixed(3)),
      h: Number((h + padY * 2).toFixed(3)),
      fill: { color: 'FFFFFF', transparency: 8 },
      line: { color: 'CBD5E1', width: 0.5 },
      rectRadius: 0.08,
    });
  }

  slide.addImage({
    data: logo.dataUrl,
    x,
    y,
    w,
    h,
  });
}

export async function buildPptxFromPlan(
  plan: PresentationPlan,
  opts?: {
    revision?: number;
    layout?: '16x9' | 'a4';
    designPreset?: DesignPresetSpec;
    coverArchetype?: CoverArchetypeId;
    referenceProfile?: DesignReferenceProfile;
    referenceFidelity?: DesignReferenceFidelityMode;
    transition?: Partial<SlideTransitionConfig>;
    companyLogo?: CompanyLogoPptxAsset;
  },
): Promise<{
  base64: string;
  fileName: string;
  sizeBytes: number;
  layoutAudit: PresentationLayoutAudit;
  reconstructionTraces?: ReconstructedSlideTrace[];
}> {
  const activePreset = opts?.designPreset || getBuiltInDesignPreset(plan.designPresetId);
  const activeCover: CoverArchetypeId =
    opts?.coverArchetype || plan.coverArchetype || activePreset.defaultCoverArchetype;
  applyDesignPresetToExporterTheme(activePreset);

  const refProfile = opts?.referenceProfile || activePreset.referenceProfile;
  const fidelityMode: DesignReferenceFidelityMode = opts?.referenceFidelity || refProfile?.referenceFidelity || 'high';
  const useHighFidelityRef = Boolean(refProfile && refProfile.layoutPatterns.length > 0);

  const layoutKind = opts?.layout === 'a4' ? 'a4' : '16x9';
  const baseCanvas = getCanvasMetrics(layoutKind);
  const canvas: CanvasMetrics =
    useHighFidelityRef && refProfile && fidelityMode === 'high'
      ? {
          ...baseCanvas,
          layoutName: 'CW_REF_CLONE_CUSTOM',
          width: refProfile.slideDimensions.widthIn,
          height: refProfile.slideDimensions.heightIn,
          contentW: Number((refProfile.slideDimensions.widthIn - baseCanvas.contentX * 2).toFixed(3)),
          footerY: Number((refProfile.slideDimensions.heightIn - 0.42).toFixed(3)),
          bodyBottomY: Number((refProfile.slideDimensions.heightIn - 0.6).toFixed(3)),
        }
      : baseCanvas;

  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: canvas.layoutName, width: canvas.width, height: canvas.height });
  pptx.layout = canvas.layoutName;
  pptx.author = 'Creative Workflow';
  pptx.title = plan.title;
  pptx.subject = plan.objective;

  const totalSlides = plan.slides.length;
  const trackedElements: TrackedSlideElement[] = [];
  const trackedIcons: TrackedIconElement[] = [];
  const trackIcon = (ic: TrackedIconElement) => {
    trackedIcons.push(ic);
  };
  const reconstructionTraces: ReconstructedSlideTrace[] = [];
  const usedRefAssets = new Set<string>();
  const plannedMatchBySlide = new Map<number, ReturnType<typeof planReferenceMatches>[number]>();
  if (useHighFidelityRef && refProfile) {
    const themeCheck = detectThemeMismatch(refProfile, plan);
    const hasCompatibleImages =
      !themeCheck.mismatch &&
      refProfile.visualAssets.some((a) => a.attribution.reusableByDefault && a.assetCategory !== 'logo');
    for (const m of planReferenceMatches(plan, refProfile, { imageAssetAvailable: hasCompatibleImages })) {
      plannedMatchBySlide.set(m.slideNumber, m);
    }
  }

  for (let sIdx = 0; sIdx < plan.slides.length; sIdx++) {
    const spec = plan.slides[sIdx];
    const slide = pptx.addSlide();
    const track = (el: Omit<TrackedSlideElement, 'slideNumber'>) => {
      trackedElements.push({ slideNumber: spec.slideNumber, ...el });
    };

    if (useHighFidelityRef && refProfile) {
      if (spec.slideNumber === 1) {
        reconstructionTraces.push(
          reconstructCoverFromReference({
            pptx,
            slide,
            spec,
            plan,
            profile: refProfile,
            slideW: canvas.width,
            slideH: canvas.height,
            track,
            usedAssetIds: usedRefAssets,
          }),
        );
        stampCompanyLogoOnSlide(pptx, slide, true, canvas, opts?.companyLogo);
        continue;
      }
      reconstructionTraces.push(
        reconstructContentSlideFromReference({
          pptx,
          slide,
          spec,
          plan,
          profile: refProfile,
          fidelityMode,
          canvas,
          slideIndex: sIdx,
          totalSlides,
          track,
          usedAssetIds: usedRefAssets,
          plannedMatch: plannedMatchBySlide.get(spec.slideNumber),
        }),
      );
      stampCompanyLogoOnSlide(pptx, slide, false, canvas, opts?.companyLogo);
      continue;
    }

    if (spec.layout === 'title' && spec.slideNumber === 1) {
      renderCoverSlide({
        pptx,
        slide,
        spec,
        plan,
        preset: activePreset,
        archetype: activeCover,
        canvas,
        track,
      });
      stampCompanyLogoOnSlide(pptx, slide, true, canvas, opts?.companyLogo);
      continue;
    }

    const bodyStartY = addSlideHeaderAndFooter(
      pptx,
      slide,
      spec,
      totalSlides,
      plan.title,
      plan.language,
      canvas,
      track,
      trackIcon,
    );

    if (spec.layout === 'two_column') {
      renderTwoColumnContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'table' || spec.layout === 'comparison_matrix') {
      renderTableContent(slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'chart') {
      renderChartContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'kpi_cards') {
      renderKpiCardsContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track, trackIcon);
    } else if (spec.layout === 'big_metric_focus') {
      renderBigMetricFocusContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'asymmetric_editorial') {
      renderAsymmetricEditorialContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'minimal_statement') {
      renderMinimalStatementContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'timeline') {
      renderTimelineContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'split_visual') {
      renderSplitVisualContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    } else if (spec.layout === 'info_cards') {
      renderCardGridContent(
        pptx,
        slide,
        spec,
        spec.infoCards || [],
        bodyStartY,
        plan.language,
        canvas,
        'info_card',
        track,
        trackIcon,
      );
    } else if (spec.layout === 'category_grid') {
      renderCardGridContent(
        pptx,
        slide,
        spec,
        spec.categoryItems || [],
        bodyStartY,
        plan.language,
        canvas,
        'category_grid',
        track,
        trackIcon,
      );
    } else if (spec.layout === 'process') {
      renderProcessDiagramContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track, trackIcon);
    } else {
      renderBulletsContent(pptx, slide, spec, bodyStartY, plan.language, canvas, track);
    }
    stampCompanyLogoOnSlide(pptx, slide, false, canvas, opts?.companyLogo);
  }

  const layoutAudit = validateSlideLayoutBounds(trackedElements, canvas, trackedIcons);
  const rawBase64 = (await pptx.write({ outputType: 'base64' })) as string;
  const withTransitions = await applySlideTransitionsToPptxBase64(
    rawBase64,
    opts?.transition ?? plan.transition,
  );
  const base64 = withTransitions.base64;
  const fileName = slugifyFileName(plan.title, opts?.revision ?? 1);
  const sizeBytes = Math.floor((base64.length * 3) / 4);
  return {
    base64,
    fileName,
    sizeBytes,
    layoutAudit,
    ...(reconstructionTraces.length > 0 ? { reconstructionTraces } : {}),
  };
}
