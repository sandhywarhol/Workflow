import { Project, Storyboard } from '../../types';
import {
  activityProgress,
  budgetOf,
  deliverableCompletionSummary,
  healthOf,
  isApproved,
  kpiStatus,
  proposalTotal,
  timelineStatus,
  todayISO,
} from '../../calc';
import { summarizeBudget } from './budget';
import { formatFactsBlock } from './facts';
import { runPreflight } from './preflight';
import type { ArahkanState } from '../arahkan/types';
import { getFinalApprovalSummary } from '../finalApproval/finalApprovalEngine';
import { buildVerifyResolveState } from '../verifyResolve/verifyResolveEngine';

export interface RetrievedReference {
  projectId: string;
  projectName: string;
  reason: string;
  summary: string;
  isCrossCompany?: boolean;
}

const STOPWORDS = new Set([
  // Indonesian & English function words / request verbs / pronouns
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'pada', 'akan', 'atau', 'bisa', 'adalah', 'dalam', 'oleh', 'agar', 'supaya',
  'saya', 'aku', 'kami', 'kita', 'anda', 'mereka', 'ini', 'itu', 'tersebut', 'sebuah', 'suatu', 'secara', 'sebagai',
  'buatkan', 'buat', 'tolong', 'mohon', 'bantu', 'susun', 'susunkan', 'bikinkan', 'create', 'make', 'help', 'please', 'build', 'draft', 'write',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about', 'your', 'our', 'can', 'will', 'how', 'what', 'need', 'want',
  // Generic planning, department, and broad business terms that must NOT trigger weak historical matches
  'proyek', 'project', 'projects', 'rencana', 'plan', 'planning', 'roadmap', 'eksekusi', 'execution', 'implementasi', 'implementation',
  'creative', 'kreatif', 'department', 'departemen', 'divisi', 'division', 'tim', 'team', 'kerja', 'work', 'workflow',
  'strategi', 'strategy', 'strategic', 'strategis', 'bisnis', 'business', 'perusahaan', 'company', 'organisasi', 'organization',
  'marketing', 'pemasaran', 'campaign', 'kampanye', 'program', 'konten', 'content', 'brand', 'branding', 'digital',
  'hari', 'day', 'days', 'minggu', 'week', 'weeks', 'bulan', 'month', 'months', 'tahun', 'year', 'years', 'kuartal', 'quarter',
  'target', 'goal', 'goals', 'tujuan', 'hasil', 'result', 'results', 'output', 'kpi', 'budget', 'anggaran', 'timeline', 'jadwal',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOPWORDS.has(w));
}

export function retrieveRelevantContext(
  instruction: string,
  projects: Project[],
  activeProjectId?: string,
  enabled = true,
  activeCompanyId?: string,
): RetrievedReference[] {
  if (!enabled || !projects.length) return [];

  const tokens = Array.from(new Set(tokenize(instruction)));
  const wantsHistory = /sebelumnya|terdahulu|lama|mirip|seperti|previous|similar|past|reference|referensi/i.test(instruction);
  const normalizedActiveCompany = typeof activeCompanyId === 'string' ? activeCompanyId.trim() : '';

  if (tokens.length === 0 && !wantsHistory) return [];

  const scored = projects
    .filter((p) => p.id !== activeProjectId)
    .map((p) => {
      const projCompany = typeof p.companyId === 'string' ? p.companyId.trim() : '';
      const isCrossCompany = Boolean(normalizedActiveCompany && projCompany && projCompany !== normalizedActiveCompany);
      const isSameCompany = !normalizedActiveCompany || projCompany === normalizedActiveCompany;

      // Never pull unrelated cross-company history unless the user explicitly asks for general/past reference
      if (isCrossCompany && !wantsHistory) {
        return { p, score: 0, matched: [] as string[], isCrossCompany, eligible: false };
      }
      // If a company is active and a project is unassigned, treat it as cross-company/general reference (not authoritative)
      const isUnassignedWhileCompanyActive = Boolean(normalizedActiveCompany && !projCompany);
      if (isUnassignedWhileCompanyActive && !wantsHistory) {
        return { p, score: 0, matched: [] as string[], isCrossCompany: true, eligible: false };
      }

      const hay = [
        p.name,
        p.department,
        p.description,
        p.assessment.background,
        p.assessment.objective,
        p.assessment.audience,
        p.proposal.approach,
        p.evaluation.lessons,
      ]
        .join(' ')
        .toLowerCase();

      const hayTokens = new Set(tokenize(hay));
      const matched = tokens.filter((t) => hayTokens.has(t));

      // Strict minimum relevance thresholds:
      // - Same-company projects require >= 2 meaningful domain keywords (or >= 1 if user explicitly asked for past references)
      // - Cross-company general references require explicit history request AND >= 3 meaningful domain keywords
      const minMatches = isCrossCompany || isUnassignedWhileCompanyActive ? 3 : wantsHistory ? 1 : 2;
      if (matched.length < minMatches) {
        return { p, score: 0, matched: [] as string[], isCrossCompany: isCrossCompany || isUnassignedWhileCompanyActive, eligible: false };
      }

      let score = matched.length * 3;
      if (isSameCompany) score += 2;
      if (wantsHistory && (p.proposal.approach || p.assessment.objective)) score += 2;
      if (p.status === 'completed') score += 1;

      return {
        p,
        score,
        matched: matched.slice(0, 4),
        isCrossCompany: isCrossCompany || isUnassignedWhileCompanyActive,
        eligible: true,
      };
    })
    .filter((x) => x.eligible && x.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  return scored.map(({ p, matched, isCrossCompany }) => {
    const budgetAmt = p.approvedBudget ?? proposalTotal(p.proposal);
    const refNames = p.proposal.activities
      .filter((a) => a.reference)
      .map((a) => a.name)
      .slice(0, 3);
    const header = isCrossCompany
      ? `General Cross-Company Reference (NOT active company facts — use only for high-level methodology inspiration): "${p.name}" (Dept: ${p.department}, Status: ${p.status})`
      : `Historical Project: "${p.name}" (Dept: ${p.department}, Status: ${p.status})`;
    const lines = [
      header,
      p.assessment.objective ? `- Objective: ${p.assessment.objective.slice(0, 180)}` : '',
      p.assessment.audience ? `- Audience: ${p.assessment.audience.slice(0, 140)}` : '',
      p.proposal.approach ? `- Strategic Approach: ${p.proposal.approach.slice(0, 220)}` : '',
      budgetAmt > 0 ? `- Historical Budget Reference (DO NOT copy as new budget): Rp ${budgetAmt.toLocaleString('id-ID')}` : '',
      p.evaluation.lessons ? `- Lessons Learned: ${p.evaluation.lessons.slice(0, 180)}` : '',
      refNames.length ? `- Work References on activities: ${refNames.join(', ')}` : '',
    ].filter(Boolean);

    return {
      projectId: p.id,
      projectName: p.name,
      isCrossCompany,
      reason: matched.length
        ? `${isCrossCompany ? 'General reference · ' : ''}Matched keywords: ${matched.join(', ')}`
        : 'Recent historical project reference',
      summary: lines.join('\n'),
    };
  });
}

export function detectTimelineGaps(p: Project, minGapCalendarDays = 3): string[] {
  const dated = (p.proposal.activities || [])
    .filter((a) => a.startDate && a.dueDate)
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const gaps: string[] = [];
  const daysBetween = (a: string, b: string) =>
    Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000);

  for (let i = 0; i < dated.length - 1; i++) {
    const cur = dated[i];
    const next = dated[i + 1];
    const diff = daysBetween(cur.dueDate, next.startDate) - 1;
    if (diff >= minGapCalendarDays) {
      gaps.push(
        `${diff} calendar days idle between "${cur.name}" (ends ${cur.dueDate}) and "${next.name}" (starts ${next.startDate})`,
      );
    }
  }
  const lastAct = dated[dated.length - 1];
  const publishOrEnd = p.proposal.keyDates?.publishDate || p.proposal.endDate;
  if (lastAct && publishOrEnd && publishOrEnd > lastAct.dueDate) {
    const diff = daysBetween(lastAct.dueDate, publishOrEnd) - 1;
    if (diff >= minGapCalendarDays) {
      gaps.push(
        `${diff} calendar days idle between last activity "${lastAct.name}" (ends ${lastAct.dueDate}) and target publish/end (${publishOrEnd})`,
      );
    }
  }
  return gaps;
}

