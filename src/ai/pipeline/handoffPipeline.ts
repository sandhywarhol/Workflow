import { activityProgress, budgetOf, categoryBreakdown, healthOf, timelineStatus } from '../../calc';
import { AiSettings, Lang, ProgressReport, Project } from '../../types';
import { AiErrorCode } from '../service';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import { safeParseJson } from '../agent/validator';
import {
  FormFieldSchema,
  WorkflowFormModuleId,
  formatSchemaForGemini,
  getFieldSchemaById,
  getFieldsForModules,
} from './formSchemas';

/**
 * Workflow Core Controller — Gemini (Brain) -> Ollama (Writer) -> Workflow Core (Controller)
 *
 * Enforces:
 * 1. Gemini receives the complete authoritative form schema and explicitly accounts for EVERY field.
 * 2. Pre-handoff completeness verification detects missing/omitted/invalid fields BEFORE Ollama runs.
 * 3. Missing substantive content is completed ONLY by Gemini (never Ollama).
 * 4. Ollama executes writing refinement ONLY on verified narrative fields (structured fields bypass Ollama).
 * 5. Post-Ollama integrity validation compares written output vs Gemini's original structured output
 *    and flags any field coverage, mapping, numerical, date, fabrication, or authority violation.
 */

export type FieldContentStatus = 'complete' | 'unknown' | 'assumption' | 'requires_user_input';

const VALID_STATUSES = new Set<FieldContentStatus>([
  'complete',
  'unknown',
  'assumption',
  'requires_user_input',
]);

export interface GeminiFieldEntry {
  fieldId: string;
  value: unknown;
  status: FieldContentStatus;
  knowledgeRefs?: string[];
  assumptionNote?: string;
}

export interface GeminiFieldEnvelope {
  fields: Record<string, GeminiFieldEntry>;
  summary?: string;
  impactNote?: string;
  missingInfo?: string[];
}

export interface CompletenessCheckResult {
  ok: boolean;
  expectedFields: string[];
  presentFields: string[];
  missingFields: string[];
  invalidStatusFields: { fieldId: string; reason: string }[];
  invalidTypeFields: { fieldId: string; reason: string }[];
  emptyCompleteFields: string[];
  missingStrategicFields: string[];
  metaInstructionFields: string[];
  shallowFields: string[];
  explicitMissingInfo: { fieldId: string; status: FieldContentStatus; note?: string }[];
}

export interface OllamaWritingPassResult {
  status: 'completed' | 'partial' | 'unavailable' | 'skipped_no_narrative' | 'bypassed_gemini_direct';
  model: string;
  narrativeFieldIdsSent: string[];
  polishedFields: Record<string, string>;
  skippedStructuredFieldIds: string[];
  failedFields: { fieldId: string; reason: string }[];
  errorCode?: AiErrorCode;
  usedBatchCall: boolean;
  singleFieldFallbackCount: number;
}

export interface IntegrityViolation {
  fieldId: string;
  kind:
    | 'missing_field'
    | 'unmapped_field'
    | 'empty_output'
    | 'number_altered'
    | 'date_altered'
    | 'fabricated_number'
    | 'fabricated_date'
    | 'semantic_drift'
    | 'structured_mutation'
    | 'user_confirmed_conflict';
  message: string;
}

export interface IntegrityValidationResult {
  ok: boolean;
  verifiedFields: Record<string, unknown>;
  verifiedNestedNarratives: Record<string, string>;
  violations: IntegrityViolation[];
  fieldCoverageRatio: number;
  preservedStructuredFields: string[];
  fallbackToGeminiFields: string[];
}

export interface PipelineExecutionReport {
  modules: WorkflowFormModuleId[];
  totalExpectedFields: number;
  geminiCoveredFields: number;
  geminiCompletionRetries: number;
  completenessOk: boolean;
  missingInfoFields: { fieldId: string; status: FieldContentStatus; note?: string }[];
  ollamaStatus: OllamaWritingPassResult['status'];
  ollamaModel: string;
  narrativeFieldsSentToOllama: number;
  narrativeFieldsPolishedByOllama: number;
  structuredFieldsBypassedOllama: number;
  integrityOk: boolean;
  integrityViolations: IntegrityViolation[];
  fallbackToGeminiFields: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNonEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (typeof val === 'number') return Number.isFinite(val);
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length > 0;
  return false;
}

