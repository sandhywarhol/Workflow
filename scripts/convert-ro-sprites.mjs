#!/usr/bin/env node
/**
 * SPR/ACT -> sprite sheet converter (offline, Node only, no dependencies).
 * Converts YOUR OWN legitimately obtained Ragnarok Online SPR/ACT files into
 *   <out>/sheet.png + <out>/manifest.json   (default out: src/ai/characters/assets/<id>)
 * Original ACT frame timing is preserved. Sprites are composited 1:1 (no resampling).
 *
 * Usage:
 *   node scripts/convert-ro-sprites.mjs <id> <body.spr> <body.act> name=actIndex ... \
 *        [direction=0] [--head h.spr h.act] [--weapon w.spr w.act] [--pal body.pal] \
 *        [--order body,head,weapon] [--out dir]
 *
 * Monster (Poring, single file):   idle=0 walk=8 attack=16 hurt=24 die=32      (type*8 + direction)
 * Player (body+head+weapon):       idle=0 standby=32 attack=40 hurt=48 ...     (type*8 + direction)
 * Names: idle standby attack working sonicblow hurt happy. Omit what the source lacks; nothing is invented.
 *
 * Composition model (documented, UNVERIFIED without genuine assets):
 *  - Frame count/timing come from the body ACT. Other roles use motion min(frame, count-1) of the same action index.
 *  - Head offset = body attach point[0] - head attach point[0] (ACT >= 2.3). If an attach point is missing, offset 0 + warning.
 *  - Weapon offset = 0 (shares body origin). Weapon-effect and shield layers are not supported.
 *  - Draw order is a single fixed order for the chosen direction (override with --order). RO changes order per direction/action.
 *  - --pal replaces the body palette (1024-byte RGBA .pal). Hair/head palettes are not recoloured.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/* ---------- SPR ---------- */
export function parseSpr(buf, palOverride) {
  if (buf.toString('latin1', 0, 2) !== 'SP') throw new Error('Not an SPR file');
  const ver = buf[3] + buf[2] / 10;
  let o = 4;
  const idxCount = buf.readUInt16LE(o); o += 2;
  let rgbaCount = 0;
  if (ver >= 2.0) { rgbaCount = buf.readUInt16LE(o); o += 2; }
  const indexed = [];
  for (let i = 0; i < idxCount; i++) {
    const w = buf.readUInt16LE(o), h = buf.readUInt16LE(o + 2); o += 4;
    const px = Buffer.alloc(w * h);
    if (ver >= 2.1) {
      const size = buf.readUInt16LE(o); o += 2;
      const end = o + size; let p = 0;
      while (o < end) { const b = buf[o++]; if (b === 0) p += buf[o++]; else px[p++] = b; }
    } else { buf.copy(px, 0, o, o + w * h); o += w * h; }
    indexed.push({ w, h, px });
  }
  const rgba = [];
  for (let i = 0; i < rgbaCount; i++) {
    const w = buf.readUInt16LE(o), h = buf.readUInt16LE(o + 2); o += 4;
    const out = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = o + ((h - 1 - y) * w + x) * 4; // rows bottom-up, ABGR
      const d = (y * w + x) * 4;
      out[d] = buf[s + 3]; out[d + 1] = buf[s + 2]; out[d + 2] = buf[s + 1]; out[d + 3] = buf[s];
    }
    o += w * h * 4;
    rgba.push({ w, h, rgba: out });
  }
  const pal = palOverride || (ver >= 1.1 ? buf.subarray(buf.length - 1024) : null);
  const images = indexed.map(({ w, h, px }) => {
    const out = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const c = px[i]; if (c === 0 || !pal) continue; // index 0 = transparent
      out[i * 4] = pal[c * 4]; out[i * 4 + 1] = pal[c * 4 + 1]; out[i * 4 + 2] = pal[c * 4 + 2]; out[i * 4 + 3] = 255;
    }
    return { w, h, rgba: out };
  });
  return { images, rgba, idxCount };
}

/* ---------- ACT ---------- */
export function parseAct(buf) {
  if (buf.toString('latin1', 0, 2) !== 'AC') throw new Error('Not an ACT file');
  const ver = buf[3] + buf[2] / 10;
  let o = 4;
  const n = buf.readUInt16LE(o); o += 2; o += 10;
  const actions = [];
  for (let a = 0; a < n; a++) {
    const mc = buf.readUInt32LE(o); o += 4;
    const motions = [];
    for (let m = 0; m < mc; m++) {
      o += 32;
      const sc = buf.readUInt32LE(o); o += 4;
      const layers = [];
      for (let s = 0; s < sc; s++) {
        const x = buf.readInt32LE(o), y = buf.readInt32LE(o + 4), spr = buf.readInt32LE(o + 8), flags = buf.readUInt32LE(o + 12); o += 16;
        const L = { x, y, spr, mirror: flags & 1, a: 255, sx: 1, sy: 1, type: 0 };
        if (ver >= 2.0) {
          L.a = buf[o + 3]; o += 4;
          L.sx = buf.readFloatLE(o); o += 4; L.sy = L.sx;
          if (ver >= 2.4) { L.sy = buf.readFloatLE(o); o += 4; }
          o += 4; // rotation
          L.type = buf.readInt32LE(o); o += 4; // 0 indexed, 1 rgba
          if (ver >= 2.5) o += 8;
        }
        layers.push(L);
      }
      if (ver >= 2.0) o += 4; // event id
      const aps = [];
      if (ver >= 2.3) {
        const ap = buf.readUInt32LE(o); o += 4;
        for (let i = 0; i < ap; i++) { aps.push({ x: buf.readInt32LE(o + 4), y: buf.readInt32LE(o + 8) }); o += 16; }
      }
      motions.push({ layers, aps });
    }
    actions.push({ motions, delay: 4 });
  }
  if (ver >= 2.1) { const ec = buf.readUInt32LE(o); o += 4 + ec * 40; }
  if (ver >= 2.2) for (let a = 0; a < n; a++) { actions[a].delay = buf.readFloatLE(o); o += 4; }
  return actions;
}

