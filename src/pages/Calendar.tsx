import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { uid, useStore, useT, useWorkspace } from '../store';
import { Badge, Card, Empty, Field, PageHeader, Select, TextArea, TextInput, useToast } from '../ui';
import { IconPlus } from '../icons';
import { projectHome } from '../Shell';
import { isApproved, todayISO } from '../calc';
import { CalendarEvent } from '../types';
import { INDONESIA_HOLIDAYS, NATIONAL_HOLIDAY_DATES } from '../holidays-id';

type CalKind = 'milestone' | 'activity' | 'overdue' | 'project_start' | 'project_end' | 'custom' | 'holiday' | 'cuti';

interface CalItem {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  kind: CalKind;
  projectName?: string;
  projectTo?: string;
  pic?: string;
  time?: string;
  notes?: string;
  customId?: string;
}

function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function startOfWeekMon(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function addDaysDate(d: Date, n: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + n);
  return copy;
}

export function CalendarPage() {
  const { update } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const toast = useToast();

  const today = todayISO();
  const [view, setView] = useState<'month' | 'week'>('month');
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | CalKind>('all');

  // Add custom event modal
  const [addOpen, setAddOpen] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState(today);
  const [evTime, setEvTime] = useState('');
  const [evProjectId, setEvProjectId] = useState('');
  const [evNotes, setEvNotes] = useState('');

  // Collect all events from workspace projects + custom calendar events
  const allItems = useMemo<CalItem[]>(() => {
    const items: CalItem[] = [];

    ws.projects.forEach((p) => {
      const to = projectHome(p);
      const approved = isApproved(p);
      const startD = (approved ? p.startDate : p.proposal.startDate) || p.proposal.startDate;
      const endD = (approved ? p.endDate : p.proposal.endDate) || p.proposal.endDate;

      if (startD) {
        items.push({
          id: `ps-${p.id}`,
          date: startD,
          title: `${tr('Start', 'Mulai')}: ${p.name}`,
          kind: 'project_start',
          projectName: p.name,
          projectTo: to,
          pic: p.owner,
        });
      }
      if (endD) {
        items.push({
          id: `pe-${p.id}`,
          date: endD,
          title: `${tr('Target End', 'Target Selesai')}: ${p.name}`,
          kind: 'project_end',
          projectName: p.name,
          projectTo: to,
          pic: p.owner,
        });
      }

      const milestones = approved && p.milestones.length ? p.milestones : p.proposal.milestones;
      milestones.forEach((m) => {
        if (!m.date) return;
        items.push({
          id: `ms-${p.id}-${m.id}`,
          date: m.date,
          title: m.name || 'Milestone',
          kind: 'milestone',
          projectName: p.name,
          projectTo: approved ? `/monitoring/${p.id}/milestones` : `/planning/${p.id}/proposal`,
        });
      });

      if (approved && p.activities.length) {
        p.activities.forEach((a) => {
          if (!a.dueDate) return;
          const isOver = a.status !== 'completed' && a.dueDate < today;
          items.push({
            id: `act-${p.id}-${a.id}`,
            date: a.dueDate,
            title: a.name || tr('Activity', 'Aktivitas'),
            kind: isOver ? 'overdue' : 'activity',
            projectName: p.name,
            projectTo: `/monitoring/${p.id}/activities`,
            pic: a.pic,
            notes: a.deliverable || undefined,
          });
        });
      } else {
        p.proposal.activities.forEach((a) => {
          if (!a.dueDate) return;
          items.push({
            id: `pact-${p.id}-${a.id}`,
            date: a.dueDate,
            title: a.name || tr('Planned Activity', 'Rencana Aktivitas'),
            kind: 'activity',
            projectName: p.name,
            projectTo: `/planning/${p.id}/proposal`,
            pic: a.pic,
            notes: a.deliverable || undefined,
          });
        });
      }
    });

    ws.calendarEvents.forEach((ev) => {
      const proj = ev.projectId ? ws.projects.find((p) => p.id === ev.projectId) : undefined;
      items.push({
        id: `cev-${ev.id}`,
        customId: ev.id,
        date: ev.date,
        title: ev.title,
        kind: 'custom',
        time: ev.time,
        notes: ev.notes,
        projectName: proj?.name,
        projectTo: proj ? projectHome(proj) : undefined,
      });
    });

    INDONESIA_HOLIDAYS.forEach((h) => {
      items.push({
        id: `idhol-${h.date}-${h.kind}`,
        date: h.date,
        title: lang === 'id' ? h.nameId : `${h.nameId} (${h.nameEn})`,
        kind: h.kind,
        notes: h.kind === 'holiday' ? tr('Indonesian National Holiday', 'Hari Libur Nasional Indonesia') : tr('Indonesian Joint Leave', 'Cuti Bersama Indonesia'),
      });
    });

    return items.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
  }, [ws.projects, ws.calendarEvents, today, tr, lang]);

  const filteredItems = useMemo(
    () => (kindFilter === 'all' ? allItems : allItems.filter((it) => it.kind === kindFilter)),
    [allItems, kindFilter],
  );

  const byDate = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    filteredItems.forEach((it) => {
      const arr = m.get(it.date);
      if (arr) arr.push(it);
      else m.set(it.date, [it]);
    });
    return m;
  }, [filteredItems]);

  // Compute grid days for Month or Week view
  const { gridDays, rangeStartISO, rangeEndISO, periodTitle } = useMemo(() => {
    const locale = lang === 'id' ? 'id-ID' : 'en-US';
    if (view === 'week') {
      const start = startOfWeekMon(cursor);
      const days = Array.from({ length: 7 }, (_, i) => addDaysDate(start, i));
      const end = days[6];
      const fmtShort = (d: Date) =>
        d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
      return {
        gridDays: days,
        rangeStartISO: toISO(start),
        rangeEndISO: toISO(end),
        periodTitle: `${fmtShort(start)} – ${fmtShort(end)} ${end.getFullYear()}`,
      };
    }

    const firstOfMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const lastOfMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const gridStart = startOfWeekMon(firstOfMonth);
    const totalDays = 42; // 6 full weeks
    const days = Array.from({ length: totalDays }, (_, i) => addDaysDate(gridStart, i));
    // Trim trailing 6th row if completely outside month
    const trimmed =
      days[35].getMonth() !== cursor.getMonth() ? days.slice(0, 35) : days;
    return {
      gridDays: trimmed,
      rangeStartISO: toISO(firstOfMonth),
      rangeEndISO: toISO(lastOfMonth),
      periodTitle: firstOfMonth.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
    };
  }, [cursor, view, lang]);

  // Events shown in the summary panel below the calendar
  const periodEvents = useMemo(() => {
    if (selectedDate) {
      return filteredItems.filter((it) => it.date === selectedDate);
    }
    return filteredItems.filter((it) => it.date >= rangeStartISO && it.date <= rangeEndISO);
  }, [filteredItems, selectedDate, rangeStartISO, rangeEndISO]);

  const stepPeriod = (dir: -1 | 1) => {
    setSelectedDate(null);
    setCursor((c) => {
      if (view === 'week') return addDaysDate(c, dir * 7);
      return new Date(c.getFullYear(), c.getMonth() + dir, 1);
    });
  };

  const goToday = () => {
    setSelectedDate(null);
    setCursor(new Date());
  };

  const openAddFor = (iso?: string) => {
    setEvTitle('');
    setEvDate(iso || selectedDate || today);
    setEvTime('');
    setEvProjectId('');
    setEvNotes('');
    setAddOpen(true);
  };

  const saveCustomEvent = () => {
    if (!evTitle.trim() || !evDate) {
      toast(tr('Event title and date are required', 'Judul dan tanggal event wajib diisi'), 'terra');
      return;
    }
    const item: CalendarEvent = {
      id: uid(),
      title: evTitle.trim(),
      date: evDate,
      time: evTime.trim() || undefined,
      notes: evNotes.trim() || undefined,
      projectId: evProjectId || undefined,
      companyId: ws.activeCompanyId || undefined,
      createdAt: new Date().toISOString(),
    };
    update((d) => {
      if (!d.calendarEvents) d.calendarEvents = [];
      d.calendarEvents.push(item);
    });
    setAddOpen(false);
    toast(tr('Event added to calendar', 'Event ditambahkan ke kalender'));
  };

  const deleteCustomEvent = (id: string, title: string) => {
    if (!confirm(tr(`Delete event "${title}"?`, `Hapus event "${title}"?`))) return;
    update((d) => {
      d.calendarEvents = (d.calendarEvents || []).filter((x) => x.id !== id);
    });
    toast(tr('Event deleted', 'Event dihapus'));
  };

  const kindLabel = (k: CalKind) => {
    switch (k) {
      case 'milestone':
        return 'Milestone';
      case 'activity':
        return tr('Activity Deadline', 'Tenggat Aktivitas');
      case 'overdue':
        return tr('Overdue', 'Terlambat');
      case 'project_start':
        return tr('Project Start', 'Mulai Proyek');
      case 'project_end':
        return tr('Project End', 'Target Selesai');
      case 'custom':
        return tr('Event', 'Event');
      case 'holiday':
        return tr('National Holiday', 'Libur Nasional');
      case 'cuti':
        return tr('Joint Leave', 'Cuti Bersama');
    }
  };

  const kindTone = (k: CalKind): 'sage' | 'terra' | 'mustard' | 'teal' | 'grey' => {
    switch (k) {
      case 'milestone':
        return 'sage';
      case 'overdue':
      case 'holiday':
        return 'terra';
      case 'activity':
      case 'cuti':
        return 'mustard';
      case 'custom':
        return 'teal';
      default:
        return 'grey';
    }
  };

  const weekdays =
    lang === 'id'
      ? ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const locale = lang === 'id' ? 'id-ID' : 'en-GB';
  const selectedFormatted = selectedDate
    ? parseISO(selectedDate).toLocaleDateString(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

  return (
    <div>
      <div className="crumb">
        CREATIVE WORKFLOW{ws.activeCompany ? ` / ${ws.activeCompany.name.toUpperCase()}` : ''} / CALENDAR
      </div>
      <PageHeader
        title={tr('Calendar', 'Kalender')}
        desc={tr(
          'Track project schedules, milestones, activity deadlines, and custom events in one calendar.',
          'Pantau jadwal proyek, milestone, tenggat aktivitas, dan event kustom dalam satu kalender.',
        )}
        actions={
          <button type="button" className="btn accent" onClick={() => openAddFor()}>
            <IconPlus /> {tr('Add Event', 'Tambah Event')}
          </button>
        }
      />

      <div className="stack" style={{ gap: 16 }}>
        {/* Calendar Card */}
        <Card>
          <div className="cal-toolbar">
            <div className="row gap wrap">
              <div className="cal-nav">
                <button type="button" className="btn ghost sm" onClick={() => stepPeriod(-1)} aria-label="Previous">
                  ‹
                </button>
                <button type="button" className="btn ghost sm" onClick={goToday}>
                  {tr('Today', 'Hari ini')}
                </button>
                <button type="button" className="btn ghost sm" onClick={() => stepPeriod(1)} aria-label="Next">
                  ›
                </button>
              </div>
              <h2 className="cal-title">{periodTitle}</h2>
            </div>

            <div className="row gap wrap">
              <div className="tabs" style={{ margin: 0 }}>
                <a
                  href="#/"
                  className={view === 'month' ? 'active' : ''}
                  onClick={(e) => {
                    e.preventDefault();
                    setSelectedDate(null);
                    setView('month');
                  }}
                >
                  {tr('Month', 'Bulan')}
                </a>
                <a
                  href="#/"
                  className={view === 'week' ? 'active' : ''}
                  onClick={(e) => {
                    e.preventDefault();
                    setSelectedDate(null);
                    setView('week');
                  }}
                >
                  {tr('Week', 'Minggu')}
                </a>
              </div>
            </div>
          </div>

          {/* Legend & quick filter */}
          <div className="cal-legend">
            {(
              [
                ['all', tr('All', 'Semua'), ''],
                ['milestone', 'Milestone', 'milestone'],
                ['activity', tr('Deadline', 'Tenggat'), 'activity'],
                ['overdue', tr('Overdue', 'Terlambat'), 'overdue'],
                ['project_start', tr('Project Start', 'Mulai'), 'project_start'],
                ['custom', tr('Custom Event', 'Event Kustom'), 'custom'],
                ['holiday', tr('National Holiday', 'Libur Nasional'), 'holiday'],
                ['cuti', tr('Joint Leave', 'Cuti Bersama'), 'cuti'],
              ] as const
            ).map(([k, lbl, dotCls]) => (
              <button
                key={k}
                type="button"
                className={`cal-filter-chip ${kindFilter === k ? 'on' : ''}`}
                onClick={() => setKindFilter(k)}
              >
                {dotCls && <i className={`cal-dot ${dotCls}`} />}
                <span>{lbl}</span>
              </button>
            ))}
          </div>

          {/* Weekday headers */}
          <div className="cal-weekdays">
            {weekdays.map((w, idx) => (
              <div key={w} className={`cal-wd ${idx === 6 ? 'sun' : ''}`}>
                {w}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className={`cal-grid ${view === 'week' ? 'week' : ''}`}>
            {gridDays.map((d) => {
              const iso = toISO(d);
              const inMonth = view === 'week' || d.getMonth() === cursor.getMonth();
              const isToday = iso === today;
              const isSel = iso === selectedDate;
              const isSun = d.getDay() === 0;
              const isNatHoliday = NATIONAL_HOLIDAY_DATES.has(iso);
              const isRedDay = isSun || isNatHoliday;
              const dayEvents = byDate.get(iso) || [];
              const maxVisible = view === 'week' ? 6 : 2;

              return (
                <button
                  key={iso}
                  type="button"
                  className={`cal-cell ${!inMonth ? 'out' : ''} ${isRedDay ? 'red-day' : ''} ${isToday ? 'today' : ''} ${isSel ? 'sel' : ''} ${dayEvents.length ? 'has-ev' : ''}`}
                  onClick={() => setSelectedDate((cur) => (cur === iso ? null : iso))}
                >
                  <div className="cal-cell-top">
                    <span className="cal-num">{d.getDate()}</span>
                    {dayEvents.length > 0 && (
                      <span className="cal-dots">
                        {dayEvents.slice(0, 4).map((ev) => (
                          <i key={ev.id} className={`cal-dot ${ev.kind}`} />
                        ))}
                      </span>
                    )}
                  </div>
                  <div className="cal-pills">
                    {dayEvents.slice(0, maxVisible).map((ev) => (
                      <span key={ev.id} className={`cal-pill ${ev.kind}`} title={ev.title}>
                        {ev.time ? `${ev.time} ` : ''}
                        {ev.title}
                      </span>
                    ))}
                    {dayEvents.length > maxVisible && (
                      <span className="cal-more">
                        +{dayEvents.length - maxVisible} {tr('more', 'lainnya')}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Events Summary List below the Calendar */}
        <Card
          title={
            selectedDate
              ? `${tr('Events on', 'Event pada')} ${selectedFormatted}`
              : view === 'week'
                ? `${tr('Events this week', 'Event minggu ini')} (${periodTitle})`
                : `${tr('Events in', 'Event di bulan')} ${periodTitle}`
          }
          desc={tr(
            `${periodEvents.length} scheduled item${periodEvents.length === 1 ? '' : 's'}`,
            `${periodEvents.length} jadwal tercatat`,
          )}
          actions={
            <div className="row gap">
              {selectedDate && (
                <>
                  <button type="button" className="btn ghost sm" onClick={() => openAddFor(selectedDate)}>
                    + {tr('Add on this date', 'Tambah di tanggal ini')}
                  </button>
                  <button type="button" className="btn ghost sm" onClick={() => setSelectedDate(null)}>
                    {view === 'week' ? tr('Show full week', 'Lihat 1 minggu') : tr('Show full month', 'Lihat 1 bulan')}
                  </button>
                </>
              )}
            </div>
          }
        >
          {periodEvents.length ? (
            <div className="cal-ev-list">
              {periodEvents.map((ev) => {
                const dt = parseISO(ev.date);
                const dayNum = String(dt.getDate()).padStart(2, '0');
                const monShort = dt.toLocaleDateString(locale, { month: 'short' }).toUpperCase();
                return (
                  <div className="cal-ev-row" key={ev.id}>
                    <div className={`cal-ev-date ${ev.date === today ? 'today' : ''}`}>
                      <b>{dayNum}</b>
                      <span>{monShort}</span>
                    </div>
                    <div className="cal-ev-body">
                      <div className="row gap wrap" style={{ gap: 8 }}>
                        <b style={{ fontSize: 13.5 }}>{ev.title}</b>
                        <Badge tone={kindTone(ev.kind)}>{kindLabel(ev.kind)}</Badge>
                        {ev.time && <span className="badge grey">{ev.time}</span>}
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                        {[
                          ev.projectName,
                          ev.pic ? `PIC: ${ev.pic}` : '',
                          ev.notes,
                        ]
                          .filter(Boolean)
                          .join(' · ') || tr('Workspace event', 'Event workspace')}
                      </div>
                    </div>
                    <div className="row gap" style={{ flex: 'none' }}>
                      {ev.projectTo && (
                        <Link to={ev.projectTo} className="btn ghost sm">
                          {tr('Open', 'Buka')}
                        </Link>
                      )}
                      {ev.customId && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ color: 'var(--terra)' }}
                          onClick={() => deleteCustomEvent(ev.customId!, ev.title)}
                        >
                          {tr('Delete', 'Hapus')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty
              title={
                selectedDate
                  ? tr('No events on this date', 'Tidak ada event di tanggal ini')
                  : view === 'week'
                    ? tr('No events this week', 'Tidak ada event di minggu ini')
                    : tr('No events this month', 'Tidak ada event di bulan ini')
              }
              desc={tr(
                'Project timelines, milestones, and activity deadlines appear here automatically. You can also add custom events.',
                'Jadwal proyek, milestone, dan tenggat aktivitas muncul otomatis di sini. Anda juga bisa menambahkan event kustom.',
              )}
              action={
                <button type="button" className="btn" onClick={() => openAddFor(selectedDate || undefined)}>
                  <IconPlus /> {tr('Add Event', 'Tambah Event')}
                </button>
              }
            />
          )}
        </Card>
      </div>

      {/* Add Custom Event Modal */}
      {addOpen &&
        createPortal(
          <div className="modal-bg" onClick={() => setAddOpen(false)}>
            <div className="modal" style={{ maxWidth: 520, padding: '20px 22px' }} onClick={(e) => e.stopPropagation()}>
              <div className="row between" style={{ marginBottom: 14 }}>
                <h3 style={{ margin: 0 }}>{tr('Add Calendar Event', 'Tambah Event Kalender')}</h3>
                <button type="button" className="btn ghost sm" onClick={() => setAddOpen(false)}>
                  ✕
                </button>
              </div>
              <div className="stack">
                <Field label={tr('Event Title', 'Judul Event')} required>
                  <TextInput
                    value={evTitle}
                    onChange={setEvTitle}
                    placeholder={tr('e.g. Client Pitching, Video Shoot, Review Meeting', 'cth. Pitching Klien, Shooting Video, Rapat Review')}
                  />
                </Field>
                <div className="grid2">
                  <Field label={tr('Date', 'Tanggal')} required>
                    <TextInput type="date" value={evDate} onChange={setEvDate} />
                  </Field>
                  <Field label={tr('Time (optional)', 'Jam (opsional)')}>
                    <TextInput type="time" value={evTime} onChange={setEvTime} />
                  </Field>
                </div>
                {ws.projects.length > 0 && (
                  <Field label={tr('Related Project (optional)', 'Proyek Terkait (opsional)')}>
                    <Select
                      value={evProjectId}
                      onChange={setEvProjectId}
                      placeholder={tr('— None —', '— Tidak ada —')}
                      options={ws.projects.map((p) => ({ value: p.id, label: p.name }))}
                    />
                  </Field>
                )}
                <Field label={tr('Notes (optional)', 'Catatan (opsional)')}>
                  <TextArea
                    rows={3}
                    value={evNotes}
                    onChange={setEvNotes}
                    placeholder={tr('Location, attendees, or agenda…', 'Lokasi, peserta, atau agenda…')}
                  />
                </Field>
                <div className="row gap" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                  <button type="button" className="btn ghost" onClick={() => setAddOpen(false)}>
                    {tr('Cancel', 'Batal')}
                  </button>
                  <button type="button" className="btn accent" onClick={saveCustomEvent}>
                    {tr('Save Event', 'Simpan Event')}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
