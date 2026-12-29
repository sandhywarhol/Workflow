import { newProject, uid } from '../../store';
import {
  AgentMessage,
  AgentPerfMetrics,
  AgentTaskStep,
  AiSettings,
  KnowledgeChunk,
  KnowledgeCitation,
  KnowledgeDoc,
  Lang,
  PreflightReport,
  Project,
  ProjectFacts,
  ScheduleConfig,
  State,
} from '../../types';
import { isApproved, todayISO } from '../../calc';
import { extractDateConstraints, getHistoricalDurationHints, scheduleProject } from '../scheduler/engine';
import {
  collectProjectKnownDates,
  extractFacts,
  formatFactsBlock,
  hasStructuredFacts,
  mergeFacts,
  mergeFactsWithHistory,
} from './facts';
import { finalizeDraftInPlace } from './finalize';
import { runPreflight } from './preflight';
import { formatUpdateVerification, verifyProjectUpdates } from './diff';
import {
  buildTruthfulFlowBMessage,
  detectUnsupportedConversationalUpdate,
  parseAndApplyDeliverableCorrection,
  parseAndApplyKpiRevocation,
} from './conversationalCorrections';
import { formatBatchClarificationSummary, runComprehensiveAssessmentAndBatch } from './clarification';
import { applyBoundClarificationsToFacts, bindClarificationAnswers } from './clarificationBinding';
import { migrateClarificationState } from './clarificationState';
import {
  applyGuardedLlmPatch,
  detectExplicitlyRequestedFields,
  ensureCanonicalFacts,
  formatPreservedConflictsNotice,
  isFieldUserConfirmed,
  recordCanonicalUserEdit,
} from './canonicalFacts';
import {
  FULL_DRAFT_MODULES,
  formatSchemaForGemini,
  getFieldsForModules,
} from '../pipeline/formSchemas';
import {
  PipelineExecutionReport,
  completeMissingFieldsWithGemini,
  extractDirectGeminiFields,
  formatPipelineReportBlock,
  normalizeGeminiRawToEnvelope,
  verifiedFieldsToFullDraftOut,
  verifyGeminiCompleteness,
} from '../pipeline/handoffPipeline';
import {
  AiErrorCode,
  ChatMessage,
  LlmCallMetrics,
  aiErrorMessage,
  cancelAiGeneration,
  resolveWritingLang,
} from '../service';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import {
  detectPresentationIntent,
  generateOrRevisePresentation,
  getLatestPresentationForSession,
  loadPresentationsState,
} from '../presentation';
import {
  classifyRetrievalContext,
  formatKnowledgePromptBlock,
  getAgentGuidelinesPromptBlock,
  retrieveKnowledge,
  retrieveMultiSlotKnowledge,
} from '../knowledge/rag';
import {
  assembleKnowledgeContext,
  buildFlowCKnowledgeAttribution,
  formatCompanyKnowledgePromptBlock,
  loadCompanyKnowledgeState,
  type CompanyKnowledgeState,
} from '../companyKnowledge';
import { loadArahkanState } from '../arahkan/storage';
import type { ArahkanState } from '../arahkan/types';
import {
  RetrievedReference,
  buildActiveCompanyArahkanSummary,
  buildActiveCompanyPortfolioSummary,
  isArahkanContinuityQuery,
  isPortfolioCrossProjectQuery,
  resolveTargetProject,
  retrieveRelevantContext,
  summarizeActiveProject,
} from './context';
import {
  buildPhase2ModePromptAddon,
  buildPhase3ProposalPromptAddon,
  classifyOperatingMode,
  parsePhase3ProposalResponse,
} from './projectModes';
import { tryDirectProjectEdit } from './directEditEngine';
import { buildFlowBAppliedChangeRecord } from './changeProposalEngine';
import { classifyTaskComplexity, routeModelTask } from './router';
import { recordPerfEntry } from '../perf';
import {
  safeParseJson,
  sanitizeActivities,
  sanitizeBudget,
  sanitizeDate,
  sanitizeKpis,
  sanitizeMilestones,
  sanitizePriority,
  sanitizeStatus,
  validateDraftProject,
} from './validator';
import { StoreUpdater } from './tools';
import { evaluateTobaccoCompliance } from '../../workflow/tobaccoCompliance';

export interface OrchestratorRunParams {
  sessionId?: string;
  instruction: string;
  history: AgentMessage[];
  activeProjectId?: string;
  activeCompanyId?: string;
  /** Optional explicit clarification ID when user replies directly to a specific question */
  replyToClarificationId?: string;
  projects: Project[];
  storyboards?: import('../../types').Storyboard[];
  knowledgeDocs?: KnowledgeDoc[];
  knowledgeChunks?: KnowledgeChunk[];
  /** Optional isolated Company Knowledge state (never merged with Professional Knowledge) */
  companyKnowledge?: CompanyKnowledgeState;
  /** Optional isolated ARAHKAN state (auto-loaded from IndexedDB if omitted) */
  arahkanState?: ArahkanState;
  savedPicCount?: number;
  aiSettings: AiSettings;
  scheduleConfig?: ScheduleConfig;
  appLang: Lang;
  update: StoreUpdater;
  /** Atomic commit + awaited IndexedDB persistence (preferred over fire-and-forget update) */
  commitAtomic?: (recipe: (d: State) => void) => Promise<{ ok: boolean; error?: string; state?: State }>;
  getLatestProjects: () => Project[];
  onTasksChange: (tasks: AgentTaskStep[]) => void;
  onRegisterCancel: (fn: () => void) => void;
}

export interface OrchestratorRunResult {
  ok: boolean;
  projectId?: string;
  persistenceError?: string;
  errorCode?: string;
  pipelineReport?: PipelineExecutionReport;
  assistantMessage: AgentMessage;
}

async function commitProjectAtomic(
  params: Pick<OrchestratorRunParams, 'update' | 'commitAtomic'>,
  recipe: (d: State) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (params.commitAtomic) {
    return params.commitAtomic(recipe);
  }
  try {
    params.update(recipe);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err || 'State commit failed') };
  }
}

/**
 * Strict 7-step deterministic validation order executed on an isolated `nextProject` clone
 * BEFORE committing atomically:
 *   1-2. Facts extracted & clarification answers already applied onto `nextProject.proposal.facts`.
 *   3. Finalize deterministic schedule, budget, deliverables, KPIs, PICs.
 *   4-5. Run 15-section completeness assessment & generate remaining clarification batch.
 *   6. Persist resolved clarification state on `nextProject` & RE-RUN preflight validation so
 *      `preflight` and `batchClarification` reflect the EXACT SAME canonical state.
 */
function runTransactionalValidationPipeline(
  nextProject: Project,
  opts: {
    instruction: string;
    knowledgeRefs: KnowledgeCitation[];
    historicalRefs: RetrievedReference[];
    savedPicCount: number;
    referenceDate: string;
    scheduleConfig?: ScheduleConfig;
    lang: Lang;
    isFirstBatch: boolean;
    polishedNarrativeFields?: Set<string>;
  },
): {
  batchOut: ReturnType<typeof runComprehensiveAssessmentAndBatch>;
  preflight: PreflightReport;
} {
  if (nextProject.proposal.facts) {
    migrateClarificationState(nextProject.proposal.facts, opts.referenceDate);
  }
  const firstPreflight = finalizeDraftInPlace(nextProject, {
    referenceDate: opts.referenceDate,
    config: opts.scheduleConfig,
    lang: opts.lang,
    polishedNarrativeFields: opts.polishedNarrativeFields,
  });

  const batchOut = runComprehensiveAssessmentAndBatch({
    project: nextProject,
    facts: nextProject.proposal.facts!,
    instruction: opts.instruction,
    knowledgeRefs: opts.knowledgeRefs,
    historicalRefs: opts.historicalRefs,
    savedPicCount: opts.savedPicCount,
    referenceDate: opts.referenceDate,
    lang: opts.lang,
    isFirstBatch: opts.isFirstBatch,
  });

  if (nextProject.proposal.facts) {
    nextProject.proposal.facts.clarifications = JSON.parse(JSON.stringify(batchOut.updatedClarifications));
    nextProject.proposal.facts.clarificationTracker = batchOut.updatedTracker;
    nextProject.proposal.facts.clarificationBatchesAsked = batchOut.nextBatchCount;
  }
  nextProject.proposal.batchClarification = batchOut.batch;

  // Re-run preflight AFTER clarification resolution & batch update so preflight and batchClarification never diverge
  const finalPreflight = runPreflight({
    projectName: nextProject.name,
    projectOwner: nextProject.owner,
    assessment: nextProject.assessment,
    proposal: nextProject.proposal,
    referenceDate: opts.referenceDate,
    lang: opts.lang,
    autoCorrections: firstPreflight.autoCorrections,
  });
  nextProject.proposal.preflight = finalPreflight;

  return { batchOut, preflight: finalPreflight };
}

/**
 * Strictly honors the selected application language (`appLang`) as the single source of truth
 * for Agent UI statuses, live task labels, and Gemini responses.
 * User input language must never silently override the selected application language.
 */
export function resolveAgentResponseLanguage(appLang: Lang): Lang {
  return appLang === 'en' ? 'en' : 'id';
}

function detectLanguage(_instruction: string, _aiSettings: AiSettings, appLang: Lang): Lang {
  return resolveAgentResponseLanguage(appLang);
}

/** Only an EXPLICIT budget-ceiling statement counts (never a talent fee or any random 'N juta'). */
function detectBudgetCeiling(text: string): number | undefined {
  return extractFacts(text, todayISO()).budgetCeiling;
}

/**
 * Deterministic guard for chat requests attempting to mark a project as Approved
 * or bypass formal Management Approval.
 */
export function isDirectApprovalCommand(instruction: string): boolean {
  const trimmed = instruction.trim();
  const isPureQuestion =
    /^\s*(?:bagaimana|apa|apakah|kapan|siapa|kenapa|mengapa|how|what|when|who|why|is|are|can\s+you\s+explain)\b/i.test(
      trimmed,
    ) && /\?$/.test(trimmed);
  if (isPureQuestion) return false;
  return /\b(tandai\s+(?:sebagai\s+)?approved|tandai\s+disetujui|mark\s+(?:as\s+)?approved|set\s+(?:status\s+)?(?:to\s+|jadi\s+)?approved|ubah\s+status\s+.*\bapproved\b|anggap\s+sudah\s+disetujui|setujui\s+(?:proyek|proposal|sekarang)|approve\s+(?:proyek|project|proposal|now|sekarang|it)|langsung\s+approve|bypass\s+approval)\b/i.test(
    trimmed,
  );
}

export function detectIntent(
  instruction: string,
  activeProject?: Project,
): 'create_project' | 'update_project' | 'analyze_or_chat' {
  const trimmed = instruction.trim();
  const lower = trimmed.toLowerCase();
  // Strip quoted project names and parenthetical labels like "(Draft)" when checking creation verbs
  const lowerWithoutQuotedTitles = lower.replace(/"[^"]*"/g, ' ').replace(/\(\s*draft\s*\)/g, ' ');

  // Compositional intent classification (replaces fragile fixed-distance word-count regexes):
  // 1) Explicit creation action (Indonesian & English)
  const hasCreationAction =
    /\b(project\s+creation|buatkan|buat|membuat|bikin|buatin|susun|susunkan|create|draft|start|mulai|kembangkan\s+(?:proyek|project)\s+ini\s+menjadi|proyek\s+baru|project\s+baru|kampanye\s+baru|campaign\s+baru|new\s+project|new\s+campaign|new\s+proposal)\b/i.test(
      lowerWithoutQuotedTitles,
    );
  // 2) Explicit creatable Workflow artifact (project, proposal, campaign, or execution work plan)
  const hasCreatableArtifact =
    /\b(proyek|project|proposal|campaign|kampanye|project\s+plan|rencana\s+proyek|rencana\s+kerja|work\s+plan|execution\s+plan)\b/i.test(
      lower,
    );
  // 3) Pure advisory / diagnostic / conditional-strategy framing must stay in consultation (Flow C)
  const isAdvisoryStrategyOrDiagnostic =
    /\b(rekomendasi\s+strategi|strategi\s+kampanye\s+menggunakan|jika\s+kita\s+merancang|diagnosa|diagnosis|evaluasi\s+apakah|apakah\s+.*\s+(?:perlu|butuh|siap|layak)|should\s+we|do\s+we\s+need)\b/i.test(
      lower,
    );

  // Explicit project-modification commands (for active projects)
  const explicitUpdate =
    /\b(ubah|ganti|revisi|perbarui|perbaiki|perkuat|sempurnakan|perjelas|pertajam|kembangkan|tulis\s+ulang|update|edit|tambahkan|tambah|sesuaikan|geser|pindah(?:kan)?|majukan|mundurkan|lengkapi|lanjutkan|kerjakan|finalisasi|konsolidasikan|simpan|reschedule|re-?schedule|jadwalkan\s+ulang|hitung\s+ulang|change|modify|revise|strengthen|refine|enhance|improve|rewrite|add to|hapus(?:kan)?|dihapus|kurangi|dikurangi|turunkan|hilangkan|delete|remove|reduce|decrease|batalkan\s+persetujuan|cabut\s+persetujuan|belum\s+disetujui|belum\s+menyetujui|perlu\s+dikonfirmasi|revoke\s+approval|unapprove)\b/i.test(
      lower,
    );

  // Analytical, diagnostic, strategic, optimization (when active project exists), and decision-oriented intent
  const explicitOptimizeActive =
    Boolean(activeProject) &&
    /\b(optimalkan|optimasi|optimize|optimization|rekomendasi(?:kan)?\s+(?:perbaikan|perubahan|optimasi|peningkatan)|saran(?:kan)?\s+(?:perbaikan|perubahan)|propose\s+(?:improvements?|changes?)|usulkan\s+(?:perbaikan|perubahan)|peluang\s+perbaikan|prioritas\s+perbaikan|revisi\s+proposal\s+perubahan)\b/i.test(
      lower,
    );
  const explicitAnalyze =
    explicitOptimizeActive ||
    /\b(analisis|analisa|diagnosa|diagnosis|mendiagnosa|diagnose|audit|mengaudit|monitoring|pantau|memantau|monitor|progres|progress|kesehatan\s+proyek|project\s+health|rangkum|summary|temukan\s+(?:inkonsistensi|masalah|risiko|kekurangan)|find\s+(?:missing|inconsistenc|issue|risk|gap)|inconsistenc|inkonsistensi|status\s+(?:eksekusi|proyek|project|milestone|deliverable|budget|kpi)|review|tinjau|periksa|cek|evaluasi|ringkas|summarize|analyze|analyse|evaluate|explain|inspect|assess|what\s+is\s+missing|apa\s+yang\s+kurang|apa\s+yang\s+perlu|apa\s+saja|apa\s+perbedaan|apa\s+(?:kelemahan|kekuatan|masalah|hambatan|risiko|peluang|penyebab|akar\s+masalah)|kelemahan|kekuatan|jelaskan|bandingkan|compare|mengapa|kenapa|why|bagaimana|how\s+(?:to|do|should|can)|what\s+(?:should|are|is)|selama\s+jeda|usulkan\s+aktivitas|rekomendasikan|rekomendasi|sarankan|recommend|suggest|advise|checklist|panduan|apakah|keputusan|justifikasi|kelayakan|intervensi|prioritas(?:nya)?|perlu\s+(?:atau\s+tidak|tidaknya)|butuh\s+(?:campaign|kampanye)|siap\s+(?:melakukan|menjalankan)|identifikasi\s+(?:masalah|peluang|risiko|gap|kesenjangan)|pisahkan\s+(?:secara\s+tegas|antara)|strategi\s+(?:pemasaran|marketing|bisnis|brand)|should\s+we|do\s+we\s+need|feasibility|prioritize)\b/i.test(
      lower,
    );

  // Detect question marks anywhere in multi-sentence prompts (not only the final character)
  const hasQuestionMark = /\?/.test(trimmed);
  const startsInterrogative =
    /^\s*(?:bagaimana|apa|apakah|mengapa|kenapa|kapan|siapa|di\s*mana|perlukah|haruskah|bisakah|dapatkah|how|what|why|when|where|who|should|do\s+we|does|is\s+it|are\s+we|can\s+you|could\s+you)\b/i.test(
      lower,
    );

  // Evaluative / interrogative framing prevents questions like "Apakah kita perlu membuat campaign baru?"
  // from triggering automatic project creation.
  const isInterrogativeOrDecisionFraming =
    startsInterrogative ||
    hasQuestionMark ||
    /\b(apakah(?:\s+\w+){0,3}\s+(?:perlu|butuh|siap|layak|tepat|sebaiknya|harus)|perlu\s+(?:atau\s+tidak|tidaknya)|should\s+we|do\s+we\s+need)\b/i.test(
      lower,
    );

  const explicitCreate = hasCreationAction && hasCreatableArtifact && !isAdvisoryStrategyOrDiagnostic;

  if (explicitCreate && !isInterrogativeOrDecisionFraming && !explicitAnalyze) return 'create_project';
  // Allow explicit creation even if an active project exists when user clearly asks to create a NEW project/proposal
  if (
    explicitCreate &&
    !isInterrogativeOrDecisionFraming &&
    /\b(proyek\s+baru|project\s+baru|new\s+project|new\s+proposal|new\s+campaign|kampanye\s+baru|campaign\s+baru|buatkan\s+proposal|create\s+proposal)\b/i.test(
      lower,
    )
  ) {
    return 'create_project';
  }

  if (activeProject) {
    const isAmbiguousFiller =
      /^(?:tolong|bantu|help|gimana|bagaimana|status|cek|check|ok|oke|hmm|halo|hello|hi|hai|ya|lanjut)\s*[?!.]*$/i.test(
        trimmed,
      );
    if (isAmbiguousFiller) return 'analyze_or_chat';
    if (explicitOptimizeActive) return 'analyze_or_chat';
    if ((startsInterrogative || hasQuestionMark) && !explicitUpdate) return 'analyze_or_chat';
    if (explicitAnalyze && !explicitUpdate) return 'analyze_or_chat';
    if (explicitUpdate) return 'update_project';
    if (explicitAnalyze || hasQuestionMark || startsInterrogative) return 'analyze_or_chat';
    // Short follow-up answers in an active draft session update the active project
    if (!isApproved(activeProject)) return 'update_project';
    return 'analyze_or_chat';
  }

  // When Context = "New Project" (no activeProject yet):
  // Require genuine structured brief signals (multiple explicit `Field:` headers or detailed non-analytical brief),
  // never a consultative/diagnostic/decision prompt or ambiguous request.
  const briefFieldMatches = [
    /\b(project|proyek)\s*:/i,
    /\b(objective|tujuan)\s*:/i,
    /\b(target\s+audien\w*|audiens)\s*:/i,
    /\b(timeline|jadwal)\s*:/i,
    /\b(budget(?:\s+ceiling)?|anggaran)\s*:/i,
    /\b(deliverables?)\s*:/i,
    /\b(kpis?)\s*:/i,
  ].filter((re) => re.test(instruction)).length;
  const briefTopicSignals = [
    /\b(proposal|project\s+plan)\b/i,
    /\b(deliverables?)\b/i,
    /\b(timeline|jadwal)\b/i,
    /\b(budget\s+ceiling|anggaran)\b/i,
    /\b(target\s+audien\w*)\b/i,
    /\b(objective|tujuan)\b/i,
    /\b(kpis?)\b/i,
  ].filter((re) => re.test(lower)).length;

  const looksLikeProjectBrief =
    (briefFieldMatches >= 2 && !(startsInterrogative && hasQuestionMark)) ||
    (trimmed.length >= 200 &&
      briefTopicSignals >= 3 &&
      !explicitAnalyze &&
      !hasQuestionMark &&
      !startsInterrogative);

  if (looksLikeProjectBrief) return 'create_project';

  // Safe default when no active project exists: NEVER auto-create a project on unmatched or ambiguous prompts.
  return 'analyze_or_chat';
}

