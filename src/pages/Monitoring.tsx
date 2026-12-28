import { useEffect, useState } from 'react';
import { Activity, ActivityStatus, Project, WorkAttachment } from '../types';
import { openDataUrl, readFileAsDataURL, uid, useDocT, usePatch, useStore, useT } from '../store';
import { Alerts, Badge, Card, Empty, Field, Gantt, NumberInput, ProgressBar, Select, Stat, TextArea, TextInput, useToast } from '../ui';
import { DocView, progressDoc, snapshotProgress } from '../Docs';
import { freezeBrandingForArchive } from '../documentBranding';
import { ImageLightbox, WorkAttachmentEditor } from '../WorkAttachment';
import { activityProgress, addDays, budgetOf, categoryBreakdown, clamp, deliverableCompletionSummary, healthOf, timelineStatus, todayISO } from '../calc';
import { analyzeMonitoringSchedule } from '../ai/scheduler/engine';
import {
  activityStatusLabel,
  activityTone,
  budgetStatusLabel,
  budgetTone,
  fmtDate,
  fmtDateTime,
  healthLabel,
  healthTone,
  money,
  pct,
  statusLabel,
  timelineLabel,
} from '../format';

export function formatHistoryText(rawTxt: string, projectName?: string): string {
  const safeName = (projectName || '').trim();
  if (!safeName) return rawTxt;
  return rawTxt.replace(
    /^(Proyek|Project)\s+"(?:undefined|Untitled Project)"\s+(didaftarkan|registered)$/i,
    `$1 "${safeName}" $2`,
  );
}

