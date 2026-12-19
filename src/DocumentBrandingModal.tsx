/**
 * Document Branding & Editable Footer UI Components
 *
 * 1. DocumentBrandingModal — Global Settings -> Document Branding configuration modal
 *    (Save, Clear All, Restore Defaults, Live Preview, Logo upload, Individual toggles, Disable Identity).
 * 2. DocumentFooter — Single shared, minimal professional footer rendered by ALL document PDFs
 *    (Proposals, Progress Reports, Final Reports, Evaluation Docs, Storyboards, future templates).
 * 3. DocumentBrandingOverrideControl — Compact no-print per-document override editor in DocView toolbar.
 */
import { ChangeEvent, useState } from 'react';
import { useStore, useT } from './store';
import { useToast } from './ui';
import type { DocumentBrandingConfig, DocumentBrandingOverride, Lang } from './types';
import {
  DEFAULT_DOCUMENT_BRANDING,
  buildFooterSegments,
  normalizeBrandingConfig,
  resolveDocumentBranding,
} from './documentBranding';
import { fmtDate } from './format';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result || ''));
    r.onerror = () => rej(new Error('Failed to read image'));
    r.readAsDataURL(file);
  });
}

/**
 * Shared minimal professional footer component used by ALL generated PDF documents.
 * Zero hardcoded "By Gressandhy" identity; supports Left / Center / Right layout,
 * optional compact logo, independent generated date & page info, and clean wrapping.
 */
export function DocumentFooter({
  globalBranding,
  docOverride,
  docLang,
  generatedAt,
  docTypeLabel,
}: {
  globalBranding?: DocumentBrandingConfig;
  docOverride?: DocumentBrandingOverride;
  docLang: Lang;
  generatedAt?: string;
  docTypeLabel?: string;
}) {
  const resolved = resolveDocumentBranding(globalBranding, docOverride);
  const dateLabel = `${docLang === 'en' ? 'Generated' : 'Dibuat'} ${fmtDate(
    generatedAt || new Date().toISOString(),
    docLang,
  )}`;
  const seg = buildFooterSegments(resolved, {
    generatedDateText: dateLabel,
    docTypeLabel,
    lang: docLang,
  });

  return (
    <footer
      className={`footer doc-branded-footer ${seg.hasIdentity ? 'has-identity' : 'no-identity'}`}
      data-testid="doc-branded-footer"
      data-branding-source={resolved.source}
    >
      <div className="doc-footer-left">
        {seg.logoDataUrl && (
          <img
            src={seg.logoDataUrl}
            alt={resolved.config.companyName || 'Logo'}
            className="doc-footer-logo"
          />
        )}
        {(seg.leftPrimary || seg.leftSecondary) && (
          <div className="doc-footer-lines">
            {seg.leftPrimary && <span className="doc-footer-primary">{seg.leftPrimary}</span>}
            {seg.leftSecondary && <span className="doc-footer-secondary">{seg.leftSecondary}</span>}
          </div>
        )}
      </div>

      {seg.center && <div className="doc-footer-center">{seg.center}</div>}

      <div className="doc-footer-right">
        <span>{seg.rightDate}</span>
      </div>
    </footer>
  );
}

/**
 * Reusable field editor shared by both Global Settings Modal and Per-Document Override Editor.
 */
