import { ReactNode, useEffect, useState } from 'react';
import { DocumentBrandingOverride, KpiGroup, Project, ProjectFacts, ProgressReport, Snapshot, Storyboard, TeamRoleCategory, TimelineGapKind, UnconfirmedPicItem } from './types';
import { DocumentBrandingOverrideControl, DocumentFooter } from './DocumentBrandingModal';
import { buildElectronPdfFooterTemplate, resolveDocumentBranding } from './documentBranding';
import { formatStatusLabel } from './statusDictionary';
import { summarizeBudget, typeOf } from './ai/agent/budget';
import { getMetadataAuthorityLabel, totalDeliverableOutputs } from './ai/agent/facts';
import { classifyKpiGroup } from './ai/agent/finalize';
import { getFinalApprovalSummary, stripInternalAiLabels } from './ai/finalApproval/finalApprovalEngine';
import { FinalApprovalModal } from './ai/finalApproval/FinalApprovalModal';
import { resolveDocumentExportPlan } from './workflow/documentExport';
import { useDocT, useStore, useT, useWorkspace } from './store';
import { getCompanyLogoDataUrlWithMeta, useCompanyLogo } from './companyLogos';
import {
  achievement,
  activityProgress,
  analyzeClosureState,
  budgetOf,
  categoryBreakdown,
  deliverableCompletionSummary,
  finalBudget,
  healthOf,
  kpiStatus,
  proposalTotal,
  timelineStatus,
} from './calc';
import {
  activityStatusLabel,
  budgetStatusLabel,
  finalBudgetLabel,
  fmtDate,
  healthLabel,
  kpiStatusLabel,
  money,
  pct,
  priorityLabel,
  timelineLabel,
} from './format';
import { Gantt } from './ui';
import {
  IconBan,
  IconBriefcase,
  IconCalendar,
  IconChart,
  IconCheck,
  IconCompass,
  IconFlag,
  IconInfo,
  IconList,
  IconSpark,
  IconStoryboard,
  IconTag,
  IconTarget,
  IconUser,
  IconUsers,
  IconWallet,
} from './icons';

export interface DocSlideChunk {
  sub?: string;
  body: ReactNode;
}
export interface DocSection {
  heading: string;
  icon?: ReactNode;
  part?: string;
  body: ReactNode;
  /** Optional multi-slide breakdown for Presentation View so long chapters never get cut off */
  slides?: DocSlideChunk[];
}
export interface DocData {
  kicker: string;
  title: string;
  subtitle: string;
  meta: [string, string][];
  sections: DocSection[];
  filename: string;
}

/** Renders plain text with proper hanging-indent lists for numbered (1. ...) and bulleted (• / - ...) lines */
function Pre({ text }: { text: string }) {
  if (!text?.trim()) return <p className="pre">—</p>;
  const lines = text.split('\n');
  const numRe = /^\s*(\d+)\.\s+(.*)$/;
  const bulRe = /^\s*[•\-*]\s+(.*)$/;
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    if (numRe.test(lines[i])) {
      const items: { n: string; body: string }[] = [];
      while (i < lines.length && numRe.test(lines[i])) {
        const m = lines[i].match(numRe)!;
        items.push({ n: m[1], body: m[2] });
        i++;
      }
      blocks.push(
        <div className="doc-list" key={`ol-${i}`}>
          {items.map((it, idx) => (
            <div className="doc-li" key={idx}>
              <span className="doc-li-num">{it.n}.</span>
              <span>{it.body}</span>
            </div>
          ))}
        </div>,
      );
    } else if (bulRe.test(lines[i])) {
      const items: string[] = [];
      while (i < lines.length && bulRe.test(lines[i])) {
        const m = lines[i].match(bulRe)!;
        items.push(m[1]);
        i++;
      }
      blocks.push(
        <div className="doc-list" key={`ul-${i}`}>
          {items.map((body, idx) => (
            <div className="doc-li" key={idx}>
              <span className="doc-li-bul">•</span>
              <span>{body}</span>
            </div>
          ))}
        </div>,
      );
    } else {
      const para: string[] = [];
      while (i < lines.length && !numRe.test(lines[i]) && !bulRe.test(lines[i])) {
        para.push(lines[i]);
        i++;
      }
      const joined = para.join('\n').trim();
      if (joined) {
        blocks.push(
          <p className="pre" key={`p-${i}`}>
            {joined}
          </p>,
        );
      }
    }
  }
  return <div className="doc-rich">{blocks}</div>;
}

const Box = ({ label, text, accent, icon }: { label: string; text: string; accent?: boolean; icon?: ReactNode }) => (
  <div className={`doc-box ${accent ? 'accent' : ''}`}>
    <span className="doc-box-lbl">
      {icon && <span className="doc-ico">{icon}</span>}
      {label}
    </span>
    <Pre text={text} />
  </div>
);
const Tiles = ({ items }: { items: [string, string][] }) => (
  <div className="tiles">
    {items.map(([l, v]) => (
      <div className="tile" key={l}>
        <b>{v}</b>
        <span>{l}</span>
      </div>
    ))}
  </div>
);

