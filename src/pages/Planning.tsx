import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Assessment as AssessmentT, Decision, PlanActivity, Project, Proposal, Snapshot } from '../types';
import { uid, useDocT, usePatch, useStore, useT, useWorkspace } from '../store';
import { Alerts, Badge, Card, Empty, Field, Gantt, KpiEditor, NumberInput, ProgressBar, Select, Stat, TextArea, TextInput, useToast } from '../ui';
import { DocView, proposalDoc } from '../Docs';
import { freezeBrandingForArchive } from '../documentBranding';
import { WorkAttachmentEditor } from '../WorkAttachment';
import { decisionLabel, fmtDate, money } from '../format';
import { activityProgress, proposalTotal, todayISO } from '../calc';
import { recalculateProposalSchedule, scheduleProject, validateSchedule } from '../ai/scheduler/engine';
import { summarizeBudget, typeOf } from '../ai/agent/budget';
import { getMetadataAuthorityLabel } from '../ai/agent/facts';
import { runPreflight } from '../ai/agent/preflight';
import { buildVerifyResolveState } from '../ai/verifyResolve/verifyResolveEngine';
import { VerifyResolveModal } from '../ai/verifyResolve/VerifyResolveModal';
import { CostType } from '../types';
import {
  WORKFLOW_COMPONENT_METADATA,
  canPreviewProposalDraft,
  isComponentApplicable,
  isComponentRequired,
  validateAssessmentForWorkflow,
  validateProposalStepForWorkflow,
} from '../workflow/adaptiveConfig';
import { AgentProposalPanel } from '../components/AgentProposalPanel';
import {
  evaluateApprovalGovernance,
  startExecutionWithoutFormalApproval,
} from '../workflow/governanceEngine';
import { loadCompanyKnowledgeState } from '../ai/companyKnowledge/storage';
import type { CompanyKnowledgeState } from '../ai/companyKnowledge/types';

const snapshotOf = (p: Project): Snapshot =>
  JSON.parse(
    JSON.stringify({
      core: {
        origin: p.origin,
        name: p.name,
        department: p.department,
        owner: p.owner,
        description: p.description,
        priority: p.priority,
        assignedBy: p.assignedBy,
        referenceBrief: p.referenceBrief,
        opportunity: p.opportunity,
      },
      assessment: p.assessment,
      proposal: p.proposal,
    }),
  );

