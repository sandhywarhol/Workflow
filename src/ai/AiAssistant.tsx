import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'react-router-dom';
import { uid, useStore, useT } from '../store';
import { IconSpark } from '../icons';
import { KnowledgeCitation, Project } from '../types';
import { AI_FIELD_CONTEXTS, AiFieldContextKey, WritingMode } from './prompts';
import {
  DEFAULT_GEMINI_MODEL,
  aiErrorMessage,
  cancelAiGeneration,
  resolveAiSettings,
  resolveWritingLang,
} from './service';
import { FactPreservationCheck, GeminiWritingService } from './services/geminiWritingService';

export function ImproveWithAiButton({
  value,
  onReplace,
  fieldContext,
  disabled,
  onToast,
  project: explicitProject,
  getSelectionRange,
}: {
  value: string;
  onReplace: (next: string) => void;
  fieldContext: AiFieldContextKey;
  disabled?: boolean;
  onToast?: (msg: string, tone?: 'ink' | 'terra') => void;
  project?: Project;
  getSelectionRange?: () => { start: number; end: number } | null;
}) {
  const { state, update } = useStore();
  const { tr, lang } = useT();
  const params = useParams<{ id?: string }>();
  const activeProject = explicitProject || (params.id ? state.projects.find((p) => p.id === params.id) : undefined);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Exclude<WritingMode, 'concise'>>('improve');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState('');
  const [note, setNote] = useState<string | undefined>(undefined);
  const [factCheck, setFactCheck] = useState<FactPreservationCheck | undefined>(undefined);
  const [citations, setCitations] = useState<KnowledgeCitation[] | undefined>(undefined);
  const [error, setError] = useState('');
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number } | null>(null);
  const reqIdRef = useRef<string | null>(null);

  const aiSettings = resolveAiSettings(state.settings.ai);
  const effectiveLang = resolveWritingLang(aiSettings, lang);
  const activeGeminiModel = aiSettings.geminiModel || DEFAULT_GEMINI_MODEL;
  const ctxInfo = AI_FIELD_CONTEXTS[fieldContext] || AI_FIELD_CONTEXTS.project_description;
  const hasText = value.trim().length > 0;

  const targetText =
    selectionRange && selectionRange.end > selectionRange.start
      ? value.slice(selectionRange.start, selectionRange.end)
      : value;

  const setWritingLang = (writingLang: 'id' | 'en') =>
    update((d) => {
      d.settings.ai = { ...resolveAiSettings(d.settings.ai), writingLang };
    });

  const setWritingTone = (tone: string) =>
    update((d) => {
      d.settings.ai = { ...resolveAiSettings(d.settings.ai), tone };
    });

  const runGenerate = async (
    targetMode: Exclude<WritingMode, 'concise'>,
    opts?: {
      overrideLang?: 'id' | 'en';
      overrideTone?: string;
      sourceText?: string;
    },
  ) => {
    const inputText = (opts?.sourceText ?? targetText).trim();
    if (!inputText) return;
    if (reqIdRef.current) {
      await cancelAiGeneration(reqIdRef.current);
    }
    const reqId = uid();
    reqIdRef.current = reqId;
    setLoading(true);
    setError('');
    setResult('');
    setNote(undefined);
    setFactCheck(undefined);
    setCitations(undefined);

    const res = await GeminiWritingService.improve({
      requestId: reqId,
      text: inputText,
      mode: targetMode,
      fieldContext,
      aiSettings: {
        ...aiSettings,
        geminiModel: activeGeminiModel,
        writingLang: opts?.overrideLang || aiSettings.writingLang,
        tone: opts?.overrideTone || aiSettings.tone,
      },
      appLang: lang,
      project: activeProject,
      knowledgeDocs: state.knowledgeDocs,
      knowledgeChunks: state.knowledgeChunks,
      onChunk: (partial) => {
        if (reqIdRef.current === reqId) setResult(partial);
      },
    });

    if (reqIdRef.current !== reqId) return;
    reqIdRef.current = null;
    setLoading(false);

    if (!res.ok) {
      if (res.code === 'CANCELLED') return;
      setError(aiErrorMessage(res.code, lang, res.detail));
      return;
    }
    setResult(res.text || '');
    setNote(res.note);
    setFactCheck(res.factCheck);
    setCitations(res.knowledgeCitations);
  };

  const handleOpen = () => {
    if (disabled || !hasText) return;
    const range = getSelectionRange?.() || null;
    const validRange =
      range && range.end > range.start && value.slice(range.start, range.end).trim().length > 0 ? range : null;
    setSelectionRange(validRange);
    setMode('improve');
    setError('');
    setResult('');
    setNote(undefined);
    setFactCheck(undefined);
    setCitations(undefined);
    setOpen(true);
    const snippet = validRange ? value.slice(validRange.start, validRange.end) : value;
    void runGenerate('improve', { sourceText: snippet });
  };

  const handleClose = () => {
    if (reqIdRef.current) {
      const id = reqIdRef.current;
      reqIdRef.current = null;
      void cancelAiGeneration(id);
    }
    setLoading(false);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const handleModeChange = (nextMode: Exclude<WritingMode, 'concise'>) => {
    if (nextMode === mode && (loading || result)) return;
    setMode(nextMode);
    void runGenerate(nextMode);
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      onToast?.(tr('Copied to clipboard', 'Disalin ke clipboard'));
    } catch {
      onToast?.(tr('Copy failed', 'Gagal menyalin'), 'terra');
    }
  };

  const handleApply = () => {
    if (!result) return;
    const nextFull =
      selectionRange && selectionRange.end > selectionRange.start
        ? value.slice(0, selectionRange.start) + result + value.slice(selectionRange.end)
        : result;
    onReplace(nextFull);
    onToast?.(
      selectionRange
        ? tr('Selected text updated with revised writing', 'Teks terpilih diperbarui dengan hasil perbaikan')
        : tr('Text updated with revised writing', 'Teks diperbarui dengan hasil perbaikan'),
    );
    handleClose();
  };

  const modeLabels: { id: Exclude<WritingMode, 'concise'>; label: string }[] = [
    { id: 'improve', label: tr('Improve Writing', 'Perbaiki Tulisan') },
    { id: 'professionalize', label: tr('Make More Professional', 'Lebih Profesional') },
    { id: 'expand', label: tr('Expand Explanation', 'Kembangkan Penjelasan') },
    { id: 'simplify', label: tr('Simplify', 'Sederhanakan') },
    { id: 'business_narrative', label: tr('Improve Business Narrative', 'Narasi Bisnis') },
    { id: 'tone_adjust', label: tr('Tone Adjustment', 'Sesuaikan Gaya Bahasa') },
  ];

  return (
    <>
      <button
        type="button"
        className="ta-btn ta-ai-btn"
        disabled={disabled || !hasText}
        title={
          !hasText
            ? tr('Write or select text first to use Writing Assistant', 'Tulis atau pilih teks terlebih dahulu untuk Asisten Penulisan')
            : tr('Improve writing with Gemini (review before applying)', 'Sempurnakan tulisan dengan Gemini (tinjau sebelum menerapkan)')
        }
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleOpen}
      >
        <IconSpark />
        <span>{tr('Writing Assistant', 'Improve Writing')}</span>
      </button>

      {open &&
        createPortal(
          <div className="modal-bg ai-modal-bg" onClick={handleClose}>
            <div className="modal ai-modal" onClick={(e) => e.stopPropagation()}>
              <div className="ai-modal-head">
                <div>
                  <div className="row gap" style={{ gap: 8 }}>
                    <span className="ai-spark-badge">
                      <IconSpark />
                    </span>
                    <h3 style={{ margin: 0 }}>
                      {tr('AI Writing Assistant · Gemini', 'Asisten Penulisan AI · Gemini')}
                    </h3>
                  </div>
                  <div className="ai-meta-row">
                    <span className="badge grey">{lang === 'id' ? ctxInfo.labelId : ctxInfo.labelEn}</span>
                    {selectionRange && (
                      <span className="badge teal">{tr('Selected Text', 'Teks Terpilih')}</span>
                    )}
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      {activeGeminiModel}
                    </span>
                    <select
                      className="input"
                      style={{ width: 'auto', padding: '3px 8px', fontSize: 11.5, borderRadius: 8 }}
                      value={effectiveLang}
                      disabled={loading}
                      title={tr('Writing output language (Indonesian ↔ English)', 'Bahasa hasil penulisan (Indonesia ↔ Inggris)')}
                      onChange={(e) => {
                        const nextLang = e.target.value as 'id' | 'en';
                        setWritingLang(nextLang);
                        void runGenerate(mode, { overrideLang: nextLang });
                      }}
                    >
                      <option value="id">Bahasa Indonesia</option>
                      <option value="en">English</option>
                    </select>
                    {mode === 'tone_adjust' && (
                      <select
                        className="input"
                        style={{ width: 'auto', padding: '3px 8px', fontSize: 11.5, borderRadius: 8 }}
                        value={aiSettings.tone}
                        disabled={loading}
                        title={tr('Target business tone', 'Target gaya bahasa')}
                        onChange={(e) => {
                          const nextTone = e.target.value;
                          setWritingTone(nextTone);
                          void runGenerate(mode, { overrideTone: nextTone });
                        }}
                      >
                        <option value="Professional & Business">{tr('Professional & Business', 'Profesional & Bisnis')}</option>
                        <option value="Business Formal">{tr('Business Formal', 'Formal Bisnis')}</option>
                        <option value="Executive & Concise">{tr('Executive & Concise', 'Eksekutif & Ringkas')}</option>
                        <option value="Structured & Clear">{tr('Structured & Clear', 'Terstruktur & Jelas')}</option>
                      </select>
                    )}
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      · {tr('Text-only · No project facts altered', 'Khusus teks · Fakta proyek tetap utuh')}
                    </span>
                  </div>
                </div>
                <button type="button" className="btn ghost sm" onClick={handleClose} aria-label="Close">
                  ✕
                </button>
              </div>

              {/* Action Selector */}
              <div className="tabs ai-mode-tabs" style={{ flexWrap: 'wrap' }}>
                {modeLabels.map((m) => (
                  <a
                    key={m.id}
                    href="#/"
                    className={mode === m.id ? 'active' : ''}
                    onClick={(e) => {
                      e.preventDefault();
                      handleModeChange(m.id);
                    }}
                  >
                    {m.label}
                  </a>
                ))}
              </div>

              {/* Original vs Revised Preview (User reviews before Apply or Discard) */}
              <div className="ai-preview-grid">
                <div className="ai-pane">
                  <div className="ai-pane-lbl">{tr('Original Text', 'Teks Asli')}</div>
                  <div className="ai-pane-body original">{targetText}</div>
                </div>

                <div className="ai-pane">
                  <div className="ai-pane-lbl">
                    {tr('Revised Suggestion (Gemini)', 'Usulan Perbaikan (Gemini)')}
                    {loading && result && (
                      <span className="muted" style={{ marginLeft: 8, textTransform: 'none', fontWeight: 500 }}>
                        · {tr('Writing…', 'Menulis…')}
                      </span>
                    )}
                  </div>
                  <div className="ai-pane-body generated">
                    {loading && !result ? (
                      <div className="ai-loading">
                        <span className="ai-spinner" />
                        <span>{tr('Refining your writing with Gemini...', 'Menyempurnakan tulisan dengan Gemini...')}</span>
                      </div>
                    ) : error ? (
                      <div className="ai-error">
                        <p style={{ margin: 0 }}>{error}</p>
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ marginTop: 10 }}
                          onClick={() => void runGenerate(mode)}
                        >
                          {tr('Try Again', 'Coba Lagi')}
                        </button>
                      </div>
                    ) : result ? (
                      <>
                        {result}
                        {loading && <span className="ai-cursor" aria-hidden="true" />}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Limitation Note & Fact Preservation Guard Feedback */}
              {!loading && note && (
                <div className="alert teal" style={{ marginTop: 10, fontSize: 12 }}>
                  <b>{tr('Note', 'Catatan')}:</b> {note}
                </div>
              )}
              {!loading && factCheck && !factCheck.preserved && (
                <div className="alert terra" style={{ marginTop: 10, fontSize: 12 }}>
                  <b>{tr('Fact Check Warning', 'Peringatan Keutuhan Fakta')}:</b>
                  <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                    {factCheck.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
              {!loading && citations && citations.length > 0 && (
                <div className="muted" style={{ marginTop: 8, fontSize: 11.5 }}>
                  {tr('Knowledge context used', 'Referensi Knowledge Library')}:{' '}
                  {citations.map((c) => c.docTitle).filter((v, i, a) => a.indexOf(v) === i).join(', ')}
                </div>
              )}

              <div className="ai-modal-foot">
                <button type="button" className="btn ghost" onClick={handleClose}>
                  {tr('Cancel', 'Batal')}
                </button>
                <div className="row gap" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={loading || !result}
                    onClick={() => void runGenerate(mode)}
                  >
                    {tr('Regenerate', 'Buat Ulang')}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={loading || !result}
                    onClick={handleCopy}
                  >
                    {tr('Copy', 'Salin')}
                  </button>
                  <button
                    type="button"
                    className="btn accent"
                    disabled={loading || !result}
                    onClick={handleApply}
                  >
                    {tr('Apply Changes', 'Terapkan Perubahan')}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
