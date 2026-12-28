/**
 * Phase F3B — Agent Proposed UI Panel
 *
 * Renders non-authoritative `Agent Proposed` drafts inside project planning views
 * without mutating authoritative project data until the user explicitly chooses
 * "Use" or "Edit & Apply".
 *
 * Strict canonical label: `Agent Proposed` (never "AI Proposed", "AI Generated", or "AI Suggestion").
 */
import { useMemo, useState } from 'react';
import type {
  AgentProposalRecord,
  BudgetItem,
  Kpi,
  PlanActivity,
  Project,
  StructuredDeliverable,
  WorkflowComponentKey,
} from '../types';
import { usePatch, useStore, useT } from '../store';
import { Badge, Card, useToast } from '../ui';
import { fmtDate, money } from '../format';
import {
  getComponentInfoStatus,
  isComponentApplicable,
} from '../workflow/adaptiveConfig';

const COMP_LABELS: Record<WorkflowComponentKey, { en: string; id: string }> = {
  objectives: { en: 'Objectives', id: 'Tujuan' },
  scope: { en: 'Scope', id: 'Ruang Lingkup' },
  deliverables: { en: 'Deliverables', id: 'Deliverable' },
  budget: { en: 'Budget', id: 'Anggaran' },
  kpi: { en: 'KPI', id: 'KPI' },
  timeline: { en: 'Timeline', id: 'Jadwal' },
  pic: { en: 'PIC & Activities', id: 'PIC & Aktivitas' },
  resources: { en: 'Resources', id: 'Sumber Daya' },
  storyboard: { en: 'Storyboard', id: 'Storyboard' },
  approval: { en: 'Approval', id: 'Persetujuan' },
  monitoring: { en: 'Monitoring', id: 'Monitoring' },
  reporting: { en: 'Reporting', id: 'Pelaporan' },
  documentation: { en: 'Documentation', id: 'Dokumentasi' },
  evaluation: { en: 'Evaluation', id: 'Evaluasi' },
  closure: { en: 'Closure', id: 'Penutupan' },
};
const getCompLabel = (c: WorkflowComponentKey, lang: 'en' | 'id') => COMP_LABELS[c]?.[lang] || c;
import {
  applyAgentProposalToProject,
  CANONICAL_AGENT_PROPOSED_LABEL,
  canProposeForComponent,
  discardAgentProposalInList,
  regenerateAgentProposal,
  stageAgentProposal,
} from '../ai/agent/agentProposalEngine';
import {
  generateAgentProposalWithGeminiOrFallback,
  PROPOSABLE_COMPONENTS,
} from '../ai/agent/agentProposalGenerator';

interface AgentProposalPanelProps {
  project: Project;
  /** Restricts which components are offered/shown in this view. Defaults to all proposable components. */
  components?: WorkflowComponentKey[];
  /** Read-only mode (locks mutations when proposal is submitted/decided). */
  ro?: boolean;
  /** Optional custom heading. */
  title?: string;
}

export function formatProposalProvenanceLabel(
  provenance?: AgentProposalRecord['modelProvenance'],
): string {
  if (!provenance?.provider) return 'Unknown Source';
  if (provenance.provider === 'gemini') {
    const m = provenance.model?.trim();
    if (!m || /gemini-2\.5-flash/i.test(m)) return 'Gemini 2.5 Flash';
    return m;
  }
  if (provenance.provider === 'deterministic_fallback') return 'Offline Fallback';
  if (provenance.provider === 'ollama') return provenance.model?.trim() || 'Ollama';
  return 'Unknown Source';
}

function lifecycleBadge(
  lifecycle: AgentProposalRecord['lifecycle'],
  tr: (en: string, id: string) => string,
): { label: string; tone: 'teal' | 'sage' | 'mustard' | 'grey' } {
  switch (lifecycle) {
    case 'draft':
      return { label: tr('Draft', 'Draf'), tone: 'mustard' };
    case 'accepted':
      return { label: tr('Accepted', 'Diterima'), tone: 'sage' };
    case 'edited_and_applied':
      return { label: tr('Edited & Applied', 'Diedit & Diterapkan'), tone: 'teal' };
    case 'discarded':
      return { label: tr('Discarded', 'Dihapus'), tone: 'grey' };
  }
}