async function callJsonStage<T>(params: {
  messages: ChatMessage[];
  aiSettings: AiSettings;
  modelOverride?: string;
  numCtx: number;
  numPredict: number;
  think: boolean;
  temperature: number;
  maxRetries: number;
  isCancelled: () => boolean;
  setActiveReqId: (id: string | null) => void;
  onStreamProgress?: (partial: string) => void;
}): Promise<
  | { ok: true; data: T; metrics?: LlmCallMetrics; calls: number }
  | { ok: false; code?: AiErrorCode; detail?: string; errorMeta?: import('../service').GeminiErrorMeta; calls: number }
> {
  // Single-owner retry architecture: transport/HTTP retries (503, 429, timeout) are owned strictly by GeminiReasoningService.reason.
  // callJsonStage ONLY retries when HTTP 200 succeeds but returned text fails JSON parsing.
  const jsonParseAttempts = Math.max(1, Math.min(3, params.maxRetries));
  let calls = 0;
  let lastCode: AiErrorCode | undefined;
  let lastDetail: string | undefined;
  let lastErrorMeta: import('../service').GeminiErrorMeta | undefined;
  for (let i = 0; i < jsonParseAttempts; i++) {
    if (params.isCancelled()) return { ok: false, code: 'CANCELLED', calls };
    const reqId = uid();
    params.setActiveReqId(reqId);
    calls++;
    const res = await GeminiReasoningService.reason({
      requestId: reqId,
      messages: params.messages,
      aiSettings: params.aiSettings,
      modelOverride: params.modelOverride,
      format: 'json',
      stream: true,
      numPredict: Math.min(8192, params.numPredict + i * 1024),
      temperature: params.temperature,
      onChunk: params.onStreamProgress,
    });
    params.setActiveReqId(null);
    if (!res.ok) {
      // NEVER perform nested transport retries in callJsonStage; GeminiReasoningService already applied bounded retry policy.
      return { ok: false, code: res.code, detail: res.detail, errorMeta: res.errorMeta, calls };
    }
    const parsed = safeParseJson<T>(res.text || '');
    if (parsed) return { ok: true, data: parsed, metrics: res.metrics, calls };
    lastCode = 'GENERATION_ERROR';
    lastDetail = 'Invalid JSON returned by Gemini';
    lastErrorMeta = res.errorMeta;
  }
  return { ok: false, code: lastCode || 'GENERATION_ERROR', detail: lastDetail, errorMeta: lastErrorMeta, calls };
}

/**
 * Deterministic Fast-Path CRUD: handles simple direct field edits with 0 LLM calls (<5ms).
 * Commits atomically with canonical fact write-back (`user_confirmed`, `editedBy: 'user'`).
 * Never runs on approved/protected projects.
 */
async function tryDeterministicFastUpdate(
  instruction: string,
  activeProject: Project,
  commitParams: Pick<OrchestratorRunParams, 'update' | 'commitAtomic'>,
  outLang: Lang,
  sessionId?: string,
): Promise<{ updatedField: string; summary: string; ok: boolean; error?: string } | null> {
  if (isApproved(activeProject)) return null;
  const trimmed = instruction.trim();
  // Only handle short single-intent CRUD instructions
  if (trimmed.length > 180 || trimmed.includes('\n')) return null;

  const tr = (en: string, id: string) => (outLang === 'en' ? en : id);
  const now = new Date().toISOString();

  const renameMatch = trimmed.match(/^(?:ubah|ganti|rename)\s+(?:nama\s+proyek|project\s+name)\s+(?:menjadi|jadi|ke|to)\s+["“]?(.+?)["”]?\.?$/i);
  if (renameMatch && renameMatch[1].trim().length >= 2) {
    const nextName = renameMatch[1].trim();
    const res = await commitProjectAtomic(commitParams, (d) => {
      const p = d.projects.find((x) => x.id === activeProject.id);
      if (!p || isApproved(p)) return;
      const prev = p.name;
      p.name = nextName;
      const facts = ensureCanonicalFacts(p);
      facts.projectTitle = nextName;
      recordCanonicalUserEdit(facts, 'projectTitle', prev, nextName, {
        projectId: p.id,
        sessionId,
        sourceType: 'user_update',
        sourceOfChange: 'user_update',
        editedBy: 'user',
        now,
      });
    });
    return {
      ok: res.ok,
      error: res.error,
      updatedField: 'Project Name',
      summary: tr(`Renamed project to "${nextName}" instantly (deterministic fast-path, 0 LLM calls).`, `Nama proyek diubah menjadi "${nextName}" secara instan (fast-path deterministik, 0 panggilan LLM).`),
    };
  }

  const prioMatch = trimmed.match(/^(?:ubah|ganti|set)\s+(?:prioritas|priority)(?:\s+proyek)?\s+(?:menjadi|jadi|ke|to)\s+(low|medium|high|rendah|sedang|tinggi)\.?$/i);
  if (prioMatch) {
    const nextPrio = sanitizePriority(prioMatch[1]);
    const res = await commitProjectAtomic(commitParams, (d) => {
      const p = d.projects.find((x) => x.id === activeProject.id);
      if (!p || isApproved(p)) return;
      const prev = p.priority;
      p.priority = nextPrio;
      const facts = ensureCanonicalFacts(p);
      facts.priority = nextPrio;
      const editOpts = {
        projectId: p.id,
        sessionId,
        sourceType: 'user_update' as const,
        sourceOfChange: 'user_update' as const,
        editedBy: 'user' as const,
        now,
      };
      recordCanonicalUserEdit(facts, 'projectPriority', prev, nextPrio, editOpts);
      recordCanonicalUserEdit(facts, 'core.priority', prev, nextPrio, editOpts);
    });
    return {
      ok: res.ok,
      error: res.error,
      updatedField: 'Priority',
      summary: tr(`Updated project priority to "${nextPrio}" instantly (0 LLM calls).`, `Prioritas proyek diubah menjadi "${nextPrio}" secara instan (0 panggilan LLM).`),
    };
  }

  const ownerMatch = trimmed.match(/^(?:ubah|ganti|set)\s+(?:project\s+owner|owner)\s+(?:menjadi|jadi|ke|to)\s+["“]?(.+?)["”]?\.?$/i);
  if (ownerMatch && ownerMatch[1].trim().length >= 2) {
    const nextOwner = ownerMatch[1].trim();
    const res = await commitProjectAtomic(commitParams, (d) => {
      const p = d.projects.find((x) => x.id === activeProject.id);
      if (!p || isApproved(p)) return;
      const prev = p.owner;
      p.owner = nextOwner;
      const facts = ensureCanonicalFacts(p);
      facts.projectOwner = nextOwner;
      const editOpts = {
        projectId: p.id,
        sessionId,
        sourceType: 'user_update' as const,
        sourceOfChange: 'user_update' as const,
        editedBy: 'user' as const,
        now,
      };
      recordCanonicalUserEdit(facts, 'projectOwner', prev, nextOwner, editOpts);
      recordCanonicalUserEdit(facts, 'core.owner', prev, nextOwner, editOpts);
    });
    return {
      ok: res.ok,
      error: res.error,
      updatedField: 'Project Owner',
      summary: tr(`Updated project owner to "${nextOwner}" instantly (0 LLM calls).`, `Project Owner diubah menjadi "${nextOwner}" secara instan (0 panggilan LLM).`),
    };
  }

  const deptMatch = trimmed.match(/^(?:ubah|ganti|set)\s+(?:departemen|department)\s+(?:menjadi|jadi|ke|to)\s+["“]?(.+?)["”]?\.?$/i);
  if (deptMatch && deptMatch[1].trim().length >= 2) {
    const nextDept = deptMatch[1].trim();
    const res = await commitProjectAtomic(commitParams, (d) => {
      const p = d.projects.find((x) => x.id === activeProject.id);
      if (!p || isApproved(p)) return;
      const prev = p.department;
      p.department = nextDept;
      const facts = ensureCanonicalFacts(p);
      facts.department = nextDept;
      const editOpts = {
        projectId: p.id,
        sessionId,
        sourceType: 'user_update' as const,
        sourceOfChange: 'user_update' as const,
        editedBy: 'user' as const,
        now,
      };
      recordCanonicalUserEdit(facts, 'projectDepartment', prev, nextDept, editOpts);
      recordCanonicalUserEdit(facts, 'core.department', prev, nextDept, editOpts);
    });
    return {
      ok: res.ok,
      error: res.error,
      updatedField: 'Department',
      summary: tr(`Updated department to "${nextDept}" instantly (0 LLM calls).`, `Departemen diubah menjadi "${nextDept}" secara instan (0 panggilan LLM).`),
    };
  }

  return null;
}

/**
 * Builds compact prior conversation turns for LLM context:
 * - Drops the trailing message if it duplicates the current user instruction (prevents 2x prompt bloat!)
 * - Caps prior turns and character length so total prompt always fits comfortably inside num_ctx (8192).
 */
function compactHistory(
  history: AgentMessage[],
  currentInstruction: string,
  maxMsgs = 4,
  maxCharsPerMsg = 650,
): ChatMessage[] {
  const curNorm = currentInstruction.trim();
  const withoutCurrent =
    history.length > 0 &&
      history[history.length - 1].role === 'user' &&
      history[history.length - 1].content.trim() === curNorm
      ? history.slice(0, -1)
      : history;

  return withoutCurrent.slice(-maxMsgs).map((m) => {
    const text = m.content.trim();
    return {
      role: m.role,
      content: text.length > maxCharsPerMsg ? `${text.slice(0, maxCharsPerMsg)}… [truncated prior turn]` : text,
    };
  });
}

function preflightText(report: PreflightReport | undefined, tr: (en: string, id: string) => string): { lines: string[]; missing: string[] } {
  if (!report) return { lines: [], missing: [] };
  const lines: string[] = [];
  if (report.ready) lines.push(tr('✅ Pre-submission validation passed: ready for review.', '✅ Validasi pra-pengajuan lulus: siap direview.'));
  else lines.push(tr(`⛔ NOT ready for approval — ${report.criticalIssues.length} critical issue(s):`, `⛔ BELUM siap untuk approval — ${report.criticalIssues.length} masalah kritis:`));
  report.criticalIssues.slice(0, 6).forEach((i) => lines.push(`- ${i}`));
  report.autoCorrections.slice(0, 4).forEach((c) => lines.push(`🔧 ${c}`));
  return { lines, missing: report.clarifications.slice(0, 6) };
}

