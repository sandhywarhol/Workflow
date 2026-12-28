/**
 * Presentation Generator v1 — Gemini-Only Planning, Content Generation, Revision & PPTX Export
 *
 * Uses ONLY the existing GeminiReasoningService (`gemini-2.5-flash`) and
 * existing centralized `assembleKnowledgeContext()`.
 * Strictly enforces Content Integrity: zero fabricated numbers, KPIs, approvals, or citations.
 */
import type { AiSettings, KnowledgeChunk, KnowledgeDoc, Lang, Project } from '../../types';
import { GeminiReasoningService } from '../services/geminiReasoningService';
import type { ChatMessage } from '../service';
import type { CompanyKnowledgeState } from '../companyKnowledge';
import { assemblePresentationSourceManifest } from './sourceManifest';
import { selectDynamicNarrativePlan } from './narrativeEngine';
import {
  buildSourceCoverageManifest,
  extractSourceInformationUnits,
  formatCoverageGuidanceForPrompt,
} from './coverageManifest';
import { resolveActiveDesignPreset } from './designPresets';
import { loadDesignPresetStore } from './designPresetStore';
import { attachWorkspaceVisualAssetsToPlan } from './visualAssetService';
import { runPresentationQualityControl } from './qualityControl';
import { runDesignReferenceFidelityQc } from './designFidelityQc';
import { validateAndSanitizePresentationPlan } from './validator';
import { buildPptxFromPlan, type CompanyLogoPptxAsset } from './pptxExporter';
import { getCompanyLogoDataUrlWithMeta } from '../../companyLogos/logoStorage';
import {
  getLatestPresentationForSession,
  loadPresentationsState,
  savePresentationsState,
  upsertPresentationRecord,
} from './storage';
import { upsertPresentationWorkspace } from './workspaceService';
import type {
  PresentationAttachmentSummary,
  PresentationPlan,
  PresentationRecord,
  PresentationWorkspace,
} from './types';

export type PresentationLlmCaller = (params: {
  requestId: string;
  messages: ChatMessage[];
  aiSettings: AiSettings;
}) => Promise<{ ok: boolean; text: string; error?: string }>;

const defaultLlmCaller: PresentationLlmCaller = async (p) => {
  const res = await GeminiReasoningService.reason({
    requestId: p.requestId,
    messages: p.messages,
    aiSettings: p.aiSettings,
    format: 'json',
    temperature: 0.3,
    numPredict: 8192,
    stream: false,
  });
  return { ok: res.ok, text: res.text || '', error: res.ok ? undefined : res.detail || res.code || 'Gemini request failed' };
};

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * Recognizes presentation-generation requests and (when a presentation exists in the session)
 * natural chat revision requests.
 */
export function detectPresentationIntent(
  instruction: string,
  hasExistingSessionPresentation = false,
): { matched: boolean; isRevision: boolean } {
  const lower = instruction.trim().toLowerCase();
  const explicitCreate =
    /\b((?:buat|buatkan|bikin|buatin|susun|susunkan|create|generate|make|build|prepare|draft)(?:\s+(?:saya|kan|a|an|me))?\s+(?:[\w-]+\s+){0,3}(?:presentasi|presentation|slide\s*deck|pitch\s*deck|powerpoint|pptx|deck\s+presentasi)|presentasi\s+(?:tentang|mengenai|untuk|evaluasi|manajemen|strategi|hasil)|presentation\s+(?:about|on|for|to\s+management))\b/i.test(
      lower,
    );

  if (explicitCreate) return { matched: true, isRevision: false };

  if (hasExistingSessionPresentation) {
    const explicitRevision =
      /\b(slide\s*\d+|gabungkan\s+slide|ringkas\s+slide|perpendek\s+slide|revisi\s+(?:presentasi|slide|deck)|ubah\s+(?:presentasi|slide|ke\s+bahasa)|translate\s+(?:the\s+)?(?:slides?|presentation|deck)|buat\s+lebih\s+cocok\s+untuk\s+(?:ceo|direksi|manajemen|board)|tambahkan\s+(?:slide|analisis)|merge\s+slides?|shorten\s+slide|make\s+it\s+more\s+executive|change\s+(?:language\s+)?to\s+(?:english|indonesian))\b/i.test(
        lower,
      );
    if (explicitRevision) return { matched: true, isRevision: true };
  }

  return { matched: false, isRevision: false };
}