function inferDefaultStatus(val: unknown): FieldContentStatus {
  if (!isNonEmptyValue(val)) return 'unknown';
  if (typeof val === 'string') {
    if (/\[NEEDS_CONFIRMATION/i.test(val) || /^tbd$/i.test(val.trim())) return 'requires_user_input';
    if (/\[(?:Proposed|Estimated|Assumption)/i.test(val)) return 'assumption';
  }
  return 'complete';
}

/**
 * Normalizes Gemini's raw JSON response into the canonical `GeminiFieldEnvelope`.
 * Supports BOTH:
 * 1. Explicit schema envelope: `{ fields: { "assessment.background": { fieldId, value, status, knowledgeRefs }, ... } }`
 * 2. Legacy flat draft/update JSON (`projectName`, `background`, `swot`, `activities`, etc.)
 *
 * IMPORTANT: Never invents entries for fields Gemini omitted — omitted fields remain absent
 * so `verifyGeminiCompleteness()` genuinely detects them!
 */
export function normalizeGeminiRawToEnvelope(
  raw: Record<string, unknown> | null | undefined,
  targetModules: WorkflowFormModuleId[],
): GeminiFieldEnvelope {
  const fields: Record<string, GeminiFieldEntry> = {};
  if (!raw || typeof raw !== 'object') return { fields };

  const expectedSchemas = getFieldsForModules(targetModules);
  const schemaById = new Map(expectedSchemas.map((s) => [s.id, s]));

  // 1. Explicit `fields` map (preferred schema-driven output)
  const rawFields = raw.fields;
  if (rawFields && typeof rawFields === 'object' && !Array.isArray(rawFields)) {
    for (const [key, entryRaw] of Object.entries(rawFields as Record<string, unknown>)) {
      if (entryRaw && typeof entryRaw === 'object' && !Array.isArray(entryRaw) && 'status' in entryRaw) {
        const e = entryRaw as Record<string, unknown>;
        const fid = String(e.fieldId || key);
        fields[fid] = {
          fieldId: fid,
          value: e.value,
          status: String(e.status || '') as FieldContentStatus,
          knowledgeRefs: Array.isArray(e.knowledgeRefs) ? e.knowledgeRefs.map(String) : undefined,
          assumptionNote: typeof e.assumptionNote === 'string' ? e.assumptionNote : undefined,
        };
      } else {
        fields[key] = {
          fieldId: key,
          value: entryRaw,
          status: inferDefaultStatus(entryRaw),
        };
      }
    }
  } else if (Array.isArray(rawFields)) {
    for (const item of rawFields) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const fid = String(e.fieldId || e.id || '');
      if (!fid) continue;
      fields[fid] = {
        fieldId: fid,
        value: e.value,
        status: String(e.status || inferDefaultStatus(e.value)) as FieldContentStatus,
        knowledgeRefs: Array.isArray(e.knowledgeRefs) ? e.knowledgeRefs.map(String) : undefined,
        assumptionNote: typeof e.assumptionNote === 'string' ? e.assumptionNote : undefined,
      };
    }
  }

  // 2. Legacy flat / nested draft/update keys (only fills fields not already populated from `raw.fields`)
  const assignIfPresent = (fieldId: string, val: unknown) => {
    if (!schemaById.has(fieldId) || fields[fieldId] !== undefined || val === undefined) return;
    fields[fieldId] = {
      fieldId,
      value: val,
      status: inferDefaultStatus(val),
    };
  };

  for (const s of expectedSchemas) {
    if (s.legacyKey && raw[s.legacyKey] !== undefined) {
      assignIfPresent(s.id, raw[s.legacyKey]);
    }
  }

  const swotObj = (raw.swot || (raw.assessment as Record<string, unknown> | undefined)?.swot) as
    | Record<string, unknown>
    | undefined;
  if (swotObj && typeof swotObj === 'object') {
    assignIfPresent('assessment.swot.strengths', swotObj.strengths);
    assignIfPresent('assessment.swot.weaknesses', swotObj.weaknesses);
    assignIfPresent('assessment.swot.opportunities', swotObj.opportunities);
    assignIfPresent('assessment.swot.threats', swotObj.threats);
  }

  const assessObj = raw.assessment as Record<string, unknown> | undefined;
  if (assessObj && typeof assessObj === 'object') {
    for (const k of ['background', 'problem', 'objective', 'audience', 'outcome', 'includedScope', 'excludedScope', 'kpis']) {
      if (assessObj[k] !== undefined) assignIfPresent(`assessment.${k}`, assessObj[k]);
    }
  }

  const propObj = raw.proposal as Record<string, unknown> | undefined;
  if (propObj && typeof propObj === 'object') {
    for (const k of ['approach', 'rationale', 'activities', 'startDate', 'endDate', 'targetDeadline', 'milestones', 'budget']) {
      if (propObj[k] !== undefined) assignIfPresent(`proposal.${k}`, propObj[k]);
    }
  }

  const evalObj = raw.evaluation as Record<string, unknown> | undefined;
  if (evalObj && typeof evalObj === 'object') {
    for (const k of ['finalBudgetNote', 'achievement', 'wentWell', 'challenges', 'lessons', 'recommendations', 'rating']) {
      if (evalObj[k] !== undefined) assignIfPresent(`evaluation.${k}`, evalObj[k]);
    }
  }

  const frObj = raw.finalReport as Record<string, unknown> | undefined;
  if (frObj && typeof frObj === 'object') {
    for (const k of ['summary', 'conclusion', 'notes', 'closureNote']) {
      if (frObj[k] !== undefined) assignIfPresent(`finalReport.${k}`, frObj[k]);
    }
  }

  const monObj = raw.monitoring as Record<string, unknown> | undefined;
  if (monObj && typeof monObj === 'object') {
    if (monObj.healthNote !== undefined) assignIfPresent('monitoring.healthNote', monObj.healthNote);
    const pr = monObj.progressReport as Record<string, unknown> | undefined;
    if (pr && typeof pr === 'object') {
      for (const k of ['start', 'end', 'highlights', 'challenges', 'nextSteps']) {
        if (pr[k] !== undefined) assignIfPresent(`monitoring.progressReport.${k}`, pr[k]);
      }
    }
  }

  return {
    fields,
    summary: typeof raw.summary === 'string' ? raw.summary : undefined,
    impactNote: typeof raw.impactNote === 'string' ? raw.impactNote : undefined,
    missingInfo: Array.isArray(raw.missingInfo) ? raw.missingInfo.map(String) : undefined,
  };
}

function validateFieldDataType(schema: FormFieldSchema, entry: GeminiFieldEntry): string | null {
  // Unknown / requires_user_input fields are allowed to hold empty/null values (missing info explicitly flagged)
  if (entry.status === 'unknown' || entry.status === 'requires_user_input') {
    return null;
  }
  const val = entry.value;
  if (!isNonEmptyValue(val)) {
    return schema.required ? `Required field "${schema.id}" marked "${entry.status}" has empty value` : null;
  }

  switch (schema.dataType) {
    case 'enum': {
      const s = String(val).trim();
      if (schema.allowedValues && !schema.allowedValues.some((a) => a.toLowerCase() === s.toLowerCase())) {
        return `Invalid enum "${s}" (allowed: ${schema.allowedValues.join(', ')})`;
      }
      return null;
    }
    case 'date': {
      const s = String(val).trim();
      if (!ISO_DATE_RE.test(s)) {
        return `Invalid ISO date "${s}" (expected YYYY-MM-DD)`;
      }
      return null;
    }
    case 'number': {
      const n = Number(val);
      if (!Number.isFinite(n)) return `Expected finite number, got "${String(val)}"`;
      if (schema.id === 'evaluation.rating' && (n < 1 || n > 5)) {
        return `Rating must be 1..5, got ${n}`;
      }
      return null;
    }
    case 'kpi_array':
    case 'activity_array':
    case 'milestone_array':
    case 'budget_array':
    case 'challenge_array': {
      if (!Array.isArray(val)) return `Expected array for ${schema.id}`;
      for (let i = 0; i < val.length; i++) {
        if (!val[i] || typeof val[i] !== 'object') {
          return `Item #${i} in ${schema.id} must be an object`;
        }
      }
      if (schema.dataType === 'budget_array') {
        for (let i = 0; i < val.length; i++) {
          const amt = (val[i] as Record<string, unknown>).amount;
          if (amt !== undefined && amt !== null && (!Number.isFinite(Number(amt)) || Number(amt) < 0)) {
            return `Budget item #${i} has invalid amount "${String(amt)}"`;
          }
        }
      }
      return null;
    }
    case 'text':
    case 'narrative': {
      if (typeof val !== 'string') return `Expected string for ${schema.id}, got ${typeof val}`;
      return null;
    }
    default:
      return null;
  }
}

const CORE_STRATEGIC_FIELD_IDS = [
  'assessment.objective',
  'proposal.approach',
  'proposal.rationale',
  'proposal.activities',
];

const SUBSTANTIVE_NARRATIVE_STRATEGIC_IDS = new Set([
  'assessment.objective',
  'proposal.approach',
  'proposal.rationale',
]);

const GENERIC_FILLER_RE =
  /^(?:tbd|tba|n\/a|na|none|null|undefined|-+|\.+|\[?placeholder\]?|coming soon|to be determined|belum ada|tidak ada|menyusul|kosong)$/i;

const META_INSTRUCTION_RE =
  /^(?:please\s+|kindly\s+|tolong\s+|harap\s+|silakan\s+)?(?:write|explain|describe|develop|polish|create|draft|generate|compose|elaborate|summarize|fill|populate|prepare|provide|rewrite|refine|tuliskan|tulis|jelaskan|uraikan|kembangkan|buatkan|buat|susun|rancang|rapikan|lengkapi|isi)\b[\s\S]{0,140}\b(?:explanation|overview|summary|description|narrative|paragraph|section|field|strategy|approach|rationale|background|objective|deliverables?|here|below|above|for this|penjelasan|uraian|ringkasan|deskripsi|narasi|paragraf|bagian|field|strategi|pendekatan|alasan|latar belakang|di sini|di bawah|berikut)\b/i;

function isMetaInstructionText(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 180) return false;
  return META_INSTRUCTION_RE.test(t) || GENERIC_FILLER_RE.test(t);
}