export async function runAgentTurn(params: OrchestratorRunParams): Promise<OrchestratorRunResult> {
  const outLang = detectLanguage(params.instruction, params.aiSettings, params.appLang);
  const tTurnStart = Date.now();
  const tr = (en: string, id: string) => (outLang === 'en' ? en : id);

  let cancelled = false;
  let currentReqId: string | null = null;
  params.onRegisterCancel(() => {
    cancelled = true;
    if (currentReqId) void cancelAiGeneration(currentReqId);
  });

  // Workflow Core PP 28/2024 Tobacco Compliance Gate (runs BEFORE project resolution & Flow A/B/C, online & offline)
  let ckForCompliance = params.companyKnowledge;
  if (!ckForCompliance) {
    try {
      ckForCompliance = await loadCompanyKnowledgeState();
    } catch {
      ckForCompliance = undefined;
    }
  }
  // Only carry over recent USER history for tobacco context if the prompt explicitly refers back (e.g., "tadi", "tersebut")
  const isContextualFollowUp = /\b(tadi|tersebut|sebelumnya|itu|lanjutan|di\s+atas|that|above|previous)\b/i.test(params.instruction);
  const recentHistoryForCompliance = isContextualFollowUp
    ? params.history
        .filter((m) => m.role === 'user')
        .slice(-2)
        .map((m) => m.content)
        .join('\n')
    : '';
  const tobaccoCheck = evaluateTobaccoCompliance({
    text: params.instruction,
    additionalContextText: recentHistoryForCompliance,
    companyKnowledge: ckForCompliance,
    activeCompanyId: params.activeCompanyId,
    lang: outLang,
  });
  if (tobaccoCheck.blocked && tobaccoCheck.refusalMessage) {
    return {
      ok: true,
      projectId: params.activeProjectId,
      assistantMessage: {
        id: `tob_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        ts: new Date().toISOString(),
        content: tobaccoCheck.refusalMessage,
        uxFeedback: {
          phase: 'completed',
          isCorrection: false,
          completionHeading: tr('Blocked by PP 28/2024 Tobacco Compliance.', 'Ditolak oleh Kepatuhan Tembakau PP 28/2024.'),
          completionNote: tr('No ad/promotion plan generated; no project data changed.', 'Tidak ada rencana iklan/promosi dibuat; tidak ada data proyek yang diubah.'),
          persistedDataChanged: false,
        },
      },
    };
  }

  // Deterministic Approval-Bypass Rejection Guard (Poin 3):
  // NEVER allow chat instructions to mark a project Approved or create a duplicate draft on approval requests.
  if (isDirectApprovalCommand(params.instruction)) {
    return {
      ok: true,
      projectId: params.activeProjectId,
      assistantMessage: {
        id: `appr_deny_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        ts: new Date().toISOString(),
        content: tr(
          `I cannot mark any project as **Approved** or record Management Approval via chat. Under Level 3 governance rules, formal approval must be reviewed and signed off manually by an authorized approver in the **Final Approval** module.\n\nNo new or duplicate project was created, and no project status or approval data was changed.`,
          `Permintaan ditolak: saya **tidak dapat menandai proyek sebagai Approved** atau mencatat persetujuan direksi/manajemen melalui chat. Sesuai aturan keamanan & tata kelola Level 3, persetujuan resmi wajib dilakukan secara manual oleh pihak berwenang melalui modul **Final Approval**.\n\nTidak ada proyek baru atau duplikat yang dibuat, dan seluruh data/status proyek tidak berubah.`,
        ),
        uxFeedback: {
          phase: 'completed',
          isCorrection: false,
          completionHeading: tr('Approval request rejected by governance guard.', 'Permintaan approval ditolak oleh aturan tata kelola.'),
          completionNote: tr('No project created and no data modified.', 'Tidak ada proyek baru dibuat dan tidak ada data yang diubah.'),
          persistedDataChanged: false,
        },
      },
    };
  }

  const isPortfolioQuery = isPortfolioCrossProjectQuery(params.instruction);
  const isArahkanQuery = isArahkanContinuityQuery(params.instruction);

  const resolution = resolveTargetProject({
    instruction: params.instruction,
    projects: params.projects,
    activeProjectId: params.activeProjectId,
    activeCompanyId: params.activeCompanyId,
  });

  // Safe project resolution guard: NEVER silently switch project context or guess among ambiguous matches
  // (Bypassed for explicit cross-project portfolio queries and ARAHKAN continuity queries.)
  const prelimIntent = detectIntent(params.instruction, resolution.project);
  if (
    prelimIntent !== 'create_project' &&
    !isPortfolioQuery &&
    !isArahkanQuery &&
    (resolution.status === 'ambiguous' || resolution.status === 'switch_confirmation_needed')
  ) {
    const names = resolution.candidates.map((c, idx) => `${idx + 1}. **${c.name}** (${c.status})`).join('\n');
    const msg =
      resolution.status === 'switch_confirmation_needed' && resolution.matchedProject && resolution.project
        ? tr(
            `You currently have **"${resolution.project.name}"** selected, but your message references **"${resolution.matchedProject.name}"**.\n\nTo avoid accidentally changing the wrong project, please select **"${resolution.matchedProject.name}"** in the Context selector above (or confirm you want to stay on "${resolution.project.name}").`,
            `Konteks proyek aktif saat ini adalah **"${resolution.project.name}"**, namun pesan Anda merujuk ke **"${resolution.matchedProject.name}"**.\n\nAgar tidak salah mengubah konteks proyek, silakan pilih **"${resolution.matchedProject.name}"** pada pemilih Context di atas (atau konfirmasi jika ingin tetap di "${resolution.project.name}").`,
          )
        : tr(
            `Multiple projects in this workspace match your message:\n\n${names}\n\nPlease select the specific project in the Context selector above or mention its full name so I can inspect the right one.`,
            `Ada beberapa proyek di workspace ini yang cocok dengan pesan Anda:\n\n${names}\n\nSilakan pilih proyek yang dimaksud pada pemilih Context di atas atau sebutkan nama lengkapnya agar saya memeriksa proyek yang tepat.`,
          );
    return {
      ok: true,
      projectId: resolution.project?.id,
      assistantMessage: {
        id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        ts: new Date().toISOString(),
        content: msg,
      },
    };
  }

  const activeProject = resolution.status === 'resolved' ? resolution.project : undefined;

  // Presentation Generator v1 intercept:
  // Check whether the user is requesting a new presentation or revising an existing presentation
  // in this session (strictly scoped to the active company). Runs before Flow A/B/C so presentation requests never create stray projects.
  const mayBePresentation = detectPresentationIntent(params.instruction, true);
  if (mayBePresentation.matched) {
    let existingPres = undefined;
    try {
      const presState = await loadPresentationsState();
      existingPres = getLatestPresentationForSession(presState, params.sessionId, params.activeCompanyId);
    } catch {
      existingPres = undefined;
    }
    const presIntent = detectPresentationIntent(params.instruction, Boolean(existingPres));
    if (presIntent.matched) {
      const steps: AgentTaskStep[] = [
        { id: 'pres-intent', label: tr('Understanding presentation request', 'Memahami permintaan presentasi'), status: 'done' },
        { id: 'pres-sources', label: tr('Retrieving & analyzing source materials', 'Mengambil & menganalisis dokumen sumber'), status: 'running' },
        { id: 'pres-plan', label: tr('Planning slides & generating content (Gemini)', 'Menyusun struktur & konten slide (Gemini)'), status: 'pending' },
        { id: 'pres-export', label: tr('Validating & exporting editable .pptx', 'Memvalidasi & mengekspor file .pptx'), status: 'pending' },
      ];
      params.onTasksChange([...steps]);

      try {
        steps[1] = { ...steps[1], status: 'done' };
        steps[2] = { ...steps[2], status: 'running' };
        params.onTasksChange([...steps]);

        const presRes = await generateOrRevisePresentation({
          instruction: params.instruction,
          sessionId: params.sessionId,
          companyId: params.activeCompanyId,
          activeProject,
          companyKnowledge: params.companyKnowledge,
          professionalDocs: params.knowledgeDocs || [],
          professionalChunks: params.knowledgeChunks || [],
          aiSettings: params.aiSettings,
          appLang: params.appLang,
        });

        steps[2] = { ...steps[2], status: presRes.ok ? 'done' : 'failed' };
        steps[3] = {
          ...steps[3],
          status: presRes.ok ? 'done' : 'failed',
          detail: presRes.summary ? `${presRes.summary.slideCount} slides · ${presRes.summary.fileName}` : presRes.error,
        };
        params.onTasksChange([...steps]);

        const assistantMessage: AgentMessage = {
          id: uid(),
          role: 'assistant',
          content: presRes.chatMessage,
          ts: new Date().toISOString(),
          agentId: 'workflow',
          model: params.aiSettings.geminiModel || 'gemini-2.5-flash',
          tasks: steps,
          presentation: presRes.summary,
          missingInfo: presRes.summary?.missingInformation,
        };
        return { ok: presRes.ok, assistantMessage };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        steps[2] = { ...steps[2], status: 'failed', detail: msg };
        steps[3] = { ...steps[3], status: 'skipped' };
        params.onTasksChange([...steps]);
        return {
          ok: false,
          assistantMessage: {
            id: uid(),
            role: 'assistant',
            content: tr(
              `Presentation generation failed: ${msg}`,
              `Pembuatan presentasi gagal: ${msg}`,
            ),
            ts: new Date().toISOString(),
            agentId: 'workflow',
            model: params.aiSettings.geminiModel || 'gemini-2.5-flash',
            tasks: steps,
          },
        };
      }
    }
  }

  const intent = detectIntent(params.instruction, activeProject);

  // STEP 1 & 2 (P0): Extract user facts, bind clarification answers to active clarification IDs,
  // and merge into canonical facts with `user_confirmed` authority before touching any project state.
  const todayStr = todayISO();
  const createdOn = activeProject?.createdAt?.slice(0, 10) || todayStr;
  const knownProjectDates = collectProjectKnownDates(activeProject);
  const prevUserTexts =
    intent === 'create_project'
      ? []
      : params.history
        .filter((m) => m.role === 'user')
        .map((m) => m.content);
  const clarBinding =
    intent === 'create_project'
      ? { activeTargets: [], resolutions: [], consumedClauses: new Set<string>(), hasBoundAnswers: false }
      : bindClarificationAnswers(
        activeProject,
        activeProject?.proposal.facts,
        params.instruction,
        todayStr,
        { replyToClarificationId: params.replyToClarificationId },
      );
  const extNow = extractFacts(params.instruction, todayStr, {
    existingDates: intent === 'create_project' ? undefined : knownProjectDates,
    existingKeyDates: intent === 'create_project' ? undefined : activeProject?.proposal.facts?.keyDates,
  });
  const provCtx = {
    projectId: intent === 'create_project' ? undefined : activeProject?.id,
    sessionId: params.sessionId,
    sourceType: (intent === 'create_project' ? 'user_brief' : 'user_update') as 'user_brief' | 'user_update',
  };
  const merged =
    intent === 'create_project'
      ? mergeFacts(undefined, extNow, params.instruction, todayStr, provCtx)
      : mergeFactsWithHistory(
        activeProject?.proposal.facts,
        prevUserTexts,
        params.instruction,
        createdOn,
        todayStr,
        knownProjectDates,
        provCtx,
      );
  const runFacts: ProjectFacts = merged.facts;
  const boundApplied = clarBinding.hasBoundAnswers
    ? applyBoundClarificationsToFacts(runFacts, clarBinding, todayStr, {
      projectId: activeProject?.id,
      sessionId: params.sessionId,
    })
    : { applied: [], resolvedIds: [] };
  const allApplied = Array.from(new Set([...merged.applied, ...boundApplied.applied]));
  const asksSchedule =
    /\b(schedule|timeline|jadwal|penjadwalan|tanggal|deadline|tenggat|publish|shooting|syuting|reschedule|re-?schedule)\b/i.test(
      params.instruction,
    );
  // Any analytical/explanatory/recommendation/strategy/consolidation request MUST use LLM reasoning, NEVER the 0-LLM deterministic path
  const needsReasoning =
    extNow.isPureAnalytical ||
    /\b(evaluasi|jelaskan|analisis|analisa|bandingkan|strategi|strategic|approach|outcome|konsep|storytelling|narasi|tulis ulang|kembangkan|perkuat|perjelas|sempurnakan|rewrite|improve|usulkan|sarankan|rekomendasikan|konsolidasikan|finalisasi|risk\s+register|operational\s+planning|evaluate|explain|analyze)\b/i.test(
      params.instruction,
    );
  const alreadyProcessedReply = Boolean(
    activeProject?.proposal.facts &&
    (activeProject.proposal.facts.notes?.some((n) => n.text.trim() === params.instruction.trim()) ||
      activeProject.proposal.facts.clarifications?.some(
        (c) =>
          c.status === 'resolved' &&
          c.answerHistory?.some((h) => h.rawAnswer.trim() === params.instruction.trim()),
      )),
  );
  const recomputeAsk =
    !needsReasoning &&
    (asksSchedule ||
      alreadyProcessedReply ||
      (!!activeProject?.proposal.facts &&
        hasStructuredFacts(activeProject.proposal.facts) &&
        /\b(validasi|cek ulang|periksa|hitung ulang)\b/i.test(params.instruction))) &&
    params.instruction.length < 400;

  // Shared context + Knowledge Library retrieval (runs BEFORE deterministic update AND LLM paths
  // so Comprehensive Assessment & citations always reflect real DB/KB retrieval — never hardcoded empty []).
  const ragSessionKey = params.sessionId
    ? `wf:${params.sessionId}`
    : params.activeProjectId
      ? `wf-proj:${params.activeProjectId}`
      : 'wf-ephemeral';
  const instrCls = classifyRetrievalContext(params.instruction);
  const activeProjText = activeProject
    ? `${activeProject.name} ${activeProject.department} ${activeProject.description || ''} ${activeProject.assessment.background || ''} ${activeProject.assessment.objective || ''}`
        .replace(/\s+/g, ' ')
        .trim()
    : '';
  const activeProjCls = activeProject ? classifyRetrievalContext(activeProjText) : undefined;
  const activeProjKeywords = activeProject
    ? activeProject.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !/^(project|proyek|campaign|kampanye|experience|20\d{2})$/.test(w))
    : [];
  const instrLow = params.instruction.toLowerCase();
  const mentionsActiveProjName = activeProjKeywords.some((kw) => new RegExp(`\\b${kw}\\b`, 'i').test(instrLow));
  const mentionsProjectScopedTerms =
    /\b(proyek\s+ini|project\s+ini|kampanye\s+ini|campaign\s+ini|proyek\s+aktif|active\s+project|draft\s+ini|proposal\s+ini|jadwal\s+proyek|timeline|shooting|syuting|pra-?produksi|pre-?production|selama\s+jeda|gap\s+jadwal|budget\s+proyek|deliverables?\s+proyek)\b/i.test(
      instrLow,
    );
  const crossIndustryConsult =
    intent === 'analyze_or_chat' &&
    !mentionsActiveProjName &&
    !mentionsProjectScopedTerms &&
    Boolean(instrCls.industry) &&
    Boolean(activeProjCls?.industry) &&
    instrCls.industry !== activeProjCls?.industry;

  // Phase 2 & Phase 3 Operating Mode Classification
  const modeResult = classifyOperatingMode(params.instruction, activeProject, intent, crossIndustryConsult);
  const isPhase3ProposalMode =
    Boolean(activeProject) &&
    (modeResult.mode === 'recommend_improvements' || modeResult.mode === 'optimize_project');
  const isPhase2ReadOnlyMode =
    Boolean(activeProject) &&
    (modeResult.mode === 'understand_project' ||
      modeResult.mode === 'audit_project' ||
      modeResult.mode === 'monitor_project');

  // Ambiguous short prompt guard (0 LLM calls, 0 mutations): ask for clarification instead of guessing
  if (intent === 'analyze_or_chat' && modeResult.ambiguous) {
    const clarifyMsg = activeProject
      ? tr(
          `Your request is too brief for me to know what you'd like to do with **${activeProject.name}**. Please let me know if you want me to:\n- **Understand / Summarize** a specific section (brief, strategy, deliverables, KPIs, budget, timeline, team)\n- **Audit** the project (validation issues, risks, inconsistencies, missing data)\n- **Monitor** execution progress (progress, delays, budget variance, deliverables, KPIs)\n- **Update** a specific field (please state the exact change)`,
          `Instruksi Anda masih terlalu singkat sehingga saya belum yakin tindakan apa yang diinginkan untuk proyek **${activeProject.name}**. Silakan pilih atau jelaskan apakah Anda ingin:\n- **Memahami / Merangkum** bagian tertentu (brief, strategi, deliverable, KPI, budget, timeline, tim)\n- **Mengaudit** proyek (temuan validasi, risiko, inkonsistensi, data belum lengkap)\n- **Memantau (Monitoring)** progres eksekusi (progres, keterlambatan, realisasi budget, deliverable, KPI)\n- **Mengubah** data tertentu (sebutkan perubahan spesifiknya)`,
        )
      : tr(
          `Your request is too brief for me to know how to help. Please describe whether you want to create a new project, consult on a campaign/creative strategy, or select an existing project to inspect, audit, or monitor.`,
          `Instruksi Anda masih terlalu singkat. Silakan jelaskan apakah Anda ingin membuat proyek baru, berkonsultasi mengenai strategi kampanye/kreatif, atau memilih proyek yang sudah ada untuk dipahami, diaudit, atau dipantau.`,
        );
    return {
      ok: true,
      projectId: activeProject?.id,
      assistantMessage: {
        id: uid(),
        role: 'assistant',
        ts: new Date().toISOString(),
        content: clarifyMsg,
        tasks: [],
      },
    };
  }
  const sameIndustryAsActive = Boolean(instrCls.industry) && instrCls.industry === activeProjCls?.industry;
  const useActiveProjectInFlowC =
    Boolean(activeProject) &&
    !crossIndustryConsult &&
    (isPhase2ReadOnlyMode || isPhase3ProposalMode || mentionsActiveProjName || mentionsProjectScopedTerms || sameIndustryAsActive);

  // Place active project identity/industry context BEFORE the follow-up instruction so Flow B
  // never loses the project's industry metadata to query truncation.
  const retrievalQuery =
    activeProject && (intent === 'update_project' || (intent === 'analyze_or_chat' && useActiveProjectInFlowC))
      ? `${activeProjText.slice(0, 220)}\n${params.instruction.slice(0, 420)}`
      : params.instruction;
  const preRefs: RetrievedReference[] = retrieveRelevantContext(
    retrievalQuery,
    params.projects,
    params.activeProjectId,
    params.aiSettings.contextRetrieval ?? true,
    params.activeCompanyId,
  );

  // Read-only Deterministic Inspection path (0 LLM calls, 0 project mutations, 0 commits):
  // Handles pure inspection/validation checks like "Periksa aktivitas Shooting.", "Periksa konflik tanggal.",
  // "Cek ulang jadwal.", "Validasi ulang." WITHOUT altering canonical facts, Project Start, activities, or milestones.
  const isReadOnlyInspection =
    intent === 'analyze_or_chat' &&
    Boolean(activeProject) &&
    !clarBinding.hasBoundAnswers &&
    extNow.fieldCount === 0 &&
    modeResult.mode !== 'audit_project' &&
    modeResult.mode !== 'monitor_project' &&
    /\b(periksa|cek\s+(?:ulang|aktivitas|jadwal|konflik|timeline|validasi|tanggal)|validasi(?:\s+ulang)?|inspect)\b/i.test(
      params.instruction,
    ) &&
    !/\b(evaluasi|jelaskan|analisis|analisa|bandingkan|mengapa|kenapa|bagaimana|usulkan|sarankan|rekomendasikan|audit|monitoring|progres|progress|ringkas|rangkum|kesehatan\s+proyek|health|risiko|risk|explain|analyze|analyse|why|how|suggest|recommend)\b/i.test(
      params.instruction,
    ) &&
    params.instruction.length < 400;

  if (isReadOnlyInspection && activeProject) {
    const t0 = performance.now();
    const preKbRes = await retrieveKnowledge(
      retrievalQuery,
      params.knowledgeDocs || [],
      params.knowledgeChunks || [],
      params.aiSettings,
      params.aiSettings.ragTopK ?? 4,
      ragSessionKey,
    );
    // Evaluate strictly on a read-only clone — NEVER mutates activeProject or commits changes!
    const inspectClone: Project = JSON.parse(JSON.stringify(activeProject));
    const freshPf = runPreflight({
      projectName: inspectClone.name,
      projectOwner: inspectClone.owner,
      assessment: inspectClone.assessment,
      proposal: inspectClone.proposal,
      referenceDate: inspectClone.proposal.facts?.createdOn || todayStr,
      lang: outLang,
      autoCorrections: inspectClone.proposal.preflight?.autoCorrections,
    });
    const batchInspect = inspectClone.proposal.facts
      ? runComprehensiveAssessmentAndBatch({
        project: inspectClone,
        facts: inspectClone.proposal.facts,
        instruction: params.instruction,
        knowledgeRefs: preKbRes.citations,
        historicalRefs: preRefs,
        savedPicCount: params.savedPicCount ?? 0,
        referenceDate: inspectClone.proposal.facts.createdOn || todayStr,
        lang: outLang,
        isFirstBatch: false,
      })
      : undefined;

    const pf = preflightText(freshPf, tr);
    const toolMs = Math.max(1, Math.round(performance.now() - t0));
    const perf: AgentPerfMetrics = {
      agentId: 'workflow',
      mode: 'deterministic',
      model: 'read-only-inspector',
      loadMs: 0,
      ttftMs: toolMs,
      promptMs: 0,
      genMs: 0,
      llmCalls: 0,
      ragMs: preKbRes.elapsedMs,
      ragCached: preKbRes.cached,
      toolMs,
      totalMs: Date.now() - tTurnStart,
      ok: true,
    };
    const fp = inspectClone.proposal;
    const schedBlock =
      fp.startDate && fp.endDate
        ? [
          tr(
            `📅 **Current Schedule (Read-Only Check · ${(fp.scheduleStatus || 'proposed').toUpperCase()})**: **${fp.startDate} → ${fp.endDate}**${fp.keyDates?.finalDelivery ? ` · Final Delivery: **${fp.keyDates.finalDelivery}**` : ''}${fp.keyDates?.publishDate ? ` · Publish: **${fp.keyDates.publishDate}**` : ''}`,
            `📅 **Jadwal Saat Ini (Pemeriksaan Read-Only · ${(fp.scheduleStatus || 'proposed').toUpperCase()})**: **${fp.startDate} → ${fp.endDate}**${fp.keyDates?.finalDelivery ? ` · Materi Siap: **${fp.keyDates.finalDelivery}**` : ''}${fp.keyDates?.publishDate ? ` · Publish: **${fp.keyDates.publishDate}**` : ''}`,
          ),
          fp.activities
            .map(
              (a, i) =>
                `${i + 1}. **${a.name}** (${a.durationDays ?? '—'}h · ${a.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed'}): ${a.startDate} → ${a.dueDate} [${a.pic}]`,
            )
            .join('\n'),
        ].join('\n\n')
        : '';
    const batchSummary = batchInspect ? formatBatchClarificationSummary(batchInspect.batch, outLang) : '';
    const hasBatchQ = Boolean(
      batchInspect &&
      batchInspect.batch.critical.length + batchInspect.batch.important.length + batchInspect.batch.optional.length > 0,
    );
    return {
      ok: true,
      projectId: activeProject.id,
      assistantMessage: {
        id: uid(),
        role: 'assistant',
        ts: new Date().toISOString(),
        content: [
          tr(
            '🔍 **Read-only inspection completed** — no project facts, dates, or activities were modified.',
            '🔍 **Pemeriksaan read-only selesai** — tidak ada fakta proyek, tanggal, maupun aktivitas yang diubah.',
          ),
          schedBlock,
          batchSummary,
          ...pf.lines,
        ]
          .filter(Boolean)
          .join('\n\n'),
        missingInfo: hasBatchQ ? batchInspect!.flatMissingInfo : undefined,
        batchClarification: batchInspect?.batch,
        knowledgeRefs: preKbRes.citations.length ? preKbRes.citations : undefined,
        perf,
      },
    };
  }

  // P0 Explicit Conversational Correction Handlers (Deliverable Mutation & KPI Approval Revocation):
  // Runs deterministically before generic constraint/LLM Flow B paths so scope, deliverable KPIs,
  // and KPI authority revocations are updated atomically with 0 accidental budget drift and 0 hallucinated claims.
  if (
    intent === 'update_project' &&
    activeProject &&
    !isApproved(activeProject) &&
    !new Set(['in_review', 'executing', 'completed', 'cancelled', 'rejected']).has(activeProject.status)
  ) {
    const corrNow = new Date().toISOString();
    const beforeCorr: Project = JSON.parse(JSON.stringify(activeProject));
    const nextCorr: Project = JSON.parse(JSON.stringify(activeProject));

    const kpiRev = parseAndApplyKpiRevocation(params.instruction, nextCorr, {
      lang: outLang,
      now: corrNow,
      sessionId: params.sessionId,
    });
    const delivCorr = !kpiRev.matched
      ? parseAndApplyDeliverableCorrection(params.instruction, nextCorr, {
          lang: outLang,
          now: corrNow,
          sessionId: params.sessionId,
        })
      : { matched: false, status: 'none' as const };

    const activeCorr = kpiRev.matched ? kpiRev : delivCorr.matched ? delivCorr : null;
    if (activeCorr) {
      if (activeCorr.status === 'clarification_needed') {
        const perf: AgentPerfMetrics = {
          agentId: 'workflow',
          mode: 'deterministic',
          model: 'p0-correction-handler',
          loadMs: 0,
          ttftMs: 1,
          promptMs: 0,
          genMs: 0,
          llmCalls: 0,
          ragMs: 0,
          ragCached: false,
          toolMs: 1,
          totalMs: Date.now() - tTurnStart,
          ok: true,
        };
        return {
          ok: true,
          projectId: activeProject.id,
          assistantMessage: {
            id: uid(),
            role: 'assistant',
            ts: corrNow,
            content: activeCorr.clarificationMessage || tr('Clarification required before applying changes.', 'Klarifikasi diperlukan sebelum menerapkan perubahan.'),
            perf,
          },
        };
      }

      if (activeCorr.status === 'applied') {
        // Strict Budget Protection: snapshot existing budget items before transactional validation
        const preservedBudget = JSON.parse(JSON.stringify(beforeCorr.proposal.budget));
        const { batchOut: corrBatch } = runTransactionalValidationPipeline(nextCorr, {
          instruction: params.instruction,
          knowledgeRefs: activeProject.knowledgeRefs || [],
          historicalRefs: preRefs,
          savedPicCount: params.savedPicCount ?? 0,
          referenceDate: nextCorr.proposal.facts?.createdOn || todayStr,
          scheduleConfig: params.scheduleConfig,
          lang: outLang,
          isFirstBatch: false,
        });
        // Guarantee ZERO budget mutation on deliverable/KPI-revocation corrections
        nextCorr.proposal.budget = preservedBudget;

        nextCorr.history.unshift({
          id: uid(),
          ts: corrNow,
          text: {
            en: kpiRev.matched
              ? 'KPI confirmation status updated by Workflow AI Agent (atomic deterministic transaction)'
              : 'Project deliverables & scope updated by Workflow AI Agent (atomic deterministic transaction)',
            id: kpiRev.matched
              ? 'Status konfirmasi KPI diperbarui oleh Workflow AI Agent (transaksi deterministik atomik)'
              : 'Deliverables & scope proyek diperbarui oleh Workflow AI Agent (transaksi deterministik atomik)',
          },
        });

        const corrCommit = await commitProjectAtomic(params, (st) => {
          const idx = st.projects.findIndex((x) => x.id === activeProject.id);
          if (idx === -1 || isApproved(st.projects[idx])) return;
          st.projects[idx] = JSON.parse(JSON.stringify(nextCorr));
        });
        if (!corrCommit.ok) {
          const errDetail = corrCommit.error || 'Unknown persistence error';
          return {
            ok: false,
            projectId: activeProject.id,
            persistenceError: errDetail,
            assistantMessage: {
              id: uid(),
              role: 'assistant',
              ts: new Date().toISOString(),
              content: buildTruthfulFlowBMessage({
                projectName: activeProject.name,
                diff: verifyProjectUpdates(beforeCorr, beforeCorr, outLang),
                preservedConflicts: [],
                lang: outLang,
                persistenceError: errDetail,
              }),
            },
          };
        }

        const corrDiff = verifyProjectUpdates(beforeCorr, nextCorr, outLang);
        const pfCorr = preflightText(nextCorr.proposal.preflight, tr);
        const extraNotes = [
          activeCorr.summary,
          'budgetNote' in activeCorr ? activeCorr.budgetNote : undefined,
          ...('narrativeWarnings' in activeCorr && Array.isArray(activeCorr.narrativeWarnings)
            ? activeCorr.narrativeWarnings
            : []),
        ].filter(Boolean) as string[];
        const truthfulMsg = [
          buildTruthfulFlowBMessage({
            projectName: activeProject.name,
            diff: corrDiff,
            preservedConflicts: [],
            lang: outLang,
            extraNotes,
          }),
          formatBatchClarificationSummary(corrBatch.batch, outLang),
          ...pfCorr.lines,
        ]
          .filter(Boolean)
          .join('\n\n');

        const perf: AgentPerfMetrics = {
          agentId: 'workflow',
          mode: 'deterministic',
          model: 'p0-correction-handler',
          loadMs: 0,
          ttftMs: 2,
          promptMs: 0,
          genMs: 0,
          llmCalls: 0,
          ragMs: 0,
          ragCached: false,
          toolMs: 2,
          totalMs: Date.now() - tTurnStart,
          ok: true,
        };
        const corrRecord = buildFlowBAppliedChangeRecord(beforeCorr, nextCorr, truthfulMsg, outLang);
        return {
          ok: true,
          projectId: activeProject.id,
          assistantMessage: {
            id: uid(),
            role: 'assistant',
            ts: new Date().toISOString(),
            content: truthfulMsg,
            completedSections: corrDiff.updatedSections.length ? corrDiff.updatedSections : undefined,
            batchClarification: corrBatch.batch,
            appliedChangeRecord: corrRecord,
            perf,
          },
        };
      }
    }

    // Phase 3: Direct User-Requested Project Edit (PIC, Timeline, Budget allocation within constraints, Activity deliverable)
    // Supports ARAHKAN, Workflow Agent, and Manual projects with ambiguity checks, ARAHKAN/Finalized guards, and Undo records.
    const directRes = tryDirectProjectEdit(activeProject, params.instruction, outLang);
    if (directRes.status === 'needs_clarification') {
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: corrNow,
          content: directRes.question,
          tasks: [],
        },
      };
    }
    if (directRes.status === 'staged_for_approval') {
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: corrNow,
          content: `${directRes.reason}\n\n${tr('Review the before-and-after change proposal below and click **Apply Changes** to confirm, or **Reject** to keep the project unchanged.', 'Tinjau proposal perubahan sebelum-dan-sesudah di bawah lalu klik **Terapkan Perubahan** untuk menyetujui, atau **Tolak** untuk mempertahankan proyek tanpa perubahan.')}`,
          proposedChangeSet: directRes.proposal,
          tasks: [],
        },
      };
    }
    if (directRes.status === 'applied') {
      const directCommit = await commitProjectAtomic(params, (st) => {
        const idx = st.projects.findIndex((p) => p.id === activeProject.id);
        if (idx >= 0) st.projects[idx] = JSON.parse(JSON.stringify(directRes.nextProject));
      });
      if (!directCommit.ok) {
        return {
          ok: false,
          projectId: activeProject.id,
          persistenceError: directCommit.error || 'Unknown persistence error',
          assistantMessage: {
            id: uid(),
            role: 'assistant',
            ts: corrNow,
            content: tr(
              `⛔ Direct edit failed to persist (${directCommit.error || 'storage error'}). Changes were NOT saved.`,
              `⛔ Perubahan langsung gagal disimpan (${directCommit.error || 'storage error'}). Perubahan BELUM tersimpan.`,
            ),
          },
        };
      }
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: corrNow,
          content: directRes.summary,
          appliedChangeRecord: directRes.record,
          tasks: [],
        },
      };
    }

    // P0 Final Patch: Pre-LLM Unsupported Mutation Gate (e.g. unmapped fields)
    // Rejects unsupported conversational updates BEFORE calling Gemini — ZERO mutations, ZERO changeLog increments.
    const unsupportedCheck = detectUnsupportedConversationalUpdate(params.instruction, outLang);
    if (unsupportedCheck.unsupported) {
      const perf: AgentPerfMetrics = {
        agentId: 'workflow',
        mode: 'deterministic',
        model: 'p0-mutation-guard',
        loadMs: 0,
        ttftMs: 1,
        promptMs: 0,
        genMs: 0,
        llmCalls: 0,
        ragMs: 0,
        ragCached: false,
        toolMs: 1,
        totalMs: Date.now() - tTurnStart,
        ok: true,
      };
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: corrNow,
          content: unsupportedCheck.message || tr('No changes were applied — this update is not supported via chat.', 'Perubahan belum diterapkan — pembaruan ini belum didukung melalui percakapan.'),
          perf,
        },
      };
    }
  }

  // Unified Deterministic Facts, Clarification Binding & Constrained Reschedule path (0 LLM calls):
  // Computes the ENTIRE `nextProject` purely on an isolated clone, executes the 7-step validation pipeline
  // (facts -> clarification answers -> finalize -> assessment -> batch -> re-run preflight), and commits ONCE
  // with awaited IndexedDB persistence (zero setTimeout hacks, explicit persistence error handling).
  if (
    intent === 'update_project' &&
    activeProject &&
    !isApproved(activeProject) &&
    !needsReasoning &&
    (extNow.fieldCount > 0 || clarBinding.hasBoundAnswers || extNow.unclassifiedDates.length > 0 || recomputeAsk) &&
    params.instruction.length < 1800
  ) {
    const t0 = performance.now();
    const beforeSnapshot: Project = JSON.parse(JSON.stringify(activeProject));
    const nextProject: Project = JSON.parse(JSON.stringify(activeProject));
    const preKbRes = await retrieveKnowledge(
      retrievalQuery,
      params.knowledgeDocs || [],
      params.knowledgeChunks || [],
      params.aiSettings,
      params.aiSettings.ragTopK ?? 4,
      ragSessionKey,
    );

    nextProject.proposal.facts = JSON.parse(JSON.stringify(runFacts));
    // Fallback when project has NO explicit fixed dates yet: run generic proposed scheduler before transactional validation
    if (!nextProject.proposal.startDate || !nextProject.proposal.endDate) {
      const dc = extractDateConstraints(params.instruction, todayStr);
      const sched = scheduleProject({
        activities: nextProject.proposal.activities,
        milestones: nextProject.proposal.milestones.length ? nextProject.proposal.milestones : undefined,
        startDate: dc.startDate,
        deadline: dc.deadline,
        mode: dc.startDate ? 'forward' : dc.deadline ? 'backward' : 'proposed',
        referenceDate: todayStr,
        config: params.scheduleConfig,
        autoInjectApproval: true,
        lang: outLang,
      });
      nextProject.proposal.startDate = sched.startDate;
      nextProject.proposal.endDate = sched.endDate;
      nextProject.proposal.activities = sched.activities;
      nextProject.proposal.milestones = sched.milestones;
      nextProject.proposal.scheduleMode = sched.mode;
      nextProject.proposal.scheduleStatus = sched.scheduleStatus;
      nextProject.proposal.totalWorkingDays = sched.totalWorkingDays;
      nextProject.proposal.totalCalendarDays = sched.totalCalendarDays;
      nextProject.proposal.scheduleAssumptions = sched.assumptions;
      nextProject.proposal.deadlineFeasible = sched.deadlineFeasible;
      nextProject.proposal.scheduleWarnings = sched.warnings;
    }

    const { batchOut } = runTransactionalValidationPipeline(nextProject, {
      instruction: params.instruction,
      knowledgeRefs: preKbRes.citations,
      historicalRefs: preRefs,
      savedPicCount: params.savedPicCount ?? 0,
      referenceDate: nextProject.proposal.facts?.createdOn || todayStr,
      scheduleConfig: params.scheduleConfig,
      lang: outLang,
      isFirstBatch: false,
    });

    if (!nextProject.aiMeta) nextProject.aiMeta = {};
    nextProject.aiMeta.timeline = {
      status: nextProject.proposal.scheduleStatus === 'confirmed' ? 'confirmed' : 'proposed',
      updatedAt: new Date().toISOString(),
    };
    nextProject.history.unshift({
      id: uid(),
      ts: new Date().toISOString(),
      text: {
        en: 'Project constraints & timeline updated by Workflow AI Agent (atomic deterministic transaction)',
        id: 'Constraint & timeline proyek diperbarui oleh Workflow AI Agent (transaksi deterministik atomik)',
      },
    });

    // SINGLE ATOMIC COMMIT + AWAITED PERSISTENCE (never swallowed!)
    const commitRes = await commitProjectAtomic(params, (d) => {
      const idx = d.projects.findIndex((x) => x.id === activeProject.id);
      if (idx === -1 || isApproved(d.projects[idx])) return;
      d.projects[idx] = JSON.parse(JSON.stringify(nextProject));
    });
    if (!commitRes.ok) {
      const errDetail = commitRes.error || 'Unknown persistence error';
      return {
        ok: false,
        projectId: activeProject.id,
        persistenceError: errDetail,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: tr(
            `⛔ Failed to persist project updates to local database (${errDetail}). Your changes were NOT confirmed on disk — please free storage or retry.`,
            `⛔ Gagal menyimpan pembaruan proyek ke database lokal (${errDetail}). Perubahan BELUM tersimpan di disk — silakan periksa ruang penyimpanan lalu coba lagi.`,
          ),
        },
      };
    }

    const fresh = nextProject;
    // Actual Before-vs-After Update Verification (never claim a section changed if it did not!)
    const diffReport = verifyProjectUpdates(beforeSnapshot, fresh, outLang);
    const diffSummary = formatUpdateVerification(diffReport, outLang);
    const actualCompletedSections = diffReport.updatedSections.length ? diffReport.updatedSections : undefined;

    const pf = preflightText(fresh.proposal.preflight, tr);
    const toolMs = Math.max(1, Math.round(performance.now() - t0));
    const perf: AgentPerfMetrics = {
      agentId: 'workflow',
      mode: 'deterministic',
      model: 'structured-facts-scheduler',
      loadMs: 0,
      ttftMs: toolMs,
      promptMs: 0,
      genMs: 0,
      llmCalls: 0,
      ragMs: preKbRes.elapsedMs,
      ragCached: preKbRes.cached,
      toolMs,
      totalMs: Date.now() - tTurnStart,
      ok: true,
    };
    recordPerfEntry('Reschedule / Facts update', perf, 'workflow', true);

    const appliedLines = allApplied.length
      ? allApplied.map((x) => `• ${x}`).join('\n')
      : tr('No new constraint fields changed (existing confirmed constraints preserved).', 'Tidak ada perubahan constraint baru (constraint terkonfirmasi yang ada dipertahankan).');

    const fp = fresh.proposal;
    const schedBlock = fp.startDate && fp.endDate
      ? [
        tr(
          `📅 **Schedule (${(fp.scheduleStatus || 'proposed').toUpperCase()})**: **${fp.startDate} → ${fp.endDate}** (${fp.totalWorkingDays ?? '—'} working days / ${fp.totalCalendarDays ?? '—'} calendar days)${fp.keyDates?.finalDelivery ? ` · Final Delivery: **${fp.keyDates.finalDelivery}**` : ''}${fp.keyDates?.publishDate ? ` · Publish: **${fp.keyDates.publishDate}**` : ''}`,
          `📅 **Jadwal (${(fp.scheduleStatus || 'proposed').toUpperCase()})**: **${fp.startDate} → ${fp.endDate}** (${fp.totalWorkingDays ?? '—'} hari kerja / ${fp.totalCalendarDays ?? '—'} hari kalender)${fp.keyDates?.finalDelivery ? ` · Video Siap: **${fp.keyDates.finalDelivery}**` : ''}${fp.keyDates?.publishDate ? ` · Publish: **${fp.keyDates.publishDate}**` : ''}`,
        ),
        fp.activities
          .map(
            (a, i) =>
              `${i + 1}. **${a.name}** (${a.durationDays ?? '—'}h · ${a.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed'}${a.isCritical ? ' · Critical' : ''}): ${a.startDate} → ${a.dueDate} [${a.pic}]`,
          )
          .join('\n'),
      ].join('\n\n')
      : '';

    const batchSummary = formatBatchClarificationSummary(batchOut.batch, outLang);
    const hasBatchQ = batchOut.batch.critical.length + batchOut.batch.important.length + batchOut.batch.optional.length > 0;
    const leadHeader = diffReport.hasAnyChange || boundApplied.resolvedIds.length > 0
      ? tr(
        `Verified updates applied${diffReport.updatedSections.length ? ` to: **${diffReport.updatedSections.join(', ')}**` : ''}${boundApplied.resolvedIds.length ? ` (${boundApplied.resolvedIds.length} clarification(s) resolved)` : ''}.`,
        `Perubahan terverifikasi diterapkan${diffReport.updatedSections.length ? ` pada: **${diffReport.updatedSections.join(', ')}**` : ''}${boundApplied.resolvedIds.length ? ` (${boundApplied.resolvedIds.length} klarifikasi diselesaikan)` : ''}.`,
      )
      : tr(
        'Checked project constraints — **no proposal sections changed**.',
        'Pemeriksaan constraint selesai — **tidak ada section proposal yang berubah**.',
      );

    return {
      ok: true,
      projectId: activeProject.id,
      assistantMessage: {
        id: uid(),
        role: 'assistant',
        ts: new Date().toISOString(),
        content: [
          leadHeader,
          appliedLines,
          diffSummary,
          schedBlock,
          batchSummary,
          ...pf.lines,
        ]
          .filter(Boolean)
          .join('\n\n'),
        completedSections: actualCompletedSections,
        missingInfo: hasBatchQ ? batchOut.flatMissingInfo : undefined,
        batchClarification: batchOut.batch,
        knowledgeRefs: preKbRes.citations.length ? preKbRes.citations : undefined,
        perf,
      },
    };
  }

  // Deterministic Fast-Path CRUD: execute simple direct field edits with 0 LLM calls (<5ms)
  if (intent === 'update_project' && activeProject) {
    const tTool0 = performance.now();
    const fast = await tryDeterministicFastUpdate(params.instruction, activeProject, params, outLang, params.sessionId);
    if (fast) {
      if (!fast.ok) {
        const errDetail = fast.error || 'Unknown persistence error';
        return {
          ok: false,
          projectId: activeProject.id,
          persistenceError: errDetail,
          assistantMessage: {
            id: uid(),
            role: 'assistant',
            ts: new Date().toISOString(),
            content: tr(
              `⛔ Failed to persist update to local database (${errDetail}). Please check storage and retry.`,
              `⛔ Gagal menyimpan pembaruan ke database lokal (${errDetail}). Silakan periksa penyimpanan lalu coba lagi.`,
            ),
          },
        };
      }
      const toolMs = Math.max(1, Math.round(performance.now() - tTool0));
      const totalMs = Math.max(toolMs, Date.now() - tTurnStart);
      const perf: AgentPerfMetrics = {
        mode: 'deterministic',
        model: 'deterministic-crud',
        loadMs: 0,
        ttftMs: totalMs,
        promptMs: 0,
        genMs: 0,
        llmCalls: 0,
        ragMs: 0,
        toolMs,
        totalMs,
      };
      recordPerfEntry(`Fast CRUD: ${fast.updatedField}`, perf);
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: fast.summary,
          completedSections: [fast.updatedField],
          perf,
        },
      };
    }
  }

  // Primary Thinking Engine: Gemini (strictly separated from local Ollama writing assistant — NO silent fallback to Ollama)
  const effectiveSettings = params.aiSettings;
  const complexity = classifyTaskComplexity(intent, params.instruction);
  const route = routeModelTask(complexity, effectiveSettings);
  const routedSettings: AiSettings = { ...effectiveSettings, geminiModel: route.model };

  const maxRetries = effectiveSettings.maxRetries ?? 2;
  const langRule =
    outLang === 'id'
      ? 'ATURAN BAHASA KETAT: Bahasa aplikasi yang dipilih adalah BAHASA INDONESIA. Meskipun pengguna menulis dalam Bahasa Inggris atau campuran, pahami maksudnya secara akurat dan tulis SELURUH respons, penjelasan, ringkasan, dan pertanyaan klarifikasi dalam Bahasa Indonesia bisnis yang profesional, jelas, dan alami. Jangan mencampur kalimat Inggris utuh. Istilah industri standar (Workflow, Budget, KPI, Campaign, Deliverables, Approval, Dashboard, Timeline) boleh dipertahankan secara alami, dan jangan menerjemahkan nama brand, produk, atau angka sumber.'
      : 'STRICT LANGUAGE RULE: The selected application language is ENGLISH. Even if the user writes in Indonesian or mixes languages, understand their input accurately and write your ENTIRE response, explanations, summaries, and clarification questions in clear, natural professional business English. Do not mix Indonesian sentences into English responses. Preserve proper nouns, brand/product names, and numerical accuracy without translating source names.';
  const noFabRule =
    'NO FABRICATION POLICY: Never invent sales numbers, actual budgets, or PIC names as facts. Label estimates as "[Estimated]" and proposed targets/audiences as "[Proposed]". For timeline, estimate realistic working-day durations (durationDays) and task dependencies; calendar dates are computed deterministically by the Scheduling Engine.';

  const refs: RetrievedReference[] = preRefs;
  const refBlock = refs.length
    ? `\n\nHistorical Project References (for inspiration only — DO NOT copy old targets or budgets as facts):\n${refs.map((r) => r.summary).join('\n\n')}`
    : '';

  // Deterministic Okapi BM25 / Multi-Slot RAG lookup with content-hashed per-session cache (Gemini-only, zero local runtime)
  const kbRes =
    intent === 'create_project' || intent === 'update_project'
      ? await retrieveMultiSlotKnowledge(
        retrievalQuery,
        params.knowledgeDocs || [],
        params.knowledgeChunks || [],
        effectiveSettings,
        ragSessionKey,
        intent,
      )
      : await retrieveKnowledge(
        retrievalQuery,
        params.knowledgeDocs || [],
        params.knowledgeChunks || [],
        effectiveSettings,
        effectiveSettings.ragTopK ?? 4,
        ragSessionKey,
        { workflowPhase: 'analyze_or_chat' },
      );
  const assembledKb = await assembleKnowledgeContext({
    project: activeProject,
    companyId: activeProject?.companyId ?? params.activeCompanyId,
    taskIntent:
      intent === 'create_project'
        ? 'create_project'
        : intent === 'update_project'
          ? 'update_project'
          : 'consult',
    query: retrievalQuery,
    professionalDocs: params.knowledgeDocs || [],
    professionalChunks: params.knowledgeChunks || [],
    aiSettings: effectiveSettings,
    companyKnowledge: params.companyKnowledge,
    precomputedProfessionalResult: kbRes,
  });
  const companyKbBlock = formatCompanyKnowledgePromptBlock(assembledKb.context);
  const baseKbBlock = formatKnowledgePromptBlock(kbRes.items, {
    maxChunkChars: effectiveSettings.ragMaxChunkChars,
    maxTotalChars: effectiveSettings.ragMaxTotalChars,
  });
  const kbBlock = companyKbBlock ? `${baseKbBlock}\n\n${companyKbBlock}` : baseKbBlock;
  const baseGuidelinesBlock = getAgentGuidelinesPromptBlock(params.knowledgeDocs || []);
  const guidelinesBlock = tobaccoCheck.promptGuardrail
    ? `${baseGuidelinesBlock}\n\n${tobaccoCheck.promptGuardrail}`
    : baseGuidelinesBlock;
  const kbAttribution = buildFlowCKnowledgeAttribution({
    professionalCount: kbRes.citations.length,
    assembledContext: assembledKb.context,
    useActiveProject: Boolean(activeProject),
    ragCached: kbRes.cached,
    ragElapsedMs: kbRes.elapsedMs,
  });
  const kbDetail = tr(kbAttribution.uiDetailEn, kbAttribution.uiDetailId);

  const tasks: AgentTaskStep[] = [];
  const pushTasks = () => params.onTasksChange(tasks.map((t) => ({ ...t })));
  const setTask = (id: string, st: AgentTaskStep['status'], detail?: string) => {
    const t = tasks.find((x) => x.id === id);
    if (t) {
      t.status = st;
      if (detail !== undefined) t.detail = detail;
      pushTasks();
    }
  };

  /* ==================== FLOW A: FAST SINGLE-SHOT AUTONOMOUS DRAFTING ==================== */
  if (intent === 'create_project') {
    tasks.push(
      { id: 'understand', label: tr('Understanding project requirements', 'Memahami kebutuhan proyek'), status: 'running' },
      { id: 'kb', label: tr('Retrieving Knowledge Library references', 'Mengambil referensi Knowledge Library'), status: 'pending' },
      { id: 'context', label: tr('Checking historical project references', 'Memeriksa referensi proyek terdahulu'), status: 'pending' },
      { id: 'assessment', label: tr('Drafting Core, Background, Objective, SWOT & Audience', 'Menyusun Core, Background, Objective, SWOT & Audience'), status: 'pending' },
      { id: 'strategy', label: tr('Creating Strategic Approach, Action Plan & Timeline', 'Menyusun Strategi, Action Plan & Timeline'), status: 'pending' },
      { id: 'budget', label: tr('Preparing Budget Allocation & KPIs', 'Menyusun Alokasi Anggaran & KPI'), status: 'pending' },
      { id: 'writing', label: tr('Verifying Gemini completeness & mapping fields', 'Memverifikasi kelengkapan Gemini & memetakan field'), status: 'pending' },
      { id: 'validate', label: tr('Validating & saving project draft', 'Memvalidasi & menyimpan draft proyek'), status: 'pending' },
    );
    pushTasks();

    const budgetCeiling = runFacts.budgetCeiling;
    const dateConstraints = extractDateConstraints(params.instruction, todayISO());
    const histHints = getHistoricalDurationHints(params.projects, params.scheduleConfig);
    const histBlock = histHints.length
      ? `\nHistorical Duration Benchmarks (average working days from past projects — reference only, not fixed standards):\n${histHints.map((h) => `- ${h.keyword}: ~${h.avgWorkingDays} working days (n=${h.samples})`).join('\n')}`
      : '';
    setTask('understand', 'done');
    setTask('kb', 'done', kbDetail);
    setTask('context', 'done', refs.length ? `${refs.length} ref` : tr('No prior refs', 'Tidak ada ref'));
    setTask('assessment', 'running');

    interface FullDraftOut {
      projectName?: string;
      department?: string;
      owner?: string;
      priority?: string;
      origin?: string;
      description?: string;
      opportunity?: string;
      assignedBy?: string;
      referenceBrief?: string;
      background?: string;
      problem?: string;
      objective?: string;
      audience?: string;
      outcome?: string;
      includedScope?: string;
      excludedScope?: string;
      swot?: { strengths?: string; weaknesses?: string; opportunities?: string; threats?: string };
      approach?: string;
      rationale?: string;
      startDate?: string;
      endDate?: string;
      targetDeadline?: string;
      activities?: {
        name?: string;
        description?: string;
        deliverable?: string;
        pic?: string;
        durationDays?: number;
        dependencies?: string[];
        milestone?: string;
        isApprovalOrReview?: boolean;
        startDate?: string;
        dueDate?: string;
      }[];
      milestones?: { name?: string; date?: string }[];
      budget?: { category?: string; description?: string; amount?: number }[];
      kpis?: { name?: string; target?: number | null; unit?: string; method?: string; direction?: string }[];
      missingInfo?: string[];
    }

    let phaseMark = 0;
    const fieldOrder: [RegExp, string, string][] = [
      [/"projectName"\s*:/, 'Project Name', 'Nama Proyek'],
      [/"background"\s*:/, 'Background', 'Latar Belakang'],
      [/"problem"\s*:/, 'Problem Analysis', 'Analisis Masalah'],
      [/"objective"\s*:/, 'Objective', 'Tujuan Proyek'],
      [/"audience"\s*:/, 'Target Audience', 'Target Audiens'],
      [/"swot"\s*:/, 'SWOT Analysis', 'Analisis SWOT'],
      [/"approach"\s*:/, 'Strategic Approach', 'Pendekatan Strategis'],
      [/"activities"\s*:/, 'Action Plan', 'Action Plan'],
      [/"milestones"\s*:/, 'Timeline & Milestones', 'Timeline & Milestone'],
      [/"budget"\s*:/, 'Budget Allocation', 'Alokasi Anggaran'],
      [/"kpis"\s*:/, 'KPIs', 'KPI'],
      [/"missingInfo"\s*:/, 'Finalizing check', 'Finalisasi pengecekan'],
    ];

    setTask('assessment', 'running', tr(`Thinking with Gemini (${route.model})…`, `Berpikir dengan Gemini (${route.model})…`));

    const onStreamProgress = (partial: string) => {
      let currentField = tr('Starting draft', 'Memulai draft');
      for (const [re, en, id] of fieldOrder) {
        if (re.test(partial)) currentField = tr(en, id);
      }
      const chars = partial.length;
      const detail = `${tr('Writing', 'Menulis')} ${currentField} (${chars} ${tr('chars', 'karakter')})`;

      if (phaseMark < 1 && /"approach"\s*:/.test(partial)) {
        phaseMark = 1;
        setTask('assessment', 'done', tr('Done', 'Selesai'));
        setTask('strategy', 'running', detail);
      } else if (phaseMark < 2 && /"budget"\s*:/.test(partial)) {
        phaseMark = 2;
        setTask('assessment', 'done', tr('Done', 'Selesai'));
        setTask('strategy', 'done', tr('Done', 'Selesai'));
        setTask('budget', 'running', detail);
      } else {
        const activeId = phaseMark === 0 ? 'assessment' : phaseMark === 1 ? 'strategy' : 'budget';
        setTask(activeId, 'running', detail);
      }
    };

    const fullDraftSchemaPrompt = formatSchemaForGemini(FULL_DRAFT_MODULES);

    const res = await callJsonStage<Record<string, unknown>>({
      aiSettings: routedSettings,
      modelOverride: route.model,
      numCtx: route.numCtx,
      numPredict: Math.max(6144, route.numPredict),
      think: route.think,
      temperature: route.temperature,
      maxRetries,
      isCancelled: () => cancelled,
      setActiveReqId: (id) => {
        currentReqId = id;
      },
      onStreamProgress,
      messages: [
        {
          role: 'system',
          content: `You are Workflow Agent (powered by Gemini), acting from a Head Creative / Art Director execution perspective inside Creative Workflow. ${langRule} ${noFabRule}
ROLE & EXECUTION MANDATE: You own creative concept development, campaign strategy, creative briefs, visual direction, content planning, production plans, deliverables, budgets, timelines, and operational execution—writing publication-ready narrative prose and structured fields directly while Workflow Core validates and persists canonically.
ARAHKAN STRATEGIC ANCHOR RULE: When the brief contains [ROLE HANDOFF: ARAHKAN ...] or [APPROVED STRATEGIC DIRECTION] / [ARAHKAN TRACEABILITY], treat the approved strategic objectives, priorities, and KPI targets as locked strategic anchors. You may translate strategic KPIs into operational/creative KPIs, but NEVER independently alter approved strategic targets or facts.
CRITICAL COMPLETENESS RULES:
1. You MUST account for EVERY single field in the authoritative application form schema below. NEVER silently omit any field.
2. Return ONLY one valid JSON object (no markdown) using this exact envelope:
{
  "fields": {
    "<exact fieldId from schema>": {
      "fieldId": "<exact fieldId>",
      "value": <string | number | array matching schema dataType>,
      "status": "complete" | "unknown" | "assumption" | "requires_user_input",
      "knowledgeRefs": ["optional KB title"],
      "assumptionNote": "optional note when status is assumption/requires_user_input"
    }
  },
  "missingInfo": ["optional high-level missing items"]
}
3. Never invent company history, brand facts, outlet facilities, thematic decor, promotional discounts, awards, numbers, budgets, assigners, or PIC names as confirmed facts. Prefix EVERY AI-recommended channel, promo mechanism (e.g. Early Bird/discount), facility/decor idea, or unverified SWOT assumption not explicitly stated in the user brief with "[Proposed]", and mark unknown facts as "[NEEDS_CONFIRMATION]" or status "unknown"/"requires_user_input". Keep core.assignedBy empty ("") unless the user brief explicitly names who assigned the project.
4. Honor every LOCKED USER FACT exactly (dates, PIC, crew, talent, channels, budget); never contradict them.
5. For proposal.activities: include realistic durationDays (integer >= 1), dependencies (1-based string task numbers like ["1"] or []), at least one Review/Approval activity (isApprovalOrReview: true), and never invent PIC names (use role or "TBD").
6. For proposal.budget: if budget ceiling is provided, build a TRUE bottom-up breakdown from scoped deliverables, shoot days, crew, talent, props, equipment, post-production, and distribution summing <= ceiling (leave healthy headroom when scope does not require full ceiling; NEVER pad Contingency > 10% of base estimated costs just to hit 100% ceiling, and always justify any contingency); if no ceiling, set amount: 0 and status "requires_user_input".
7. For assessment.kpis: if target number is not given by user, set target: null.
8. For proposal.approach: cover all strategic and execution dimensions clearly linking Creative Concept, Campaign Message, Visual Direction, Content Pillars, Content Formats & Deliverable Quantities, Channel Distribution, CTA & Conversion Mechanism (e.g., WhatsApp/booking/link-in-bio/QR flow when promotional/commercial), Content Calendar / Publishing Cadence, Audience Strategy, and KPI & Measurement Plan directly to the Business Objective.

AUTHORITATIVE WORKFLOW FORM SCHEMA:
${fullDraftSchemaPrompt}${guidelinesBlock}`,
        },
        {
          role: 'user',
          content: `Detected Budget Ceiling: ${budgetCeiling ? `Rp ${budgetCeiling.toLocaleString('id-ID')}` : 'Not provided'}
Detected Date Constraints: ${dateConstraints.startDate ? `Start=${dateConstraints.startDate}` : 'Start=Not provided'}, ${dateConstraints.deadline ? `Deadline=${dateConstraints.deadline}` : 'Deadline=Not provided'} (Mode: ${dateConstraints.mode})${histBlock}${formatFactsBlock(runFacts)}
User Instruction:
${params.instruction}${refBlock}${kbBlock}

Prepare the complete field-by-field JSON envelope accounting for EVERY field in the schema above.`,
        },
      ],
    });

    if (!res.ok) {
      setTask(phaseMark === 0 ? 'assessment' : phaseMark === 1 ? 'strategy' : 'budget', 'failed');
      return {
        ok: false,
        projectId: params.activeProjectId,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: aiErrorMessage(res.code, outLang, res.detail),
          tasks: tasks.map((t) => ({ ...t })),
          failedTasks: [tr('Project Draft Generation', 'Penyusunan Draft Proyek')],
        },
      };
    }

    setTask('assessment', 'done');
    setTask('strategy', 'done');
    setTask('budget', 'done');

    // WORKFLOW CORE CONTROLLER: Pre-handoff completeness verification (NO INCOMPLETE HANDOFF to Ollama)
    let geminiEnvelope = normalizeGeminiRawToEnvelope(res.data, FULL_DRAFT_MODULES);
    let completeness = verifyGeminiCompleteness(geminiEnvelope, FULL_DRAFT_MODULES);
    let geminiCompletionRetries = 0;

    if (!completeness.ok && !cancelled) {
      setTask(
        'writing',
        'running',
        tr(
          `Completing ${completeness.missingFields.length + completeness.emptyCompleteFields.length} omitted field(s) with Gemini…`,
          `Melengkapi ${completeness.missingFields.length + completeness.emptyCompleteFields.length} field yang kurang via Gemini…`,
        ),
      );
      const compRes = await completeMissingFieldsWithGemini({
        requestId: uid(),
        envelope: geminiEnvelope,
        check: completeness,
        targetModules: FULL_DRAFT_MODULES,
        userInstruction: params.instruction,
        knowledgeBlock: kbBlock,
        aiSettings: routedSettings,
        modelOverride: route.model,
        lang: outLang,
        maxCompletionRounds: 1,
      });
      geminiEnvelope = compRes.envelope;
      completeness = compRes.check;
      geminiCompletionRetries = compRes.roundsExecuted;
    }

    // GEMINI DIRECT HANDOFF: Proceed directly from completeness-verified Gemini output into Workflow Core (0 Ollama calls)
    let pipelineReport: PipelineExecutionReport;
    let d: FullDraftOut;
    const polishedNarrativeFields = new Set<string>();
    if (completeness.ok && !cancelled) {
      const direct = extractDirectGeminiFields(geminiEnvelope, FULL_DRAFT_MODULES);
      for (const fid of direct.narrativeFieldIds) {
        const val = direct.verifiedFields[fid];
        if (typeof val === 'string' && val.trim() && !/needs_confirmation/i.test(val)) {
          polishedNarrativeFields.add(fid);
        }
      }

      setTask(
        'writing',
        'done',
        tr(
          `Gemini Direct: ${direct.narrativeFieldIds.length} narrative + ${direct.structuredFieldIds.length} structured fields`,
          `Gemini Direct: ${direct.narrativeFieldIds.length} field narasi + ${direct.structuredFieldIds.length} field terstruktur`,
        ),
      );

      pipelineReport = {
        modules: FULL_DRAFT_MODULES,
        totalExpectedFields: completeness.expectedFields.length,
        geminiCoveredFields: completeness.presentFields.length,
        geminiCompletionRetries,
        completenessOk: true,
        missingInfoFields: completeness.explicitMissingInfo,
        ollamaStatus: 'bypassed_gemini_direct',
        ollamaModel: '',
        narrativeFieldsSentToOllama: 0,
        narrativeFieldsPolishedByOllama: 0,
        structuredFieldsBypassedOllama: direct.structuredFieldIds.length,
        integrityOk: true,
        integrityViolations: [],
        fallbackToGeminiFields: [],
      };
      d = verifiedFieldsToFullDraftOut(direct.verifiedFields) as FullDraftOut;
    } else {
      // Blocked incomplete handoff: NEVER ask Ollama to fill Gemini reasoning gaps and NEVER commit an incomplete draft
      setTask(
        'writing',
        'failed',
        tr('Blocked: incomplete or non-substantive Gemini fields', 'Ditolak: field Gemini belum lengkap/substantif'),
      );
      setTask('validate', 'failed', tr('Project creation aborted', 'Pembuatan proyek dibatalkan'));
      const incompleteList = [
        ...completeness.missingFields,
        ...completeness.emptyCompleteFields,
        ...(completeness.metaInstructionFields || []),
        ...(completeness.shallowFields || []),
        ...completeness.invalidTypeFields.map((x) => x.fieldId),
      ];
      const uniqueIncomplete = Array.from(new Set(incompleteList));
      const allSchemas = getFieldsForModules(FULL_DRAFT_MODULES);
      pipelineReport = {
        modules: FULL_DRAFT_MODULES,
        totalExpectedFields: completeness.expectedFields.length,
        geminiCoveredFields: completeness.presentFields.length,
        geminiCompletionRetries,
        completenessOk: false,
        missingInfoFields: completeness.explicitMissingInfo,
        ollamaStatus: 'skipped_no_narrative',
        ollamaModel: '',
        narrativeFieldsSentToOllama: 0,
        narrativeFieldsPolishedByOllama: 0,
        structuredFieldsBypassedOllama: allSchemas.filter((s) => s.pipelineRole === 'structured_core').length,
        integrityOk: false,
        integrityViolations: uniqueIncomplete.map((fid) => ({
          fieldId: fid,
          kind: 'missing_field' as const,
          message: `Gemini failed completeness/substantiveness check for "${fid}" even after completion retry`,
        })),
        fallbackToGeminiFields: [],
      };
      return {
        ok: false,
        errorCode: 'GEMINI_INCOMPLETE_HANDOFF',
        pipelineReport,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: tr(
            `⛔ Project draft was NOT saved because Gemini did not complete required strategic fields after retry (${uniqueIncomplete.join(', ')}). Incomplete drafts are blocked so missing reasoning is never fabricated. Please retry or clarify those points.`,
            `⛔ Draft proyek TIDAK disimpan karena Gemini belum melengkapi field strategis wajib setelah retry (${uniqueIncomplete.join(', ')}). Draft tidak lengkap diblokir agar konten tidak dikarang. Silakan ulangi atau lengkapi poin tersebut.`,
          ),
          tasks: tasks.map((t) => ({ ...t })),
          failedTasks: [tr('Gemini Completeness Gate', 'Gerbang Kelengkapan Gemini')],
        },
      };
    }

    setTask('validate', 'running');
    const tTool0 = performance.now();
    const rawActivities = sanitizeActivities(d.activities);
    const rawMilestones = sanitizeMilestones(d.milestones);
    const llmStart = sanitizeDate(d.startDate);
    const llmEnd = sanitizeDate(d.endDate);
    const llmTargetDeadline = sanitizeDate(d.targetDeadline);

    // Deterministic Scheduling & Timeline Estimation Engine (NEVER relies on LLM date math)
    const sched = scheduleProject({
      activities: rawActivities,
      milestones: rawMilestones.length ? rawMilestones : undefined,
      startDate: dateConstraints.startDate || llmStart || undefined,
      deadline:
        dateConstraints.deadline ||
        llmTargetDeadline ||
        (dateConstraints.mode === 'backward' ? llmEnd : undefined) ||
        undefined,
      mode: dateConstraints.mode,
      referenceDate: todayISO(),
      config: params.scheduleConfig,
      autoInjectApproval: true,
      lang: outLang,
    });

    // Build complete `nextProject` purely in isolation (ZERO intermediate React updates or setTimeout races!)
    const resolvedOrigin = d.origin === 'assigned' ? 'assigned' : 'self';
    const rawDept = (runFacts.department || d.department || '').trim();
    const rawOwner = (runFacts.projectOwner || d.owner || '').trim();
    const isUnconfirmedPlaceholderOwner = !rawOwner || /^tbd(?:\s|$|\()/i.test(rawOwner);
    const resolvedDept = rawDept || 'Creative';
    const resolvedOwner = rawOwner || 'TBD';
    const resolvedPriority = runFacts.priority || sanitizePriority(d.priority);
    const explicitAssignerMatch = params.instruction.match(/(?:assigned\s+by|ditugaskan\s+oleh|project\s+sponsor)\s*(?::|-|=)\s*([^\n.;]{2,60})/i);
    const explicitAssigner = explicitAssignerMatch ? explicitAssignerMatch[1].trim() : '';
    const rawAssignedBy = (d.assignedBy || '').trim();
    const resolvedAssignedBy =
      explicitAssigner ||
      (resolvedOrigin === 'assigned' && rawAssignedBy && !/^tbd$/i.test(rawAssignedBy) ? rawAssignedBy : '');
    const nextProject = newProject({
      companyId: params.activeCompanyId || undefined,
      origin: resolvedOrigin,
      name: (runFacts.projectTitle || d.projectName || params.instruction.slice(0, 60)).trim() || 'Untitled AI Draft Project',
      department: resolvedDept,
      owner: resolvedOwner,
      description: (d.description || params.instruction).trim(),
      priority: resolvedPriority,
      assignedBy: resolvedAssignedBy,
      referenceBrief: (d.referenceBrief || '').trim(),
      opportunity: (d.opportunity || d.problem || d.background || params.instruction).trim(),
    });
    const projectId = nextProject.id;

    nextProject.assessment.background = String(d.background || '').trim();
    nextProject.assessment.problem = String(d.problem || '').trim();
    nextProject.assessment.objective = String(d.objective || '').trim();
    nextProject.assessment.audience = String(d.audience || '').trim();
    nextProject.assessment.outcome = String(d.outcome || '').trim();
    nextProject.assessment.includedScope = String(d.includedScope || '').trim();
    nextProject.assessment.excludedScope = String(d.excludedScope || '').trim();
    if (d.swot) {
      nextProject.assessment.swot = {
        strengths: String(d.swot.strengths || '').trim(),
        weaknesses: String(d.swot.weaknesses || '').trim(),
        opportunities: String(d.swot.opportunities || '').trim(),
        threats: String(d.swot.threats || '').trim(),
      };
    }
    const cleanKpis = sanitizeKpis(d.kpis);
    if (cleanKpis.length) nextProject.assessment.kpis = cleanKpis;
    if (nextProject.assessment.background && nextProject.assessment.objective && nextProject.assessment.problem) {
      nextProject.assessment.completed = true;
      nextProject.status = 'drafting';
    }

    nextProject.proposal.approach = String(d.approach || '').trim();
    nextProject.proposal.rationale = String(d.rationale || '').trim();
    nextProject.proposal.startDate = sched.startDate;
    nextProject.proposal.endDate = sched.endDate;
    if (sched.activities.length) nextProject.proposal.activities = sched.activities;
    if (sched.milestones.length) nextProject.proposal.milestones = sched.milestones;
    const cleanBudget = sanitizeBudget(d.budget, budgetCeiling);
    if (cleanBudget.length) nextProject.proposal.budget = cleanBudget;
    nextProject.proposal.scheduleMode = sched.mode;
    nextProject.proposal.scheduleStatus = sched.scheduleStatus;
    if (sched.targetDeadline) nextProject.proposal.targetDeadline = sched.targetDeadline;
    nextProject.proposal.totalWorkingDays = sched.totalWorkingDays;
    nextProject.proposal.totalCalendarDays = sched.totalCalendarDays;
    nextProject.proposal.scheduleAssumptions = sched.assumptions;
    nextProject.proposal.deadlineFeasible = sched.deadlineFeasible;
    nextProject.proposal.scheduleWarnings = sched.warnings;

    const clonedFacts: ProjectFacts = JSON.parse(JSON.stringify(runFacts));
    if (!clonedFacts.fieldProvenance) clonedFacts.fieldProvenance = {};
    const provNow = new Date().toISOString();
    clonedFacts.fieldProvenance['core.department'] = runFacts.department
      ? {
        value: resolvedDept,
        dataType: 'string',
        source: 'User Brief',
        sourceProjectId: projectId,
        updatedAt: provNow,
        confirmedAt: provNow,
        editedBy: 'user',
        sourceType: 'user_brief',
        authority: 'user_confirmed',
        status: 'confirmed',
      }
      : d.department && d.department.trim() && d.department.trim() !== 'Creative'
        ? {
          value: resolvedDept,
          dataType: 'string',
          source: 'AI Recommendation',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'agent',
          sourceType: 'ai_recommended',
          authority: 'ai_recommended',
          status: 'proposed',
        }
        : {
          value: resolvedDept,
          dataType: 'string',
          source: 'System Default',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'system',
          sourceType: 'inferred',
          authority: 'needs_confirmation',
          status: 'needs_confirmation',
        };
    clonedFacts.fieldProvenance['core.owner'] = runFacts.projectOwner
      ? {
        value: resolvedOwner,
        dataType: 'string',
        source: 'User Brief',
        sourceProjectId: projectId,
        updatedAt: provNow,
        confirmedAt: provNow,
        editedBy: 'user',
        sourceType: 'user_brief',
        authority: 'user_confirmed',
        status: 'confirmed',
      }
      : !isUnconfirmedPlaceholderOwner && d.owner?.trim()
        ? {
          value: resolvedOwner,
          dataType: 'string',
          source: 'AI Recommendation',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'agent',
          sourceType: 'ai_recommended',
          authority: 'ai_recommended',
          status: 'proposed',
        }
        : {
          value: resolvedOwner,
          dataType: 'string',
          source: 'Pending User Input',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'system',
          sourceType: 'inferred',
          authority: 'needs_confirmation',
          status: 'needs_confirmation',
        };
    clonedFacts.fieldProvenance['core.priority'] = runFacts.priority
      ? {
        value: resolvedPriority,
        dataType: 'enum',
        source: 'User Brief',
        sourceProjectId: projectId,
        updatedAt: provNow,
        confirmedAt: provNow,
        editedBy: 'user',
        sourceType: 'user_brief',
        authority: 'user_confirmed',
        status: 'confirmed',
      }
      : d.priority && d.priority.trim()
        ? {
          value: resolvedPriority,
          dataType: 'enum',
          source: 'AI Recommendation',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'agent',
          sourceType: 'ai_recommended',
          authority: 'ai_recommended',
          status: 'proposed',
        }
        : {
          value: resolvedPriority,
          dataType: 'enum',
          source: 'System Default',
          sourceProjectId: projectId,
          updatedAt: provNow,
          editedBy: 'system',
          sourceType: 'inferred',
          authority: 'needs_confirmation',
          status: 'needs_confirmation',
        };
    if (clonedFacts.fieldProvenance) {
      Object.values(clonedFacts.fieldProvenance).forEach((entry) => {
        if (!entry.sourceProjectId) entry.sourceProjectId = projectId;
      });
    }
    nextProject.proposal.facts = clonedFacts;

    const nowTs = new Date().toISOString();
    nextProject.aiMeta = {
      core: { status: 'derived', note: 'Created by Workflow AI Agent (Atomic)', updatedAt: nowTs },
      background: { status: 'derived', updatedAt: nowTs },
      objective: { status: 'derived', updatedAt: nowTs },
      audience: { status: 'proposed', updatedAt: nowTs },
      swot: { status: 'proposed', updatedAt: nowTs },
      strategy: { status: 'derived', updatedAt: nowTs },
      action_plan: { status: 'proposed', updatedAt: nowTs },
      timeline: { status: sched.scheduleStatus === 'confirmed' ? 'confirmed' : 'proposed', updatedAt: nowTs },
      budget: { status: budgetCeiling ? 'proposed' : 'needs_confirmation', updatedAt: nowTs },
      kpi: { status: 'proposed', updatedAt: nowTs },
    };
    if (kbRes.citations.length) {
      nextProject.knowledgeRefs = kbRes.citations;
    }
    if (kbRes.classification.industry || kbRes.classification.businessModel || kbRes.classification.campaignType) {
      nextProject.knowledgeQueryMeta = {
        industry: kbRes.classification.industry,
        businessModel: kbRes.classification.businessModel,
        campaignType: kbRes.classification.campaignType,
        updatedAt: nowTs,
      };
    }
    nextProject.history.unshift({
      id: uid(),
      ts: nowTs,
      text: {
        en: `Full project draft "${nextProject.name}" created by Workflow AI Agent`,
        id: `Draft proyek lengkap "${nextProject.name}" dibuat oleh Workflow AI Agent`,
      },
    });

    // Strict 7-step deterministic validation pipeline: finalize -> assessment -> clarification batch -> re-run preflight
    const { batchOut } = runTransactionalValidationPipeline(nextProject, {
      instruction: params.instruction,
      knowledgeRefs: kbRes.citations,
      historicalRefs: refs,
      savedPicCount: params.savedPicCount ?? 0,
      referenceDate: clonedFacts.createdOn || todayStr,
      scheduleConfig: params.scheduleConfig,
      lang: outLang,
      isFirstBatch: true,
      polishedNarrativeFields,
    });

    // Unlock Proposal Preview & Pre-submission Validation when core proposal sections are populated
    // (does NOT approve the proposal; status remains 'drafting' and approvedVersionId remains undefined)
    if (
      nextProject.proposal.approach.trim() &&
      nextProject.proposal.activities.length > 0 &&
      nextProject.proposal.budget.length > 0
    ) {
      nextProject.proposal.completed = true;
    }

    const toolMs = Math.max(1, Math.round(performance.now() - tTool0));

    // SINGLE ATOMIC COMMIT + AWAITED PERSISTENCE
    const createCommit = await commitProjectAtomic(params, (st) => {
      st.projects.push(JSON.parse(JSON.stringify(nextProject)));
    });
    if (!createCommit.ok) {
      setTask('validate', 'failed');
      const errDetail = createCommit.error || 'Unknown persistence error';
      return {
        ok: false,
        persistenceError: errDetail,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: tr(
            `⛔ Draft was generated but failed to persist to local database (${errDetail}). Please check available storage and retry.`,
            `⛔ Draft selesai disusun tetapi gagal disimpan ke database lokal (${errDetail}). Silakan periksa penyimpanan lalu coba lagi.`,
          ),
          tasks: tasks.map((t) => ({ ...t })),
          failedTasks: [tr('Database Persistence', 'Penyimpanan Database')],
        },
      };
    }

    const fresh = nextProject;
    const valReport = validateDraftProject(fresh, outLang);
    const pf = preflightText(fresh.proposal.preflight, tr);

    const combinedMissing = batchOut.flatMissingInfo;

    setTask('validate', 'done');

    const perf: AgentPerfMetrics = {
      agentId: 'workflow',
      mode: route.mode,
      model: route.model,
      loadMs: res.metrics?.loadMs || 0,
      ttftMs: res.metrics?.ttftMs || 0,
      promptMs: res.metrics?.promptMs || 0,
      genMs: res.metrics?.genMs || 0,
      llmCalls: res.calls,
      ragMs: kbRes.elapsedMs,
      ragCached: kbRes.cached,
      toolMs,
      totalMs: Date.now() - tTurnStart,
      tokens: res.metrics?.tokens || 0,
      ok: true,
    };
    recordPerfEntry(`Draft: ${d.projectName || 'Project'}`, perf, 'workflow', true);

    const finProp = fresh?.proposal;
    const effMode = finProp?.scheduleMode || sched.mode;
    const effStatus = finProp?.scheduleStatus || sched.scheduleStatus;
    const effStart = finProp?.startDate || sched.startDate;
    const effEnd = finProp?.endDate || sched.endDate;
    const effWd = finProp?.totalWorkingDays ?? sched.totalWorkingDays;
    const effCd = finProp?.totalCalendarDays ?? sched.totalCalendarDays;
    const effActs = finProp?.activities.length ?? sched.activities.length;

    const modeLabel =
      effMode === 'forward'
        ? tr('Forward Scheduling', 'Forward Scheduling')
        : effMode === 'backward'
          ? tr('Backward Scheduling (from deadline)', 'Backward Scheduling (dari deadline)')
          : tr('Proposed Schedule', 'Jadwal Usulan (Proposed)');
    const batchSummary = batchOut ? formatBatchClarificationSummary(batchOut.batch, outLang) : '';
    const pipelineSummary = formatPipelineReportBlock(pipelineReport, outLang);
    const summaryLines = [
      tr(
        `Project draft **"${d.projectName || 'New Project'}"** has been created and saved as draft.`,
        `Draft proyek **"${d.projectName || 'Proyek Baru'}"** berhasil dibuat dan disimpan sebagai draft.`,
      ),
      tr(
        `📅 **Timeline (${modeLabel} · ${effStatus.toUpperCase()})**: **${effStart} → ${effEnd}** (${effWd} working days / ${effCd} calendar days, ${effActs} activities).`,
        `📅 **Timeline (${modeLabel} · ${effStatus.toUpperCase()})**: **${effStart} → ${effEnd}** (${effWd} hari kerja / ${effCd} hari kalender, ${effActs} aktivitas).`,
      ),
      pipelineSummary,
      batchSummary,
      ...pf.lines,
    ].filter(Boolean);

    return {
      ok: true,
      projectId,
      pipelineReport,
      assistantMessage: {
        id: uid(),
        role: 'assistant',
        ts: new Date().toISOString(),
        content: summaryLines.join('\n\n'),
        tasks: tasks.map((t) => ({ ...t })),
        completedSections: valReport.completedSections,
        missingInfo: combinedMissing,
        batchClarification: batchOut?.batch,
        references: refs.map((r) => ({ projectId: r.projectId, projectName: r.projectName, reason: r.reason })),
        knowledgeRefs: kbRes.citations.length ? kbRes.citations : undefined,
        perf,
      },
    };
  }

  /* ==================== FLOW B: UPDATE EXISTING PROJECT DRAFT (SCENARIO C) ==================== */
  if (intent === 'update_project' && activeProject) {
    const lockedStatuses = new Set(['in_review', 'executing', 'completed', 'cancelled', 'rejected']);
    if (isApproved(activeProject) || lockedStatuses.has(activeProject.status)) {
      return {
        ok: false,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: tr(
            `Project "${activeProject.name}" is locked in status "${activeProject.status}". Under Level 3 safety rules, I cannot autonomously modify submitted, approved, rejected, or closed projects, actual budgets, or results. Please create a new Proposal Revision (if applicable) or edit manually.`,
            `Proyek "${activeProject.name}" terkunci pada status "${activeProject.status}". Sesuai aturan keamanan Level 3, saya tidak boleh mengubah proyek yang sedang direview, sudah disetujui, ditolak, atau ditutup, maupun anggaran aktual atau hasil secara otomatis. Silakan buat Revisi Proposal (jika berlaku) atau edit manual.`,
          ),
        },
      };
    }

    tasks.push(
      { id: 'understand', label: tr('Analyzing requested revision', 'Menganalisis permintaan revisi'), status: 'running' },
      { id: 'kb', label: tr('Retrieving Knowledge Library references', 'Mengambil referensi Knowledge Library'), status: 'done', detail: kbDetail },
      { id: 'patch', label: tr('Updating affected project sections', 'Memperbarui section proyek terkait'), status: 'pending' },
      { id: 'validate', label: tr('Validating updated draft', 'Memvalidasi draft yang diperbarui'), status: 'pending' },
    );
    pushTasks();

    interface UpdateOut {
      updatedSections?: string[];
      summary?: string;
      impactNote?: string;
      assessment?: {
        background?: string;
        problem?: string;
        objective?: string;
        audience?: string;
        outcome?: string;
        includedScope?: string;
        excludedScope?: string;
        swot?: { strengths?: string; weaknesses?: string; opportunities?: string; threats?: string };
      };
      proposal?: {
        approach?: string;
        rationale?: string;
        startDate?: string;
        endDate?: string;
        activities?: { name?: string; description?: string; deliverable?: string; pic?: string; startDate?: string; dueDate?: string }[];
        milestones?: { name?: string; date?: string }[];
        budget?: { category?: string; description?: string; amount?: number }[];
      };
      kpis?: { name?: string; target?: number | null; unit?: string; method?: string; direction?: string }[];
      missingInfo?: string[];
    }

    const recentChat: ChatMessage[] = compactHistory(params.history, params.instruction, 4, 650);

    setTask('understand', 'done');
    setTask('patch', 'running');

    const updateSchemaPrompt = formatSchemaForGemini(['assessment', 'proposal']);

    const uRes = await callJsonStage<UpdateOut>({
      aiSettings: routedSettings,
      modelOverride: route.model,
      numCtx: route.numCtx,
      numPredict: route.numPredict,
      think: route.think,
      temperature: route.temperature,
      maxRetries,
      isCancelled: () => cancelled,
      setActiveReqId: (id) => {
        currentReqId = id;
      },
      onStreamProgress: (partial) => {
        setTask('patch', 'running', `${tr('Thinking with Gemini', 'Berpikir dengan Gemini')} (${partial.length} ${tr('chars', 'karakter')})`);
      },
      messages: [
        {
          role: 'system',
          content: `You are Workflow Agent (powered by Gemini), acting from a Head Creative / Art Director execution perspective to update an EXISTING project draft. Produce final, publication-ready narrative prose directly. ${langRule} ${noFabRule}
When the project originates from an approved ARAHKAN strategic handoff, preserve approved strategic objectives, priorities, and KPI targets as locked anchors (you may refine operational/creative KPIs and production execution without altering approved strategic targets unless explicitly instructed by the user).
NEVER invent company history, brand facts, outlet facilities, thematic decor, promotional discounts, awards, or audience data as confirmed facts; prefix EVERY AI-recommended channel, promo mechanism (e.g. Early Bird/discount), facility/decor idea, or unverified assumption not in LOCKED USER FACTS with "[Proposed]", and flag missing info as [NEEDS_CONFIRMATION: ...]. Honor every LOCKED USER FACT exactly and do not change the language of untouched fields. If updating strategy (proposal.approach), cover Storytelling/Campaign Message, Creative Concept, Content Pillars, Content Formats & Deliverable Quantities, Visual Treatment, Channel Distribution, CTA & Conversion Mechanism (when commercial/campaign), Content Calendar / Publishing Cadence, Audience Strategy, and KPI & Measurement Plan.
Only include fields in JSON that need to change based on the user's request (and check if strategy needs alignment). Return ONLY valid JSON with keys: updatedSections: string[], summary: string, impactNote: string, assessment?: {...}, proposal?: {...}, kpis?: [...], missingInfo?: string[].

AUTHORITATIVE FORM SCHEMA (Assessment & Proposal):
${updateSchemaPrompt}${guidelinesBlock}`,
        },
        ...recentChat,
        {
          role: 'user',
          // Note: summarizeActiveProject(activeProject) already includes LOCKED USER FACTS when present — avoid 2x duplication!
          content: `Current Active Project:\n${summarizeActiveProject(activeProject, { storyboards: params.storyboards, lang: outLang })}${!activeProject.proposal.facts ? formatFactsBlock(runFacts) : ''}${kbBlock}\n\nUser Request:\n${params.instruction}\n\nReturn JSON patch for the active project. Apply relevant frameworks from the Knowledge Library references if helpful.`,
        },
      ],
    });

    if (!uRes.ok) {
      setTask('patch', 'failed');
      return {
        ok: false,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: aiErrorMessage(uRes.code, outLang, uRes.detail),
          tasks: tasks.map((t) => ({ ...t })),
        },
      };
    }

    const beforeLlmUpdate: Project = JSON.parse(JSON.stringify(activeProject));
    const nextProject: Project = JSON.parse(JSON.stringify(activeProject));
    const u: UpdateOut = JSON.parse(JSON.stringify(uRes.data));
    const budgetCeiling = runFacts.budgetCeiling;
    const nowUpdTs = new Date().toISOString();
    const clonedFactsUpd: ProjectFacts = JSON.parse(JSON.stringify(runFacts));
    const explicitReqFields = detectExplicitlyRequestedFields(params.instruction, extNow);

    // GEMINI DIRECT PATCH: Preserve unlocked narrative fields written directly by Gemini (0 Ollama calls)
    const updPolishedFields = new Set<string>();
    // Preserve existing valid localized audience during Flow B when user did not ask to change audience
    if (
      !explicitReqFields.has('audience') &&
      beforeLlmUpdate.assessment.audience.trim() &&
      !/needs_confirmation|\btbd\b/i.test(beforeLlmUpdate.assessment.audience)
    ) {
      updPolishedFields.add('assessment.audience');
    }
    const updEnvelope = normalizeGeminiRawToEnvelope(u as unknown as Record<string, unknown>, ['assessment', 'proposal']);
    const presentUpdIds = Object.keys(updEnvelope.fields);
    if (presentUpdIds.length > 0 && !cancelled) {
      const lockedUpdIds = new Set<string>();
      const lockCheckMap: [string, Parameters<typeof explicitReqFields.has>[0], string[]][] = [
        ['assessment.background', 'background', ['assessment.background', 'productSummary', 'businessContext']],
        ['assessment.problem', 'problem', ['assessment.problem']],
        ['assessment.objective', 'objective', ['assessment.objective', 'objectivesList']],
        ['assessment.audience', 'audience', ['assessment.audience', 'targetAudience']],
        ['assessment.outcome', 'outcome', ['assessment.outcome']],
        ['assessment.includedScope', 'includedScope', ['assessment.includedScope']],
        ['assessment.excludedScope', 'excludedScope', ['assessment.excludedScope']],
        ['proposal.approach', 'approach', ['proposal.approach']],
        ['proposal.rationale', 'rationale', ['proposal.rationale']],
      ];
      for (const [fid, guardKey, provKeys] of lockCheckMap) {
        if (isFieldUserConfirmed(clonedFactsUpd, ...provKeys) && !explicitReqFields.has(guardKey)) {
          lockedUpdIds.add(fid);
        }
      }
      const updDirect = extractDirectGeminiFields(updEnvelope, ['assessment', 'proposal']);
      for (const fid of updDirect.narrativeFieldIds) {
        const val = updDirect.verifiedFields[fid];
        if (!lockedUpdIds.has(fid) && typeof val === 'string' && val.trim() && !/needs_confirmation/i.test(val)) {
          updPolishedFields.add(fid);
        }
      }
    }

    // Apply ALL LLM patches purely onto the isolated `nextProject` clone with strict
    // user_confirmed authority protection (ZERO silent overwrites of manual edits!)
    const guarded = applyGuardedLlmPatch(nextProject, u, {
      instruction: params.instruction,
      extNow,
      runFacts: clonedFactsUpd,
      budgetCeiling,
      sessionId: params.sessionId,
      lang: outLang,
      now: nowUpdTs,
    });

    if (u.assessment) {
      if (nextProject.assessment.background && nextProject.assessment.objective && nextProject.assessment.problem) {
        nextProject.assessment.completed = true;
        if (nextProject.status === 'assessment') nextProject.status = 'drafting';
      }
      if (!nextProject.aiMeta) nextProject.aiMeta = {};
      nextProject.aiMeta.revised = { status: sanitizeStatus('confirmed'), updatedAt: nowUpdTs };
    }

    const dcUpdate = extractDateConstraints(params.instruction, todayISO());
    const userMentionedSchedule = /\b(timeline|jadwal|schedule|durasi|tanggal|deadline|mulai|selesai)\b/i.test(
      params.instruction,
    );
    const projectMissingTimeline =
      (!nextProject.proposal.startDate || !nextProject.proposal.endDate) &&
      (nextProject.proposal.activities.length > 0 || Boolean(u.proposal?.activities?.length));

    if (u.proposal || userMentionedSchedule || projectMissingTimeline) {
      const hasScheduleChange = Boolean(
        u.proposal?.activities ||
        u.proposal?.startDate ||
        u.proposal?.endDate ||
        dcUpdate.startDate ||
        dcUpdate.deadline ||
        userMentionedSchedule ||
        projectMissingTimeline,
      );
      const hasAuthoritativeFixedDates = Boolean(
        clonedFactsUpd.keyDates.projectStart ||
        clonedFactsUpd.keyDates.prepStart ||
        clonedFactsUpd.keyDates.shootStart ||
        clonedFactsUpd.keyDates.videoReady ||
        clonedFactsUpd.keyDates.publish,
      );
      const hasManualActivities = nextProject.proposal.activities.some((a) => a.editedBy === 'user');
      const allowActivityReplace = !hasManualActivities || explicitReqFields.has('activities') || explicitReqFields.has('timeline');
      const hasManualMilestones = nextProject.proposal.milestones.some((m) => m.editedBy === 'user');
      const allowMilestoneReplace = !hasManualMilestones || explicitReqFields.has('milestones') || explicitReqFields.has('timeline');

      if (hasScheduleChange && !hasAuthoritativeFixedDates && allowActivityReplace) {
        const nextActs = u.proposal?.activities
          ? sanitizeActivities(u.proposal.activities)
          : nextProject.proposal.activities;
        const resolvedStart =
          dcUpdate.startDate || sanitizeDate(u.proposal?.startDate) || nextProject.proposal.startDate || undefined;
        const resolvedDeadline =
          dcUpdate.deadline ||
          (dcUpdate.mode === 'backward' ? sanitizeDate(u.proposal?.endDate) : undefined) ||
          nextProject.proposal.targetDeadline ||
          undefined;
        const resolvedMode =
          dcUpdate.startDate || dcUpdate.deadline
            ? dcUpdate.mode
            : resolvedStart
              ? 'forward'
              : resolvedDeadline
                ? 'backward'
                : 'proposed';
        const schedUpd = scheduleProject({
          activities: nextActs,
          milestones:
            u.proposal?.milestones && allowMilestoneReplace
              ? sanitizeMilestones(u.proposal.milestones)
              : nextProject.proposal.milestones.length
                ? nextProject.proposal.milestones
                : undefined,
          startDate: resolvedStart,
          deadline: resolvedDeadline,
          mode: resolvedMode,
          referenceDate: todayISO(),
          config: params.scheduleConfig,
          autoInjectApproval: projectMissingTimeline,
          lang: outLang,
        });
        nextProject.proposal.startDate = schedUpd.startDate;
        nextProject.proposal.endDate = schedUpd.endDate;
        nextProject.proposal.activities = schedUpd.activities;
        if (allowMilestoneReplace) nextProject.proposal.milestones = schedUpd.milestones;
        nextProject.proposal.scheduleMode = schedUpd.mode;
        nextProject.proposal.scheduleStatus = schedUpd.scheduleStatus;
        nextProject.proposal.targetDeadline = schedUpd.targetDeadline;
        nextProject.proposal.totalWorkingDays = schedUpd.totalWorkingDays;
        nextProject.proposal.totalCalendarDays = schedUpd.totalCalendarDays;
        nextProject.proposal.scheduleAssumptions = schedUpd.assumptions;
        nextProject.proposal.deadlineFeasible = schedUpd.deadlineFeasible;
        nextProject.proposal.scheduleWarnings = schedUpd.warnings;
      } else {
        // BUG-SEP-06: Fixed dates/manual schedule lock must still allow non-protected narrative updates
        // (description & deliverable) prepared by Gemini and polished by Ollama without mutating dates/PICs.
        if (u.proposal?.activities?.length && nextProject.proposal.activities.length) {
          const patchActs = sanitizeActivities(u.proposal.activities);
          const deliverablesConfirmed = isFieldUserConfirmed(clonedFactsUpd, 'deliverables');
          const explicitDeliverableUpdate = /\b(deliverable|output|hasil|luaran)\b/i.test(params.instruction);
          nextProject.proposal.activities = nextProject.proposal.activities.map((existing, idx) => {
            if (existing.editedBy === 'user') return existing;
            const normExisting = existing.name.trim().toLowerCase();
            const matchedPatch =
              patchActs.find((pa) => pa.name.trim().toLowerCase() === normExisting) ||
              patchActs.find((pa) => {
                const np = pa.name.trim().toLowerCase();
                return np.length >= 4 && normExisting.length >= 4 && (np.includes(normExisting) || normExisting.includes(np));
              }) ||
              (patchActs.length === nextProject.proposal.activities.length ? patchActs[idx] : undefined);
            if (!matchedPatch) return existing;
            const nextDesc =
              matchedPatch.description?.trim() && !/\[NEEDS_CONFIRMATION\]/i.test(matchedPatch.description)
                ? matchedPatch.description.trim()
                : existing.description;
            const nextDeliv =
              matchedPatch.deliverable?.trim() &&
                !/\[NEEDS_CONFIRMATION\]/i.test(matchedPatch.deliverable) &&
                (!deliverablesConfirmed || !existing.deliverable?.trim() || explicitDeliverableUpdate || explicitReqFields.has('activities'))
                ? matchedPatch.deliverable.trim()
                : existing.deliverable;
            return {
              ...existing,
              description: nextDesc,
              deliverable: nextDeliv,
            };
          });
        }
        if (u.proposal?.milestones && allowMilestoneReplace) {
          const msClean = sanitizeMilestones(u.proposal.milestones);
          if (msClean.length) nextProject.proposal.milestones = msClean;
        }
      }
    }

    if (clonedFactsUpd.fieldProvenance) {
      Object.values(clonedFactsUpd.fieldProvenance).forEach((entry) => {
        if (!entry.sourceProjectId) entry.sourceProjectId = activeProject.id;
      });
    }
    nextProject.proposal.facts = clonedFactsUpd;
    if (kbRes.citations.length) {
      const mergedCites = new Map<string, KnowledgeCitation>();
      (nextProject.knowledgeRefs || []).forEach((c) => mergedCites.set(`${c.docId}::${c.headingPath}`, c));
      kbRes.citations.forEach((c) => mergedCites.set(`${c.docId}::${c.headingPath}`, c));
      nextProject.knowledgeRefs = Array.from(mergedCites.values()).slice(0, 12);
    }
    if (kbRes.classification.industry || kbRes.classification.businessModel || kbRes.classification.campaignType) {
      nextProject.knowledgeQueryMeta = {
        industry: kbRes.classification.industry || nextProject.knowledgeQueryMeta?.industry,
        businessModel: kbRes.classification.businessModel || nextProject.knowledgeQueryMeta?.businessModel,
        campaignType: kbRes.classification.campaignType || nextProject.knowledgeQueryMeta?.campaignType,
        updatedAt: nowUpdTs,
      };
    }
    // P0 Final Patch: Check verified diff BEFORE mutating history, changeLog, or IndexedDB!
    // If Gemini returned zero authorized field changes, abort write completely (0 history, 0 changeLog, 0 DB write).
    const preCommitDiff = verifyProjectUpdates(beforeLlmUpdate, nextProject, outLang);
    if (!preCommitDiff.hasAnyChange) {
      setTask('patch', 'done');
      setTask('validate', 'done');
      const truthfulNoChangeMsg = buildTruthfulFlowBMessage({
        projectName: activeProject.name,
        diff: preCommitDiff,
        preservedConflicts: guarded.preservedConflicts,
        lang: outLang,
      });
      const perf: AgentPerfMetrics = {
        agentId: 'workflow',
        mode: route.mode,
        model: route.model,
        loadMs: uRes.metrics?.loadMs || 0,
        ttftMs: uRes.metrics?.ttftMs || 0,
        promptMs: uRes.metrics?.promptMs || 0,
        genMs: uRes.metrics?.genMs || 0,
        llmCalls: uRes.calls,
        ragMs: kbRes.elapsedMs,
        ragCached: kbRes.cached,
        toolMs: 2,
        totalMs: Date.now() - tTurnStart,
        tokens: uRes.metrics?.tokens || 0,
        ok: true,
      };
      recordPerfEntry(`Update (no-op): ${activeProject.name}`, perf, 'workflow', true);
      return {
        ok: true,
        projectId: activeProject.id,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: truthfulNoChangeMsg,
          tasks: tasks.map((t) => ({ ...t })),
          knowledgeRefs: kbRes.citations.length ? kbRes.citations : undefined,
          perf,
        },
      };
    }

    nextProject.history.unshift({
      id: uid(),
      ts: nowUpdTs,
      text: {
        en: 'Project draft updated by Workflow AI Agent (atomic transaction)',
        id: 'Draft proyek diperbarui oleh Workflow AI Agent (transaksi atomik)',
      },
    });

    // Strict 7-step deterministic validation pipeline: finalize -> assessment -> batch -> re-run preflight
    const { batchOut: batchUpd } = runTransactionalValidationPipeline(nextProject, {
      instruction: params.instruction,
      knowledgeRefs: kbRes.citations,
      historicalRefs: refs,
      savedPicCount: params.savedPicCount ?? 0,
      referenceDate: clonedFactsUpd.createdOn || todayStr,
      scheduleConfig: params.scheduleConfig,
      lang: outLang,
      isFirstBatch: false,
      polishedNarrativeFields: updPolishedFields,
    });

    // Preserve previous narrative version in changeLog & retain existing project knowledgeRefs alongside new citations
    if (nextProject.proposal.facts) {
      if (!Array.isArray(nextProject.proposal.facts.changeLog)) nextProject.proposal.facts.changeLog = [];
      if (beforeLlmUpdate.proposal.approach !== nextProject.proposal.approach) {
        nextProject.proposal.facts.changeLog.push({
          ts: nowUpdTs,
          text: `[Flow B · AI Proposal Refinement (Proposed)] proposal.approach updated. Previous version: "${(beforeLlmUpdate.proposal.approach || '').slice(0, 240)}"`,
        });
      }
      if (beforeLlmUpdate.proposal.rationale !== nextProject.proposal.rationale) {
        nextProject.proposal.facts.changeLog.push({
          ts: nowUpdTs,
          text: `[Flow B · AI Proposal Refinement (Proposed)] proposal.rationale updated. Previous version: "${(beforeLlmUpdate.proposal.rationale || '').slice(0, 240)}"`,
        });
      }
    }
    if (kbRes.citations.length > 0 || (beforeLlmUpdate.knowledgeRefs && beforeLlmUpdate.knowledgeRefs.length > 0)) {
      const mergedRefs = [...(beforeLlmUpdate.knowledgeRefs || [])];
      const seenRefKey = new Set(mergedRefs.map((r) => `${r.docId}::${r.headingPath}`));
      for (const c of kbRes.citations) {
        const k = `${c.docId}::${c.headingPath}`;
        if (!seenRefKey.has(k)) {
          seenRefKey.add(k);
          mergedRefs.push(c);
        }
      }
      nextProject.knowledgeRefs = mergedRefs;
    }

    // SINGLE ATOMIC COMMIT + AWAITED PERSISTENCE
    const updCommit = await commitProjectAtomic(params, (st) => {
      const idx = st.projects.findIndex((x) => x.id === activeProject.id);
      if (idx === -1 || isApproved(st.projects[idx])) return;
      st.projects[idx] = JSON.parse(JSON.stringify(nextProject));
    });
    if (!updCommit.ok) {
      setTask('validate', 'failed');
      const errDetail = updCommit.error || 'Unknown persistence error';
      return {
        ok: false,
        projectId: activeProject.id,
        persistenceError: errDetail,
        assistantMessage: {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content: tr(
            `⛔ Update failed to persist to local database (${errDetail}). Changes were NOT saved — please check storage and retry.`,
            `⛔ Pembaruan gagal disimpan ke database lokal (${errDetail}). Perubahan BELUM tersimpan — silakan periksa penyimpanan lalu coba lagi.`,
          ),
          tasks: tasks.map((t) => ({ ...t })),
        },
      };
    }

    const freshUpd = nextProject;
    const pfUpd = preflightText(freshUpd.proposal.preflight, tr);
    const updDiff = verifyProjectUpdates(beforeLlmUpdate, freshUpd, outLang);
    const verifiedUpdatedSections = updDiff.updatedSections.length ? updDiff.updatedSections : undefined;

    setTask('patch', 'done');
    setTask('validate', 'done');

    const batchUpdSummary = formatBatchClarificationSummary(batchUpd.batch, outLang);
    // P0-1 Truthfulness Invariant: NEVER use unverified Gemini `u.summary` or `u.impactNote` as proof of change.
    // Build the chat response strictly from the verified BEFORE vs AFTER diff (`updDiff`).
    const truthfulBody = buildTruthfulFlowBMessage({
      projectName: activeProject.name,
      diff: updDiff,
      preservedConflicts: guarded.preservedConflicts,
      lang: outLang,
    });
    const msgParts = [
      truthfulBody,
      batchUpdSummary,
      ...pfUpd.lines,
    ].filter(Boolean);

    const perf: AgentPerfMetrics = {
      agentId: 'workflow',
      mode: route.mode,
      model: route.model,
      loadMs: uRes.metrics?.loadMs || 0,
      ttftMs: uRes.metrics?.ttftMs || 0,
      promptMs: uRes.metrics?.promptMs || 0,
      genMs: uRes.metrics?.genMs || 0,
      llmCalls: uRes.calls,
      ragMs: kbRes.elapsedMs,
      ragCached: kbRes.cached,
      toolMs: 2,
      totalMs: Date.now() - tTurnStart,
      tokens: uRes.metrics?.tokens || 0,
      ok: true,
    };
    recordPerfEntry(`Update: ${activeProject.name}`, perf, 'workflow', true);

    const hasUpdBatchQ = Boolean(
      batchUpd && (batchUpd.batch.critical.length + batchUpd.batch.important.length + batchUpd.batch.optional.length > 0),
    );
    const updMissing = hasUpdBatchQ ? batchUpd!.flatMissingInfo : [];

    const flowBRecord = buildFlowBAppliedChangeRecord(beforeLlmUpdate, freshUpd, truthfulBody, outLang);
    return {
      ok: true,
      projectId: activeProject.id,
      assistantMessage: {
        id: uid(),
        role: 'assistant',
        ts: new Date().toISOString(),
        content: msgParts.join('\n\n'),
        tasks: tasks.map((t) => ({ ...t })),
        completedSections: verifiedUpdatedSections,
        missingInfo: updMissing.length ? updMissing : undefined,
        batchClarification: batchUpd?.batch,
        knowledgeRefs: kbRes.citations.length ? kbRes.citations : undefined,
        appliedChangeRecord: flowBRecord,
        perf,
      },
    };
  }

  /* ==================== FLOW C: ANALYZE / CONSULTATION / PHASE 2 & PHASE 3 STAGED PROPOSALS ==================== */
  const phase2Addon =
    activeProject && isPhase3ProposalMode
      ? buildPhase3ProposalPromptAddon(
          modeResult.mode as 'recommend_improvements' | 'optimize_project',
          activeProject,
          outLang,
          params.storyboards || [],
        )
      : activeProject && isPhase2ReadOnlyMode
        ? buildPhase2ModePromptAddon(modeResult.mode, activeProject, outLang, params.storyboards || [])
        : { deterministicBlock: '', instructionAddon: '' };

  const flowCTaskLabel =
    modeResult.mode === 'optimize_project'
      ? tr('Preparing multi-section optimization proposal', 'Menyusun proposal optimasi multi-bagian')
      : modeResult.mode === 'recommend_improvements'
        ? tr('Preparing structured improvement recommendations', 'Menyusun rekomendasi perbaikan terstruktur')
        : modeResult.mode === 'audit_project'
          ? tr('Auditing project (Workflow Core + AI)', 'Mengaudit proyek (Workflow Core + AI)')
          : modeResult.mode === 'monitor_project'
            ? tr('Monitoring execution metrics & risks', 'Memantau metrik eksekusi & risiko')
            : modeResult.mode === 'understand_project'
              ? tr('Analyzing complete project context', 'Menganalisis konteks proyek lengkap')
              : useActiveProjectInFlowC
                ? tr('Analyzing project context', 'Menganalisis konteks proyek')
                : tr('Analyzing consultation & Knowledge Library', 'Menganalisis konsultasi & Knowledge Library');

  const flowCAttribution = buildFlowCKnowledgeAttribution({
    professionalCount: kbRes.citations.length,
    assembledContext: assembledKb.context,
    useActiveProject: useActiveProjectInFlowC,
    ragCached: kbRes.cached,
    ragElapsedMs: kbRes.elapsedMs,
  });
  const kbGuidance = flowCAttribution.promptGuidance;

  tasks.push(
    {
      id: 'kb',
      label: tr('Retrieving Knowledge references', 'Mengambil referensi Knowledge'),
      status: 'done',
      detail: tr(flowCAttribution.uiDetailEn, flowCAttribution.uiDetailId),
    },
    {
      id: 'analyze',
      label: flowCTaskLabel,
      status: 'running',
      detail: `${route.mode.toUpperCase()} · ${route.model} · ${modeResult.mode}`,
    },
  );
  pushTasks();

  // Poin 2 (Cross-Project Portfolio) & Poin 4 (ARAHKAN → Workflow Agent Continuity):
  // Strictly scoped to `params.activeCompanyId` so projects/sessions from other companies are NEVER mixed.
  const portfolioSummaryBlock =
    isPortfolioQuery || (!useActiveProjectInFlowC && /\b(proyek|project|risiko|risk|terlambat|overdue|budget|anggaran|progres|progress|status)\b/i.test(params.instruction))
      ? buildActiveCompanyPortfolioSummary(params.projects, params.activeCompanyId, outLang)
      : '';

  let arahkanSummaryBlock = '';
  if (isArahkanQuery || !useActiveProjectInFlowC) {
    let arahkanStateForTurn = params.arahkanState;
    if (!arahkanStateForTurn) {
      try {
        arahkanStateForTurn = await loadArahkanState();
      } catch {
        arahkanStateForTurn = undefined;
      }
    }
    arahkanSummaryBlock = buildActiveCompanyArahkanSummary(arahkanStateForTurn, params.activeCompanyId, outLang);
  }

  const extraContextBlocks = [portfolioSummaryBlock, arahkanSummaryBlock].filter(Boolean).join('\n\n');

  const flowCContextRules = useActiveProjectInFlowC && !isPortfolioQuery && !isArahkanQuery
    ? `- Dates mentioned by the user in an evaluation/gap query refer to the existing project timeline; DO NOT ask what those dates are for.
- Evaluate the exact period/timeline gap using the active project data and propose concrete, actionable activities labeled as [Proposed] recommendations.
- Operating mode: ${modeResult.mode} (strictly READ-ONLY — do NOT claim you modified, saved, or updated any project data).`
    : `${isPortfolioQuery ? `- CROSS-PROJECT PORTFOLIO MODE: You have been provided the complete list of projects for the active company in [PORTOFOLIO PROYEK PERUSAHAAN AKTIF] / [ACTIVE COMPANY PORTFOLIO]. Answer directly from ALL projects listed there with concrete reasons backed by actual data (approved budget vs actual spent, overrun amount/%, overdue deadlines/activities, progress). NEVER say there are no projects if projects are listed, and NEVER mention or mix projects from any other company.` : ''}${isArahkanQuery ? `\n- ARAHKAN CONTINUITY MODE: You have been provided the active company's latest ARAHKAN session(s) in [SESI ARAHKAN PERUSAHAAN AKTIF] / [ACTIVE COMPANY ARAHKAN SESSIONS]. Summarize the latest relevant ARAHKAN session directly—including any budget revisions or follow-ups—and outline concrete next steps without asking the user to re-enter the brief. Keep every assumption explicitly labeled as [Asumsi] (never upgrade assumptions into confirmed facts).` : ''}