export function DocView({
  doc,
  presentation,
  brandingOverride,
  onBrandingChange,
  project,
}: {
  doc: DocData;
  presentation?: boolean;
  brandingOverride?: DocumentBrandingOverride;
  onBrandingChange?: (next: DocumentBrandingOverride | undefined) => void;
  /** Optional project binding to enable centralized Final Project Approval before PDF export */
  project?: Project;
}) {
  const { tr } = useT();
  const { state } = useStore();
  const ws = useWorkspace();
  const { docLang, setDocLang } = useDocT();
  const [pres, setPres] = useState(false);
  const [finalApprovalOpen, setFinalApprovalOpen] = useState(false);
  const exportPlan = project ? resolveDocumentExportPlan(project) : null;
  const faSummary = exportPlan?.finalApprovalSummary ?? (project ? getFinalApprovalSummary(project) : null);

  const docCompanyId = project?.companyId || ws.activeCompanyId;
  const docCompany = docCompanyId ? (state.companies || []).find((c) => c.id === docCompanyId) : undefined;
  const { objectUrl: companyLogoUrl } = useCompanyLogo(docCompany?.id, docCompany?.logo?.updatedAt);
  const [companyLogoDataUrl, setCompanyLogoDataUrl] = useState<string>('');

  useEffect(() => {
    let alive = true;
    if (!docCompany?.id || !docCompany.logo?.hasLogo) {
      setCompanyLogoDataUrl('');
      return;
    }
    void getCompanyLogoDataUrlWithMeta(docCompany.id).then((res) => {
      if (!alive) return;
      setCompanyLogoDataUrl(res?.dataUrl || '');
    });
    return () => {
      alive = false;
    };
  }, [docCompany?.id, docCompany?.logo?.updatedAt, docCompany?.logo?.hasLogo]);

  const effectiveGlobalBranding = (() => {
    const base = state.settings.documentBranding;
    if (!companyLogoDataUrl) return base;
    const hasExplicitGlobalLogo = Boolean(base?.logoDataUrl);
    if (hasExplicitGlobalLogo || base?.disableFooterIdentity || base?.showLogo === false) {
      return base;
    }
    return {
      ...base,
      logoDataUrl: companyLogoDataUrl,
      companyName: base?.companyName || docCompany?.name || '',
      showLogo: true,
    };
  })();

  const runRawExportPdf = async () => {
    const pdfApi = (window as unknown as {
      workflowPdf?: {
        exportA4: (p: {
          defaultFileName: string;
          footerTemplate?: string;
          landscape?: boolean;
        }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
      };
    }).workflowPdf;

    if (pdfApi?.exportA4) {
      const freshLogo = docCompany?.id && docCompany.logo?.hasLogo ? await getCompanyLogoDataUrlWithMeta(docCompany.id) : null;
      const exportGlobalBranding =
        freshLogo?.dataUrl && !state.settings.documentBranding?.logoDataUrl && !state.settings.documentBranding?.disableFooterIdentity && state.settings.documentBranding?.showLogo !== false
          ? {
              ...state.settings.documentBranding,
              logoDataUrl: freshLogo.dataUrl,
              companyName: state.settings.documentBranding?.companyName || docCompany?.name || '',
              showLogo: true,
            }
          : effectiveGlobalBranding;
      const resolved = resolveDocumentBranding(exportGlobalBranding, brandingOverride);
      const dateText = `${docLang === 'en' ? 'Generated' : 'Dibuat'} ${fmtDate(new Date().toISOString(), docLang)}`;
      const footerTemplate = buildElectronPdfFooterTemplate(resolved, {
        generatedDateText: dateText,
        lang: docLang,
      });
      document.body.classList.add('pdf-running-footer');
      try {
        await pdfApi.exportA4({
          defaultFileName: doc.filename,
          footerTemplate,
        });
      } finally {
        document.body.classList.remove('pdf-running-footer');
      }
      return;
    }

    const old = document.title;
    document.title = doc.filename;
    window.print();
    document.title = old;
  };

  const exportPdf = async () => {
    // Phase F5: Allow Draft PDF export when explicit Pending items exist (disclosed via banner & table).
    // Preserve Final Approval review popup for non-finalized projects without explicit Pending disclosure.
    if (
      project &&
      faSummary &&
      !faSummary.isFinal &&
      faSummary.pendingCount > 0 &&
      (exportPlan?.pendingDisclosures.length ?? 0) === 0
    ) {
      setFinalApprovalOpen(true);
      return;
    }
    await runRawExportPdf();
  };
  return (
    <div className="doc-wrap">
      <div className="doc-toolbar no-print">
        <div className="row gap" style={{ marginRight: 'auto' }}>
          <small className="muted" style={{ fontWeight: 500 }}>
            {tr('Document language', 'Bahasa dokumen')}:
          </small>
          <div className="tabs" style={{ margin: 0 }}>
            <a
              href="#/"
              className={docLang === 'id' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setDocLang('id');
              }}
            >
              Indonesia
            </a>
            <a
              href="#/"
              className={docLang === 'en' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                setDocLang('en');
              }}
            >
              English
            </a>
          </div>
        </div>
        {onBrandingChange && (
          <DocumentBrandingOverrideControl
            globalBranding={state.settings.documentBranding}
            docOverride={brandingOverride}
            onSaveOverride={onBrandingChange}
            docLang={docLang}
          />
        )}
        {presentation && (
          <button className="btn ghost" onClick={() => setPres(true)}>
            ▶ Presentation View
          </button>
        )}
        {project && faSummary && (
          <button
            type="button"
            className="btn ghost"
            data-testid="btn-doc-final-approval"
            onClick={() => setFinalApprovalOpen(true)}
          >
            {exportPlan?.isFinal
              ? tr('✓ Final Document', '✓ Dokumen Final')
              : exportPlan?.pendingBannerText
                ? exportPlan.pendingBannerText
                : faSummary.pendingCount > 0
                  ? tr(`Final Approval (${faSummary.pendingCount})`, `Final Approval (${faSummary.pendingCount})`)
                  : tr('Finalize Document', 'Finalisasi Dokumen')}
          </button>
        )}
        <button className="btn" onClick={exportPdf}>
          ⬇ {tr('Export PDF (A4)', 'Ekspor PDF (A4)')}
        </button>
      </div>
      {project && finalApprovalOpen && (
        <FinalApprovalModal
          project={project}
          onClose={() => setFinalApprovalOpen(false)}
          onExportAfterFinalize={() => void runRawExportPdf()}
        />
      )}
      <article className="doc">
        <div className="doc-cover">
          <header className="doc-top">
            <div className="doc-kicker">
              <span className="doc-kicker-dot" />
              {doc.kicker}
            </div>
            <div className="doc-brand">
              {companyLogoUrl && brandingOverride?.mode !== 'none' ? (
                <img
                  src={companyLogoUrl}
                  alt={docCompany?.name || 'Company Logo'}
                  data-testid="doc-cover-company-logo"
                  style={{ maxHeight: 44, maxWidth: 160, width: 'auto', height: 'auto', objectFit: 'contain' }}
                />
              ) : (
                <img src="logo-text.png" alt="Workflow" />
              )}
            </div>
          </header>

          <div className="doc-hero">
            <h1>{doc.title}</h1>
            {doc.subtitle && <p className="doc-lead">{doc.subtitle}</p>}
          </div>

          <div className="doc-meta">
            {doc.meta.map(([k, v], idx) => {
              const metaIcons = [<IconBriefcase key="0" />, <IconUser key="1" />, <IconCalendar key="2" />, <IconTag key="3" />];
              return (
                <div className="doc-meta-item" key={k}>
                  <span>
                    <span className="doc-ico">{metaIcons[idx % metaIcons.length]}</span>
                    {k}
                  </span>
                  <b>{v}</b>
                </div>
              );
            })}
          </div>
        </div>

        {/* Phase F5: Restrained Editorial Pending Banner & Compact Pending Disclosure */}
        {exportPlan?.pendingBannerText && (
          <div
            className="doc-sec-wrap"
            data-testid="doc-pending-disclosure"
            style={{
              margin: '12px 0 6px',
              padding: '12px 16px',
              background: '#f8f8f6',
              border: '1px solid #d6d5cf',
              borderLeft: '3px solid #1e3a5f',
              borderRadius: 6,
            }}
          >
            <div style={{ fontSize: '9.5pt', fontWeight: 700, color: '#1e3a5f', letterSpacing: '0.02em', marginBottom: 6 }}>
              {exportPlan.pendingBannerText}
            </div>
            <div style={{ fontSize: '8.2pt', color: '#475569', marginBottom: 8 }}>
              {docLang === 'en'
                ? 'The following applicable components are currently marked Pending and remain unavailable in this draft export. Missing values have not been fabricated.'
                : 'Komponen relevan berikut sedang berstatus Pending dan belum tersedia pada ekspor draf ini. Nilai yang belum tersedia tidak dibuat-buat.'}
            </div>
            <table style={{ width: '100%', fontSize: '8pt' }}>
              <thead>
                <tr>
                  <th>{docLang === 'en' ? 'Component' : 'Komponen'}</th>
                  <th>{docLang === 'en' ? 'Missing Information' : 'Informasi Belum Tersedia'}</th>
                  <th>{docLang === 'en' ? 'Pending Reason' : 'Alasan Pending'}</th>
                </tr>
              </thead>
              <tbody>
                {exportPlan.pendingDisclosures.map((pd) => (
                  <tr key={pd.component}>
                    <td><b>{pd.componentLabel[docLang]}</b></td>
                    <td>{pd.missingField[docLang]}</td>
                    <td>{pd.pendingReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Phase F5: Restrained Unaccepted Agent Proposed Exclusion Notice */}
        {exportPlan && exportPlan.agentProposed.excludedDraftCount > 0 && exportPlan.agentProposed.disclosureText && (
          <div
            data-testid="doc-agent-proposed-disclosure"
            style={{
              margin: '6px 0',
              padding: '8px 14px',
              background: '#f9f9f7',
              border: '1px solid #e2e0da',
              borderRadius: 6,
              fontSize: '8pt',
              color: '#475569',
            }}
          >
            <b>{docLang === 'en' ? 'Document Integrity Note' : 'Catatan Integritas Dokumen'}:</b>{' '}
            {exportPlan.agentProposed.disclosureText[docLang]}
          </div>
        )}

        {/* Phase F5: Accurate Self-Authorization Notice (Never Presented as Formal Management Approval) */}
        {exportPlan?.authorization.mode === 'self_authorized_no_formal_approval' && (
          <div
            data-testid="doc-self-authorization-disclosure"
            style={{
              margin: '6px 0',
              padding: '8px 14px',
              background: '#f8f8f6',
              border: '1px solid #d6d5cf',
              borderLeft: '3px solid #475569',
              borderRadius: 6,
              fontSize: '8pt',
              color: '#334155',
            }}
          >
            <b>{exportPlan.authorization.label[docLang]}:</b> {exportPlan.authorization.detail[docLang]}
          </div>
        )}

        {doc.sections.map((s, i) => (
          <div key={i} className="doc-sec-wrap">
            {s.part && <div className="doc-part">{s.part}</div>}
            <section className="doc-sec">
              <h2>
                <span className="doc-num">{String(i + 1).padStart(2, '0')}</span>
                {s.icon && <span className="doc-h2-ico">{s.icon}</span>}
                <span>{s.heading}</span>
              </h2>
              {s.body}
            </section>
          </div>
        ))}

        <DocumentFooter
          globalBranding={effectiveGlobalBranding}
          docOverride={brandingOverride}
          docLang={docLang}
          docTypeLabel={doc.kicker}
        />
      </article>
      {pres && <Presentation doc={doc} onClose={() => setPres(false)} />}
    </div>
  );
}

function Presentation({ doc, onClose }: { doc: DocData; onClose: () => void }) {
  const { tr } = useT();
  const [i, setI] = useState(0);
  const [dir, setDir] = useState<'next' | 'prev'>('next');

  // Flatten sections into presentation slides (long sections auto-split into clean sub-slides)
  const contentSlides: {
    secNum: number;
    heading: string;
    sub?: string;
    icon?: ReactNode;
    part?: string;
    body: ReactNode;
  }[] = [];
  doc.sections.forEach((sec, idx) => {
    if (sec.slides && sec.slides.length > 0) {
      sec.slides.forEach((sl, sIdx) => {
        contentSlides.push({
          secNum: idx + 1,
          heading: sec.heading,
          sub: sl.sub,
          icon: sec.icon,
          part: sIdx === 0 ? sec.part : undefined,
          body: sl.body,
        });
      });
    } else {
      contentSlides.push({
        secNum: idx + 1,
        heading: sec.heading,
        icon: sec.icon,
        part: sec.part,
        body: sec.body,
      });
    }
  });

  const total = contentSlides.length + 1;

  const go = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(total - 1, nextIdx));
    if (clamped === i) return;
    setDir(clamped > i ? 'next' : 'prev');
    setI(clamped);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setDir('next');
        setI((x) => Math.min(total - 1, x + 1));
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setDir('prev');
        setI((x) => Math.max(0, x - 1));
      }
      if (e.key === 'Home') {
        setDir('prev');
        setI(0);
      }
      if (e.key === 'End') {
        setDir('next');
        setI(total - 1);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [total, onClose]);

  const progress = total > 1 ? ((i + 1) / total) * 100 : 100;
  const curSlide = i > 0 ? contentSlides[i - 1] : null;

  return (
    <div className="pres" role="dialog" aria-modal="true">
      <div className="pres-progress">
        <div className="pres-progress-bar" style={{ width: `${progress}%` }} />
      </div>

      <div className="pres-stage">
        {i === 0 ? (
          <div key="slide-0" className={`slide title slide-anim-${dir}`}>
            <div className="slide-top">
              <span className="slide-kicker">
                <span className="slide-kicker-dot" />
                {doc.kicker}
              </span>
              <img className="slide-logo-inv" src="logo-text.png" alt="Workflow" />
            </div>

            <div className="slide-hero">
              <h1>{doc.title}</h1>
              {doc.subtitle && <p className="slide-sub">{doc.subtitle}</p>}
            </div>

            <div className="slide-meta-grid">
              {doc.meta.map(([k, v], idx) => (
                <div className="slide-meta-card" key={k} style={{ animationDelay: `${120 + idx * 60}ms` }}>
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div key={`slide-${i}`} className={`slide content slide-anim-${dir}`}>
            <div className="slide-head">
              <div className="slide-head-left">
                {curSlide?.part && <span className="doc-part" style={{ marginTop: 0 }}>{curSlide.part}</span>}
                <div className="row gap wrap">
                  <span className="doc-num" style={{ height: 24, fontSize: 12 }}>
                    {String(curSlide?.secNum || i).padStart(2, '0')}
                  </span>
                  {curSlide?.icon && <span className="doc-h2-ico">{curSlide.icon}</span>}
                  <h2>{curSlide?.heading}</h2>
                  {curSlide?.sub && <span className="slide-sub-pill">{curSlide.sub}</span>}
                </div>
              </div>
              <div className="slide-head-right">
                <span className="slide-proj-tag">{doc.title}</span>
                <img className="slide-logo" src="logo-text.png" alt="Workflow" />
              </div>
            </div>
            <div className="slide-body">{curSlide?.body}</div>
          </div>
        )}
      </div>

      <div className="pres-ctl">
        <button type="button" className="pres-btn" disabled={i === 0} onClick={() => go(i - 1)}>
          ← {tr('Prev', 'Sebelumnya')}
        </button>

        <div className="pres-dots" aria-label="Slides">
          {Array.from({ length: total }, (_, idx) => (
            <button
              type="button"
              key={idx}
              className={`pres-dot ${idx === i ? 'on' : ''}`}
              title={
                idx === 0
                  ? doc.title
                  : `${String(contentSlides[idx - 1].secNum).padStart(2, '0')} · ${contentSlides[idx - 1].heading}${contentSlides[idx - 1].sub ? ` (${contentSlides[idx - 1].sub})` : ''}`
              }
              onClick={() => go(idx)}
            />
          ))}
        </div>

        <span className="pres-counter">
          {String(i + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
        </span>

        <button type="button" className="pres-btn primary" disabled={i === total - 1} onClick={() => go(i + 1)}>
          {tr('Next', 'Lanjut')} →
        </button>

        <button type="button" className="pres-btn close" onClick={onClose}>
          {tr('Exit', 'Tutup')} <span className="pres-kbd">Esc</span>
        </button>
      </div>
    </div>
  );
}

type Tr = (en: string, id: string) => string;
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');

function teamSection(
  info: { owner: string; department: string; origin?: string; assignedBy?: string },
  activities: { name: string; pic: string }[],
  tr: Tr,
  facts?: ProjectFacts,
  unconfirmedPics?: UnconfirmedPicItem[],
): DocSection {
  // Group activities by PIC (case-insensitive dedup while preserving display label)
  const picMap = new Map<string, { name: string; tasks: string[] }>();
  for (const a of activities) {
    const label = a.pic?.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const cur = picMap.get(key);
    if (cur) cur.tasks.push(a.name);
    else picMap.set(key, { name: label, tasks: [a.name] });
  }
  const pics = Array.from(picMap.values());

  return {
    heading: tr('Team & PIC Involved', 'Tim & PIC yang Terlibat'),
    icon: <IconUsers />,
    body: (
      <div className="doc-stack">
        <div className="doc-grid-2">
          <div className="doc-box accent">
            <span className="doc-box-lbl">
              <span className="doc-ico">
                <IconUser />
              </span>
              Project Owner
            </span>
            <b style={{ fontSize: '10.5pt', display: 'block', color: '#0a0a0c' }}>{info.owner || '—'}</b>
            <small className="muted">Department: {info.department || '—'}</small>
          </div>
          {facts?.projectLead ? (
            <div className="doc-box accent">
              <span className="doc-box-lbl">
                <span className="doc-ico">
                  <IconUser />
                </span>
                Project Lead
              </span>
              <b style={{ fontSize: '10.5pt', display: 'block', color: '#0a0a0c' }}>{facts.projectLead}</b>
              <small className="muted">
                {facts.postProductionPic
                  ? `Post-production PIC: ${facts.postProductionPic}`
                  : tr('Separate from Project Owner', 'Terpisah dari Project Owner')}
              </small>
            </div>
          ) : info.origin === 'assigned' && info.assignedBy ? (
            <div className="doc-box">
              <span className="doc-box-lbl">
                <span className="doc-ico">
                  <IconBriefcase />
                </span>
                Assigned By
              </span>
              <b style={{ fontSize: '10.5pt', display: 'block', color: '#0a0a0c' }}>{info.assignedBy}</b>
              <small className="muted">{tr('Management Sponsor', 'Pemberi Tugas')}</small>
            </div>
          ) : (
            <div className="doc-box">
              <span className="doc-box-lbl">
                <span className="doc-ico">
                  <IconUsers />
                </span>
                {tr('Total PIC / Roles', 'Total PIC / Tim')}
              </span>
              <b style={{ fontSize: '10.5pt', display: 'block', color: '#0a0a0c' }}>
                {pics.length} {tr('PIC involved', 'PIC terlibat')}
              </b>
              <small className="muted">Department: {info.department || '—'}</small>
            </div>
          )}
        </div>

        {(facts?.crewCount !== undefined || (facts?.talents && facts.talents.length > 0)) && (
          <Tiles
            items={[
              [tr('Production Crew', 'Total Crew'), facts.crewCount !== undefined ? `${facts.crewCount} ${tr('people', 'orang')}` : 'TBD'],
              ...facts.talents.map((t): [string, string] => [
                t.kind === 'external' ? tr('External Talent', 'Talent Eksternal') : tr('Internal Talent', 'Talent Internal'),
                `${t.count ?? 'TBD'} ${tr('people', 'orang')} (${t.paid ? (t.feePerPerson ? `Rp${t.feePerPerson.toLocaleString('id-ID')}/org` : 'Paid') : 'Unpaid'})`,
              ]),
            ]}
          />
        )}

        {facts?.assignments && facts.assignments.length > 0 && (
          <div className="doc-box">
            <span className="doc-box-lbl">
              <span className="doc-ico">
                <IconUsers />
              </span>
              {tr('Brand PIC Assignments', 'Penugasan PIC Brand')}
            </span>
            <table>
              <thead>
                <tr>
                  <th>PIC</th>
                  <th>{tr('Role', 'Peran')}</th>
                  <th>{tr('Assigned Brands / Units', 'Brand / Unit yang Ditangani')}</th>
                </tr>
              </thead>
              <tbody>
                {facts.assignments.map((asgn) => (
                  <tr key={asgn.id}>
                    <td><b>{asgn.name}</b></td>
                    <td>{asgn.role}</td>
                    <td>{asgn.brands.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {facts?.teamRoles && facts.teamRoles.length > 0 && (
          <div className="doc-box">
            <span className="doc-box-lbl">
              <span className="doc-ico">
                <IconUsers />
              </span>
              {tr(`Production Team & Roles (${facts.teamRoles.length})`, `Tim Produksi & Peran (${facts.teamRoles.length})`)}
            </span>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{tr('Person / PIC', 'Nama / PIC')}</th>
                  <th>{tr('Role & Category', 'Peran & Kategori')}</th>
                  <th>{tr('Responsibility', 'Tanggung Jawab')}</th>
                  <th>{tr('Assigned Activities', 'Aktivitas')}</th>
                  <th>{tr('Assigned Deliverables', 'Deliverables')}</th>
                </tr>
              </thead>
              <tbody>
                {facts.teamRoles.map((role, idx) => {
                  const catLabel: Record<TeamRoleCategory, string> = {
                    owner: tr('Project Owner', 'Project Owner'),
                    lead: tr('Project Lead', 'Project Lead'),
                    brand_pic: tr('Brand PIC', 'Brand PIC'),
                    production: tr('Production PIC', 'Production PIC'),
                  };
                  const catTxt = role.category ? catLabel[role.category] : tr('Production PIC', 'Production PIC');
                  return (
                    <tr key={`${role.role}-${idx}`}>
                      <td>{idx + 1}</td>
                      <td>
                        <b>{role.person || tr('Role confirmed (TBD)', 'Peran terkonfirmasi (TBD)')}</b>
                        <div style={{ fontSize: '7.5pt', color: '#64748b' }}>{role.person ? 'Confirmed' : 'Role Confirmed'}</div>
                      </td>
                      <td>
                        <b>{role.role}</b>
                        <div style={{ fontSize: '7.5pt', color: '#64748b' }}>{catTxt}</div>
                      </td>
                      <td>{role.responsibility || '—'}</td>
                      <td>
                        {role.assignedActivities?.length
                          ? role.assignedActivities.join(', ')
                          : tr('Cross-phase / Standby', 'Lintas fase / Standby')}
                      </td>
                      <td>
                        {role.assignedDeliverables?.length
                          ? role.assignedDeliverables.join(', ')
                          : tr('Coordination / Oversight', 'Koordinasi / Pengawasan')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pics.length > 0 && (
          <div className="doc-grid-2">
            {pics.map((pic) => (
              <div className="doc-pic-card" key={pic.name}>
                <div className="row gap" style={{ marginBottom: 5 }}>
                  <span className="doc-pic-badge">
                    <IconUser />
                  </span>
                  <b style={{ fontSize: '9.8pt', color: '#0a0a0c' }}>{pic.name}</b>
                </div>
                <div className="doc-list">
                  {pic.tasks.map((t, idx) => (
                    <div className="doc-li" key={idx}>
                      <span className="doc-li-bul">•</span>
                      <span style={{ fontSize: '8.8pt', color: '#45484f' }}>{t}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {unconfirmedPics && unconfirmedPics.length > 0 && (
          <div className="doc-box">
            <span className="doc-box-lbl">
              <span className="doc-ico">
                <IconUsers />
              </span>
              {tr(
                `Unconfirmed PICs & Role Recommendations (${unconfirmedPics.length})`,
                `Daftar Konsolidasi PIC Belum Dikonfirmasi & Rekomendasi Peran (${unconfirmedPics.length})`,
              )}
            </span>
            <table>
              <thead>
                <tr>
                  <th>{tr('Type', 'Jenis')}</th>
                  <th>{tr('Activity / Deliverable', 'Aktivitas / Deliverable')}</th>
                  <th>{tr('Current PIC', 'PIC Saat Ini')}</th>
                  <th>{tr('Status', 'Status')}</th>
                  <th>{tr('Recommended Role / Assignment', 'Rekomendasi Peran / Pembagian Tugas')}</th>
                </tr>
              </thead>
              <tbody>
                {unconfirmedPics.map((item, idx) => (
                  <tr key={`${item.targetType}-${item.targetName}-${idx}`}>
                    <td>{item.targetType === 'activity' ? tr('Activity', 'Aktivitas') : 'Deliverable'}</td>
                    <td><b>{item.targetName}</b></td>
                    <td>{item.currentPic}</td>
                    <td>{item.status === 'proposed' ? 'Proposed PIC' : 'TBD'}</td>
                    <td>{item.recommendedRole}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    ),
  };
}

function storyboardSections(
  storyboards: Storyboard[],
  media: Record<string, { name: string; type: string; data: string }>,
  tr: Tr,
): DocSection[] {
  if (!storyboards.length) return [];
  return storyboards.map((sb) => ({
    heading: storyboards.length > 1 ? `Storyboard — ${sb.title}` : 'Storyboard',
    icon: <IconStoryboard />,
    body: (
      <div className="doc-stack">
        <div className="doc-summary-box">
          <span className="doc-sum-ico">
            <IconStoryboard />
          </span>
          <div>
            <b>{sb.title}</b>
            <span className="muted" style={{ marginLeft: 8, fontSize: '8.5pt' }}>
              ({sb.scenes.length} {sb.scenes.length === 1 ? 'scene' : 'scenes'})
            </span>
            {sb.description && <div style={{ marginTop: 3, fontWeight: 400 }}>{sb.description}</div>}
          </div>
        </div>
        {sb.scenes.map((sc, idx) => {
          const img = sc.imageId ? media[sc.imageId]?.data : undefined;
          const tl =
            sc.timelineStart.trim() && sc.timelineEnd.trim()
              ? `${sc.timelineStart.trim()} – ${sc.timelineEnd.trim()}`
              : sc.timelineStart.trim() || sc.timelineEnd.trim();
          const hasVo = !!sc.voiceOver.trim();
          const hasDesc = !!sc.description.trim();
          const hasText = hasVo || hasDesc;
          return (
            <div className="doc-act-card" key={sc.id}>
              <div className="doc-act-head">
                <div className="row gap">
                  <span className="doc-act-num">Scene {String(idx + 1).padStart(2, '0')}</span>
                  {tl && <span className="sb-pdf-tl">{tl}</span>}
                </div>
              </div>
              {img && hasText ? (
                <div className="doc-sb-split">
                  <div className="doc-sb-img">
                    <img src={img} alt={`Scene ${idx + 1}`} />
                  </div>
                  <div className="doc-stack">
                    {hasVo && <Box label="Voice Over Script" text={sc.voiceOver} accent />}
                    {hasDesc && <Box label={tr('Description', 'Deskripsi')} text={sc.description} />}
                  </div>
                </div>
              ) : img ? (
                <div className="doc-sb-img only">
                  <img src={img} alt={`Scene ${idx + 1}`} />
                </div>
              ) : hasText ? (
                <div className="doc-stack">
                  {hasVo && <Box label="Voice Over Script" text={sc.voiceOver} accent />}
                  {hasDesc && <Box label={tr('Description', 'Deskripsi')} text={sc.description} />}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    ),
  }));
}

export function proposalDoc(
  s: Snapshot,
  version: number | undefined,
  tr: Tr,
  lang: 'en' | 'id',
  media: Record<string, { name: string; type: string; data: string }> = {},
  includeTeam = true,
  storyboards: Storyboard[] = [],
  projectForWorkflow?: Project,
): DocData {
  const { core: c, assessment: a, proposal: pr } = s;
  const exportPlan = projectForWorkflow ? resolveDocumentExportPlan(projectForWorkflow) : null;
  const vis = exportPlan?.visibility;
  const showObjectives = vis ? vis.objectives || vis.scope : true;
  const showDeliverables = vis ? vis.deliverables : true;
  const showTimeline = vis ? vis.timeline : true;
  const showBudget = vis ? vis.budget : true;
  const showKpi = vis ? vis.kpi : true;
  const showPic = vis ? vis.pic : true;
  const showStoryboard = vis ? vis.storyboard : true;
  const isFinalDoc = exportPlan ? exportPlan.isFinal : pr.finalApproval?.status === 'final';
  const cleanText = (txt: string) => (isFinalDoc ? stripInternalAiLabels(txt) : txt);
  const total = showBudget ? proposalTotal(pr) : 0;
  const bSum = summarizeBudget(pr, { approved: projectForWorkflow?.approvedBudget });
  const pri = priorityLabel(c.priority, tr).toLowerCase();
  const budgetIsPending = Boolean(exportPlan?.pendingDisclosures.some((d) => d.component === 'budget'));
  const budgetPhraseEn = !showBudget
    ? ''
    : budgetIsPending && pr.budget.length === 0
      ? ' with budget pending (unavailable)'
      : bSum.partial
        ? ` with a known cost of ${money(bSum.known)} (partial; ${bSum.tbdCount} TBD item(s) excluded)`
        : ` with a proposed budget of ${money(total)}`;
  const budgetPhraseId = !showBudget
    ? ''
    : budgetIsPending && pr.budget.length === 0
      ? ' dengan anggaran berstatus pending (belum tersedia)'
      : bSum.partial
        ? ` dengan biaya diketahui (known cost) sebesar ${money(bSum.known)} (parsial; ${bSum.tbdCount} item TBD belum termasuk)`
        : ` dengan total usulan anggaran sebesar ${money(total)}`;
  const timelinePhraseEn = showTimeline ? ` It runs from ${fmtDate(pr.startDate, lang)} to ${fmtDate(pr.endDate, lang)}` : '';
  const timelinePhraseId = showTimeline ? ` Proyek ini dijadwalkan pada ${fmtDate(pr.startDate, lang)} hingga ${fmtDate(pr.endDate, lang)}` : '';
  const summary = tr(
    `${c.name} is a ${pri} priority project of ${c.department}, owned by ${c.owner}${pr.facts?.projectLead ? ` (Project Lead: ${pr.facts.projectLead})` : ''}.${timelinePhraseEn}${budgetPhraseEn}${timelinePhraseEn || budgetPhraseEn ? '.' : ''}`,
    `${c.name} merupakan proyek berprioritas ${pri} dari departemen ${c.department} dengan Project Owner ${c.owner}${pr.facts?.projectLead ? ` (Project Lead: ${pr.facts.projectLead})` : ''}.${timelinePhraseId}${budgetPhraseId}${timelinePhraseId || budgetPhraseId ? '.' : ''}`,
  );
  const deliverables = pr.deliverables?.length ? pr.deliverables : pr.facts?.deliverables || [];
  const remainingBudget = bSum.proposedHeadroom;
  const remainingBudgetText =
    remainingBudget == null
      ? tr('N/A', 'Belum ada plafon')
      : bSum.approved == null && bSum.estimated > 0
        ? `${money(remainingBudget)} (${tr('Est. headroom — unapproved', 'Sisa estimasi — belum disetujui')})`
        : money(remainingBudget);
  const unallocatedCeilingText =
    bSum.unallocatedCeiling != null ? money(bSum.unallocatedCeiling) : tr('N/A', 'Belum ada plafon');
  const remainingApprovedText =
    bSum.remainingApproved != null
      ? money(bSum.remainingApproved)
      : tr('Pending Approval (AI estimates excluded)', 'Belum disetujui (estimasi AI tidak dikurangkan)');
  const deptAuth = getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.department'] || pr.facts?.fieldProvenance?.['department'], c.department);
  const ownerAuth = getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.owner'] || pr.facts?.fieldProvenance?.['projectOwner'], c.owner);
  const prioAuth = getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.priority'] || pr.facts?.fieldProvenance?.['priority'], c.priority);
  return {
    kicker: 'Project Proposal',
    title: c.name,
    subtitle: c.description,
    meta: [
      ['Department', c.department],
      ['Project Owner', c.owner],
      ['Priority', `${priorityLabel(c.priority, tr)} (${prioAuth})`],
      ...(pr.facts?.projectLead ? [['Project Lead', pr.facts.projectLead] as [string, string]] : []),
      ['Metadata Authority', `Dept: ${deptAuth} · Owner: ${ownerAuth}`],
      ...(showTimeline ? [['Timeline', `${fmtDate(pr.startDate, lang)} – ${fmtDate(pr.endDate, lang)}`] as [string, string]] : []),
      [tr('Version', 'Versi'), version ? `v${version}` : exportPlan?.pendingBannerText || tr('Draft', 'Draf')],
    ],
    filename: `Proposal-${slug(c.name)}${version ? '-v' + version : ''}`,
    sections: [
      {
        heading: 'Executive Summary',
        icon: <IconSpark />,
        body: (
          <div className="doc-stack">
            <div className="doc-summary-box">
              <span className="doc-sum-ico">
                <IconSpark />
              </span>
              <span>{summary}</span>
            </div>
            <div className="doc-grid-2">
              <Box icon={<IconInfo />} label="Background" text={a.background} />
              <Box icon={<IconFlag />} label="Problem / Opportunity" text={a.problem} />
            </div>
            {(pr.facts?.productSummary || pr.facts?.creativeDirection) && (
              <div className="doc-grid-2">
                {pr.facts?.productSummary && (
                  <Box
                    icon={<IconTag />}
                    label={tr('Product Information & Positioning', 'Informasi Produk & Positioning')}
                    text={pr.facts.productSummary}
                    accent
                  />
                )}
                {pr.facts?.creativeDirection && (
                  <Box
                    icon={<IconSpark />}
                    label={tr('Creative Direction', 'Arahan Kreatif')}
                    text={pr.facts.creativeDirection}
                  />
                )}
              </div>
            )}
          </div>
        ),
      },
      ...(showObjectives
        ? [
            {
              heading: 'Project Objectives',
              icon: <IconTarget />,
              body: (
                <div className="doc-stack">
                  <Box icon={<IconTarget />} label="Objective" text={a.objective} accent />
                  <div className="doc-grid-2">
                    <Box icon={<IconUsers />} label="Target Audience" text={a.audience} />
                    <Box icon={<IconSpark />} label="Expected Outcome" text={a.outcome} />
                  </div>
                  {(!vis || vis.scope) && (
                    <div className="doc-grid-2">
                      <Box icon={<IconCheck />} label="Included Scope" text={a.includedScope} />
                      <Box icon={<IconBan />} label="Excluded Scope" text={a.excludedScope} />
                    </div>
                  )}
                </div>
              ),
            } as DocSection,
          ]
        : []),
      {
        heading: 'Strategic Approach',
        icon: <IconCompass />,
        body: (() => {
          const approachProposed =
            !isFinalDoc &&
            (pr.facts?.fieldProvenance?.['proposal.approach']?.authority === 'ai_recommended' ||
              /\[Proposed\]/i.test(pr.approach));
          const rationaleProposed =
            !isFinalDoc &&
            (pr.facts?.fieldProvenance?.['proposal.rationale']?.authority === 'ai_recommended' ||
              /\[Proposed\]/i.test(pr.rationale));
          const cs = pr.creativeStrategy;
          const delivById = new Map((pr.deliverables || []).map((d) => [d.id, d.name]));
          return (
            <div className="doc-stack">
              <div className="doc-grid-2">
                <Box
                  icon={<IconCompass />}
                  label={approachProposed ? tr('Strategy (AI Proposed)', 'Strategi (AI Proposed)') : tr('Strategy', 'Strategi')}
                  text={cleanText(pr.approach)}
                  accent
                />
                <Box
                  icon={<IconInfo />}
                  label={rationaleProposed ? tr('Rationale (AI Proposed)', 'Alasan Pemilihan (AI Proposed)') : tr('Rationale', 'Alasan Pemilihan')}
                  text={cleanText(pr.rationale)}
                />
              </div>
              {cs && (
                <div className="doc-box" style={{ marginTop: 6 }}>
                  <div className="doc-box-lbl">
                    {tr('Structured Creative Breakdown', 'Rincian Strategi Kreatif Terstruktur')}
                  </div>
                  <div style={{ fontSize: '8.5pt', lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {cs.creativeConcept && (cs.creativeConcept.bigIdea || cs.creativeConcept.coreMessage) && (
                      <div>
                        <b>{tr('Creative Concept', 'Konsep Kreatif')}:</b>{' '}
                        {cleanText([cs.creativeConcept.bigIdea, cs.creativeConcept.coreMessage].filter(Boolean).join(' — '))}
                      </div>
                    )}
                    {cs.creativeDirection && (cs.creativeDirection.visualTreatment || cs.creativeDirection.toneOfVoice) && (
                      <div>
                        <b>{tr('Creative Direction', 'Arahan Kreatif')}:</b>{' '}
                        {cleanText([cs.creativeDirection.visualTreatment, cs.creativeDirection.toneOfVoice].filter(Boolean).join(' · '))}
                      </div>
                    )}
                    {cs.contentStrategy && (cs.contentStrategy.channelRoles || cs.contentStrategy.publishingCadence) && (
                      <div>
                        <b>{tr('Content Strategy', 'Strategi Konten')}:</b>{' '}
                        {cleanText([cs.contentStrategy.channelRoles, cs.contentStrategy.publishingCadence, cs.contentStrategy.ctaAndConversion].filter(Boolean).join(' · '))}
                      </div>
                    )}
                    {(cs.contentPillars || []).length > 0 && (
                      <div>
                        <b>{tr('Content Pillars', 'Pilar Konten')}:</b>
                        <ul style={{ margin: '2px 0 0 16px', padding: 0 }}>
                          {cs.contentPillars!.map((pl) => {
                            const linked = (pl.linkedDeliverableIds || []).map((id) => delivById.get(id) || id).join(', ');
                            return (
                              <li key={pl.id}>
                                <b>{cleanText(pl.name)}</b>: {cleanText(pl.purpose)} — {cleanText(pl.keyMessage)}
                                {linked ? ` (${tr('Deliverables', 'Deliverable')}: ${linked})` : ''}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })(),
      },
      {
        heading: tr('Planned Activities', 'Rencana Aktivitas'),
        icon: <IconList />,
        body: (() => {
          const actById = new Map(pr.activities.map((act, idx) => [act.id, `#${idx + 1}`]));
          return (
            <div className="doc-stack">
              {pr.activities.map((x, i) => {
                const ref = x.reference;
                const refImg = ref?.type === 'image' && ref.imageId ? media[ref.imageId]?.data : undefined;
                const dateRange =
                  x.startDate && x.dueDate
                    ? x.startDate === x.dueDate
                      ? fmtDate(x.startDate, lang)
                      : `${fmtDate(x.startDate, lang)} – ${fmtDate(x.dueDate, lang)}`
                    : x.startDate
                      ? fmtDate(x.startDate, lang)
                      : 'TBD';
                const durLabel = x.durationDays
                  ? isFinalDoc
                    ? `${x.durationDays} ${tr('d', 'h')}`
                    : `${x.durationDays} ${tr('d', 'h')} (${x.dateSource === 'user' ? 'Fixed' : 'Proposed'})`
                  : '—';
                const depsLabel =
                  (x.dependencies || []).map((id) => actById.get(id)).filter(Boolean).join(', ') ||
                  tr('None', 'Paralel');
                const schedStatus = isFinalDoc || x.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed';
                return (
                  <div className="doc-act-card" key={x.id}>
                    <div className="doc-act-head">
                      <div className="row gap">
                        <span className="doc-act-num">{String(i + 1).padStart(2, '0')}</span>
                        <b>{x.name}</b>
                      </div>
                      <span className="doc-pic-pill">
                        <IconUser /> PIC: {x.pic}
                        {!isFinalDoc && x.picStatus && x.picStatus !== 'confirmed' ? ` [${x.picStatus === 'proposed' ? 'Proposed' : 'TBD'}]` : ''}
                      </span>
                    </div>
                    <div style={{ fontSize: '8pt', color: '#475569', marginTop: 4, marginBottom: 4 }}>
                      <b>{tr('Schedule', 'Jadwal')}:</b> {dateRange} · <b>{tr('Duration', 'Durasi')}:</b> {durLabel} ·{' '}
                      <b>{tr('Dependencies', 'Dependency')}:</b> {depsLabel} · <b>{tr('Schedule Status', 'Status Jadwal')}:</b> {schedStatus}
                    </div>
                    {x.description && <p className="pre doc-act-desc">{x.description}</p>}
                    <div className="doc-deliv">
                      <span className="doc-ico">
                        <IconCheck />
                      </span>
                      <span>{tr('Activity Output', 'Output Aktivitas')}:</span> <b>{x.deliverable}</b>
                    </div>
                    {ref && (
                      <div className="doc-ref">
                        {ref.type === 'image' && refImg ? (
                          <>
                            <img className="ref-img" src={refImg} alt={ref.imageName || 'Work Reference'} />
                            <div className="doc-ref-meta">
                              <span className="doc-box-lbl">{tr('Work Reference', 'Referensi Kerja')}</span>
                              {ref.imageName && <small className="muted">{ref.imageName}</small>}
                            </div>
                          </>
                        ) : ref.type === 'link' && ref.url ? (
                          <div className="doc-ref-meta">
                            <span className="doc-box-lbl">{tr('Work Reference', 'Referensi Kerja')}</span>
                            <a href={ref.url} target="_blank" rel="noopener noreferrer">
                              {ref.url} ↗
                            </a>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })(),
      },
      ...(showDeliverables && deliverables.length > 0
        ? [
            {
              heading: tr('Project Deliverables', 'Daftar Deliverables Proyek'),
              icon: <IconCheck />,
              body: (() => {
                const totalOutputs = totalDeliverableOutputs(deliverables);
                return (
                  <div className="doc-stack">
                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>{tr('Deliverable', 'Deliverable')}</th>
                          <th className="num">{tr('Qty', 'Jumlah')}</th>
                          <th>{tr('Duration', 'Durasi')}</th>
                          <th>{tr('Dimensions / Ratio', 'Dimensi / Rasio')}</th>
                          <th>{tr('Resolution & Format', 'Resolusi & Format')}</th>
                          <th>{tr('Channel', 'Channel')}</th>
                          <th>{tr('Deadline', 'Tenggat')}</th>
                          <th>PIC</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {deliverables.map((del, idx) => {
                          const resFmt = [del.resolution, del.fileFormat || del.format].filter(Boolean).join(' · ');
                          return (
                            <tr key={del.id || idx}>
                              <td>{idx + 1}</td>
                              <td>
                                <b>{del.name}</b>
                                {del.specs && !del.duration && !del.dimensions && (
                                  <div style={{ fontSize: '7.5pt', color: '#64748b' }}>{del.specs}</div>
                                )}
                              </td>
                              <td className="num"><b>{del.quantity}</b></td>
                              <td>{del.duration || '—'}</td>
                              <td>{del.dimensions || '—'}</td>
                              <td>{resFmt || '—'}</td>
                              <td>{del.channel || '—'}</td>
                              <td>{del.deadline ? fmtDate(del.deadline, lang) : '—'}</td>
                              <td>{del.pic || 'TBD'}</td>
                              <td>
                                <div>{isFinalDoc || del.status === 'confirmed' ? 'Confirmed' : del.status}</div>
                                {!isFinalDoc && del.specsStatus === 'proposed' && (
                                  <div style={{ fontSize: '7.2pt', color: '#64748b' }}>Specs: Proposed</div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="doc-total-row">
                          <td colSpan={2}>
                            <b>{tr(`Total Outputs (${deliverables.length} deliverable types)`, `Total Output (${deliverables.length} tipe deliverables)`)}</b>
                          </td>
                          <td className="num"><b>{totalOutputs}</b></td>
                          <td colSpan={7}>
                            {tr(`${totalOutputs} individual outputs counted toward Deliverable KPI`, `${totalOutputs} output aktual dihitung sebagai target Deliverable KPI`)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })(),
            } as DocSection,
          ]
        : []),
      ...(showTimeline
        ? [
            {
              heading: 'Project Timeline',
              icon: <IconCalendar />,
        body: (() => {
          const statusLbl =
            pr.scheduleStatus === 'confirmed'
              ? tr('Confirmed', 'Dikonfirmasi')
              : tr('Proposed', 'Usulan (Proposed)');
          const projectStartConfirmed = Boolean(
            pr.facts?.keyDates?.projectStart ||
              pr.facts?.fieldProvenance?.['keyDates.projectStart']?.authority === 'user_confirmed' ||
              pr.milestones?.some((m) => m.kind === 'start' && (m.authority === 'user_confirmed' || m.scheduleStatus === 'confirmed')),
          );
          const projectStartLbl = projectStartConfirmed
            ? tr('Confirmed', 'Dikonfirmasi')
            : statusLbl;
          const modeLbl =
            pr.scheduleMode === 'backward'
              ? tr('Backward (Deadline)', 'Backward (Deadline)')
              : pr.scheduleMode === 'forward'
                ? 'Forward'
                : tr('Proposed', 'Usulan');
          const durText =
            pr.totalWorkingDays || pr.totalCalendarDays
              ? `${pr.totalWorkingDays ?? '—'} ${tr('wd', 'hk')} / ${pr.totalCalendarDays ?? '—'} ${tr('cd', 'hari')}`
              : '—';
          const actById = new Map(pr.activities.map((x, idx) => [x.id, `#${idx + 1}`]));
          return (
            <div className="doc-stack">
              <Tiles
                items={[
                  [`${tr('Project Start', 'Mulai Proyek')} (${projectStartLbl})`, fmtDate(pr.timelineKeyDates?.projectStart || pr.keyDates?.projectStart || pr.startDate, lang)],
                  ...(pr.timelineKeyDates?.prepStart && pr.timelineKeyDates.prepStart !== (pr.timelineKeyDates?.projectStart || pr.keyDates?.projectStart || pr.startDate)
                    ? [[tr('Preparation Start', 'Mulai Persiapan'), fmtDate(pr.timelineKeyDates.prepStart, lang)] as [string, string]]
                    : []),
                  ...(pr.timelineKeyDates?.productionStart
                    ? [[tr('Production / Shooting', 'Produksi / Shooting'), fmtDate(pr.timelineKeyDates.productionStart, lang)] as [string, string]]
                    : []),
                  ...(pr.timelineKeyDates?.editingCompletion
                    ? [[tr('Editing Completion', 'Selesai Editing'), fmtDate(pr.timelineKeyDates.editingCompletion, lang)] as [string, string]]
                    : []),
                  ...(pr.timelineKeyDates?.finalDelivery || pr.keyDates?.finalDelivery
                    ? [[tr('Final Asset Delivery / Ready', 'Final Asset Delivery / Materi Siap'), fmtDate(pr.timelineKeyDates?.finalDelivery || pr.keyDates?.finalDelivery, lang)] as [string, string]]
                    : []),
                  [
                    pr.timelineKeyDates?.publishDateStatus === 'proposed'
                      ? tr('Campaign Launch (Proposed)', 'Campaign Launch (Proposed)')
                      : tr('Campaign Launch / Publish', 'Tanggal Publish / Launch'),
                    pr.timelineKeyDates?.publishDate || pr.keyDates?.publishDate
                      ? fmtDate(pr.timelineKeyDates?.publishDate || pr.keyDates?.publishDate, lang)
                      : `${formatStatusLabel('needs_confirmation', lang)} (${tr('not set', 'belum ditetapkan')})`,
                  ],
                  ...(pr.endDate &&
                  (pr.timelineKeyDates?.publishDate || pr.keyDates?.publishDate) &&
                  pr.endDate > (pr.timelineKeyDates?.publishDate || pr.keyDates?.publishDate || '')
                    ? [
                        [
                          tr('Project End / Distribution End', 'Akhir Proyek / Selesai Distribusi'),
                          `${fmtDate(pr.endDate, lang)} (${statusLbl})`,
                        ] as [string, string],
                      ]
                    : []),
                  [tr('Total Duration', 'Total Durasi'), durText],
                  [tr('Schedule Mode', 'Mode Jadwal'), modeLbl],
                ]}
              />
              <Gantt
                start={pr.startDate}
                end={pr.endDate}
                items={pr.activities.map((x) => ({ label: x.name, start: x.startDate, due: x.dueDate }))}
                milestones={pr.milestones}
              />
              <table>
                <thead>
                  <tr>
                    <th>{tr('Activity', 'Aktivitas')}</th>
                    <th>{tr('Duration', 'Durasi')}</th>
                    <th>{tr('Dependencies', 'Dependency')}</th>
                    <th>{tr('Start', 'Mulai')}</th>
                    <th>Deadline</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pr.activities.map((x, idx) => {
                    const deps = (x.dependencies || []).map((id) => actById.get(id)).filter(Boolean).join(', ');
                    return (
                      <tr key={x.id}>
                        <td>
                          <b>#{idx + 1}</b> {x.name}
                          {x.isCritical ? ' ★' : ''}
                          {x.durationRationale && (
                            <div style={{ fontSize: '7.4pt', color: '#64748b', marginTop: 2 }}>{x.durationRationale}</div>
                          )}
                        </td>
                        <td>
                          {x.durationDays
                            ? isFinalDoc
                              ? `${x.durationDays} ${tr('d', 'h')}`
                              : `${x.durationDays} ${tr('d', 'h')} (${x.dateSource === 'user' ? 'Fixed' : 'Proposed'})`
                            : '—'}
                        </td>
                        <td>{deps || tr('None', 'Paralel')}</td>
                        <td>{fmtDate(x.startDate, lang)}</td>
                        <td>
                          <span className="doc-deadline">{fmtDate(x.dueDate, lang)}</span>
                        </td>
                        <td>{isFinalDoc || x.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed'}</td>
                      </tr>
                    );
                  })}
                  {pr.milestones.map((m) => (
                    <tr key={m.id}>
                      <td colSpan={3}>◆ {m.name}</td>
                      <td colSpan={2}>
                        <span className="doc-deadline">{fmtDate(m.date, lang)}</span>
                      </td>
                      <td>{isFinalDoc || m.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pr.timelineGaps && pr.timelineGaps.length > 0 && (
                <div className="doc-box">
                  <span className="doc-box-lbl">
                    <span className="doc-ico">
                      <IconCalendar />
                    </span>
                    {tr('Timeline Gaps & Holiday Explanations', 'Penjelasan Jeda Timeline & Hari Libur')}
                  </span>
                  <table>
                    <thead>
                      <tr>
                        <th>{tr('Period', 'Periode')}</th>
                        <th>{tr('Between Activities', 'Antar Aktivitas')}</th>
                        <th>{tr('Classification', 'Klasifikasi')}</th>
                        <th>{tr('Duration', 'Durasi')}</th>
                        <th>{tr('Explanation', 'Penjelasan')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pr.timelineGaps.map((g) => {
                        const kindLbl: Record<TimelineGapKind, string> = {
                          waiting_period: tr('Waiting Period', 'Waiting Period'),
                          approval_period: tr('Approval Period', 'Approval Period'),
                          buffer: tr('Buffer', 'Buffer'),
                          holiday_break: tr('Holiday Break', 'Holiday Break'),
                          scheduled_idle_period: tr('Scheduled Idle Period', 'Scheduled Idle Period'),
                        };
                        return (
                          <tr key={g.id}>
                            <td>
                              {fmtDate(g.startDate, lang)}
                              {g.endDate !== g.startDate ? ` – ${fmtDate(g.endDate, lang)}` : ''}
                            </td>
                            <td>
                              {g.afterActivity} → {g.beforeActivity}
                            </td>
                            <td><b>{kindLbl[g.kind]}</b></td>
                            <td>
                              {g.workingDays} {tr('wd', 'hk')} / {g.calendarDays} {tr('cd', 'hari')}
                            </td>
                            <td>{g.reason}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {pr.scheduleAssumptions && pr.scheduleAssumptions.length > 0 && (
                <Box
                  icon={<IconInfo />}
                  label={tr('Scheduling Assumptions', 'Asumsi Penjadwalan')}
                  text={pr.scheduleAssumptions.map((line) => `• ${line}`).join('\n')}
                />
              )}
            </div>
          );
        })(),
            } as DocSection,
          ]
        : []),
      ...(showBudget
        ? [
            {
              heading: 'Proposed Budget',
              icon: <IconWallet />,
        body: (
          <div className="doc-stack">
            <Tiles
              items={[
                [tr('Budget Ceiling', 'Plafon Anggaran'), bSum.ceiling != null ? money(bSum.ceiling) : tr('Not provided (TBD)', 'Belum diberikan (TBD)')],
                [tr('Proposed Budget', 'Usulan Anggaran'), money(bSum.proposed)],
                [tr('Approved Budget', 'Anggaran Disetujui'), bSum.approved != null ? money(bSum.approved) : tr('Pending Approval', 'Menunggu Persetujuan')],
                [tr('Actual Cost', 'Realisasi Biaya'), money(bSum.actual ?? 0)],
              ]}
            />
            <div className="doc-budget-meta-strip">
              <div className="doc-budget-meta-item">
                <span>{tr('Unallocated Ceiling', 'Sisa Plafon Belum Teralokasi')}</span>
                <b>{unallocatedCeilingText}</b>
              </div>
              <div className="doc-budget-meta-item">
                <span>{tr('Proposed Headroom', 'Sisa Ruang Estimasi')}</span>
                <b>{remainingBudgetText}</b>
              </div>
              <div className="doc-budget-meta-item">
                <span>{tr('Remaining Approved', 'Sisa Anggaran Disetujui')}</span>
                <b>{remainingApprovedText}</b>
              </div>
              <div className="doc-budget-meta-item">
                <span>{tr('Planned Allocation (Known)', 'Alokasi Terkonfirmasi')}</span>
                <b className="doc-money">{money(bSum.known)}</b>
              </div>
              <div className="doc-budget-meta-item">
                <span>{tr('Estimated Cost (AI)', 'Biaya Estimasi (AI)')}</span>
                <b className="doc-money">{money(bSum.estimated)}</b>
              </div>
              <div className="doc-budget-meta-item">
                <span>{tr('TBD Cost Items', 'Item Biaya TBD')}</span>
                <b>{bSum.tbdCount ? `${bSum.tbdCount} item` : '0'}</b>
              </div>
            </div>
            <div className="doc-budget-hero">
              <span className="row gap">
                <span className="doc-ico">
                  <IconWallet />
                </span>
                {bSum.partial
                  ? tr('Subtotal Known + Estimated (Partial — TBD excluded)', 'Subtotal Known + Estimated (Parsial — item TBD belum termasuk)')
                  : tr('Total Proposed Budget', 'Total Usulan Anggaran')}
              </span>
              <b>{money(total)}</b>
            </div>
            <table>
              <thead>
                <tr>
                  <th>{tr('Category', 'Kategori')}</th>
                  <th>{tr('Status', 'Status')}</th>
                  <th>{tr('Source & Authority', 'Sumber & Otoritas')}</th>
                  <th>{tr('Description', 'Deskripsi')}</th>
                  <th className="num">{tr('Amount', 'Nominal')}</th>
                </tr>
              </thead>
              <tbody>
                {pr.budget.map((b) => {
                  const ct = typeOf(b);
                  const srcLabel = b.source || (ct === 'known' ? 'User Brief' : ct === 'estimated' ? 'AI Estimate' : 'Pending User Input');
                  const authLabel =
                    b.authority === 'user_confirmed' || ct === 'known'
                      ? 'User Confirmed'
                      : b.authority === 'ai_recommended' || ct === 'estimated'
                        ? 'AI Recommended'
                        : 'Needs Confirmation';
                  return (
                    <tr key={b.id}>
                      <td><b>{b.category}</b></td>
                      <td>
                        {isFinalDoc
                          ? 'Confirmed'
                          : ct === 'known'
                            ? 'Known (Confirmed)'
                            : ct === 'estimated'
                              ? 'Estimated (Proposed)'
                              : 'TBD'}
                      </td>
                      <td>
                        <div>{srcLabel}</div>
                        {!isFinalDoc && <div style={{ fontSize: '7.5pt', color: '#64748b' }}>{authLabel}</div>}
                      </td>
                      <td>
                        <div>{b.description}</div>
                        {ct !== 'tbd' && (b.calculationBasis || (b.quantity && b.unitCost)) && (
                          <div style={{ fontSize: '7.4pt', color: '#64748b', marginTop: 2 }}>
                            {b.calculationBasis || `${b.quantity} ${b.unit || 'unit'} × ${money(b.unitCost || 0)}`}
                          </div>
                        )}
                        {b.subItems && b.subItems.length > 0 && (
                          <div style={{ fontSize: '7.2pt', color: '#64748b', marginTop: 2 }}>
                            {b.subItems.map((si) => `${si.name}: ${si.quantity} ${si.unit} × ${money(si.unitCost)} = ${money(si.subtotal)}`).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="num">{ct === 'tbd' ? 'TBD' : money(b.amount)}</td>
                    </tr>
                  );
                })}
                <tr className="doc-total-row">
                  <td colSpan={4}>
                    <b>
                      {bSum.partial
                        ? tr('Subtotal Known + Estimated (Partial)', 'Subtotal Known + Estimated (Parsial)')
                        : tr('Total Proposed Budget', 'Total Usulan Anggaran')}
                    </b>
                  </td>
                  <td className="num">
                    <b>{money(total)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ),
            } as DocSection,
          ]
        : []),
      ...(showKpi
        ? [
            {
              heading: 'Success Indicators / KPI',
              icon: <IconChart />,
        body: (() => {
          const groupMeta: { key: KpiGroup; label: string }[] = [
            { key: 'business', label: 'Business KPI' },
            { key: 'marketing', label: 'Marketing KPI' },
            { key: 'conversion', label: 'Conversion KPI' },
            { key: 'operational', label: 'Operational KPI' },
            { key: 'deliverable', label: 'Deliverable KPI' },
          ];
          const groupLabelMap: Record<KpiGroup, string> = {
            business: 'Business KPI',
            marketing: 'Marketing KPI',
            conversion: 'Conversion KPI',
            operational: 'Operational KPI',
            deliverable: 'Deliverable KPI',
          };
          const presentGroups = groupMeta.filter((g) => a.kpis.some((k) => classifyKpiGroup(k) === g.key));
          return (
            <div className="doc-stack">
              {presentGroups.map((grp) => {
                const items = a.kpis.filter((k) => classifyKpiGroup(k) === grp.key);
                return (
                  <div key={grp.key} className="doc-stack" style={{ gap: 8 }}>
                    <div style={{ fontSize: '8.5pt', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '.04em' }}>
                      {grp.label} ({items.length})
                    </div>
                    <div className={items.length === 1 ? 'doc-grid-1' : 'doc-grid-2'}>
                      {items.map((k) => {
                        const isDerivedSchedule =
                          k.authority === 'deterministic_calculation' && k.category === 'production';
                        const statusBadge =
                          k.authority === 'deterministic_calculation'
                            ? isDerivedSchedule || k.status === 'derived'
                              ? tr('Derived Metric (Schedule)', 'Metrik Turunan (Jadwal)')
                              : tr('Derived Metric (Calculated)', 'Metrik Turunan (Kalkulasi)')
                            : k.status === 'confirmed'
                              ? formatStatusLabel('confirmed', lang)
                              : k.status === 'proposed' || k.authority === 'ai_recommended'
                                ? formatStatusLabel('proposed', lang)
                                : formatStatusLabel('needs_confirmation', lang);
                        const needsConfLbl = formatStatusLabel('needs_confirmation', lang);
                        const proposedLbl = formatStatusLabel('proposed', lang);
                        return (
                          <div className="doc-kpi-card" key={k.id}>
                            <span className="doc-box-lbl">
                              <span className="doc-ico">
                                <IconChart />
                              </span>
                              {k.category ? `[${k.category.toUpperCase()}] ` : ''}{k.name}
                            </span>
                            <div className="doc-kpi-val">
                              <b>{k.target != null ? k.target.toLocaleString('id-ID') : needsConfLbl}</b>
                              {k.unit && <span>{k.unit}</span>}
                            </div>
                            <small className="muted" style={{ display: 'block', fontWeight: 600 }}>
                              {groupLabelMap[grp.key]} · {tr('Target Authority', 'Otoritas Target')}: {statusBadge}
                            </small>
                            {(k.baseline || k.baselineStatus === 'needs_confirmation') && (
                              <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                                Baseline: <b>{k.baseline || needsConfLbl}</b>
                              </small>
                            )}
                            {k.method && (
                              <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                                {tr('Method', 'Metode')}: {k.method}
                                {k.methodStatus === 'proposed' ? ` (${proposedLbl})` : k.methodStatus === 'needs_confirmation' ? ` (${needsConfLbl})` : ''}
                                {k.dataSource && k.dataSource !== k.method
                                  ? ` · ${tr('Data Source', 'Sumber Data')}: ${k.dataSource}${k.dataSourceStatus === 'proposed' ? ` (${proposedLbl})` : k.dataSourceStatus === 'needs_confirmation' ? ` (${needsConfLbl})` : ''}`
                                  : ''}
                              </small>
                            )}
                            {(k.period || k.pic) && (
                              <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                                {[
                                  k.period
                                    ? `${tr('Measurement Period', 'Periode Pengukuran')}: ${k.period}${k.measurementPeriodStatus === 'needs_confirmation' && !/needs_confirmation|perlu konfirmasi/i.test(k.period) ? ` (${needsConfLbl})` : ''}`
                                    : '',
                                  k.pic ? `PIC: ${k.pic}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            )}
                            <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                              {tr('Actual Result', 'Hasil Aktual')}: {k.actual != null ? k.actual.toLocaleString('id-ID') : tr('— (empty until actual data available)', '— (kosong hingga hasil aktual tersedia)')}
                              {k.notes ? ` · ${k.notes}` : ''}
                            </small>
                            {k.rationale && k.status !== 'confirmed' && (
                              <small className="muted" style={{ display: 'block', marginTop: 3, fontStyle: 'italic' }}>
                                {tr('Rationale', 'Alasan Usulan')}: {k.rationale}
                              </small>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })(),
            } as DocSection,
          ]
        : []),
      ...(showStoryboard ? storyboardSections(storyboards, media, tr) : []),
      ...(includeTeam && showPic ? [teamSection(c, pr.activities, tr, pr.facts, isFinalDoc ? [] : pr.unconfirmedPics)] : []),
      {
        heading: tr('Risk Management & Approval Workflow', 'Manajemen Risiko & Alur Persetujuan'),
        icon: <IconFlag />,
        body: (
          <div className="doc-stack">
            {pr.riskRegister && pr.riskRegister.length > 0 ? (
              <div className="doc-box">
                <span className="doc-box-lbl">
                  <span className="doc-ico">
                    <IconFlag />
                  </span>
                  {tr(`Risk Register (${pr.riskRegister.length})`, `Risk Register (${pr.riskRegister.length})`)}
                </span>
                <table>
                  <thead>
                    <tr>
                      <th>{tr('Risk Description', 'Deskripsi Risiko')}</th>
                      <th>{tr('Prob.', 'Prob.')}</th>
                      <th>{tr('Impact', 'Dampak')}</th>
                      <th>{tr('Mitigation', 'Mitigasi')}</th>
                      <th>PIC</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pr.riskRegister.map((r) => (
                      <tr key={r.id}>
                        <td><b>{r.description}</b></td>
                        <td>{r.probability}</td>
                        <td>{r.impact}</td>
                        <td>{r.mitigation}</td>
                        <td>{r.pic}</td>
                        <td>{r.status === 'open' ? 'Open' : r.status === 'monitoring' ? 'Monitoring' : 'Mitigated'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Box
                icon={<IconFlag />}
                label={tr('Risks & Dependencies', 'Risiko & Ketergantungan')}
                text={
                  [
                    ...(pr.risks || []),
                    ...(pr.facts?.risks || []),
                    ...(pr.scheduleWarnings || []),
                  ]
                    .filter(Boolean)
                    .map((r) => `• ${r}`)
                    .join('\n') ||
                  tr(
                    '• Production/revision bottlenecks before Final Asset Delivery — mitigated via scheduled QC & approval gate.\n• Channel scheduling readiness before launch date.',
                    '• Risiko keterlambatan revisi sebelum Final Asset Delivery — dimitigasi melalui gate QC & approval terjadwal.\n• Kesiapan publikasi di seluruh channel sebelum tanggal launch.',
                  )
                }
              />
            )}
            <Box
              icon={<IconCheck />}
              label={tr('Approval Workflow', 'Alur Persetujuan')}
              text={[
                `1. ${tr('Proposal Drafting & QC', 'Penyusunan & QC Proposal')}: ${pr.facts?.projectLead || 'Project Lead'}`,
                ...(pr.facts?.assignments?.length
                  ? [`2. ${tr('Brand & Product Alignment', 'Penyelarasan Brand & Produk')}: ${pr.facts.assignments.map((x) => x.name).join(', ')}`]
                  : []),
                `${pr.facts?.assignments?.length ? '3' : '2'}. ${tr('Final Sign-off & Budget Approval', 'Persetujuan Final & Anggaran')}: ${c.owner || 'Project Owner'}`,
              ].join('\n')}
              accent
            />
          </div>
        ),
      },
    ],
  };
}

export function progressDoc(
  p: Project,
  r: ProgressReport,
  tr: Tr,
  lang: 'en' | 'id',
  opts?: { includeProposal?: boolean; media?: Record<string, { name: string; type: string; data: string }>; storyboards?: Storyboard[] },
): DocData {
  const s = r.snap;
  const includeProposal = !!opts?.includeProposal;
  const media = opts?.media || {};
  const storyboards = opts?.storyboards || [];
  const exportPlan = resolveDocumentExportPlan(p);
  const vis = exportPlan.visibility;
  const isSelfAuth = exportPlan.authorization.mode === 'self_authorized_no_formal_approval';
  const approvedVer = p.versions.find((v) => v.id === p.approvedVersionId) || p.versions[p.versions.length - 1];
  const approvedRec = [...p.approvals].reverse().find((a) => a.decision === 'Approved');
  const verLabel = approvedVer ? `v${approvedVer.version}` : tr('approved proposal', 'proposal yang disetujui');
  const appDate = approvedRec?.decisionDate ? fmtDate(approvedRec.decisionDate, lang) : fmtDate(p.createdAt, lang);

  const openingText = isSelfAuth
    ? tr(
        `This document is the progress report for "${p.name}" under ${p.department}. Execution was self-authorized without formal management approval (${exportPlan.authorization.authorizedBy || p.owner}). It summarizes execution progress, completed activities, challenges, and next steps for the period ${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}.`,
        `Dokumen ini merupakan laporan perkembangan untuk proyek "${p.name}" di departemen ${p.department}. Eksekusi diotorisasi secara mandiri tanpa persetujuan manajemen formal (${exportPlan.authorization.authorizedBy || p.owner}). Laporan ini merangkum progres pelaksanaan, aktivitas yang telah selesai, kendala, serta langkah selanjutnya pada periode ${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}.`,
      )
    : tr(
        `This document is the official progress report for "${p.name}", referencing the previously approved Project Proposal (${verLabel}, approved on ${appDate}) under ${p.department}. It summarizes execution progress, completed activities, budget utilization, challenges, and next steps for the period ${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}.`,
        `Dokumen ini merupakan laporan perkembangan resmi untuk proyek "${p.name}" yang mengacu pada Proposal Proyek sebelumnya (${verLabel}, disetujui pada ${appDate}) di departemen ${p.department}. Laporan ini merangkum progres pelaksanaan, aktivitas yang telah selesai, penggunaan anggaran, kendala, serta langkah selanjutnya pada periode ${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}.`,
      );

  const proposalSnap = approvedVer?.snapshot;
  const fullProposalSections: DocSection[] =
    includeProposal && proposalSnap
      ? proposalDoc(proposalSnap, approvedVer?.version, tr, lang, media, false, storyboards).sections.map((sec, idx) =>
          idx === 0
            ? { ...sec, part: tr(`Part 1 — Approved Project Proposal (${verLabel})`, `Bagian 1 — Proposal Proyek Disetujui (${verLabel})`) }
            : sec,
        )
      : [];

  return {
    kicker: includeProposal
      ? tr('Project Proposal & Progress Report', 'Proposal Proyek & Laporan Progress')
      : tr('Progress Report', 'Laporan Progress'),
    title: p.name,
    subtitle: `${tr('Reporting period', 'Periode laporan')}: ${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}`,
    meta: [
      ['Department', p.department],
      ['Project Owner', p.owner],
      [tr('Project Health', 'Kondisi Proyek'), healthLabel(s.healthLevel, tr)],
      ...(vis.timeline ? [[tr('Timeline Status', 'Status Jadwal'), timelineLabel(s.timeline, tr)] as [string, string]] : []),
    ],
    filename: `${includeProposal ? 'Proposal-and-Progress' : 'Progress'}-${slug(p.name)}-${r.periodEnd}`,
    sections: [
      ...fullProposalSections,
      {
        part: includeProposal ? tr('Part 2 — Progress Report', 'Bagian 2 — Laporan Progress') : undefined,
        heading: tr('Opening & Project Reference', 'Pembukaan & Referensi Proyek'),
        icon: <IconInfo />,
        body: (
          <div className="doc-stack">
            <div className="doc-summary-box">
              <span className="doc-sum-ico">
                <IconSpark />
              </span>
              <span>{openingText}</span>
            </div>
            {!includeProposal && p.assessment.objective && (
              <Box icon={<IconTarget />} label={tr('Project Objective (from Approved Proposal)', 'Tujuan Proyek (dari Proposal Disetujui)')} text={p.assessment.objective} accent />
            )}
          </div>
        ),
      },
      {
        heading: tr('Progress Summary', 'Ringkasan Progress'),
        icon: <IconChart />,
        body: (
          <div className="doc-stack">
            <Tiles
              items={[
                [tr('Overall Progress', 'Progress Keseluruhan'), pct(s.overall)],
                [tr('Activity Progress', 'Progress Aktivitas'), pct(s.activityProgress)],
                [tr('Completed Activities', 'Aktivitas Selesai'), `${s.completed.length}/${s.totalActivities}`],
                [tr('Budget Utilization', 'Penggunaan Anggaran'), pct(s.budget.utilization)],
              ]}
            />
            {s.healthNote && <Box icon={<IconInfo />} label={tr('Project Health Note', 'Catatan Kondisi Proyek')} text={s.healthNote} />}
          </div>
        ),
      },
      {
        heading: tr('Completed Activities', 'Aktivitas Selesai'),
        icon: <IconCheck />,
        body: s.completed.length ? (
          <table>
            <thead>
              <tr>
                <th>{tr('Activity', 'Aktivitas')}</th>
                <th>{tr('Deliverable', 'Deliverable')}</th>
              </tr>
            </thead>
            <tbody>
              {s.completed.map((c, i) => (
                <tr key={i}>
                  <td><b>{c.name}</b></td>
                  <td>{c.deliverable}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">—</p>
        ),
      },
      {
        heading: tr('Progress Highlights & Next Steps', 'Highlight Progress & Langkah Selanjutnya'),
        icon: <IconFlag />,
        body: (
          <div className="doc-stack">
            <div className="doc-grid-2">
              <Box icon={<IconSpark />} label={tr('Progress Highlights', 'Highlight Progress')} text={r.highlights} accent />
              <Box icon={<IconFlag />} label={tr('Challenges & Issues', 'Tantangan & Kendala')} text={r.challenges} />
            </div>
            <Box icon={<IconList />} label={tr('Next Steps', 'Langkah Selanjutnya')} text={r.nextSteps} />
          </div>
        ),
      },
      ...(vis.budget
        ? [
            {
              heading: tr('Budget Report', 'Laporan Anggaran'),
              icon: <IconWallet />,
        body: (
          <div className="doc-stack">
            <Tiles
              items={[
                [tr('Proposed Budget', 'Usulan'), money(s.budget.proposed)],
                [tr('Approved Budget', 'Disetujui'), s.budget.isApproved === false ? tr('Pending Approval', 'Belum Disetujui') : money(s.budget.approved)],
                [tr('Actual Expenditure', 'Realisasi'), money(s.budget.actual)],
                [
                  tr('Remaining Approved Budget', 'Sisa Anggaran Disetujui'),
                  s.budget.isApproved === false
                    ? tr('Pending Approval', 'Belum Disetujui')
                    : money(s.budget.remainingApproved ?? s.budget.remaining),
                ],
              ]}
            />
            <p>
              Status: <b>{budgetStatusLabel(s.budget.status, tr)}</b>
            </p>
            <table>
              <thead>
                <tr>
                  <th>{tr('Category', 'Kategori')}</th>
                  <th className="num">{tr('Planned', 'Rencana')}</th>
                  <th className="num">{tr('Actual', 'Realisasi')}</th>
                </tr>
              </thead>
              <tbody>
                {s.byCategory.map((c) => (
                  <tr key={c.category}>
                    <td>{c.category}</td>
                    <td className="num">{money(c.planned)}</td>
                    <td className="num">{money(c.actual)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
            } as DocSection,
          ]
        : []),
      ...(vis.pic ? [teamSection(p, p.activities, tr)] : []),
    ],
  };
}

export function finalDoc(
  p: Project,
  tr: Tr,
  lang: 'en' | 'id',
  opts?: { includeProposal?: boolean; media?: Record<string, { name: string; type: string; data: string }>; storyboards?: Storyboard[] },
): DocData {
  const exportPlan = resolveDocumentExportPlan(p);
  const vis = exportPlan.visibility;
  const isSelfAuth = exportPlan.authorization.mode === 'self_authorized_no_formal_approval';
  const fb = finalBudget(p);
  const cats = categoryBreakdown(p);
  const ev = p.evaluation;
  const fr = p.finalReport;
  const includeProposal = !!opts?.includeProposal;
  const media = opts?.media || {};
  const storyboards = opts?.storyboards || [];
  const approvedVer = p.versions.find((v) => v.id === p.approvedVersionId) || p.versions[p.versions.length - 1];
  const approvedRec = [...p.approvals].reverse().find((a) => a.decision === 'Approved');
  const verLabel = approvedVer ? `v${approvedVer.version}` : tr('approved proposal', 'proposal yang disetujui');
  const appDate = approvedRec?.decisionDate ? fmtDate(approvedRec.decisionDate, lang) : fmtDate(p.createdAt, lang);
  const appReviewer = approvedRec?.reviewer ? ` (${approvedRec.reviewer})` : '';
  const delivSummary = deliverableCompletionSummary(p);
  const delivLabel =
    delivSummary.totalTarget > 0
      ? `${delivSummary.totalCompleted}/${delivSummary.totalTarget} ${tr('outputs', 'output')}`
      : tr('Not Set', 'Belum Ditetapkan');

  const closureAnalysis = analyzeClosureState(p, p.closure?.date);
  const isAdminClosure =
    Boolean(p.closure) &&
    (p.closure?.closureMode === 'administrative_closure' || closureAnalysis.closureMode === 'administrative_closure');

  // Objective KPI status breakdown (prevents generalizing one exceeded KPI into overall goal achievement)
  const kpiCounts = { exceeded: 0, achieved: 0, below: 0, not_measured: 0 };
  for (const k of p.kpiTargets) {
    const st = kpiStatus(k, p.kpiResults[k.id]?.actual);
    kpiCounts[st] += 1;
  }
  const hasIncompleteClosure =
    Boolean(p.closure) &&
    (isAdminClosure ||
      closureAnalysis.incompleteActivities.length > 0 ||
      closureAnalysis.deliverablesIncomplete ||
      closureAnalysis.milestonesIncomplete ||
      p.overallProgress < 100);

  const openingText = isSelfAuth
    ? tr(
        `This document is the final project report for "${p.name}" under ${p.department}. Execution was self-authorized without formal management approval (${exportPlan.authorization.authorizedBy || p.owner}); no formal management approval record or approved budget was fabricated.`,
        `Dokumen ini merupakan laporan akhir proyek untuk "${p.name}" di departemen ${p.department}. Eksekusi diotorisasi secara mandiri tanpa persetujuan manajemen formal (${exportPlan.authorization.authorizedBy || p.owner}); tidak ada catatan persetujuan manajemen maupun anggaran disetujui yang dibuat-buat.`,
      )
    : tr(
        `This document is the final project report for "${p.name}", prepared as the closing evaluation of the previously approved Project Proposal (${verLabel}, approved on ${appDate}${appReviewer}) under ${p.department}. It compares approved targets and budgets against actual results achieved.`,
        `Dokumen ini merupakan laporan akhir resmi untuk proyek "${p.name}" sebagai bentuk evaluasi penutup dari Proposal Proyek sebelumnya (${verLabel}, disetujui pada ${appDate}${appReviewer}) di departemen ${p.department}. Laporan ini membandingkan target dan anggaran yang disetujui dengan hasil aktual yang dicapai.`,
      );

  const proposalSnap = approvedVer?.snapshot;
  const fullProposalSections: DocSection[] =
    includeProposal && proposalSnap
      ? proposalDoc(proposalSnap, approvedVer?.version, tr, lang, media, false, storyboards).sections.map((sec, idx) =>
          idx === 0
            ? { ...sec, part: tr(`Part 1 — Approved Project Proposal (${verLabel})`, `Bagian 1 — Proposal Proyek Disetujui (${verLabel})`) }
            : sec,
        )
      : [];

  return {
    kicker: includeProposal
      ? tr('Project Proposal & Final Report', 'Proposal Proyek & Laporan Akhir')
      : tr('Final Project Report', 'Laporan Akhir Proyek'),
    title: p.name,
    subtitle: p.description,
    meta: [
      ['Department', p.department],
      ['Project Owner', p.owner],
      ...(vis.timeline
        ? [
            [
              'Timeline',
              `${fmtDate(p.startDate || p.baselineStartDate || p.proposal?.startDate, lang)} – ${fmtDate(p.endDate || p.baselineEndDate || p.proposal?.endDate, lang)}`,
            ] as [string, string],
          ]
        : []),
      [
        tr('Closure', 'Penutupan'),
        p.closure
          ? p.closure.status === 'cancelled'
            ? `${tr('Cancelled', 'Dibatalkan')} · ${fmtDate(p.closure.date, lang)}`
            : isAdminClosure
              ? `${tr('Administrative Closure (Completed)', 'Penutupan Administratif (Selesai)')} · ${fmtDate(p.closure.date, lang)}`
              : `${tr('Completed (Full)', 'Selesai (Penuh)')} · ${fmtDate(p.closure.date, lang)}`
          : tr('Open', 'Berjalan'),
      ],
    ],
    filename: `${includeProposal ? 'Proposal-and-Final-Report' : 'Final-Report'}-${slug(p.name)}`,
    sections: [
      ...fullProposalSections,
      {
        part: includeProposal ? tr('Part 2 — Final Project Report', 'Bagian 2 — Laporan Akhir Proyek') : undefined,
        heading: tr('Opening & Executive Summary', 'Pembukaan & Ringkasan Eksekutif'),
        icon: <IconSpark />,
        body: (
          <div className="doc-stack">
            <div className="doc-summary-box">
              <span className="doc-sum-ico">
                <IconSpark />
              </span>
              <span>{openingText}</span>
            </div>
            {fr.summary && <Box icon={<IconInfo />} label="Executive Summary" text={fr.summary} accent />}
            {p.closure?.note && (
              <Box
                icon={<IconInfo />}
                label={tr('Closure Note', 'Catatan Penutupan')}
                text={p.closure.note}
              />
            )}
            {hasIncompleteClosure && (
              <Box
                icon={<IconInfo />}
                label={tr('Administrative Closure Notice', 'Catatan Penutupan Administratif')}
                text={tr(
                  `Administrative closure recorded on ${fmtDate(p.closure?.date, lang)} as ${p.closure?.status === 'completed' ? 'Completed' : 'Cancelled'}: activity progress ${pct(p.overallProgress)}, ${closureAnalysis.incompleteActivities.length} unfinished active activities (${closureAnalysis.overdueAtClosure.length} past deadline, ${closureAnalysis.upcomingAtClosure.length} upcoming deadline), ${closureAnalysis.cancelledOrDescopedActivities.length} cancelled/out-of-scope activities, deliverables ${delivLabel}, milestones ${closureAnalysis.milestonesCompleted}/${closureAnalysis.milestonesTotal}. Administrative closure does not automatically mean all activities or deliverables are completed or measured.`,
                  `Penutupan administratif dicatat pada ${fmtDate(p.closure?.date, lang)} sebagai ${p.closure?.status === 'completed' ? 'Selesai' : 'Dibatalkan'}: progress aktivitas ${pct(p.overallProgress)}, ${closureAnalysis.incompleteActivities.length} aktivitas aktif belum selesai (${closureAnalysis.overdueAtClosure.length} melewati tenggat, ${closureAnalysis.upcomingAtClosure.length} tenggat mendatang), ${closureAnalysis.cancelledOrDescopedActivities.length} aktivitas dibatalkan/keluar scope, deliverables ${delivLabel}, milestone ${closureAnalysis.milestonesCompleted}/${closureAnalysis.milestonesTotal}. Penutupan administratif tidak otomatis berarti seluruh aktivitas atau deliverables telah selesai atau terukur.`,
                )}
              />
            )}
            <Tiles
              items={[
                [tr('Activity Progress', 'Progress Aktivitas'), pct(p.overallProgress)],
                ...(vis.deliverables ? [[tr('Deliverables Recorded', 'Deliverables Tercatat'), delivLabel] as [string, string]] : []),
                ...(vis.budget
                  ? [
                      [
                        tr('Approved Budget', 'Anggaran Disetujui'),
                        fb.isApproved ? money(fb.approved) : tr('Not Formally Approved', 'Belum Disetujui Formal'),
                      ] as [string, string],
                      [tr('Actual Expenditure', 'Realisasi'), money(fb.actual)] as [string, string],
                    ]
                  : []),
                ...(vis.evaluation ? [[tr('Rating', 'Penilaian'), ev.rating ? `${ev.rating}/5` : '—'] as [string, string]] : []),
              ]}
            />
          </div>
        ),
      },
      ...(!includeProposal
        ? [
            {
              heading: 'Project Overview',
              icon: <IconTarget />,
              body: (
                <div className="doc-stack">
                  <Box icon={<IconTarget />} label="Objective" text={p.assessment.objective} accent />
                  <div className="doc-grid-2">
                    <Box icon={<IconUsers />} label="Target Audience" text={p.assessment.audience} />
                    <Box icon={<IconInfo />} label="Background" text={p.assessment.background} />
                  </div>
                </div>
              ),
            },
          ]
        : []),
      ...(vis.kpi
        ? [
            {
              heading: tr('KPI Achievement', 'Pencapaian KPI'),
        body: (
          <>
            {p.kpiTargets.length > 0 && (
              <p style={{ marginBottom: 8 }}>
                <b>{tr(`KPI Status Summary (${p.kpiTargets.length} metrics)`, `Ringkasan Status KPI (${p.kpiTargets.length} metrik)`)}:</b>{' '}
                {kpiCounts.exceeded} {tr('Exceeded', 'Melampaui Target')} · {kpiCounts.achieved}{' '}
                {tr('Achieved', 'Sesuai Target')} · {kpiCounts.below} {tr('Below Target', 'Di Bawah Target')} ·{' '}
                {kpiCounts.not_measured} {tr('Not Measured', 'Belum Diukur')}.{' '}
                <span className="muted">
                  {tr(
                    'Each KPI is evaluated independently; exceeding one metric does not imply all project goals were achieved.',
                    'Setiap KPI dievaluasi secara independen; pencapaian satu metrik tidak mewakili pencapaian seluruh target proyek.',
                  )}
                </span>
              </p>
            )}
            <table>
              <thead>
                <tr>
                  <th>KPI</th>
                  <th className="num">Target</th>
                  <th className="num">{tr('Actual', 'Aktual')}</th>
                  <th className="num">%</th>
                  <th>Status</th>
                  <th>{tr('Notes / Provenance', 'Catatan / Sumber')}</th>
                </tr>
              </thead>
              <tbody>
                {p.kpiTargets.map((k) => {
                  const res = p.kpiResults[k.id];
                  const act = res?.actual;
                  const ach = achievement(k, act);
                  return (
                    <tr key={k.id}>
                      <td>{k.name}</td>
                      <td className="num">
                        {k.target != null ? `${k.target.toLocaleString('id-ID')} ${k.unit}` : formatStatusLabel('needs_confirmation', lang)}
                      </td>
                      <td className="num">{act != null ? `${act.toLocaleString('id-ID')} ${k.unit}` : '—'}</td>
                      <td className="num">{ach != null ? pct(ach) : '—'}</td>
                      <td>{kpiStatusLabel(kpiStatus(k, act), tr)}</td>
                      <td>{res?.notes || (act == null ? tr('Not measured', 'Belum diukur') : '—')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        ),
            } as DocSection,
          ]
        : []),
      ...(vis.timeline
        ? [
            {
              heading: tr('Project Timeline & Execution', 'Jadwal & Pelaksanaan'),
        body: (
          <>
            <Gantt
              start={p.startDate || p.baselineStartDate || p.proposal?.startDate || ''}
              end={p.endDate || p.baselineEndDate || p.proposal?.endDate || ''}
              items={p.activities.map((a) => ({ label: a.name, start: a.startDate, due: a.dueDate }))}
              milestones={p.milestones}
            />
            <table>
              <thead>
                <tr>
                  <th>{tr('Activity', 'Aktivitas')}</th>
                  <th>PIC</th>
                  <th>{tr('Due', 'Tenggat')}</th>
                  <th>Status</th>
                  <th className="num">%</th>
                  <th>{tr('Notes / Closure Status', 'Catatan / Status Penutupan')}</th>
                </tr>
              </thead>
              <tbody>
                {p.activities.map((a) => {
                  const isExcluded = a.status === 'cancelled' || a.status === 'descoped';
                  const isUnfinished = a.status !== 'completed' && !isExcluded;
                  const timingTag =
                    p.closure && isUnfinished && a.dueDate
                      ? a.dueDate < closureAnalysis.refDate
                        ? tr('Overdue at closure', 'Melewati tenggat saat penutupan')
                        : a.dueDate > closureAnalysis.refDate
                          ? tr('Upcoming deadline at closure', 'Tenggat mendatang saat penutupan')
                          : tr('Due on closure date', 'Tenggat pada tanggal penutupan')
                      : '';
                  const noteDisplay = [timingTag, a.notes?.trim()].filter(Boolean).join(' · ') || '—';
                  return (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      <td>{a.pic}</td>
                      <td>
                        <span className="doc-deadline">{fmtDate(a.dueDate, lang)}</span>
                      </td>
                      <td>{activityStatusLabel(a.status, tr)}</td>
                      <td className="num">{a.progress}%</td>
                      <td>{noteDisplay}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        ),
            } as DocSection,
          ]
        : []),
      ...(vis.budget
        ? [
            {
              heading: tr('Final Budget Summary', 'Ringkasan Anggaran Akhir'),
        body: (
          <>
            <Tiles
              items={[
                [tr('Proposed Budget', 'Usulan'), money(fb.proposed)],
                [tr('Approved Budget', 'Disetujui'), fb.isApproved ? money(fb.approved) : tr('Pending Approval', 'Belum Disetujui')],
                [tr('Actual Expenditure', 'Realisasi'), money(fb.actual)],
                [tr('Remaining Approved / Variance', 'Sisa Disetujui / Selisih'), fb.isApproved ? money(fb.variance) : tr('Pending Approval', 'Belum Disetujui')],
              ]}
            />
            <p>
              <b>{finalBudgetLabel(fb.finalStatus, tr)}</b>
            </p>
            <table>
              <thead>
                <tr>
                  <th>{tr('Category', 'Kategori')}</th>
                  <th className="num">{tr('Planned', 'Rencana')}</th>
                  <th className="num">{tr('Actual', 'Realisasi')}</th>
                </tr>
              </thead>
              <tbody>
                {cats.map((c) => (
                  <tr key={c.category}>
                    <td>{c.category}</td>
                    <td className="num">{money(c.planned)}</td>
                    <td className="num">{money(c.actual)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {p.expenses.length > 0 && (
              <>
                <p style={{ marginTop: 10 }}>
                  <b>{tr('Recorded Expenses', 'Rincian Pengeluaran Tercatat')}</b>
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>{tr('Date', 'Tanggal')}</th>
                      <th>{tr('Expense', 'Pengeluaran')}</th>
                      <th>{tr('Category', 'Kategori')}</th>
                      <th className="num">{tr('Amount', 'Jumlah')}</th>
                      <th>{tr('Notes / Receipt', 'Catatan / Bukti')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.expenses.map((ex) => (
                      <tr key={ex.id}>
                        <td>{fmtDate(ex.date, lang)}</td>
                        <td>{ex.name}</td>
                        <td>{ex.category}</td>
                        <td className="num">{money(ex.amount)}</td>
                        <td>{[ex.notes, ex.receiptName].filter(Boolean).join(' · ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {p.finalBudgetNote && <p style={{ marginTop: 6 }}>{p.finalBudgetNote}</p>}
          </>
        ),
            } as DocSection,
          ]
        : []),
      ...(vis.evaluation
        ? [
            {
              heading: tr('Project Evaluation', 'Evaluasi Proyek'),
        body: (
          <>
            <p>
              <b>{tr('Achievement', 'Pencapaian')}: </b>
              {ev.achievement || '—'}
            </p>
            <p style={{ marginTop: 6 }}>
              <b>{tr('What Went Well', 'Yang Berjalan Baik')}: </b>
              {ev.wentWell || '—'}
            </p>
            {ev.challenges.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>{tr('Issue', 'Masalah')}</th>
                    <th>{tr('Impact', 'Dampak')}</th>
                    <th>{tr('Resolution', 'Penanganan')}</th>
                    <th>{tr('Outcome', 'Hasil')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ev.challenges.map((c) => (
                    <tr key={c.id}>
                      <td>{c.issue}</td>
                      <td>{c.impact}</td>
                      <td>{c.resolution}</td>
                      <td>{c.outcome}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p style={{ marginTop: 6 }}>
              <b>{tr('Lessons Learned', 'Pembelajaran')}: </b>
              {ev.lessons || '—'}
            </p>
            <p style={{ marginTop: 6 }}>
              <b>{tr('Recommendations', 'Rekomendasi')}: </b>
              {ev.recommendations || '—'}
            </p>
            <p style={{ marginTop: 6 }}>
              <b>{tr('Overall Project Rating', 'Penilaian Akhir')}: </b>
              {ev.rating ? `${ev.rating}/5` : '—'}
            </p>
          </>
        ),
            } as DocSection,
          ]
        : []),
      {
        heading: tr('Conclusion', 'Kesimpulan'),
        body: (
          <>
            <Pre text={fr.conclusion} />
            {fr.notes && (
              <p style={{ marginTop: 8 }}>
                <b>{tr('Notes', 'Catatan')}: </b>
                {fr.notes}
              </p>
            )}
            {fr.photos.length > 0 && (
              <div className="photos" style={{ marginTop: 10 }}>
                {fr.photos.map((ph) => (
                  <figure key={ph.id} style={{ margin: 0 }}>
                    <img src={ph.data} alt={ph.caption} />
                    <figcaption style={{ fontSize: 12 }}>{ph.caption}</figcaption>
                  </figure>
                ))}
              </div>
            )}
          </>
        ),
      },
      teamSection(p, p.activities, tr),
    ],
  };
}

export function snapshotProgress(p: Project): ProgressReport['snap'] {
  const h = healthOf(p);
  return {
    overall: p.overallProgress,
    activityProgress: activityProgress(p),
    healthLevel: h.level,
    healthNote: p.healthNote,
    completed: p.activities.filter((a) => a.status === 'completed').map((a) => ({ name: a.name, deliverable: a.deliverable })),
    totalActivities: p.activities.length,
    timeline: timelineStatus(p),
    budget: budgetOf(p),
    byCategory: categoryBreakdown(p),
  };
}
