/**
 * printers/status.js — every printer in one normalised picture, and the one door through
 * which something outside this page may command them.
 *
 * Read by the menu bar panel (renderer/monitor/), and meant to be what a later bridge
 * sends too: nothing outside this file needs to know a brand. The snapshot carries NO
 * address, serial number, account, token or access code, only what a person would read on the
 * printer's screen, and the inventory spool linked to a bay. Reference: docs/MONITOR.md.
 *
 * Commands are the four safe ones: light, pause, resume, stop. No heating, no moving.
 * Each is checked against the printer's state NOW, not against the picture the caller was
 * looking at: a Creality "pause" is a toggle, so a second one would resume the print.
 */
import { brands } from "./registry.js";
import { printerPlugin } from "./plugins.js";
import { jobTone } from "./job-bar.js";
import { jobProblem } from "./print-events.js";

export const STATUS_VERSION = 1;
export const COMMANDS = ["light", "pause", "resume", "stop"];

const PREPARING = new Set(["heating", "preparing", "prepare", "leveling", "checking", "slicing"]);
const GROUPS = ["problem", "printing", "done", "ready", "offline"];

const num = v => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
const temp = a => {
  if (!a || num(a[0]) == null) return null;
  return { current: num(a[0]), target: num(a[1]), label: a[2] || "", active: !!a[3] };
};

/**
 * @param {object} host what the page knows and this file does not
 *   printers()   → the account's printer records, in the user's order
 *   key(p), name(p), model(p), online(p), conn(p), job(p)
 *   unitLabel(u) → a filament unit's name
 *   doneAt(key)  → ms, when the last print was seen to finish, or null
 *   onStop(key)  → called right before a Stop is sent
 *   fetchStill(url) → Promise<dataUrl | null>
 *   ownCamera(p) → false when another camera replaces the printer's own
 *   cameraInUse(p) → true while the page itself shows that camera
 */