export interface CompleteProjectContextOptions {
  storyboards?: Storyboard[];
  /** Include deterministic Preflight + Verify & Resolve + Final Approval summaries (default true) */
  includeValidation?: boolean;
  /** Language for validation summaries (default 'en') */
  lang?: 'en' | 'id';
  /** Soft character cap to prevent oversized prompts while keeping high-priority sections intact */
  maxChars?: number;
}

export interface CompleteProjectContextResult {
  projectId: string;
  projectName: string;
  originKind: 'arahkan' | 'workflow_agent' | 'manual';
  includedSections: string[];
  /** Sections whose verbose details were compressed to stay within maxChars (critical governance/KPI/risk/anchor/monitoring blocks are NEVER dropped) */
  truncatedSections: string[];
  charCount: number;
  text: string;
}

function detectProjectOriginKind(p: Project): 'arahkan' | 'workflow_agent' | 'manual' {
  if (p.arahkanRef?.sessionId) return 'arahkan';
  if (p.proposal?.facts) return 'workflow_agent';
  return 'manual';
}

function fmtIdr(n: number): string {
  return `Rp ${Math.round(n || 0).toLocaleString('id-ID')}`;
}

/**
 * Unified, Read-Only Complete Project Context Builder.
 *
 * Works identically for projects created via ARAHKAN, Workflow Agent, or manually by users,
 * as well as projects already in execution or completed.
 *
 * - NEVER mutates `p`.
 * - NEVER requires `proposal.facts`.
 * - Only includes data that actually exists in the project.
 * - Uses deterministic Workflow Core calculations (budget, progress, health, preflight, verify/resolve, final approval).
 */
