import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { newProject, useStore, useT, useWorkspace } from '../store';
import { Alerts, Badge, BackLink, Card, Empty, Field, PageHeader, ProgressBar, Select, TextArea, TextInput, useToast } from '../ui';
import { Origin, Priority, Project, ProjectCore, WorkflowProfileId } from '../types';
import { WORKFLOW_PROFILE_PRESETS, canAccessProjectPhase } from '../workflow/adaptiveConfig';
import { budgetOf, healthOf, isApproved } from '../calc';
import { fmtDate, healthLabel, healthTone, money, pct, priorityLabel, statusLabel, statusTone } from '../format';
import { projectHome } from '../Shell';

export function ProjectsList() {
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const [q, setQ] = useState('');
  const [f, setF] = useState('');
  const list = ws.projects
    .filter((p) => (!f || p.status === f) && (p.name + p.department + p.owner).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const statuses = ['assessment', 'drafting', 'in_review', 'revision', 'rejected', 'executing', 'completed', 'cancelled'] as const;
  return (
    <div>
      <PageHeader
        title="Projects"
        desc={tr('All registered projects, their status, and quick access to each project.', 'Semua proyek terdaftar, statusnya, dan akses cepat ke detail proyek.')}
        actions={
          <Link className="btn" to="/projects/new">
            + {tr('New Project', 'Proyek Baru')}
          </Link>
        }
      />
      <div className="row gap" style={{ marginBottom: 16 }}>
        <div style={{ flex: 1 }}>
          <TextInput value={q} onChange={setQ} placeholder={tr('Search by name, department, owner…', 'Cari nama, departemen, penanggung jawab…')} />
        </div>
        <div style={{ width: 220 }}>
          <Select
            value={f}
            onChange={setF}
            placeholder={tr('All statuses', 'Semua status')}
            options={statuses.map((s) => ({ value: s, label: statusLabel(s, tr) }))}
          />
        </div>
      </div>
      {!list.length ? (
        <Empty
          title={ws.projects.length ? tr('No matching projects', 'Tidak ada proyek yang cocok') : tr('No projects yet', 'Belum ada proyek')}
          action={
            !ws.projects.length && (
              <Link className="btn" to="/projects/new">
                + {tr('Create Project', 'Buat Proyek')}
              </Link>
            )
          }
        />
      ) : (
        <div className="grid g2">
          {list.map((p) => (
            <ProjectCard key={p.id} p={p} lang={lang} />
          ))}
        </div>
      )}
    </div>
  );
}

function ProjectCard({ p, lang }: { p: Project; lang: 'en' | 'id' }) {
  const { update } = useStore();
  const { tr } = useT();
  const toast = useToast();

  const onDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const msg = tr(
      `Delete project "${p.name}" permanently? Any linked storyboards will be kept as standalone storyboards.`,
      `Hapus proyek "${p.name}" secara permanen? Storyboard yang terhubung akan tetap disimpan sebagai storyboard mandiri.`,
    );
    if (!confirm(msg)) return;
    update((d) => {
      d.projects = d.projects.filter((x) => x.id !== p.id);
      (d.storyboards || []).forEach((sb) => {
        if (sb.projectId === p.id) delete sb.projectId;
      });
    });
    toast(tr('Project deleted', 'Proyek dihapus'));
  };

  return (
    <Link to={projectHome(p)} className="card proj-card">
      <div className="row between" style={{ marginBottom: 6 }}>
        <Badge tone={statusTone(p.status)}>{statusLabel(p.status, tr)}</Badge>
        <div className="row gap">
          <small className="muted">
            {tr('Priority', 'Prioritas')}: {priorityLabel(p.priority, tr)}
          </small>
          <button type="button" className="btn ghost sm danger-text" onClick={onDelete} title={tr('Delete Project', 'Hapus Proyek')}>
            {tr('Delete', 'Hapus')}
          </button>
        </div>
      </div>
      <h3>{p.name}</h3>
      <p className="muted" style={{ margin: '4px 0 12px' }}>
        {p.department} · {p.owner}
      </p>
      {isApproved(p) ? (
        <>
          <ProgressBar value={p.overallProgress} />
          <div className="row between" style={{ marginTop: 6 }}>
            <small>{pct(p.overallProgress)}</small>
            <small className="muted">
              {money(budgetOf(p).actual)} / {money(p.approvedBudget || 0)}
            </small>
          </div>
        </>
      ) : (
        <small className="muted">
          {tr('Registered', 'Terdaftar')} {fmtDate(p.createdAt, lang)}
        </small>
      )}
    </Link>
  );
}

