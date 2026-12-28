/* The spool pictures of a filament that has no photo (docs/SPOOL-ART.md).
   npm run art:spools            renders the 13 pictures (about 20 min on an M1), then packs them
   npm run art:spools -- --pack  packs the renders already made
   npm run art:spools -- --tags  renders only the TigerTag chips (about a minute), then packs
   Each picture is path traced once (scripts/spool-render/scene.glsl) with its light sorted by
   how often it met the filament; renderer/spool-art.js puts any colour back in. */
import { spawnSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { TAG_BOX } from "../renderer/spool-art.js";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), OUT = path.join(ROOT, "assets/img/spool-art");
const RAW = process.env.SPOOL_RAW || path.join(os.tmpdir(), "tiger-spool-render"), SIZE = 720, PASSES = Number(process.env.SPOOL_PASSES || 240);
const KINDS = ["refill", "cardboard", "plastic", "clear"], FINISHES = ["plain", "silk", "matt"];
// the chip, drawn alone in a small square of the picture; its place follows from the spool (scene.glsl, tagAt)
const TAGS = KINDS.map((k, kind) => ({ name: `tag-${k}`, kind }));
const raw = n => path.join(RAW, `${n}.f32`);
fs.mkdirSync(RAW, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });

if (!process.argv.includes("--pack")) {
  const jobs = [];
  if (!process.argv.includes("--tags")) KINDS.forEach((k, kind) => FINISHES.forEach((f, finish) => jobs.push({ out: raw(`${k}-${f}`), kind, finish, plastic: 0.02 })));
  if (!process.argv.includes("--tags")) jobs.push({ out: raw("plastic-light"), kind: 2, finish: 0, plastic: 0.6 });   // the same spool in light plastic: the difference gives every colour of spool
  const logo = path.join(RAW, "logo.raw");
  fs.writeFileSync(logo, await sharp(path.join(ROOT, "assets/svg/logos/logo_tigertag.svg"), { density: 220 }).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).extractChannel("alpha").raw().toBuffer());
  for (const t of TAGS) jobs.push({ out: raw(t.name), kind: t.kind, finish: 0, plastic: 0.02, tag: 1, crop: TAG_BOX, logo });
  const list = path.join(RAW, "jobs.json");
  fs.writeFileSync(list, JSON.stringify(jobs.map(j => ({ ...j, size: SIZE, spp: 4, passes: PASSES }))));
  const r = spawnSync(path.join(ROOT, "node_modules/.bin/electron"), [path.join(ROOT, "scripts/spool-render/main.cjs"), list], { stdio: "inherit" });
  if (r.status) process.exit(r.status || 1);
}

/* ── packing: one WebP per picture, tiles one under the other, values stored as sqrt(v / 2) ── */
const N = SIZE * SIZE * 4;
const load = n => { const b = fs.readFileSync(raw(n)); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const code = v => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, v) / 2)));
async function pack(name, tiles, quality, SIZE = 720) {
  const px = Buffer.alloc(SIZE * SIZE * tiles.length * 3);
  tiles.forEach((at, t) => { for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const v = at(((SIZE - 1 - y) * SIZE + x) * 4), o = ((t * SIZE + y) * SIZE + x) * 3; px[o] = v[0]; px[o + 1] = v[1]; px[o + 2] = v[2]; } });
  const file = path.join(OUT, `${name}.webp`);
  await sharp(px, { raw: { width: SIZE, height: SIZE * tiles.length, channels: 3 } }).webp({ quality, smartSubsample: true, effort: 6 }).toFile(file);
  console.log(`${name}.webp ${Math.round(fs.statSync(file).size / 1024)} kB`);
}
const rgb = (r, p) => i => [code(r[p * N + i]), code(r[p * N + i + 1]), code(r[p * N + i + 2])];
for (const t of TAGS) {
  const r = load(t.name), W = TAG_BOX.size, n = W * W * 4;
  // where the chip replaces the picture: all of it, and a soft edge of two or three pixels around
  const on = Buffer.alloc(W * W); for (let i = 0; i < W * W; i++) on[i] = 255 * Math.min(1, r[3 * n + i * 4]);
  const soft = await sharp(on, { raw: { width: W, height: W, channels: 1 } }).blur(1.6).extractChannel(0).raw().toBuffer();
  const light = p => i => [0, 1, 2].map(q => code(r[p * n + i + q]));
  await pack(t.name, [light(0), light(1), light(2), i => Array(3).fill(Math.min(255, Math.max(0, (soft[i / 4] - 6) * 4)))], 90, W);
}
for (const k of KINDS) {
  for (const f of FINISHES) { const r = load(`${k}-${f}`); await pack(`${k}-${f}`, [0, 1, 2].map(p => rgb(r, p)), 82); }
  // where the filament is, and which of its colours shows there (several colours, rainbow, glitter)
  const r = load(`${k}-plain`), q = 3 * N;
  // stretched so that every colour of the filament gets its share of the picture
  const spread = c => { const v = []; for (let i = 0; i < N; i += 4) if (r[q + i + 3] > 0.5) v.push(r[q + i + c] / r[q + i + 3]); v.sort((x, y) => x - y);
    const lo = v[Math.floor(v.length * 0.12)], hi = v[Math.floor(v.length * 0.88)]; return x => Math.round(255 * Math.min(1, Math.max(0, (x - lo) / (hi - lo)))); };
  const turn = spread(0), run = spread(1);
  await pack(`${k}-map`, [i => { const m = r[q + i + 3], d = Math.max(m, 1e-3); return [m ? turn(r[q + i] / d) : 0, m ? run(r[q + i + 1] / d) : 0, Math.round(255 * Math.min(1, m))]; }], 88);
}
const dark = load("plastic-plain"), light = load("plastic-light");
await pack("plastic-tint", [i => [0, 1, 2].map(p => code((light[p * N + i + 1] - dark[p * N + i + 1]) / 0.58))], 82);