export function buildCompleteProjectContext(
  p: Project,
  opts: CompleteProjectContextOptions = {},
): CompleteProjectContextResult {
  const lang = opts.lang || 'en';
  const includeValidation = opts.includeValidation !== false;
  const maxChars = opts.maxChars ?? 12000;

  const pr = p.proposal || ({ activities: [], milestones: [], budget: [], approach: '', rationale: '', startDate: '', endDate: '', completed: false } as Project['proposal']);
  const as = p.assessment || ({ background: '', problem: '', objective: '', audience: '', outcome: '', includedScope: '', excludedScope: '', kpis: [], completed: false } as Project['assessment']);
  const originKind = detectProjectOriginKind(p);
  const approved = isApproved(p);
  const includedSections: string[] = [];
  const blockEntries: Array<{ key: string; text: string; protected: boolean }> = [];
  const PROTECTED_KEYS = new Set([
    'identity',
    'arahkan_anchors',
    'kpis',
    'risks',
    'validation_governance',
    'monitoring',
  ]);

  const pushBlock = (key: string, lines: string[]) => {
    const clean = lines.filter((l) => Boolean(l && l.trim()));
    if (clean.length === 0) return;
    includedSections.push(key);
    blockEntries.push({
      key,
      text: clean.join('\n'),
      protected: PROTECTED_KEYS.has(key),
    });
  };

  // 1. Identity, Origin & Status
  pushBlock('identity', [
    `Active Project ID: ${p.id}`,
    `Name: ${p.name}`,
    `Origin: ${originKind} (${p.origin || 'self'}) | Department: ${p.department || '(not set)'} | Owner: ${p.owner || '(not set)'} | Project Lead: ${pr.facts?.projectLead || '(not set)'} | Priority: ${p.priority || 'Medium'} | Status: ${p.status} | Management Approved: ${approved ? 'YES' : 'NO'}`,
    p.description ? `Description: ${p.description}` : '',
    p.referenceBrief ? `Reference Brief: ${p.referenceBrief.slice(0, 320)}` : '',
  ]);

  // 2. ARAHKAN Strategic Origin & Protected Anchors (conditional)
  if (p.arahkanRef) {
    const lockedKpis = (as.kpis || [])
      .filter((k) => k.target != null && (k.status === 'confirmed' || k.authority === 'user_confirmed'))
      .map((k) => `${k.name}: ${k.target} ${k.unit || ''}`.trim());
    pushBlock('arahkan_anchors', [
      `[PROTECTED ARAHKAN STRATEGIC ANCHORS — DO NOT SILENTLY ALTER]`,
      `ARAHKAN Source: "${p.arahkanRef.sessionTitle}" (Session: ${p.arahkanRef.sessionId}, Decision: ${p.arahkanRef.approvedDecisionId}, Handed over: ${p.arahkanRef.handedOverAt})`,
      as.objective ? `Locked Strategic Objective: ${as.objective}` : '',
      lockedKpis.length ? `Locked Strategic KPI Targets: ${lockedKpis.join('; ')}` : '',
    ]);
  }

  // 3. Brief, Assessment & Audience
  const assessLines: string[] = [
    as.background ? `Background: ${as.background}` : '',
    as.problem ? `Problem: ${as.problem}` : '',
    as.objective ? `Objective: ${as.objective}` : 'Objective: (missing)',
    as.audience ? `Target Audience: ${as.audience}` : 'Target Audience: (missing)',
    as.outcome ? `Expected Outcome: ${as.outcome}` : '',
    as.includedScope ? `Scope Included: ${as.includedScope}` : '',
    as.excludedScope ? `Scope Excluded: ${as.excludedScope}` : '',
    as.swot && (as.swot.strengths || as.swot.weaknesses || as.swot.opportunities || as.swot.threats)
      ? `SWOT: S=${as.swot.strengths || '-'} | W=${as.swot.weaknesses || '-'} | O=${as.swot.opportunities || '-'} | T=${as.swot.threats || '-'}`
      : '',
  ];
  pushBlock('assessment', assessLines);

  // 4. Strategy & Structured Deliverables (independent of proposal.facts)
  const delivs = pr.deliverables || [];
  const stratLines: string[] = [
    pr.approach ? `Strategic Approach: ${pr.approach}` : 'Strategic Approach: (empty)',
    pr.rationale ? `Rationale: ${pr.rationale}` : '',
    delivs.length
      ? `Structured Deliverables (${delivs.length} types): ${delivs
          .map(
            (d) =>
              `${d.quantity}x ${d.name} (${d.format}${d.specs ? `, specs: ${d.specs} [${d.specsStatus || d.status || 'proposed'}]` : ''}, ch: ${d.channel || 'TBD'}, due: ${d.deadline || 'TBD'}, PIC: ${d.pic || 'TBD'})`,
          )
          .join('; ')}`
      : '',
  ];
  pushBlock('strategy_deliverables', stratLines);

  // 4b. Structured Creative Strategy Breakdown (Phase 5 — optional, coexists with proposal.approach)
  const cs = pr.creativeStrategy;
  if (cs) {
    const delivById = new Map((pr.deliverables || []).map((d) => [d.id, d.name]));
    const csLines: string[] = ['[STRUCTURED CREATIVE STRATEGY BREAKDOWN]'];
    if (cs.creativeConcept && (cs.creativeConcept.bigIdea || cs.creativeConcept.coreMessage || cs.creativeConcept.emotionalHook)) {
      const st = cs.creativeConcept.status || 'proposed';
      csLines.push(
        `Creative Concept [${st}]: Big Idea=${cs.creativeConcept.bigIdea || '-'} | Core Message=${cs.creativeConcept.coreMessage || '-'}${cs.creativeConcept.emotionalHook ? ` | Hook=${cs.creativeConcept.emotionalHook}` : ''}`,
      );
    }
    if (cs.creativeDirection && (cs.creativeDirection.visualTreatment || cs.creativeDirection.toneOfVoice || cs.creativeDirection.artDirectionNotes)) {
      const st = cs.creativeDirection.status || 'proposed';
      csLines.push(
        `Creative Direction [${st}]: Visual=${cs.creativeDirection.visualTreatment || '-'} | Tone=${cs.creativeDirection.toneOfVoice || '-'}${cs.creativeDirection.artDirectionNotes ? ` | Art Direction=${cs.creativeDirection.artDirectionNotes}` : ''}${cs.creativeDirection.referenceStyle ? ` | Style=${cs.creativeDirection.referenceStyle}` : ''}`,
      );
    }
    if (cs.contentStrategy && (cs.contentStrategy.channelRoles || cs.contentStrategy.publishingCadence || cs.contentStrategy.ctaAndConversion)) {
      const st = cs.contentStrategy.status || 'proposed';
      csLines.push(
        `Content Strategy [${st}]: Channels=${cs.contentStrategy.channelRoles || '-'}${cs.contentStrategy.publishingCadence ? ` | Cadence=${cs.contentStrategy.publishingCadence}` : ''}${cs.contentStrategy.ctaAndConversion ? ` | CTA=${cs.contentStrategy.ctaAndConversion}` : ''}${cs.contentStrategy.distributionPlan ? ` | Distribution=${cs.contentStrategy.distributionPlan}` : ''}`,
      );
    }
    if (cs.contentPillars && cs.contentPillars.length > 0) {
      csLines.push(
        `Content Pillars (${cs.contentPillars.length}): ${cs.contentPillars
          .map((pl) => {
            const linked = (pl.linkedDeliverableIds || []).map((id) => delivById.get(id) || `INVALID_ID:${id}`).join(', ');
            return `[${pl.id}/${pl.status || 'proposed'}] "${pl.name}" (Purpose: ${pl.purpose}; KeyMsg: ${pl.keyMessage}${pl.targetAudienceSegment ? `; Seg: ${pl.targetAudienceSegment}` : ''}${pl.channels?.length ? `; Ch: ${pl.channels.join('/')}` : ''}; Linked Deliverables: ${linked || 'NONE'})`;
          })
          .join(' ; ')}`,
      );
    }
    if (cs.productionRequirements) {
      const prq = cs.productionRequirements;
      const parts = [
        prq.equipment?.length ? `Equipment=${prq.equipment.join(', ')}` : '',
        prq.talents?.length ? `Talents=${prq.talents.join(', ')}` : '',
        prq.locations?.length ? `Locations=${prq.locations.join(', ')}` : '',
        prq.crewSummary ? `Crew=${prq.crewSummary}` : '',
        prq.shootDays != null ? `ShootDays=${prq.shootDays}` : '',
        prq.specialNotes ? `Notes=${prq.specialNotes}` : '',
      ].filter(Boolean);
      if (parts.length > 0) {
        csLines.push(`Production Requirements [${prq.status || 'proposed'}]: ${parts.join(' | ')}`);
      }
    }
    if (csLines.length > 1) pushBlock('creative_strategy', csLines);
  }

  // 5. Timeline, Activities, Milestones & Dependencies
  const acts = pr.activities || [];
  const actNameById = new Map(acts.map((a) => [a.id, a.name]));
  const miles = pr.milestones || [];
  const gaps = detectTimelineGaps(p);
  const structuredGaps = (pr.timelineGaps || []).map(
    (g) => `${g.afterActivity} → ${g.beforeActivity} (${g.startDate}..${g.endDate}, ${g.calendarDays}d, kind: ${g.kind || 'UNCLASSIFIED'}${g.reason ? `: ${g.reason}` : ''})`,
  );
  pushBlock('timeline_milestones', [
    `Timeline: ${pr.startDate || p.startDate || 'TBD'} to ${pr.endDate || p.endDate || 'TBD'} (${pr.scheduleStatus || 'proposed'})${pr.keyDates?.finalDelivery ? ` | Final Delivery: ${pr.keyDates.finalDelivery}` : ''}${pr.keyDates?.publishDate ? ` | Publish: ${pr.keyDates.publishDate}` : ''}`,
    acts.length
      ? `Planned Activities (${acts.length}): ${acts
          .map((a) => {
            const deps = (a.dependencies || []).map((id) => actNameById.get(id) || id).join(',');
            return `${a.name} (${a.startDate || '?'}→${a.dueDate || '?'}, ${a.scheduleStatus || 'proposed'}${a.isCritical ? ', CRITICAL' : ''}${deps ? `, deps: ${deps}` : ''}) [PIC: ${a.pic || 'TBD'}${a.picStatus ? ` (${a.picStatus})` : ''}]`;
          })
          .join('; ')}`
      : 'Planned Activities: (none)',
    miles.length
      ? `Milestones (${miles.length}): ${miles.map((m) => `${m.name} (${m.date || 'TBD'}, ${m.scheduleStatus || 'proposed'})`).join('; ')}`
      : '',
    structuredGaps.length
      ? `Timeline Gaps (classified): ${structuredGaps.join(' | ')}`
      : gaps.length
        ? `Detected Timeline Gaps: ${gaps.join(' | ')}`
        : '',
    pr.unconfirmedPics && pr.unconfirmedPics.length > 0
      ? `Unconfirmed PICs (${pr.unconfirmedPics.length}): ${pr.unconfirmedPics.map((u) => `${u.targetName} (${u.status}: ${u.currentPic})`).join('; ')}`
      : '',
  ]);

  // 6. Budget Hierarchy, Allocations & Expenses
  const bCalc = budgetOf(p);
  const bs = summarizeBudget(pr, { approved: p.approvedBudget, actual: bCalc.actual });
  const budgetItems = pr.budget || [];
  pushBlock('budget', [
    `Budget Summary: Known=${fmtIdr(bs.known)} | Estimated=${fmtIdr(bs.estimated)} | Proposed=${fmtIdr(bs.proposed)} | TBD Items=${bs.tbdCount} | Ceiling=${bs.ceiling !== undefined ? fmtIdr(bs.ceiling) : 'NOT PROVIDED'}${bs.proposedHeadroom !== undefined ? ` | Proposed Headroom=${fmtIdr(bs.proposedHeadroom)}` : ''} | Approved=${bs.approved !== undefined ? fmtIdr(bs.approved) : 'Pending Approval'}${p.committedCost != null ? ` | Committed=${fmtIdr(p.committedCost)}` : ''} | Actual=${fmtIdr(bCalc.actual)} | Remaining Approved=${bs.remainingApproved !== undefined ? fmtIdr(bs.remainingApproved) : 'Pending Approval'}`,
    budgetItems.length
      ? `Budget Allocations (${budgetItems.length}): ${budgetItems
          .map(
            (x) =>
              `[${x.costType || 'known'}/${x.status || 'proposed'}] ${x.category} (${x.description}): ${x.costType === 'tbd' ? 'TBD' : fmtIdr(x.amount)}${x.source ? ` (src: ${x.source})` : ''}`,
          )
          .join('; ')}`
      : 'Budget Allocations: (none)',
  ]);

  // 7. KPI Definitions, Targets, Baselines & Actual Performance
  const kpiList = (p.kpiTargets && p.kpiTargets.length > 0 ? p.kpiTargets : as.kpis) || [];
  if (kpiList.length > 0) {
    const kpiLines = kpiList.map((k) => {
      const res = p.kpiResults?.[k.id];
      const actualVal = res?.actual ?? k.actual;
      const statusEval = actualVal != null ? ` | Actual: ${actualVal} ${k.unit} (${kpiStatus(k, actualVal)})` : '';
      return `[${k.kpiGroup || k.category || 'general'}/${k.status || 'proposed'}] ${k.name}: Target=${k.target ?? 'NEEDS_CONFIRMATION'} ${k.unit || ''}, Baseline=${k.baseline || (k.baselineStatus === 'needs_confirmation' ? 'NEEDS_CONFIRMATION' : 'N/A')}, Period=${k.period || (k.measurementPeriodStatus === 'needs_confirmation' ? 'NEEDS_CONFIRMATION' : 'N/A')}${k.method ? `, Method=${k.method}` : ''}${statusEval}`;
    });
    pushBlock('kpis', [`KPIs (${kpiList.length}): ${kpiLines.join(' ; ')}`]);
  }

  // 8. Risks & Risk Register (conditional)
  const riskLines: string[] = [];
  if (pr.riskRegister && pr.riskRegister.length > 0) {
    riskLines.push(
      `Risk Register (${pr.riskRegister.length}): ${pr.riskRegister
        .map((r) => `[${r.probability}/${r.impact}/${r.status}] ${r.description} (Mitigation: ${r.mitigation || 'TBD'}, PIC: ${r.pic || 'TBD'})`)
        .join('; ')}`,
    );
  } else if (pr.risks && pr.risks.length > 0) {
    riskLines.push(`Risks (${pr.risks.length}): ${pr.risks.join('; ')}`);
  }
  pushBlock('risks', riskLines);

  // 9. Validation, Verify & Resolve, Final Approval & Management Approvals (Workflow Core deterministic)
  if (includeValidation) {
    try {
      const pf = runPreflight({
        projectName: p.name,
        projectOwner: p.owner,
        assessment: as,
        proposal: pr,
        referenceDate: pr.facts?.createdOn || todayISO(),
      });
      const failedChecks = pf.checks.filter((c) => c.status === 'fail');
      const warnChecks = pf.checks.filter((c) => c.status === 'warn');
      const vr = buildVerifyResolveState(p, lang);
      const fa = getFinalApprovalSummary(p);
      const latestApproval = (p.approvals || []).length > 0 ? p.approvals[p.approvals.length - 1] : undefined;

      pushBlock('validation_governance', [
        `Preflight Validation: ${pf.ready ? 'READY' : 'BLOCKED'} (FAIL=${failedChecks.length}, WARN=${warnChecks.length}, Clarifications=${pf.clarifications.length})`,
        failedChecks.length ? `Preflight FAIL Checks: ${failedChecks.map((c) => `${c.label}: ${c.detail.slice(0, 140)}`).join(' | ')}` : '',
        warnChecks.length ? `Preflight WARN Checks: ${warnChecks.map((c) => `${c.label}: ${c.detail.slice(0, 110)}`).join(' | ')}` : '',
        `Verify & Resolve Status: ${vr.totalActionable} actionable (${vr.mandatoryCount} mandatory, ${vr.progressPercent}% handled) — ${vr.groups.filter((g) => g.count > 0).map((g) => `${g.label.en}: ${g.count}`).join(', ') || 'All clear'}`,
        `Final Approval Status: ${fa.status.toUpperCase()}${fa.isFinal && pr.finalApproval?.finalizedBy ? ` (by ${pr.finalApproval.finalizedBy} at ${pr.finalApproval.finalizedAt})` : ''}${fa.postFinalChangedSections.length ? ` | Edited after Final: ${fa.postFinalChangedSections.join(', ')}` : ''}`,
        latestApproval
          ? `Management Approval: v${latestApproval.version} ${latestApproval.decision}${latestApproval.reviewer ? ` by ${latestApproval.reviewer}` : ''}${latestApproval.approvedBudget != null ? ` (Approved Budget: ${fmtIdr(latestApproval.approvedBudget)})` : ''}`
          : '',
      ]);
    } catch {
      // Never crash context assembly if a partial fixture has unexpected shape
    }
  }

  // 10. Monitoring & Execution Snapshot (conditional: only when executing/completed or monitoring data exists)
  const monActs = p.activities || [];
  const monExpenses = p.expenses || [];
  const monReports = p.progressReports || [];
  const hasMonitoringData =
    p.status === 'executing' ||
    p.status === 'completed' ||
    p.status === 'cancelled' ||
    monActs.length > 0 ||
    monExpenses.length > 0 ||
    monReports.length > 0 ||
    Boolean(p.closure);

  if (hasMonitoringData) {
    const prog = activityProgress(p);
    const hl = healthOf(p);
    const tl = timelineStatus(p);
    const delSum = deliverableCompletionSummary(p);
    const latestReport = monReports.length > 0 ? monReports[monReports.length - 1] : undefined;
    const completedActs = monActs.filter((a) => a.status === 'completed').length;
    const overdueActs = monActs.filter((a) => a.status !== 'completed' && a.status !== 'cancelled' && a.status !== 'descoped' && a.dueDate && a.dueDate < todayISO());

    const hlSummary = hl.reasons.length ? hl.reasons.map((r) => `${r.key}(${r.count})`).join(', ') : 'nominal';
    const delPct = delSum.totalTarget > 0 ? Math.round((delSum.totalCompleted / delSum.totalTarget) * 100) : 0;

    pushBlock('monitoring', [
      `[EXECUTION & MONITORING SNAPSHOT]`,
      `Progress: ${prog}% (${completedActs}/${monActs.length} activities done) | Health: ${hl.level.toUpperCase()} (${hlSummary}) | Timeline: ${tl}${delSum.totalTarget > 0 ? ` | Deliverables: ${delSum.totalCompleted}/${delSum.totalTarget} (${delPct}%)` : ''}`,
      monActs.length
        ? `Execution Activities: ${monActs.slice(0, 10).map((a) => `${a.name} [${a.status} ${a.progress}%, due ${a.dueDate || 'TBD'}, PIC: ${a.pic || 'TBD'}]`).join('; ')}${monActs.length > 10 ? ` (+${monActs.length - 10} more)` : ''}`
        : '',
      overdueActs.length
        ? `Overdue Activities (${overdueActs.length}): ${overdueActs.map((a) => `${a.name} (due ${a.dueDate}, ${a.progress}%)`).join('; ')}`
        : '',
      monExpenses.length
        ? `Recorded Expenses (${monExpenses.length}, total ${fmtIdr(bCalc.actual)}): ${monExpenses.slice(-5).map((e) => `${e.category}: ${fmtIdr(e.amount)} (${e.date})`).join('; ')}`
        : '',
      latestReport
        ? `Latest Progress Report (${latestReport.periodStart}..${latestReport.periodEnd}): Highlights=${latestReport.highlights || '-'} | Challenges=${latestReport.challenges || '-'} | Next=${latestReport.nextSteps || '-'}`
        : '',
      p.healthNote ? `Health Note: ${p.healthNote}` : '',
      p.closure
        ? `Project Closure: ${p.closure.status.toUpperCase()} on ${p.closure.date} (${p.closure.closureMode || 'standard'})${p.closure.note ? ` — ${p.closure.note}` : ''}`
        : '',
      p.evaluation && (p.evaluation.achievement || p.evaluation.lessons)
        ? `Evaluation (rating ${p.evaluation.rating || 0}/5): Achievement=${p.evaluation.achievement || '-'} | Lessons=${p.evaluation.lessons || '-'}`
        : '',
    ]);
  }

  // 11. Linked Storyboards (Phase 5: bounded read-only scene context — NO AI storyboard mutation)
  const linkedStoryboards = (opts.storyboards || []).filter((sb) => sb.projectId === p.id);
  if (linkedStoryboards.length > 0) {
    const delivById = new Map((pr.deliverables || []).map((d) => [d.id, d.name]));
    const sbLines: string[] = [
      `[LINKED STORYBOARDS — READ-ONLY CONTEXT (${linkedStoryboards.length} storyboard(s); do NOT invent camera/shot details not stored below)]`,
    ];
    let sbBudget = 1600;
    for (const sb of linkedStoryboards.slice(0, 3)) {
      const scenes = sb.scenes || [];
      const withVo = scenes.filter((s) => Boolean(s.voiceOver?.trim())).length;
      const withDesc = scenes.filter((s) => Boolean(s.description?.trim())).length;
      const withImg = scenes.filter((s) => Boolean(s.imageId || s.imageName)).length;
      const linkedDelivLabel = sb.deliverableId
        ? delivById.has(sb.deliverableId)
          ? `${delivById.get(sb.deliverableId)} (${sb.deliverableId})`
          : `MISSING_DELIVERABLE_ID:${sb.deliverableId}`
        : 'Unlinked (project-level)';
      const head = `Storyboard "${sb.title}" (id=${sb.id}, Linked Deliverable: ${linkedDelivLabel}, Scenes=${scenes.length}, Script/VO=${withVo}/${scenes.length}, Desc=${withDesc}/${scenes.length}, VisualFrame=${withImg}/${scenes.length})${sb.description ? ` — ${sb.description.slice(0, 140)}` : ''}`;
      sbLines.push(head);
      sbBudget -= head.length;
      let omitted = false;
      for (let i = 0; i < Math.min(scenes.length, 8); i++) {
        if (sbBudget <= 120) {
          sbLines.push(`  … (${scenes.length - i} more scene(s) omitted to respect context budget)`);
          omitted = true;
          break;
        }
        const sc = scenes[i];
        const tl = sc.timelineStart || sc.timelineEnd ? `${sc.timelineStart || '?'}–${sc.timelineEnd || '?'}` : `Scene ${i + 1}`;
        const vo = sc.voiceOver?.trim() ? `VO: "${sc.voiceOver.trim().slice(0, 90)}"` : 'VO: (empty)';
        const desc = sc.description?.trim() ? `Desc: "${sc.description.trim().slice(0, 110)}"` : 'Desc: (empty)';
        const frame = sc.imageId || sc.imageName ? `Frame: ${sc.imageName || 'attached'}` : 'Frame: none';
        const line = `  - [${tl}] ${vo} | ${desc} | ${frame}`;
        sbLines.push(line);
        sbBudget -= line.length;
      }
      if (!omitted && scenes.length > 8) {
        sbLines.push(`  … (${scenes.length - 8} more scene(s) omitted to respect context budget)`);
      }
    }
    if (linkedStoryboards.length > 3) {
      sbLines.push(`… (${linkedStoryboards.length - 3} additional linked storyboard(s) omitted to respect context budget)`);
    }
    pushBlock('storyboards', sbLines);
  }

  // 12. Versions & Recent History (bounded to last 5 entries)
  const versions = p.versions || [];
  const history = p.history || [];
  if (versions.length > 0 || history.length > 0) {
    pushBlock('history_versions', [
      versions.length
        ? `Proposal Versions: ${versions.map((v) => `v${v.version}${p.approvedVersionId === v.id ? ' (APPROVED)' : ''}`).join(', ')}`
        : '',
      history.length
        ? `Recent History (last ${Math.min(5, history.length)}): ${history
            .slice(-5)
            .map((h) => `[${h.ts.slice(0, 10)}] ${typeof h.text === 'string' ? h.text : h.text?.en || h.text?.id || ''}`)
            .join(' | ')}`
        : '',
    ]);
  }

  // 13. Structured Project Facts (when present — never required!)
  if (pr.facts) {
    const factsStr = formatFactsBlock(pr.facts).trim();
    if (factsStr) pushBlock('canonical_facts', [factsStr]);
  }

  // Priority-preserving size guard: NEVER silently drop protected blocks
  // (identity, arahan_anchors, kpis, risks, validation_governance, monitoring).
  // Compress lower-priority verbose detail blocks first and record explicit notice.
  const truncatedSections: string[] = [];
  const joinBlocks = () => blockEntries.map((b) => b.text).join('\n\n');
  let text = joinBlocks();

  if (text.length > maxChars) {
    // Compression order: lowest priority verbose blocks first
    const compressOrder = [
      'canonical_facts',
      'history_versions',
      'storyboards',
      'creative_strategy',
      'assessment',
      'strategy_deliverables',
      'timeline_milestones',
      'budget',
    ];
    for (const key of compressOrder) {
      if (text.length <= maxChars) break;
      const entry = blockEntries.find((b) => b.key === key && !b.protected);
      if (!entry || entry.text.length <= 260) continue;
      const excess = text.length - maxChars;
      const targetLen = Math.max(220, entry.text.length - excess - 120);
      if (targetLen < entry.text.length) {
        entry.text = `${entry.text.slice(0, targetLen).trimEnd()}… [${key} summarized to fit context budget]`;
        truncatedSections.push(key);
        text = joinBlocks();
      }
    }
    if (truncatedSections.length > 0) {
      text = `[Context Budget Notice: Compressed verbose sections (${truncatedSections.join(', ')}); all protected governance, approval, ARAHKAN anchor, KPI, risk, and monitoring blocks preserved in full.]\n\n${text}`;
    }
  }

  return {
    projectId: p.id,
    projectName: p.name,
    originKind,
    includedSections,
    truncatedSections,
    charCount: text.length,
    text,
  };
}

