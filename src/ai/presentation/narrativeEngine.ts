/**
 * Presentation Generator Phase A — Dynamic Narrative Engine
 *
 * Selects and adapts presentation storyline patterns based on the actual
 * objective, audience, topic, and extracted source information units.
 * Never forces every presentation into a generic management-report template.
 */
import type { Lang } from '../../types';
import type { NarrativePatternId, NarrativePlan, SourceInformationUnit } from './types';

interface NarrativeSelectionInput {
  instruction: string;
  objective?: string;
  audience?: string;
  units: SourceInformationUnit[];
  lang: Lang;
}

const PATTERNS: Record<
  NarrativePatternId,
  {
    presentationType: string;
    labelEn: string;
    labelId: string;
    stagesEn: string[];
    stagesId: string[];
  }
> = {
  performance_diagnosis_action: {
    presentationType: 'Business & Financial Performance Report',
    labelEn: 'Performance → Diagnosis → Action Plan',
    labelId: 'Performa → Diagnosa → Rencana Aksi',
    stagesEn: ['Executive Snapshot', 'Quantitative Performance Breakdown', 'Root-Cause Diagnosis & Constraints', 'Prioritized Action Plan', 'Management Decisions Required'],
    stagesId: ['Ringkasan Eksekutif', 'Rincian Kinerja Kuantitatif', 'Diagnosa Akar Masalah & Kendala', 'Rencana Aksi Prioritas', 'Keputusan Manajemen yang Diperlukan'],
  },
  opportunity_strategy_execution: {
    presentationType: 'Campaign, Product Launch, or Strategic Proposal',
    labelEn: 'Opportunity → Strategy → Execution',
    labelId: 'Peluang → Strategi → Eksekusi',
    stagesEn: ['Market Opportunity & Objective', 'Target Audience & Positioning', 'Strategic Direction & Pillars', 'Execution Roadmap & Deliverables', 'Budget, KPIs & Risk Controls'],
    stagesId: ['Peluang Pasar & Tujuan', 'Target Audiens & Positioning', 'Arah & Pilar Strategis', 'Peta Jalan Eksekusi & Deliverables', 'Anggaran, KPI & Mitigasi Risiko'],
  },
  problem_analysis_solution: {
    presentationType: 'Problem-Solving & Operational Diagnosis',
    labelEn: 'Problem → Analysis → Solution',
    labelId: 'Masalah → Analisis → Solusi',
    stagesEn: ['Problem Statement & Impact', 'Evidence & Root-Cause Analysis', 'Solution Options Comparison', 'Recommended Solution & Implementation', 'Success Metrics & Next Steps'],
    stagesId: ['Rumusan Masalah & Dampak', 'Bukti & Analisis Akar Masalah', 'Perbandingan Opsi Solusi', 'Solusi Rekomendasi & Implementasi', 'Indikator Keberhasilan & Langkah Selanjutnya'],
  },
  research_method_results_implications: {
    presentationType: 'Research & Market Study Presentation',
    labelEn: 'Research Question → Method → Results → Implications',
    labelId: 'Pertanyaan Riset → Metodologi → Temuan → Implikasi',
    stagesEn: ['Research Question & Scope', 'Methodology & Data Sources', 'Key Quantitative & Qualitative Results', 'Interpretation & Limitations', 'Strategic Implications & Recommendations'],
    stagesId: ['Pertanyaan Riset & Ruang Lingkup', 'Metodologi & Sumber Data', 'Temuan Utama Kuantitatif & Kualitatif', 'Interpretasi & Keterbatasan', 'Implikasi Strategis & Rekomendasi'],
  },
  company_profile_story: {
    presentationType: 'Company Profile & Capability Deck',
    labelEn: 'Identity → Capabilities → Proof → Engagement',
    labelId: 'Identitas → Kapabilitas → Bukti Kinerja → Kolaborasi',
    stagesEn: ['Company Vision & Positioning', 'Core Offerings & Portfolio', 'Operational Capabilities & Differentiators', 'Track Record & Verified Proof', 'Partnership & Next Steps'],
    stagesId: ['Visi & Positioning Perusahaan', 'Layanan Utama & Portofolio', 'Kapabilitas & Keunggulan Kompetitif', 'Rekam Jejak & Bukti Terverifikasi', 'Skema Kolaborasi & Langkah Selanjutnya'],
  },
  educational_walkthrough: {
    presentationType: 'Educational / Training / Concept Briefing',
    labelEn: 'Concept → Framework → Examples → Takeaways',
    labelId: 'Konsep → Kerangka Kerja → Contoh Penerapan → Poin Utama',
    stagesEn: ['Learning Objective & Context', 'Core Concepts & Definitions', 'Step-by-Step Framework', 'Applied Examples & Pitfalls', 'Summary & Practical Checklist'],
    stagesId: ['Tujuan Pembelajaran & Konteks', 'Konsep Inti & Definisi', 'Kerangka Kerja Bertahap', 'Contoh Penerapan & Kesalahan Umum', 'Ringkasan & Daftar Periksa Praktis'],
  },
  context_findings_recommendations: {
    presentationType: 'Executive Audit & Advisory Briefing',
    labelEn: 'Context → Findings → Recommendations',
    labelId: 'Konteks → Temuan → Rekomendasi',
    stagesEn: ['Context & Assessment Scope', 'Key Findings & Evidence', 'Risks & Information Gaps', 'Prioritized Recommendations', 'Decision & Implementation Horizon'],
    stagesId: ['Konteks & Ruang Lingkup Evaluasi', 'Temuan Utama & Bukti', 'Risiko & Kesenjangan Informasi', 'Rekomendasi Prioritas', 'Keputusan & Tahapan Implementasi'],
  },
  introduction_evidence_conclusion: {
    presentationType: 'General Executive Communication',
    labelEn: 'Introduction → Evidence → Conclusion',
    labelId: 'Pendahuluan → Bukti Pendukung → Kesimpulan',
    stagesEn: ['Objective & Framing', 'Core Evidence & Supporting Data', 'Key Insights & Trade-offs', 'Conclusion & Recommended Next Steps'],
    stagesId: ['Tujuan & Konteks', 'Bukti Utama & Data Pendukung', 'Wawasan Utama & Pertimbangan', 'Kesimpulan & Langkah Selanjutnya'],
  },
};

