/**
 * Document Branding & Editable Footer System — Single Source of Truth
 *
 * Replaces any hardcoded document footer identity (such as "By Gressandhy") across:
 * - Project Proposals
 * - Progress Reports
 * - Final Reports
 * - Project Evaluation Documents
 * - Storyboard PDFs & future document templates
 *
 * Preserves historical document revisions via frozen snapshots and keeps page numbering
 * strictly independent of footer branding toggles.
 */
import type { DocumentBrandingConfig, DocumentBrandingOverride, Lang } from './types';

export const DEFAULT_DOCUMENT_BRANDING: DocumentBrandingConfig = {
  companyName: '',
  footerText: '',
  centerText: '',
  tagline: '',
  website: '',
  email: '',
  phone: '',
  logoDataUrl: '',
  copyrightText: '',
  showCompanyName: true,
  showFooterText: true,
  showCenterText: true,
  showContactInfo: true,
  showCopyright: true,
  showLogo: true,
  disableFooterIdentity: false,
};

export function normalizeBrandingConfig(raw?: Partial<DocumentBrandingConfig> | null): DocumentBrandingConfig {
  const b = raw || {};
  return {
    companyName: typeof b.companyName === 'string' ? b.companyName.trim() : '',
    footerText: typeof b.footerText === 'string' ? b.footerText.trim() : '',
    centerText: typeof b.centerText === 'string' ? b.centerText.trim() : '',
    tagline: typeof b.tagline === 'string' ? b.tagline.trim() : '',
    website: typeof b.website === 'string' ? b.website.trim() : '',
    email: typeof b.email === 'string' ? b.email.trim() : '',
    phone: typeof b.phone === 'string' ? b.phone.trim() : '',
    logoDataUrl: typeof b.logoDataUrl === 'string' ? b.logoDataUrl : '',
    copyrightText: typeof b.copyrightText === 'string' ? b.copyrightText.trim() : '',
    showCompanyName: b.showCompanyName ?? true,
    showFooterText: b.showFooterText ?? true,
    showCenterText: b.showCenterText ?? true,
    showContactInfo: b.showContactInfo ?? true,
    showCopyright: b.showCopyright ?? true,
    showLogo: b.showLogo ?? true,
    disableFooterIdentity: Boolean(b.disableFooterIdentity),
  };
}

export interface ResolvedDocumentBranding {
  source: 'global' | 'custom' | 'frozen_snapshot' | 'none';
  config: DocumentBrandingConfig;
}

/**
 * Resolves the effective branding for a document:
 * 1. mode === 'none' -> footer identity explicitly disabled for this document.
 * 2. mode === 'custom' -> uses document-level custom override (does not affect global).
 * 3. mode === 'global' with frozenSnapshot -> preserves historical revision's original branding.
 * 4. Otherwise -> uses current global branding (or neutral default when unconfigured).
 */
export function resolveDocumentBranding(
  globalBranding?: DocumentBrandingConfig | null,
  docOverride?: DocumentBrandingOverride | null,
): ResolvedDocumentBranding {
  if (docOverride?.mode === 'none') {
    return {
      source: 'none',
      config: { ...DEFAULT_DOCUMENT_BRANDING, disableFooterIdentity: true },
    };
  }
  if (docOverride?.mode === 'custom') {
    return {
      source: 'custom',
      config: normalizeBrandingConfig(docOverride.custom),
    };
  }
  if (docOverride?.frozenSnapshot) {
    return {
      source: 'frozen_snapshot',
      config: normalizeBrandingConfig(docOverride.frozenSnapshot),
    };
  }
  return {
    source: 'global',
    config: normalizeBrandingConfig(globalBranding),
  };
}

/**
 * Captures a frozen branding snapshot when creating a historical revision or report
 * so later global branding edits never retroactively mutate saved documents.
 */
export function freezeBrandingForArchive(
  globalBranding?: DocumentBrandingConfig | null,
  docOverride?: DocumentBrandingOverride | null,
): DocumentBrandingOverride {
  const resolved = resolveDocumentBranding(globalBranding, docOverride);
  if (resolved.source === 'none') {
    return { mode: 'none', capturedAt: new Date().toISOString() };
  }
  if (resolved.source === 'custom') {
    return {
      mode: 'custom',
      custom: resolved.config,
      frozenSnapshot: resolved.config,
      capturedAt: new Date().toISOString(),
    };
  }
  return {
    mode: 'global',
    frozenSnapshot: resolved.config,
    capturedAt: new Date().toISOString(),
  };
}

export interface RenderedFooterSegments {
  hasIdentity: boolean;
  logoDataUrl?: string;
  leftPrimary: string;
  leftSecondary: string;
  center: string;
  rightDate: string;
  pageLabel?: string;
}