function isShallowStrategicNarrative(fieldId: string, text: string): boolean {
  if (!SUBSTANTIVE_NARRATIVE_STRATEGIC_IDS.has(fieldId)) return false;
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (GENERIC_FILLER_RE.test(trimmed)) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return trimmed.length < 15 || words.length < 3;
}

/**
 * Mandatory Pre-Handoff Gate (Section 5 — NO INCOMPLETE HANDOFF).
 * Runs strictly BEFORE Ollama is ever invoked.
 */
export function verifyGeminiCompleteness(
  envelope: GeminiFieldEnvelope,
  targetModules: WorkflowFormModuleId[],
  subsetFieldIds?: string[],
): CompletenessCheckResult {
  const allSchemas = getFieldsForModules(targetModules);
  const schemas = subsetFieldIds?.length
    ? allSchemas.filter((s) => subsetFieldIds.includes(s.id))
    : allSchemas;

  const expectedFields = schemas.map((s) => s.id);
  const presentFields: string[] = [];
  const missingFields: string[] = [];
  const invalidStatusFields: { fieldId: string; reason: string }[] = [];
  const invalidTypeFields: { fieldId: string; reason: string }[] = [];
  const emptyCompleteFields: string[] = [];
  const missingStrategicFields: string[] = [];
  const metaInstructionFields: string[] = [];
  const shallowFields: string[] = [];
  const explicitMissingInfo: { fieldId: string; status: FieldContentStatus; note?: string }[] = [];

  for (const s of schemas) {
    const entry = envelope.fields[s.id];
    if (!entry) {
      missingFields.push(s.id);
      if (CORE_STRATEGIC_FIELD_IDS.includes(s.id)) {
        missingStrategicFields.push(s.id);
      }
      continue;
    }
    presentFields.push(s.id);

    if (!VALID_STATUSES.has(entry.status)) {
      invalidStatusFields.push({
        fieldId: s.id,
        reason: `Invalid content status "${String(entry.status)}" (expected complete|unknown|assumption|requires_user_input)`,
      });
    }

    if (entry.status === 'unknown' || entry.status === 'requires_user_input') {
      explicitMissingInfo.push({
        fieldId: s.id,
        status: entry.status,
        note: entry.assumptionNote || (typeof entry.value === 'string' && entry.value.trim() ? entry.value.trim() : undefined),
      });
      if (CORE_STRATEGIC_FIELD_IDS.includes(s.id)) {
        missingStrategicFields.push(s.id);
      }
    } else if (s.required && !isNonEmptyValue(entry.value)) {
      emptyCompleteFields.push(s.id);
      if (CORE_STRATEGIC_FIELD_IDS.includes(s.id)) {
        missingStrategicFields.push(s.id);
      }
    } else if (s.pipelineRole === 'narrative_ollama' && typeof entry.value === 'string') {
      if (isMetaInstructionText(entry.value)) {
        metaInstructionFields.push(s.id);
        if (CORE_STRATEGIC_FIELD_IDS.includes(s.id)) {
          missingStrategicFields.push(s.id);
        }
      } else if (isShallowStrategicNarrative(s.id, entry.value)) {
        shallowFields.push(s.id);
        missingStrategicFields.push(s.id);
      }
    } else if (s.id === 'proposal.activities' && Array.isArray(entry.value)) {
      const hasMetaAct = entry.value.some(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).description === 'string' &&
          isMetaInstructionText(String((item as Record<string, unknown>).description)),
      );
      if (hasMetaAct) {
        metaInstructionFields.push(s.id);
        missingStrategicFields.push(s.id);
      }
    }

    const typeErr = validateFieldDataType(s, entry);
    if (typeErr) {
      invalidTypeFields.push({ fieldId: s.id, reason: typeErr });
    }
  }

  const uniqueMissingStrategic = Array.from(new Set(missingStrategicFields));
  const ok =
    missingFields.length === 0 &&
    invalidStatusFields.length === 0 &&
    invalidTypeFields.length === 0 &&
    emptyCompleteFields.length === 0 &&
    uniqueMissingStrategic.length === 0 &&
    metaInstructionFields.length === 0 &&
    shallowFields.length === 0;

  return {
    ok,
    expectedFields,
    presentFields,
    missingFields,
    invalidStatusFields,
    invalidTypeFields,
    emptyCompleteFields,
    missingStrategicFields: uniqueMissingStrategic,
    metaInstructionFields,
    shallowFields,
    explicitMissingInfo,
  };
}

