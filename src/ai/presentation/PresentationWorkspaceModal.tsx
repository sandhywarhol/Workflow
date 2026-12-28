import { DragEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore, useT, useWorkspace } from '../../store';
import { Badge, useToast } from '../../ui';
import { resolveAiSettings } from '../service';
import { loadCompanyKnowledgeState, type CompanyKnowledgeState } from '../companyKnowledge';
import {
  addDocumentToWorkspace,
  analyzeDesignReferenceFile,
  BUILTIN_DESIGN_PRESETS,
  createCustomDesignPreset,
  createPresentationWorkspace,
  deleteCustomDesignPreset,
  filterWorkspacesByCompany,
  generateOrRevisePresentation,
  loadDesignPresetStore,
  loadPresentationsState,
  removeOrArchiveWorkspaceDocument,
  resolveActiveDesignPreset,
  saveDesignPresetStore,
  savePresentationsState,
  upsertPresentationWorkspace,
  DEFAULT_SLIDE_TRANSITION,
  TRANSITION_DURATION_PRESETS,
  type CoverArchetypeId,
  type CustomDesignPresetStoreState,
  type DesignReferenceFidelityMode,
  type PresentationAttachmentSummary,
  type PresentationRecord,
  type PresentationStoreState,
  type PresentationWorkspace,
  type SlideTransitionType,
} from './index';

interface Props {
  open: boolean;
  initialPresentationId?: string;
  initialInstruction?: string;
  sessionId?: string;
  onClose: () => void;
  onGenerated?: (summary: PresentationAttachmentSummary, chatMessage: string) => void;
}

