import { Project } from '../../types';
import { budgetOf, isApproved, proposalTotal } from '../../calc';
import { summarizeBudget } from './budget';
import { formatFactsBlock } from './facts';

export interface RetrievedReference {
  projectId: string;
  projectName: string;
  reason: string;
  summary: string;
}

const STOPWORDS = new Set([
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'pada', 'akan', 'atau', 'bisa', 'adalah', 'dalam', 'proyek', 'project',
  'buatkan', 'buat', 'create', 'make', 'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'about',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

export function retrieveRelevantContext(
  instruction: string,
  projects: Project[],
  activeProjectId?: string,
  enabled = true,
): RetrievedReference[] {
  if (!enabled || !projects.length) return [];

  const tokens = tokenize(instruction);
  const wantsHistory = /sebelumnya|terdahulu|lama|mirip|seperti|previous|similar|past|reference|referensi/i.test(instruction);

  const scored = projects
    .filter((p) => p.id !== activeProjectId)
    .map((p) => {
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

      const matched = tokens.filter((t) => hay.includes(t));
      let score = matched.length * 2;
      if (wantsHistory && (p.proposal.approach || p.assessment.objective)) score += 2;
      if (p.status === 'completed') score += 1;

      return { p, score, matched: Array.from(new Set(matched)).slice(0, 4) };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  return scored.map(({ p, matched }) => {
    const budgetAmt = p.approvedBudget ?? proposalTotal(p.proposal);
    const refNames = p.proposal.activities
      .filter((a) => a.reference)
      .map((a) => a.name)
      .slice(0, 3);
    const lines = [
      `Historical Project: "${p.name}" (Dept: ${p.department}, Status: ${p.status})`,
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
      reason: matched.length ? `Matched keywords: ${matched.join(', ')}` : 'Recent historical project reference',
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

export function summarizeActiveProject(p: Project): string {
  const bs = summarizeBudget(p.proposal, { approved: p.approvedBudget, actual: budgetOf(p).actual });
  const factsStr = p.proposal.facts ? formatFactsBlock(p.proposal.facts) : '';
  const gaps = detectTimelineGaps(p);
  return [
    `Active Project ID: ${p.id}`,
    `Name: ${p.name}`,
    `Department: ${p.department} | Owner: ${p.owner} | Project Lead: ${p.proposal.facts?.projectLead || '(not set)'} | Priority: ${p.priority} | Status: ${p.status} | Protected(Approved): ${isApproved(p) ? 'YES' : 'NO'}`,
    `Description: ${p.description || '(empty)'}`,
    `Background: ${p.assessment.background || '(empty)'}`,
    `Problem: ${p.assessment.problem || '(empty)'}`,
    `Objective: ${p.assessment.objective || '(empty)'}`,
    `Target Audience: ${p.assessment.audience || '(empty)'}`,
    `Expected Outcome: ${p.assessment.outcome || '(empty)'}`,
    `Scope Included: ${p.assessment.includedScope || '(empty)'}`,
    `Scope Excluded: ${p.assessment.excludedScope || '(empty)'}`,
    p.assessment.swot
      ? `SWOT: S=${p.assessment.swot.strengths || '-'} | W=${p.assessment.swot.weaknesses || '-'} | O=${p.assessment.swot.opportunities || '-'} | T=${p.assessment.swot.threats || '-'}`
      : 'SWOT: (empty)',
    `KPIs (${p.assessment.kpis.length}): ${p.assessment.kpis.map((k) => `[${k.category || 'general'}] ${k.name} (${k.target ?? 'NEEDS_CONFIRMATION'} ${k.unit})`).join('; ') || '(none)'}`,
    `Strategic Approach: ${p.proposal.approach || '(empty)'}`,
    `Rationale: ${p.proposal.rationale || '(empty)'}`,
    `Timeline: ${p.proposal.startDate || 'TBD'} to ${p.proposal.endDate || 'TBD'} (${p.proposal.scheduleStatus || 'proposed'})${p.proposal.keyDates?.finalDelivery ? ` | Final Delivery: ${p.proposal.keyDates.finalDelivery}` : ''}${p.proposal.keyDates?.publishDate ? ` | Publish: ${p.proposal.keyDates.publishDate}` : ''}`,
    `Activities (${p.proposal.activities.length}): ${p.proposal.activities.map((a) => `${a.name} (${a.startDate || '?'}→${a.dueDate || '?'}, ${a.scheduleStatus || 'proposed'}) [PIC: ${a.pic || 'TBD'}]`).join('; ') || '(none)'}`,
    gaps.length ? `Detected Timeline Gaps: ${gaps.join(' | ')}` : '',
    `Budget Items (${p.proposal.budget.length} | Known: Rp ${bs.known.toLocaleString('id-ID')}, Estimated: Rp ${bs.estimated.toLocaleString('id-ID')}, Proposed: Rp ${bs.proposed.toLocaleString('id-ID')}, TBD items: ${bs.tbdCount}${bs.ceiling !== undefined ? `, Ceiling: Rp ${bs.ceiling.toLocaleString('id-ID')}, Unallocated Ceiling: Rp ${(bs.unallocatedCeiling ?? 0).toLocaleString('id-ID')}, Proposed Headroom: Rp ${(bs.proposedHeadroom ?? 0).toLocaleString('id-ID')}` : ', Ceiling: NOT PROVIDED'}, Approved: ${bs.approved !== undefined ? `Rp ${bs.approved.toLocaleString('id-ID')}` : 'Pending Approval'}, Actual: Rp ${(bs.actual ?? 0).toLocaleString('id-ID')}, Remaining Approved: ${bs.remainingApproved !== undefined ? `Rp ${bs.remainingApproved.toLocaleString('id-ID')}` : 'Pending Approval'}): ${p.proposal.budget.map((x) => `[${x.costType || 'known'}] ${x.category}: ${x.costType === 'tbd' ? 'TBD' : `Rp ${x.amount.toLocaleString('id-ID')}`}`).join('; ') || '(none)'}`,
    factsStr.trim(),
  ].filter(Boolean).join('\n');
}
