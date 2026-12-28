/**
 * Final Project Approval — Centralized Pre-Finalization Review Modal
 *
 * Groups all pending AI Proposed, Needs Confirmation, Missing Information,
 * Unverified, and Post-Final-Edited items by section with tailored actions
 * (Approve, Manual Input Save & Confirm, Review & Edit, Verify & Approve).
 */
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { usePatch, useT } from '../../store';
import type { FinalApprovalActionType, Project } from '../../types';
import { Badge, ProgressBar, useToast } from '../../ui';
import {
  applyFinalApprovalActionInPlace,
  approveAllSafeItemsInPlace,
  finalizeProjectDocumentInPlace,
  getFinalApprovalSummary,
  type FinalApprovalItem,
} from './finalApprovalEngine';

const ACTION_BADGE: Record<FinalApprovalActionType, { en: string; id: string; tone: 'teal' | 'mustard' | 'terra' | 'grey' }> = {
  approval_required: { en: 'Approval Required', id: 'Perlu Persetujuan', tone: 'teal' },
  manual_input_required: { en: 'Manual Input', id: 'Input Manual', tone: 'terra' },
  review_edit_required: { en: 'Review & Edit', id: 'Tinjau & Edit', tone: 'mustard' },
  verification_required: { en: 'Verification Required', id: 'Perlu Verifikasi', tone: 'mustard' },
};

