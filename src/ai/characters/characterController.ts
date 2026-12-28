/**
 * Character animation controller — pure mapping from *existing* execution state
 * to a sprite action name. No timers, no AI/orchestration imports, no side effects.
 * Inputs are already-real states: Workflow Agent `uxPhase` (runner.tsx) and
 * ARAHKAN `ArahkanAiPhase` (onPhaseChange).
 */
import type { ArahkanAiPhase } from '../arahkan/ArahkanCompanion';
import type { BuddyMood } from '../PixelBuddy';
import type { AgentUxPhase } from '../../types';

/** Logical animation actions a sprite sheet may provide. */
export type SpriteAction =
  | 'idle'
  | 'standby'
  | 'attack'
  | 'working' // subtle activity (e.g. Poring movement) — only if the sheet provides it
  | 'sonicblow' // reserved: no execution state currently maps here
  | 'hurt'
  | 'happy'; // victory / happy, only if the sheet provides it

/**
 * Ordered fallbacks: the first action the loaded manifest actually contains is
 * played. Never invents animation — if nothing matches, the character stays on idle.
 * `attack` never substitutes for `standby`/`working` (thinking must not look like attacking).
 */
const FALLBACKS: Record<SpriteAction, SpriteAction[]> = {
  idle: ['idle'],
  standby: ['standby', 'idle'],
  attack: ['attack', 'idle'],
  working: ['working', 'standby', 'idle'],
  sonicblow: ['sonicblow', 'idle'], // does NOT degrade to attack
  hurt: ['hurt', 'idle'],
  happy: ['happy', 'idle'],
};

export function resolveAction(wanted: SpriteAction, available: string[]): SpriteAction {
  for (const a of FALLBACKS[wanted]) if (available.includes(a)) return a;
  return 'idle';
}

/**
 * Workflow Agent (Assassin Cross).
 *  idle → idle; thinking (message received / interpreting / understood / preview) → standby;
 *  working (executing) → attack; needs clarification → idle; completed → victory if present else idle;
 *  error → hurt if present else idle.
 * Sonic Blow is intentionally never emitted: no real execution state signals "intensive" work,
 * and elapsed time alone is not intensity.
 */
export function workflowAgentAction(mood: BuddyMood, uxPhase?: AgentUxPhase): SpriteAction {
  if (uxPhase) {
    switch (uxPhase) {
      case 'message_received':
      case 'interpreting':
      case 'understood':
      case 'action_preview':
        return 'standby';
      case 'executing':
        return 'attack';
      case 'completed':
        return 'happy';
      case 'error':
        return 'hurt';
      case 'needs_clarification':
      case 'idle':
        return mood === 'thinking' ? 'standby' : 'idle';
    }
  }
  if (mood === 'thinking') return 'standby'; // running but no finer phase known
  if (mood === 'happy') return 'happy';
  return 'idle';
}

/** ARAHKAN (Poring). */
export function arahkanAction(phase: ArahkanAiPhase): SpriteAction {
  switch (phase) {
    case 'understanding':
    case 'retrieving_knowledge':
    case 'analyzing':
    case 'reasoning':
      return 'standby';
    case 'generating':
    case 'validating':
      return 'working';
    case 'completed':
      return 'happy';
    case 'error':
      return 'hurt';
    default:
      return 'idle'; // idle, needs_input
  }
}

/** Only these actions loop forever; others play once then settle on idle. */
export function isLooping(a: SpriteAction): boolean {
  return a === 'idle' || a === 'standby' || a === 'attack' || a === 'working' || a === 'sonicblow';
}
