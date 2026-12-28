/**
 * Phase F3A — Project Workflow Settings Modal
 *
 * Gives users direct, reversible, auditable control over a project's workflow profile,
 * individual component requirements (Required / Optional / Not Applicable), and
 * separate Information Status (Empty / Pending + Reason / Completed).
 *
 * Architectural Guarantees:
 * - Rendered via `createPortal(..., document.body)` (never overlapped by `.rail`).
 * - Opening settings on a legacy project does NOT mutate `project` or write to IndexedDB.
 * - Unsaved changes remain strictly in local component state; Cancel restores previous state
 *   with zero audit entries.
 * - Save Changes commits atomically via `commitWorkflowSettingsDraft()` + `useStore().update()`.
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project, WorkflowComponentKey, WorkflowProfileId, WorkflowRequirement } from '../types';
import { useStore, useT } from '../store';
import { Alerts, useToast } from '../ui';
import { fmtDateTime } from '../format';
import {
  ALL_WORKFLOW_COMPONENTS,
  WORKFLOW_COMPONENT_METADATA,
  WORKFLOW_PROFILE_PRESETS,
  applyDraftComponentRequirement,
  applyDraftProfileSelection,
  commitWorkflowSettingsDraft,
  computeProjectWorkflowReadiness,
  createWorkflowSettingsDraft,
  getComponentInfoStatus,
  resolveProjectWorkflowConfig,
  type WorkflowSettingsDraft,
} from '../workflow/adaptiveConfig';

const PROFILES_ORDER: WorkflowProfileId[] = [
  'flexible',
  'standard_full',
  'lightweight_execution',
  'strategy_only',
  'custom',
];

export function ProjectWorkflowSettingsModal({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const { update } = useStore();
  const { tr, lang } = useT();
  const toast = useToast();

  const resolved = useMemo(() => resolveProjectWorkflowConfig(project), [project]);
  const [draft, setDraft] = useState<WorkflowSettingsDraft>(() => createWorkflowSettingsDraft(project));
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const counts = useMemo(() => {
    let required = 0;
    let optional = 0;
    let notApplicable = 0;
    for (const k of ALL_WORKFLOW_COMPONENTS) {
      const r = draft.components[k].requirement;
      if (r === 'required') required++;
      else if (r === 'optional') optional++;
      else notApplicable++;
    }
    return { required, optional, notApplicable };
  }, [draft]);

  const currentReadiness = useMemo(() => computeProjectWorkflowReadiness(project), [project]);

  const handleProfileChange = (nextProfile: WorkflowProfileId) => {
    setErrors([]);
    setDraft((prev) => applyDraftProfileSelection(prev, nextProfile));
  };

  const handleRequirementChange = (comp: WorkflowComponentKey, nextReq: WorkflowRequirement) => {
    setErrors([]);
    const res = applyDraftComponentRequirement(draft, comp, nextReq);
    if (!res.ok) {
      setErrors([res.error]);
      return;
    }
    setDraft(res.draft);
  };

  const handleTogglePending = (comp: WorkflowComponentKey, checked: boolean) => {
    setErrors([]);
    setDraft((prev) => ({
      ...prev,
      components: {
        ...prev.components,
        [comp]: {
          ...prev.components[comp],
          isPending: checked,
          pendingReason: checked ? prev.components[comp].pendingReason : '',
        },
      },
    }));
  };

  const handlePendingReasonChange = (comp: WorkflowComponentKey, value: string) => {
    setErrors([]);
    setDraft((prev) => ({
      ...prev,
      components: {
        ...prev.components,
        [comp]: {
          ...prev.components[comp],
          pendingReason: value,
        },
      },
    }));
  };

  const handleSave = () => {
    const actor = project.owner?.trim() || 'User';
    const compiled = commitWorkflowSettingsDraft(project, draft, { actor });
    if (!compiled.ok) {
      setErrors(compiled.errors);
      return;
    }
    if (compiled.changedCount === 0 && !resolved.isVirtualLegacy) {
      toast(tr('No configuration changes to save', 'Tidak ada perubahan konfigurasi untuk disimpan'));
      onClose();
      return;
    }

    update((d) => {
      const target = d.projects.find((x) => x.id === project.id);
      if (!target) return;
      target.workflowConfig = compiled.config;
      target.history.unshift({
        id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()),
        ts: compiled.config.updatedAt,
        text: {
          en: `Workflow settings updated (${WORKFLOW_PROFILE_PRESETS[compiled.config.profile].label.en}, ${compiled.changedCount} change(s))`,
          id: `Pengaturan workflow diperbarui (${WORKFLOW_PROFILE_PRESETS[compiled.config.profile].label.id}, ${compiled.changedCount} perubahan)`,
        },
      });
    });

    toast(tr('Workflow settings saved', 'Pengaturan workflow berhasil disimpan'));
    onClose();
  };

  const handleCancel = () => {
    setDraft(createWorkflowSettingsDraft(project));
    setErrors([]);
    onClose();
  };

  const reqButtonStyle = (active: boolean, tone: WorkflowRequirement, disabled: boolean) => {
    if (disabled) {
      return {
        padding: '4px 9px',
        fontSize: 11.5,
        borderRadius: 7,
        border: '1px solid rgba(15, 23, 42, 0.10)',
        background: active ? '#1e3a5f' : '#f1f5f9',
        color: active ? '#ffffff' : '#94a3b8',
        cursor: 'not-allowed',
        fontWeight: active ? 600 : 500,
      } as const;
    }
    if (!active) {
      return {
        padding: '4px 9px',
        fontSize: 11.5,
        borderRadius: 7,
        border: '1px solid rgba(15, 23, 42, 0.12)',
        background: '#ffffff',
        color: '#475569',
        cursor: 'pointer',
        fontWeight: 500,
      } as const;
    }
    if (tone === 'required') {
      return {
        padding: '4px 9px',
        fontSize: 11.5,
        borderRadius: 7,
        border: '1px solid #1e3a5f',
        background: '#1e3a5f',
        color: '#ffffff',
        cursor: 'pointer',
        fontWeight: 600,
      } as const;
    }
    if (tone === 'optional') {
      return {
        padding: '4px 9px',
        fontSize: 11.5,
        borderRadius: 7,
        border: '1px solid #334155',
        background: '#334155',
        color: '#ffffff',
        cursor: 'pointer',
        fontWeight: 600,
      } as const;
    }
    return {
      padding: '4px 9px',
      fontSize: 11.5,
      borderRadius: 7,
      border: '1px solid #64748b',
      background: '#64748b',
      color: '#ffffff',
      cursor: 'pointer',
      fontWeight: 600,
    } as const;
  };

  const infoBadge = (status: 'empty' | 'pending' | 'completed') => {
    if (status === 'completed') {
      return {
        label: tr('Completed', 'Terisi'),
        bg: '#ecfdf5',
        color: '#065f46',
        border: '#a7f3d0',
      };
    }
    if (status === 'pending') {
      return {
        label: tr('Pending', 'Pending'),
        bg: '#fffbeb',
        color: '#92400e',
        border: '#fde68a',
      };
    }
    return {
      label: tr('Empty', 'Kosong'),
      bg: '#f1f5f9',
      color: '#475569',
      border: '#cbd5e1',
    };
  };

  return createPortal(
    <div
      className="modal-backdrop no-print"
      data-testid="workflow-settings-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        background: 'rgba(15, 23, 42, 0.48)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 18,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(920px, 96vw)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0,
          background: '#f8f9fb',
          color: '#1d1d1f',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '18px 22px 14px',
            background: '#ffffff',
            borderBottom: '1px solid rgba(15, 23, 42, 0.08)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#1e3a5f' }}>
              {tr('Project Workflow Settings', 'Pengaturan Workflow Proyek')}
            </div>
            <h2 style={{ fontSize: 18, marginTop: 2, color: '#1d1d1f' }}>{project.name}</h2>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {tr('Current Profile', 'Profil Saat Ini')}: <b>{WORKFLOW_PROFILE_PRESETS[resolved.profile].label[lang]}</b>
              {resolved.isVirtualLegacy && ` (${tr('Legacy virtual default — unsaved', 'Default virtual proyek lama — belum diubah')})`}
              {' · '}
              {tr('Readiness', 'Kesiapan')}: <b>{currentReadiness.readinessPercent}%</b>
              {!resolved.isVirtualLegacy && resolved.config.updatedAt
                ? ` · ${tr('Updated', 'Diperbarui')} ${fmtDateTime(resolved.config.updatedAt, lang)}`
                : ''}
            </div>
          </div>
          <button type="button" className="btn ghost sm" onClick={handleCancel} aria-label={tr('Close', 'Tutup')}>
            ✕
          </button>
        </div>

        {/* Scrollable Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {errors.length > 0 && <Alerts errors={errors} />}

          {/* Profile Selection Section */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid rgba(15, 23, 42, 0.08)',
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <div>
                <h3 style={{ fontSize: 14, color: '#1d1d1f' }}>{tr('Workflow Profile', 'Profil Workflow')}</h3>
                <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {tr(
                    'Switching profiles updates component requirements only. Existing project data is never deleted.',
                    'Mengganti profil hanya mengubah kebutuhan komponen. Data proyek yang sudah ada tidak pernah dihapus.',
                  )}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, fontSize: 11.5, color: '#475569' }}>
                <span><b>{counts.required}</b> {tr('Required', 'Wajib')}</span>
                <span>·</span>
                <span><b>{counts.optional}</b> {tr('Optional', 'Opsional')}</span>
                <span>·</span>
                <span><b>{counts.notApplicable}</b> {tr('N/A', 'Tidak Berlaku')}</span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              {PROFILES_ORDER.map((pid) => {
                const def = WORKFLOW_PROFILE_PRESETS[pid];
                const active = draft.profile === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    data-testid={`wf-profile-${pid}`}
                    onClick={() => handleProfileChange(pid)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: active ? '1.5px solid #1e3a5f' : '1px solid rgba(15, 23, 42, 0.10)',
                      background: active ? 'rgba(30, 58, 95, 0.06)' : '#f8f9fb',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: active ? '#1e3a5f' : '#1d1d1f' }}>
                      {def.label[lang]}
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
              {WORKFLOW_PROFILE_PRESETS[draft.profile].description[lang]}
            </div>
          </div>

          {/* 15 Components Configuration */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid rgba(15, 23, 42, 0.08)',
              borderRadius: 14,
              padding: '14px 16px',
            }}
          >
            <div style={{ marginBottom: 12 }}>
              <h3 style={{ fontSize: 14, color: '#1d1d1f' }}>
                {tr('Workflow Components (15)', 'Komponen Workflow (15)')}
              </h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                {tr(
                  'Requirement controls whether a component is Required, Optional, or Not Applicable. Information Status (Empty, Pending, Completed) is tracked separately — Completed means populated, not approved.',
                  'Kebutuhan mengatur apakah komponen Wajib, Opsional, atau Tidak Berlaku. Status Informasi (Kosong, Pending, Terisi) dicatat terpisah — Terisi berarti data ada, bukan berarti disetujui.',
                )}
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ALL_WORKFLOW_COMPONENTS.map((compKey) => {
                const meta = WORKFLOW_COMPONENT_METADATA[compKey];
                const entry = draft.components[compKey];
                const baseInfoStatus = getComponentInfoStatus(project, compKey);
                const effectiveInfoStatus: 'empty' | 'pending' | 'completed' =
                  baseInfoStatus === 'completed'
                    ? 'completed'
                    : entry.requirement !== 'not_applicable' && entry.isPending
                      ? 'pending'
                      : 'empty';
                const badge = infoBadge(effectiveInfoStatus);

                return (
                  <div
                    key={compKey}
                    data-testid={`wf-comp-row-${compKey}`}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid rgba(15, 23, 42, 0.08)',
                      background: entry.requirement === 'not_applicable' ? '#f8fafc' : '#ffffff',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <b style={{ fontSize: 13, color: '#1d1d1f' }}>{meta.label[lang]}</b>
                          <span
                            data-testid={`wf-info-status-${compKey}`}
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              padding: '1.5px 7px',
                              borderRadius: 99,
                              background: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {badge.label}
                          </span>
                          {entry.governanceLocked && (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 600,
                                padding: '1.5px 7px',
                                borderRadius: 99,
                                background: '#fef2f2',
                                color: '#991b1b',
                                border: '1px solid #fecaca',
                              }}
                            >
                              {tr('Governance Locked', 'Terkunci Tata Kelola')}
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                          {meta.description[lang]}
                        </div>
                        {entry.governanceLocked && entry.governanceLockReason && (
                          <div style={{ fontSize: 11.5, color: '#991b1b', marginTop: 3 }}>
                            {entry.governanceLockReason}
                          </div>
                        )}
                      </div>

                      {/* 3-State Requirement Control */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        {(
                          [
                            ['required', tr('Required', 'Wajib')],
                            ['optional', tr('Optional', 'Opsional')],
                            ['not_applicable', tr('Not Applicable', 'Tidak Berlaku')],
                          ] as [WorkflowRequirement, string][]
                        ).map(([reqVal, reqLabel]) => {
                          const disabled = entry.governanceLocked && reqVal !== 'required';
                          return (
                            <button
                              key={reqVal}
                              type="button"
                              disabled={disabled}
                              data-testid={`wf-req-${compKey}-${reqVal}`}
                              style={reqButtonStyle(entry.requirement === reqVal, reqVal, disabled)}
                              onClick={() => handleRequirementChange(compKey, reqVal)}
                            >
                              {reqLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Separate Pending Status Control (only when applicable & not already populated) */}
                    {entry.requirement !== 'not_applicable' && baseInfoStatus !== 'completed' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingTop: 2 }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            data-testid={`wf-pending-toggle-${compKey}`}
                            checked={entry.isPending}
                            onChange={(e) => handleTogglePending(compKey, e.target.checked)}
                          />
                          {tr('Mark information as Pending', 'Tandai informasi sebagai Pending')}
                        </label>
                        {entry.isPending && (
                          <input
                            type="text"
                            className="input"
                            data-testid={`wf-pending-reason-${compKey}`}
                            style={{ flex: '1 1 240px', padding: '4px 9px', fontSize: 12 }}
                            placeholder={tr('Reason why information is currently unavailable (required)…', 'Alasan mengapa informasi belum tersedia (wajib)…')}
                            value={entry.pendingReason}
                            onChange={(e) => handlePendingReasonChange(compKey, e.target.value)}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Audit Change Note */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid rgba(15, 23, 42, 0.08)',
              borderRadius: 14,
              padding: '12px 16px',
            }}
          >
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
              {tr('Change Reason (optional — recorded in workflow audit log)', 'Alasan Perubahan (opsional — dicatat di log audit workflow)')}
            </label>
            <input
              type="text"
              className="input"
              data-testid="wf-change-reason"
              placeholder={tr('e.g. Internal creative task does not require formal budget or KPI', 'cth. Tugas kreatif internal tidak memerlukan anggaran atau KPI formal')}
              value={draft.changeReason}
              onChange={(e) => setDraft((prev) => ({ ...prev, changeReason: e.target.value }))}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 22px',
            background: '#ffffff',
            borderTop: '1px solid rgba(15, 23, 42, 0.08)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span className="muted" style={{ fontSize: 12 }}>
            {tr('Changes apply immediately after saving. Cancel discards all unsaved edits.', 'Perubahan berlaku segera setelah disimpan. Batal membuang seluruh edit yang belum disimpan.')}
          </span>
          <div className="row gap">
            <button type="button" className="btn ghost" data-testid="wf-cancel-btn" onClick={handleCancel}>
              {tr('Cancel Changes', 'Batal')}
            </button>
            <button type="button" className="btn primary" data-testid="wf-save-btn" onClick={handleSave}>
              {tr('Save Changes', 'Simpan Perubahan')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