export function FinalApprovalModal({
  project,
  onClose,
  onFinalized,
  onExportAfterFinalize,
}: {
  project: Project;
  onClose: () => void;
  onFinalized?: () => void;
  onExportAfterFinalize?: () => void;
}) {
  const { tr, lang } = useT();
  const patch = usePatch(project.id);
  const toast = useToast();
  const nav = useNavigate();

  const summary = useMemo(() => getFinalApprovalSummary(project), [project]);
  const [approver, setApprover] = useState<string>(project.proposal.finalApproval?.finalizedBy || project.owner || 'User');
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const [verifiedIds, setVerifiedIds] = useState<Record<string, boolean>>({});
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [showCompleted, setShowCompleted] = useState(false);

  // Group pending items by section
  const grouped = useMemo(() => {
    const map = new Map<string, { label: string; step: string; items: FinalApprovalItem[] }>();
    for (const item of summary.items) {
      const existing = map.get(item.section);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.section, {
          label: item.sectionLabel[lang],
          step: item.planningStep,
          items: [item],
        });
      }
    }
    return Array.from(map.entries());
  }, [summary.items, lang]);

  const handleResolveItem = (item: FinalApprovalItem) => {
    const val = draftValues[item.id] !== undefined ? draftValues[item.id] : item.currentValue || '';
    const verified = Boolean(verifiedIds[item.id]);
    let res: { ok: boolean; error?: string } = { ok: true };

    patch(
      (d) => {
        res = applyFinalApprovalActionInPlace(d, item, {
          approvedBy: approver,
          value: val,
          verified,
        });
      },
      {
        en: `Final approval action: ${item.title}`,
        id: `Persetujuan final: ${item.title}`,
      },
    );

    if (!res.ok) {
      setItemErrors((prev) => ({ ...prev, [item.id]: res.error || tr('Action failed', 'Tindakan gagal') }));
      return;
    }
    setItemErrors((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setEditingIds((prev) => ({ ...prev, [item.id]: false }));
    toast(tr(`Approved: ${item.title}`, `Disetujui: ${item.title}`), 'teal');
  };

  const handleRejectItem = (item: FinalApprovalItem) => {
    let res: { ok: boolean; error?: string } = { ok: true };
    patch(
      (d) => {
        res = applyFinalApprovalActionInPlace(d, item, {
          approvedBy: approver,
          reject: true,
        });
      },
      {
        en: `Final approval rejected: ${item.title}`,
        id: `Penolakan persetujuan final: ${item.title}`,
      },
    );
    if (!res.ok) {
      setItemErrors((prev) => ({ ...prev, [item.id]: res.error || tr('Reject failed', 'Penolakan gagal') }));
      return;
    }
    toast(tr(`Rejected: ${item.title}`, `Ditolak: ${item.title}`), 'terra');
  };

  const handleApproveAllSafe = () => {
    if (summary.safeApprovableCount === 0) return;
    let approvedCount = 0;
    patch(
      (d) => {
        const res = approveAllSafeItemsInPlace(d, approver);
        approvedCount = res.approvedCount;
      },
      {
        en: `Approved ${summary.safeApprovableCount} proposed items`,
        id: `Menyetujui ${summary.safeApprovableCount} item usulan`,
      },
    );
    toast(
      tr(
        `${approvedCount} approval item(s) confirmed. Manual input & verification items remain for your review.`,
        `${approvedCount} item usulan disetujui. Item input manual & verifikasi tetap menunggu konfirmasi Anda.`,
      ),
      'teal',
    );
  };

  const handleFinalize = () => {
    let res: { ok: boolean; error?: string; remainingMandatory: number } = { ok: false, remainingMandatory: summary.mandatoryPendingCount };
    patch(
      (d) => {
        res = finalizeProjectDocumentInPlace(d, approver);
      },
      {
        en: `Document finalized by ${approver}`,
        id: `Dokumen difinalisasi oleh ${approver}`,
      },
    );
    if (!res.ok) {
      toast(res.error || tr('Complete all mandatory items first.', 'Selesaikan semua item wajib terlebih dahulu.'), 'terra');
      return;
    }
    toast(tr('Document marked as Final! Internal AI labels are now hidden from exports.', 'Dokumen berstatus Final! Label internal AI dihilangkan dari hasil ekspor.'), 'teal');
    onFinalized?.();
  };

  const completedDecisions = project.proposal.finalApproval?.decisions || [];

  return createPortal(
    <div
      className="modal-backdrop no-print"
      data-testid="final-approval-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(820px, 96vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          background: '#ffffff',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '18px 22px 14px',
            borderBottom: '1px solid #e2e8f0',
            background: '#fafaf8',
          }}
        >
          <div className="row between wrap gap" style={{ alignItems: 'flex-start' }}>
            <div>
              <div className="row gap" style={{ gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', color: '#1e3a5f' }}>
                  FINAL PROJECT APPROVAL
                </span>
                <Badge tone={summary.isFinal ? 'teal' : summary.pendingCount === 0 ? 'sage' : 'mustard'}>
                  {summary.isFinal
                    ? tr('FINAL', 'FINAL')
                    : summary.pendingCount === 0
                      ? tr('READY TO FINALIZE', 'SIAP FINAL')
                      : `${summary.pendingCount} ${tr('pending', 'menunggu')}`}
                </Badge>
              </div>
              <h2 style={{ margin: '4px 0 2px', fontSize: 18 }}>{project.name}</h2>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {summary.isFinal
                  ? tr(
                      'All mandatory approvals are complete. Exported documents will omit internal AI labels.',
                      'Seluruh persetujuan wajib selesai. Dokumen ekspor bebas dari label internal AI.',
                    )
                  : tr(
                      'Review and confirm all AI proposals, missing inputs, and unverified estimates before marking this document Final.',
                      'Tinjau dan konfirmasi seluruh usulan AI, informasi kosong, serta estimasi sebelum menetapkan dokumen sebagai Final.',
                    )}
              </div>
            </div>
            <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>

          {/* Progress & Approver Identity */}
          <div className="row between wrap gap" style={{ marginTop: 12, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="row between" style={{ fontSize: 11.5, marginBottom: 4 }}>
                <span className="muted">{tr('Approval Progress', 'Progres Persetujuan')}</span>
                <b data-testid="final-approval-progress">
                  {summary.completedDecisionsCount}/{summary.totalTrackedCount || summary.completedDecisionsCount} ({summary.progressPercent}%)
                </b>
              </div>
              <ProgressBar value={summary.progressPercent} tone={summary.canFinalize ? 'teal' : 'mustard'} />
            </div>
            <div className="row gap" style={{ gap: 6, alignItems: 'center' }}>
              <label style={{ fontSize: 11.5, color: '#64748b' }}>{tr('Approver:', 'Disetujui oleh:')}</label>
              <input
                type="text"
                value={approver}
                onChange={(e) => setApprover(e.target.value)}
                style={{
                  width: 150,
                  padding: '5px 9px',
                  fontSize: 12.5,
                  borderRadius: 8,
                  border: '1px solid #cbd5e1',
                }}
              />
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {summary.postFinalChangedSections.length > 0 && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: '#fffbeb',
                border: '1px solid #fcd34d',
                fontSize: 12.5,
                color: '#92400e',
              }}
            >
              <b>{tr('Edited after Finalization:', 'Diedit setelah Final:')}</b>{' '}
              {tr(
                'Only modified sections are shown below for re-approval.',
                'Hanya bagian yang berubah sejak status Final yang ditampilkan untuk persetujuan ulang.',
              )}
            </div>
          )}

          {grouped.length === 0 ? (
            <div
              style={{
                padding: '28px 20px',
                textAlign: 'center',
                borderRadius: 12,
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
              }}
            >
              <div style={{ fontSize: 15, fontWeight: 700, color: '#166534', marginBottom: 4 }}>
                {summary.isFinal
                  ? tr('Document is Final & Ready to Export', 'Dokumen Berstatus Final & Siap Diekspor')
                  : tr('All Items Resolved — Ready to Finalize', 'Semua Item Selesai — Siap Difinalisasi')}
              </div>
              <div style={{ fontSize: 13, color: '#15803d' }}>
                {summary.isFinal
                  ? tr(
                      'No pending approvals or internal AI labels remain.',
                      'Tidak ada persetujuan tertunda atau label internal AI yang tersisa.',
                    )
                  : tr(
                      'Click "Finalize Document" below to lock final status and remove internal AI labels from exports.',
                      'Klik "Finalisasi Dokumen" di bawah untuk menetapkan status Final dan membersihkan label internal AI dari ekspor.',
                    )}
              </div>
            </div>
          ) : (
            grouped.map(([secKey, group]) => (
              <div key={secKey} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <b style={{ fontSize: 13, color: '#1e3a5f' }}>
                    {group.label} ({group.items.length})
                  </b>
                  <button
                    type="button"
                    className="btn ghost sm"
                    style={{ fontSize: 11.5, padding: '2px 8px' }}
                    onClick={() => {
                      onClose();
                      nav(`/planning/${project.id}/${group.step}`);
                    }}
                  >
                    {tr('Open section →', 'Buka bagian →')}
                  </button>
                </div>

                {group.items.map((item) => {
                  const meta = ACTION_BADGE[item.actionType];
                  const isManual = item.actionType === 'manual_input_required';
                  const isVerify = item.actionType === 'verification_required';
                  const isEditing = isManual || Boolean(editingIds[item.id]);
                  const curVal = draftValues[item.id] !== undefined ? draftValues[item.id] : item.currentValue || '';
                  const err = itemErrors[item.id];

                  return (
                    <div
                      key={item.id}
                      data-testid={`fa-item-${item.id}`}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 12,
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div className="row between wrap gap" style={{ alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, minWidth: 200 }}>
                          <div className="row gap" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <b style={{ fontSize: 13 }}>{item.title}</b>
                            <Badge tone={meta.tone}>{meta[lang]}</Badge>
                          </div>
                          <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                            {item.reason[lang]}
                          </div>
                          {!isEditing && item.currentValue && (
                            <div
                              style={{
                                marginTop: 6,
                                padding: '6px 10px',
                                borderRadius: 8,
                                background: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                fontSize: 12,
                                color: '#334155',
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {item.currentValue.length > 260 ? `${item.currentValue.slice(0, 260)}…` : item.currentValue}
                            </div>
                          )}
                        </div>

                        {/* Quick Actions */}
                        <div className="row gap" style={{ gap: 6, flexShrink: 0 }}>
                          {!isManual && !isEditing && item.inputKind && (
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={() => {
                                setDraftValues((prev) => ({ ...prev, [item.id]: item.currentValue || '' }));
                                setEditingIds((prev) => ({ ...prev, [item.id]: true }));
                              }}
                            >
                              {tr('Edit', 'Edit')}
                            </button>
                          )}
                          {!isManual && !isVerify && !isEditing && (
                            <>
                              {(item.targetRef.kind === 'creative_strategy_part' ||
                                item.targetRef.kind === 'creative_strategy_pillar') && (
                                <button
                                  type="button"
                                  className="btn ghost sm danger-text"
                                  data-testid={`fa-reject-${item.id}`}
                                  onClick={() => handleRejectItem(item)}
                                >
                                  {tr('Reject', 'Tolak')}
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn sm"
                                data-testid={`fa-approve-${item.id}`}
                                onClick={() => handleResolveItem(item)}
                              >
                                {tr('Approve', 'Setujui')}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Inline editor for Manual Input or Edit mode */}
                      {isEditing && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {item.inputKind === 'textarea' ? (
                            <textarea
                              rows={3}
                              value={curVal}
                              placeholder={item.inputPlaceholder?.[lang] || ''}
                              onChange={(e) => setDraftValues((prev) => ({ ...prev, [item.id]: e.target.value }))}
                              style={{
                                width: '100%',
                                padding: '8px 10px',
                                fontSize: 12.5,
                                borderRadius: 8,
                                border: '1px solid #cbd5e1',
                              }}
                            />
                          ) : (
                            <input
                              type={item.inputKind === 'number' ? 'number' : 'text'}
                              value={curVal}
                              placeholder={item.inputPlaceholder?.[lang] || ''}
                              onChange={(e) => setDraftValues((prev) => ({ ...prev, [item.id]: e.target.value }))}
                              style={{
                                width: '100%',
                                padding: '7px 10px',
                                fontSize: 12.5,
                                borderRadius: 8,
                                border: '1px solid #cbd5e1',
                              }}
                            />
                          )}
                          <div className="row gap" style={{ justifyContent: 'flex-end' }}>
                            {!isManual && (
                              <button
                                type="button"
                                className="btn ghost sm"
                                onClick={() => setEditingIds((prev) => ({ ...prev, [item.id]: false }))}
                              >
                                {tr('Cancel', 'Batal')}
                              </button>
                            )}
                            {!isVerify && (
                              <button
                                type="button"
                                className="btn sm"
                                data-testid={`fa-save-${item.id}`}
                                onClick={() => handleResolveItem(item)}
                              >
                                {isManual ? tr('Save & Confirm', 'Simpan & Konfirmasi') : tr('Save & Approve', 'Simpan & Setujui')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Explicit Verification Checkbox for Verification Required items */}
                      {isVerify && (
                        <div className="row between wrap gap" style={{ alignItems: 'center', paddingTop: 4 }}>
                          <label className="row gap" style={{ gap: 6, fontSize: 12, cursor: 'pointer', color: '#334155' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(verifiedIds[item.id])}
                              onChange={(e) => setVerifiedIds((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                            />
                            {tr('I have verified this figure / information', 'Saya telah memeriksa & memverifikasi informasi ini')}
                          </label>
                          <button
                            type="button"
                            className="btn sm"
                            data-testid={`fa-verify-${item.id}`}
                            disabled={!verifiedIds[item.id]}
                            onClick={() => handleResolveItem(item)}
                          >
                            {tr('Verify & Approve', 'Verifikasi & Setujui')}
                          </button>
                        </div>
                      )}

                      {err && <div style={{ fontSize: 12, color: '#b91c1c' }}>{err}</div>}
                    </div>
                  );
                })}
              </div>
            ))
          )}

          {/* Completed Audit Items (collapsible) */}
          {completedDecisions.length > 0 && (
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setShowCompleted((v) => !v)}
                style={{ fontSize: 12 }}
              >
                {showCompleted ? '▾' : '▸'} {tr('Completed Approvals', 'Item yang Sudah Disetujui')} ({completedDecisions.length})
              </button>
              {showCompleted && (
                <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                  {completedDecisions.map((d) => (
                    <div
                      key={`${d.itemId}-${d.approvedAt}`}
                      className="row between wrap gap"
                      style={{
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: '#f8fafc',
                        fontSize: 12,
                      }}
                    >
                      <span>
                        {d.newValue === 'rejected' ? (
                          <b style={{ color: '#b91c1c' }}>✕</b>
                        ) : (
                          <b style={{ color: '#15803d' }}>✓</b>
                        )}{' '}
                        {d.label}
                        {d.newValue === 'rejected' ? ` (${tr('Rejected', 'Ditolak')})` : ''}
                      </span>
                      <span className="muted">
                        {d.approvedBy} · {new Date(d.approvedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="row between wrap gap"
          style={{
            padding: '14px 22px',
            borderTop: '1px solid #e2e8f0',
            background: '#fafaf8',
          }}
        >
          <div className="row gap">
            {summary.safeApprovableCount > 0 && (
              <button
                type="button"
                className="btn ghost sm"
                data-testid="btn-final-approve-all"
                onClick={handleApproveAllSafe}
              >
                {tr(
                  `Approve All Proposed (${summary.safeApprovableCount})`,
                  `Setujui Semua Usulan (${summary.safeApprovableCount})`,
                )}
              </button>
            )}
          </div>
          <div className="row gap">
            <button type="button" className="btn ghost sm" onClick={onClose}>
              {tr('Save & Close', 'Simpan & Tutup')}
            </button>
            {summary.isFinal && onExportAfterFinalize ? (
              <button
                type="button"
                className="btn"
                data-testid="btn-final-export-pdf"
                onClick={() => {
                  onClose();
                  onExportAfterFinalize();
                }}
              >
                ⬇ {tr('Export Final PDF (A4)', 'Ekspor PDF Final (A4)')}
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                data-testid="btn-finalize-document"
                disabled={!summary.canFinalize}
                onClick={handleFinalize}
              >
                ✓ {tr('Finalize Document', 'Finalisasi Dokumen')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
