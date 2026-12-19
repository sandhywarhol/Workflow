/**
 * ARAHKAN — Local-First IndexedDB Persistence & Session Lifecycle Management
 *
 * Uses a dedicated IndexedDB key (`creative-workflow-arahkan-v1`) via idb-keyval,
 * completely independent from `creative-workflow-state-v1` and `creative-workflow-company-knowledge-v1`.
 * Never seeds fabricated or demo sessions.
 */
import { get, set } from 'idb-keyval';
import type {
  ArahkanAuditEvent,
  ArahkanFactItem,
  ArahkanScopeSelection,
  ArahkanSession,
  ArahkanStage,
  ArahkanState,
  StrategicScopeCategory,
} from './types';

export const ARAHKAN_STORAGE_KEY = 'creative-workflow-arahkan-v1';

export const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

export function emptyArahkanState(): ArahkanState {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    sessions: [],
  };
}

export function normalizeArahkanState(raw: unknown): ArahkanState {
  const base = emptyArahkanState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<ArahkanState>;
  const sessions = Array.isArray(obj.sessions)
    ? obj.sessions.map((s) => ({
        ...s,
        messages: Array.isArray(s.messages) ? s.messages : [],
        guidedQuestions: Array.isArray(s.guidedQuestions) ? s.guidedQuestions : [],
        facts: Array.isArray(s.facts) ? s.facts : [],
        decisions: Array.isArray(s.decisions) ? s.decisions : [],
        handovers: Array.isArray(s.handovers) ? s.handovers : [],
        feedbackRefs: Array.isArray(s.feedbackRefs) ? s.feedbackRefs : [],
        sourceReferences: Array.isArray(s.sourceReferences) ? s.sourceReferences : [],
        conflicts: Array.isArray(s.conflicts) ? s.conflicts : [],
        auditTrail: Array.isArray(s.auditTrail) ? s.auditTrail : [],
      }))
    : [];
  return {
    schemaVersion: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    sessions,
  };
}

export async function loadArahkanState(): Promise<ArahkanState> {
  try {
    const raw = await get(ARAHKAN_STORAGE_KEY);
    return normalizeArahkanState(raw);
  } catch (err) {
    console.error('[ARAHKAN] Failed to load IndexedDB namespace:', err);
    return emptyArahkanState();
  }
}

export async function saveArahkanState(state: ArahkanState): Promise<{ ok: boolean; error?: string }> {
  try {
    const next: ArahkanState = {
      ...normalizeArahkanState(state),
      updatedAt: new Date().toISOString(),
    };
    await set(ARAHKAN_STORAGE_KEY, next);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'ARAHKAN persist failed');
    console.error('[ARAHKAN] Failed to persist IndexedDB namespace:', err);
    return { ok: false, error: msg };
  }
}

export function createAuditEvent(
  stage: ArahkanStage,
  actor: 'user' | 'agent' | 'system',
  text: string,
): ArahkanAuditEvent {
  return { id: uid(), ts: new Date().toISOString(), stage, actor, text };
}

export function createArahkanSession(input: {
  title: string;
  problemDescription: string;
  problemCategory?: StrategicScopeCategory;
  companyId?: string;
  brandId?: string;
  scope?: ArahkanScopeSelection;
  seededFacts?: ArahkanFactItem[];
}): ArahkanSession {
  const now = new Date().toISOString();
  const title = input.title.trim() || 'Untitled Strategic Session';
  const desc = input.problemDescription.trim();
  const initialFacts: ArahkanFactItem[] = [
    ...(desc
      ? [
          {
            id: uid(),
            kind: 'fact' as const,
            ledgerClass: 'VERIFIED_FACT' as const,
            label: 'Initial Problem Statement (User)',
            detail: desc,
            status: 'confirmed' as const,
            source: 'User Input',
            sourceRef: 'User Input',
            brandScope:
              input.scope && input.scope.mode !== 'entire_portfolio' && input.scope.selectedBrandNames.length
                ? input.scope.selectedBrandNames.join(', ')
                : 'Company-level',
            fromCompanyKnowledge: false,
            createdAt: now,
          },
        ]
      : []),
    ...(input.seededFacts || []),
  ];

  return {
    id: uid(),
    title,
    problemDescription: desc,
    problemCategory: input.problemCategory || 'Business Strategy',
    companyId: input.companyId || undefined,
    brandId: input.brandId || input.scope?.selectedBrandIds?.[0] || undefined,
    scope: input.scope,
    status: 'discovery',
    currentStage: 'A_audit',
    createdAt: now,
    updatedAt: now,
    messages: desc
      ? [
          {
            id: uid(),
            role: 'user',
            content: desc,
            ts: now,
            stage: 'A_audit',
          },
        ]
      : [],
    guidedQuestions: [],
    facts: initialFacts,
    decisions: [],
    handovers: [],
    feedbackRefs: [],
    sourceReferences: [],
    conflicts: [],
    auditTrail: [
      createAuditEvent(
        'A_audit',
        'user',
        `Strategic Assessment "${title}" created${input.scope ? ` (Scope: ${input.scope.mode}${input.scope.selectedBrandNames.length ? ` — ${input.scope.selectedBrandNames.join(', ')}` : ''})` : ''}`,
      ),
    ],
  };
}

export function archiveArahkanSession(session: ArahkanSession): ArahkanSession {
  const now = new Date().toISOString();
  return {
    ...session,
    status: 'archived',
    archivedAt: now,
    updatedAt: now,
    auditTrail: [createAuditEvent(session.currentStage, 'user', 'Session archived'), ...session.auditTrail],
  };
}

export function reopenArahkanSession(session: ArahkanSession): ArahkanSession {
  const now = new Date().toISOString();
  const restoredStatus = session.decisions.some((d) => d.status === 'approved')
    ? 'approved'
    : session.strategy
      ? 'decision_review'
      : session.analysis
        ? 'strategy_development'
        : 'discovery';
  return {
    ...session,
    status: restoredStatus,
    archivedAt: undefined,
    updatedAt: now,
    auditTrail: [
      createAuditEvent(session.currentStage, 'user', `Session reopened (status: ${restoredStatus})`),
      ...session.auditTrail,
    ],
  };
}