function formatProposedValuePreview(
  proposal: AgentProposalRecord,
  tr: (en: string, id: string) => string,
): string {
  const val = proposal.proposedValue;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    if (proposal.targetKey === 'proposal.budget') {
      return (val as BudgetItem[])
        .map((b) => `• ${b.category}: ${b.description} — ${money(b.amount)} (${b.costType || 'estimated'})`)
        .join('\n');
    }
    if (proposal.targetKey === 'assessment.kpis') {
      return (val as Kpi[])
        .map((k) => `• ${k.name}${k.target != null ? `: ${k.target} ${k.unit || ''}` : ` (${tr('target pending', 'target menunggu')})`}`)
        .join('\n');
    }
    if (proposal.targetKey === 'proposal.deliverables') {
      return (val as StructuredDeliverable[])
        .map((d) => `• ${d.name}${d.quantity != null ? ` × ${d.quantity}` : ''}${d.format ? ` (${d.format})` : ''}`)
        .join('\n');
    }
    if (proposal.targetKey === 'proposal.activities') {
      return (val as PlanActivity[])
        .map((a) => `• ${a.name} — PIC: ${a.pic || tr('TBD', 'Belum ditentukan')}${a.deliverable ? ` · ${a.deliverable}` : ''}`)
        .join('\n');
    }
    return JSON.stringify(val, null, 2);
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (proposal.targetKey === 'proposal.timeline') {
      const start = String(obj.startDate || '—');
      const end = String(obj.endDate || '—');
      return `${tr('Start', 'Mulai')}: ${start}  →  ${tr('End', 'Selesai')}: ${end}`;
    }
    return JSON.stringify(val, null, 2);
  }
  return String(val ?? '—');
}

