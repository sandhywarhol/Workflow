/**
 * ARAHKAN — Decision Management Service (Workflow Core Authority)
 *
 * Governance:
 * - Only explicit user confirmation (`actor.role === 'user'`) can approve or reject a decision.
 * - Approving a new decision automatically supersedes any prior approved decision while preserving full revision history.
 * - AI can never call approveDecision autonomously.
 */
import { createAuditEvent, uid } from './storage';
import type { ArahkanSession, DecisionStatus, StrategicDecision } from './types';

export function getApprovedDecision(session: ArahkanSession): StrategicDecision | undefined {
  return session.decisions.find((d) => d.status === 'approved');
}

export function proposeDecision(
  session: ArahkanSession,
  input: {
    strategyId: string;
    title?: string;
    rationale: string;
    owner: string;
    initialStatus?: 'proposed' | 'under_review';
  },
): ArahkanSession {
  const opt = session.strategy?.options.find((o) => o.id === input.strategyId);
  if (!opt) throw new Error(`Strategy option "${input.strategyId}" not found in session.`);
  const now = new Date().toISOString();
  const status: DecisionStatus = input.initialStatus ?? 'under_review';
  const related = (session.strategy?.options || []).filter((o) => o.id !== opt.id).map((o) => o.id);
  const decision: StrategicDecision = {
    id: uid(),
    title: input.title?.trim() || `Strategic Decision: ${opt.title}`,
    selectedStrategyId: opt.id,
    selectedStrategyTitle: opt.title,
    selectedInterventionType: opt.interventionType,
    status,
    rationale: input.rationale.trim() || opt.strategicRationale,
    owner: input.owner.trim() || 'TBD',
    supportingAnalysisSummary: session.analysis?.problemStatement || session.problemDescription,
    relatedAlternativeIds: related,
    revisionHistory: [
      {
        ts: now,
        fromStatus: 'proposed',
        toStatus: status,
        actor: input.owner.trim() || 'User',
        rationale: input.rationale.trim() || 'Submitted for decision review',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...session,
    status: session.status === 'approved' ? 'approved' : 'decision_review',
    currentStage: 'H_highlight',
    updatedAt: now,
    decisions: [decision, ...session.decisions],
    auditTrail: [
      createAuditEvent('H_highlight', 'user', `Decision proposal created for "${opt.title}" (status: ${status})`),
      ...session.auditTrail,
    ],
  };
}

export function approveDecision(
  session: ArahkanSession,
  decisionId: string,
  actor: { role: 'user'; owner: string },
  rationale: string,
): ArahkanSession {
  if (actor.role !== 'user' || !actor.owner.trim()) {
    throw new Error('Governance violation: only explicit user confirmation with a decision owner can approve a strategic decision.');
  }
  const target = session.decisions.find((d) => d.id === decisionId);
  if (!target) throw new Error(`Decision "${decisionId}" not found.`);
  const now = new Date().toISOString();
  const dateIso = now.slice(0, 10);
  const cleanRationale = rationale.trim() || target.rationale || 'Approved by user';

  const nextDecisions: StrategicDecision[] = session.decisions.map((d) => {
    if (d.id === decisionId) {
      return {
        ...d,
        status: 'approved',
        owner: actor.owner.trim(),
        rationale: cleanRationale,
        decisionDate: dateIso,
        updatedAt: now,
        revisionHistory: [
          ...d.revisionHistory,
          { ts: now, fromStatus: d.status, toStatus: 'approved', actor: actor.owner.trim(), rationale: cleanRationale },
        ],
      };
    }
    if (d.status === 'approved') {
      return {
        ...d,
        status: 'superseded',
        updatedAt: now,
        revisionHistory: [
          ...d.revisionHistory,
          {
            ts: now,
            fromStatus: 'approved',
            toStatus: 'superseded',
            actor: actor.owner.trim(),
            rationale: `Superseded by decision "${target.title}"`,
          },
        ],
      };
    }
    return d;
  });

  const nextStrategy = session.strategy
    ? {
        ...session.strategy,
        options: session.strategy.options.map((o) =>
          o.id === target.selectedStrategyId ? { ...o, status: 'confirmed' as const } : o,
        ),
      }
    : undefined;

  return {
    ...session,
    status: 'approved',
    currentStage: 'A_arrange',
    updatedAt: now,
    strategy: nextStrategy,
    decisions: nextDecisions,
    auditTrail: [
      createAuditEvent('A_arrange', 'user', `Decision "${target.title}" APPROVED by ${actor.owner.trim()}`),
      ...session.auditTrail,
    ],
  };
}

export function rejectDecision(
  session: ArahkanSession,
  decisionId: string,
  actor: { role: 'user'; owner: string },
  rationale: string,
): ArahkanSession {
  if (actor.role !== 'user' || !actor.owner.trim()) {
    throw new Error('Governance violation: only explicit user confirmation can reject a strategic decision.');
  }
  if (!rationale.trim()) {
    throw new Error('Rejection rationale is required.');
  }
  const target = session.decisions.find((d) => d.id === decisionId);
  if (!target) throw new Error(`Decision "${decisionId}" not found.`);
  const now = new Date().toISOString();

  const nextDecisions: StrategicDecision[] = session.decisions.map((d) =>
    d.id === decisionId
      ? {
          ...d,
          status: 'rejected',
          owner: actor.owner.trim(),
          rationale: rationale.trim(),
          decisionDate: now.slice(0, 10),
          updatedAt: now,
          revisionHistory: [
            ...d.revisionHistory,
            { ts: now, fromStatus: d.status, toStatus: 'rejected', actor: actor.owner.trim(), rationale: rationale.trim() },
          ],
        }
      : d,
  );

  const nextStrategy = session.strategy
    ? {
        ...session.strategy,
        options: session.strategy.options.map((o) =>
          o.id === target.selectedStrategyId ? { ...o, status: 'rejected' as const } : o,
        ),
      }
    : undefined;

  const stillHasApproved = nextDecisions.some((d) => d.status === 'approved');
  return {
    ...session,
    status: stillHasApproved ? 'approved' : 'decision_review',
    updatedAt: now,
    strategy: nextStrategy,
    decisions: nextDecisions,
    auditTrail: [
      createAuditEvent('H_highlight', 'user', `Decision "${target.title}" REJECTED by ${actor.owner.trim()}: ${rationale.trim()}`),
      ...session.auditTrail,
    ],
  };
}
