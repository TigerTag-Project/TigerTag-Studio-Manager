#!/usr/bin/env node
/**
 * scripts/demo-render-prints.mjs — makes the camera videos of the demo prints
 * (docs/DEMO-MODE.md §3.2): a printer that does not exist, drawn by light.
 *
 *   npm run demo:render-prints                     every print, about 30 min on an Apple M1
 *   npm run demo:render-prints -- spiral-vase …    only these
 *   npm run demo:render-prints -- --draft          coarse and short, to check a change
 *
 * scripts/demo-render/ is a small path tracer (scene.glsl) run on the GPU by a hidden
 * Electron window. This script moves the toolhead: it follows the object's real outline at a
 * real printer's speed, then fills, and writes for each print services/demo/prints/<id>/:
 *   print.json     what the engine reads (name, durations, temperatures, slots)
 *   thumbnail.png  the object alone, transparent background (the job card)
 *   video.mp4      videoMode "live": STAGES heights one after the other, LOOP frames each.
 *                  A stage is a loop of the head printing there, so the camera moves in real
 *                  time and the object still grows with the print's progress.
 *   empty.jpg      the plate before the print; finished.jpg the object done, head parked.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const FFMPEG = require("ffmpeg-static"), ELECTRON = require("electron");
const OUT = process.env.DEMO_PRINTS_OUT || path.join(ROOT, "services/demo/prints");
const args = process.argv.slice(2), DRAFT = args.includes("--draft"), only = args.filter(a => !a.startsWith("--"));
const W = 640, H = 480, FPS = 10;
const STAGES = DRAFT ? 6 : 30, LOOP = 20, PASSES = DRAFT ? 4 : 10, SPP = 4;
const SHUTTER = 0.4;               // the part of a frame's time the shutter stays open

// Sizes in centimetres. `outline(a, h)`: the radius at angle a, height h (0..1) — the same
// shapes as outline() in scene.glsl.
const TAU = Math.PI * 2, mix = (a, b, t) => a + (b - a) * t;
const ngon = (a, n) => { const k = TAU / n; return Math.cos(k / 2) / Math.cos((((a % k) + k) % k) - k / 2); };
const square = (a, half) => half / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
const PRINTS = [
  { id: "calibration-cube", shape: 0, height: 7.2, gloss: 0.42, fill: 3.3, outline: a => square(a, 3.55),
    meta: { name: "calibration_cube.gcode", durationReal: 25 * 60, layersTotal: 100, nozzleTemp: 215, bedTemp: 60,
            slots: [{ material: "PLA", color: "#E8452C" }] } },
  { id: "spiral-vase", shape: 1, height: 13.5, gloss: 0.24,
    outline: (a, h) => (2.35 + 1.55 * Math.sin(h * 3.6 + 0.35) * (1 - 0.25 * h) + 0.5 * h) * (1 + 0.085 * Math.cos(9 * (a + 1.5 * h))) - 0.07,
    meta: { name: "spiral_vase.gcode", durationReal: 2 * 3600 + 10 * 60, layersTotal: 750, nozzleTemp: 240, bedTemp: 80,
            slots: [{ material: "PETG", color: "#16A39A" }] } },
  { id: "rainbow-tower", shape: 2, height: 13, gloss: 0.36, tower: true, fill: 1.7, outline: (a, h) => square(a + 1.9 * h, mix(3.1, 1.9, h) - 0.05),
    meta: { name: "rainbow_tower.gcode", durationReal: 3 * 3600 + 40 * 60, layersTotal: 600, nozzleTemp: 220, bedTemp: 60,
            slots: [{ material: "PLA", color: "#E53935" }, { material: "PLA", color: "#FDD835" },
                    { material: "PLA", color: "#43A047" }, { material: "PLA", color: "#1E88E5" }] } },
  { id: "planter", shape: 3, height: 7.6, gloss: 0.4, tower: true, starts: [0, 0.82],   // the rim takes the second colour
    outline: (a, h) => { const f = Math.abs(((h * 2) % 1) * 2 - 1); return mix(3.2, 4.7, h) * mix(ngon(a, 9), ngon(a + Math.PI / 9, 9), f) - 0.17; },
    meta: { name: "planter.gcode", durationReal: 95 * 60, layersTotal: 380, nozzleTemp: 220, bedTemp: 65,
            slots: [{ material: "PLA", color: "#F2F0EA" }, { material: "PLA", color: "#2E7D32" }] } },
];
const TOWER = [8.4, -5.2], PARK = [-12.5, -11.5];

/** A closed path from its corners, walked at a constant speed: t (0..1) → [x, z]. */
function walk(points) {
  const at = [0];
  for (let i = 1; i <= points.length; i++) { const a = points[i - 1], b = points[i % points.length]; at.push(at[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = at[points.length];
  return t => {
    const d = (((t % 1) + 1) % 1) * total; let i = 1; while (at[i] < d) i++;
    const a = points[i - 1], b = points[i % points.length], f = (d - at[i - 1]) / (at[i] - at[i - 1] || 1);
    return [mix(a[0], b[0], f), mix(a[1], b[1], f)];
  };
}
const ring = (pr, h) => walk(Array.from({ length: 180 }, (_, i) => { const a = i / 180 * TAU, r = pr.outline(a, h); return [Math.cos(a) * r, Math.sin(a) * r]; }));
/** Infill: parallel strokes across the object, there and back, turned a quarter every time. */
function strokes(pr, h, turn) {
  const a = Math.PI / 4 + (turn % 2) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), half = pr.fill * (pr.shape === 2 ? mix(1.4, 0.85, h) : 1), n = 5, pts = [];
  for (let i = 0; i < n; i++) {
    const v = mix(-half, half, i / (n - 1)) * 0.95, reach = half * 1.35 - Math.abs(v) * 0.9;
    for (const u of i % 2 ? [reach, -reach] : [-reach, reach]) pts.push([u * c - v * s, u * s + v * c]);
  }
  return walk(pts);
}
const box = ([x, z], w, d) => walk([[x - w, z - d], [x + w, z - d], [x + w, z + d], [x - w, z + d]]);
/** What the head does during a stage: outline and infill in turn, the prime tower now and then. */
function pathOf(pr, i, h) {
  if (pr.tower && i % 5 === 3) return box(TOWER, 1.55, 1.05);
  if (pr.fill && i % 2 === 1) return strokes(pr, h, i >> 1);
  return ring(pr, h);
}

const linear = c => [1, 3, 5].map(i => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2.2);

/** The GPU window: draw(job) → W×H RGBA, bottom row first. */
function renderer() {
  const env = { ...process.env, EXPOSURE: "1.0" }; delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(ELECTRON, [path.join(ROOT, "scripts/demo-render/main.cjs")], { stdio: ["pipe", "inherit", "pipe", "pipe"], env });
  let chunks = [], size = 0, done = null, errors = "";
  p.stderr.on("data", d => { errors = (errors + d).slice(-4000); });
  p.stdio[3].on("data", d => {
    chunks.push(d); size += d.length;
    if (size >= W * H * 4) { const b = Buffer.concat(chunks); chunks = []; size = 0; done.resolve(b); }
  });
  p.on("exit", code => { if (code) { console.error(errors); process.exit(1); } });
  return { draw: job => new Promise(resolve => { done = { resolve }; p.stdin.write(JSON.stringify(job) + "\n"); }), close: () => p.stdin.end() };
}
const RAW = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-"];
function still(raw, vf, file, extra = []) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...RAW, "-vf", vf, "-frames:v", "1", ...extra, file], { input: raw });
  if (r.status) throw new Error(String(r.stderr));
}

