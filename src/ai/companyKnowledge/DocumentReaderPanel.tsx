/**
 * Phase D3.1 — Original Document Reader & Extracted Text Reader UI
 *
 * Editorial 3-column reading experience aligned with Creative Workflow's design system:
 * - Off-white (#FAF9F6), Charcoal (#1E242B), Dark Grey (#4B5563), Navy accent (#1B365D).
 * - Left: Company-scoped Document Library + Section/Page/Sheet Outline TOC.
 * - Center: Full Extracted Text Reader with table rendering, in-document search,
 *   unreadable-location warnings, and honest Extracted-Text disclosure.
 * - Right (collapsible): Document Metadata, Provenance & visually separated Extracted Records panel
 *   with Click-to-Source jump.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CompanyDocument, CompanyKnowledgeState } from './types';
import {
  buildDocumentReaderModel,
  getExtractedRecordsForDocument,
  listCompanyDocumentsForReader,
  parseReaderBlocks,
  resolveSourceLocationTarget,
  searchWithinDocument,
  type DocumentLinkedRecordSummary,
  type SourceLocationResolution,
} from './documentReader';

export interface DocumentReaderJumpTarget {
  documentId: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
  nonce: number;
}

interface DocumentReaderPanelProps {
  ckState: CompanyKnowledgeState;
  companyId: string;
  companyName: string;
  initialDocumentId?: string | null;
  jumpTarget?: DocumentReaderJumpTarget | null;
  tr: (en: string, id: string) => string;
  onClose?: () => void;
}

const COLORS = {
  offWhite: '#FAF9F6',
  paper: '#FFFFFF',
  charcoal: '#1E242B',
  darkGrey: '#4B5563',
  muted: '#6B7280',
  border: '#E5E7EB',
  navy: '#1B365D',
  navySoft: '#EEF2F7',
  amberBg: '#FEF9EC',
  amberBorder: '#E9C46A',
  amberText: '#7C4D03',
  tealBg: '#ECFDF5',
  tealText: '#065F46',
};

function formatBytesShort(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function highlightMatches(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark
        key={idx}
        style={{
          background: '#FDE68A',
          color: COLORS.charcoal,
          padding: '0 2px',
          borderRadius: 2,
        }}
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export const DocumentReaderPanel: React.FC<DocumentReaderPanelProps> = ({
  ckState,
  companyId,
  companyName,
  initialDocumentId,
  jumpTarget,
  tr,
  onClose,
}) => {
  const [libraryQuery, setLibraryQuery] = useState('');
  const [activeDocId, setActiveDocId] = useState<string | null>(initialDocumentId || null);
  const [docSearchQuery, setDocSearchQuery] = useState('');
  const [activeHitCursor, setActiveHitCursor] = useState(0);
  const [activeSectionIdx, setActiveSectionIdx] = useState<number | null>(null);
  const [jumpNotice, setJumpNotice] = useState<SourceLocationResolution | null>(null);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const sectionRefs = useRef<Record<number, HTMLElement | null>>({});

  const companyDocs = useMemo(
    () => listCompanyDocumentsForReader(ckState, companyId, libraryQuery),
    [ckState, companyId, libraryQuery],
  );

  const allCompanyDocs = useMemo(
    () => listCompanyDocumentsForReader(ckState, companyId),
    [ckState, companyId],
  );

  // Sync initial selection when switching company or opening a specific doc
  useEffect(() => {
    if (initialDocumentId && allCompanyDocs.some((d) => d.id === initialDocumentId)) {
      setActiveDocId(initialDocumentId);
      return;
    }
    if (!activeDocId || !allCompanyDocs.some((d) => d.id === activeDocId)) {
      setActiveDocId(allCompanyDocs[0]?.id || null);
    }
  }, [companyId, initialDocumentId, allCompanyDocs]);

  const activeDoc: CompanyDocument | undefined = useMemo(
    () => allCompanyDocs.find((d) => d.id === activeDocId),
    [allCompanyDocs, activeDocId],
  );

  const readerModel = useMemo(
    () => (activeDoc ? buildDocumentReaderModel(activeDoc) : null),
    [activeDoc],
  );

  const searchResult = useMemo(
    () => (readerModel ? searchWithinDocument(readerModel, docSearchQuery) : { query: '', totalMatches: 0, hits: [] }),
    [readerModel, docSearchQuery],
  );

  const linkedRecords = useMemo(
    () => (activeDoc ? getExtractedRecordsForDocument(ckState, companyId, activeDoc.id) : []),
    [ckState, companyId, activeDoc],
  );

  const scrollToSection = (idx: number) => {
    setActiveSectionIdx(idx);
    const el = sectionRefs.current[idx];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Handle external Click-to-Source jumpTarget
  useEffect(() => {
    if (!jumpTarget) return;
    const targetDoc = allCompanyDocs.find((d) => d.id === jumpTarget.documentId);
    if (!targetDoc) return;
    setActiveDocId(targetDoc.id);
    const res = resolveSourceLocationTarget(targetDoc, jumpTarget.sourceLocation, jumpTarget.sourceExcerpt);
    setJumpNotice(res);
    if (res.matched && typeof res.sectionIndex === 'number') {
      const idx = res.sectionIndex;
      setActiveSectionIdx(idx);
      setTimeout(() => {
        const el = sectionRefs.current[idx];
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 80);
    } else {
      setActiveSectionIdx(null);
    }
  }, [jumpTarget, allCompanyDocs]);

  const handleRecordClick = (rec: DocumentLinkedRecordSummary) => {
    setSelectedRecordId(rec.id);
    if (!activeDoc) return;
    const res = resolveSourceLocationTarget(activeDoc, rec.sourceLocation, rec.sourceExcerpt);
    setJumpNotice(res);
    if (res.matched && typeof res.sectionIndex === 'number') {
      scrollToSection(res.sectionIndex);
    }
  };

  const handleStepSearchHit = (delta: number) => {
    if (searchResult.hits.length === 0) return;
    const nextIdx = (activeHitCursor + delta + searchResult.hits.length) % searchResult.hits.length;
    setActiveHitCursor(nextIdx);
    scrollToSection(searchResult.hits[nextIdx].sectionIndex);
  };

  return (
    <div
      data-testid="ck-document-reader"
      style={{
        background: COLORS.offWhite,
        border: `1px solid ${COLORS.border}`,
        borderRadius: 14,
        overflow: 'hidden',
        color: COLORS.charcoal,
      }}
    >
      {/* Top Reader Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '12px 18px',
          background: COLORS.paper,
          borderBottom: `1px solid ${COLORS.border}`,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: COLORS.navy,
              background: COLORS.navySoft,
              padding: '3px 8px',
              borderRadius: 6,
            }}
          >
            {tr('Document Reader', 'Pembaca Dokumen')}
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: COLORS.charcoal }}>{companyName}</span>
          <span style={{ fontSize: 12, color: COLORS.muted }}>
            · {allCompanyDocs.length} {tr('document(s)', 'dokumen')}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn sm"
            data-testid="reader-toggle-right-panel"
            onClick={() => setShowRightPanel((v) => !v)}
          >
            {showRightPanel
              ? tr(`Hide Extracted (${linkedRecords.length})`, `Tutup Ekstraksi (${linkedRecords.length})`)
              : tr(`Show Extracted (${linkedRecords.length})`, `Lihat Ekstraksi (${linkedRecords.length})`)}
          </button>
          {onClose && (
            <button type="button" className="btn sm" onClick={onClose}>
              {tr('Close Reader', 'Tutup Pembaca')}
            </button>
          )}
        </div>
      </div>

      {/* 3-Column Editorial Body */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: showRightPanel ? '260px minmax(0, 1fr) 320px' : '260px minmax(0, 1fr)',
          gridTemplateRows: 'minmax(0, 1fr)',
          height: 'min(76vh, calc(100vh - 220px))',
          minHeight: 480,
          overflow: 'hidden',
        }}
      >
        {/* LEFT COLUMN: Document Library + Section Outline */}
        <aside
          data-testid="reader-left-nav"
          style={{
            borderRight: `1px solid ${COLORS.border}`,
            background: COLORS.offWhite,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: 12, borderBottom: `1px solid ${COLORS.border}` }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: COLORS.darkGrey, marginBottom: 6 }}>
              {tr('Document Library', 'Daftar Dokumen')}
            </div>
            <input
              type="text"
              value={libraryQuery}
              onChange={(e) => setLibraryQuery(e.target.value)}
              placeholder={tr('Filter documents…', 'Cari dokumen…')}
              data-testid="reader-library-search"
              style={{
                width: '100%',
                padding: '6px 9px',
                fontSize: 12.5,
                borderRadius: 7,
                border: `1px solid ${COLORS.border}`,
                background: COLORS.paper,
                color: COLORS.charcoal,
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ overflowY: 'auto', maxHeight: '34%', borderBottom: `1px solid ${COLORS.border}`, padding: 8 }}>
            {companyDocs.length === 0 ? (
              <div style={{ fontSize: 12, color: COLORS.muted, padding: 8 }}>
                {tr('No documents match.', 'Tidak ada dokumen ditemukan.')}
              </div>
            ) : (
              companyDocs.map((doc) => {
                const isActive = doc.id === activeDocId;
                const pc = doc.processingCompleteness;
                const pct = pc && pc.totalSections > 0 ? Math.round((pc.processedSections / pc.totalSections) * 100) : null;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    data-testid={`reader-doc-item-${doc.id}`}
                    onClick={() => {
                      setActiveDocId(doc.id);
                      setActiveSectionIdx(null);
                      setJumpNotice(null);
                      setDocSearchQuery('');
                      setSelectedRecordId(null);
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 10px',
                      marginBottom: 4,
                      borderRadius: 8,
                      border: isActive ? `1px solid ${COLORS.navy}` : '1px solid transparent',
                      background: isActive ? COLORS.paper : 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: 12.5, fontWeight: isActive ? 700 : 600, color: COLORS.charcoal, wordBreak: 'break-word' }}>
                      {doc.fileName}
                    </div>
                    <div style={{ fontSize: 11, color: COLORS.muted, marginTop: 3 }}>
                      {(doc.format || 'unknown').toUpperCase()} · {doc.ingestionStatus}
                      {pct !== null ? ` · ${pct}%` : ''}
                    </div>
                    <div style={{ fontSize: 10.5, color: COLORS.muted, marginTop: 1 }}>
                      {doc.createdAt ? new Date(doc.createdAt).toLocaleDateString() : ''}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Outline / TOC */}
          <div style={{ padding: '10px 12px 6px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: COLORS.darkGrey }}>
            {tr('Sections / Pages', 'Navigasi Bagian / Halaman')} ({readerModel?.sections.length ?? 0})
          </div>
          <div style={{ overflowY: 'auto', flex: 1, padding: '0 8px 12px' }}>
            {readerModel?.sections.map((sec) => {
              const isCurrent = activeSectionIdx === sec.index;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`reader-toc-${sec.index}`}
                  onClick={() => scrollToSection(sec.index)}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '6px 9px',
                    marginBottom: 2,
                    borderRadius: 6,
                    border: 'none',
                    background: isCurrent ? COLORS.navySoft : 'transparent',
                    color: isCurrent ? COLORS.navy : COLORS.darkGrey,
                    fontWeight: isCurrent ? 700 : 500,
                    fontSize: 12,
                    cursor: 'pointer',
                    lineHeight: 1.35,
                  }}
                >
                  {sec.heading}
                </button>
              );
            })}
          </div>
        </aside>

        {/* CENTER COLUMN: Editorial Full Extracted Text Reader */}
        <main
          data-testid="reader-main-content"
          style={{
            background: COLORS.paper,
            overflowY: 'auto',
            minHeight: 0,
            padding: '22px 28px',
          }}
        >
          {!readerModel ? (
            <div style={{ padding: 32, textAlign: 'center', color: COLORS.muted }}>
              {tr('Select a document from the library to read its full content.', 'Pilih dokumen dari daftar di kiri untuk membaca isi lengkapnya.')}
            </div>
          ) : (
            <div style={{ maxWidth: 780, margin: '0 auto' }}>
              {/* Document Header */}
              <div style={{ borderBottom: `1px solid ${COLORS.border}`, paddingBottom: 14, marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <span
                    data-testid="reader-mode-badge"
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      color: COLORS.navy,
                      background: COLORS.navySoft,
                      padding: '2px 8px',
                      borderRadius: 5,
                    }}
                  >
                    {tr('Extracted Text View', 'Tampilan Teks Terekstrak')}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: COLORS.darkGrey, background: '#F3F4F6', padding: '2px 7px', borderRadius: 5 }}>
                    {(readerModel.format || 'unknown').toUpperCase()}
                  </span>
                  <span style={{ fontSize: 11, color: COLORS.muted }}>
                    {formatBytesShort(readerModel.sizeBytes)} · {readerModel.totalChars.toLocaleString()} {tr('chars', 'karakter')}
                    {readerModel.completenessPercent !== null ? ` · ${readerModel.completenessPercent}% ${tr('complete', 'lengkap')}` : ''}
                  </span>
                </div>

                <h2 style={{ margin: '4px 0 6px', fontSize: 20, fontWeight: 700, color: COLORS.charcoal, lineHeight: 1.3 }}>
                  {readerModel.title}
                </h2>
                <div style={{ fontSize: 12, color: COLORS.muted }}>
                  {tr('File', 'Berkas')}: <b>{readerModel.fileName}</b> · {tr('Uploaded', 'Diunggah')}:{' '}
                  {readerModel.uploadedAt ? new Date(readerModel.uploadedAt).toLocaleString() : '—'} ·{' '}
                  {tr('Ingestion', 'Status')}: <b>{readerModel.ingestionStatus}</b>
                </div>

                {/* Honest Original Binary Disclosure */}
                <div
                  data-testid="reader-binary-disclosure"
                  style={{
                    marginTop: 10,
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: COLORS.offWhite,
                    border: `1px solid ${COLORS.border}`,
                    fontSize: 12,
                    color: COLORS.darkGrey,
                    lineHeight: 1.45,
                  }}
                >
                  {tr(
                    'Reading full extracted text verbatim (not an AI summary). Original binary file bytes are not stored in primary IndexedDB to preserve local performance; visual original-file viewing is prepared for a future phase.',
                    'Menampilkan teks lengkap hasil ekstraksi lokal secara verbatim (bukan ringkasan AI). File biner asli tidak disimpan di IndexedDB utama demi menjaga performa lokal; penampil file biner asli disiapkan untuk fase berikutnya.',
                  )}
                </div>
              </div>

              {/* In-Document Search Bar */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 16,
                  padding: '8px 10px',
                  borderRadius: 9,
                  background: COLORS.offWhite,
                  border: `1px solid ${COLORS.border}`,
                }}
              >
                <input
                  type="text"
                  value={docSearchQuery}
                  onChange={(e) => {
                    setDocSearchQuery(e.target.value);
                    setActiveHitCursor(0);
                  }}
                  placeholder={tr('Search inside this document…', 'Cari teks di dalam dokumen ini…')}
                  data-testid="reader-in-doc-search"
                  style={{
                    flex: 1,
                    border: 'none',
                    background: 'transparent',
                    fontSize: 13,
                    color: COLORS.charcoal,
                    outline: 'none',
                  }}
                />
                {docSearchQuery.trim() && (
                  <>
                    <span data-testid="reader-search-count" style={{ fontSize: 12, color: COLORS.navy, fontWeight: 600 }}>
                      {searchResult.totalMatches} {tr('match(es)', 'kecocokan')} ({searchResult.hits.length} {tr('section(s)', 'bagian')})
                    </span>
                    <button type="button" className="btn sm" onClick={() => handleStepSearchHit(-1)} disabled={searchResult.hits.length === 0}>
                      ↑
                    </button>
                    <button type="button" className="btn sm" onClick={() => handleStepSearchHit(1)} disabled={searchResult.hits.length === 0}>
                      ↓
                    </button>
                  </>
                )}
              </div>

              {/* Click-to-Source Navigation Banner */}
              {jumpNotice && (
                <div
                  data-testid="reader-jump-notice"
                  style={{
                    marginBottom: 16,
                    padding: '9px 12px',
                    borderRadius: 8,
                    background: jumpNotice.matched ? COLORS.navySoft : COLORS.amberBg,
                    border: `1px solid ${jumpNotice.matched ? COLORS.navy : COLORS.amberBorder}`,
                    fontSize: 12.5,
                    color: jumpNotice.matched ? COLORS.navy : COLORS.amberText,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <span>
                    <b>{tr('Source Location', 'Lokasi Sumber')}:</b> {jumpNotice.reportedLocation}
                    {jumpNotice.matched
                      ? ` · ${tr('Navigated to matching section', 'Menuju bagian yang sesuai')}`
                      : ` · ${jumpNotice.note || tr('Exact page/section not matched; displaying reported location.', 'Bagian persis tidak ditemukan; menampilkan informasi lokasi yang tersedia.')}`}
                  </span>
                  <button type="button" className="btn sm" onClick={() => setJumpNotice(null)}>
                    ×
                  </button>
                </div>
              )}

              {/* Unreadable / Failed Locations Callout */}
              {(readerModel.unreadableLocations.length > 0 || readerModel.errors.length > 0) && (
                <div
                  data-testid="reader-unreadable-callout"
                  style={{
                    marginBottom: 18,
                    padding: '12px 14px',
                    borderRadius: 9,
                    background: COLORS.amberBg,
                    border: `1px solid ${COLORS.amberBorder}`,
                    color: COLORS.amberText,
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    {tr('Unreadable or Incomplete Sections Detected', 'Bagian yang Gagal Dibaca / Tidak Terekstrak')}
                  </div>
                  <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                    {readerModel.unreadableLocations.map((u, idx) => (
                      <li key={idx} style={{ marginBottom: 2 }}>
                        <b>{u.location}:</b> {u.reason}
                      </li>
                    ))}
                    {readerModel.errors.map((err, idx) => (
                      <li key={`err-${idx}`} style={{ marginBottom: 2 }}>
                        {err}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Document Body Sections */}
              {!readerModel.hasReadableContent ? (
                <div style={{ padding: 24, borderRadius: 10, background: COLORS.offWhite, border: `1px solid ${COLORS.border}`, color: COLORS.darkGrey, fontSize: 13.5 }}>
                  {tr('No readable text content is stored for this document.', 'Tidak ada konten teks yang dapat dibaca pada dokumen ini.')}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                  {readerModel.sections.map((sec) => {
                    const isHighlighted = activeSectionIdx === sec.index;
                    const blocks = parseReaderBlocks(sec.text);
                    return (
                      <section
                        key={sec.id}
                        ref={(el) => {
                          sectionRefs.current[sec.index] = el;
                        }}
                        data-testid={`reader-section-${sec.index}`}
                        style={{
                          padding: isHighlighted ? '16px 18px' : '4px 0',
                          borderRadius: 10,
                          border: isHighlighted ? `1.5px solid ${COLORS.navy}` : '1.5px solid transparent',
                          background: isHighlighted ? '#F8FAFC' : 'transparent',
                          transition: 'background 0.2s ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, borderBottom: `1px solid ${COLORS.border}`, paddingBottom: 6, marginBottom: 10 }}>
                          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: COLORS.navy }}>
                            {highlightMatches(sec.heading, docSearchQuery)}
                          </h3>
                          <span style={{ fontSize: 11, color: COLORS.muted, whiteSpace: 'nowrap' }}>
                            {sec.location}
                          </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          {blocks.map((block, bIdx) => {
                            if (block.type === 'table') {
                              return (
                                <div key={bIdx} style={{ overflowX: 'auto', border: `1px solid ${COLORS.border}`, borderRadius: 8 }}>
                                  <table
                                    style={{
                                      width: '100%',
                                      borderCollapse: 'collapse',
                                      fontSize: 12.5,
                                      lineHeight: 1.45,
                                    }}
                                  >
                                    <thead>
                                      <tr style={{ background: COLORS.offWhite }}>
                                        {block.headers.map((h, hIdx) => (
                                          <th
                                            key={hIdx}
                                            style={{
                                              textAlign: 'left',
                                              padding: '8px 10px',
                                              borderBottom: `1px solid ${COLORS.border}`,
                                              color: COLORS.charcoal,
                                              fontWeight: 700,
                                            }}
                                          >
                                            {highlightMatches(h, docSearchQuery)}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {block.rows.map((row, rIdx) => (
                                        <tr key={rIdx} style={{ background: rIdx % 2 === 1 ? '#FCFCFB' : COLORS.paper }}>
                                          {row.map((cell, cIdx) => (
                                            <td
                                              key={cIdx}
                                              style={{
                                                padding: '7px 10px',
                                                borderBottom: `1px solid ${COLORS.border}`,
                                                color: COLORS.charcoal,
                                                verticalAlign: 'top',
                                              }}
                                            >
                                              {highlightMatches(cell, docSearchQuery)}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              );
                            }
                            if (block.type === 'list') {
                              return (
                                <ul key={bIdx} style={{ margin: 0, paddingLeft: 20, fontSize: 13.5, lineHeight: 1.65, color: COLORS.charcoal }}>
                                  {block.items.map((item, iIdx) => (
                                    <li key={iIdx} style={{ marginBottom: 4 }}>
                                      {highlightMatches(item.replace(/^[-*•]\s+/, ''), docSearchQuery)}
                                    </li>
                                  ))}
                                </ul>
                              );
                            }
                            return (
                              <p
                                key={bIdx}
                                style={{
                                  margin: 0,
                                  fontSize: 13.8,
                                  lineHeight: 1.7,
                                  color: COLORS.charcoal,
                                  whiteSpace: 'pre-wrap',
                                }}
                              >
                                {highlightMatches(block.text, docSearchQuery)}
                              </p>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </main>

        {/* RIGHT COLUMN (Collapsible): Metadata + Extracted Records Side Panel */}
        {showRightPanel && (
          <aside
            data-testid="reader-extracted-panel"
            style={{
              borderLeft: `1px solid ${COLORS.border}`,
              background: COLORS.offWhite,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: 12, borderBottom: `1px solid ${COLORS.border}`, background: COLORS.paper }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: COLORS.navy }}>
                {tr('Extracted Records (Separate from Source)', 'Hasil Ekstraksi (Terpisah dari Sumber)')}
              </div>
              <div style={{ fontSize: 11.5, color: COLORS.muted, marginTop: 2 }}>
                {linkedRecords.length} {tr('record(s) · Click a record to locate its source', 'rekaman · Klik untuk melompat ke sumber')}
              </div>
            </div>

            <div style={{ overflowY: 'auto', flex: 1, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {linkedRecords.length === 0 ? (
                <div style={{ fontSize: 12, color: COLORS.muted, padding: 8 }}>
                  {tr('No extracted records linked to this document.', 'Belum ada hasil ekstraksi dari dokumen ini.')}
                </div>
              ) : (
                linkedRecords.map((rec) => {
                  const isSel = selectedRecordId === rec.id;
                  const isExt = rec.dataScope === 'external_context' || rec.entityRole === 'related';
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      data-testid={`reader-extracted-rec-${rec.id}`}
                      onClick={() => handleRecordClick(rec)}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 11px',
                        borderRadius: 9,
                        border: isSel ? `1.5px solid ${COLORS.navy}` : `1px solid ${COLORS.border}`,
                        background: COLORS.paper,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginBottom: 4 }}>
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#F3F4F6', color: COLORS.darkGrey }}>
                          {rec.entityType}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: 4,
                            background: rec.status === 'verified' ? COLORS.tealBg : COLORS.amberBg,
                            color: rec.status === 'verified' ? COLORS.tealText : COLORS.amberText,
                          }}
                        >
                          {rec.status}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: 4,
                            background: isExt ? COLORS.navySoft : '#F3F4F6',
                            color: isExt ? COLORS.navy : COLORS.darkGrey,
                          }}
                        >
                          {isExt ? 'external_context' : 'internal'}
                        </span>
                      </div>

                      <div style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.charcoal, lineHeight: 1.35 }}>
                        {rec.label}
                      </div>

                      {rec.subjectCompanyName && (
                        <div style={{ fontSize: 11, color: COLORS.navy, marginTop: 2 }}>
                          {tr('Subject', 'Entitas')}: {rec.subjectCompanyName}
                        </div>
                      )}

                      {rec.summary && (
                        <div style={{ fontSize: 11.5, color: COLORS.darkGrey, marginTop: 4, lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {rec.summary}
                        </div>
                      )}

                      {rec.sourceLocation && (
                        <div style={{ fontSize: 10.5, color: COLORS.muted, marginTop: 5 }}>
                          ↗ {rec.sourceLocation}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
