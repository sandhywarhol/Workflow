import { AiFieldContextKey } from '../prompts';

export type WorkflowFormModuleId =
  | 'project_core'
  | 'assessment'
  | 'proposal'
  | 'monitoring'
  | 'evaluation'
  | 'final_report';

export type FieldDataType =
  | 'text'
  | 'narrative'
  | 'enum'
  | 'date'
  | 'number'
  | 'kpi_array'
  | 'activity_array'
  | 'milestone_array'
  | 'budget_array'
  | 'challenge_array';

/**
 * Pipeline ownership of a field:
 * - `narrative_ollama`: Gemini prepares full substantive content; Ollama refines writing/formatting;
 *   Workflow Core validates integrity and populates the form field.
 * - `structured_core`: Gemini prepares structured value; BYPASSES Ollama completely;
 *   Workflow Core validates type/constraints and applies directly.
 */
export type FieldPipelineRole = 'narrative_ollama' | 'structured_core';

export interface FormFieldSchema {
  id: string;
  module: WorkflowFormModuleId;
  section: string;
  labelEn: string;
  labelId: string;
  description: string;
  required: boolean;
  dataType: FieldDataType;
  pipelineRole: FieldPipelineRole;
  allowedValues?: string[];
  constraints?: string;
  relationships?: string[];
  aiFieldContext?: AiFieldContextKey;
  /** Optional legacy JSON key alias for backward-compatible normalization */
  legacyKey?: string;
  /** For array fields containing nested narrative subfields that Ollama may polish */
  nestedNarrativeKeys?: string[];
}

export interface FormModuleSchema {
  id: WorkflowFormModuleId;
  titleEn: string;
  titleId: string;
  sourceFile: string;
  sections: string[];
  fields: FormFieldSchema[];
}