/** Backward-compatible alias returning the unified complete project context text */
export function summarizeActiveProject(p: Project, opts?: CompleteProjectContextOptions): string {
  return buildCompleteProjectContext(p, opts).text;
}

/* ==================== SAFE COMPANY-SCOPED PROJECT RESOLUTION ==================== */

export interface ProjectResolutionResult {
  status: 'resolved' | 'none' | 'ambiguous' | 'switch_confirmation_needed';
  project?: Project;
  /** Present when user explicitly referenced a different project while another project is active */
  matchedProject?: Project;
  source?: 'active_selection' | 'name_match';
  candidates: Project[];
  reason?: string;
}

function projectNameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOPWORDS.has(w));
}

/**
 * Safely resolves which project the user's instruction refers to within the active company.
 *
 * Strict safety rules:
 * 1. NEVER searches or resolves outside `activeCompanyId`.
 * 2. Prefers explicitly selected `activeProjectId`.
 * 3. Allows name-based matching within the active company when no project is selected.
 * 4. If multiple projects match ambiguously -> returns `ambiguous` so the agent asks the user to choose.
 * 5. If user names a DIFFERENT project while `activeProjectId` is already selected -> NEVER silently switches;
 *    returns `switch_confirmation_needed` so the agent asks or confirms first.
 */
