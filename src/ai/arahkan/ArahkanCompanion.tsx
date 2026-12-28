/**
 * ARAHKAN — Distinct Strategic Advisor Companion & Real-Time Activity Bar
 *
 * Visually distinct from Workflow Agent's emerald pixel-art bot:
 * - Geometric minimalist vector strategic advisor in Creative Workflow's palette
 *   (off-white shell, charcoal visor, restrained navy #1e3a5f accent, compass-star brow emblem).
 * - Driven strictly by actual execution events (`onPhaseChange`) — never simulated timers.
 */
import { useEffect, useState } from 'react';
import { useT } from '../../store';
import { SpriteCharacter } from '../characters/SpriteCharacter';
import { arahkanAction } from '../characters/characterController';

export type ArahkanAiPhase =
  | 'idle'
  | 'understanding'
  | 'retrieving_knowledge'
  | 'analyzing'
  | 'reasoning'
  | 'generating'
  | 'validating'
  | 'completed'
  | 'needs_input'
  | 'error';

const ACTIVE_PHASES = new Set<ArahkanAiPhase>([
  'understanding',
  'retrieving_knowledge',
  'analyzing',
  'reasoning',
  'generating',
  'validating',
]);

export function isArahkanPhaseActive(phase: ArahkanAiPhase): boolean {
  return ACTIVE_PHASES.has(phase);
}

const PHASE_LABELS: Record<ArahkanAiPhase, { en: string; id: string; tone: string }> = {
  idle: { en: 'Idle · Ready', id: 'Siap', tone: '#475569' },
  understanding: { en: 'Understanding Request', id: 'Memahami Permintaan', tone: '#1e3a5f' },
  retrieving_knowledge: { en: 'Retrieving Knowledge', id: 'Mengambil Knowledge', tone: '#1e3a5f' },
  analyzing: { en: 'Analyzing', id: 'Menganalisis', tone: '#1e3a5f' },
  reasoning: { en: 'Strategic Reasoning', id: 'Penalaran Strategis', tone: '#1e3a5f' },
  generating: { en: 'Generating Recommendations', id: 'Menyusun Rekomendasi', tone: '#1e3a5f' },
  validating: { en: 'Validating Results', id: 'Memvalidasi Hasil', tone: '#0f766e' },
  completed: { en: 'Completed', id: 'Selesai', tone: '#15803d' },
  needs_input: { en: 'Needs User Input', id: 'Perlu Masukan Anda', tone: '#b45309' },
  error: { en: 'Error', id: 'Kendala', tone: '#b91c1c' },
};

export function ArahkanAvatar({
  phase = 'idle',
  size = 44,
}: {
  phase?: ArahkanAiPhase;
  size?: number;
}) {
  const working = isArahkanPhaseActive(phase);
  const eyeColor =
    phase === 'error'
      ? '#f87171'
      : phase === 'needs_input'
        ? '#fbbf24'
        : phase === 'completed'
          ? '#34d399'
          : '#93c5fd';

  return (
    <div
      data-testid="arahkan-avatar"
      data-phase={phase}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <style>{`
        @keyframes arahkanFloat { 0%,100% { transform: translateY(0px); } 50% { transform: translateY(-2.5px); } }
        @keyframes arahkanPulse { 0%,100% { opacity: 0.35; transform: scale(0.96); } 50% { opacity: 0.9; transform: scale(1.04); } }
        @keyframes arahkanScan { 0%,100% { transform: translateX(-2px); } 50% { transform: translateX(2px); } }
      `}</style>
      <SpriteCharacter
        characterId="poring"
        action={arahkanAction(phase)}
        scale={1}
        maxHeight={size}
        allowIdleVariety
        testId="arahkan-sprite"
        fallback={
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        aria-label="ARAHKAN Strategic Advisor"
        style={{
          animation: working ? 'arahkanFloat 2s ease-in-out infinite' : undefined,
        }}
      >
        {/* Subtle analytical aura ring when actively working */}
        {working && (
          <circle
            cx="24"
            cy="24"
            r="22"
            stroke="#1e3a5f"
            strokeWidth="1.25"
            strokeDasharray="4 4"
            style={{ transformOrigin: '24px 24px', animation: 'arahkanPulse 1.8s ease-in-out infinite' }}
          />
        )}
        {/* Minimalist rounded head shell (off-white / slate) */}
        <rect x="8" y="10" width="32" height="26" rx="11" fill="#f8fafc" stroke="#1e3a5f" strokeWidth="2" />
        {/* Compass-star crest (distinct ARAHKAN emblem) */}
        <path d="M24 3.5L25.6 7.5L29.5 9L25.6 10.5L24 14.5L22.4 10.5L18.5 9L22.4 7.5L24 3.5Z" fill="#1e3a5f" />
        {/* Side acoustic ear nodes */}
        <rect x="4.5" y="18" width="3.5" height="9" rx="1.75" fill="#1e3a5f" />
        <rect x="40" y="18" width="3.5" height="9" rx="1.75" fill="#1e3a5f" />
        {/* Charcoal analytical visor */}
        <rect x="13" y="17" width="22" height="12" rx="6" fill="#1e293b" />
        {/* Expressive eyes (scan subtly while working) */}
        <g style={{ animation: working ? 'arahkanScan 1.6s ease-in-out infinite' : undefined }}>
          <circle cx="19.5" cy="23" r="2.3" fill={eyeColor} />
          <circle cx="28.5" cy="23" r="2.3" fill={eyeColor} />
          <circle cx="20.2" cy="22.2" r="0.7" fill="#ffffff" />
          <circle cx="29.2" cy="22.2" r="0.7" fill="#ffffff" />
        </g>
        {/* Calm advisor collar/base */}
        <path d="M16 39.5C16 37.8 19.6 36.5 24 36.5C28.4 36.5 32 37.8 32 39.5V41.5H16V39.5Z" fill="#1e3a5f" />
      </svg>
        }
      />
    </div>
  );
}

