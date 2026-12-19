/**
 * Presentation Generator v1 — Workflow Core Deterministic Validator & Overflow Sanitizer
 *
 * Validates:
 * - Slide count & required structure (never forces a fixed slide count; enforces safe bounds 2..20)
 * - Text overflow & slide density (max bullets per slide, max chars per bullet/title)
 * - Table column alignment & chart numeric series validity (prevents corrupt PPTX XML)
 * - Missing-information & governance labeling
 */
import type {
  PresentationPlan,
  PresentationSlideSpec,
  PresentationSourceManifestItem,
  PresentationValidationReport,
  SlideLayoutType,
} from './types';

const VALID_LAYOUTS = new Set<SlideLayoutType>([
  'title',
  'executive_summary',
  'bullets',
  'two_column',
  'table',
  'chart',
  'kpi_cards',
  'info_cards',
  'process',
  'category_grid',
  'split_visual',
  'asymmetric_editorial',
  'timeline',
  'big_metric_focus',
  'comparison_matrix',
  'minimal_statement',
  'conclusion',
]);

function clampText(text: string | undefined, maxChars: number): { text: string; fixed: boolean } {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return { text: cleaned, fixed: false };
  return { text: `${cleaned.slice(0, maxChars - 1).trimEnd()}…`, fixed: true };
}

