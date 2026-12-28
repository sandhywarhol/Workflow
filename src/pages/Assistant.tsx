import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { uid, useStore, useT, useWorkspace } from '../store';
import { Badge, useToast } from '../ui';
import { IconArrow, IconPlus, IconSpark } from '../icons';
import { projectHome } from '../Shell';
import { CompanyLogo } from '../components/CompanyLogo';
import { resolveAiSettings } from '../ai/service';
import { useAgentRunner } from '../ai/agent/runner';
import { BuddyMood, PixelBuddy } from '../ai/PixelBuddy';
import { SpriteCharacter } from '../ai/characters/SpriteCharacter';
import { fmtMs } from '../ai/perf';
import { detectPresentationIntent } from '../ai/presentation';
import { PresentationWorkspaceModal } from '../ai/presentation/PresentationWorkspaceModal';
import { FinalApprovalModal } from '../ai/finalApproval/FinalApprovalModal';
import { getFinalApprovalSummary } from '../ai/finalApproval/finalApprovalEngine';
import { ChangeProposalCard, AppliedChangeBar } from '../ai/agent/ChangeProposalCard';
import {
  applyProposedChangeSet,
  rejectProposedChangeSet,
  rollbackAppliedChange,
} from '../ai/agent/changeProposalEngine';
import { getActiveDossierVersion, type DossierVersion } from '../ai/companyKnowledge';