export function AgentProposalPanel({
  project,
  components,
  ro = false,
  title,
}: AgentProposalPanelProps) {
  const { tr, lang } = useT();
  const { state } = useStore();
  const patch = usePatch(project.id);
  const toast = useToast();

  const [busyComponent, setBusyComponent] = useState<WorkflowComponentKey | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBuffer, setEditBuffer] = useState<string>('');
  const [editError, setEditError] = useState<string>('');
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const scopedComponents = useMemo(() => {
    const allowedSet = components ? new Set(components) : null;
    return PROPOSABLE_COMPONENTS.map((s) => s.component).filter((c) => !allowedSet || allowedSet.has(c));
  }, [components]);

  const applicableComponents = useMemo(
    () => scopedComponents.filter((c) => isComponentApplicable(project, c) && canProposeForComponent(project, c).allowed),
    [project, scopedComponents],
  );

  const allScopedProposals = useMemo(() => {
    const set = new Set(scopedComponents);
    return (project.agentProposals || []).filter((p) => set.has(p.targetComponent));
  }, [project.agentProposals, scopedComponents]);

  const draftProposals = useMemo(
    () => allScopedProposals.filter((p) => p.lifecycle === 'draft'),
    [allScopedProposals],
  );

  const historyProposals = useMemo(
    () => allScopedProposals.filter((p) => p.lifecycle !== 'draft'),
    [allScopedProposals],
  );

  if (applicableComponents.length === 0 && allScopedProposals.length === 0) {
    return null;
  }

  const handleGenerate = async (component: WorkflowComponentKey) => {
    if (ro || busyComponent) return;
    setBusyComponent(component);
    try {
      const gen = await generateAgentProposalWithGeminiOrFallback({
        project,
        component,
        aiSettings: state.settings.ai,
        lang,
        useGemini: Boolean(state.settings.ai?.geminiApiKey?.trim()),
      });
      if (!gen.ok) {
        toast(gen.error, 'err');
        return;
      }
      const staged = stageAgentProposal(project, gen.input);
      if (!staged.ok) {
        toast(staged.errors.join(' '), 'err');
        return;
      }
      patch((d) => {
        d.agentProposals = staged.nextProposals;
      });
      toast(
        tr(
          `${CANONICAL_AGENT_PROPOSED_LABEL} draft created for ${getCompLabel(component, 'en')}`,
          `Draf ${CANONICAL_AGENT_PROPOSED_LABEL} dibuat untuk ${getCompLabel(component, 'id')}`,
        ),
      );
    } finally {
      setBusyComponent(null);
    }
  };

  const handleUse = (proposal: AgentProposalRecord) => {
    if (ro) return;
    const res = applyAgentProposalToProject(project, proposal.id, {
      actor: project.owner || 'User',
    });
    if (!res.ok) {
      toast(res.errors.join(' '), 'err');
      return;
    }
    patch((d) => {
      Object.assign(d, res.project);
    });
    if (editingId === proposal.id) {
      setEditingId(null);
      setEditBuffer('');
      setEditError('');
    }
    toast(
      tr(
        `${CANONICAL_AGENT_PROPOSED_LABEL} applied to ${getCompLabel(proposal.targetComponent, 'en')}`,
        `${CANONICAL_AGENT_PROPOSED_LABEL} diterapkan ke ${getCompLabel(proposal.targetComponent, 'id')}`,
      ),
    );
  };

  const startEdit = (proposal: AgentProposalRecord) => {
    setEditingId(proposal.id);
    setEditError('');
    setEditBuffer(
      typeof proposal.proposedValue === 'string'
        ? proposal.proposedValue
        : JSON.stringify(proposal.proposedValue, null, 2),
    );
  };

  const handleEditAndApply = (proposal: AgentProposalRecord) => {
    if (ro) return;
    let parsedValue: unknown = editBuffer;
    if (typeof proposal.proposedValue !== 'string') {
      try {
        parsedValue = JSON.parse(editBuffer);
      } catch {
        setEditError(
          tr(
            'Invalid JSON format. Please check syntax before applying.',
            'Format JSON tidak valid. Periksa sintaks sebelum menerapkan.',
          ),
        );
        return;
      }
    }
    const res = applyAgentProposalToProject(project, proposal.id, {
      actor: project.owner || 'User',
      editedValue: parsedValue,
    });
    if (!res.ok) {
      setEditError(res.errors.join(' '));
      return;
    }
    patch((d) => {
      Object.assign(d, res.project);
    });
    setEditingId(null);
    setEditBuffer('');
    setEditError('');
    toast(
      tr(
        `Edited ${CANONICAL_AGENT_PROPOSED_LABEL} applied`,
        `${CANONICAL_AGENT_PROPOSED_LABEL} yang diedit telah diterapkan`,
      ),
    );
  };

  const handleKeepAsDraft = (proposalId: string) => {
    if (editingId === proposalId) {
      setEditingId(null);
      setEditBuffer('');
      setEditError('');
    }
    toast(
      tr(
        'Kept as draft — authoritative project data was not modified.',
        'Disimpan sebagai draf — data proyek resmi tidak diubah.',
      ),
    );
  };

  const handleDelete = (proposal: AgentProposalRecord) => {
    if (ro) return;
    const res = discardAgentProposalInList(project.agentProposals || [], proposal.id);
    if (!res.ok) {
      toast(res.error, 'err');
      return;
    }
    patch((d) => {
      d.agentProposals = res.nextProposals;
    });
    if (editingId === proposal.id) {
      setEditingId(null);
      setEditBuffer('');
      setEditError('');
    }
  };

  const handleRegenerate = async (proposal: AgentProposalRecord) => {
    if (ro || regeneratingId) return;
    setRegeneratingId(proposal.id);
    try {
      const gen = await generateAgentProposalWithGeminiOrFallback({
        project,
        component: proposal.targetComponent,
        aiSettings: state.settings.ai,
        lang,
        useGemini: Boolean(state.settings.ai?.geminiApiKey?.trim()),
      });
      if (!gen.ok) {
        toast(gen.error, 'err');
        return;
      }
      const res = regenerateAgentProposal(project, proposal.id, gen.input);
      if (!res.ok) {
        toast(res.errors.join(' '), 'err');
        return;
      }
      patch((d) => {
        d.agentProposals = res.nextProposals;
      });
      toast(
        tr(
          `${CANONICAL_AGENT_PROPOSED_LABEL} regenerated`,
          `${CANONICAL_AGENT_PROPOSED_LABEL} dibuat ulang`,
        ),
      );
    } finally {
      setRegeneratingId(null);
    }
  };

  return (
    <Card
      title={title || tr('Agent Proposed Drafts', 'Draf Agent Proposed')}
      desc={tr(
        'Non-authoritative drafts proposed by Workflow Agent. Nothing is saved to project records until you choose Use or Edit & Apply.',
        'Draf non-otoritatif yang diusulkan Workflow Agent. Tidak ada yang masuk ke data resmi proyek sebelum Anda memilih Gunakan atau Edit & Terapkan.',
      )}
      actions={
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#1e3a5f',
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.02em',
          }}
        >
          {CANONICAL_AGENT_PROPOSED_LABEL}
        </span>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {/* Generate buttons for applicable components */}
        {!ro && applicableComponents.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--ink-2)', fontWeight: 500 }}>
              {tr('Generate draft for:', 'Buat draf untuk:')}
            </span>
            {applicableComponents.map((comp) => {
              const infoStatus = getComponentInfoStatus(project, comp);
              const isBusy = busyComponent === comp;
              return (
                <button
                  key={comp}
                  type="button"
                  className="btn ghost sm"
                  disabled={busyComponent !== null}
                  onClick={() => void handleGenerate(comp)}
                >
                  {isBusy
                    ? tr('Generating…', 'Menyusun…')
                    : `+ ${getCompLabel(comp, lang)}${infoStatus === 'pending' ? ' (Pending)' : ''}`}
                </button>
              );
            })}
          </div>
        )}

        {/* Active Draft Proposals */}
        {draftProposals.length === 0 ? (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px dashed var(--line-2, #d4d4d0)',
              background: 'var(--surface-2, #f7f6f3)',
              fontSize: 12.5,
              color: 'var(--ink-2)',
            }}
          >
            {tr(
              'No active Agent Proposed drafts in this section. Select an applicable component above to generate a reviewable draft.',
              'Belum ada draf Agent Proposed aktif di bagian ini. Pilih komponen yang relevan di atas untuk membuat draf yang dapat ditinjau.',
            )}
          </div>
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {draftProposals.map((prop) => {
              const badge = lifecycleBadge(prop.lifecycle, tr);
              const isEditing = editingId === prop.id;
              const isRegen = regeneratingId === prop.id;
              return (
                <div
                  key={prop.id}
                  className="subcard"
                  style={{
                    padding: '14px 16px',
                    border: '1px solid var(--line, #e2e0da)',
                    borderLeft: '3px solid #1e3a5f',
                    background: '#faf9f6',
                  }}
                >
                  {/* Header row */}
                  <div className="row between wrap" style={{ gap: 8, marginBottom: 8 }}>
                    <div className="row gap wrap" style={{ alignItems: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: '#1e3a5f',
                          color: '#ffffff',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {prop.label}
                      </span>
                      <b style={{ fontSize: 13.5, color: 'var(--ink, #1f1f1d)' }}>
                        {getCompLabel(prop.targetComponent, lang)}
                      </b>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span
                        data-testid="agent-proposal-provenance"
                        style={{
                          display: 'inline-block',
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: prop.modelProvenance?.provider === 'gemini' ? '#eef2ff' : '#f1f5f9',
                          color: prop.modelProvenance?.provider === 'gemini' ? '#1e3a5f' : '#475569',
                          border: '1px solid rgba(15, 23, 42, 0.10)',
                          fontSize: 10.5,
                          fontWeight: 500,
                        }}
                      >
                        {formatProposalProvenanceLabel(prop.modelProvenance)}
                      </span>
                    </div>
                    <span style={{ fontSize: 11.5, color: 'var(--ink-3, #6e6c66)' }}>
                      {fmtDate(prop.createdAt, lang)} · {prop.targetKey}
                    </span>
                  </div>

                  {/* Proposed value preview or inline editor (H-04: form inputs for Budget/KPI/Timeline, JSON fallback otherwise) */}
                  {isEditing ? (
                    <div className="stack" style={{ gap: 8, marginBottom: 10 }}>
                      <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)' }}>
                        {tr('Edit Proposed Value Before Applying', 'Edit Nilai Usulan Sebelum Diterapkan')}
                      </label>
                      {(() => {
                        if (prop.targetKey === 'proposal.budget') {
                          try {
                            const rows = JSON.parse(editBuffer) as BudgetItem[];
                            if (Array.isArray(rows)) {
                              const updateRow = (idx: number, patchRow: Partial<BudgetItem>) => {
                                const next = rows.map((r, i) => (i === idx ? { ...r, ...patchRow } : r));
                                setEditBuffer(JSON.stringify(next, null, 2));
                                setEditError('');
                              };
                              return (
                                <div className="stack" style={{ gap: 6 }}>
                                  {rows.map((r, idx) => (
                                    <div key={r.id || idx} className="grid g3" style={{ gap: 6 }}>
                                      <input
                                        className="input"
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('Category', 'Kategori')}
                                        value={r.category || ''}
                                        onChange={(e) => updateRow(idx, { category: e.target.value })}
                                      />
                                      <input
                                        className="input"
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('Description', 'Deskripsi')}
                                        value={r.description || ''}
                                        onChange={(e) => updateRow(idx, { description: e.target.value })}
                                      />
                                      <input
                                        className="input"
                                        type="number"
                                        min={0}
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('Amount (Rp)', 'Nominal (Rp)')}
                                        value={r.amount ?? 0}
                                        onChange={(e) => updateRow(idx, { amount: Number(e.target.value) })}
                                      />
                                    </div>
                                  ))}
                                </div>
                              );
                            }
                          } catch { /* fallback to textarea */ }
                        }
                        if (prop.targetKey === 'assessment.kpis') {
                          try {
                            const rows = JSON.parse(editBuffer) as Kpi[];
                            if (Array.isArray(rows)) {
                              const updateRow = (idx: number, patchRow: Partial<Kpi>) => {
                                const next = rows.map((r, i) => (i === idx ? { ...r, ...patchRow } : r));
                                setEditBuffer(JSON.stringify(next, null, 2));
                                setEditError('');
                              };
                              return (
                                <div className="stack" style={{ gap: 6 }}>
                                  {rows.map((r, idx) => (
                                    <div key={r.id || idx} className="grid g3" style={{ gap: 6 }}>
                                      <input
                                        className="input"
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('KPI Name', 'Nama KPI')}
                                        value={r.name || ''}
                                        onChange={(e) => updateRow(idx, { name: e.target.value })}
                                      />
                                      <input
                                        className="input"
                                        type="number"
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('Target (optional)', 'Target (opsional)')}
                                        value={r.target ?? ''}
                                        onChange={(e) =>
                                          updateRow(idx, { target: e.target.value === '' ? undefined : Number(e.target.value) })
                                        }
                                      />
                                      <input
                                        className="input"
                                        style={{ fontSize: 12 }}
                                        placeholder={tr('Unit (e.g. %)', 'Satuan (mis. %)')}
                                        value={r.unit || ''}
                                        onChange={(e) => updateRow(idx, { unit: e.target.value })}
                                      />
                                    </div>
                                  ))}
                                </div>
                              );
                            }
                          } catch { /* fallback to textarea */ }
                        }
                        if (prop.targetKey === 'proposal.timeline') {
                          try {
                            const tl = JSON.parse(editBuffer) as { startDate?: string; endDate?: string };
                            if (tl && typeof tl === 'object') {
                              const updateTl = (patchTl: { startDate?: string; endDate?: string }) => {
                                setEditBuffer(JSON.stringify({ ...tl, ...patchTl }, null, 2));
                                setEditError('');
                              };
                              return (
                                <div className="grid g2" style={{ gap: 8 }}>
                                  <input
                                    className="input"
                                    type="date"
                                    style={{ fontSize: 12 }}
                                    value={tl.startDate || ''}
                                    onChange={(e) => updateTl({ startDate: e.target.value })}
                                  />
                                  <input
                                    className="input"
                                    type="date"
                                    style={{ fontSize: 12 }}
                                    value={tl.endDate || ''}
                                    onChange={(e) => updateTl({ endDate: e.target.value })}
                                  />
                                </div>
                              );
                            }
                          } catch { /* fallback to textarea */ }
                        }
                        return (
                          <textarea
                            rows={typeof prop.proposedValue === 'string' ? 4 : 8}
                            value={editBuffer}
                            onChange={(e) => {
                              setEditBuffer(e.target.value);
                              setEditError('');
                            }}
                            style={{
                              width: '100%',
                              fontFamily: typeof prop.proposedValue === 'string' ? 'inherit' : 'monospace',
                              fontSize: 12.5,
                              padding: 10,
                              borderRadius: 8,
                              border: '1px solid var(--line-2, #c8c5bc)',
                              background: '#ffffff',
                              color: '#1f1f1d',
                            }}
                          />
                        );
                      })()}
                      {editError && (
                        <div style={{ fontSize: 12, color: '#b42318', fontWeight: 500 }}>{editError}</div>
                      )}
                      <div className="row gap wrap">
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => handleEditAndApply(prop)}
                        >
                          {tr('Apply Edited Value', 'Terapkan Nilai yang Diedit')}
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() => handleKeepAsDraft(prop.id)}
                        >
                          {tr('Keep as Draft', 'Simpan sebagai Draf')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <pre
                      style={{
                        margin: '0 0 10px 0',
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: '#ffffff',
                        border: '1px solid var(--line, #e6e4de)',
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontFamily: 'inherit',
                        color: '#1f1f1d',
                      }}
                    >
                      {formatProposedValuePreview(prop, tr)}
                    </pre>
                  )}

                  {/* Rationale */}
                  <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginBottom: 8 }}>
                    <b>{tr('Rationale', 'Alasan')}:</b> {prop.rationale}
                  </div>

                  {/* Assumptions & Missing Info */}
                  {(prop.assumptions.length > 0 || prop.missingInfo.length > 0) && (
                    <div className="grid g2" style={{ gap: 10, marginBottom: 10 }}>
                      {prop.assumptions.length > 0 && (
                        <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                          <b>{tr('Assumptions', 'Asumsi')}:</b>
                          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                            {prop.assumptions.map((a, idx) => (
                              <li key={idx} style={{ marginBottom: 2 }}>{a}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {prop.missingInfo.length > 0 && (
                        <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>
                          <b>{tr('Missing Information', 'Informasi Belum Tersedia')}:</b>
                          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                            {prop.missingInfo.map((m, idx) => (
                              <li key={idx} style={{ marginBottom: 2 }}>{m}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {prop.uncertaintyNote && (
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginBottom: 10, fontStyle: 'italic' }}>
                      {prop.uncertaintyNote}
                    </div>
                  )}

                  {/* Action Bar (5 required actions, no intrusive confirmation dialogs) */}
                  {!ro && !isEditing && (
                    <div className="row gap wrap" style={{ paddingTop: 6, borderTop: '1px solid var(--line, #e6e4de)' }}>
                      <button type="button" className="btn sm" onClick={() => handleUse(prop)}>
                        {tr('Use', 'Gunakan')}
                      </button>
                      <button type="button" className="btn ghost sm" onClick={() => startEdit(prop)}>
                        {tr('Edit & Apply', 'Edit & Terapkan')}
                      </button>
                      <button type="button" className="btn ghost sm" onClick={() => handleKeepAsDraft(prop.id)}>
                        {tr('Keep as Draft', 'Simpan sebagai Draf')}
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm"
                        disabled={isRegen}
                        onClick={() => void handleRegenerate(prop)}
                      >
                        {isRegen ? tr('Regenerating…', 'Membuat ulang…') : tr('Regenerate', 'Buat Ulang')}
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm danger-text"
                        onClick={() => handleDelete(prop)}
                      >
                        {tr('Delete', 'Hapus')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Proposal Audit History Toggle */}
        {historyProposals.length > 0 && (
          <div>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory
                ? tr(`Hide Proposal History (${historyProposals.length})`, `Sembunyikan Riwayat Usulan (${historyProposals.length})`)
                : tr(`Show Proposal History (${historyProposals.length})`, `Lihat Riwayat Usulan (${historyProposals.length})`)}
            </button>
            {showHistory && (
              <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                {historyProposals.map((hp) => {
                  const badge = lifecycleBadge(hp.lifecycle, tr);
                  return (
                    <div
                      key={hp.id}
                      style={{
                        padding: '8px 12px',
                        borderRadius: 8,
                        background: '#f7f6f3',
                        border: '1px solid var(--line, #e6e4de)',
                        fontSize: 12,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                      }}
                    >
                      <span>
                        <b>{hp.label}</b> · {getCompLabel(hp.targetComponent, lang)} ({hp.targetKey})
                      </span>
                      <span className="row gap" style={{ alignItems: 'center' }}>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                        <span style={{ color: 'var(--ink-3)', fontSize: 11.5 }}>
                          {fmtDate(hp.appliedAt || hp.updatedAt || hp.createdAt, lang)}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
