import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { readFileAsDataURL, useStore, useT, useWorkspace } from './store';
import { useToast } from './ui';
import { Dashboard } from './pages/Dashboard';
import { CreateProject, ProjectsList, HubPlanning, HubMonitoring, HubReports } from './pages/Projects';
import { PlanningShell, MonitoringShell, ReportsShell } from './pages/Shells';
import { CreateStoryboard, StoryboardEditor, StoryboardList } from './pages/Storyboard';
import { LibraryPage } from './pages/Library';
import { CompanyKnowledgePage } from './pages/CompanyKnowledge';
import { ArahkanPage } from './pages/Arahkan';
import { CalendarPage } from './pages/Calendar';
import { AssistantPage } from './pages/Assistant';
import { useAgentRunner } from './ai/agent/runner';
import { AiSettingsModal } from './ai/AiSettingsModal';
import { DocumentBrandingModal } from './DocumentBrandingModal';
import { resolveAiSettings } from './ai/service';
import { projectHome } from './Shell';
import { CompanyLogo } from './components/CompanyLogo';
import {
  commitRestoredCompanyLogos,
  exportCompanyLogosForBackup,
  validateBackupLogosForRestore,
} from './companyLogos';
import { healthOf, isApproved } from './calc';
import { collectDailyAlerts, runDailyNotificationCheck, sendNativeNotification } from './notifications';
import {
  IconCalendar,
  IconDoc,
  IconDownload,
  IconEdit,
  IconFolder,
  IconGrid,
  IconImage,
  IconList,
  IconPlus,
  IconPulse,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStoryboard,
  IconUpload,
  IconUsers,
} from './icons';

