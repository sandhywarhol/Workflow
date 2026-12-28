/**
 * Unified Verify & Resolve Center — Centralized Project Validation Modal
 *
 * Groups all actionable validation items into 5 categories:
 * 1. Clarification Required  (Confirm Existing / Change Value / Provide Clarification)
 * 2. Missing Information     (Fill Information / Save Information)
 * 3. Approval Required       (Approve / Reject / Revise)
 * 4. Source Verification     (Verify / Mark Unverified / Replace Source)
 * 5. Conflict Resolution     (Inspect Conflict / Resolve / Provide Clarification)
 *
 * Mutates authoritative Project data directly via `usePatch(project.id)` so
 * `runPreflight()` recomputes immediately after every action.
 */
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { usePatch, useT } from '../../store';
import type { Project, TimelineGapKind } from '../../types';
import { Badge, ProgressBar, useToast } from '../../ui';
import {
  buildVerifyResolveState,
  bulkApproveSafeVerifyItemsInPlace,
  executeVerifyResolveActionInPlace,
  type VerifyResolveActionCommand,
  type VerifyResolveCategory,
  type VerifyResolveItem,
} from './verifyResolveEngine';

type ActiveEditorMode =
  | 'change_value'
  | 'provide_clarification'
  | 'fill_information'
  | 'revise'
  | 'reject'
  | 'mark_unverified'
  | 'replace_source'
  | 'inspect_conflict'
  | 'resolve';

