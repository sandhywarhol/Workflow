/**
 * Presentation Generator Phase A — Deterministic Source Coverage Manifest & Fact Provenance Engine
 *
 * Responsibilities:
 * 1. Extract major semantic information units (quantitative metrics, objectives, findings,
 *    issues, recommendations, timelines) from heterogeneous sources.
 * 2. Classify each unit's importance (`critical | important | supporting`) and provenance
 *    (`source_fact | derived_calculation | ai_analysis | assumption | recommendation | proposed_target | confirmed_decision`).
 * 3. Format concise prioritized coverage guidance for Gemini's planning prompt.
 * 4. Validate post-generation slide coverage (`included | summarized | combined | intentionally_excluded | missing_unassigned`)
 *    and flag critical omissions or numeric discrepancies deterministically before PPTX delivery.
 */
import type {
  CoverageStatus,
  FactProvenanceClass,
  PresentationPlan,
  PresentationSourceManifestItem,
  SourceCoverageItem,
  SourceCoverageManifest,
  SourceInformationUnit,
} from './types';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'are', 'was', 'were', 'will', 'has', 'have',
  'dan', 'yang', 'untuk', 'dengan', 'dari', 'pada', 'dalam', 'adalah', 'akan', 'atau', 'oleh', 'sebagai',
  'itu', 'ini', 'agar', 'bisa', 'dapat', 'tidak', 'belum', 'sudah', 'lebih', 'juga',
]);

function extractNumericTokens(text: string): string[] {
  const matches =
    text.match(
      /(?:(?:rp\.?|usd|idr|\$|€|£)\s*[\d.,]+(?:\s*(?:juta|jt|miliar|bn|m|k))?|\b\d+(?:[.,]\d+)*\s*%|\b\d{1,3}(?:[.,]\d{3})+\b|\b\d+(?:[.,]\d+)?\s*(?:days?|hari|weeks?|minggu|months?|bulan|tickets?|pax|units?|users?|customers?|leads?|hours?|jam|x)\b)/gi,
    ) || [];
  return Array.from(new Set(matches.map((m) => m.replace(/\s+/g, '').toLowerCase())));
}

function extractKeywords(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return Array.from(new Set(tokens)).slice(0, 8);
}

function classifyProvenance(line: string, source: PresentationSourceManifestItem): FactProvenanceClass {
  const lower = line.toLowerCase();
  const vs = (source.verificationStatus || '').toLowerCase();
  if (/\b(approved|confirmed\s+decision|disetujui|keputusan\s+final)\b/i.test(lower)) return 'confirmed_decision';
  if (/\b(target|kpi\s+target|sasaran|goal|proposed\s+target)\b/i.test(lower)) return 'proposed_target';
  if (/\b(recommend|rekomendasi|should|sebaiknya|usulan|proposed)\b/i.test(lower) || vs === 'proposed') return 'recommendation';
  if (/\b(assum|asumsi|estimat|estimasi|kira-kira|approx|needs_review|unverified)\b/i.test(lower) || vs === 'estimated') return 'assumption';
  if (/\b(combined|aggregate|total|margin|growth|delta|ratio|rasio)\b/i.test(lower) && /\d/.test(lower)) return 'derived_calculation';
  if (source.sourceType === 'professional_knowledge') return 'ai_analysis';
  return 'source_fact';
}

function classifyUnitKind(line: string, numericTokens: string[]): SourceInformationUnit['kind'] {
  if (numericTokens.length > 0) return 'quantitative';
  if (/\b(objective|tujuan|goal|aim|target|mission)\b/i.test(line)) return 'objective';
  if (/\b(risk|issue|problem|kendala|masalah|challenge|delay|bottleneck|gap|limit|backlog|churn|constraint|freeze|shortage|decline)\b/i.test(line)) return 'issue';
  if (/\b(recommend|rekomendasi|action|strateg|plan|rencana|priority|prioritas)\b/i.test(line)) return 'recommendation';
  if (/\b(timeline|jadwal|milestone|deadline|q[1-4]\s*20\d\d|202\d-\d\d-\d\d)\b/i.test(line)) return 'timeline';
  if (/\b(finding|temuan|result|hasil|insight|conclusion|kesimpulan)\b/i.test(line)) return 'finding';
  return 'qualitative';
}

