import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { uid, useStore, useT } from '../store';
import { Field, Select, TextInput, useToast } from '../ui';
import { IconSpark } from '../icons';
import { clearPerfLog, fmtMs, getPerfLog } from './perf';
import {
  DEFAULT_GEMINI_MODEL,
  GeminiStatusResult,
  aiErrorMessage,
  resolveAiSettings,
} from './service';
import {
  GeminiReasoningService,
  SUGGESTED_GEMINI_MODELS,
} from './services/geminiReasoningService';
import { DEFAULT_SCHEDULE_CONFIG, resolveScheduleConfig } from './scheduler/engine';

export function AiSettingsModal({ onClose }: { onClose: () => void }) {
  const { state, update } = useStore();
  const { tr, lang } = useT();
  const toast = useToast();
  const ai = resolveAiSettings(state.settings.ai);
  const sched = resolveScheduleConfig(state.settings.schedule);
  const patchSched = (partial: Partial<typeof DEFAULT_SCHEDULE_CONFIG>) => {
    update((d) => {
      d.settings.schedule = { ...resolveScheduleConfig(d.settings.schedule), ...partial };
    });
  };

  // Gemini (Sole AI Provider) state
  const [showKey, setShowKey] = useState(false);
  const [checkingGemini, setCheckingGemini] = useState(false);
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatusResult | null>(null);
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestOut, setGeminiTestOut] = useState('');
  const [geminiTestErr, setGeminiTestErr] = useState('');

  const patchAi = (patch: Partial<typeof ai>) =>
    update((d) => {
      d.settings.ai = { ...resolveAiSettings(d.settings.ai), ...patch };
    });

  const runCheckGemini = async (override?: Partial<typeof ai>) => {
    setCheckingGemini(true);
    const res = await GeminiReasoningService.checkStatus({ ...ai, ...override });
    setGeminiStatus(res);
    setCheckingGemini(false);
  };

  useEffect(() => {
    void runCheckGemini();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const runTestGemini = async () => {
    setTestingGemini(true);
    setGeminiTestOut('');
    setGeminiTestErr('');
    const prompt =
      lang === 'id'
        ? 'Berikan 1 kalimat singkat konfirmasi bahwa Gemini AI siap membantu perencanaan proyek dan penulisan.'
        : 'Respond with one concise sentence confirming Gemini AI is ready for project planning and writing.';
    const res = await GeminiReasoningService.reason({
      requestId: uid(),
      messages: [
        { role: 'system', content: 'You are Workflow Gemini AI. Respond concisely in 1 sentence.' },
        { role: 'user', content: prompt },
      ],
      aiSettings: ai,
      stream: false,
      numPredict: 120,
      temperature: 0.2,
    });
    setTestingGemini(false);
    if (!res.ok) {
      setGeminiTestErr(aiErrorMessage(res.code, lang, res.detail));
      return;
    }
    setGeminiTestOut(res.text || '');
    toast(tr('Gemini AI test succeeded', 'Tes Gemini AI berhasil'));
  };

  const geminiModelOptions = Array.from(
    new Set(
      [
        ...(geminiStatus?.models.map((m) => m.name) || []),
        ai.geminiModel || DEFAULT_GEMINI_MODEL,
        ...SUGGESTED_GEMINI_MODELS,
      ].filter(Boolean),
    ),
  );

  const geminiStatusError =
    !checkingGemini && geminiStatus && !geminiStatus.ok
      ? aiErrorMessage(geminiStatus.code, lang, geminiStatus.detail)
      : '';

  return createPortal(
    <div className="modal-bg ai-modal-bg" onClick={onClose}>
      <div className="modal ai-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <div className="row gap" style={{ gap: 8 }}>
            <span className="ai-spark-badge">
              <IconSpark />
            </span>
            <div>
              <h3 style={{ margin: 0 }}>{tr('Workflow AI Settings', 'Pengaturan Workflow AI')}</h3>
              <small className="muted">
                {tr(
                  'Gemini API — Unified AI Provider (Reasoning, Drafting & Writing Assistant)',
                  'Gemini API — Penyedia AI Terpadu (Reasoning, Drafting & Asisten Penulisan)',
                )}
              </small>
            </div>
          </div>
          <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {/* ==================== GEMINI — SOLE AI PROVIDER ==================== */}
        <div className="subcard" style={{ marginTop: 12, padding: 12 }}>
          <div className="row between wrap gap" style={{ marginBottom: 10 }}>
            <div>
              <b style={{ fontSize: 13 }}>{tr('Gemini API — Sole AI Provider', 'Gemini API — Penyedia AI Utama')}</b>
              <small className="muted" style={{ display: 'block', fontSize: 11.5 }}>
                {tr(
                  'Powers Workflow Agent (briefs, strategy, proposals, revisions) and AI Writing Assistant across all modules.',
                  'Menjalankan Workflow Agent (brief, strategi, proposal, revisi) dan Asisten Penulisan AI di seluruh modul.',
                )}
              </small>
            </div>
            <span className={`badge ${checkingGemini ? 'grey' : geminiStatus?.ok ? 'teal' : 'terra'}`}>
              {checkingGemini
                ? tr('Gemini · Checking…', 'Gemini · Memeriksa…')
                : geminiStatus?.ok
                  ? tr('Gemini · Ready', 'Gemini · Siap')
                  : tr('Gemini · Not Ready', 'Gemini · Belum Siap')}
            </span>
          </div>

          <div className={`ai-status-card ${geminiStatus?.ok ? 'ok' : geminiStatus ? 'err' : ''}`}>
            <div className="row between wrap gap">
              <div className="row gap" style={{ gap: 8 }}>
                <span className={`dot-s ${geminiStatus?.ok ? 'lime' : geminiStatus ? 'red' : ''}`} />
                <div>
                  <b style={{ fontSize: 12.5 }}>
                    {checkingGemini
                      ? tr('Checking Gemini API…', 'Memeriksa Gemini API…')
                      : geminiStatus?.ok
                        ? tr('Gemini API Connected', 'Gemini API Terhubung')
                        : tr('Gemini API Not Ready', 'Gemini API Belum Siap')}
                  </b>
                  <small className="muted" style={{ display: 'block', fontSize: 11.5 }}>
                    {checkingGemini
                      ? ai.geminiModel || DEFAULT_GEMINI_MODEL
                      : geminiStatus?.ok
                        ? tr(
                            `${geminiStatus.models.length} Gemini models available${geminiStatus.keySource === 'env' ? ' (via GEMINI_API_KEY env)' : ''}`,
                            `${geminiStatus.models.length} model Gemini tersedia${geminiStatus.keySource === 'env' ? ' (dari env GEMINI_API_KEY)' : ''}`,
                          )
                        : geminiStatusError}
                  </small>
                </div>
              </div>
              <div className="row gap">
                <button type="button" className="btn ghost sm" disabled={checkingGemini} onClick={() => void runCheckGemini()}>
                  {checkingGemini ? tr('Checking…', 'Memeriksa…') : tr('Check Gemini', 'Cek Gemini')}
                </button>
                <button type="button" className="btn accent sm" disabled={testingGemini} onClick={() => void runTestGemini()}>
                  {testingGemini ? tr('Testing…', 'Menguji…') : tr('Test Gemini', 'Tes Gemini')}
                </button>
              </div>
            </div>
          </div>

          <div className="grid2" style={{ marginTop: 12 }}>
            <Field
              label={tr('Gemini API Key', 'API Key Gemini')}
              hint={tr(
                'Stored locally in app settings (or set GEMINI_API_KEY environment variable). Never hardcoded.',
                'Disimpan lokal di pengaturan aplikasi (atau atur env GEMINI_API_KEY). Tidak pernah di-hardcode.',
              )}
              className="span2"
            >
              <div className="row gap">
                <TextInput
                  type={showKey ? 'text' : 'password'}
                  value={ai.geminiApiKey || ''}
                  placeholder="AIza..."
                  onChange={(v) => patchAi({ geminiApiKey: v })}
                />
                <button type="button" className="btn ghost sm" onClick={() => setShowKey((s) => !s)}>
                  {showKey ? tr('Hide', 'Sembunyikan') : tr('Show', 'Tampilkan')}
                </button>
              </div>
            </Field>
            <Field label={tr('Primary Model (Agent & Writing)', 'Model Utama (Agent & Penulisan)')}>
              <Select
                value={ai.geminiModel || DEFAULT_GEMINI_MODEL}
                onChange={(v) => patchAi({ geminiModel: v })}
                options={geminiModelOptions.map((name) => ({ value: name, label: name }))}
              />
            </Field>
            <Field
              label={tr('Deep Strategy Model (Optional)', 'Model Strategi Mendalam (Opsional)')}
              hint={tr('Used for full drafts & deep strategy. Leave empty to use Primary.', 'Untuk draft penuh & strategi mendalam. Kosongkan untuk pakai model utama.')}
            >
              <Select
                value={ai.geminiDeepModel || ''}
                onChange={(v) => patchAi({ geminiDeepModel: v })}
                options={[
                  { value: '', label: tr('Same as Primary Model', 'Sama dengan Model Utama') },
                  ...geminiModelOptions.map((name) => ({ value: name, label: name })),
                ]}
              />
            </Field>
          </div>

          {geminiTestOut && (
            <div className="ai-test-out" style={{ marginTop: 10 }}>
              {geminiTestOut}
            </div>
          )}
          {geminiTestErr && geminiTestErr !== geminiStatusError && (
            <div className="alert terra" style={{ marginTop: 10 }}>
              {geminiTestErr}
            </div>
          )}
        </div>

        {/* ==================== WRITING & WORKFLOW PREFERENCES ==================== */}
        <div className="subcard" style={{ marginTop: 14, padding: 12 }}>
          <b style={{ fontSize: 12.5, display: 'block', marginBottom: 8 }}>
            {tr('Writing & Workflow Agent Preferences', 'Preferensi Penulisan & Workflow Agent')}
          </b>
          <div className="grid2">
            <Field label={tr('Default Writing Language', 'Bahasa Penulisan Default')}>
              <Select
                value={ai.writingLang}
                onChange={(v) => patchAi({ writingLang: v as 'auto' | 'id' | 'en' })}
                options={[
                  { value: 'auto', label: tr('Follow App Language', 'Ikuti Bahasa Aplikasi') },
                  { value: 'id', label: 'Bahasa Indonesia' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </Field>
            <Field label={tr('Default Business Tone', 'Gaya Bahasa Bisnis Default')}>
              <Select
                value={ai.tone}
                onChange={(v) => patchAi({ tone: v })}
                options={[
                  { value: 'Professional & Business', label: tr('Professional & Business', 'Profesional & Bisnis') },
                  { value: 'Business Formal', label: tr('Business Formal', 'Formal Bisnis') },
                  { value: 'Executive & Concise', label: tr('Executive & Concise', 'Eksekutif & Ringkas') },
                  { value: 'Structured & Clear', label: tr('Structured & Clear', 'Terstruktur & Jelas') },
                ]}
              />
            </Field>
            <Field label={tr('Thinking Mode', 'Mode Berpikir')}>
              <Select
                value={ai.thinkingMode || 'auto'}
                onChange={(v) => patchAi({ thinkingMode: v as 'auto' | 'fast' | 'deep' })}
                options={[
                  { value: 'auto', label: tr('Auto (Fast for edits, Deep for strategy)', 'Otomatis (Cepat & Mendalam)') },
                  { value: 'fast', label: tr('Fast Mode (Low latency)', 'Mode Cepat') },
                  { value: 'deep', label: tr('Deep Mode (Thorough analysis)', 'Mode Mendalam') },
                ]}
              />
            </Field>
            <Field label={tr('Knowledge Library Top-K Chunks', 'Jumlah Chunk Knowledge Library (Top-K)')}>
              <Select
                value={String(ai.ragTopK ?? 4)}
                onChange={(v) => patchAi({ ragTopK: Number(v) })}
                options={[
                  { value: '2', label: '2 chunks (Fastest)' },
                  { value: '3', label: '3 chunks' },
                  { value: '4', label: '4 chunks (Recommended)' },
                  { value: '6', label: '6 chunks (Broad)' },
                  { value: '8', label: '8 chunks (Multi-Slot Full)' },
                ]}
              />
            </Field>
            <Field label={tr('Knowledge Context Limit / Chunk', 'Batas Konteks Knowledge / Chunk')}>
              <Select
                value={String(ai.ragMaxChunkChars ?? 1400)}
                onChange={(v) => patchAi({ ragMaxChunkChars: Number(v), ragMaxTotalChars: Number(v) * 7 })}
                options={[
                  { value: '900', label: '900 chars (Compact)' },
                  { value: '1400', label: '1,400 chars (Recommended)' },
                  { value: '1800', label: '1,800 chars (Detailed)' },
                ]}
              />
            </Field>
          </div>
        </div>

        {/* Scheduling & Working Calendar Configuration */}
        <div className="subcard" style={{ marginTop: 14, padding: 12 }}>
          <b style={{ fontSize: 12.5, display: 'block', marginBottom: 8 }}>
            {tr('Scheduling & Working Calendar', 'Kalender Kerja & Penjadwalan')}
          </b>
          <div className="grid g2" style={{ gap: 10 }}>
            <Field label={tr('Working Days', 'Hari Kerja')}>
              <Select
                value={sched.workingDays.join(',')}
                onChange={(v) => patchSched({ workingDays: v.split(',').map(Number) })}
                options={[
                  { value: '1,2,3,4,5', label: tr('Mon – Fri (5 working days)', 'Senin – Jumat (5 hari kerja)') },
                  { value: '1,2,3,4,5,6', label: tr('Mon – Sat (6 working days)', 'Senin – Sabtu (6 hari kerja)') },
                ]}
              />
            </Field>
            <Field label={tr('Default Buffer (%)', 'Buffer Kontingensi (%)')}>
              <Select
                value={String(sched.defaultBufferPercent)}
                onChange={(v) => patchSched({ defaultBufferPercent: Number(v) })}
                options={[
                  { value: '0', label: '0%' },
                  { value: '10', label: '10%' },
                  { value: '15', label: '15% (Recommended)' },
                  { value: '20', label: '20%' },
                ]}
              />
            </Field>
            <Field label={tr('Default Review/Approval Days', 'Hari Review/Approval Default')}>
              <Select
                value={String(sched.defaultApprovalDays)}
                onChange={(v) => patchSched({ defaultApprovalDays: Number(v) })}
                options={[
                  { value: '1', label: tr('1 working day', '1 hari kerja') },
                  { value: '2', label: tr('2 working days (Default)', '2 hari kerja (Default)') },
                  { value: '3', label: tr('3 working days', '3 hari kerja') },
                ]}
              />
            </Field>
            <div className="stack" style={{ gap: 8, justifyContent: 'center' }}>
              <label className="row between" style={{ fontSize: 12.5, cursor: 'pointer' }}>
                <span>{tr('Exclude Indonesian Public Holidays', 'Kecualikan Libur Nasional ID')}</span>
                <input
                  type="checkbox"
                  checked={sched.respectPublicHolidays}
                  onChange={(e) => patchSched({ respectPublicHolidays: e.target.checked })}
                />
              </label>
              <label className="row between" style={{ fontSize: 12.5, cursor: 'pointer' }}>
                <span>{tr('Exclude Joint Leave (Cuti Bersama)', 'Kecualikan Cuti Bersama')}</span>
                <input
                  type="checkbox"
                  checked={sched.includeCutiBersama}
                  onChange={(e) => patchSched({ includeCutiBersama: e.target.checked })}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Recent Performance Monitoring Log */}
        {(() => {
          const logs = getPerfLog().slice(0, 5);
          if (!logs.length) return null;
          return (
            <div className="subcard" style={{ marginTop: 12, padding: 12 }}>
              <div className="row between" style={{ marginBottom: 6 }}>
                <b style={{ fontSize: 12.5 }}>{tr('Recent Performance Metrics', 'Log Performa Terbaru')}</b>
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ fontSize: 11, padding: '2px 7px' }}
                  onClick={() => {
                    clearPerfLog();
                    toast(tr('Performance log cleared', 'Log performa dibersihkan'));
                  }}
                >
                  {tr('Clear', 'Hapus')}
                </button>
              </div>
              <div className="stack" style={{ gap: 4 }}>
                {logs.map((l) => (
                  <div key={l.id} className="row between" style={{ fontSize: 11.5, gap: 8 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <b>{l.mode.toUpperCase()}</b> · {l.label}
                    </span>
                    <span className="muted" style={{ fontFamily: 'var(--mono)', flex: 'none' }}>
                      {fmtMs(l.totalMs)} (TTFT {fmtMs(l.ttftMs)}, RAG {fmtMs(l.ragMs)})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        <div className="row between" style={{ marginTop: 14 }}>
          <small className="muted">{tr('Settings are saved automatically.', 'Pengaturan tersimpan otomatis.')}</small>
          <button type="button" className="btn" onClick={onClose}>
            {tr('Done', 'Selesai')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