export function validateAndSanitizePresentationPlan(
  rawPlan: PresentationPlan,
  manifest: PresentationSourceManifestItem[],
): { plan: PresentationPlan; validation: PresentationValidationReport } {
  const warnings: string[] = [];
  const errors: string[] = [];
  let overflowFixesApplied = 0;

  if (!rawPlan || !Array.isArray(rawPlan.slides) || rawPlan.slides.length === 0) {
    errors.push('Presentation plan contains zero slides.');
  }

  const rawSlides = Array.isArray(rawPlan?.slides) ? rawPlan.slides.slice(0, 20) : [];
  if (Array.isArray(rawPlan?.slides) && rawPlan.slides.length > 20) {
    warnings.push(`Slide count (${rawPlan.slides.length}) exceeded max 20; trimmed to 20 slides.`);
    overflowFixesApplied++;
  }

  const sanitizedSlides: PresentationSlideSpec[] = rawSlides.map((s, idx) => {
    let layout: SlideLayoutType = VALID_LAYOUTS.has(s.layout) ? s.layout : idx === 0 ? 'title' : 'bullets';

    const t = clampText(s.title || `Slide ${idx + 1}`, 90);
    if (t.fixed) overflowFixesApplied++;

    const sub = s.subtitle ? clampText(s.subtitle, 130) : { text: '', fixed: false };
    if (sub.fixed) overflowFixesApplied++;

    const km = clampText(s.keyMessage || '', 190);
    if (km.fixed) overflowFixesApplied++;

    // Cap bullets to 6 per slide and 170 chars each so slides remain clean and never clip
    let bullets: string[] | undefined;
    if (Array.isArray(s.bullets) && s.bullets.length > 0) {
      if (s.bullets.length > 6) {
        overflowFixesApplied++;
        warnings.push(`Slide ${idx + 1} ("${t.text}") had ${s.bullets.length} bullets; capped to 6 to prevent overflow.`);
      }
      bullets = s.bullets.slice(0, 6).map((b) => {
        const cb = clampText(b, 175);
        if (cb.fixed) overflowFixesApplied++;
        return cb.text;
      }).filter(Boolean);
    }

    // Validate table
    let table = s.table;
    if (table && Array.isArray(table.headers) && table.headers.length > 0 && Array.isArray(table.rows) && table.rows.length > 0) {
      const colCount = Math.min(table.headers.length, 6);
      const headers = table.headers.slice(0, colCount).map((h) => clampText(h, 40).text);
      const rows = table.rows.slice(0, 8).map((row) =>
        Array.from({ length: colCount }, (_, cIdx) => {
          const cell = clampText(row?.[cIdx] ?? '', 65);
          if (cell.fixed) overflowFixesApplied++;
          return cell.text;
        }),
      );
      table = { headers, rows };
    } else if (layout === 'table' || layout === 'comparison_matrix') {
      layout = 'bullets';
      table = undefined;
      warnings.push(`Slide ${idx + 1} requested ${s.layout} layout without valid rows; fell back to bullets.`);
    }

    // Validate chart (must have >=2 categories and numeric series)
    let chart = s.chart;
    if (
      chart &&
      Array.isArray(chart.categories) &&
      chart.categories.length >= 2 &&
      Array.isArray(chart.series) &&
      chart.series.length >= 1
    ) {
      const catLen = Math.min(chart.categories.length, 10);
      const categories = chart.categories.slice(0, catLen).map((c) => clampText(c, 22).text);
      const validSeries = chart.series
        .slice(0, 4)
        .map((ser) => ({
          name: clampText(ser.name || 'Series', 30).text,
          values: (Array.isArray(ser.values) ? ser.values : []).slice(0, catLen).map((v) => Number(v)),
        }))
        .filter((ser) => ser.values.length === catLen && ser.values.every((v) => Number.isFinite(v)));

      if (validSeries.length > 0) {
        const validChartType =
          chart.type === 'line' || chart.type === 'pie' || chart.type === 'doughnut' ? chart.type : 'bar';
        chart = {
          type: validChartType,
          title: clampText(chart.title || t.text, 70).text,
          categories,
          series: validSeries,
        };
      } else {
        chart = undefined;
        if (layout === 'chart') {
          layout = 'bullets';
          warnings.push(`Slide ${idx + 1} chart lacked valid numeric data; fell back to bullets.`);
        }
      }
    } else if (layout === 'chart') {
      chart = undefined;
      layout = 'bullets';
      warnings.push(`Slide ${idx + 1} requested chart layout without valid categories/series; fell back to bullets.`);
    }

    // Validate KPI cards
    let kpiCards = s.kpiCards;
    if (Array.isArray(kpiCards) && kpiCards.length > 0) {
      kpiCards = kpiCards.slice(0, 6).map((k) => ({
        label: clampText(k.label, 45).text,
        value: clampText(k.value, 35).text,
        status: k.status ? clampText(k.status, 30).text : undefined,
        note: k.note ? clampText(k.note, 85).text : undefined,
        icon: k.icon ? clampText(k.icon, 32).text : undefined,
      }));
    } else if (layout === 'kpi_cards') {
      kpiCards = undefined;
      layout = 'bullets';
    }

    // Validate info_cards
    let infoCards = s.infoCards;
    if (Array.isArray(infoCards) && infoCards.length > 0) {
      infoCards = infoCards.slice(0, 4).map((c) => ({
        heading: clampText(c.heading, 48).text,
        description: clampText(c.description, 145).text,
        icon: c.icon ? clampText(c.icon, 32).text : undefined,
        status: c.status ? clampText(c.status, 30).text : undefined,
      }));
    } else if (layout === 'info_cards') {
      infoCards = undefined;
      layout = 'bullets';
    }

    // Validate processSteps
    let processSteps = s.processSteps;
    if (Array.isArray(processSteps) && processSteps.length >= 2) {
      processSteps = processSteps.slice(0, 5).map((st, sIdx) => ({
        stepNumber: Number.isFinite(Number(st.stepNumber)) ? Number(st.stepNumber) : sIdx + 1,
        title: clampText(st.title, 36).text,
        description: clampText(st.description, 115).text,
        icon: st.icon ? clampText(st.icon, 32).text : undefined,
      }));
    } else if (layout === 'process' || layout === 'timeline') {
      processSteps = undefined;
      layout = 'bullets';
    }

    // Validate categoryItems
    let categoryItems = s.categoryItems;
    if (Array.isArray(categoryItems) && categoryItems.length > 0) {
      categoryItems = categoryItems.slice(0, 6).map((c) => ({
        heading: clampText(c.heading, 44).text,
        description: clampText(c.description, 130).text,
        icon: c.icon ? clampText(c.icon, 32).text : undefined,
        status: c.status ? clampText(c.status, 30).text : undefined,
      }));
    } else if (layout === 'category_grid') {
      categoryItems = undefined;
      layout = 'bullets';
    }

    // Validate two_column
    let leftColumn = s.leftColumn;
    let rightColumn = s.rightColumn;
    if (leftColumn && rightColumn) {
      leftColumn = {
        heading: clampText(leftColumn.heading || 'Column A', 55).text,
        items: (leftColumn.items || []).slice(0, 5).map((i) => clampText(i, 130).text).filter(Boolean),
      };
      rightColumn = {
        heading: clampText(rightColumn.heading || 'Column B', 55).text,
        items: (rightColumn.items || []).slice(0, 5).map((i) => clampText(i, 130).text).filter(Boolean),
      };
    } else if (layout === 'two_column') {
      layout = 'bullets';
    }

    // Validate bigMetric
    let bigMetric = s.bigMetric;
    if (bigMetric && bigMetric.value && bigMetric.label) {
      bigMetric = {
        value: clampText(bigMetric.value, 32).text,
        label: clampText(bigMetric.label, 65).text,
        context: bigMetric.context ? clampText(bigMetric.context, 220).text : undefined,
        supportingPoints: Array.isArray(bigMetric.supportingPoints)
          ? bigMetric.supportingPoints.slice(0, 4).map((p) => clampText(p, 150).text).filter(Boolean)
          : undefined,
      };
    } else if (layout === 'big_metric_focus') {
      if (kpiCards && kpiCards.length > 0) {
        bigMetric = {
          value: kpiCards[0].value,
          label: kpiCards[0].label,
          context: kpiCards[0].note || km.text,
          supportingPoints: bullets,
        };
      } else {
        bigMetric = undefined;
        layout = 'bullets';
      }
    }

    return {
      slideNumber: idx + 1,
      layout,
      title: t.text,
      subtitle: sub.text || undefined,
      keyMessage: km.text,
      icon: s.icon ? clampText(s.icon, 32).text : undefined,
      bullets,
      leftColumn,
      rightColumn,
      table,
      chart,
      kpiCards,
      infoCards,
      processSteps,
      categoryItems,
      bigMetric,
      visualAssetDataUrl: s.visualAssetDataUrl,
      visualAssetCaption: s.visualAssetCaption ? clampText(s.visualAssetCaption, 100).text : undefined,
      sourceNote: s.sourceNote ? clampText(s.sourceNote, 110).text : undefined,
      statusLabels: Array.isArray(s.statusLabels) ? s.statusLabels.slice(0, 4) : undefined,
      visualTreatment: s.visualTreatment,
    };
  });

  // Anti-repetition check: diversify 3+ consecutive identical bullet/executive_summary slides
  for (let i = 2; i < sanitizedSlides.length; i++) {
    const a = sanitizedSlides[i - 2];
    const b = sanitizedSlides[i - 1];
    const c = sanitizedSlides[i];
    if (a.layout === b.layout && b.layout === c.layout && c.layout === 'bullets') {
      c.layout = 'asymmetric_editorial';
      warnings.push(
        `Slide ${c.slideNumber} diversified from 3rd consecutive "bullets" layout to "asymmetric_editorial" for visual rhythm.`,
      );
    }
  }

  if (sanitizedSlides.length < 2) {
    errors.push('Presentation must contain at least 2 slides (Title + Content).');
  }

  // Count missing-information labels surfaced across slides + plan
  const allSlideText = sanitizedSlides
    .map((s) => [s.title, s.keyMessage, ...(s.bullets || []), ...(s.kpiCards || []).map((k) => `${k.value} ${k.status || ''}`)].join(' '))
    .join(' ');
  const missingMatches = allSlideText.match(/needs confirmation|data not available|belum tersedia|perlu konfirmasi|proposed|estimated|needs_review/gi);
  const missingInfoLabelsCount = (missingMatches?.length || 0) + (rawPlan.missingInformation?.length || 0);

  if (manifest.length === 0) {
    warnings.push('No Company Knowledge, uploaded documents, or project records were available; presentation relies only on prompt input and marks missing data.');
  }

  const plan: PresentationPlan = {
    title: clampText(rawPlan?.title || 'Management Presentation', 95).text,
    subtitle: rawPlan?.subtitle ? clampText(rawPlan.subtitle, 130).text : undefined,
    objective: rawPlan?.objective || 'Executive briefing',
    audience: rawPlan?.audience || 'Management',
    language: rawPlan?.language === 'en' ? 'en' : 'id',
    mainNarrative: rawPlan?.mainNarrative || '',
    narrativePattern: rawPlan?.narrativePattern,
    designPresetId: rawPlan?.designPresetId,
    designPresetName: rawPlan?.designPresetName,
    coverArchetype: rawPlan?.coverArchetype,
    designReferenceName: rawPlan?.designReferenceName,
    slides: sanitizedSlides,
    missingInformation: Array.isArray(rawPlan?.missingInformation) ? rawPlan.missingInformation : [],
    sourceReferences: Array.isArray(rawPlan?.sourceReferences) && rawPlan.sourceReferences.length > 0
      ? rawPlan.sourceReferences
      : manifest.map((m) => m.sourceReference),
  };

  return {
    plan,
    validation: {
      valid: errors.length === 0,
      warnings,
      errors,
      slideCount: sanitizedSlides.length,
      overflowFixesApplied,
      missingInfoLabelsCount,
    },
  };
}
