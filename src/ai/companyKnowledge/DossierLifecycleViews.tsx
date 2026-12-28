/**
 * Phase D3.3c — Governed Company Dossier Lifecycle UI Sub-Views
 *
 * Editorial visual language matching CompanyDossierPanel:
 * - Off-white (#FAF9F6), Paper (#FFFFFF), Charcoal (#1E242B), Dark Grey (#4B5563), Navy (#1B365D).
 * - Minimal icons, crisp typography, explicit trust/scope/diff badges.
 *
 * Sub-views:
 * 1. Revision Proposals & Claim-Level Diff Viewer + Atomic Human Approval Panel
 * 2. Immutable Version History & Safe Forward-Creating Rollback Preview
 * 3. Read-Only Audit History (Approvals, Rejections, Deferrals, Rollbacks)
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DOSSIER_SECTION_ORDER,
  type ClaimDiffEntry,
  type DossierApprovalRecord,
  type DossierRevisionProposal,
  type DossierRollbackPreview,
  type DossierRollbackRecord,
  type DossierVersion,
  type DossierVersionChainVerificationResult,
} from './dossier';

const C = {
  offWhite: '#FAF9F6',
  paper: '#FFFFFF',
  charcoal: '#1E242B',
  darkGrey: '#4B5563',
  muted: '#6B7280',
  border: '#E5E7EB',
  navy: '#1B365D',
  navySoft: '#EEF2F7',
  tealBg: '#ECFDF5',
  tealText: '#065F46',
  amberBg: '#FEF9EC',
  amberBorder: '#E9C46A',
  amberText: '#7C4D03',
  redBg: '#FEF2F2',
  redBorder: '#FECACA',
  redText: '#991B1B',
  indigoBg: '#EEF2FF',
  indigoText: '#3730A3',
};

function proposalStatusBadge(status: DossierRevisionProposal['status']): { bg: string; color: string; label: string } {
  switch (status) {
    case 'ready_for_review':
      return { bg: C.navySoft, color: C.navy, label: 'Ready for Review' };
    case 'partially_blocked':
      return { bg: C.amberBg, color: C.amberText, label: 'Partially Blocked' };
    case 'approved':
      return { bg: C.tealBg, color: C.tealText, label: 'Approved' };
    case 'rejected':
      return { bg: C.redBg, color: C.redText, label: 'Rejected' };
    case 'deferred':
      return { bg: '#F3F4F6', color: C.darkGrey, label: 'Deferred' };
    case 'superseded':
      return { bg: '#F3F4F6', color: C.muted, label: 'Superseded' };
    default:
      return { bg: '#F3F4F6', color: C.muted, label: status };
  }
}

function claimDiffBadge(kind: ClaimDiffEntry['kind']): { bg: string; color: string; label: string } {
  switch (kind) {
    case 'added':
      return { bg: C.tealBg, color: C.tealText, label: 'Added' };
    case 'removed':
      return { bg: C.redBg, color: C.redText, label: 'Removed' };
    case 'evidence_invalidated':
      return { bg: C.redBg, color: C.redText, label: 'Evidence Invalidated' };
    case 'evidence_changed':
      return { bg: C.amberBg, color: C.amberText, label: 'Evidence Changed' };
    case 'trust_changed':
      return { bg: C.indigoBg, color: C.indigoText, label: 'Trust Changed' };
    case 'scope_changed':
      return { bg: C.redBg, color: C.redText, label: 'Scope Changed' };
    case 'editorial_only':
      return { bg: '#F3F4F6', color: C.darkGrey, label: 'Editorial Only (Evidence Unchanged)' };
    default:
      return { bg: '#F9FAFB', color: C.muted, label: 'Unchanged' };
  }
}

/* ---------------- 1. Revision Proposals & Claim-Level Diff Viewer ---------------- */
export interface ProposalsViewProps {
  proposals: readonly DossierRevisionProposal[];
  activeVersionId: string | null;
  busy: boolean;
  onCreateProposal: (useGemini: boolean) => void;
  onApprove: (proposalId: string, reviewerLabel: string, reviewNote: string) => void;
  onReject: (proposalId: string, reviewerLabel: string, reviewNote: string) => void;
  onDefer: (proposalId: string, reviewerLabel: string, reviewNote: string) => void;
  tr: (en: string, id: string) => string;
}

