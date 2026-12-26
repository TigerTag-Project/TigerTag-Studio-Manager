/**
 * renderer/monitor/monitor.js — the menu bar panel: every printer in a row, one printer in
 * detail. It draws the snapshot of renderer/printers/status.js and sends the four safe
 * commands back (docs/MONITOR.md). No brand, no address, no Firebase in here.
 *
 * A snapshot lands every second while something prints, so nothing is ever rebuilt: each
 * row and each key is one element for life, patched where it differs. The row and the detail
 * read the SAME snapshot, through the same functions.
 */
import { holdToConfirm, holding, cancelHold } from "./hold.js";

const api = window.monitorAPI;
const $ = id => document.getElementById(id);
const HOLD_MS = { pause: 1200, resume: 1200, stop: 1500 };
const STILL_MS = 1000, STILL_GIVE_UP_MS = 15_000;

let snap = null, openKey = null;
const rows = new Map();   // key → the row's parts

// ── Texts: the app's own locale files (English until they are read) ──────────
const LANGS = ["en", "fr", "de", "es", "it", "zh", "pt", "pt-pt", "pl", "ru", "nl", "tr"];
const loc = {};
let lang = "en";
async function readLocale(l) {
  if (!loc[l]) try { const r = await fetch(`../locales/${l}.json`); if (r.ok) loc[l] = await r.json(); } catch (_) {}
}
async function setLang(l) {
  const want = LANGS.includes(l) ? l : "en";
  await Promise.all([readLocale("en"), readLocale(want)]);
  lang = loc[want] ? want : "en";
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  draw();
}
function t(key, params = {}) {
  let v = loc[lang]?.[key] ?? loc.en?.[key] ?? key;
  if (v && typeof v === "object") {
    let cat = "other";
    try { cat = new Intl.PluralRules(lang).select(Number(params.n ?? 0)); } catch (_) {}
    v = v[cat] ?? v.other ?? v.one;
  }
  return String(v).replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "");
}
const clock = ms => new Date(ms).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
function duration(sec) {
  const h = Math.floor(sec / 3600), m = Math.max(h ? 0 : 1, Math.floor((sec % 3600) / 60));
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
}

// ── What a printer's state reads like ────────────────────────────────────────
function stateText(p) {
  if (p.problem?.kind === "filament") return t("monPausedFilament");
  if (p.problem?.kind === "attention") return p.problem.code ? `${t("monPausedProblem")} (${p.problem.code})` : t("monPausedProblem");
  switch (p.state) {
    case "connecting": return t("snapStatusConnecting");
    case "offline":    return t("snapStatusOffline");
    case "paused":     return t("snapState_paused");
    case "attention":  return t("monPausedProblem");
    case "preparing":  return t("snapState_preparing");
    case "printing":   return t("snapState_printing");
    case "failed":     return t("snapState_failed");
    case "done":       return p.job?.doneAt ? t("monDoneAt", { time: clock(p.job.doneAt) }) : t("snapState_finished");
    default:           return t("snapState_ready");
  }
}
const stateTone = p => (p.problem ? "bad" : p.group === "printing" ? "run" : p.state === "done" ? "done" : "");
const barTone = p => (p.problem ? "is-bad" : p.state === "done" ? "is-done" : "");
const nozzle = p => { const n = p.temps?.nozzles || []; return n.find(x => x.active) || n[0] || null; };

// ── Small DOM helpers: write only what differs ───────────────────────────────
const el = (tag, cls = "", html = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const icon = (name, size) => `<span class="icon icon-${name} icon-${size}" aria-hidden="true"></span>`;
const text = (e, v) => { if (e.textContent !== v) e.textContent = v; };
const cls = (e, v) => { if (e.className !== v) e.className = v; };
const show = (e, on) => { if (e.hidden === on) e.hidden = !on; };
const attr = (e, k, v) => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); };

/* The three keys of a printer. One set in its row, one in its detail; each key lives as long
   as its owner. A key whose order is no longer possible, or no longer the same, drops the
   hold in progress on it. */