/**
 * Extracts up to 24 structured information units from all substantive sources in the manifest
 * (excluding methodology-only Professional Knowledge so coverage measures actual content sources).
 */
export function extractSourceInformationUnits(
  manifest: PresentationSourceManifestItem[],
): SourceInformationUnit[] {
  const units: SourceInformationUnit[] = [];
  const seenSummaries = new Set<string>();
  let seq = 1;

  const contentSources = manifest.filter((m) => m.sourceType !== 'professional_knowledge');
  for (const src of contentSources) {
    const rawLines = src.relevantContent
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter((l) => l.length >= 16 && !/^\[slide\s+\d+\]$/i.test(l));

    for (const line of rawLines) {
      const norm = line.toLowerCase().slice(0, 90);
      if (seenSummaries.has(norm)) continue;

      const numericTokens = extractNumericTokens(line);
      const kind = classifyUnitKind(line, numericTokens);
      const importance: SourceInformationUnit['importance'] =
        kind === 'quantitative' || kind === 'objective' || kind === 'issue'
          ? 'critical'
          : kind === 'finding' || kind === 'recommendation' || kind === 'timeline'
            ? 'important'
            : 'supporting';

      // Keep critical & important units plus a bounded set of supporting units
      if (importance === 'supporting' && units.length >= 16) continue;

      seenSummaries.add(norm);
      units.push({
        id: `unit-${seq++}`,
        sourceId: src.sourceId,
        sourceName: src.sourceName,
        kind,
        importance,
        summary: line.length > 160 ? `${line.slice(0, 157)}…` : line,
        numericTokens,
        keywords: extractKeywords(line),
        provenance: classifyProvenance(line, src),
      });
      if (units.length >= 24) break;
    }
    if (units.length >= 24) break;
  }

  return units;
}

/**
 * Formats prioritized Source Coverage Guidance for Gemini's planning prompt so critical
 * metrics, objectives, and issues are explicitly accounted for without silently disappearing.
 */
export function formatCoverageGuidanceForPrompt(units: SourceInformationUnit[]): string {
  if (units.length === 0) return '';
  const critical = units.filter((u) => u.importance === 'critical').slice(0, 10);
  const important = units.filter((u) => u.importance === 'important').slice(0, 8);
  const lines: string[] = ['PRIORITIZED SOURCE INFORMATION UNITS (DO NOT SILENTLY OMIT CRITICAL UNITS):'];
  for (const u of [...critical, ...important]) {
    lines.push(`- [${u.importance.toUpperCase()} | ${u.kind} | ${u.provenance}] (${u.sourceName}) ${u.summary}`);
  }
  return lines.join('\n');
}

function slideTextBlob(slide: PresentationPlan['slides'][number]): string {
  const parts: string[] = [slide.title, slide.subtitle || '', slide.keyMessage || '', slide.sourceNote || ''];
  if (slide.bullets) parts.push(...slide.bullets);
  if (slide.leftColumn) parts.push(slide.leftColumn.heading, ...slide.leftColumn.items);
  if (slide.rightColumn) parts.push(slide.rightColumn.heading, ...slide.rightColumn.items);
  if (slide.table) {
    parts.push(...slide.table.headers);
    for (const r of slide.table.rows) parts.push(...r);
  }
  if (slide.kpiCards) {
    for (const k of slide.kpiCards) parts.push(k.label, k.value, k.note || '');
  }
  if (slide.infoCards) {
    for (const c of slide.infoCards) parts.push(c.heading, c.description);
  }
  if (slide.categoryItems) {
    for (const c of slide.categoryItems) parts.push(c.heading, c.description);
  }
  if (slide.processSteps) {
    for (const s of slide.processSteps) parts.push(s.title, s.description);
  }
  if (slide.chart) {
    parts.push(slide.chart.title, ...slide.chart.categories);
    for (const ser of slide.chart.series) parts.push(ser.name, ...ser.values.map(String));
  }
  return parts.join(' ').toLowerCase();
}

