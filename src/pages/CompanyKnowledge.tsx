/**
 * Company Knowledge — Document Upload, Learning & Verification UI
 *
 * Strictly local-first, reusable, and domain-isolated:
 * - Supports PDF, DOCX, XLSX, TXT, MD, CSV local extraction + Gemini semantic structuring.
 * - Preserves original uploaded documents for safe reprocessing and full provenance traceability.
 * - Enforces explicit user verification (AI never auto-promotes records to Verified).
 * - Separated cleanly from Professional Knowledge Library v2.0.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, useT, useWorkspace } from '../store';
import { resolveAiSettings } from '../ai/service';
import { Badge, Card, Empty, PageHeader, Stat } from '../ui';
import {
  archiveCompanyDocumentSafe,
  countCompanyRecords,
  detectCircularApprovalStepIndices,
  detectCompanyConflicts,
  detectCompanyKnowledgeConflicts,
  detectOverlappingGovernanceIds,
  emptyCompanyKnowledgeState,
  getCompanyScopedKnowledge,
  getRecordsByDocumentId,
  hasCircularApprovalWorkflow,
  ingestCompanyDocument,
  isInternalPrimaryRecord,
  loadCompanyKnowledgeState,
  queryOrganizationalGraph,
  recordConflictGovernanceDecision,
  reprocessCompanyDocument,
  resolveKnowledgeUpdateCandidate,
  resolveMemberActiveAssignments,
  resolvePositionReportsTo,
  saveCompanyKnowledgeState,
  updateCompanyRecordStatus,
  type AnyCompanyKnowledgeEntity,
  type CompanyConflictCategory,
  type CompanyConflictStatus,
  type CompanyDocument,
  type CompanyEntityType,
  type CompanyKnowledgeState,
  type CompanyVerificationStatus,
  type DocumentLearningResult,
  type DocumentProgressUpdate,
  type KnowledgeUpdateCandidate,
} from '../ai/companyKnowledge';
import {
  DocumentReaderPanel,
  type DocumentReaderJumpTarget,
} from '../ai/companyKnowledge/DocumentReaderPanel';
import { ExtractedKnowledgeExplorer } from '../ai/companyKnowledge/ExtractedKnowledgeExplorer';
import { CompanyDossierPanel } from '../ai/companyKnowledge/CompanyDossierPanel';
import { CompanyLogo } from '../components/CompanyLogo';
import { CompanyBrandingCard } from '../components/CompanyBrandingCard';

type SectionKey =
  | 'overview'
  | 'dossier'
  | 'documents'
  | 'extracted_explorer'
  | 'profile'
  | 'organization'
  | 'governance'
  | 'explorer'
  | 'conflicts'
  | 'brands'
  | 'products'
  | 'customers'
  | 'strategy'
  | 'performance'
  | 'findings';

interface SectionDef {
  key: SectionKey;
  labelEn: string;
  labelId: string;
}

const SECTIONS: SectionDef[] = [
  { key: 'overview', labelEn: 'Overview', labelId: 'Overview' },
  { key: 'dossier', labelEn: 'Company Dossier', labelId: 'Dossier Perusahaan' },
  { key: 'documents', labelEn: 'Documents & Upload', labelId: 'Dokumen & Upload' },
  { key: 'extracted_explorer', labelEn: 'Extracted Explorer', labelId: 'Penjelajah Ekstraksi' },
  { key: 'profile', labelEn: 'Company Profile', labelId: 'Profil Perusahaan' },
  { key: 'organization', labelEn: 'Organization & People', labelId: 'Organisasi & Tim' },
  { key: 'governance', labelEn: 'SOPs & Policies', labelId: 'SOP & Kebijakan' },
  { key: 'explorer', labelEn: 'Org Explorer', labelId: 'Penjelajah Organisasi' },
  { key: 'conflicts', labelEn: 'Conflict Center', labelId: 'Pusat Konflik' },
  { key: 'brands', labelEn: 'Brands', labelId: 'Brand' },
  { key: 'products', labelEn: 'Products & Services', labelId: 'Produk & Layanan' },
  { key: 'customers', labelEn: 'Customers & Market', labelId: 'Pelanggan & Pasar' },
  { key: 'strategy', labelEn: 'Objectives & Strategy', labelId: 'Tujuan & Strategi' },
  { key: 'performance', labelEn: 'Metrics & Performance', labelId: 'Metrik & Performa' },
  { key: 'findings', labelEn: 'Findings, Ideas & Gaps', labelId: 'Temuan, Ide & Kekurangan Data' },
];

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function statusTone(st: CompanyVerificationStatus): 'teal' | 'amber' | 'blue' | 'grey' {
  if (st === 'verified') return 'teal';
  if (st === 'needs_review') return 'amber';
  if (st === 'proposed') return 'blue';
  return 'grey';
}

function statusLabel(st: CompanyVerificationStatus, tr: (en: string, id: string) => string): string {
  if (st === 'verified') return tr('Verified', 'Terverifikasi');
  if (st === 'needs_review') return tr('Needs Review', 'Perlu Ditinjau');
  if (st === 'proposed') return tr('Proposed', 'Diusulkan');
  if (st === 'superseded') return tr('Superseded (Historical)', 'Digantikan (Historis)');
  return tr('Archived', 'Diarsipkan');
}

function temporalRelationLabel(
  rel: KnowledgeUpdateCandidate['temporalRelation'],
  tr: (en: string, id: string) => string,
): { label: string; tone: 'teal' | 'amber' | 'blue' | 'grey' } {
  if (rel === 'newer') return { label: tr('Newer Document', 'Dokumen Lebih Baru'), tone: 'blue' };
  if (rel === 'older') return { label: tr('Older Document', 'Dokumen Lebih Lama'), tone: 'amber' };
  if (rel === 'same_date') return { label: tr('Same Effective Period', 'Periode Efektif Sama'), tone: 'amber' };
  return { label: tr('Effective Date Unknown', 'Tanggal Efektif Tidak Diketahui'), tone: 'grey' };
}

function infoClassLabel(cls?: string): string {
  if (!cls) return '';
  return cls.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function CompanyKnowledgePage() {
  const { tr } = useT();
  const { state: appState } = useStore();
  const ws = useWorkspace();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<SectionKey>('overview');
  const [ckState, setCkState] = useState<CompanyKnowledgeState>(emptyCompanyKnowledgeState);
  const [loaded, setLoaded] = useState(false);

  // Upload & processing state
  const [uploadingFile, setUploadingFile] = useState<{ name: string; type: string; size: number } | null>(null);
  const [progress, setProgress] = useState<DocumentProgressUpdate | null>(null);
  const [lastResult, setLastResult] = useState<DocumentLearningResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [readerOpenDocId, setReaderOpenDocId] = useState<string | null>(null);
  const [readerJumpTarget, setReaderJumpTarget] = useState<DocumentReaderJumpTarget | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const openDocumentInReader = (documentId: string, sourceLocation?: string, sourceExcerpt?: string) => {
    setTab('documents');
    setReaderOpenDocId(documentId);
    setReaderJumpTarget({
      documentId,
      sourceLocation,
      sourceExcerpt,
      nonce: Date.now() + Math.random(),
    });
  };

  // Phase B4: Organizational Knowledge Explorer state
  const [explorerQuery, setExplorerQuery] = useState('');
  const [explorerAsOfDate, setExplorerAsOfDate] = useState('');
  const [explorerIncludeHistorical, setExplorerIncludeHistorical] = useState(false);

  // Phase B5: Knowledge Integrity / Conflict Center state
  const [conflictCategoryFilter, setConflictCategoryFilter] = useState<CompanyConflictCategory | 'all'>('all');
  const [conflictIncludeHistorical, setConflictIncludeHistorical] = useState(false);
  const [conflictActor, setConflictActor] = useState('User');
  const [conflictNotesById, setConflictNotesById] = useState<Record<string, string>>({});
  const [conflictActionError, setConflictActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadCompanyKnowledgeState()
      .then((st) => {
        if (active) setCkState(st);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeCompanyId = ws.activeCompanyId || undefined;
  const activeCompanyName = ws.activeCompany?.name;
  const scoped = useMemo(() => getCompanyScopedKnowledge(ckState, activeCompanyId), [ckState, activeCompanyId]);
  const counts = useMemo(
    () => countCompanyRecords(ckState, activeCompanyId, { includeArchived: true }),
    [ckState, activeCompanyId],
  );
  const conflicts = useMemo(
    () => detectCompanyConflicts(ckState, activeCompanyId),
    [ckState, activeCompanyId],
  );

  const filterVisible = <T extends { status: CompanyVerificationStatus }>(items: T[]): T[] =>
    showArchived ? items : items.filter((x) => x.status !== 'archived');

  const triggerUploadPicker = () => {
    if (!activeCompanyId) return;
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file || !activeCompanyId || busy) return;
    setBusy(true);
    setTab('documents');
    setUploadingFile({ name: file.name, type: file.type || file.name.split('.').pop() || 'file', size: file.size });
    setProgress({ stage: 'validating', percent: 5, detail: tr(`Reading ${file.name}...`, `Membaca ${file.name}...`) });
    setLastResult(null);

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const aiSettings = resolveAiSettings(appState.settings.ai);
      const result = await ingestCompanyDocument({
        state: ckState,
        companyId: activeCompanyId,
        primaryCompanyName: activeCompanyName,
        fileName: file.name,
        mimeType: file.type,
        bytes,
        aiSettings,
        onProgress: (p) => setProgress(p),
        persist: true,
      });
      setCkState(result.state);
      setLastResult(result);
      if (result.document?.id) setSelectedDocId(result.document.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Upload failed');
      setProgress({ stage: 'failed', percent: 100, detail: msg });
      setLastResult({
        ok: false,
        state: ckState,
        extractedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        conflicts: [],
        warnings: [],
        errors: [msg],
      });
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleReprocess = async (doc: CompanyDocument) => {
    if (!activeCompanyId || busy) return;
    setBusy(true);
    setUploadingFile({ name: doc.fileName, type: (doc.format || 'unknown').toUpperCase(), size: doc.sizeBytes || 0 });
    setProgress({ stage: 'understanding', percent: 20, detail: tr(`Reprocessing ${doc.fileName}...`, `Memproses ulang ${doc.fileName}...`) });
    try {
      const aiSettings = resolveAiSettings(appState.settings.ai);
      const result = await reprocessCompanyDocument({
        state: ckState,
        companyId: activeCompanyId,
        primaryCompanyName: activeCompanyName,
        documentId: doc.id,
        aiSettings,
        onProgress: (p) => setProgress(p),
        persist: true,
      });
      setCkState(result.state);
      setLastResult(result);
      setSelectedDocId(doc.id);
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveDoc = async (doc: CompanyDocument) => {
    if (!activeCompanyId || busy) return;
    const res = archiveCompanyDocumentSafe(ckState, activeCompanyId, doc.id, 'User');
    await saveCompanyKnowledgeState(res.nextState);
    setCkState(res.nextState);
    if (selectedDocId === doc.id) setSelectedDocId(null);
  };

  const handleStatusChange = async (
    entityType: CompanyEntityType,
    entityId: string,
    nextStatus: CompanyVerificationStatus,
  ) => {
    if (!activeCompanyId) return;
    const next = updateCompanyRecordStatus(ckState, activeCompanyId, entityType, entityId, nextStatus, 'User');
    await saveCompanyKnowledgeState(next);
    setCkState(next);
  };

  const handleResolveCandidate = async (
    candidateId: string,
    action: 'confirm_update' | 'reject_update' | 'keep_existing' | 'defer',
  ) => {
    if (!activeCompanyId) return;
    const res = resolveKnowledgeUpdateCandidate(ckState, {
      companyId: activeCompanyId,
      candidateId,
      action,
      actorName: 'User',
    });
    if (res.ok) {
      await saveCompanyKnowledgeState(res.nextState);
      setCkState(res.nextState);
    }
  };

  const actionableUpdates = useMemo(
    () => (scoped.pendingUpdates || []).filter((u) => u.status === 'pending' || u.status === 'deferred'),
    [scoped.pendingUpdates],
  );

  const brandNameById = useMemo(
    () => new Map(scoped.brands.map((b) => [b.id, b.name])),
    [scoped.brands],
  );
  const deptNameById = useMemo(
    () => new Map(scoped.departments.map((d) => [d.id, d.name])),
    [scoped.departments],
  );
  const posTitleById = useMemo(
    () => new Map((scoped.positions || []).map((p) => [p.id, p.title])),
    [scoped.positions],
  );
  const memberNameById = useMemo(
    () => new Map(scoped.members.map((m) => [m.id, m.name])),
    [scoped.members],
  );
  const authorityTitleById = useMemo(
    () => new Map((scoped.authorityRules || []).map((a) => [a.id, a.title])),
    [scoped.authorityRules],
  );
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const overlappingSopIds = useMemo(
    () => (activeCompanyId ? detectOverlappingGovernanceIds(scoped.sops, activeCompanyId, { asOfDate: todayIso }) : new Set<string>()),
    [scoped.sops, activeCompanyId, todayIso],
  );
  const overlappingPolicyIds = useMemo(
    () => (activeCompanyId ? detectOverlappingGovernanceIds(scoped.policies, activeCompanyId, { asOfDate: todayIso }) : new Set<string>()),
    [scoped.policies, activeCompanyId, todayIso],
  );
  const explorerResult = useMemo(() => {
    if (!activeCompanyId || !explorerQuery.trim()) return null;
    return queryOrganizationalGraph(ckState, activeCompanyId, explorerQuery.trim(), {
      asOfDate: explorerAsOfDate.trim() || todayIso,
      includeHistorical: explorerIncludeHistorical,
      maxResults: 20,
    });
  }, [ckState, activeCompanyId, explorerQuery, explorerAsOfDate, explorerIncludeHistorical, todayIso]);

  const conflictReport = useMemo(() => {
    if (!activeCompanyId) return null;
    return detectCompanyKnowledgeConflicts(ckState, activeCompanyId, {
      asOfDate: todayIso,
      includeHistorical: conflictIncludeHistorical,
      categories: conflictCategoryFilter === 'all' ? undefined : [conflictCategoryFilter],
    });
  }, [ckState, activeCompanyId, todayIso, conflictIncludeHistorical, conflictCategoryFilter]);

  const handleConflictDecision = async (
    conflictId: string,
    evidenceFingerprint: string,
    nextStatus: Extract<CompanyConflictStatus, 'under_review' | 'resolved' | 'accepted_risk' | 'open'>,
  ) => {
    if (!activeCompanyId) return;
    setConflictActionError(null);
    const notes = conflictNotesById[conflictId] || '';
    const res = recordConflictGovernanceDecision(ckState, {
      companyId: activeCompanyId,
      conflictId,
      nextStatus,
      actorName: conflictActor,
      resolutionNotes: notes,
      evidenceFingerprint,
    });
    if (!res.ok) {
      setConflictActionError(res.error || 'Failed to record conflict decision');
      return;
    }
    await saveCompanyKnowledgeState(res.nextState);
    setCkState(res.nextState);
  };

  const renderRecordCard = (item: AnyCompanyKnowledgeEntity, title: string, bodyLines: string[]) => {
    const linkedBrandName =
      ('brandName' in item && item.brandName) ||
      ('brandId' in item && item.brandId ? brandNameById.get(item.brandId) : undefined);
    const isAggPerf = item.entityType === 'performance_record' && Boolean(item.isAggregate);
    const perfNature = item.entityType === 'performance_record' ? item.recordNature : undefined;
    const blocksVerifyCircular =
      item.entityType === 'approval_workflow' &&
      Boolean(item.hasCircularEscalation || hasCircularApprovalWorkflow(item.steps));
    return (
    <div key={item.id} className="subcard" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row between wrap gap" style={{ alignItems: 'flex-start' }}>
        <div className="row wrap gap" style={{ alignItems: 'center' }}>
          <b>{title}</b>
          {linkedBrandName && <Badge tone="blue">{tr('Brand', 'Brand')}: {linkedBrandName}</Badge>}
          <Badge tone={statusTone(item.status)}>{statusLabel(item.status, tr)}</Badge>
          {item.informationClass && <Badge tone="grey">{infoClassLabel(item.informationClass)}</Badge>}
          {isAggPerf && (
            <Badge tone="amber">
              {tr('Aggregate Total (Do Not Double-Count)', 'Total Gabungan (Jangan Dihitung Ganda)')}
            </Badge>
          )}
          {perfNature && !isAggPerf && (
            <Badge tone={perfNature === 'unconfirmed' ? 'amber' : 'grey'}>
              {infoClassLabel(perfNature)}
            </Badge>
          )}
          {item.isHistorical && <Badge tone="amber">{tr('Historical Fact', 'Fakta Historis')}</Badge>}
          {!isInternalPrimaryRecord(item) && (
            <Badge tone="blue">
              {item.subjectCompanyName
                ? `${tr('External Context', 'Konteks Eksternal')}: ${item.subjectCompanyName}`
                : tr('External Business Context', 'Konteks Bisnis Eksternal')}
            </Badge>
          )}
        </div>
        <div className="row gap" style={{ flexWrap: 'wrap' }}>
          {item.status !== 'verified' && (
            <button
              type="button"
              className="btn sm primary"
              data-ck-verify={item.id}
              disabled={blocksVerifyCircular}
              title={
                blocksVerifyCircular
                  ? tr(
                      'Cannot verify while circular escalation conflict is unresolved — correct the workflow first.',
                      'Tidak dapat diverifikasi selama konflik eskalasi melingkar belum diperbaiki.',
                    )
                  : undefined
              }
              onClick={() => handleStatusChange(item.entityType, item.id, 'verified')}
            >
              {tr('Verify', 'Verifikasi')}
            </button>
          )}
          {item.status !== 'needs_review' && item.status !== 'archived' && (
            <button
              type="button"
              className="btn sm"
              onClick={() => handleStatusChange(item.entityType, item.id, 'needs_review')}
            >
              {tr('Needs Review', 'Perlu Tinjau')}
            </button>
          )}
          {item.status !== 'archived' && (
            <button
              type="button"
              className="btn sm"
              onClick={() => handleStatusChange(item.entityType, item.id, 'archived')}
            >
              {tr('Archive', 'Arsipkan')}
            </button>
          )}
        </div>
      </div>

      {bodyLines.filter(Boolean).map((line, i) => (
        <p key={i} style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
          {line}
        </p>
      ))}

      {(item.documentName || item.sourceLocation || item.sourceExcerpt || item.effectiveDate || (item.history && item.history.length > 0)) && (
        <div
          style={{
            marginTop: 4,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
            fontSize: 12,
          }}
        >
          <div className="row between wrap gap" style={{ alignItems: 'center' }}>
            <div className="muted">
              <b>{tr('Source', 'Sumber')}:</b> {item.documentName || tr('Manual Entry', 'Input Manual')}
              {item.sourceLocation ? ` · ${item.sourceLocation}` : ''}
              {item.effectiveDate ? ` · ${tr('Effective', 'Efektif')}: ${item.effectiveDate}` : ''}
              {` · v${item.version || 1}`}
              {item.revisionSnapshots?.length ? ` (${item.revisionSnapshots.length} ${tr('prior snapshot(s)', 'snapshot sebelumnya')})` : ''}
              {item.history?.length ? ` · ${item.history.length} ${tr('history event(s)', 'riwayat')}` : ''}
              {item.extractedAt ? ` · ${new Date(item.extractedAt).toLocaleString()}` : ''}
            </div>
            {item.documentId && (
              <button
                type="button"
                className="btn ghost sm"
                data-testid={`click-to-source-${item.id}`}
                style={{ color: '#1B365D', borderColor: '#CBD5E1', fontSize: 11.5 }}
                onClick={() => openDocumentInReader(item.documentId!, item.sourceLocation, item.sourceExcerpt)}
              >
                {tr('Open Source ↗', 'Buka Sumber ↗')}
              </button>
            )}
          </div>
          {item.sourceExcerpt && (
            <div className="muted" style={{ marginTop: 3, fontStyle: 'italic' }}>
              “{item.sourceExcerpt}”
            </div>
          )}
        </div>
      )}
    </div>
    );
  };

  const selectedDoc = selectedDocId ? scoped.documents.find((d) => d.id === selectedDocId) : undefined;
  const selectedDocRecords = useMemo(
    () => (selectedDoc && activeCompanyId ? getRecordsByDocumentId(ckState, activeCompanyId, selectedDoc.id) : []),
    [ckState, activeCompanyId, selectedDoc],
  );

  const visibleDocs = filterVisible(scoped.documents);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.xlsx,.xls,.txt,.md,.csv"
        style={{ display: 'none' }}
        data-testid="company-knowledge-file-input"
        onChange={(e) => handleFileSelected(e.target.files?.[0])}
      />

      <PageHeader
        title={tr('Company Knowledge', 'Company Knowledge')}
        desc={tr(
          'Dedicated, company-isolated knowledge library. Upload company documents (PDF, DOCX, XLSX, TXT) to extract, review, verify, and index company-specific intelligence for Workflow Agent.',
          'Perpustakaan pengetahuan khusus perusahaan yang terisolasi per perusahaan. Unggah dokumen perusahaan (PDF, DOCX, XLSX, TXT) untuk mengekstrak, meninjau, memverifikasi, dan mengindeks kecerdasan perusahaan bagi Workflow Agent.',
        )}
        actions={
          <div className="row gap wrap" style={{ alignItems: 'center' }}>
            <Badge tone={activeCompanyId ? 'teal' : 'grey'}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {activeCompanyId && (
                  <CompanyLogo
                    companyId={activeCompanyId}
                    companyName={activeCompanyName}
                    logoUpdatedAt={ws.activeCompany?.logo?.updatedAt}
                    size="xs"
                    variant="square"
                    onDarkSurface
                  />
                )}
                <span>
                  {activeCompanyName
                    ? `${tr('Company', 'Perusahaan')}: ${activeCompanyName}`
                    : tr('No Active Company Selected', 'Belum Ada Perusahaan Aktif')}
                </span>
              </span>
            </Badge>
            <button
              type="button"
              className="btn primary"
              data-testid="upload-company-doc-btn"
              disabled={!activeCompanyId || busy}
              onClick={triggerUploadPicker}
            >
              {busy
                ? tr('Processing Document...', 'Memproses Dokumen...')
                : tr('Upload Document', 'Upload Document')}
            </button>
          </div>
        }
      />

      {!activeCompanyId && (
        <Card title={tr('Select a Company First', 'Pilih Perusahaan Terlebih Dahulu')}>
          <p className="muted" style={{ margin: 0 }}>
            {tr(
              'Please select or create a company in the top workspace selector to upload documents and store company-isolated knowledge.',
              'Silakan pilih atau buat perusahaan pada pemilih workspace di bagian atas untuk mengunggah dokumen dan menyimpan pengetahuan khusus perusahaan.',
            )}
          </p>
        </Card>
      )}

      {actionableUpdates.length > 0 && (
        <Card
          title={tr(
            `Pending Knowledge Updates (${actionableUpdates.length}) — Human Confirmation Required`,
            `Usulan Pembaruan Pengetahuan (${actionableUpdates.length}) — Perlu Konfirmasi Pengguna`,
          )}
          desc={tr(
            'Verified company records are protected from automatic overwrites. Review differences and choose whether to confirm, reject, keep existing, or defer.',
            'Catatan perusahaan yang terverifikasi dilindungi dari penimpaan otomatis. Tinjau perbedaan dan pilih untuk mengonfirmasi, menolak, mempertahankan fakta saat ini, atau menunda.',
          )}
        >
          <div className="stack" style={{ gap: 10 }}>
            {actionableUpdates.map((u) => {
              const relBadge = temporalRelationLabel(u.temporalRelation, tr);
              return (
                <div key={u.id} className="subcard" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="row between wrap gap" style={{ alignItems: 'center' }}>
                    <div className="row wrap gap" style={{ alignItems: 'center' }}>
                      <b>{u.targetTitle}</b>
                      <Badge tone={relBadge.tone}>{relBadge.label}</Badge>
                      {u.status === 'deferred' && <Badge tone="grey">{tr('Deferred', 'Ditunda')}</Badge>}
                    </div>
                    <div className="row wrap gap">
                      <button
                        type="button"
                        className="btn sm primary"
                        data-ck-confirm-update={u.id}
                        onClick={() => handleResolveCandidate(u.id, 'confirm_update')}
                      >
                        {tr('Confirm Update', 'Konfirmasi Pembaruan')}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        data-ck-keep-existing={u.id}
                        onClick={() => handleResolveCandidate(u.id, 'keep_existing')}
                      >
                        {tr('Keep Existing', 'Pertahankan Fakta Lama')}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        data-ck-reject-update={u.id}
                        onClick={() => handleResolveCandidate(u.id, 'reject_update')}
                      >
                        {tr('Reject Update', 'Tolak Pembaruan')}
                      </button>
                      {u.status !== 'deferred' && (
                        <button
                          type="button"
                          className="btn sm"
                          data-ck-defer-update={u.id}
                          onClick={() => handleResolveCandidate(u.id, 'defer')}
                        >
                          {tr('Defer for Review', 'Tunda Tinjauan')}
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>{u.reason}</p>
                  <div className="muted" style={{ fontSize: 12 }}>
                    <b>{tr('Incoming Source', 'Sumber Masuk')}:</b> {u.incomingDocumentName || '—'}
                    {u.incomingEffectiveDate ? ` · ${tr('Incoming Effective', 'Efektif Masuk')}: ${u.incomingEffectiveDate}` : ` · ${tr('Incoming Effective', 'Efektif Masuk')}: ${tr('Unknown', 'Tidak Diketahui')}`}
                    {u.existingEffectiveDate ? ` · ${tr('Existing Effective', 'Efektif Saat Ini')}: ${u.existingEffectiveDate}` : ''}
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    {u.fieldDiffs.map((d, i) => (
                      <div key={i} style={{ fontSize: 12.5, padding: '6px 8px', borderRadius: 6, background: 'var(--bg-subtle, rgba(0,0,0,0.03))' }}>
                        <b>{d.field}:</b>{' '}
                        <span className="muted">{tr('Existing', 'Saat ini')}: {String(d.existingValue ?? '—')}</span>{' '}
                        → <span>{tr('Incoming', 'Usulan')}: {String(d.proposedValue ?? '—')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {conflicts.length > 0 && (
        <Card
          title={tr(`⚠️ ${conflicts.length} Conflict(s) Detected — Review Required`, `⚠️ ${conflicts.length} Konflik Terdeteksi — Perlu Ditinjau`)}
        >
          <div className="stack" style={{ gap: 8 }}>
            {conflicts.map((c) => (
              <div key={c.id} className="subcard">
                <b>{c.topic}</b>
                <p className="muted" style={{ margin: '4px 0 0' }}>{c.description}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <nav className="tabs" style={{ flexWrap: 'wrap', borderRadius: 16, padding: 6 }}>
        {SECTIONS.map((s) => (
          <a
            key={s.key}
            href="#/company-knowledge"
            data-ck-tab={s.key}
            className={tab === s.key ? 'active' : ''}
            onClick={(e) => {
              e.preventDefault();
              setTab(s.key);
            }}
          >
            {tr(s.labelEn, s.labelId)}
          </a>
        ))}
      </nav>

      {/* ==================== OVERVIEW TAB ==================== */}
      {tab === 'overview' && (
        <div className="stack" style={{ gap: 18 }}>
          <div className="grid g4">
            <Stat
              label={tr('Verified Facts', 'Fakta Terverifikasi')}
              value={loaded ? String(counts.verified) : '—'}
              sub={tr('Confirmed explicitly by user', 'Dikonfirmasi eksplisit oleh pengguna')}
            />
            <Stat
              label={tr('Needs Review', 'Perlu Ditinjau')}
              value={loaded ? String(counts.needsReview) : '—'}
              sub={tr('Extracted; awaiting confirmation', 'Hasil ekstraksi; menunggu konfirmasi')}
            />
            <Stat
              label={tr('Proposed Ideas', 'Ide / Usulan')}
              value={loaded ? String(counts.proposed) : '—'}
              sub={tr('Not treated as approved decisions', 'Tidak diperlakukan sebagai keputusan final')}
            />
            <Stat
              label={tr('Uploaded Documents', 'Dokumen Diunggah')}
              value={loaded ? String(visibleDocs.length) : '—'}
              sub={`${scoped.chunks.length} ${tr('indexed searchable chunks', 'chunk terindeks')}`}
            />
          </div>

          <Card
            title={tr('Document Upload & Learning', 'Upload & Pembelajaran Dokumen')}
            desc={tr(
              'Upload PDF, DOCX, XLSX, TXT, MD, or CSV files. Local extraction + Gemini structuring + Workflow Core deterministic validation & indexing.',
              'Unggah file PDF, DOCX, XLSX, TXT, MD, atau CSV. Ekstraksi lokal + penstrukturan Gemini + validasi deterministik & indexing Workflow Core.',
            )}
          >
            <div className="row between wrap gap" style={{ alignItems: 'center' }}>
              <p className="muted" style={{ margin: 0, maxWidth: 640 }}>
                {tr(
                  'Extracted items always start as Needs Review or Proposed so uncertain attributions, historical records, and potential ideas are never silently promoted to verified company facts.',
                  'Item hasil ekstraksi selalu dimulai sebagai Perlu Ditinjau atau Diusulkan sehingga atribusi belum terkonfirmasi, data historis, dan ide potensial tidak pernah otomatis dipromosikan menjadi fakta terverifikasi.',
                )}
              </p>
              <button
                type="button"
                className="btn primary"
                disabled={!activeCompanyId || busy}
                onClick={triggerUploadPicker}
              >
                {tr('Upload Document', 'Upload Document')}
              </button>
            </div>
          </Card>

          {counts.total === 0 && (
            <Empty
              title={
                activeCompanyName
                  ? tr(`No Company Knowledge recorded yet for "${activeCompanyName}"`, `Belum ada Company Knowledge untuk "${activeCompanyName}"`)
                  : tr('No Company Knowledge recorded yet', 'Belum ada Company Knowledge yang dicatat')
              }
              desc={tr(
                'Upload your first company document (e.g. business overview, brand profile, financial summary) using the Upload Document button above.',
                'Unggah dokumen perusahaan pertama Anda (mis. profil bisnis, ringkasan brand, atau laporan performa) menggunakan tombol Upload Document di atas.',
              )}
            />
          )}
        </div>
      )}

      {/* ==================== COMPANY DOSSIER TAB (Phase D3.3b — Preview Only) ==================== */}
      {tab === 'dossier' && activeCompanyId && (
        <CompanyDossierPanel
          ckState={ckState}
          companyId={activeCompanyId}
          companyName={ws.activeCompany?.name || ''}
          logoUpdatedAt={ws.activeCompany?.logo?.updatedAt}
          aiSettings={resolveAiSettings(appState.settings?.ai)}
          tr={tr}
          onOpenSourceInReader={openDocumentInReader}
        />
      )}

      {/* ==================== DOCUMENTS & UPLOAD TAB ==================== */}
      {tab === 'documents' && (
        <div className="stack" style={{ gap: 16 }}>
          {readerOpenDocId && activeCompanyId && (
            <DocumentReaderPanel
              ckState={ckState}
              companyId={activeCompanyId}
              companyName={ws.activeCompany?.name || ''}
              initialDocumentId={readerOpenDocId}
              jumpTarget={readerJumpTarget}
              tr={tr}
              onClose={() => {
                setReaderOpenDocId(null);
                setReaderJumpTarget(null);
              }}
            />
          )}
          <Card
            title={tr('Upload Company Document', 'Unggah Dokumen Perusahaan')}
            desc={tr('Supported formats: PDF, DOCX, XLSX, TXT, MD, CSV (max 25 MB, 100% local extraction + Gemini structuring).', 'Format didukung: PDF, DOCX, XLSX, TXT, MD, CSV (maks 25 MB, ekstraksi 100% lokal + penstrukturan Gemini).')}
          >
            <div className="row between wrap gap" style={{ alignItems: 'center' }}>
              <div className="row gap wrap">
                <button
                  type="button"
                  className="btn primary"
                  disabled={!activeCompanyId || busy}
                  onClick={triggerUploadPicker}
                >
                  {busy ? tr('Processing...', 'Memproses...') : tr('Upload Document', 'Upload Document')}
                </button>
                <label className="row gap" style={{ fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                  />
                  {tr('Show archived', 'Tampilkan arsip')}
                </label>
              </div>
              <Badge tone="grey">PDF · DOCX · XLSX · TXT · MD · CSV</Badge>
            </div>

            {uploadingFile && progress && (
              <div className="subcard" style={{ marginTop: 14 }}>
                <div className="row between wrap gap">
                  <div>
                    <b>{uploadingFile.name}</b>{' '}
                    <span className="muted">
                      ({uploadingFile.type} · {formatBytes(uploadingFile.size)})
                    </span>
                  </div>
                  <Badge tone={progress.stage === 'failed' ? 'amber' : progress.stage === 'completed' ? 'teal' : 'blue'}>
                    {progress.stage.toUpperCase()} · {progress.percent}%
                  </Badge>
                </div>
                <div
                  style={{
                    marginTop: 8,
                    height: 6,
                    borderRadius: 99,
                    background: 'rgba(0,0,0,0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${progress.percent}%`,
                      height: '100%',
                      background: progress.stage === 'failed' ? '#d97706' : '#0d9488',
                      transition: 'width 0.25s ease',
                    }}
                  />
                </div>
                <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                  {progress.detail}
                </p>
              </div>
            )}

            {lastResult && (
              <div className="subcard" style={{ marginTop: 12 }}>
                <div className="row between wrap gap">
                  <b>
                    {lastResult.ok
                      ? tr('Extraction Complete', 'Ekstraksi Selesai')
                      : tr('Extraction Failed', 'Ekstraksi Gagal')}
                  </b>
                  <Badge tone={lastResult.ok ? 'teal' : 'amber'}>
                    {lastResult.extractedCount} {tr('items identified', 'item teridentifikasi')} ({lastResult.createdCount} {tr('new', 'baru')}, {lastResult.updatedCount} {tr('updated', 'diperbarui')})
                  </Badge>
                </div>
                {lastResult.warnings.length > 0 && (
                  <div style={{ marginTop: 6, fontSize: 12.5, color: '#b45309' }}>
                    <b>{tr('Warnings', 'Peringatan')}:</b> {lastResult.warnings.join(' · ')}
                  </div>
                )}
                {lastResult.errors.length > 0 && (
                  <div style={{ marginTop: 6, fontSize: 12.5, color: '#b91c1c' }}>
                    <b>{tr('Errors', 'Error')}:</b> {lastResult.errors.join(' · ')}
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card
            title={tr(`Document Library (${visibleDocs.length})`, `Pustaka Dokumen (${visibleDocs.length})`)}
            desc={tr('Uploaded documents are preserved for provenance traceability and safe reprocessing.', 'Dokumen yang diunggah disimpan untuk penelusuran sumber dan pemrosesan ulang yang aman.')}
          >
            {visibleDocs.length === 0 ? (
              <Empty
                title={tr('No documents uploaded yet', 'Belum ada dokumen yang diunggah')}
                desc={tr('Click "Upload Document" to ingest your first company document.', 'Klik "Upload Document" untuk mengunggah dokumen perusahaan pertama Anda.')}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {visibleDocs.map((doc) => (
                  <div key={doc.id} className="subcard">
                    <div className="row between wrap gap" style={{ alignItems: 'center' }}>
                      <div className="row wrap gap" style={{ alignItems: 'center' }}>
                        <b className="ck-doc-filename">{doc.fileName}</b>
                        <Badge tone="grey">{(doc.format || 'unknown').toUpperCase()}</Badge>
                        <Badge tone={statusTone(doc.status)}>{statusLabel(doc.status, tr)}</Badge>
                        <Badge tone={doc.ingestionStatus === 'indexed' ? 'teal' : doc.ingestionStatus === 'failed' ? 'amber' : 'blue'}>
                          {doc.ingestionStatus}
                        </Badge>
                      </div>
                      <div className="row gap wrap">
                        <button
                          type="button"
                          className="btn sm"
                          data-testid={`open-doc-reader-${doc.id}`}
                          style={{ background: '#1B365D', color: '#FFFFFF', borderColor: '#1B365D' }}
                          onClick={() => openDocumentInReader(doc.id)}
                        >
                          {tr('Open Reader', 'Buka Pembaca')}
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => setSelectedDocId(selectedDocId === doc.id ? null : doc.id)}
                        >
                          {selectedDocId === doc.id
                            ? tr('Hide Extracted', 'Tutup Hasil')
                            : tr('View Extracted', 'Lihat Hasil')}
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={busy}
                          onClick={() => handleReprocess(doc)}
                        >
                          {tr('Reprocess', 'Proses Ulang')}
                        </button>
                        {doc.status !== 'archived' && (
                          <button
                            type="button"
                            className="btn sm"
                            disabled={busy}
                            onClick={() => handleArchiveDoc(doc)}
                          >
                            {tr('Archive', 'Arsipkan')}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                      {formatBytes(doc.sizeBytes)} · {doc.extractedItemCount ?? 0} {tr('items', 'item')} ·{' '}
                      {doc.extractedSections?.length ?? 0} {tr('sections', 'bagian')} ·{' '}
                      {tr('Reprocessed', 'Diproses ulang')}: {doc.reprocessCount ?? 0}×
                      {doc.lastProcessedAt ? ` · ${new Date(doc.lastProcessedAt).toLocaleString()}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {selectedDoc && (
            <Card
              title={tr(`Extracted Records from "${selectedDoc.fileName}" (${selectedDocRecords.length})`, `Rekaman Hasil Ekstraksi dari "${selectedDoc.fileName}" (${selectedDocRecords.length})`)}
              desc={tr('Review each extracted record and click Verify only when confirmed.', 'Tinjau setiap rekaman hasil ekstraksi dan klik Verifikasi hanya jika sudah dikonfirmasi.')}
            >
              {selectedDocRecords.length === 0 ? (
                <p className="muted">{tr('No active records linked to this document.', 'Tidak ada rekaman aktif yang terhubung ke dokumen ini.')}</p>
              ) : (
                <div className="stack" style={{ gap: 10 }}>
                  {selectedDocRecords.map((rec) => {
                    const label = rec.name || rec.title || (rec.entityType === 'performance_record' ? rec.metric : rec.entityType);
                    const lines: string[] = [];
                    if (rec.entityType === 'performance_record') {
                      lines.push(`${rec.metric}: ${rec.value.toLocaleString('id-ID')} ${rec.unit} (${rec.periodStart} → ${rec.periodEnd})${rec.isEstimate ? ' [Estimate]' : ''}`);
                    }
                    if (rec.description) lines.push(rec.description);
                    return renderRecordCard(rec, label, lines);
                  })}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* ==================== EXTRACTED KNOWLEDGE EXPLORER TAB (Phase D3.2) ==================== */}
      {tab === 'extracted_explorer' && activeCompanyId && (
        <ExtractedKnowledgeExplorer
          ckState={ckState}
          companyId={activeCompanyId}
          companyName={ws.activeCompany?.name || ''}
          tr={tr}
          onOpenSourceInReader={openDocumentInReader}
        />
      )}

      {/* ==================== PROFILE TAB ==================== */}
      {tab === 'profile' && (
        <div className="stack" style={{ gap: 16 }}>
          {ws.activeCompany && <CompanyBrandingCard company={ws.activeCompany} />}
          <Card title={tr('Company Profile', 'Profil Perusahaan')}>
          {filterVisible(scoped.companyProfiles).length === 0 ? (
            <Empty title={tr('No company profile records yet', 'Belum ada profil perusahaan')} desc={tr('Upload a company overview document to extract profile details.', 'Unggah dokumen profil perusahaan untuk mengekstrak detail profil.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.companyProfiles).map((cp) =>
                renderRecordCard(cp, cp.name, [
                  cp.description || '',
                  [cp.industry && `Industry: ${cp.industry}`, cp.businessModel && `Model: ${cp.businessModel}`, cp.headquarters && `HQ: ${cp.headquarters}`]
                    .filter(Boolean)
                    .join(' · '),
                  cp.mission ? `Mission: ${cp.mission}` : '',
                  cp.vision ? `Vision: ${cp.vision}` : '',
                ]),
              )}
            </div>
          )}
          </Card>
        </div>
      )}

      {/* ==================== BRANDS TAB ==================== */}
      {tab === 'brands' && (
        <Card title={tr(`Brands (${filterVisible(scoped.brands).length})`, `Brand (${filterVisible(scoped.brands).length})`)}>
          {filterVisible(scoped.brands).length === 0 ? (
            <Empty title={tr('No brand records yet', 'Belum ada data brand')} desc={tr('Upload company documents to extract brand portfolios.', 'Unggah dokumen perusahaan untuk mengekstrak portofolio brand.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.brands).map((b) =>
                renderRecordCard(b, b.name, [
                  b.description || '',
                  b.positioning ? `Positioning: ${b.positioning}` : '',
                  b.targetMarket ? `Target Market: ${b.targetMarket}` : '',
                  b.channels?.length ? `Channels: ${b.channels.join(', ')}` : '',
                ]),
              )}
            </div>
          )}
        </Card>
      )}

      {/* ==================== PRODUCTS & SERVICES TAB ==================== */}
      {tab === 'products' && (
        <Card title={tr('Products & Services', 'Produk & Layanan')}>
          {filterVisible(scoped.products).length + filterVisible(scoped.services).length === 0 ? (
            <Empty title={tr('No products or services recorded yet', 'Belum ada produk atau layanan')} desc={tr('Upload company documents to extract products, services, and proposed product ideas.', 'Unggah dokumen perusahaan untuk mengekstrak produk, layanan, dan ide produk.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.products).map((p) =>
                renderRecordCard(p, p.name, [
                  p.description || '',
                  [p.category && `Category: ${p.category}`, p.priceRange && `Price: ${p.priceRange}`].filter(Boolean).join(' · '),
                ]),
              )}
              {filterVisible(scoped.services).map((s) =>
                renderRecordCard(s, s.name, [
                  s.description || '',
                  [s.category && `Category: ${s.category}`, s.pricingModel && `Pricing: ${s.pricingModel}`].filter(Boolean).join(' · '),
                ]),
              )}
            </div>
          )}
        </Card>
      )}

      {/* ==================== CUSTOMERS & MARKET TAB ==================== */}
      {tab === 'customers' && (
        <Card title={tr('Customers & Competitors', 'Pelanggan & Kompetitor')}>
          {filterVisible(scoped.customerSegments).length + filterVisible(scoped.competitors).length === 0 ? (
            <Empty title={tr('No customer or competitor records yet', 'Belum ada data pelanggan atau kompetitor')} desc={tr('Upload company documents to extract customer segments and competitors.', 'Unggah dokumen perusahaan untuk mengekstrak segmen pelanggan dan kompetitor.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.customerSegments).map((c) =>
                renderRecordCard(c, c.name, [c.description || '', c.demographics || '', c.behaviors || '']),
              )}
              {filterVisible(scoped.competitors).map((comp) =>
                renderRecordCard(comp, comp.name, [comp.description || '', comp.marketPosition || '']),
              )}
            </div>
          )}
        </Card>
      )}

      {/* ==================== OBJECTIVES & STRATEGY TAB ==================== */}
      {tab === 'strategy' && (
        <Card title={tr('Business Objectives & Strategies', 'Tujuan & Strategi Bisnis')}>
          {filterVisible(scoped.businessObjectives).length + filterVisible(scoped.businessStrategies).length === 0 ? (
            <Empty title={tr('No objectives or strategies recorded yet', 'Belum ada tujuan atau strategi')} desc={tr('Upload company documents to extract strategic goals and plans.', 'Unggah dokumen perusahaan untuk mengekstrak tujuan dan rencana strategis.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.businessObjectives).map((o) =>
                renderRecordCard(o, o.title, [o.description || '', [o.timeframe && `Timeframe: ${o.timeframe}`, o.targetSummary && `Target: ${o.targetSummary}`].filter(Boolean).join(' · ')]),
              )}
              {filterVisible(scoped.businessStrategies).map((st) =>
                renderRecordCard(st, st.title, [st.description || '', st.strategicPillars?.length ? `Pillars: ${st.strategicPillars.join('; ')}` : '', st.channelFocus?.length ? `Channels: ${st.channelFocus.join(', ')}` : '']),
              )}
            </div>
          )}
        </Card>
      )}

      {/* ==================== METRICS & PERFORMANCE TAB ==================== */}
      {tab === 'performance' && (
        <Card title={tr('Business Metrics & Historical Performance', 'Metrik Bisnis & Performa Historis')}>
          {filterVisible(scoped.performanceRecords).length + filterVisible(scoped.businessMetrics).length === 0 ? (
            <Empty title={tr('No metrics or performance records yet', 'Belum ada metrik atau performa historis')} desc={tr('Upload company reports to extract verified historical performance with period bounds.', 'Unggah laporan perusahaan untuk mengekstrak performa historis beserta rentang waktunya.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.performanceRecords).map((pr) =>
                renderRecordCard(pr, `${pr.metric} (${pr.periodStart} → ${pr.periodEnd})`, [
                  `Value: ${pr.value.toLocaleString('id-ID')} ${pr.unit}${pr.isEstimate ? ' (Estimate)' : ''}`,
                  pr.description || '',
                ]),
              )}
              {filterVisible(scoped.businessMetrics).map((bm) =>
                renderRecordCard(bm, `${bm.name} (${bm.unit})`, [bm.description || '', bm.formula ? `Formula: ${bm.formula}` : '']),
              )}
            </div>
          )}
        </Card>
      )}

      {/* ==================== ORGANIZATION & PEOPLE TAB (Phase B1) ==================== */}
      {tab === 'organization' && (
        <div className="stack" style={{ gap: 16 }} data-testid="ck-organization-tab">
          <Card
            title={tr(
              `Departments & Hierarchy (${filterVisible(scoped.departments).length})`,
              `Departemen & Hierarki (${filterVisible(scoped.departments).length})`,
            )}
          >
            {filterVisible(scoped.departments).length === 0 ? (
              <Empty
                title={tr('No departments recorded yet', 'Belum ada departemen yang dicatat')}
                desc={tr(
                  'Upload an organizational chart or company structure document to extract departments and parent hierarchy.',
                  'Unggah struktur organisasi atau dokumen perusahaan untuk mengekstrak departemen dan hierarki.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.departments).map((dept) =>
                  renderRecordCard(dept, dept.code ? `${dept.name} (${dept.code})` : dept.name, [
                    dept.parentDepartmentId
                      ? `${tr('Parent Department', 'Departemen Induk')}: ${deptNameById.get(dept.parentDepartmentId) || `[UNRESOLVED: ${dept.parentDepartmentId}]`}`
                      : '',
                    dept.headPositionId
                      ? `${tr('Head Position', 'Jabatan Pimpinan')}: ${posTitleById.get(dept.headPositionId) || `[UNRESOLVED: ${dept.headPositionId}]`}`
                      : '',
                    dept.description || '',
                    dept.responsibilities?.length
                      ? `${tr('Responsibilities', 'Tanggung Jawab')}: ${dept.responsibilities.join('; ')}`
                      : '',
                  ]),
                )}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Positions (${filterVisible(scoped.positions || []).length})`,
              `Jabatan & Posisi (${filterVisible(scoped.positions || []).length})`,
            )}
          >
            {filterVisible(scoped.positions || []).length === 0 ? (
              <Empty
                title={tr('No positions recorded yet', 'Belum ada jabatan yang dicatat')}
                desc={tr(
                  'Positions (including vacant seats and historical title aliases) extracted from company documents appear here.',
                  'Jabatan (termasuk posisi kosong dan alias nama jabatan lama) yang diekstrak dari dokumen perusahaan akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.positions || []).map((pos) => {
                  const repRes = resolvePositionReportsTo(pos, scoped.reportingRelationships);
                  const reportsToLine = repRes.ambiguous
                    ? `${tr('Reports To', 'Melapor Kepada')}: ⚠️ ${tr('Ambiguous / Conflicting reporting line — human review required', 'Garis pelaporan ambigu / bertentangan — perlu tinjauan manusia')} (${repRes.conflictingManagerIds.map((id) => posTitleById.get(id) || `[UNRESOLVED: ${id}]`).join(' vs ')})`
                    : repRes.managerPositionId
                      ? `${tr('Reports To', 'Melapor Kepada')}: ${posTitleById.get(repRes.managerPositionId) || `[UNRESOLVED: ${repRes.managerPositionId}]`}`
                      : '';
                  return renderRecordCard(pos, pos.level ? `${pos.title} (${pos.level})` : pos.title, [
                    pos.departmentId
                      ? `${tr('Department', 'Departemen')}: ${deptNameById.get(pos.departmentId) || `[UNRESOLVED: ${pos.departmentId}]`}`
                      : '',
                    reportsToLine,
                    pos.aliases?.length ? `${tr('Aliases / Prior Titles', 'Alias / Nama Lama')}: ${pos.aliases.join(', ')}` : '',
                    pos.description || '',
                    pos.responsibilities?.length
                      ? `${tr('Responsibilities', 'Tanggung Jawab')}: ${pos.responsibilities.join('; ')}`
                      : '',
                    pos.accountabilities?.length
                      ? `${tr('Accountabilities', 'Akuntabilitas')}: ${pos.accountabilities.join('; ')}`
                      : '',
                    pos.decisionScope?.length
                      ? `${tr('Decision Scope', 'Ruang Lingkup Keputusan')}: ${pos.decisionScope.join('; ')}`
                      : '',
                  ]);
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Reporting Lines (${filterVisible(scoped.reportingRelationships || []).length})`,
              `Garis Pelaporan (${filterVisible(scoped.reportingRelationships || []).length})`,
            )}
          >
            {filterVisible(scoped.reportingRelationships || []).length === 0 ? (
              <Empty
                title={tr('No reporting lines recorded yet', 'Belum ada garis pelaporan yang dicatat')}
                desc={tr(
                  'Position-to-position reporting relationships with effective dates and verification status appear here.',
                  'Hubungan pelaporan antar jabatan beserta tanggal efektif dan status verifikasi akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.reportingRelationships || []).map((rel) => {
                  const subName = rel.subordinatePositionId
                    ? posTitleById.get(rel.subordinatePositionId) || `[UNRESOLVED: ${rel.subordinatePositionId}]`
                    : rel.subordinateMemberId || '—';
                  const mgrName = rel.managerPositionId
                    ? posTitleById.get(rel.managerPositionId) || `[UNRESOLVED: ${rel.managerPositionId}]`
                    : rel.managerMemberId || '—';
                  return renderRecordCard(rel, `${subName} → ${mgrName} (${rel.relationType})`, [
                    rel.departmentId
                      ? `${tr('Department', 'Departemen')}: ${deptNameById.get(rel.departmentId) || `[UNRESOLVED: ${rel.departmentId}]`}`
                      : '',
                    rel.description || '',
                  ]);
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Organizational Members (${filterVisible(scoped.members).length})`,
              `Anggota Organisasi (${filterVisible(scoped.members).length})`,
            )}
          >
            {filterVisible(scoped.members).length === 0 ? (
              <Empty
                title={tr('No organizational members recorded yet', 'Belum ada anggota organisasi yang dicatat')}
                desc={tr(
                  'Members extracted from employee directories, job descriptions, or RACI matrices appear here.',
                  'Anggota tim yang diekstrak dari direktori karyawan, deskripsi jabatan, atau tabel RACI akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.members).map((mem) => {
                  const aRes = activeCompanyId
                    ? resolveMemberActiveAssignments(mem.id, activeCompanyId, scoped.memberAssignments)
                    : { activeAssignments: [], hasConflictingPrimary: false, conflictingAssignmentIds: [] };
                  const posLabels = aRes.activeAssignments
                    .map((a) => posTitleById.get(a.positionId) || `[UNRESOLVED: ${a.positionId}]`)
                    .filter(Boolean);
                  return renderRecordCard(mem, mem.role ? `${mem.name} — ${mem.role}` : mem.name, [
                    mem.employeeId ? `${tr('Employee ID', 'ID Karyawan')}: ${mem.employeeId}` : '',
                    mem.aliases?.length ? `${tr('Aliases', 'Alias')}: ${mem.aliases.join(', ')}` : '',
                    mem.departmentId
                      ? `${tr('Department', 'Departemen')}: ${deptNameById.get(mem.departmentId) || `[UNRESOLVED: ${mem.departmentId}]`}`
                      : '',
                    posLabels.length
                      ? `${tr('Assigned Positions', 'Jabatan Terkait')}: ${posLabels.join(', ')}${aRes.hasConflictingPrimary ? ` — ⚠️ ${tr('Conflicting primary assignments — human review required', 'Konflik jabatan utama — perlu tinjauan manusia')}` : ''}`
                      : '',
                    mem.employmentStatus ? `${tr('Status', 'Status')}: ${mem.employmentStatus}` : '',
                    mem.description || '',
                    mem.responsibilities?.length
                      ? `${tr('Responsibilities', 'Tanggung Jawab')}: ${mem.responsibilities.join('; ')}`
                      : '',
                    mem.accountabilities?.length
                      ? `${tr('Accountabilities', 'Akuntabilitas')}: ${mem.accountabilities.join('; ')}`
                      : '',
                    mem.decisionScope?.length
                      ? `${tr('Decision Scope', 'Ruang Lingkup Keputusan')}: ${mem.decisionScope.join('; ')}`
                      : '',
                  ]);
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Member-to-Position Assignments (${filterVisible(scoped.memberAssignments || []).length})`,
              `Penugasan Anggota ke Jabatan (${filterVisible(scoped.memberAssignments || []).length})`,
            )}
          >
            {filterVisible(scoped.memberAssignments || []).length === 0 ? (
              <Empty
                title={tr('No member-to-position assignments recorded yet', 'Belum ada penugasan anggota ke jabatan')}
                desc={tr(
                  'Temporal many-to-many assignments connecting people to positions appear here.',
                  'Penugasan temporal yang menghubungkan anggota ke jabatan akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.memberAssignments || []).map((asg) => {
                  const mName = memberNameById.get(asg.memberId) || `[UNRESOLVED: ${asg.memberId}]`;
                  const pTitle = posTitleById.get(asg.positionId) || `[UNRESOLVED: ${asg.positionId}]`;
                  const aType = asg.assignmentType || (asg.isPrimary ? 'primary' : 'assigned');
                  return renderRecordCard(asg, `${mName} → ${pTitle} (${aType})`, [
                    asg.departmentId
                      ? `${tr('Department', 'Departemen')}: ${deptNameById.get(asg.departmentId) || `[UNRESOLVED: ${asg.departmentId}]`}`
                      : '',
                    asg.validFrom || asg.validTo
                      ? `${tr('Valid Period', 'Periode Berlaku')}: ${asg.validFrom || '?'} → ${asg.validTo || tr('Present', 'Sekarang')}`
                      : '',
                    asg.description || '',
                  ]);
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Decision Authority (${filterVisible(scoped.authorityRules || []).length})`,
              `Kewenangan Keputusan (${filterVisible(scoped.authorityRules || []).length})`,
            )}
          >
            {filterVisible(scoped.authorityRules || []).length === 0 ? (
              <Empty
                title={tr('No decision authorities documented yet', 'Belum ada kewenangan keputusan yang dicatat')}
                desc={tr(
                  'Explicitly documented operational, creative, budget, and final approval authorities appear here.',
                  'Kewenangan operasional, persetujuan kreatif, anggaran, dan persetujuan final yang terdokumentasi akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.authorityRules || []).map((ar) => {
                  const holderParts = [
                    ar.holderMemberId
                      ? `${tr('Member', 'Anggota')}: ${memberNameById.get(ar.holderMemberId) || `[UNRESOLVED: ${ar.holderMemberId}]`}`
                      : '',
                    ar.holderPositionId
                      ? `${tr('Position', 'Jabatan')}: ${posTitleById.get(ar.holderPositionId) || `[UNRESOLVED: ${ar.holderPositionId}]`}`
                      : '',
                  ].filter(Boolean);
                  const limitLine =
                    ar.minAmount !== undefined || ar.maxAmount !== undefined
                      ? `${tr('Budget / Limit', 'Batas Anggaran')}: ${ar.minAmount ?? 0} – ${ar.maxAmount ?? '∞'}${ar.currency ? ` ${ar.currency}` : ''}`
                      : '';
                  return renderRecordCard(ar, `${ar.title} (${ar.authorityType})`, [
                    ar.isAmbiguous
                      ? `⚠️ ${tr('Ambiguous authority boundaries — requires human review', 'Batas kewenangan ambigu — perlu tinjauan manusia')}`
                      : '',
                    holderParts.length ? holderParts.join(' · ') : `${tr('Holder', 'Pemegang')}: ${tr('Unspecified', 'Belum ditentukan')}`,
                    `${tr('Scope', 'Ruang Lingkup')}: ${ar.scope}`,
                    limitLine,
                    ar.conditions?.length ? `${tr('Conditions', 'Ketentuan')}: ${ar.conditions.join('; ')}` : '',
                    ar.escalationTarget ? `${tr('Escalation', 'Eskalasi')}: ${ar.escalationTarget}` : '',
                    ar.description || '',
                  ]);
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== SOPS & POLICIES TAB (Phase B3) ==================== */}
      {tab === 'governance' && (
        <div className="stack" style={{ gap: 16 }} data-testid="ck-governance-tab">
          <Card
            title={tr(
              `SOPs & Procedures (${filterVisible(scoped.sops || []).length})`,
              `SOP & Prosedur (${filterVisible(scoped.sops || []).length})`,
            )}
          >
            {filterVisible(scoped.sops || []).length === 0 ? (
              <Empty
                title={tr('No SOPs recorded yet', 'Belum ada SOP yang dicatat')}
                desc={tr(
                  'Upload SOP documents or operational manuals to extract ordered procedure steps, owners, and approval gates.',
                  'Unggah dokumen SOP atau panduan operasional untuk mengekstrak langkah prosedur terurut, penanggung jawab, dan persetujuan.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.sops || []).map((sop) => {
                  const deptLabels = (sop.departmentIds || []).map((id) => deptNameById.get(id) || `[UNRESOLVED: ${id}]`);
                  const posLabels = (sop.applicablePositionIds || []).map((id) => posTitleById.get(id) || `[UNRESOLVED: ${id}]`);
                  const authLabels = (sop.requiredAuthorityRuleIds || []).map((id) => authorityTitleById.get(id) || `[UNRESOLVED: ${id}]`);
                  const orderedSteps = [...(sop.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
                  return renderRecordCard(
                    sop,
                    `${sop.sopCode ? `${sop.sopCode} — ` : ''}${sop.title}${sop.versionLabel ? ` (${sop.versionLabel})` : ''}`,
                    [
                      overlappingSopIds.has(sop.id)
                        ? `⚠️ ${tr('Overlapping active SOP version conflict — human review required', 'Konflik versi SOP aktif yang tumpang tindih — perlu tinjauan manusia')}`
                        : '',
                      sop.purpose ? `${tr('Purpose', 'Tujuan')}: ${sop.purpose}` : '',
                      sop.scope ? `${tr('Scope', 'Ruang Lingkup')}: ${sop.scope}` : '',
                      deptLabels.length ? `${tr('Departments', 'Departemen')}: ${deptLabels.join(', ')}` : '',
                      posLabels.length ? `${tr('Applicable Positions', 'Jabatan Terkait')}: ${posLabels.join(', ')}` : '',
                      authLabels.length ? `${tr('Required Authorities', 'Kewenangan Diperlukan')}: ${authLabels.join(', ')}` : '',
                      sop.reviewDate ? `${tr('Review Date', 'Tanggal Review')}: ${sop.reviewDate}` : '',
                      ...orderedSteps.map((st) => {
                        const owner = st.responsiblePositionId
                          ? posTitleById.get(st.responsiblePositionId) || `[UNRESOLVED: ${st.responsiblePositionId}]`
                          : st.responsibleLabel || '';
                        return `${tr('Step', 'Langkah')} ${st.stepNumber}: ${st.description}${owner ? ` · ${owner}` : ''}${st.requiredApproval ? ` · ${tr('Approval', 'Persetujuan')}: ${st.requiredApproval}` : ''}`;
                      }),
                      sop.unresolvedReferences?.length
                        ? `⚠️ ${tr('Unresolved references', 'Referensi belum terpecahkan')}: ${sop.unresolvedReferences.join('; ')}`
                        : '',
                    ],
                  );
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Company Policies (${filterVisible(scoped.policies || []).length})`,
              `Kebijakan Perusahaan (${filterVisible(scoped.policies || []).length})`,
            )}
          >
            {filterVisible(scoped.policies || []).length === 0 ? (
              <Empty
                title={tr('No company policies recorded yet', 'Belum ada kebijakan perusahaan yang dicatat')}
                desc={tr(
                  'Mandatory policy statements and non-mandatory guidelines extracted from policy documents appear here.',
                  'Pernyataan kebijakan wajib dan panduan non-wajib yang diekstrak dari dokumen kebijakan akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.policies || []).map((pol) => {
                  const deptLabels = (pol.applicableDepartmentIds || []).map((id) => deptNameById.get(id) || `[UNRESOLVED: ${id}]`);
                  const posLabels = (pol.applicablePositionIds || []).map((id) => posTitleById.get(id) || `[UNRESOLVED: ${id}]`);
                  return renderRecordCard(
                    pol,
                    `${pol.policyCode ? `${pol.policyCode} — ` : ''}${pol.title}${pol.category ? ` [${pol.category}]` : ''}${pol.versionLabel ? ` (${pol.versionLabel})` : ''}`,
                    [
                      overlappingPolicyIds.has(pol.id)
                        ? `⚠️ ${tr('Overlapping active policy version conflict — human review required', 'Konflik versi kebijakan aktif yang tumpang tindih — perlu tinjauan manusia')}`
                        : '',
                      pol.isRecommendationOnly
                        ? tr('Recommendation / Guideline Only (Non-Mandatory)', 'Hanya Rekomendasi / Panduan (Non-Wajib)')
                        : '',
                      pol.scope ? `${tr('Scope', 'Ruang Lingkup')}: ${pol.scope}` : '',
                      deptLabels.length ? `${tr('Departments', 'Departemen')}: ${deptLabels.join(', ')}` : '',
                      posLabels.length ? `${tr('Positions', 'Jabatan')}: ${posLabels.join(', ')}` : '',
                      pol.policyStatements?.length
                        ? `${tr('Mandatory Policy Statements', 'Aturan Kebijakan Wajib')}: ${pol.policyStatements.join(' | ')}`
                        : '',
                      pol.recommendations?.length
                        ? `${tr('Recommendations (Non-Mandatory)', 'Rekomendasi (Non-Wajib)')}: ${pol.recommendations.join(' | ')}`
                        : '',
                      pol.enforcementNotes ? `${tr('Enforcement', 'Penegakan')}: ${pol.enforcementNotes}` : '',
                      pol.reviewDate ? `${tr('Review Date', 'Tanggal Review')}: ${pol.reviewDate}` : '',
                      pol.unresolvedReferences?.length
                        ? `⚠️ ${tr('Unresolved references', 'Referensi belum terpecahkan')}: ${pol.unresolvedReferences.join('; ')}`
                        : '',
                    ],
                  );
                })}
              </div>
            )}
          </Card>

          <Card
            title={tr(
              `Approval Workflows (${filterVisible(scoped.approvalWorkflows || []).length})`,
              `Alur Persetujuan (${filterVisible(scoped.approvalWorkflows || []).length})`,
            )}
          >
            {filterVisible(scoped.approvalWorkflows || []).length === 0 ? (
              <Empty
                title={tr('No approval workflows recorded yet', 'Belum ada alur persetujuan yang dicatat')}
                desc={tr(
                  'Explicitly documented approval chains, approvers, authority rules, and final approval gates appear here.',
                  'Rantai persetujuan terdokumentasi, pemberi persetujuan, aturan kewenangan, dan persetujuan final akan tampil di sini.',
                )}
              />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {filterVisible(scoped.approvalWorkflows || []).map((wf) => {
                  const orderedSteps = [...(wf.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
                  const circularIdx = detectCircularApprovalStepIndices(orderedSteps);
                  const isCircular = Boolean(wf.hasCircularEscalation || circularIdx.size > 0);
                  return renderRecordCard(
                    wf,
                    `${wf.title}${wf.workflowType ? ` (${wf.workflowType})` : ''}`,
                    [
                      isCircular
                        ? `⚠️ ${tr('Circular escalation conflict — invalid approval chain (original escalation targets preserved; human correction required before verification)', 'Konflik eskalasi melingkar — rantai persetujuan tidak valid (target eskalasi asli dipertahankan; perlu koreksi manusia sebelum verifikasi)')}`
                        : '',
                      wf.triggerCondition ? `${tr('Trigger', 'Pemicu')}: ${wf.triggerCondition}` : '',
                      wf.departmentId
                        ? `${tr('Department', 'Departemen')}: ${deptNameById.get(wf.departmentId) || `[UNRESOLVED: ${wf.departmentId}]`}`
                        : '',
                      ...orderedSteps.map((st, idx) => {
                        const approver = st.approverMemberId
                          ? memberNameById.get(st.approverMemberId) || `[UNRESOLVED: ${st.approverMemberId}]`
                          : st.approverPositionId
                            ? posTitleById.get(st.approverPositionId) || `[UNRESOLVED: ${st.approverPositionId}]`
                            : st.approverLabel || tr('Unspecified', 'Belum ditentukan');
                        const authName = st.authorityRuleId ? authorityTitleById.get(st.authorityRuleId) : undefined;
                        const stepCirc = Boolean(st.isCircularEscalation || circularIdx.has(idx));
                        return `${tr('Step', 'Langkah')} ${st.stepNumber}: ${st.action} → ${approver}${authName ? ` (${authName})` : ''}${st.escalationTarget ? ` · ${tr('Escalation', 'Eskalasi')}: ${st.escalationTarget}` : ''}${st.isFinalApproval ? ` · [${tr('FINAL APPROVAL', 'PERSETUJUAN FINAL')}]` : ''}${stepCirc ? ` · ⚠️ ${tr('Circular escalation', 'Eskalasi melingkar')}` : ''}${st.isAmbiguousApprover ? ` · ⚠️ ${tr('Ambiguous approver', 'Approver ambigu')}` : ''}`;
                      }),
                      wf.escalationConditions?.length
                        ? `${tr('Escalation Conditions', 'Kondisi Eskalasi')}: ${wf.escalationConditions.join('; ')}`
                        : '',
                      wf.unresolvedReferences?.length
                        ? `⚠️ ${tr('Unresolved references', 'Referensi belum terpecahkan')}: ${wf.unresolvedReferences.join('; ')}`
                        : '',
                    ],
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== ORGANIZATIONAL KNOWLEDGE EXPLORER TAB (Phase B4) ==================== */}
      {tab === 'explorer' && (
        <div className="stack" style={{ gap: 16 }} data-testid="ck-org-explorer-tab">
          <Card
            title={tr('Organizational Knowledge Explorer', 'Penjelajah Pengetahuan Organisasi')}
          >
            <div className="stack" style={{ gap: 12 }}>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                {tr(
                  'Query organizational structure, reporting lines, responsibilities, decision authority, SOPs, policies, and approval workflows in English or Indonesian. Strictly deterministic, company-scoped, and provenance-grounded.',
                  'Telusuri struktur organisasi, garis pelaporan, tanggung jawab, kewenangan keputusan, SOP, kebijakan, dan alur persetujuan dalam bahasa Indonesia atau Inggris. Deterministik, terisolasi per perusahaan, dan berbasis sumber.',
                )}
              </p>
              <div className="row wrap gap" style={{ alignItems: 'center' }}>
                <input
                  type="text"
                  data-testid="ck-org-explorer-input"
                  value={explorerQuery}
                  onChange={(e) => setExplorerQuery(e.target.value)}
                  placeholder={tr(
                    'e.g. "Siapa atasan Creative Director?", "SOP-CRV-01", "Who approves budget?"',
                    'mis. "Siapa atasan Creative Director?", "SOP-CRV-01", "Siapa berwenang menyetujui anggaran?"',
                  )}
                  style={{
                    flex: '1 1 320px',
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--border, rgba(0,0,0,0.14))',
                    fontSize: 13.5,
                  }}
                />
                <input
                  type="date"
                  data-testid="ck-org-explorer-date"
                  value={explorerAsOfDate}
                  onChange={(e) => setExplorerAsOfDate(e.target.value)}
                  title={tr('Reference effective date (optional)', 'Tanggal referensi efektif (opsional)')}
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--border, rgba(0,0,0,0.14))',
                    fontSize: 13,
                  }}
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="ck-org-explorer-historical"
                    checked={explorerIncludeHistorical}
                    onChange={(e) => setExplorerIncludeHistorical(e.target.checked)}
                  />
                  {tr('Include Historical', 'Sertakan Historis')}
                </label>
                {explorerQuery && (
                  <button type="button" className="btn sm" onClick={() => setExplorerQuery('')}>
                    {tr('Clear', 'Hapus')}
                  </button>
                )}
              </div>

              {!explorerQuery.trim() ? (
                <Empty
                  title={tr('Enter an organizational query to explore relationships', 'Masukkan pertanyaan organisasi untuk menelusuri relasi')}
                  desc={tr(
                    'Search by position, member name, department, SOP/Policy code, or ask about reporting lines, responsibilities, and approval authority.',
                    'Cari berdasarkan jabatan, nama anggota, departemen, kode SOP/Kebijakan, atau tanyakan garis pelaporan, tanggung jawab, dan kewenangan persetujuan.',
                  )}
                />
              ) : explorerResult ? (
                <div className="stack" style={{ gap: 12 }}>
                  <div className="row wrap gap" style={{ fontSize: 12.5 }}>
                    <Badge tone="blue">
                      {tr('Intents', 'Intent')}: {explorerResult.normalizedQuery.detectedIntents.join(', ')}
                    </Badge>
                    <Badge tone="grey">
                      {explorerResult.normalizedQuery.temporalContext.historicalMode
                        ? tr('Scope: Historical', 'Cakupan: Historis')
                        : `${tr('Effective as of', 'Efektif per')}: ${explorerResult.normalizedQuery.temporalContext.asOfDate}`}
                    </Badge>
                    {explorerResult.normalizedQuery.preservedCodes.length > 0 && (
                      <Badge tone="teal">
                        {tr('Codes', 'Kode')}: {explorerResult.normalizedQuery.preservedCodes.join(', ')}
                      </Badge>
                    )}
                    <Badge tone="grey">
                      {explorerResult.evidence.length} {tr('evidence item(s)', 'bukti ditemukan')}
                    </Badge>
                  </div>

                  {explorerResult.conflictsAndAmbiguities.length > 0 && (
                    <div
                      className="subcard"
                      style={{ borderLeft: '3px solid var(--amber, #d97706)', padding: '10px 12px' }}
                    >
                      <b>⚠️ {tr('Conflicts & Ambiguities Requiring Human Review', 'Konflik & Ambiguitas Memerlukan Tinjauan Manusia')}</b>
                      <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
                        {explorerResult.conflictsAndAmbiguities.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {explorerResult.missingInformation.length > 0 && (
                    <div
                      className="subcard"
                      style={{ borderLeft: '3px solid var(--muted, #64748b)', padding: '10px 12px' }}
                    >
                      <b>{tr('Missing / Unverified Evidence Notice', 'Catatan Bukti Belum Tersedia / Belum Terverifikasi')}</b>
                      <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
                        {explorerResult.missingInformation.map((m, idx) => (
                          <li key={idx}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {explorerResult.evidence.length > 0 && (
                    <div className="stack" style={{ gap: 10 }}>
                      {explorerResult.evidence.map((ev) => {
                        const epTone: 'teal' | 'amber' | 'blue' | 'grey' =
                          ev.epistemicStatus === 'verified_current'
                            ? 'teal'
                            : ev.epistemicStatus === 'conflicting' ||
                                ev.epistemicStatus === 'ambiguous' ||
                                ev.epistemicStatus === 'needs_review'
                              ? 'amber'
                              : ev.epistemicStatus === 'proposed'
                                ? 'blue'
                                : 'grey';
                        return (
                          <div key={ev.id} className="subcard" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div className="row between wrap gap">
                              <div className="row wrap gap" style={{ alignItems: 'center' }}>
                                <b>{ev.displayLabel}</b>
                                <Badge tone={epTone}>{ev.epistemicStatus}</Badge>
                                <Badge tone="grey">{ev.entityType}</Badge>
                                {ev.revisionRef?.versionLabel && (
                                  <Badge tone="grey">{ev.revisionRef.versionLabel}</Badge>
                                )}
                              </div>
                            </div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              <b>{tr('Relationship Path', 'Jalur Relasi')}:</b> {ev.relationshipPath.join(' → ')}
                            </div>
                            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>{ev.summary}</p>
                            <div
                              className="muted"
                              style={{
                                fontSize: 12,
                                padding: '6px 8px',
                                borderRadius: 6,
                                background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
                              }}
                            >
                              {ev.provenance.documentName ? (
                                <span>
                                  <b>{tr('Source', 'Sumber')}:</b> {ev.provenance.documentName}
                                  {ev.provenance.sourceLocation ? ` (${ev.provenance.sourceLocation})` : ''}
                                </span>
                              ) : (
                                <span>{tr('Source document not recorded', 'Dokumen sumber belum tercatat')}</span>
                              )}
                              {(ev.effectivePeriod.effectiveDate || ev.effectivePeriod.validFrom || ev.effectivePeriod.validTo) && (
                                <span>
                                  {' · '}
                                  <b>{tr('Effective', 'Berlaku')}:</b>{' '}
                                  {ev.effectivePeriod.effectiveDate || ev.effectivePeriod.validFrom || '?'} →{' '}
                                  {ev.effectivePeriod.validTo || tr('Present', 'Sekarang')}
                                </span>
                              )}
                              {ev.revisionRef?.supersedesId && (
                                <span> · {tr('Supersedes', 'Menggantikan')}: {ev.revisionRef.supersedesId}</span>
                              )}
                              {ev.revisionRef?.supersededById && (
                                <span> · {tr('Superseded by', 'Digantikan oleh')}: {ev.revisionRef.supersededById}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </Card>
        </div>
      )}

      {/* ==================== KNOWLEDGE INTEGRITY / CONFLICT CENTER TAB (Phase B5) ==================== */}
      {tab === 'conflicts' && (
        <div className="stack" style={{ gap: 16 }} data-testid="ck-conflict-center-tab">
          <Card title={tr('Knowledge Integrity & Conflict Center', 'Integritas Pengetahuan & Pusat Konflik')}>
            <div className="stack" style={{ gap: 12 }}>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                {tr(
                  'Deterministic cross-entity conflict detection across Organization, People, Authority, SOPs, Policies, and Temporal Lifecycle. Recording a review decision preserves all source records and never silently alters company data.',
                  'Deteksi konflik lintas entitas secara deterministik untuk Organisasi, Tim, Kewenangan, SOP, Kebijakan, dan Siklus Temporal. Keputusan tinjauan mempertahankan seluruh dokumen sumber dan tidak pernah mengubah data sumber secara diam-diam.',
                )}
              </p>

              {conflictReport && (
                <div className="row wrap gap" style={{ fontSize: 12.5 }}>
                  <Badge tone={conflictReport.summary.bySeverity.critical > 0 ? 'amber' : 'grey'}>
                    Critical: {conflictReport.summary.bySeverity.critical}
                  </Badge>
                  <Badge tone={conflictReport.summary.bySeverity.high > 0 ? 'amber' : 'grey'}>
                    High: {conflictReport.summary.bySeverity.high}
                  </Badge>
                  <Badge tone="blue">Medium: {conflictReport.summary.bySeverity.medium}</Badge>
                  <Badge tone="grey">Low: {conflictReport.summary.bySeverity.low}</Badge>
                  <Badge tone="teal">
                    {tr('Resolved', 'Selesai')}: {conflictReport.summary.byStatus.resolved}
                  </Badge>
                  <Badge tone="grey">
                    {tr('Accepted Risk', 'Risiko Diterima')}: {conflictReport.summary.byStatus.accepted_risk}
                  </Badge>
                </div>
              )}

              <div className="row wrap gap" style={{ alignItems: 'center' }}>
                <select
                  data-testid="ck-conflict-category-filter"
                  value={conflictCategoryFilter}
                  onChange={(e) => setConflictCategoryFilter(e.target.value as CompanyConflictCategory | 'all')}
                  style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border, rgba(0,0,0,0.14))', fontSize: 13 }}
                >
                  <option value="all">{tr('All Categories', 'Semua Kategori')}</option>
                  <option value="organization_structure">{tr('Organization Structure', 'Struktur Organisasi')}</option>
                  <option value="people_responsibilities">{tr('People & Responsibilities', 'Tim & Tanggung Jawab')}</option>
                  <option value="decision_authority">{tr('Decision Authority', 'Kewenangan Keputusan')}</option>
                  <option value="sop_policy">{tr('SOP & Policy', 'SOP & Kebijakan')}</option>
                  <option value="temporal_lifecycle">{tr('Temporal & Lifecycle', 'Temporal & Siklus Hidup')}</option>
                  <option value="cross_entity">{tr('Cross-Entity', 'Lintas Entitas')}</option>
                </select>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid="ck-conflict-historical"
                    checked={conflictIncludeHistorical}
                    onChange={(e) => setConflictIncludeHistorical(e.target.checked)}
                  />
                  {tr('Include Historical Conflicts', 'Sertakan Konflik Historis')}
                </label>
                <input
                  type="text"
                  data-testid="ck-conflict-actor"
                  value={conflictActor}
                  onChange={(e) => setConflictActor(e.target.value)}
                  placeholder={tr('Reviewer name (required)', 'Nama peninjau (wajib)')}
                  style={{ width: 180, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border, rgba(0,0,0,0.14))', fontSize: 13 }}
                />
              </div>

              {conflictActionError && (
                <div className="subcard" style={{ borderLeft: '3px solid #dc2626', padding: '8px 12px', fontSize: 13 }}>
                  ⚠️ {conflictActionError}
                </div>
              )}

              {!conflictReport || conflictReport.conflicts.length === 0 ? (
                <Empty
                  title={tr('No conflicts detected for current filter', 'Tidak ada konflik terdeteksi untuk filter saat ini')}
                  desc={tr(
                    'All active organizational, authority, SOP, policy, and temporal references are consistent.',
                    'Seluruh referensi organisasi, kewenangan, SOP, kebijakan, dan temporal yang aktif konsisten.',
                  )}
                />
              ) : (
                <div className="stack" style={{ gap: 12 }}>
                  {conflictReport.conflicts.map((conf) => {
                    const noteDraft = conflictNotesById[conf.id] ?? conf.resolutionNotes ?? '';
                    const canFinalize = Boolean(conflictActor.trim() && noteDraft.trim());
                    return (
                      <div
                        key={conf.id}
                        className="subcard"
                        data-ck-conflict={conf.id}
                        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                      >
                        <div className="row between wrap gap">
                          <div className="row wrap gap" style={{ alignItems: 'center' }}>
                            <b>{conf.title}</b>
                            <Badge tone={conf.severity === 'critical' || conf.severity === 'high' ? 'amber' : 'blue'}>
                              {conf.severity}
                            </Badge>
                            <Badge tone={conf.status === 'resolved' ? 'teal' : conf.status === 'open' ? 'amber' : 'grey'}>
                              {conf.status}
                            </Badge>
                            <Badge tone="grey">{conf.epistemicStatus}</Badge>
                            <Badge tone="grey">{conf.category}</Badge>
                            {conf.conflictScope && (
                              <Badge
                                tone={
                                  conf.conflictScope === 'internal_company'
                                    ? 'grey'
                                    : conf.conflictScope === 'cross_company_relationship'
                                      ? 'amber'
                                      : 'blue'
                                }
                              >
                                {conf.conflictScope === 'internal_company'
                                  ? tr('Internal Company', 'Internal Perusahaan')
                                  : conf.conflictScope === 'cross_company_relationship'
                                    ? tr('Cross-Company Relationship', 'Hubungan Antar-Perusahaan')
                                    : tr('External Context', 'Konteks Eksternal')}
                              </Badge>
                            )}
                            {conf.reopenedFrom && (
                              <Badge tone="amber">{tr('Reopened (Source Changed)', 'Dibuka Kembali (Sumber Berubah)')}</Badge>
                            )}
                          </div>
                        </div>

                        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>{conf.description}</p>
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          <b>{tr('Relationship Path', 'Jalur Relasi')}:</b> {conf.relationshipPath.join(' → ')}
                        </div>
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          <b>{tr('Recommended Review', 'Rekomendasi Tinjauan')}:</b> {conf.recommendedReviewAction}
                        </div>

                        {conf.evidence.length > 0 && (
                          <div
                            className="stack"
                            style={{
                              gap: 4,
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
                              fontSize: 12.5,
                            }}
                          >
                            <b>{tr('Conflicting Evidence & Provenance', 'Bukti Konflik & Sumber')}:</b>
                            {conf.evidence.map((ev, idx) => (
                              <div key={idx}>
                                • <b>{ev.label}</b> [{ev.verificationStatus}]: {ev.claim}
                                {ev.effectivePeriod ? ` · Period: ${ev.effectivePeriod}` : ''}
                                {ev.documentName ? ` · Source: ${ev.documentName}${ev.sourceLocation ? ` (${ev.sourceLocation})` : ''}` : ''}
                              </div>
                            ))}
                          </div>
                        )}

                        {conf.reopenReason && (
                          <div style={{ fontSize: 12.5, color: '#b45309' }}>⚠️ {conf.reopenReason}</div>
                        )}

                        {conf.resolvedBy && conf.resolvedAt && (
                          <div className="muted" style={{ fontSize: 12 }}>
                            {tr('Last Governance Decision', 'Keputusan Tata Kelola Terakhir')}: <b>{conf.status}</b> · {conf.resolvedBy} ({conf.resolvedAt.slice(0, 10)})
                            {conf.resolutionNotes ? ` — "${conf.resolutionNotes}"` : ''}
                          </div>
                        )}

                        <div className="row wrap gap" style={{ alignItems: 'center', marginTop: 4 }}>
                          <input
                            type="text"
                            data-ck-conflict-note={conf.id}
                            value={noteDraft}
                            onChange={(e) =>
                              setConflictNotesById((prev) => ({ ...prev, [conf.id]: e.target.value }))
                            }
                            placeholder={tr(
                              'Resolution basis / notes (required to Resolve or Accept Risk)',
                              'Dasar keputusan / catatan (wajib untuk Selesai atau Terima Risiko)',
                            )}
                            style={{
                              flex: '1 1 260px',
                              padding: '6px 10px',
                              borderRadius: 6,
                              border: '1px solid var(--border, rgba(0,0,0,0.14))',
                              fontSize: 12.5,
                            }}
                          />
                          <button
                            type="button"
                            className="btn sm"
                            data-ck-conflict-review={conf.id}
                            onClick={() => handleConflictDecision(conf.id, conf.evidenceFingerprint, 'under_review')}
                          >
                            {tr('Under Review', 'Ditinjau')}
                          </button>
                          <button
                            type="button"
                            className="btn sm primary"
                            data-ck-conflict-resolve={conf.id}
                            disabled={!canFinalize}
                            onClick={() => handleConflictDecision(conf.id, conf.evidenceFingerprint, 'resolved')}
                          >
                            {tr('Mark Resolved', 'Tandai Selesai')}
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            data-ck-conflict-accept={conf.id}
                            disabled={!canFinalize}
                            onClick={() => handleConflictDecision(conf.id, conf.evidenceFingerprint, 'accepted_risk')}
                          >
                            {tr('Accept Risk', 'Terima Risiko')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ==================== FINDINGS, IDEAS & GAPS TAB ==================== */}
      {tab === 'findings' && (
        <Card
          title={tr(`Operational Info, Decisions, Proposed Ideas & Missing Information (${filterVisible(scoped.documentFindings).length})`, `Info Operasional, Keputusan, Ide & Informasi Belum Tersedia (${filterVisible(scoped.documentFindings).length})`)}
        >
          {filterVisible(scoped.documentFindings).length === 0 ? (
            <Empty title={tr('No findings recorded yet', 'Belum ada temuan dokumen')} desc={tr('Extracted operational facts, owner decisions, proposed ideas, missing information, and conflicts appear here.', 'Fakta operasional, keputusan owner, ide usulan, informasi yang kurang, dan konflik akan tampil di sini.')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {filterVisible(scoped.documentFindings).map((fn) =>
                renderRecordCard(fn, fn.title, [
                  fn.summary,
                  fn.subjectCompanyName ? `${tr('Subject Entity', 'Entitas Subjek')}: ${fn.subjectCompanyName}` : '',
                  fn.contextCategory ? `${tr('Context Category', 'Kategori Konteks')}: ${fn.contextCategory}` : '',
                  fn.interCompanyRelation ? `${tr('Inter-Company Relation', 'Relasi Antar-Perusahaan')}: ${fn.interCompanyRelation}` : '',
                  fn.periodLabel ? `Period: ${fn.periodLabel}` : '',
                  fn.relatedEntities?.length ? `Related: ${fn.relatedEntities.join(', ')}` : '',
                ]),
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
