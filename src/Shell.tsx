import { ReactNode, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { Project, Status } from './types';
import { useProject, useStore, useT, useWorkspace } from './store';
import { Badge, BackLink, Empty, PageHeader, cx, useToast } from './ui';
import { IconSettings } from './icons';
import { statusLabel, statusTone } from './format';
import { isApproved } from './calc';
import { canAccessProjectPhase } from './workflow/adaptiveConfig';
import { ProjectWorkflowSettingsModal } from './components/ProjectWorkflowSettingsModal';

export type Phase = 'planning' | 'monitoring' | 'reports';
export interface StepDef {
  key: string;
  label: string;
  render: (p: Project, ro: boolean) => ReactNode;
}

export function projectHome(p: Project) {
  const s: Status = p.status;
  if (s === 'executing') return `/monitoring/${p.id}/overview`;
  if (s === 'completed' || s === 'cancelled') return `/reports/${p.id}/final`;
  if (s === 'in_review' || s === 'rejected') return `/planning/${p.id}/approval`;
  if (s === 'assessment') return `/planning/${p.id}/assessment`;
  return `/planning/${p.id}/proposal`;
}

export function ProjectShell({ phase, steps, title }: { phase: Phase; steps: StepDef[]; title: string }) {
  const { id, step } = useParams();
  const p = useProject(id);
  const { update } = useStore();
  const ws = useWorkspace();
  const { tr } = useT();
  const nav = useNavigate();
  const toast = useToast();
  const [wfSettingsOpen, setWfSettingsOpen] = useState(false);
  if (!p)
    return (
      <Empty
        title={tr('Project not found', 'Proyek tidak ditemukan')}
        action={<BackLink to={`/${phase}`}>{tr('Back', 'Kembali')}</BackLink>}
      />
    );
  const cur = steps.find((s) => s.key === step) || steps[0];
  const closed = p.status === 'completed' || p.status === 'cancelled';
  const ro =
    phase === 'planning'
      ? !p.revisingProposal && ['in_review', 'executing', 'completed', 'cancelled', 'rejected'].includes(p.status)
      : closed;
  const blocked = !canAccessProjectPhase(p, phase);

  const deleteProject = () => {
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
    nav('/projects');
  };

  return (
    <div>
      <BackLink to={`/${phase}`}>{title}</BackLink>
      <PageHeader
        title={p.name}
        desc={`${p.department} · ${p.owner}`}
        companyIdOverride={p.companyId}
        actions={
          <div className="row gap wrap">
            {ws.companies.length > 0 && (
              <select
                className="input"
                aria-label="Company"
                style={{ width: 'auto', minWidth: 150, padding: '5px 10px', fontSize: 12.5 }}
                value={p.companyId || ''}
                onChange={(e) => {
                  const cid = e.target.value || undefined;
                  update((d) => {
                    const target = d.projects.find((x) => x.id === p.id);
                    if (target) target.companyId = cid;
                  });
                  toast(tr('Company updated', 'Perusahaan diperbarui'));
                }}
              >
                <option value="">{tr('No company', 'Tanpa perusahaan')}</option>
                {ws.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <Badge tone={statusTone(p.status)}>{statusLabel(p.status, tr)}</Badge>
            <button
              type="button"
              className="btn ghost sm"
              data-testid="open-workflow-settings-btn"
              onClick={() => setWfSettingsOpen(true)}
            >
              <IconSettings /> {tr('Workflow Settings', 'Pengaturan Workflow')}
            </button>
            <button type="button" className="btn ghost sm danger-text" onClick={deleteProject}>
              {tr('Delete Project', 'Hapus Proyek')}
            </button>
          </div>
        }
      />
      <nav className="tabs" style={{ flexWrap: 'wrap', borderRadius: 16 }}>
        {steps.map((s) => (
          <NavLink key={s.key} to={`/${phase}/${p.id}/${s.key}`} className={cx(s.key === cur.key && 'active')}>
            {s.label}
          </NavLink>
        ))}
      </nav>
      {blocked ? (
        <Empty
          title={tr('This project has not been approved yet', 'Proyek ini belum disetujui')}
          desc={tr(
            'Monitoring and final reporting open after the proposal is approved.',
            'Monitoring dan laporan akhir terbuka setelah proposal disetujui.',
          )}
          action={
            <NavLink className="btn" to={projectHome(p)}>
              {tr('Go to planning', 'Ke perencanaan')}
            </NavLink>
          }
        />
      ) : (
        cur.render(p, ro)
      )}
      {wfSettingsOpen && (
        <ProjectWorkflowSettingsModal project={p} onClose={() => setWfSettingsOpen(false)} />
      )}
    </div>
  );
}