export function resolveTargetProject(params: {
  instruction: string;
  projects: Project[];
  activeProjectId?: string;
  activeCompanyId?: string;
}): ProjectResolutionResult {
  const { instruction, projects, activeProjectId, activeCompanyId } = params;

  // Strictly scope candidate pool to the active company
  const scopedProjects = activeCompanyId
    ? projects.filter((p) => p.companyId === activeCompanyId)
    : projects;

  const activeRaw = activeProjectId ? projects.find((p) => p.id === activeProjectId) : undefined;
  const activeProject =
    activeRaw && (!activeCompanyId || !activeRaw.companyId || activeRaw.companyId === activeCompanyId)
      ? activeRaw
      : undefined;

  const instrLow = instruction.toLowerCase();
  const instrNorm = instrLow.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  // Score each in-company project for explicit name reference
  const scored: Array<{ project: Project; score: number }> = [];
  for (const proj of scopedProjects) {
    const fullName = proj.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (fullName.length >= 4 && instrNorm.includes(fullName)) {
      scored.push({ project: proj, score: 100 + fullName.length });
      continue;
    }
    const tokens = projectNameTokens(proj.name);
    if (tokens.length === 0) continue;
    const matchedTokens = tokens.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(instrLow));
    // Require >= 2 distinctive tokens, OR 1 highly distinctive token (>= 5 chars) when project name has only 1-2 tokens
    if (matchedTokens.length >= 2 || (matchedTokens.length === 1 && tokens.length <= 2 && matchedTokens[0].length >= 5)) {
      const ratio = matchedTokens.length / tokens.length;
      if (ratio >= 0.5 || matchedTokens.length >= 2) {
        scored.push({ project: proj, score: matchedTokens.length * 20 + Math.round(ratio * 10) });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    if (activeProject) {
      return {
        status: 'resolved',
        project: activeProject,
        source: 'active_selection',
        candidates: [activeProject],
      };
    }
    return { status: 'none', candidates: [] };
  }

  // Check for ambiguity (top 2 matches within close score margin and neither is an exact full-name match over the other)
  const top = scored[0];
  const closeMatches = scored.filter((s) => s.score >= top.score - 10);
  if (closeMatches.length > 1) {
    return {
      status: 'ambiguous',
      project: activeProject,
      candidates: closeMatches.map((s) => s.project),
      reason: 'Multiple projects in the active workspace match this reference.',
    };
  }

  const best = top.project;
  if (activeProject && best.id !== activeProject.id) {
    // NEVER silently switch project context
    return {
      status: 'switch_confirmation_needed',
      project: activeProject,
      matchedProject: best,
      candidates: [activeProject, best],
      reason: `Active project is "${activeProject.name}", but the message references "${best.name}".`,
    };
  }

  return {
    status: 'resolved',
    project: best,
    source: activeProject && best.id === activeProject.id ? 'active_selection' : 'name_match',
    candidates: [best],
  };
}

/**
 * Detects cross-project / portfolio-wide queries (e.g., "Proyek mana yang paling berisiko minggu ini?",
 * "Which project is most at risk?", "Ringkasan semua proyek aktif").
 */
export function isPortfolioCrossProjectQuery(instruction: string): boolean {
  return /\b(proyek\s+mana|project\s+is\s+(?:most|highest)|which\s+project|semua\s+proyek|seluruh\s+proyek|daftar\s+proyek|all\s+projects|portfolio\s+(?:status|risk|summary)|lintas\s+proyek|antar\s+proyek|paling\s+berisiko|most\s+at\s+risk|tertinggal|over\s*budget\s+mana)\b/i.test(
    instruction,
  );
}

/**
 * Detects queries referencing an ARAHKAN strategic session so Workflow Agent can read
 * the active company's latest ARAHKAN sessions without triggering ambiguous project errors.
 */
export function isArahkanContinuityQuery(instruction: string): boolean {
  return /\b(arahkan|sesi\s+strategis|strategic\s+session|dibahas\s+di\s+arahkan|hasil\s+arahkan|dari\s+arahkan)\b/i.test(
    instruction,
  );
}

/**
 * Builds a deterministic, strictly company-scoped portfolio snapshot of ALL projects
 * belonging to `activeCompanyId`, including computed budget overrun & schedule risk signals.
 * NEVER includes projects from any other company.
 */
export function buildActiveCompanyPortfolioSummary(
  projects: Project[],
  activeCompanyId?: string,
  lang: 'id' | 'en' = 'id',
): string {
  const normalizedCo = typeof activeCompanyId === 'string' ? activeCompanyId.trim() : '';
  const scoped = normalizedCo
    ? projects.filter((p) => p.companyId === normalizedCo)
    : projects;

  if (scoped.length === 0) {
    return lang === 'en'
      ? '[ACTIVE COMPANY PORTFOLIO]\nNo projects found for the active company.'
      : '[PORTOFOLIO PROYEK PERUSAHAAN AKTIF]\nBelum ada proyek pada perusahaan aktif.';
  }

  const today = todayISO();
  const rows = scoped.map((p) => {
    const bCalc = budgetOf(p);
    const approvedBudget = p.approvedBudget;
    const actualSpent = bCalc.actual;
    const proposedTotal = proposalTotal(p.proposal);
    const overBudget = approvedBudget != null && approvedBudget > 0 && actualSpent > approvedBudget;
    const overPct = overBudget && approvedBudget ? Math.round(((actualSpent - approvedBudget) / approvedBudget) * 100) : 0;

    const endDate = p.endDate || p.proposal?.endDate || '';
    const isPastEndDate = Boolean(endDate && endDate < today && p.status === 'executing');
    const overdueActivities = (p.activities || []).filter(
      (a) => a.dueDate && a.dueDate < today && a.status !== 'completed',
    );
    const progress = p.overallProgress ?? 0;

    const riskSignals: string[] = [];
    let riskScore = 0;
    if (overBudget) {
      riskScore += 45;
      riskSignals.push(
        lang === 'en'
          ? `OVER BUDGET: actual ${fmtIdr(actualSpent)} exceeds approved ${fmtIdr(approvedBudget!)} (+${overPct}%, +${fmtIdr(actualSpent - approvedBudget!)})`
          : `OVER BUDGET: realisasi ${fmtIdr(actualSpent)} melebihi approved budget ${fmtIdr(approvedBudget!)} (+${overPct}%, selisih +${fmtIdr(actualSpent - approvedBudget!)})`,
      );
    }
    if (isPastEndDate) {
      riskScore += 35;
      riskSignals.push(
        lang === 'en'
          ? `PAST DEADLINE: endDate ${endDate} < today (${today}) while still "${p.status}" (${progress}% progress)`
          : `MELEWATI TENGGAT: tanggal selesai ${endDate} sudah lewat dari hari ini (${today}) padahal status masih "${p.status}" (progres ${progress}%)`,
      );
    }
    if (overdueActivities.length > 0) {
      riskScore += 20;
      const names = overdueActivities.slice(0, 3).map((a) => `"${a.name}" (due ${a.dueDate}, ${a.progress ?? 0}%)`).join(', ');
      riskSignals.push(
        lang === 'en'
          ? `${overdueActivities.length} overdue activity(ies): ${names}`
          : `${overdueActivities.length} aktivitas terlambat: ${names}`,
      );
    }
    if (p.status === 'executing' && progress < 40 && (isPastEndDate || overdueActivities.length > 0)) {
      riskScore += 10;
    }
    if (p.status === 'drafting' && !p.approvedVersionId) {
      riskSignals.push(
        lang === 'en'
          ? 'Still in drafting (not yet approved)'
          : 'Masih berstatus draft (belum disetujui)',
      );
    }

    const riskLevel = riskScore >= 40 ? 'HIGH_RISK' : riskScore >= 20 ? 'MEDIUM_RISK' : 'LOW_RISK';
    return { p, approvedBudget, actualSpent, proposedTotal, endDate, progress, riskScore, riskLevel, riskSignals };
  });

  rows.sort((a, b) => b.riskScore - a.riskScore);

  const lines: string[] = [
    lang === 'en'
      ? `[ACTIVE COMPANY PORTFOLIO — ${scoped.length} project(s), strictly scoped to companyId="${normalizedCo || 'default'}"]`
      : `[PORTOFOLIO PROYEK PERUSAHAAN AKTIF — ${scoped.length} proyek, khusus companyId="${normalizedCo || 'default'}"]`,
  ];

  rows.forEach((r, idx) => {
    const budgetPart =
      r.approvedBudget != null
        ? `ApprovedBudget=${fmtIdr(r.approvedBudget)} | Actual=${fmtIdr(r.actualSpent)}`
        : `ProposedBudget=${fmtIdr(r.proposedTotal)} (Unapproved) | Actual=${fmtIdr(r.actualSpent)}`;
    const signalPart = r.riskSignals.length > 0 ? r.riskSignals.join('; ') : (lang === 'en' ? 'On track / no active risk flags' : 'Aman / tidak ada indikator risiko aktif');
    lines.push(
      `${idx + 1}. **${r.p.name}** [status=${r.p.status} | priority=${r.p.priority || 'Medium'} | progress=${r.progress}% | endDate=${r.endDate || 'N/A'} | ${budgetPart} | riskLevel=${r.riskLevel}]`,
    );
    lines.push(`   Data Risk Signals: ${signalPart}`);
  });

  return lines.join('\n');
}

/**
 * Builds a compact, strictly company-scoped summary of the active company's latest ARAHKAN
 * strategic session(s), preserving revised facts (e.g., budget cuts) and keeping every
 * assumption explicitly labeled `[Asumsi]`.
 */
export function buildActiveCompanyArahkanSummary(
  arahkanState: ArahkanState | null | undefined,
  activeCompanyId?: string,
  lang: 'id' | 'en' = 'id',
): string {
  if (!arahkanState || !Array.isArray(arahkanState.sessions) || arahkanState.sessions.length === 0) {
    return '';
  }
  const normalizedCo = typeof activeCompanyId === 'string' ? activeCompanyId.trim() : '';
  const scoped = normalizedCo
    ? arahkanState.sessions.filter((s) => s.companyId === normalizedCo && s.status !== 'archived')
    : arahkanState.sessions.filter((s) => s.status !== 'archived');

  if (scoped.length === 0) return '';

  const sorted = [...scoped].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const topSessions = sorted.slice(0, 3);

  const lines: string[] = [
    lang === 'en'
      ? `[ACTIVE COMPANY ARAHKAN SESSIONS — ${topSessions.length} latest session(s), strictly scoped to companyId="${normalizedCo || 'default'}"]`
      : `[SESI ARAHKAN PERUSAHAAN AKTIF — ${topSessions.length} sesi terbaru, khusus companyId="${normalizedCo || 'default'}"]`,
  ];

  for (const s of topSessions) {
    lines.push(`\n### ARAHKAN Session: "${s.title}" (ID: ${s.id} | Stage: ${s.currentStage} | Updated: ${s.updatedAt})`);
    lines.push(`Initial Brief: ${s.problemDescription}`);

    const confirmedFacts = (s.facts || []).filter((f) => f.kind === 'fact' || f.status === 'confirmed');
    if (confirmedFacts.length > 0) {
      lines.push(
        `Confirmed Facts: ${confirmedFacts.map((f) => `${f.label}: ${f.detail}`).join(' | ')}`,
      );
    }

    const observations = (s.facts || []).filter((f) => f.kind === 'observation');
    if (observations.length > 0) {
      lines.push(
        `Observations [Proposed]: ${observations.map((f) => `${f.label}: ${f.detail}`).join(' | ')}`,
      );
    }

    const assumptions = (s.facts || []).filter((f) => f.kind === 'assumption' || f.status === 'assumption');
    if (assumptions.length > 0) {
      lines.push(
        `Assumptions [Asumsi — WAJIB tetap diberi label Asumsi]: ${assumptions.map((f) => `[Asumsi] ${f.label}: ${f.detail}`).join(' | ')}`,
      );
    }

    const missing = (s.facts || []).filter((f) => f.kind === 'missing_info' || f.status === 'needs_confirmation');
    if (missing.length > 0) {
      lines.push(
        `Missing Information [Perlu Konfirmasi]: ${missing.map((f) => `${f.label}: ${f.detail}`).join(' | ')}`,
      );
    }

    if (s.analysis) {
      lines.push(`Situation Analysis Summary: ${s.analysis.situationSummary}`);
      if (s.analysis.campaignNecessityGate) {
        lines.push(
          `Campaign Necessity Gate: ${s.analysis.campaignNecessityGate.campaignNecessity} — ${s.analysis.campaignNecessityGate.decisionRationale}`,
        );
      }
      if (s.analysis.risks?.length) {
        lines.push(`Risks: ${s.analysis.risks.map((r) => `${r.item} (Mitigasi: ${r.mitigation})`).join(' | ')}`);
      }
    }

    if (s.strategy?.options?.length) {
      const rec = s.strategy.options.find((o) => o.tier === 'recommended') || s.strategy.options[0];
      lines.push(`Recommended Strategy [Proposed]: ${rec.title} — ${rec.positioningOrDirection}`);
    }

    if (s.workPlan) {
      lines.push(`Work Plan (${s.workPlan.approvalStatus}): ${s.workPlan.title} | Objective: ${s.workPlan.objective} | Budget: ${s.workPlan.budgetSummary}`);
    }

    const recentMsgs = (s.messages || []).slice(-4);
    if (recentMsgs.length > 0) {
      lines.push('Recent ARAHKAN Conversation (including any revisions/follow-ups):');
      for (const m of recentMsgs) {
        lines.push(`  - [${m.role}]: ${m.content.slice(0, 700)}`);
      }
    }
  }

  return lines.join('\n');
}