export function ArahkanCompanionBar({
  phase,
  statusText,
  compact = false,
  nextAction,
  onRetry,
}: {
  phase: ArahkanAiPhase;
  statusText?: string;
  compact?: boolean;
  nextAction?: { label: string; onClick: () => void; disabled?: boolean };
  onRetry?: () => void;
}) {
  const { tr, lang } = useT();
  const working = isArahkanPhaseActive(phase);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!working) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const iv = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [working]);

  const meta = PHASE_LABELS[phase] || PHASE_LABELS.idle;
  const defaultMsg =
    phase === 'idle'
      ? tr(
          'I am ARAHKAN, your strategic advisor. Share a business challenge or decision—I will help separate facts, assumptions, and priorities.',
          'Saya ARAHKAN, penasihat strategis Anda. Ceritakan tantangan bisnis atau keputusan yang ingin diambil—saya bantu memisahkan fakta, asumsi, dan prioritas.',
        )
      : phase === 'completed'
        ? tr('Analysis ready for your review. You can edit any section or continue to the next stage.', 'Hasil siap ditinjau. Anda dapat mengedit bagian mana pun atau lanjut ke tahap berikutnya.')
        : phase === 'needs_input'
          ? tr('A few key details are still missing. Answer the highlighted questions or proceed with noted assumptions.', 'Beberapa detail penting masih kurang. Jawab pertanyaan yang ditandai atau lanjutkan dengan catatan asumsi.')
          : phase === 'error'
            ? tr('I ran into a temporary issue. Your session is safely saved—you can retry anytime.', 'Terjadi kendala sementara. Sesi Anda tetap tersimpan aman dan dapat dicoba kembali.')
            : meta[lang];

  return (
    <div
      data-testid="arahkan-companion-bar"
      data-phase={phase}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        padding: compact ? '10px 14px' : '14px 18px',
        background: '#fafaf8',
        border: `1px solid ${working ? '#1e3a5f' : '#e2e8f0'}`,
        borderRadius: 12,
        transition: 'border-color 0.2s ease',
      }}
    >
      <ArahkanAvatar phase={phase} size={compact ? 40 : 48} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row between wrap gap" style={{ marginBottom: 3 }}>
          <div className="row gap" style={{ gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#1e3a5f' }}>
              ARAHKAN · {tr('STRATEGIC ADVISOR', 'PENASIHAT STRATEGIS')}
            </span>
            <span
              data-testid="arahkan-phase-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 999,
                background: working ? '#eef4fa' : '#f1f5f9',
                color: meta.tone,
                border: `1px solid ${working ? '#93c5fd' : '#e2e8f0'}`,
              }}
            >
              {working ? (
                <SpriteCharacter
                  characterId="poring"
                  action="working"
                  scale={1}
                  maxWidth={20}
                  maxHeight={18}
                  testId="arahkan-live-hopping-poring"
                  fallback={<span>● </span>}
                />
              ) : null}
              {meta[lang]}
              {working && elapsedSec > 0 ? ` · ${elapsedSec}s` : ''}
            </span>
          </div>
        </div>
        <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.45 }}>
          {statusText || defaultMsg}
        </div>
      </div>
      {phase === 'error' && onRetry && (
        <button
          type="button"
          className="btn sm"
          data-testid="btn-arahkan-retry"
          onClick={onRetry}
          style={{ flexShrink: 0 }}
        >
          {tr('Retry', 'Coba Lagi')}
        </button>
      )}
      {!working && phase !== 'error' && nextAction && (
        <button
          type="button"
          className="btn ghost sm"
          data-testid="btn-arahkan-next-action"
          disabled={nextAction.disabled}
          onClick={nextAction.onClick}
          style={{ flexShrink: 0, borderColor: '#cbd5e1', color: '#1e3a5f' }}
        >
          {nextAction.label}
        </button>
      )}
    </div>
  );
}
