import { KeyboardEvent, ReactNode, createContext, useCallback, useContext, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Direction } from './types';
import { uid, useStore, useT, useWorkspace } from './store';
import { CompanyLogo } from './components/CompanyLogo';
import { AiFieldContextKey } from './ai/prompts';
import { ImproveWithAiButton } from './ai/AiAssistant';

export const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ');

export function PageHeader({
  title,
  desc,
  actions,
  companyIdOverride,
  hideCompanyLogo,
}: {
  title: string;
  desc?: string;
  actions?: ReactNode;
  companyIdOverride?: string;
  hideCompanyLogo?: boolean;
}) {
  const ws = useWorkspace();
  const { state } = useStore();
  const resolvedCompany = companyIdOverride
    ? (state.companies || []).find((c) => c.id === companyIdOverride)
    : ws.activeCompany;
  const showLogo = !hideCompanyLogo && Boolean(resolvedCompany);

  return (
    <>
      <div className="crumb">
        CREATIVE WORKFLOW{resolvedCompany ? ` / ${resolvedCompany.name.toUpperCase()}` : ''} / {title.toUpperCase()}
      </div>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          {showLogo && resolvedCompany && (
            <CompanyLogo
              companyId={resolvedCompany.id}
              companyName={resolvedCompany.name}
              logoUpdatedAt={resolvedCompany.logo?.updatedAt}
              size="md"
              variant="square"
            />
          )}
          <div style={{ minWidth: 0 }}>
            <h1>{title}</h1>
            {desc && <p>{desc}</p>}
          </div>
        </div>
        {actions && <div className="row gap">{actions}</div>}
      </div>
    </>
  );
}

