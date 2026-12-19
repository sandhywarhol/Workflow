import { useT } from '../store';
import { ProjectShell } from '../Shell';
import { Assessment, ProposalBuilder, ProposalPreview, Approval } from './Planning';
import { Overview, Activities, BudgetTracking, ProgressReports } from './Monitoring';
import { KpiEvaluation, FinalBudgetSummary, Evaluation, FinalReport } from './Reports';
import { ProjectStoryboards } from './Storyboard';

export function PlanningShell() {
  const { tr } = useT();
  return (
    <ProjectShell
      phase="planning"
      title="Planning"
      steps={[
        { key: 'assessment', label: 'Project Assessment', render: (p, ro) => <Assessment p={p} ro={ro} /> },
        { key: 'proposal', label: 'Proposal Builder', render: (p, ro) => <ProposalBuilder p={p} ro={ro} /> },
        { key: 'preview', label: 'Proposal Preview', render: (p) => <ProposalPreview p={p} /> },
        { key: 'approval', label: tr('Approval Tracking', 'Approval Tracking'), render: (p) => <Approval p={p} /> },
        { key: 'storyboard', label: 'Storyboard', render: (p) => <ProjectStoryboards p={p} /> },
      ]}
    />
  );
}
export function MonitoringShell() {
  const { tr } = useT();
  return (
    <ProjectShell
      phase="monitoring"
      title="Monitoring"
      steps={[
        { key: 'overview', label: 'Project Overview', render: (p, ro) => <Overview p={p} ro={ro} /> },
        { key: 'activities', label: tr('Activity Tracking', 'Activity Tracking'), render: (p, ro) => <Activities p={p} ro={ro} /> },
        { key: 'budget', label: tr('Budget Tracking', 'Budget Tracking'), render: (p, ro) => <BudgetTracking p={p} ro={ro} /> },
        { key: 'progress', label: 'Progress Report', render: (p, ro) => <ProgressReports p={p} ro={ro} /> },
        { key: 'proposal', label: 'Proposal', render: (p) => <ProposalPreview p={p} /> },
        { key: 'storyboard', label: 'Storyboard', render: (p) => <ProjectStoryboards p={p} /> },
      ]}
    />
  );
}
export function ReportsShell() {
  const { tr } = useT();
  return (
    <ProjectShell
      phase="reports"
      title="Reports"
      steps={[
        { key: 'kpi', label: tr('KPI Evaluation', 'Evaluasi KPI'), render: (p, ro) => <KpiEvaluation p={p} ro={ro} /> },
        { key: 'budget', label: tr('Final Budget', 'Anggaran Akhir'), render: (p, ro) => <FinalBudgetSummary p={p} ro={ro} /> },
        { key: 'evaluation', label: tr('Project Evaluation', 'Evaluasi Proyek'), render: (p, ro) => <Evaluation p={p} ro={ro} /> },
        { key: 'final', label: tr('Final Report & Closure', 'Laporan Akhir & Penutupan'), render: (p, ro) => <FinalReport p={p} ro={ro} /> },
        { key: 'proposal', label: 'Proposal', render: (p) => <ProposalPreview p={p} /> },
      ]}
    />
  );
}