export function detectRequestedPresentationLanguage(instruction: string, fallback: Lang): 'id' | 'en' {
  const lower = instruction.toLowerCase();
  if (/\b(in\s+english|bahasa\s+inggris|ke\s+inggris|to\s+english)\b/i.test(lower)) return 'en';
  if (/\b(in\s+indonesian|bahasa\s+indonesia|ke\s+indonesia|to\s+indonesian)\b/i.test(lower)) return 'id';
  // Detect English-dominant prompt
  if (/^\s*(create|make|generate|build|prepare|revise|merge|shorten|translate)\b/i.test(lower)) return 'en';
  return fallback === 'en' ? 'en' : 'id';
}

function parsePresentationJson(raw: string): PresentationPlan {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  const slice = first >= 0 && last > first ? candidate.slice(first, last + 1) : candidate;
  const sanitized = slice
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(sanitized) as PresentationPlan;
}

function buildPresentationSystemPrompt(lang: 'id' | 'en', isRevision: boolean, instruction: string): string {
  const isEn = lang === 'en';
  const slideNumMatch = instruction.match(/slide\s*(\d+)/i);
  const wantsShorten = /\b(ringkas|perpendek|pendekkan|padatkan|shorten|condense|concise|too\s+long|terlalu\s+panjang)\b/i.test(instruction);
  const revisionDirective = isRevision
    ? `9. REVISION MODE: Preserve all verified facts and numbers from the existing presentation plan and apply ONLY the requested revision cleanly.${
        slideNumMatch && wantsShorten
          ? ` SPECIFIC CONDENSATION REQUIREMENT: Significantly shorten Slide ${slideNumMatch[1]} (max 3–4 crisp bullets, <= 90 characters per bullet, remove repetition while keeping core facts).`
          : ''
      }`
    : '';

  return `You are the Presentation Planner & Executive Narrative Writer inside Creative Workflow.
Your job is to plan and generate complete, boardroom-ready, editable PowerPoint slide specifications grounded STRICTLY in the provided Source Materials.

MANDATORY CONTENT INTEGRITY RULES (ZERO FABRICATION):
1. NEVER fabricate financial figures, business performance, KPI results, historical data, approvals, project achievements, customer research, or citations.
2. Preserve exact governance distinctions in metadata (\`statusLabels\` and \`kpiCards[].status\`): verified, source_actual, source_reported_aggregate, needs_review, estimated, proposed, needs_confirmation, historical.
3. PROFESSIONAL BODY TEXT: Do NOT write raw snake_case tags like "[needs_review]", "[source_reported_aggregate]", "[source_actual]", or "[NEEDS_CONFIRMATION]" inside slide titles, bullets, or table cells. Put canonical status codes in \`statusLabels\` / \`kpiCards[].status\`, and express uncertainty in clean executive prose (e.g., ${
    isEn ? '"Needs Confirmation", "Needs Review", "Estimated"' : '"Perlu Konfirmasi", "Perlu Verifikasi", "Estimasi"'
  }). NEVER omit an uncertainty or missing-data disclosure.
4. ANTI-DOUBLE-COUNTING FINANCIAL RULE: NEVER sum aggregate/combined records with individual brand/shop component records for the same period. Always keep shop components and combined totals clearly distinct.
5. Do NOT force a fixed slide count — choose the logical number of slides (typically 6 to 10) based on the user's request and available material.
6. MANAGEMENT NARRATIVE & EXECUTIVE STORYLINE:
   - Preserve the user's requested objective (do not force a non-management deck into a management report).
   - For management/business performance presentations, prioritize:
     (1) Key business findings,
     (2) Performance interpretation (what moved and why, strictly from evidence),
     (3) Business implications (why it matters),
     (4) Operational constraints & data gaps,
     (5) Decisions or actions required from management.
   - Every content slide must carry ONE clear key message (not a mere document summary), relevant supporting facts, and a concise "why it matters" implication.
   - Clearly distinguish Source Facts, Analysis/Interpretation, Hypotheses, and Proposed Recommendations.
7. VISUAL DISCIPLINE, SCANNABILITY & MINIMALIST ICONS:
   - Max 4–5 crisp bullets per slide (<= 135 chars per bullet) so text wraps cleanly without crowding.
   - Choose the best visual layout for each slide's content (AVOID repeating the same layout on 3+ consecutive slides):
     * "kpi_cards": key numeric snapshots (2–4 cards with optional semantic \`icon\`).
     * "big_metric_focus": single headline KPI or breakthrough metric with right-side narrative explanation (\`bigMetric\`).
     * "asymmetric_editorial": editorial pull-thesis on the left + structured supporting narrative on the right.
     * "minimal_statement": decisive strategic statement or executive conclusion with generous negative space.
     * "timeline": chronological milestones or phased roadmap along a horizontal track (\`processSteps\`).
     * "comparison_matrix": side-by-side structured comparison table (\`table\`).
     * "split_visual": structured narrative on the left + visual/highlight frame on the right.
     * "category_grid": brand portfolios, shop portfolios, product lines, or strategic pillars (2–6 cards with optional \`icon\`).
     * "info_cards": operational constraints, risks, or strategic priorities (2–4 cards with optional \`icon\`).
     * "process": sequential workflows, campaign stages, or action roadmaps (3–5 steps with optional \`icon\`).
     * "table": structured financial breakdowns or multi-month comparisons (OMIT icons on dense financial tables).
     * "chart": real numeric trend or share data directly present in sources (\`bar | line | pie | doughnut\`) — never invent chart values.
     * "two_column": clear side-by-side comparisons.
   - OPTIONAL SEMANTIC ICONS: You may suggest an optional \`icon\` ID ONLY from this curated list when it genuinely improves scannability: wallet, bar-chart, trending-up, target, receipt, calculator, coins, megaphone, search, lightbulb, message-circle, share-2, camera, video, palette, image, pen-tool, layers, clapperboard, workflow, calendar, clock, package, truck, settings, clipboard-check, alert-triangle, monitor, database, globe, smartphone, users, user-check, briefcase, building-2.
   - NEVER use emojis, NEVER invent icon names outside that list, and NEVER add icons to dense tables or every bullet. Omit \`icon\` when no strong semantic match exists.
   - Keep table cells concise (<= 75 chars per cell) and max 4–5 columns.
8. Include a concise "sourceNote" on data-bearing slides referencing the actual source document name.
   Write ALL slide text in ${isEn ? 'English' : 'Bahasa Indonesia'}.
${revisionDirective}

Return ONLY valid JSON matching this exact schema (no markdown fences, no extra prose):
{
  "title": "string",
  "subtitle": "string",
  "objective": "string",
  "audience": "string",
  "language": "${lang}",
  "mainNarrative": "string",
  "slides": [
    {
      "slideNumber": 1,
      "layout": "title|executive_summary|bullets|two_column|table|chart|kpi_cards|big_metric_focus|asymmetric_editorial|timeline|comparison_matrix|split_visual|minimal_statement|info_cards|process|category_grid|conclusion",
      "title": "string",
      "subtitle": "optional string (for title slide)",
      "icon": "optional curated icon ID (omit on tables or when unmatched)",
      "keyMessage": "concise executive takeaway stating what happened AND why it matters",
      "bullets": ["optional 3-5 concise bullets (<= 135 chars each)"],
      "leftColumn": { "heading": "optional", "items": ["..."] },
      "rightColumn": { "heading": "optional", "items": ["..."] },
      "table": { "headers": ["Col 1", "Col 2"], "rows": [["val", "val"]] },
      "chart": { "type": "bar|line|pie|doughnut", "title": "Chart Title", "categories": ["Sep", "Oct"], "series": [{ "name": "Series", "values": [10, 20] }] },
      "bigMetric": { "value": "Rp18.66M", "label": "October Combined Revenue", "context": "Why this metric matters", "supportingPoints": ["Key driver 1", "Key driver 2"] },
      "kpiCards": [{ "label": "Metric", "value": "Rp18.66M", "status": "source_reported_aggregate", "note": "Oct 2026 combined (BM + BD)", "icon": "coins" }],
      "infoCards": [{ "heading": "Constraint", "description": "Short explanation", "icon": "clock", "status": "needs_review" }],
      "processSteps": [{ "stepNumber": 1, "title": "Stage", "description": "Short action", "icon": "workflow" }],
      "categoryItems": [{ "heading": "Brand/Category", "description": "Positioning & pricing", "icon": "layers", "status": "needs_review" }],
      "sourceNote": "Source document name",
      "statusLabels": ["needs_review", "source_actual"],
      "visualTreatment": "brief note on layout intent"
    }
  ],
  "missingInformation": ["Explicit list of missing or unconfirmed items"],
  "sourceReferences": ["List of actual source documents used"]
}`;
}