function makeKeys(box, keyOf, iconSize) {
  const light = el("button", "mon-key mon-key--light", icon("bulb", iconSize + 2));
  const pause = el("button", "mon-key mon-key--pause", `<span class="hold-progress"></span>${icon("pause", iconSize)}`);
  const stop  = el("button", "mon-key mon-key--stop", `<span class="hold-progress"></span>${icon("stop", iconSize)}`);
  for (const b of [light, pause, stop]) { b.type = "button"; b.hidden = true; box.append(b); }
  light.addEventListener("click", e => { e.stopPropagation(); api.command(keyOf(), "light", !light.classList.contains("is-on")); });
  light.addEventListener("keydown", e => e.stopPropagation());
  stop.dataset.action = "stop";
  // The printer is named when the hold ENDS, but the row it belongs to never changes hands.
  for (const b of [pause, stop]) holdToConfirm(b, x => HOLD_MS[x.dataset.action], action => api.command(keyOf(), action));
  return { light, pause, stop };
}
function patchKeys(k, p) {
  show(k.light, p.can.light);
  k.light.classList.toggle("is-on", p.light === true);
  attr(k.light, "aria-pressed", String(p.light === true));
  attr(k.light, "aria-label", t(p.light ? "creLedOnTip" : "creLedOffTip"));

  const action = p.can.resume ? "resume" : "pause", canPP = p.can.pause || p.can.resume;
  if (!canPP || k.pause.dataset.action !== action) cancelHold(k.pause);
  if (k.pause.dataset.action !== action) {
    k.pause.dataset.action = action;
    cls(k.pause.querySelector(".icon"), `icon icon-${action === "resume" ? "play" : "pause"} ${k.pause.querySelector(".icon").className.match(/icon-\d+/)[0]}`);
  }
  attr(k.pause, "aria-label", `${t(action === "resume" ? "creResume" : "crePause")}. ${t("holdToConfirmTip", { s: HOLD_MS[action] / 1000 })}`);
  show(k.pause, canPP);

  if (!p.can.stop) cancelHold(k.stop);
  attr(k.stop, "aria-label", `${t("monStop")}. ${t("holdToConfirmTip", { s: HOLD_MS.stop / 1000 })}`);
  show(k.stop, p.can.stop);
}

function makeJob(box) {
  const e = el("div", "mon-job", `<span class="mon-pct"></span><div class="mon-bar"><i></i></div><span class="mon-left"></span>`);
  box.append(e);
  return { box: e, pct: e.children[0], fill: e.querySelector("i"), left: e.children[2] };
}
function patchJob(j, p, left) {
  text(j.pct, t("monPct", { n: p.job.pct }));
  const w = `${p.job.pct}%`;
  if (j.fill.style.width !== w) j.fill.style.width = w;
  cls(j.fill, barTone(p));
  text(j.left, left);
}

// ── The list ─────────────────────────────────────────────────────────────────
function makeRow(key) {
  const r = { key, box: el("div", "mon-row", `<span class="pt-thumb-logo" aria-hidden="true"></span><div class="mon-id"><div class="mon-name"></div><div class="mon-state"></div></div><div class="mon-keys"></div>`) };
  r.box.tabIndex = 0;
  r.box.setAttribute("role", "button");
  [r.logo, r.id, r.keysBox] = r.box.children;
  [r.name, r.state] = r.id.children;
  r.keys = makeKeys(r.keysBox, () => key, 14);
  r.job = makeJob(r.box);
  r.file = el("span", "mon-file");
  r.temps = el("span", "mon-temps", `<span>${icon("nozzle", 13)}<b></b></span><span>${icon("bed", 13)}<b></b></span>`);
  r.temps.querySelectorAll("b").forEach(b => { b.style.fontWeight = "inherit"; });
  r.job.box.append(r.file, r.temps);
  r.box.addEventListener("click", () => openPrinter(key));
  r.box.addEventListener("keydown", e => { if (e.target === r.box && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openPrinter(key); } });
  rows.set(key, r);
  return r;
}
function patchRow(r, p) {
  cls(r.box, `mon-row is-${p.group}`);
  attr(r.logo, "data-brand", p.brand);
  text(r.name, p.name);
  text(r.state, stateText(p));
  cls(r.state, `mon-state${stateTone(p) ? ` mon-tone-${stateTone(p)}` : ""}`);
  patchKeys(r.keys, p);
  const job = p.job && p.state !== "done";
  show(r.job.box, !!job);
  if (!job) return;
  patchJob(r.job, p, p.job.remainSec ? duration(p.job.remainSec) : "");
  text(r.file, p.job.file || "");
  const [n, b] = r.temps.children, nz = nozzle(p), bed = p.temps?.bed;
  show(n, !!nz); show(b, !!bed);
  if (nz) text(n.lastElementChild, `${nz.current}°`);
  if (bed) text(b.lastElementChild, `${bed.current}°`);
}