/**
 * Requests completion of missing/invalid fields strictly from GEMINI (NEVER Ollama).
 */
export async function completeMissingFieldsWithGemini(params: {
  requestId: string;
  envelope: GeminiFieldEnvelope;
  check: CompletenessCheckResult;
  targetModules: WorkflowFormModuleId[];
  userInstruction: string;
  projectContext?: string;
  knowledgeBlock?: string;
  aiSettings: AiSettings;
  modelOverride?: string;
  lang: Lang;
  maxCompletionRounds?: number;
}): Promise<{
  envelope: GeminiFieldEnvelope;
  check: CompletenessCheckResult;
  roundsExecuted: number;
  errorCode?: AiErrorCode;
}> {
  const maxRounds = Math.max(1, Math.min(2, params.maxCompletionRounds ?? 1));
  const currentEnvelope: GeminiFieldEnvelope = {
    ...params.envelope,
    fields: { ...params.envelope.fields },
  };
  let currentCheck = params.check;
  let roundsExecuted = 0;

  while (!currentCheck.ok && roundsExecuted < maxRounds) {
    roundsExecuted++;
    const gapIds = Array.from(
      new Set([
        ...currentCheck.missingFields,
        ...currentCheck.emptyCompleteFields,
        ...currentCheck.missingStrategicFields,
        ...(currentCheck.metaInstructionFields || []),
        ...(currentCheck.shallowFields || []),
        ...currentCheck.invalidStatusFields.map((x) => x.fieldId),
        ...currentCheck.invalidTypeFields.map((x) => x.fieldId),
      ]),
    );
    const gapSchemas = gapIds
      .map((id) => getFieldSchemaById(id))
      .filter((s): s is FormFieldSchema => Boolean(s));

    if (!gapSchemas.length) break;

    const schemaListText = gapSchemas
      .map(
        (s) =>
          `- ${s.id} [${s.required ? 'REQUIRED' : 'OPTIONAL'} | ${s.dataType}] (${s.section} → ${s.labelEn}): ${s.description}${s.constraints ? ` | ${s.constraints}` : ''}`,
      )
      .join('\n');

    const langRule =
      params.lang === 'id'
        ? 'WAJIB Bahasa Indonesia bisnis yang profesional dan faktual.'
        : 'Write in clear, factual professional business English.';

    const res = await GeminiReasoningService.reason({
      requestId: `${params.requestId}-complete-${roundsExecuted}`,
      aiSettings: params.aiSettings,
      modelOverride: params.modelOverride,
      format: 'json',
      stream: false,
      numPredict: Math.min(4096, Math.max(1024, gapSchemas.length * 240)),
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content: `You are Gemini, Workflow's Primary Thinking Engine. ${langRule}
Your previous output omitted or left invalid the fields listed below.
Complete EVERY listed field now. Never fabricate unprovided company history, numbers, budgets, or PIC names — if information is unavailable, explicitly set status to "unknown" or "requires_user_input" (or "assumption" with assumptionNote).
Return ONLY valid JSON:
{ "fields": { "<fieldId>": { "fieldId": "<fieldId>", "value": <typed value>, "status": "complete"|"unknown"|"assumption"|"requires_user_input", "assumptionNote"?: string, "knowledgeRefs"?: string[] } } }`,
        },
        {
          role: 'user',
          content: `Original User Instruction:\n${params.userInstruction}\n${params.projectContext ? `\nProject Context:\n${params.projectContext}\n` : ''}${params.knowledgeBlock || ''}\n\nMISSING / INVALID FIELDS TO COMPLETE:\n${schemaListText}\n\nReturn JSON with ALL ${gapSchemas.length} fields accounted for.`,
        },
      ],
    });

    if (!res.ok) {
      return {
        envelope: currentEnvelope,
        check: currentCheck,
        roundsExecuted,
        errorCode: res.code,
      };
    }

    const parsed = safeParseJson<Record<string, unknown>>(res.text || '');
    if (!parsed) break;

    const normalized = normalizeGeminiRawToEnvelope(parsed, params.targetModules);
    for (const id of gapIds) {
      if (normalized.fields[id]) {
        currentEnvelope.fields[id] = normalized.fields[id];
      }
    }
    currentCheck = verifyGeminiCompleteness(currentEnvelope, params.targetModules);
  }

  return {
    envelope: currentEnvelope,
    check: currentCheck,
    roundsExecuted,
  };
}