export interface GeneratePresentationParams {
  instruction: string;
  sessionId?: string;
  companyId?: string;
  activeProject?: Project | null;
  companyKnowledge?: CompanyKnowledgeState;
  professionalDocs: KnowledgeDoc[];
  professionalChunks: KnowledgeChunk[];
  aiSettings: AiSettings;
  appLang: Lang;
  extraUploadedTexts?: Array<{ name: string; text: string }>;
  existingPresentation?: PresentationRecord;
  /** Optional isolated Presentation Workspace enforcing strict per-presentation document isolation */
  workspace?: PresentationWorkspace;
  /** Optional Design Style overrides when invoked directly without a workspace */
  designPresetId?: string;
  customPresets?: import('./types').DesignPresetSpec[];
  llmCall?: PresentationLlmCaller;
  skipPersist?: boolean;
}

export interface GeneratePresentationResult {
  ok: boolean;
  record?: PresentationRecord;
  summary?: PresentationAttachmentSummary;
  chatMessage: string;
  error?: string;
}

export async function generateOrRevisePresentation(
  params: GeneratePresentationParams,
): Promise<GeneratePresentationResult> {
  const caller = params.llmCall ?? defaultLlmCaller;
  const storeState = params.skipPersist ? undefined : await loadPresentationsState();
  const ws = params.workspace;
  const activeCompanyScope = ws
    ? ws.companyId || ws.selectedCompanyId || params.companyId
    : params.companyId;
  const scopedActiveProject =
    params.activeProject &&
    (!activeCompanyScope ||
      !params.activeProject.companyId ||
      params.activeProject.companyId === activeCompanyScope)
      ? params.activeProject
      : null;

  const candidateExisting =
    params.existingPresentation ??
    (ws
      ? storeState?.presentations.find(
          (p) => p.id === ws.latestPresentationId || p.id === ws.presentationId,
        )
      : storeState
        ? getLatestPresentationForSession(storeState, params.sessionId, activeCompanyScope)
        : undefined);
  const existing =
    candidateExisting &&
    (!activeCompanyScope ||
      !candidateExisting.companyId ||
      candidateExisting.companyId === activeCompanyScope)
      ? candidateExisting
      : undefined;

  const intentInfo = detectPresentationIntent(params.instruction, Boolean(existing));
  const isRevision = Boolean(existing && (ws ? ws.latestRevision > 0 : intentInfo.isRevision));
  const targetLang = ws
    ? ws.language
    : detectRequestedPresentationLanguage(
        params.instruction,
        isRevision && existing ? existing.language : params.appLang,
      );

  // 1. Assemble Source Manifest (strictly isolated to workspace & active company!)
  const sourceBundle = await assemblePresentationSourceManifest({
    instruction: params.instruction,
    companyId: ws ? (ws.includeCompanyKnowledge ? ws.selectedCompanyId || ws.companyId : undefined) : activeCompanyScope,
    activeProject: ws
      ? ws.selectedProjectId && scopedActiveProject?.id === ws.selectedProjectId
        ? scopedActiveProject
        : null
      : scopedActiveProject,
    companyKnowledge: ws ? (ws.includeCompanyKnowledge ? params.companyKnowledge : undefined) : params.companyKnowledge,
    professionalDocs: params.professionalDocs,
    professionalChunks: params.professionalChunks,
    aiSettings: params.aiSettings,
    extraUploadedTexts: params.extraUploadedTexts,
    workspace: ws,
  });

  // 1b. Content Intelligence: extract source information units & select dynamic narrative structure
  const sourceUnits = extractSourceInformationUnits(sourceBundle.manifest);
  const narrativePlan = selectDynamicNarrativePlan({
    instruction: params.instruction,
    objective: ws?.objective,
    audience: ws?.audience,
    units: sourceUnits,
    lang: targetLang,
  });
  const coverageGuidance = formatCoverageGuidanceForPrompt(sourceUnits);

  // 1c. Design System Resolution (strictly separated from Content Sources)
  const customPresets =
    params.customPresets ?? (params.skipPersist ? [] : (await loadDesignPresetStore()).presets);
  const resolvedDesign = resolveActiveDesignPreset({
    designPresetId: ws?.designPresetId || params.designPresetId,
    customPresetId: ws?.customPresetId,
    customPresets,
    designReference: ws?.designReference,
    coverArchetype: ws?.coverArchetype,
    designFreedom: ws?.designFreedom,
  });

  // 2. Plan & generate slide content via Gemini (1 bounded JSON repair retry)
  const userContentParts: string[] = [
    `USER REQUEST:\n${params.instruction}`,
    `TARGET LANGUAGE: ${targetLang === 'en' ? 'English' : 'Bahasa Indonesia'}`,
    `ACTIVE VISUAL DESIGN SYSTEM:\nPreset: ${resolvedDesign.preset.name} (${resolvedDesign.preset.category})\nCover Archetype: ${resolvedDesign.coverArchetype}\nTypography: ${resolvedDesign.preset.typography.headingFont} / ${resolvedDesign.preset.typography.bodyFont}\nLayout Variety Rule: Avoid repeating the exact same content layout on consecutive slides; match each slide's layout to its information type.`,
    `DYNAMIC NARRATIVE STRUCTURE (${narrativePlan.patternId} — ${narrativePlan.label}):\nPresentation Type: ${narrativePlan.presentationType}\nRationale: ${narrativePlan.rationale}\nRecommended logical flow:\n${narrativePlan.recommendedStages.map((s) => `- ${s}`).join('\n')}\nAdapt slide count and titles naturally to the available source facts (do not force empty slides).`,
  ];
  if (coverageGuidance) {
    userContentParts.push(coverageGuidance);
  }
  if (ws) {
    const wsMeta = [
      ws.title ? `Presentation Title: ${ws.title}` : '',
      ws.objective ? `Objective: ${ws.objective}` : '',
      ws.audience ? `Target Audience: ${ws.audience}` : '',
      ws.instructions ? `Additional Context: ${ws.instructions}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    if (wsMeta) userContentParts.push(`PRESENTATION WORKSPACE CONFIGURATION:\n${wsMeta}`);
  }
  if (isRevision && existing) {
    userContentParts.push(`EXISTING PRESENTATION PLAN (REVISION #${existing.revision}):\n${JSON.stringify(existing.plan)}`);
  }
  userContentParts.push(
    sourceBundle.promptContextBlock
      ? `AVAILABLE AUTHORITATIVE SOURCE MATERIALS:\n${sourceBundle.promptContextBlock}`
      : 'AVAILABLE SOURCE MATERIALS: None recorded yet. Explicitly mark missing business data as "Data not available" or "Needs confirmation" without inventing facts.',
  );

  const messages: ChatMessage[] = [
    { role: 'system', content: buildPresentationSystemPrompt(targetLang, isRevision, params.instruction) },
    { role: 'user', content: userContentParts.join('\n\n') },
  ];

  const res1 = await caller({ requestId: `pptx-${uid().slice(0, 8)}`, messages, aiSettings: params.aiSettings });
  if (!res1.ok) {
    return { ok: false, error: res1.error, chatMessage: `Gagal menyusun presentasi: ${res1.error}` };
  }

  let rawPlan: PresentationPlan | null = null;
  let parseErr = '';
  try {
    rawPlan = parsePresentationJson(res1.text);
  } catch (err) {
    parseErr = err instanceof Error ? err.message : String(err);
  }

  if (!rawPlan || !Array.isArray(rawPlan.slides) || rawPlan.slides.length < 2) {
    const repairRes = await caller({
      requestId: `pptx-rep-${uid().slice(0, 6)}`,
      messages: [
        ...messages,
        { role: 'assistant', content: res1.text.slice(0, 6000) },
        {
          role: 'user',
          content: `Previous JSON failed validation (${parseErr || 'need >=2 slides'}). Return ONLY a valid JSON PresentationPlan object matching the schema.`,
        },
      ],
      aiSettings: params.aiSettings,
    });
    if (!repairRes.ok) {
      return { ok: false, error: repairRes.error, chatMessage: `Gagal memperbaiki JSON presentasi: ${repairRes.error}` };
    }
    try {
      rawPlan = parsePresentationJson(repairRes.text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg, chatMessage: `Format JSON presentasi tidak valid: ${msg}` };
    }
  }

  // 3. Workflow Core deterministic validation & overflow sanitization
  const mergedMissing = Array.from(
    new Set([...(rawPlan.missingInformation || []), ...sourceBundle.missingInformation]),
  );
  const { plan, validation } = validateAndSanitizePresentationPlan(
    {
      ...rawPlan,
      language: targetLang,
      missingInformation: mergedMissing,
      narrativePattern: rawPlan.narrativePattern || narrativePlan.patternId,
      designPresetId: resolvedDesign.preset.id,
      designPresetName: resolvedDesign.preset.name,
      coverArchetype: resolvedDesign.coverArchetype,
      designReferenceName: ws?.designReference?.fileName,
    },
    sourceBundle.manifest,
  );
  if (!validation.valid) {
    return {
      ok: false,
      error: validation.errors.join('; '),
      chatMessage: `Validasi presentasi gagal: ${validation.errors.join('; ')}`,
    };
  }

  // 3b. Deterministic Source Coverage Manifest & Numeric Fidelity Verification
  const coverageManifest = buildSourceCoverageManifest(sourceUnits, plan);
  if (coverageManifest.numericValidationWarnings.length > 0) {
    validation.warnings.push(...coverageManifest.numericValidationWarnings.slice(0, 5));
  }
  if (coverageManifest.missingCriticalCount > 0) {
    validation.warnings.push(
      `Source coverage: ${coverageManifest.missingCriticalCount} critical information unit(s) were not assigned to slides.`,
    );
  }

  // 3c. Attach verified per-workspace visual assets (strict isolation + authenticity guardrails)
  const assetAttached = attachWorkspaceVisualAssetsToPlan(plan, ws?.visualAssets, ws?.presentationId);
  const finalPlan = assetAttached.plan;
  if (assetAttached.warnings.length > 0) {
    validation.warnings.push(...assetAttached.warnings);
  }

  // 4. Generate real, editable PowerPoint (.pptx) via PptxGenJS + High-Fidelity Reference Reconstruction (when active)
  if (ws?.transition) {
    finalPlan.transition = ws.transition;
  }
  const nextRevision = isRevision && existing ? existing.revision + 1 : 1;
  const activeRefProfile = ws?.designReference?.profile || resolvedDesign.preset.referenceProfile;
  const activeRefFidelity = ws?.referenceFidelity || activeRefProfile?.referenceFidelity || 'high';

  const logoCompanyId = ws?.companyId || ws?.selectedCompanyId || params.companyId;
  let companyLogo: CompanyLogoPptxAsset | undefined;
  if (logoCompanyId) {
    try {
      const logoAsset = await getCompanyLogoDataUrlWithMeta(logoCompanyId);
      if (logoAsset?.dataUrl) {
        companyLogo = {
          dataUrl: logoAsset.dataUrl,
          width: logoAsset.width,
          height: logoAsset.height,
        };
      }
    } catch {
      // Non-fatal: deck still builds cleanly without company logo
    }
  }

  const initialBuilt = await buildPptxFromPlan(finalPlan, {
    revision: nextRevision,
    designPreset: resolvedDesign.preset,
    coverArchetype: resolvedDesign.coverArchetype,
    referenceProfile: activeRefProfile,
    referenceFidelity: activeRefFidelity,
    transition: ws?.transition,
    companyLogo,
  });

  // 4b. Automated Quality Control Pipeline (bounded max 2 passes, fact-preserving)
  const qc = await runPresentationQualityControl({
    plan: finalPlan,
    built: initialBuilt,
    coverageManifest,
    revision: nextRevision,
    designPreset: resolvedDesign.preset,
    coverArchetype: resolvedDesign.coverArchetype,
    referenceProfile: activeRefProfile,
    referenceFidelity: activeRefFidelity,
    companyLogo,
  });
  const checkedPlan = qc.plan;
  const built = qc.built;
  const qualityReport = qc.report;
  validation.layoutAudit = built.layoutAudit;
  if (!built.layoutAudit.passed) {
    validation.warnings.push(
      `Layout bounds audit detected ${built.layoutAudit.violations.length} violation(s).`,
    );
  }

  // 4c. Dedicated Design Reference Fidelity QC (when a Design Reference Profile was used)
  const designFidelityReport = activeRefProfile
    ? await runDesignReferenceFidelityQc({
        pptxBase64: built.base64,
        profile: activeRefProfile,
        fidelityMode: activeRefFidelity,
        traces: built.reconstructionTraces || [],
        layoutAudit: built.layoutAudit,
        referenceTextFingerprints: ws?.designReference?.referenceTextFingerprints,
        newSourceText: sourceBundle.promptContextBlock,
      })
    : undefined;

  // 5. Save locally via Electron IPC (version-safe, never overwrites previous revision)
  let outputFilePath: string | undefined;
  let sizeBytes = built.sizeBytes;
  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as {
          workflowPresentations?: {
            saveFile: (p: { fileName: string; base64: string }) => Promise<{ ok: boolean; filePath?: string; sizeBytes?: number; error?: string }>;
          };
        }).workflowPresentations
      : undefined;

  if (bridge?.saveFile) {
    const saved = await bridge.saveFile({ fileName: built.fileName, base64: built.base64 });
    if (saved.ok && saved.filePath) {
      outputFilePath = saved.filePath;
      if (saved.sizeBytes) sizeBytes = saved.sizeBytes;
    }
  }

  const now = new Date().toISOString();
  const record: PresentationRecord = {
    id: ws ? ws.presentationId : isRevision && existing ? existing.id : uid(),
    title: plan.title,
    description: plan.mainNarrative || plan.objective,
    createdAt: isRevision && existing ? existing.createdAt : now,
    updatedAt: now,
    companyId: ws
      ? ws.companyId || ws.selectedCompanyId || params.companyId
      : activeCompanyScope ?? scopedActiveProject?.companyId,
    projectId: ws ? (scopedActiveProject?.id ?? ws.selectedProjectId) : scopedActiveProject?.id,
    sessionId: params.sessionId,
    language: plan.language,
    status: 'generated',
    revision: nextRevision,
    slideCount: plan.slides.length,
    outputFilePath,
    fileName: built.fileName,
    sizeBytes,
    pptxBase64: outputFilePath ? undefined : built.base64,
    sourcesUsed: sourceBundle.manifest,
    missingInformation: plan.missingInformation,
    coverageManifest,
    narrativePlan,
    designPresetId: resolvedDesign.preset.id,
    designPresetName: resolvedDesign.preset.name,
    coverArchetype: resolvedDesign.coverArchetype,
    designReferenceName: ws?.designReference?.fileName,
    qualityReport,
    designFidelityReport,
    plan: checkedPlan,
    previousVersions: isRevision && existing ? existing.previousVersions : [],
    validation,
  };

  let persistedRecord = record;
  if (!params.skipPersist && storeState) {
    let nextState = upsertPresentationRecord(storeState, record, params.instruction);
    if (ws) {
      nextState = upsertPresentationWorkspace(nextState, {
        ...ws,
        title: ws.title || record.title,
        latestRevision: nextState.presentations.find((p) => p.id === record.id)?.revision || record.revision,
        latestPresentationId: record.id,
      });
    }
    await savePresentationsState(nextState);
    persistedRecord = nextState.presentations.find((p) => p.id === record.id) || record;
  }

  const summary: PresentationAttachmentSummary = {
    presentationId: persistedRecord.id,
    title: persistedRecord.title,
    description: persistedRecord.description,
    slideCount: persistedRecord.slideCount,
    revision: persistedRecord.revision,
    language: persistedRecord.language,
    fileName: persistedRecord.fileName,
    outputFilePath: persistedRecord.outputFilePath,
    sizeBytes: persistedRecord.sizeBytes,
    sourcesUsed: sourceBundle.manifest.map((s) => ({
      name: s.sourceName,
      type: s.sourceType,
      status: s.verificationStatus,
    })),
    missingInformation: persistedRecord.missingInformation,
    slideOutline: persistedRecord.plan.slides.map((s) => ({
      slideNumber: s.slideNumber,
      title: s.title,
      layout: s.layout,
    })),
    validationWarnings: validation.warnings,
  };

  const isEn = targetLang === 'en';
  const sourceListText =
    summary.sourcesUsed.length > 0
      ? summary.sourcesUsed.map((s) => `- ${s.name} (${s.type} · ${s.status})`).join('\n')
      : isEn
        ? '- None (generated from prompt with missing-data labels)'
        : '- Tidak ada dokumen sumber (disusun dari prompt dengan penandaan data belum tersedia)';

  const missingBlock =
    summary.missingInformation.length > 0
      ? `\n\n**${isEn ? 'Important Limitations / Missing Information' : 'Keterbatasan & Informasi yang Belum Tersedia'}:**\n${summary.missingInformation
          .slice(0, 5)
          .map((m) => `- ${m}`)
          .join('\n')}`
      : '';

  const chatMessage = isEn
    ? `**Presentation ${isRevision ? `Revised (v${summary.revision})` : 'Generated'}: ${summary.title}**\n\n${summary.description}\n\n- **Slides:** ${summary.slideCount} editable widescreen (16:9) slides\n- **File:** \`${summary.fileName}\`${summary.outputFilePath ? ` (saved locally)` : ''}\n\n**Sources Used:**\n${sourceListText}${missingBlock}\n\nYou can open or export the editable \`.pptx\` below, or ask me to revise specific slides in chat.`
    : `**Presentasi ${isRevision ? `Berhasil Direvisi (v${summary.revision})` : 'Berhasil Dibuat'}: ${summary.title}**\n\n${summary.description}\n\n- **Jumlah Slide:** ${summary.slideCount} slide editable widescreen (16:9)\n- **File:** \`${summary.fileName}\`${summary.outputFilePath ? ` (tersimpan lokal)` : ''}\n\n**Sumber yang Digunakan:**\n${sourceListText}${missingBlock}\n\nAnda dapat membuka atau mengekspor file \`.pptx\` yang dapat diedit di bawah ini, atau meminta revisi slide langsung melalui chat.`;

  return { ok: true, record: persistedRecord, summary, chatMessage };
}
