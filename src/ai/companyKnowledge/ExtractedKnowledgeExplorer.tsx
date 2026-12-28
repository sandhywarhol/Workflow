/**
 * Phase D3.2 — Unified Extracted Knowledge Explorer UI
 *
 * Editorial 3-column knowledge browser aligned with Creative Workflow's design system:
 * - Off-white (#FAF9F6), Paper (#FFFFFF), Charcoal (#1E242B), Dark Grey (#4B5563), Navy accent (#1B365D).
 * - Left Sidebar: 13 canonical categories with live record counts & empty-category indicators.
 * - Center Main Content: Editorial record cards with Subject Company, Role, Scope, Status, Source, Temporal badges.
 * - Right Detail Inspector: Full structured details, Provenance, Click-to-Source into D3.1 Document Reader,
 *   Temporal metadata, Revision History, Related Entities, and B5 Conflicts.
 * - Pure derived view over authoritative `CompanyKnowledgeState` (zero mutation, zero duplication).
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { CompanyKnowledgeState, CompanyVerificationStatus } from './types';
import {
  buildExtractedKnowledgeExplorerDataset,
  DEFAULT_EXPLORER_FILTERS,
  EXPLORER_CATEGORIES,
  filterExplorerRecords,
  type ExplorerCategoryKey,
  type ExplorerFilterState,
  type ExplorerRecordItem,
} from './extractedExplorer';

interface ExtractedKnowledgeExplorerProps {
  ckState: CompanyKnowledgeState;
  companyId: string;
  companyName: string;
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
  amberBg: '#FEF9EC',
  amberBorder: '#E9C46A',
  amberText: '#7C4D03',
  tealBg: '#ECFDF5',
  tealText: '#065F46',
  redBg: '#FEF2F2',
  redBorder: '#FECACA',
  redText: '#991B1B',
};

export const ExtractedKnowledgeExplorer: React.FC<ExtractedKnowledgeExplorerProps> = ({
  ckState,
  companyId,
  companyName,
  tr,
  onOpenSourceInReader,
}) => {
  const [filters, setFilters] = useState<ExplorerFilterState>(DEFAULT_EXPLORER_FILTERS);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const dataset = useMemo(
    () => buildExtractedKnowledgeExplorerDataset(ckState, companyId, companyName),
    [ckState, companyId, companyName],
  );

  // Reset company-specific filter selections if company changes
  useEffect(() => {
    setFilters(DEFAULT_EXPLORER_FILTERS);
    setSelectedRecordId(null);
  }, [companyId]);

  const filteredRecords = useMemo(
    () => filterExplorerRecords(dataset.allRecords, filters),
    [dataset.allRecords, filters],
  );

  const selectedRecord: ExplorerRecordItem | undefined = useMemo(() => {
    if (selectedRecordId) {
      const found = filteredRecords.find((r) => r.id === selectedRecordId);
      if (found) return found;
    }
    return filteredRecords[0];
  }, [filteredRecords, selectedRecordId]);

  const hasActiveFilters =
    filters.category !== 'all' ||
    filters.scope !== 'all' ||
    filters.subjectCompany !== 'all' ||
    filters.status !== 'all' ||
    filters.documentId !== 'all' ||
    filters.temporal !== 'all' ||
    filters.query.trim().length > 0;

  return (
    <div
      data-testid="ck-extracted-explorer"
      style={{
        background: C.offWhite,
        border: `1px solid ${C.border}`,
        borderRadius: 14,
        overflow: 'hidden',
        color: C.charcoal,
      }}
    >
      {/* Top Header + Lexical Search & Faceted Filters */}
      <div
        style={{
          padding: '14px 18px',
          background: C.paper,
          borderBottom: `1px solid ${C.border}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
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
              {tr('Extracted Knowledge Explorer', 'Penjelajah Pengetahuan Terekstrak')}
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{companyName}</span>
            <span style={{ fontSize: 12, color: C.muted }}>
              · {filteredRecords.length} / {dataset.allRecords.length} {tr('record(s)', 'rekaman')}
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              className="btn sm"
              data-testid="explorer-reset-filters"
              onClick={() => setFilters(DEFAULT_EXPLORER_FILTERS)}
            >
              {tr('Reset Filters', 'Reset Filter')}
            </button>
          )}
        </div>

        {/* Search + Filter Controls */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input
            type="text"
            value={filters.query}
            onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
            placeholder={tr('Lexical search across categories (entity, role, product, finding)…', 'Pencarian leksikal lintas kategori (entitas, jabatan, produk, temuan)…')}
            data-testid="explorer-search-input"
            style={{
              flex: '1 1 240px',
              padding: '6px 10px',
              fontSize: 12.5,
              borderRadius: 7,
              border: `1px solid ${C.border}`,
              background: C.offWhite,
              color: C.charcoal,
            }}
          />

          <select
            value={filters.scope}
            onChange={(e) => setFilters((f) => ({ ...f, scope: e.target.value as ExplorerFilterState['scope'] }))}
            data-testid="explorer-filter-scope"
            style={{ padding: '6px 8px', fontSize: 12, borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, color: C.charcoal }}
          >
            <option value="all">{tr('All Scopes', 'Semua Scope')}</option>
            <option value="primary_internal">{tr('Primary / Internal', 'Primary / Internal')}</option>
            <option value="related_external">{tr('Related / External Context', 'Related / Konteks Eksternal')}</option>
          </select>

          <select
            value={filters.subjectCompany}
            onChange={(e) => setFilters((f) => ({ ...f, subjectCompany: e.target.value }))}
            data-testid="explorer-filter-subject"
            style={{ padding: '6px 8px', fontSize: 12, borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, color: C.charcoal, maxWidth: 210 }}
          >
            <option value="all">{tr('All Subject Companies', 'Semua Perusahaan Subjek')}</option>
            {dataset.subjectCompanies.map((sc) => (
              <option key={sc} value={sc}>
                {sc}
              </option>
            ))}
          </select>

          <select
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as CompanyVerificationStatus | 'all' }))}
            data-testid="explorer-filter-status"
            style={{ padding: '6px 8px', fontSize: 12, borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, color: C.charcoal }}
          >
            <option value="all">{tr('All Statuses', 'Semua Status')}</option>
            <option value="verified">verified</option>
            <option value="needs_review">needs_review</option>
            <option value="proposed">proposed</option>
            <option value="superseded">superseded</option>
            <option value="archived">archived</option>
          </select>

          <select
            value={filters.temporal}
            onChange={(e) => setFilters((f) => ({ ...f, temporal: e.target.value as ExplorerFilterState['temporal'] }))}
            data-testid="explorer-filter-temporal"
            style={{ padding: '6px 8px', fontSize: 12, borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, color: C.charcoal }}
          >
            <option value="all">{tr('Current & Historical', 'Aktif & Historis')}</option>
            <option value="current">{tr('Current Only', 'Aktif Saja')}</option>
            <option value="historical">{tr('Historical Only', 'Historis Saja')}</option>
          </select>

          <select
            value={filters.documentId}
            onChange={(e) => setFilters((f) => ({ ...f, documentId: e.target.value }))}
            data-testid="explorer-filter-doc"
            style={{ padding: '6px 8px', fontSize: 12, borderRadius: 7, border: `1px solid ${C.border}`, background: C.paper, color: C.charcoal, maxWidth: 210 }}
          >
            <option value="all">{tr('All Source Documents', 'Semua Dokumen Sumber')}</option>
            {dataset.sourceDocuments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 3-Column Editorial Body */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '235px minmax(0, 1fr) 340px',
          gridTemplateRows: 'minmax(0, 1fr)',
          height: 'min(76vh, calc(100vh - 220px))',
          minHeight: 480,
          overflow: 'hidden',
        }}
      >
        {/* LEFT SIDEBAR: 13 Categories */}
        <aside
          data-testid="explorer-category-sidebar"
          style={{
            borderRight: `1px solid ${C.border}`,
            background: C.offWhite,
            overflowY: 'auto',
            minHeight: 0,
            padding: 10,
          }}
        >
          <button
            type="button"
            data-testid="explorer-cat-all"
            onClick={() => setFilters((f) => ({ ...f, category: 'all' }))}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              width: '100%',
              padding: '7px 10px',
              marginBottom: 6,
              borderRadius: 7,
              border: filters.category === 'all' ? `1px solid ${C.navy}` : '1px solid transparent',
              background: filters.category === 'all' ? C.paper : 'transparent',
              color: filters.category === 'all' ? C.navy : C.charcoal,
              fontWeight: filters.category === 'all' ? 700 : 600,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <span>{tr('All Categories', 'Semua Kategori')}</span>
            <span style={{ fontSize: 11, color: C.muted }}>{dataset.allRecords.length}</span>
          </button>

          <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.muted, padding: '4px 8px 6px' }}>
            {tr('13 Knowledge Categories', '13 Kategori Pengetahuan')}
          </div>

          {EXPLORER_CATEGORIES.map((cat) => {
            const count = dataset.categoryCounts[cat.key] || 0;
            const isActive = filters.category === cat.key;
            const isEmpty = count === 0;
            return (
              <button
                key={cat.key}
                type="button"
                data-testid={`explorer-cat-${cat.key}`}
                onClick={() => setFilters((f) => ({ ...f, category: cat.key as ExplorerCategoryKey }))}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 9px',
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
                <span style={{ lineHeight: 1.3 }}>{tr(cat.labelEn, cat.labelId)}</span>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 10,
                    background: isEmpty ? 'transparent' : isActive ? C.navySoft : '#EFECE6',
                    color: isEmpty ? '#9CA3AF' : isActive ? C.navy : C.darkGrey,
                  }}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </aside>

        {/* CENTER MAIN CONTENT: Editorial Record List */}
        <main
          data-testid="explorer-record-list"
          style={{
            background: C.paper,
            overflowY: 'auto',
            minHeight: 0,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {filteredRecords.length === 0 ? (
            <div
              data-testid="explorer-empty-state"
              style={{
                padding: 32,
                textAlign: 'center',
                borderRadius: 10,
                background: C.offWhite,
                border: `1px solid ${C.border}`,
                color: C.darkGrey,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                {tr('No extracted records match current filters', 'Tidak ada rekaman yang cocok dengan filter saat ini')}
              </div>
              <div style={{ fontSize: 12.5, color: C.muted }}>
                {tr(
                  'This category or filter combination currently has 0 records. Try clearing filters or uploading relevant company documents.',
                  'Kategori atau kombinasi filter ini saat ini memiliki 0 rekaman. Coba reset filter atau unggah dokumen perusahaan terkait.',
                )}
              </div>
            </div>
          ) : (
            filteredRecords.map((rec) => {
              const isSelected = selectedRecord?.id === rec.id;
              const isExt = rec.dataScope === 'external_context' || rec.entityRole === 'related';
              return (
                <button
                  key={rec.id}
                  type="button"
                  data-testid={`explorer-rec-${rec.id}`}
                  onClick={() => setSelectedRecordId(rec.id)}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '12px 14px',
                    borderRadius: 10,
                    border: isSelected ? `1.5px solid ${C.navy}` : `1px solid ${C.border}`,
                    background: isSelected ? '#F8FAFC' : C.paper,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center', marginBottom: 5 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#F3F4F6', color: C.darkGrey }}>
                      {rec.entityType}
                    </span>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: rec.status === 'verified' ? C.tealBg : C.amberBg,
                        color: rec.status === 'verified' ? C.tealText : C.amberText,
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
                        background: isExt ? C.navySoft : '#F3F4F6',
                        color: isExt ? C.navy : C.darkGrey,
                      }}
                    >
                      {rec.entityRole} · {rec.dataScope}
                    </span>
                    {rec.isHistorical && (
                      <span style={{ fontSize: 10.5, fontWeight: 600, padding: '1px 6px', borderRadius: 4, background: '#F3F4F6', color: C.muted }}>
                        {tr('Historical', 'Historis')}
                      </span>
                    )}
                    {rec.conflicts.length > 0 && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: C.redBg, color: C.redText }}>
                        {rec.conflicts.length} {tr('conflict(s)', 'konflik')}
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: 14, fontWeight: 700, color: C.charcoal, lineHeight: 1.35 }}>
                    {rec.title}
                  </div>
                  {rec.summary && (
                    <div style={{ fontSize: 12.5, color: C.darkGrey, marginTop: 4, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {rec.summary}
                    </div>
                  )}
                  <div style={{ fontSize: 11.5, color: C.muted, marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <span><b>{tr('Subject', 'Entitas')}:</b> {rec.subjectCompanyName}</span>
                    <span><b>{tr('Source', 'Sumber')}:</b> {rec.documentName || tr('Manual / Unavailable', 'Manual / Tidak Tersedia')}</span>
                    {rec.effectiveDate && <span><b>{tr('Effective', 'Efektif')}:</b> {rec.effectiveDate}</span>}
                  </div>
                </button>
              );
            })
          )}
        </main>

        {/* RIGHT COLUMN: Detail Inspector */}
        <aside
          data-testid="explorer-detail-inspector"
          style={{
            borderLeft: `1px solid ${C.border}`,
            background: C.offWhite,
            overflowY: 'auto',
            minHeight: 0,
            padding: 16,
          }}
        >
          {!selectedRecord ? (
            <div style={{ fontSize: 12.5, color: C.muted, padding: 12 }}>
              {tr('Select a record to inspect its full details, provenance, temporal metadata, and history.', 'Pilih rekaman untuk melihat detail lengkap, provenance, metadata temporal, dan riwayat revisi.')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.navy, marginBottom: 4 }}>
                  {tr('Detail Inspector', 'Inspektor Detail')}
                </div>
                <h3 style={{ margin: '0 0 6px', fontSize: 15.5, fontWeight: 700, color: C.charcoal, lineHeight: 1.35 }}>
                  {selectedRecord.title}
                </h3>
                {selectedRecord.summary && (
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: C.darkGrey }}>
                    {selectedRecord.summary}
                  </p>
                )}
              </div>

              {/* Entity & Governance Box */}
              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 6 }}>
                  {tr('Entity & Verification', 'Entitas & Verifikasi')}
                </div>
                <div style={{ display: 'grid', gap: 4, color: C.darkGrey }}>
                  <div><b>{tr('Subject Company', 'Perusahaan Subjek')}:</b> {selectedRecord.subjectCompanyName}</div>
                  <div><b>{tr('Role / Scope', 'Peran / Scope')}:</b> {selectedRecord.entityRole} / {selectedRecord.dataScope}</div>
                  <div><b>{tr('Verification', 'Status Verifikasi')}:</b> {selectedRecord.status}</div>
                  <div><b>{tr('Temporal', 'Temporal')}:</b> {selectedRecord.temporalLabel}{selectedRecord.effectiveDate ? ` · Effective ${selectedRecord.effectiveDate}` : ''}</div>
                  {(selectedRecord.validFrom || selectedRecord.validTo) && (
                    <div><b>{tr('Valid Period', 'Masa Berlaku')}:</b> {selectedRecord.validFrom || '—'} → {selectedRecord.validTo || 'Present'}</div>
                  )}
                </div>
              </div>

              {/* Structured Attributes */}
              {selectedRecord.details.length > 0 && (
                <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 6 }}>
                    {tr('Extracted Attributes', 'Atribut Terekstrak')}
                  </div>
                  <div style={{ display: 'grid', gap: 5, color: C.darkGrey }}>
                    {selectedRecord.details.map((d, idx) => (
                      <div key={idx}>
                        <b>{d.label}:</b> {d.value}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Provenance & Click-to-Source */}
              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 6 }}>
                  {tr('Source & Provenance', 'Sumber & Provenance')}
                </div>
                {!selectedRecord.hasProvenance ? (
                  <div data-testid="inspector-no-provenance" style={{ color: C.amberText, background: C.amberBg, padding: '6px 8px', borderRadius: 6 }}>
                    {tr('No source document provenance recorded (manual or legacy entry).', 'Belum memiliki provenance dokumen sumber (input manual atau data lama).')}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 5, color: C.darkGrey }}>
                    <div><b>{tr('Document', 'Dokumen')}:</b> {selectedRecord.documentName || tr('Unavailable', 'Tidak tersedia')}</div>
                    <div><b>{tr('Location', 'Lokasi')}:</b> {selectedRecord.sourceLocation || tr('Not precisely specified', 'Tidak disebutkan secara presisi')}</div>
                    {selectedRecord.sourceExcerpt && (
                      <div style={{ fontStyle: 'italic', color: C.muted, padding: '6px 8px', background: C.offWhite, borderRadius: 6 }}>
                        “{selectedRecord.sourceExcerpt}”
                      </div>
                    )}
                    {selectedRecord.hasSourceDocument && selectedRecord.documentId ? (
                      <button
                        type="button"
                        className="btn sm"
                        data-testid="inspector-open-in-reader"
                        style={{ marginTop: 4, background: C.navy, color: '#FFFFFF', borderColor: C.navy }}
                        onClick={() =>
                          onOpenSourceInReader(
                            selectedRecord.documentId!,
                            selectedRecord.sourceLocation,
                            selectedRecord.sourceExcerpt,
                          )
                        }
                      >
                        {tr('Open Source in Document Reader ↗', 'Buka Sumber di Document Reader ↗')}
                      </button>
                    ) : (
                      <div data-testid="inspector-source-unavailable" style={{ marginTop: 4, fontSize: 11.5, color: C.amberText }}>
                        {tr('Original source document is not available in the current document library.', 'Dokumen sumber tidak tersedia di daftar dokumen saat ini.')}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Related Entities */}
              {selectedRecord.relatedEntities.length > 0 && (
                <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 4 }}>
                    {tr('Related Entities', 'Entitas Terkait')}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {selectedRecord.relatedEntities.map((re, idx) => (
                      <span key={idx} style={{ padding: '2px 7px', borderRadius: 5, background: C.navySoft, color: C.navy, fontSize: 11 }}>
                        {re}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Attached B5 Conflicts */}
              {selectedRecord.conflicts.length > 0 && (
                <div style={{ padding: 11, borderRadius: 9, background: C.redBg, border: `1px solid ${C.redBorder}`, fontSize: 12, color: C.redText }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    {tr('Detected Conflicts (B5)', 'Konflik Terdeteksi (B5)')}
                  </div>
                  {selectedRecord.conflicts.map((cf) => (
                    <div key={cf.id} style={{ marginBottom: 4 }}>
                      <b>[{cf.severity}]</b> {cf.title} ({cf.status})
                    </div>
                  ))}
                </div>
              )}

              {/* Revision History */}
              <div style={{ padding: 11, borderRadius: 9, background: C.paper, border: `1px solid ${C.border}`, fontSize: 12 }}>
                <div style={{ fontWeight: 700, color: C.charcoal, marginBottom: 4 }}>
                  {tr('Revision History', 'Riwayat Revisi')} (v{selectedRecord.version})
                </div>
                {selectedRecord.history.length === 0 ? (
                  <div style={{ color: C.muted, fontSize: 11.5 }}>{tr('No revision events recorded.', 'Belum ada catatan riwayat revisi.')}</div>
                ) : (
                  <ul style={{ margin: '4px 0 0 16px', padding: 0, color: C.darkGrey, fontSize: 11.5 }}>
                    {selectedRecord.history.map((h, idx) => (
                      <li key={idx} style={{ marginBottom: 3 }}>
                        <b>{h.action}</b> · {h.actor} {h.note ? `— ${h.note}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