export function Card({
  title,
  desc,
  actions,
  children,
  className,
}: {
  title?: string;
  desc?: string;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h3>{title}</h3>}
            {desc && <p className="muted">{desc}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({
  label,
  required,
  hint,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx('field', className)}>
      <span className="field-label">
        {label}
        {required && <b className="req"> *</b>}
      </span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function TextInput(p: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  min?: string;
}) {
  return (
    <input
      className="input"
      type={p.type || 'text'}
      value={p.value}
      min={p.min}
      disabled={p.disabled}
      placeholder={p.placeholder}
      onChange={(e) => p.onChange(e.target.value)}
    />
  );
}
export function NumberInput(p: {
  value?: number;
  onChange: (v: number | undefined) => void;
  placeholder?: string;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <input
      className="input"
      type="number"
      value={p.value ?? ''}
      min={p.min}
      max={p.max}
      disabled={p.disabled}
      placeholder={p.placeholder}
      onChange={(e) => p.onChange(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  );
}
export function TextArea(p: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  aiContext?: AiFieldContextKey;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();

  const applyList = (kind: 'num' | 'bullet') => {
    const el = ref.current;
    if (!el || el.disabled) return;
    const val = p.value;
    const s = el.selectionStart ?? 0;
    const e = el.selectionEnd ?? s;

    // Expand selection to full lines
    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
    const nextNl = val.indexOf('\n', e);
    const lineEnd = nextNl === -1 ? val.length : nextNl;
    const block = val.slice(lineStart, lineEnd);
    const lines = block.split('\n');

    const numRe = /^\d+\.\s+/;
    const bulRe = /^[•\-*]\s+/;
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    const allNum = nonEmpty.length > 0 && nonEmpty.every((l) => numRe.test(l));
    const allBul = nonEmpty.length > 0 && nonEmpty.every((l) => bulRe.test(l));

    let idx = 1;
    const transformed = lines.map((l) => {
      if (!l.trim()) {
        // If single empty line, start the list right away
        if (lines.length === 1) return kind === 'num' ? '1. ' : '• ';
        return l;
      }
      const clean = l.trim().replace(numRe, '').replace(bulRe, '');
      if (kind === 'num') return allNum ? clean : `${idx++}. ${clean}`;
      return allBul ? clean : `• ${clean}`;
    });

    const replaced = transformed.join('\n');
    const nextVal = val.slice(0, lineStart) + replaced + val.slice(lineEnd);
    p.onChange(nextVal);
    requestAnimationFrame(() => {
      el.focus();
      if (lines.length === 1 && !block.trim()) {
        const pos = lineStart + replaced.length;
        el.setSelectionRange(pos, pos);
      } else {
        el.setSelectionRange(lineStart, lineStart + replaced.length);
      }
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey) return;
    const el = ref.current;
    if (!el) return;
    const pos = el.selectionStart ?? 0;
    if (pos !== (el.selectionEnd ?? pos)) return;
    const val = p.value;
    const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
    const curLine = val.slice(lineStart, pos);

    const numMatch = curLine.match(/^(\d+)\.\s+(.*)$/);
    const bulMatch = curLine.match(/^([•\-*])\s+(.*)$/);
    if (!numMatch && !bulMatch) return;

    e.preventDefault();
    if (numMatch) {
      if (!numMatch[2].trim()) {
        // Empty numbered item -> exit list
        const nextVal = val.slice(0, lineStart) + val.slice(pos);
        p.onChange(nextVal);
        requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
      } else {
        const insert = `\n${Number(numMatch[1]) + 1}. `;
        const nextVal = val.slice(0, pos) + insert + val.slice(pos);
        p.onChange(nextVal);
        requestAnimationFrame(() => el.setSelectionRange(pos + insert.length, pos + insert.length));
      }
    } else if (bulMatch) {
      if (!bulMatch[2].trim()) {
        const nextVal = val.slice(0, lineStart) + val.slice(pos);
        p.onChange(nextVal);
        requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
      } else {
        const insert = `\n${bulMatch[1]} `;
        const nextVal = val.slice(0, pos) + insert + val.slice(pos);
        p.onChange(nextVal);
        requestAnimationFrame(() => el.setSelectionRange(pos + insert.length, pos + insert.length));
      }
    }
  };

  return (
    <div className="ta-wrap">
      <div className="ta-bar">
        <button
          type="button"
          className="ta-btn"
          title="Numbered list (1. 2. 3.)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => applyList('num')}
        >
          1. 2. 3.
        </button>
        <button
          type="button"
          className="ta-btn"
          title="Bullet list (•)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => applyList('bullet')}
        >
          • List
        </button>
        {p.aiContext && (
          <ImproveWithAiButton
            value={p.value}
            onReplace={p.onChange}
            fieldContext={p.aiContext}
            disabled={p.disabled}
            onToast={toast}
            getSelectionRange={() => {
              const el = ref.current;
              if (!el) return null;
              const start = el.selectionStart ?? 0;
              const end = el.selectionEnd ?? start;
              return end > start ? { start, end } : null;
            }}
          />
        )}
      </div>
      <textarea
        ref={ref}
        className="input"
        rows={p.rows || 4}
        disabled={p.disabled}
        value={p.value}
        placeholder={p.placeholder}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
export function Select<T extends string>(p: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  placeholder?: string;
}) {
  return (
    <select className="input" value={p.value} onChange={(e) => p.onChange(e.target.value as T)}>
      {p.placeholder && <option value="">{p.placeholder}</option>}
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Badge({ tone = 'grey', children }: { tone?: string; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export function ProgressBar({ value, tone = 'teal' }: { value: number; tone?: string }) {
  return (
    <div className="progress">
      <div className={`bar ${tone}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="stat">
      <span className="muted">{label}</span>
      <strong className={tone}>{value}</strong>
      {sub && <small className="muted">{sub}</small>}
    </div>
  );
}
export function Empty({ title, desc, action }: { title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {desc && <p className="muted">{desc}</p>}
      {action}
    </div>
  );
}
export function Alerts({ errors, tone = 'terra' }: { errors: string[]; tone?: string }) {
  if (!errors.length) return null;
  return (
    <div className={`alert ${tone}`} role="alert">
      <ul>
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </div>
  );
}
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="back">
      ← {children}
    </Link>
  );
}

/* Toasts */
const ToastCtx = createContext<(msg: string, tone?: string) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: string; msg: string; tone: string }[]>([]);
  const push = useCallback((msg: string, tone = 'teal') => {
    const id = uid();
    setItems((x) => [...x, { id, msg, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={`toast ${i.tone}`}>
            {i.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* KPI editor shared by Assessment & Proposal step 6 */
import { Kpi, KpiGroup } from './types';
const KPI_GROUP_LABELS: Record<KpiGroup, string> = {
  business: 'Business KPI',
  marketing: 'Marketing KPI',
  conversion: 'Conversion KPI',
  operational: 'Operational KPI',
  deliverable: 'Deliverable KPI',
};
export function KpiEditor({ kpis, onChange }: { kpis: Kpi[]; onChange: (k: Kpi[]) => void }) {
  const { tr } = useT();
  const set = (i: number, patch: Partial<Kpi>) => onChange(kpis.map((k, x) => (x === i ? { ...k, ...patch } : k)));
  return (
    <div className="stack">
      {kpis.map((k, i) => {
        const isDerived = k.status === 'derived' || k.authority === 'deterministic_calculation';
        const isConfirmed = k.status === 'confirmed' && !isDerived;
        const isProposed = !isConfirmed && !isDerived && (k.status === 'proposed' || k.authority === 'ai_recommended');
        const badgeTone = isConfirmed ? 'teal' : isDerived ? 'neutral' : isProposed ? 'mustard' : 'terra';
        const badgeText = isDerived
          ? k.category === 'production'
            ? 'Derived Metric (Schedule)'
            : 'Derived Metric (Calculated)'
          : isConfirmed
            ? 'Confirmed (User)'
            : isProposed
              ? 'Proposed (AI Recommended)'
              : 'Needs Confirmation';
        return (
          <div className="subcard" key={k.id}>
            <div className="row between wrap gap" style={{ marginBottom: 8 }}>
              <div className="row gap wrap" style={{ alignItems: 'center' }}>
                {k.kpiGroup && <Badge tone="teal">{KPI_GROUP_LABELS[k.kpiGroup]}</Badge>}
                {k.category && <Badge tone="neutral">{k.category.toUpperCase()}</Badge>}
                <Badge tone={badgeTone}>{badgeText}</Badge>
              </div>
              <div className="row gap">
                {!isConfirmed && k.target != null && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() =>
                      set(i, {
                        status: 'confirmed',
                        authority: 'user_confirmed',
                        confirmedAt: new Date().toISOString(),
                        editedBy: 'user',
                      })
                    }
                  >
                    ✓ {tr('Confirm Target', 'Konfirmasi Target')}
                  </button>
                )}
                <button type="button" className="btn ghost sm danger-text" onClick={() => onChange(kpis.filter((_, x) => x !== i))}>
                  {tr('Remove', 'Hapus')}
                </button>
              </div>
            </div>
            <div className="grid g4">
              <Field label={tr('KPI Name', 'Nama KPI')} required className="span2">
                <TextInput value={k.name} onChange={(v) => set(i, { name: v })} />
              </Field>
              <Field label={tr('Target Value', 'Nilai Target')} required>
                <NumberInput
                  value={k.target}
                  onChange={(v) =>
                    set(i, {
                      target: v,
                      status: v != null ? 'confirmed' : 'needs_confirmation',
                      authority: v != null ? 'user_confirmed' : 'needs_confirmation',
                      confirmedAt: v != null ? new Date().toISOString() : undefined,
                      editedBy: 'user',
                    })
                  }
                />
              </Field>
              <Field label={tr('Unit', 'Satuan')}>
                <TextInput value={k.unit} onChange={(v) => set(i, { unit: v })} placeholder="%, leads, Rp…" />
              </Field>
              <Field label={tr('Measurement Method', 'Metode Pengukuran')} className="span2">
                <TextInput value={k.method} onChange={(v) => set(i, { method: v })} />
              </Field>
              <Field label={tr('Data Source', 'Sumber Data')}>
                <TextInput value={k.dataSource || ''} onChange={(v) => set(i, { dataSource: v })} placeholder="POS / Platform Insights" />
              </Field>
              <Field label={tr('Better when', 'Lebih baik jika')}>
                <Select<Direction>
                  value={k.direction}
                  onChange={(v) => set(i, { direction: v })}
                  options={[
                    { value: 'higher', label: tr('Higher is better', 'Semakin tinggi semakin baik') },
                    { value: 'lower', label: tr('Lower is better', 'Semakin rendah semakin baik') },
                  ]}
                />
              </Field>
              <Field label={tr('Measurement Period', 'Periode Pengukuran')} className="span2">
                <TextInput value={k.period || ''} onChange={(v) => set(i, { period: v })} placeholder="14 hari / 30 hari" />
              </Field>
              <Field label="PIC" className="span2">
                <TextInput value={k.pic || ''} onChange={(v) => set(i, { pic: v })} placeholder="TBD" />
              </Field>
            </div>
            {k.rationale && !isConfirmed && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 6, fontStyle: 'italic' }}>
                {tr('AI Rationale', 'Alasan Usulan AI')}: {k.rationale}
              </div>
            )}
          </div>
        );
      })}
      <div>
        <button
          type="button"
          className="btn ghost"
          onClick={() =>
            onChange([
              ...kpis,
              {
                id: uid(),
                name: '',
                target: undefined,
                unit: '',
                method: '',
                dataSource: '',
                period: '',
                pic: 'TBD',
                direction: 'higher',
                status: 'needs_confirmation',
                authority: 'needs_confirmation',
              },
            ])
          }
        >
          + {tr('Add KPI', 'Tambah KPI')}
        </button>
      </div>
    </div>
  );
}

/* Timeline Gantt with date axis and gridlines */
export function Gantt({
  start,
  end,
  items,
  milestones = [],
}: {
  start: string;
  end: string;
  items: { label: string; start: string; due: string }[];
  milestones?: { name: string; date: string }[];
}) {
  const { lang } = useT();
  if (!start || !end || end < start) return <p className="muted">—</p>;
  const dayMs = 86400000;
  const t0 = new Date(start + 'T00:00:00').getTime();
  const t1 = new Date(end + 'T00:00:00').getTime();
  // Inclusive day span so single-day activities (e.g. 5 Dec - 5 Dec) occupy a full day slot
  const days = Math.max(1, Math.round((t1 - t0) / dayMs) + 1);
  const total = days * dayMs;
  const posStart = (d: string) => Math.max(0, Math.min(100, ((new Date(d + 'T00:00:00').getTime() - t0) / total) * 100));
  const posEnd = (d: string) => Math.max(0, Math.min(100, ((new Date(d + 'T00:00:00').getTime() - t0 + dayMs) / total) * 100));

  const spansYears = new Date(t0).getFullYear() !== new Date(t1).getFullYear();
  const fmtShort = (ms: number) =>
    new Date(ms).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      ...(spansYears ? { year: '2-digit' } : {}),
    });

  // Always at most 5 evenly spaced ticks (min 25% gap) so dates NEVER overlap even on very long timelines
  const ticks: { pct: number; label: string; align: 'left' | 'center' | 'right' }[] = [];
  if (days <= 5) {
    for (let i = 0; i < days; i++) {
      ticks.push({
        pct: days === 1 ? 0 : (i / (days - 1)) * 100,
        label: fmtShort(t0 + i * dayMs),
        align: i === 0 ? 'left' : i === days - 1 ? 'right' : 'center',
      });
    }
  } else {
    const count = 5;
    for (let i = 0; i < count; i++) {
      const frac = i / (count - 1);
      const dayIdx = Math.round(frac * (days - 1));
      ticks.push({
        pct: frac * 100,
        label: fmtShort(t0 + dayIdx * dayMs),
        align: i === 0 ? 'left' : i === count - 1 ? 'right' : 'center',
      });
    }
  }

  return (
    <div className="gantt">
      <div className="gantt-row gantt-head">
        <span className="gantt-head-lbl">Timeline</span>
        <div className="gantt-axis">
          {ticks.map((tk, i) => (
            <span
              key={i}
              className="gantt-tick"
              style={{
                left: `${tk.pct}%`,
                transform: tk.align === 'right' ? 'translateX(-100%)' : tk.align === 'center' ? 'translateX(-50%)' : 'none',
              }}
            >
              {tk.label}
            </span>
          ))}
        </div>
      </div>

      {items.map((it, i) => {
        const left = it.start ? posStart(it.start) : 0;
        const right = it.due ? posEnd(it.due) : left;
        const width = Math.max(3, right - left);
        return (
          <div className="gantt-row" key={i}>
            <span className="gantt-label" title={it.label}>
              {it.label || '—'}
            </span>
            <div className="gantt-track">
              {ticks.map((tk, ti) => (
                <i key={ti} className="gantt-gridline" style={{ left: `${tk.pct}%` }} />
              ))}
              {it.start && it.due && it.due >= it.start && (
                <div
                  className="gantt-bar"
                  title={`${it.label}: ${fmtShort(new Date(it.start + 'T00:00:00').getTime())} – ${fmtShort(new Date(it.due + 'T00:00:00').getTime())}`}
                  style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%` }}
                />
              )}
            </div>
          </div>
        );
      })}
      {milestones
        .filter((m) => m.date)
        .map((m, i) => (
          <div className="gantt-row" key={'m' + i}>
            <span className="gantt-label">◆ {m.name}</span>
            <div className="gantt-track">
              {ticks.map((tk, ti) => (
                <i key={ti} className="gantt-gridline" style={{ left: `${tk.pct}%` }} />
              ))}
              <div
                className="gantt-ms"
                title={`${m.name}: ${fmtShort(new Date(m.date + 'T00:00:00').getTime())}`}
                style={{ left: `${Math.min(98, posStart(m.date) + 100 / days / 2)}%` }}
              />
            </div>
          </div>
        ))}
    </div>
  );
}