export function PresentationWorkspaceModal({
  open,
  initialPresentationId,
  initialInstruction,
  sessionId,
  onClose,
  onGenerated,
}: Props) {
  const { state } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const toast = useToast();

  const [store, setStore] = useState<PresentationStoreState | null>(null);
  const [presetStore, setPresetStore] = useState<CustomDesignPresetStoreState | null>(null);
  const [ckState, setCkState] = useState<CompanyKnowledgeState | undefined>(undefined);
  const [activeId, setActiveId] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [analyzingRef, setAnalyzingRef] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const designRefInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setErrorMsg(null);
    Promise.all([loadPresentationsState(), loadCompanyKnowledgeState(), loadDesignPresetStore()]).then(
      async ([pState, ck, dPresets]) => {
        if (!alive) return;
        setCkState(ck);
        setPresetStore(dPresets);
      let nextState = pState;
      let targetId = initialPresentationId || '';
      const existingList = filterWorkspacesByCompany(nextState.workspaces || [], ws.activeCompanyId);

      if (targetId && existingList.some((w) => w.presentationId === targetId)) {
        setStore(nextState);
        setActiveId(targetId);
        return;
      }

      if (existingList.length === 0 || initialInstruction) {
        const created = createPresentationWorkspace({
          title: '',
          instructions: initialInstruction || '',
          language: lang,
          companyId: ws.activeCompanyId || undefined,
          sessionId,
          includeCompanyKnowledge: false,
          selectedCompanyId: ws.activeCompanyId || undefined,
          selectedProjectId: undefined,
          includeProfessionalKnowledge: true,
        });
        nextState = upsertPresentationWorkspace(nextState, created);
        await savePresentationsState(nextState);
        targetId = created.presentationId;
      } else {
        targetId = existingList[0].presentationId;
      }
      if (!alive) return;
      setStore(nextState);
      setActiveId(targetId);
    });
    return () => {
      alive = false;
    };
  }, [open, initialPresentationId, initialInstruction, lang, sessionId, ws.activeCompanyId]);

  if (!open) return null;

  const workspaces = filterWorkspacesByCompany(store?.workspaces || [], ws.activeCompanyId);
  const activeWs = workspaces.find((w) => w.presentationId === activeId) || workspaces[0];
  const latestRecord: PresentationRecord | undefined = activeWs
    ? (store?.presentations || []).find(
        (p) => p.id === activeWs.latestPresentationId || p.id === activeWs.presentationId,
      )
    : undefined;

  const persistWorkspace = async (nextWs: PresentationWorkspace) => {
    if (!store) return;
    const nextState = upsertPresentationWorkspace(store, nextWs);
    setStore(nextState);
    await savePresentationsState(nextState);
  };

  const handleCreateNew = async () => {
    if (!store || generating) return;
    const created = createPresentationWorkspace({
      language: lang,
      companyId: ws.activeCompanyId || undefined,
      sessionId,
      includeCompanyKnowledge: false,
      selectedCompanyId: ws.activeCompanyId || undefined,
      includeProfessionalKnowledge: true,
    });
    const nextState = upsertPresentationWorkspace(store, created);
    setStore(nextState);
    setActiveId(created.presentationId);
    setErrorMsg(null);
    await savePresentationsState(nextState);
    toast(tr('Created new isolated Presentation Workspace', 'Presentation Workspace terisolasi baru dibuat'));
  };

  const handleFiles = async (files: FileList | File[]) => {
    if (!store || !activeWs) return;
    const arr = Array.from(files);
    if (arr.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    let curState = store;
    try {
      for (const f of arr) {
        const buf = await f.arrayBuffer();
        const res = await addDocumentToWorkspace(curState, activeWs.presentationId, {
          fileName: f.name,
          sizeBytes: f.size,
          arrayBuffer: buf,
        });
        curState = res.state;
        if (!res.ok) {
          toast(
            tr(`Failed to extract "${f.name}": ${res.error}`, `Gagal mengekstrak "${f.name}": ${res.error}`),
            'terra',
          );
        } else {
          toast(tr(`Added "${f.name}" to this presentation only`, `"${f.name}" ditambahkan khusus ke presentasi ini`), 'sage');
        }
      }
      setStore(curState);
      await savePresentationsState(curState);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer?.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleDocAction = async (docId: string, action: 'remove' | 'archive') => {
    if (!store || !activeWs) return;
    const res = removeOrArchiveWorkspaceDocument(store, activeWs.presentationId, docId, action);
    setStore(res.state);
    await savePresentationsState(res.state);
    if (res.archivedInstead) {
      toast(
        tr(
          'Referenced by an existing revision — archived instead of deleted to preserve provenance.',
          'Direferensikan oleh revisi sebelumnya — diarsipkan (tidak dihapus) untuk menjaga provenance.',
        ),
        'mustard',
      );
    } else if (res.removed) {
      toast(tr('Document removed from workspace', 'Dokumen dihapus dari workspace'));
    } else {
      toast(tr('Document archived', 'Dokumen diarsipkan'));
    }
  };

  const handleGenerate = async () => {
    if (!store || !activeWs || generating) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const instruction = [
        activeWs.title ? `Presentation Title: ${activeWs.title}` : '',
        activeWs.objective ? `Objective: ${activeWs.objective}` : '',
        activeWs.audience ? `Target Audience: ${activeWs.audience}` : '',
        activeWs.instructions ||
          (activeWs.language === 'en'
            ? 'Create a clear executive presentation grounded strictly in the provided sources.'
            : 'Buat presentasi eksekutif yang jelas berdasarkan dokumen sumber yang tersedia.'),
      ]
        .filter(Boolean)
        .join('\n');

      const selectedProject = activeWs.selectedProjectId
        ? ws.projects.find((p) => p.id === activeWs.selectedProjectId) || null
        : null;

      const scopedCompanyId = ws.activeCompanyId || activeWs.companyId || activeWs.selectedCompanyId;
      const res = await generateOrRevisePresentation({
        instruction,
        sessionId: sessionId || activeWs.sessionId,
        companyId: scopedCompanyId,
        activeProject: selectedProject,
        companyKnowledge: activeWs.includeCompanyKnowledge ? ckState : undefined,
        professionalDocs: state.knowledgeDocs || [],
        professionalChunks: state.knowledgeChunks || [],
        aiSettings: resolveAiSettings(state.settings.ai),
        appLang: activeWs.language,
        workspace: {
          ...activeWs,
          companyId: scopedCompanyId,
          selectedCompanyId: activeWs.includeCompanyKnowledge ? scopedCompanyId : activeWs.selectedCompanyId,
        },
        existingPresentation: latestRecord,
      });

      if (!res.ok || !res.summary) {
        setErrorMsg(res.error || tr('Failed to generate presentation', 'Gagal membuat presentasi'));
        return;
      }

      const reloaded = await loadPresentationsState();
      setStore(reloaded);
      toast(
        tr(
          `Presentation v${res.summary.revision} generated (${res.summary.slideCount} slides)`,
          `Presentasi v${res.summary.revision} selesai dibuat (${res.summary.slideCount} slide)`,
        ),
        'sage',
      );
      onGenerated?.(res.summary, res.chatMessage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const ckCompanyDocs =
    ckState && activeWs?.selectedCompanyId
      ? (ckState.documents || []).filter(
          (d) => d.companyId === activeWs.selectedCompanyId && d.status !== 'archived',
        )
      : [];

  return createPortal(
    <div
      className="modal-backdrop"
      data-testid="presentation-workspace-modal"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.48)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1200,
        padding: 20,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !generating) onClose();
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(1040px, 96vw)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0,
        }}
      >
        {/* Header */}
        <div
          className="row between wrap gap"
          style={{ padding: '14px 20px', borderBottom: '1px solid var(--line-dark)', background: '#f8fafc' }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#1e3a5f' }}>
              {tr('PRESENTATION WORKSPACE · ISOLATED DOCUMENTS', 'PRESENTATION WORKSPACE · DOKUMEN TERISOLASI')}
            </div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>
              {activeWs?.title || tr('Untitled Presentation Workspace', 'Presentation Workspace Baru')}
              {activeWs && (
                <small className="muted" style={{ marginLeft: 8, fontWeight: 500, fontFamily: 'var(--mono)' }}>
                  {activeWs.presentationId}
                </small>
              )}
            </div>
          </div>

          <div className="row gap wrap">
            {workspaces.length > 0 && (
              <select
                className="input"
                data-testid="select-pres-workspace"
                style={{ width: 'auto', maxWidth: 240, padding: '6px 10px', fontSize: 12 }}
                value={activeWs?.presentationId || ''}
                disabled={generating}
                onChange={(e) => setActiveId(e.target.value)}
              >
                {workspaces.map((w) => (
                  <option key={w.presentationId} value={w.presentationId}>
                    {(w.title || tr('Untitled', 'Tanpa Judul')).slice(0, 32)} · v{w.latestRevision} ({w.documents.filter((d) => d.status === 'ready').length} {tr('docs', 'dok')})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn ghost sm"
              data-testid="btn-new-pres-workspace"
              disabled={generating}
              onClick={() => void handleCreateNew()}
            >
              + {tr('New Workspace', 'Workspace Baru')}
            </button>
            <button type="button" className="btn ghost sm" disabled={generating} onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {/* Body */}
        {activeWs && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.05fr)',
              gap: 18,
              padding: 20,
              overflowY: 'auto',
            }}
          >
            {/* Left: Presentation Configuration */}
            <div className="stack" style={{ gap: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#1e3a5f', letterSpacing: '0.04em' }}>
                {tr('1. PRESENTATION DETAILS', '1. DETAIL PRESENTASI')}
              </div>

              <label className="stack" style={{ gap: 4 }}>
                <small className="muted">{tr('Presentation Title', 'Judul Presentasi')}</small>
                <input
                  className="input"
                  data-testid="pw-title"
                  value={activeWs.title}
                  disabled={generating}
                  placeholder={tr('e.g. Q2 Product Performance & Roadmap', 'cth. Performa Produk & Peta Jalan Q2')}
                  onChange={(e) => void persistWorkspace({ ...activeWs, title: e.target.value })}
                />
              </label>

              <label className="stack" style={{ gap: 4 }}>
                <small className="muted">{tr('Presentation Objective', 'Tujuan Presentasi')}</small>
                <input
                  className="input"
                  data-testid="pw-objective"
                  value={activeWs.objective}
                  disabled={generating}
                  placeholder={tr('e.g. Align leadership on Q2 priorities and budget', 'cth. Menyelaraskan manajemen terkait prioritas dan anggaran Q2')}
                  onChange={(e) => void persistWorkspace({ ...activeWs, objective: e.target.value })}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10 }}>
                <label className="stack" style={{ gap: 4 }}>
                  <small className="muted">{tr('Target Audience', 'Target Audiens')}</small>
                  <input
                    className="input"
                    data-testid="pw-audience"
                    value={activeWs.audience}
                    disabled={generating}
                    placeholder={tr('e.g. Executive Management / Client', 'cth. Manajemen Eksekutif / Klien')}
                    onChange={(e) => void persistWorkspace({ ...activeWs, audience: e.target.value })}
                  />
                </label>

                <label className="stack" style={{ gap: 4 }}>
                  <small className="muted">{tr('Slide Language', 'Bahasa Slide')}</small>
                  <select
                    className="input"
                    data-testid="pw-lang"
                    value={activeWs.language}
                    disabled={generating}
                    onChange={(e) =>
                      void persistWorkspace({ ...activeWs, language: e.target.value === 'en' ? 'en' : 'id' })
                    }
                  >
                    <option value="id">Indonesia</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>

              <label className="stack" style={{ gap: 4 }}>
                <small className="muted">
                  {activeWs.latestRevision > 0
                    ? tr('Revision Instructions / Additional Context', 'Instruksi Revisi / Konteks Tambahan')
                    : tr('Instructions / Additional Context', 'Instruksi / Konteks Tambahan')}
                </small>
                <textarea
                  className="input"
                  rows={4}
                  data-testid="pw-instructions"
                  value={activeWs.instructions}
                  disabled={generating}
                  placeholder={tr(
                    'Specify key points, desired slide focus, or revision requests…',
                    'Jelaskan poin utama, fokus slide yang diinginkan, atau permintaan revisi…',
                  )}
                  onChange={(e) => void persistWorkspace({ ...activeWs, instructions: e.target.value })}
                />
              </label>

              {/* Design Style & Reference (Strictly separated from Content Sources) */}
              {(() => {
                const customPresets = (presetStore?.presets || []).filter((p) => !p.archived);
                const resolved = resolveActiveDesignPreset({
                  designPresetId: activeWs.designPresetId,
                  customPresetId: activeWs.customPresetId,
                  customPresets,
                  designReference: activeWs.designReference,
                  coverArchetype: activeWs.coverArchetype,
                  designFreedom: activeWs.designFreedom,
                });
                const selectVal = activeWs.customPresetId
                  ? `custom:${activeWs.customPresetId}`
                  : activeWs.designPresetId || 'modern_corporate';

                return (
                  <div className="subcard stack" style={{ gap: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                    <div className="row between" style={{ alignItems: 'center' }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1e3a5f', letterSpacing: '0.04em' }}>
                        {tr('DESIGN STYLE & VISUAL REFERENCE', 'GAYA DESAIN & REFERENSI VISUAL')}
                      </div>
                      <div className="row" style={{ gap: 4 }}>
                        {[
                          resolved.preset.palette.coverBg,
                          resolved.preset.palette.primary,
                          resolved.preset.palette.accent,
                          resolved.preset.palette.bg,
                        ].map((hex, i) => (
                          <span
                            key={i}
                            title={`#${hex}`}
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: 3,
                              background: `#${hex}`,
                              border: '1px solid rgba(15,23,42,0.2)',
                              display: 'inline-block',
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <label className="stack" style={{ gap: 3 }}>
                        <small className="muted">{tr('Style Preset', 'Preset Gaya')}</small>
                        <select
                          className="input"
                          data-testid="pw-design-preset"
                          style={{ fontSize: 12, padding: '5px 8px' }}
                          value={selectVal}
                          disabled={generating}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v.startsWith('custom:')) {
                              void persistWorkspace({
                                ...activeWs,
                                customPresetId: v.slice(7),
                                designPresetId: undefined,
                              });
                            } else {
                              void persistWorkspace({
                                ...activeWs,
                                designPresetId: v,
                                customPresetId: undefined,
                              });
                            }
                          }}
                        >
                          <optgroup label={tr('Built-in Presets', 'Preset Bawaan')}>
                            {BUILTIN_DESIGN_PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </optgroup>
                          {customPresets.length > 0 && (
                            <optgroup label={tr('Saved Custom Presets', 'Preset Kustom Tersimpan')}>
                              {customPresets.map((p) => (
                                <option key={p.id} value={`custom:${p.id}`}>
                                  ★ {p.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </label>

                      <label className="stack" style={{ gap: 3 }}>
                        <small className="muted">{tr('Cover Composition', 'Komposisi Cover')}</small>
                        <select
                          className="input"
                          data-testid="pw-cover-archetype"
                          style={{ fontSize: 12, padding: '5px 8px' }}
                          value={activeWs.coverArchetype || ''}
                          disabled={generating}
                          onChange={(e) =>
                            void persistWorkspace({
                              ...activeWs,
                              coverArchetype: (e.target.value || undefined) as CoverArchetypeId | undefined,
                            })
                          }
                        >
                          <option value="">{tr('Auto (from Preset)', 'Otomatis (sesuai Preset)')}</option>
                          <option value="editorial_asymmetric">{tr('Editorial Asymmetric', 'Editorial Asimetris')}</option>
                          <option value="minimalist_corporate">{tr('Minimalist Corporate', 'Korporat Minimalis')}</option>
                          <option value="typography_dominant">{tr('Typography Dominant', 'Dominan Tipografi')}</option>
                          <option value="geometric_composition">{tr('Geometric Composition', 'Komposisi Geometris')}</option>
                          <option value="photography_dominant">{tr('Visual / Photography Dominant', 'Dominan Visual / Foto')}</option>
                          <option value="conceptual_visual">{tr('Conceptual Visual', 'Visual Konseptual')}</option>
                        </select>
                      </label>
                    </div>

                    {/* Native PowerPoint Slide Transitions (slide-to-slide only, On Click) */}
                    <div className="grid g2" style={{ gap: 10 }}>
                      <label className="stack" style={{ gap: 3 }}>
                        <small className="muted">{tr('Slide Transition (On Click)', 'Transisi Slide (On Click)')}</small>
                        <select
                          className="input"
                          data-testid="pw-slide-transition"
                          style={{ fontSize: 12, padding: '5px 8px' }}
                          value={activeWs.transition?.type || DEFAULT_SLIDE_TRANSITION.type}
                          disabled={generating}
                          onChange={(e) => {
                            const nextType = e.target.value as SlideTransitionType;
                            void persistWorkspace({
                              ...activeWs,
                              transition: {
                                type: nextType,
                                durationSec: activeWs.transition?.durationSec ?? DEFAULT_SLIDE_TRANSITION.durationSec,
                                advanceOnClick: true,
                              },
                            });
                          }}
                        >
                          <option value="fade">{tr('Fade (Default)', 'Fade (Default)')}</option>
                          <option value="push">{tr('Push', 'Push')}</option>
                          <option value="morph">{tr('Morph (PowerPoint 2019+/365)', 'Morph (PowerPoint 2019+/365)')}</option>
                          <option value="none">{tr('None (Disabled)', 'None (Nonaktif)')}</option>
                        </select>
                      </label>

                      <label className="stack" style={{ gap: 3 }}>
                        <small className="muted">{tr('Transition Duration', 'Durasi Transisi')}</small>
                        <select
                          className="input"
                          data-testid="pw-transition-duration"
                          style={{ fontSize: 12, padding: '5px 8px' }}
                          value={String(activeWs.transition?.durationSec ?? DEFAULT_SLIDE_TRANSITION.durationSec)}
                          disabled={generating || (activeWs.transition?.type || DEFAULT_SLIDE_TRANSITION.type) === 'none'}
                          onChange={(e) => {
                            const nextDur = Number(e.target.value) || DEFAULT_SLIDE_TRANSITION.durationSec;
                            void persistWorkspace({
                              ...activeWs,
                              transition: {
                                type: activeWs.transition?.type || DEFAULT_SLIDE_TRANSITION.type,
                                durationSec: nextDur,
                                advanceOnClick: true,
                              },
                            });
                          }}
                        >
                          {TRANSITION_DURATION_PRESETS.map((sec) => (
                            <option key={sec} value={String(sec)}>
                              {sec.toFixed(1)}s{sec === 0.7 ? ` (${tr('Default', 'Default')})` : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="row between wrap gap" style={{ alignItems: 'center' }}>
                      <input
                        ref={designRefInputRef}
                        type="file"
                        accept=".pptx,.pdf"
                        data-testid="pw-design-ref-input"
                        style={{ display: 'none' }}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setAnalyzingRef(true);
                          try {
                            const bytes = new Uint8Array(await f.arrayBuffer());
                            const analysis = await analyzeDesignReferenceFile({ fileName: f.name, bytes });
                            await persistWorkspace({ ...activeWs, designReference: analysis });
                            toast(
                              tr(
                                `Design reference "${f.name}" analyzed (style only, not added to content sources).`,
                                `Referensi desain "${f.name}" dianalisis (hanya gaya, tidak masuk sumber konten).`,
                              ),
                              'sage',
                            );
                          } catch (err) {
                            toast(err instanceof Error ? err.message : String(err), 'terra');
                          } finally {
                            setAnalyzingRef(false);
                            e.target.value = '';
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn ghost sm"
                        disabled={generating || analyzingRef}
                        onClick={() => designRefInputRef.current?.click()}
                      >
                        {analyzingRef
                          ? tr('Analyzing style…', 'Menganalisis gaya…')
                          : tr('Upload Design Reference (.pptx / .pdf)', 'Unggah Referensi Desain (.pptx / .pdf)')}
                      </button>

                      {activeWs.designReference && (
                        <div className="row gap">
                          <button
                            type="button"
                            className="btn sm"
                            data-testid="btn-save-custom-preset"
                            disabled={generating}
                            onClick={async () => {
                              const current = presetStore || { schemaVersion: 1 as const, updatedAt: '', presets: [] };
                              const { state: nextPStore, preset } = createCustomDesignPreset(current, {
                                ...activeWs.designReference!.suggestedPresetSpec,
                                name: activeWs.designReference!.suggestedPresetSpec.name,
                              });
                              setPresetStore(nextPStore);
                              await saveDesignPresetStore(nextPStore);
                              await persistWorkspace({ ...activeWs, customPresetId: preset.id });
                              toast(tr(`Saved custom preset "${preset.name}"`, `Preset kustom "${preset.name}" tersimpan`), 'sage');
                            }}
                          >
                            {tr('Save as Preset', 'Simpan Preset')}
                          </button>
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={generating}
                            onClick={() => void persistWorkspace({ ...activeWs, designReference: undefined })}
                          >
                            {tr('Clear Ref', 'Hapus Ref')}
                          </button>
                        </div>
                      )}

                      {activeWs.customPresetId && !activeWs.designReference && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={generating}
                          onClick={async () => {
                            if (!presetStore || !activeWs.customPresetId) return;
                            const nextPStore = deleteCustomDesignPreset(presetStore, activeWs.customPresetId);
                            setPresetStore(nextPStore);
                            await saveDesignPresetStore(nextPStore);
                            await persistWorkspace({ ...activeWs, customPresetId: undefined, designPresetId: 'modern_corporate' });
                          }}
                        >
                          {tr('Delete Custom Preset', 'Hapus Preset Kustom')}
                        </button>
                      )}
                    </div>

                    <small className="muted" style={{ fontSize: 11 }}>
                      {activeWs.designReference
                        ? tr(
                            `Active Design Reference: ${activeWs.designReference.fileName} (${activeWs.designReference.visualTone}) — strictly visual style only.`,
                            `Referensi Desain Aktif: ${activeWs.designReference.fileName} (${activeWs.designReference.visualTone}) — khusus gaya visual.`,
                          )
                        : tr(
                            `${resolved.preset.name} · ${resolved.preset.typography.headingFont} / ${resolved.preset.typography.bodyFont}`,
                            `${resolved.preset.name} · ${resolved.preset.typography.headingFont} / ${resolved.preset.typography.bodyFont}`,
                          )}
                    </small>

                    {/* High-Fidelity Visual Reference Preview (Phase G) */}
                    {(activeWs.designReference?.profile || resolved.preset.referenceProfile) && (() => {
                      const prof = activeWs.designReference?.profile || resolved.preset.referenceProfile!;
                      return (
                        <div
                          data-testid="pw-design-ref-preview"
                          className="stack"
                          style={{
                            gap: 6,
                            padding: '8px 10px',
                            borderRadius: 8,
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            fontSize: 11,
                          }}
                        >
                          <div className="row between wrap gap" style={{ alignItems: 'center' }}>
                            <b>
                              {tr('Visual Reference Preview', 'Pratinjau Referensi Visual')} · {prof.slideDimensions.aspectRatioLabel} ({prof.slideCount} {tr('slides', 'slide')})
                            </b>
                            <select
                              className="input"
                              data-testid="pw-ref-fidelity"
                              style={{ width: 'auto', fontSize: 11, padding: '3px 6px' }}
                              value={activeWs.referenceFidelity || 'high'}
                              disabled={generating}
                              onChange={(e) =>
                                void persistWorkspace({
                                  ...activeWs,
                                  referenceFidelity: e.target.value as DesignReferenceFidelityMode,
                                })
                              }
                            >
                              <option value="high">{tr('High Fidelity (Default)', 'Fidelitas Tinggi (Default)')}</option>
                              <option value="balanced">{tr('Balanced Adaptation', 'Adaptasi Seimbang')}</option>
                              <option value="adaptive">{tr('Adaptive Identity', 'Identitas Adaptif')}</option>
                            </select>
                          </div>

                          {/* Extracted Fonts */}
                          <div>
                            <span className="muted">{tr('Fonts:', 'Font:')}</span>{' '}
                            {prof.extractedFonts.slice(0, 4).map((f) => (
                              <span
                                key={f.family}
                                style={{
                                  display: 'inline-block',
                                  marginRight: 6,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                  background: f.availableInEnvironment ? '#eef2ff' : '#fef3c7',
                                  color: f.availableInEnvironment ? '#1e3a5f' : '#92400e',
                                  fontFamily: f.family,
                                }}
                                title={f.substitutionNote || f.family}
                              >
                                {f.family}
                                {!f.availableInEnvironment && f.fallbackFamily ? ` → ${f.fallbackFamily}` : ''}
                              </span>
                            ))}
                          </div>

                          {/* Layout Wireframe Thumbnails */}
                          {prof.layoutPatterns.length > 0 && (
                            <div className="row gap" style={{ overflowX: 'auto', paddingBottom: 2 }}>
                              {prof.layoutPatterns.slice(0, 5).map((lp) => (
                                <div key={lp.layoutId} style={{ textAlign: 'center', flexShrink: 0 }}>
                                  <svg
                                    width="68"
                                    height="38"
                                    viewBox="0 0 100 56"
                                    style={{
                                      borderRadius: 4,
                                      border: '1px solid #cbd5e1',
                                      background: `#${lp.background.color || prof.colorSystem.background}`,
                                      display: 'block',
                                    }}
                                  >
                                    {lp.shapeComposition.slice(0, 6).map((sh) => (
                                      <rect
                                        key={sh.id}
                                        x={sh.box.x * 100}
                                        y={sh.box.y * 56}
                                        width={Math.max(1.5, sh.box.w * 100)}
                                        height={Math.max(1.5, sh.box.h * 56)}
                                        fill={`#${sh.fillColor || prof.colorSystem.accent}`}
                                        opacity={0.85}
                                      />
                                    ))}
                                    {lp.imagePlacement.slice(0, 3).map((im, i) => (
                                      <rect
                                        key={i}
                                        x={im.box.x * 100}
                                        y={im.box.y * 56}
                                        width={im.box.w * 100}
                                        height={im.box.h * 56}
                                        fill="#94a3b8"
                                        opacity={0.75}
                                      />
                                    ))}
                                    {lp.objectGeometry
                                      .filter((o) => o.hasText)
                                      .slice(0, 4)
                                      .map((tx) => (
                                        <rect
                                          key={tx.id}
                                          x={tx.box.x * 100}
                                          y={tx.box.y * 56}
                                          width={Math.max(4, tx.box.w * 100)}
                                          height={Math.max(2.5, Math.min(8, tx.box.h * 56))}
                                          fill={`#${tx.dominantTextColor || prof.colorSystem.textPrimary}`}
                                          opacity={0.65}
                                        />
                                      ))}
                                  </svg>
                                  <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>
                                    S{lp.sourceSlide} · {lp.layoutCategory.replace(/_/g, ' ').slice(0, 12)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Extracted Asset Library Strip */}
                          {prof.visualAssets.length > 0 && (
                            <div className="row gap wrap" style={{ alignItems: 'center' }}>
                              <span className="muted">{tr('Extracted Assets:', 'Aset Visual:')}</span>
                              {prof.visualAssets.slice(0, 5).map((a) => (
                                <div
                                  key={a.assetId}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '2px 5px',
                                    borderRadius: 4,
                                    border: '1px solid #e2e8f0',
                                    background: '#f8fafc',
                                  }}
                                >
                                  {a.dataUrl && (
                                    <img
                                      src={a.dataUrl}
                                      alt={a.originalFilename}
                                      style={{ width: 18, height: 14, objectFit: 'cover', borderRadius: 2 }}
                                    />
                                  )}
                                  <span style={{ fontSize: 10 }}>{a.assetCategory}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {prof.extractionWarnings.length > 0 && (
                            <div style={{ color: '#92400e', fontSize: 10.5 }}>
                              ⚠ {prof.extractionWarnings[0]}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}

              {/* Latest Generated Deck Summary */}
              {latestRecord && (
                <div
                  className="subcard"
                  data-testid="pw-latest-result"
                  style={{ borderLeft: '3px solid #0f766e', background: '#f0fdf9' }}
                >
                  <div className="row between wrap gap" style={{ marginBottom: 6 }}>
                    <b style={{ fontSize: 13 }}>{latestRecord.title}</b>
                    <div className="row gap">
                      <Badge tone="sage">v{latestRecord.revision}</Badge>
                      <Badge tone="grey">
                        {latestRecord.slideCount} {tr('slides', 'slide')}
                      </Badge>
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                    <code>{latestRecord.fileName}</code>
                  </div>
                  {latestRecord.sourcesUsed.length > 0 && (
                    <div style={{ fontSize: 11.5, marginBottom: 6 }}>
                      <b>{tr('Sources Used:', 'Sumber Digunakan:')}</b>{' '}
                      {latestRecord.sourcesUsed.map((s) => `${s.sourceName} (${s.sourceType})`).join(' · ')}
                    </div>
                  )}
                  {latestRecord.qualityReport && (
                    <div
                      data-testid="pw-qc-report"
                      style={{
                        fontSize: 11,
                        marginBottom: 8,
                        padding: '6px 8px',
                        borderRadius: 6,
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                      }}
                    >
                      <b>
                        {tr('Quality Control:', 'Kontrol Kualitas:')}{' '}
                        {latestRecord.qualityReport.overallScore}/100 ({latestRecord.qualityReport.status})
                      </b>
                      <div className="muted" style={{ marginTop: 2 }}>
                        {latestRecord.qualityReport.summaryText}
                      </div>
                    </div>
                  )}
                  {latestRecord.designFidelityReport && (
                    <div
                      data-testid="pw-fidelity-report"
                      style={{
                        fontSize: 11,
                        marginBottom: 8,
                        padding: '6px 8px',
                        borderRadius: 6,
                        background: '#eef4fa',
                        border: '1px solid #93c5fd',
                      }}
                    >
                      <b>
                        {tr('Design Reference Fidelity:', 'Fidelitas Referensi Desain:')}{' '}
                        {latestRecord.designFidelityReport.overallFidelityScore}/100 ({latestRecord.designFidelityReport.fidelityMode})
                      </b>
                      <div className="muted" style={{ marginTop: 2 }}>
                        {tr(
                          `Structural ${latestRecord.designFidelityReport.structuralFidelity}% · Composition ${latestRecord.designFidelityReport.compositionFidelity}% · Visual: ${latestRecord.designFidelityReport.visualFidelity.score !== null ? `${latestRecord.designFidelityReport.visualFidelity.score}%` : latestRecord.designFidelityReport.visualFidelity.label} · Diversity ${Math.round(latestRecord.designFidelityReport.layoutDiversityRatio * 100)}% · Assets reused: ${latestRecord.designFidelityReport.assetReuseCount}`,
                          `Struktural ${latestRecord.designFidelityReport.structuralFidelity}% · Komposisi ${latestRecord.designFidelityReport.compositionFidelity}% · Visual: ${latestRecord.designFidelityReport.visualFidelity.score !== null ? `${latestRecord.designFidelityReport.visualFidelity.score}%` : latestRecord.designFidelityReport.visualFidelity.label} · Diversitas ${Math.round(latestRecord.designFidelityReport.layoutDiversityRatio * 100)}% · Aset digunakan: ${latestRecord.designFidelityReport.assetReuseCount}`,
                        )}
                      </div>
                      {latestRecord.designFidelityReport.knownSubstitutions.length > 0 && (
                        <div style={{ color: '#92400e', marginTop: 2 }}>
                          ⚠ {latestRecord.designFidelityReport.knownSubstitutions[0]}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="row gap wrap">
                    <button
                      type="button"
                      className="btn accent sm"
                      data-testid="btn-pw-download"
                      onClick={async () => {
                        const api = (window as unknown as {
                          workflowPresentations?: {
                            exportCopy: (p: {
                              sourcePath: string;
                              defaultFileName: string;
                            }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
                          };
                        }).workflowPresentations;
                        if (latestRecord.outputFilePath && api?.exportCopy) {
                          const res = await api.exportCopy({
                            sourcePath: latestRecord.outputFilePath,
                            defaultFileName: latestRecord.fileName,
                          });
                          if (res.ok && !res.canceled) {
                            toast(
                              tr(`Downloaded to ${res.filePath}`, `Berhasil diunduh ke ${res.filePath}`),
                              'sage',
                            );
                          } else if (!res.ok && res.error) {
                            toast(res.error, 'terra');
                          }
                          return;
                        }
                        if (latestRecord.pptxBase64) {
                          const bin = atob(latestRecord.pptxBase64);
                          const bytes = new Uint8Array(bin.length);
                          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                          const blob = new Blob([bytes], {
                            type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                          });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = latestRecord.fileName || 'Presentation.pptx';
                          a.click();
                          URL.revokeObjectURL(url);
                          toast(tr('Presentation downloaded', 'Presentasi berhasil diunduh'), 'sage');
                        }
                      }}
                    >
                      ⬇ {tr('Download Presentation (.pptx)', 'Unduh Presentasi (.pptx)')}
                    </button>
                    {latestRecord.outputFilePath && (
                      <>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={async () => {
                            const api = (window as unknown as {
                              workflowPresentations?: { openFile: (p: string) => Promise<{ ok: boolean; error?: string }> };
                            }).workflowPresentations;
                            if (api?.openFile && latestRecord.outputFilePath) {
                              await api.openFile(latestRecord.outputFilePath);
                            }
                          }}
                        >
                          {tr('Open PowerPoint', 'Buka PowerPoint')}
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={async () => {
                            const api = (window as unknown as {
                              workflowPresentations?: { revealFile: (p: string) => Promise<{ ok: boolean; error?: string }> };
                            }).workflowPresentations;
                            if (api?.revealFile && latestRecord.outputFilePath) {
                              await api.revealFile(latestRecord.outputFilePath);
                            }
                          }}
                        >
                          {tr('Show in Finder', 'Tampilkan di Finder')}
                        </button>
                      </>
                    )}
                    {latestRecord.previousVersions.length > 0 && (
                      <small className="muted">
                        {tr(
                          `${latestRecord.previousVersions.length} previous revision(s) preserved`,
                          `${latestRecord.previousVersions.length} revisi sebelumnya tersimpan`,
                        )}
                      </small>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Isolated Source Documents + Optional Shared Sources */}
            <div className="stack" style={{ gap: 12 }}>
              <div className="row between" style={{ alignItems: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#1e3a5f', letterSpacing: '0.04em' }}>
                  {tr('2. PRESENTATION SOURCE DOCUMENTS (ISOLATED)', '2. DOKUMEN SUMBER PRESENTASI (TERISOLASI)')}
                </div>
                <Badge tone="teal">
                  {activeWs.documents.filter((d) => d.status === 'ready').length} {tr('ready', 'siap')}
                </Badge>
              </div>

              {/* Drag-and-drop Upload Zone */}
              <div
                data-testid="pw-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                style={{
                  border: `1.5px dashed ${dragOver ? '#1e3a5f' : '#cbd5e1'}`,
                  background: dragOver ? '#eef4fa' : '#f8fafc',
                  borderRadius: 10,
                  padding: '14px 16px',
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  data-testid="pw-file-input"
                  accept=".pptx,.pdf,.docx,.xlsx,.xls,.txt,.md,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files?.length) void handleFiles(e.target.files);
                  }}
                />
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  {uploading
                    ? tr('Extracting document text…', 'Mengekstrak teks dokumen…')
                    : tr('Drop PPTX, PDF, DOCX, XLSX, or TXT here, or click to browse', 'Tarik file PPTX, PDF, DOCX, XLSX, atau TXT ke sini, atau klik untuk memilih')}
                </div>
                <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                  {tr(
                    'Strictly isolated to this presentation. Never added to Company Knowledge or shared with other presentations.',
                    'Terisolasi khusus untuk presentasi ini. Tidak ditambahkan ke Company Knowledge atau dibagikan ke presentasi lain.',
                  )}
                </small>
              </div>

              {/* Document List */}
              <div className="stack" style={{ gap: 6, maxHeight: 175, overflowY: 'auto' }}>
                {activeWs.documents.length === 0 ? (
                  <small className="muted" style={{ padding: '4px 2px' }}>
                    {tr('No presentation-specific documents uploaded yet.', 'Belum ada dokumen khusus presentasi yang diunggah.')}
                  </small>
                ) : (
                  activeWs.documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="subcard row between wrap gap"
                      data-testid="pw-doc-row"
                      style={{ padding: '7px 10px', opacity: doc.status === 'archived' ? 0.65 : 1 }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{doc.fileName}</div>
                        <small className="muted">
                          {doc.format.toUpperCase()} · {doc.extractedCharCount.toLocaleString()} {tr('chars', 'karakter')}
                          {doc.extractionError ? ` · ${doc.extractionError}` : ''}
                        </small>
                      </div>
                      <div className="row gap">
                        <Badge tone={doc.status === 'ready' ? 'sage' : doc.status === 'error' ? 'terra' : 'grey'}>
                          {doc.status === 'ready'
                            ? tr('Ready', 'Siap')
                            : doc.status === 'error'
                              ? tr('Error', 'Gagal')
                              : tr('Archived', 'Arsip')}
                        </Badge>
                        {doc.status !== 'archived' && (
                          <>
                            <button
                              type="button"
                              className="btn ghost sm"
                              disabled={generating}
                              onClick={() => void handleDocAction(doc.id, 'archive')}
                            >
                              {tr('Archive', 'Arsipkan')}
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              style={{ color: 'var(--terra)' }}
                              disabled={generating}
                              onClick={() => void handleDocAction(doc.id, 'remove')}
                            >
                              {tr('Remove', 'Hapus')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Optional Shared Data Sources */}
              <div className="subcard stack" style={{ gap: 10, background: '#ffffff' }}>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', letterSpacing: '0.04em' }}>
                  {tr('3. OPTIONAL SHARED DATA SOURCES (EXPLICIT OPT-IN)', '3. SUMBER DATA BERSAMA OPSIONAL (OPT-IN EKSPLISIT)')}
                </div>

                <label className="row gap" style={{ cursor: 'pointer', fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    data-testid="pw-toggle-ck"
                    checked={activeWs.includeCompanyKnowledge}
                    disabled={generating}
                    onChange={(e) =>
                      void persistWorkspace({
                        ...activeWs,
                        includeCompanyKnowledge: e.target.checked,
                        selectedCompanyId: ws.activeCompanyId || activeWs.selectedCompanyId || state.companies[0]?.id,
                      })
                    }
                  />
                  <b>{tr('Include Company Knowledge', 'Sertakan Company Knowledge')}</b>
                  <small className="muted">({tr('separate shared source', 'sumber terpisah')})</small>
                </label>

                {activeWs.includeCompanyKnowledge && (
                  <div className="stack" style={{ gap: 6, paddingLeft: 20 }}>
                    <select
                      className="input"
                      data-testid="pw-select-company"
                      style={{ fontSize: 12 }}
                      value={activeWs.selectedCompanyId || ''}
                      disabled={generating}
                      onChange={(e) =>
                        void persistWorkspace({
                          ...activeWs,
                          selectedCompanyId: e.target.value || undefined,
                          selectedCompanySourceIds: [],
                        })
                      }
                    >
                      <option value="">{tr('Select company…', 'Pilih perusahaan…')}</option>
                      {(ws.activeCompanyId
                        ? state.companies.filter((c) => c.id === ws.activeCompanyId)
                        : state.companies
                      ).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {ckCompanyDocs.length > 0 && (
                      <div className="stack" style={{ gap: 4 }}>
                        <small className="muted">
                          {tr('Optional: limit to specific Company Knowledge documents (leave unchecked for all):', 'Opsional: batasi dokumen Company Knowledge tertentu (kosongkan untuk semua):')}
                        </small>
                        {ckCompanyDocs.map((cd) => {
                          const checked = (activeWs.selectedCompanySourceIds || []).includes(cd.id);
                          return (
                            <label key={cd.id} className="row gap" style={{ fontSize: 12, cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const cur = new Set(activeWs.selectedCompanySourceIds || []);
                                  if (e.target.checked) cur.add(cd.id);
                                  else cur.delete(cd.id);
                                  void persistWorkspace({ ...activeWs, selectedCompanySourceIds: Array.from(cur) });
                                }}
                              />
                              <span>{cd.fileName}</span>
                              <Badge tone="grey">{cd.status}</Badge>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <label className="stack" style={{ gap: 4 }}>
                  <small className="muted">{tr('Include Project Data (Optional)', 'Sertakan Data Proyek (Opsional)')}</small>
                  <select
                    className="input"
                    data-testid="pw-select-project"
                    style={{ fontSize: 12 }}
                    value={activeWs.selectedProjectId || ''}
                    disabled={generating}
                    onChange={(e) =>
                      void persistWorkspace({ ...activeWs, selectedProjectId: e.target.value || undefined })
                    }
                  >
                    <option value="">{tr('None — do not include project data', 'Tidak ada — jangan sertakan data proyek')}</option>
                    {ws.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="row gap" style={{ cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={activeWs.includeProfessionalKnowledge}
                    disabled={generating}
                    onChange={(e) =>
                      void persistWorkspace({ ...activeWs, includeProfessionalKnowledge: e.target.checked })
                    }
                  />
                  <span>{tr('Include Professional Knowledge (methodology & structure)', 'Sertakan Professional Knowledge (metodologi & struktur)')}</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div
          className="row between wrap gap"
          style={{ padding: '12px 20px', borderTop: '1px solid var(--line-dark)', background: '#f8fafc' }}
        >
          <div style={{ fontSize: 12, color: errorMsg ? 'var(--terra)' : '#475569' }}>
            {errorMsg
              ? errorMsg
              : generating
                ? tr('Generating editable .pptx presentation via Gemini…', 'Menyusun presentasi .pptx editable melalui Gemini…')
                : tr('Gemini-only · Source isolation enforced', 'Gemini-only · Isolasi dokumen aktif')}
          </div>
          <div className="row gap">
            <button type="button" className="btn ghost" disabled={generating} onClick={onClose}>
              {tr('Close', 'Tutup')}
            </button>
            <button
              type="button"
              className="btn accent"
              data-testid="btn-pw-generate"
              disabled={!activeWs || generating || uploading}
              onClick={() => void handleGenerate()}
            >
              {generating
                ? tr('Generating…', 'Menyusun…')
                : activeWs && activeWs.latestRevision > 0
                  ? tr(`Revise Presentation (v${activeWs.latestRevision + 1})`, `Revisi Presentasi (v${activeWs.latestRevision + 1})`)
                  : tr('Generate Presentation (.pptx)', 'Buat Presentasi (.pptx)')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
