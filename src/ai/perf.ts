import { AgentId, AgentPerfMetrics } from '../types';

export interface PerfLogEntry extends AgentPerfMetrics {
  id: string;
  ts: string;
  label: string;
  agentId: AgentId;
  ok: boolean;
}

const STORAGE_KEY = 'cw_ai_perf_log_v1';

export function getPerfLog(): PerfLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Strictly isolate Workflow Agent telemetry: discard any legacy external agent entries
    const workflowOnly: PerfLogEntry[] = parsed
      .filter((e) => !e?.agentId || e.agentId === 'workflow')
      .map((e) => ({
        ...e,
        agentId: 'workflow' as const,
        ok: e.ok !== false,
      }));
    if (workflowOnly.length !== parsed.length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workflowOnly));
    }
    return workflowOnly;
  } catch {
    return [];
  }
}

export function recordPerfEntry(label: string, metrics: AgentPerfMetrics, agentId: AgentId = 'workflow', ok = true): void {
  try {
    const prev = getPerfLog();
    const entry: PerfLogEntry = {
      ...metrics,
      agentId: metrics.agentId || agentId,
      ok: metrics.ok ?? ok,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toISOString(),
      label: label.slice(0, 60),
    };
    const next = [entry, ...prev].slice(0, 60);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export interface AgentPerfSummary {
  totalRuns: number;
  successRate: number | null;
  errorRate: number | null;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  avgRagMs: number | null;
  lastResponseMs: number | null;
  lastRunAt: string | null;
}

export function summarizeAgentPerf(): AgentPerfSummary {
  const entries = getPerfLog();
  if (entries.length === 0) {
    return {
      totalRuns: 0,
      successRate: null,
      errorRate: null,
      avgTtftMs: null,
      avgTotalMs: null,
      avgRagMs: null,
      lastResponseMs: null,
      lastRunAt: null,
    };
  }
  const okEntries = entries.filter((e) => e.ok);
  const successRate = Math.round((okEntries.length / entries.length) * 100);
  const ttftVals = okEntries.map((e) => e.ttftMs).filter((n) => n > 0);
  const totalVals = okEntries.map((e) => e.totalMs).filter((n) => n > 0);
  const ragVals = okEntries.map((e) => e.ragMs).filter((n) => n > 0);
  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);

  return {
    totalRuns: entries.length,
    successRate,
    errorRate: 100 - successRate,
    avgTtftMs: avg(ttftVals),
    avgTotalMs: avg(totalVals),
    avgRagMs: avg(ragVals),
    lastResponseMs: okEntries[0]?.totalMs ?? null,
    lastRunAt: entries[0]?.ts ?? null,
  };
}

export function clearPerfLog(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function fmtMs(ms: number): string {
  if (!ms || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