/**
 * Gemini Direct extractor: maps a completeness-verified Gemini envelope directly into canonical
 * Workflow Core fields with ZERO Ollama calls.
 */
export function extractDirectGeminiFields(
  envelope: GeminiFieldEnvelope,
  targetModules: WorkflowFormModuleId[],
): {
  verifiedFields: Record<string, unknown>;
  narrativeFieldIds: string[];
  structuredFieldIds: string[];
} {
  const schemas = getFieldsForModules(targetModules);
  const verifiedFields: Record<string, unknown> = {};
  const narrativeFieldIds: string[] = [];
  const structuredFieldIds: string[] = [];

  for (const s of schemas) {
    const entry = envelope.fields[s.id];
    if (!entry) continue;
    verifiedFields[s.id] = entry.value;
    if (s.pipelineRole === 'narrative_ollama') {
      if (typeof entry.value === 'string' && entry.value.trim()) {
        narrativeFieldIds.push(s.id);
      }
    } else {
      structuredFieldIds.push(s.id);
    }
  }

  return { verifiedFields, narrativeFieldIds, structuredFieldIds };
}

/**
 * Converts verified canonical fields back to the structured `FullDraftOut` shape consumed by
 * `orchestrator.ts` Flow A (`create_project`), preserving 100% backward compatibility with
 * P0/P1.1 validation, scheduling, and canonical fact enforcement.
 */