export const DossierProposalsDiffView: React.FC<ProposalsViewProps> = ({
  proposals,
  activeVersionId,
  busy,
  onCreateProposal,
  onApprove,
  onReject,
  onDefer,
  tr,
}) => {
  const [selectedProposalId, setSelectedProposalId] = useState<string>(proposals[0]?.proposalId || '');
  const prevTopProposalIdRef = useRef<string>(proposals[0]?.proposalId || '');
  useEffect(() => {
    const newestId = proposals[0]?.proposalId || '';
    if (newestId && newestId !== prevTopProposalIdRef.current) {
      setSelectedProposalId(newestId);
      prevTopProposalIdRef.current = newestId;
    }
  }, [proposals]);
  const [reviewerLabel, setReviewerLabel] = useState<string>('Local User (Desktop)');
  const [reviewNote, setReviewNote] = useState<string>('');
  const [showUnchanged, setShowUnchanged] = useState<boolean>(false);

  const selected = useMemo(
    () => proposals.find((p) => p.proposalId === selectedProposalId) || proposals[0] || null,
    [proposals, selectedProposalId],
  );

  const isStale = Boolean(selected && selected.baseVersionId !== activeVersionId);
  const canDecide = Boolean(
    selected &&
      (selected.status === 'ready_for_review' || selected.status === 'partially_blocked' || selected.status === 'deferred'),
  );

  return (
    <div data-testid="dossier-proposals-view" className="dossier-proposals-grid">
      {/* Left: Proposals List */}
      <aside style={{ borderRight: `1px solid ${C.border}`, background: C.offWhite, padding: 14, overflowY: 'auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
          <button
            type="button"
            className="btn sm"
            data-testid="dossier-create-proposal-offline"
            disabled={busy}
            onClick={() => onCreateProposal(false)}
            style={{ background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
          >
            {tr('+ Create Revision Proposal (Offline)', '+ Buat Proposal Revisi (Offline)')}
          </button>
          <button
            type="button"
            className="btn sm"
            data-testid="dossier-create-proposal-gemini"
            disabled={busy}
            onClick={() => onCreateProposal(true)}
            style={{ background: C.paper, color: C.navy, borderColor: C.border }}
          >
            {tr('+ Create Proposal (Gemini 2.5 Flash)', '+ Buat Proposal (Gemini 2.5 Flash)')}
          </button>
        </div>

        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.muted, marginBottom: 8 }}>
          {tr(`Revision Proposals (${proposals.length})`, `Proposal Revisi (${proposals.length})`)}
        </div>

        {proposals.length === 0 ? (
          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>
            {tr('No revision proposals yet. Create one to review and approve a new dossier version.', 'Belum ada proposal revisi. Buat proposal untuk meninjau dan menyetujui versi dossier baru.')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {proposals.map((p) => {
              const badge = proposalStatusBadge(p.status);
              const isSel = selected?.proposalId === p.proposalId;
              return (
                <button
                  key={p.proposalId}
                  type="button"
                  data-testid={`dossier-proposal-item-${p.proposalId}`}
                  onClick={() => setSelectedProposalId(p.proposalId)}
                  style={{
                    textAlign: 'left',
                    padding: '9px 10px',
                    borderRadius: 8,
                    border: `1px solid ${isSel ? C.navy : C.border}`,
                    background: isSel ? C.paper : 'transparent',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: C.charcoal }}>{p.proposalId.slice(0, 18)}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: badge.bg, color: badge.color }}>
                      {badge.label}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
                    {p.diffReport.changedSectionKeys.length} {tr('changed', 'berubah')} · {p.totalQuarantinedClaims} {tr('quarantined', 'karantina')}
                  </div>
                  <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>{new Date(p.createdAt).toLocaleString()}</div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right: Diff Viewer & Human Approval Panel */}
      <main style={{ background: C.paper, padding: '18px 22px', overflowY: 'auto' }}>
        {!selected ? (
          <div style={{ padding: '40px 16px', textAlign: 'center', color: C.muted, fontSize: 13 }}>
            {tr('Select or create a revision proposal to inspect claim-level diffs.', 'Pilih atau buat proposal revisi untuk memeriksa perbedaan per klaim.')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Proposal Header & Summary */}
            <div style={{ borderBottom: `1px solid ${C.border}`, paddingBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: C.navy }}>
                    {tr('Revision Proposal', 'Proposal Revisi')} · {selected.proposalId}
                  </h3>
                  <div style={{ fontSize: 11.5, color: C.muted, marginTop: 3 }}>
                    Base Version: <b>{selected.baseVersionId || tr('None (Initial v1)', 'Belum ada (Initial v1)')}</b> · Mode: <b>{selected.generationMode}</b>
                  </div>
                </div>
                <label style={{ fontSize: 11.5, color: C.darkGrey, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input type="checkbox" checked={showUnchanged} onChange={(e) => setShowUnchanged(e.target.checked)} />
                  {tr('Show unchanged sections', 'Tampilkan bagian yang tidak berubah')}
                </label>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11.5, marginTop: 8, color: C.darkGrey }}>
                <span><b>+{selected.diffReport.totalAddedClaims}</b> {tr('Added', 'Ditambah')}</span>
                <span>· <b>-{selected.diffReport.totalRemovedClaims}</b> {tr('Removed', 'Dihapus')}</span>
                <span>· <b>{selected.diffReport.totalSubstantiveChangedClaims}</b> {tr('Substantive', 'Substantif')}</span>
                <span>· <b>{selected.diffReport.totalEditorialOnlyClaims}</b> {tr('Editorial Only', 'Redaksi Saja')}</span>
                <span>· <b>{selected.diffReport.totalNewConflicts}</b> {tr('New Conflicts', 'Konflik Baru')}</span>
                <span>· <b>{selected.totalQuarantinedClaims}</b> {tr('Quarantined (Excluded)', 'Karantina (Dikecualikan)')}</span>
              </div>

              {isStale && canDecide && (
                <div
                  data-testid="dossier-stale-proposal-banner"
                  style={{ marginTop: 10, padding: '9px 12px', borderRadius: 8, background: C.redBg, border: `1px solid ${C.redBorder}`, color: C.redText, fontSize: 12 }}
                >
                  <b>{tr('Stale Proposal:', 'Proposal Kedaluwarsa:')}</b>{' '}
                  {tr('Active dossier version has changed since this proposal was created. Approving is blocked; create a new proposal.', 'Versi dossier aktif telah berubah sejak proposal ini dibuat. Persetujuan diblokir; buat proposal baru.')}
                </div>
              )}
            </div>

            {/* Section & Claim-Level Diff Cards */}
            {DOSSIER_SECTION_ORDER.map((secKey) => {
              const secDiff = selected.diffReport.sections[secKey];
              const secChange = selected.sectionChanges[secKey];
              if (!showUnchanged && secChange.carriedForward && secDiff.claimDiffs.every((d) => d.kind === 'unchanged')) {
                return null;
              }
              return (
                <div
                  key={secKey}
                  data-testid={`dossier-diff-section-${secKey}`}
                  style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 14, background: C.offWhite }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: C.charcoal }}>{secDiff.sectionTitle}</div>
                    <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 7px', borderRadius: 5, background: secChange.carriedForward ? '#F3F4F6' : C.navySoft, color: secChange.carriedForward ? C.muted : C.navy }}>
                      {secChange.carriedForward ? tr('Carried Forward (Unchanged)', 'Dipertahankan (Tidak Berubah)') : secDiff.changeKind}
                    </span>
                  </div>

                  {secDiff.claimDiffs.length === 0 ? (
                    <div style={{ fontSize: 12, color: C.muted }}>{tr('No claims in this section.', 'Tidak ada klaim pada bagian ini.')}</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {secDiff.claimDiffs.map((cd, i) => {
                        const b = claimDiffBadge(cd.kind);
                        return (
                          <div key={`${cd.claimId}-${i}`} style={{ background: C.paper, border: `1px solid ${C.border}`, borderRadius: 8, padding: 10, fontSize: 12 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                              <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: b.bg, color: b.color }}>{b.label}</span>
                              <span style={{ color: C.muted, fontSize: 11 }}>{cd.summary}</span>
                            </div>
                            {cd.previousClaim && cd.kind !== 'unchanged' && (
                              <div style={{ color: C.redText, background: C.redBg, padding: '5px 8px', borderRadius: 5, marginBottom: 4, textDecoration: cd.kind === 'removed' || cd.kind === 'evidence_invalidated' ? 'line-through' : 'none' }}>
                                − {cd.previousClaim.text}
                              </div>
                            )}
                            {cd.proposedClaim && (
                              <div style={{ color: C.charcoal, background: cd.kind === 'added' ? C.tealBg : C.offWhite, padding: '5px 8px', borderRadius: 5 }}>
                                + {cd.proposedClaim.text}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {secChange.quarantinedClaims.length > 0 && (
                    <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 7, background: C.redBg, border: `1px solid ${C.redBorder}`, fontSize: 11.5, color: C.redText }}>
                      <b>{tr('Quarantined (Excluded from Version):', 'Dikarantina (Tidak Masuk Versi Aktif):')}</b>{' '}
                      {secChange.quarantinedClaims.length} {tr('claim(s)', 'klaim')}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Human Approval Review Box */}
            {canDecide && (
              <div
                data-testid="dossier-approval-box"
                style={{ border: `1px solid ${C.navy}`, borderRadius: 10, padding: 14, background: C.navySoft, display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: C.navy }}>
                  {tr('Human Approval Decision (Atomic Whole-Version Activation)', 'Keputusan Persetujuan Manusia (Aktivasi Versi Atomik)')}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                  <input
                    type="text"
                    data-testid="dossier-reviewer-input"
                    value={reviewerLabel}
                    onChange={(e) => setReviewerLabel(e.target.value)}
                    placeholder={tr('Reviewer label (Local Operator)', 'Nama Reviewer (Operator Lokal)')}
                    style={{ padding: '7px 10px', borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, fontSize: 12 }}
                  />
                  <input
                    type="text"
                    data-testid="dossier-review-note-input"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder={tr('Optional review note...', 'Catatan tinjauan (opsional)...')}
                    style={{ padding: '7px 10px', borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, fontSize: 12 }}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="dossier-approve-proposal-btn"
                    disabled={busy || isStale}
                    onClick={() => onApprove(selected.proposalId, reviewerLabel, reviewNote)}
                    style={{ background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
                  >
                    {tr('Approve & Activate Version', 'Setujui & Aktifkan Versi')}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="dossier-defer-proposal-btn"
                    disabled={busy}
                    onClick={() => onDefer(selected.proposalId, reviewerLabel, reviewNote)}
                    style={{ background: C.paper, color: C.darkGrey, borderColor: C.border }}
                  >
                    {tr('Defer', 'Tunda')}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="dossier-reject-proposal-btn"
                    disabled={busy}
                    onClick={() => onReject(selected.proposalId, reviewerLabel, reviewNote)}
                    style={{ background: C.redBg, color: C.redText, borderColor: C.redBorder }}
                  >
                    {tr('Reject Proposal', 'Tolak Proposal')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

/* ---------------- 2. Version History & Safe Rollback Preview ---------------- */
export interface VersionHistoryViewProps {
  versions: readonly DossierVersion[];
  activeVersionId: string | null;
  chainCheck: DossierVersionChainVerificationResult | null;
  rollbackPreview: DossierRollbackPreview | null;
  busy: boolean;
  onPreviewRollback: (targetVersionId: string) => void;
  onExecuteRollback: (targetVersionId: string, reason: string) => void;
  onCancelRollbackPreview: () => void;
  tr: (en: string, id: string) => string;
}

export const DossierVersionHistoryView: React.FC<VersionHistoryViewProps> = ({
  versions,
  activeVersionId,
  chainCheck,
  rollbackPreview,
  busy,
  onPreviewRollback,
  onExecuteRollback,
  onCancelRollbackPreview,
  tr,
}) => {
  const [reason, setReason] = useState('');

  return (
    <div data-testid="dossier-history-view" style={{ padding: '18px 22px', background: C.paper, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: C.navy }}>
          {tr(`Immutable Version History (${versions.length})`, `Riwayat Versi Immutable (${versions.length})`)}
        </h3>
        {chainCheck && (
          <span
            data-testid="dossier-chain-integrity-badge"
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 8px',
              borderRadius: 6,
              background: chainCheck.valid ? C.tealBg : C.redBg,
              color: chainCheck.valid ? C.tealText : C.redText,
            }}
          >
            {chainCheck.valid
              ? tr('SHA-256 Chain Verified', 'Rantai SHA-256 Terverifikasi')
              : tr(`Chain Integrity Issues (${chainCheck.issues.length})`, `Masalah Integritas Rantai (${chainCheck.issues.length})`)}
          </span>
        )}
      </div>

      {rollbackPreview && (
        <div
          data-testid="dossier-rollback-preview-box"
          style={{ border: `1px solid ${C.amberBorder}`, background: C.amberBg, borderRadius: 10, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ fontSize: 13.5, fontWeight: 700, color: C.amberText }}>
            {tr(
              `Rollback Preview: Restore v${rollbackPreview.targetVersionNumber} → Creates New Forward Version v${rollbackPreview.activeVersionNumber + 1}`,
              `Pratinjau Rollback: Pulihkan v${rollbackPreview.targetVersionNumber} → Membuat Versi Baru v${rollbackPreview.activeVersionNumber + 1}`,
            )}
          </div>
          <div style={{ fontSize: 12, color: C.darkGrey }}>
            {tr('Historical versions v1..vN remain immutable.', 'Seluruh versi historis v1..vN tetap immutable.')} ·{' '}
            <b>{rollbackPreview.driftReport.events.length}</b> {tr('source drift event(s)', 'perubahan bukti sumber')} ·{' '}
            <b>{rollbackPreview.trustAdjustments.length}</b> {tr('trust downgrade(s)', 'penurunan status kepercayaan')}
          </div>
          {rollbackPreview.trustAdjustments.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: C.redText }}>
              {rollbackPreview.trustAdjustments.map((adj, idx) => (
                <li key={idx}>
                  <b>[{adj.reasonCode}]</b> {adj.sectionKey}/{adj.claimId}: {adj.previousTrustLevel} → {adj.adjustedTrustLevel} ({adj.detail})
                </li>
              ))}
            </ul>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              data-testid="dossier-rollback-reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tr('Reason for rollback (optional)...', 'Alasan rollback (opsional)...')}
              style={{ flex: 1, minWidth: 220, padding: '7px 10px', borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, fontSize: 12 }}
            />
            <button
              type="button"
              className="btn sm"
              data-testid="dossier-confirm-rollback-btn"
              disabled={busy}
              onClick={() => onExecuteRollback(rollbackPreview.targetVersionId, reason)}
              style={{ background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
            >
              {tr('Confirm Safe Rollback', 'Konfirmasi Rollback Aman')}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={onCancelRollbackPreview}
              style={{ background: C.paper, color: C.darkGrey, borderColor: C.border }}
            >
              {tr('Cancel', 'Batal')}
            </button>
          </div>
        </div>
      )}

      {versions.length === 0 ? (
        <div style={{ fontSize: 13, color: C.muted }}>{tr('No approved versions persisted yet.', 'Belum ada versi dossier yang disetujui.')}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[...versions].reverse().map((v) => {
            const isActive = v.dossierVersionId === activeVersionId;
            return (
              <div
                key={v.dossierVersionId}
                data-testid={`dossier-version-row-v${v.versionNumber}`}
                style={{
                  border: `1px solid ${isActive ? C.navy : C.border}`,
                  borderRadius: 9,
                  padding: '12px 14px',
                  background: isActive ? C.navySoft : C.offWhite,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: C.charcoal }}>v{v.versionNumber}</span>
                    {isActive && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 7px', borderRadius: 4, background: C.tealBg, color: C.tealText }}>
                        Active
                      </span>
                    )}
                    <span style={{ fontSize: 11, color: C.muted }}>{v.originType}</span>
                    {v.restoredFromVersionId && (
                      <span style={{ fontSize: 11, color: C.amberText }}>restored from {v.restoredFromVersionId.slice(0, 20)}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
                    Approved: {new Date(v.approvedAt).toLocaleString()} · By: {v.approvedBy.label} · SHA-256: <code>{v.versionIntegrityHash.slice(0, 12)}</code>
                  </div>
                </div>

                {!isActive && activeVersionId && (
                  <button
                    type="button"
                    className="btn sm"
                    data-testid={`dossier-rollback-preview-btn-v${v.versionNumber}`}
                    disabled={busy}
                    onClick={() => onPreviewRollback(v.dossierVersionId)}
                    style={{ background: C.paper, color: C.navy, borderColor: C.border }}
                  >
                    {tr(`Preview Rollback to v${v.versionNumber}`, `Pratinjau Rollback ke v${v.versionNumber}`)}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ---------------- 3. Audit History ---------------- */
export const DossierAuditHistoryView: React.FC<{
  approvalRecords: readonly DossierApprovalRecord[];
  rollbackRecords: readonly DossierRollbackRecord[];
  tr: (en: string, id: string) => string;
}> = ({ approvalRecords, rollbackRecords, tr }) => {
  return (
    <div data-testid="dossier-audit-view" className="dossier-audit-grid" style={{ padding: '18px 22px', background: C.paper }}>
      <div>
        <h3 style={{ margin: '0 0 10px', fontSize: 14.5, fontWeight: 700, color: C.navy }}>
          {tr(`Approval & Review Audit (${approvalRecords.length})`, `Audit Persetujuan & Tinjauan (${approvalRecords.length})`)}
        </h3>
        {approvalRecords.length === 0 ? (
          <div style={{ fontSize: 12, color: C.muted }}>{tr('No approval records yet.', 'Belum ada catatan persetujuan.')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {approvalRecords.map((r) => (
              <div key={r.approvalId} style={{ padding: 10, borderRadius: 8, border: `1px solid ${C.border}`, background: C.offWhite, fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: C.charcoal }}>
                  {r.decision.toUpperCase()} · {r.proposalId.slice(0, 18)}
                </div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                  {new Date(r.reviewedAt).toLocaleString()} · {r.reviewedBy.label} ({r.reviewedBy.mode})
                </div>
                {r.approvedVersionId && <div style={{ fontSize: 11, color: C.tealText }}>Activated: {r.approvedVersionId}</div>}
                {r.reviewNote && <div style={{ fontSize: 11.5, color: C.darkGrey, marginTop: 3 }}>Note: {r.reviewNote}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 style={{ margin: '0 0 10px', fontSize: 14.5, fontWeight: 700, color: C.navy }}>
          {tr(`Rollback Audit (${rollbackRecords.length})`, `Audit Rollback (${rollbackRecords.length})`)}
        </h3>
        {rollbackRecords.length === 0 ? (
          <div style={{ fontSize: 12, color: C.muted }}>{tr('No rollback records yet.', 'Belum ada catatan rollback.')}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rollbackRecords.map((r) => (
              <div key={r.rollbackId} style={{ padding: 10, borderRadius: 8, border: `1px solid ${C.border}`, background: C.offWhite, fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: C.charcoal }}>
                  ROLLBACK → Created {r.createdVersionId.slice(0, 22)}
                </div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                  From: {r.fromVersionId.slice(0, 20)} · Restored Target: {r.restoredTargetVersionId.slice(0, 20)}
                </div>
                <div style={{ fontSize: 11, color: C.muted }}>
                  {new Date(r.initiatedAt).toLocaleString()} · {r.initiatedBy.label} · Drift warnings: {r.driftWarningsCount}
                </div>
                {r.reason && <div style={{ fontSize: 11.5, color: C.darkGrey, marginTop: 3 }}>Reason: {r.reason}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
