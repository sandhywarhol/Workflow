import { addDays, budgetOf, todayISO } from './calc';
import { Lang, Project } from './types';

declare global {
  interface Window {
    desktopNotify?: {
      send: (title: string, body: string) => void;
    };
  }
}

export function sendNativeNotification(title: string, body: string) {
  if (window.desktopNotify) {
    window.desktopNotify.send(title, body);
    return;
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') {
      new Notification(title, { body });
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then((p) => {
        if (p === 'granted') new Notification(title, { body });
      });
    }
  }
}

export interface AlertItem {
  key: string;
  title: string;
  body: string;
}

export function collectDailyAlerts(projects: Project[], lang: Lang): AlertItem[] {
  const tr = (en: string, id: string) => (lang === 'en' ? en : id);
  const today = todayISO();
  const tomorrow = addDays(today, 1);
  const in3Days = addDays(today, 3);
  const items: AlertItem[] = [];

  for (const p of projects) {
    if (p.status === 'executing') {
      const overdue = p.activities.filter((a) => a.status !== 'completed' && a.dueDate && a.dueDate < today);
      if (overdue.length) {
        items.push({
          key: `${p.id}:overdue:${overdue.length}`,
          title: `${p.name} — ${tr('Overdue Activities', 'Aktivitas Terlambat')}`,
          body: tr(
            `${overdue.length} activit${overdue.length > 1 ? 'ies are' : 'y is'} past due (${overdue[0].name}).`,
            `${overdue.length} aktivitas melewati tenggat (${overdue[0].name}).`,
          ),
        });
      }

      const dueToday = p.activities.filter((a) => a.status !== 'completed' && a.dueDate === today);
      if (dueToday.length) {
        items.push({
          key: `${p.id}:today:${dueToday.length}`,
          title: `${p.name} — ${tr('Deadline Today', 'Deadline Hari Ini')}`,
          body: tr(
            `${dueToday.length} activit${dueToday.length > 1 ? 'ies are' : 'y is'} due today: ${dueToday.map((a) => a.name).join(', ')}.`,
            `${dueToday.length} aktivitas jatuh tempo hari ini: ${dueToday.map((a) => a.name).join(', ')}.`,
          ),
        });
      }

      const dueTomorrow = p.activities.filter((a) => a.status !== 'completed' && a.dueDate === tomorrow);
      if (dueTomorrow.length) {
        items.push({
          key: `${p.id}:tomorrow:${dueTomorrow.length}`,
          title: `${p.name} — ${tr('Deadline Tomorrow', 'Deadline Besok (H-1)')}`,
          body: tr(
            `Upcoming tomorrow: ${dueTomorrow.map((a) => a.name).join(', ')}.`,
            `Jatuh tempo besok: ${dueTomorrow.map((a) => a.name).join(', ')}.`,
          ),
        });
      }

      const soonMs = p.milestones.filter((m) => m.date && m.date >= today && m.date <= in3Days);
      if (soonMs.length) {
        items.push({
          key: `${p.id}:ms:${soonMs[0].id}`,
          title: `${p.name} — ${tr('Upcoming Milestone', 'Milestone Mendekat')}`,
          body: tr(
            `Milestone "${soonMs[0].name}" is on ${soonMs[0].date}.`,
            `Milestone "${soonMs[0].name}" jatuh pada ${soonMs[0].date}.`,
          ),
        });
      }

      const b = budgetOf(p);
      if (b.status === 'over') {
        items.push({
          key: `${p.id}:budget:over`,
          title: `${p.name} — ${tr('Over Budget', 'Melebihi Anggaran')}`,
          body: tr(
            `Actual spending has exceeded the approved budget (${Math.round(b.utilization)}%).`,
            `Pengeluaran aktual telah melebihi anggaran yang disetujui (${Math.round(b.utilization)}%).`,
          ),
        });
      } else if (b.status === 'warning') {
        items.push({
          key: `${p.id}:budget:warn`,
          title: `${p.name} — ${tr('Budget Warning', 'Peringatan Anggaran')}`,
          body: tr(
            `Budget usage has reached ${Math.round(b.utilization)}% of the approved budget.`,
            `Penggunaan anggaran telah mencapai ${Math.round(b.utilization)}% dari anggaran disetujui.`,
          ),
        });
      }
    } else if (p.status === 'revision') {
      items.push({
        key: `${p.id}:revision`,
        title: `${p.name} — ${tr('Revision Needed', 'Perlu Revisi Proposal')}`,
        body: tr('Management requested a revision for this proposal.', 'Manajemen meminta revisi untuk proposal ini.'),
      });
    }
  }

  return items;
}

export function runDailyNotificationCheck(projects: Project[], lang: Lang) {
  const today = todayISO();
  const storeKey = `cw-notified-${today}`;
  let sent: string[] = [];
  try {
    sent = JSON.parse(localStorage.getItem(storeKey) || '[]');
  } catch {
    sent = [];
  }
  const alerts = collectDailyAlerts(projects, lang).filter((a) => !sent.includes(a.key));
  if (!alerts.length) return;

  // Send up to 3 notifications at once; summarize if more
  if (alerts.length <= 3) {
    alerts.forEach((a) => sendNativeNotification(a.title, a.body));
  } else {
    const tr = (en: string, id: string) => (lang === 'en' ? en : id);
    sendNativeNotification(
      tr(`Creative Workflow — ${alerts.length} items need attention`, `Creative Workflow — ${alerts.length} hal perlu perhatian`),
      alerts
        .slice(0, 3)
        .map((a) => `• ${a.title}`)
        .join('\n'),
    );
  }

  try {
    localStorage.setItem(storeKey, JSON.stringify([...sent, ...alerts.map((a) => a.key)]));
  } catch {
    // ignore storage errors
  }
}
