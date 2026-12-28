/**
 * Phase 3 — Staged Change Proposal Card & Safe Undo / Rollback Control
 * Integrated directly into Workflow Agent Assistant messages.
 */
import { useState } from 'react';
import type { AppliedChangeRecord, Lang, ProposedChangeSet } from '../../types';
import { Badge } from '../../ui';

interface ChangeProposalCardProps {
  proposal: ProposedChangeSet;
  lang: Lang;
  onApply: (opts: {
    authorizeArahkanOverride: boolean;
    authorizeFinalizedEdit: boolean;
    authorizeBudgetOverCeiling: boolean;
    selectedItemIds: string[];
  }) => void;
  onReject: () => void;
  onRevise: (promptPrefix: string) => void;
}

export function ChangeProposalCard({
  proposal,
  lang,
  onApply,
  onReject,
  onRevise,
}: ChangeProposalCardProps) {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const [arahkanAck, setArahkanAck] = useState(false);
  const [finalAck, setFinalAck] = useState(false);
  const [budgetAck, setBudgetAck] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const it of proposal.items) init[it.id] = it.selected !== false;
    return init;
  });

  const activeSelectedIds = proposal.items.filter((it) => selectedIds[it.id] !== false).map((it) => it.id);
  const selectedTouchesArahkan = proposal.items.some(
    (it) => selectedIds[it.id] !== false && Boolean(it.touchesArahkanAnchor),
  );
  const hasBudgetWarn = proposal.validationPreview.notes.some((n) => /budget|anggaran/i.test(n));
  const isPending = proposal.status === 'pending';

  const canApply =
    isPending &&
    activeSelectedIds.length > 0 &&
    (!selectedTouchesArahkan || arahkanAck) &&
    (!proposal.touchesFinalizedDoc || finalAck) &&
    (!hasBudgetWarn || budgetAck);

  const kindLabel =
    proposal.kind === 'optimization'
      ? tr('Optimization Proposal', 'Proposal Optimasi')
      : proposal.kind === 'recommendation'
        ? tr('AI Recommendation', 'Rekomendasi AI')
        : tr('Protected Direct Edit', 'Perubahan Terproteksi');

  const statusTone =
    proposal.status === 'applied'
      ? 'green'
      : proposal.status === 'rejected'
        ? 'grey'
        : proposal.status === 'rolled_back'
          ? 'amber'
          : 'blue';

  return (
    <div
      className="agent-report-box"
      style={{
        marginTop: 10,
        border: '1px solid var(--line)',
        borderRadius: 12,
        padding: '12px 14px',
        background: 'var(--surface, #fff)',
      }}
      data-testid="phase3-change-proposal-card"
    >
      <div className="row between wrap gap" style={{ marginBottom: 8 }}>
        <div className="row gap wrap" style={{ alignItems: 'center', gap: 6 }}>
          <b style={{ fontSize: 13 }}>{proposal.title}</b>
          <Badge tone="grey">{kindLabel}</Badge>
          <Badge tone={statusTone}>{proposal.status.toUpperCase()}</Badge>
          {proposal.requiresArahkanOverride && (
            <Badge tone="amber">{tr('ARAHKAN Anchor', 'Jangkar ARAHKAN')}</Badge>
          )}
          {proposal.touchesFinalizedDoc && (
            <Badge tone="amber">{tr('Approved/Finalized', 'Disetujui/Final')}</Badge>
          )}
        </div>
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => setExpanded((v) => !v)}
          style={{ fontSize: 11.5 }}
        >
          {expanded ? tr('Hide Details', 'Sembunyikan') : tr('Preview Changes', 'Pratinjau')} ({proposal.items.length})
        </button>
      </div>

      <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
        {tr('Clone Validation (Workflow Core):', 'Validasi Clone (Workflow Core):')}{' '}
        <b>{proposal.validationPreview.preflightReady ? 'READY' : 'NEEDS REVIEW'}</b> · PASS{' '}
        {proposal.validationPreview.passCount} · WARN {proposal.validationPreview.warnCount} · FAIL{' '}
        {proposal.validationPreview.failCount}
      </div>

      {proposal.validationPreview.notes.length > 0 && (
        <div
          style={{
            fontSize: 11.5,
            padding: '7px 10px',
            borderRadius: 8,
            background: 'rgba(180, 120, 20, 0.08)',
            border: '1px solid rgba(180, 120, 20, 0.25)',
            marginBottom: 8,
          }}
        >
          {proposal.validationPreview.notes.map((n, idx) => (
            <div key={idx}>• {n}</div>
          ))}
        </div>
      )}

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          {proposal.items.map((it) => {
            const op = it.op || 'update';
            const opTone = op === 'add' ? 'green' : op === 'remove' ? 'amber' : 'blue';
            const isChecked = selectedIds[it.id] !== false;
            return (
              <div
                key={it.id}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  fontSize: 12,
                  opacity: isPending && !isChecked ? 0.55 : 1,
                  background: 'var(--bg-soft, #fafafa)',
                }}
              >
                <div className="row between wrap gap" style={{ marginBottom: 4 }}>
                  <label className="row gap" style={{ alignItems: 'center', gap: 6, cursor: isPending ? 'pointer' : 'default' }}>
                    {isPending && (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => setSelectedIds((prev) => ({ ...prev, [it.id]: e.target.checked }))}
                      />
                    )}
                    <Badge tone={opTone}>{op.toUpperCase()}</Badge>
                    <b>
                      [{it.section.toUpperCase()}] {it.label}
                    </b>
                  </label>
                  {it.touchesArahkanAnchor && (
                    <span style={{ fontSize: 11, color: '#9a5b13', fontWeight: 600 }}>
                      ⚠ {tr('Protected ARAHKAN Anchor', 'Jangkar ARAHKAN Dilindungi')}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 8,
                    marginBottom: 6,
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ padding: '5px 8px', borderRadius: 6, background: 'rgba(200,50,50,0.06)' }}>
                    <div className="muted" style={{ fontSize: 10.5 }}>{tr('Before', 'Sebelum')}</div>
                    <div style={{ wordBreak: 'break-word' }}>{it.beforeDisplay}</div>
                  </div>
                  <div style={{ padding: '5px 8px', borderRadius: 6, background: 'rgba(22,130,80,0.08)' }}>
                    <div className="muted" style={{ fontSize: 10.5 }}>{tr('Proposed After', 'Usulan Sesudah')}</div>
                    <div style={{ wordBreak: 'break-word', fontWeight: 600 }}>{it.afterDisplay}</div>
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  <div><b>{tr('Reason', 'Alasan')}:</b> {it.reason}</div>
                  <div><b>{tr('Evidence', 'Bukti')}:</b> {it.evidence}</div>
                  <div><b>{tr('Expected Impact', 'Dampak')}:</b> {it.expectedImpact}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isPending && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {selectedTouchesArahkan && (
            <label className="row gap" style={{ fontSize: 12, cursor: 'pointer', alignItems: 'center' }} data-testid="arahkan-override-checkbox">
              <input
                type="checkbox"
                checked={arahkanAck}
                onChange={(e) => setArahkanAck(e.target.checked)}
              />
              <span>
                {tr(
                  'I explicitly authorize modifying protected ARAHKAN strategic anchors (original ARAHKAN provenance remains preserved).',
                  'Saya secara eksplisit mengotorisasi perubahan pada jangkar strategis ARAHKAN yang dilindungi (riwayat asli ARAHKAN tetap dipertahankan).',
                )}
              </span>
            </label>
          )}
          {proposal.touchesFinalizedDoc && (
            <label className="row gap" style={{ fontSize: 12, cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={finalAck}
                onChange={(e) => setFinalAck(e.target.checked)}
              />
              <span>
                {tr(
                  'I understand this project is Approved/Finalized and affected sections will require re-approval.',
                  'Saya memahami proyek ini sudah Disetujui/Final dan bagian terdampak akan memerlukan persetujuan ulang.',
                )}
              </span>
            </label>
          )}
          {hasBudgetWarn && (
            <label className="row gap" style={{ fontSize: 12, cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={budgetAck}
                onChange={(e) => setBudgetAck(e.target.checked)}
              />
              <span>
                {tr(
                  'I explicitly approve exceeding the current budget ceiling/approved limit.',
                  'Saya secara eksplisit menyetujui anggaran melebihi plafon/batas disetujui saat ini.',
                )}
              </span>
            </label>
          )}
          <div className="row gap wrap" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="btn accent sm"
              disabled={!canApply}
              onClick={() =>
                onApply({
                  authorizeArahkanOverride: arahkanAck,
                  authorizeFinalizedEdit: finalAck,
                  authorizeBudgetOverCeiling: budgetAck,
                  selectedItemIds: activeSelectedIds,
                })
              }
            >
              {tr(
                `Apply Selected (${activeSelectedIds.length}/${proposal.items.length})`,
                `Terapkan Terpilih (${activeSelectedIds.length}/${proposal.items.length})`,
              )}
            </button>
            <button type="button" className="btn ghost sm" onClick={onReject}>
              {tr('Reject', 'Tolak')}
            </button>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() =>
                onRevise(
                  tr(
                    `Revise change proposal "${proposal.title}": `,
                    `Revisi proposal perubahan "${proposal.title}": `,
                  ),
                )
              }
            >
              {tr('Revise Proposal', 'Revisi Proposal')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface AppliedChangeBarProps {
  record: AppliedChangeRecord;
  lang: Lang;
  conflictError?: string;
  onUndo: () => void;
}

export function AppliedChangeBar({ record, lang, conflictError, onUndo }: AppliedChangeBarProps) {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  return (
    <div
      style={{
        marginTop: 8,
        padding: '8px 10px',
        borderRadius: 10,
        border: '1px solid var(--line)',
        background: record.status === 'rolled_back' ? 'rgba(180,120,20,0.06)' : 'rgba(22,130,80,0.06)',
        fontSize: 12,
      }}
      data-testid="phase3-applied-change-bar"
    >
      <div className="row between wrap gap" style={{ alignItems: 'center' }}>
        <div>
          <b>
            {record.status === 'rolled_back'
              ? tr('Rolled Back', 'Telah Di-Rollback')
              : tr('Change Applied & Recorded', 'Perubahan Diterapkan & Tercatat')}
          </b>{' '}
          <span className="muted">
            ({record.fieldSnapshots.length} {tr('change(s)', 'perubahan')}
            {record.source ? ` · ${record.source}` : ''})
          </span>
          {record.postFinalReapprovalTriggered && (
            <span style={{ marginLeft: 8, color: '#9a5b13', fontWeight: 600 }}>
              · {tr('Re-approval required', 'Perlu persetujuan ulang')}
            </span>
          )}
        </div>
        {record.status === 'applied' && (
          <button type="button" className="btn ghost sm" onClick={onUndo}>
            {tr('Undo Changes', 'Undo Perubahan')}
          </button>
        )}
      </div>
      {conflictError && (
        <div style={{ marginTop: 6, color: 'var(--terra, #b42318)', fontSize: 11.5 }}>
          ⚠ {conflictError}
        </div>
      )}
    </div>
  );
}