export function createPrinterStatus(host) {
  const driver = p => printerPlugin(p) || brands.get(p.brand) || null;
  // One brand's hook failing must not blank the others.
  const ask = (p, hook, fallback = null) => {
    try { return driver(p)?.[hook]?.(p) ?? fallback; } catch (_) { return fallback; }
  };

  function one(p) {
    const key = host.key(p), online = host.online(p) === true;
    const base = { key, brand: p.brand, name: host.name(p), model: host.model(p) };
    if (!online) {
      const connecting = host.conn(p)?.status === "connecting";
      return { ...base, online: false, state: connecting ? "connecting" : "offline", group: "offline",
               problem: null, job: null, temps: null, light: null, units: [], camera: false,
               can: { light: false, pause: false, resume: false, stop: false } };
    }
    const job = host.job(p);
    // A print the user cancelled reads "failed" on a Bambu Lab: nothing went wrong.
    const tone = ask(p, "userCancelled") ? "stop" : jobTone(job?.state);
    const problem = problemOf(job, tone);
    const running = !!job?.isActive;
    const state = !job ? "ready"
      : job.paused ? "paused"
      : running ? (job.state === "attention" ? "attention" : PREPARING.has(job.state) ? "preparing" : "printing")
      : tone === "done" ? "done" : tone === "fail" ? "failed" : "ready";
    const T = ask(p, "getTemps") || {};
    const light = ask(p, "getLight");
    const orders = running && driver(p)?.isReadOnly?.(p) !== true && typeof driver(p)?.controlJob === "function";
    return {
      ...base, online: true, state,
      group: problem ? "problem" : running ? "printing" : state === "done" ? "done" : "ready",
      problem,
      job: running || state === "done" || state === "failed" ? {
        file: jobName(job.filename),
        pct: state === "done" ? 100 : num(job.bar?.pct) ?? job.pct,
        remainSec: running && job.remainSec > 0 ? Math.round(job.remainSec) : null,
        layer: job.layer || null, layers: job.layerTotal || null,
        doneAt: state === "done" ? host.doneAt(key) : null,
      } : null,
      temps: {
        nozzles: (T.nozzles || []).map(temp).filter(Boolean),
        bed: temp(T.bed), chamber: temp(T.chamber),
      },
      light: typeof light === "boolean" ? light : null,
      units: units(p),
      camera: typeof driver(p)?.getStill === "function" && host.ownCamera(p),
      can: {
        light: typeof light === "boolean",
        pause: orders && !job.paused,
        resume: orders && job.paused,
        stop: orders,
      },
    };
  }

  function units(p) {
    return (host.units(p) || []).map(u => ({
      label: host.unitLabel(u),
      slots: (u.slots || []).map(s => ({
        label: s.label || "", material: s.empty ? "" : s.material || "",
        color: !s.empty && s.color ? s.color : null, loaded: s.loaded !== false,
        spool: s.link ? host.spool(s.link) : null,   // the inventory spool the user put in it
      })),
    })).filter(u => u.slots.length);
  }

  const find = key => (host.printers() || []).find(p => host.key(p) === key) || null;

  // To the minute, so that two prints ending together do not swap places every second.
  const left = s => (s.job?.remainSec ? Math.ceil(s.job.remainSec / 60) : 1e9);

  /** { v, at, printers: [...] }: a problem first, then what prints (the next to end on top, as
      on a Tiger Touch), then the rest. */
  function snapshot() {
    const list = (host.printers() || []).map(one);
    return {
      v: STATUS_VERSION, at: Date.now(),
      printers: list.map((s, i) => [s, i])
        .sort((a, b) => GROUPS.indexOf(a[0].group) - GROUPS.indexOf(b[0].group) || left(a[0]) - left(b[0]) || a[1] - b[1])
        .map(([s]) => s),
    };
  }

  /** @returns {boolean} the order was sent (not that the printer obeyed it) */
  function command(key, action, on) {
    const p = COMMANDS.includes(action) ? find(key) : null;
    if (!p) return false;
    const now = one(p);
    if (!now.can[action]) return false;
    if (action === "light") {
      if (now.light !== !!on) driver(p).setLight(p, !!on);
      return true;
    }
    if (action === "stop") host.onStop(key);
    driver(p).controlJob(p, action);
    return true;
  }

  /* One camera picture at a time, asked for by whoever looks. A camera that streams only on
     demand is started by the first call, and given back by stopStill() unless the page itself
     has begun to show it since. */
  const started = new Set();
  async function still(key) {
    const p = find(key);
    if (!p || !host.online(p) || !host.ownCamera(p)) return null;
    let r = null;
    try { r = await driver(p)?.getStill?.(p); } catch (_) { return null; }
    if (!r) { if (driver(p)?.stopStill && !host.cameraInUse(p)) started.add(key); return null; }
    if (r.dataUrl) return r.dataUrl;
    if (r.jpeg) return bytesToDataUrl(r.jpeg);
    return r.url ? host.fetchStill(r.url) : null;
  }
  function stopStill(key) {
    if (!started.delete(key)) return;
    const p = find(key);
    if (p && !host.cameraInUse(p)) { try { driver(p).stopStill(p); } catch (_) {} }
  }

  return { snapshot, command, still, stopStill, printing: () => (host.printers() || []).some(p => p.demo !== true && host.job(p)?.isActive) };
}

/** A file as a person names it: no folder, no slicer extension. */
export const jobName = f => String(f || "").split(/[\\/]/).pop().replace(/(\.(gcode|bgcode|3mf|gco|g))+$/i, "") || null;

/** Why a print is held up or lost, as a code the reader words itself: { kind, code }, or null. */
function problemOf(job, tone) {
  if (!job) return null;
  if (tone === "fail") return { kind: "failed", code: job.error?.code || null };
  if (!jobProblem(job)) return null;
  return { kind: /filament_runout/.test(job.pauseReason || "") ? "filament" : "attention", code: job.error?.code || null };
}
export { problemOf as printProblem };

function bytesToDataUrl(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(s)}`;
}
