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
  detectCompanyConflicts,
  emptyCompanyKnowledgeState,
  getCompanyScopedKnowledge,
  getRecordsByDocumentId,
  ingestCompanyDocument,
  loadCompanyKnowledgeState,
  reprocessCompanyDocument,
  saveCompanyKnowledgeState,
  updateCompanyRecordStatus,
  type AnyCompanyKnowledgeEntity,
  type CompanyDocument,
  type CompanyEntityType,
  type CompanyKnowledgeState,
  type CompanyVerificationStatus,
  type DocumentLearningResult,
  type DocumentProgressUpdate,
} from '../ai/companyKnowledge';

type SectionKey =
  | 'overview'
  | 'documents'
  | 'profile'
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
  { key: 'documents', labelEn: 'Documents & Upload', labelId: 'Dokumen & Upload' },
  { key: 'profile', labelEn: 'Company Profile', labelId: 'Profil Perusahaan' },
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
  return tr('Archived', 'Diarsipkan');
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
  const [showArchived, setShowArchived] = useState(false);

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
    setUploadingFile({ name: doc.fileName, type: doc.format.toUpperCase(), size: doc.sizeBytes || 0 });
    setProgress({ stage: 'understanding', percent: 20, detail: tr(`Reprocessing ${doc.fileName}...`, `Memproses ulang ${doc.fileName}...`) });
    try {
      const aiSettings = resolveAiSettings(appState.settings.ai);
      const result = await reprocessCompanyDocument({
        state: ckState,
        companyId: activeCompanyId,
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

  const brandNameById = useMemo(
    () => new Map(scoped.brands.map((b) => [b.id, b.name])),
    [scoped.brands],
  );

  const renderRecordCard = (item: AnyCompanyKnowledgeEntity, title: string, bodyLines: string[]) => {
    const linkedBrandName =
      ('brandName' in item && item.brandName) ||
      ('brandId' in item && item.brandId ? brandNameById.get(item.brandId) : undefined);
    const isAggPerf = item.entityType === 'performance_record' && Boolean(item.isAggregate);
    const perfNature = item.entityType === 'performance_record' ? item.recordNature : undefined;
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
        </div>
        <div className="row gap" style={{ flexWrap: 'wrap' }}>
          {item.status !== 'verified' && (
            <button
              type="button"
              className="btn sm primary"
              data-ck-verify={item.id}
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

      {(item.documentName || item.sourceLocation || item.sourceExcerpt) && (
        <div
          style={{
            marginTop: 4,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
            fontSize: 12,
          }}
        >
          <div className="muted">
            <b>{tr('Source', 'Sumber')}:</b> {item.documentName || tr('Manual Entry', 'Input Manual')}
            {item.sourceLocation ? ` · ${item.sourceLocation}` : ''}
            {item.extractedAt ? ` · ${new Date(item.extractedAt).toLocaleString()}` : ''}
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
              {activeCompanyName
                ? `${tr('Company', 'Perusahaan')}: ${activeCompanyName}`
                : tr('No Active Company Selected', 'Belum Ada Perusahaan Aktif')}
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

      <nav className="tabs" style={{ flexWrap: 'wrap' }}>
        {SECTIONS.map((s) => (
          <a
            key={s.key}
            href="#/company-knowledge"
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

      {/* ==================== DOCUMENTS & UPLOAD TAB ==================== */}
      {tab === 'documents' && (
        <div className="stack" style={{ gap: 16 }}>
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
                        <b>{doc.fileName}</b>
                        <Badge tone="grey">{doc.format.toUpperCase()}</Badge>
                        <Badge tone={statusTone(doc.status)}>{statusLabel(doc.status, tr)}</Badge>
                        <Badge tone={doc.ingestionStatus === 'indexed' ? 'teal' : doc.ingestionStatus === 'failed' ? 'amber' : 'blue'}>
                          {doc.ingestionStatus}
                        </Badge>
                      </div>
                      <div className="row gap wrap">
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

      {/* ==================== PROFILE TAB ==================== */}
      {tab === 'profile' && (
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