export function AssistantPage() {
  const { state, update } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const toast = useToast();
  const {
    activeSessionId,
    setActiveSessionId,
    draftInput: input,
    setDraftInput: setInput,
    running,
    runningSessionId,
    elapsedSec,
    liveTasks,
    uxPhase,
    liveFeedback,
    speaking,
    buddyLine,
    clearBuddyLine,
    ensureSession,
    createNewSession,
    deleteSession,
    bindProjectToSession,
    sendInstruction,
    stopAgent,
    pendingFinalApprovalProjectId,
    openFinalApprovalPrompt,
    dismissFinalApprovalPrompt,
  } = useAgentRunner();

  const [presWsOpen, setPresWsOpen] = useState(false);
  const [presWsInitId, setPresWsInitId] = useState<string | undefined>(undefined);
  const [presWsInitInstr, setPresWsInitInstr] = useState<string | undefined>(undefined);
  const [activeApprovedDossier, setActiveApprovedDossier] = useState<DossierVersion | null>(null);

  useEffect(() => {
    let alive = true;
    const cid = ws.activeCompanyId;
    if (!cid) {
      setActiveApprovedDossier(null);
      return;
    }
    getActiveDossierVersion(cid)
      .then((res) => {
        if (!alive) return;
        setActiveApprovedDossier(res.ok ? res.data.activeVersion : null);
      })
      .catch(() => {
        if (alive) setActiveApprovedDossier(null);
      });
    return () => {
      alive = false;
    };
  }, [ws.activeCompanyId]);
  const [rollbackErrors, setRollbackErrors] = useState<Record<string, string>>({});
  const inputLooksLikePresentation = input.trim().length > 6 && detectPresentationIntent(input, false).matched;

  const handleApplyProposal = (
    messageId: string,
    opts: {
      authorizeArahkanOverride: boolean;
      authorizeFinalizedEdit: boolean;
      authorizeBudgetOverCeiling: boolean;
      selectedItemIds?: string[];
    },
  ) => {
    if (!activeSession) return;
    const msg = activeSession.messages.find((x) => x.id === messageId);
    const prop = msg?.proposedChangeSet;
    if (!prop) return;
    const targetProj = state.projects.find((p) => p.id === prop.projectId);
    if (!targetProj) {
      toast(tr('Target project not found.', 'Proyek target tidak ditemukan.'));
      return;
    }
    const res = applyProposedChangeSet(targetProj, prop, { ...opts, lang });
    if (!res.ok || !res.nextProject || !res.updatedProposal || !res.record) {
      toast(res.error || tr('Failed to apply proposal.', 'Gagal menerapkan proposal.'));
      return;
    }
    update((s) => {
      const pIdx = s.projects.findIndex((p) => p.id === targetProj.id);
      if (pIdx >= 0) s.projects[pIdx] = res.nextProject!;
      const sess = (s.agentSessions || []).find((as) => as.id === activeSession.id);
      const targetMsg = sess?.messages.find((x) => x.id === messageId);
      if (targetMsg) {
        targetMsg.proposedChangeSet = res.updatedProposal;
        targetMsg.appliedChangeRecord = res.record;
      }
    });
    toast(
      res.postFinalChangedSections && res.postFinalChangedSections.length > 0
        ? tr(
            `Changes applied. Post-final re-approval needed for: ${res.postFinalChangedSections.join(', ')}`,
            `Perubahan diterapkan. Persetujuan ulang pasca-final diperlukan untuk: ${res.postFinalChangedSections.join(', ')}`,
          )
        : tr('Changes applied and validated by Workflow Core.', 'Perubahan diterapkan dan divalidasi oleh Workflow Core.'),
    );
  };

  const handleRejectProposal = (messageId: string) => {
    if (!activeSession) return;
    update((s) => {
      const sess = (s.agentSessions || []).find((as) => as.id === activeSession.id);
      const targetMsg = sess?.messages.find((x) => x.id === messageId);
      if (targetMsg?.proposedChangeSet) {
        targetMsg.proposedChangeSet = rejectProposedChangeSet(targetMsg.proposedChangeSet);
      }
    });
    toast(tr('Proposal rejected. No project data was modified.', 'Proposal ditolak. Tidak ada data proyek yang diubah.'));
  };

  const handleUndoApplied = (messageId: string) => {
    if (!activeSession) return;
    const msg = activeSession.messages.find((x) => x.id === messageId);
    const rec = msg?.appliedChangeRecord;
    if (!rec) return;
    const targetProj = state.projects.find((p) => p.id === rec.projectId);
    if (!targetProj) {
      toast(tr('Target project not found.', 'Proyek target tidak ditemukan.'));
      return;
    }
    const rb = rollbackAppliedChange(targetProj, rec, lang);
    if (!rb.ok || !rb.nextProject || !rb.updatedRecord) {
      setRollbackErrors((prev) => ({ ...prev, [messageId]: rb.error || tr('Rollback blocked due to conflict.', 'Rollback diblokir karena konflik.') }));
      toast(rb.error || tr('Rollback refused to protect newer edits.', 'Rollback ditolak untuk melindungi perubahan terbaru.'));
      return;
    }
    setRollbackErrors((prev) => {
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    update((s) => {
      const pIdx = s.projects.findIndex((p) => p.id === targetProj.id);
      if (pIdx >= 0) s.projects[pIdx] = rb.nextProject!;
      const sess = (s.agentSessions || []).find((as) => as.id === activeSession.id);
      const targetMsg = sess?.messages.find((x) => x.id === messageId);
      if (targetMsg) {
        targetMsg.appliedChangeRecord = rb.updatedRecord;
        if (targetMsg.proposedChangeSet) {
          targetMsg.proposedChangeSet = {
            ...targetMsg.proposedChangeSet,
            status: 'rolled_back',
            rolledBackAt: rb.updatedRecord!.rolledBackAt,
          };
        }
      }
    });
    toast(tr('Rollback completed safely and recorded in project history.', 'Rollback berhasil dengan aman dan dicatat di riwayat proyek.'));
  };

  useEffect(() => {
    setPresWsInitId(undefined);
    setPresWsInitInstr(undefined);
    setPresWsOpen(false);
  }, [ws.activeCompanyId]);

  const fmtElapsed = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };
  const endRef = useRef<HTMLDivElement>(null);

  const sessions = ws.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
  const activeSession =
    (running && runningSessionId ? sessions.find((s) => s.id === runningSessionId) : undefined) ||
    sessions.find((s) => s.id === activeSessionId) ||
    sessions[0];
  const boundProject = activeSession?.projectId
    ? state.projects.find((p) => p.id === activeSession.projectId)
    : undefined;

  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession?.messages.length, liveTasks.length, uxPhase, running]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.repeat) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!running && input.trim()) {
        void sendInstruction();
      }
    }
  };

  const aiSettings = resolveAiSettings(state.settings.ai);
  const starterPrompts =
    lang === 'id'
      ? [
          'Buatkan rencana proyek peluncuran produk Q2 dengan batas anggaran Rp15.000.000, dana cadangan Rp2.000.000, dan target pertumbuhan penjualan 15%.',
          'Susun jadwal aktivitas, alokasi sumber daya, dan daftar deliverables untuk proyek produksi konten kuartal ini.',
          'Evaluasi rencana anggaran dan KPI proyek aktif, lalu rekomendasikan prioritas perbaikan yang terukur.',
        ]
      : [
          'Create a Q2 product launch project plan with a Rp15,000,000 budget ceiling, Rp2,000,000 contingency reserve, and a 15% sales growth target.',
          'Draft an activity timeline, resource allocation, and deliverables list for this quarter’s production project.',
          'Review the active project budget and KPIs, then recommend prioritized, measurable improvements.',
        ];

  return (
    <div className="agent-page">
      <div className="crumb">
        CREATIVE WORKFLOW{ws.activeCompany ? ` / ${ws.activeCompany.name.toUpperCase()}` : ''} / WORKFLOW AGENT
      </div>

      {/* Header + Project Context Indicator */}
      <div className="agent-head">
        <div>
          <div className="row gap" style={{ gap: 10 }}>
            {ws.activeCompany ? (
              <CompanyLogo
                companyId={ws.activeCompany.id}
                companyName={ws.activeCompany.name}
                logoUpdatedAt={ws.activeCompany.logo?.updatedAt}
                size="md"
                variant="square"
              />
            ) : (
              <span className="ai-spark-badge">
                <IconSpark />
              </span>
            )}
            <div>
              <h1 style={{ margin: 0, fontSize: 22 }}>{tr('Workflow Agent', 'Workflow Agent')}</h1>
              <small className="muted">
                {tr('Autonomous Project Reasoning · Gemini', 'Penalaran Proyek Otonom · Gemini')} ·{' '}
                <b>{aiSettings.geminiModel || 'gemini-2.5-flash'}</b>
              </small>
            </div>
          </div>
        </div>

        <div className="row gap wrap">
          <select
            className="input"
            style={{ width: 'auto', padding: '6px 9px', fontSize: 12 }}
            value={aiSettings.thinkingMode || 'auto'}
            disabled={running}
            title={tr('Adaptive Thinking Mode', 'Mode Berpikir Adaptif')}
            onChange={(e) => {
              const mode = e.target.value as 'auto' | 'fast' | 'deep';
              update((d) => {
                d.settings.ai = { ...resolveAiSettings(d.settings.ai), thinkingMode: mode };
              });
            }}
          >
            <option value="auto">{tr('Mode: Auto', 'Mode: Otomatis')}</option>
            <option value="fast">{tr('Mode: Fast', 'Mode: Cepat')}</option>
            <option value="deep">{tr('Mode: Deep', 'Mode: Mendalam')}</option>
          </select>

          <select
            className="input"
            style={{ width: 'auto', maxWidth: 230, padding: '6px 10px', fontSize: 12.5 }}
            value={activeSession?.projectId || ''}
            disabled={running}
            title={tr('Active project context', 'Konteks proyek aktif')}
            onChange={(e) => bindProjectToSession(e.target.value)}
          >
            <option value="">{tr('Context: New Project', 'Konteks: Proyek Baru')}</option>
            {ws.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {activeApprovedDossier && (
            <Link
              to="/company-knowledge"
              data-testid="agent-active-dossier-pill"
              title={`${activeApprovedDossier.primaryCompanyName} (${activeApprovedDossier.subjectCompanyKey}) · ${activeApprovedDossier.dossierVersionId} · Approved ${activeApprovedDossier.approvedAt}`}
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                padding: '4px 9px',
                borderRadius: 7,
                background: '#ECFDF5',
                color: '#065F46',
                border: '1px solid #A7F3D0',
                textDecoration: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              {tr(
                `Dossier v${activeApprovedDossier.versionNumber} · Read-Only`,
                `Dossier v${activeApprovedDossier.versionNumber} · Baca-Saja`,
              )}
            </Link>
          )}

          {boundProject && (() => {
            const fa = getFinalApprovalSummary(boundProject);
            return (
              <>
                <button
                  type="button"
                  className="btn ghost sm"
                  data-testid="btn-assistant-final-approval"
                  disabled={running}
                  onClick={() => openFinalApprovalPrompt(boundProject.id)}
                >
                  {fa.isFinal
                    ? tr('✓ Finalized', '✓ Final')
                    : fa.pendingCount > 0
                      ? tr(`Final Approval (${fa.pendingCount})`, `Final Approval (${fa.pendingCount})`)
                      : tr('Finalize Project', 'Finalisasi Proyek')}
                </button>
                <Link to={projectHome(boundProject)} className="btn ghost sm">
                  {tr('Open Project', 'Buka Proyek')} <IconArrow />
                </Link>
              </>
            );
          })()}

          <button
            type="button"
            className="btn ghost sm"
            data-testid="btn-open-presentation-workspace"
            disabled={running}
            onClick={() => {
              setPresWsInitId(undefined);
              setPresWsInitInstr(undefined);
              setPresWsOpen(true);
            }}
          >
            {tr('Presentation Workspace', 'Presentation Workspace')}
          </button>

          <button type="button" className="btn sm" disabled={running} onClick={createNewSession}>
            <IconPlus /> {tr('New Chat', 'Chat Baru')}
          </button>
        </div>
      </div>

      {/* Main Split: Session History Rail + Chat Stage */}
      <div className="agent-layout">
        {sessions.length > 0 && (
          <aside className="agent-sessions card">
            <div className="settings-lbl" style={{ padding: '0 4px 6px' }}>
              {tr('Conversations', 'Percakapan')}
            </div>
            <div className="agent-sess-list">
              {sessions.map((s) => {
                const isCur = s.id === activeSession?.id;
                const linked = s.projectId ? state.projects.find((p) => p.id === s.projectId) : undefined;
                return (
                  <div key={s.id} className={`agent-sess-item ${isCur ? 'on' : ''}`}>
                    <button
                      type="button"
                      className="agent-sess-btn"
                      disabled={running}
                      onClick={() => setActiveSessionId(s.id)}
                    >
                      <span className="agent-sess-title">{s.title}</span>
                      {linked && <small className="muted">{linked.name}</small>}
                    </button>
                    <button
                      type="button"
                      className="ws-del"
                      title={tr('Delete chat', 'Hapus chat')}
                      disabled={running}
                      onClick={() => deleteSession(s.id)}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        <section className="agent-stage card">
          {(() => {
            const activeTask = liveTasks.find((t) => t.status === 'running');
            const mood: BuddyMood = running ? 'thinking' : speaking ? 'talking' : 'idle';
            const bubble = running
              ? activeTask
                ? `${activeTask.label}${activeTask.detail ? ` — ${activeTask.detail}` : ''}`
                : tr('Thinking through your project…', 'Sedang menyusun proyekmu…')
              : buddyLine;
            return (
              <PixelBuddy
                mood={mood}
                bubbleText={bubble}
                onPoke={clearBuddyLine}
                uxPhase={uxPhase}
              />
            );
          })()}

          <div className="agent-messages">
            {!activeSession || activeSession.messages.length === 0 ? (
              <div className="agent-welcome">
                <span className="ai-spark-badge" style={{ width: 44, height: 44, borderRadius: 14 }}>
                  <IconSpark />
                </span>
                <h2>{tr("Describe your project. I'll help you organize everything.", 'Jelaskan proyek Anda. Saya akan bantu menyusun semuanya.')}</h2>
                <p className="muted">
                  {tr(
                    'Give one natural instruction — I will draft the Background, Objective, SWOT, Target Audience, Strategy, Action Plan, Timeline, Budget Allocation, and KPIs directly into Workflow.',
                    'Cukup berikan satu instruksi — saya akan menyusun Background, Objective, SWOT, Target Audience, Strategi, Action Plan, Timeline, Budget, dan KPI langsung sebagai draft di Workflow.',
                  )}
                </p>
                <div className="agent-starters">
                  {starterPrompts.map((prompt, i) => (
                    <button
                      key={i}
                      type="button"
                      className="agent-starter-btn"
                      disabled={running}
                      onClick={() => void sendInstruction(prompt)}
                    >
                      <span>{prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeSession.messages.map((m) => (
                  <div key={m.id} className={`agent-msg ${m.role}`}>
                    <div className="agent-msg-bubble">
                      {m.role === 'assistant' && m.uxFeedback && (
                        <div className={`ux-fb-stack ux-fb-${m.uxFeedback.phase}`} data-testid="agent-ux-feedback-card">
                          {m.uxFeedback.understandingHeading && m.uxFeedback.understandingItems && m.uxFeedback.understandingItems.length > 0 && (
                            <div className="ux-fb-card ux-fb-understand">
                              <div className="ux-fb-head">
                                <span className="ux-fb-ico" aria-hidden="true">✦</span>
                                <b>{m.uxFeedback.understandingHeading}</b>
                                <span className={`ux-fb-pill ${m.uxFeedback.phase === 'needs_clarification' ? 'warn' : 'navy'}`}>
                                  {m.uxFeedback.phase === 'needs_clarification'
                                    ? tr('NEEDS CLARIFICATION', 'PERLU KLARIFIKASI')
                                    : tr('UNDERSTOOD', 'DIPAHAMI')}
                                </span>
                              </div>
                              <ul className="ux-fb-list">
                                {m.uxFeedback.understandingItems.map((it, idx) => (
                                  <li key={idx}>
                                    <span className="ux-fb-k">{it.label}:</span> <b>{it.value}</b>
                                    {it.kind === 'assumption' && (
                                      <span className="ux-fb-tag">{tr('unconfirmed', 'belum pasti')}</span>
                                    )}
                                    {it.kind === 'interpretation' && (
                                      <span className="ux-fb-tag">{tr('derived', 'interpretasi')}</span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                              {m.uxFeedback.implication && (
                                <p className="ux-fb-implication">“{m.uxFeedback.implication}”</p>
                              )}
                              {m.uxFeedback.clarificationQuestion && (
                                <p className="ux-fb-clarify">{m.uxFeedback.clarificationQuestion}</p>
                              )}
                              <div className="ux-fb-correct-row">
                                <button
                                  type="button"
                                  className="ux-fb-correct-btn"
                                  data-testid="btn-correct-understanding"
                                  disabled={running}
                                  onClick={() => {
                                    setInput(tr('Actually, I meant: ', 'Bukan, maksud saya: '));
                                    composerRef.current?.focus();
                                  }}
                                >
                                  {tr('Did I misunderstand? Click to correct', 'Pemahaman saya belum tepat? Klik untuk koreksi')}
                                </button>
                              </div>
                            </div>
                          )}

                          {m.uxFeedback.phase === 'error' && m.uxFeedback.errorRecovery && (
                            <div className="ux-fb-card ux-fb-error" data-testid="agent-ux-error-card">
                              <div className="ux-fb-head">
                                <span className="ux-fb-ico" aria-hidden="true">!</span>
                                <b>{tr('Action not completed', 'Tindakan belum selesai')}</b>
                                <span className="ux-fb-pill error">{tr('ERROR', 'KENDALA')}</span>
                              </div>
                              <p className="ux-fb-note">{m.uxFeedback.errorRecovery}</p>
                            </div>
                          )}

                          {m.uxFeedback.phase === 'completed' && m.uxFeedback.completionHeading && (
                            <div className="ux-fb-card ux-fb-done" data-testid="agent-ux-completed-card">
                              <div className="ux-fb-head">
                                <span className="ux-fb-ico done" aria-hidden="true">✓</span>
                                <b>{m.uxFeedback.completionHeading}</b>
                                <span className="ux-fb-pill done">{tr('COMPLETED', 'SELESAI')}</span>
                              </div>
                              {m.uxFeedback.completionChanges && m.uxFeedback.completionChanges.length > 0 && (
                                <ul className="ux-fb-list">
                                  {m.uxFeedback.completionChanges.map((ch, i) => (
                                    <li key={i}>{ch}</li>
                                  ))}
                                </ul>
                              )}
                              {m.uxFeedback.completionNote && (
                                <p className="ux-fb-note">{m.uxFeedback.completionNote}</p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="agent-msg-text">{m.content}</div>

                      {m.completedSections && m.completedSections.length > 0 && (
                        <div className="agent-report-box">
                          <div className="agent-report-lbl">
                            {tr('Drafted / Updated Sections', 'Section yang Disusun / Diperbarui')}
                          </div>
                          <div className="row gap wrap" style={{ gap: 6 }}>
                            {m.completedSections.map((sec) => (
                              <Badge key={sec} tone="sage">
                                ✓ {sec}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}

                      {m.references && m.references.length > 0 && (
                        <div className="agent-report-box">
                          <div className="agent-report-lbl">
                            {tr('Historical References Used', 'Referensi Proyek Terdahulu')}
                          </div>
                          <div className="stack" style={{ gap: 4 }}>
                            {m.references.map((r) => (
                              <div key={r.projectId} className="row gap" style={{ fontSize: 12 }}>
                                <Link to={`/planning/${r.projectId}/proposal`} style={{ fontWeight: 600 }}>
                                  {r.projectName}
                                </Link>
                                <span className="muted">— {r.reason}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {m.knowledgeRefs && m.knowledgeRefs.length > 0 && (
                        <div className="agent-report-box">
                          <div className="row between" style={{ marginBottom: 6 }}>
                            <div className="agent-report-lbl" style={{ marginBottom: 0 }}>
                              {tr('Knowledge Library References Used', 'Referensi Knowledge Library yang Digunakan')}
                            </div>
                            <Link to="/library?tab=knowledge" style={{ fontSize: 11, fontWeight: 600 }}>
                              {tr('Manage Library →', 'Kelola Library →')}
                            </Link>
                          </div>
                          <div className="stack" style={{ gap: 5 }}>
                            {m.knowledgeRefs.map((kr, idx) => (
                              <div key={`${kr.docId}-${idx}`} className="kb-cite-row">
                                <span className="badge grey" style={{ fontSize: 10 }}>
                                  {kr.category}
                                </span>
                                <span style={{ fontSize: 12, fontWeight: 600 }}>{kr.headingPath}</span>
                                <small className="muted">
                                  ({kr.sourceFile} · {kr.score}%)
                                </small>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {m.presentation && (
                        <div
                          className="agent-report-box"
                          data-testid="presentation-result-card"
                          style={{
                            borderLeft: '3px solid #1E3A5F',
                            background: 'var(--bg-soft, #f8fafc)',
                          }}
                        >
                          <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                            <div>
                              <div className="agent-report-lbl" style={{ marginBottom: 2 }}>
                                {tr('Generated Presentation (.pptx)', 'Presentasi yang Dihasilkan (.pptx)')}
                              </div>
                              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{m.presentation.title}</div>
                            </div>
                            <div className="row gap" style={{ gap: 6 }}>
                              <span className="badge navy" style={{ fontSize: 10.5 }}>
                                v{m.presentation.revision}
                              </span>
                              <span className="badge grey" style={{ fontSize: 10.5 }}>
                                {m.presentation.slideCount} {tr('slides', 'slide')}
                              </span>
                              <span className="badge grey" style={{ fontSize: 10.5 }}>
                                {m.presentation.language.toUpperCase()}
                              </span>
                            </div>
                          </div>

                          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8 }}>
                            <code>{m.presentation.fileName}</code>
                            {(m.presentation.sizeBytes ?? 0) > 0 && (
                              <span> · {((m.presentation.sizeBytes ?? 0) / 1024).toFixed(1)} KB</span>
                            )}
                          </div>

                          {m.presentation.slideOutline.length > 0 && (
                            <details style={{ marginBottom: 8 }}>
                              <summary style={{ fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>
                                {tr(
                                  `Slide Outline (${m.presentation.slideOutline.length} slides)`,
                                  `Struktur Slide (${m.presentation.slideOutline.length} slide)`,
                                )}
                              </summary>
                              <ol style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 11.5, lineHeight: 1.5 }}>
                                {m.presentation.slideOutline.map((s) => (
                                  <li key={s.slideNumber}>
                                    <b>{s.title}</b> <span className="muted">({s.layout})</span>
                                  </li>
                                ))}
                              </ol>
                            </details>
                          )}

                          {m.presentation.sourcesUsed.length > 0 && (
                            <div className="row wrap gap" style={{ gap: 4, marginBottom: 8 }}>
                              {m.presentation.sourcesUsed.slice(0, 6).map((s, idx) => (
                                <span key={`${s.name}-${idx}`} className="badge grey" style={{ fontSize: 10 }}>
                                  {s.name} ({s.status})
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="row wrap gap" style={{ gap: 8 }}>
                            <button
                              type="button"
                              className="btn primary sm"
                              data-testid="btn-open-pptx"
                              onClick={async () => {
                                const api = (window as unknown as {
                                  workflowPresentations?: {
                                    openFile: (p: string) => Promise<{ ok: boolean; error?: string }>;
                                  };
                                }).workflowPresentations;
                                if (m.presentation?.outputFilePath && api?.openFile) {
                                  const res = await api.openFile(m.presentation.outputFilePath);
                                  if (!res.ok) toast(res.error || tr('Failed to open file', 'Gagal membuka file'));
                                } else {
                                  toast(tr('File is saved in local desktop app', 'File tersimpan di aplikasi desktop lokal'));
                                }
                              }}
                            >
                              {tr('Open PowerPoint', 'Buka PowerPoint')}
                            </button>
                            <button
                              type="button"
                              className="btn accent sm"
                              data-testid="btn-export-pptx"
                              onClick={async () => {
                                const api = (window as unknown as {
                                  workflowPresentations?: {
                                    exportCopy: (p: { sourcePath: string; defaultFileName: string }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
                                  };
                                }).workflowPresentations;
                                if (m.presentation?.outputFilePath && api?.exportCopy) {
                                  const res = await api.exportCopy({
                                    sourcePath: m.presentation.outputFilePath,
                                    defaultFileName: m.presentation.fileName,
                                  });
                                  if (res.ok && !res.canceled) {
                                    toast(tr(`Downloaded to ${res.filePath}`, `Berhasil diunduh ke ${res.filePath}`), 'sage');
                                  } else if (!res.ok && res.error) {
                                    toast(res.error, 'terra');
                                  }
                                }
                              }}
                            >
                              ⬇ {tr('Download Presentation (.pptx)', 'Unduh Presentasi (.pptx)')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid="btn-reopen-pres-workspace"
                              onClick={() => {
                                setPresWsInitId(m.presentation?.presentationId);
                                setPresWsInitInstr(undefined);
                                setPresWsOpen(true);
                              }}
                            >
                              {tr('Open in Workspace', 'Buka di Workspace')}
                            </button>
                            {m.presentation.outputFilePath && (
                              <button
                                type="button"
                                className="btn ghost sm"
                                data-testid="btn-reveal-pptx"
                                onClick={async () => {
                                  const api = (window as unknown as {
                                    workflowPresentations?: {
                                      revealFile: (p: string) => Promise<{ ok: boolean; error?: string }>;
                                    };
                                  }).workflowPresentations;
                                  if (m.presentation?.outputFilePath && api?.revealFile) {
                                    await api.revealFile(m.presentation.outputFilePath);
                                  }
                                }}
                              >
                                {tr('Show in Finder', 'Tampilkan di Finder')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {m.batchClarification &&
                      m.batchClarification.critical.length +
                        m.batchClarification.important.length +
                        m.batchClarification.optional.length >
                        0 ? (
                        <div className="agent-report-box warn">
                          <div className="row between wrap gap" style={{ marginBottom: 6 }}>
                            <div className="agent-report-lbl" style={{ marginBottom: 0 }}>
                              {tr(
                                `Batch Clarification #${m.batchClarification.batchNumber} (Answer all in one reply)`,
                                `Klarifikasi Sekaligus — Batch #${m.batchClarification.batchNumber} (Jawab sekaligus dalam 1 pesan)`,
                              )}
                            </div>
                            <small className="muted">
                              {tr('Draft is already saved while waiting', 'Draft awal sudah tersimpan mandiri')}
                            </small>
                          </div>
                          {m.batchClarification.critical.length > 0 && (
                            <div style={{ marginBottom: 8 }}>
                              <b style={{ fontSize: 11.5, color: 'var(--terra)' }}>
                                ● {tr('Critical Information', 'Informasi Kritis')}
                              </b>
                              <ol className="agent-missing-list" style={{ marginTop: 4 }}>
                                {m.batchClarification.critical.map((q) => (
                                  <li key={q.id}>
                                    <b>[{q.topic}]</b> {q.question}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                          {m.batchClarification.important.length > 0 && (
                            <div style={{ marginBottom: 8 }}>
                              <b style={{ fontSize: 11.5, color: 'var(--mustard, #a16207)' }}>
                                ● {tr('Important Information', 'Informasi Penting')}
                              </b>
                              <ol className="agent-missing-list" style={{ marginTop: 4 }}>
                                {m.batchClarification.important.map((q) => (
                                  <li key={q.id}>
                                    <b>[{q.topic}]</b> {q.question}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                          {m.batchClarification.optional.length > 0 && (
                            <div>
                              <b style={{ fontSize: 11.5, opacity: 0.75 }}>
                                ● {tr('Optional Information (does not block draft)', 'Informasi Opsional (tidak menghambat draft)')}
                              </b>
                              <ol className="agent-missing-list" style={{ marginTop: 4 }}>
                                {m.batchClarification.optional.map((q) => (
                                  <li key={q.id}>
                                    <b>[{q.topic}]</b> {q.question}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      ) : (
                        m.missingInfo &&
                        m.missingInfo.length > 0 && (
                          <div className="agent-report-box warn">
                            <div className="agent-report-lbl">
                              {tr('Information Needing Confirmation', 'Informasi yang Perlu Dikonfirmasi')}
                            </div>
                            <ol className="agent-missing-list">
                              {m.missingInfo.map((info, idx) => (
                                <li key={idx}>{info}</li>
                              ))}
                            </ol>
                          </div>
                        )
                      )}

                      {m.proposedChangeSet && (
                        <ChangeProposalCard
                          proposal={m.proposedChangeSet}
                          lang={lang}
                          onApply={(opts) => handleApplyProposal(m.id, opts)}
                          onReject={() => handleRejectProposal(m.id)}
                          onRevise={(prefix) => {
                            setInput(prefix);
                            composerRef.current?.focus();
                          }}
                        />
                      )}

                      {m.appliedChangeRecord && (
                        <AppliedChangeBar
                          record={m.appliedChangeRecord}
                          lang={lang}
                          conflictError={rollbackErrors[m.id]}
                          onUndo={() => handleUndoApplied(m.id)}
                        />
                      )}

                      {m.role === 'assistant' && boundProject && (
                        <div className="row gap wrap" style={{ marginTop: 10 }}>
                          <Link to={`/planning/${boundProject.id}/assessment`} className="btn ghost sm">
                            {tr('Review Assessment', 'Buka Assessment')}
                          </Link>
                          <Link to={`/planning/${boundProject.id}/proposal`} className="btn accent sm">
                            {tr('Open Proposal Draft', 'Buka Draft Proposal')} <IconArrow />
                          </Link>
                        </div>
                      )}

                      {m.perf && (
                        <div className="agent-perf-strip" title={tr('Local AI performance telemetry', 'Telemetri performa AI lokal')}>
                          <span>
                            <b>{m.perf.mode.toUpperCase()}</b> · {m.perf.model}
                          </span>
                          <span>Total {fmtMs(m.perf.totalMs)}</span>
                          {m.perf.llmCalls > 0 && <span>TTFT {fmtMs(m.perf.ttftMs)}</span>}
                          {m.perf.loadMs > 0 && <span>Load {fmtMs(m.perf.loadMs)}</span>}
                          {m.perf.promptMs > 0 && <span>Prompt {fmtMs(m.perf.promptMs)}</span>}
                          {m.perf.genMs > 0 && <span>Gen {fmtMs(m.perf.genMs)}</span>}
                          <span>
                            RAG {fmtMs(m.perf.ragMs)}
                            {m.perf.ragCached ? ' (cached)' : ''}
                          </span>
                          <span>Tool {fmtMs(m.perf.toolMs)}</span>
                          <span>{m.perf.llmCalls} LLM</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {/* Live 5-State Conversational Feedback while running */}
                {running && (
                  <div className="agent-msg assistant" data-testid="agent-live-ux-box">
                    <div className="agent-msg-bubble agent-live-box">
                      {/* STATE 1: MESSAGE RECEIVED / WORKING HEADER */}
                      <div className="row between" style={{ marginBottom: 8 }}>
                        <div className="row gap" style={{ gap: 8, alignItems: 'center' }}>
                          <SpriteCharacter
                            characterId="c3_poporing"
                            action="working"
                            scale={1}
                            maxWidth={30}
                            maxHeight={26}
                            testId="agent-live-hopping-poring"
                            fallback={<span className="ux-pulse-dot" aria-hidden="true" />}
                          />
                          <div>
                            <b style={{ fontSize: 13 }} data-testid="agent-live-phase-label">
                              {uxPhase === 'message_received'
                                ? tr('Message received…', 'Pesan Anda diterima…')
                                : uxPhase === 'executing'
                                  ? tr('Working on it…', 'Sedang mengerjakan…')
                                  : uxPhase === 'needs_clarification'
                                    ? tr('Reviewing ambiguous detail…', 'Memeriksa detail yang perlu klarifikasi…')
                                    : tr('Understanding your requirements…', 'Memahami kebutuhan Anda…')}
                            </b>
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              {uxPhase === 'message_received'
                                ? tr('Workflow Agent is reading the information you provided.', 'Workflow Agent sedang membaca informasi yang Anda berikan.')
                                : tr('Reflecting actual workflow progress.', 'Menampilkan proses nyata Workflow Agent secara transparan.')}
                            </div>
                          </div>
                          <span className="badge grey" style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>
                            {fmtElapsed(elapsedSec)}
                          </span>
                        </div>
                        <button type="button" className="btn ghost sm" style={{ color: 'var(--terra)' }} onClick={stopAgent}>
                          {tr('Stop', 'Hentikan')}
                        </button>
                      </div>

                      {/* STATE 2: UNDERSTANDING CARD (shown only when real signals were parsed) */}
                      {liveFeedback && liveFeedback.hasMaterialUnderstanding && liveFeedback.understandingItems.length > 0 && (
                        <div className="ux-fb-card ux-fb-understand" style={{ marginBottom: 8 }} data-testid="agent-live-understanding">
                          <div className="ux-fb-head">
                            <span className="ux-fb-ico ux-spark-anim" aria-hidden="true">✦</span>
                            <b>{liveFeedback.understandingHeading}</b>
                            <span className={`ux-fb-pill ${liveFeedback.isAmbiguous ? 'warn' : 'navy'}`}>
                              {liveFeedback.isAmbiguous
                                ? tr('NEEDS CLARIFICATION', 'PERLU KLARIFIKASI')
                                : tr('UNDERSTOOD', 'DIPAHAMI')}
                            </span>
                          </div>
                          <ul className="ux-fb-list">
                            {liveFeedback.understandingItems.map((it, idx) => (
                              <li key={idx}>
                                <span className="ux-fb-k">{it.label}:</span> <b>{it.value}</b>
                                {it.kind === 'assumption' && (
                                  <span className="ux-fb-tag">{tr('unconfirmed', 'belum pasti')}</span>
                                )}
                                {it.kind === 'interpretation' && (
                                  <span className="ux-fb-tag">{tr('derived', 'interpretasi')}</span>
                                )}
                              </li>
                            ))}
                          </ul>
                          {liveFeedback.implication && (
                            <p className="ux-fb-implication">“{liveFeedback.implication}”</p>
                          )}
                          {liveFeedback.clarificationQuestion && (
                            <p className="ux-fb-clarify">{liveFeedback.clarificationQuestion}</p>
                          )}
                        </div>
                      )}

                      {/* STATE 3: ACTION PREVIEW (only for material changes) */}
                      {liveFeedback && liveFeedback.actionPreview.length > 0 && (
                        <div className="ux-fb-card ux-fb-preview" style={{ marginBottom: 8 }} data-testid="agent-live-action-preview">
                          <div className="ux-fb-head">
                            <b>{tr("What I'll do next", 'Langkah selanjutnya')}</b>
                            <span className="ux-fb-pill grey">{tr('PREPARING ACTION', 'MENYIAPKAN LANGKAH')}</span>
                          </div>
                          <ol className="ux-fb-steps">
                            {liveFeedback.actionPreview.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {/* STATE 4: REAL EXECUTION STEPS (zero fake percentages) */}
                      {liveTasks.length > 0 && (
                        <div className="agent-tasks" data-testid="agent-live-tasks">
                          {liveTasks.map((t) => (
                            <div key={t.id} className={`agent-task ${t.status}`}>
                              <span className="agent-task-ic">
                                {t.status === 'done' ? '✓' : t.status === 'failed' ? '✕' : t.status === 'running' ? '●' : '○'}
                              </span>
                              <span>{t.label}</span>
                              {t.detail && <small className="muted">· {t.detail}</small>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={endRef} />
          </div>

          {/* Offer Presentation Workspace when user types a presentation request */}
          {inputLooksLikePresentation && !running && (
            <div
              className="row between wrap gap"
              data-testid="pres-workspace-offer-bar"
              style={{
                padding: '7px 12px',
                background: '#eef4fa',
                borderTop: '1px solid #cbd5e1',
                fontSize: 12,
              }}
            >
              <span>
                <b>{tr('Presentation request detected:', 'Permintaan presentasi terdeteksi:')}</b>{' '}
                {tr(
                  'Upload presentation-specific documents in an isolated workspace before generating.',
                  'Unggah dokumen khusus presentasi di workspace terisolasi sebelum membuat slide.',
                )}
              </span>
              <button
                type="button"
                className="btn sm"
                data-testid="btn-offer-pres-workspace"
                onClick={() => {
                  setPresWsInitId(undefined);
                  setPresWsInitInstr(input.trim());
                  setPresWsOpen(true);
                }}
              >
                {tr('Open Presentation Workspace', 'Buka Presentation Workspace')}
              </button>
            </div>
          )}

          {/* Composer */}
          <div className="agent-composer">
            <textarea
              ref={composerRef}
              className="input agent-input"
              data-testid="agent-composer-input"
              rows={2}
              value={input}
              disabled={running}
              placeholder={
                boundProject
                  ? tr(
                      `Ask me to revise "${boundProject.name}", fill empty sections, or answer missing info…`,
                      `Minta saya revisi "${boundProject.name}", lengkapi section kosong, atau jawab info yang kurang…`,
                    )
                  : tr('Create a project for… (Press Enter to send, Shift+Enter for new line)', 'Buatkan proyek untuk… (Enter untuk kirim, Shift+Enter baris baru)')
              }
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
            {running ? (
              <button type="button" className="btn danger" onClick={stopAgent}>
                {tr('Stop', 'Hentikan')}
              </button>
            ) : (
              <button
                type="button"
                className="btn accent"
                disabled={!input.trim()}
                onClick={() => void sendInstruction()}
              >
                <IconSpark /> {tr('Send', 'Kirim')}
              </button>
            )}
          </div>
        </section>
      </div>
      <PresentationWorkspaceModal
        open={presWsOpen}
        initialPresentationId={presWsInitId}
        initialInstruction={presWsInitInstr}
        sessionId={activeSession?.id}
        onClose={() => setPresWsOpen(false)}
        onGenerated={(summary, chatMessage) => {
          const sid = activeSession?.id || ensureSession(summary.title);
          update((d) => {
            const s = (d.agentSessions || []).find((x) => x.id === sid);
            if (!s) return;
            s.messages.push({
              id: uid(),
              role: 'assistant',
              ts: new Date().toISOString(),
              content: chatMessage,
              presentation: summary,
              uxFeedback: {
                phase: 'completed',
                completionHeading:
                  lang === 'en'
                    ? `Completed. Presentation v${summary.revision} generated from isolated workspace.`
                    : `Selesai. Presentasi v${summary.revision} berhasil dibuat dari workspace terisolasi.`,
                completionChanges: [
                  `${summary.title} (${summary.slideCount} ${lang === 'en' ? 'slides' : 'slide'} · ${summary.fileName})`,
                ],
                completionNote:
                  lang === 'en'
                    ? 'Editable .pptx saved locally with full source manifest.'
                    : 'File .pptx editable tersimpan lokal beserta manifest sumber.',
                persistedDataChanged: false,
              },
            });
            s.updatedAt = new Date().toISOString();
          });
        }}
      />
      {(() => {
        const faProj = pendingFinalApprovalProjectId
          ? (state.projects || []).find((x) => x.id === pendingFinalApprovalProjectId)
          : undefined;
        return faProj ? (
          <FinalApprovalModal project={faProj} onClose={dismissFinalApprovalPrompt} />
        ) : null;
      })()}
    </div>
  );
}