export function VerifyResolveModal({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const { tr, lang } = useT();
  const patch = usePatch(project.id);
  const toast = useToast();
  const nav = useNavigate();

  const vr = useMemo(() => buildVerifyResolveState(project, lang), [project, lang]);

  const [user, setUser] = useState<string>(project.proposal.finalApproval?.finalizedBy || project.owner || 'User');
  const [activeCat, setActiveCat] = useState<'all' | VerifyResolveCategory>('all');
  const [editorMode, setEditorMode] = useState<Record<string, ActiveEditorMode | null>>({});
  const [draftVal, setDraftVal] = useState<Record<string, string>>({});
  const [draftNote, setDraftNote] = useState<Record<string, string>>({});
  const [draftGapKind, setDraftGapKind] = useState<Record<string, TimelineGapKind>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showAudit, setShowAudit] = useState(false);
  const [completedBanner, setCompletedBanner] = useState(false);

  const visibleGroups = useMemo(
    () =>
      vr.groups.filter((g) => g.count > 0 && (activeCat === 'all' || g.category === activeCat)),
    [vr.groups, activeCat],
  );

  const runAction = (item: VerifyResolveItem, command: VerifyResolveActionCommand) => {
    const val = draftVal[item.id] !== undefined ? draftVal[item.id] : item.baseItem?.currentValue || '';
    const note = draftNote[item.id] || '';
    const gapKind = draftGapKind[item.id] || 'buffer';
    let res: { ok: boolean; outcomeStatus?: string; error?: string } = { ok: false };

    patch(
      (d) => {
        res = executeVerifyResolveActionInPlace(d, item, {
          command,
          user,
          value: val,
          note,
          gapKind,
        });
      },
      {
        en: `Verify & Resolve (${command}): ${item.title}`,
        id: `Verify & Resolve (${command}): ${item.title}`,
      },
    );

    if (!res.ok) {
      setErrors((prev) => ({ ...prev, [item.id]: res.error || tr('Action could not be completed.', 'Tindakan gagal diproses.') }));
      return;
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setEditorMode((prev) => ({ ...prev, [item.id]: null }));
    toast(`${item.title} → ${(res.outcomeStatus || 'done').toUpperCase()}`, 'teal');
  };

  const handleBulkApprove = () => {
    if (vr.bulkApprovableCount === 0) return;
    let approvedCount = 0;
    patch(
      (d) => {
        approvedCount = bulkApproveSafeVerifyItemsInPlace(d, user, lang).approvedCount;
      },
      {
        en: `Bulk approved ${vr.bulkApprovableCount} safe approval items`,
        id: `Menyetujui massal ${vr.bulkApprovableCount} item persetujuan aman`,
      },
    );
    toast(
      tr(
        `${approvedCount} safe approval item(s) approved. Missing info, clarifications, source verifications, and conflicts remain untouched.`,
        `${approvedCount} item persetujuan aman disetujui. Informasi kosong, klarifikasi, verifikasi sumber, dan konflik tetap menunggu tindakan Anda.`,
      ),
      'teal',
    );
  };

  const openEditor = (item: VerifyResolveItem, mode: ActiveEditorMode) => {
    setEditorMode((prev) => ({ ...prev, [item.id]: prev[item.id] === mode ? null : mode }));
    if (draftVal[item.id] === undefined) {
      setDraftVal((prev) => ({ ...prev, [item.id]: item.baseItem?.currentValue || '' }));
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
  };

  const auditDecisions = project.proposal.finalApproval?.decisions || [];

  return createPortal(
    <div
      className="modal-backdrop no-print"
      data-testid="verify-resolve-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        background: 'rgba(15, 23, 42, 0.48)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 18,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(920px, 96vw)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          overflow: 'hidden',
          background: '#ffffff',
        }}
      >
        {/* Top Header */}
        <div style={{ padding: '18px 22px 14px', borderBottom: '1px solid #e2e8f0', background: '#fafaf8' }}>
          <div className="row between wrap gap" style={{ alignItems: 'flex-start' }}>
            <div>
              <div className="row gap" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', color: '#1e3a5f' }}>
                  VERIFY &amp; RESOLVE CENTER
                </span>
                <Badge tone={vr.canComplete ? 'teal' : 'terra'}>
                  {vr.canComplete
                    ? tr('All Mandatory Resolved', 'Semua Wajib Selesai')
                    : `${vr.mandatoryCount} ${tr('required', 'wajib')}`}
                </Badge>
                {vr.optionalCount > 0 && (
                  <Badge tone="mustard">
                    {vr.optionalCount} {tr('optional', 'opsional')}
                  </Badge>
                )}
              </div>
              <h2 style={{ margin: '4px 0 2px', fontSize: 18 }}>{project.name}</h2>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {tr(
                  'Confirm, verify, approve, or resolve validation items directly on authoritative project data. Validation recalculates automatically.',
                  'Konfirmasi, verifikasi, setujui, atau selesaikan seluruh item validasi langsung pada data proyek utama. Validasi otomatis dihitung ulang.',
                )}
              </div>
            </div>
            <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>

          {/* Progress Bar + User Identity */}
          <div className="row between wrap gap" style={{ marginTop: 12, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div className="row between" style={{ fontSize: 11.5, marginBottom: 4 }}>
                <span className="muted">{tr('Verification Progress', 'Progres Verifikasi')}</span>
                <b data-testid="vr-progress-text">
                  {vr.resolvedAuditCount} {tr('handled', 'ditangani')} · {vr.totalActionable} {tr('remaining', 'tersisa')} ({vr.progressPercent}%)
                </b>
              </div>
              <ProgressBar value={vr.progressPercent} tone={vr.canComplete ? 'teal' : 'mustard'} />
            </div>
            <div className="row gap" style={{ gap: 6, alignItems: 'center' }}>
              <label style={{ fontSize: 11.5, color: '#64748b' }}>{tr('Verified by:', 'Oleh:')}</label>
              <input
                type="text"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                style={{ width: 150, padding: '5px 9px', fontSize: 12.5, borderRadius: 8, border: '1px solid #cbd5e1' }}
              />
            </div>
          </div>

          {/* Category Filter Chips */}
          <div className="row wrap gap" style={{ gap: 6, marginTop: 12 }}>
            <button
              type="button"
              className={`btn sm ${activeCat === 'all' ? '' : 'ghost'}`}
              onClick={() => setActiveCat('all')}
              style={{ fontSize: 11.5 }}
            >
              {tr('All', 'Semua')} ({vr.totalActionable})
            </button>
            {vr.groups.map((g) => (
              <button
                key={g.category}
                type="button"
                data-testid={`vr-tab-${g.category}`}
                className={`btn sm ${activeCat === g.category ? '' : 'ghost'}`}
                onClick={() => setActiveCat(g.category)}
                style={{ fontSize: 11.5, opacity: g.count === 0 ? 0.5 : 1 }}
              >
                {g.label[lang]} ({g.count})
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {completedBanner && vr.canComplete && (
            <div
              data-testid="vr-completion-summary"
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                background: '#f0fdf4',
                border: '1px solid #86efac',
                color: '#166534',
                fontSize: 13,
              }}
            >
              <b>✓ {tr('Verification Completed & Re-validated', 'Verifikasi Selesai & Divalidasi Ulang')}</b>
              <div style={{ marginTop: 4 }}>
                {tr(
                  `All mandatory items are resolved (${vr.resolvedAuditCount} audit record(s) saved). Validation status: ${vr.preflight.ready ? 'READY' : 'Non-blocking warnings only'}.`,
                  `Seluruh item wajib telah ditangani (${vr.resolvedAuditCount} catatan audit tersimpan). Status validasi: ${vr.preflight.ready ? 'SIAP' : 'Hanya catatan non-blocking'}.`,
                )}
              </div>
            </div>
          )}

          {visibleGroups.length === 0 ? (
            <div
              style={{
                padding: '28px 20px',
                textAlign: 'center',
                borderRadius: 12,
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
              }}
            >
              <b style={{ fontSize: 14, color: '#0f172a' }}>
                {vr.totalActionable === 0
                  ? tr('All actionable items have been verified and resolved.', 'Seluruh item validasi telah diverifikasi dan diselesaikan.')
                  : tr('No pending items in this category.', 'Tidak ada item tertunda di kategori ini.')}
              </b>
            </div>
          ) : (
            visibleGroups.map((group) => (
              <div key={group.category} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <b style={{ fontSize: 13.5, color: '#1e3a5f' }}>
                    {group.label[lang]} ({group.count})
                  </b>
                  {group.mandatoryCount > 0 && (
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      {group.mandatoryCount} {tr('mandatory', 'wajib')}
                    </span>
                  )}
                </div>

                {group.items.map((item) => {
                  const mode = editorMode[item.id] || null;
                  const err = errors[item.id];
                  const val = draftVal[item.id] !== undefined ? draftVal[item.id] : item.baseItem?.currentValue || '';
                  const note = draftNote[item.id] || '';
                  const gapKind = draftGapKind[item.id] || 'buffer';

                  return (
                    <div
                      key={item.id}
                      data-testid={`vr-item-${item.id}`}
                      style={{
                        padding: '13px 15px',
                        borderRadius: 12,
                        border: `1px solid ${item.severity === 'fail' ? '#fecaca' : '#e2e8f0'}`,
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      {/* Row 1: Title + Badges + Open Section */}
                      <div className="row between wrap gap" style={{ alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, minWidth: 220 }}>
                          <div className="row wrap gap" style={{ gap: 6, alignItems: 'center' }}>
                            <b style={{ fontSize: 13.5 }}>{item.title}</b>
                            <Badge tone={item.severity === 'fail' ? 'terra' : 'mustard'}>
                              {item.severity.toUpperCase()}
                            </Badge>
                            <Badge tone={item.mandatory ? 'terra' : 'grey'}>
                              {item.mandatory ? tr('Required', 'Wajib') : tr('Optional', 'Opsional')}
                            </Badge>
                            <Badge tone="grey">{item.section}</Badge>
                          </div>
                          <div style={{ fontSize: 12.5, color: '#1e293b', marginTop: 5 }}>
                            {item.problemDescription}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                            <b>{tr('Why required:', 'Alasan:')}</b> {item.whyRequired}
                          </div>
                          {item.recommendedAction && (
                            <div style={{ fontSize: 11.5, color: '#1e3a5f', marginTop: 2 }}>
                              <b>{tr('Recommended:', 'Saran:')}</b> {item.recommendedAction}
                            </div>
                          )}
                          <div className="row wrap gap" style={{ gap: 12, fontSize: 11.5, marginTop: 6 }}>
                            <span style={{ color: '#334155' }}>
                              <b>{tr('Current value:', 'Nilai saat ini:')}</b>{' '}
                              {item.currentValue.length > 160 ? `${item.currentValue.slice(0, 160)}…` : item.currentValue}
                            </span>
                            {item.sourceOrReference && (
                              <span className="muted">
                                <b>{tr('Ref:', 'Sumber:')}</b> {item.sourceOrReference}
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ fontSize: 11, flexShrink: 0 }}
                          onClick={() => {
                            onClose();
                            nav(`/planning/${project.id}/${item.planningStep}`);
                          }}
                        >
                          {tr('Open section →', 'Buka bagian →')}
                        </button>
                      </div>

                      {/* Row 2: Context-Specific Action Buttons */}
                      <div className="row wrap gap" style={{ gap: 6, paddingTop: 4 }}>
                        {item.category === 'clarification_required' && (
                          <>
                            <button
                              type="button"
                              className="btn sm"
                              data-testid={`vr-act-confirm-${item.id}`}
                              onClick={() => runAction(item, 'confirm_existing')}
                            >
                              {tr('Confirm Existing', 'Konfirmasi Nilai Ini')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-change-${item.id}`}
                              onClick={() => openEditor(item, 'change_value')}
                            >
                              {tr('Change Value', 'Ubah Nilai')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-clarify-${item.id}`}
                              onClick={() => openEditor(item, 'provide_clarification')}
                            >
                              {tr('Provide Clarification', 'Beri Klarifikasi')}
                            </button>
                          </>
                        )}

                        {item.category === 'missing_information' && (
                          <button
                            type="button"
                            className="btn sm"
                            data-testid={`vr-act-fill-${item.id}`}
                            onClick={() => openEditor(item, 'fill_information')}
                          >
                            {tr('Fill Information', 'Isi Informasi')}
                          </button>
                        )}

                        {item.category === 'approval_required' && (
                          <>
                            <button
                              type="button"
                              className="btn sm"
                              data-testid={`vr-act-approve-${item.id}`}
                              onClick={() => runAction(item, 'approve')}
                            >
                              {tr('Approve', 'Setujui')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-revise-${item.id}`}
                              onClick={() => openEditor(item, 'revise')}
                            >
                              {tr('Revise', 'Revisi')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              style={{ color: '#b91c1c' }}
                              data-testid={`vr-act-reject-${item.id}`}
                              onClick={() => openEditor(item, 'reject')}
                            >
                              {tr('Reject', 'Tolak')}
                            </button>
                          </>
                        )}

                        {item.category === 'source_verification' && (
                          <>
                            <button
                              type="button"
                              className="btn sm"
                              data-testid={`vr-act-verify-${item.id}`}
                              onClick={() => runAction(item, 'verify')}
                            >
                              {tr('Verify', 'Verifikasi')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-replace-${item.id}`}
                              onClick={() => openEditor(item, 'replace_source')}
                            >
                              {tr('Replace Source', 'Ganti Sumber / Nilai')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              style={{ color: '#b45309' }}
                              data-testid={`vr-act-unverified-${item.id}`}
                              onClick={() => openEditor(item, 'mark_unverified')}
                            >
                              {tr('Mark Unverified', 'Tandai Belum Terverifikasi')}
                            </button>
                          </>
                        )}

                        {item.category === 'conflict_resolution' && (
                          <>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-inspect-${item.id}`}
                              onClick={() => openEditor(item, 'inspect_conflict')}
                            >
                              {tr('Inspect Conflict', 'Periksa Konflik')}
                            </button>
                            <button
                              type="button"
                              className="btn sm"
                              data-testid={`vr-act-resolve-${item.id}`}
                              onClick={() => openEditor(item, 'resolve')}
                            >
                              {tr('Resolve', 'Selesaikan')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              data-testid={`vr-act-conflict-clarify-${item.id}`}
                              onClick={() => openEditor(item, 'provide_clarification')}
                            >
                              {tr('Provide Clarification', 'Beri Klarifikasi')}
                            </button>
                          </>
                        )}
                      </div>

                      {/* Inline Contextual Panel */}
                      {mode === 'inspect_conflict' && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            fontSize: 12,
                            color: '#7f1d1d',
                          }}
                        >
                          <b>{tr('Conflict Details:', 'Detail Konflik:')}</b>
                          <div style={{ marginTop: 4 }}>{item.problemDescription}</div>
                          <div style={{ marginTop: 4 }}>
                            <b>{tr('Current stored state:', 'Data tersimpan saat ini:')}</b> {item.currentValue}
                          </div>
                        </div>
                      )}

                      {mode && mode !== 'inspect_conflict' && (
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          {item.inputKind === 'gap_kind' && mode === 'resolve' && (
                            <select
                              value={gapKind}
                              onChange={(e) => setDraftGapKind((p) => ({ ...p, [item.id]: e.target.value as TimelineGapKind }))}
                              style={{ padding: '6px 10px', fontSize: 12.5, borderRadius: 8, border: '1px solid #cbd5e1' }}
                            >
                              <option value="waiting_period">Waiting Period</option>
                              <option value="approval_period">Approval Period</option>
                              <option value="buffer">Buffer</option>
                              <option value="holiday_break">Holiday Break</option>
                              <option value="scheduled_idle_period">Scheduled Idle Period</option>
                            </select>
                          )}

                          {(mode === 'fill_information' ||
                            mode === 'change_value' ||
                            mode === 'revise' ||
                            mode === 'replace_source' ||
                            mode === 'resolve') && (
                            item.inputKind === 'textarea' ? (
                              <textarea
                                rows={3}
                                value={val}
                                placeholder={item.inputPlaceholder || tr('Enter value…', 'Masukkan nilai…')}
                                onChange={(e) => setDraftVal((p) => ({ ...p, [item.id]: e.target.value }))}
                                style={{ width: '100%', padding: '8px 10px', fontSize: 12.5, borderRadius: 8, border: '1px solid #cbd5e1' }}
                              />
                            ) : (
                              <input
                                type={item.inputKind === 'number' ? 'number' : 'text'}
                                value={val}
                                placeholder={item.inputPlaceholder || tr('Enter value or resolution…', 'Masukkan nilai atau resolusi…')}
                                onChange={(e) => setDraftVal((p) => ({ ...p, [item.id]: e.target.value }))}
                                style={{ width: '100%', padding: '7px 10px', fontSize: 12.5, borderRadius: 8, border: '1px solid #cbd5e1' }}
                              />
                            )
                          )}

                          {(mode === 'provide_clarification' ||
                            mode === 'reject' ||
                            mode === 'mark_unverified' ||
                            mode === 'replace_source' ||
                            mode === 'resolve') && (
                            <input
                              type="text"
                              value={note}
                              placeholder={
                                mode === 'reject'
                                  ? tr('Reason for rejection (required)…', 'Alasan penolakan (wajib)…')
                                  : mode === 'replace_source'
                                    ? tr('New source reference (e.g. Vendor Quote #12)…', 'Referensi sumber baru (mis. Penawaran Vendor #12)…')
                                    : tr('Clarification / audit note…', 'Catatan klarifikasi / audit…')
                              }
                              onChange={(e) => setDraftNote((p) => ({ ...p, [item.id]: e.target.value }))}
                              style={{ width: '100%', padding: '7px 10px', fontSize: 12.5, borderRadius: 8, border: '1px solid #cbd5e1' }}
                            />
                          )}

                          <div className="row gap" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={() => setEditorMode((p) => ({ ...p, [item.id]: null }))}
                            >
                              {tr('Cancel', 'Batal')}
                            </button>
                            <button
                              type="button"
                              className="btn sm"
                              data-testid={`vr-submit-${item.id}`}
                              onClick={() => runAction(item, mode as VerifyResolveActionCommand)}
                            >
                              {mode === 'fill_information'
                                ? tr('Save Information', 'Simpan Informasi')
                                : mode === 'reject'
                                  ? tr('Confirm Reject', 'Konfirmasi Tolak')
                                  : mode === 'mark_unverified'
                                    ? tr('Confirm Unverified', 'Tandai Unverified')
                                    : mode === 'replace_source'
                                      ? tr('Save & Verify Source', 'Simpan & Verifikasi')
                                      : mode === 'resolve'
                                        ? tr('Apply Resolution', 'Terapkan Resolusi')
                                        : tr('Save', 'Simpan')}
                            </button>
                          </div>
                        </div>
                      )}

                      {err && <div style={{ fontSize: 12, color: '#b91c1c' }}>{err}</div>}
                    </div>
                  );
                })}
              </div>
            ))
          )}

          {/* Unified Audit Trail */}
          {auditDecisions.length > 0 && (
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setShowAudit((v) => !v)}
                style={{ fontSize: 12 }}
              >
                {showAudit ? '▾' : '▸'} {tr('Audit Trail', 'Jejak Audit Verifikasi')} ({auditDecisions.length})
              </button>
              {showAudit && (
                <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                  {[...auditDecisions].reverse().map((d) => (
                    <div
                      key={`${d.itemId}-${d.approvedAt}`}
                      className="row between wrap gap"
                      style={{ padding: '7px 10px', borderRadius: 8, background: '#f8fafc', fontSize: 11.5 }}
                    >
                      <span>
                        <Badge tone={d.outcomeStatus === 'rejected' || d.outcomeStatus === 'unverified' ? 'terra' : 'teal'}>
                          {(d.outcomeStatus || 'confirmed').toUpperCase()}
                        </Badge>{' '}
                        <b>{d.label}</b>
                        {d.newValue ? ` → ${d.newValue.slice(0, 80)}` : ''}
                        {d.note ? ` (${d.note})` : ''}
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
          style={{ padding: '14px 22px', borderTop: '1px solid #e2e8f0', background: '#fafaf8' }}
        >
          <div>
            {vr.bulkApprovableCount > 0 && (
              <button
                type="button"
                className="btn ghost sm"
                data-testid="btn-vr-bulk-approve"
                onClick={handleBulkApprove}
              >
                {tr(
                  `Bulk Approve Safe Items (${vr.bulkApprovableCount})`,
                  `Setujui Massal Item Aman (${vr.bulkApprovableCount})`,
                )}
              </button>
            )}
          </div>
          <div className="row gap">
            <button type="button" className="btn ghost sm" onClick={onClose}>
              {tr('Close', 'Tutup')}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="btn-vr-complete"
              disabled={!vr.canComplete}
              onClick={() => {
                setCompletedBanner(true);
                toast(
                  tr('Verification complete — validation status refreshed.', 'Verifikasi selesai — status validasi diperbarui.'),
                  'teal',
                );
              }}
            >
              ✓ {tr('Complete Verification', 'Selesaikan Verifikasi')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