export const WORKFLOW_FORM_SCHEMAS: Record<WorkflowFormModuleId, FormModuleSchema> = {
  project_core: {
    id: 'project_core',
    titleEn: 'Project Registration (Core)',
    titleId: 'Registrasi Proyek (Core)',
    sourceFile: 'src/pages/Projects.tsx (CreateProject)',
    sections: ['Project Identity', 'Project Brief'],
    fields: [
      {
        id: 'core.name',
        module: 'project_core',
        section: 'Project Identity',
        labelEn: 'Project Name',
        labelId: 'Nama Proyek',
        description: 'Official concise title identifying the project.',
        required: true,
        dataType: 'text',
        pipelineRole: 'structured_core',
        constraints: 'Non-empty string, concise title (<= 140 chars).',
        relationships: ['Matches canonical proposal.facts.projectTitle'],
        legacyKey: 'projectName',
      },
      {
        id: 'core.department',
        module: 'project_core',
        section: 'Project Identity',
        labelEn: 'Department',
        labelId: 'Departemen',
        description: 'Owning department or division responsible for the project.',
        required: true,
        dataType: 'text',
        pipelineRole: 'structured_core',
        constraints: 'Non-empty department name (e.g., Creative Marketing, Brand).',
        legacyKey: 'department',
      },
      {
        id: 'core.owner',
        module: 'project_core',
        section: 'Project Identity',
        labelEn: 'Project Owner',
        labelId: 'Pemilik Proyek',
        description: 'Person or role accountable for the project.',
        required: true,
        dataType: 'text',
        pipelineRole: 'structured_core',
        constraints: 'Use user-provided owner or mark status=requires_user_input (never fabricate personal names).',
        relationships: ['Matches canonical proposal.facts.projectOwner'],
        legacyKey: 'owner',
      },
      {
        id: 'core.priority',
        module: 'project_core',
        section: 'Project Identity',
        labelEn: 'Priority',
        labelId: 'Prioritas',
        description: 'Business urgency level of the project.',
        required: true,
        dataType: 'enum',
        pipelineRole: 'structured_core',
        allowedValues: ['Low', 'Medium', 'High'],
        constraints: 'Must be exactly one of: Low, Medium, High.',
        legacyKey: 'priority',
      },
      {
        id: 'core.origin',
        module: 'project_core',
        section: 'Project Identity',
        labelEn: 'Project Origin',
        labelId: 'Asal Proyek',
        description: 'Whether the project is assigned from management/client or an internal initiative.',
        required: false,
        dataType: 'enum',
        pipelineRole: 'structured_core',
        allowedValues: ['assigned', 'self'],
        constraints: 'One of: assigned, self.',
        legacyKey: 'origin',
      },
      {
        id: 'core.description',
        module: 'project_core',
        section: 'Project Brief',
        labelEn: 'Initial Description',
        labelId: 'Deskripsi Awal',
        description: 'Clear executive overview summarizing what the project delivers and its core scope.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_description',
        relationships: ['Summarizes assessment.background and assessment.includedScope'],
        legacyKey: 'description',
      },
      {
        id: 'core.opportunity',
        module: 'project_core',
        section: 'Project Brief',
        labelEn: 'Business Opportunity / Reason',
        labelId: 'Peluang / Alasan Bisnis',
        description: 'Core business opportunity or strategic reason motivating the initiative.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'problem_opportunity',
        relationships: ['Aligns with assessment.problem'],
        legacyKey: 'opportunity',
      },
      {
        id: 'core.assignedBy',
        module: 'project_core',
        section: 'Project Brief',
        labelEn: 'Assigned By',
        labelId: 'Ditugaskan Oleh',
        description: 'Stakeholder or client who assigned the brief (when origin=assigned).',
        required: false,
        dataType: 'text',
        pipelineRole: 'structured_core',
        constraints: 'Do not fabricate personal names; set status=unknown if not specified.',
        legacyKey: 'assignedBy',
      },
      {
        id: 'core.referenceBrief',
        module: 'project_core',
        section: 'Project Brief',
        labelEn: 'Reference Brief',
        labelId: 'Brief Referensi',
        description: 'Original brief identifier, source document reference, or verbatim key brief notes.',
        required: false,
        dataType: 'text',
        pipelineRole: 'structured_core',
        constraints: 'Preserve exact brief reference or user-supplied brief link/code; do not fabricate.',
        legacyKey: 'referenceBrief',
      },
    ],
  },

  assessment: {
    id: 'assessment',
    titleEn: 'Project Assessment',
    titleId: 'Assessment Proyek',
    sourceFile: 'src/pages/Planning.tsx (Assessment)',
    sections: ['Context', 'Objective & Outcome', 'Success Indicators / KPI', 'Project Scope', 'SWOT Analysis'],
    fields: [
      {
        id: 'assessment.background',
        module: 'assessment',
        section: 'Context',
        labelEn: 'Business Background',
        labelId: 'Latar Belakang Bisnis',
        description: 'Factual business context explaining why this project is initiated.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'business_background',
        constraints: 'Never invent company history, revenue, or awards.',
        legacyKey: 'background',
      },
      {
        id: 'assessment.problem',
        module: 'assessment',
        section: 'Context',
        labelEn: 'Problem / Opportunity',
        labelId: 'Masalah / Peluang',
        description: 'Specific business problem to solve or market opportunity to capture.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'problem_opportunity',
        relationships: ['Directly motivates assessment.objective'],
        legacyKey: 'problem',
      },
      {
        id: 'assessment.objective',
        module: 'assessment',
        section: 'Objective & Outcome',
        labelEn: 'Project Objective',
        labelId: 'Tujuan Proyek',
        description: 'Concrete, measurable objectives the project aims to achieve.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_objective',
        relationships: ['Measured directly by assessment.kpis'],
        legacyKey: 'objective',
      },
      {
        id: 'assessment.audience',
        module: 'assessment',
        section: 'Objective & Outcome',
        labelEn: 'Target Audience',
        labelId: 'Target Audiens',
        description: 'Primary and secondary audience segments (demographics, behavior, location).',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'target_audience',
        constraints: 'Preserve user-confirmed audience verbatim; label unconfirmed assumptions explicitly.',
        legacyKey: 'audience',
      },
      {
        id: 'assessment.outcome',
        module: 'assessment',
        section: 'Objective & Outcome',
        labelEn: 'Expected Outcome',
        labelId: 'Hasil yang Diharapkan',
        description: 'Tangible business or brand outcomes expected after project completion.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'expected_outcome',
        legacyKey: 'outcome',
      },
      {
        id: 'assessment.kpis',
        module: 'assessment',
        section: 'Success Indicators / KPI',
        labelEn: 'Success Indicators / KPI',
        labelId: 'Indikator Keberhasilan / KPI',
        description: 'Structured list of measurable KPIs with target, unit, method, dataSource, direction, period, and pic.',
        required: true,
        dataType: 'kpi_array',
        pipelineRole: 'structured_core',
        constraints: 'Array of { name, target: number|null, unit, method, dataSource?, direction: "higher"|"lower", period?, pic? }. Never fabricate unprovided targets as confirmed facts.',
        relationships: ['Must align with assessment.objective and deliverable counts'],
        legacyKey: 'kpis',
      },
      {
        id: 'assessment.includedScope',
        module: 'assessment',
        section: 'Project Scope',
        labelEn: 'Included Scope',
        labelId: 'Ruang Lingkup Termasuk',
        description: 'Deliverables, channels, and workstreams explicitly included in the project.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_scope',
        relationships: ['Must match proposal.activities deliverables'],
        legacyKey: 'includedScope',
      },
      {
        id: 'assessment.excludedScope',
        module: 'assessment',
        section: 'Project Scope',
        labelEn: 'Excluded Scope',
        labelId: 'Ruang Lingkup Dikecualikan',
        description: 'Items explicitly outside project boundaries to prevent scope creep.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_scope',
        legacyKey: 'excludedScope',
      },
      {
        id: 'assessment.swot.strengths',
        module: 'assessment',
        section: 'SWOT Analysis',
        labelEn: 'SWOT — Strengths',
        labelId: 'SWOT — Kekuatan (Strengths)',
        description: 'Internal brand, product, or team advantages supporting execution.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'swot_analysis',
      },
      {
        id: 'assessment.swot.weaknesses',
        module: 'assessment',
        section: 'SWOT Analysis',
        labelEn: 'SWOT — Weaknesses',
        labelId: 'SWOT — Kelemahan (Weaknesses)',
        description: 'Internal gaps, resource limits, or constraints to manage.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'swot_analysis',
      },
      {
        id: 'assessment.swot.opportunities',
        module: 'assessment',
        section: 'SWOT Analysis',
        labelEn: 'SWOT — Opportunities',
        labelId: 'SWOT — Peluang (Opportunities)',
        description: 'External market, seasonal, or channel opportunities to leverage.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'swot_analysis',
      },
      {
        id: 'assessment.swot.threats',
        module: 'assessment',
        section: 'SWOT Analysis',
        labelEn: 'SWOT — Threats / Challenges',
        labelId: 'SWOT — Tantangan (Threats)',
        description: 'External risks, competition, or timing pressures.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'swot_analysis',
      },
    ],
  },

  proposal: {
    id: 'proposal',
    titleEn: 'Proposal Builder',
    titleId: 'Penyusun Proposal',
    sourceFile: 'src/pages/Planning.tsx (ProposalBuilder)',
    sections: [
      'Strategic Approach',
      'Action Plan',
      'Timeline & Milestones',
      'Budget Plan',
    ],
    fields: [
      {
        id: 'proposal.approach',
        module: 'proposal',
        section: 'Strategic Approach',
        labelEn: 'Strategic Approach',
        labelId: 'Pendekatan Strategis',
        description:
          'Complete strategy & execution approach covering Creative Concept, Campaign Message, Content Pillars, Content Formats & Deliverable Quantities, Visual Treatment, Channel Distribution, CTA & Conversion Mechanism (when campaign/commercial), Content Calendar / Cadence, Audience Strategy, and KPI & Measurement Plan.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'strategic_approach',
        relationships: ['Directly guides proposal.activities and assessment.kpis'],
        legacyKey: 'approach',
      },
      {
        id: 'proposal.rationale',
        module: 'proposal',
        section: 'Strategic Approach',
        labelEn: 'Why This Approach? (Rationale)',
        labelId: 'Alasan Pemilihan Pendekatan',
        description: 'Executive justification explaining why the chosen strategy fits the objective, audience, and budget.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'strategic_approach',
        legacyKey: 'rationale',
      },
      {
        id: 'proposal.activities',
        module: 'proposal',
        section: 'Action Plan',
        labelEn: 'Action Plan / Activities',
        labelId: 'Rencana Aktivitas',
        description:
          'Structured list of execution phases/activities covering Pre-production, Production/Shooting, Post-production, Review/Approval, and Publish.',
        required: true,
        dataType: 'activity_array',
        pipelineRole: 'structured_core',
        constraints:
          'Array of { name, description, deliverable, pic, durationDays, dependencies?, startDate?, dueDate? }. Structured properties (name, pic, durationDays, dates, dependencies) bypass Ollama; narrative subfields (description, deliverable) are refined by Ollama.',
        nestedNarrativeKeys: ['description', 'deliverable'],
        relationships: ['Drives proposal.startDate, proposal.endDate, and proposal.milestones'],
        legacyKey: 'activities',
      },
      {
        id: 'proposal.startDate',
        module: 'proposal',
        section: 'Timeline & Milestones',
        labelEn: 'Project Start Date',
        labelId: 'Tanggal Mulai Proyek',
        description: 'Project kick-off date in YYYY-MM-DD format.',
        required: true,
        dataType: 'date',
        pipelineRole: 'structured_core',
        constraints: 'ISO date YYYY-MM-DD (or status=requires_user_input if not provided). Computed/validated by Scheduling Engine.',
        relationships: ['Must be <= proposal.endDate and <= first activity startDate'],
        legacyKey: 'startDate',
      },
      {
        id: 'proposal.endDate',
        module: 'proposal',
        section: 'Timeline & Milestones',
        labelEn: 'Project End Date',
        labelId: 'Tanggal Selesai Proyek',
        description: 'Project completion / publish date in YYYY-MM-DD format.',
        required: true,
        dataType: 'date',
        pipelineRole: 'structured_core',
        constraints: 'ISO date YYYY-MM-DD, >= proposal.startDate.',
        relationships: ['Matches final activity dueDate / publish keyDate'],
        legacyKey: 'endDate',
      },
      {
        id: 'proposal.targetDeadline',
        module: 'proposal',
        section: 'Timeline & Milestones',
        labelEn: 'Target Deadline',
        labelId: 'Target Deadline',
        description: 'Optional hard target deadline for backward scheduling & feasibility check (YYYY-MM-DD).',
        required: false,
        dataType: 'date',
        pipelineRole: 'structured_core',
        constraints: 'ISO date YYYY-MM-DD or empty when not specified.',
        legacyKey: 'targetDeadline',
      },
      {
        id: 'proposal.milestones',
        module: 'proposal',
        section: 'Timeline & Milestones',
        labelEn: 'Milestones',
        labelId: 'Tonggak Pencapaian (Milestones)',
        description: 'Key dated checkpoints across the project timeline.',
        required: false,
        dataType: 'milestone_array',
        pipelineRole: 'structured_core',
        constraints: 'Array of { name, date: YYYY-MM-DD }. Dates must fall within project timeline.',
        relationships: ['Derived from proposal.activities and keyDates'],
        legacyKey: 'milestones',
      },
      {
        id: 'proposal.budget',
        module: 'proposal',
        section: 'Budget Plan',
        labelEn: 'Budget Plan',
        labelId: 'Rencana Anggaran',
        description: 'Structured budget items by category with amount (IDR) and costType (known/estimated/tbd).',
        required: true,
        dataType: 'budget_array',
        pipelineRole: 'structured_core',
        constraints: 'Array of { category, description, amount: number, costType?: "known"|"estimated"|"tbd" }. Total must respect user budget ceiling.',
        relationships: ['Must fit within canonical proposal.facts.budgetCeiling'],
        legacyKey: 'budget',
      },
    ],
  },

  monitoring: {
    id: 'monitoring',
    titleEn: 'Monitoring & Progress Report',
    titleId: 'Monitoring & Laporan Progress',
    sourceFile: 'src/pages/Monitoring.tsx (MonitoringOverview, ProgressReports)',
    sections: ['Project Health & Attention', 'Progress Report'],
    fields: [
      {
        id: 'monitoring.healthNote',
        module: 'monitoring',
        section: 'Project Health & Attention',
        labelEn: 'Manager Note on Project Health',
        labelId: 'Catatan Manager tentang Kondisi Proyek',
        description: 'Executive note summarizing current project health, risks, and attention points.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'monitoring_notes',
      },
      {
        id: 'monitoring.progressReport.start',
        module: 'monitoring',
        section: 'Progress Report',
        labelEn: 'Reporting Period Start',
        labelId: 'Awal Periode Laporan',
        description: 'Start date of the progress report period (YYYY-MM-DD).',
        required: true,
        dataType: 'date',
        pipelineRole: 'structured_core',
        constraints: 'ISO date YYYY-MM-DD.',
      },
      {
        id: 'monitoring.progressReport.end',
        module: 'monitoring',
        section: 'Progress Report',
        labelEn: 'Reporting Period End',
        labelId: 'Akhir Periode Laporan',
        description: 'End date of the progress report period (YYYY-MM-DD).',
        required: true,
        dataType: 'date',
        pipelineRole: 'structured_core',
        constraints: 'ISO date YYYY-MM-DD, >= monitoring.progressReport.start.',
      },
      {
        id: 'monitoring.progressReport.highlights',
        module: 'monitoring',
        section: 'Progress Report',
        labelEn: 'Progress Highlights',
        labelId: 'Ringkasan Progres',
        description: 'Key accomplishments and milestones completed during the reporting period.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'progress_highlights',
      },
      {
        id: 'monitoring.progressReport.challenges',
        module: 'monitoring',
        section: 'Progress Report',
        labelEn: 'Challenges & Issues',
        labelId: 'Kendala & Tantangan',
        description: 'Current blockers, delays, or bottlenecks observed during execution.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'challenges_issues',
      },
      {
        id: 'monitoring.progressReport.nextSteps',
        module: 'monitoring',
        section: 'Progress Report',
        labelEn: 'Next Steps',
        labelId: 'Langkah Selanjutnya',
        description: 'Actionable immediate next steps for the upcoming period.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'recommendations',
      },
    ],
  },

  evaluation: {
    id: 'evaluation',
    titleEn: 'Project Evaluation',
    titleId: 'Evaluasi Proyek',
    sourceFile: 'src/pages/Reports.tsx (FinalBudgetSummary, Evaluation)',
    sections: [
      'Budget Evaluation Notes',
      '1. Project Achievement',
      '2. What Went Well',
      '3. Challenges & Problems',
      '4. Lessons Learned',
      '5. Recommendations',
      'Overall Project Rating',
    ],
    fields: [
      {
        id: 'evaluation.finalBudgetNote',
        module: 'evaluation',
        section: 'Budget Evaluation Notes',
        labelEn: 'Budget Evaluation Notes',
        labelId: 'Catatan Evaluasi Anggaran',
        description: 'Narrative explanation of budget variance between planned and actual spend.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_evaluation',
      },
      {
        id: 'evaluation.achievement',
        module: 'evaluation',
        section: '1. Project Achievement',
        labelEn: 'Project Achievement',
        labelId: 'Pencapaian Proyek',
        description: 'Objective summary of project outcomes against initial objectives and KPIs.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_evaluation',
      },
      {
        id: 'evaluation.wentWell',
        module: 'evaluation',
        section: '2. What Went Well',
        labelEn: 'What Went Well',
        labelId: 'Hal yang Berjalan Baik',
        description: 'Execution strengths, collaborations, and practices worth repeating.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'project_evaluation',
      },
      {
        id: 'evaluation.challenges',
        module: 'evaluation',
        section: '3. Challenges & Problems',
        labelEn: 'Challenges & Problems',
        labelId: 'Tantangan & Masalah',
        description: 'Structured list of challenges with issue, impact, resolution, and outcome.',
        required: false,
        dataType: 'challenge_array',
        pipelineRole: 'structured_core',
        constraints: 'Array of { issue, impact, resolution, outcome }.',
        nestedNarrativeKeys: ['issue', 'impact', 'resolution', 'outcome'],
      },
      {
        id: 'evaluation.lessons',
        module: 'evaluation',
        section: '4. Lessons Learned',
        labelEn: 'Lessons Learned',
        labelId: 'Pembelajaran (Lessons Learned)',
        description: 'Practical takeaways to apply to future projects.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'lessons_learned',
      },
      {
        id: 'evaluation.recommendations',
        module: 'evaluation',
        section: '5. Recommendations',
        labelEn: 'Recommendations',
        labelId: 'Rekomendasi',
        description: 'Concrete follow-up recommendations for stakeholders and next campaigns.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'recommendations',
      },
      {
        id: 'evaluation.rating',
        module: 'evaluation',
        section: 'Overall Project Rating',
        labelEn: 'Overall Project Rating',
        labelId: 'Penilaian Keseluruhan Proyek',
        description: 'Overall project rating integer from 1 (poor) to 5 (excellent).',
        required: true,
        dataType: 'number',
        pipelineRole: 'structured_core',
        allowedValues: ['1', '2', '3', '4', '5'],
        constraints: 'Integer 1..5.',
      },
    ],
  },

  final_report: {
    id: 'final_report',
    titleEn: 'Final Report & Closure',
    titleId: 'Laporan Akhir & Penutupan',
    sourceFile: 'src/pages/Reports.tsx (FinalReport)',
    sections: ['Report Narrative', 'Project Closure'],
    fields: [
      {
        id: 'finalReport.summary',
        module: 'final_report',
        section: 'Report Narrative',
        labelEn: 'Executive Summary',
        labelId: 'Ringkasan Eksekutif',
        description: 'Executive-ready summary of project execution, KPI results, and business impact.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'executive_summary',
      },
      {
        id: 'finalReport.conclusion',
        module: 'final_report',
        section: 'Report Narrative',
        labelEn: 'Conclusion',
        labelId: 'Kesimpulan',
        description: 'Closing conclusions synthesizing outcomes and strategic value.',
        required: true,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'report_conclusion',
      },
      {
        id: 'finalReport.notes',
        module: 'final_report',
        section: 'Report Narrative',
        labelEn: 'Notes',
        labelId: 'Catatan',
        description: 'Additional archival or handover notes for management.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'report_conclusion',
      },
      {
        id: 'finalReport.closureNote',
        module: 'final_report',
        section: 'Project Closure',
        labelEn: 'Closure Note',
        labelId: 'Catatan Penutupan',
        description: 'Optional final closure remarks recorded when archiving the project.',
        required: false,
        dataType: 'narrative',
        pipelineRole: 'narrative_ollama',
        aiFieldContext: 'report_conclusion',
      },
    ],
  },
};

