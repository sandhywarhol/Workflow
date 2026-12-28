import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useT, useWorkspace } from '../store';
import { SpriteCharacter } from '../ai/characters/SpriteCharacter';
import { Badge, Card, Empty } from '../ui';
import { activityProgress, budgetOf, healthOf, isApproved } from '../calc';
import {
  budgetStatusLabel,
  fmtDateTime,
  healthLabel,
  healthTone,
  money,
  pct,
  statusLabel,
  statusTone,
} from '../format';
import { projectHome } from '../Shell';
import { CompanyLogo } from '../components/CompanyLogo';
import { Project } from '../types';
import { IconArrow, IconFolder, IconPlus } from '../icons';

function AnimatedNumber({ value, duration = 850 }: { value: number; duration?: number }) {
  const [display, setDisplay] = useState(0);
  const prevRef = useRef(0);

  useEffect(() => {
    const startVal = prevRef.current;
    const endVal = Math.round(value);
    if (startVal === endVal) {
      setDisplay(endVal);
      return;
    }
    let raf = 0;
    const startTime = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(startVal + (endVal - startVal) * eased));
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = endVal;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <>{display}</>;
}

function BikeSvg() {
  return (
    <svg className="jveh-svg bike" viewBox="0 0 42 24" fill="none" aria-hidden="true">
      {/* Back wheel */}
      <g className="jwheel" style={{ transformOrigin: '9px 16px' }}>
        <circle cx="9" cy="16" r="6" stroke="currentColor" strokeWidth="1.9" />
        <line x1="9" y1="10.5" x2="9" y2="21.5" stroke="currentColor" strokeWidth="1" opacity="0.55" />
        <line x1="3.5" y1="16" x2="14.5" y2="16" stroke="currentColor" strokeWidth="1" opacity="0.55" />
      </g>
      {/* Front wheel */}
      <g className="jwheel" style={{ transformOrigin: '33px 16px' }}>
        <circle cx="33" cy="16" r="6" stroke="currentColor" strokeWidth="1.9" />
        <line x1="33" y1="10.5" x2="33" y2="21.5" stroke="currentColor" strokeWidth="1" opacity="0.55" />
        <line x1="27.5" y1="16" x2="38.5" y2="16" stroke="currentColor" strokeWidth="1" opacity="0.55" />
      </g>
      {/* Clean bicycle frame */}
      <path d="M9 16 L18.5 8.5 L29 8.5 L20 16 Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M18.5 8.5 L17 5.5 M14.8 5.5 H19.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M33 16 L28 5.5 L31.5 5.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FinishFlagSvg() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 2.5 V14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M3 3 H13.5 L11.5 6 L13.5 9 H3 Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="currentColor" fillOpacity="0.22" />
    </svg>
  );
}

const RING_COLORS = ['var(--ring-0)', 'var(--ring-1)', 'var(--ring-2)', 'var(--ring-3)', 'var(--ring-4)'];

interface RingEntry {
  id: string;
  label: string;
  value: number;
  color: string;
  to?: string;
}

function OverallRingsCard({
  overall,
  items,
  mounted,
  title,
  subtitle,
  centerSub,
}: {
  overall: number;
  items: RingEntry[];
  mounted: boolean;
  title: string;
  subtitle: string;
  centerSub: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const rings: RingEntry[] = [
    { id: '__overall__', label: title, value: overall, color: RING_COLORS[0] },
    ...items.slice(0, 4).map((it, idx) => ({
      ...it,
      color: RING_COLORS[(idx + 1) % RING_COLORS.length],
    })),
  ];

  const count = rings.length;
  const strokeW = count <= 2 ? 17 : count === 3 ? 14 : count === 4 ? 11.5 : 9.5;
  const gap = strokeW + 4.5;
  const outerR = 85;
  const cx = 100;
  const cy = 100;
  const rad135 = (135 * Math.PI) / 180;
  const rad45 = (45 * Math.PI) / 180;

  return (
    <div className="pulse-rings-card">
      <div className="rings-head">
        <b>{title}</b>
        <small>{subtitle}</small>
      </div>

      <div className="rings-body">
        <div className="rings-visual">
          <svg className="rings-svg" viewBox="0 0 200 200" fill="none" aria-hidden="true">
            {rings.map((ring, idx) => {
              const r = outerR - idx * gap;
              if (r < 28) return null;
              const x1 = cx + r * Math.cos(rad135);
              const y1 = cy + r * Math.sin(rad135);
              const x2 = cx + r * Math.cos(rad45);
              const y2 = cy + r * Math.sin(rad45);
              const d = `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
              const arcLen = 1.5 * Math.PI * r;
              const pctVal = mounted ? Math.max(0, Math.min(100, ring.value)) : 0;
              const dashOffset = arcLen * (1 - pctVal / 100);
              const dimmed = hovered && hovered !== ring.id;

              return (
                <g
                  key={ring.id}
                  style={{ opacity: dimmed ? 0.32 : 1, transition: 'opacity 0.2s ease' }}
                  onMouseEnter={() => setHovered(ring.id)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <path
                    d={d}
                    className="rings-track"
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                  />
                  {pctVal > 0 && (
                    <path
                      d={d}
                      className="rings-arc"
                      stroke={ring.color}
                      strokeWidth={strokeW}
                      strokeLinecap="round"
                      strokeDasharray={arcLen}
                      strokeDashoffset={dashOffset}
                    />
                  )}
                </g>
              );
            })}
          </svg>

          <div className="rings-center">
            <div className="rings-center-val">
              <AnimatedNumber value={overall} duration={900} />
              <span>%</span>
            </div>
            <div className="rings-center-sub">{centerSub}</div>
          </div>
        </div>

        <div className="rings-legend">
          {rings.map((ring) => {
            const dimmed = hovered && hovered !== ring.id;
            const inner = (
              <>
                <div className="rings-leg-name">
                  <i style={{ background: ring.color }} />
                  <span title={ring.label}>{ring.label}</span>
                </div>
                <div className="rings-leg-pct">
                  <AnimatedNumber value={ring.value} duration={850} />%
                </div>
              </>
            );
            return ring.to ? (
              <Link
                key={ring.id}
                to={ring.to}
                className={`rings-leg-item ${dimmed ? 'dim' : ''}`}
                onMouseEnter={() => setHovered(ring.id)}
                onMouseLeave={() => setHovered(null)}
              >
                {inner}
              </Link>
            ) : (
              <div
                key={ring.id}
                className={`rings-leg-item ${dimmed ? 'dim' : ''}`}
                onMouseEnter={() => setHovered(ring.id)}
                onMouseLeave={() => setHovered(null)}
              >
                {inner}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Ticks({ value, warn }: { value: number; warn?: boolean }) {
  const total = 20;
  const filled = Math.round((Math.max(0, Math.min(100, value)) / 100) * total);
  return (
    <div className="ticks" title={pct(value)}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < filled ? (warn && i >= filled - 3 ? 'warn' : 'on') : ''} />
      ))}
    </div>
  );
}

export function Dashboard() {
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const [scope, setScope] = useState<'all' | 'active' | 'planning'>('all');
  const [chartMode, setChartMode] = useState<'bike' | 'dots'>(() => {
    const saved = localStorage.getItem('cw_chart_mode');
    return saved === 'dots' ? 'dots' : 'bike';
  });
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<'active' | 'planning' | 'closed'>('active');

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const pickChartMode = (m: 'bike' | 'dots') => {
    setChartMode(m);
    localStorage.setItem('cw_chart_mode', m);
  };

  const ps = ws.projects;
  const executing = ps.filter((p) => p.status === 'executing');
  const planning = ps.filter((p) => !isApproved(p));
  const closed = ps.filter((p) => p.status === 'completed' || p.status === 'cancelled');

  const approved = executing.reduce((a, p) => a + (p.approvedBudget || 0), 0);
  const actual = executing.reduce((a, p) => a + budgetOf(p).actual, 0);
  const avg = executing.length ? Math.round(executing.reduce((a, p) => a + p.overallProgress, 0) / executing.length) : 0;
  const totalActs = executing.reduce((a, p) => a + p.activities.length, 0);
  const doneActs = executing.reduce((a, p) => a + p.activities.filter((x) => x.status === 'completed').length, 0);

  const nowStr = new Date().toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Attention queue ("Needs you")
  const queue: { id: string; code: string; p: Project; tone: string; title: string; sub: string; cta: string; to: string }[] = [];
  ps.forEach((p, idx) => {
    const code = `PRJ-${String(idx + 1).padStart(2, '0')}`;
    if (p.status === 'in_review')
      queue.push({
        id: p.id + '-rev',
        code,
        p,
        tone: 'lime',
        title: p.name,
        sub: tr('Waiting for management decision', 'Menunggu keputusan manajemen'),
        cta: tr('Record decision', 'Catat keputusan'),
        to: `/planning/${p.id}/approval`,
      });
    if (p.status === 'revision')
      queue.push({
        id: p.id + '-fix',
        code,
        p,
        tone: 'terra',
        title: p.name,
        sub: tr('Proposal needs a new revision', 'Proposal perlu direvisi'),
        cta: tr('Revise', 'Revisi'),
        to: `/planning/${p.id}/proposal`,
      });
    if (p.status === 'executing') {
      const h = healthOf(p);
      if (h.level !== 'good') {
        const first = h.reasons[0];
        const msg = first
          ? {
              overdue: tr(`${first.count} overdue activit${first.count > 1 ? 'ies' : 'y'}`, `${first.count} aktivitas terlambat`),
              milestone: tr(`${first.count} milestone at risk`, `${first.count} milestone berisiko`),
              warning: tr('Budget approaching 80% limit', 'Anggaran mendekati batas 80%'),
              over: tr('Spending exceeds approved budget', 'Pengeluaran melebihi anggaran'),
            }[first.key]
          : tr('Needs attention', 'Perlu perhatian');
        queue.push({
          id: p.id + '-hlth',
          code,
          p,
          tone: h.level === 'risk' ? 'terra' : 'mustard',
          title: p.name,
          sub: `${p.department} · ${msg}`,
          cta: tr('Inspect', 'Periksa'),
          to: `/monitoring/${p.id}/overview`,
        });
      }
    }
    if (p.status === 'assessment')
      queue.push({
        id: p.id + '-asm',
        code,
        p,
        tone: 'grey',
        title: p.name,
        sub: tr('Assessment not completed yet', 'Assessment belum selesai diisi'),
        cta: tr('Continue', 'Lanjutkan'),
        to: `/planning/${p.id}/assessment`,
      });
  });

  const chartProjects =
    scope === 'active' ? executing : scope === 'planning' ? planning : ps;

  const tableProjects = tab === 'active' ? executing : tab === 'planning' ? planning : closed;

  const topCallout = queue[0];
  const feed = ps
    .flatMap((p) => p.history.map((h) => ({ ...h, p })))
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, 5);

  return (
    <div>
      <div className="crumb">
        CREATIVE WORKFLOW{ws.activeCompany ? ` / ${ws.activeCompany.name.toUpperCase()}` : ''} / OVERVIEW
      </div>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {ws.activeCompany && (
            <CompanyLogo
              companyId={ws.activeCompany.id}
              companyName={ws.activeCompany.name}
              logoUpdatedAt={ws.activeCompany.logo?.updatedAt}
              size="md"
              variant="square"
            />
          )}
          <div>
            <h1>Overview</h1>
            <p>{nowStr}</p>
          </div>
        </div>
        <div className="row gap wrap">
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['all', tr('All', 'Semua')],
                ['active', tr('Active', 'Aktif')],
                ['planning', tr('Planning', 'Perencanaan')],
              ] as const
            ).map(([k, l]) => (
              <a
                key={k}
                href="#/"
                className={scope === k ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  setScope(k);
                }}
              >
                {l}
              </a>
            ))}
          </div>
          <Link className="btn" to="/projects/new">
            <IconPlus /> {tr('New project', 'Proyek baru')}
          </Link>
        </div>
      </div>

      {!ps.length ? (
        <Empty
          title={tr('No projects yet', 'Belum ada proyek')}
          desc={tr('Create your first project to start the planning, monitoring, and reporting workflow.', 'Buat proyek pertama Anda untuk memulai alur perencanaan, monitoring, dan pelaporan.')}
          action={
            <Link className="btn" to="/projects/new">
              <IconPlus /> {tr('Create Project', 'Buat Proyek')}
            </Link>
          }
        />
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {/* Hero Bento Card */}
          <section className="card hero">
            <div className="row between wrap gap" style={{ marginBottom: 14 }}>
              <div className="row wrap">
                <h3>{tr('Project pulse', 'Ringkasan proyek')}</h3>
                <div className="legend">
                  <span>
                    <i style={{ background: '#111' }} />
                    {tr('EXECUTING', 'BERJALAN')}
                  </span>
                  <span>
                    <i style={{ background: 'var(--lime)' }} />
                    {tr('DONE', 'SELESAI')}
                  </span>
                  <span>
                    <i style={{ background: 'var(--terra)' }} />
                    {tr('AT RISK', 'BERISIKO')}
                  </span>
                </div>
              </div>
              <div className="row gap">
                <div className="tabs" style={{ margin: 0 }}>
                  <a
                    href="#/"
                    className={chartMode === 'bike' ? 'active' : ''}
                    onClick={(e) => {
                      e.preventDefault();
                      pickChartMode('bike');
                    }}
                  >
                    Poring
                  </a>
                  <a
                    href="#/"
                    className={chartMode === 'dots' ? 'active' : ''}
                    onClick={(e) => {
                      e.preventDefault();
                      pickChartMode('dots');
                    }}
                  >
                    {tr('Dots', 'Titik')}
                  </a>
                </div>
                <Link className="btn ghost sm" to="/projects">
                  {tr('All projects', 'Semua proyek')} <IconArrow />
                </Link>
              </div>
            </div>

            <div className="hero-top">
              <div>
                <OverallRingsCard
                  overall={executing.length ? avg : 0}
                  items={chartProjects.slice(0, 4).map((p) => ({
                    id: p.id,
                    label: p.name,
                    value: isApproved(p) ? p.overallProgress : p.proposal.completed ? 65 : p.assessment.completed ? 35 : 15,
                    color: '',
                    to: projectHome(p),
                  }))}
                  mounted={mounted}
                  title={tr('Overall Progress', 'Progres Keseluruhan')}
                  subtitle={tr('Outer ring: overall · Inner: per project', 'Lingkaran luar: total · Dalam: per proyek')}
                  centerSub={tr('OVERALL', 'TOTAL')}
                />
                <div className="row gap" style={{ marginTop: 10 }}>
                  <span className="badge sage">
                    {executing.length} {tr('executing', 'berjalan')}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {ps.length} {tr('total', 'total')}
                  </span>
                </div>
                <div className="minilist">
                  <div>
                    <span>{tr('Activities done', 'Aktivitas selesai')}</span>
                    <b>
                      {doneActs}/{totalActs}
                    </b>
                  </div>
                  <div>
                    <span>{tr('Budget used', 'Anggaran terpakai')}</span>
                    <b>{money(actual)}</b>
                  </div>
                  <div>
                    <span>{tr('Approved total', 'Total disetujui')}</span>
                    <b>{money(approved)}</b>
                  </div>
                </div>
              </div>

              <div className="chart-well journey-well">
                {chartProjects.length ? (
                  <div className="jchart">
                    {chartProjects.slice(0, 10).map((p) => {
                      const val = isApproved(p) ? p.overallProgress : p.proposal.completed ? 65 : p.assessment.completed ? 35 : 15;
                      const risk = p.status === 'executing' && healthOf(p).level === 'risk';
                      const done = p.status === 'completed' || val >= 100;
                      const toneCls = risk ? 'risk' : done ? 'done' : '';
                      const pos = mounted ? Math.max(0, Math.min(100, val)) : 0;

                      return (
                        <Link key={p.id} to={projectHome(p)} className={`jrow ${toneCls}`} title={`${p.name}: ${val}%`}>
                          <div className="jmain">
                            <div className="jhead">
                              <span className="jname">{p.name}</span>
                              {p.department && <span className="jdept">{p.department}</span>}
                            </div>

                            {chartMode === 'dots' ? (
                              <div className="htrack" style={{ marginTop: 8 }}>
                                <div
                                  className={`hfill-dots ${toneCls}`}
                                  style={{ width: `${Math.max(4, pos)}%` }}
                                />
                              </div>
                            ) : (
                              <div className="jtrack-wrap">
                                <div className="jends">
                                  <span className="jstart">
                                    <i /> START
                                  </span>
                                  <span className={`jfinish ${done ? 'reached' : ''}`}>
                                    FINISH <FinishFlagSvg />
                                  </span>
                                </div>
                                <div className="jroad">
                                  <div className={`jfill ${toneCls}`} style={{ width: `${pos}%` }} />
                                  <div
                                    className={`jvehicle ${toneCls} ${pos > 0 && !done ? 'moving' : ''}`}
                                    style={{ left: `calc(${pos}% - ${pos * 0.34}px)` }}
                                  >
                                    <SpriteCharacter
                                      characterId="poring"
                                      action={done ? 'idle' : 'working'}
                                      flipX
                                      scale={1}
                                      maxWidth={34}
                                      maxHeight={32}
                                      testId="overview-poring-runner"
                                      fallback={<BikeSvg />}
                                    />
                                  </div>
                                </div>
                                <div className={`jloading ${toneCls}`}>
                                  <span className="jloading-txt">
                                    {done
                                      ? tr('Completed', 'Selesai')
                                      : risk
                                        ? tr('At risk', 'Berisiko')
                                        : tr('In progress', 'Berjalan')}
                                    {!done && (
                                      <span className="jloading-dots" aria-hidden="true">
                                        <i>.</i><i>.</i><i>.</i>
                                      </span>
                                    )}
                                  </span>
                                  <span className="jloading-pct">
                                    <AnimatedNumber value={val} />%
                                  </span>
                                </div>
                              </div>
                            )}
                            {chartMode === 'dots' && (
                              <div className={`jloading ${toneCls}`} style={{ marginTop: 8 }}>
                                <span className="jloading-txt">
                                  {done ? tr('Completed', 'Selesai') : risk ? tr('At risk', 'Berisiko') : tr('In progress', 'Berjalan')}
                                </span>
                                <span className="jloading-pct">
                                  <AnimatedNumber value={val} />%
                                </span>
                              </div>
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                ) : (
                  <p className="muted" style={{ margin: 'auto' }}>
                    {tr('No projects in this filter.', 'Tidak ada proyek di filter ini.')}
                  </p>
                )}
              </div>
            </div>

            {topCallout && (
              <div className="callout">
                <div className="row gap">
                  <span className={`dot ${topCallout.tone}`} style={{ marginTop: 0 }} />
                  <span>
                    <b>{topCallout.title}</b> — {topCallout.sub}
                  </span>
                </div>
                <div className="row gap">
                  <Link className="btn sm" to={topCallout.to}>
                    {topCallout.cta}
                  </Link>
                </div>
              </div>
            )}
          </section>

          {/* Bottom Bento Grid */}
          <div className="bento">
            <Card
              title="Projects"
              actions={
                <Link className="btn ghost sm" to="/projects">
                  {tr(`All ${ps.length}`, `Semua ${ps.length}`)} <IconArrow />
                </Link>
              }
            >
              <div className="tabs" style={{ marginBottom: 12 }}>
                {(
                  [
                    ['active', `${tr('Active', 'Aktif')} ${executing.length}`],
                    ['planning', `${tr('Planning', 'Perencanaan')} ${planning.length}`],
                    ['closed', `${tr('Closed', 'Selesai')} ${closed.length}`],
                  ] as const
                ).map(([k, l]) => (
                  <a
                    key={k}
                    href="#/"
                    className={tab === k ? 'active' : ''}
                    onClick={(e) => {
                      e.preventDefault();
                      setTab(k);
                    }}
                  >
                    {l}
                  </a>
                ))}
              </div>
              {tableProjects.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>PROJECT</th>
                        <th>PROGRESS</th>
                        <th>STATUS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableProjects.slice(0, 6).map((p) => {
                        const h = healthOf(p);
                        const b = budgetOf(p);
                        const prog = isApproved(p) ? p.overallProgress : p.proposal.completed ? 75 : p.assessment.completed ? 40 : 15;
                        const warn = p.status === 'executing' && (h.level === 'risk' || b.status === 'over');
                        return (
                          <tr key={p.id}>
                            <td>
                              <Link to={projectHome(p)} className="row gap" style={{ textDecoration: 'none' }}>
                                <span
                                  style={{
                                    width: 28,
                                    height: 28,
                                    borderRadius: 8,
                                    background: 'var(--well)',
                                    border: '1px solid var(--line)',
                                    display: 'grid',
                                    placeItems: 'center',
                                    flex: 'none',
                                    color: '#555',
                                  }}
                                >
                                  <IconFolder />
                                </span>
                                <div>
                                  <b style={{ display: 'block', fontWeight: 500 }}>{p.name}</b>
                                  <span className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
                                    {p.department} → {p.owner}
                                  </span>
                                </div>
                              </Link>
                            </td>
                            <td style={{ verticalAlign: 'middle' }}>
                              <Ticks value={prog} warn={warn} />
                              <span className="mono" style={{ fontSize: 9.5, color: 'var(--faint)' }}>
                                {isApproved(p) ? `${pct(p.overallProgress)} · act ${pct(activityProgress(p))}` : tr('Pending approval', 'Menunggu persetujuan')}
                              </span>
                            </td>
                            <td style={{ verticalAlign: 'middle' }}>
                              {p.status === 'executing' ? (
                                <Badge tone={healthTone(h.level)}>{healthLabel(h.level, tr)}</Badge>
                              ) : (
                                <Badge tone={statusTone(p.status)}>{statusLabel(p.status, tr)}</Badge>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">{tr('No projects in this tab.', 'Belum ada proyek di tab ini.')}</p>
              )}
            </Card>

            <Card
              title={tr('Needs you', 'Perlu tindakan')}
              actions={
                <span className="pill-count" style={{ fontSize: 11, padding: '2px 9px' }}>
                  {queue.length}
                </span>
              }
            >
              {queue.length ? (
                queue.slice(0, 4).map((q) => (
                  <div className="task" key={q.id}>
                    <div className="meta">
                      <span className="chip">{q.code}</span>
                      <span>{statusLabel(q.p.status, tr)}</span>
                    </div>
                    <b>{q.title}</b>
                    <p>{q.sub}</p>
                    <div className="acts">
                      <Link className="btn sm" to={q.to}>
                        {q.cta} <span className="kbd">↵</span>
                      </Link>
                      <Link className="btn ghost sm" to={projectHome(q.p)}>
                        {tr('Details', 'Detail')}
                      </Link>
                    </div>
                  </div>
                ))
              ) : (
                <p className="muted">{tr('All caught up. Nothing waiting on you.', 'Semua beres. Tidak ada yang menunggu tindakan Anda.')}</p>
              )}
              {feed.length > 0 && (
                <div className="foot-note">
                  {tr('LATEST', 'TERBARU')}: {feed[0].p.name} — {feed[0].text[lang]} · {fmtDateTime(feed[0].ts, lang)}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
