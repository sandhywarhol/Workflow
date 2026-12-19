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
import { loadCompanyKnowledgeState, type Brand, type CompanyKnowledgeState } from '../ai/companyKnowledge';
import { Alerts, Badge, Card, Empty, Field, PageHeader, Select, Stat, TextArea, TextInput, useToast } from '../ui';
import { fmtDate } from '../format';
import {
  approveDecision,
  archiveArahkanSession,
  build17SectionStrategicAssessment,
  createArahkanSession,
  createDefaultReadinessAssessment,
  emptyArahkanState,
  executeStrategicHandover,
  formatScopeBadgeText,
  formatStrategicBriefMarkdown,
  generateStrategicBrief,
  getApprovedDecision,
  getSelectableCompanyBrands,
  importFinalReportFeedback,
  loadArahkanState,
  proposeDecision,
  rejectDecision,
  reopenArahkanSession,
  resolveFactLedgerClass,
  runArahkanAnalysis,
  runArahkanDiscoveryTurn,
  runArahkanStrategy,
  saveArahkanState,
  seedFactLedgerFromCompanyKnowledge,
  syncFactLedgerForSession,
  updateBriefSection,
  updateCampaignNecessityGate,
  updateReadinessDimension,
  validateHandoverReadiness,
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
} from '../ai/arahkan';