function BrandingFormFields({
  draft,
  onChange,
  tr,
}: {
  draft: DocumentBrandingConfig;
  onChange: (next: DocumentBrandingConfig) => void;
  tr: (en: string, id: string) => string;
}) {
  const setField = <K extends keyof DocumentBrandingConfig>(key: K, val: DocumentBrandingConfig[K]) => {
    onChange({ ...draft, [key]: val });
  };

  const onLogoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    onChange({ ...draft, logoDataUrl: dataUrl, showLogo: true });
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      <label
        className="row gap"
        style={{
          padding: '8px 10px',
          borderRadius: 8,
          background: 'var(--bg-soft, #f8fafc)',
          border: '1px solid var(--line, #e2e8f0)',
          cursor: 'pointer',
          fontSize: 12.5,
          fontWeight: 600,
        }}
      >
        <input
          type="checkbox"
          data-testid="branding-disable-toggle"
          checked={Boolean(draft.disableFooterIdentity)}
          onChange={(e) => setField('disableFooterIdentity', e.target.checked)}
        />
        <span>
          {tr(
            'Disable footer identity (No footer branding; page numbering & date remain independent)',
            'Nonaktifkan identitas footer (Tanpa branding footer; penomoran halaman & tanggal tetap tampil)',
          )}
        </span>
      </label>

      {!draft.disableFooterIdentity && (
        <>
          <div className="grid g2" style={{ gap: 10 }}>
            <div className="field">
              <label>{tr('Organization / Company Name', 'Nama Organisasi / Perusahaan')}</label>
              <input
                type="text"
                data-testid="branding-company-name"
                placeholder={tr('e.g. Barakaya', 'mis. Barakaya')}
                value={draft.companyName || ''}
                onChange={(e) => setField('companyName', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Custom Footer Text', 'Teks Footer Kustom')}</label>
              <input
                type="text"
                data-testid="branding-footer-text"
                placeholder={tr('e.g. Prepared for Barakaya Management', 'mis. Disiapkan untuk Manajemen Barakaya')}
                value={draft.footerText || ''}
                onChange={(e) => setField('footerText', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Center Notice (Optional)', 'Catatan Tengah (Opsional)')}</label>
              <input
                type="text"
                data-testid="branding-center-text"
                placeholder={tr('e.g. Confidential — Internal Use Only', 'mis. Rahasia — Hanya untuk Internal')}
                value={draft.centerText || ''}
                onChange={(e) => setField('centerText', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Copyright Text (Optional)', 'Teks Hak Cipta (Opsional)')}</label>
              <input
                type="text"
                data-testid="branding-copyright"
                placeholder="e.g. © 2026 Barakaya"
                value={draft.copyrightText || ''}
                onChange={(e) => setField('copyrightText', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Tagline (Optional)', 'Tagline (Opsional)')}</label>
              <input
                type="text"
                data-testid="branding-tagline"
                placeholder={tr('e.g. Digital Creative Studio', 'mis. Studio Kreatif Digital')}
                value={draft.tagline || ''}
                onChange={(e) => setField('tagline', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Website (Optional)', 'Website (Opsional)')}</label>
              <input
                type="text"
                data-testid="branding-website"
                placeholder="www.example.com"
                value={draft.website || ''}
                onChange={(e) => setField('website', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Email (Optional)', 'Email (Opsional)')}</label>
              <input
                type="email"
                data-testid="branding-email"
                placeholder="hello@example.com"
                value={draft.email || ''}
                onChange={(e) => setField('email', e.target.value)}
              />
            </div>
            <div className="field">
              <label>{tr('Phone Number (Optional)', 'Nomor Telepon (Opsional)')}</label>
              <input
                type="text"
                data-testid="branding-phone"
                placeholder="+62 812-0000-0000"
                value={draft.phone || ''}
                onChange={(e) => setField('phone', e.target.value)}
              />
            </div>
          </div>

          <div className="row wrap gap" style={{ gap: 10, alignItems: 'center' }}>
            <label className="btn ghost sm" style={{ cursor: 'pointer' }}>
              {draft.logoDataUrl ? tr('Change Logo', 'Ganti Logo') : tr('Upload Logo (Optional)', 'Unggah Logo (Opsional)')}
              <input type="file" accept="image/*" hidden onChange={onLogoPick} />
            </label>
            {draft.logoDataUrl && (
              <>
                <img
                  src={draft.logoDataUrl}
                  alt="Footer Logo Preview"
                  style={{ height: 22, maxWidth: 90, objectFit: 'contain', borderRadius: 4, border: '1px solid var(--line)' }}
                />
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setField('logoDataUrl', '')}
                >
                  {tr('Remove Logo', 'Hapus Logo')}
                </button>
              </>
            )}
          </div>

          <div className="row wrap gap" style={{ gap: 12, fontSize: 12 }}>
            <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showCompanyName !== false}
                onChange={(e) => setField('showCompanyName', e.target.checked)}
              />
              {tr('Show Company Name', 'Tampilkan Nama Perusahaan')}
            </label>
            <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showFooterText !== false}
                onChange={(e) => setField('showFooterText', e.target.checked)}
              />
              {tr('Show Footer Text', 'Tampilkan Teks Footer')}
            </label>
            <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showCenterText !== false}
                onChange={(e) => setField('showCenterText', e.target.checked)}
              />
              {tr('Show Center Notice', 'Tampilkan Catatan Tengah')}
            </label>
            <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showContactInfo !== false}
                onChange={(e) => setField('showContactInfo', e.target.checked)}
              />
              {tr('Show Contact Info', 'Tampilkan Kontak')}
            </label>
            <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showCopyright !== false}
                onChange={(e) => setField('showCopyright', e.target.checked)}
              />
              {tr('Show Copyright', 'Tampilkan Hak Cipta')}
            </label>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Global Settings -> Document Branding Modal
 */
export function DocumentBrandingModal({ onClose }: { onClose: () => void }) {
  const { state, update } = useStore();
  const { tr, lang } = useT();
  const toast = useToast();

  const [draft, setDraft] = useState<DocumentBrandingConfig>(() =>
    normalizeBrandingConfig(state.settings.documentBranding),
  );

  const save = () => {
    const clean = normalizeBrandingConfig(draft);
    update((d) => {
      d.settings.documentBranding = clean;
    });
    toast(tr('Document branding settings saved', 'Pengaturan branding dokumen tersimpan'));
    onClose();
  };

  const clearAll = () => {
    setDraft({ ...DEFAULT_DOCUMENT_BRANDING });
  };

  const restoreDefaults = () => {
    setDraft({ ...DEFAULT_DOCUMENT_BRANDING });
    update((d) => {
      d.settings.documentBranding = { ...DEFAULT_DOCUMENT_BRANDING };
    });
    toast(tr('Document branding restored to neutral defaults', 'Branding dokumen dikembalikan ke default netral'));
  };

  return (
    <div className="modal-back no-print" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="modal"
        data-testid="document-branding-modal"
        style={{ maxWidth: 680, width: '94vw', maxHeight: '90vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row between" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>{tr('Settings → Document Branding', 'Pengaturan → Branding Dokumen')}</h3>
            <small className="muted">
              {tr(
                'Configure default footer identity for all exported PDFs (Proposals, Progress Reports, Final Reports, Storyboards). All fields are optional.',
                'Atur identitas footer default untuk seluruh dokumen PDF (Proposal, Laporan Progress, Laporan Akhir, Storyboard). Semua kolom bersifat opsional.',
              )}
            </small>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <BrandingFormFields draft={draft} onChange={setDraft} tr={tr} />

        {/* Live Preview */}
        <div style={{ marginTop: 14 }}>
          <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 6 }}>
            {tr('LIVE PDF FOOTER PREVIEW', 'PRATINJAU FOOTER PDF')}
          </div>
          <div
            style={{
              background: '#fff',
              border: '1px solid var(--line, #e2e8f0)',
              borderRadius: 8,
              padding: '12px 16px',
            }}
          >
            <DocumentFooter globalBranding={draft} docLang={lang} />
          </div>
        </div>

        <div className="row between wrap gap" style={{ marginTop: 16 }}>
          <div className="row gap">
            <button type="button" className="btn ghost sm" data-testid="branding-clear-btn" onClick={clearAll}>
              {tr('Clear All', 'Bersihkan Semua')}
            </button>
            <button type="button" className="btn ghost sm" data-testid="branding-restore-btn" onClick={restoreDefaults}>
              {tr('Restore Defaults', 'Kembalikan Default')}
            </button>
          </div>
          <div className="row gap">
            <button type="button" className="btn ghost" onClick={onClose}>
              {tr('Cancel', 'Batal')}
            </button>
            <button type="button" className="btn accent" data-testid="branding-save-btn" onClick={save}>
              {tr('Save Branding Settings', 'Simpan Pengaturan Branding')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Per-Document Footer Override Control inside DocView toolbar (hidden in print via .no-print)
 */
export function DocumentBrandingOverrideControl({
  globalBranding,
  docOverride,
  onSaveOverride,
  docLang,
}: {
  globalBranding?: DocumentBrandingConfig;
  docOverride?: DocumentBrandingOverride;
  onSaveOverride: (next: DocumentBrandingOverride | undefined) => void;
  docLang: Lang;
}) {
  const { tr } = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);

  const currentMode: 'global' | 'custom' | 'none' = docOverride?.mode || 'global';
  const [mode, setMode] = useState<'global' | 'custom' | 'none'>(currentMode);
  const [customDraft, setCustomDraft] = useState<DocumentBrandingConfig>(() =>
    normalizeBrandingConfig(docOverride?.custom || docOverride?.frozenSnapshot || globalBranding),
  );

  const openEditor = () => {
    setMode(docOverride?.mode || 'global');
    setCustomDraft(normalizeBrandingConfig(docOverride?.custom || docOverride?.frozenSnapshot || globalBranding));
    setOpen(true);
  };

  const apply = () => {
    if (mode === 'global') {
      onSaveOverride(undefined);
      toast(tr('Document reverted to Global Branding', 'Dokumen kembali menggunakan Branding Global'));
    } else if (mode === 'none') {
      onSaveOverride({ mode: 'none', capturedAt: new Date().toISOString() });
      toast(tr('Footer identity disabled for this document', 'Identitas footer dinonaktifkan untuk dokumen ini'));
    } else {
      const clean = normalizeBrandingConfig(customDraft);
      onSaveOverride({
        mode: 'custom',
        custom: clean,
        frozenSnapshot: clean,
        capturedAt: new Date().toISOString(),
      });
      toast(tr('Custom footer saved for this document only', 'Footer kustom tersimpan khusus untuk dokumen ini'));
    }
    setOpen(false);
  };

  const badgeLabel =
    currentMode === 'custom'
      ? tr('Footer: Custom', 'Footer: Kustom')
      : currentMode === 'none'
        ? tr('Footer: Disabled', 'Footer: Nonaktif')
        : docOverride?.frozenSnapshot
          ? tr('Footer: Archived Snapshot', 'Footer: Snapshot Arsip')
          : tr('Footer: Global', 'Footer: Global');

  return (
    <>
      <button
        type="button"
        className="btn ghost sm"
        data-testid="btn-doc-footer-override"
        onClick={openEditor}
      >
        ✎ {badgeLabel}
      </button>

      {open && (
        <div className="modal-back no-print" onClick={() => setOpen(false)} style={{ zIndex: 1200 }}>
          <div
            className="modal"
            data-testid="doc-footer-override-modal"
            style={{ maxWidth: 640, width: '94vw', maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between" style={{ marginBottom: 10 }}>
              <div>
                <h3 style={{ margin: 0 }}>{tr('Document Footer Branding', 'Branding Footer Dokumen Ini')}</h3>
                <small className="muted">
                  {tr(
                    'Overrides apply ONLY to this document and will not change your global settings or other documents.',
                    'Override ini berlaku HANYA untuk dokumen ini dan tidak mengubah pengaturan global maupun dokumen lain.',
                  )}
                </small>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
                ✕
              </button>
            </div>

            <div className="tabs" style={{ marginBottom: 12 }}>
              <a
                href="#/"
                className={mode === 'global' ? 'active' : ''}
                data-testid="override-mode-global"
                onClick={(e) => {
                  e.preventDefault();
                  setMode('global');
                }}
              >
                {tr('Use Global Branding', 'Gunakan Global')}
              </a>
              <a
                href="#/"
                className={mode === 'custom' ? 'active' : ''}
                data-testid="override-mode-custom"
                onClick={(e) => {
                  e.preventDefault();
                  setMode('custom');
                }}
              >
                {tr('Custom for This Document', 'Kustom Dokumen Ini')}
              </a>
              <a
                href="#/"
                className={mode === 'none' ? 'active' : ''}
                data-testid="override-mode-none"
                onClick={(e) => {
                  e.preventDefault();
                  setMode('none');
                }}
              >
                {tr('No Footer Identity', 'Tanpa Identitas Footer')}
              </a>
            </div>

            {mode === 'custom' && (
              <BrandingFormFields draft={customDraft} onChange={setCustomDraft} tr={tr} />
            )}

            <div style={{ marginTop: 12 }}>
              <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 6 }}>
                {tr('PREVIEW FOR THIS DOCUMENT', 'PRATINJAU UNTUK DOKUMEN INI')}
              </div>
              <div
                style={{
                  background: '#fff',
                  border: '1px solid var(--line, #e2e8f0)',
                  borderRadius: 8,
                  padding: '12px 16px',
                }}
              >
                <DocumentFooter
                  globalBranding={globalBranding}
                  docOverride={
                    mode === 'global'
                      ? undefined
                      : mode === 'none'
                        ? { mode: 'none' }
                        : { mode: 'custom', custom: customDraft }
                  }
                  docLang={docLang}
                />
              </div>
            </div>

            <div className="row end gap" style={{ marginTop: 16 }}>
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                {tr('Cancel', 'Batal')}
              </button>
              <button type="button" className="btn accent" data-testid="override-save-btn" onClick={apply}>
                {tr('Apply to This Document', 'Terapkan ke Dokumen Ini')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