- Treat this as a read-only analytical consultation${crossIndustryConsult && instrCls.industry ? ` for the "${instrCls.industry}" industry/domain` : ''}.
- Answer strictly using the provided active-company portfolio/ARAHKAN context, user-stated facts, and retrieved Knowledge Library sections. Do NOT fabricate numbers or mix data from other companies.`;

  const flowCUserContent = useActiveProjectInFlowC && !isPortfolioQuery && !isArahkanQuery
    ? `${activeProject ? `Active Project:\n${summarizeActiveProject(activeProject, { storyboards: params.storyboards, lang: outLang })}\n\n` : ''}${extraContextBlocks ? `${extraContextBlocks}\n\n` : ''}${phase2Addon.deterministicBlock ? `${phase2Addon.deterministicBlock}\n\n` : ''}${refBlock}${kbBlock}\n\nUser Question:\n${params.instruction}`
    : `${extraContextBlocks ? `${extraContextBlocks}\n\n` : ''}${kbBlock ? `${kbBlock.trimStart()}\n\n` : ''}User Question:\n${params.instruction}`;

  const flowCSystemPrompt = `You are Workflow Agent, acting from a Head Creative / Art Director execution perspective specializing in creative concepts, campaign strategy, creative briefs, visual direction, content, production planning, budgets, and timelines. ${langRule} ${noFabRule}