/* The order (a problem first, then what prints) moves rows, so it waits while the pointer is
   over the list or a key is held: a row must never slide under a finger about to press Stop. */
let pointerIn = false;
const list = $("monRows");
list.addEventListener("pointerenter", () => { pointerIn = true; });
list.addEventListener("pointerleave", () => { pointerIn = false; sortRows(); });
function sortRows() {
  if (!snap || pointerIn || holding()) return;
  snap.printers.forEach((p, i) => {
    const r = rows.get(p.key);
    if (r && list.children[i] !== r.box) list.insertBefore(r.box, list.children[i] || null);
  });
}

function draw() {
  if (!snap || !loc.en) return;
  const keys = new Set(snap.printers.map(p => p.key));
  for (const [key, r] of rows) if (!keys.has(key)) { cancelHold(r.keys.pause); cancelHold(r.keys.stop); r.box.remove(); rows.delete(key); }
  for (const p of snap.printers) {
    let r = rows.get(p.key);
    if (!r) { r = makeRow(p.key); list.append(r.box); }
    patchRow(r, p);
  }
  sortRows();
  const n = snap.printers.filter(p => p.job && p.can && p.group !== "done" && p.state !== "failed").length;
  text($("monSum"), n ? t("monRunning", { n }) : "");
  show($("monEmpty"), !snap.printers.length);
  text($("monEmpty"), t("monEmpty"));
  drawDetail();
  text($("monOpen"), t(openKey ? "monOpenPrinter" : "trayOpen"));
  show($("monQuit"), !openKey);
  fit();
}

// ── One printer ──────────────────────────────────────────────────────────────
let D = null, stillTimer = null, stillFrom = 0;
function openPrinter(key) {
  if (holding()) return;
  openKey = key;
  const box = $("monDetail");
  box.innerHTML = "";
  const head = el("header", "mon-head", `<button type="button" class="mon-back">${icon("chevron-l", 14)}</button><span class="pt-thumb-logo" aria-hidden="true"></span><h1 class="mon-title"></h1><span class="mon-sum"></span>`);
  const cam = el("div", "mon-cam", `<img alt=""><span class="pp-cam-loading-dots"><span></span><span></span><span></span></span>`);
  const big = el("div", "mon-big"), card = el("div", "mon-card"), tiles = el("div", "mon-tiles"), units = el("div", "mon-card");
  D = { key, back: head.children[0], logo: head.children[1], name: head.children[2], state: head.children[3], cam, img: cam.querySelector("img"),
        big, card, tiles, units, keys: makeKeys(big, () => key, 14), job: makeJob(card), sigs: {} };
  D.kv = el("dl", "mon-kv", `<div class="is-wide"><dt></dt><dd></dd></div><div><dt></dt><dd></dd></div><div><dt></dt><dd></dd></div><div><dt></dt><dd></dd></div>`);
  card.append(D.kv);
  cam.hidden = true;
  box.append(head, cam, big, card, tiles, units);
  D.back.addEventListener("click", closePrinter);
  show($("monList"), false); show(box, true);
  draw();
  $("monRoot").scrollTop = 0;
  D?.back.focus({ preventScroll: true });
  startStill();
}
function closePrinter() {
  if (!openKey) return;
  const key = openKey;
  stopStill();
  openKey = null; D = null;
  cancelHold();
  show($("monDetail"), false); show($("monList"), true);
  $("monDetail").innerHTML = "";
  draw();
  rows.get(key)?.box.focus({ preventScroll: true });
}
function drawDetail() {
  if (!D) return;
  const p = snap.printers.find(x => x.key === D.key);
  if (!p) return closePrinter();
  attr(D.back, "aria-label", t("printerAddBack"));
  attr(D.logo, "data-brand", p.brand);
  text(D.name, p.name);
  text(D.state, stateText(p));
  cls(D.state, `mon-sum${stateTone(p) ? ` mon-tone-${stateTone(p)}` : ""}`);
  patchKeys(D.keys, p);
  show(D.big, p.can.light || p.can.pause || p.can.resume || p.can.stop);
  if (!p.camera && !D.cam.hidden) stopStill();

  show(D.card, !!p.job);
  if (p.job) {
    patchJob(D.job, p, p.job.layers ? `${p.job.layer || 0} / ${p.job.layers}` : "");
    const rest = p.job.remainSec;
    [[t("monFile"), p.job.file], [t("monLeft"), rest && duration(rest)], [t("printerEndsAt"), rest && clock(snap.at + rest * 1000)],
     [t("printerLblModel"), p.model && p.model !== p.name ? p.model : null]]
      .forEach(([k, v], i) => { const c = D.kv.children[i]; show(c, !!v); text(c.children[0], k); text(c.children[1], v || ""); });
    show(D.kv, [...D.kv.children].some(c => !c.hidden));
  }

  const T = p.temps || {}, heat = x => `${x.current}°${x.target ? ` <small>/ ${x.target}°</small>` : ""}`;
  const tiles = [...(T.nozzles || []).map(n => ["nozzle", n]), ["bed", T.bed], ["chamber", T.chamber]].filter(x => x[1]);
  html(D.tiles, "tiles", tiles.map(([name, x]) =>
    `<div class="mon-tile${x.active && T.nozzles.length > 1 && name === "nozzle" ? " is-active" : ""}">${icon(name, 14)}${x.label ? `<small>${esc(x.label)}</small>` : ""}<span>${heat(x)}</span></div>`).join(""));
  show(D.tiles, tiles.length > 0);

  html(D.units, "units", `<div class="mon-units">${p.units.map(u =>
    `<div><div class="mon-unit-name">${esc(u.label)}</div><div class="mon-slots">${u.slots.map(slot).join("")}</div></div>`).join("")}</div>`);
  show(D.units, p.units.length > 0);
}
// A block with no key in it may be redrawn whole, when what it says has changed.
function html(e, name, h) { if (D.sigs[name] !== h) { D.sigs[name] = h; e.innerHTML = h; } }
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// The app's filament square: empty = outline, set but not loaded = a ring, loaded = filled.
function slot(s) {
  const color = /^#[0-9a-f]{6}/i.test(s.color || "") ? s.color.slice(0, 7) : null;
  const kind = !color ? " is-empty" : s.loaded ? "" : " is-unmounted";
  const ink = color && 0.299 * parseInt(color.slice(1, 3), 16) + 0.587 * parseInt(color.slice(3, 5), 16) + 0.114 * parseInt(color.slice(5, 7), 16) < 140;
  return `<span class="pcs-slot${kind}" role="img" aria-label="${esc([s.label, s.material].filter(Boolean).join(" "))}" style="${color ? `--pcs-color:${color};--pcs-ink:var(${ink ? "--on-dark" : "--mon-ink"})` : ""}"><span class="pcs-slot-txt">${kind ? "" : esc(s.material || "—")}</span></span>`;
}