/* ---------------- Assessment ---------------- */
export function Assessment({ p, ro }: { p: Project; ro: boolean }) {
  const { tr } = useT();
  const ws = useWorkspace();
  const patch = usePatch(p.id);
  const nav = useNavigate();
  const toast = useToast();
  const [errors, setErrors] = useState<string[]>([]);
  const a = p.assessment;
  const A = (x: Partial<AssessmentT>) => patch((d) => void Object.assign(d.assessment, x));
  const reqObjectives = isComponentRequired(p, 'objectives');
  const reqScope = isComponentRequired(p, 'scope');
  const reqKpi = isComponentRequired(p, 'kpi');

  const save = () => {
    const e = validateAssessmentForWorkflow(p, tr);
    setErrors(e);
    if (e.length) return;
    patch(
      (d) => {
        d.assessment.completed = true;
        if (d.status === 'assessment') d.status = 'drafting';
      },
      { en: 'Project assessment completed', id: 'Project Assessment selesai diisi' },
    );
    toast(tr('Assessment saved', 'Assessment tersimpan'));
    nav(`/planning/${p.id}/proposal`);
  };

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      {ro && <Alerts tone="teal" errors={[tr('This assessment is locked because the proposal has been submitted or decided.', 'Assessment dikunci karena proposal sudah diajukan atau diputuskan.')]} />}
      <fieldset disabled={ro} className="stack">
        <Card title={tr('Context', 'Konteks')} desc={tr('Why this project exists.', 'Mengapa proyek ini ada.')}>
          <div className="stack">
            <Field label={tr('Business Background', 'Latar Belakang Bisnis')} required={reqObjectives}>
              <TextArea value={a.background} onChange={(v) => A({ background: v })} aiContext="business_background" />
            </Field>
            <Field label={tr('Problem / Opportunity', 'Masalah / Peluang')} required={reqObjectives}>
              <TextArea value={a.problem} onChange={(v) => A({ problem: v })} aiContext="problem_opportunity" />
            </Field>
          </div>
        </Card>
        <Card title={tr('Objective & Outcome', 'Tujuan & Hasil')} desc={tr('Objective = the change you want to achieve.', 'Objective = perubahan atau hasil yang ingin dicapai.')}>
          <div className="stack">
            <Field label={tr('Project Objective', 'Tujuan Proyek')} required={reqObjectives}>
              <TextArea value={a.objective} onChange={(v) => A({ objective: v })} aiContext="project_objective" />
            </Field>
            <div className="grid g2">
              <Field label={tr('Target Audience', 'Target Audiens')} required={reqObjectives}>
                <TextArea rows={3} value={a.audience} onChange={(v) => A({ audience: v })} aiContext="target_audience" />
              </Field>
              <Field label={tr('Expected Outcome', 'Hasil yang Diharapkan')} required={reqObjectives}>
                <TextArea rows={3} value={a.outcome} onChange={(v) => A({ outcome: v })} aiContext="expected_outcome" />
              </Field>
            </div>
          </div>
        </Card>
        <Card
          title={tr('Success Indicators / KPI', 'Indikator Keberhasilan / KPI')}
          desc={
            reqKpi
              ? tr('KPI measures success. Target is the expected value. At least one KPI is required.', 'KPI mengukur keberhasilan. Target adalah nilai yang diharapkan. Minimal satu KPI wajib diisi.')
              : tr('KPI measures success. Optional or Not Applicable per your active workflow settings.', 'KPI mengukur keberhasilan. Opsional atau Tidak Berlaku sesuai pengaturan workflow aktif.')
          }
        >
          <KpiEditor kpis={a.kpis} onChange={(k) => A({ kpis: k })} />
        </Card>
        <Card title={tr('Project Scope', 'Lingkup Proyek')}>
          <div className="grid g2">
            <Field label="Included Scope" required={reqScope}>
              <TextArea value={a.includedScope} onChange={(v) => A({ includedScope: v })} aiContext="project_scope" />
            </Field>
            <Field label="Excluded Scope">
              <TextArea value={a.excludedScope} onChange={(v) => A({ excludedScope: v })} aiContext="project_scope" />
            </Field>
          </div>
        </Card>
        <Card
          title={tr('SWOT Analysis (optional)', 'Analisis SWOT (opsional)')}
          desc={tr('Strengths, Weaknesses, Opportunities, and Threats — auto-filled when drafted by AI Project Assistant.', 'Kekuatan, Kelemahan, Peluang, dan Tantangan — otomatis terisi saat disusun oleh AI Project Assistant.')}
        >
          <div className="grid g2">
            <Field label={tr('Strengths', 'Kekuatan (Strengths)')}>
              <TextArea
                rows={3}
                aiContext="swot_analysis"
                value={a.swot?.strengths || ''}
                onChange={(v) =>
                  A({
                    swot: {
                      strengths: v,
                      weaknesses: a.swot?.weaknesses || '',
                      opportunities: a.swot?.opportunities || '',
                      threats: a.swot?.threats || '',
                    },
                  })
                }
              />
            </Field>
            <Field label={tr('Weaknesses', 'Kelemahan (Weaknesses)')}>
              <TextArea
                rows={3}
                aiContext="swot_analysis"
                value={a.swot?.weaknesses || ''}
                onChange={(v) =>
                  A({
                    swot: {
                      strengths: a.swot?.strengths || '',
                      weaknesses: v,
                      opportunities: a.swot?.opportunities || '',
                      threats: a.swot?.threats || '',
                    },
                  })
                }
              />
            </Field>
            <Field label={tr('Opportunities', 'Peluang (Opportunities)')}>
              <TextArea
                rows={3}
                aiContext="swot_analysis"
                value={a.swot?.opportunities || ''}
                onChange={(v) =>
                  A({
                    swot: {
                      strengths: a.swot?.strengths || '',
                      weaknesses: a.swot?.weaknesses || '',
                      opportunities: v,
                      threats: a.swot?.threats || '',
                    },
                  })
                }
              />
            </Field>
            <Field label={tr('Threats / Challenges', 'Tantangan (Threats)')}>
              <TextArea
                rows={3}
                aiContext="swot_analysis"
                value={a.swot?.threats || ''}
                onChange={(v) =>
                  A({
                    swot: {
                      strengths: a.swot?.strengths || '',
                      weaknesses: a.swot?.weaknesses || '',
                      opportunities: a.swot?.opportunities || '',
                      threats: v,
                    },
                  })
                }
              />
            </Field>
          </div>
        </Card>
      </fieldset>
      <AgentProposalPanel
        project={p}
        components={['objectives', 'scope', 'kpi']}
        ro={ro}
      />
      <Alerts errors={errors} />
      {!ro && (
        <div>
          <button className="btn" onClick={save}>
            {tr('Save & Continue to Proposal', 'Simpan & Lanjut ke Proposal')}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- Proposal Builder ---------------- */
export function ProposalBuilder({ p, ro }: { p: Project; ro: boolean }) {
  const { tr, lang } = useT();
  const ws = useWorkspace();
  const patch = usePatch(p.id);
  const nav = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [max, setMax] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const pr = p.proposal;
  const P = (x: Partial<Proposal>) => patch((d) => void Object.assign(d.proposal, x));

  if (!p.assessment.completed)
    return (
      <Empty
        title={tr('Complete the assessment first', 'Selesaikan assessment terlebih dahulu')}
        desc={tr('The proposal uses data from the project assessment.', 'Proposal memakai data dari project assessment.')}
        action={
          <Link className="btn" to={`/planning/${p.id}/assessment`}>
            {tr('Go to Assessment', 'Ke Assessment')}
          </Link>
        }
      />
    );

  const titles = [
    tr('Project Overview', 'Project Overview'),
    tr('Strategic Approach', 'Pendekatan Strategis'),
    'Action Plan',
    'Project Timeline',
    'Budget Plan',
    tr('Expected Results', 'Hasil yang Diharapkan'),
  ];

  const validate = (s: number): string[] => validateProposalStepForWorkflow(p, s, tr);

  const next = () => {
    const e = validate(step);
    setErrors(e);
    if (e.length) return;
    if (step === 5) {
      patch((d) => void (d.proposal.completed = true), { en: 'Proposal completed', id: 'Proposal selesai disusun' });
      toast(tr('Proposal completed', 'Proposal selesai disusun'));
      nav(`/planning/${p.id}/preview`);
      return;
    }
    setStep(step + 1);
    setMax(Math.max(max, step + 1));
  };
  const go = (i: number) => {
    setErrors([]);
    setStep(i);
  };

  const setAct = (i: number, x: Partial<PlanActivity>) =>
    patch((d) => void Object.assign(d.proposal.activities[i], x));
  const total = proposalTotal(pr);

  const { state } = useStore();
  const applyAutoSchedule = (
    nextActs: PlanActivity[],
    nextStart?: string,
    nextDeadline?: string,
    nextMode?: Proposal['scheduleMode'],
    injectApproval = false,
  ) => {
    const res =
      nextActs.length > 0 && !injectApproval
        ? recalculateProposalSchedule(
            nextActs,
            nextStart ?? pr.startDate,
            state.settings.schedule,
            nextMode ?? pr.scheduleMode ?? (nextStart || pr.startDate ? 'forward' : nextDeadline || pr.targetDeadline ? 'backward' : 'proposed'),
            nextDeadline ?? pr.targetDeadline,
            state.settings.lang,
          )
        : scheduleProject({
            activities: nextActs,
            startDate: nextStart || pr.startDate || undefined,
            deadline: nextDeadline || pr.targetDeadline || undefined,
            mode: nextMode ?? (nextStart || pr.startDate ? 'forward' : nextDeadline || pr.targetDeadline ? 'backward' : 'proposed'),
            config: state.settings.schedule,
            autoInjectApproval: injectApproval,
            lang: state.settings.lang,
          });
    P({
      startDate: res.startDate,
      endDate: res.endDate,
      activities: res.activities,
      milestones: res.milestones.length ? res.milestones : pr.milestones,
      scheduleMode: res.mode,
      scheduleStatus: res.scheduleStatus,
      targetDeadline: res.targetDeadline,
      totalWorkingDays: res.totalWorkingDays,
      totalCalendarDays: res.totalCalendarDays,
      scheduleAssumptions: res.assumptions,
      deadlineFeasible: res.deadlineFeasible,
      scheduleWarnings: res.warnings,
    });
  };
  const liveScheduleIssues = validateSchedule(pr.activities, pr.startDate, pr.endDate, pr.targetDeadline, state.settings.lang);

  const stepNaMap: Record<number, boolean> = {
    3: !isComponentApplicable(p, 'timeline'),
    4: !isComponentApplicable(p, 'budget'),
    5: !isComponentApplicable(p, 'kpi'),
  };

  return (
    <div className="stack" style={{ maxWidth: 960 }}>
      {ro && <Alerts tone="teal" errors={[tr('The proposal is locked. If management asks for a revision, you can edit it again.', 'Proposal dikunci. Jika manajemen meminta revisi, Anda dapat mengeditnya kembali.')]} />}
      <div className="stepper">
        {titles.map((t, i) => (
          <button
            key={t}
            className={`step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}
            disabled={i > max && !pr.completed}
            onClick={() => go(i)}
            style={stepNaMap[i] ? { opacity: 0.65 } : undefined}
          >
            <i>{i < step ? '✓' : stepNaMap[i] ? '—' : i + 1}</i>
            {t}
            {stepNaMap[i] ? ' (N/A)' : ''}
          </button>
        ))}
      </div>
      {stepNaMap[step] && (
        <Alerts
          tone="teal"
          errors={[
            tr(
              'This step is marked Not Applicable in Project Workflow Settings. You may skip directly to the next step.',
              'Langkah ini ditandai Tidak Berlaku di Pengaturan Workflow Proyek. Anda dapat langsung melanjutkannya.',
            ),
          ]}
        />
      )}
      <fieldset disabled={ro}>
        <Card title={`${tr('Step', 'Langkah')} ${step + 1} — ${titles[step]}`}>
          {step === 0 && (
            <div className="stack">
              <p className="muted">{tr('Taken from Create Project and Project Assessment.', 'Diambil dari Create Project dan Project Assessment.')}</p>
              <div className="grid g3">
                <Stat
                  label={tr('Department', 'Departemen')}
                  value={<span style={{ fontSize: 18 }}>{p.department}</span>}
                  sub={getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.department'] || pr.facts?.fieldProvenance?.['department'], p.department)}
                />
                <Stat
                  label="Project Owner"
                  value={<span style={{ fontSize: 18 }}>{p.owner}</span>}
                  sub={getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.owner'] || pr.facts?.fieldProvenance?.['projectOwner'], p.owner)}
                />
                <Stat
                  label={tr('Priority', 'Prioritas')}
                  value={<span style={{ fontSize: 18 }}>{p.priority}</span>}
                  sub={getMetadataAuthorityLabel(pr.facts?.fieldProvenance?.['core.priority'] || pr.facts?.fieldProvenance?.['priority'], p.priority)}
                />
              </div>
              {(
                [
                  [tr('Description', 'Deskripsi'), p.description],
                  [tr('Business Background', 'Latar Belakang'), p.assessment.background],
                  [tr('Problem / Opportunity', 'Masalah / Peluang'), p.assessment.problem],
                  [tr('Objective', 'Tujuan'), p.assessment.objective],
                  [tr('Target Audience', 'Target Audiens'), p.assessment.audience],
                  [tr('Expected Outcome', 'Hasil'), p.assessment.outcome],
                  ['Scope', `${tr('Included', 'Termasuk')}: ${p.assessment.includedScope}${p.assessment.excludedScope ? `\n${tr('Excluded', 'Dikecualikan')}: ${p.assessment.excludedScope}` : ''}`],
                ] as [string, string][]
              ).map(([l, v]) => (
                <div key={l}>
                  <b>{l}</b>
                  <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
                    {v}
                  </p>
                </div>
              ))}
              {!ro && (
                <Link to={`/planning/${p.id}/assessment`} className="btn ghost" style={{ alignSelf: 'flex-start' }}>
                  {tr('Edit in Assessment', 'Edit di Assessment')}
                </Link>
              )}
            </div>
          )}
          {step === 1 && (
            <div className="stack">
              <Field label={tr('Strategic Approach', 'Pendekatan Strategis')} required hint={tr('What strategy will you use?', 'Strategi apa yang akan digunakan?')}>
                <TextArea rows={6} value={pr.approach} onChange={(v) => P({ approach: v })} aiContext="strategic_approach" />
              </Field>
              <Field label={tr('Why this approach?', 'Mengapa pendekatan ini?')} required>
                <TextArea rows={4} value={pr.rationale} onChange={(v) => P({ rationale: v })} aiContext="strategic_approach" />
              </Field>
              {pr.creativeStrategy && (
                <div className="subcard" style={{ marginTop: 6 }} data-testid="structured-creative-strategy-card">
                  <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                    <b style={{ fontSize: 13 }}>
                      {tr('Structured Creative Strategy Breakdown', 'Rincian Strategi Kreatif Terstruktur')}
                    </b>
                    <small className="muted">
                      {tr('Coexists with Strategic Approach · Managed via Workflow Agent Change Proposals', 'Berdampingan dengan Pendekatan Strategis · Dikelola melalui Change Proposal Workflow Agent')}
                    </small>
                  </div>
                  <div className="stack" style={{ gap: 8, fontSize: 12.5 }}>
                    {pr.creativeStrategy.creativeConcept && (pr.creativeStrategy.creativeConcept.bigIdea || pr.creativeStrategy.creativeConcept.coreMessage) && (
                      <div>
                        <b>{tr('Creative Concept', 'Konsep Kreatif')}:</b>{' '}
                        {pr.creativeStrategy.creativeConcept.bigIdea && <span>{pr.creativeStrategy.creativeConcept.bigIdea}</span>}
                        {pr.creativeStrategy.creativeConcept.coreMessage && (
                          <div className="muted">{tr('Core Message', 'Pesan Utama')}: {pr.creativeStrategy.creativeConcept.coreMessage}</div>
                        )}
                      </div>
                    )}
                    {pr.creativeStrategy.creativeDirection && (pr.creativeStrategy.creativeDirection.visualTreatment || pr.creativeStrategy.creativeDirection.toneOfVoice) && (
                      <div>
                        <b>{tr('Creative Direction', 'Arahan Kreatif')}:</b>{' '}
                        {[pr.creativeStrategy.creativeDirection.visualTreatment, pr.creativeStrategy.creativeDirection.toneOfVoice].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {pr.creativeStrategy.contentStrategy && (pr.creativeStrategy.contentStrategy.channelRoles || pr.creativeStrategy.contentStrategy.publishingCadence) && (
                      <div>
                        <b>{tr('Content Strategy', 'Strategi Konten')}:</b>{' '}
                        {[pr.creativeStrategy.contentStrategy.channelRoles, pr.creativeStrategy.contentStrategy.publishingCadence, pr.creativeStrategy.contentStrategy.ctaAndConversion].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {(pr.creativeStrategy.contentPillars || []).length > 0 && (
                      <div>
                        <b>{tr('Content Pillars', 'Pilar Konten')} ({pr.creativeStrategy.contentPillars!.length}):</b>
                        <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                          {pr.creativeStrategy.contentPillars!.map((pl) => {
                            const linkedNames = (pl.linkedDeliverableIds || [])
                              .map((id) => (pr.deliverables || []).find((d) => d.id === id)?.name || id)
                              .join(', ');
                            return (
                              <li key={pl.id} style={{ marginBottom: 4 }}>
                                <b>{pl.name}</b> ({pl.status || 'proposed'}) — {pl.purpose} · <i>{pl.keyMessage}</i>
                                {linkedNames && <span className="muted"> · Deliverables: {linkedNames}</span>}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {pr.creativeStrategy.productionRequirements && (
                      <div>
                        <b>{tr('Production Requirements', 'Kebutuhan Produksi')}:</b>{' '}
                        {[
                          pr.creativeStrategy.productionRequirements.equipment?.length
                            ? `Equipment: ${pr.creativeStrategy.productionRequirements.equipment.join(', ')}`
                            : '',
                          pr.creativeStrategy.productionRequirements.talents?.length
                            ? `Talents: ${pr.creativeStrategy.productionRequirements.talents.join(', ')}`
                            : '',
                          pr.creativeStrategy.productionRequirements.locations?.length
                            ? `Locations: ${pr.creativeStrategy.productionRequirements.locations.join(', ')}`
                            : '',
                          pr.creativeStrategy.productionRequirements.shootDays != null
                            ? `Shoot Days: ${pr.creativeStrategy.productionRequirements.shootDays}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {step === 2 && (
            <div className="stack">
              {pr.activities.map((a, i) => (
                <div className="subcard" key={a.id}>
                  <div className="grid g2">
                    <Field label={tr('Activity Name', 'Nama Aktivitas')} required>
                      <TextInput value={a.name} onChange={(v) => setAct(i, { name: v })} />
                    </Field>
                    <Field label="PIC" required hint={tr('Person or department/position', 'Individu atau departemen/posisi')}>
                      <TextInput value={a.pic} onChange={(v) => setAct(i, { pic: v })} />
                      {!ro && ws.pics.length > 0 && (
                        <div className="quick-chips" style={{ marginTop: 6 }}>
                          {ws.pics.map((pic) => (
                            <button
                              key={pic.id}
                              type="button"
                              className={`quick-chip ${a.pic.trim().toLowerCase() === pic.name.toLowerCase() ? 'on' : ''}`}
                              title={[pic.role, pic.defaultTasks].filter(Boolean).join(' — ') || pic.name}
                              onClick={() => setAct(i, { pic: pic.name })}
                            >
                              {pic.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </Field>
                    <Field label={tr('Description', 'Deskripsi')}>
                      <TextArea rows={2} value={a.description} onChange={(v) => setAct(i, { description: v })} aiContext="action_plan" />
                    </Field>
                    <Field label={tr('Expected Deliverable', 'Deliverable')} required>
                      <TextArea rows={2} value={a.deliverable} onChange={(v) => setAct(i, { deliverable: v })} aiContext="action_plan" />
                    </Field>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <WorkAttachmentEditor
                      title="Work Reference"
                      description={tr(
                        'Add a visual reference or link to illustrate the expected result of this activity.',
                        'Tambahkan referensi visual atau link untuk menggambarkan hasil yang diharapkan dari aktivitas ini.',
                      )}
                      value={a.reference}
                      onChange={(ref) =>
                        patch((d) => {
                          if (ref) d.proposal.activities[i].reference = ref;
                          else delete d.proposal.activities[i].reference;
                        })
                      }
                      ro={ro}
                    />
                  </div>
                  <button className="btn ghost sm danger-text" style={{ marginTop: 10 }} onClick={() => P({ activities: pr.activities.filter((_, x) => x !== i) })}>
                    {tr('Remove activity', 'Hapus aktivitas')}
                  </button>
                </div>
              ))}
              <div className="stack" style={{ gap: 10 }}>
                <div className="row gap wrap">
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => P({ activities: [...pr.activities, { id: uid(), name: '', description: '', deliverable: '', pic: '', startDate: '', dueDate: '' }] })}
                  >
                    + {tr('Add Activity', 'Tambah Aktivitas')}
                  </button>
                  <Link to="/library?tab=tasks" className="btn ghost sm">
                    {tr('Manage PIC & Task Library', 'Kelola Library PIC & Tugas')}
                  </Link>
                </div>
                {pr.unconfirmedPics && pr.unconfirmedPics.length > 0 && (
                  <div className="subcard" style={{ padding: '10px 12px' }}>
                    <b style={{ fontSize: 12.5 }}>
                      {tr(
                        `Unconfirmed PICs & Role Recommendations (${pr.unconfirmedPics.length})`,
                        `Daftar Konsolidasi PIC Belum Dikonfirmasi & Rekomendasi Peran (${pr.unconfirmedPics.length})`,
                      )}
                    </b>
                    <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 12, color: 'var(--ink-2)' }}>
                      {pr.unconfirmedPics.map((item, idx) => (
                        <li key={`${item.targetType}-${item.targetName}-${idx}`} style={{ marginBottom: 3 }}>
                          <b>{item.targetName}</b> ({item.targetType === 'activity' ? tr('Activity', 'Aktivitas') : 'Deliverable'}) —{' '}
                          {item.status === 'proposed' ? 'Proposed PIC' : 'TBD'} ({item.currentPic}) →{' '}
                          {tr('Recommended', 'Rekomendasi')}: <b>{item.recommendedRole}</b>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!ro && ws.taskTemplates.length > 0 && (
                  <div className="subcard" style={{ padding: '10px 12px' }}>
                    <div className="muted" style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6 }}>
                      {tr('Quick insert from Task Library:', 'Masukkan cepat dari Template Tugas:')}
                    </div>
                    <div className="quick-chips">
                      {ws.taskTemplates.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className="quick-chip"
                          title={tpl.description || tpl.deliverable || tpl.name}
                          onClick={() => {
                            P({
                              activities: [
                                ...pr.activities,
                                {
                                  id: uid(),
                                  name: tpl.name,
                                  description: tpl.description,
                                  deliverable: tpl.deliverable,
                                  pic: tpl.pic,
                                  startDate: '',
                                  dueDate: '',
                                },
                              ],
                            });
                            toast(tr(`Added "${tpl.name}"`, `"${tpl.name}" ditambahkan`));
                          }}
                        >
                          + {tpl.name}
                          {tpl.pic ? ` (${tpl.pic})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          {step === 3 && (
            <div className="stack">
              <div className="subcard" style={{ padding: '12px 14px' }}>
                <div className="row between wrap gap">
                  <div className="row gap wrap" style={{ alignItems: 'center' }}>
                    <Badge tone={pr.scheduleStatus === 'confirmed' ? 'teal' : 'mustard'}>
                      {pr.scheduleStatus === 'confirmed' ? tr('Confirmed Schedule', 'Jadwal Dikonfirmasi') : tr('Proposed Schedule', 'Jadwal Usulan (Proposed)')}
                    </Badge>
                    {pr.scheduleMode && (
                      <Badge tone="neutral">
                        {pr.scheduleMode === 'forward'
                          ? 'Forward'
                          : pr.scheduleMode === 'backward'
                            ? 'Backward (Deadline)'
                            : 'Proposed'}
                      </Badge>
                    )}
                    {(pr.totalWorkingDays || pr.totalCalendarDays) && (
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        <b>{pr.totalWorkingDays ?? '—'}</b> {tr('working days', 'hari kerja')} · <b>{pr.totalCalendarDays ?? '—'}</b> {tr('calendar days', 'hari kalender')}
                      </span>
                    )}
                  </div>
                  {!ro && (
                    <div className="row gap wrap">
                      <button
                        type="button"
                        className={!pr.startDate || !pr.endDate ? 'btn accent sm' : 'btn ghost sm'}
                        onClick={() => {
                          const wasEmpty = !pr.startDate && !pr.endDate;
                          applyAutoSchedule(
                            pr.activities,
                            pr.startDate,
                            pr.targetDeadline,
                            pr.startDate ? 'forward' : pr.targetDeadline ? 'backward' : 'proposed',
                            wasEmpty,
                          );
                          toast(tr('Proposed timeline generated automatically', 'Estimasi timeline berhasil dihitung otomatis'));
                        }}
                      >
                        {!pr.startDate || !pr.endDate
                          ? `✨ ${tr('Generate Proposed Timeline', 'Hitung Estimasi Timeline')}`
                          : `↻ ${tr('Auto-Schedule', 'Hitung Ulang Jadwal')}`}
                      </button>
                      {pr.scheduleStatus !== 'confirmed' && pr.startDate && pr.endDate && (
                        <button
                          type="button"
                          className="btn accent sm"
                          onClick={() => {
                            P({
                              scheduleStatus: 'confirmed',
                              activities: pr.activities.map((a) => ({ ...a, scheduleStatus: 'confirmed' })),
                              milestones: pr.milestones.map((m) => ({ ...m, scheduleStatus: 'confirmed' })),
                            });
                            toast(tr('Schedule marked as Confirmed', 'Jadwal ditandai sebagai Dikonfirmasi'));
                          }}
                        >
                          ✓ {tr('Confirm Dates', 'Konfirmasi Tanggal')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid g3">
                <Field label={tr('Project Start Date', 'Tanggal Mulai Proyek')} required>
                  <TextInput
                    type="date"
                    value={pr.startDate}
                    onChange={(v) => {
                      if (v && pr.activities.length > 0) applyAutoSchedule(pr.activities, v, pr.targetDeadline, 'forward');
                      else P({ startDate: v });
                    }}
                  />
                </Field>
                <Field label={tr('Project End Date', 'Tanggal Selesai Proyek')} required>
                  <TextInput type="date" value={pr.endDate} min={pr.startDate} onChange={(v) => P({ endDate: v })} />
                </Field>
                <Field label={tr('Target Deadline (optional)', 'Target Deadline (opsional)')} hint={tr('Used for backward scheduling & feasibility check', 'Untuk backward scheduling & cek kelayakan')}>
                  <TextInput
                    type="date"
                    value={pr.targetDeadline || ''}
                    onChange={(v) => {
                      if (v && pr.activities.length > 0) {
                        applyAutoSchedule(pr.activities, pr.startDate || undefined, v, pr.startDate ? 'forward' : 'backward');
                      } else {
                        P({ targetDeadline: v || undefined });
                      }
                    }}
                  />
                </Field>
              </div>

              {pr.timelineKeyDates && (
                <div className="row gap wrap" style={{ fontSize: 12 }}>
                  {pr.timelineKeyDates.finalDelivery && (
                    <Badge tone="teal">
                      {tr('Final Asset Delivery', 'Materi Siap')}: {fmtDate(pr.timelineKeyDates.finalDelivery, lang)}
                    </Badge>
                  )}
                  <Badge tone={pr.timelineKeyDates.publishDate ? 'teal' : 'mustard'}>
                    {tr('Publish', 'Publish')}:{' '}
                    {pr.timelineKeyDates.publishDate
                      ? fmtDate(pr.timelineKeyDates.publishDate, lang)
                      : tr('NEEDS_CONFIRMATION', 'NEEDS_CONFIRMATION')}
                  </Badge>
                </div>
              )}

              <h4>{tr('Activity Schedule, Duration & Dependencies', 'Jadwal, Durasi & Dependency Aktivitas')}</h4>
              {pr.activities.map((a, i) => {
                const depId = a.dependencies?.[0] || '';
                const picTone = a.picStatus === 'confirmed' ? 'teal' : a.picStatus === 'proposed' ? 'mustard' : 'terra';
                const picLbl =
                  a.picStatus === 'confirmed'
                    ? 'Confirmed'
                    : a.picStatus === 'proposed'
                      ? 'Proposed'
                      : !a.pic || /^tbd$/i.test(a.pic.trim()) || a.picStatus === 'needs_confirmation'
                        ? 'TBD'
                        : '';
                return (
                  <div className="subcard" key={a.id} style={{ padding: '10px 12px' }}>
                    <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                      <div className="row gap wrap" style={{ alignItems: 'center' }}>
                        <b>
                          #{i + 1} {a.name || `#${i + 1}`}
                        </b>
                        {a.isCritical && <Badge tone="terra">{tr('Critical Path', 'Jalur Kritis')}</Badge>}
                        <Badge tone="neutral">
                          {a.durationType === 'actual' ? 'Actual' : 'Estimated'}
                        </Badge>
                      </div>
                      <div className="row gap" style={{ alignItems: 'center' }}>
                        <small className="muted">PIC: {a.pic || 'TBD'}</small>
                        {picLbl && <Badge tone={picTone}>{picLbl}</Badge>}
                      </div>
                    </div>
                    <div className="grid g4" style={{ alignItems: 'end' }}>
                      <Field label={tr('Duration (wd)', 'Durasi (hk)')}>
                        <NumberInput
                          min={1}
                          max={180}
                          value={a.durationDays ?? 3}
                          onChange={(v) => {
                            const nextDur = Math.max(1, v ?? 1);
                            const nextActs = pr.activities.map((item, idx) =>
                              idx === i ? { ...item, durationDays: nextDur } : item,
                            );
                            applyAutoSchedule(nextActs, pr.startDate, pr.targetDeadline, pr.scheduleMode || 'forward');
                          }}
                        />
                      </Field>
                      <Field label={tr('Depends On', 'Bergantung Pada')}>
                        <Select
                          value={depId}
                          onChange={(v) => {
                            const nextActs = pr.activities.map((item, idx) =>
                              idx === i ? { ...item, dependencies: v ? [v] : [] } : item,
                            );
                            applyAutoSchedule(nextActs, pr.startDate, pr.targetDeadline, pr.scheduleMode || 'forward');
                          }}
                          options={[
                            { value: '', label: tr('None (Parallel / Start)', 'Tidak ada (Paralel)') },
                            ...pr.activities
                              .filter((other) => other.id !== a.id)
                              .map((other, idx) => ({ value: other.id, label: `#${idx + 1} ${other.name || 'Task'}` })),
                          ]}
                        />
                      </Field>
                      <Field label={tr('Start', 'Mulai')}>
                        <TextInput type="date" value={a.startDate} onChange={(v) => setAct(i, { startDate: v })} />
                      </Field>
                      <Field label={tr('Deadline', 'Tenggat')}>
                        <TextInput type="date" value={a.dueDate} min={a.startDate} onChange={(v) => setAct(i, { dueDate: v })} />
                      </Field>
                    </div>
                  </div>
                );
              })}

              {liveScheduleIssues.length > 0 && (
                <Alerts
                  tone={liveScheduleIssues.some((x) => x.severity === 'error') ? 'terra' : 'mustard'}
                  errors={liveScheduleIssues.map((x) => x.message)}
                />
              )}

              {pr.scheduleAssumptions && pr.scheduleAssumptions.length > 0 && (
                <div className="subcard" style={{ padding: '10px 14px' }}>
                  <b style={{ fontSize: 12.5 }}>{tr('Scheduling Assumptions', 'Asumsi Penjadwalan')}</b>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 12, color: 'var(--ink-2)' }}>
                    {pr.scheduleAssumptions.map((line, idx) => (
                      <li key={idx} style={{ marginBottom: 3 }}>
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <h4>Milestones</h4>
              {pr.milestones.map((m, i) => (
                <div className="grid g3" key={m.id} style={{ alignItems: 'end' }}>
                  <Field label="Milestone">
                    <TextInput value={m.name} onChange={(v) => patch((d) => void (d.proposal.milestones[i].name = v))} />
                  </Field>
                  <Field label={tr('Date', 'Tanggal')}>
                    <TextInput type="date" value={m.date} onChange={(v) => patch((d) => void (d.proposal.milestones[i].date = v))} />
                  </Field>
                  <div>
                    <button className="btn ghost sm danger-text" onClick={() => P({ milestones: pr.milestones.filter((_, x) => x !== i) })}>
                      {tr('Remove', 'Hapus')}
                    </button>
                  </div>
                </div>
              ))}
              <div>
                <button className="btn ghost" onClick={() => P({ milestones: [...pr.milestones, { id: uid(), name: '', date: '' }] })}>
                  + {tr('Add Milestone', 'Tambah Milestone')}
                </button>
              </div>
              <Gantt start={pr.startDate} end={pr.endDate} items={pr.activities.map((a) => ({ label: a.name, start: a.startDate, due: a.dueDate }))} milestones={pr.milestones} />
            </div>
          )}
          {step === 4 && (() => {
            const bs = summarizeBudget(pr, { approved: p.approvedBudget });
            return (
              <div className="stack">
                <div className="grid g4">
                  <Stat label={tr('Known Cost', 'Biaya Diketahui (Known)')} value={money(bs.known)} />
                  <Stat label={tr('Estimated Cost', 'Biaya Estimasi')} value={money(bs.estimated)} />
                  <Stat
                    label={tr('TBD Items', 'Item TBD')}
                    value={`${bs.tbdCount} ${tr('item(s)', 'item')}`}
                    sub={bs.tbdCount ? tr('Excluded from total (partial)', 'Tidak dihitung (total parsial)') : tr('None', 'Tidak ada')}
                  />
                  <Stat
                    label={tr('Budget Ceiling', 'Plafon Anggaran')}
                    value={bs.ceiling != null ? money(bs.ceiling) : tr('Not provided', 'Belum diberikan')}
                    sub={
                      p.approvedBudget != null
                        ? `${tr('Approved', 'Disetujui')}: ${money(p.approvedBudget)} · ${tr('Actual', 'Actual')}: ${money(bs.actual ?? 0)}`
                        : tr('Approved budget: Pending approval (never inferred)', 'Approved budget: Menunggu persetujuan (tidak disimpulkan)')
                    }
                  />
                </div>
                {bs.partial && (
                  <Alerts
                    tone="mustard"
                    errors={[
                      tr(
                        `Budget total (${money(bs.knownPlusEstimated)}) is PARTIAL — ${bs.tbdCount} TBD item(s) are not priced and are NOT counted as Rp0.`,
                        `Total anggaran (${money(bs.knownPlusEstimated)}) masih PARSIAL — ${bs.tbdCount} item TBD belum bernominal dan TIDAK dihitung sebagai Rp0.`,
                      ),
                    ]}
                  />
                )}
                {pr.budget.map((b, i) => {
                  const ct = typeOf(b);
                  const authLbl =
                    b.authority === 'user_confirmed' || ct === 'known'
                      ? 'User Confirmed'
                      : b.authority === 'ai_recommended' || ct === 'estimated'
                        ? 'AI Recommended (Estimated)'
                        : 'Needs Confirmation (TBD)';
                  const authTone = ct === 'known' ? 'teal' : ct === 'estimated' ? 'mustard' : 'terra';
                  return (
                    <div className="subcard" key={b.id} style={{ padding: '10px 12px' }}>
                      <div className="row between wrap gap" style={{ marginBottom: 8 }}>
                        <small className="muted">
                          {tr('Source', 'Sumber')}: <b>{b.source || (ct === 'known' ? 'User Brief' : ct === 'estimated' ? 'AI Estimate' : 'Pending User Input')}</b>
                        </small>
                        <Badge tone={authTone}>{authLbl}</Badge>
                      </div>
                      <div className="grid g4" style={{ alignItems: 'end' }}>
                        <Field label={tr('Expense Category', 'Kategori Pengeluaran')} required>
                          <TextInput value={b.category} onChange={(v) => patch((d) => void (d.proposal.budget[i].category = v))} />
                        </Field>
                        <Field label={tr('Cost Type', 'Status Biaya')}>
                          <Select<CostType>
                            value={ct}
                            onChange={(v) =>
                              patch((d) => {
                                d.proposal.budget[i].costType = v;
                                d.proposal.budget[i].status = v === 'known' ? 'confirmed' : v === 'estimated' ? 'estimated' : 'needs_confirmation';
                                d.proposal.budget[i].authority = v === 'known' ? 'user_confirmed' : v === 'estimated' ? 'ai_recommended' : 'needs_confirmation';
                                if (v === 'known') d.proposal.budget[i].source = 'User Confirmed';
                                if (v === 'tbd') d.proposal.budget[i].amount = 0;
                              })
                            }
                            options={[
                              { value: 'known', label: tr('Known Cost', 'Known (Diketahui)') },
                              { value: 'estimated', label: tr('Estimated Cost', 'Estimated (Estimasi)') },
                              { value: 'tbd', label: tr('TBD (Unpriced)', 'TBD (Belum ada nominal)') },
                            ]}
                          />
                        </Field>
                        <Field label={ct === 'tbd' ? 'Amount (TBD)' : tr('Amount (Rp)', 'Nominal (Rp)')} required={ct !== 'tbd'}>
                          <NumberInput
                            min={0}
                            disabled={ct === 'tbd'}
                            value={ct === 'tbd' ? 0 : b.amount}
                            onChange={(v) =>
                              patch((d) => {
                                const amt = v ?? 0;
                                const item = d.proposal.budget[i];
                                item.amount = amt;
                                item.quantity = 1;
                                item.unit = item.unit || 'paket';
                                item.unitCost = amt;
                                item.subItems = undefined;
                                item.costType = 'known';
                                item.status = 'confirmed';
                                item.authority = 'user_confirmed';
                                item.source = 'Manual UI Edit';
                                item.editedBy = 'user';
                                item.calculationBasis = `1 ${item.unit} × Rp${amt.toLocaleString('id-ID')} = Rp${amt.toLocaleString('id-ID')} (manual edit)`;
                              })
                            }
                          />
                        </Field>
                        <div>
                          <button className="btn ghost sm danger-text" onClick={() => P({ budget: pr.budget.filter((_, x) => x !== i) })}>
                            {tr('Remove', 'Hapus')}
                          </button>
                        </div>
                      </div>
                      <div style={{ marginTop: 8 }}>
                        <Field label={tr('Description', 'Deskripsi')}>
                          <TextInput value={b.description} onChange={(v) => patch((d) => void (d.proposal.budget[i].description = v))} />
                        </Field>
                        {ct !== 'tbd' && (b.calculationBasis || (b.quantity && b.unitCost)) && (
                          <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                            {tr('Calculation Basis', 'Basis Perhitungan')}:{' '}
                            <b>{b.calculationBasis || `${b.quantity} ${b.unit || 'unit'} × ${money(b.unitCost || 0)}`}</b>
                          </small>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => P({ budget: [...pr.budget, { id: uid(), category: '', description: '', amount: 0, costType: 'estimated' }] })}
                  >
                    + {tr('Add Budget Item', 'Tambah Item Anggaran')}
                  </button>
                </div>
                <div className="grid g3">
                  <Stat
                    label={bs.partial ? tr('Proposed Budget (Known + Estimated, Partial)', 'Usulan Anggaran (Known + Estimated, Parsial)') : tr('Total Proposed Budget', 'Total Usulan Anggaran')}
                    value={money(total)}
                    sub={
                      bs.unallocatedCeiling != null
                        ? `${tr('Unallocated Ceiling', 'Plafon Belum Teralokasi')}: ${money(bs.unallocatedCeiling)}`
                        : undefined
                    }
                  />
                  {bs.proposedHeadroom != null && (
                    <Stat
                      label={tr('Proposed Headroom (Ceiling − Proposed)', 'Sisa Ruang Estimasi (Ceiling − Proposed)')}
                      value={money(bs.proposedHeadroom)}
                      sub={
                        bs.approved == null && bs.estimated > 0
                          ? tr('Estimated headroom — budget not yet approved', 'Sisa estimasi — anggaran belum disetujui')
                          : bs.proposedHeadroom < 0
                            ? tr('Exceeds Budget Ceiling!', 'Melebihi Budget Ceiling!')
                            : undefined
                      }
                      tone={bs.proposedHeadroom < 0 ? 'terra' : undefined}
                    />
                  )}
                  <Stat
                    label={tr('Remaining Approved Budget (Approved − Actual)', 'Sisa Anggaran Disetujui (Approved − Actual)')}
                    value={bs.remainingApproved != null ? money(bs.remainingApproved) : tr('Pending Approval', 'Belum Disetujui')}
                    sub={
                      bs.remainingApproved != null
                        ? `${tr('Approved', 'Disetujui')}: ${money(bs.approved!)} − ${tr('Actual', 'Actual')}: ${money(bs.actual ?? 0)}`
                        : tr('AI estimates excluded from Approved Budget', 'Estimasi AI tidak dikurangkan dari Approved Budget')
                    }
                  />
                </div>
              </div>
            );
          })()}
          {step === 5 && (
            <div className="stack">
              <p className="muted">{tr('Review and update the KPIs and targets before finishing the proposal.', 'Tinjau dan perbarui KPI serta target sebelum menyelesaikan proposal.')}</p>
              <KpiEditor kpis={p.assessment.kpis} onChange={(k) => patch((d) => void (d.assessment.kpis = k))} />
            </div>
          )}
        </Card>
      </fieldset>
      <AgentProposalPanel
        project={p}
        components={['deliverables', 'budget', 'timeline', 'pic', 'resources']}
        ro={ro}
      />
      <Alerts errors={errors} />
      <div className="row between">
        <button className="btn ghost" disabled={step === 0} onClick={() => go(step - 1)}>
          ← Back
        </button>
        {ro ? (
          <Link className="btn" to={`/planning/${p.id}/preview`}>
            {tr('View Proposal', 'Lihat Proposal')}
          </Link>
        ) : (
          <button className="btn" onClick={next}>
            {step === 5 ? tr('Finish & Preview', 'Selesai & Preview') : 'Next →'}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Preview ---------------- */
export function ProposalPreview({ p }: { p: Project }) {
  const { tr, lang } = useT();
  const { docLang, dtr } = useDocT();
  const { state } = useStore();
  const patch = usePatch(p.id);
  const nav = useNavigate();
  const toast = useToast();
  const latest = p.versions[p.versions.length - 1];
  const editable = p.status === 'drafting' || p.status === 'revision' || !!p.revisingProposal;
  const canStartRevision = !p.revisingProposal && (p.status === 'in_review' || p.status === 'executing');
  const [sel, setSel] = useState<string>(editable || !latest ? 'draft' : latest.id);
  const [vrOpen, setVrOpen] = useState(false);
  const v = p.versions.find((x) => x.id === sel);

  const previewCheck = canPreviewProposalDraft(p);

  if (!previewCheck.allowed) {
    const missingNames = previewCheck.missingRequiredComponents
      .map((c) => WORKFLOW_COMPONENT_METADATA[c].label[lang])
      .join(', ');
    return (
      <Empty
        title={tr('Required proposal information incomplete', 'Informasi wajib proposal belum lengkap')}
        desc={
          missingNames
            ? tr(
                `Complete or mark Pending for required component(s) before previewing: ${missingNames}.`,
                `Lengkapi atau tandai Pending untuk komponen wajib berikut sebelum preview: ${missingNames}.`,
              )
            : tr('Add a project name and required details in Proposal Builder to preview.', 'Lengkapi nama proyek dan informasi wajib di Proposal Builder untuk melihat preview.')
        }
        action={
          <Link className="btn" to={`/planning/${p.id}/proposal`}>
            {tr('Open Proposal Builder', 'Buka Proposal Builder')}
          </Link>
        }
      />
    );
  }

  const snap = v ? v.snapshot : snapshotOf(p);
  const linkedStoryboards = (state.storyboards || []).filter((sb) => sb.projectId === p.id);
  const doc = proposalDoc(snap, v?.version, dtr, docLang, state.receipts, true, linkedStoryboards, p);
  const preflight = runPreflight({
    projectName: snap.core.name,
    projectOwner: snap.core.owner,
    assessment: snap.assessment,
    proposal: snap.proposal,
    referenceDate: snap.proposal.facts?.createdOn || todayISO(),
    lang,
    autoCorrections: snap.proposal.preflight?.autoCorrections,
    workflowConfig: p.workflowConfig,
  });

  const startRevision = () => {
    const msg =
      p.status === 'executing'
        ? tr(
            'Create a new proposal revision? Previous versions remain saved in Version History, and your existing monitoring progress and expenses will be preserved.',
            'Buat revisi proposal baru? Versi sebelumnya tetap tersimpan di Version History, dan progres monitoring serta pengeluaran Anda tidak akan terhapus.',
          )
        : tr(
            'Reopen this proposal to create a new revision? The submitted version stays in Version History.',
            'Buka kembali proposal ini untuk membuat revisi baru? Versi yang sudah diajukan tetap tersimpan di Version History.',
          );
    if (!confirm(msg)) return;
    if (p.status === 'executing') {
      patch(
        (d) => {
          d.revisingProposal = true;
        },
        { en: 'Started proposal revision', id: 'Memulai revisi proposal' },
      );
    } else {
      patch(
        (d) => {
          d.status = 'revision';
        },
        { en: 'Proposal reopened for revision', id: 'Proposal dibuka kembali untuk revisi' },
      );
    }
    toast(tr('You can now edit the proposal', 'Proposal sekarang dapat diedit'));
    nav(`/planning/${p.id}/proposal`);
  };

  const saveRevisionVersion = () => {
    const n = p.versions.length + 1;
    if (
      !confirm(
        tr(
          `Save this revision as v${n} and sync updated activities/timeline/KPIs with Monitoring? Existing progress and expenses will be kept.`,
          `Simpan revisi ini sebagai v${n} dan sinkronkan perubahan aktivitas/jadwal/KPI ke Monitoring? Progres dan pengeluaran yang sudah tercatat tetap aman.`,
        ),
      )
    )
      return;
    const s = snapshotOf(p);
    s.proposal = {
      ...s.proposal,
      branding: freezeBrandingForArchive(state.settings.documentBranding, s.proposal.branding),
    };
    const vid = uid();
    patch(
      (d) => {
        d.versions.push({ id: vid, version: n, createdAt: new Date().toISOString(), snapshot: s });
        d.approvedVersionId = vid;
        d.revisingProposal = false;
        // Merge updated Action Plan while preserving existing status, progress, notes, and evidence
        const prevMap = new Map(d.activities.map((a) => [a.id, a]));
        d.activities = s.proposal.activities.map((a) => {
          const prev = prevMap.get(a.id);
          return prev
            ? {
                ...prev,
                name: a.name,
                description: a.description,
                deliverable: a.deliverable,
                pic: a.pic,
                startDate: a.startDate,
                dueDate: a.dueDate,
                durationDays: a.durationDays,
                dependencies: a.dependencies,
                milestone: a.milestone,
                isCritical: a.isCritical,
                // Preserve original approved baseline without silently mutating it
                plannedStartDate: prev.plannedStartDate || prev.startDate,
                plannedDueDate: prev.plannedDueDate || prev.dueDate,
                reference: a.reference,
              }
            : {
                id: a.id,
                name: a.name,
                description: a.description,
                deliverable: a.deliverable,
                pic: a.pic,
                startDate: a.startDate,
                dueDate: a.dueDate,
                durationDays: a.durationDays,
                durationType: a.durationType,
                dependencies: a.dependencies,
                milestone: a.milestone,
                isCritical: a.isCritical,
                plannedStartDate: a.startDate,
                plannedDueDate: a.dueDate,
                status: 'not_started',
                progress: 0,
                notes: '',
                reference: a.reference,
              };
        });
        d.overallProgress = activityProgress(d);
        d.kpiTargets = JSON.parse(JSON.stringify(s.assessment.kpis));
        d.milestones = JSON.parse(JSON.stringify(s.proposal.milestones));
        d.startDate = s.proposal.startDate;
        d.endDate = s.proposal.endDate;
      },
      { en: `Proposal revised to v${n} and synced`, id: `Proposal direvisi menjadi v${n} dan disinkronkan` },
    );
    setSel(vid);
    toast(tr(`Saved as Proposal v${n}`, `Tersimpan sebagai Proposal v${n}`));
  };

  const cancelRevision = () => {
    const approvedVer = p.versions.find((x) => x.id === p.approvedVersionId) || latest;
    patch(
      (d) => {
        if (approvedVer) {
          d.assessment = JSON.parse(JSON.stringify(approvedVer.snapshot.assessment));
          d.proposal = JSON.parse(JSON.stringify(approvedVer.snapshot.proposal));
        }
        d.revisingProposal = false;
      },
      undefined,
      { skipCanonicalSync: true },
    );
    if (approvedVer) setSel(approvedVer.id);
    toast(tr('Revision cancelled', 'Revisi dibatalkan'));
  };

  const submit = () => {
    if (!preflight.ready) {
      toast(tr('Resolve critical pre-submission conflicts before submitting for approval.', 'Selesaikan konflik kritis pada validasi pra-pengajuan sebelum mengirim ke approval.'));
      return;
    }
    if (!confirm(tr('Submit this proposal for review? A version snapshot will be saved.', 'Ajukan proposal ini untuk review? Snapshot versi akan disimpan.'))) return;
    const s = snapshotOf(p);
    s.proposal = {
      ...s.proposal,
      branding: freezeBrandingForArchive(state.settings.documentBranding, s.proposal.branding),
    };
    const n = p.versions.length + 1;
    const vid = uid();
    patch(
      (d) => {
        d.versions.push({ id: vid, version: n, createdAt: new Date().toISOString(), snapshot: s });
        d.approvals.push({ id: uid(), versionId: vid, version: n, reviewer: '', submissionDate: todayISO(), decision: 'Pending', comments: '', decisionDate: '' });
        d.status = 'in_review';
      },
      { en: `Proposal v${n} submitted for review`, id: `Proposal v${n} diajukan untuk review` },
    );
    toast(tr(`Proposal v${n} submitted`, `Proposal v${n} diajukan`));
    nav(`/planning/${p.id}/approval`);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="no-print stack">
      {p.revisingProposal && (
        <Alerts
          tone="mustard"
          errors={[
            tr(
              `Revision mode active — previous versions remain preserved in Version History. Click "Save as v${p.versions.length + 1}" when ready.`,
              `Mode revisi aktif — versi sebelumnya tetap tersimpan di Version History. Klik "Simpan sebagai v${p.versions.length + 1}" jika sudah selesai.`,
            ),
          ]}
        />
      )}
      <Card>
        <div className="row between wrap gap">
          <div className="row gap wrap">
            <div style={{ width: 240 }}>
              <Select
                value={sel}
                onChange={setSel}
                options={[
                  ...(editable || !latest ? [{ value: 'draft', label: p.revisingProposal ? tr('Revision draft', 'Draf revisi') : tr('Current draft', 'Draf saat ini') }] : []),
                  ...[...p.versions].reverse().map((x) => ({ value: x.id, label: `v${x.version} · ${fmtDate(x.createdAt, lang)}` })),
                ]}
              />
            </div>
            {p.approvedVersionId === sel && <Badge tone="teal">{tr('Approved reference', 'Referensi resmi')}</Badge>}
            {previewCheck.mode === 'finalized' ? (
              <Badge tone="teal">{tr('Finalized Proposal Preview', 'Preview Proposal Final')}</Badge>
            ) : (
              <Badge tone="mustard">{tr('Draft Preview', 'Preview Draf')}</Badge>
            )}
          </div>
          <div className="row gap wrap">
            {canStartRevision && (
              <button type="button" className="btn ghost" onClick={startRevision}>
                ✎ {tr('Create Revision (New Version)', 'Buat Revisi (Versi Baru)')}
              </button>
            )}
            {editable && (
              <Link className="btn ghost" to={`/planning/${p.id}/proposal`}>
                {tr('Edit Proposal', 'Edit Proposal')}
              </Link>
            )}
            {p.revisingProposal ? (
              <>
                <button type="button" className="btn ghost" onClick={cancelRevision}>
                  {tr('Cancel Revision', 'Batal Revisi')}
                </button>
                <button type="button" className="btn accent" onClick={saveRevisionVersion}>
                  {tr(`Save as v${p.versions.length + 1} & Sync`, `Simpan v${p.versions.length + 1} & Sinkronkan`)}
                </button>
              </>
            ) : (
              editable &&
              p.proposal.completed && (
                <button className="btn" onClick={submit}>
                  {tr('Submit for Review', 'Ajukan untuk Review')}
                </button>
              )
            )}
          </div>
        </div>
        {editable && !p.proposal.completed && (
          <Alerts tone="mustard" errors={[tr('The proposal is not completed yet. Finish the builder before submitting.', 'Proposal belum selesai. Selesaikan builder sebelum mengajukan.')]} />
        )}
        {p.versions.length > 0 && (
          <p className="muted" style={{ marginTop: 10 }}>
            {tr('Version history', 'Riwayat versi')}: {p.versions.map((x) => `v${x.version}`).join(', ')}
          </p>
        )}
      </Card>
      {editable && (() => {
        const vrState = buildVerifyResolveState(p, lang);
        return (
          <Card
            title={tr('Pre-submission Validation', 'Validasi Pra-pengajuan')}
            actions={
              <div className="row gap" style={{ gap: 8, alignItems: 'center' }}>
                {vrState.totalActionable > 0 && (
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="btn-verify-resolve"
                    onClick={() => setVrOpen(true)}
                  >
                    ✦ {tr('Verify & Resolve', 'Verify & Resolve')} ({vrState.totalActionable})
                  </button>
                )}
                <Badge tone={preflight.ready ? 'teal' : 'terra'}>
                  {preflight.ready ? tr('Ready for Review', 'Siap untuk Review') : tr('Blocked — Critical Conflicts', 'Belum Siap — Ada Konflik Kritis')}
                </Badge>
              </div>
            }
          >
            {/* Unified Verify & Resolve 5-Category Summary Bar */}
            {vrState.totalActionable > 0 ? (
              <div
                data-testid="vr-summary-bar"
                className="subcard"
                style={{
                  marginBottom: 12,
                  padding: '10px 12px',
                  background: '#fafaf8',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div className="row between wrap gap" style={{ alignItems: 'center' }}>
                  <div style={{ fontSize: 12.5 }}>
                    <b>{vrState.totalActionable}</b>{' '}
                    {tr('actionable item(s) pending verification', 'item validasi menunggu tindakan')} ·{' '}
                    <span className="muted">
                      {tr('Progress', 'Progres')}: <b>{vrState.progressPercent}%</b> ({vrState.resolvedAuditCount} {tr('handled', 'ditangani')})
                    </span>
                  </div>
                  <div className="row wrap gap" style={{ gap: 6 }}>
                    {vrState.groups
                      .filter((g) => g.count > 0)
                      .map((g) => (
                        <Badge key={g.category} tone={g.mandatoryCount > 0 ? 'terra' : 'mustard'}>
                          {g.label[lang]}: {g.count}
                        </Badge>
                      ))}
                  </div>
                </div>
                <ProgressBar value={vrState.progressPercent} tone={vrState.canComplete ? 'teal' : 'mustard'} />
              </div>
            ) : (
              <div
                style={{
                  marginBottom: 12,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  color: '#166534',
                  fontSize: 12.5,
                }}
              >
                ✓ {tr('All validation items verified & resolved.', 'Seluruh item validasi telah diverifikasi dan diselesaikan.')}
              </div>
            )}

            <div className="grid g2" style={{ gap: 8 }}>
              {preflight.checks.map((ck) => (
                <div className="subcard" key={ck.id} style={{ padding: '8px 10px' }}>
                  <div className="row between gap">
                    <b style={{ fontSize: 12.5 }}>{ck.label}</b>
                    <Badge tone={ck.status === 'pass' ? 'teal' : ck.status === 'warn' ? 'mustard' : 'terra'}>
                      {ck.status.toUpperCase()}
                    </Badge>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                    {ck.detail}
                  </div>
                </div>
              ))}
            </div>
            {preflight.proposedItems && preflight.proposedItems.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <Alerts
                  tone="mustard"
                  errors={preflight.proposedItems.map((item) => `${tr('Proposed / Estimated (requires review)', 'Proposed / Estimasi (perlu review, bukan Confirmed)')}: ${item}`)}
                />
              </div>
            )}
            {preflight.clarifications.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <Alerts
                  tone="terra"
                  errors={preflight.clarifications.map((q) => `${tr('Clarification needed', 'Perlu klarifikasi')}: ${q}`)}
                />
              </div>
            )}
            {vrOpen && vrState.totalActionable > 0 && (
              <VerifyResolveModal project={p} onClose={() => setVrOpen(false)} />
            )}
          </Card>
        );
      })()}
      </div>
      <DocView
        presentation
        doc={doc}
        project={!v ? p : undefined}
        brandingOverride={snap.proposal.branding}
        onBrandingChange={
          !v
            ? (next) =>
                patch((d) => {
                  d.proposal.branding = next;
                })
            : undefined
        }
      />
      {editable && (
        <div className="row gap no-print" style={{ justifyContent: 'center', paddingTop: 6 }}>
          <Link className="btn ghost" to={`/planning/${p.id}/proposal`}>
            {tr('Edit Proposal', 'Edit Proposal')}
          </Link>
          {p.revisingProposal ? (
            <button type="button" className="btn accent" style={{ minWidth: 210, justifyContent: 'center' }} onClick={saveRevisionVersion}>
              {tr(`Save as v${p.versions.length + 1} & Sync`, `Simpan v${p.versions.length + 1} & Sinkronkan`)}
            </button>
          ) : (
            p.proposal.completed && (
              <button className="btn accent" style={{ minWidth: 190, justifyContent: 'center' }} onClick={submit}>
                {tr('Submit for Review', 'Ajukan untuk Review')}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- Approval ---------------- */
export function Approval({ p }: { p: Project }) {
  const { tr, lang } = useT();
  const patch = usePatch(p.id);
  const toast = useToast();
  const pending = p.approvals.find((a) => a.decision === 'Pending');
  const [f, setF] = useState<{ reviewer: string; decision: Decision; comments: string; approvedBudget?: number; decisionDate: string }>({
    reviewer: '',
    decision: 'Approved',
    comments: '',
    approvedBudget: undefined,
    decisionDate: todayISO(),
  });
  const [errors, setErrors] = useState<string[]>([]);
  const ver = pending && p.versions.find((v) => v.id === pending.versionId);
  const proposed = ver ? proposalTotal(ver.snapshot.proposal) : 0;

  // Phase F4 — Live Governance Evaluation & Self-Authorization Need Confirmation State
  const [ckState, setCkState] = useState<CompanyKnowledgeState | null>(null);
  const [selfAuthOpen, setSelfAuthOpen] = useState(false);
  const [selfAuthReason, setSelfAuthReason] = useState('');
  const [selfAuthConfirmed, setSelfAuthConfirmed] = useState(false);
  const [selfAuthError, setSelfAuthError] = useState('');

  useEffect(() => {
    let alive = true;
    void loadCompanyKnowledgeState().then((st) => {
      if (alive) setCkState(st);
    });
    return () => {
      alive = false;
    };
  }, []);

  const govEval = useMemo(() => evaluateApprovalGovernance(p, ckState), [p, ckState]);

  const handleConfirmSelfAuth = () => {
    const actor = p.owner?.trim() || 'User';
    const res = startExecutionWithoutFormalApproval(p, ckState, {
      actorCtx: { actor, role: 'owner' },
      reason: selfAuthReason,
      confirmed: selfAuthConfirmed,
    });
    if (!res.ok) {
      setSelfAuthError(res.error);
      return;
    }
    patch((d) => {
      Object.assign(d, res.project);
    });
    setSelfAuthOpen(false);
    setSelfAuthReason('');
    setSelfAuthConfirmed(false);
    setSelfAuthError('');
    toast(tr('Execution started without formal approval (self-authorized)', 'Eksekusi dimulai tanpa persetujuan formal (otorisasi mandiri)'));
  };

  const record = () => {
    if (!pending || !ver) return;
    const e: string[] = [];
    if (!f.reviewer.trim()) e.push(tr('Reviewer is required', 'Reviewer wajib diisi'));
    if (!f.decisionDate) e.push(tr('Decision date is required', 'Tanggal keputusan wajib diisi'));
    if (f.decision === 'Approved' && isComponentApplicable(p, 'budget') && (f.approvedBudget == null || f.approvedBudget < 0))
      e.push(tr('Approved Budget is required when approving', 'Approved Budget wajib diisi saat menyetujui'));
    if (f.decision === 'Approved' && f.approvedBudget != null && f.approvedBudget < 0)
      e.push(tr('Approved Budget must be 0 or greater', 'Approved Budget tidak boleh negatif'));
    if ((f.decision === 'Revision' || f.decision === 'Rejected') && !f.comments.trim())
      e.push(tr('Add comments for revision or rejection', 'Isi catatan untuk revisi atau penolakan'));
    setErrors(e);
    if (e.length) return;
    if (!confirm(tr('Record this decision? It cannot be changed afterwards.', 'Catat keputusan ini? Keputusan tidak dapat diubah setelahnya.'))) return;
    patch(
      (d) => {
        const rec = d.approvals.find((a) => a.id === pending.id)!;
        rec.reviewer = f.reviewer.trim();
        rec.decision = f.decision;
        rec.comments = f.comments;
        rec.decisionDate = f.decisionDate;
        if (f.decision === 'Approved') {
          rec.approvedBudget = f.approvedBudget;
          const s = ver.snapshot;
          d.status = 'executing';
          d.approvedVersionId = ver.id;
          d.approvedBudget = f.approvedBudget;
          d.activities = s.proposal.activities.map((a) => ({
            id: a.id,
            name: a.name,
            description: a.description,
            deliverable: a.deliverable,
            pic: a.pic,
            startDate: a.startDate,
            dueDate: a.dueDate,
            durationDays: a.durationDays,
            durationType: a.durationType,
            dependencies: a.dependencies,
            milestone: a.milestone,
            isCritical: a.isCritical,
            plannedStartDate: a.startDate,
            plannedDueDate: a.dueDate,
            status: 'not_started',
            progress: 0,
            notes: '',
            reference: a.reference,
          }));
          d.kpiTargets = JSON.parse(JSON.stringify(s.assessment.kpis));
          d.milestones = JSON.parse(JSON.stringify(s.proposal.milestones));
          d.startDate = s.proposal.startDate;
          d.endDate = s.proposal.endDate;
          d.baselineStartDate = s.proposal.startDate;
          d.baselineEndDate = s.proposal.endDate;
          d.overallProgress = 0;
        } else if (f.decision === 'Revision') d.status = 'revision';
        else d.status = 'rejected';
      },
      {
        en: `Management decision on v${pending.version}: ${f.decision}`,
        id: `Keputusan manajemen untuk v${pending.version}: ${decisionLabel(f.decision, (_e, i) => i)}`,
      },
    );
    toast(tr('Decision recorded', 'Keputusan dicatat'));
  };

  return (
    <div className="stack" style={{ maxWidth: 960, gap: 18 }}>
      <Card
        title={tr('Organizational Governance & Approval Status', 'Status Governance & Persetujuan')}
        actions={
          <Badge
            tone={
              govEval.isGovernanceLocked
                ? 'teal'
                : govEval.effectiveApprovalRequirement === 'required'
                  ? 'mustard'
                  : 'grey'
            }
          >
            {govEval.isGovernanceLocked
              ? tr('Governance Locked', 'Terkunci Governance')
              : govEval.effectiveApprovalRequirement === 'required'
                ? tr('Required', 'Wajib')
                : govEval.effectiveApprovalRequirement === 'optional'
                  ? tr('Optional', 'Opsional')
                  : tr('Not Applicable', 'Tidak Berlaku')}
          </Badge>
        }
      >
        <p className="muted" style={{ marginBottom: govEval.triggers.length ? 10 : 0 }}>
          {govEval.summary[lang]}
        </p>
        {govEval.triggers.length > 0 && (
          <div className="stack" style={{ gap: 6, marginBottom: 10 }}>
            {govEval.triggers.map((t, idx) => (
              <div
                key={`${t.sourceType}-${t.recordId || idx}`}
                className="subcard"
                style={{ padding: '8px 12px', fontSize: 12.5, borderLeft: '3px solid #1e3a5f' }}
              >
                <div>
                  <b>{t.recordTitle}</b> · {t.verificationStatus}
                  {t.effectiveDate ? ` · ${tr('Effective', 'Berlaku')}: ${t.effectiveDate}` : ''}
                  {t.scope ? ` · ${tr('Scope', 'Lingkup')}: ${t.scope}` : ''}
                </div>
                <div className="muted" style={{ marginTop: 2 }}>{t.reason}</div>
              </div>
            ))}
          </div>
        )}
        {p.workflowConfig?.executionAuthorization?.mode === 'self_authorized_no_formal_approval' && (
          <Alerts
            tone="mustard"
            errors={[
              tr(
                `Self-Authorized Execution (No Formal Management Approval) — authorized by ${p.workflowConfig.executionAuthorization.authorizedBy} on ${fmtDate(p.workflowConfig.executionAuthorization.authorizedAt, lang)}. Reason: ${p.workflowConfig.executionAuthorization.reason || '—'}`,
                `Eksekusi Otorisasi Mandiri (Tanpa Persetujuan Manajemen Formal) — diotorisasi oleh ${p.workflowConfig.executionAuthorization.authorizedBy} pada ${fmtDate(p.workflowConfig.executionAuthorization.authorizedAt, lang)}. Alasan: ${p.workflowConfig.executionAuthorization.reason || '—'}`,
              ),
            ]}
          />
        )}
        {govEval.canStartExecutionWithoutFormalApproval && (
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setSelfAuthError('');
                setSelfAuthConfirmed(false);
                setSelfAuthOpen(true);
              }}
            >
              {tr('Start Execution Without Formal Approval', 'Mulai Eksekusi Tanpa Persetujuan Formal')}
            </button>
          </div>
        )}
      </Card>

      {selfAuthOpen &&
        createPortal(
          <div
            className="modal-backdrop no-print"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 220,
              background: 'rgba(15, 23, 42, 0.48)',
              backdropFilter: 'blur(6px)',
              display: 'grid',
              placeItems: 'center',
              padding: 18,
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelfAuthOpen(false);
            }}
          >
            <div className="card" style={{ width: 'min(560px, 95vw)', padding: 20, background: '#ffffff' }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#92400e' }}>
                {tr('Need Confirmation', 'Need Confirmation')}
              </div>
              <h3 style={{ marginTop: 4 }}>
                {tr('Start Execution Without Formal Approval', 'Mulai Eksekusi Tanpa Persetujuan Formal')}
              </h3>
              <div className="stack" style={{ gap: 8, marginTop: 10, fontSize: 13 }}>
                <p className="muted">
                  {tr(
                    'Formal management approval is NOT being obtained. No approved version, approved budget, or management approval record will be created.',
                    'Persetujuan manajemen formal TIDAK diperoleh. Tidak ada versi disetujui, anggaran disetujui, atau catatan persetujuan manajemen yang akan dibuat.',
                  )}
                </p>
                <div className="subcard" style={{ padding: '8px 12px', fontSize: 12.5 }}>
                  <div><b>{tr('Project', 'Proyek')}:</b> {p.name}</div>
                  <div><b>{tr('Actor', 'Pelaku')}:</b> {p.owner?.trim() || 'User'}</div>
                  <div>
                    <b>{tr('Why Permitted', 'Alasan Diizinkan')}:</b>{' '}
                    {tr('Approval is set to Not Applicable and no company governance lock applies.', 'Persetujuan diatur Tidak Berlaku dan tidak ada kunci governance perusahaan yang aktif.')}
                  </div>
                </div>
                <Field label={tr('Reason for self-authorized execution', 'Alasan memulai eksekusi tanpa persetujuan formal')} required>
                  <TextArea
                    rows={2}
                    value={selfAuthReason}
                    onChange={(v) => {
                      setSelfAuthReason(v);
                      setSelfAuthError('');
                    }}
                  />
                </Field>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={selfAuthConfirmed}
                    onChange={(e) => {
                      setSelfAuthConfirmed(e.target.checked);
                      setSelfAuthError('');
                    }}
                  />
                  <span>
                    {tr(
                      'I confirm that I am starting execution without formal management approval and understand this action will be recorded permanently in the audit log.',
                      'Saya mengonfirmasi memulai eksekusi tanpa persetujuan manajemen formal dan memahami tindakan ini akan dicatat permanen di log audit.',
                    )}
                  </span>
                </label>
                {selfAuthError && <Alerts errors={[selfAuthError]} />}
                <div className="row gap" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                  <button type="button" className="btn ghost" onClick={() => setSelfAuthOpen(false)}>
                    {tr('Cancel', 'Batal')}
                  </button>
                  <button type="button" className="btn" onClick={handleConfirmSelfAuth}>
                    {tr('Confirm & Start Execution', 'Konfirmasi & Mulai Eksekusi')}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      <Card title={tr('How approval works', 'Cara kerja approval')}>
        <p className="muted">
          {tr(
            'Export the proposal, present or send it to management, then record their decision here. Management does not need an account.',
            'Ekspor proposal, presentasikan atau kirim ke manajemen, lalu catat keputusan mereka di sini. Manajemen tidak perlu akun.',
          )}
        </p>
      </Card>

      {p.status === 'executing' && (
        <Alerts tone="teal" errors={[tr('Approved — the project is now in monitoring.', 'Disetujui — proyek kini masuk tahap monitoring.')]} />
      )}
      {p.status === 'rejected' && <Alerts errors={[tr('Rejected — this project cannot proceed to execution.', 'Ditolak — proyek ini tidak dapat dilanjutkan ke eksekusi.')]} />}
      {p.status === 'revision' && (
        <Alerts tone="mustard" errors={[tr('Revision requested — update the proposal and submit a new version.', 'Revisi diminta — perbarui proposal lalu ajukan versi baru.')]} />
      )}

      {pending && (
        <Card title={tr(`Record decision — Proposal v${pending.version}`, `Catat keputusan — Proposal v${pending.version}`)}>
          <div className="grid g2">
            <Field label="Reviewer" required>
              <TextInput value={f.reviewer} onChange={(v) => setF({ ...f, reviewer: v })} placeholder="CEO / Director…" />
            </Field>
            <Field label={tr('Submission Date', 'Tanggal Pengajuan')}>
              <TextInput value={pending.submissionDate} disabled onChange={() => undefined} />
            </Field>
            <Field label="Decision" required>
              <Select<Decision>
                value={f.decision}
                onChange={(v) => setF({ ...f, decision: v, approvedBudget: v === 'Approved' ? f.approvedBudget ?? proposed : undefined })}
                options={(['Approved', 'Revision', 'Rejected'] as Decision[]).map((x) => ({ value: x, label: decisionLabel(x, tr) }))}
              />
            </Field>
            <Field label={tr('Decision Date', 'Tanggal Keputusan')} required>
              <TextInput type="date" value={f.decisionDate} onChange={(v) => setF({ ...f, decisionDate: v })} />
            </Field>
            {f.decision === 'Approved' && (
              <Field label={tr('Approved Budget (Rp)', 'Approved Budget (Rp)')} required hint={`${tr('Proposed', 'Diusulkan')}: ${money(proposed)}`}>
                <NumberInput min={0} value={f.approvedBudget ?? proposed} onChange={(v) => setF({ ...f, approvedBudget: v })} />
              </Field>
            )}
            <Field label={tr('Comments / Feedback', 'Catatan / Feedback')} className="span2">
              <TextArea rows={3} value={f.comments} onChange={(v) => setF({ ...f, comments: v })} />
            </Field>
          </div>
          <Alerts errors={errors} />
          <button className="btn" onClick={record}>
            {tr('Record Decision', 'Catat Keputusan')}
          </button>
        </Card>
      )}

      <Card title={tr('Approval Records', 'Catatan Approval')}>
        {p.approvals.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr('Version', 'Versi')}</th>
                  <th>Reviewer</th>
                  <th>{tr('Submitted', 'Diajukan')}</th>
                  <th>Decision</th>
                  <th>{tr('Decided', 'Diputuskan')}</th>
                  <th className="num">Approved Budget</th>
                  <th>{tr('Comments', 'Catatan')}</th>
                </tr>
              </thead>
              <tbody>
                {[...p.approvals].reverse().map((a) => {
                  const pv = p.versions.find((v) => v.id === a.versionId);
                  return (
                    <tr key={a.id}>
                      <td>
                        v{a.version}
                        {pv && <div className="muted">{money(proposalTotal(pv.snapshot.proposal))}</div>}
                      </td>
                      <td>{a.reviewer || '—'}</td>
                      <td>{fmtDate(a.submissionDate, lang)}</td>
                      <td>
                        <Badge tone={{ Pending: 'mustard', Approved: 'teal', Revision: 'terra', Rejected: 'terra' }[a.decision]}>{decisionLabel(a.decision, tr)}</Badge>
                      </td>
                      <td>{fmtDate(a.decisionDate, lang)}</td>
                      <td className="num">{a.approvedBudget != null ? money(a.approvedBudget) : '—'}</td>
                      <td>{a.comments || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{tr('No submission yet. Submit the proposal from Proposal Preview.', 'Belum ada pengajuan. Ajukan proposal dari Proposal Preview.')}</p>
        )}
      </Card>
      <div className="row gap">
        {p.status === 'executing' && (
          <Link className="btn" to={`/monitoring/${p.id}/overview`}>
            {tr('Go to Monitoring', 'Ke Monitoring')}
          </Link>
        )}
        {p.status === 'revision' && (
          <Link className="btn" to={`/planning/${p.id}/proposal`}>
            {tr('Revise Proposal', 'Revisi Proposal')}
          </Link>
        )}
      </div>
    </div>
  );
}
