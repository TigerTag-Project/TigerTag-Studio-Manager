/**
 * printers/klipper/macro-install.js — puts the TigerTag macro on a Klipper
 * printer in one click, so each plain extruder keeps its spool (core.js reads
 * and writes it through TIGERTAG_SPOOL).
 *
 *   openTigerTagMacroInstall(printer)
 *       the window: what it does, the six steps, Install. Each step lights up as
 *       it runs; a failure says why in one line, undoes what was changed and
 *       offers Try again and the three steps by hand.
 *
 * The steps, all through Moonraker (main.cjs):
 *   check    Klipper ready and not printing; the config folder writable
 *            (GET /server/files/roots); printer.cfg read (GET /server/files/config/…)
 *   backup   printer.cfg copied as printer-tigertag-<date>.cfg next to it
 *   macro    tigertag.cfg written next to printer.cfg — the file of this folder,
 *            byte for byte TigerSpool's, plus a [save_variables] section when
 *            the printer has none (the spools then survive a restart)
 *   include  `[include tigertag.cfg]` added at the top of printer.cfg (never
 *            below, where Klipper's SAVE_CONFIG block must stay last)
 *   restart  POST /printer/restart, then Klipper's state until it is ready
 *   verify   the object list carries `gcode_macro TIGERTAG_SPOOL`
 * Klipper refusing the new config (or not coming back) puts printer.cfg back as
 * it was and restarts it again: the printer is never left in an error state.
 */
import { ctx } from '../context.js';
import { openDialog } from '../../dialog.js';
import { klipperGetConn, klipperHttp, klipperUpload, klipperRedetect } from './core.js';

const MACRO_URL = new URL('tigertag.cfg', import.meta.url).href;
const MACRO_FILE = "tigertag.cfg";
const INCLUDE = `[include ${MACRO_FILE}]`;
const STEPS = ["check", "backup", "macro", "include", "restart", "verify"];
const STEP_KEY = {
  check: "klipperMemStepCheck", backup: "klipperMemStepBackup", macro: "klipperMemStepMacro",
  include: "klipperMemStepInclude", restart: "klipperMemStepRestart", verify: "klipperMemStepVerify",
};
const RESTART_MS = 90_000;     // Klipper on a Pi takes 5–20 s; a slow host gets plenty
const _running = new Set();    // printer keys with an install under way