// ── Camera: one picture a second, asked for only while it is looked at ───────
function startStill() {
  const p = snap?.printers.find(x => x.key === openKey);
  if (!p?.camera || !D || stillTimer) return;
  stillFrom = Date.now();
  show(D.cam, true);
  fit();
  const key = openKey;
  const tick = async () => {
    const src = await api.still(key);
    if (openKey !== key || !D || !stillTimer) return;
    if (src) { D.img.src = src; D.cam.classList.add("is-live"); stillFrom = Date.now(); }
    else if (Date.now() - stillFrom > STILL_GIVE_UP_MS) { stopStill(); fit(); return; }
    stillTimer = setTimeout(tick, STILL_MS);
  };
  stillTimer = setTimeout(tick, 0);
}
function stopStill() {
  if (stillTimer) { clearTimeout(stillTimer); stillTimer = null; if (openKey) api.stopStill(openKey); }
  if (D) { show(D.cam, false); D.cam.classList.remove("is-live"); D.img.removeAttribute("src"); }
}

// ── The window ───────────────────────────────────────────────────────────────
let lastH = 0;
function fit() {
  const view = openKey ? $("monDetail") : $("monList");
  const h = Math.ceil(view.getBoundingClientRect().height + $("monFoot").getBoundingClientRect().height);
  if (h !== lastH) { lastH = h; api.height(h); }
}
$("monOpen").addEventListener("click", () => api.openStudio(openKey));
$("monQuit").addEventListener("click", () => api.quit());
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (holding()) cancelHold(); else if (openKey) closePrinter(); else api.hide();
});

api.onSnapshot(s => { snap = s; draw(); });
api.onShown(on => { if (on) startStill(); else { cancelHold(); pointerIn = false; stopStill(); } });
api.onLook(l => { document.documentElement.dataset.theme = l.theme; if (l.lang !== lang) setLang(l.lang); });

const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get("theme") === "light" ? "light" : "dark";
setLang(q.get("lang")).then(() => { fit(); api.ready(); });
