/**
 * Company Branding & Logo Management Card
 *
 * Rendered inside Company Knowledge -> Company Profile.
 * Provides Upload, Preview (light & dark surfaces), Replace, and Remove (with confirmation)
 * using transactional IndexedDB Blob storage (`creative-workflow-company-logos-v1`).
 */
import { ChangeEvent, useRef, useState } from 'react';
import type { Company } from '../types';
import { useT, useWorkspace } from '../store';
import { Card, useToast } from '../ui';
import { IconUpload } from '../icons';
import { fmtDate } from '../format';
import {
  removeCompanyLogoTransaction,
  saveCompanyLogoTransaction,
} from '../companyLogos';
import { CompanyLogo } from './CompanyLogo';

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMimeShort(mime: string): string {
  if (mime === 'image/png') return 'PNG';
  if (mime === 'image/jpeg') return 'JPEG';
  if (mime === 'image/webp') return 'WebP';
  return mime.toUpperCase();
}

export function CompanyBrandingCard({ company }: { company?: Company }) {
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!company) return null;

  const logoMeta = company.logo?.hasLogo ? company.logo : undefined;

  const onFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await saveCompanyLogoTransaction({
        companyId: company.id,
        file,
        commitMetadata: (meta) => {
          ws.setCompanyLogoMeta(company.id, meta);
        },
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        toast(res.message, 'terra');
        return;
      }
      toast(
        logoMeta
          ? tr('Company logo replaced', 'Logo perusahaan diperbarui')
          : tr('Company logo uploaded', 'Logo perusahaan berhasil diunggah'),
      );
    } finally {
      setBusy(false);
    }
  };

  const onRemoveLogo = async () => {
    if (!logoMeta) return;
    const ok = confirm(
      tr(
        `Remove the logo for "${company.name}"? A monogram placeholder will be shown instead.`,
        `Hapus logo untuk "${company.name}"? Placeholder monogram akan ditampilkan sebagai pengganti.`,
      ),
    );
    if (!ok) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await removeCompanyLogoTransaction({
        companyId: company.id,
        previousMeta: logoMeta,
        clearMetadata: () => ws.setCompanyLogoMeta(company.id, undefined),
        restoreMetadata: (prev) => ws.setCompanyLogoMeta(company.id, prev),
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        toast(res.message, 'terra');
        return;
      }
      toast(tr('Company logo removed', 'Logo perusahaan dihapus'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={tr('Company Branding & Logo', 'Branding & Logo Perusahaan')}
      desc={tr(
        'Manage a dedicated logo for this company workspace. Stored locally in IndexedDB and isolated per company.',
        'Kelola logo khusus untuk workspace perusahaan ini. Disimpan lokal di IndexedDB dan terisolasi per perusahaan.',
      )}
    >
      <div
        data-testid="company-branding-card"
        data-company-id={company.id}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 20,
          alignItems: 'center',
        }}
      >
        {/* Light & Dark Surface Previews */}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
            <div
              data-testid="company-branding-preview-light"
              style={{
                width: 88,
                height: 88,
                borderRadius: 14,
                background: '#f8f9fb',
                border: '1px solid rgba(15, 23, 42, 0.10)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 8,
              }}
            >
              <CompanyLogo
                companyId={company.id}
                companyName={company.name}
                logoUpdatedAt={logoMeta?.updatedAt}
                size="lg"
                variant="plain"
              />
            </div>
            <span className="muted" style={{ fontSize: 11 }}>
              {tr('Light surface', 'Latar terang')}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
            <div
              data-testid="company-branding-preview-dark"
              style={{
                width: 52,
                height: 52,
                borderRadius: 12,
                background: '#18181b',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <CompanyLogo
                companyId={company.id}
                companyName={company.name}
                logoUpdatedAt={logoMeta?.updatedAt}
                size="md"
                variant="square"
                onDarkSurface
              />
            </div>
            <span className="muted" style={{ fontSize: 11 }}>
              {tr('Dark rail', 'Rail gelap')}
            </span>
          </div>
        </div>

        {/* Identity Metadata & Actions */}
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 15, color: '#1d1d1f' }}>{company.name}</b>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: 6,
                  background: logoMeta ? 'rgba(30, 58, 95, 0.08)' : 'rgba(15, 23, 42, 0.05)',
                  color: logoMeta ? '#1e3a5f' : '#55575e',
                }}
              >
                {logoMeta ? tr('Logo configured', 'Logo aktif') : tr('Monogram placeholder', 'Placeholder monogram')}
              </span>
            </div>

            {logoMeta ? (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }} data-testid="company-logo-meta-line">
                {formatMimeShort(logoMeta.mimeType)} · {logoMeta.width} × {logoMeta.height} px · {formatByteSize(logoMeta.byteSize)} ·{' '}
                {tr('Updated', 'Diperbarui')} {fmtDate(logoMeta.updatedAt, lang)}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {tr(
                  'No logo uploaded yet. A clean monogram placeholder is displayed across this company workspace.',
                  'Belum ada logo diunggah. Placeholder monogram ditampilkan di seluruh workspace perusahaan ini.',
                )}
              </div>
            )}
          </div>

          <div className="row gap wrap" style={{ alignItems: 'center' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              hidden
              data-testid="company-logo-file-input"
              onChange={(e) => void onFileSelected(e)}
            />
            <button
              type="button"
              className="btn primary sm"
              data-testid="company-logo-upload-btn"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <IconUpload />{' '}
              {busy
                ? tr('Saving…', 'Menyimpan…')
                : logoMeta
                  ? tr('Replace Logo', 'Ganti Logo')
                  : tr('Upload Logo', 'Unggah Logo')}
            </button>
            {logoMeta && (
              <button
                type="button"
                className="btn ghost sm danger-text"
                data-testid="company-logo-remove-btn"
                disabled={busy}
                onClick={() => void onRemoveLogo()}
              >
                {tr('Remove Logo', 'Hapus Logo')}
              </button>
            )}
          </div>

          <div className="muted" style={{ fontSize: 11.5 }}>
            {tr(
              'Accepted: PNG, JPEG, WebP, or safe SVG (rasterized locally to PNG). Max 2 MB; normalized within 512 × 512 px with original aspect ratio preserved.',
              'Format: PNG, JPEG, WebP, atau SVG aman (dirasterisasi lokal ke PNG). Maks 2 MB; dinormalisasi dalam batas 512 × 512 px dengan rasio aspek asli tetap terjaga.',
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              data-testid="company-logo-error"
              style={{
                fontSize: 12,
                color: '#991b1b',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: 8,
                padding: '6px 10px',
              }}
            >
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