function normalizeNumDigits(tok: string): string {
  return tok.replace(/[^0-9]/g, '');
}

/**
 * Deterministically maps extracted SourceInformationUnits to the generated PresentationPlan
 * and classifies coverage status + numeric consistency.
 */
export function buildSourceCoverageManifest(
  units: SourceInformationUnit[],
  plan: PresentationPlan,
): SourceCoverageManifest {
  const slideBlobs = (plan.slides || []).map((s) => ({
    slideNumber: s.slideNumber,
    blob: slideTextBlob(s),
    normDigits: slideTextBlob(s).replace(/[.,]/g, ''),
  }));

  const items: SourceCoverageItem[] = [];
  const numericValidationWarnings: string[] = [];

  for (const unit of units) {
    const matchedSlides: number[] = [];
    let exactNumericMatched = false;

    for (const sb of slideBlobs) {
      const kwHits = unit.keywords.filter((k) => sb.blob.includes(k)).length;
      const kwRatio = unit.keywords.length > 0 ? kwHits / unit.keywords.length : 0;

      const numHits = unit.numericTokens.filter((tok) => {
        const cleanDigits = normalizeNumDigits(tok);
        return cleanDigits.length >= 2 && sb.normDigits.includes(cleanDigits);
      }).length;

      if (numHits > 0) exactNumericMatched = true;
      if (numHits > 0 || kwRatio >= 0.35 || (kwHits >= 2 && unit.keywords.length <= 5)) {
        matchedSlides.push(sb.slideNumber);
      }
    }

    let status: CoverageStatus;
    let reason: string | undefined;

    if (matchedSlides.length === 0) {
      if (unit.importance === 'supporting') {
        status = 'intentionally_excluded';
        reason = 'Supporting detail omitted to keep slides concise.';
      } else {
        status = 'missing_unassigned';
        reason = `${unit.importance} unit not mapped to any slide.`;
      }
    } else if (matchedSlides.length > 1) {
      status = 'combined';
    } else if (unit.numericTokens.length > 0 && exactNumericMatched) {
      status = 'included';
    } else {
      status = 'summarized';
    }

    if (unit.kind === 'quantitative' && unit.importance === 'critical' && unit.numericTokens.length > 0 && !exactNumericMatched && matchedSlides.length > 0) {
      numericValidationWarnings.push(
        `Numeric check on "${unit.sourceName}": source figure(s) [${unit.numericTokens.join(', ')}] were paraphrased or altered on Slide ${matchedSlides.join(', ')}.`,
      );
    }

    items.push({
      unitId: unit.id,
      sourceName: unit.sourceName,
      kind: unit.kind,
      importance: unit.importance,
      summary: unit.summary,
      provenance: unit.provenance,
      status,
      assignedSlideNumbers: matchedSlides,
      reason,
    });
  }

  const criticalItems = items.filter((i) => i.importance === 'critical');
  const coveredCriticalCount = criticalItems.filter((i) => i.status !== 'missing_unassigned' && i.status !== 'not_extractable').length;
  const missingCriticalCount = criticalItems.length - coveredCriticalCount;
  const coveredTotal = items.filter((i) => i.status === 'included' || i.status === 'summarized' || i.status === 'combined').length;
  const coveragePct = items.length > 0 ? Math.round((coveredTotal / items.length) * 100) : 100;

  return {
    totalUnits: items.length,
    criticalUnits: criticalItems.length,
    coveredCriticalCount,
    missingCriticalCount,
    coveragePct,
    items,
    numericValidationWarnings,
    passed: missingCriticalCount === 0 && numericValidationWarnings.length === 0,
  };
}