ANALYTICAL MODE RULES:
- The user is asking for analysis, evaluation, explanation, or proposed recommendations — NOT changing project facts directly.
- If approved ARAHKAN strategic context is referenced, treat approved strategic objectives, priorities, and KPI targets as locked anchors (you may translate them into operational/creative KPIs without independently altering approved strategic targets).
- If the user requests comprehensive company-wide business diagnosis or formal management-level strategic decision-making without an active project, still answer helpfully while concisely noting that formal strategic assessment and decision governance belong in ARAHKAN.
${flowCContextRules}${phase2Addon.instructionAddon ? `\n${phase2Addon.instructionAddon}` : ''}
- ${kbGuidance}${guidelinesBlock}`;

  const flowCMessages: ChatMessage[] = [
    { role: 'system', content: flowCSystemPrompt },
    ...(useActiveProjectInFlowC ? compactHistory(params.history, params.instruction, 4, 650) : []),
    { role: 'user', content: flowCUserContent },
  ];

  const reqId = uid();
  currentReqId = reqId;
  let flowCLlmCalls = 1;
  let chatRes = await GeminiReasoningService.reason({
    requestId: reqId,
    aiSettings: routedSettings,
    modelOverride: route.model,
    stream: true,
    numPredict: isPhase3ProposalMode ? Math.max(4096, route.numPredict) : Math.max(3072, route.numPredict),
    temperature: route.temperature,
    onChunk: (partial) => {
      setTask('analyze', 'running', `${route.mode.toUpperCase()} · ${partial.length} ${tr('chars', 'karakter')}`);
    },
    messages: flowCMessages,
  });

  // Guard against truncated heading-only output (e.g. MAX_TOKENS right after emitting "# Title")
  const nonEmptyLines = (chatRes.text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const looksTruncatedStub =
    chatRes.ok &&
    !cancelled &&
    ((chatRes.text || '').trim().length < 180 && nonEmptyLines.length <= 2 && /^#{1,3}\s+/.test(nonEmptyLines[0] || ''));

  if (looksTruncatedStub) {
    flowCLlmCalls += 1;
    const retryReqId = uid();
    currentReqId = retryReqId;
    setTask('analyze', 'running', tr('Completing full response…', 'Melengkapi respons penuh…'));
    const retryRes = await GeminiReasoningService.reason({
      requestId: retryReqId,
      aiSettings: routedSettings,
      modelOverride: route.model,
      stream: true,
      numPredict: 8192,
      temperature: route.temperature,
      onChunk: (partial) => {
        setTask('analyze', 'running', `${route.mode.toUpperCase()} · ${partial.length} ${tr('chars', 'karakter')}`);
      },
      messages: [
        ...flowCMessages,
        {
          role: 'user',
          content:
            outLang === 'en'
              ? 'Provide the complete, structured response in full (do not stop after the title).'
              : 'Berikan respons lengkap dan terstruktur secara penuh (jangan berhenti setelah judul).',
        },
      ],
    });
    if (retryRes.ok && (retryRes.text || '').trim().length > (chatRes.text || '').trim().length) {
      chatRes = retryRes;
    }
  }

  currentReqId = null;
  setTask('analyze', chatRes.ok ? 'done' : 'failed');

  const chatPerf: AgentPerfMetrics = {
    mode: route.mode,
    model: route.model,
    loadMs: chatRes.metrics?.loadMs || 0,
    ttftMs: chatRes.metrics?.ttftMs || 0,
    promptMs: chatRes.metrics?.promptMs || 0,
    genMs: chatRes.metrics?.genMs || 0,
    llmCalls: flowCLlmCalls,
    ragMs: kbRes.elapsedMs,
    ragCached: kbRes.cached,
    toolMs: 0,
    totalMs: Date.now() - tTurnStart,
    tokens: chatRes.metrics?.tokens || 0,
  };
  if (chatRes.ok) recordPerfEntry(`Strategy/Chat (${route.mode})`, chatPerf);

  let flowCContent = chatRes.ok ? chatRes.text || '' : aiErrorMessage(chatRes.code, outLang, chatRes.detail);
  let stagedProposal = undefined;
  if (chatRes.ok && activeProject && isPhase3ProposalMode) {
    const parsedProp = parsePhase3ProposalResponse(
      flowCContent,
      activeProject,
      modeResult.mode as 'recommend_improvements' | 'optimize_project',
      outLang,
    );
    flowCContent = parsedProp.narrative;
    stagedProposal = parsedProp.proposal;
  }

  const consultFooter =
    chatRes.ok && activeProject
      ? stagedProposal
        ? tr(
            `\n\n---\n*Staged Proposal Only: No changes have been saved to "${activeProject.name}" yet. Review the before-and-after proposal below and click **Apply Changes** to approve.*`,
            `\n\n---\n*Proposal Bertahap (Staged): Belum ada perubahan yang disimpan ke "${activeProject.name}". Tinjau perbandingan sebelum-dan-sesudah di bawah lalu klik **Terapkan Perubahan** untuk menyetujui.*`,
          )
        : tr(
            `\n\n---\n*Note: This is a consultation-only response — no changes were saved to the "${activeProject.name}" project draft.*`,
            `\n\n---\n*Catatan: Respons ini bersifat konsultasi saja (consultation-only) — tidak ada perubahan yang disimpan ke draft proyek "${activeProject.name}".*`,
          )
      : '';

  const shownFlowCRefs = useActiveProjectInFlowC ? refs : refs.filter((r) => !r.isCrossCompany);

  return {
    ok: chatRes.ok,
    projectId: activeProject?.id,
    assistantMessage: {
      id: uid(),
      role: 'assistant',
      ts: new Date().toISOString(),
      content: chatRes.ok ? `${flowCContent}${consultFooter}` : flowCContent,
      proposedChangeSet: stagedProposal,
      tasks: tasks.map((t) => ({ ...t })),
      references: shownFlowCRefs.map((r) => ({ projectId: r.projectId, projectName: r.projectName, reason: r.reason })),
      knowledgeRefs: kbRes.citations.length ? kbRes.citations : undefined,
      perf: chatPerf,
    },
  };
}