type TopTab = 'dashboard' | 'sessions' | 'new' | 'decisions' | 'briefs';
type WorkTab = 'discovery' | 'analysis' | 'strategy' | 'ledger' | 'decisions' | 'brief';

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

  const [arState, setArState] = useState<ArahkanState>(emptyArahkanState);
  const arStateRef = useRef<ArahkanState>(arState);
  arStateRef.current = arState;
  const [loaded, setLoaded] = useState(false);
  const [topTab, setTopTab] = useState<TopTab>('dashboard');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [workTab, setWorkTab] = useState<WorkTab>('discovery');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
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
    ? arState.sessions.filter((s) => !s.companyId || s.companyId === ws.activeCompanyId)
    : arState.sessions;

  const activeSession = activeSessionId ? arState.sessions.find((s) => s.id === activeSessionId) || null : null;

  const handleCreateSession = async () => {
    if (!newTitle.trim() || !newProblem.trim()) {
      setErrorMsg(tr('Please enter both a session title and problem description.', 'Isi judul sesi dan deskripsi masalah terlebih dahulu.'));
      return;
    }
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
      title: newTitle,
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
    setActiveSessionId(created.id);
    setWorkTab('discovery');
    toast(
      tr(
        `Strategic Assessment created (${seededFacts.length} Company Knowledge items loaded)`,
        `Strategic Assessment berhasil dibuat (${seededFacts.length} item Company Knowledge dimuat)`,
      ),
    );
  };

  const runDiscovery = async (session: ArahkanSession, msg: string) => {
    setBusyLabel(tr('Running AI Discovery…', 'Menjalankan AI Discovery…'));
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
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Discovery failed');
        return;
      }
      await replaceSession(res.session);
      setChatInput('');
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
    setBusyLabel(tr('Running Situation Analysis & Framework Selection…', 'Menjalankan Situation Analysis & Pemilihan Framework…'));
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
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Situation Analysis failed');
        return;
      }
      await replaceSession(res.session);
      setWorkTab('analysis');
      toast(tr('Situation Analysis ready', 'Situation Analysis selesai disusun'));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleRunStrategy = async (session: ArahkanSession) => {
    setBusyLabel(tr('Developing Strategic Alternatives & KPIs…', 'Menyusun Alternatif Strategi & KPI…'));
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
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Strategy Development failed');
        return;
      }
      await replaceSession(res.session);
      setWorkTab('strategy');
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

        {errorMsg && <Alerts errors={[errorMsg]} />}
        {busyLabel && <Alerts tone="teal" errors={[busyLabel]} />}

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 310px', gap: 18, alignItems: 'start' }}>
          {/* MAIN AREA */}
          <div className="stack" style={{ gap: 16 }}>
            <nav className="tabs" style={{ margin: 0, flexWrap: 'wrap', rowGap: 4 }}>
              {(
                [
                  ['discovery', tr('1. Discovery', '1. Discovery')],
                  ['analysis', tr('2. Analysis, Gate & Readiness', '2. Analisis, Gate & Kesiapan')],
                  ['strategy', tr('3. Strategy & KPI', '3. Strategi & KPI')],
                  ['ledger', tr(`4. Fact Ledger (${activeSession.facts.length})`, `4. Fact Ledger (${activeSession.facts.length})`)],
                  ['decisions', tr('5. Decision Review', '5. Decision Review')],
                  ['brief', tr('6. 17-Section Report & Handoff', '6. Laporan 17-Bagian & Handoff')],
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
                        <table className="table" style={{ marginTop: 8 }}>
                          <thead>
                            <tr>
                              <th>KPI</th>
                              <th>Group</th>
                              <th>Baseline</th>
                              <th>{tr('Target / Benchmark', 'Target / Benchmark')}</th>
                              <th>Status</th>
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
                                <td>{k.baseline}</td>
                                <td>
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

            {/* WORK TAB 4: STRUCTURED 7-CLASS FACT LEDGER */}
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
                  <Field label={tr('Decision Owner', 'Pemilik Keputusan')}>
                    <TextInput value={decisionOwner} onChange={setDecisionOwner} placeholder="e.g. Brand Manager / CEO" />
                  </Field>
                  <Field label={tr('Decision Rationale', 'Alasan Keputusan')}>
                    <TextInput value={decisionRationale} onChange={setDecisionRationale} placeholder={tr('Why approve or reject this strategy…', 'Alasan menyetujui atau menolak strategi ini…')} />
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

            {/* WORK TAB 5: STRATEGIC BRIEF & WORKFLOW HANDOVER */}
            {workTab === 'brief' && (
              <div className="stack" style={{ gap: 14 }}>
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

          {/* SIDE PANEL */}
          <div className="stack" style={{ gap: 14 }}>
            <Card title={tr('ARAHKAN Progress', 'Progres ARAHKAN')}>
              <div className="stack" style={{ gap: 6, fontSize: 12.5 }}>
                {(Object.keys(STAGE_LABELS) as ArahkanStage[]).map((st) => (
                  <div key={st} className="row between">
                    <span style={{ fontWeight: activeSession.currentStage === st ? 700 : 400 }}>
                      {STAGE_LABELS[st][lang]}
                    </span>
                    {activeSession.currentStage === st && <Badge tone="teal">{tr('Current', 'Aktif')}</Badge>}
                  </div>
                ))}
              </div>
            </Card>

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
        <Card
          title={tr('Create Strategic Session', 'Buat Strategic Session Baru')}
          desc={tr('Start with an unstructured business or brand problem. ARAHKAN will guide discovery before recommending strategy.', 'Mulai dari masalah bisnis atau brand yang belum terstruktur. ARAHKAN akan memandu discovery sebelum menyarankan strategi.')}
        >
          <div className="stack" style={{ gap: 12, maxWidth: 780 }}>
            <Field label={tr('Session Title', 'Judul Sesi')} required>
              <TextInput value={newTitle} onChange={setNewTitle} placeholder={tr('e.g. Q1 Sales Decline Investigation', 'cth. Investigasi Penurunan Penjualan Q1')} />
            </Field>
            <Field label={tr('Initial Scope Category', 'Kategori Ruang Lingkup Awal')}>
              <Select
                value={newCategory}
                onChange={(v) => setNewCategory(v as StrategicScopeCategory)}
                options={SCOPE_CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            </Field>
            <Field label={tr('Brand / Business Portfolio Scope', 'Ruang Lingkup Brand / Portofolio Bisnis')}>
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
            <Field label={tr('Describe the Business Problem or Opportunity', 'Ceritakan Masalah Bisnis atau Peluang')} required>
              <TextArea
                rows={5}
                value={newProblem}
                onChange={setNewProblem}
                placeholder={tr('Describe what is happening, what you have observed, and what decision you need to make…', 'Jelaskan kondisi yang terjadi, apa yang Anda amati, dan keputusan apa yang perlu diambil…')}
              />
            </Field>
            <div className="row gap">
              <button className="btn" onClick={() => void handleCreateSession()}>
                {tr('Start Strategic Session', 'Mulai Strategic Session')}
              </button>
            </div>
          </div>
        </Card>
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