function clampFooterPart(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Computes clean, non-empty Left / Center / Right footer segments from resolved branding.
 * - Missing optional fields never create empty labels or dangling separators.
 * - Long strings are safely constrained so they wrap cleanly without overlapping body/tables/page numbers.
 * - Page numbering & generated date remain completely independent of branding toggles.
 */
export function buildFooterSegments(
  resolved: ResolvedDocumentBranding,
  opts: {
    generatedDateText: string;
    docTypeLabel?: string;
    lang?: Lang;
    pageNumber?: number;
    totalPages?: number;
  },
): RenderedFooterSegments {
  const cfg = resolved.config;
  const pageLabel =
    opts.pageNumber != null && opts.totalPages != null
      ? opts.lang === 'id'
        ? `Halaman ${opts.pageNumber} dari ${opts.totalPages}`
        : `Page ${opts.pageNumber} of ${opts.totalPages}`
      : undefined;

  if (resolved.source === 'none' || cfg.disableFooterIdentity) {
    return {
      hasIdentity: false,
      leftPrimary: '',
      leftSecondary: '',
      center: '',
      rightDate: opts.generatedDateText,
      pageLabel,
    };
  }

  const primaryParts: string[] = [];
  if (cfg.showFooterText !== false && cfg.footerText) {
    primaryParts.push(clampFooterPart(cfg.footerText, 120));
  }
  if (cfg.showCompanyName !== false && cfg.companyName) {
    // Avoid duplicating companyName if footerText already contains it verbatim
    const alreadyInFooter = primaryParts.some((p) =>
      p.toLowerCase().includes(cfg.companyName!.toLowerCase()),
    );
    if (!alreadyInFooter) {
      primaryParts.push(clampFooterPart(cfg.companyName, 70));
    }
  }
  if (cfg.tagline) {
    primaryParts.push(clampFooterPart(cfg.tagline, 80));
  }

  const contactParts: string[] = [];
  if (cfg.showContactInfo !== false) {
    if (cfg.website) contactParts.push(clampFooterPart(cfg.website, 65));
    if (cfg.email) contactParts.push(clampFooterPart(cfg.email, 65));
    if (cfg.phone) contactParts.push(clampFooterPart(cfg.phone, 40));
  }

  const centerParts: string[] = [];
  if (cfg.showCenterText !== false && cfg.centerText) {
    centerParts.push(clampFooterPart(cfg.centerText, 90));
  }
  if (cfg.showCopyright !== false && cfg.copyrightText) {
    centerParts.push(clampFooterPart(cfg.copyrightText, 80));
  }

  const logoDataUrl = cfg.showLogo !== false && cfg.logoDataUrl ? cfg.logoDataUrl : undefined;
  const leftPrimary = primaryParts.join(' · ');
  const leftSecondary = contactParts.join(' · ');
  const center = centerParts.join(' · ');
  const hasIdentity = Boolean(logoDataUrl || leftPrimary || leftSecondary || center);

  return {
    hasIdentity,
    logoDataUrl,
    leftPrimary,
    leftSecondary,
    center,
    rightDate: opts.generatedDateText,
    pageLabel,
  };
}

/**
 * Generates an Electron printToPDF footerTemplate HTML string that stays 100% consistent
 * with the resolved branding config and renders independent Chromium native pageNumber/totalPages.
 */
export function buildElectronPdfFooterTemplate(
  resolved: ResolvedDocumentBranding,
  opts: { generatedDateText: string; lang?: Lang },
): string {
  const seg = buildFooterSegments(resolved, {
    generatedDateText: opts.generatedDateText,
    lang: opts.lang,
  });
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const pageText =
    opts.lang === 'id'
      ? 'Halaman <span class="pageNumber"></span> dari <span class="totalPages"></span>'
      : 'Page <span class="pageNumber"></span> of <span class="totalPages"></span>';

  const logoImgHtml =
    seg.logoDataUrl && seg.logoDataUrl.startsWith('data:image/')
      ? `<img src="${seg.logoDataUrl}" style="height:14px;max-width:56px;object-fit:contain;margin-right:6px;flex-shrink:0;" />`
      : '';

  const leftHtml = seg.hasIdentity
    ? `<div style="display:flex;align-items:center;max-width:48%;overflow:hidden;">
        ${logoImgHtml}
        <div style="display:flex;flex-direction:column;gap:1px;min-width:0;overflow:hidden;">
          ${seg.leftPrimary ? `<span style="font-weight:600;color:#334155;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(seg.leftPrimary)}</span>` : ''}
          ${seg.leftSecondary ? `<span style="color:#64748b;font-size:7pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(seg.leftSecondary)}</span>` : ''}
        </div>
      </div>`
    : `<div></div>`;

  const centerHtml = seg.center
    ? `<div style="text-align:center;color:#64748b;max-width:30%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(seg.center)}</div>`
    : `<div></div>`;

  return `<div style="width:100%;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:7.5pt;color:#64748b;padding:4px 18mm 0;border-top:0.5pt solid #cbd5e1;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;">
    ${leftHtml}
    ${centerHtml}
    <div style="text-align:right;color:#475569;white-space:nowrap;">${pageText}</div>
  </div>`;
}
