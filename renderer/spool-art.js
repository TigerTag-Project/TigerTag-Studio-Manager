/**
 * spool-art.js — the picture of a filament that has no photo: a real-looking spool in its
 * exact colour, on the spool it is wound on (docs/SPOOL-ART.md).
 *
 * The drawing itself runs in a worker (spool-art-worker.js): a grid of new colours never holds
 * the interface. The pictures were rendered once (npm run art:spools) with the light sorted by how often it
 * met the filament. Giving them a colour is then one line per pixel:
 *     light = o0 + o1·c + o2·c²
 * so reflections, shadows and what shows through a clear flange all follow the colour.
 *
 *   spoolArtKey({ kind, finish, colors, spread, plastic, fleck, tag }, px) → "spool-art:…"
 *   spoolArtUrl(key)     → Promise of a blob: URL, drawn once per key
 *   spoolArtCached(key)  → that URL if it is already drawn, else null
 */
const SCHEME = "spool-art:";
const STEPS = [128, 256, 720];
export const SPOOL_KINDS = ["refill", "cardboard", "plastic", "clear"];

// The square of the 720 px picture that holds the TigerTag chip (scripts/spool-render.mjs draws it alone).
export const TAG_BOX = { x: 332, y: 80, size: 224 };

export const isSpoolArt = url => typeof url === "string" && url.startsWith(SCHEME);
export function spoolArtKey({ kind, finish = "plain", colors, spread = "one", plastic = "1b1b1d", fleck = "none", tag = false }, px) {
  const need = (px || 256) * (window.devicePixelRatio || 1), size = STEPS.find(s => need <= s * 1.1) || 720;
  return SCHEME + [kind, finish, colors.map(c => c.replace("#", "").slice(0, 6).toLowerCase()).join("-"),
    colors.length > 1 ? spread : "one", kind === "plastic" ? plastic : "", fleck, tag ? "tag" : "", size].join("/");
}

/* ── drawn once per key, kept for the session (about 10 kB each) ── */
const done = new Map(), doing = new Map(), waiting = new Map();
let worker = null, asked = 0;
function draw(key) {
  if (!worker) {
    worker = new Worker(new URL("./spool-art-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id); waiting.delete(data.id);
      if (data.blob) w?.ok(URL.createObjectURL(data.blob)); else w?.no(new Error(data.error));
    };
    worker.onerror = () => { for (const w of waiting.values()) w.no(new Error("spool art")); waiting.clear(); worker = null; };
  }
  return new Promise((ok, no) => { waiting.set(++asked, { ok, no }); worker.postMessage({ id: asked, job: key.slice(SCHEME.length) }); });
}
export const spoolArtCached = key => done.get(key) || null;
export function spoolArtUrl(key) {
  if (done.has(key)) return Promise.resolve(done.get(key));
  if (!doing.has(key)) doing.set(key, draw(key).then(u => { done.set(key, u); return u; }).finally(() => doing.delete(key)));
  return doing.get(key);
}