const pause = ms => new Promise(r => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
const failure = (reason, why = "") => Object.assign(new Error(reason), { reason, why: String(why || "").split("\n")[0].slice(0, 200) });
let _macroText = null;
async function macroText() {
  if (_macroText == null) _macroText = await (await fetch(MACRO_URL)).text();
  return _macroText;
}

/** Does this printer need the macro (connected, plain extruders, macro absent)? */
export function klipperNeedsMacro(conn) {
  return !!conn?.ready && conn.data?.slotSystem === "ext" && !conn.features?.tigertagMacro;
}

/* The install itself. onStep(id, "run" | "done" | "fail"). → { ok } or throws a
   failure { reason: "offline" | "printing" | "readonly" | "write" | "klipper" |
   "timeout" | "missing", why } with `restored` when printer.cfg was put back. */
async function install(printer, onStep) {
  const http = (m, path, extra) => klipperHttp(printer, m, path, extra);
  let step = null, original = null, cfgName = null, touched = false;
  const begin = id => { step = id; onStep(id, "run"); };
  const done = () => onStep(step, "done");
  try {
    begin("check");
    const conn = klipperGetConn(printer);
    if (!conn || conn.status !== "connected" || !conn.ready) throw failure("offline");
    const ps = await http("POST", "/printer/objects/query", { body: { objects: { print_stats: ["state"] } } });
    if (!ps.ok) throw failure("offline", ps.error);
    if (["printing", "paused"].includes(ps.result?.status?.print_stats?.state)) throw failure("printing");
    const roots = await http("GET", "/server/files/roots");
    if (!roots.ok) throw failure("offline", roots.error);
    const root = (Array.isArray(roots.result) ? roots.result : []).find(r => r?.name === "config");
    if (!root || !String(root.permissions || "").includes("w")) throw failure("readonly");
    // printer.cfg is the file Klipper was started with; it must sit at the root of that folder.
    const file = String(conn.data.configFile || `${root.path}/printer.cfg`);
    cfgName = file.split("/").pop();
    if (!/^[\w.-]+\.cfg$/.test(cfgName) || (root.path && file.slice(0, -cfgName.length - 1) !== String(root.path).replace(/\/+$/, ""))) throw failure("readonly");
    const read = await http("GET", `/server/files/config/${encodeURIComponent(cfgName)}`, { text: true });
    if (!read.ok || typeof read.data !== "string") throw failure("readonly", read.error);
    original = read.data;
    done();

    begin("backup");
    const backup = await klipperUpload(printer, `${cfgName.replace(/\.cfg$/, "")}-tigertag-${stamp()}.cfg`, original);
    if (!backup.ok) throw failure("write", backup.error);
    done();

    begin("macro");
    let text = await macroText();
    if (!conn.features.saveVariables) {
      text += `\n# Added by Tiger Studio Manager: keeps the spools above across a Klipper restart.\n` +
              `[save_variables]\nfilename: ${String(root.path).replace(/\/+$/, "")}/tigertag_variables.cfg\n`;
    }
    const macro = await klipperUpload(printer, MACRO_FILE, text);
    if (!macro.ok) throw failure("write", macro.error);
    done();

    begin("include");
    if (!/^\s*\[include\s+tigertag\.cfg\s*\]/mi.test(original)) {
      const put = await klipperUpload(printer, cfgName,
        `# TigerTag filament memory (each extruder keeps its spool), added by Tiger Studio Manager\n${INCLUDE}\n\n${original}`);
      if (!put.ok) throw failure("write", put.error);
      touched = true;
    }
    done();

    begin("restart");
    await restartAndWait(http);
    done();

    begin("verify");
    const objs = await http("GET", "/printer/objects/list");
    if (!(objs.result?.objects || []).some(n => n.toLowerCase() === "gcode_macro tigertag_spool")) throw failure("missing");
    done();
    klipperRedetect(printer);
    return { ok: true };
  } catch (e) {
    if (step) onStep(step, "fail");
    const err = e?.reason ? e : failure("offline", e?.message);
    // Klipper did not take the new config: printer.cfg goes back as it was.
    if (touched && ["klipper", "timeout", "missing"].includes(err.reason)) {
      const back = await klipperUpload(printer, cfgName, original);
      if (back.ok) {
        err.restored = true;
        await http("POST", "/printer/restart");
      }
    }
    klipperRedetect(printer);
    throw err;
  }
}

/* RESTART, then Klipper's state until it is ready again. "error" / "shutdown" =
   it refused the config (its message says why). */
async function restartAndWait(http) {
  const r = await http("POST", "/printer/restart");
  if (!r.ok) throw failure("offline", r.error);
  await pause(1500);
  const until = Date.now() + RESTART_MS;
  while (Date.now() < until) {
    const info = await http("GET", "/printer/info");
    const st = info.result?.state;
    if (st === "ready") return;
    if (st === "error" || st === "shutdown") throw failure("klipper", info.result?.state_message);
    await pause(1000);
  }
  throw failure("timeout");
}

// ── The window ──────────────────────────────────────────────────────────────
const t = (k, p) => ctx.t(k, p);
const esc = s => ctx.esc(s);

function stepsHtml() {
  return `<ol class="klp-mem-steps">${STEPS.map(id => `
    <li class="klp-mem-step" data-mem-step="${id}">
      <span class="klp-mem-dot" aria-hidden="true"><span class="icon icon-check icon-12"></span><span class="spinner"></span></span>
      <span class="klp-mem-label">${esc(t(STEP_KEY[id]))}</span>
    </li>`).join("")}</ol>`;
}

function manualHtml() {
  return `
    <div class="klp-mem-manual" hidden>
      <div class="klp-mem-manual-title">${esc(t("klipperMemManualTitle"))}</div>
      <ol class="klp-mem-manual-list">
        <li>${esc(t("klipperMemManual1"))}
          <button type="button" class="klp-mem-mini" data-mem-save><span class="icon icon-download icon-12" aria-hidden="true"></span>${esc(t("klipperMemManualSave"))}</button></li>
        <li>${esc(t("klipperMemManual2"))}</li>
        <li>${esc(t("klipperMemManual3"))}
          <span class="klp-mem-code"><code>${esc(INCLUDE)}</code>
          <button type="button" class="klp-mem-mini" data-mem-copy><span class="icon icon-copy icon-12" aria-hidden="true"></span><span data-mem-copy-txt>${esc(t("copyLabel"))}</span></button></span></li>
      </ol>
      <p class="klp-mem-note">${esc(t("klipperMemManualSeen"))}</p>
    </div>`;
}

const ERR_KEY = {
  offline: "klipperMemErrOffline", printing: "klipperMemErrPrinting", readonly: "klipperMemErrReadonly",
  write: "klipperMemErrWrite", klipper: "klipperMemErrKlipper", timeout: "klipperMemErrTimeout", missing: "klipperMemErrMissing",
};

export function openTigerTagMacroInstall(printer) {
  if (!printer) return;
  const name = printer.printerName || printer.ip || "Klipper";
  let closed = false, installed = false;
  const { card, close } = openDialog({
    look: "notice",
    cls: "klp-mem",
    icon: "nozzle",
    kicker: name,
    title: t("klipperMemTitle"),
    text: t("klipperMemText"),
    body: `${stepsHtml()}
      <p class="klp-mem-error" role="alert" hidden></p>
      <p class="klp-mem-note" data-mem-note>${esc(t("klipperMemNote"))}</p>
      ${manualHtml()}`,
    actions: [
      { id: "install", label: t("klipperMemInstall"), kind: "primary", focus: true },
      { id: "manual", label: t("klipperMemManualBtn") },
    ],
    // dialog.js binds each button to its first id: the primary stays "install" and
    // closes the window once the install is done.
    onAction: (id, closeIt) => {
      if (id === "install") return installed ? closeIt() : run();
      if (id === "manual") return showManual();
    },
    onDismiss: () => { closed = true; },
    wire: c => {
      c.querySelector("[data-mem-save]")?.addEventListener("click", saveMacroFile);
      c.querySelector("[data-mem-copy]")?.addEventListener("click", async e => {
        try { await navigator.clipboard.writeText(INCLUDE); } catch (_) { return; }
        const txt = e.currentTarget.querySelector("[data-mem-copy-txt]");
        if (txt) { txt.textContent = t("copiedFlash"); setTimeout(() => { txt.textContent = t("copyLabel"); }, 1600); }
      });
    },
  });

  const $ = sel => card.querySelector(sel);
  const setPrimary = (label, disabled = false) => {
    const b = $('[data-dlg="install"]');
    if (!b) return;
    b.disabled = disabled;
    const txt = b.querySelector(".dlg-act-txt");
    if (txt) txt.textContent = label;
  };
  const setStep = (id, st) => {
    const li = $(`[data-mem-step="${id}"]`);
    if (!li) return;
    li.classList.toggle("is-run", st === "run");
    li.classList.toggle("is-done", st === "done");
    li.classList.toggle("is-fail", st === "fail");
  };
  function showManual() {
    const m = $(".klp-mem-manual");
    if (m) m.hidden = false;
    const b = $('[data-dlg="manual"]');
    if (b) b.style.display = "none";   // a button's display beats [hidden]
  }

  async function run() {
    const key = `${printer.brand}:${printer.id}`;
    if (_running.has(key)) return;
    _running.add(key);
    card.classList.add("is-running");
    STEPS.forEach(id => setStep(id, ""));
    const errEl = $(".klp-mem-error");
    errEl.hidden = true;
    setPrimary(t("klipperMemInstalling"), true);
    try {
      await install(printer, setStep);
      installed = true;
      card.classList.add("is-installed");
      const title = card.querySelector(".tsq-title"), desc = card.querySelector(".tsq-desc");
      if (title) title.textContent = t("klipperMemDoneTitle");
      if (desc) desc.textContent = t("klipperMemDoneText");
      $("[data-mem-note]").hidden = true;
      const mb = $('[data-dlg="manual"]');
      if (mb) mb.style.display = "none";
      setPrimary(t("klipperMemDone"));
      if (closed) ctx.toast?.(t("klipperMemToastOk", { name }), "success");
    } catch (e) {
      errEl.textContent = t(ERR_KEY[e.reason] || "klipperMemErrOffline", { why: e.why || "—" })
        + (e.restored ? ` ${t("klipperMemRestored")}` : "");
      errEl.hidden = false;
      setPrimary(t("klipperMemRetry"));
      if (e.reason === "readonly") showManual();
      if (closed) ctx.toast?.(t("klipperMemToastFail", { name }), "error");
    } finally {
      card.classList.remove("is-running");
      _running.delete(key);
    }
  }
  return { close };
}

/** "Save tigertag.cfg": the same file the installer writes, through the OS save window. */
async function saveMacroFile() {
  const text = await macroText();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = MACRO_FILE;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
