/// <reference types="vite/client" />
/**
 * Pixel-perfect sprite renderer. Assets are bundled by Vite from
 * src/ai/characters/assets/<characterId>/{manifest.json,sheet.png} — no runtime URLs.
 * If no assets exist for a character it renders `fallback` unchanged.
 * CPU-friendly: single timeout per frame, paused when tab hidden or single-frame action.
 */
import { ReactNode, useEffect, useRef, useState } from 'react';
import { SpriteAction, isLooping, resolveAction } from './characterController';

export interface SpriteManifest {
  frameWidth: number;
  frameHeight: number;
  /** row index in the sheet + per-frame delay in ms (from original ACT timing) */
  actions: Record<string, { row: number; frames: number; delays: number[] }>;
}

const manifests = import.meta.glob('./assets/*/manifest.json', { eager: true, import: 'default' }) as Record<
  string,
  SpriteManifest
>;
const sheets = import.meta.glob('./assets/*/sheet.png', { eager: true, query: '?url', import: 'default' }) as Record<
  string,
  string
>;

export function hasSpriteAssets(characterId: string): boolean {
  return Boolean(manifests[`./assets/${characterId}/manifest.json`] && sheets[`./assets/${characterId}/sheet.png`]);
}

export function SpriteCharacter({
  characterId,
  action,
  scale = 2,
  maxWidth,
  maxHeight,
  flipX = false,
  allowIdleVariety = false,
  fallback,
  testId,
}: {
  characterId: string;
  action: SpriteAction;
  scale?: number;
  maxWidth?: number;
  maxHeight?: number;
  /** Horizontally mirror the sprite (e.g. face right when walking left-to-right). */
  flipX?: boolean;
  /** When true and resting in `idle`, occasionally plays one cycle of safe non-attack actions (e.g. hop/standby) that exist in the manifest. */
  allowIdleVariety?: boolean;
  fallback: ReactNode;
  testId?: string;
}) {
  const manifest = manifests[`./assets/${characterId}/manifest.json`];
  const url = sheets[`./assets/${characterId}/sheet.png`];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!url) return;
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
  }, [url]);

  // One-shot actions (hurt/happy) settle back to idle when finished.
  useEffect(() => setSettled(false), [action]);

  const available = manifest ? Object.keys(manifest.actions) : [];
  const effective = manifest ? (settled ? 'idle' : resolveAction(action, available)) : 'idle';

  useEffect(() => {
    if (!manifest || !img) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const { frameWidth: w, frameHeight: h } = manifest;

    // Safe non-combat variety actions present in the manifest (never attack/hurt during idle)
    const idleExtras = allowIdleVariety
      ? (['working', 'standby'] as const).filter((a) => Boolean(manifest.actions[a] && manifest.actions[a].frames > 1))
      : [];

    let currentAction: string = effective;
    let frame = 0;
    let idleLoops = 0;
    let extraIdx = 0;
    let timer = 0;

    const tick = () => {
      const def = manifest.actions[currentAction] || manifest.actions[effective];
      if (!def) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, frame * w, def.row * h, w, h, 0, 0, w, h);
      if (def.frames <= 1 && idleExtras.length === 0) return; // static: no timer, no CPU
      const delay = Math.max(40, def.delays[frame] ?? 120);
      timer = window.setTimeout(() => {
        if (document.hidden) {
          tick();
          return;
        }
        const next = frame + 1;
        if (next >= def.frames) {
          frame = 0;
          if (!isLooping(action) && effective !== 'idle') {
            setSettled(true);
            return;
          }
          if (effective === 'idle' && idleExtras.length > 0) {
            if (currentAction === 'idle') {
              idleLoops++;
              if (idleLoops >= 5) {
                idleLoops = 0;
                currentAction = idleExtras[extraIdx % idleExtras.length];
                extraIdx++;
              }
            } else {
              // Finished one variety cycle -> return smoothly to idle
              currentAction = 'idle';
            }
          }
        } else {
          frame = next;
        }
        tick();
      }, delay);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [manifest, img, effective, action, allowIdleVariety]);

  if (!manifest || !url) return <>{fallback}</>;
  const rawW = manifest.frameWidth * scale;
  const rawH = manifest.frameHeight * scale;
  const fitRatio = Math.min(
    1,
    maxWidth ? maxWidth / rawW : 1,
    maxHeight ? maxHeight / rawH : 1,
  );
  const dispW = Math.round(rawW * fitRatio);
  const dispH = Math.round(rawH * fitRatio);
  return (
    <canvas
      ref={canvasRef}
      data-testid={testId}
      data-action={effective}
      width={manifest.frameWidth}
      height={manifest.frameHeight}
      style={{
        width: dispW,
        height: dispH,
        imageRendering: 'pixelated',
        background: 'transparent',
        display: 'block',
        transform: flipX ? 'scaleX(-1)' : undefined,
      }}
    />
  );
}