export const FULL_DRAFT_MODULES: WorkflowFormModuleId[] = ['project_core', 'assessment', 'proposal'];

export function getFieldsForModules(modules: WorkflowFormModuleId[]): FormFieldSchema[] {
  return modules.flatMap((m) => WORKFLOW_FORM_SCHEMAS[m]?.fields || []);
}

export function getFieldSchemaById(fieldId: string): FormFieldSchema | undefined {
  for (const mod of Object.values(WORKFLOW_FORM_SCHEMAS)) {
    const found = mod.fields.find((f) => f.id === fieldId);
    if (found) return found;
  }
  return undefined;
}

export function getAllWorkflowFieldSchemas(): FormFieldSchema[] {
  return Object.values(WORKFLOW_FORM_SCHEMAS).flatMap((m) => m.fields);
}

export function getSchemaInventorySummary(): {
  totalModules: number;
  totalSections: number;
  totalFields: number;
  narrativeFields: number;
  structuredFields: number;
  byModule: {
    id: WorkflowFormModuleId;
    title: string;
    sourceFile: string;
    sections: number;
    fields: number;
    narrativeFields: number;
    structuredFields: number;
  }[];
} {
  const mods = Object.values(WORKFLOW_FORM_SCHEMAS);
  const byModule = mods.map((m) => ({
    id: m.id,
    title: m.titleEn,
    sourceFile: m.sourceFile,
    sections: m.sections.length,
    fields: m.fields.length,
    narrativeFields: m.fields.filter((f) => f.pipelineRole === 'narrative_ollama').length,
    structuredFields: m.fields.filter((f) => f.pipelineRole === 'structured_core').length,
  }));
  return {
    totalModules: mods.length,
    totalSections: byModule.reduce((s, x) => s + x.sections, 0),
    totalFields: byModule.reduce((s, x) => s + x.fields, 0),
    narrativeFields: byModule.reduce((s, x) => s + x.narrativeFields, 0),
    structuredFields: byModule.reduce((s, x) => s + x.structuredFields, 0),
    byModule,
  };
}