export function verifiedFieldsToFullDraftOut(verifiedFields: Record<string, unknown>) {
  const str = (id: string) => (typeof verifiedFields[id] === 'string' ? (verifiedFields[id] as string) : undefined);
  return {
    projectName: str('core.name'),
    department: str('core.department'),
    owner: str('core.owner'),
    priority: str('core.priority'),
    origin: str('core.origin'),
    description: str('core.description'),
    opportunity: str('core.opportunity'),
    assignedBy: str('core.assignedBy'),
    referenceBrief: str('core.referenceBrief'),
    background: str('assessment.background'),
    problem: str('assessment.problem'),
    objective: str('assessment.objective'),
    audience: str('assessment.audience'),
    outcome: str('assessment.outcome'),
    includedScope: str('assessment.includedScope'),
    excludedScope: str('assessment.excludedScope'),
    swot: {
      strengths: str('assessment.swot.strengths') || '',
      weaknesses: str('assessment.swot.weaknesses') || '',
      opportunities: str('assessment.swot.opportunities') || '',
      threats: str('assessment.swot.threats') || '',
    },
    approach: str('proposal.approach'),
    rationale: str('proposal.rationale'),
    startDate: str('proposal.startDate'),
    endDate: str('proposal.endDate'),
    targetDeadline: str('proposal.targetDeadline'),
    activities: Array.isArray(verifiedFields['proposal.activities'])
      ? (verifiedFields['proposal.activities'] as Record<string, unknown>[])
      : undefined,
    milestones: Array.isArray(verifiedFields['proposal.milestones'])
      ? (verifiedFields['proposal.milestones'] as Record<string, unknown>[])
      : undefined,
    kpis: Array.isArray(verifiedFields['assessment.kpis'])
      ? (verifiedFields['assessment.kpis'] as Record<string, unknown>[])
      : undefined,
    budget: Array.isArray(verifiedFields['proposal.budget'])
      ? (verifiedFields['proposal.budget'] as Record<string, unknown>[])
      : undefined,
  };
}

/**
 * Applies verified Monitoring / Evaluation / Final Report fields directly onto a project object.
 * Structured fields (dates, rating) are applied directly; narrative fields carry Ollama-polished text.
 */
