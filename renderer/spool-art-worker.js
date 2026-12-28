/**
 * spool-art-worker.js — colours one spool picture (see spool-art.js, docs/SPOOL-ART.md).
 * In: { id, job: "kind/finish/colours/spread/plastic/fleck/tag/size" }. Out: { id, blob } or { id, error }.
 */
import { TAG_BOX } from "./spool-art.js";

const FULL = 720;

/* ── the renders, decoded once per size ── */
const pictures = new Map(), tiles = new Map();
const picture = name => {
  if (!pictures.has(name)) pictures.set(name, (async () => {
    const r = await fetch(new URL(`../assets/img/spool-art/${name}.webp`, import.meta.url)); if (!r.ok) throw new Error(`${name} ${r.status}`);
    return createImageBitmap(await r.blob());
  })().catch(e => { pictures.delete(name); throw e; }));
  return pictures.get(name);
};
/** `box`: the tiles are only that square of the picture, laid back at its place. */
async function pixels(name, count, size, box = { x: 0, y: 0, size: FULL }) {
  const id = `${name}@${size}`;
  if (tiles.has(id)) return tiles.get(id);
  const img = await picture(name), cv = new OffscreenCanvas(size, size * count);
  const g = cv.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; const k = size / FULL;
  for (let i = 0; i < count; i++) g.drawImage(img, 0, i * box.size, box.size, box.size, box.x * k, i * size + box.y * k, box.size * k, box.size * k);
  const data = g.getImageData(0, 0, size, size * count).data;
  if (size === FULL) for (const k of [...tiles.keys()].filter(k => k.endsWith(`@${FULL}`)).slice(0, -3)) tiles.delete(k);   // 6 MB each: the last ones only
  tiles.set(id, data);
  return data;
}

/* ── light and colour ── */
const LIGHT = Float32Array.from({ length: 256 }, (_, i) => 2 * (i / 255) ** 2);              // how the renders are stored
const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linear = hex => [0, 2, 4].map(i => toLinear((parseInt(hex.slice(i, i + 2), 16) || 0) / 255));
const TOP = 1.25, DEV = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {                 // developing: white is reached gently
  let v = i / 4096 * TOP; if (v > 0.8) v = 0.8 + 0.2 * (1 - (1 - (v - 0.8) / (TOP - 0.8)) ** 2);
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});
const develop = v => DEV[v <= 0 ? 0 : v >= TOP ? 4096 : (v * (4096 / TOP)) | 0];
/** 256 linear colours along the filament's colours: "turn" keeps each one visible (co-extruded), "run" flows from one to the next. */
function ramp(cols, spread) {
  const out = new Float32Array(256 * 3), n = cols.length;
  for (let i = 0; i < 256; i++) {
    let x = i / 255 * (n - 1), k = Math.min(n - 2, Math.floor(x)), f = x - k;
    if (spread === "turn") f = Math.min(1, Math.max(0, (f - 0.28) / 0.44));
    f = f * f * (3 - 2 * f);
    for (let q = 0; q < 3; q++) out[i * 3 + q] = cols[k][q] * (1 - f) + cols[k + 1][q] * f;
  }
  return out;
}
const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

async function draw(job) {
  const [kind, finish, colors, spread, plastic, fleck, tag, px] = job.split("/");
  const size = Number(px), n = size * size * 4, cols = colors.split("-").map(linear), several = cols.length > 1, spots = fleck !== "none";
  const [L, map, tint, T] = await Promise.all([pixels(`${kind}-${finish}`, 3, size), several || spots ? pixels(`${kind}-map`, 1, size) : null, plastic ? pixels("plastic-tint", 1, size) : null, tag ? pixels(`tag-${kind}`, 4, size, TAG_BOX) : null]);
  const mean = [0, 1, 2].map(q => cols.reduce((s, c) => s + c[q], 0) / cols.length), along = several ? ramp(cols, spread) : null;
  const more = plastic ? linear(plastic).map(v => v - 0.02) : null, img = new ImageData(size, size), out = img.data;
  const grain = 720 / size * 0.5, c = [0, 0, 0];
  for (let i = 0; i < n; i += 4) {
    let gain = 1; const chip = T ? T[3 * n + i] / 255 : 0, spool = 1 - chip;
    c[0] = mean[0]; c[1] = mean[1]; c[2] = mean[2];
    if (map && map[i + 2] > 8) {
      const on = map[i + 2] / 255;
      if (several) { const at = map[i + (spread === "turn" ? 0 : 1)] * 3; for (let q = 0; q < 3; q++) c[q] += (along[at + q] - c[q]) * on; }
      if (spots) {
        const p = i >> 2, h = hash(Math.floor((p % size) * grain), Math.floor(((p / size) | 0) * grain));
        if (fleck === "glitter") gain += h > 0.93 ? on * 2.2 * (h - 0.9) * 10 : 0; else gain -= h > 0.80 ? on * 0.55 : 0;
      }
    }
    for (let q = 0; q < 3; q++) {
      const k = c[q];
      let v = LIGHT[L[i + q]] + (LIGHT[L[n + i + q]] + LIGHT[L[2 * n + i + q]] * k) * k * gain;
      if (gain > 1) v += (gain - 1) * 0.10;
      if (chip) v = v * spool + chip * (LIGHT[T[i + q]] + (LIGHT[T[n + i + q]] + LIGHT[T[2 * n + i + q]] * k) * k);
      if (more) v += spool * more[q] * (LIGHT[tint[i]] + (LIGHT[tint[i + 1]] + LIGHT[tint[i + 2]] * k) * k);
      out[i + q] = develop(v);
    }
    out[i + 3] = 255;
  }
  const cv = new OffscreenCanvas(size, size); cv.getContext("2d").putImageData(img, 0, 0);
  return cv.convertToBlob({ type: "image/webp", quality: 0.92 });
}

self.onmessage = async ({ data: { id, job } }) => {
  try { self.postMessage({ id, blob: await draw(job) }); }
  catch (e) { self.postMessage({ id, error: String(e?.message || e) }); }
};