/**
 * Formats the authoritative application form schema for Gemini so Gemini NEVER guesses form structure.
 */
export function formatSchemaForGemini(modules: WorkflowFormModuleId[]): string {
  const blocks: string[] = [];
  for (const modId of modules) {
    const mod = WORKFLOW_FORM_SCHEMAS[modId];
    if (!mod) continue;
    const fieldLines = mod.fields.map((f) => {
      const reqTag = f.required ? 'REQUIRED' : 'OPTIONAL';
      const roleTag = f.pipelineRole === 'narrative_ollama' ? 'NARRATIVE' : 'STRUCTURED';
      const extras = [
        f.allowedValues ? `Allowed: [${f.allowedValues.join(', ')}]` : '',
        f.constraints ? `Constraints: ${f.constraints}` : '',
        f.relationships?.length ? `Relations: ${f.relationships.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      return `  - ${f.id} [${reqTag} | ${f.dataType} | ${roleTag}] (${f.section} → ${f.labelEn} / ${f.labelId}): ${f.description}${extras ? ` | ${extras}` : ''}`;
    });
    blocks.push(`MODULE ${mod.id} (${mod.titleEn} — ${mod.sections.length} sections, ${mod.fields.length} fields):\n${fieldLines.join('\n')}`);
  }
  return blocks.join('\n\n');
}
