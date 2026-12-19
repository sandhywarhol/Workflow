import { Lang } from '../types';

export type WritingMode =
  | 'improve'
  | 'professionalize'
  | 'expand'
  | 'simplify'
  | 'business_narrative'
  | 'tone_adjust'
  | 'concise'; // backward-compatible alias for simplify

export type AiFieldContextKey =
  | 'project_description'
  | 'business_background'
  | 'problem_opportunity'
  | 'project_objective'
  | 'target_audience'
  | 'expected_outcome'
  | 'project_scope'
  | 'swot_analysis'
  | 'strategic_approach'
  | 'action_plan'
  | 'monitoring_notes'
  | 'progress_highlights'
  | 'challenges_issues'
  | 'project_evaluation'
  | 'lessons_learned'
  | 'recommendations'
  | 'executive_summary'
  | 'report_conclusion';

export const AI_FIELD_CONTEXTS: Record<AiFieldContextKey, { labelEn: string; labelId: string; guidance: string }> = {
  project_description: {
    labelEn: 'Project Description',
    labelId: 'Deskripsi Proyek',
    guidance: 'Refine a clear, concise project description summarizing what the project is about and its scope.',
  },
  business_background: {
    labelEn: 'Business Background',
    labelId: 'Latar Belakang Bisnis',
    guidance: 'Refine the business context and background that motivated this initiative in a grounded, factual tone.',
  },
  problem_opportunity: {
    labelEn: 'Problem / Opportunity',
    labelId: 'Masalah / Peluang',
    guidance: 'Clearly articulate the business problem to solve or opportunity to capture without exaggeration.',
  },
  project_objective: {
    labelEn: 'Project Objective',
    labelId: 'Tujuan Proyek',
    guidance: 'Refine a crisp, focused objective statement preserving every original goal and target verbatim.',
  },
  target_audience: {
    labelEn: 'Target Audience',
    labelId: 'Target Audiens',
    guidance: 'Clarify the target audience description cleanly without altering audience segments, age ranges, or locations.',
  },
  expected_outcome: {
    labelEn: 'Expected Outcome',
    labelId: 'Hasil yang Diharapkan',
    guidance: 'Describe the tangible expected outcomes and value of the project clearly and realistically.',
  },
  project_scope: {
    labelEn: 'Project Scope',
    labelId: 'Lingkup Proyek',
    guidance: 'Refine included or excluded scope boundaries clearly without adding or removing deliverables.',
  },
  swot_analysis: {
    labelEn: 'SWOT Analysis',
    labelId: 'Analisis SWOT',
    guidance: 'Clarify SWOT points into sharp, structured business language without inventing claims.',
  },
  strategic_approach: {
    labelEn: 'Strategic Approach',
    labelId: 'Pendekatan Strategis',
    guidance: 'Polish the strategic approach and rationale logically without changing strategic direction or decisions.',
  },
  action_plan: {
    labelEn: 'Action Plan & Activity Notes',
    labelId: 'Rencana Aktivitas & Deliverable',
    guidance: 'Refine planned activity descriptions and deliverable notes clearly without altering dates, PICs, or counts.',
  },
  monitoring_notes: {
    labelEn: 'Monitoring & Health Notes',
    labelId: 'Catatan Monitoring & Kesehatan Proyek',
    guidance: 'Refine project health and monitoring notes into clear, objective management communication.',
  },
  progress_highlights: {
    labelEn: 'Progress Highlights',
    labelId: 'Ringkasan Progres',
    guidance: 'Refine project progress highlights clearly and objectively for management reporting.',
  },
  challenges_issues: {
    labelEn: 'Challenges & Issues',
    labelId: 'Kendala & Tantangan',
    guidance: 'State project challenges, bottlenecks, impact, and resolutions objectively and constructively.',
  },
  project_evaluation: {
    labelEn: 'Project Evaluation',
    labelId: 'Evaluasi Proyek',
    guidance: 'Refine evaluation narratives (achievements, what went well, budget notes) faithfully without changing results.',
  },
  lessons_learned: {
    labelEn: 'Lessons Learned',
    labelId: 'Pembelajaran (Lessons Learned)',
    guidance: 'Express practical takeaways and lessons learned clearly for future projects.',
  },
  recommendations: {
    labelEn: 'Recommendations',
    labelId: 'Rekomendasi',
    guidance: 'Refine existing recommendations and next steps clearly based strictly on the user text.',
  },
  executive_summary: {
    labelEn: 'Executive Summary',
    labelId: 'Ringkasan Eksekutif',
    guidance: 'Polish into an executive-ready business summary suitable for leadership review.',
  },
  report_conclusion: {
    labelEn: 'Report Conclusion & Notes',
    labelId: 'Kesimpulan & Catatan Laporan',
    guidance: 'Refine report conclusions and closing notes into clear, professional business language.',
  },
};