export function CreateProject() {
  const { state, update } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const nav = useNavigate();
  const toast = useToast();
  const [workflowProfile, setWorkflowProfile] = useState<WorkflowProfileId>('flexible');
  const [c, setC] = useState<ProjectCore>({
    companyId: ws.activeCompanyId || undefined,
    origin: 'assigned',
    name: '',
    department: '',
    owner: '',
    description: '',
    priority: 'Medium',
    assignedBy: '',
    referenceBrief: '',
    opportunity: '',
  });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (patch: Partial<ProjectCore>) => setC((x) => ({ ...x, ...patch }));

  // Deduplicated existing departments & owners (case-insensitive)
  const existingDepts = Array.from(
    state.projects.reduce((m, p) => {
      const t = p.department.trim();
      if (t && !m.has(t.toLowerCase())) m.set(t.toLowerCase(), t);
      return m;
    }, new Map<string, string>()).values(),
  );
  const existingOwners = Array.from(
    state.projects.reduce((m, p) => {
      const t = p.owner.trim();
      if (t && !m.has(t.toLowerCase())) m.set(t.toLowerCase(), t);
      return m;
    }, new Map<string, string>()).values(),
  );

  const submit = () => {
    const e: string[] = [];
    if (!c.name.trim()) e.push(tr('Project Name is required', 'Nama Proyek wajib diisi'));
    setErrors(e);
    if (e.length) return;
    // Normalize department casing to match existing department if same (case-insensitive)
    const rawDept = c.department.trim();
    const matchedDept = rawDept
      ? existingDepts.find((d) => d.toLowerCase() === rawDept.toLowerCase()) || rawDept
      : '';
    const p = newProject(
      { ...c, name: c.name.trim(), department: matchedDept, owner: c.owner.trim() },
      { workflowProfile },
    );
    update((d) => {
      d.projects.push(p);
    });
    toast(tr('Project registered', 'Proyek berhasil didaftarkan'));
    nav(`/planning/${p.id}/assessment`);
  };

  return (
    <div style={{ maxWidth: 820 }}>
      <BackLink to="/projects">Projects</BackLink>
      <PageHeader
        title={tr('Create Project', 'Buat Proyek')}
        desc={tr('Register a new project. Next, you will complete the project assessment.', 'Daftarkan proyek baru. Selanjutnya Anda akan mengisi Project Assessment.')}
      />
      <Card>
        <div className="stack">
          <Field label={tr('Project Origin', 'Asal Proyek')} required>
            <div className="radio-cards">
              {(
                [
                  ['assigned', tr('Management-Assigned', 'Ditugaskan Manajemen'), tr('The project was assigned by management.', 'Proyek ditugaskan oleh manajemen.')],
                  ['self', tr('Self-Initiated', 'Inisiatif Sendiri'), tr('You initiated it from a business opportunity or need.', 'Anda menginisiasi dari peluang atau kebutuhan bisnis.')],
                ] as [Origin, string, string][]
              ).map(([v, t, d]) => (
                <button type="button" key={v} className={`radio-card ${c.origin === v ? 'on' : ''}`} onClick={() => set({ origin: v })}>
                  <b>{t}</b>
                  <span>{d}</span>
                </button>
              ))}
            </div>
          </Field>
          {ws.companies.length > 0 && (
            <Field label={tr('Company / Workspace (optional)', 'Perusahaan / Workspace (opsional)')}>
              <Select
                value={c.companyId || ''}
                onChange={(v) => set({ companyId: v || undefined })}
                placeholder={tr('— Unassigned —', '— Tanpa Perusahaan —')}
                options={ws.companies.map((co) => ({ value: co.id, label: co.name }))}
              />
            </Field>
          )}
          <Field
            label={tr('Workflow Profile', 'Profil Workflow')}
            hint={WORKFLOW_PROFILE_PRESETS[workflowProfile].description[lang]}
          >
            <Select<WorkflowProfileId>
              value={workflowProfile}
              onChange={(v) => setWorkflowProfile(v)}
              options={(
                ['flexible', 'standard_full', 'lightweight_execution', 'strategy_only', 'custom'] as WorkflowProfileId[]
              ).map((id) => ({
                value: id,
                label: WORKFLOW_PROFILE_PRESETS[id].label[lang],
              }))}
            />
          </Field>
          <div className="grid g2">
            <Field label={tr('Project Name', 'Nama Proyek')} required>
              <TextInput value={c.name} onChange={(v) => set({ name: v })} />
            </Field>
            <Field label={tr('Priority', 'Prioritas')}>
              <Select<Priority>
                value={c.priority}
                onChange={(v) => set({ priority: v })}
                options={(['Low', 'Medium', 'High'] as Priority[]).map((x) => ({ value: x, label: priorityLabel(x, tr) }))}
              />
            </Field>
            <Field label={tr('Department (optional)', 'Departemen (opsional)')}>
              <input
                className="input"
                list="dept-list"
                value={c.department}
                placeholder={tr('Choose existing or type new…', 'Pilih yang ada atau ketik baru…')}
                onChange={(e) => set({ department: e.target.value })}
              />
              <datalist id="dept-list">
                {existingDepts.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
              {existingDepts.length > 0 && (
                <div className="quick-chips">
                  {existingDepts.map((d) => {
                    const active = c.department.trim().toLowerCase() === d.toLowerCase();
                    return (
                      <button
                        type="button"
                        key={d}
                        className={`quick-chip ${active ? 'on' : ''}`}
                        onClick={() => set({ department: d })}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              )}
            </Field>
            <Field label={tr('Project Owner (optional)', 'Project Owner (opsional)')}>
              <input
                className="input"
                list="owner-list"
                value={c.owner}
                onChange={(e) => set({ owner: e.target.value })}
              />
              <datalist id="owner-list">
                {existingOwners.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </Field>
          </div>
          <Field label={tr('Initial Description (optional)', 'Deskripsi Awal (opsional)')}>
            <TextArea value={c.description} onChange={(v) => set({ description: v })} rows={3} aiContext="project_description" />
          </Field>
          {c.origin === 'assigned' ? (
            <div className="grid g2">
              <Field label={tr('Assigned By (optional)', 'Assigned By (opsional)')}>
                <TextInput value={c.assignedBy} onChange={(v) => set({ assignedBy: v })} />
              </Field>
              <Field label={tr('Reference Brief / Instruction (link or note)', 'Brief / Instruksi Referensi (tautan atau catatan)')}>
                <TextInput value={c.referenceBrief} onChange={(v) => set({ referenceBrief: v })} />
              </Field>
            </div>
          ) : (
            <Field label={tr('Business Opportunity / Reason (optional)', 'Peluang / Alasan Bisnis (opsional)')}>
              <TextArea value={c.opportunity} onChange={(v) => set({ opportunity: v })} rows={3} aiContext="problem_opportunity" />
            </Field>
          )}
          <Alerts errors={errors} />
          <div className="row gap">
            <button className="btn" onClick={submit}>
              {tr('Register & Continue to Assessment', 'Daftarkan & Lanjut ke Assessment')}
            </button>
            <Link className="btn ghost" to="/projects">
              {tr('Cancel', 'Batal')}
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ---- Hubs ---- */
export function HubPlanning() {
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const list = ws.projects.filter((p) => !isApproved(p));
  return (
    <div>
      <PageHeader
        title="Planning"
        desc={tr('Registration, assessment, proposal, and approval tracking for projects before execution.', 'Pendaftaran, assessment, proposal, dan pelacakan approval sebelum eksekusi.')}
        actions={
          <Link className="btn" to="/projects/new">
            + {tr('New Project', 'Proyek Baru')}
          </Link>
        }
      />
      {!list.length ? (
        <Empty title={tr('No project in planning', 'Tidak ada proyek dalam perencanaan')} desc={tr('Create a new project to start planning.', 'Buat proyek baru untuk mulai merencanakan.')} />
      ) : (
        <div className="grid g2">
          {list.map((p) => (
            <ProjectCard key={p.id} p={p} lang={lang} />
          ))}
        </div>
      )}
    </div>
  );
}

export function HubMonitoring() {
  const ws = useWorkspace();
  const { tr } = useT();
  const list = ws.projects.filter(
    (p) =>
      p.status !== 'completed' &&
      p.status !== 'cancelled' &&
      (p.status === 'executing' || canAccessProjectPhase(p, 'monitoring')),
  );
  return (
    <div>
      <PageHeader
        title="Monitoring"
        desc={tr('Track activities, budget, and progress of approved projects that are running.', 'Pantau aktivitas, anggaran, dan progress proyek yang sudah disetujui dan sedang berjalan.')}
      />
      {!list.length ? (
        <Empty title={tr('No project is executing', 'Belum ada proyek yang berjalan')} desc={tr('Projects appear here once their proposal is approved.', 'Proyek muncul di sini setelah proposalnya disetujui.')} />
      ) : (
        <div className="grid g2">
          {list.map((p) => {
            const h = healthOf(p);
            return (
              <Link key={p.id} to={`/monitoring/${p.id}/overview`} className="card proj-card">
                <div className="row between" style={{ marginBottom: 6 }}>
                  <Badge tone={healthTone(h.level)}>{healthLabel(h.level, tr)}</Badge>
                  <small className="muted">{pct(p.overallProgress)}</small>
                </div>
                <h3>{p.name}</h3>
                <p className="muted" style={{ margin: '4px 0 12px' }}>
                  {p.department} · {p.owner}
                </p>
                <ProgressBar value={p.overallProgress} />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function HubReports() {
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const list = ws.projects.filter((p) => canAccessProjectPhase(p, 'reports'));
  const docs = ws.projects.flatMap((p) => [
    ...p.versions.map((v) => ({
      key: v.id,
      p,
      type: tr('Proposal', 'Proposal'),
      label: `v${v.version}`,
      date: v.createdAt,
      to: `/planning/${p.id}/preview`,
    })),
    ...p.progressReports.map((r) => ({
      key: r.id,
      p,
      type: tr('Progress Report', 'Laporan Progress'),
      label: `${fmtDate(r.periodStart, lang)} – ${fmtDate(r.periodEnd, lang)}`,
      date: r.createdAt,
      to: `/monitoring/${p.id}/progress`,
    })),
    ...(p.finalReport.generatedAt
      ? [
          {
            key: p.id + 'final',
            p,
            type: tr('Final Report', 'Laporan Akhir'),
            label: p.closure ? (p.closure.status === 'completed' ? tr('Completed', 'Selesai') : tr('Cancelled', 'Dibatalkan')) : '',
            date: p.finalReport.generatedAt,
            to: `/reports/${p.id}/final`,
          },
        ]
      : []),
  ]);
  docs.sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div>
      <PageHeader
        title="Reports"
        desc={tr('KPI evaluation, final budget summary, project evaluation, final reports, and the report archive.', 'Evaluasi KPI, ringkasan anggaran akhir, evaluasi proyek, laporan akhir, dan arsip laporan.')}
      />
      <div className="stack" style={{ gap: 20 }}>
        <Card title={tr('Projects ready for evaluation', 'Proyek siap dievaluasi')}>
          {list.length ? (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {list.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link to={`/reports/${p.id}/kpi`}>
                          <b>{p.name}</b>
                        </Link>
                        <div className="muted">{p.owner}</div>
                      </td>
                      <td>
                        <Badge tone={statusTone(p.status)}>{statusLabel(p.status, tr)}</Badge>
                      </td>
                      <td className="num">{pct(p.overallProgress)}</td>
                      <td className="num">
                        <Link className="btn ghost sm" to={`/reports/${p.id}/final`}>
                          {tr('Final Report', 'Laporan Akhir')}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">{tr('Approved projects will appear here.', 'Proyek yang disetujui akan muncul di sini.')}</p>
          )}
        </Card>
        <Card title={tr('Report Archive', 'Arsip Laporan')}>
          {docs.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{tr('Document', 'Dokumen')}</th>
                    <th>{tr('Project', 'Proyek')}</th>
                    <th>{tr('Detail', 'Detail')}</th>
                    <th>{tr('Date', 'Tanggal')}</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.key}>
                      <td>
                        <Link to={d.to}>{d.type}</Link>
                      </td>
                      <td>{d.p.name}</td>
                      <td>{d.label}</td>
                      <td>{fmtDate(d.date, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">{tr('No documents yet.', 'Belum ada dokumen.')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
