import { ActivityStatus, Decision, Lang, Priority, Status } from './types';

export const money = (n: number) => 'Rp ' + Math.round(n || 0).toLocaleString('id-ID');
export const pct = (n: number) => `${Math.round(n * 10) / 10}%`;
export const fmtDate = (iso: string | undefined, lang: Lang) => {
  if (!iso) return '—';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  return d.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtDateTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

type Tr = (en: string, id: string) => string;

export const statusLabel = (s: Status, tr: Tr) =>
  ({
    assessment: tr('Assessment', 'Assessment'),
    drafting: tr('Drafting Proposal', 'Menyusun Proposal'),
    in_review: tr('In Review', 'Dalam Review'),
    revision: tr('Needs Revision', 'Perlu Revisi'),
    rejected: tr('Rejected', 'Ditolak'),
    executing: tr('Executing', 'Berjalan'),
    completed: tr('Completed', 'Selesai'),
    cancelled: tr('Cancelled', 'Dibatalkan'),
  })[s];
export const statusTone = (s: Status) =>
  ({
    assessment: 'grey',
    drafting: 'grey',
    in_review: 'mustard',
    revision: 'terra',
    rejected: 'terra',
    executing: 'teal',
    completed: 'sage',
    cancelled: 'grey',
  })[s];
export const priorityLabel = (p: Priority, tr: Tr) =>
  ({ Low: tr('Low', 'Rendah'), Medium: tr('Medium', 'Sedang'), High: tr('High', 'Tinggi') })[p];
export const decisionLabel = (d: Decision, tr: Tr) =>
  ({
    Pending: tr('Pending', 'Menunggu'),
    Approved: tr('Approved', 'Disetujui'),
    Revision: tr('Revision', 'Revisi'),
    Rejected: tr('Rejected', 'Ditolak'),
  })[d];
export const activityStatusLabel = (s: ActivityStatus, tr: Tr) =>
  ({
    not_started: tr('Not Started', 'Belum Mulai'),
    in_progress: tr('In Progress', 'Berjalan'),
    completed: tr('Completed', 'Selesai'),
    on_hold: tr('On Hold', 'Ditahan'),
    cancelled: tr('Cancelled', 'Dibatalkan'),
    descoped: tr('Out of Scope', 'Dikeluarkan dari Scope'),
  })[s];
export const activityTone = (s: ActivityStatus) =>
  ({ not_started: 'grey', in_progress: 'teal', completed: 'sage', on_hold: 'mustard', cancelled: 'terra', descoped: 'grey' })[s];
export const healthLabel = (h: 'good' | 'attention' | 'risk', tr: Tr) =>
  ({ good: tr('On Track', 'Sesuai Rencana'), attention: tr('Needs Attention', 'Perlu Perhatian'), risk: tr('At Risk', 'Berisiko') })[h];
export const healthTone = (h: 'good' | 'attention' | 'risk') => ({ good: 'sage', attention: 'mustard', risk: 'terra' })[h];
export const budgetStatusLabel = (s: 'within' | 'warning' | 'over', tr: Tr) =>
  ({ within: tr('Within Budget', 'Sesuai Anggaran'), warning: tr('Budget Warning', 'Peringatan Anggaran'), over: tr('Over Budget', 'Melebihi Anggaran') })[s];
export const budgetTone = (s: 'within' | 'warning' | 'over') => ({ within: 'sage', warning: 'mustard', over: 'terra' })[s];
export const timelineLabel = (s: string, tr: Tr) =>
  (({
    on_schedule: tr('On Schedule', 'Sesuai Jadwal'),
    behind: tr('Behind Schedule', 'Terlambat dari Jadwal'),
    overdue: tr('Past End Date', 'Melewati Tanggal Akhir'),
    completed: tr('Completed', 'Selesai'),
    not_started: tr('Not Started Yet', 'Belum Dimulai'),
    unknown: '—',
  }) as Record<string, string>)[s];
export const kpiStatusLabel = (s: string, tr: Tr) =>
  (({
    achieved: tr('Achieved', 'Tercapai'),
    below: tr('Below Target', 'Di Bawah Target'),
    exceeded: tr('Exceeded Target', 'Melampaui Target'),
    not_measured: tr('Not Measured', 'Belum Diukur'),
  }) as Record<string, string>)[s];
export const kpiTone = (s: string) =>
  (({ achieved: 'teal', below: 'terra', exceeded: 'sage', not_measured: 'grey' }) as Record<string, string>)[s];
export const finalBudgetLabel = (s: 'under' | 'on' | 'over', tr: Tr) =>
  ({ under: tr('Under Budget', 'Di Bawah Anggaran'), on: tr('On Budget', 'Sesuai Anggaran'), over: tr('Over Budget', 'Melebihi Anggaran') })[s];
export const finalBudgetTone = (s: 'under' | 'on' | 'over') => ({ under: 'sage', on: 'teal', over: 'terra' })[s];