const gpu = renderer();
for (const pr of PRINTS) {
  if (only.length && !only.includes(pr.id)) continue;
  const t0 = Date.now(), dir = path.join(OUT, pr.id), slots = pr.meta.slots, n = slots.length;
  fs.mkdirSync(dir, { recursive: true });
  // Where each slot takes over, 0..1 of the height (the engine switches the active slot there).
  const slotStarts = pr.starts || slots.map((_, i) => +(i / n).toFixed(3));
  const base = { shape: pr.shape, full: pr.height, tower: !!pr.tower, gloss: pr.gloss, passes: PASSES, spp: SPP,
    colors: [0, 1, 2, 3].map(i => linear(slots[Math.min(i, n - 1)].color)), bands: [0, 1, 2, 3].map(i => slotStarts[i] ?? 9) };
  const parked = [...PARK, ...PARK];

  still(await gpu.draw({ ...base, head: parked, h: 0, passes: PASSES * 2 }), "vflip", path.join(dir, "empty.jpg"), ["-q:v", "3"]);
  still(await gpu.draw({ ...base, head: parked, h: pr.height, done: true, passes: PASSES * 2 }), "vflip", path.join(dir, "finished.jpg"), ["-q:v", "3"]);
  still(await gpu.draw({ ...base, head: parked, h: pr.height, done: true, tower: false, thumb: true, passes: 24 }), `vflip,crop=${H}:${H},scale=300:300:flags=lanczos`, path.join(dir, "thumbnail.png"));

  const enc = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...RAW, "-vf", "vflip", "-c:v", "libx264", "-pix_fmt", "yuv420p",
    "-preset", "veryslow", "-crf", "26", "-g", String(LOOP), "-movflags", "+faststart", path.join(dir, "video.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
  const encoded = new Promise((ok, no) => enc.on("close", c => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
  for (let i = 0; i < STAGES; i++) {
    const h = (i + 0.6) / STAGES, at = pathOf(pr, i, h);
    for (let k = 0; k < LOOP; k++) {
      const raw = await gpu.draw({ ...base, h: h * pr.height, head: [...at(k / LOOP), ...at((k + SHUTTER) / LOOP)] });
      if (!enc.stdin.write(raw)) await new Promise(r => enc.stdin.once("drain", r));
    }
  }
  enc.stdin.end(); await encoded;
  fs.writeFileSync(path.join(dir, "print.json"), JSON.stringify({ ...pr.meta, slotStarts, videoMode: "live", loopFrames: LOOP }, null, 2) + "\n");
  console.log(`${pr.id}: ${(fs.statSync(path.join(dir, "video.mp4")).size / 1024).toFixed(0)} kB video, ${Math.round((Date.now() - t0) / 1000)} s`);
}
gpu.close();
