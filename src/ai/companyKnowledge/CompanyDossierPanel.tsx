/**
 * Phase D3.3b — Company Dossier Editorial Reader UI (Preview / Draft Only)
 *
 * Strictly transient preview workspace (ZERO dossier persistence, ZERO version activation):
 * - Off-white (#FAF9F6), Paper (#FFFFFF), Charcoal (#1E242B), Dark Grey (#4B5563), Navy (#1B365D).
 * - Explicit user-triggered generation (never auto-runs on startup or document upload).
 * - Left: 13-section navigation with evidence/generation/trust/quarantine indicators.
 * - Center: Editorial reader with 6-tier trust badges, claim-level scope labels, citation chips,
 *   per-section generation mode labels, and clearly separated Quarantined Claims Inspector.
 * - Right: Evidence & Citation Inspector with Click-to-Source into D3.1 DocumentReaderPanel.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { AiSettings } from '../../types';
import type { CompanyKnowledgeState } from './types';
import {
  approveDossierProposal,
  buildCompanyDossierFactPacks,
  createDossierRevisionProposal,
  deferDossierProposal,
  detectActiveDossierDrift,
  DOSSIER_SECTION_ORDER,
  DOSSIER_SECTION_SPECS,
  executeDossierRollback,
  getActiveDossierVersion,
  getDossierAuditHistory,
  listDossierProposals,
  listDossierVersions,
  previewDossierRollback,
  rejectDossierProposal,
  synthesizeCompanyDossierPreview,
  verifyDossierVersionChain,
  type ActiveDossierDriftSummary,
  type CompanyDossierFactPackRoot,
  type CompanyDossierPreview,
  type DossierApprovalRecord,
  type DossierClaimCitation,
  type DossierRevisionProposal,
  type DossierRollbackPreview,
  type DossierRollbackRecord,
  type DossierSectionKey,
  type DossierSynthesisProgressEvent,
  type DossierTrustLevel,
  type DossierVersion,
  type DossierVersionChainVerificationResult,
  type ValidatedDossierClaim,
} from './dossier';
import {
  DossierAuditHistoryView,
  DossierProposalsDiffView,
  DossierVersionHistoryView,
} from './DossierLifecycleViews';
import { CompanyLogo } from '../../components/CompanyLogo';

interface CompanyDossierPanelProps {
  ckState: CompanyKnowledgeState;
  companyId: string;
  companyName: string;
  logoUpdatedAt?: string;
  aiSettings: AiSettings;
  tr: (en: string, id: string) => string;
  onOpenSourceInReader: (documentId: string, sourceLocation?: string, sourceExcerpt?: string) => void;
}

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

function trustBadgeStyle(trust: DossierTrustLevel): { bg: string; color: string; border?: string; label: string } {
  switch (trust) {
    case 'verified':
      return { bg: C.tealBg, color: C.tealText, label: 'Verified' };
    case 'needs_review':
      return { bg: C.amberBg, color: C.amberText, label: 'Needs Review' };
    case 'conflicting':
      return { bg: C.redBg, color: C.redText, label: 'Conflicting' };
    case 'historical':
      return { bg: '#F3F4F6', color: C.darkGrey, label: 'Historical' };
    case 'inference':
      return { bg: C.indigoBg, color: C.indigoText, border: `1px dashed ${C.indigoText}`, label: 'Inference' };
    case 'unknown':
    default:
      return { bg: '#F3F4F6', color: C.muted, label: 'Unknown' };
  }
}

export const CompanyDossierPanel: React.FC<CompanyDossierPanelProps> = ({
  ckState,
  companyId,
  companyName,
  logoUpdatedAt,
  aiSettings,
  tr,
  onOpenSourceInReader,
}) => {
  const [factPackSummary, setFactPackSummary] = useState<CompanyDossierFactPackRoot | null>(null);
  const [preview, setPreview] = useState<CompanyDossierPreview | null>(null);
  const [activeSectionKey, setActiveSectionKey] = useState<DossierSectionKey>('company_overview');
  const [showAllSections, setShowAllSections] = useState(false);
  const [showQuarantineDrawer, setShowQuarantineDrawer] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<DossierSynthesisProgressEvent | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<{
    claim: ValidatedDossierClaim;
    citation: DossierClaimCitation;
    sectionKey: DossierSectionKey;
  } | null>(null);

  // Phase D3.3c — Governed Lifecycle State (Proposals, Active Version, History, Rollback, Audit)
  const [lifecycleTab, setLifecycleTab] = useState<'reader' | 'proposals' | 'history' | 'audit'>('reader');
  const [activeVersion, setActiveVersion] = useState<DossierVersion | null>(null);
  const [versions, setVersions] = useState<readonly DossierVersion[]>([]);
  const [proposals, setProposals] = useState<readonly DossierRevisionProposal[]>([]);
  const [approvalRecords, setApprovalRecords] = useState<readonly DossierApprovalRecord[]>([]);
  const [rollbackRecords, setRollbackRecords] = useState<readonly DossierRollbackRecord[]>([]);
  const [driftSummary, setDriftSummary] = useState<ActiveDossierDriftSummary | null>(null);
  const [chainCheck, setChainCheck] = useState<DossierVersionChainVerificationResult | null>(null);
  const [rollbackPreview, setRollbackPreview] = useState<DossierRollbackPreview | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  const refreshLifecycleState = async () => {
    const [actRes, listRes, propRes, auditRes, driftRes, chainRes] = await Promise.all([
      getActiveDossierVersion(companyId),
      listDossierVersions(companyId),
      listDossierProposals(companyId),
      getDossierAuditHistory(companyId),
      detectActiveDossierDrift(ckState, companyId, { primaryCompanyName: companyName }),
      verifyDossierVersionChain(companyId),
    ]);
    if (actRes.ok) setActiveVersion(actRes.data.activeVersion);
    if (listRes.ok) setVersions(listRes.data.versions);
    if (propRes.ok) setProposals(propRes.data);
    if (auditRes.ok) {
      setApprovalRecords(auditRes.data.approvalRecords);
      setRollbackRecords(auditRes.data.rollbackRecords);
    }
    if (driftRes.ok) setDriftSummary(driftRes.data);
    if (chainRes.ok) setChainCheck(chainRes.data);
  };

  // Read-only Fact Pack + persisted lifecycle state inspection (0 Gemini calls, 0 writes on read)
  useEffect(() => {
    let active = true;
    setPreview(null);
    setSelectedCitation(null);
    setGenError(null);
    setShowQuarantineDrawer(false);
    setRollbackPreview(null);
    buildCompanyDossierFactPacks(ckState, companyId, { primaryCompanyName: companyName })
      .then((root) => {
        if (active) setFactPackSummary(root);
      })
      .catch((err) => {
        if (active) setGenError(err instanceof Error ? err.message : String(err));
      });
    refreshLifecycleState().catch(() => {});
    return () => {
      active = false;
    };
  }, [ckState, companyId, companyName]);

  const handleCreateProposal = async (useGemini: boolean) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await createDossierRevisionProposal({
        ckState,
        companyId,
        primaryCompanyName: companyName,
        useGemini,
        aiSettings,
      });
      if (!res.ok) {
        setGenError(`[${res.error.code}] ${res.error.message}`);
      } else {
        await refreshLifecycleState();
        setLifecycleTab('proposals');
      }
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleApproveProposal = async (proposalId: string, reviewerLabel: string, reviewNote: string) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await approveDossierProposal({
        companyId,
        proposalId,
        ckState,
        reviewedBy: reviewerLabel,
        reviewNote,
      });
      if (!res.ok) setGenError(`[${res.error.code}] ${res.error.message}`);
      await refreshLifecycleState();
      if (res.ok) setLifecycleTab('reader');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleRejectProposal = async (proposalId: string, reviewerLabel: string, reviewNote: string) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await rejectDossierProposal({ companyId, proposalId, reviewedBy: reviewerLabel, reviewNote });
      if (!res.ok) setGenError(`[${res.error.code}] ${res.error.message}`);
      await refreshLifecycleState();
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleDeferProposal = async (proposalId: string, reviewerLabel: string, reviewNote: string) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await deferDossierProposal({ companyId, proposalId, reviewedBy: reviewerLabel, reviewNote });
      if (!res.ok) setGenError(`[${res.error.code}] ${res.error.message}`);
      await refreshLifecycleState();
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handlePreviewRollback = async (targetVersionId: string) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await previewDossierRollback({ companyId, targetVersionId, ckState });
      if (!res.ok) setGenError(`[${res.error.code}] ${res.error.message}`);
      else setRollbackPreview(res.data);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleExecuteRollback = async (targetVersionId: string, reason: string) => {
    setLifecycleBusy(true);
    setGenError(null);
    try {
      const res = await executeDossierRollback({ companyId, targetVersionId, ckState, reason });
      if (!res.ok) setGenError(`[${res.error.code}] ${res.error.message}`);
      else {
        setRollbackPreview(null);
        await refreshLifecycleState();
        setLifecycleTab('reader');
      }
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleGenerate = async (offlineOnly: boolean) => {
    setGenerating(true);
    setGenError(null);
    setProgress(null);
    setSelectedCitation(null);
    try {
      const res = await synthesizeCompanyDossierPreview(ckState, companyId, {
        primaryCompanyName: companyName,
        aiSettings,
        language: 'id',
        forceDeterministicOffline: offlineOnly,
        onProgress: (ev) => setProgress(ev),
      });
      setPreview(res);
      const firstNonEmpty = res.orderedSectionKeys.find((k) => !res.sections[k].isEmpty) || 'company_overview';
      setActiveSectionKey(firstNonEmpty);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
      setProgress(null);
    }
  };

  // Adapt persisted activeVersion into reader-compatible shape when no ephemeral preview is active
  const activeVersionAsPreview = useMemo<CompanyDossierPreview | null>(() => {
    if (!activeVersion || !factPackSummary) return null;
    const sections = {} as CompanyDossierPreview['sections'];
    let verifiedCount = 0;
    let needsReviewCount = 0;
    let conflictingCount = 0;
    let historicalCount = 0;
    let inferenceCount = 0;
    let unknownSectionCount = 0;

    for (const k of DOSSIER_SECTION_ORDER) {
      const s = activeVersion.sections[k];
      if (s.isEmpty) unknownSectionCount += 1;
      for (const c of s.acceptedClaims) {
        if (c.trustLevel === 'verified') verifiedCount += 1;
        else if (c.trustLevel === 'needs_review') needsReviewCount += 1;
        else if (c.trustLevel === 'conflicting') conflictingCount += 1;
        else if (c.trustLevel === 'historical') historicalCount += 1;
        else if (c.trustLevel === 'inference') inferenceCount += 1;
      }
      sections[k] = {
        sectionKey: k,
        sectionTitle: s.sectionTitle,
        sectionInputHash: s.sectionInputHash,
        allowedClaimScopes: [...s.allowedClaimScopes],
        generationMode: s.generationMode,
        latencyMs: 0,
        acceptedClaims: [...s.acceptedClaims],
        quarantinedClaims: [],
        activeConflicts: [...s.activeConflicts],
        missingSignals: [...s.missingSignals],
        isEmpty: s.isEmpty,
      };
    }

    return {
      previewId: `active-${activeVersion.dossierVersionId}`,
      language: 'id',
      companyId: activeVersion.companyId,
      primaryCompanyName: activeVersion.primaryCompanyName,
      status: 'preview_not_persisted',
      overallGenerationMode:
        activeVersion.reproducibility.modelId === 'gemini-2.5-flash'
          ? 'gemini_editorial'
          : 'deterministic_offline',
      orderedSectionKeys: [...DOSSIER_SECTION_ORDER],
      sections,
      factPackRoot: factPackSummary,
      reproducibility: activeVersion.reproducibility,
      counts: {
        totalSections: 13,
        totalEvidenceRecords: activeVersion.reproducibility.sourceRecordIds.length,
        verifiedCount,
        needsReviewCount,
        conflictingCount,
        historicalCount,
        inferenceCount,
        unknownSectionCount,
        quarantinedCount: 0,
      },
      telemetry: { requestCount: 0, successCount: 0, fallbackCount: 0, failureCount: 0, skippedEmptyCount: unknownSectionCount, totalLatencyMs: 0, tokenUsage: {} },
    };
  }, [activeVersion, factPackSummary]);

  const effectiveReaderDoc = preview || activeVersionAsPreview;

  const selectedRecordMeta = useMemo(() => {
    if (!selectedCitation || !effectiveReaderDoc) return null;
    const secPack = effectiveReaderDoc.factPackRoot.sections[selectedCitation.sectionKey];
    return secPack.records.find((r) => r.recordId === selectedCitation.citation.recordId) || null;
  }, [selectedCitation, effectiveReaderDoc]);

  const allQuarantined = useMemo(() => {
    if (!effectiveReaderDoc) return [];
    return effectiveReaderDoc.orderedSectionKeys.flatMap((k) =>
      effectiveReaderDoc.sections[k].quarantinedClaims.map((q) => ({ sectionKey: k, sectionTitle: effectiveReaderDoc.sections[k].sectionTitle, item: q })),
    );
  }, [effectiveReaderDoc]);

  const nonEmptyPackCount = useMemo(() => {
    if (!factPackSummary) return 0;
    return factPackSummary.orderedSectionKeys.filter((k) => !factPackSummary.sections[k].isEmpty).length;
  }, [factPackSummary]);

  const sectionsToRender: DossierSectionKey[] = useMemo(() => {
    if (!effectiveReaderDoc) return [];
    return showAllSections ? effectiveReaderDoc.orderedSectionKeys : [activeSectionKey];
  }, [effectiveReaderDoc, showAllSections, activeSectionKey]);

  const modeLabel = (mode: CompanyDossierPreview['overallGenerationMode']) => {
    if (mode === 'gemini_editorial') return tr('Gemini 2.5 Flash Editorial (Validated)', 'Editorial Gemini 2.5 Flash (Tervalidasi)');
    if (mode === 'partial_gemini_with_fallback') return tr('Partial Gemini + Deterministic Fallback', 'Parsial Gemini + Fallback Deterministik');
    return tr('Deterministic Offline Draft', 'Draft Deterministik Offline');
  };

  return (
    <div
      data-testid="ck-company-dossier"
      style={{
        background: C.offWhite,
        border: `1px solid ${C.border}`,
        borderRadius: 14,
        overflow: 'hidden',
        color: C.charcoal,
      }}
    >
      {/* A. Dossier Overview Header */}
      <div
        style={{
          padding: '16px 20px',
          background: C.paper,
          borderBottom: `1px solid ${C.border}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <CompanyLogo
              companyId={companyId}
              companyName={companyName}
              logoUpdatedAt={logoUpdatedAt}
              size="md"
              variant="square"
            />
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: C.navy,
                background: C.navySoft,
                padding: '3px 8px',
                borderRadius: 6,
              }}
            >
              {tr('Company Dossier', 'Dossier Perusahaan')}
            </span>
            <span style={{ fontSize: 15, fontWeight: 700 }}>{companyName}</span>
            <span
              data-testid={activeVersion && !preview ? 'dossier-active-version-badge' : 'dossier-preview-status-badge'}
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: activeVersion && !preview ? C.tealText : C.amberText,
                background: activeVersion && !preview ? C.tealBg : C.amberBg,
                border: `1px solid ${activeVersion && !preview ? C.tealText : C.amberBorder}`,
                padding: '2px 8px',
                borderRadius: 6,
              }}
            >
              {activeVersion && !preview
                ? tr(`Active Approved v${activeVersion.versionNumber}`, `Aktif Disetujui v${activeVersion.versionNumber}`)
                : tr('Preview / Draft — Not Persisted', 'Pratinjau / Draft — Belum Disimpan Permanen')}
            </span>
          </div>

          {/* Lifecycle Sub-Navigation */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {([
              { id: 'reader', label: activeVersion ? tr(`Active Dossier (v${activeVersion.versionNumber})`, `Dossier Aktif (v${activeVersion.versionNumber})`) : tr('Dossier Reader', 'Pembaca Dossier') },
              { id: 'proposals', label: tr(`Proposals (${proposals.length})`, `Proposal (${proposals.length})`) },
              { id: 'history', label: tr(`Versions (${versions.length})`, `Versi (${versions.length})`) },
              { id: 'audit', label: tr(`Audit (${approvalRecords.length + rollbackRecords.length})`, `Audit (${approvalRecords.length + rollbackRecords.length})`) },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className="btn sm"
                data-testid={`dossier-subtab-${tab.id}`}
                onClick={() => setLifecycleTab(tab.id)}
                style={{
                  background: lifecycleTab === tab.id ? C.navy : C.paper,
                  color: lifecycleTab === tab.id ? '#FFFFFF' : C.darkGrey,
                  borderColor: lifecycleTab === tab.id ? C.navy : C.border,
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn sm"
              data-testid="dossier-generate-gemini"
              disabled={generating}
              style={{ background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
              onClick={() => handleGenerate(false)}
            >
              {generating
                ? tr('Generating…', 'Menyusun…')
                : tr('Generate with Gemini 2.5 Flash', 'Susun dengan Gemini 2.5 Flash')}
            </button>
            <button
              type="button"
              className="btn sm"
              data-testid="dossier-generate-offline"
              disabled={generating}
              onClick={() => handleGenerate(true)}
            >
              {tr('Deterministic Draft (Offline)', 'Draft Deterministik (Offline)')}
            </button>
            {preview && (
              <button
                type="button"
                className="btn sm"
                data-testid="dossier-toggle-all-sections"
                onClick={() => setShowAllSections((v) => !v)}
              >
                {showAllSections ? tr('Single Section View', 'Mode Per Bagian') : tr('Read All 13 Sections', 'Baca Utuh 13 Bagian')}
              </button>
            )}
            {preview && (
              <button
                type="button"
                className="btn sm"
                data-testid="dossier-toggle-quarantine"
                style={allQuarantined.length > 0 ? { color: C.redText, borderColor: C.redBorder, background: C.redBg } : undefined}
                onClick={() => setShowQuarantineDrawer((v) => !v)}
              >
                {tr(`Quarantined (${allQuarantined.length})`, `Karantina (${allQuarantined.length})`)}
              </button>
            )}
          </div>
        </div>

        {/* Fact Pack Readiness or Preview Summary Bar */}
        {preview ? (
          <div
            data-testid="dossier-overview-metrics"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: 12,
              color: C.darkGrey,
              padding: '8px 12px',
              borderRadius: 8,
              background: C.offWhite,
              border: `1px solid ${C.border}`,
            }}
          >
            <span><b>{tr('Mode', 'Mode')}:</b> <span data-testid="dossier-generation-mode">{modeLabel(preview.overallGenerationMode)}</span></span>
            <span>· <b>{preview.counts.totalSections}</b> {tr('sections', 'bagian')}</span>
            <span>· <b>{preview.counts.totalEvidenceRecords}</b> {tr('records', 'rekaman')}</span>
            <span>· <b style={{ color: C.tealText }}>{preview.counts.verifiedCount}</b> Verified</span>
            <span>· <b style={{ color: C.amberText }}>{preview.counts.needsReviewCount}</b> Needs Review</span>
            <span>· <b style={{ color: C.redText }}>{preview.counts.conflictingCount}</b> Conflicting</span>
            <span>· <b>{preview.counts.historicalCount}</b> Historical</span>
            <span>· <b style={{ color: C.indigoText }}>{preview.counts.inferenceCount}</b> Inference</span>
            <span>· <b>{preview.counts.unknownSectionCount}</b> Unknown</span>
            <span>· <b style={{ color: C.redText }}>{preview.counts.quarantinedCount}</b> Quarantined</span>
            <span style={{ color: C.muted }}>
              · API: {preview.telemetry.requestCount} req ({preview.telemetry.successCount} ok, {preview.telemetry.fallbackCount} fallback, {preview.telemetry.totalLatencyMs}ms)
            </span>
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: C.darkGrey, padding: '8px 12px', borderRadius: 8, background: C.offWhite, border: `1px solid ${C.border}` }}>
            {factPackSummary ? (
              <>
                <b>{tr('Fact Pack Ready', 'Fact Pack Siap')}:</b> {factPackSummary.totalUniqueRecords}{' '}
                {tr('authoritative record(s) across', 'rekaman otoritatif pada')} {nonEmptyPackCount}/13{' '}
                {tr('populated sections', 'bagian terisi')} ({13 - nonEmptyPackCount} {tr('empty sections will be marked Unknown with 0 Gemini calls', 'bagian kosong akan ditandai Unknown dengan 0 panggilan Gemini')}).{' '}
                {tr('Click Generate above to synthesize a preview.', 'Klik tombol Susun di atas untuk memulai pratinjau.')}
              </>
            ) : (
              tr('Inspecting Fact Pack availability…', 'Memeriksa ketersediaan Fact Pack…')
            )}
          </div>
        )}

        {generating && progress && (
          <div data-testid="dossier-progress-bar" style={{ fontSize: 12, color: C.navy, background: C.navySoft, padding: '7px 12px', borderRadius: 7 }}>
            [{progress.index}/{progress.total}] <b>{progress.sectionTitle}</b> — {progress.stage}
            {progress.detail ? ` · ${progress.detail}` : ''}
          </div>
        )}

        {activeVersion && driftSummary?.hasChanges && (
          <div
            data-testid="dossier-drift-banner"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 8,
              background: C.amberBg,
              border: `1px solid ${C.amberBorder}`,
              color: C.amberText,
              fontSize: 12,
            }}
          >
            <span>
              <b>{tr('Source Drift Detected:', 'Perubahan Bukti Sumber Terdeteksi:')}</b>{' '}
              {driftSummary.changedSections.length}{' '}
              {tr('section(s) changed since active v', 'bagian berubah sejak versi aktif v')}
              {activeVersion.versionNumber}.{' '}
              {tr('Active dossier is NOT modified automatically.', 'Dossier aktif TIDAK diubah secara otomatis.')}
            </span>
            <button
              type="button"
              className="btn sm"
              data-testid="dossier-drift-create-proposal-btn"
              disabled={lifecycleBusy}
              onClick={() => handleCreateProposal(false)}
              style={{ background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
            >
              {tr('Create Incremental Revision Proposal', 'Buat Proposal Revisi Inkremental')}
            </button>
          </div>
        )}

        {genError && (
          <div style={{ fontSize: 12.5, color: C.redText, background: C.redBg, border: `1px solid ${C.redBorder}`, padding: '8px 12px', borderRadius: 7 }}>
            {genError}
          </div>
        )}
      </div>

      {/* Lifecycle Sub-Views (Proposals & Diff / Version History & Rollback / Audit) */}
      {lifecycleTab === 'proposals' && (
        <DossierProposalsDiffView
          proposals={proposals}
          activeVersionId={activeVersion?.dossierVersionId ?? null}
          busy={lifecycleBusy}
          onCreateProposal={handleCreateProposal}
          onApprove={handleApproveProposal}
          onReject={handleRejectProposal}
          onDefer={handleDeferProposal}
          tr={tr}
        />
      )}

      {lifecycleTab === 'history' && (
        <DossierVersionHistoryView
          versions={versions}
          activeVersionId={activeVersion?.dossierVersionId ?? null}
          chainCheck={chainCheck}
          rollbackPreview={rollbackPreview}
          busy={lifecycleBusy}
          onPreviewRollback={handlePreviewRollback}
          onExecuteRollback={handleExecuteRollback}
          onCancelRollbackPreview={() => setRollbackPreview(null)}
          tr={tr}
        />
      )}

      {lifecycleTab === 'audit' && (
        <DossierAuditHistoryView
          approvalRecords={approvalRecords}
          rollbackRecords={rollbackRecords}
          tr={tr}
        />
      )}

      {/* Quarantined Claims Inspector Drawer (Clearly Separated from Accepted Content) */}
      {lifecycleTab === 'reader' && effectiveReaderDoc && showQuarantineDrawer && (
        <div
          data-testid="dossier-quarantine-inspector"
          style={{
            padding: '14px 20px',
            background: C.redBg,
            borderBottom: `1px solid ${C.redBorder}`,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <b style={{ fontSize: 13, color: C.redText }}>
              {tr('Quarantined / Rejected Claims Inspector (Excluded from Accepted Dossier)', 'Inspektor Klaim Dikarantina / Ditolak (Tidak Masuk Konten Dossier)')} ({allQuarantined.length})
            </b>
            <button type="button" className="btn sm" onClick={() => setShowQuarantineDrawer(false)}>
              {tr('Close', 'Tutup')}
            </button>
          </div>
          {allQuarantined.length === 0 ? (
            <div style={{ fontSize: 12.5, color: C.darkGrey }}>
              {tr('Zero claims were quarantined or rejected by the D3.3a Two-Layer Validator.', 'Tidak ada klaim yang dikarantina atau ditolak oleh Two-Layer Validator D3.3a.')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {allQuarantined.map(({ sectionTitle, item }, idx) => (
                <div key={idx} style={{ padding: 10, borderRadius: 8, background: C.paper, border: `1px solid ${C.redBorder}`, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: C.redText }}>
                    [{sectionTitle}] {item.claimId} · Status: Quarantined (Human Review Required)
                  </div>
                  <div style={{ marginTop: 4, color: C.charcoal }}>{item.originalClaim.text}</div>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0, color: C.redText }}>
                    {item.reasons.map((r, rIdx) => (
                      <li key={rIdx}>
                        <b>[{r.layer}:{r.code}]</b> {r.message}
                      </li>
                    ))}
                  </ul>
                  {item.originalClaim.citations.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: 11, color: C.muted }}>
                      Referenced records: {item.originalClaim.citations.map((c) => c.recordId).join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3-Column Editorial Body */}
      {lifecycleTab === 'reader' && (
      <div className="dossier-reader-grid">
        {/* B. Left Sidebar — 13-Section Navigation */}
        <aside
          data-testid="dossier-section-nav"
          style={{
            borderRight: `1px solid ${C.border}`,
            background: C.offWhite,
            overflowY: 'auto',
            padding: 10,
          }}
        >
          <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.muted, padding: '4px 8px 8px' }}>
            {tr('13 Dossier Sections', '13 Bagian Dossier')}
          </div>
          {DOSSIER_SECTION_ORDER.map((key, idx) => {
            const spec = DOSSIER_SECTION_SPECS[key];
            const sec = effectiveReaderDoc?.sections[key];
            const fp = factPackSummary?.sections[key];
            const isEmpty = sec ? sec.isEmpty : (fp?.isEmpty ?? true);
            const isActive = !showAllSections && activeSectionKey === key;
            const qCount = sec?.quarantinedClaims.length ?? 0;

            return (
              <button
                key={key}
                type="button"
                data-testid={`dossier-nav-${key}`}
                onClick={() => {
                  setShowAllSections(false);
                  setActiveSectionKey(key);
                }}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  textAlign: 'left',
                  padding: '7px 9px',
                  marginBottom: 2,
                  borderRadius: 7,
                  border: isActive ? `1px solid ${C.navy}` : '1px solid transparent',
                  background: isActive ? C.paper : 'transparent',
                  color: isActive ? C.navy : isEmpty ? C.muted : C.charcoal,
                  fontWeight: isActive ? 700 : isEmpty ? 400 : 500,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <span style={{ lineHeight: 1.3 }}>
                  {String(idx + 1).padStart(2, '0')}. {spec.title}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  {qCount > 0 && (
                    <span style={{ fontSize: 10, fontWeight: 700, color: C.redText, background: C.redBg, padding: '1px 5px', borderRadius: 6 }}>
                      !{qCount}
                    </span>
                  )}
                  <span
                    style={{
                      fontSize: 10,
                      padding: '1px 5px',
                      borderRadius: 8,
                      background: isEmpty ? 'transparent' : sec?.generationMode === 'gemini_validated' ? C.navySoft : '#EFECE6',
                      color: isEmpty ? '#6B7280' : sec?.generationMode === 'gemini_validated' ? C.navy : C.darkGrey,
                    }}
                  >
                    {isEmpty ? '○' : sec ? (sec.generationMode === 'gemini_validated' ? 'AI' : 'Det') : (fp?.records.length ?? 0)}
                  </span>
                </span>
              </button>
            );
          })}
        </aside>

        {/* C. Center — Editorial Dossier Reader */}
        <main
          data-testid="dossier-reader-main"
          style={{
            background: C.paper,
            overflowY: 'auto',
            padding: '22px 28px',
          }}
        >
          {!effectiveReaderDoc ? (
            <div style={{ maxWidth: 620, margin: '48px auto', textAlign: 'center', color: C.darkGrey }}>
              <h3 style={{ margin: '0 0 8px', fontSize: 18, color: C.charcoal }}>
                {tr('Company Dossier Preview', 'Pratinjau Dossier Perusahaan')}
              </h3>
              <p style={{ margin: '0 0 16px', fontSize: 13.5, lineHeight: 1.6, color: C.muted }}>
                {tr(
                  'Dossier generation is strictly user-triggered. Choose "Generate with Gemini 2.5 Flash" for validated editorial synthesis or "Deterministic Draft (Offline)" to inspect evidence-backed sections without API calls.',
                  'Penyusunan dossier hanya berjalan atas perintah eksplisit Anda. Pilih "Susun dengan Gemini 2.5 Flash" untuk narasi editorial tervalidasi, atau "Draft Deterministik (Offline)" untuk membaca struktur berbasis bukti tanpa panggilan API.',
                )}
              </p>
            </div>
          ) : (
            <div style={{ maxWidth: 740, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 28 }}>
              {sectionsToRender.map((secKey) => {
                const sec = effectiveReaderDoc.sections[secKey];
                const secNum = DOSSIER_SECTION_ORDER.indexOf(secKey) + 1;
                return (
                  <article key={secKey} data-testid={`dossier-section-${secKey}`}>
                    <div style={{ borderBottom: `1px solid ${C.border}`, paddingBottom: 8, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
                      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: C.navy }}>
                        {String(secNum).padStart(2, '0')}. {sec.sectionTitle}
                      </h2>
                      <span
                        data-testid={`dossier-sec-mode-${secKey}`}
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 7px',
                          borderRadius: 5,
                          background: sec.generationMode === 'gemini_validated' ? C.navySoft : '#F3F4F6',
                          color: sec.generationMode === 'gemini_validated' ? C.navy : C.darkGrey,
                        }}
                      >
                        {sec.generationMode === 'gemini_validated'
                          ? 'Gemini 2.5 Flash · Validated'
                          : sec.generationMode === 'deterministic_empty'
                            ? 'Empty · Unknown'
                            : 'Deterministic Fallback'}
                      </span>
                    </div>

                    {sec.fallbackReason && (
                      <div style={{ marginBottom: 12, padding: '8px 11px', borderRadius: 8, background: C.amberBg, border: `1px solid ${C.amberBorder}`, fontSize: 12, color: C.amberText }}>
                        <b>{tr('Deterministic Fallback Active', 'Fallback Deterministik Aktif')}:</b> {sec.fallbackReason}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {sec.acceptedClaims.map((claim) => {
                        const tb = trustBadgeStyle(claim.trustLevel);
                        const isExternal = claim.claimScope !== 'internal_primary';
                        return (
                          <div
                            key={claim.claimId}
                            data-testid={`dossier-claim-${claim.claimId}`}
                            style={{
                              padding: claim.trustLevel === 'conflicting' ? '12px 14px' : '10px 12px',
                              borderRadius: 9,
                              background:
                                claim.trustLevel === 'conflicting'
                                  ? C.redBg
                                  : claim.trustLevel === 'unknown'
                                    ? C.offWhite
                                    : C.paper,
                              border:
                                claim.trustLevel === 'conflicting'
                                  ? `1px solid ${C.redBorder}`
                                  : `1px solid ${C.border}`,
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center', marginBottom: 6 }}>
                              <span
                                data-testid={`claim-trust-${claim.trustLevel}`}
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  padding: '1px 7px',
                                  borderRadius: 4,
                                  background: tb.bg,
                                  color: tb.color,
                                  border: tb.border,
                                }}
                              >
                                {tb.label}
                              </span>
                              {isExternal && (
                                <span
                                  data-testid="claim-external-badge"
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    padding: '1px 7px',
                                    borderRadius: 4,
                                    background: C.navySoft,
                                    color: C.navy,
                                  }}
                                >
                                  External Context · {claim.claimScope}
                                </span>
                              )}
                              {claim.requiresHumanReview && (
                                <span style={{ fontSize: 10.5, fontWeight: 600, color: C.amberText }}>
                                  · {tr('Human review required', 'Perlu tinjauan manusia')}
                                </span>
                              )}
                            </div>

                            <p
                              style={{
                                margin: 0,
                                fontSize: 14,
                                lineHeight: 1.7,
                                color: claim.trustLevel === 'unknown' ? C.muted : C.charcoal,
                                fontStyle: claim.trustLevel === 'unknown' ? 'italic' : 'normal',
                              }}
                            >
                              {claim.text}
                            </p>

                            {claim.citations.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                                {claim.citations.map((cit, cIdx) => {
                                  const isSel =
                                    selectedCitation?.claim.claimId === claim.claimId &&
                                    selectedCitation?.citation.recordId === cit.recordId;
                                  return (
                                    <button
                                      key={`${cit.recordId}-${cIdx}`}
                                      type="button"
                                      data-testid={`dossier-cit-${claim.claimId}-${cIdx}`}
                                      onClick={() => setSelectedCitation({ claim, citation: cit, sectionKey: secKey })}
                                      style={{
                                        fontSize: 11,
                                        fontWeight: 600,
                                        padding: '2px 8px',
                                        borderRadius: 6,
                                        border: `1px solid ${isSel ? C.navy : '#CBD5E1'}`,
                                        background: isSel ? C.navy : C.offWhite,
                                        color: isSel ? '#FFFFFF' : C.navy,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      [{cIdx + 1}] {cit.documentName || cit.recordId}
                                      {cit.sourceLocation ? ` · ${cit.sourceLocation}` : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </main>

        {/* D. Right Sidebar — Evidence & Citation Inspector */}
        <aside
          data-testid="dossier-citation-inspector"
          style={{
            borderLeft: `1px solid ${C.border}`,
            background: C.offWhite,
            overflowY: 'auto',
            padding: 16,
          }}
        >
          <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.navy, marginBottom: 8 }}>
            {tr('Evidence & Citation Inspector', 'Inspektor Bukti & Sitasi')}
          </div>

          {!selectedCitation ? (
            <div style={{ fontSize: 12.5, color: C.muted, lineHeight: 1.55 }}>
              {tr(
                'Click any citation chip in the dossier to inspect its authoritative record, provenance, scope, validation details, and jump directly to the D3.1 Document Reader.',
                'Klik chip sitasi mana pun pada dossier untuk memeriksa record otoritatif, provenance, scope, hasil validasi, dan membuka D3.1 Document Reader.',
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12 }}>
              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}` }}>
                <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 4 }}>{tr('Claim Text', 'Teks Klaim')}</div>
                <div style={{ color: C.darkGrey, lineHeight: 1.5 }}>{selectedCitation.claim.text}</div>
              </div>

              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, display: 'grid', gap: 4, color: C.darkGrey }}>
                <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 2 }}>{tr('Authoritative Record', 'Rekaman Otoritatif')}</div>
                <div><b>Record ID:</b> {selectedCitation.citation.recordId}</div>
                {selectedRecordMeta && <div><b>Type:</b> {selectedRecordMeta.entityType}</div>}
                <div><b>Subject Company:</b> {selectedRecordMeta?.subjectCompanyName || selectedCitation.claim.subjectCompanyName}</div>
                {selectedRecordMeta && <div><b>Entity Role / Scope:</b> {selectedRecordMeta.entityRole} / {selectedRecordMeta.dataScope}</div>}
                <div><b>Claim Scope:</b> {selectedCitation.claim.claimScope}</div>
                <div><b>Verification Status:</b> {selectedRecordMeta?.verificationStatus || selectedCitation.citation.verificationStatus || '—'}</div>
                <div><b>Trust Level:</b> {selectedCitation.claim.trustLevel}</div>
              </div>

              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, display: 'grid', gap: 5, color: C.darkGrey }}>
                <div style={{ fontWeight: 700, color: C.charcoal }}>{tr('Source & Provenance', 'Sumber & Provenance')}</div>
                <div><b>Document:</b> {selectedCitation.citation.documentName || tr('Manual / Unavailable', 'Manual / Tidak Tersedia')}</div>
                <div><b>Location:</b> {selectedCitation.citation.sourceLocation || tr('Not precisely specified', 'Tidak disebutkan secara presisi')}</div>
                {selectedCitation.citation.citedFieldPaths?.length ? (
                  <div><b>Cited Field Paths:</b> {selectedCitation.citation.citedFieldPaths.join(', ')}</div>
                ) : null}
                {selectedCitation.citation.sourceExcerpt && (
                  <div style={{ fontStyle: 'italic', color: C.muted, padding: '6px 8px', background: C.offWhite, borderRadius: 6 }}>
                    “{selectedCitation.citation.sourceExcerpt}”
                  </div>
                )}

                {selectedCitation.citation.documentId && selectedRecordMeta?.provenance.documentAvailability === 'available' ? (
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="dossier-open-in-reader"
                    style={{ marginTop: 4, background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
                    onClick={() =>
                      onOpenSourceInReader(
                        selectedCitation.citation.documentId!,
                        selectedCitation.citation.sourceLocation,
                        selectedCitation.citation.sourceExcerpt,
                      )
                    }
                  >
                    {tr('Open Source in Document Reader ↗', 'Buka Sumber di Document Reader ↗')}
                  </button>
                ) : (
                  <div style={{ fontSize: 11.5, color: C.amberText }}>
                    {tr('Original source document is unavailable or manual entry.', 'Dokumen sumber tidak tersedia atau merupakan input manual.')}
                  </div>
                )}
              </div>

              {selectedCitation.claim.validationIssues.length > 0 && (
                <div style={{ padding: 11, borderRadius: 9, background: C.amberBg, border: `1px solid ${C.amberBorder}`, color: C.amberText }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{tr('Validation Notes', 'Catatan Validasi')}</div>
                  <ul style={{ margin: '0 0 0 16px', padding: 0 }}>
                    {selectedCitation.claim.validationIssues.map((vi, idx) => (
                      <li key={idx}><b>[{vi.code}]</b> {vi.message}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
      )}
    </div>
  );
};