export default function App() {
  const { state, ready, update, replace } = useStore();
  const ws = useWorkspace();
  const agentRunner = useAgentRunner();
  const { tr } = useT();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [query, setQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [brandingSettingsOpen, setBrandingSettingsOpen] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [addingComp, setAddingComp] = useState(false);
  const [newComp, setNewComp] = useState('');
  const [editingCompId, setEditingCompId] = useState<string | null>(null);
  const [editingCompName, setEditingCompName] = useState('');
  const [liveOpen, setLiveOpen] = useState(() => localStorage.getItem('cw_live_open') !== '0');
  const [deptOpen, setDeptOpen] = useState(() => localStorage.getItem('cw_dept_open') !== '0');
  const [collapsedDepts, setCollapsedDepts] = useState<Record<string, boolean>>({});

  const toggleLive = () =>
    setLiveOpen((v) => {
      const next = !v;
      localStorage.setItem('cw_live_open', next ? '1' : '0');
      return next;
    });
  const toggleDept = () =>
    setDeptOpen((v) => {
      const next = !v;
      localStorage.setItem('cw_dept_open', next ? '1' : '0');
      return next;
    });
  const searchRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<HTMLDivElement>(null);
  const bgFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setWsOpen(false);
        setAddingComp(false);
        setEditingCompId(null);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (settingsOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
      if (wsOpen && wsRef.current && !wsRef.current.contains(e.target as Node)) {
        setWsOpen(false);
        setAddingComp(false);
        setEditingCompId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [settingsOpen, wsOpen]);

  const notifEnabled = state.settings.notificationsEnabled ?? true;
  const theme = state.settings.theme || 'light';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Automatic daily & hourly deadline/health check -> native macOS notifications
  useEffect(() => {
    if (!ready || !notifEnabled) return;
    const t = setTimeout(() => runDailyNotificationCheck(state.projects, state.settings.lang), 1800);
    const iv = setInterval(() => runDailyNotificationCheck(state.projects, state.settings.lang), 60 * 60 * 1000);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
    };
  }, [ready, notifEnabled, state.projects, state.settings.lang]);

  if (!ready) return <div style={{ padding: 40 }}>Loading…</div>;

  const ps = ws.projects;
  const executing = ps.filter((p) => p.status === 'executing');
  const inReview = ps.filter((p) => p.status === 'in_review');
  const needsRevision = ps.filter((p) => p.status === 'revision');
  const atRisk = executing.filter((p) => healthOf(p).level === 'risk');
  const planningCount = ps.filter((p) => !isApproved(p)).length;
  const attentionBadge = inReview.length + needsRevision.length;

  const sbCount = ws.storyboards.length;
  const agentElapsedLabel = agentRunner.running
    ? `${String(Math.floor(agentRunner.elapsedSec / 60)).padStart(2, '0')}:${String(agentRunner.elapsedSec % 60).padStart(2, '0')}`
    : undefined;
  const navItems: {
    to: string;
    label: string;
    icon: JSX.Element;
    end?: boolean;
    count?: number;
    lime?: number;
    busy?: string;
  }[] = [
    { to: '/', label: tr('Overview', 'Overview'), icon: <IconGrid />, end: true },
    { to: '/arahkan', label: 'ARAHKAN', icon: <IconSpark /> },
    { to: '/projects', label: 'Projects', icon: <IconFolder />, count: ps.length || undefined },
    { to: '/planning', label: 'Planning', icon: <IconEdit />, lime: attentionBadge || undefined, count: !attentionBadge && planningCount ? planningCount : undefined },
    { to: '/monitoring', label: 'Monitoring', icon: <IconPulse />, count: executing.length || undefined },
    { to: '/reports', label: 'Reports', icon: <IconDoc /> },
    { to: '/storyboard', label: 'Storyboard', icon: <IconStoryboard />, count: sbCount || undefined },
    { to: '/calendar', label: tr('Calendar', 'Kalender'), icon: <IconCalendar /> },
    { to: '/company-knowledge', label: tr('Company Knowledge', 'Company Knowledge'), icon: <IconDoc /> },
    { to: '/assistant', label: 'Workflow Agent', icon: <IconSpark />, busy: agentElapsedLabel },
  ];

  const q = query.trim().toLowerCase();
  const filtered = q ? ps.filter((p) => (p.name + ' ' + p.department + ' ' + p.owner).toLowerCase().includes(q)) : ps;
  const byDept = Array.from(
    filtered
      .reduce((m, p) => {
        const label = p.department.trim() || tr('General', 'Umum');
        const key = label.toLowerCase();
        const cur = m.get(key);
        if (cur) cur[1].push(p);
        else m.set(key, [label, [p]]);
        return m;
      }, new Map<string, [string, typeof ps]>())
      .values(),
  );

  const bgImage = state.settings.bgImage;
  const bgOpacity = state.settings.bgOpacity ?? 28;

  const onChangeBg = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      toast(tr('Choose an image file (JPG, PNG, WebP)', 'Pilih file gambar (JPG, PNG, WebP)'), 'terra');
      return;
    }
    if (f.size > 8 * 1024 * 1024) {
      toast(tr('Background image must be 8 MB or smaller', 'Ukuran gambar background maksimal 8 MB'), 'terra');
      return;
    }
    const data = await readFileAsDataURL(f);
    update((d) => {
      d.settings.bgImage = data;
      if (d.settings.bgOpacity == null) d.settings.bgOpacity = 28;
    });
    toast(tr('Background updated', 'Background diperbarui'));
  };

  const backup = async () => {
    const companyIds = (state.companies || []).map((c) => c.id);
    let companyLogos: Record<string, unknown> | undefined;
    try {
      const exported = await exportCompanyLogosForBackup(companyIds);
      if (Object.keys(exported).length > 0) {
        companyLogos = exported;
      }
    } catch (err) {
      console.warn('[Backup] Failed to encode company logos:', err);
    }
    const payload = companyLogos ? { ...state, companyLogos } : state;
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `creative-workflow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  const restore = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text());
      if (!raw || !Array.isArray(raw.projects)) throw new Error('bad');
      const restoredCompanies = Array.isArray(raw.companies) ? raw.companies : [];
      const logoValidation = await validateBackupLogosForRestore(raw.companyLogos, restoredCompanies);
      if (!logoValidation.ok) {
        toast(
          tr(
            `Backup rejected — invalid company logo data: ${logoValidation.errors[0]}`,
            `Restore dibatalkan — data logo perusahaan tidak valid: ${logoValidation.errors[0]}`,
          ),
          'terra',
        );
        return;
      }
      if (confirm(tr('Replace all current data with this backup?', 'Ganti semua data saat ini dengan backup ini?'))) {
        const committed = await commitRestoredCompanyLogos(logoValidation.records);
        if (!committed.ok) {
          toast(
            tr(
              `Restore cancelled — failed to import company logos: ${committed.message}`,
              `Restore dibatalkan — gagal mengimpor logo perusahaan: ${committed.message}`,
            ),
            'terra',
          );
          return;
        }
        const { companyLogos: _omitLogos, ...cleanState } = raw;
        if (Array.isArray(cleanState.companies)) {
          cleanState.companies = cleanState.companies.map((c: { id: string; logo?: unknown }) => {
            const restoredMeta = logoValidation.metaByCompanyId[c.id];
            if (restoredMeta) return { ...c, logo: restoredMeta };
            const copy = { ...c };
            delete copy.logo;
            return copy;
          });
        }
        replace(cleanState);
        toast(tr('Backup restored', 'Backup dipulihkan'));
      }
    } catch {
      toast(tr('Invalid backup file', 'File backup tidak valid'), 'terra');
    }
    e.target.value = '';
  };

  return (
    <div className="stage">
      <div className="shell">
        {/* Optional faded custom background image */}
        {bgImage && (
          <div
            className="bg-layer"
            style={{ backgroundImage: `url(${bgImage})`, opacity: bgOpacity / 100 }}
          />
        )}

        <div className="dragbar">
          <div className="traffic-dock" />
        </div>

        {/* Slim dark global rail: Company Switcher + Global Libraries */}
        <nav className="rail" aria-label="Workspace & Library rail" ref={menuRef}>
          {(ws.companies.length === 0 || ws.companies.length >= 2) && (
            <button
              type="button"
              className={`rail-btn ${!ws.activeCompanyId ? 'active' : ''}`}
              title={`${tr('All Companies', 'Semua Perusahaan')} (${state.projects.length})`}
              aria-label={tr('All Companies', 'Semua Perusahaan')}
              onClick={() => ws.setActiveCompany('')}
            >
              <IconGrid />
            </button>
          )}
          {ws.companies.map((c) => {
            const cnt = state.projects.filter((p) => p.companyId === c.id).length;
            return (
              <button
                key={c.id}
                type="button"
                className={`rail-btn rail-comp ${ws.activeCompanyId === c.id ? 'active' : ''}`}
                title={`${c.name} (${cnt} ${tr('projects', 'proyek')})`}
                aria-label={c.name}
                onClick={() => ws.setActiveCompany(c.id)}
                style={c.logo?.hasLogo ? { padding: 0 } : undefined}
              >
                <CompanyLogo
                  companyId={c.id}
                  companyName={c.name}
                  logoUpdatedAt={c.logo?.updatedAt}
                  size="sm"
                  variant="square"
                  onDarkSurface
                />
              </button>
            );
          })}
          <button
            type="button"
            className="rail-btn rail-add"
            title={tr('Add Company', 'Tambah Perusahaan')}
            aria-label={tr('Add Company', 'Tambah Perusahaan')}
            onClick={() => {
              setWsOpen(true);
              setEditingCompId(null);
              setAddingComp(true);
            }}
          >
            <IconPlus />
          </button>

          <div className="rail-div" />

          <Link
            to="/library"
            title={tr('Team & PIC Library', 'Library Tim & PIC')}
            aria-label={tr('Team & PIC Library', 'Library Tim & PIC')}
            className={loc.pathname === '/library' && !loc.search ? 'active' : ''}
          >
            <IconUsers />
          </Link>
          <Link
            to="/library?tab=tasks"
            title={tr('Task Templates (Tugas PIC)', 'Template Tugas PIC')}
            aria-label={tr('Task Templates (Tugas PIC)', 'Template Tugas PIC')}
            className={loc.pathname === '/library' && loc.search.includes('tab=tasks') ? 'active' : ''}
          >
            <IconList />
          </Link>
          <Link
            to="/library?tab=gallery"
            title={tr('Reference Gallery', 'Galeri Referensi')}
            aria-label={tr('Reference Gallery', 'Galeri Referensi')}
            className={loc.pathname === '/library' && loc.search.includes('tab=gallery') ? 'active' : ''}
          >
            <IconImage />
          </Link>
          <Link
            to="/library?tab=knowledge"
            title={tr('Knowledge Library (Local RAG)', 'Knowledge Library (RAG Lokal)')}
            aria-label={tr('Knowledge Library (Local RAG)', 'Knowledge Library (RAG Lokal)')}
            className={loc.pathname === '/library' && loc.search.includes('tab=knowledge') ? 'active' : ''}
          >
            <IconDoc />
          </Link>

          <div className="spacer" />
          <button
            type="button"
            className={`rail-btn ${settingsOpen ? 'active' : ''}`}
            title={tr('Settings', 'Pengaturan')}
            aria-label={tr('Settings', 'Pengaturan')}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <IconSettings />
          </button>
          <button
            type="button"
            className="rail-avatar"
            title="Gressandhy · Manager"
            aria-label="Gressandhy · Manager"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            GR
          </button>

          {settingsOpen && (
            <div className="settings-pop rail-pop no-print">
              <div className="settings-head">
                <div className="user">
                  <div className="avatar">GR</div>
                  <div>
                    <b>Gressandhy</b>
                    <small>{tr('Manager', 'Manager')}</small>
                  </div>
                </div>
                <small className="muted">{tr('Settings', 'Pengaturan')}</small>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('App Language', 'Bahasa Aplikasi')}</span>
                <div className="tabs" style={{ margin: 0, width: '100%' }}>
                  {(
                    [
                      ['id', 'Indonesia'],
                      ['en', 'English'],
                    ] as const
                  ).map(([code, label]) => (
                    <a
                      key={code}
                      href="#/"
                      style={{ flex: 1, textAlign: 'center' }}
                      className={state.settings.lang === code ? 'active' : ''}
                      onClick={(e) => {
                        e.preventDefault();
                        update((d) => {
                          d.settings.lang = code;
                        });
                      }}
                    >
                      {label}
                    </a>
                  ))}
                </div>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Document / PDF Language', 'Bahasa Dokumen / PDF')}</span>
                <div className="tabs" style={{ margin: 0, width: '100%' }}>
                  {(
                    [
                      ['id', 'Indonesia'],
                      ['en', 'English'],
                    ] as const
                  ).map(([code, label]) => {
                    const curDocLang = state.settings.docLang || state.settings.lang;
                    return (
                      <a
                        key={code}
                        href="#/"
                        style={{ flex: 1, textAlign: 'center' }}
                        className={curDocLang === code ? 'active' : ''}
                        onClick={(e) => {
                          e.preventDefault();
                          update((d) => {
                            d.settings.docLang = code;
                          });
                        }}
                      >
                        {label}
                      </a>
                    );
                  })}
                </div>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Theme', 'Tema')}</span>
                <div className="tabs" style={{ margin: 0, width: '100%' }}>
                  {(
                    [
                      ['light', tr('Light', 'Terang')],
                      ['dark', tr('Dark', 'Gelap')],
                    ] as const
                  ).map(([mode, label]) => (
                    <a
                      key={mode}
                      href="#/"
                      style={{ flex: 1, textAlign: 'center' }}
                      className={theme === mode ? 'active' : ''}
                      onClick={(e) => {
                        e.preventDefault();
                        update((d) => {
                          d.settings.theme = mode;
                        });
                      }}
                    >
                      {label}
                    </a>
                  ))}
                </div>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Background', 'Background')}</span>
                {bgImage && (
                  <div className="bg-thumb" style={{ backgroundImage: `url(${bgImage})` }} />
                )}
                <div className="row gap">
                  <button
                    type="button"
                    className="btn sm"
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => bgFileRef.current?.click()}
                  >
                    <IconImage /> {tr('Change Background', 'Ganti Background')}
                  </button>
                  {bgImage && (
                    <button
                      type="button"
                      className="btn ghost sm danger-text"
                      onClick={() => {
                        update((d) => {
                          delete d.settings.bgImage;
                        });
                        toast(tr('Background removed', 'Background dihapus'));
                      }}
                    >
                      {tr('Reset', 'Reset')}
                    </button>
                  )}
                </div>
                <input ref={bgFileRef} type="file" accept="image/*" hidden onChange={onChangeBg} />

                <div style={{ marginTop: 8 }}>
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <small className="muted">{tr('Background Opacity', 'Opacity Background')}</small>
                    <small className="mono" style={{ fontSize: 11 }}>{bgOpacity}%</small>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={bgOpacity}
                    style={{ width: '100%', accentColor: '#1F8A65' }}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      update((d) => {
                        d.settings.bgOpacity = val;
                      });
                    }}
                  />
                </div>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Notifications', 'Notifikasi')}</span>
                <div className="row gap">
                  <div className="tabs" style={{ margin: 0, flex: 1 }}>
                    <a
                      href="#/"
                      style={{ flex: 1, textAlign: 'center' }}
                      className={notifEnabled ? 'active' : ''}
                      onClick={(e) => {
                        e.preventDefault();
                        update((d) => {
                          d.settings.notificationsEnabled = true;
                        });
                      }}
                    >
                      {tr('On', 'Aktif')}
                    </a>
                    <a
                      href="#/"
                      style={{ flex: 1, textAlign: 'center' }}
                      className={!notifEnabled ? 'active' : ''}
                      onClick={(e) => {
                        e.preventDefault();
                        update((d) => {
                          d.settings.notificationsEnabled = false;
                        });
                      }}
                    >
                      {tr('Off', 'Nonaktif')}
                    </a>
                  </div>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      const alerts = collectDailyAlerts(state.projects, state.settings.lang);
                      if (alerts.length) {
                        sendNativeNotification(alerts[0].title, alerts[0].body);
                      } else {
                        sendNativeNotification(
                          'Creative Workflow',
                          tr('Notifications are active. All projects are on track!', 'Notifikasi aktif. Semua proyek terpantau aman!'),
                        );
                      }
                      toast(tr('Notification sent', 'Notifikasi dikirim'));
                    }}
                  >
                    {tr('Test', 'Tes')}
                  </button>
                </div>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('AI Settings (Gemini)', 'Pengaturan AI (Gemini)')}</span>
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  onClick={() => {
                    setSettingsOpen(false);
                    setAiSettingsOpen(true);
                  }}
                >
                  <span className="row" style={{ gap: 6 }}>
                    <IconSpark /> {tr('AI Settings', 'Pengaturan AI')}
                  </span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {resolveAiSettings(state.settings.ai).geminiModel || 'gemini-2.5-flash'}
                  </span>
                </button>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Document Branding', 'Branding Dokumen')}</span>
                <button
                  type="button"
                  className="btn ghost sm"
                  data-testid="btn-open-document-branding"
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  onClick={() => {
                    setSettingsOpen(false);
                    setBrandingSettingsOpen(true);
                  }}
                >
                  <span>{tr('Footer & PDF Branding', 'Footer & Branding PDF')}</span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {state.settings.documentBranding?.disableFooterIdentity
                      ? tr('Disabled', 'Nonaktif')
                      : state.settings.documentBranding?.companyName ||
                        state.settings.documentBranding?.footerText ||
                        tr('Default', 'Default')}
                  </span>
                </button>
              </div>

              <div className="settings-sec">
                <span className="settings-lbl">{tr('Local Data', 'Data Lokal')}</span>
                <div className="row gap">
                  <button type="button" className="btn ghost sm" style={{ flex: 1, justifyContent: 'center' }} onClick={backup}>
                    <IconDownload /> Backup
                  </button>
                  <label className="btn ghost sm" style={{ flex: 1, justifyContent: 'center', cursor: 'pointer' }}>
                    <IconUpload /> Restore
                    <input type="file" accept="application/json" hidden onChange={restore} />
                  </label>
                </div>
              </div>
            </div>
          )}
        </nav>

        {/* Light workspace sidebar */}
        <aside className="side">
          <div className="ws-wrap" ref={wsRef}>
            <div className="ws">
              <img src="logo-text.png" alt="Workflow" />
              <small>CREATIVE WORKFLOW · BY GRESSANDHY</small>
              <button
                type="button"
                className="ws-switch"
                onClick={() => {
                  setWsOpen((v) => {
                    if (v) {
                      setAddingComp(false);
                      setEditingCompId(null);
                    }
                    return !v;
                  });
                }}
                title={tr('Switch company workspace', 'Ganti workspace perusahaan')}
              >
                {ws.activeCompany ? (
                  <CompanyLogo
                    companyId={ws.activeCompany.id}
                    companyName={ws.activeCompany.name}
                    logoUpdatedAt={ws.activeCompany.logo?.updatedAt}
                    size="xs"
                    variant="square"
                  />
                ) : (
                  <span className="ws-dot" />
                )}
                <span className="ws-name">
                  {ws.activeCompany ? ws.activeCompany.name : tr('All Companies', 'Semua Perusahaan')}
                </span>
                <span className="ws-chev">▾</span>
              </button>
            </div>

            {wsOpen && (() => {
              const hasUnassigned = state.projects.some((p) => !p.companyId) || (state.storyboards || []).some((s) => !s.companyId);
              const showAllRow = ws.companies.length === 0 || ws.companies.length >= 2 || hasUnassigned;
              const canRenameAll = ws.companies.length === 0 || hasUnassigned;

              const commitRename = () => {
                const name = editingCompName.trim();
                if (!name || !editingCompId) return;
                if (editingCompId === '__all__') {
                  ws.claimUnassignedAsCompany(name);
                  toast(tr(`Renamed workspace to "${name}"`, `Workspace diubah menjadi "${name}"`));
                } else {
                  ws.renameCompany(editingCompId, name);
                  toast(tr(`Company renamed to "${name}"`, `Perusahaan diubah menjadi "${name}"`));
                }
                setEditingCompId(null);
                setEditingCompName('');
              };

              const commitAdd = () => {
                const name = newComp.trim();
                if (!name) return;
                ws.addCompany(name);
                toast(tr(`Switched to ${name}`, `Beralih ke ${name}`));
                setNewComp('');
                setAddingComp(false);
                setWsOpen(false);
              };

              return (
                <div className="ws-pop">
                  <div className="settings-lbl" style={{ padding: '2px 6px' }}>
                    {tr('Company Workspace', 'Workspace Perusahaan')}
                  </div>

                  {showAllRow && (
                    editingCompId === '__all__' ? (
                      <div className="ws-edit-row">
                        <input
                          autoFocus
                          className="input"
                          style={{ padding: '5px 8px', fontSize: 12 }}
                          value={editingCompName}
                          placeholder={tr('Company name…', 'Nama perusahaan…')}
                          onChange={(e) => setEditingCompName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename();
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingCompId(null);
                            }
                          }}
                        />
                        <button type="button" className="ws-icon-btn ok" disabled={!editingCompName.trim()} title={tr('Save', 'Simpan')} onClick={commitRename}>
                          ✓
                        </button>
                        <button type="button" className="ws-icon-btn" title={tr('Cancel', 'Batal')} onClick={() => setEditingCompId(null)}>
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div className={`ws-item-row ${!ws.activeCompanyId ? 'on' : ''}`}>
                        <button
                          type="button"
                          className="ws-item-btn"
                          onClick={() => {
                            ws.setActiveCompany('');
                            setWsOpen(false);
                          }}
                        >
                          <span>{tr('All Companies', 'Semua Perusahaan')}</span>
                          <span className="count">{state.projects.length}</span>
                        </button>
                        {canRenameAll && (
                          <button
                            type="button"
                            className="ws-icon-btn"
                            title={tr('Rename to company name', 'Ganti menjadi nama perusahaan')}
                            onClick={() => {
                              setAddingComp(false);
                              setEditingCompId('__all__');
                              setEditingCompName('');
                            }}
                          >
                            ✎
                          </button>
                        )}
                      </div>
                    )
                  )}

                  {ws.companies.map((c) => {
                    const cnt = state.projects.filter((p) => p.companyId === c.id).length;
                    if (editingCompId === c.id) {
                      return (
                        <div className="ws-edit-row" key={c.id}>
                          <input
                            autoFocus
                            className="input"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            value={editingCompName}
                            placeholder={tr('Company name…', 'Nama perusahaan…')}
                            onChange={(e) => setEditingCompName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename();
                              if (e.key === 'Escape') {
                                e.stopPropagation();
                                setEditingCompId(null);
                              }
                            }}
                          />
                          <button type="button" className="ws-icon-btn ok" disabled={!editingCompName.trim()} title={tr('Save', 'Simpan')} onClick={commitRename}>
                            ✓
                          </button>
                          <button type="button" className="ws-icon-btn" title={tr('Cancel', 'Batal')} onClick={() => setEditingCompId(null)}>
                            ✕
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div className={`ws-item-row ${ws.activeCompanyId === c.id ? 'on' : ''}`} key={c.id}>
                        <button
                          type="button"
                          className="ws-item-btn"
                          onClick={() => {
                            ws.setActiveCompany(c.id);
                            setWsOpen(false);
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, overflow: 'hidden' }}>
                            <CompanyLogo
                              companyId={c.id}
                              companyName={c.name}
                              logoUpdatedAt={c.logo?.updatedAt}
                              size="xs"
                              variant="square"
                            />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                          </span>
                          <span className="count">{cnt}</span>
                        </button>
                        <button
                          type="button"
                          className="ws-icon-btn"
                          title={tr('Rename company', 'Ganti nama perusahaan')}
                          onClick={() => {
                            setAddingComp(false);
                            setEditingCompId(c.id);
                            setEditingCompName(c.name);
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          className="ws-del"
                          title={tr('Remove company', 'Hapus perusahaan')}
                          onClick={() => {
                            if (
                              confirm(
                                tr(
                                  `Delete "${c.name}" and ALL its associated data (projects, storyboards, chats, Company Knowledge, ARAHKAN sessions, and presentations)? This cannot be undone.`,
                                  `Hapus "${c.name}" beserta SELURUH data terkait (proyek, storyboard, riwayat chat, Company Knowledge, sesi ARAHKAN, dan presentasi)? Tindakan ini tidak bisa dibatalkan.`,
                                ),
                              )
                            ) {
                              ws.deleteCompany(c.id);
                              toast(tr('Company and all associated data deleted', 'Perusahaan beserta seluruh datanya dihapus'));
                            }
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}

                  <div className="ws-sep" />

                  {ws.companies.length > 0 && (
                    <button
                      type="button"
                      className="ws-item"
                      data-testid="btn-cleanup-orphan-data"
                      style={{ color: 'var(--terra)', fontSize: 12, marginBottom: 4 }}
                      onClick={async () => {
                        const msg =
                          ws.orphanCount > 0
                            ? tr(
                                `Clean up ${ws.orphanCount} leftover item(s) (plus any leftover Company Knowledge / ARAHKAN / Presentations) from previously deleted companies? Data belonging to your active company will remain untouched.`,
                                `Bersihkan ${ws.orphanCount} data sisa (serta sisa Company Knowledge / ARAHKAN / Presentasi) dari perusahaan yang sudah dihapus sebelumnya? Data milik perusahaan yang tersisa tetap aman.`,
                              )
                            : tr(
                                'Scan and clean up any leftover Company Knowledge, ARAHKAN sessions, or Presentations from previously deleted companies?',
                                'Pindai dan bersihkan sisa Company Knowledge, sesi ARAHKAN, atau Presentasi dari perusahaan yang sudah dihapus sebelumnya?',
                              );
                        if (!confirm(msg)) return;
                        const res = await ws.cleanupOrphanData();
                        const total = res.mainRemoved + res.externalRemoved;
                        toast(
                          total > 0
                            ? tr(
                                `Cleaned up ${total} leftover item(s) from deleted companies.`,
                                `Berhasil membersihkan ${total} data sisa dari perusahaan yang sudah dihapus.`,
                              )
                            : tr('No leftover data found — workspace is clean.', 'Tidak ada data sisa — workspace sudah bersih.'),
                          total > 0 ? 'teal' : 'sage',
                        );
                        setWsOpen(false);
                      }}
                    >
                      <span>
                        🧹 {tr('Clean up deleted company data', 'Bersihkan data sisa perusahaan')}
                      </span>
                      {ws.orphanCount > 0 && <span className="count">{ws.orphanCount}</span>}
                    </button>
                  )}

                  {addingComp ? (
                    <div className="ws-add">
                      <input
                        autoFocus
                        className="input"
                        style={{ padding: '6px 9px', fontSize: 12 }}
                        value={newComp}
                        placeholder={tr('New company name…', 'Nama perusahaan baru…')}
                        onChange={(e) => setNewComp(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitAdd();
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setAddingComp(false);
                            setNewComp('');
                          }
                        }}
                      />
                      <button type="button" className="btn accent sm" disabled={!newComp.trim()} onClick={commitAdd}>
                        {tr('Add', 'Tambah')}
                      </button>
                      <button
                        type="button"
                        className="ws-icon-btn"
                        title={tr('Cancel', 'Batal')}
                        onClick={() => {
                          setAddingComp(false);
                          setNewComp('');
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ws-add-btn"
                      onClick={() => {
                        setEditingCompId(null);
                        setAddingComp(true);
                      }}
                    >
                      <span>+</span>
                      <span>{tr('Add Company', 'Tambah Perusahaan')}</span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="search">
            <IconSearch />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filtered.length === 1) {
                  nav(projectHome(filtered[0]));
                  setQuery('');
                }
              }}
              placeholder={tr('Search', 'Cari proyek…')}
            />
            <kbd>⌘K</kbd>
          </div>

          <div>
            <div className="group-label">WORKSPACE</div>
            <nav className="nav">
              {navItems.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
                  {n.icon}
                  <span>{n.label}</span>
                  {n.busy ? (
                    <span
                      className="pill-count"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--mono)', fontSize: 10.5 }}
                      title={tr('Workflow Agent is working in the background', 'Workflow Agent sedang bekerja di latar belakang')}
                    >
                      <span className="ai-spinner" style={{ width: 10, height: 10, borderWidth: 1.8 }} />
                      {n.busy}
                    </span>
                  ) : n.lime ? (
                    <span className="pill-count">{n.lime}</span>
                  ) : n.count ? (
                    <span className="count">{n.count}</span>
                  ) : null}
                </NavLink>
              ))}
            </nav>
          </div>

          <div>
            <button
              type="button"
              className="group-label group-toggle"
              aria-expanded={liveOpen}
              onClick={toggleLive}
            >
              <span>LIVE</span>
              <span className={`group-chev ${liveOpen ? 'open' : ''}`}>▾</span>
            </button>
            {liveOpen && (
              <>
                <Link to="/monitoring" className="side-link">
                  <span className="dot-s lime" />
                  <span>{tr('Executing', 'Berjalan')}</span>
                  <span className="count">{executing.length}</span>
                </Link>
                <Link to="/planning" className="side-link">
                  <span className="dot-s black" />
                  <span>{tr('In review', 'Dalam review')}</span>
                  <span className="count">{inReview.length}</span>
                </Link>
                <Link to="/monitoring" className="side-link">
                  <span className="dot-s red" />
                  <span>{tr('At risk', 'Berisiko')}</span>
                  <span className="count">{atRisk.length + needsRevision.length}</span>
                </Link>
              </>
            )}
          </div>

          {byDept.length > 0 && (
            <div className="tree">
              <button
                type="button"
                className="group-label group-toggle"
                aria-expanded={deptOpen}
                onClick={toggleDept}
              >
                <span>{tr('DEPARTMENTS', 'DEPARTEMEN')}</span>
                <span className={`group-chev ${deptOpen ? 'open' : ''}`}>▾</span>
              </button>
              {deptOpen &&
                byDept.map(([dept, items]) => {
                  const isFolded = !!collapsedDepts[dept.toLowerCase()];
                  return (
                    <div key={dept}>
                      <button
                        type="button"
                        className="side-link dept dept-btn"
                        aria-expanded={!isFolded}
                        onClick={() =>
                          setCollapsedDepts((m) => ({ ...m, [dept.toLowerCase()]: !m[dept.toLowerCase()] }))
                        }
                      >
                        <IconFolder />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{dept}</span>
                        <span className="count">{items.length}</span>
                        <span className={`group-chev ${!isFolded ? 'open' : ''}`} style={{ fontSize: 10 }}>
                          ▾
                        </span>
                      </button>
                      {!isFolded &&
                        items.slice(0, 5).map((p) => {
                          const to = projectHome(p);
                          const isCur = loc.pathname.includes(p.id);
                          return (
                            <Link key={p.id} to={to} className={`side-link proj ${isCur ? 'active' : ''}`}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                            </Link>
                          );
                        })}
                    </div>
                  );
                })}
            </div>
          )}
        </aside>

        {/* Main bento content */}
        <main className="main">
          <div className="main-inner">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/projects" element={<ProjectsList />} />
              <Route path="/projects/new" element={<CreateProject />} />
              <Route path="/planning" element={<HubPlanning />} />
              <Route path="/planning/:id/:step?" element={<PlanningShell />} />
              <Route path="/monitoring" element={<HubMonitoring />} />
              <Route path="/monitoring/:id/:step?" element={<MonitoringShell />} />
              <Route path="/reports" element={<HubReports />} />
              <Route path="/reports/:id/:step?" element={<ReportsShell />} />
              <Route path="/storyboard" element={<StoryboardList />} />
              <Route path="/storyboard/new" element={<CreateStoryboard />} />
              <Route path="/storyboard/:id" element={<StoryboardEditor />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/assistant" element={<AssistantPage />} />
              <Route path="/agents/*" element={<Navigate to="/assistant" replace />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/company-knowledge" element={<CompanyKnowledgePage />} />
              <Route path="/arahkan" element={<ArahkanPage />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </div>
        </main>
      </div>
      {aiSettingsOpen && <AiSettingsModal onClose={() => setAiSettingsOpen(false)} />}
      {brandingSettingsOpen && <DocumentBrandingModal onClose={() => setBrandingSettingsOpen(false)} />}
    </div>
  );
}