/* ---------------- Overview ---------------- */
export function Overview({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const toast = useToast();
  const [val, setVal] = useState(p.overallProgress);
  useEffect(() => {
    setVal(p.overallProgress);
  }, [p.overallProgress]);
  const b = budgetOf(p);
  const h = healthOf(p);
  const ap = activityProgress(p);
  const monSched = analyzeMonitoringSchedule(p, todayISO(), state.settings.schedule);
  const done = p.activities.filter((a) => a.status === 'completed').length;
  const reasonText = (k: string, n: number) =>
    ({
      overdue: tr(`${n} overdue activit${n > 1 ? 'ies' : 'y'}`, `${n} aktivitas terlambat`),
      milestone: tr(`${n} milestone at risk`, `${n} milestone berisiko`),
      warning: tr('Budget approaching the limit', 'Anggaran mendekati batas'),
      over: tr('Over budget', 'Melebihi anggaran'),
    })[k];

  const effStart = p.startDate || p.baselineStartDate || p.proposal?.startDate || '';
  const effEnd = p.endDate || p.baselineEndDate || p.proposal?.endDate || '';

  const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="grid g4">
        <Stat label={tr('Start Date', 'Tanggal Mulai')} value={<span style={{ fontSize: 18 }}>{fmtDate(effStart, lang)}</span>} />
        <Stat label={tr('End Date', 'Tanggal Selesai')} value={<span style={{ fontSize: 18 }}>{fmtDate(effEnd, lang)}</span>} />
        <Stat label="Project Status" value={<span style={{ fontSize: 18 }}>{statusLabel(p.status, tr)}</span>} sub={timelineLabel(timelineStatus(p), tr)} />
        <Stat label="Approved Budget" value={p.approvedBudget != null ? money(p.approvedBudget) : tr('Pending Approval', 'Belum Disetujui')} />
      </div>
      <div className="grid g2">
        <Card title="Overall Progress" desc={tr('Set manually by the manager, or sync with Activity Progress.', 'Diatur manual oleh manager, atau sinkronkan dari Activity Progress.')}>
          <div className="row between" style={{ marginBottom: 8 }}>
            <strong style={{ fontSize: 28, color: 'var(--teal)' }}>{pct(p.overallProgress)}</strong>
            {!ro && ap !== p.overallProgress && (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  setVal(ap);
                  patch((d) => void (d.overallProgress = ap), {
                    en: `Overall progress synced with Activity Progress (${ap}%)`,
                    id: `Overall progress disinkronkan dengan Activity Progress (${ap}%)`,
                  });
                  toast(tr(`Synced to ${ap}%`, `Disinkronkan ke ${ap}%`));
                }}
              >
                ↻ {tr(`Sync with Activities (${ap}%)`, `Ikuti Aktivitas (${ap}%)`)}
              </button>
            )}
          </div>
          <ProgressBar value={p.overallProgress} />
          {!ro && (
            <div className="row gap" style={{ marginTop: 16 }}>
              <input type="range" min={0} max={100} value={val} onChange={(e) => setVal(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--lime)' }} />
              <div style={{ width: 80 }}>
                <NumberInput min={0} max={100} value={val} onChange={(v) => setVal(clamp(v ?? 0, 0, 100))} />
              </div>
              <button
                className="btn accent"
                disabled={val === p.overallProgress}
                onClick={() => {
                  patch((d) => void (d.overallProgress = val), { en: `Overall progress updated to ${val}%`, id: `Progress keseluruhan diperbarui menjadi ${val}%` });
                  toast(tr('Progress updated', 'Progress diperbarui'));
                }}
              >
                {tr('Update', 'Perbarui')}
              </button>
            </div>
          )}
        </Card>
        <Card title="Activity Progress" desc={tr('Calculated automatically — simple average of all activities.', 'Dihitung otomatis — rata-rata sederhana seluruh aktivitas.')}>
          <strong style={{ fontSize: 28, color: 'var(--sage)' }}>{pct(ap)}</strong>
          <ProgressBar value={ap} tone="sage" />
          <p className="muted" style={{ marginTop: 10 }}>
            {tr('Activity Completion', 'Penyelesaian Aktivitas')}: <b>{done}</b> / {p.activities.length}
            {effMilestones.length > 0 && (
              <>
                {' '}· {tr('Milestone Completion', 'Penyelesaian Milestone')}: <b>{msDone}</b> / {effMilestones.length}
              </>
            )}
            {delivSummary.totalTarget > 0 && (
              <>
                {' '}· {tr('Deliverable Completion', 'Penyelesaian Deliverable')}: <b>{delivSummary.totalCompleted}</b> / {delivSummary.totalTarget} output
              </>
            )}
          </p>
        </Card>
      </div>
      <div className="grid g2">
        <Card title="Project Health & Attention" actions={<Badge tone={healthTone(h.level)}>{healthLabel(h.level, tr)}</Badge>}>
          {h.reasons.length ? (
            h.reasons.map((r) => (
              <div className="list-item" key={r.key}>
                <span className={`dot ${r.key === 'over' ? 'terra' : 'mustard'}`} />
                {reasonText(r.key, r.count)}
              </div>
            ))
          ) : (
            <p className="muted">{tr('No issues detected.', 'Tidak ada masalah terdeteksi.')}</p>
          )}
          <div style={{ marginTop: 14 }}>
            <Field label={tr('Manager note on project health', 'Catatan manager tentang kondisi proyek')}>
              <fieldset disabled={ro}>
                <TextArea rows={3} value={p.healthNote} onChange={(v) => patch((d) => void (d.healthNote = v))} aiContext="monitoring_notes" />
              </fieldset>
            </Field>
          </div>
        </Card>
        <Card title="Budget Overview" actions={<Badge tone={budgetTone(b.status)}>{budgetStatusLabel(b.status, tr)}</Badge>}>
          <div className="row between">
            <span className="muted">{tr('Actual Expenditure', 'Realisasi')}</span>
            <b>{money(b.actual)}</b>
          </div>
          <ProgressBar value={b.utilization} tone={budgetTone(b.status)} />
          <div className="row between" style={{ marginTop: 6 }}>
            <small className="muted">{pct(b.utilization)}</small>
            <small className="muted">
              {tr('Approved', 'Disetujui')} {money(b.approved)}
            </small>
          </div>
        </Card>
      </div>
      <Card
        title="Timeline Overview (Baseline vs Forecast)"
        actions={
          monSched.projectDelayDays > 0 ? (
            <Badge tone="terra">
              {tr(`Forecast Delay: +${monSched.projectDelayDays}d`, `Estimasi Keterlambatan: +${monSched.projectDelayDays} hari`)}
            </Badge>
          ) : (
            <Badge tone="teal">{tr('On Baseline', 'Sesuai Baseline')}</Badge>
          )
        }
      >
        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div className="subcard" style={{ padding: '8px 12px' }}>
            <small className="muted">{tr('Approved Baseline', 'Baseline Disetujui')}</small>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {fmtDate(monSched.baselineStart, lang)} – {fmtDate(monSched.baselineEnd, lang)}
            </div>
          </div>
          <div className="subcard" style={{ padding: '8px 12px' }}>
            <small className="muted">{tr('Forecast Completion', 'Forecast Selesai')}</small>
            <div style={{ fontWeight: 600, fontSize: 13, color: monSched.projectDelayDays > 0 ? 'var(--terra)' : 'var(--teal)' }}>
              {fmtDate(monSched.forecastEnd, lang)}
            </div>
          </div>
          <div className="subcard" style={{ padding: '8px 12px' }}>
            <small className="muted">{tr('Delayed / Impacted Tasks', 'Aktivitas Terlambat / Terdampak')}</small>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {monSched.delayedCount} {tr('delayed', 'terlambat')} · {monSched.impactedCount} {tr('impacted', 'terdampak')}
            </div>
          </div>
        </div>
        <Gantt start={effStart} end={monSched.forecastEnd || effEnd} items={p.activities.map((a) => ({ label: a.name, start: a.startDate, due: monSched.tasks[a.id]?.forecastDue || a.dueDate }))} milestones={effMilestones} />
      </Card>
      <Card title={tr('Recent changes', 'Perubahan terbaru')}>
        {p.history.slice(0, 6).map((x) => {
          const rawTxt = x.text[lang] || x.text.id || x.text.en || '';
          const safeTxt = formatHistoryText(rawTxt, p.name);
          return (
            <div className="list-item" key={x.id}>
              <span className="dot teal" />
              <div>
                {safeTxt}
                <div>
                  <small className="muted">{fmtDateTime(x.ts, lang)}</small>
                </div>
              </div>
            </div>
          );
        })}
      </Card>
    </div>
  );
}

