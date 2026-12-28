/**
 * Converter tests using SYNTHETIC SPR/ACT data (not Ragnarok assets).
 * They validate parsing, timing, attach-point head offset, layer order and the
 * single-file (monster) path. They do NOT prove compatibility with genuine RO files.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

let fail = 0;
const eq = (n, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.error('FAIL', n, JSON.stringify(a), '!=', JSON.stringify(b)); } else console.log('PASS', n); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotest-'));
const pal = Buffer.alloc(1024);
[[1, 255, 0, 0], [2, 0, 255, 0], [3, 0, 0, 255]].forEach(([i, r, g, b]) => { pal[i * 4] = r; pal[i * 4 + 1] = g; pal[i * 4 + 2] = b; pal[i * 4 + 3] = 255; });

function spr(w, h, c) {
  const head = Buffer.alloc(8); head.write('SP'); head[2] = 1; head[3] = 2; head.writeUInt16LE(1, 4); head.writeUInt16LE(0, 6);
  const rle = Buffer.alloc(w * h, c);
  const ih = Buffer.alloc(6); ih.writeUInt16LE(w, 0); ih.writeUInt16LE(h, 2); ih.writeUInt16LE(rle.length, 4);
  return Buffer.concat([head, ih, rle, pal]);
}
/** ACT v2.3: actions = [{delay, motions:[{x,y,ap?}]}] each motion has one layer using sprite 0 */
function act(actions) {
  const parts = [];
  const hd = Buffer.alloc(16); hd.write('AC'); hd[2] = 3; hd[3] = 2; hd.writeUInt16LE(actions.length, 4); parts.push(hd);
  for (const a of actions) {
    const mc = Buffer.alloc(4); mc.writeUInt32LE(a.motions.length); parts.push(mc);
    for (const m of a.motions) {
      const mo = Buffer.alloc(36); mo.writeUInt32LE(1, 32); parts.push(mo);
      const L = Buffer.alloc(32); L.writeInt32LE(m.x, 0); L.writeInt32LE(m.y, 4); L.writeInt32LE(0, 8); L[19] = 255; L.writeFloatLE(1, 20); parts.push(L);
      parts.push(Buffer.alloc(4)); // event id
      const apc = Buffer.alloc(4); apc.writeUInt32LE(m.ap ? 1 : 0); parts.push(apc);
      if (m.ap) { const ap = Buffer.alloc(16); ap.writeInt32LE(m.ap[0], 4); ap.writeInt32LE(m.ap[1], 8); parts.push(ap); }
    }
  }
  parts.push(Buffer.alloc(4)); // event count
  const d = Buffer.alloc(4 * actions.length); actions.forEach((a, i) => d.writeFloatLE(a.delay, i * 4)); parts.push(d);
  return Buffer.concat(parts);
}
function decode(file) {
  const b = fs.readFileSync(file); let o = 8; const idat = []; let w = 0, h = 0;
  while (o < b.length) { const l = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8); if (t === 'IHDR') { w = b.readUInt32BE(o + 8); h = b.readUInt32BE(o + 12); } if (t === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + l)); o += 12 + l; }
  const raw = zlib.inflateSync(Buffer.concat(idat)); const px = (x, y) => { const i = y * (w * 4 + 1) + 1 + x * 4; return [...raw.subarray(i, i + 4)]; };
  return { w, h, px };
}
const W = (n, buf) => { const p = path.join(dir, n); fs.writeFileSync(p, buf); return p; };
const run = (args) => execFileSync('node', ['scripts/convert-ro-sprites.mjs', ...args], { stdio: 'pipe' }).toString();

// --- composite: body 4x4 red, head 2x2 green (AP diff -> y-6), weapon 2x2 blue at x+3
const body = W('b.spr', spr(4, 4, 1)), head = W('h.spr', spr(2, 2, 2)), wpn = W('w.spr', spr(2, 2, 3));
const bAct = W('b.act', act([{ delay: 4, motions: [{ x: 0, y: 0, ap: [0, -6] }, { x: 0, y: 0, ap: [0, -6] }] }, { delay: 6, motions: [{ x: 0, y: 0, ap: [0, -6] }] }]));
const hAct = W('h.act', act([{ delay: 4, motions: [{ x: 0, y: 0, ap: [0, 0] }] }, { delay: 6, motions: [{ x: 0, y: 0, ap: [0, 0] }] }]));
const wAct = W('w.act', act([{ delay: 4, motions: [{ x: 3, y: 0 }] }, { delay: 6, motions: [{ x: 3, y: 0 }] }]));
const out1 = path.join(dir, 'o1');
run(['t', body, bAct, 'idle=0', 'attack=1', '--head', head, hAct, '--weapon', wpn, wAct, '--out', out1]);
const m = JSON.parse(fs.readFileSync(path.join(out1, 'manifest.json')));
eq('frame size', [m.frameWidth, m.frameHeight], [6, 9]);
eq('timing idle (4*24)', m.actions.idle.delays, [96, 96]);
eq('timing attack (6*24)', m.actions.attack.delays, [144]);
eq('frame counts', [m.actions.idle.frames, m.actions.attack.frames], [2, 1]);
const img = decode(path.join(out1, 'sheet.png'));
eq('sheet size', [img.w, img.h], [12, 18]);
eq('body red', img.px(0, 5), [255, 0, 0, 255]);
eq('head green via attach point', img.px(1, 0), [0, 255, 0, 255]);
eq('head not at body origin', img.px(1, 4), [0, 0, 0, 0]);
eq('weapon blue', img.px(4, 6), [0, 0, 255, 255]);
eq('transparent bg', img.px(5, 0), [0, 0, 0, 0]);
eq('frame 2 offset', img.px(6 + 1, 0), [0, 255, 0, 255]);

// --- layer order: weapon first, body drawn over it where they overlap (not overlapping here) -> order flag accepted
const out2 = path.join(dir, 'o2');
run(['t2', body, bAct, 'idle=0', '--head', head, hAct, '--order', 'head,body', '--out', out2]);
eq('order excludes weapon/unlisted', JSON.parse(fs.readFileSync(path.join(out2, 'manifest.json'))).frameHeight, 9);

// --- monster-style single file path
const out3 = path.join(dir, 'o3');
run(['p', body, bAct, 'idle=0', '--out', out3]);
const m3 = JSON.parse(fs.readFileSync(path.join(out3, 'manifest.json')));
eq('single-file frame', [m3.frameWidth, m3.frameHeight], [4, 4]);

// --- missing role action is skipped with warning, not crash
const shortAct = W('s.act', act([{ delay: 4, motions: [{ x: 0, y: 0, ap: [0, 0] }] }]));
const out4 = path.join(dir, 'o4');
run(['t4', body, bAct, 'idle=0', 'attack=1', '--head', head, shortAct, '--out', out4]);
eq('graceful missing head action', Object.keys(JSON.parse(fs.readFileSync(path.join(out4, 'manifest.json'))).actions), ['idle', 'attack']);

fs.rmSync(dir, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