/* ---------- PNG ---------- */
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(t, d) {
  const l = Buffer.alloc(4); l.writeUInt32BE(d.length);
  const td = Buffer.concat([Buffer.from(t), d]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
  return Buffer.concat([l, td, c]);
}
export function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- CLI ---------- */
function parseArgs(argv) {
  const pos = []; const o = { roles: {}, order: null, out: null, pal: null, direction: 0, wanted: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--head' || t === '--weapon') { o.roles[t.slice(2)] = [argv[++i], argv[++i]]; }
    else if (t === '--pal') o.pal = argv[++i];
    else if (t === '--out') o.out = argv[++i];
    else if (t === '--order') o.order = argv[++i].split(',');
    else if (t.includes('=')) { const [k, v] = t.split('='); if (k === 'direction') o.direction = Number(v); else o.wanted.push([k, Number(v)]); }
    else pos.push(t);
  }
  return { pos, ...o };
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const [id, sprPath, actPath] = a.pos;
  if (!id || !sprPath || !actPath || a.wanted.length === 0) {
    console.error('Usage: node scripts/convert-ro-sprites.mjs <id> <body.spr> <body.act> name=actIndex ... [direction=0] [--head spr act] [--weapon spr act] [--pal file] [--order body,head,weapon] [--out dir]');
    process.exit(1);
  }
  const load = (spr, act, pal) => {
    const s = parseSpr(fs.readFileSync(spr), pal);
    return { spr: [...s.images, ...s.rgba], idxCount: s.idxCount, act: parseAct(fs.readFileSync(act)) };
  };
  const roles = { body: load(sprPath, actPath, a.pal ? fs.readFileSync(a.pal) : null) };
  for (const [r, [s, c]] of Object.entries(a.roles)) roles[r] = load(s, c);
  const order = (a.order || ['body', 'head', 'weapon']).filter((r) => roles[r]);

  // Build drawables per (action, frame)
  const sel = a.wanted.map(([name, idx]) => {
    const bodyAct = roles.body.act[idx + a.direction];
    if (!bodyAct) throw new Error(`Body ACT has no action ${idx + a.direction} for "${name}"`);
    const frames = bodyAct.motions.map((bm, f) => {
      const items = [];
      for (const r of order) {
        const R = roles[r];
        const act = R.act[idx + a.direction];
        if (!act || act.motions.length === 0) { if (r !== 'body') console.warn(`warn: ${r} has no action ${idx + a.direction} (${name}) — layer skipped`); continue; }
        const m = r === 'body' ? bm : act.motions[Math.min(f, act.motions.length - 1)];
        let dx = 0, dy = 0;
        if (r === 'head') {
          if (bm.aps[0] && m.aps[0]) { dx = bm.aps[0].x - m.aps[0].x; dy = bm.aps[0].y - m.aps[0].y; }
          else console.warn(`warn: missing attach point for head (${name} f${f}) — offset 0`);
        }
        for (const L of m.layers) {
          const s = R.spr[L.type === 1 ? R.idxCount + L.spr : L.spr];
          if (!s) continue;
          if (L.sx !== 1 || L.sy !== 1) console.warn(`warn: layer scale ${L.sx}x${L.sy} ignored (1:1 pixels preserved)`);
          items.push({ s, x: L.x + dx - Math.floor(s.w / 2), y: L.y + dy - Math.floor(s.h / 2), mirror: L.mirror });
        }
      }
      return items;
    });
    return { name, frames, delay: bodyAct.delay };
  });

  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const { frames } of sel) for (const items of frames) for (const it of items) {
    minX = Math.min(minX, it.x); minY = Math.min(minY, it.y); maxX = Math.max(maxX, it.x + it.s.w); maxY = Math.max(maxY, it.y + it.s.h);
  }
  const FW = maxX - minX, FH = maxY - minY;
  const maxFrames = Math.max(...sel.map((s) => s.frames.length));
  const SW = FW * maxFrames, SH = FH * sel.length;
  const sheet = Buffer.alloc(SW * SH * 4);
  const manifest = { frameWidth: FW, frameHeight: FH, actions: {} };
  sel.forEach(({ name, frames, delay }, row) => {
    const ms = Math.round(delay * 24);
    manifest.actions[name] = { row, frames: frames.length, delays: frames.map(() => ms) };
    frames.forEach((items, f) => {
      for (const it of items) {
        const ox = f * FW + (it.x - minX), oy = row * FH + (it.y - minY);
        for (let y = 0; y < it.s.h; y++) for (let x = 0; x < it.s.w; x++) {
          const sx = it.mirror ? it.s.w - 1 - x : x;
          const si = (y * it.s.w + sx) * 4; if (it.s.rgba[si + 3] === 0) continue;
          it.s.rgba.copy(sheet, ((oy + y) * SW + ox + x) * 4, si, si + 4);
        }
      }
    });
  });

  const out = path.resolve(a.out || path.join('src/ai/characters/assets', id));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'sheet.png'), png(SW, SH, sheet));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`OK -> ${out}  frame ${FW}x${FH}, roles: ${order.join('+')}, actions: ${Object.keys(manifest.actions).join(', ')}`);
}

import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