/* ---------------- Activities ---------------- */
export function Activities({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const toast = useToast();
  const [selId, setSelId] = useState<string>();
  const sel = p.activities.find((a) => a.id === selId);
  const [f, setF] = useState<{ status: ActivityStatus; progress: number; notes: string }>({ status: 'not_started', progress: 0, notes: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const [histImg, setHistImg] = useState<{ src: string; name?: string } | null>(null);
  const today = todayISO();

  useEffect(() => {
    if (!selId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !histImg) setSelId(undefined);
    };
    window.addEventListener('keydown', onKey);
    const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return () => window.removeEventListener('keydown', onKey);
  }, [selId, histImg]);

  const updateEvidence = (next: WorkAttachment | undefined) => {
    if (!sel) return;
    const evType: 'image' | 'link' | 'removed' = next ? next.type : 'removed';
    const evRef = next ? (next.type === 'image' ? next.imageName || 'image' : next.url || '') : sel.evidence?.imageName || sel.evidence?.url || '';
    patch(
      (d) => {
        const a = d.activities.find((x) => x.id === sel.id)!;
        if (next) a.evidence = next;
        else delete a.evidence;
        d.activityHistory.unshift({
          id: uid(),
          activityId: a.id,
          ts: new Date().toISOString(),
          prevStatus: a.status,
          newStatus: a.status,
          prevProgress: a.progress,
          newProgress: a.progress,
          notes:
            evType === 'removed'
              ? tr('Work evidence removed', 'Work evidence dihapus')
              : evType === 'image'
                ? tr('Work evidence image updated', 'Gambar work evidence diperbarui')
                : tr('Work evidence link updated', 'Link work evidence diperbarui'),
          evidenceType: evType,
          evidenceRef: evRef,
          evidenceImageId: next?.type === 'image' ? next.imageId : undefined,
          updatedBy: p.owner,
        });
      },
      {
        en: `Work evidence updated for "${sel.name}"`,
        id: `Work evidence diperbarui untuk "${sel.name}"`,
      },
    );
  };

  const open = (a: Activity) => {
    setSelId(a.id);
    setF({ status: a.status, progress: a.progress, notes: '' });
    setErrors([]);
  };
  const progressFor = (s: ActivityStatus, cur: number, entered: number) =>
    s === 'not_started' ? 0 : s === 'completed' ? 100 : s === 'on_hold' || s === 'cancelled' || s === 'descoped' ? cur : entered;

  const save = () => {
    if (!sel) return;
    const e: string[] = [];
    const newProg = progressFor(f.status, sel.progress, f.progress);
    if (f.status === 'in_progress' && (newProg < 1 || newProg > 99)) e.push(tr('In Progress needs a progress between 1 and 99%', 'Status Berjalan memerlukan progress 1–99%'));
    setErrors(e);
    if (e.length) return;
    patch(
      (d) => {
        const a = d.activities.find((x) => x.id === sel.id)!;
        d.activityHistory.unshift({
          id: uid(),
          activityId: a.id,
          ts: new Date().toISOString(),
          prevStatus: a.status,
          newStatus: f.status,
          prevProgress: a.progress,
          newProgress: newProg,
          notes: f.notes,
        });
        a.status = f.status;
        a.progress = newProg;
        if (f.status === 'in_progress' && !a.actualStartDate) a.actualStartDate = todayISO();
        if (f.status === 'completed' && !a.actualEndDate) a.actualEndDate = todayISO();
        if (f.notes.trim()) a.notes = f.notes;
        // Auto-sync Overall Progress with updated Activity Progress
        d.overallProgress = activityProgress(d);
      },
      { en: `Activity "${sel.name}" updated to ${newProg}%`, id: `Aktivitas "${sel.name}" diperbarui menjadi ${newProg}%` },
    );
    toast(tr('Activity & Overall Progress updated', 'Aktivitas & Overall Progress diperbarui'));
    setF({ ...f, notes: '' });
  };

  const hist = p.activityHistory.filter((h) => h.activityId === selId);
  const ap = activityProgress(p);
  const doneCount = p.activities.filter((a) => a.status === 'completed').length;
  const monSched = analyzeMonitoringSchedule(p, today, state.settings.schedule);
  const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <Card
        title="Activity Tracking"
        desc={tr('Activities come from the approved Action Plan. Updating a task automatically recalculates Activity Progress.', 'Aktivitas berasal dari Action Plan yang disetujui. Memperbarui aktivitas otomatis menghitung ulang Activity Progress.')}
        actions={
          <div className="row gap">
            <Badge tone="sage">
              {tr('Completed', 'Selesai')}: {doneCount}/{p.activities.length}
            </Badge>
            <Badge tone="teal">
              {tr('Progress', 'Progress')}: {pct(ap)}
            </Badge>
          </div>
        }
      >
        {p.activities.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr('Activity', 'Aktivitas')}</th>
                  <th>PIC</th>
                  <th>{tr('Period', 'Periode')}</th>
                  <th>Status</th>
                  <th style={{ width: 140 }}>Progress</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.activities.map((a) => {
                  const late = a.status !== 'completed' && a.dueDate < today;
                  const tf = monSched.tasks[a.id];
                  const hasBaselineDiff = tf && tf.delayDays > 0;
                  const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
                    <tr key={a.id} style={a.id === selId ? { background: 'var(--green-soft)' } : undefined}>
                      <td>
                        <b>{a.name}</b>
                        <div className="muted">{a.deliverable}</div>
                        {a.evidence && (
                          <div style={{ marginTop: 4 }}>
                            <Badge tone="sage">
                              {a.evidence.type === 'image' ? tr('Evidence: Image', 'Bukti: Gambar') : tr('Evidence: Link', 'Bukti: Link')}
                            </Badge>
                          </div>
                        )}
                      </td>
                      <td>{a.pic}</td>
                      <td>
                        <div>
                          {fmtDate(a.plannedStartDate || a.startDate, lang)} – {fmtDate(a.plannedDueDate || a.dueDate, lang)}
                        </div>
                        {hasBaselineDiff && (
                          <div style={{ fontSize: 11.5, color: 'var(--terra)', marginTop: 2 }}>
                            {tr('Forecast', 'Forecast')}: {fmtDate(tf.forecastDue, lang)} (+{tf.delayDays}d)
                          </div>
                        )}
                        <div className="row gap wrap" style={{ marginTop: 3 }}>
                          {late && <Badge tone="terra">{tr('Overdue', 'Terlambat')}</Badge>}
                          {tf?.impactedByDelay && <Badge tone="mustard">{tr('Impacted by Delay', 'Terdampak Delay')}</Badge>}
                        </div>
                      </td>
                      <td>
                        <Badge tone={activityTone(a.status)}>{activityStatusLabel(a.status, tr)}</Badge>
                      </td>
                      <td>
                        <ProgressBar value={a.progress} />
                        <small>{a.progress}%</small>
                      </td>
                      <td>
                        <button className={`btn ${ro ? 'ghost' : 'accent'} sm`} onClick={() => open(a)}>
                          {ro ? tr('History', 'Riwayat') : tr('Update', 'Perbarui')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={tr('No activities', 'Tidak ada aktivitas')} />
        )}
      </Card>
      {(() => {
        const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
        const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;
        const delivSummary = deliverableCompletionSummary(p);
        return (
          <>
            <Card
              title={tr('Milestone Completion', 'Penyelesaian Milestone')}
              desc={tr('Tracks milestone completion independently from activity progress without altering Confirmed/Proposed schedule status.', 'Melacak penyelesaian milestone secara terpisah tanpa mengubah status jadwal Confirmed/Proposed.')}
              actions={<Badge tone={msDone === effMilestones.length && effMilestones.length > 0 ? 'teal' : 'mustard'}>{msDone} / {effMilestones.length}</Badge>}
            >
              {effMilestones.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Milestone</th>
                        <th>{tr('Target Date', 'Tanggal Target')}</th>
                        <th>{tr('Schedule Status', 'Status Jadwal')}</th>
                        <th>{tr('Completion', 'Status Selesai')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {effMilestones.map((m) => {
                        const doneMs = Boolean(p.milestoneCompletion?.[m.id]?.completed);
                        return (
                          <tr key={m.id}>
                            <td><b>◆ {m.name}</b></td>
                            <td>{fmtDate(m.date, lang)}</td>
                            <td>
                              <Badge tone={m.scheduleStatus === 'confirmed' ? 'teal' : 'mustard'}>
                                {m.scheduleStatus === 'confirmed' ? 'Confirmed' : 'Proposed'}
                              </Badge>
                            </td>
                            <td>
                              <label className="row gap" style={{ cursor: ro ? 'default' : 'pointer' }}>
                                <input
                                  type="checkbox"
                                  disabled={ro}
                                  checked={doneMs}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    patch(
                                      (d) => {
                                        if (!d.milestoneCompletion) d.milestoneCompletion = {};
                                        d.milestoneCompletion[m.id] = {
                                          completed: checked,
                                          completedAt: checked ? todayISO() : undefined,
                                        };
                                      },
                                      {
                                        en: `Milestone "${m.name}" marked ${checked ? 'completed' : 'incomplete'}`,
                                        id: `Milestone "${m.name}" ditandai ${checked ? 'selesai' : 'belum selesai'}`,
                                      },
                                    );
                                  }}
                                />
                                <span>{doneMs ? tr('Completed', 'Selesai') : tr('Pending', 'Belum Selesai')}</span>
                              </label>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">{tr('No milestones defined in proposal.', 'Belum ada milestone di proposal.')}</p>
              )}
            </Card>
            <Card
              title={tr('Deliverable Completion', 'Penyelesaian Deliverable')}
              desc={tr('Connected to canonical proposal deliverables. Activity completion does not automatically mark deliverables finished.', 'Terhubung ke deliverables kanonis proposal. Aktivitas selesai tidak otomatis menandai deliverable selesai.')}
              actions={<Badge tone={delivSummary.totalTarget > 0 && delivSummary.totalCompleted === delivSummary.totalTarget ? 'teal' : 'mustard'}>{delivSummary.totalCompleted} / {delivSummary.totalTarget} output</Badge>}
            >
              {delivSummary.items.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Deliverable</th>
                        <th>{tr('Channel', 'Channel')}</th>
                        <th className="num">{tr('Target', 'Target')}</th>
                        <th className="num">{tr('Completed', 'Selesai')}</th>
                        <th>{tr('Status', 'Status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {delivSummary.items.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <b>{d.name}</b>
                            {d.specs && <div className="muted" style={{ fontSize: 12 }}>{d.specs}</div>}
                          </td>
                          <td>{d.channel || '—'}</td>
                          <td className="num">{d.quantity}</td>
                          <td className="num" style={{ width: 110 }}>
                            <NumberInput
                              min={0}
                              max={d.quantity}
                              disabled={ro}
                              value={d.completedCount}
                              onChange={(v) => {
                                const nextVal = clamp(Math.round(v ?? 0), 0, d.quantity);
                                patch(
                                  (draft) => {
                                    if (!draft.deliverableProgress) draft.deliverableProgress = {};
                                    draft.deliverableProgress[d.id] = { completedCount: nextVal };
                                  },
                                  {
                                    en: `Deliverable "${d.name}" progress: ${nextVal}/${d.quantity}`,
                                    id: `Progres deliverable "${d.name}": ${nextVal}/${d.quantity}`,
                                  },
                                );
                              }}
                            />
                          </td>
                          <td>
                            <Badge tone={d.completedCount >= d.quantity ? 'teal' : d.completedCount > 0 ? 'mustard' : 'gray'}>
                              {d.completedCount >= d.quantity ? tr('Completed', 'Selesai') : d.completedCount > 0 ? tr('In Progress', 'Sebagian') : tr('Not Started', 'Belum Selesai')}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">{tr('No structured deliverables in proposal.', 'Belum ada deliverables terstruktur di proposal.')}</p>
              )}
            </Card>
          </>
        );
      })()}
      {sel && (
        <div className="modal-backdrop" onClick={() => setSelId(undefined)} role="dialog" aria-modal="true">
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h3 style={{ fontSize: 17 }}>{sel.name}</h3>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Deliverable: {sel.deliverable} · PIC: {sel.pic}
                </p>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setSelId(undefined)}>
                ✕ {tr('Close', 'Tutup')}
              </button>
            </div>
            <div className="modal-body">
              {sel.reference && (
                <div style={{ marginBottom: 16 }}>
                  <WorkAttachmentEditor
                    title={tr('Work Reference (from Proposal)', 'Work Reference (dari Proposal)')}
                    description={tr('Planned visual reference or link from the approved proposal.', 'Referensi visual atau link dari proposal yang disetujui.')}
                    value={sel.reference}
                    onChange={() => undefined}
                    ro
                  />
                </div>
              )}
              {!ro && (
                <div className="stack">
                  <div className="grid g3">
                    <Field label="Status">
                      <Select<ActivityStatus>
                        value={f.status}
                        onChange={(v) => setF({ ...f, status: v, progress: progressFor(v, sel.progress, f.progress || 1) })}
                        options={(['not_started', 'in_progress', 'completed', 'on_hold', 'cancelled', 'descoped'] as ActivityStatus[]).map((s) => ({ value: s, label: activityStatusLabel(s, tr) }))}
                      />
                    </Field>
                    <Field label="Progress (%)" hint={f.status === 'on_hold' || f.status === 'cancelled' || f.status === 'descoped' ? tr('Keeps the previous progress (add reason in Notes)', 'Mempertahankan progress sebelumnya (isi alasan di Catatan)') : f.status === 'in_progress' ? '1 – 99' : tr('Set automatically by status', 'Diatur otomatis oleh status')}>
                      <NumberInput
                        min={0}
                        max={100}
                        disabled={f.status !== 'in_progress'}
                        value={progressFor(f.status, sel.progress, f.progress)}
                        onChange={(v) => setF({ ...f, progress: clamp(v ?? 0, 0, 100) })}
                      />
                    </Field>
                    <Field label={tr('Notes / Updates', 'Catatan / Update')}>
                      <TextInput value={f.notes} onChange={(v) => setF({ ...f, notes: v })} />
                    </Field>
                  </div>
                  <Alerts errors={errors} />
                </div>
              )}

              <div style={{ marginTop: 18 }}>
                <WorkAttachmentEditor
                  title="Work Evidence"
                  description={tr(
                    'Attach a screenshot or link to document the actual result of this activity.',
                    'Lampirkan screenshot atau link untuk mendokumentasikan hasil aktual aktivitas ini.',
                  )}
                  value={sel.evidence}
                  onChange={updateEvidence}
                  ro={ro}
                  globalPaste
                />
              </div>

              <h4 style={{ margin: '20px 0 8px' }}>{tr('Update History', 'Riwayat Update')}</h4>
              {hist.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{tr('Date', 'Tanggal')}</th>
                        <th>Status / Progress</th>
                        <th>{tr('Evidence', 'Bukti')}</th>
                        <th>{tr('Updated By', 'Diperbarui Oleh')}</th>
                        <th>{tr('Notes', 'Catatan')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hist.map((h) => {
                        const prevImg = h.evidenceImageId ? state.receipts[h.evidenceImageId]?.data : undefined;
                        const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
                          <tr key={h.id}>
                            <td>{fmtDateTime(h.ts, lang)}</td>
                            <td>
                              {h.evidenceType ? (
                                <span className="muted">—</span>
                              ) : (
                                <>
                                  {activityStatusLabel(h.prevStatus, tr)} → {activityStatusLabel(h.newStatus, tr)}
                                  <div className="muted">
                                    {h.prevProgress}% → {h.newProgress}%
                                  </div>
                                </>
                              )}
                            </td>
                            <td>
                              {h.evidenceType ? (
                                <div>
                                  <Badge tone={h.evidenceType === 'removed' ? 'grey' : 'sage'}>
                                    {h.evidenceType === 'image' ? tr('Image', 'Gambar') : h.evidenceType === 'link' ? 'Link' : tr('Removed', 'Dihapus')}
                                  </Badge>
                                  {h.evidenceType === 'link' && h.evidenceRef && (
                                    <div style={{ marginTop: 4 }}>
                                      <a href={h.evidenceRef} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                                        {h.evidenceRef} ↗
                                      </a>
                                    </div>
                                  )}
                                  {h.evidenceType === 'image' && prevImg && (
                                    <div style={{ marginTop: 4 }}>
                                      <button
                                        type="button"
                                        className="btn ghost sm"
                                        onClick={() => setHistImg({ src: prevImg, name: h.evidenceRef })}
                                      >
                                        {h.evidenceRef || tr('View image', 'Lihat gambar')}
                                      </button>
                                    </div>
                                  )}
                                  {h.evidenceType === 'removed' && h.evidenceRef && (
                                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                      {h.evidenceRef}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td>{h.updatedBy || p.owner}</td>
                            <td>{h.notes || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">{tr('No updates yet.', 'Belum ada update.')}</p>
              )}
              {histImg && <ImageLightbox src={histImg.src} name={histImg.name} onClose={() => setHistImg(null)} />}
            </div>
            {!ro && (
              <div className="modal-foot">
                <button
                  type="button"
                  className="btn accent"
                  style={{ minWidth: 180, justifyContent: 'center' }}
                  onClick={save}
                >
                  {tr('Save Update', 'Simpan Update')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Budget ---------------- */
interface ExpForm {
  id?: string;
  name: string;
  category: string;
  customCategory?: string;
  amount?: number;
  date: string;
  notes: string;
  file?: File;
}
const CUSTOM_CAT = '__custom__';
export function BudgetTracking({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const { update } = useStore();
  const toast = useToast();
  const b = budgetOf(p);
  const cats = categoryBreakdown(p);
  const blank: ExpForm = { name: '', category: '', customCategory: '', amount: undefined, date: todayISO(), notes: '' };
  const [f, setF] = useState<ExpForm>(blank);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const e: string[] = [];
    const resolvedCategory = f.category === CUSTOM_CAT ? (f.customCategory || '').trim() : f.category;
    if (!f.name.trim()) e.push(tr('Expense name is required', 'Nama pengeluaran wajib diisi'));
    if (!resolvedCategory)
      e.push(
        f.category === CUSTOM_CAT
          ? tr('Enter the new expense category name', 'Isi nama kategori pengeluaran baru')
          : tr('Choose an expense category', 'Pilih kategori pengeluaran'),
      );
    if (f.amount == null || f.amount <= 0) e.push(tr('Amount must be greater than 0', 'Jumlah harus lebih dari 0'));
    if (!f.date) e.push(tr('Expense date is required', 'Tanggal pengeluaran wajib diisi'));
    const existing = f.id ? p.expenses.find((x) => x.id === f.id) : undefined;
    if (!existing && !f.file) e.push(tr('Receipt attachment is required', 'Bukti transaksi (receipt) wajib dilampirkan'));
    if (f.file && f.file.size > 4 * 1024 * 1024) e.push(tr('Receipt must be 4 MB or smaller', 'Ukuran receipt maksimal 4 MB'));
    setErrors(e);
    if (e.length) return;
    setBusy(true);
    let receiptId = existing?.receiptId || '';
    let receiptName = existing?.receiptName || '';
    if (f.file) {
      const data = await readFileAsDataURL(f.file);
      receiptId = uid();
      receiptName = f.file.name;
      update((d) => void (d.receipts[receiptId] = { name: f.file!.name, type: f.file!.type, data }));
    }
    const amount = f.amount!;
    const willBeOver = b.actual - (existing?.amount || 0) + amount > b.approved;
    if (existing) {
      const ch: string[] = [];
      if (existing.name !== f.name) ch.push(`${tr('name', 'nama')}: "${existing.name}" → "${f.name}"`);
      if (existing.category !== resolvedCategory) ch.push(`${tr('category', 'kategori')}: ${existing.category} → ${resolvedCategory}`);
      if (existing.amount !== amount) ch.push(`${tr('amount', 'jumlah')}: ${money(existing.amount)} → ${money(amount)}`);
      if (existing.date !== f.date) ch.push(`${tr('date', 'tanggal')}: ${existing.date} → ${f.date}`);
      if (existing.notes !== f.notes) ch.push(tr('notes edited', 'catatan diubah'));
      if (f.file) ch.push(tr('receipt replaced', 'receipt diganti'));
      patch(
        (d) => {
          const x = d.expenses.find((y) => y.id === existing.id)!;
          Object.assign(x, { name: f.name.trim(), category: resolvedCategory, amount, date: f.date, notes: f.notes, receiptId, receiptName });
          x.history.unshift({ ts: new Date().toISOString(), text: ch.join('; ') || tr('saved without changes', 'disimpan tanpa perubahan') });
        },
        { en: `Expense "${f.name}" edited`, id: `Pengeluaran "${f.name}" diedit` },
      );
    } else {
      patch(
        (d) =>
          void d.expenses.push({
            id: uid(),
            name: f.name.trim(),
            category: resolvedCategory,
            amount,
            date: f.date,
            notes: f.notes,
            receiptId,
            receiptName,
            history: [{ ts: new Date().toISOString(), text: tr('created', 'dibuat') }],
          }),
        { en: `Expense "${f.name}" recorded: ${money(amount)}`, id: `Pengeluaran "${f.name}" dicatat: ${money(amount)}` },
      );
    }
    setBusy(false);
    setF(blank);
    toast(
      willBeOver ? tr('Saved — warning: spending now exceeds the approved budget', 'Tersimpan — peringatan: pengeluaran melebihi anggaran disetujui') : tr('Expense saved', 'Pengeluaran tersimpan'),
      willBeOver ? 'terra' : 'teal',
    );
  };

  const editing = f.id ? p.expenses.find((x) => x.id === f.id) : undefined;
  const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="grid g3">
        <Stat label={tr('Budget Ceiling', 'Plafon Anggaran')} value={<span style={{ fontSize: 18 }}>{b.ceiling != null ? money(b.ceiling) : tr('Not Set', 'Belum Ditetapkan')}</span>} />
        <Stat label="Proposed Budget" value={<span style={{ fontSize: 18 }}>{money(b.proposed)}</span>} />
        <Stat label="Approved Budget" value={<span style={{ fontSize: 18 }}>{b.isApproved ? money(b.approved) : tr('Pending Approval', 'Belum Disetujui')}</span>} />
        <Stat label={tr('Committed Cost', 'Komitmen Biaya')} value={<span style={{ fontSize: 18 }}>{b.committed != null ? money(b.committed) : tr('Not Recorded / NEEDS_CONFIRMATION', 'Belum Dicatat / NEEDS_CONFIRMATION')}</span>} />
        <Stat label="Actual Expenditure" value={<span style={{ fontSize: 18 }}>{money(b.actual)}</span>} />
        <Stat
          label={tr('Remaining Approved Budget', 'Sisa Anggaran Disetujui')}
          value={
            <span style={{ fontSize: 18 }} className={b.remainingApproved != null && b.remainingApproved < 0 ? 'terra' : ''}>
              {b.remainingApproved != null ? money(b.remainingApproved) : tr('Pending Approval', 'Belum Disetujui')}
            </span>
          }
          sub={<Badge tone={budgetTone(b.status)}>{`${pct(b.utilization)} · ${budgetStatusLabel(b.status, tr)}`}</Badge>}
        />
      </div>
      {b.status === 'over' && <Alerts errors={[tr('Spending exceeds the Approved Budget. You can still record expenses.', 'Pengeluaran melebihi Approved Budget. Anda tetap dapat mencatat pengeluaran.')]} />}
      {b.status === 'warning' && <Alerts tone="mustard" errors={[tr('Budget usage has reached the 80% warning threshold.', 'Penggunaan anggaran mencapai ambang peringatan 80%.')]} />}
      <Card title={tr('Budget by Category', 'Anggaran per Kategori')}>
        <div className="table-wrap">
          <table className="table">
          <thead>
            <tr>
              <th>{tr('Category', 'Kategori')}</th>
              <th className="num">{tr('Planned (proposal)', 'Rencana (proposal)')}</th>
              <th className="num">{tr('Actual', 'Realisasi')}</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.category}>
                <td>{c.category}</td>
                <td className="num">{money(c.planned)}</td>
                <td className="num" style={c.actual > c.planned ? { color: 'var(--terra)' } : undefined}>
                  {money(c.actual)}
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={tr('Recorded Expenses', 'Pengeluaran Tercatat')}>
        {p.expenses.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr('Date', 'Tanggal')}</th>
                  <th>{tr('Expense', 'Pengeluaran')}</th>
                  <th>{tr('Category', 'Kategori')}</th>
                  <th className="num">{tr('Amount', 'Jumlah')}</th>
                  <th>Receipt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...p.expenses].sort((a, b2) => b2.date.localeCompare(a.date)).map((x) => (
                  <tr key={x.id}>
                    <td>{fmtDate(x.date, lang)}</td>
                    <td>
                      <b>{x.name}</b>
                      <div className="muted">{x.notes}</div>
                      {x.history.length > 1 && (
                        <details>
                          <summary className="muted">{tr('Edit history', 'Riwayat edit')} ({x.history.length - 1})</summary>
                          {x.history.map((h, i) => (
                            <div key={i}>
                              <small>
                                {fmtDateTime(h.ts, lang)} — {h.text}
                              </small>
                            </div>
                          ))}
                        </details>
                      )}
                    </td>
                    <td>{x.category}</td>
                    <td className="num">{money(x.amount)}</td>
                    <td>
                      <button className="btn ghost sm" onClick={() => state.receipts[x.receiptId] && openDataUrl(state.receipts[x.receiptId].data)}>
                        {x.receiptName || 'Receipt'}
                      </button>
                    </td>
                    <td>
                      {!ro && (
                        <button className="btn ghost sm" onClick={() => { setF({ id: x.id, name: x.name, category: x.category, amount: x.amount, date: x.date, notes: x.notes }); }}>
                          {tr('Edit', 'Edit')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{tr('No expenses recorded yet.', 'Belum ada pengeluaran.')}</p>
        )}
      </Card>
      {!ro && (
        <Card title={f.id ? tr('Edit Expense', 'Edit Pengeluaran') : tr('Add Expense', 'Tambah Pengeluaran')}>
          <div className="grid g3">
            <Field label={tr('Expense Name', 'Nama Pengeluaran')} required>
              <TextInput value={f.name} onChange={(v) => setF({ ...f, name: v })} />
            </Field>
            <Field label={tr('Expense Category', 'Kategori')} required>
              <Select
                value={f.category}
                onChange={(v) => setF({ ...f, category: v, customCategory: v === CUSTOM_CAT ? f.customCategory : '' })}
                placeholder={tr('Choose…', 'Pilih…')}
                options={[
                  ...cats.map((c) => ({ value: c.category, label: c.category })),
                  { value: CUSTOM_CAT, label: tr('+ Unexpected / New Category…', '+ Biaya Tidak Terduga / Kategori Baru…') },
                ]}
              />
              {f.category === CUSTOM_CAT && (
                <TextInput
                  value={f.customCategory || ''}
                  onChange={(v) => setF({ ...f, customCategory: v })}
                  placeholder={tr('e.g. Unexpected Cost, Extra Transport…', 'cth. Biaya Tidak Terduga, Transport Tambahan…')}
                />
              )}
            </Field>
            <Field label={tr('Amount (Rp)', 'Jumlah (Rp)')} required>
              <NumberInput min={0} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
            </Field>
            <Field label={tr('Expense Date', 'Tanggal')} required>
              <TextInput type="date" value={f.date} onChange={(v) => setF({ ...f, date: v })} />
            </Field>
            <Field label={tr('Description / Notes', 'Deskripsi / Catatan')}>
              <TextInput value={f.notes} onChange={(v) => setF({ ...f, notes: v })} />
            </Field>
            <Field label={tr('Receipt Attachment', 'Lampiran Receipt')} required={!editing} hint={editing ? tr('Leave empty to keep the current receipt', 'Kosongkan untuk mempertahankan receipt saat ini') : 'JPG, PNG, PDF · max 4 MB'}>
              <input className="input" type="file" accept="image/*,application/pdf" onChange={(e) => setF({ ...f, file: e.target.files?.[0] })} />
            </Field>
          </div>
          <Alerts errors={errors} />
          <div className="row gap" style={{ marginTop: 12 }}>
            <button className="btn accent" disabled={busy} onClick={save}>
              {f.id ? tr('Save Changes', 'Simpan Perubahan') : tr('Add Expense', 'Tambah Pengeluaran')}
            </button>
            {f.id && (
              <button className="btn ghost" onClick={() => { setF(blank); setErrors([]); }}>
                {tr('Cancel', 'Batal')}
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ---------------- Progress Reports ---------------- */
export function ProgressReports({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const { docLang, dtr } = useDocT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const toast = useToast();
  const [selId, setSelId] = useState<string | undefined>(p.progressReports[0]?.id);
  const [showForm, setShowForm] = useState(p.progressReports.length === 0);
  const [mergeProposal, setMergeProposal] = useState(false);
  const [f, setF] = useState({ start: addDays(todayISO(), -6), end: todayISO(), highlights: '', challenges: '', nextSteps: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const sel = p.progressReports.find((r) => r.id === selId) || p.progressReports[0];

  const create = () => {
    const e: string[] = [];
    if (!f.start || !f.end || f.end < f.start) e.push(tr('Choose a valid reporting period', 'Pilih periode laporan yang valid'));
    if (!f.highlights.trim()) e.push(tr('Add progress highlights', 'Isi highlight progress'));
    if (!f.nextSteps.trim()) e.push(tr('Add next steps', 'Isi langkah selanjutnya'));
    setErrors(e);
    if (e.length) return;
    const id = uid();
    patch(
      (d) => {
        d.overallProgress = activityProgress(d);
        d.progressReports.unshift({
          id,
          createdAt: new Date().toISOString(),
          periodStart: f.start,
          periodEnd: f.end,
          highlights: f.highlights,
          challenges: f.challenges,
          nextSteps: f.nextSteps,
          snap: snapshotProgress({ ...d }),
          branding: freezeBrandingForArchive(state.settings.documentBranding),
        });
      },
      { en: `Progress report created (${f.start} – ${f.end})`, id: `Laporan progress dibuat (${f.start} – ${f.end})` },
    );
    setSelId(id);
    setShowForm(false);
    setF({ ...f, highlights: '', challenges: '', nextSteps: '' });
    toast(tr('Progress report created', 'Laporan progress dibuat'));
  };

  const delivSummary = deliverableCompletionSummary(p);
  const effMilestones = p.milestones.length ? p.milestones : p.proposal.milestones || [];
  const msDone = effMilestones.filter((m) => p.milestoneCompletion?.[m.id]?.completed).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      {/* 1. Saved Reports FIRST so existing reports are immediately visible */}
      <Card
        title={tr('Saved Progress Reports', 'Laporan Progress Tersimpan')}
        desc={
          p.progressReports.length
            ? tr('Select a saved report below to view or export, or create a new update.', 'Pilih laporan tersimpan di bawah untuk melihat atau ekspor, atau buat laporan baru.')
            : tr('No progress report yet. Create your first progress report below.', 'Belum ada laporan progress. Buat laporan pertama Anda di bawah.')
        }
        actions={
          !ro && (
            <button type="button" className="btn accent sm" onClick={() => setShowForm((v) => !v)}>
              {showForm ? tr('Hide Form', 'Tutup Form') : `+ ${tr('New Progress Report', 'Buat Laporan Baru')}`}
            </button>
          )
        }
      >
        {p.progressReports.length > 0 && (
          <div className="row between wrap gap">
            <div className="row gap wrap">
              {p.progressReports.map((r) => (
                <button key={r.id} className={`btn ${r.id === sel?.id ? '' : 'ghost'} sm`} onClick={() => setSelId(r.id)}>
                  {fmtDate(r.periodStart, lang)} – {fmtDate(r.periodEnd, lang)}
                </button>
              ))}
            </div>
            <div className="tabs" style={{ margin: 0 }}>
              <a
                href="#/"
                className={!mergeProposal ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  setMergeProposal(false);
                }}
              >
                {tr('Report Only', 'Hanya Laporan')}
              </a>
              <a
                href="#/"
                className={mergeProposal ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  setMergeProposal(true);
                }}
              >
                {tr('Merge with Proposal', 'Gabung Proposal')}
              </a>
            </div>
          </div>
        )}
      </Card>

      {/* 2. Preview of selected saved report */}
      {sel && (
        <DocView
          presentation
          doc={progressDoc(p, sel, dtr, docLang, {
            includeProposal: mergeProposal,
            media: state.receipts,
            storyboards: (state.storyboards || []).filter((sb) => sb.projectId === p.id),
          })}
          brandingOverride={sel.branding}
          onBrandingChange={(next) =>
            patch((d) => {
              const target = d.progressReports.find((r) => r.id === sel.id);
              if (target) target.branding = next;
            })
          }
        />
      )}

      {/* 3. New Progress Report form BELOW saved reports */}
      {!ro && showForm && (
        <Card title={tr('New Progress Report', 'Laporan Progress Baru')} desc={tr('Figures are captured from the current project data when you create the report.', 'Angka diambil dari data proyek saat laporan dibuat.')}>
          <div className="grid g2">
            <Field label={tr('Period start', 'Awal periode')} required>
              <TextInput type="date" value={f.start} onChange={(v) => setF({ ...f, start: v })} />
            </Field>
            <Field label={tr('Period end', 'Akhir periode')} required>
              <div className="row gap">
                <TextInput type="date" value={f.end} min={f.start} onChange={(v) => setF({ ...f, end: v })} />
                <button className="btn ghost sm" type="button" onClick={() => setF({ ...f, end: addDays(f.start, 6) })}>
                  {tr('Weekly', 'Mingguan')}
                </button>
              </div>
            </Field>
            <Field label="Progress Highlights" required>
              <TextArea rows={3} value={f.highlights} onChange={(v) => setF({ ...f, highlights: v })} aiContext="progress_highlights" />
            </Field>
            <Field label="Challenges & Issues">
              <TextArea rows={3} value={f.challenges} onChange={(v) => setF({ ...f, challenges: v })} aiContext="challenges_issues" />
            </Field>
            <Field label="Next Steps" required className="span2">
              <TextArea rows={3} value={f.nextSteps} onChange={(v) => setF({ ...f, nextSteps: v })} aiContext="recommendations" />
            </Field>
          </div>
          <Alerts errors={errors} />
          <div className="row gap" style={{ marginTop: 10 }}>
            <button className="btn accent" onClick={create}>
              {tr('Create Report', 'Buat Laporan')}
            </button>
            {p.progressReports.length > 0 && (
              <button type="button" className="btn ghost" onClick={() => setShowForm(false)}>
                {tr('Cancel', 'Batal')}
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
