/**
 * renderer/monitor/demo.js — the panel's demo mode: the ten made-up printers of a Tiger Touch
 * (Tiger-Touch, firmware/main/demo_mode.c), one of every brand at least, printing. For a
 * showroom, a fair or screenshots.
 *
 * It makes a snapshot of the very shape printers/status.js sends, and takes the same four
 * orders for itself: nothing here ever leaves the panel, so no real printer is reached.
 */
const PCT_EVERY_MS = 20_000, DONE_FOR_MS = 40_000, LAYERS = 240;
const GROUPS = ["problem", "printing", "done", "ready", "offline"];

//            brand         name               file                 at  unit       slots  light  chamber
const PRINTERS = [
  ["bambulab",   "X1 Carbon",         "Benchy",            42, "AMS 1",    4, true,  true],
  ["creality",   "K2 Plus",           "Gridfinity bin",    67, "CFS 1",    4, true,  true],
  ["elegoo",     "Centauri Carbon 2", "Spool holder",      18, "CANVAS",   4, true,  true],
  ["anycubic",   "Kobra S1",          "Phone stand",       88, "ACE 1",    4, true,  false],
  ["snapmaker",  "U1",                "Four-colour vase",  55, "U1",       4, true,  false],
  ["flashforge", "AD5X",              "Cable clips",       31, "IFS",      4, true,  false],
  ["prusa",      "Core One",          "Lamp shade",        74, "",         0, false, true],
  ["klipper",    "Voron 2.4",         "Gear set",           9, "AFC",      4, true,  true],
  ["bambulab",   "P2S",               "Planter",           95, "AMS 1",    4, true,  true],
  ["octoprint",  "Ender-3 S1",        "Wall bracket",      61, "",         0, false, false],
];
const COLORS = ["#000000", "#6E6E6E", "#C4C4C4", "#FFFFFF", "#1A4E6E", "#3DA4F0", "#2ED89A", "#1EA51E", "#FFE00A", "#FF8A2A", "#5C3A18", "#E8001C", "#E8476E", "#C192D2", "#7B00CC"];
const MATERIALS = ["PLA", "PLA", "PLA", "PETG", "PETG", "ABS", "ASA", "TPU"];
const any = list => list[Math.floor(Math.random() * list.length)];

let prints = null;
function start(now) {
  prints = PRINTERS.map(([brand, , , pct, , slots, light], i) => ({
    key: `demo:${i}`, state: brand === "flashforge" ? "paused" : "printing",
    from: now - pct * PCT_EVERY_MS, heldAt: now, light: light ? Math.random() < 0.5 : null,
    slots: Array.from({ length: slots }, (_, n) => ({ label: `A${n + 1}`, material: any(MATERIALS), color: any(COLORS), loaded: true, spool: null })),
  }));
}
/** A paused print does not move on; a finished one shows for a while, then the next starts. */
function advance(d, now) {
  if (d.state === "paused") { d.from += now - d.heldAt; d.heldAt = now; return; }
  if (d.state === "ready") return;
  const over = now - (d.from + 100 * PCT_EVERY_MS);
  if (over >= DONE_FOR_MS) { d.from = now; d.state = "printing"; }
  else if (over >= 0) d.state = "done";
}

export function demoSnapshot(now = Date.now()) {
  if (!prints) start(now);
  const list = prints.map((d, i) => {
    advance(d, now);
    const [brand, name, file, , unit, , , chamber] = PRINTERS[i];
    const running = d.state === "printing" || d.state === "paused", hot = running;
    const pct = d.state === "ready" ? 0 : Math.min(100, Math.floor((now - d.from) / PCT_EVERY_MS));
    const wave = Math.round(Math.sin(now / 9000 + i));
    const nozzle = (label, active) => ({ current: active && hot ? 220 + wave : 27, target: active && hot ? 220 : 0, label, active });
    return {
      key: d.key, brand, name, model: name, online: true, state: d.state,
      group: running ? "printing" : d.state, problem: null,
      job: d.state === "ready" ? null : {
        file, pct, remainSec: running ? Math.round((d.from + 100 * PCT_EVERY_MS - now) / 1000) : null,
        layer: Math.round(pct * LAYERS / 100), layers: LAYERS,
        doneAt: d.state === "done" ? d.from + 100 * PCT_EVERY_MS : null,
      },
      temps: {
        nozzles: brand === "snapmaker" ? [1, 2, 3, 4].map(n => nozzle(`T${n}`, n === 1)) : [nozzle("", true)],
        bed: { current: hot ? 60 + (wave > 0 ? 1 : 0) : 26, target: hot ? 60 : 0, label: "", active: false },
        chamber: chamber ? { current: hot ? 38 : 25, target: null, label: "", active: false } : null,
      },
      light: d.light, camera: false,
      units: d.slots.length ? [{ label: unit, slots: d.slots }] : [],
      can: { light: d.light !== null, pause: d.state === "printing", resume: d.state === "paused", stop: running },
    };
  });
  const left = p => p.job?.remainSec ?? 1e9;
  return { v: 1, at: now, printers: list.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || left(a) - left(b)) };
}

/** The same four orders as a real printer's, on the made-up one only. */
export function demoCommand(key, action, on, now = Date.now()) {
  const d = prints?.find(x => x.key === key);
  if (!d) return;
  advance(d, now);
  if (action === "light" && d.light !== null) d.light = !!on;
  if (action === "pause" && d.state === "printing") { d.state = "paused"; d.heldAt = now; }
  if (action === "resume" && d.state === "paused") d.state = "printing";
  if (action === "stop" && (d.state === "printing" || d.state === "paused")) d.state = "ready";
}
export const demoReset = () => { prints = null; };
