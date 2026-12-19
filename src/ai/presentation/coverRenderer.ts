/**
 * Presentation Generator Phase C — 6 Distinct Native Editable Cover Compositions
 *
 * Every cover archetype renders 100% native editable PowerPoint elements (shapes, text boxes,
 * optional real embedded image) parameterized strictly by the active `DesignPresetSpec`
 * and bounded by `CanvasMetrics`.
 */
import PptxGenJS from 'pptxgenjs';
import type {
  CoverArchetypeId,
  DesignPresetSpec,
  PresentationPlan,
  PresentationSlideSpec,
} from './types';
import type { CanvasMetrics, TrackedSlideElement } from './layoutEngine';
import { humanizeInlineStatusTokens } from './statusLabels';

export function renderCoverSlide(params: {
  pptx: PptxGenJS;
  slide: PptxGenJS.Slide;
  spec: PresentationSlideSpec;
  plan: PresentationPlan;
  preset: DesignPresetSpec;
  archetype: CoverArchetypeId;
  canvas: CanvasMetrics;
  track: (el: Omit<TrackedSlideElement, 'slideNumber'>) => void;
}): void {
  const { pptx, slide, spec, plan, preset, archetype, canvas, track } = params;
  const pal = preset.palette;
  const typo = preset.typography;
  const isEn = plan.language === 'en';
  const titleText = humanizeInlineStatusTokens(spec.title || plan.title, plan.language);
  const subtitleText = humanizeInlineStatusTokens(
    spec.subtitle || plan.subtitle || plan.objective || '',
    plan.language,
  );
  const dateStr = new Date().toLocaleDateString(isEn ? 'en-US' : 'id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const audienceLine = plan.audience
    ? `${isEn ? 'Prepared for' : 'Disiapkan untuk'}: ${plan.audience}`
    : isEn
      ? 'Executive Presentation'
      : 'Presentasi Eksekutif';

  if (archetype === 'editorial_asymmetric') {
    slide.background = { color: pal.coverBg };
    // Left vertical editorial accent strip (fullBleed)
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.24,
      h: canvas.height,
      fill: { color: pal.coverAccent },
      line: { color: pal.coverAccent, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_editorial_strip', x: 0, y: 0, w: 0.24, h: canvas.height, fullBleed: true });

    // Eyebrow
    slide.addText(
      (isEn ? 'STRATEGIC BRIEFING' : 'PAPARAN STRATEGIS'),
      {
        x: 0.85,
        y: 1.05,
        w: 7.4,
        h: 0.35,
        fontFace: typo.bodyFont,
        fontSize: 10,
        bold: true,
        color: pal.coverAccent,
      },
    );
    track({ kind: 'text', label: 'cover_eyebrow', x: 0.85, y: 1.05, w: 7.4, h: 0.35 });

    // Left 62% dominant editorial title
    slide.addText(titleText, {
      x: 0.85,
      y: 1.55,
      w: 7.5,
      h: 2.6,
      fontFace: typo.headingFont,
      fontSize: typo.titleSizePt,
      bold: true,
      color: pal.coverText,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_title', x: 0.85, y: 1.55, w: 7.5, h: 2.6 });

    if (subtitleText) {
      slide.addText(subtitleText, {
        x: 0.85,
        y: 4.3,
        w: 7.4,
        h: 1.2,
        fontFace: typo.bodyFont,
        fontSize: 13.5,
        color: pal.coverMuted,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: 'cover_subtitle', x: 0.85, y: 4.3, w: 7.4, h: 1.2 });
    }

    // Right asymmetric metadata column with vertical hairline
    slide.addShape(pptx.ShapeType.line, {
      x: 8.75,
      y: 1.1,
      w: 0,
      h: 5.2,
      line: { color: pal.line, pt: 1 },
    });
    track({ kind: 'line', label: 'cover_vertical_rule', x: 8.75, y: 1.1, w: 0, h: 5.2 });

    slide.addText(audienceLine, {
      x: 9.05,
      y: 1.55,
      w: 3.6,
      h: 0.9,
      fontFace: typo.bodyFont,
      fontSize: 11,
      bold: true,
      color: pal.coverText,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_audience', x: 9.05, y: 1.55, w: 3.6, h: 0.9 });

    slide.addText(dateStr, {
      x: 9.05,
      y: 2.6,
      w: 3.6,
      h: 0.4,
      fontFace: typo.bodyFont,
      fontSize: 10.5,
      color: pal.coverMuted,
    });
    track({ kind: 'text', label: 'cover_date', x: 9.05, y: 2.6, w: 3.6, h: 0.4 });

    if (spec.keyMessage) {
      slide.addText(humanizeInlineStatusTokens(spec.keyMessage, plan.language), {
        x: 9.05,
        y: 3.35,
        w: 3.6,
        h: 2.6,
        fontFace: typo.headingFont,
        fontSize: 11.5,
        italic: true,
        color: pal.coverMuted,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: 'cover_thesis', x: 9.05, y: 3.35, w: 3.6, h: 2.6 });
    }
    return;
  }

  if (archetype === 'typography_dominant') {
    slide.background = { color: pal.coverBg };
    // High-contrast short accent bar above title
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.85,
      y: 1.2,
      w: 1.2,
      h: 0.1,
      fill: { color: pal.coverAccent },
      line: { color: pal.coverAccent, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_accent_bar', x: 0.85, y: 1.2, w: 1.2, h: 0.1 });

    // Oversized display title
    slide.addText(titleText, {
      x: 0.85,
      y: 1.55,
      w: 11.4,
      h: 2.7,
      fontFace: typo.headingFont,
      fontSize: Math.min(40, typo.titleSizePt + 4),
      bold: true,
      color: pal.coverText,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_title', x: 0.85, y: 1.55, w: 11.4, h: 2.7 });

    if (subtitleText) {
      slide.addText(subtitleText, {
        x: 0.85,
        y: 4.4,
        w: 9.8,
        h: 1.1,
        fontFace: typo.bodyFont,
        fontSize: 14,
        color: pal.coverMuted,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: 'cover_subtitle', x: 0.85, y: 4.4, w: 9.8, h: 1.1 });
    }

    // Bottom typographic hairline & metadata
    slide.addShape(pptx.ShapeType.line, {
      x: 0.85,
      y: 6.25,
      w: 11.6,
      h: 0,
      line: { color: pal.coverAccent, pt: 1 },
    });
    track({ kind: 'line', label: 'cover_bottom_rule', x: 0.85, y: 6.25, w: 11.6, h: 0 });

    slide.addText(`${audienceLine}   |   ${dateStr}`, {
      x: 0.85,
      y: 6.42,
      w: 11.6,
      h: 0.42,
      fontFace: typo.bodyFont,
      fontSize: 10.5,
      color: pal.coverMuted,
    });
    track({ kind: 'text', label: 'cover_meta', x: 0.85, y: 6.42, w: 11.6, h: 0.42 });
    return;
  }

  if (archetype === 'geometric_composition') {
    slide.background = { color: pal.coverBg };
    // Right-side layered editable geometric blocks (fullBleed)
    slide.addShape(pptx.ShapeType.rect, {
      x: 9.1,
      y: 0,
      w: canvas.width - 9.1,
      h: canvas.height,
      fill: { color: pal.secondary },
      line: { color: pal.secondary, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_geo_panel', x: 9.1, y: 0, w: canvas.width - 9.1, h: canvas.height, fullBleed: true });

    const accentBlockColor = pal.coverAccent.toUpperCase() === pal.coverBg.toUpperCase() ? pal.coverText : pal.coverAccent;
    slide.addShape(pptx.ShapeType.rect, {
      x: 8.65,
      y: 1.35,
      w: 1.1,
      h: 3.1,
      fill: { color: accentBlockColor },
      line: { color: accentBlockColor, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_geo_accent', x: 8.65, y: 1.35, w: 1.1, h: 3.1 });

    slide.addShape(pptx.ShapeType.rect, {
      x: 9.75,
      y: 4.85,
      w: 2.9,
      h: 1.65,
      fill: { color: pal.primary },
      line: { color: pal.coverAccent, pt: 1.2 },
    });
    track({ kind: 'shape', label: 'cover_geo_card', x: 9.75, y: 4.85, w: 2.9, h: 1.65 });

    slide.addText(dateStr, {
      x: 9.95,
      y: 5.15,
      w: 2.5,
      h: 1.0,
      fontFace: typo.bodyFont,
      fontSize: 11,
      bold: true,
      color: 'FFFFFF',
      valign: 'middle',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_geo_date', x: 9.95, y: 5.15, w: 2.5, h: 1.0 });

    // Left title block
    slide.addText(titleText, {
      x: 0.8,
      y: 1.45,
      w: 7.45,
      h: 2.55,
      fontFace: typo.headingFont,
      fontSize: typo.titleSizePt,
      bold: true,
      color: pal.coverText,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_title', x: 0.8, y: 1.45, w: 7.45, h: 2.55 });

    if (subtitleText) {
      slide.addText(subtitleText, {
        x: 0.8,
        y: 4.15,
        w: 7.45,
        h: 1.35,
        fontFace: typo.bodyFont,
        fontSize: 13.5,
        color: pal.coverMuted,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: 'cover_subtitle', x: 0.8, y: 4.15, w: 7.45, h: 1.35 });
    }

    slide.addText(audienceLine, {
      x: 0.8,
      y: 6.3,
      w: 7.45,
      h: 0.45,
      fontFace: typo.bodyFont,
      fontSize: 11,
      color: pal.coverText,
      bold: true,
    });
    track({ kind: 'text', label: 'cover_audience', x: 0.8, y: 6.3, w: 7.45, h: 0.45 });
    return;
  }

  if (archetype === 'photography_dominant') {
    slide.background = { color: pal.coverBg };
    // Right visual frame (renders real uploaded photo when attached, otherwise clean framed panel)
    const imgX = 7.45;
    const imgY = 0.65;
    const imgW = 5.15;
    const imgH = 6.2;
    if (spec.visualAssetDataUrl) {
      slide.addImage({
        data: spec.visualAssetDataUrl,
        x: imgX,
        y: imgY,
        w: imgW,
        h: imgH,
        sizing: { type: 'cover', w: imgW, h: imgH },
      });
      track({ kind: 'shape', label: 'cover_photo_asset', x: imgX, y: imgY, w: imgW, h: imgH });
    } else {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: imgX,
        y: imgY,
        w: imgW,
        h: imgH,
        rectRadius: 0.08,
        fill: { color: pal.secondary },
        line: { color: pal.coverAccent, pt: 1.2 },
      });
      track({ kind: 'shape', label: 'cover_visual_frame', x: imgX, y: imgY, w: imgW, h: imgH });
      slide.addText(spec.keyMessage ? humanizeInlineStatusTokens(spec.keyMessage, plan.language) : plan.title, {
        x: imgX + 0.45,
        y: imgY + 2.1,
        w: imgW - 0.9,
        h: 2.0,
        fontFace: typo.headingFont,
        fontSize: 16,
        italic: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle',
        wrap: true,
      });
    }

    // Left clean typographic column
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.75,
      y: 1.15,
      w: 0.95,
      h: 0.08,
      fill: { color: pal.coverAccent },
      line: { color: pal.coverAccent, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_photo_rule', x: 0.75, y: 1.15, w: 0.95, h: 0.08 });

    slide.addText(titleText, {
      x: 0.75,
      y: 1.45,
      w: 6.25,
      h: 2.75,
      fontFace: typo.headingFont,
      fontSize: typo.titleSizePt - 2,
      bold: true,
      color: pal.coverText,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_title', x: 0.75, y: 1.45, w: 6.25, h: 2.75 });

    if (subtitleText) {
      slide.addText(subtitleText, {
        x: 0.75,
        y: 4.35,
        w: 6.2,
        h: 1.25,
        fontFace: typo.bodyFont,
        fontSize: 13,
        color: pal.coverMuted,
        valign: 'top',
        wrap: true,
      });
      track({ kind: 'text', label: 'cover_subtitle', x: 0.75, y: 4.35, w: 6.2, h: 1.25 });
    }

    slide.addText(`${audienceLine} · ${dateStr}`, {
      x: 0.75,
      y: 6.25,
      w: 6.2,
      h: 0.45,
      fontFace: typo.bodyFont,
      fontSize: 10.5,
      color: pal.coverMuted,
    });
    track({ kind: 'text', label: 'cover_meta', x: 0.75, y: 6.25, w: 6.2, h: 0.45 });
    return;
  }

  if (archetype === 'conceptual_visual') {
    // Top deep band + bottom clean narrative surface
    slide.background = { color: pal.bg };
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: canvas.width,
      h: 4.1,
      fill: { color: pal.coverBg },
      line: { color: pal.coverBg, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_top_band', x: 0, y: 0, w: canvas.width, h: 4.1, fullBleed: true });

    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 4.1,
      w: canvas.width,
      h: 0.08,
      fill: { color: pal.coverAccent },
      line: { color: pal.coverAccent, pt: 0 },
    });
    track({ kind: 'shape', label: 'cover_mid_accent', x: 0, y: 4.1, w: canvas.width, h: 0.08, fullBleed: true });

    slide.addText(titleText, {
      x: 0.85,
      y: 0.95,
      w: 11.6,
      h: 2.35,
      fontFace: typo.headingFont,
      fontSize: typo.titleSizePt,
      bold: true,
      color: pal.coverText,
      valign: 'middle',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_title', x: 0.85, y: 0.95, w: 11.6, h: 2.35 });

    // Bottom 2-column executive framing cards
    const cardY = 4.65;
    const cardH = 2.05;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.85,
      y: cardY,
      w: 6.8,
      h: cardH,
      rectRadius: 0.06,
      fill: { color: pal.surface },
      line: { color: pal.line, pt: 0.8 },
    });
    track({ kind: 'card', label: 'cover_objective_card', x: 0.85, y: cardY, w: 6.8, h: cardH });
    slide.addText(subtitleText || spec.keyMessage || plan.mainNarrative, {
      x: 1.1,
      y: cardY + 0.2,
      w: 6.3,
      h: cardH - 0.4,
      fontFace: typo.bodyFont,
      fontSize: 12.5,
      color: pal.text,
      valign: 'middle',
      wrap: true,
    });

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 7.95,
      y: cardY,
      w: 4.5,
      h: cardH,
      rectRadius: 0.06,
      fill: { color: pal.surfaceAlt },
      line: { color: pal.line, pt: 0.8 },
    });
    track({ kind: 'card', label: 'cover_meta_card', x: 7.95, y: cardY, w: 4.5, h: cardH });
    slide.addText(`${audienceLine}\n${dateStr}`, {
      x: 8.2,
      y: cardY + 0.25,
      w: 4.0,
      h: cardH - 0.5,
      fontFace: typo.bodyFont,
      fontSize: 11.5,
      color: pal.text,
      valign: 'middle',
      wrap: true,
    });
    return;
  }

  // Default: minimalist_corporate
  slide.background = { color: pal.coverBg };
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: canvas.width,
    h: 0.14,
    fill: { color: pal.coverAccent },
    line: { color: pal.coverAccent, pt: 0 },
  });
  track({ kind: 'shape', label: 'cover_top_accent', x: 0, y: 0, w: canvas.width, h: 0.14, fullBleed: true });

  slide.addText(titleText, {
    x: 0.9,
    y: 1.75,
    w: 11.3,
    h: 2.1,
    fontFace: typo.headingFont,
    fontSize: typo.titleSizePt,
    bold: true,
    color: pal.coverText,
    valign: 'bottom',
    wrap: true,
  });
  track({ kind: 'text', label: 'cover_title', x: 0.9, y: 1.75, w: 11.3, h: 2.1 });

  if (subtitleText) {
    slide.addText(subtitleText, {
      x: 0.9,
      y: 4.05,
      w: 10.6,
      h: 1.15,
      fontFace: typo.bodyFont,
      fontSize: 14,
      color: pal.coverMuted,
      valign: 'top',
      wrap: true,
    });
    track({ kind: 'text', label: 'cover_subtitle', x: 0.9, y: 4.05, w: 10.6, h: 1.15 });
  }

  slide.addShape(pptx.ShapeType.line, {
    x: 0.9,
    y: 5.95,
    w: 11.5,
    h: 0,
    line: { color: pal.coverAccent, pt: 1 },
  });
  track({ kind: 'line', label: 'cover_footer_rule', x: 0.9, y: 5.95, w: 11.5, h: 0 });

  slide.addText(`${audienceLine}   ·   ${dateStr}`, {
    x: 0.9,
    y: 6.12,
    w: 11.5,
    h: 0.45,
    fontFace: typo.bodyFont,
    fontSize: 11,
    color: pal.coverMuted,
  });
  track({ kind: 'text', label: 'cover_meta', x: 0.9, y: 6.12, w: 11.5, h: 0.45 });
}
