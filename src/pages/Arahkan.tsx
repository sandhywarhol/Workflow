/**
 * ARAHKAN — Strategic Thinking Module UI
 *
 * Integrated into Creative Workflow's minimal desktop design language:
 * - Dashboard, Strategic Sessions, New Session, Decisions Registry, Strategic Briefs Registry
 * - Split Strategic Session Workspace (Main Area + Side Panel)
 * - Full Hybrid Discovery, Situation Analysis, Strategy Alternatives, Decision Management,
 *   16-Section Strategic Brief Editor/Export, and Validated Workflow Handover + Feedback Loop.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useStore, useT, useWorkspace } from '../store';
import { resolveAiSettings } from '../ai/service';
import { useAgentRunner } from '../ai/agent/runner';
import { loadCompanyKnowledgeState, type Brand, type CompanyKnowledgeState } from '../ai/companyKnowledge';
import { Alerts, Badge, Card, Empty, Field, PageHeader, Select, Stat, TextArea, TextInput, useToast } from '../ui';
import { fmtDate } from '../format';
import {
  approveArahkanWorkPlan,
  approveDecision,
  ArahkanCompanionBar,
  archiveArahkanSession,
  build17SectionStrategicAssessment,
  createArahkanSession,
  createDefaultReadinessAssessment,
  DELIVERABLE_TYPE_LABELS,
  emptyArahkanState,
  executeStrategicHandover,
  executeWorkPlanHandover,
  formatDeliverableMarkdown,
  formatScopeBadgeText,
  formatStrategicBriefMarkdown,
  generateArahkanDocumentDeliverable,
  generateArahkanManagementPresentation,
  generateArahkanWorkPlan,
  generateStrategicBrief,
  getApprovedDecision,
  getSelectableCompanyBrands,
  importFinalReportFeedback,
  loadArahkanState,
  proposeDecision,
  recordWorkflowAgentHandoff,
  rejectDecision,
  reopenArahkanSession,
  resolveFactLedgerClass,
  runArahkanAnalysis,
  runArahkanDiscoveryTurn,
  runArahkanStrategy,
  saveArahkanState,
  seedFactLedgerFromCompanyKnowledge,
  syncFactLedgerForSession,
  updateArahkanDeliverableSection,
  updateArahkanWorkPlan,
  updateBriefSection,
  updateCampaignNecessityGate,
  updateReadinessDimension,
  validateAgentHandoffReadiness,
  validateHandoverReadiness,
  validateWorkPlanHandoverReadiness,
  WORK_PLAN_PERIOD_LABELS,
  type ArahkanAiPhase,
  type ArahkanDeliverableType,
  type ArahkanInfoStatus,
  type ArahkanScopeMode,
  type ArahkanScopeSelection,
  type ArahkanSession,
  type ArahkanSessionStatus,
  type ArahkanStage,
  type ArahkanState,
  type CampaignNecessityDecision,
  type DecisionStatus,
  type FactLedgerClass,
  type ReadinessStatus,
  type StrategicScopeCategory,
  type WorkPlanPeriod,
  type WorkPlanType,
} from '../ai/arahkan';

type TopTab = 'dashboard' | 'sessions' | 'new' | 'decisions' | 'briefs';
type WorkTab = 'discovery' | 'analysis' | 'strategy' | 'workplan' | 'ledger' | 'decisions' | 'brief';

const STAGE_ORDER: ArahkanStage[] = [
  'A_audit',
  'R_recognize',
  'A_analyze',
  'H_highlight',
  'K_kpi',
  'A_arrange',
  'N_navigate',
];

const STAGE_SHORT: Record<ArahkanStage, { code: string; en: string; id: string; group: 'analysis' | 'strategy' | 'plan' }> = {
  A_audit: { code: 'A', en: 'Audit', id: 'Audit', group: 'analysis' },
  R_recognize: { code: 'R', en: 'Recognize', id: 'Tujuan', group: 'analysis' },
  A_analyze: { code: 'A', en: 'Analyze', id: 'Analisis', group: 'analysis' },
  H_highlight: { code: 'H', en: 'Highlight', id: 'Strategi', group: 'strategy' },
  K_kpi: { code: 'K', en: 'KPIs', id: 'KPI', group: 'strategy' },
  A_arrange: { code: 'A', en: 'Arrange', id: 'Work Plan', group: 'plan' },
  N_navigate: { code: 'N', en: 'Navigate', id: 'Handoff', group: 'plan' },
};

const STAGE_LABELS: Record<ArahkanStage, { en: string; id: string }> = {
  A_audit: { en: 'A — Audit the Situation', id: 'A — Audit Situasi' },
  R_recognize: { en: 'R — Recognize Objectives', id: 'R — Tetapkan Tujuan' },
  A_analyze: { en: 'A — Analyze Audience', id: 'A — Analisis Audiens' },
  H_highlight: { en: 'H — Highlight Strategy', id: 'H — Arah Strategi' },
  K_kpi: { en: 'K — Key Performance Indicators', id: 'K — Indikator KPI' },
  A_arrange: { en: 'A — Arrange Execution', id: 'A — Rencana Aksi' },
  N_navigate: { en: 'N — Navigate & Evaluate', id: 'N — Evaluasi & Navigasi' },
};

const SCOPE_CATEGORIES: StrategicScopeCategory[] = [
  'Business Strategy',
  'Brand Strategy',
  'Marketing Strategy',
  'Campaign Strategy',
  'Customer Acquisition',
  'Customer Retention',
  'Product and Market Development',
  'Brand Communication',
  'Digital Marketing Strategy',
  'Business Growth and Performance',
];

function infoTone(st: ArahkanInfoStatus): 'sage' | 'teal' | 'mustard' | 'terra' | 'grey' {
  if (st === 'confirmed') return 'sage';
  if (st === 'proposed') return 'teal';
  if (st === 'assumption' || st === 'needs_confirmation') return 'mustard';
  if (st === 'rejected') return 'terra';
  return 'grey';
}

function decisionTone(st: DecisionStatus): 'sage' | 'teal' | 'mustard' | 'terra' | 'grey' {
  if (st === 'approved') return 'sage';
  if (st === 'under_review') return 'mustard';
  if (st === 'proposed') return 'teal';
  if (st === 'rejected') return 'terra';
  return 'grey';
}

function sessionTone(st: ArahkanSessionStatus): 'sage' | 'teal' | 'mustard' | 'grey' {
  if (st === 'approved') return 'sage';
  if (st === 'decision_review') return 'mustard';
  if (st === 'archived') return 'grey';
  return 'teal';
}

export function ArahkanPage() {
  const { tr, lang } = useT();
  const { state, updateAndPersist } = useStore();
  const ws = useWorkspace();
  const nav = useNavigate();
  const toast = useToast();
  const agentRunner = useAgentRunner();

  const [arState, setArState] = useState<ArahkanState>(emptyArahkanState);
  const arStateRef = useRef<ArahkanState>(arState);
  arStateRef.current = arState;
  const [loaded, setLoaded] = useState(false);
  const [topTab, setTopTab] = useState<TopTab>('dashboard');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [workTab, setWorkTab] = useState<WorkTab>('discovery');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [aiPhase, setAiPhase] = useState<ArahkanAiPhase>('idle');
  const [aiStatusText, setAiStatusText] = useState<string | undefined>(undefined);
  const lastRetryRef = useRef<(() => void) | null>(null);
  const [showAdvancedSessionFields, setShowAdvancedSessionFields] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // New session form + Phase 3 Multi-Brand / Business Scope Selector
  const [newTitle, setNewTitle] = useState('');
  const [newProblem, setNewProblem] = useState('');
  const [newCategory, setNewCategory] = useState<StrategicScopeCategory>('Business Strategy');
  const [ckSnapshot, setCkSnapshot] = useState<CompanyKnowledgeState | undefined>(undefined);
  const [activeBrands, setActiveBrands] = useState<Brand[]>([]);
  const [historicalBrands, setHistoricalBrands] = useState<Brand[]>([]);
  const [scopeMode, setScopeMode] = useState<ArahkanScopeMode>('entire_portfolio');
  const [selectedBrandIds, setSelectedBrandIds] = useState<string[]>([]);
  const [ledgerFilter, setLedgerFilter] = useState<FactLedgerClass | 'ALL'>('ALL');

  // Workspace interactive states
  const [chatInput, setChatInput] = useState('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [decisionOwner, setDecisionOwner] = useState('');
  const [decisionRationale, setDecisionRationale] = useState('');
  const [handoverOwner, setHandoverOwner] = useState('');
  const [handoverDept, setHandoverDept] = useState('Marketing & Strategy');
  const [editingRationale, setEditingRationale] = useState(false);
  const [rationaleDraft, setRationaleDraft] = useState('');
  const [ledgerConflicts, setLedgerConflicts] = useState<string[]>([]);

  // Work Plan states (Department & Project Work Plans with adaptive periods)
  const [wpType, setWpType] = useState<WorkPlanType>('department');
  const [wpDepartment, setWpDepartment] = useState('Creative & Marketing');
  const [wpPeriod, setWpPeriod] = useState<WorkPlanPeriod>('90_days');
  const [wpCustomPeriod, setWpCustomPeriod] = useState('');
  const [wpGuidance, setWpGuidance] = useState('');
  const [wpApprover, setWpApprover] = useState('');
  const [wpEditing, setWpEditing] = useState(false);

  // Management Deliverables & Workflow Agent Handoff states
  const [selectedDelivType, setSelectedDelivType] = useState<ArahkanDeliverableType>('executive_summary');
  const [activeDelivId, setActiveDelivId] = useState<string | null>(null);
  const [agentHandoffConfirmer, setAgentHandoffConfirmer] = useState('');
  const [agentHandoffGoal, setAgentHandoffGoal] = useState('');

  useEffect(() => {
    let alive = true;
    loadArahkanState()
      .then((s) => {
        if (alive) setArState(s);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    // Strict company isolation: never keep another company's session open after switching companies
    setActiveSessionId(null);
    setErrorMsg(null);
    loadCompanyKnowledgeState().then((ck) => {
      if (!alive) return;
      setCkSnapshot(ck);
      const { activeBrands: act, historicalBrands: hist } = getSelectableCompanyBrands(ck, ws.activeCompanyId || undefined);
      setActiveBrands(act);
      setHistoricalBrands(hist);
      setSelectedBrandIds([]);
      setScopeMode('entire_portfolio');
    });
    return () => {
      alive = false;
    };
  }, [ws.activeCompanyId]);

  const persistState = async (next: ArahkanState) => {
    arStateRef.current = next;
    setArState(next);
    const res = await saveArahkanState(next);
    if (!res.ok) {
      toast(res.error || tr('Failed to save ARAHKAN session', 'Gagal menyimpan sesi ARAHKAN'), 'terra');
    }
  };

  const replaceSession = async (updated: ArahkanSession) => {
    const cur = arStateRef.current;
    const next: ArahkanState = {
      ...cur,
      updatedAt: new Date().toISOString(),
      sessions: cur.sessions.map((s) => (s.id === updated.id ? updated : s)),
    };
    await persistState(next);
  };

  const sessions = ws.activeCompanyId
    ? arState.sessions.filter((s) => s.companyId === ws.activeCompanyId)
    : arState.sessions;

  const activeSession = activeSessionId ? sessions.find((s) => s.id === activeSessionId) || null : null;

  const handleCreateSession = async () => {
    if (!newProblem.trim()) {
      setErrorMsg(tr('Please describe your business challenge, goal, or decision first.', 'Ceritakan terlebih dahulu tantangan bisnis, tujuan, atau keputusan yang ingin diambil.'));
      return;
    }
    const derivedTitle =
      newTitle.trim() ||
      newProblem
        .trim()
        .split(/[.!?\n]/)[0]
        .slice(0, 64)
        .trim() ||
      tr('Strategic Session', 'Sesi Strategis');
    if (scopeMode !== 'entire_portfolio' && selectedBrandIds.length === 0) {
      setErrorMsg(tr('Please select at least one active brand for the chosen scope.', 'Pilih minimal satu brand aktif untuk ruang lingkup yang dipilih.'));
      return;
    }
    setErrorMsg(null);
    const ck = ckSnapshot || (await loadCompanyKnowledgeState());
    const chosenIds = scopeMode === 'entire_portfolio' ? activeBrands.map((b) => b.id) : selectedBrandIds;
    const chosenNames = activeBrands.filter((b) => chosenIds.includes(b.id)).map((b) => b.name);
    const scope: ArahkanScopeSelection = {
      mode: scopeMode,
      selectedBrandIds: scopeMode === 'entire_portfolio' ? [] : chosenIds,
      selectedBrandNames: scopeMode === 'entire_portfolio' ? [] : chosenNames,
      excludedHistoricalBrands: historicalBrands.map((b) => b.name),
    };
    const seededFacts = seedFactLedgerFromCompanyKnowledge(ck, ws.activeCompanyId || undefined, scope);
    const created = createArahkanSession({
      title: derivedTitle,
      problemDescription: newProblem,
      problemCategory: newCategory,
      companyId: ws.activeCompanyId || undefined,
      scope,
      seededFacts,
    });
    const next: ArahkanState = {
      ...arState,
      updatedAt: created.createdAt,
      sessions: [created, ...arState.sessions],
    };
    await persistState(next);
    setNewTitle('');
    setNewProblem('');
    setShowAdvancedSessionFields(false);
    setActiveSessionId(created.id);
    setWorkTab('discovery');
    setAiPhase('needs_input');
    setAiStatusText(
      tr(
        'Session created. Click "Send to ARAHKAN Discovery" to explore context and key questions, or proceed straight to Situation Analysis.',
        'Sesi siap. Klik "Kirim ke ARAHKAN Discovery" untuk menggali konteks dan pertanyaan kunci, atau langsung lanjut ke Analisis Situasi.',
      ),
    );
    toast(
      tr(
        `Strategic Session ready (${seededFacts.length} Company Knowledge items loaded)`,
        `Sesi Strategis siap (${seededFacts.length} item Company Knowledge dimuat)`,
      ),
    );
  };

  const runDiscovery = async (session: ArahkanSession, msg: string) => {
    lastRetryRef.current = () => void runDiscovery(session, msg);
    setBusyLabel(tr('Running AI Discovery…', 'Menjalankan AI Discovery…'));
    setAiPhase('understanding');
    setAiStatusText(tr('Reading your context and preparing discovery questions…', 'Membaca konteks Anda dan menyiapkan pertanyaan discovery…'));
    setErrorMsg(null);
    try {
      const ck = await loadCompanyKnowledgeState();
      const res = await runArahkanDiscoveryTurn({
        session,
        userMessage: msg,
        aiSettings: resolveAiSettings(state.settings.ai),
        lang,
        professionalDocs: state.knowledgeDocs || [],
        professionalChunks: state.knowledgeChunks || [],
        companyKnowledge: ck,
        onPhaseChange: (p, detail) => {
          setAiPhase(p);
          if (detail) setAiStatusText(detail);
        },
      });
      if (!res.ok) {
        setAiPhase('error');
        setAiStatusText(res.error || tr('Discovery encountered an error.', 'Discovery mengalami kendala.'));
        setErrorMsg(res.error || 'Discovery failed');
        return;
      }
      await replaceSession(res.session);
      setChatInput('');
      const hasUnanswered = res.session.guidedQuestions.some((q) => !q.answered);
      setAiPhase(hasUnanswered ? 'needs_input' : 'completed');
      setAiStatusText(
        hasUnanswered
          ? tr('I have prepared a few focused questions below to sharpen the analysis. Answer what you know, or continue anytime.', 'Saya menyiapkan beberapa pertanyaan terfokus di bawah untuk mempertajam analisis. Jawab yang Anda ketahui, atau lanjutkan kapan saja.')
          : tr('Discovery updated. Ready for Situation Analysis whenever you are.', 'Discovery diperbarui. Siap lanjut ke Analisis Situasi kapan pun Anda siap.'),
      );
    } finally {
      setBusyLabel(null);
    }
  };

  const handleAnswerGuidedQuestion = async (session: ArahkanSession, qId: string) => {
    const ans = (answerDrafts[qId] || '').trim();
    if (!ans) return;
    const q = session.guidedQuestions.find((x) => x.id === qId);
    if (!q) return;
    const now = new Date().toISOString();
    const updated: ArahkanSession = {
      ...session,
      updatedAt: now,
      guidedQuestions: session.guidedQuestions.map((x) =>
        x.id === qId ? { ...x, answered: true, answer: ans, skipped: false } : x,
      ),
      facts: [
        ...session.facts,
        {
          id: `${qId}-ans`,
          kind: 'fact',
          label: q.topic,
          detail: ans,
          status: 'confirmed',
          source: 'User Guided Assessment',
          createdAt: now,
        },
      ],
    };
    await replaceSession(updated);
    setAnswerDrafts((prev) => ({ ...prev, [qId]: '' }));
    toast(tr('Answer saved as Confirmed Fact', 'Jawaban disimpan sebagai Fakta Terkonfirmasi'));
  };

  const handleRunAnalysis = async (session: ArahkanSession) => {
    lastRetryRef.current = () => void handleRunAnalysis(session);
    setBusyLabel(tr('Running Situation Analysis & Framework Selection…', 'Menjalankan Situation Analysis & Pemilihan Framework…'));
    setAiPhase('understanding');
    setAiStatusText(tr('Reviewing facts, company knowledge, and readiness dimensions…', 'Meninjau fakta, Company Knowledge, dan dimensi kesiapan…'));
    setErrorMsg(null);
    try {
      const ck = await loadCompanyKnowledgeState();
      const res = await runArahkanAnalysis({
        session,
        aiSettings: resolveAiSettings(state.settings.ai),
        lang,
        professionalDocs: state.knowledgeDocs || [],
        professionalChunks: state.knowledgeChunks || [],
        companyKnowledge: ck,
        onPhaseChange: (p, detail) => {
          setAiPhase(p);
          if (detail) setAiStatusText(detail);
        },
      });
      if (!res.ok) {
        setAiPhase('error');
        setAiStatusText(res.error || tr('Situation Analysis failed.', 'Situation Analysis gagal.'));
        setErrorMsg(res.error || 'Situation Analysis failed');
        return;
      }
      await replaceSession(res.session);
      setWorkTab('analysis');
      setAiPhase('completed');
      setAiStatusText(tr('Situation Analysis, Readiness Assessment, and Campaign Necessity Gate are ready for review.', 'Analisis Situasi, Kesiapan, dan Campaign Necessity Gate siap ditinjau.'));
      toast(tr('Situation Analysis ready', 'Situation Analysis selesai disusun'));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleRunStrategy = async (session: ArahkanSession) => {
    lastRetryRef.current = () => void handleRunStrategy(session);
    setBusyLabel(tr('Developing Strategic Alternatives & KPIs…', 'Menyusun Alternatif Strategi & KPI…'));
    setAiPhase('understanding');
    setAiStatusText(tr('Evaluating strategic options, trade-offs, and KPI structure…', 'Mengevaluasi opsi strategis, trade-off, dan struktur KPI…'));
    setErrorMsg(null);
    try {
      const ck = await loadCompanyKnowledgeState();
      const res = await runArahkanStrategy({
        session,
        aiSettings: resolveAiSettings(state.settings.ai),
        lang,
        professionalDocs: state.knowledgeDocs || [],
        professionalChunks: state.knowledgeChunks || [],
        companyKnowledge: ck,
        onPhaseChange: (p, detail) => {
          setAiPhase(p);
          if (detail) setAiStatusText(detail);
        },
      });
      if (!res.ok) {
        setAiPhase('error');
        setAiStatusText(res.error || tr('Strategy Development failed.', 'Penyusunan Strategi gagal.'));
        setErrorMsg(res.error || 'Strategy Development failed');
        return;
      }
      await replaceSession(res.session);
      setWorkTab('strategy');
      setAiPhase('completed');
      setAiStatusText(tr('3 strategic options and KPI framework are ready. Compare trade-offs or proceed to Work Plan.', '3 opsi strategi dan kerangka KPI siap ditinjau. Bandingkan trade-off atau lanjut ke Work Plan.'));
      toast(tr('Strategic alternatives & measurement framework generated', 'Alternatif strategi & KPI selesai disusun'));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleProposeDecision = async (session: ArahkanSession, strategyId: string) => {
    const updated = proposeDecision(session, {
      strategyId,
      rationale: decisionRationale,
      owner: decisionOwner || 'Brand / Marketing Lead',
      initialStatus: 'under_review',
    });
    await replaceSession(updated);
    setWorkTab('decisions');
    toast(tr('Strategy submitted for Decision Review', 'Strategi diajukan untuk Decision Review'));
  };

  const handleApproveDecision = async (session: ArahkanSession, decisionId: string) => {
    const owner = decisionOwner.trim() || 'Decision Owner';
    if (!confirm(tr(`Approve this strategic decision as ${owner}?`, `Setujui keputusan strategis ini sebagai ${owner}?`))) return;
    const updated = approveDecision(session, decisionId, { role: 'user', owner }, decisionRationale);
    await replaceSession(updated);
    setDecisionRationale('');
    toast(tr('Strategic Decision Approved', 'Keputusan Strategis Disetujui'), 'teal');
  };

  const handleRejectDecision = async (session: ArahkanSession, decisionId: string) => {
    const reason = decisionRationale.trim() || prompt(tr('Enter rejection rationale (required):', 'Masukkan alasan penolakan (wajib):')) || '';
    if (!reason.trim()) {
      setErrorMsg(tr('Rejection rationale is required.', 'Alasan penolakan wajib diisi.'));
      return;
    }
    const owner = decisionOwner.trim() || 'Decision Owner';
    const updated = rejectDecision(session, decisionId, { role: 'user', owner }, reason);
    await replaceSession(updated);
    setDecisionRationale('');
    toast(tr('Decision rejected', 'Keputusan ditolak'), 'terra');
  };

  const handleGenerateBrief = async (session: ArahkanSession) => {
    const updated = generateStrategicBrief(session);
    await replaceSession(updated);
    setWorkTab('brief');
    toast(tr('16-section Strategic Brief generated', 'Strategic Brief 16 bagian berhasil dibuat'));
  };

  const handleHandoverToWorkflow = async (session: ArahkanSession) => {
    const check = validateHandoverReadiness(session);
    if (!check.ready) {
      setErrorMsg(check.errors.join(' '));
      return;
    }
    const confirmedBy = handoverOwner.trim() || getApprovedDecision(session)?.owner || 'Decision Owner';
    if (
      !confirm(
        tr(
          `Create a new Workflow Project from the approved Strategic Brief (confirmed by ${confirmedBy})?`,
          `Buat Proyek Workflow baru dari Strategic Brief yang disetujui (dikonfirmasi oleh ${confirmedBy})?`,
        ),
      )
    ) {
      return;
    }
    const { session: updatedSession, project } = executeStrategicHandover(
      session,
      { role: 'user', confirmedBy },
      { department: handoverDept, owner: confirmedBy },
    );
    const pRes = await updateAndPersist((d) => {
      d.projects.push(project);
    });
    if (!pRes.ok) {
      setErrorMsg(pRes.error || 'Failed to persist Workflow Project');
      return;
    }
    await replaceSession(updatedSession);
    toast(tr(`Workflow Project "${project.name}" created`, `Proyek Workflow "${project.name}" berhasil dibuat`), 'teal');
    nav(`/planning/${project.id}/assessment`);
  };

  const handleExportBriefMd = (session: ArahkanSession) => {
    if (!session.brief) return;
    const md = formatStrategicBriefMarkdown(session.brief);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Strategic-Brief-${session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateWorkPlan = async (session: ArahkanSession) => {
    lastRetryRef.current = () => void handleGenerateWorkPlan(session);
    setBusyLabel(
      tr(
        'ARAHKAN is drafting a structured Work Plan from your strategic direction…',
        'ARAHKAN sedang menyusun draft Work Plan terstruktur dari arah strategis Anda…',
      ),
    );
    setAiPhase('understanding');
    setAiStatusText(tr('Translating strategic findings, priorities, and KPIs into a structured Work Plan…', 'Menerjemahkan temuan strategis, prioritas, dan KPI menjadi Work Plan terstruktur…'));
    setErrorMsg(null);
    try {
      const ck = await loadCompanyKnowledgeState();
      const res = await generateArahkanWorkPlan({
        session,
        planType: wpType,
        period: wpPeriod,
        customPeriodLabel: wpCustomPeriod,
        departmentName: wpType === 'department' ? wpDepartment : undefined,
        additionalGuidance: wpGuidance,
        aiSettings: resolveAiSettings(state.settings.ai),
        lang,
        professionalDocs: state.knowledgeDocs || [],
        professionalChunks: state.knowledgeChunks || [],
        companyKnowledge: ck,
        onPhaseChange: (p, detail) => {
          setAiPhase(p);
          if (detail) setAiStatusText(detail);
        },
      });
      if (!res.ok) {
        setAiPhase('error');
        setAiStatusText(res.error || tr('Work Plan generation failed.', 'Penyusunan Work Plan gagal.'));
        setErrorMsg(res.error || tr('Work Plan generation failed', 'Penyusunan Work Plan gagal'));
        return;
      }
      await replaceSession(res.session);
      setWpEditing(false);
      const hasClarify = Boolean(res.workPlan?.clarificationQuestions?.length);
      setAiPhase(hasClarify ? 'needs_input' : 'completed');
      setAiStatusText(
        hasClarify
          ? tr('Work Plan draft saved with a few items needing confirmation. Review, edit, and approve before handoff.', 'Draft Work Plan tersimpan dengan beberapa poin yang perlu konfirmasi. Tinjau, edit, dan setujui sebelum handoff.')
          : tr('Work Plan draft saved. Review, edit, and approve before operational handoff.', 'Draft Work Plan tersimpan. Tinjau, edit, dan setujui sebelum handoff operasional.'),
      );
      toast(
        tr(
          'Work Plan draft saved. Review, edit, and approve before operational handoff.',
          'Draft Work Plan tersimpan. Tinjau, edit, dan setujui sebelum handoff operasional.',
        ),
        'sage',
      );
    } finally {
      setBusyLabel(null);
    }
  };

  const handleApproveWorkPlan = async (session: ArahkanSession) => {
    if (!wpApprover.trim()) {
      setErrorMsg(tr('Enter your name to explicitly approve the Work Plan.', 'Masukkan nama Anda untuk menyetujui Work Plan secara eksplisit.'));
      return;
    }
    setErrorMsg(null);
    try {
      const approved = approveArahkanWorkPlan(session, { role: 'user', approvedBy: wpApprover.trim() });
      await replaceSession(approved);
      toast(tr('Work Plan approved for operational handoff.', 'Work Plan disetujui untuk handoff operasional.'), 'sage');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleHandoverWorkPlan = async (session: ArahkanSession) => {
    const check = validateWorkPlanHandoverReadiness(session);
    if (!check.ready) {
      setErrorMsg(check.errors.join(' '));
      return;
    }
    const actorName = wpApprover.trim() || session.workPlan?.approvedBy || decisionOwner.trim();
    if (!actorName) {
      setErrorMsg(tr('Enter confirmer name before handing off to Planning / Projects.', 'Masukkan nama pengonfirmasi sebelum handoff ke Planning / Projects.'));
      return;
    }
    setErrorMsg(null);
    const { session: updatedSession, project } = executeWorkPlanHandover(
      session,
      { role: 'user', confirmedBy: actorName },
      { department: session.workPlan?.departmentName || handoverDept, owner: handoverOwner.trim() || 'TBD' },
    );
    const pRes = await updateAndPersist((d) => {
      d.projects.push(project);
    });
    if (!pRes.ok) {
      setErrorMsg(pRes.error || 'Failed to persist Workflow Project');
      return;
    }
    await replaceSession(updatedSession);
    toast(tr(`Approved Work Plan transferred to Planning: "${project.name}"`, `Work Plan disetujui ditransfer ke Planning: "${project.name}"`), 'teal');
    nav(`/planning/${project.id}/assessment`);
  };

  const handleGenerateDeliverable = async (session: ArahkanSession, type: ArahkanDeliverableType) => {
    setErrorMsg(null);
    if (type === 'management_presentation') {
      setBusyLabel(
        tr(
          'Generating Management Presentation (.pptx) via Workflow Presentation Engine…',
          'Menyusun Presentasi Manajemen (.pptx) melalui Workflow Presentation Engine…',
        ),
      );
      setAiPhase('generating');
      setAiStatusText(tr('Building editable PowerPoint slides from your ARAHKAN session…', 'Menyusun slide PowerPoint editable dari sesi ARAHKAN Anda…'));
      try {
        const ck = await loadCompanyKnowledgeState();
        const res = await generateArahkanManagementPresentation({
          session,
          aiSettings: resolveAiSettings(state.settings.ai),
          lang,
          professionalDocs: state.knowledgeDocs || [],
          professionalChunks: state.knowledgeChunks || [],
          companyKnowledge: ck,
        });
        if (!res.ok || !res.deliverable) {
          setAiPhase('error');
          setAiStatusText(res.error || tr('Presentation generation failed.', 'Gagal menyusun presentasi.'));
          setErrorMsg(res.error || tr('Presentation generation failed', 'Gagal menyusun presentasi'));
          return;
        }
        await replaceSession(res.session);
        setActiveDelivId(res.deliverable.id);
        setAiPhase('completed');
        setAiStatusText(tr('Management Presentation (.pptx) is ready to review or download.', 'Presentasi Manajemen (.pptx) siap ditinjau atau diunduh.'));
        toast(
          tr(
            `Management Presentation generated (${res.deliverable.presentation?.slideCount || 0} slides)`,
            `Presentasi Manajemen selesai (${res.deliverable.presentation?.slideCount || 0} slide)`,
          ),
          'sage',
        );
      } finally {
        setBusyLabel(null);
      }
      return;
    }
    const { session: nextSess, deliverable } = generateArahkanDocumentDeliverable(session, type);
    await replaceSession(nextSess);
    setActiveDelivId(deliverable.id);
    toast(
      tr(
        `Generated ${DELIVERABLE_TYPE_LABELS[type].en} (v${deliverable.version})`,
        `${DELIVERABLE_TYPE_LABELS[type].id} (v${deliverable.version}) berhasil disusun`,
      ),
      'sage',
    );
  };

  const handleSendApprovedToWorkflowAgent = async (session: ArahkanSession) => {
    const check = validateAgentHandoffReadiness(session);
    if (!check.ready) {
      setErrorMsg(check.errors.join(' '));
      return;
    }
    const confirmer = agentHandoffConfirmer.trim() || wpApprover.trim() || decisionOwner.trim();
    if (!confirmer) {
      setErrorMsg(tr('Enter confirmer name before handing over to Workflow Agent.', 'Masukkan nama pengonfirmasi sebelum handoff ke Workflow Agent.'));
      return;
    }
    setErrorMsg(null);
    try {
      const { session: updatedSession, handoffPrompt } = recordWorkflowAgentHandoff(
        session,
        { role: 'user', confirmedBy: confirmer },
        { lang, operationalGoal: agentHandoffGoal },
      );
      await replaceSession(updatedSession);
      // Isolated handoff: invoke untouched Workflow Agent via its standard public runner API
      agentRunner.createNewSession();
      nav('/assistant');
      void agentRunner.sendInstruction(handoffPrompt);
      toast(
        tr(
          'Approved ARAHKAN direction sent to Workflow Agent for operational transformation.',
          'Arah strategis ARAHKAN yang disetujui dikirim ke Workflow Agent untuk transformasi operasional.',
        ),
        'teal',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  /* ==================== ACTIVE SESSION WORKSPACE ==================== */
  if (activeSession) {
    const approvedDec = getApprovedDecision(activeSession);
    const confirmedFacts = activeSession.facts.filter((f) => f.status === 'confirmed');
    const assumptions = activeSession.facts.filter((f) => f.kind === 'assumption' || f.status === 'assumption');
    const missingItems = activeSession.facts.filter((f) => f.kind === 'missing_info' || f.status === 'needs_confirmation');
    const handoverCheck = validateHandoverReadiness(activeSession);

    return (
      <div className="stack" style={{ gap: 18 }}>
        <div className="row between wrap gap">
          <button className="btn ghost sm" onClick={() => setActiveSessionId(null)}>
            ← {tr('Back to ARAHKAN', 'Kembali ke ARAHKAN')}
          </button>
          <div className="row gap wrap">
            <Badge tone={sessionTone(activeSession.status)}>{activeSession.status}</Badge>
            <Badge tone="grey">{formatScopeBadgeText(activeSession.scope)}</Badge>
            {activeSession.campaignNecessityGate && (
              <Badge
                tone={
                  activeSession.campaignNecessityGate.campaignNecessity === 'yes'
                    ? 'sage'
                    : activeSession.campaignNecessityGate.campaignNecessity === 'no'
                      ? 'terra'
                      : 'mustard'
                }
              >
                {tr('Campaign:', 'Kampanye:')} {activeSession.campaignNecessityGate.campaignNecessity.toUpperCase()} ({activeSession.campaignNecessityGate.assessmentStatus})
              </Badge>
            )}
            <Badge tone="grey">{STAGE_LABELS[activeSession.currentStage]?.[lang] || activeSession.currentStage}</Badge>
            {activeSession.status === 'archived' ? (
              <button className="btn ghost sm" onClick={() => void replaceSession(reopenArahkanSession(activeSession))}>
                {tr('Reopen Session', 'Buka Kembali Sesi')}
              </button>
            ) : (
              <button className="btn ghost sm" onClick={() => void replaceSession(archiveArahkanSession(activeSession))}>
                {tr('Archive', 'Arsipkan')}
              </button>
            )}
          </div>
        </div>

        <PageHeader
          title={activeSession.title}
          desc={`${activeSession.problemCategory} · ${tr('Updated', 'Diperbarui')} ${fmtDate(activeSession.updatedAt, lang)}`}
        />

        {/* Distinct ARAHKAN Strategic Advisor Companion with real-time execution states, retry & next-action guidance */}
        {(() => {
          const nextAction =
            activeSession.status === 'archived'
              ? undefined
              : !activeSession.analysis
                ? {
                    label: tr('Next: Run Situation Analysis →', 'Lanjut: Analisis Situasi →'),
                    onClick: () => void handleRunAnalysis(activeSession),
                    disabled: Boolean(busyLabel),
                  }
                : !activeSession.strategy
                  ? {
                      label: tr('Next: Develop Strategy & KPIs →', 'Lanjut: Susun Strategi & KPI →'),
                      onClick: () => void handleRunStrategy(activeSession),
                      disabled: Boolean(busyLabel),
                    }
                  : !activeSession.workPlan
                    ? {
                        label: tr('Next: Build Work Plan →', 'Lanjut: Susun Work Plan →'),
                        onClick: () => setWorkTab('workplan'),
                      }
                    : {
                        label: tr('Next: Deliverables & Handoff →', 'Lanjut: Deliverable & Handoff →'),
                        onClick: () => setWorkTab('brief'),
                      };
          return (
            <ArahkanCompanionBar
              phase={aiPhase}
              statusText={aiStatusText}
              compact
              nextAction={nextAction}
              onRetry={lastRetryRef.current || undefined}
            />
          );
        })()}

        {/* Interactive 7-Stage ARAHKAN Progress Stepper + Epistemic Governance Legend */}
        <div
          data-testid="arahkan-stage-stepper"
          style={{
            background: '#fafaf8',
            border: '1px solid #e2e8f0',
            borderRadius: 10,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
            {STAGE_ORDER.map((stg, idx) => {
              const curIdx = STAGE_ORDER.indexOf(activeSession.currentStage);
              const isDone = idx < curIdx;
              const isCurrent = idx === curIdx;
              const meta = STAGE_SHORT[stg];
              const targetTab: WorkTab =
                stg === 'A_audit' || stg === 'R_recognize'
                  ? 'discovery'
                  : stg === 'A_analyze'
                    ? 'analysis'
                    : stg === 'H_highlight' || stg === 'K_kpi'
                      ? 'strategy'
                      : stg === 'A_arrange'
                        ? 'workplan'
                        : 'brief';
              return (
                <button
                  key={stg}
                  type="button"
                  onClick={() => setWorkTab(targetTab)}
                  title={STAGE_LABELS[stg][lang]}
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: isCurrent ? '#1e3a5f' : isDone ? '#eef2f6' : 'transparent',
                    color: isCurrent ? '#ffffff' : isDone ? '#1e3a5f' : '#64748b',
                    border: isCurrent ? '1px solid #1e3a5f' : '1px solid #e2e8f0',
                    fontSize: 11.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: isCurrent ? 700 : isDone ? 600 : 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10,
                      fontWeight: 700,
                      background: isCurrent ? 'rgba(255,255,255,0.2)' : isDone ? '#1e3a5f' : '#e2e8f0',
                      color: isCurrent || isDone ? '#ffffff' : '#475569',
                      flexShrink: 0,
                    }}
                  >
                    {isDone ? '✓' : meta.code}
                  </span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{meta[lang]}</span>
                </button>
              );
            })}
          </div>
          <div className="row between wrap gap" style={{ fontSize: 11.5, color: '#475569' }}>
            <div className="row gap wrap" style={{ gap: 10 }}>
              <span><b style={{ color: '#1e293b' }}>{tr('Flow:', 'Alur:')}</b> {tr('1. Strategic Analysis (A·R·A) → 2. Recommendations & KPIs (H·K) → 3. Work Plan & Handoff (A·N)', '1. Analisis Strategis (A·R·A) → 2. Rekomendasi & KPI (H·K) → 3. Work Plan & Handoff (A·N)')}</span>
            </div>
            <div className="row gap wrap" style={{ gap: 6 }}>
              <Badge tone="sage">{tr('Verified Fact', 'Fakta Terverifikasi')}</Badge>
              <Badge tone="teal">{tr('AI Recommendation', 'Rekomendasi AI')}</Badge>
              <Badge tone="mustard">{tr('Assumption', 'Asumsi')}</Badge>
              <Badge tone="terra">{tr('Missing Info', 'Info Kurang')}</Badge>
            </div>
          </div>
        </div>

        {errorMsg && <Alerts errors={[errorMsg]} />}
        {busyLabel && <Alerts tone="teal" errors={[busyLabel]} />}

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 310px', gap: 18, alignItems: 'start' }}>
          {/* MAIN AREA */}
          <div className="stack" style={{ gap: 16 }}>
            <nav className="tabs" style={{ margin: 0, flexWrap: 'wrap', rowGap: 4 }}>
              {(
                [
                  ['discovery', tr('1. Discovery', '1. Discovery')],
                  ['analysis', tr('2. Analysis & Readiness', '2. Analisis & Kesiapan')],
                  ['strategy', tr('3. Strategy & KPIs', '3. Strategi & KPI')],
                  ['workplan', tr('4. Work Plan', '4. Work Plan')],
                  ['ledger', tr(`5. Fact Ledger (${activeSession.facts.length})`, `5. Fact Ledger (${activeSession.facts.length})`)],
                  ['decisions', tr('6. Decision Review', '6. Decision Review')],
                  ['brief', tr('7. Report & Handoff', '7. Laporan & Handoff')],
                ] as [WorkTab, string][]
              ).map(([k, lbl]) => (
                <a
                  key={k}
                  href="#/arahkan"
                  className={workTab === k ? 'active' : ''}
                  onClick={(e) => {
                    e.preventDefault();
                    setWorkTab(k);
                  }}
                >
                  {lbl}
                </a>
              ))}
            </nav>

            {/* WORK TAB 1: HYBRID DISCOVERY */}
            {workTab === 'discovery' && (
              <div className="stack" style={{ gap: 14 }}>
                <Card
                  title={tr('Open Conversation & Discovery', 'Percakapan Terbuka & Discovery')}
                  desc={tr(
                    'Describe context freely. ARAHKAN separates confirmed facts, assumptions, and missing information without forcing a campaign.',
                    'Ceritakan konteks secara bebas. ARAHKAN memisahkan fakta terkonfirmasi, asumsi, dan informasi yang belum tersedia tanpa langsung memaksakan campaign.',
                  )}
                >
                  <div className="stack" style={{ gap: 10, maxHeight: 360, overflowY: 'auto', marginBottom: 12 }}>
                    {activeSession.messages.map((m) => (
                      <div
                        key={m.id}
                        className="subcard"
                        style={{
                          background: m.role === 'user' ? 'var(--bg-soft, #f4f6f9)' : '#fff',
                          borderLeft: m.role === 'assistant' ? '3px solid #1e3a5f' : undefined,
                        }}
                      >
                        <div className="row between" style={{ marginBottom: 4 }}>
                          <b style={{ fontSize: 12 }}>{m.role === 'user' ? tr('You', 'Anda') : 'ARAHKAN AI'}</b>
                          <small className="muted">{fmtDate(m.ts, lang)}</small>
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{m.content}</div>
                      </div>
                    ))}
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    <TextArea
                      rows={3}
                      value={chatInput}
                      onChange={setChatInput}
                      placeholder={tr('Add business context, constraints, or answer questions…', 'Tambahkan konteks bisnis, kendala, atau jawab pertanyaan…')}
                    />
                    <div className="row between wrap gap">
                      <button
                        className="btn"
                        disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                        onClick={() => void runDiscovery(activeSession, chatInput)}
                      >
                        {tr('Send to ARAHKAN Discovery', 'Kirim ke ARAHKAN Discovery')}
                      </button>
                      <button
                        className="btn ghost"
                        disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                        onClick={() => void handleRunAnalysis(activeSession)}
                      >
                        {tr('Proceed to Situation Analysis →', 'Lanjut ke Situation Analysis →')}
                      </button>
                    </div>
                  </div>
                </Card>

                {activeSession.guidedQuestions.length > 0 && (
                  <Card
                    title={tr('Dynamic Guided Assessment', 'Guided Assessment Dinamis')}
                    desc={tr('Answer relevant questions or proceed with limited data (limitations will be marked transparently).', 'Jawab pertanyaan relevan atau lanjutkan dengan data terbatas (keterbatasan akan ditandai secara transparan).')}
                  >
                    <div className="stack" style={{ gap: 10 }}>
                      {activeSession.guidedQuestions.map((q) => (
                        <div key={q.id} className="subcard">
                          <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                            <b>{q.topic}</b>
                            <Badge tone={q.answered ? 'sage' : q.priority === 'critical' ? 'terra' : 'mustard'}>
                              {q.answered ? tr('Answered', 'Terjawab') : q.priority.toUpperCase()}
                            </Badge>
                          </div>
                          <p style={{ margin: '4px 0', fontSize: 13.5 }}>{q.question}</p>
                          <p className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                            {tr('Why this matters:', 'Alasan:')} {q.reason}
                          </p>
                          {q.answered ? (
                            <div style={{ fontSize: 13 }}>
                              <b>{tr('Answer:', 'Jawaban:')}</b> {q.answer}
                            </div>
                          ) : (
                            <div className="row gap">
                              <div style={{ flex: 1 }}>
                                <TextInput
                                  value={answerDrafts[q.id] || ''}
                                  onChange={(v) => setAnswerDrafts((p) => ({ ...p, [q.id]: v }))}
                                  placeholder={tr('Enter factual answer…', 'Masukkan jawaban faktual…')}
                                />
                              </div>
                              <button className="btn sm" onClick={() => void handleAnswerGuidedQuestion(activeSession, q.id)}>
                                {tr('Save Fact', 'Simpan Fakta')}
                              </button>
                              <button
                                type="button"
                                className="btn ghost sm"
                                disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                                title={tr('Ask ARAHKAN to help frame or estimate this question using existing session context', 'Minta ARAHKAN membantu menjelaskan atau memetakan pertanyaan ini dari konteks yang ada')}
                                onClick={() =>
                                  void runDiscovery(
                                    activeSession,
                                    tr(
                                      `I am not sure how to answer "${q.topic}: ${q.question}". Help me break down what information to check or what safe assumption we can note.`,
                                      `Saya belum yakin cara menjawab "${q.topic}: ${q.question}". Bantu saya memecah informasi apa yang perlu dicek atau asumsi aman apa yang bisa dicatat.`,
                                    ),
                                  )
                                }
                              >
                                {tr('Ask ARAHKAN', 'Tanya ARAHKAN')}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            )}

            {/* WORK TAB 2: SITUATION ANALYSIS */}
            {workTab === 'analysis' && (
              <Card
                title={tr('Situation Analysis & Framework Selection', 'Situation Analysis & Pemilihan Framework')}
                actions={
                  <button
                    className="btn sm"
                    disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                    onClick={() => void handleRunAnalysis(activeSession)}
                  >
                    {activeSession.analysis ? tr('Regenerate Analysis', 'Analisis Ulang') : tr('Run Situation Analysis', 'Jalankan Situation Analysis')}
                  </button>
                }
              >
                {!activeSession.analysis ? (
                  <Empty
                    title={tr('No Situation Analysis yet', 'Belum ada Situation Analysis')}
                    desc={tr('Run Situation Analysis to classify the problem, select relevant frameworks, and identify root causes.', 'Jalankan Situation Analysis untuk mengklasifikasikan masalah, memilih framework relevan, dan mengidentifikasi akar masalah.')}
                  />
                ) : (
                  <div className="stack" style={{ gap: 14 }}>
                    <div className="subcard">
                      <div className="row between wrap gap">
                        <b>{tr('Problem Statement', 'Pernyataan Masalah')}</b>
                        <Badge tone="teal">{activeSession.analysis.recommendedInterventionType}</Badge>
                      </div>
                      <p style={{ marginTop: 6 }}>{activeSession.analysis.problemStatement}</p>
                      <p className="muted" style={{ marginTop: 6, fontSize: 12.5 }}>
                        <b>{tr('Intervention Rationale:', 'Alasan Jenis Intervensi:')}</b> {activeSession.analysis.interventionRationale}
                      </p>
                    </div>

                    <div className="subcard">
                      <b>{tr('Situation Summary', 'Ringkasan Situasi')}</b>
                      <p style={{ marginTop: 6 }}>{activeSession.analysis.situationSummary}</p>
                    </div>

                    {activeSession.analysis.selectedFrameworks.length > 0 && (
                      <div className="stack" style={{ gap: 8 }}>
                        <b>{tr('Selected Frameworks', 'Framework yang Dipilih')}</b>
                        {activeSession.analysis.selectedFrameworks.map((fw, idx) => (
                          <div key={idx} className="subcard">
                            <b>{fw.name}</b>
                            <p style={{ fontSize: 13, marginTop: 4 }}><b>Why:</b> {fw.whyThisFramework}</p>
                            <p style={{ fontSize: 13 }}><b>Insight:</b> {fw.resultingInsight}</p>
                            <p className="muted" style={{ fontSize: 12 }}><b>Limitations:</b> {fw.limitations}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {activeSession.analysis.rootCauseHypotheses.length > 0 && (
                      <div className="stack" style={{ gap: 6 }}>
                        <b>{tr('Root Cause Hypotheses', 'Hipotesis Akar Masalah')}</b>
                        {activeSession.analysis.rootCauseHypotheses.map((r, i) => (
                          <div key={i} className="row between wrap gap subcard">
                            <div>
                              <div>{r.hypothesis}</div>
                              <small className="muted">{r.evidence}</small>
                            </div>
                            <Badge tone={infoTone(r.status)}>{r.status}</Badge>
                          </div>
                        ))}
                      </div>
                    )}

                    {activeSession.analysis.audienceInsights && (
                      <div className="subcard">
                        <div className="row between">
                          <b>{tr('Audience Insights', 'Insight Audiens')}</b>
                          <Badge tone={infoTone(activeSession.analysis.audienceInsights.status)}>
                            {activeSession.analysis.audienceInsights.status}
                          </Badge>
                        </div>
                        <p style={{ fontSize: 13, marginTop: 6 }}>
                          <b>Segments:</b> {activeSession.analysis.audienceInsights.segments.join(', ')}
                        </p>
                        <p style={{ fontSize: 13 }}>
                          <b>Pain Points:</b> {activeSession.analysis.audienceInsights.needsAndPainPoints.join('; ')}
                        </p>
                        <p style={{ fontSize: 13 }}>
                          <b>Decision Factors:</b> {activeSession.analysis.audienceInsights.decisionFactors.join('; ')}
                        </p>
                      </div>
                    )}

                    <Alerts tone="mustard" errors={[`${tr('Limitations:', 'Keterbatasan:')} ${activeSession.analysis.limitationsNote}`]} />

                    {/* PHASE 3: CAMPAIGN NECESSITY GATE PANEL */}
                    {(() => {
                      const gate = activeSession.campaignNecessityGate || activeSession.analysis?.campaignNecessityGate;
                      const curDecision: CampaignNecessityDecision = gate?.campaignNecessity || 'not_yet';
                      const curStatus = gate?.assessmentStatus || 'draft';
                      return (
                        <div className="subcard" style={{ borderLeft: '4px solid #1e3a5f', background: '#f8fafc' }}>
                          <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                            <b>{tr('Campaign Necessity Gate (Management Decision)', 'Campaign Necessity Gate (Keputusan Manajemen)')}</b>
                            <div className="row gap">
                              <Badge tone={curDecision === 'yes' ? 'sage' : curDecision === 'no' ? 'terra' : 'mustard'}>
                                {curDecision.toUpperCase()}
                              </Badge>
                              <Badge tone={curStatus === 'approved' ? 'sage' : curStatus === 'reviewed' ? 'teal' : 'grey'}>
                                {curStatus.toUpperCase()}
                              </Badge>
                            </div>
                          </div>
                          <div style={{ marginBottom: 8 }}>
                            <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                              <div className="row gap wrap" style={{ alignItems: 'center' }}>
                                <b style={{ fontSize: 13 }}>{tr('Decision Rationale:', 'Justifikasi Keputusan:')}</b>
                                <Badge tone={gate?.rationaleSource === 'user_edited' ? 'teal' : 'grey'}>
                                  {gate?.rationaleSource === 'user_edited'
                                    ? tr('User Edited', 'Diedit Pengguna')
                                    : tr('AI Recommendation', 'Rekomendasi AI')}
                                </Badge>
                              </div>
                              {!editingRationale && activeSession.status !== 'archived' && (
                                <button
                                  type="button"
                                  className="btn ghost sm"
                                  data-testid="btn-edit-rationale"
                                  onClick={() => {
                                    setRationaleDraft(gate?.decisionRationale || activeSession.analysis?.interventionRationale || '');
                                    setEditingRationale(true);
                                  }}
                                >
                                  {tr('Edit Rationale', 'Edit Justifikasi')}
                                </button>
                              )}
                            </div>
                            {editingRationale ? (
                              <div className="stack" style={{ gap: 6, marginTop: 4 }}>
                                <textarea
                                  className="input"
                                  rows={3}
                                  data-testid="input-rationale"
                                  value={rationaleDraft}
                                  onChange={(e) => setRationaleDraft(e.target.value)}
                                />
                                <div className="row gap">
                                  <button
                                    type="button"
                                    className="btn sm"
                                    data-testid="btn-save-rationale"
                                    disabled={!rationaleDraft.trim()}
                                    onClick={() => {
                                      void replaceSession(
                                        updateCampaignNecessityGate(
                                          activeSession,
                                          { decisionRationale: rationaleDraft.trim() },
                                          { role: 'user', name: decisionOwner || 'Authorized User' },
                                        ),
                                      );
                                      setEditingRationale(false);
                                      toast(tr('Decision rationale updated (AI original preserved)', 'Justifikasi keputusan diperbarui (versi asli AI tetap disimpan)'));
                                    }}
                                  >
                                    {tr('Save Rationale', 'Simpan Justifikasi')}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn ghost sm"
                                    onClick={() => setEditingRationale(false)}
                                  >
                                    {tr('Cancel', 'Batal')}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <p style={{ fontSize: 13, margin: 0 }}>
                                  {gate?.decisionRationale || activeSession.analysis?.interventionRationale}
                                </p>
                                {gate?.rationaleSource === 'user_edited' && (
                                  <div style={{ fontSize: 11.5, marginTop: 6, padding: '6px 8px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 6 }}>
                                    <div className="muted">
                                      {tr('Edited by', 'Diedit oleh')}: <b>{gate.rationaleEditedBy || 'Authorized User'}</b>
                                      {gate.rationaleEditedAt ? ` · ${gate.rationaleEditedAt.slice(0, 19).replace('T', ' ')}` : ''}
                                    </div>
                                    {gate.originalAiRationale && (
                                      <div className="muted" style={{ marginTop: 3 }}>
                                        <b>{tr('Original AI Recommendation:', 'Rekomendasi Asli AI:')}</b> {gate.originalAiRationale}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                          {gate?.readinessPrerequisites?.length ? (
                            <div style={{ fontSize: 12.5, marginBottom: 8 }}>
                              <b>{tr('Readiness Prerequisites:', 'Prasyarat Kesiapan:')}</b>
                              <ul style={{ margin: '4px 0 0 18px' }}>
                                {gate.readinessPrerequisites.map((p, i) => <li key={i}>{p}</li>)}
                              </ul>
                            </div>
                          ) : null}
                          <div className="row wrap gap" style={{ marginTop: 10, alignItems: 'center' }}>
                            <Select
                              value={curDecision}
                              onChange={(v) =>
                                void replaceSession(
                                  updateCampaignNecessityGate(
                                    activeSession,
                                    { campaignNecessity: v as CampaignNecessityDecision },
                                    { role: 'user', name: decisionOwner || 'Authorized User' },
                                  ),
                                )
                              }
                              options={[
                                { value: 'yes', label: tr('YES — Campaign Justified', 'YA — Kampanye Tepat') },
                                { value: 'no', label: tr('NO — Non-Marketing Intervention', 'TIDAK — Intervensi Non-Marketing') },
                                { value: 'not_yet', label: tr('NOT YET — Prerequisites Unresolved', 'BELUM SEKARANG — Prasyarat Belum Siap') },
                              ]}
                            />
                            <button
                              className="btn ghost sm"
                              disabled={activeSession.status === 'archived'}
                              onClick={() =>
                                void replaceSession(
                                  updateCampaignNecessityGate(
                                    activeSession,
                                    { assessmentStatus: 'reviewed' },
                                    { role: 'user', name: decisionOwner || 'Authorized User' },
                                  ),
                                )
                              }
                            >
                              {tr('Mark Reviewed', 'Tandai Direview')}
                            </button>
                            <button
                              className="btn sm"
                              disabled={activeSession.status === 'archived'}
                              onClick={() =>
                                void replaceSession(
                                  updateCampaignNecessityGate(
                                    activeSession,
                                    { assessmentStatus: 'approved' },
                                    { role: 'user', name: decisionOwner || 'Authorized User' },
                                  ),
                                )
                              }
                            >
                              {tr('Approve Gate Decision', 'Setujui Keputusan Gate')}
                            </button>
                          </div>
                          {curDecision !== 'yes' && (
                            <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                              {tr(
                                'Executable campaign handoff to Workflow Management is disabled while Campaign Necessity is NO or NOT YET.',
                                'Handoff kampanye ke Workflow Management dinonaktifkan selama Campaign Necessity berstatus TIDAK atau BELUM SEKARANG.',
                              )}
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {/* PHASE 3: 10-DIMENSION READINESS ASSESSMENT PANEL */}
                    {(() => {
                      const dims = activeSession.readinessAssessment?.length
                        ? activeSession.readinessAssessment
                        : activeSession.analysis?.readinessAssessment?.length
                          ? activeSession.analysis.readinessAssessment
                          : createDefaultReadinessAssessment(lang);
                      return (
                        <div className="stack" style={{ gap: 8 }}>
                          <b>{tr('Readiness Assessment (10 Dimensions — Editable)', 'Penilaian Kesiapan (10 Dimensi — Dapat Diedit)')}</b>
                          {dims.map((dim) => (
                            <div key={dim.key} className="subcard row between wrap gap" style={{ alignItems: 'flex-start' }}>
                              <div style={{ flex: 1, minWidth: 220 }}>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>{dim.label}</div>
                                {dim.evidence && <div style={{ fontSize: 12.5, marginTop: 2 }}>{dim.evidence}</div>}
                                {dim.missingRequirements.length > 0 && (
                                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                    {tr('Missing:', 'Belum tersedia:')} {dim.missingRequirements.join('; ')}
                                  </div>
                                )}
                              </div>
                              <Select
                                value={dim.status}
                                onChange={(v) =>
                                  void replaceSession(
                                    updateReadinessDimension(activeSession, dim.key, { status: v as ReadinessStatus }),
                                  )
                                }
                                options={[
                                  { value: 'READY', label: 'READY' },
                                  { value: 'PARTIALLY_READY', label: 'PARTIALLY_READY' },
                                  { value: 'NOT_READY', label: 'NOT_READY' },
                                  { value: 'UNKNOWN', label: 'UNKNOWN' },
                                ]}
                              />
                            </div>
                          ))}
                        </div>
                      );
                    })()}

                    <div className="row">
                      <button
                        className="btn"
                        disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                        onClick={() => void handleRunStrategy(activeSession)}
                      >
                        {tr('Develop Strategic Alternatives & KPIs →', 'Susun Alternatif Strategi & KPI →')}
                      </button>
                    </div>
                  </div>
                )}
              </Card>
            )}

            {/* WORK TAB 3: STRATEGY, ALTERNATIVES & KPI */}
            {workTab === 'strategy' && (
              <div className="stack" style={{ gap: 14 }}>
                <Card
                  title={tr('Strategic Alternatives Comparison', 'Perbandingan Alternatif Strategi')}
                  actions={
                    <button
                      className="btn sm"
                      disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                      onClick={() => void handleRunStrategy(activeSession)}
                    >
                      {activeSession.strategy ? tr('Regenerate Strategy', 'Susun Ulang') : tr('Generate Strategy', 'Susun Strategi')}
                    </button>
                  }
                >
                  {!activeSession.strategy ? (
                    <Empty
                      title={tr('No Strategic Options yet', 'Belum ada Pilihan Strategi')}
                      desc={tr('Generate Strategic Development to compare Recommended, Alternative A, and Alternative B.', 'Jalankan Strategic Development untuk membandingkan Rekomendasi Utama, Alternatif A, dan Alternatif B.')}
                    />
                  ) : (
                    <div className="stack" style={{ gap: 14 }}>
                      {activeSession.strategy.options.map((opt) => (
                        <div key={opt.id} className="subcard" style={{ borderLeft: opt.tier === 'recommended' ? '4px solid #1e3a5f' : undefined }}>
                          <div className="row between wrap gap">
                            <div>
                              <Badge tone={opt.tier === 'recommended' ? 'teal' : 'grey'}>{opt.tier.toUpperCase()}</Badge>{' '}
                              <b style={{ fontSize: 15 }}>{opt.title}</b>
                            </div>
                            <div className="row gap">
                              <Badge tone={infoTone(opt.status)}>{opt.status}</Badge>
                              <Badge tone="grey">{opt.interventionType}</Badge>
                            </div>
                          </div>
                          <p style={{ marginTop: 8, fontSize: 13.5 }}>{opt.strategicRationale}</p>
                          <div className="grid g2" style={{ marginTop: 8, fontSize: 12.5 }}>
                            <div><b>Expected Outcome:</b> {opt.expectedOutcome}</div>
                            <div><b>Required Resources:</b> {opt.requiredResources}</div>
                            <div><b>Advantages:</b> {opt.advantages.join('; ')}</div>
                            <div><b>Limitations & Risks:</b> {[...opt.limitations, ...opt.risks].join('; ')}</div>
                          </div>
                          <div className="row" style={{ marginTop: 10 }}>
                            <button
                              className="btn sm"
                              disabled={activeSession.status === 'archived'}
                              onClick={() => void handleProposeDecision(activeSession, opt.id)}
                            >
                              {tr('Select for Decision Review', 'Ajukan ke Decision Review')}
                            </button>
                          </div>
                        </div>
                      ))}

                      <div className="subcard">
                        <b>{tr('KPI & Measurement Framework', 'Kerangka KPI & Pengukuran')}</b>
                        <div className="table-wrap" style={{ marginTop: 8 }}>
                          <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
                            <thead>
                              <tr>
                                <th style={{ width: '28%' }}>KPI</th>
                                <th style={{ width: '15%' }}>Group</th>
                                <th style={{ width: '18%' }}>Baseline</th>
                                <th style={{ width: '25%' }}>{tr('Target / Benchmark', 'Target / Benchmark')}</th>
                                <th style={{ width: '14%' }}>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeSession.strategy.kpis.map((k) => (
                                <tr key={k.id}>
                                  <td>
                                    <b>{k.name}</b>
                                    <div className="muted" style={{ fontSize: 11.5 }}>{k.measurementMethod} · {k.dataSource}</div>
                                  </td>
                                  <td><Badge tone="grey">{k.group}</Badge></td>
                                  <td style={{ fontSize: 12.5 }}>{k.baseline}</td>
                                  <td style={{ fontSize: 12.5 }}>
                                    <div>{k.target}{k.target !== 'NEEDS_CONFIRMATION' && k.unit ? ` ${k.unit}` : ''}</div>
                                    {k.proposedBenchmark && (
                                      <div className="muted" style={{ fontSize: 11.5 }}>
                                        {tr('Proposed Benchmark:', 'Benchmark Usulan:')} {k.proposedBenchmark}{k.unit ? ` ${k.unit}` : ''}
                                      </div>
                                    )}
                                  </td>
                                  <td><Badge tone={infoTone(k.status)}>{k.status}</Badge></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="subcard">
                        <b>{tr('Strategic Action Plan (High-Level Initiatives)', 'Rencana Aksi Strategis')}</b>
                        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                          {activeSession.strategy.actionPlan.map((a) => (
                            <div key={a.id} className="row between wrap gap">
                              <div>
                                <b>{a.title}</b> ({a.recommendedTimeline})
                                <div className="muted" style={{ fontSize: 12 }}>{a.description} · Budget: {a.budgetConsideration}</div>
                              </div>
                              <Badge tone="teal">{a.priority}</Badge>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </Card>
              </div>
            )}

            {/* WORK TAB 4: STRUCTURED WORK PLAN (DEPARTMENT & PROJECT, ADAPTIVE HORIZON) */}
            {workTab === 'workplan' && (
              <div className="stack" style={{ gap: 16 }} data-testid="arahkan-workplan-tab">
                <Card
                  title={tr('Structured Work Plan (ARAHKAN — Arrange Stage)', 'Work Plan Terstruktur (ARAHKAN — Tahap Arrange)')}
                  desc={tr(
                    'Translate strategic priorities into an editable Department or Project Work Plan with an adaptive planning horizon. Drafts require explicit user approval before handoff to Planning / Projects.',
                    'Terjemahkan prioritas strategis menjadi Work Plan Departemen atau Proyek yang dapat diedit dengan periode adaptif. Draft memerlukan persetujuan eksplisit pengguna sebelum handoff ke Planning / Projects.',
                  )}
                >
                  <div className="grid g3" style={{ gap: 12, marginBottom: 12 }}>
                    <Field
                      label={tr('Work Plan Type', 'Jenis Work Plan')}
                      hint={tr('Choose Department for recurring team programs, or Project for a focused initiative.', 'Pilih Departemen untuk program tim berkala, atau Proyek untuk inisiatif terfokus.')}
                    >
                      <Select
                        value={wpType}
                        onChange={(v) => setWpType(v as WorkPlanType)}
                        options={[
                          { value: 'department', label: tr('Department Work Plan', 'Work Plan Departemen') },
                          { value: 'project', label: tr('Project Work Plan', 'Work Plan Proyek') },
                        ]}
                      />
                    </Field>
                    <Field
                      label={tr('Adaptive Planning Period', 'Periode Perencanaan Adaptif')}
                      hint={tr('Phasing and milestones adapt automatically to this horizon.', 'Tahapan dan milestone menyesuaikan otomatis dengan periode ini.')}
                    >
                      <Select
                        value={wpPeriod}
                        onChange={(v) => setWpPeriod(v as WorkPlanPeriod)}
                        options={(Object.keys(WORK_PLAN_PERIOD_LABELS) as WorkPlanPeriod[]).map((k) => ({
                          value: k,
                          label: WORK_PLAN_PERIOD_LABELS[k][lang],
                        }))}
                      />
                    </Field>
                    {wpType === 'department' ? (
                      <Field
                        label={tr('Department', 'Departemen')}
                        hint={tr('Which team or function owns this work plan.', 'Tim atau fungsi yang menjalankan work plan ini.')}
                      >
                        <TextInput
                          value={wpDepartment}
                          onChange={setWpDepartment}
                          placeholder={tr('e.g. Creative & Marketing', 'cth. Creative & Marketing')}
                        />
                      </Field>
                    ) : (
                      <Field
                        label={tr('Custom Period (if Custom)', 'Periode Kustom (jika Custom)')}
                        hint={tr('Only needed if you selected Custom Period.', 'Diisi hanya jika Anda memilih Periode Kustom.')}
                      >
                        <TextInput
                          value={wpCustomPeriod}
                          onChange={setWpCustomPeriod}
                          placeholder={tr('e.g. 6 Weeks / Q2 2027', 'cth. 6 Minggu / Q2 2027')}
                        />
                      </Field>
                    )}
                  </div>
                  {wpType === 'department' && wpPeriod === 'custom' && (
                    <div style={{ marginBottom: 12 }}>
                      <Field label={tr('Custom Horizon Label', 'Label Periode Kustom')}>
                        <TextInput
                          value={wpCustomPeriod}
                          onChange={setWpCustomPeriod}
                          placeholder={tr('e.g. 45 Days / H2 2027', 'cth. 45 Hari / Semester 2 2027')}
                        />
                      </Field>
                    </div>
                  )}
                  <Field label={tr('Additional Scope or Constraints (Optional)', 'Arahan atau Batasan Tambahan (Opsional)')}>
                    <TextInput
                      value={wpGuidance}
                      onChange={setWpGuidance}
                      placeholder={tr(
                        'e.g. Focus on brand governance, content production capacity, and quarterly review cadence',
                        'cth. Fokus pada tata kelola brand, kapasitas produksi konten, dan ritme evaluasi kuartalan',
                      )}
                    />
                  </Field>
                  {!activeSession.analysis && !activeSession.strategy && (
                    <div style={{ marginBottom: 12 }}>
                      <Alerts
                        tone="mustard"
                        errors={[
                          tr(
                            'Complete Situation Analysis (Tab 2) or Strategy & KPIs (Tab 3) first so the Work Plan is derived from ARAHKAN strategic findings rather than generated as a standalone task list.',
                            'Selesaikan Analisis & Kesiapan (Tab 2) atau Strategi & KPI (Tab 3) terlebih dahulu agar Work Plan diturunkan dari temuan strategis ARAHKAN, bukan sekadar daftar tugas terpisah.',
                          ),
                        ]}
                      />
                    </div>
                  )}
                  <div className="row between wrap gap" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn"
                      data-testid="btn-generate-workplan"
                      disabled={
                        Boolean(busyLabel) ||
                        activeSession.status === 'archived' ||
                        (!activeSession.analysis && !activeSession.strategy)
                      }
                      onClick={() => void handleGenerateWorkPlan(activeSession)}
                    >
                      {activeSession.workPlan
                        ? tr('Regenerate Work Plan Draft', 'Susun Ulang Draft Work Plan')
                        : tr('Generate Work Plan Draft', 'Susun Draft Work Plan')}
                    </button>
                    {activeSession.workPlan && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setWpEditing((v) => !v)}
                      >
                        {wpEditing ? tr('Done Editing', 'Selesai Edit') : tr('Edit Draft', 'Edit Draft')}
                      </button>
                    )}
                  </div>
                </Card>

                {activeSession.workPlan ? (
                  <Card
                    title={activeSession.workPlan.title}
                    desc={`${activeSession.workPlan.planType === 'department' ? tr('Department Work Plan', 'Work Plan Departemen') : tr('Project Work Plan', 'Work Plan Proyek')}${activeSession.workPlan.departmentName ? ` · ${activeSession.workPlan.departmentName}` : ''} · ${activeSession.workPlan.periodLabel}`}
                    actions={
                      <Badge tone={activeSession.workPlan.approvalStatus === 'approved' ? 'sage' : 'mustard'}>
                        {activeSession.workPlan.approvalStatus.toUpperCase()}
                      </Badge>
                    }
                  >
                    <div className="stack" style={{ gap: 16 }}>
                      {wpEditing ? (
                        <div className="stack" style={{ gap: 10, padding: 12, background: '#fafaf8', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                          <Field label={tr('Plan Title', 'Judul Rencana')}>
                            <TextInput
                              value={activeSession.workPlan.title}
                              onChange={(val) =>
                                void replaceSession(
                                  updateArahkanWorkPlan(activeSession, (wp) => ({ ...wp, title: val }), 'Updated Work Plan title'),
                                )
                              }
                            />
                          </Field>
                          <Field label={tr('Primary Objective', 'Tujuan Utama')}>
                            <TextArea
                              rows={2}
                              value={activeSession.workPlan.objective}
                              onChange={(val) =>
                                void replaceSession(
                                  updateArahkanWorkPlan(activeSession, (wp) => ({ ...wp, objective: val }), 'Updated Work Plan objective'),
                                )
                              }
                            />
                          </Field>
                          <div className="grid g2" style={{ gap: 10 }}>
                            <Field label={tr('Budget Summary', 'Ringkasan Anggaran')}>
                              <TextInput
                                value={activeSession.workPlan.budgetSummary}
                                onChange={(val) =>
                                  void replaceSession(
                                    updateArahkanWorkPlan(activeSession, (wp) => ({ ...wp, budgetSummary: val }), 'Updated Work Plan budget summary'),
                                  )
                                }
                              />
                            </Field>
                            <Field label={tr('Resource Summary', 'Ringkasan Sumber Daya')}>
                              <TextInput
                                value={activeSession.workPlan.resourceSummary}
                                onChange={(val) =>
                                  void replaceSession(
                                    updateArahkanWorkPlan(activeSession, (wp) => ({ ...wp, resourceSummary: val }), 'Updated Work Plan resource summary'),
                                  )
                                }
                              />
                            </Field>
                          </div>
                        </div>
                      ) : (
                        <div style={{ padding: '10px 14px', background: '#fafaf8', borderLeft: '3px solid #1e3a5f', borderRadius: 6 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#1e3a5f', marginBottom: 4 }}>
                            {tr('OBJECTIVE & STRATEGIC PRIORITIES', 'TUJUAN & PRIORITAS STRATEGIS')}
                          </div>
                          <p style={{ margin: '0 0 8px', fontSize: 13.5, color: '#1e293b' }}>{activeSession.workPlan.objective}</p>
                          {activeSession.workPlan.strategicPriorities.length > 0 && (
                            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#334155' }}>
                              {activeSession.workPlan.strategicPriorities.map((pr, idx) => (
                                <li key={idx}>{pr}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* Programs & Activities */}
                      <div className="stack" style={{ gap: 12 }}>
                        {activeSession.workPlan.programs.map((prog) => (
                          <div key={prog.id} style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
                            <div className="row between wrap gap" style={{ marginBottom: 6 }}>
                              <div>
                                <b style={{ fontSize: 14, color: '#0f172a' }}>{prog.title}</b>
                                <div className="muted" style={{ fontSize: 12.5 }}>{prog.objective}</div>
                              </div>
                              <div className="row gap">
                                <Badge tone={prog.priority === 'High' ? 'terra' : prog.priority === 'Low' ? 'grey' : 'teal'}>{prog.priority}</Badge>
                                <Badge tone={infoTone(prog.status)}>{prog.status}</Badge>
                              </div>
                            </div>
                            <div className="table-wrap" style={{ marginTop: 6 }}>
                              <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
                                <thead>
                                  <tr>
                                    <th style={{ width: '24%' }}>{tr('Activity', 'Aktivitas')}</th>
                                    <th style={{ width: '20%' }}>{tr('Deliverable', 'Deliverable')}</th>
                                    <th style={{ width: '15%' }}>{tr('Timeline', 'Jadwal')}</th>
                                    <th style={{ width: '14%' }}>PIC</th>
                                    <th style={{ width: '15%' }}>{tr('Budget / Resources', 'Anggaran / Sumber Daya')}</th>
                                    <th style={{ width: '12%' }}>Status</th>
                                  </tr>
                                </thead>
                              <tbody>
                                {prog.activities.map((act) => (
                                  <tr key={act.id}>
                                    <td>
                                      <b>{act.name}</b>
                                      {act.description && <div className="muted" style={{ fontSize: 11.5 }}>{act.description}</div>}
                                    </td>
                                    <td>
                                      {wpEditing ? (
                                        <TextInput
                                          value={act.deliverable}
                                          onChange={(val) =>
                                            void replaceSession(
                                              updateArahkanWorkPlan(activeSession, (wp) => ({
                                                ...wp,
                                                programs: wp.programs.map((p) =>
                                                  p.id === prog.id
                                                    ? { ...p, activities: p.activities.map((a) => (a.id === act.id ? { ...a, deliverable: val } : a)) }
                                                    : p,
                                                ),
                                              })),
                                            )
                                          }
                                        />
                                      ) : (
                                        act.deliverable
                                      )}
                                    </td>
                                    <td>{act.timeline}</td>
                                    <td>
                                      {wpEditing ? (
                                        <TextInput
                                          value={act.pic}
                                          onChange={(val) =>
                                            void replaceSession(
                                              updateArahkanWorkPlan(activeSession, (wp) => ({
                                                ...wp,
                                                programs: wp.programs.map((p) =>
                                                  p.id === prog.id
                                                    ? { ...p, activities: p.activities.map((a) => (a.id === act.id ? { ...a, pic: val } : a)) }
                                                    : p,
                                                ),
                                              })),
                                            )
                                          }
                                        />
                                      ) : (
                                        act.pic
                                      )}
                                    </td>
                                    <td style={{ fontSize: 12 }}>
                                      <div>{act.budgetNote}</div>
                                      <div className="muted">{act.resources}</div>
                                    </td>
                                    <td><Badge tone={infoTone(act.status)}>{act.status}</Badge></td>
                                  </tr>
                                ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Milestones, KPIs & Risks */}
                      <div className="grid g2" style={{ gap: 14 }}>
                        {activeSession.workPlan.milestones.length > 0 && (
                          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
                            <b style={{ fontSize: 13 }}>{tr('Milestones', 'Milestone')}</b>
                            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                              {activeSession.workPlan.milestones.map((m, i) => (
                                <li key={i}><b>{m.name}</b> — {m.targetTiming} <Badge tone={infoTone(m.status)}>{m.status}</Badge></li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {activeSession.workPlan.kpis.length > 0 && (
                          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
                            <b style={{ fontSize: 13 }}>{tr('Work Plan KPIs', 'KPI Work Plan')}</b>
                            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                              {activeSession.workPlan.kpis.map((k, i) => (
                                <li key={i}><b>{k.name}</b>: {k.target} ({k.unit}) · Owner: {k.owner} <Badge tone={infoTone(k.status)}>{k.status}</Badge></li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      {activeSession.workPlan.risks.length > 0 && (
                        <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
                          <b style={{ fontSize: 13 }}>{tr('Risks & Mitigations', 'Risiko & Mitigasi')}</b>
                          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                            {activeSession.workPlan.risks.map((r, i) => (
                              <li key={i}><b>{r.risk}</b> — {r.mitigation}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Explicit Governance: Assumptions, Missing Information, Clarification Questions */}
                      {(activeSession.workPlan.assumptions.length > 0 ||
                        activeSession.workPlan.missingInformation.length > 0 ||
                        activeSession.workPlan.clarificationQuestions.length > 0) && (
                        <div className="grid g2" style={{ gap: 12, padding: 12, background: '#fafaf8', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                          <div>
                            <Badge tone="mustard">{tr('Assumptions', 'Asumsi')}</Badge>
                            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                              {activeSession.workPlan.assumptions.map((a, i) => <li key={i}>{a}</li>)}
                            </ul>
                          </div>
                          <div>
                            <Badge tone="terra">{tr('Missing Info & Clarification Questions', 'Info Kurang & Pertanyaan Klarifikasi')}</Badge>
                            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                              {activeSession.workPlan.missingInformation.map((m, i) => <li key={`m-${i}`}>{m}</li>)}
                              {activeSession.workPlan.clarificationQuestions.map((q, i) => <li key={`q-${i}`}><b>Q:</b> {q}</li>)}
                            </ul>
                          </div>
                        </div>
                      )}

                      {/* Explicit Approval & Operational Handoff to Planning / Projects */}
                      <div style={{ borderTop: '1px solid #cbd5e1', paddingTop: 14 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#1e3a5f', marginBottom: 8 }}>
                          {tr('EXPLICIT APPROVAL & OPERATIONAL HANDOFF', 'PERSETUJUAN EKSPLISIT & HANDOFF OPERASIONAL')}
                        </div>
                        <div className="row wrap gap" style={{ alignItems: 'flex-end' }}>
                          <div style={{ minWidth: 220, flex: 1 }}>
                            <Field
                              label={tr('Approver / Confirmer Name', 'Nama Penyetuju / Pengonfirmasi')}
                              hint={tr('Recorded in the audit trail for explicit management sign-off.', 'Dicatat pada audit trail sebagai persetujuan manajemen eksplisit.')}
                            >
                              <TextInput
                                value={wpApprover}
                                onChange={setWpApprover}
                                placeholder={tr('e.g. Head of Creative / Director', 'cth. Head of Creative / Direktur')}
                              />
                            </Field>
                          </div>
                          {activeSession.workPlan.approvalStatus !== 'approved' ? (
                            <button
                              type="button"
                              className="btn"
                              data-testid="btn-approve-workplan"
                              disabled={activeSession.status === 'archived'}
                              onClick={() => void handleApproveWorkPlan(activeSession)}
                            >
                              {tr('Approve Work Plan', 'Setujui Work Plan')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn accent"
                              data-testid="btn-handoff-workplan"
                              disabled={activeSession.status === 'archived'}
                              onClick={() => void handleHandoverWorkPlan(activeSession)}
                            >
                              {tr('Transfer Approved Plan to Planning / Projects →', 'Transfer Work Plan ke Planning / Projects →')}
                            </button>
                          )}
                        </div>
                        {activeSession.workPlan.approvedBy && (
                          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                            {tr('Approved by', 'Disetujui oleh')} <b>{activeSession.workPlan.approvedBy}</b> ({fmtDate(activeSession.workPlan.approvedAt || activeSession.workPlan.updatedAt, lang)})
                          </div>
                        )}
                        {(() => {
                          const existingWpHandoff = activeSession.handovers.find(
                            (h) => h.approvedDecisionId === `wp:${activeSession.workPlan!.id}` && h.status === 'active',
                          );
                          if (!existingWpHandoff) return null;
                          return (
                            <div
                              style={{
                                marginTop: 10,
                                padding: '8px 12px',
                                borderRadius: 6,
                                background: '#eef4fa',
                                border: '1px solid #cbd5e1',
                                fontSize: 12.5,
                              }}
                            >
                              <b>{tr('Transferred to Planning:', 'Sudah Ditransfer ke Planning:')}</b>{' '}
                              <Link to={`/planning/${existingWpHandoff.projectId}/assessment`} style={{ fontWeight: 600 }}>
                                {existingWpHandoff.projectName} →
                              </Link>{' '}
                              <span className="muted">
                                ({tr(
                                  'Further edits to this ARAHKAN draft will not silently modify the transferred operational project.',
                                  'Edit lanjutan pada draft ARAHKAN ini tidak akan mengubah proyek operasional yang sudah ditransfer secara diam-diam.',
                                )})
                              </span>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </Card>
                ) : (
                  <Empty
                    title={tr('No Work Plan draft yet', 'Belum ada draft Work Plan')}
                    desc={tr(
                      'Select a plan type and adaptive horizon above, then generate a structured draft grounded in your ARAHKAN analysis.',
                      'Pilih jenis rencana dan periode adaptif di atas, lalu susun draft terstruktur berdasarkan analisis ARAHKAN Anda.',
                    )}
                  />
                )}
              </div>
            )}

            {/* WORK TAB 5: STRUCTURED 7-CLASS FACT LEDGER */}
            {workTab === 'ledger' && (
              <Card
                title={tr('Structured Fact Ledger (7 Governance Classes)', 'Fact Ledger Terstruktur (7 Kelas Tata Kelola)')}
                desc={tr(
                  'Company Knowledge records retain full provenance and verification status. AI hypotheses never overwrite authoritative company records.',
                  'Data Company Knowledge mempertahankan provenance dan status verifikasi. Hipotesis AI tidak pernah menimpa data perusahaan otoritatif.',
                )}
                actions={
                  <button
                    type="button"
                    className="btn ghost sm"
                    data-testid="btn-sync-fact-ledger"
                    disabled={activeSession.status === 'archived'}
                    onClick={() => {
                      const res = syncFactLedgerForSession(activeSession, ckSnapshot, {
                        role: 'user',
                        name: decisionOwner || 'Authorized User',
                      });
                      setLedgerConflicts(res.conflicts);
                      if (res.addedCount > 0 || res.conflicts.length > 0) {
                        void replaceSession(res.session);
                      }
                      toast(
                        tr(
                          `Fact Ledger synced: +${res.addedCount} added, ${res.skippedDuplicates} duplicates skipped, ${res.conflicts.length} conflicts.`,
                          `Fact Ledger disinkronkan: +${res.addedCount} ditambahkan, ${res.skippedDuplicates} duplikat dilewati, ${res.conflicts.length} konflik.`,
                        ),
                      );
                    }}
                  >
                    {tr('Sync Fact Ledger', 'Sinkronkan Fact Ledger')}
                  </button>
                }
              >
                {ledgerConflicts.length > 0 && (
                  <div style={{ marginBottom: 10 }}>
                    <Alerts tone="mustard" errors={ledgerConflicts} />
                  </div>
                )}
                <div className="row wrap gap" style={{ marginBottom: 12 }}>
                  {(
                    [
                      'ALL',
                      'VERIFIED_FACT',
                      'NEEDS_REVIEW',
                      'HISTORICAL_FACT',
                      'PROPOSED',
                      'HYPOTHESIS',
                      'MISSING_INFORMATION',
                      'STRATEGIC_RECOMMENDATION',
                    ] as const
                  ).map((cls) => (
                    <button
                      key={cls}
                      type="button"
                      className={`btn sm ${ledgerFilter === cls ? '' : 'ghost'}`}
                      onClick={() => setLedgerFilter(cls)}
                    >
                      {cls}
                    </button>
                  ))}
                </div>
                <div className="stack" style={{ gap: 8 }}>
                  {activeSession.facts
                    .filter((f) => ledgerFilter === 'ALL' || resolveFactLedgerClass(f) === ledgerFilter)
                    .map((f) => {
                      const cls = resolveFactLedgerClass(f);
                      return (
                        <div key={f.id} className="subcard">
                          <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                            <b style={{ fontSize: 13 }}>{f.label}</b>
                            <div className="row gap wrap">
                              <Badge tone={cls === 'VERIFIED_FACT' ? 'sage' : cls === 'PROPOSED' ? 'teal' : cls === 'MISSING_INFORMATION' ? 'terra' : 'mustard'}>
                                {cls}
                              </Badge>
                              {f.brandScope && <Badge tone="grey">{f.brandScope}</Badge>}
                              {f.financialRecordNature && <Badge tone="grey">{f.financialRecordNature}</Badge>}
                            </div>
                          </div>
                          <div style={{ fontSize: 13 }}>{f.detail}</div>
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                            Source: {f.sourceRef || f.source}
                            {f.verificationStatus ? ` · Verification: ${f.verificationStatus}` : ''}
                            {f.fromCompanyKnowledge ? ' · Authoritative Company Knowledge' : ''}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </Card>
            )}

            {/* WORK TAB 4: DECISION MANAGEMENT */}
            {workTab === 'decisions' && (
              <Card
                title={tr('Decision Review & Governance', 'Decision Review & Tata Kelola')}
                desc={tr('Only explicit user confirmation can mark a strategic decision as Approved. AI cannot approve decisions.', 'Hanya konfirmasi eksplisit pengguna yang dapat menandai keputusan sebagai Approved. AI tidak dapat menyetujui keputusan.')}
              >
                <div className="grid g2" style={{ marginBottom: 14 }}>
                  <Field
                    label={tr('Decision Owner', 'Pemilik Keputusan')}
                    hint={tr('Person accountable for approving or rejecting this strategic direction.', 'Pihak yang bertanggung jawab menyetujui atau menolak arah strategis ini.')}
                  >
                    <TextInput value={decisionOwner} onChange={setDecisionOwner} placeholder={tr('e.g. Brand Manager / CEO', 'cth. Brand Manager / Direktur')} />
                  </Field>
                  <Field
                    label={tr('Decision Rationale', 'Alasan Keputusan')}
                    hint={tr('Briefly explain why this direction fits business priorities and constraints.', 'Jelaskan singkat mengapa arah ini sesuai dengan prioritas dan batasan bisnis.')}
                  >
                    <div className="row gap">
                      <div style={{ flex: 1 }}>
                        <TextInput value={decisionRationale} onChange={setDecisionRationale} placeholder={tr('Why approve or reject this strategy…', 'Alasan menyetujui atau menolak strategi ini…')} />
                      </div>
                      {(activeSession.analysis?.interventionRationale || activeSession.strategy?.options?.[0]?.strategicRationale) && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() =>
                            setDecisionRationale(
                              activeSession.strategy?.options?.find((o) => o.tier === 'recommended')?.strategicRationale ||
                                activeSession.analysis?.interventionRationale ||
                                '',
                            )
                          }
                        >
                          {tr('Use Analysis', 'Ambil dari Analisis')}
                        </button>
                      )}
                    </div>
                  </Field>
                </div>
                {activeSession.decisions.length === 0 ? (
                  <Empty
                    title={tr('No decisions submitted yet', 'Belum ada keputusan diajukan')}
                    desc={tr('Select a strategy option from the Strategy & KPI tab to start Decision Review.', 'Pilih salah satu opsi strategi di tab Strategi & KPI untuk memulai Decision Review.')}
                  />
                ) : (
                  <div className="stack" style={{ gap: 10 }}>
                    {activeSession.decisions.map((d) => (
                      <div key={d.id} className="subcard">
                        <div className="row between wrap gap">
                          <div>
                            <b>{d.title}</b>
                            <div className="muted" style={{ fontSize: 12 }}>
                              {d.selectedInterventionType} · Owner: {d.owner} {d.decisionDate ? `· ${d.decisionDate}` : ''}
                            </div>
                          </div>
                          <Badge tone={decisionTone(d.status)}>{d.status.toUpperCase()}</Badge>
                        </div>
                        <p style={{ marginTop: 6, fontSize: 13 }}>{d.rationale}</p>
                        {(d.status === 'proposed' || d.status === 'under_review') && activeSession.status !== 'archived' && (
                          <div className="row gap" style={{ marginTop: 10 }}>
                            <button className="btn sm" onClick={() => void handleApproveDecision(activeSession, d.id)}>
                              {tr('Approve Strategy', 'Setujui Strategi')}
                            </button>
                            <button className="btn ghost sm danger-text" onClick={() => void handleRejectDecision(activeSession, d.id)}>
                              {tr('Reject Strategy', 'Tolak Strategi')}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {/* WORK TAB 7: MANAGEMENT DELIVERABLES, REPORT & HANDOFF */}
            {workTab === 'brief' && (
              <div className="stack" style={{ gap: 14 }} data-testid="arahkan-deliverables-tab">
                {/* Management Deliverables Studio (reuses existing ARAHKAN builders + Presentation Generator) */}
                <Card
                  title={tr('Management Deliverables Studio', 'Studio Deliverable Manajemen')}
                  desc={tr(
                    'Generate editable executive reports, proposals, work plans, and PowerPoint presentations directly from this ARAHKAN session source of truth.',
                    'Hasilkan laporan eksekutif, proposal, work plan, dan presentasi PowerPoint editable langsung dari sumber kebenaran sesi ARAHKAN ini.',
                  )}
                >
                  <div className="row wrap gap" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
                    <div style={{ minWidth: 260, flex: 1 }}>
                      <Field label={tr('Deliverable Type', 'Jenis Deliverable')}>
                        <Select
                          value={selectedDelivType}
                          onChange={(v) => setSelectedDelivType(v as ArahkanDeliverableType)}
                          options={(Object.keys(DELIVERABLE_TYPE_LABELS) as ArahkanDeliverableType[]).map((k) => ({
                            value: k,
                            label: DELIVERABLE_TYPE_LABELS[k][lang],
                          }))}
                        />
                      </Field>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      data-testid="btn-generate-deliverable"
                      disabled={Boolean(busyLabel) || activeSession.status === 'archived'}
                      onClick={() => void handleGenerateDeliverable(activeSession, selectedDelivType)}
                    >
                      {tr('Generate Deliverable', 'Buat Deliverable')}
                    </button>
                  </div>

                  {(activeSession.deliverables || []).length > 0 && (
                    <div className="stack" style={{ gap: 10 }}>
                      <div className="row wrap gap">
                        {(activeSession.deliverables || []).map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            className={`btn sm ${(activeDelivId || activeSession.deliverables?.[0]?.id) === d.id ? '' : 'ghost'}`}
                            onClick={() => setActiveDelivId(d.id)}
                          >
                            {DELIVERABLE_TYPE_LABELS[d.type][lang]} · v{d.version}
                          </button>
                        ))}
                      </div>
                      {(() => {
                        const cur =
                          (activeSession.deliverables || []).find((d) => d.id === activeDelivId) ||
                          activeSession.deliverables?.[0];
                        if (!cur) return null;
                        return (
                          <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 14, background: '#fafaf8' }}>
                            <div className="row between wrap gap" style={{ marginBottom: 10 }}>
                              <div>
                                <b style={{ fontSize: 14 }}>{cur.title}</b>
                                <div className="muted" style={{ fontSize: 11.5 }}>
                                  v{cur.version} · {cur.status.toUpperCase()} · {fmtDate(cur.updatedAt, lang)}
                                  {cur.presentation ? ` · ${cur.presentation.fileName} (${cur.presentation.slideCount} slides)` : ''}
                                </div>
                              </div>
                              <div className="row gap">
                                {cur.presentation?.outputFilePath && (
                                  <button
                                    type="button"
                                    className="btn accent sm"
                                    onClick={async () => {
                                      const api = (window as unknown as {
                                        workflowPresentations?: {
                                          exportCopy: (p: { sourcePath: string; defaultFileName: string }) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
                                        };
                                      }).workflowPresentations;
                                      if (api?.exportCopy && cur.presentation?.outputFilePath) {
                                        const r = await api.exportCopy({
                                          sourcePath: cur.presentation.outputFilePath,
                                          defaultFileName: cur.presentation.fileName,
                                        });
                                        if (r.ok && !r.canceled) toast(tr(`Downloaded to ${r.filePath}`, `Diunduh ke ${r.filePath}`), 'sage');
                                      }
                                    }}
                                  >
                                    ⬇ {tr('Download .pptx', 'Unduh .pptx')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn ghost sm"
                                  onClick={() => {
                                    const md = formatDeliverableMarkdown(cur);
                                    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = `${cur.type}-v${cur.version}.md`;
                                    a.click();
                                    URL.revokeObjectURL(url);
                                  }}
                                >
                                  {tr('Export MD', 'Ekspor MD')}
                                </button>
                              </div>
                            </div>
                            <div className="stack" style={{ gap: 8 }}>
                              {cur.sections.slice(0, 8).map((sec) => (
                                <div key={sec.key} className="subcard" style={{ background: '#ffffff' }}>
                                  <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                                    <b style={{ fontSize: 12.5 }}>{sec.number}. {sec.title}</b>
                                    <Badge tone={infoTone(sec.status)}>{sec.status}</Badge>
                                  </div>
                                  <TextArea
                                    rows={3}
                                    value={sec.content}
                                    onChange={(val) =>
                                      void replaceSession(updateArahkanDeliverableSection(activeSession, cur.id, sec.key, val))
                                    }
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </Card>

                {/* Approved Strategic Handoff to Workflow Agent (isolated adapter — zero Workflow Agent core changes) */}
                {(() => {
                  const agentCheck = validateAgentHandoffReadiness(activeSession);
                  return (
                    <Card
                      title={tr('Approved Strategic Handoff to Workflow Agent', 'Handoff Strategis Disetujui ke Workflow Agent')}
                      desc={tr(
                        'Transform an explicitly approved ARAHKAN Strategic Direction or Work Plan into an operational campaign/project brief processed by Workflow Agent.',
                        'Transformasikan Arah Strategis atau Work Plan ARAHKAN yang telah disetujui secara eksplisit menjadi brief kampanye/proyek operasional melalui Workflow Agent.',
                      )}
                    >
                      {!agentCheck.ready && (
                        <div style={{ marginBottom: 10 }}>
                          <Alerts tone="mustard" errors={agentCheck.errors} />
                        </div>
                      )}
                      <div className="grid g2" style={{ gap: 10, marginBottom: 10 }}>
                        <Field
                          label={tr('Handoff Confirmed By (User)', 'Dikonfirmasi Oleh (Pengguna)')}
                          hint={tr('Required for traceability before Workflow Agent starts creative execution.', 'Wajib untuk jejak audit sebelum Workflow Agent memulai eksekusi kreatif.')}
                        >
                          <TextInput
                            value={agentHandoffConfirmer}
                            onChange={setAgentHandoffConfirmer}
                            placeholder={tr('e.g. Brand Director / Management', 'cth. Brand Director / Manajemen')}
                          />
                        </Field>
                        <Field
                          label={tr('Operational Transformation Focus (Optional)', 'Fokus Transformasi Operasional (Opsional)')}
                          hint={tr('Tell Workflow Agent what operational output you want first (e.g. campaign brief or production timeline).', 'Beri tahu Workflow Agent output operasional apa yang paling dibutuhkan lebih dulu.')}
                        >
                          <TextInput
                            value={agentHandoffGoal}
                            onChange={setAgentHandoffGoal}
                            placeholder={tr('e.g. Build campaign brief, creative production plan & timeline', 'cth. Susun brief kampanye, kebutuhan produksi kreatif & jadwal')}
                          />
                        </Field>
                      </div>
                      <button
                        type="button"
                        className="btn accent"
                        data-testid="btn-handoff-workflow-agent"
                        disabled={!agentCheck.ready || activeSession.status === 'archived'}
                        onClick={() => void handleSendApprovedToWorkflowAgent(activeSession)}
                      >
                        {tr('Send Approved Direction to Workflow Agent →', 'Kirim Arah Disetujui ke Workflow Agent →')}
                      </button>
                    </Card>
                  );
                })()}

                <Card
                  title={tr('17-Section Strategic Assessment Report', 'Laporan Penilaian Strategis 17 Bagian')}
                  desc={tr(
                    'Structured management output distinguishing confirmed information, AI proposals, hypotheses, and missing information.',
                    'Output manajemen terstruktur yang memisahkan informasi terkonfirmasi, usulan AI, hipotesis, dan informasi yang belum tersedia.',
                  )}
                >
                  <div className="stack" style={{ gap: 10 }}>
                    {build17SectionStrategicAssessment(activeSession).map((sec) => (
                      <div key={sec.key} className="subcard">
                        <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                          <b style={{ fontSize: 13 }}>{sec.title}</b>
                          <Badge tone={infoTone(sec.status)}>{sec.status}</Badge>
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{sec.content}</div>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card
                  title={tr('16-Section Strategic Brief', 'Strategic Brief (16 Bagian)')}
                  actions={
                    <div className="row gap">
                      <button className="btn sm" onClick={() => void handleGenerateBrief(activeSession)}>
                        {activeSession.brief ? tr('Regenerate Brief', 'Buat Ulang Brief') : tr('Generate Brief', 'Buat Strategic Brief')}
                      </button>
                      {activeSession.brief && (
                        <button className="btn ghost sm" onClick={() => handleExportBriefMd(activeSession)}>
                          {tr('Export Markdown', 'Ekspor Markdown')}
                        </button>
                      )}
                    </div>
                  }
                >
                  {!activeSession.brief ? (
                    <Empty
                      title={tr('Strategic Brief not generated yet', 'Strategic Brief belum dibuat')}
                      desc={tr('Generate the 16-section Strategic Brief preserving Confirmed, Proposed, Assumption, and Needs Confirmation labels.', 'Buat Strategic Brief 16 bagian yang mempertahankan status Confirmed, Proposed, Assumption, dan Needs Confirmation.')}
                    />
                  ) : (
                    <div className="stack" style={{ gap: 10 }}>
                      {activeSession.brief.sections.map((sec) => (
                        <div key={sec.key} className="subcard">
                          <div className="row between" style={{ marginBottom: 6 }}>
                            <b>{sec.number}. {sec.title}</b>
                            <Badge tone={infoTone(sec.status)}>{sec.status}</Badge>
                          </div>
                          <TextArea
                            rows={3}
                            value={sec.content}
                            onChange={(v) => void replaceSession(updateBriefSection(activeSession, sec.key, v))}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card
                  title={tr('Strategic Handover to Workflow', 'Strategic Handover ke Workflow')}
                  desc={tr('Handover creates a linked Workflow Project ONLY after an explicitly Approved strategic decision.', 'Handover membuat Proyek Workflow terhubung HANYA setelah ada keputusan strategis berstatus Approved.')}
                >
                  {!handoverCheck.ready ? (
                    <Alerts tone="mustard" errors={handoverCheck.errors} />
                  ) : (
                    <div className="stack" style={{ gap: 10 }}>
                      <Alerts
                        tone="teal"
                        errors={[
                          tr(
                            `Ready for handover: Approved Decision "${approvedDec?.selectedStrategyTitle}" (${approvedDec?.selectedInterventionType}).`,
                            `Siap handover: Keputusan Disetujui "${approvedDec?.selectedStrategyTitle}" (${approvedDec?.selectedInterventionType}).`,
                          ),
                        ]}
                      />
                      <div className="grid g2">
                        <Field label={tr('Confirmed By / Owner', 'Dikonfirmasi Oleh / Owner')}>
                          <TextInput value={handoverOwner} onChange={setHandoverOwner} placeholder={approvedDec?.owner || 'Brand Manager'} />
                        </Field>
                        <Field label={tr('Target Department', 'Departemen Tujuan')}>
                          <TextInput value={handoverDept} onChange={setHandoverDept} />
                        </Field>
                      </div>
                      <button className="btn" onClick={() => void handleHandoverToWorkflow(activeSession)}>
                        {tr('Create Workflow Project from Approved Strategy', 'Buat Proyek Workflow dari Strategi Disetujui')}
                      </button>
                    </div>
                  )}

                  {activeSession.handovers.length > 0 && (
                    <div className="stack" style={{ gap: 8, marginTop: 14 }}>
                      <b>{tr('Linked Workflow Projects (Two-Way Reference)', 'Proyek Workflow Terhubung (Referensi Dua Arah)')}</b>
                      {activeSession.handovers.map((h) => {
                        const linkedProj = state.projects.find((p) => p.id === h.projectId);
                        return (
                          <div key={h.id} className="row between wrap gap subcard">
                            <div>
                              <Link to={`/planning/${h.projectId}/assessment`}><b>{h.projectName}</b></Link>
                              <div className="muted" style={{ fontSize: 12 }}>
                                Brief v{h.briefVersion} · Confirmed by {h.confirmedBy} · {fmtDate(h.handedOverAt, lang)}
                              </div>
                            </div>
                            {linkedProj && (
                              <button
                                className="btn ghost sm"
                                onClick={() => {
                                  void replaceSession(importFinalReportFeedback(activeSession, linkedProj));
                                  toast(tr('Workflow actuals imported as read-only feedback', 'Data aktual Workflow diimpor sebagai referensi evaluasi'));
                                }}
                              >
                                {tr('Sync Final Report Feedback', 'Tarik Feedback Final Report')}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              </div>
            )}
          </div>

          {/* SIDE PANEL (streamlined — 7-stage progress is now interactive in the top bar) */}
          <div className="stack" style={{ gap: 14 }}>
            <Card title={`${tr('Known Facts', 'Fakta Terkonfirmasi')} (${confirmedFacts.length})`}>
              {confirmedFacts.length === 0 ? (
                <p className="muted" style={{ fontSize: 12.5 }}>{tr('No confirmed facts yet.', 'Belum ada fakta terkonfirmasi.')}</p>
              ) : (
                <div className="stack" style={{ gap: 6, fontSize: 12.5 }}>
                  {confirmedFacts.slice(0, 6).map((f) => (
                    <div key={f.id}>
                      <b>{f.label}:</b> {f.detail}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title={`${tr('Assumptions', 'Asumsi')} (${assumptions.length})`}>
              {assumptions.length === 0 ? (
                <p className="muted" style={{ fontSize: 12.5 }}>{tr('None recorded.', 'Belum ada asumsi.')}</p>
              ) : (
                <div className="stack" style={{ gap: 6, fontSize: 12.5 }}>
                  {assumptions.slice(0, 6).map((f) => (
                    <div key={f.id}>
                      <b>{f.label}:</b> {f.detail}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title={`${tr('Missing Info', 'Informasi Belum Tersedia')} (${missingItems.length})`}>
              {missingItems.length === 0 ? (
                <p className="muted" style={{ fontSize: 12.5 }}>{tr('None flagged.', 'Tidak ada informasi kritis kosong.')}</p>
              ) : (
                <div className="stack" style={{ gap: 6, fontSize: 12.5 }}>
                  {missingItems.slice(0, 6).map((f) => (
                    <div key={f.id}>
                      <b>{f.label}:</b> {f.detail}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>
    );
  }

  /* ==================== TOP-LEVEL ARAHKAN HUB ==================== */
  const activeSessions = sessions.filter((s) => s.status !== 'archived');
  const allDecisions = sessions.flatMap((s) => s.decisions.map((d) => ({ ...d, sessionId: s.id, sessionTitle: s.title })));
  const pendingDecisions = allDecisions.filter((d) => d.status === 'proposed' || d.status === 'under_review');
  const approvedBriefs = sessions.filter((s) => s.brief && getApprovedDecision(s));

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHeader
        title="ARAHKAN"
        desc={tr(
          'Strategic Thinking & Decision Intelligence — transform unstructured business problems into structured strategic decisions before execution in Workflow.',
          'Strategic Thinking & Decision Intelligence — ubah masalah bisnis yang belum terstruktur menjadi keputusan strategis berdasar analisis sebelum dieksekusi di Workflow.',
        )}
        actions={
          <button className="btn" onClick={() => setTopTab('new')}>
            + {tr('New Strategic Session', 'Sesi Strategis Baru')}
          </button>
        }
      />

      <nav className="tabs" style={{ margin: 0 }}>
        {(
          [
            ['dashboard', tr('Dashboard', 'Dashboard')],
            ['sessions', `${tr('Strategic Sessions', 'Strategic Sessions')} (${sessions.length})`],
            ['new', tr('New Strategic Session', 'Sesi Baru')],
            ['decisions', `${tr('Decisions', 'Keputusan')} (${allDecisions.length})`],
            ['briefs', `${tr('Strategic Briefs', 'Strategic Briefs')} (${sessions.filter((s) => s.brief).length})`],
          ] as [TopTab, string][]
        ).map(([k, lbl]) => (
          <a
            key={k}
            href="#/arahkan"
            className={topTab === k ? 'active' : ''}
            onClick={(e) => {
              e.preventDefault();
              setTopTab(k);
            }}
          >
            {lbl}
          </a>
        ))}
      </nav>

      {errorMsg && <Alerts errors={[errorMsg]} />}

      {topTab === 'dashboard' && (
        <div className="stack" style={{ gap: 18 }}>
          <ArahkanCompanionBar phase={aiPhase} statusText={aiStatusText} />
          <div className="grid g3">
            <Stat label={tr('Active Strategic Sessions', 'Sesi Strategis Aktif')} value={loaded ? String(activeSessions.length) : '—'} />
            <Stat label={tr('Pending Decisions', 'Keputusan Menunggu Review')} value={loaded ? String(pendingDecisions.length) : '—'} />
            <Stat label={tr('Approved Strategic Briefs', 'Strategic Brief Disetujui')} value={loaded ? String(approvedBriefs.length) : '—'} />
          </div>

          <Card title={tr('Recent Strategic Sessions', 'Sesi Strategis Terbaru')}>
            {sessions.length === 0 ? (
              <Empty
                title={tr('No Strategic Sessions yet', 'Belum ada Strategic Session')}
                desc={tr('Start a new Strategic Session to analyze a business, brand, or marketing challenge with ARAHKAN.', 'Mulai Strategic Session baru untuk menganalisis tantangan bisnis, brand, atau marketing bersama ARAHKAN.')}
                action={
                  <button className="btn" onClick={() => setTopTab('new')}>
                    + {tr('Create Strategic Session', 'Buat Strategic Session')}
                  </button>
                }
              />
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {sessions.slice(0, 6).map((s) => (
                  <div key={s.id} className="row between wrap gap subcard" style={{ cursor: 'pointer' }} onClick={() => setActiveSessionId(s.id)}>
                    <div>
                      <b>{s.title}</b>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {s.problemCategory} · {STAGE_LABELS[s.currentStage]?.[lang]} · {fmtDate(s.updatedAt, lang)}
                      </div>
                    </div>
                    <Badge tone={sessionTone(s.status)}>{s.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {topTab === 'sessions' && (
        <Card title={tr('All Strategic Sessions', 'Seluruh Strategic Sessions')}>
          {sessions.length === 0 ? (
            <Empty
              title={tr('No Strategic Sessions yet', 'Belum ada Strategic Session')}
              action={<button className="btn" onClick={() => setTopTab('new')}>+ {tr('New Strategic Session', 'Sesi Baru')}</button>}
            />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {sessions.map((s) => (
                <div key={s.id} className="row between wrap gap subcard">
                  <div style={{ cursor: 'pointer', flex: 1 }} onClick={() => setActiveSessionId(s.id)}>
                    <b>{s.title}</b>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {s.problemCategory} · {s.facts.length} items · {s.decisions.length} decisions
                    </div>
                  </div>
                  <div className="row gap">
                    <Badge tone={sessionTone(s.status)}>{s.status}</Badge>
                    <button className="btn sm" onClick={() => setActiveSessionId(s.id)}>
                      {tr('Open', 'Buka')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {topTab === 'new' && (
        <div className="stack" style={{ gap: 16, maxWidth: 820 }}>
          <ArahkanCompanionBar
            phase="idle"
            statusText={tr(
              'Start naturally—describe what is happening in your business or what decision you want to make. You do not need a perfect brief; I will help structure it with you.',
              'Mulai secara santai—ceritakan kondisi bisnis atau keputusan yang ingin Anda ambil. Anda tidak perlu brief yang sempurna; saya akan membantu menyusunnya bersama Anda.',
            )}
          />
          <Card
            title={tr('What would you like to think through?', 'Apa yang ingin Anda diskusikan hari ini?')}
            desc={tr(
              'Share a business challenge, opportunity, or department goal. ARAHKAN will guide discovery, separate facts from assumptions, and help you decide next steps.',
              'Ceritakan tantangan bisnis, peluang, atau target departemen. ARAHKAN akan memandu discovery, memisahkan fakta dan asumsi, serta membantu menentukan langkah berikutnya.',
            )}
          >
            <div className="stack" style={{ gap: 14 }}>
              {ws.activeCompany && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#334155',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 8,
                    padding: '8px 12px',
                  }}
                >
                  <b>{ws.activeCompany.name}:</b>{' '}
                  {tr(
                    `Company Knowledge (${activeBrands.length} active brand(s)) is reused automatically—no need to re-enter background you already stored.`,
                    `Company Knowledge (${activeBrands.length} brand aktif) digunakan otomatis—Anda tidak perlu mengetik ulang latar belakang yang sudah tersimpan.`,
                  )}
                </div>
              )}
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 6 }}>
                  {tr('Suggested starting points (click to prefill):', 'Contoh titik awal (klik untuk mengisi cepat):')}
                </div>
                <div className="row wrap gap">
                  {(
                    [
                      {
                        title: tr('Weekday Sales & Retention Diagnosis', 'Diagnosis Penjualan & Retensi Hari Kerja'),
                        cat: 'Business Growth and Performance' as StrategicScopeCategory,
                        desc: tr(
                          'Weekday revenue has softened over the last two months while weekend demand remains steady. We need to diagnose root causes and decide whether a marketing campaign or operational intervention is required.',
                          'Pendapatan hari kerja menurun selama dua bulan terakhir sementara akhir pekan tetap stabil. Kita perlu mendiagnosis akar masalah dan menentukan apakah diperlukan kampanye pemasaran atau intervensi operasional.',
                        ),
                      },
                      {
                        title: tr('90-Day Creative Department Work Plan', 'Work Plan 90 Hari Departemen Kreatif'),
                        cat: 'Brand Communication' as StrategicScopeCategory,
                        desc: tr(
                          'We want to align brand governance, production capacity, and quarterly content priorities into a structured 90-day department work plan grounded in company objectives.',
                          'Kita ingin menyelaraskan tata kelola brand, kapasitas produksi, dan prioritas konten kuartalan ke dalam work plan departemen 90 hari yang selaras dengan tujuan perusahaan.',
                        ),
                      },
                      {
                        title: tr('B2B Positioning & Launch Readiness', 'Positioning B2B & Kesiapan Peluncuran'),
                        cat: 'Product and Market Development' as StrategicScopeCategory,
                        desc: tr(
                          'Before committing campaign budget for a new B2B offering, we need to evaluate target segment clarity, value proposition, and operational readiness.',
                          'Sebelum mengalokasikan anggaran kampanye untuk penawaran B2B baru, kita perlu mengevaluasi kejelasan segmen target, proposisi nilai, dan kesiapan operasional.',
                        ),
                      },
                    ]
                  ).map((ex, i) => (
                    <button
                      key={i}
                      type="button"
                      className="btn ghost sm"
                      onClick={() => {
                        setNewTitle(ex.title);
                        setNewCategory(ex.cat);
                        setNewProblem(ex.desc);
                      }}
                    >
                      {ex.title}
                    </button>
                  ))}
                </div>
              </div>

              <Field
                label={tr('Business Situation, Objective, or Decision', 'Situasi Bisnis, Tujuan, atau Keputusan')}
                hint={tr(
                  'Explain what you are observing, why it matters now, and any known constraints. Unknown details are fine—ARAHKAN will mark them clearly.',
                  'Jelaskan apa yang Anda amati, mengapa penting saat ini, dan kendala yang sudah diketahui. Detail yang belum pasti tidak masalah—ARAHKAN akan menandainya secara transparan.',
                )}
                required
              >
                <TextArea
                  rows={5}
                  value={newProblem}
                  onChange={setNewProblem}
                  placeholder={tr(
                    'e.g. Our repeat purchase rate dropped this quarter even though new customer acquisition is steady. We want to identify the root cause before deciding on a retention campaign or product fix.',
                    'cth. Tingkat pembelian ulang turun kuartal ini meskipun akuisisi pelanggan baru stabil. Kami ingin mencari akar masalahnya sebelum memutuskan kampanye retensi atau perbaikan produk.',
                  )}
                />
              </Field>

              {/* Progressive disclosure: optional structured scope & title */}
              <div>
                <button
                  type="button"
                  className="btn ghost sm"
                  data-testid="btn-toggle-advanced-scope"
                  onClick={() => setShowAdvancedSessionFields((v) => !v)}
                >
                  {showAdvancedSessionFields
                    ? tr('▾ Hide optional title, category & brand scope', '▾ Sembunyikan judul, kategori & ruang lingkup brand opsional')
                    : tr('▸ Optional: refine session title, category & brand scope', '▸ Opsional: atur judul sesi, kategori & ruang lingkup brand')}
                </button>
              </div>

              {showAdvancedSessionFields && (
                <div className="stack" style={{ gap: 12, padding: 14, background: '#fafaf8', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                  <Field
                    label={tr('Session Title (Optional)', 'Judul Sesi (Opsional)')}
                    hint={tr('Leave blank and ARAHKAN will derive a concise title from your description.', 'Kosongkan agar ARAHKAN membuatkan judul ringkas otomatis dari penjelasan Anda.')}
                  >
                    <TextInput value={newTitle} onChange={setNewTitle} placeholder={tr('e.g. Q2 Weekday Revenue & Retention Review', 'cth. Review Pendapatan & Retensi Hari Kerja Q2')} />
                  </Field>
                  <Field
                    label={tr('Focus Area', 'Area Fokus')}
                    hint={tr('Helps ARAHKAN prioritize the most relevant strategic frameworks.', 'Membantu ARAHKAN memprioritaskan framework strategis yang paling relevan.')}
                  >
                    <Select
                      value={newCategory}
                      onChange={(v) => setNewCategory(v as StrategicScopeCategory)}
                      options={SCOPE_CATEGORIES.map((c) => ({ value: c, label: c }))}
                    />
                  </Field>
                  <Field
                    label={tr('Brand / Business Portfolio Scope', 'Ruang Lingkup Brand / Portofolio Bisnis')}
                    hint={tr('Choose whether this session covers the whole company or specific active brands from Company Knowledge.', 'Pilih apakah sesi ini mencakup seluruh perusahaan atau brand aktif tertentu dari Company Knowledge.')}
                  >
                    <div className="stack" style={{ gap: 8 }}>
                      <Select
                        value={scopeMode}
                        onChange={(v) => {
                          const m = v as ArahkanScopeMode;
                          setScopeMode(m);
                          if (m === 'single_brand' && activeBrands.length > 0) setSelectedBrandIds([activeBrands[0].id]);
                          if (m === 'entire_portfolio') setSelectedBrandIds([]);
                        }}
                        options={[
                          { value: 'entire_portfolio', label: tr('Entire Company Portfolio', 'Seluruh Portofolio Perusahaan') },
                          ...(activeBrands.length > 0
                            ? [
                                { value: 'single_brand', label: tr('Single Active Brand', 'Satu Brand Aktif') },
                                { value: 'multi_brand', label: tr('Multiple Selected Brands', 'Beberapa Brand Terpilih') },
                              ]
                            : []),
                        ]}
                      />
                      {scopeMode === 'single_brand' && activeBrands.length > 0 && (
                        <Select
                          value={selectedBrandIds[0] || activeBrands[0].id}
                          onChange={(v) => setSelectedBrandIds([v])}
                          options={activeBrands.map((b) => ({ value: b.id, label: `${b.name} (${b.status})` }))}
                        />
                      )}
                      {scopeMode === 'multi_brand' && activeBrands.length > 0 && (
                        <div className="row wrap gap">
                          {activeBrands.map((b) => {
                            const checked = selectedBrandIds.includes(b.id);
                            return (
                              <label key={b.id} className="subcard row gap" style={{ cursor: 'pointer', padding: '6px 10px' }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedBrandIds((prev) =>
                                      checked ? prev.filter((id) => id !== b.id) : [...prev, b.id],
                                    )
                                  }
                                />
                                <span style={{ fontSize: 13 }}>{b.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {historicalBrands.length > 0 && (
                        <small className="muted">
                          {tr('Historical brands excluded from active scope:', 'Brand historis dikecualikan dari scope aktif:')}{' '}
                          {historicalBrands.map((b) => b.name).join(', ')}
                        </small>
                      )}
                    </div>
                  </Field>
                </div>
              )}

              <div className="row gap">
                <button className="btn" data-testid="btn-start-arahkan-session" onClick={() => void handleCreateSession()}>
                  {tr('Start Strategic Session', 'Mulai Strategic Session')}
                </button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {topTab === 'decisions' && (
        <Card title={tr('Strategic Decisions Registry', 'Registri Keputusan Strategis')}>
          {allDecisions.length === 0 ? (
            <Empty title={tr('No decisions recorded yet', 'Belum ada keputusan tercatat')} />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {allDecisions.map((d) => (
                <div key={d.id} className="row between wrap gap subcard" style={{ cursor: 'pointer' }} onClick={() => { setActiveSessionId(d.sessionId); setWorkTab('decisions'); }}>
                  <div>
                    <b>{d.title}</b>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {d.sessionTitle} · {d.selectedInterventionType} · Owner: {d.owner}
                    </div>
                  </div>
                  <Badge tone={decisionTone(d.status)}>{d.status.toUpperCase()}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {topTab === 'briefs' && (
        <Card title={tr('Strategic Briefs', 'Strategic Briefs')}>
          {sessions.filter((s) => s.brief).length === 0 ? (
            <Empty title={tr('No Strategic Briefs generated yet', 'Belum ada Strategic Brief')} />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {sessions
                .filter((s) => s.brief)
                .map((s) => (
                  <div key={s.id} className="row between wrap gap subcard">
                    <div style={{ cursor: 'pointer', flex: 1 }} onClick={() => { setActiveSessionId(s.id); setWorkTab('brief'); }}>
                      <b>{s.brief!.title}</b>
                      <div className="muted" style={{ fontSize: 12 }}>
                        v{s.brief!.version} · {s.brief!.sections.length} sections · {fmtDate(s.brief!.updatedAt, lang)}
                      </div>
                    </div>
                    <button className="btn ghost sm" onClick={() => handleExportBriefMd(s)}>
                      {tr('Export MD', 'Ekspor MD')}
                    </button>
                  </div>
                ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
