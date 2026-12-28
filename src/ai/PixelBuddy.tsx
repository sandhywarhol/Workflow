import { useEffect, useState } from 'react';
import { useT } from '../store';
import type { AgentUxPhase } from '../types';
import { SpriteCharacter } from './characters/SpriteCharacter';
import { workflowAgentAction } from './characters/characterController';

export type BuddyMood = 'idle' | 'thinking' | 'talking' | 'happy';

export function PixelBuddy({
  mood = 'idle',
  bubbleText,
  onPoke,
  uxPhase,
}: {
  mood?: BuddyMood;
  bubbleText?: string;
  onPoke?: () => void;
  /** Real Workflow Agent execution phase (presentation only). */
  uxPhase?: AgentUxPhase;
}) {
  const { tr } = useT();
  const [poked, setPoked] = useState(false);
  const [tipIdx, setTipIdx] = useState(0);

  const idleTips = [
    tr('Hi! Describe your project and I will draft everything for you.', 'Halo! Ceritakan proyekmu, aku siap bantu susun semuanya.'),
    tr('Need a revision? Just tell me which section to update!', 'Mau revisi bagian tertentu? Tinggal bilang saja ya!'),
    tr('Tip: Mention budget & target so my draft is even sharper.', 'Tip: Sebutkan budget & target biar draft-ku makin akurat.'),
    tr('100% local AI — your project ideas stay safely on your Mac.', '100% AI lokal — semua data proyekmu aman di Mac ini.'),
  ];

  useEffect(() => {
    if (!poked) return;
    const t = setTimeout(() => setPoked(false), 1800);
    return () => clearTimeout(t);
  }, [poked]);

  const effectiveMood: BuddyMood = poked ? 'talking' : mood;

  const spriteAction = poked ? 'working' : workflowAgentAction(effectiveMood, uxPhase);
  const shownText = bubbleText || idleTips[tipIdx];

  const handleClick = () => {
    setPoked(true);
    setTipIdx((i) => (i + 1) % idleTips.length);
    onPoke?.();
  };

  return (
    <div className={`px-buddy-stage mood-${effectiveMood}`}>
      <button
        type="button"
        className="px-buddy-btn"
        onClick={handleClick}
        title={tr('Click me!', 'Klik aku!')}
        aria-label="Workflow AI Pixel Buddy"
      >
        <SpriteCharacter
          characterId="c3_poporing"
          action={spriteAction}
          scale={1}
          maxWidth={62}
          maxHeight={62}
          allowIdleVariety
          testId="workflow-agent-sprite"
          fallback={
        /* Crisp 20x20 Pixel Art Creative Bot */
        <svg
          className="px-sprite"
          viewBox="0 0 20 20"
          shapeRendering="crispEdges"
          aria-hidden="true"
        >
          {/* Thinking sparkles (shown when thinking) */}
          <g className="px-sparkles">
            <rect x="1" y="2" width="1" height="1" fill="#34d399" />
            <rect x="2" y="1" width="1" height="1" fill="#34d399" />
            <rect x="2" y="3" width="1" height="1" fill="#34d399" />
            <rect x="3" y="2" width="1" height="1" fill="#34d399" />
            <rect x="17" y="1" width="1" height="1" fill="#6ee7b7" />
            <rect x="18" y="2" width="1" height="1" fill="#6ee7b7" />
            <rect x="17" y="3" width="1" height="1" fill="#6ee7b7" />
          </g>

          {/* Ground shadow */}
          <rect className="px-shadow" x="6" y="18" width="8" height="1" fill="currentColor" opacity="0.18" />

          {/* Main floating body group */}
          <g className="px-body">
            {/* Antenna */}
            <rect className="px-antenna-tip" x="9" y="1" width="2" height="1" fill="#34d399" />
            <rect x="9" y="2" width="2" height="1" fill="#4b5563" />
            <rect x="9" y="3" width="2" height="1" fill="#4b5563" />

            {/* Headphones / Ears */}
            <rect x="3" y="6" width="1" height="4" fill="#1f8a65" />
            <rect x="16" y="6" width="1" height="4" fill="#1f8a65" />

            {/* Head outline */}
            <rect x="5" y="4" width="10" height="1" fill="#181c24" />
            <rect x="4" y="5" width="1" height="6" fill="#181c24" />
            <rect x="15" y="5" width="1" height="6" fill="#181c24" />
            <rect x="5" y="11" width="10" height="1" fill="#181c24" />

            {/* Head fill (light metallic shell) */}
            <rect x="5" y="5" width="10" height="6" fill="#e5e9f0" />
            {/* Top specular highlight */}
            <rect x="6" y="5" width="8" height="1" fill="#ffffff" />

            {/* Dark visor screen */}
            <rect x="5" y="6" width="10" height="4" fill="#141923" />

            {/* Cheek pixels */}
            <rect x="5" y="9" width="1" height="1" fill="#2db384" opacity="0.55" />
            <rect x="14" y="9" width="1" height="1" fill="#2db384" opacity="0.55" />

            {/* Eyes (open + blink group) */}
            <g className="px-eyes">
              <rect x="7" y="7" width="2" height="2" fill="#5eead4" />
              <rect x="11" y="7" width="2" height="2" fill="#5eead4" />
              {/* Tiny white eye glints */}
              <rect x="7" y="7" width="1" height="1" fill="#ffffff" />
              <rect x="11" y="7" width="1" height="1" fill="#ffffff" />
            </g>

            {/* Closed blink line */}
            <g className="px-eyes-blink">
              <rect x="7" y="8" width="2" height="1" fill="#5eead4" />
              <rect x="11" y="8" width="2" height="1" fill="#5eead4" />
            </g>

            {/* Mouth — Idle smile */}
            <rect className="px-mouth-idle" x="9" y="9" width="2" height="1" fill="#34d399" />

            {/* Mouth — Talking open/close */}
            <g className="px-mouth-talk">
              <rect x="8" y="9" width="4" height="1" fill="#6ee7b7" />
              <rect x="9" y="10" width="2" height="1" fill="#34d399" />
            </g>

            {/* Torso */}
            <rect x="6" y="12" width="8" height="1" fill="#181c24" />
            <rect x="5" y="13" width="1" height="3" fill="#181c24" />
            <rect x="14" y="13" width="1" height="3" fill="#181c24" />
            <rect x="6" y="16" width="8" height="1" fill="#181c24" />
            <rect x="6" y="13" width="8" height="3" fill="#d8dee9" />
            {/* Chest emerald badge */}
            <rect x="9" y="14" width="2" height="1" fill="#1f8a65" />

            {/* Little pixel arms */}
            <rect className="px-arm-l" x="4" y="13" width="1" height="2" fill="#4b5563" />
            <rect className="px-arm-r" x="15" y="13" width="1" height="2" fill="#4b5563" />

            {/* Little pixel feet */}
            <rect x="7" y="17" width="2" height="1" fill="#181c24" />
            <rect x="11" y="17" width="2" height="1" fill="#181c24" />
          </g>
        </svg>
          }
        />
      </button>

      {/* Pixel Speech Bubble */}
      <div className="px-bubble">
        <span className="px-bubble-tail" aria-hidden="true" />
        <div className="px-bubble-head">
          <span className="px-bubble-name">Workflow Buddy</span>
          <span className={`px-bubble-state ${effectiveMood}`}>
            {effectiveMood === 'thinking'
              ? tr('Working…', 'Bekerja…')
              : effectiveMood === 'talking'
                ? tr('Speaking', 'Berbicara')
                : tr('Idle', 'Siaga')}
          </span>
        </div>
        <div className="px-bubble-text">
          {shownText}
          {effectiveMood === 'thinking' && (
            <span className="jloading-dots" aria-hidden="true">
              <i>.</i>
              <i>.</i>
              <i>.</i>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