export function selectDynamicNarrativePlan(input: NarrativeSelectionInput): NarrativePlan {
  const hay = `${input.instruction} ${input.objective || ''} ${input.audience || ''}`.toLowerCase();
  const isEn = input.lang === 'en';

  const quantCount = input.units.filter((u) => u.kind === 'quantitative').length;
  const issueCount = input.units.filter((u) => u.kind === 'issue').length;

  let patternId: NarrativePatternId = 'context_findings_recommendations';
  let rationale = isEn
    ? 'Selected a balanced Context → Findings → Recommendations arc suited to general executive synthesis.'
    : 'Memilih alur Konteks → Temuan → Rekomendasi yang seimbang untuk sintesis eksekutif.';

  if (/\b(research|study|survey|riset|penelitian|metodologi|methodology|hypothesis|sample|respondent)\b/i.test(hay)) {
    patternId = 'research_method_results_implications';
    rationale = isEn
      ? 'Detected research/study objective — structured around Research Question → Method → Results → Implications.'
      : 'Terdeteksi tujuan riset/studi — disusun dengan alur Pertanyaan Riset → Metodologi → Temuan → Implikasi.';
  } else if (/\b(training|workshop|course|modul|edukasi|pelatihan|educational|tutorial|guide|panduan|onboarding)\b/i.test(hay)) {
    patternId = 'educational_walkthrough';
    rationale = isEn
      ? 'Detected educational/training objective — structured for progressive concept comprehension.'
      : 'Terdeteksi tujuan edukasi/pelatihan — disusun bertahap agar mudah dipahami audiens.';
  } else if (/\b(company\s+profile|profil\s+perusahaan|capability\s+deck|agency\s+credentials|portfolio\s+overview)\b/i.test(hay)) {
    patternId = 'company_profile_story';
    rationale = isEn
      ? 'Detected company profile objective — structured around Identity, Capabilities, and Verified Proof.'
      : 'Terdeteksi tujuan profil perusahaan — disusun berdasarkan Identitas, Kapabilitas, dan Bukti Terverifikasi.';
  } else if (/\b(campaign|kampanye|launch|peluncuran|proposal|pitch|go-to-market|gtm|roadmap|peta\s+jalan)\b/i.test(hay)) {
    patternId = 'opportunity_strategy_execution';
    rationale = isEn
      ? 'Detected strategic proposal / launch objective — structured around Opportunity → Strategy → Execution.'
      : 'Terdeteksi tujuan proposal strategis / peluncuran — disusun dengan alur Peluang → Strategi → Eksekusi.';
  } else if (/\b(problem|masalah|crisis|krisis|delay|terlambat|decline|penurunan|bottleneck|kendala|troubleshoot)\b/i.test(hay) && issueCount >= 1) {
    patternId = 'problem_analysis_solution';
    rationale = isEn
      ? 'Detected problem-solving focus with operational/business issues — structured as Problem → Analysis → Solution.'
      : 'Terdeteksi fokus pemecahan masalah dengan kendala nyata — disusun sebagai Masalah → Analisis → Solusi.';
  } else if (/\b(performance|performa|kinerja|financial|keuangan|revenue|omzet|q[1-4]|monthly|bulanan|progress\s+report|laporan\s+progres)\b/i.test(hay) || quantCount >= 4) {
    patternId = 'performance_diagnosis_action';
    rationale = isEn
      ? 'Detected performance/financial focus with substantial quantitative data — structured as Performance → Diagnosis → Action Plan.'
      : 'Terdeteksi fokus performa/keuangan dengan data kuantitatif kuat — disusun sebagai Performa → Diagnosa → Rencana Aksi.';
  } else if (input.units.length <= 3) {
    patternId = 'introduction_evidence_conclusion';
    rationale = isEn
      ? 'Concise source material — structured cleanly as Introduction → Evidence → Conclusion.'
      : 'Materi sumber ringkas — disusun padat sebagai Pendahuluan → Bukti Pendukung → Kesimpulan.';
  }

  const def = PATTERNS[patternId];
  return {
    patternId,
    presentationType: def.presentationType,
    label: isEn ? def.labelEn : def.labelId,
    rationale,
    recommendedStages: isEn ? def.stagesEn : def.stagesId,
  };
}