export function applyModuleFieldsToProject(
  project: Project,
  verifiedFields: Record<string, unknown>,
): string[] {
  const applied: string[] = [];
  const setStr = (id: string, apply: (v: string) => void) => {
    if (typeof verifiedFields[id] === 'string' && (verifiedFields[id] as string).trim()) {
      apply((verifiedFields[id] as string).trim());
      applied.push(id);
    }
  };

  setStr('monitoring.healthNote', (v) => {
    project.healthNote = v;
  });

  // BUG-SEP-05: Map all 5 monitoring.progressReport.* fields deterministically without inventing measured actuals
  const getStr = (id: string) =>
    typeof verifiedFields[id] === 'string' ? (verifiedFields[id] as string).trim() : '';
  const prStart = getStr('monitoring.progressReport.start');
  const prEnd = getStr('monitoring.progressReport.end');
  const prHighlights = getStr('monitoring.progressReport.highlights');
  const prChallenges = getStr('monitoring.progressReport.challenges');
  const prNextSteps = getStr('monitoring.progressReport.nextSteps');

  if (prHighlights || prChallenges || prNextSteps || (prStart && prEnd)) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const periodStart = prStart || project.startDate || project.proposal.startDate || todayIso;
    const periodEnd = prEnd || project.endDate || project.proposal.endDate || periodStart;
    const h = healthOf(project);
    const deterministicSnap: ProgressReport['snap'] = {
      overall: project.overallProgress,
      activityProgress: activityProgress(project),
      healthLevel: h.level,
      healthNote: project.healthNote,
      completed: project.activities
        .filter((a) => a.status === 'completed')
        .map((a) => ({ name: a.name, deliverable: a.deliverable })),
      totalActivities: project.activities.length,
      timeline: timelineStatus(project),
      budget: budgetOf(project),
      byCategory: categoryBreakdown(project),
    };
    const existingIdx = project.progressReports.findIndex(
      (r) => r.periodStart === periodStart && r.periodEnd === periodEnd,
    );
    if (existingIdx !== -1) {
      const existing = project.progressReports[existingIdx];
      project.progressReports[existingIdx] = {
        ...existing,
        highlights: prHighlights || existing.highlights,
        challenges: prChallenges || existing.challenges,
        nextSteps: prNextSteps || existing.nextSteps,
        snap: deterministicSnap,
      };
    } else {
      project.progressReports.unshift({
        id: `pr-${Date.now()}-${project.progressReports.length + 1}`,
        createdAt: new Date().toISOString(),
        periodStart,
        periodEnd,
        highlights: prHighlights,
        challenges: prChallenges,
        nextSteps: prNextSteps,
        snap: deterministicSnap,
      });
    }
    if (prStart) applied.push('monitoring.progressReport.start');
    if (prEnd) applied.push('monitoring.progressReport.end');
    if (prHighlights) applied.push('monitoring.progressReport.highlights');
    if (prChallenges) applied.push('monitoring.progressReport.challenges');
    if (prNextSteps) applied.push('monitoring.progressReport.nextSteps');
  }

  setStr('evaluation.finalBudgetNote', (v) => {
    project.finalBudgetNote = v;
  });
  setStr('evaluation.achievement', (v) => {
    project.evaluation.achievement = v;
  });
  setStr('evaluation.wentWell', (v) => {
    project.evaluation.wentWell = v;
  });
  setStr('evaluation.lessons', (v) => {
    project.evaluation.lessons = v;
  });
  setStr('evaluation.recommendations', (v) => {
    project.evaluation.recommendations = v;
  });
  if (typeof verifiedFields['evaluation.rating'] === 'number') {
    const r = Math.round(verifiedFields['evaluation.rating']);
    if (r >= 1 && r <= 5) {
      project.evaluation.rating = r;
      applied.push('evaluation.rating');
    }
  }
  if (Array.isArray(verifiedFields['evaluation.challenges'])) {
    project.evaluation.challenges = (verifiedFields['evaluation.challenges'] as Record<string, unknown>[]).map(
      (c, i) => ({
        id: String(c.id || `ch-${i + 1}`),
        issue: String(c.issue || ''),
        impact: String(c.impact || ''),
        resolution: String(c.resolution || ''),
        outcome: String(c.outcome || ''),
      }),
    );
    applied.push('evaluation.challenges');
  }
  setStr('finalReport.summary', (v) => {
    project.finalReport.summary = v;
  });
  setStr('finalReport.conclusion', (v) => {
    project.finalReport.conclusion = v;
  });
  setStr('finalReport.notes', (v) => {
    project.finalReport.notes = v;
  });
  // BUG-SEP-05: Map finalReport.closureNote safely without prematurely archiving an open project
  setStr('finalReport.closureNote', (v) => {
    if (project.closure) {
      project.closure = { ...project.closure, note: v };
    } else if (!project.finalReport.notes.includes(v)) {
      project.finalReport.notes = project.finalReport.notes.trim()
        ? `${project.finalReport.notes.trim()}\nClosure Note: ${v}`
        : `Closure Note: ${v}`;
    }
  });

  return applied;
}