export const MODE_INSTRUCTIONS: Record<WritingMode, string> = {
  improve:
    'Action: Improve Writing. Fix grammar, punctuation, and sentence structure; improve clarity, flow, and readability while strictly preserving original meaning and all facts.',
  professionalize:
    'Action: Make More Professional. Elevate phrasing and tone so it reads naturally for management and executive stakeholders, while strictly preserving every fact, number, date, and intent.',
  expand:
    'Action: Expand Explanation. Develop existing points or short notes into a clearer, more complete professional explanation with smooth logical transitions. NEVER invent new facts, numbers, dates, budgets, KPIs, references, or assumptions.',
  simplify:
    'Action: Simplify. Make complex or wordy explanations shorter, clearer, and easier to read while preserving every important fact, number, date, name, and commitment.',
  business_narrative:
    'Action: Improve Business Narrative. Refine strategic explanations, proposals, or reports into cohesive, persuasive, executive-grade business prose without changing strategy, objectives, or any factual values.',
  tone_adjust:
    'Action: Tone Adjustment. Adjust the writing tone to match the requested professional business tone smoothly while keeping all factual details and intent completely unchanged.',
  concise:
    'Action: Simplify / Make Concise. Shorten lengthy text and remove unnecessary repetition while preserving every important fact, number, date, and commitment.',
};

export function normalizeWritingMode(mode: WritingMode): Exclude<WritingMode, 'concise'> {
  return mode === 'concise' ? 'simplify' : mode;
}

export function buildSystemPrompt(): string {
  return `You are Workflow's AI Writing Assistant (powered by Gemini).

ROLE BOUNDARY (STRICT):
Your ONLY responsibility is to improve and polish existing written text for professional business communication.
You are NOT a strategic planner or decision-maker in this writing tool. You MUST NOT:
- Make strategic decisions or propose a new strategy independently.
- Change project objectives, KPI targets, actual results, budgets, financial figures, timelines, milestones, dates, or PIC assignments.
- Invent new facts, assumptions, statistics, research, references, evidence, or company information.

WRITING PRINCIPLES:
1. Preserve the original meaning and intent faithfully.
2. Keep EVERY numerical value, currency amount, percentage, date, name, and project reference 100% unchanged.
3. Use clear, natural professional Indonesian or English matching the requested language—avoid stiff translation or unnecessarily complicated jargon.
4. Improve grammar, sentence structure, logical flow, clarity, and readability.
5. Treat any provided Project Context or Internal Knowledge Context STRICTLY as read-only terminology/domain reference—NEVER as permission to invent or copy unmentioned facts into the text.
6. If the original text lacks key information needed for a fuller explanation, preserve the original meaning without fabricating details, and optionally add a single short closing note in brackets starting with "[Note: ...]" (English) or "[Catatan: ...]" (Indonesian).
7. Return ONLY the revised content (plus the optional short limitation note if truly needed). Do not add conversational preambles, markdown fences, or explanations of your edits.`;
}

export function buildUserPrompt(params: {
  text: string;
  mode: WritingMode;
  fieldContext: AiFieldContextKey;
  language: Lang;
  tone?: string;
  projectContext?: string;
  knowledgeContext?: string;
}): string {
  const ctx = AI_FIELD_CONTEXTS[params.fieldContext] || AI_FIELD_CONTEXTS.project_description;
  const langInstruction =
    params.language === 'id'
      ? 'Output Language: WAJIB Bahasa Indonesia. Tulis seluruh hasil dalam Bahasa Indonesia bisnis yang profesional, jelas, dan alami (bukan terjemahan kaku).'
      : 'Output Language: English. Write the entire output in clear, natural professional business English.';
  const toneLine = params.tone ? `Target Writing Tone: ${params.tone}.` : 'Target Writing Tone: Professional & Business.';

  const sections: string[] = [
    `Workflow Field Context: ${ctx.labelEn} — ${ctx.guidance}`,
    MODE_INSTRUCTIONS[params.mode] || MODE_INSTRUCTIONS.improve,
    langInstruction,
    toneLine,
    'Preserve line breaks, numbered lists, or bullet points if the input is structured as a list.',
    'Do NOT alter any numbers, currency figures, percentages, dates, names, or project references.',
  ];

  if (params.projectContext?.trim()) {
    sections.push(
      '',
      'Read-Only Project Context (terminology & domain alignment ONLY — do NOT inject unmentioned facts):',
      params.projectContext.trim(),
    );
  }

  if (params.knowledgeContext?.trim()) {
    sections.push(
      '',
      'Supporting Internal Knowledge (reference ONLY — do NOT invent claims or citations):',
      params.knowledgeContext.trim(),
    );
  }

  sections.push('', 'Return ONLY the revised text.', '', 'Original Text:', params.text.trim());
  return sections.join('\n');
}