/**
 * Formats a concise, transparent summary of the Gemini -> Ollama -> Workflow Core pipeline run.
 */
export function formatPipelineReportBlock(report: PipelineExecutionReport, lang: Lang): string {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const lines: string[] = [];

  if (report.ollamaStatus === 'bypassed_gemini_direct') {
    lines.push(
      tr(
        `🧠✍️ **AI Pipeline (Gemini Direct → Workflow Core)**: Gemini accounted for **${report.geminiCoveredFields}/${report.totalExpectedFields}** schema fields${report.geminiCompletionRetries ? ` (+${report.geminiCompletionRetries} Gemini completion pass)` : ''} and wrote narrative + structured content directly into Workflow Core (**0** Ollama calls).`,
        `🧠✍️ **Alur AI (Gemini Direct → Workflow Core)**: Gemini menyiapkan **${report.geminiCoveredFields}/${report.totalExpectedFields}** field skema${report.geminiCompletionRetries ? ` (+${report.geminiCompletionRetries} putaran pelengkapan Gemini)` : ''} serta menulis konten narasi & terstruktur langsung ke Workflow Core (**0** panggilan Ollama).`,
      ),
    );
    return lines.join('\n');
  }

  const writerStatus =
    report.ollamaStatus === 'completed'
      ? tr(
          `Ollama (${report.ollamaModel}) polished ${report.narrativeFieldsPolishedByOllama}/${report.narrativeFieldsSentToOllama} narrative fields`,
          `Ollama (${report.ollamaModel}) menyempurnakan ${report.narrativeFieldsPolishedByOllama}/${report.narrativeFieldsSentToOllama} field narasi`,
        )
      : report.ollamaStatus === 'partial'
        ? tr(
            `Ollama (${report.ollamaModel}) partially polished ${report.narrativeFieldsPolishedByOllama}/${report.narrativeFieldsSentToOllama} narrative fields (remaining fields kept Gemini's validated text)`,
            `Ollama (${report.ollamaModel}) menyempurnakan sebagian ${report.narrativeFieldsPolishedByOllama}/${report.narrativeFieldsSentToOllama} field narasi (sisanya mempertahankan teks tervalidasi Gemini)`,
          )
        : report.ollamaStatus === 'unavailable'
          ? tr(
              `Ollama local writer was unavailable — retained Gemini's validated narrative text across ${report.narrativeFieldsSentToOllama} fields`,
              `Ollama lokal tidak aktif — mempertahankan teks narasi tervalidasi Gemini pada ${report.narrativeFieldsSentToOllama} field`,
            )
          : tr('No narrative fields required Ollama writing pass', 'Tidak ada field narasi yang memerlukan penulisan Ollama');

  lines.push(
    tr(
      `🧠→✍️ **AI Pipeline (Gemini Brain → Ollama Writer → Workflow Core)**: Gemini accounted for **${report.geminiCoveredFields}/${report.totalExpectedFields}** schema fields${report.geminiCompletionRetries ? ` (+${report.geminiCompletionRetries} Gemini completion pass)` : ''}; ${writerStatus}; **${report.structuredFieldsBypassedOllama}** structured fields bypassed Ollama directly into Workflow Core.`,
      `🧠→✍️ **Alur AI (Gemini Brain → Ollama Writer → Workflow Core)**: Gemini menyiapkan **${report.geminiCoveredFields}/${report.totalExpectedFields}** field skema${report.geminiCompletionRetries ? ` (+${report.geminiCompletionRetries} putaran pelengkapan Gemini)` : ''}; ${writerStatus}; **${report.structuredFieldsBypassedOllama}** field terstruktur melewati Ollama langsung ke Workflow Core.`,
    ),
  );

  if (report.integrityViolations.length > 0) {
    lines.push(
      tr(
        `⚠️ **Workflow Core Integrity Guard**: Flagged ${report.integrityViolations.length} writing discrepancy(ies) (${report.fallbackToGeminiFields.join(', ')}) and preserved Gemini's original verified values.`,
        `⚠️ **Pengaman Integritas Workflow Core**: Menandai ${report.integrityViolations.length} ketidaksesuaian penulisan (${report.fallbackToGeminiFields.join(', ')}) dan mempertahankan nilai tervalidasi asli Gemini.`,
      ),
    );
  }

  return lines.join('\n');
}

export { formatSchemaForGemini };
