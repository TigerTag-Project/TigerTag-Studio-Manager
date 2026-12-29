/**
 * printers/creality/index.js — Creality K-series live integration.
 *
 * WebSocket port 9999 — single init query on connect, printer pushes updates.
 * No periodic polling. Protocol documented in PROTOCOL.md.
 * Protocol ported from creality_websocket_page.dart.
 * Self-registers into the brands registry at module evaluation time.
 */
import { questBump } from "../../quests/index.js";
import { ctx } from '../context.js';
import { jobBar, jobBarFill } from '../job-bar.js';
import { ensurePrinterIdentity } from '../identity.js';
import { registerBrand } from '../registry.js';
import { meta, schema, helper } from './settings.js';
import { schemaWidget } from '../modal-helpers.js';
import { buildModifyMaterialFrame, creParseMaterialLibrary, resolveCrealityMaterial } from './material-frame.js';

// ── Private connection state ──────────────────────────────────────────────

// Per-printer live state. Keyed by `${brand}:${id}` (same as snap/ffg).
const _creConns = new Map();
// Reachability cache for the Online/Offline grid dot (30 s TTL).
const _crePings = new Map(); // key -> { online: bool|null, lastChecked: number }

// ── Protocol constants ────────────────────────────────────────────────────

// Sent once on connect — requests everything needed for the initial render.
// The printer then pushes updates on its own; we do NOT poll periodically.
const CRE_INIT_QUERY = JSON.stringify({
  method: "get",
  params: { boxsInfo: 1, boxConfig: 1, reqGcodeFile: 1, reqGcodeList: 1, reqMaterials: 1, getGcodeFileInfo2: 1 }
});

// On-demand queries — sent only when the relevant UI is opened.
const CRE_QUERY_FILES = JSON.stringify({ method: "get", params: { getGcodeFileInfo2: 1 } });

// Catalog id of the K3 (data/printers/cre_printer_models.json): four nozzles (T1A-T1D) fed by
// CFS Nano modules. Its extra query is sent only to it, so every other model keeps the exact
// frames it always got.
const CRE_K3_MODEL_ID = "12";
const CRE_K3_QUERY = JSON.stringify({ method: "get", params: { nozzleState: 1, nozzleList: 1 } });
// Catalog id of the SparkX i8: one nozzle, a four-colour CFS-lite rack, no external spool.
const CRE_I8_MODEL_ID = "13";
// Models with a built-in four-slot rack and no external spool holder (box 0, "Ext."). Every other
// Creality has that holder. For these the rack may report a "type" value never seen on a real
// machine, so any numbered box that holds slots is shown as a CFS module.
const CRE_RACK_ONLY_MODEL_IDS = new Set([CRE_K3_MODEL_ID, CRE_I8_MODEL_ID]);
const creIsRackOnly = id => CRE_RACK_ONLY_MODEL_IDS.has(String(id ?? ""));
const creHasExternalSpool = p => !creIsRackOnly(p?.printerModelId ?? p?.modelId);

// ── Public helpers ────────────────────────────────────────────────────────

export function creKey(p) { return `${p.brand}:${p.id}`; }

// Read-only access to a live connection object (for panel event handlers in
// inventory.js that need to mutate conn.log / conn.logPaused).
export function creGetConn(key) { return _creConns.get(key) ?? null; }
// The live connection talking to `ip` — the camera module only knows the IP.
export function creConnByIp(ip) {
  for (const c of _creConns.values()) if (c.ip === ip) return c;
  return null;
}

// Authoritative "is this Creality printer reachable?" reading.
// Prefers live WebSocket state; falls back to the HTTP ping cache.
export function creIsOnline(printer) {
  if (printer?.brand !== "creality") return null;
  const k = creKey(printer);
  if (ctx.isForcedOffline?.(k)) return false; // explicitly disconnected via button
  const conn = _creConns.get(k);
  if (conn) return conn.status === "connected";
  const ping = _crePings.get(k);
  return ping ? ping.online : null;
}

// Quick reachability probe — opens a WS, marks online on open, then
// closes it. 2 s timeout. Used for the grid card dot when no live
// connection is active (panel closed).
export async function crePingPrinter(printer) {
  if (!printer || printer.brand !== "creality" || !printer.ip) return;
  const k = creKey(printer);
  const cached = _crePings.get(k);
  const now = Date.now();
  if (cached && now - cached.lastChecked < 30_000) return;
  // Abandoned conn means 3 failed attempts — definitively offline, no WebSocket needed.
  if (_creConns.get(k)?._abandoned) {
    _crePings.set(k, { online: false, lastChecked: now });
    creRefreshOnlineUI(k);
    return;
  }
  _crePings.set(k, { online: cached?.online ?? null, lastChecked: now });
  let resolved = false;
  const done = (online) => {
    if (resolved) return; resolved = true;
    _crePings.set(k, { online, lastChecked: now });
    creRefreshOnlineUI(k);
  };
  let ws;
  try { ws = new WebSocket(`ws://${printer.ip}:9999`); } catch { done(false); return; }
  const tm = setTimeout(() => { done(false); try { ws.close(); } catch {} }, 2000);
  ws.addEventListener("open",  () => { done(true);  clearTimeout(tm); try { ws.close(); } catch {} });
  ws.addEventListener("error", () => { done(false); clearTimeout(tm); });
  ws.addEventListener("close", () => { if (!resolved) { done(false); clearTimeout(tm); } });
}

export function crePingAllPrinters() {
  for (const p of ctx.getState().printers || []) {
    if (p.brand === "creality" && p.ip) crePingPrinter(p);
  }
}
setInterval(crePingAllPrinters, 30_000);

// Surgical DOM update — replace just the online dot without full re-render.
export function creRefreshOnlineUI(key) {
  document.querySelectorAll(`[data-printer-key="${key}"] .printer-online`).forEach(el => {
    const p = ctx.getState().printers.find(x => creKey(x) === key);
    el.outerHTML = renderCreOnlineBadge(p, "card");
  });
  const activePrinter = ctx.getActivePrinter();
  if (activePrinter && creKey(activePrinter) === key) {
    const host = document.getElementById("ppOnlineRow");
    if (host) host.outerHTML = renderCreOnlineBadge(activePrinter, "side");
  }
}

// Online badge HTML — mirrors renderSnapOnlineBadge in shape.
export function renderCreOnlineBadge(printer, where) {
  if (!printer || printer.brand !== "creality") return "";
  const online = creIsOnline(printer);
  const cls = online === true ? "is-online" : (online === false ? "is-offline" : "is-checking");
  const lbl = online === true  ? ctx.t("snapStatusOnline")
            : online === false ? ctx.t("snapStatusOffline")
            :                    ctx.t("snapStatusConnecting");
  const id  = where === "side" ? ` id="ppOnlineRow"` : "";
  return `<span class="printer-online printer-online--${ctx.esc(where)} ${cls}"${id}>
            <span class="printer-online-dot"></span>
            <span class="printer-online-lbl">${ctx.esc(lbl)}</span>
          </span>`;
}

// ── WebSocket lifecycle ───────────────────────────────────────────────────

export function creConnect(printer) {
  if (!printer.ip) return; // no IP configured — skip silently
  const key = creKey(printer);
  const existing = _creConns.get(key);
  if (existing) {
    // Same IP: keep the connection, but pick up a camera address edited meanwhile.
    if (existing.ip === printer.ip) {
      existing.cameraUrl = (printer.cameraUrl || "").trim();
      existing.modelId   = String(printer.printerModelId || "");
      return;
    }
    creDisconnect(key); // different IP → replace
  }
  const conn = {
    ip:       printer.ip,
    account:  (printer.account  || "").trim(),
    password: (printer.password || "").trim(),
    // Optional camera address (MJPEG stream) — for printers without the WebRTC
    // service on :8000 and for rooted / custom setups (issue #38).
    cameraUrl: (printer.cameraUrl || "").trim(),
    modelId:   String(printer.printerModelId || ""),   // catalog id — picks the camera transport
    key,
    ws:         null,
    status:     "connecting", // "connecting" | "connected" | "offline" | "error"
    lastError:  null,
    retry:      0,
    retryTimer: null,
    log:        [],
    logPaused:  false,
    logExpanded: false,
    data: {
      nozzleTemp:    null,  nozzleTarget: null,
      nozzles:       [],    // multi-nozzle models (K3): [{ id, temp, target, state }], sorted by id
      nozzleSelected: null, // id of the nozzle in use
      bedTemp:       null,  bedTarget:    null,
      chamberTemp:   null,  // boxTemp or chamberTemp field
      chamberTarget: null,  // optimistic: printer rarely reports a chamber setpoint
      state:         null,  // null=not said yet, 0=idle, 1=printing, 2=finished
      deviceState:   null,
      feedState:     null,
      printProgress: 0,     // 0-100
      dProgress:     0,     // alternate progress field (some FW)
      printFileName: null,
      lastHistoryFilename: null, // fallback filename from historyList
      printJobTime:  0,     // elapsed seconds
      printLeftTime: 0,     // remaining seconds
      layer:         0,
      totalLayer:    0,
      // boxsInfo response — kept raw; parsed by renderCrealityLiveInner
      boxsInfoRaw:   null,  // full obj that contained key 'boxsInfo'
      materialLibrary: null, // the printer's own material profiles (retMaterials) — see material-frame.js
      hostname:      null,
      webrtcSupport: 0,
      video:         0,
      // Peripherals
      lightSw:       null,   // 1 = LED on
      cfsConnect:    null,   // 1 = CFS module plugged in
      // Skip objects: what the printer says about this print's plate (PROTOCOL.md "Skip objects")
      objects:         [],   // [{ name, polygon: [[x, y], …] }] in bed mm, y toward the back
      excludedObjects: [],   // names already skipped
      currentObject:   null, // the object being printed right now (it changes layer by layer)
      bed:             null, // { x0, y0, x1, y1 } mm, read once from Moonraker (toolhead axis limits)
      // Fans (percent 0-100) — from the full-state push on connect; updated
      // optimistically on set. Case + side are otherwise chamber-temp auto-controlled.
      modelFanPct:     null, // part-cooling fan
      caseFanPct:      null, // case / exhaust fan
      auxiliaryFanPct: null, // side / auxiliary fan
      // Motion / live stats
      curFeedratePct:  null, // speed multiplier %
      curFlowratePct:  null, // flow-rate multiplier %
      curPosition:     null, // "X:5.00 Y:110.00 Z:20.59"
      realTimeSpeed:   null, // mm/s (string from printer, stored as number)
      realTimeFlow:    null, // mm³/s  "
      pressureAdvance: null, // float  "
      usedMaterialLength: null, // mm consumed in current job
      // State nuance
      isPaused:      false,
      // Errors
      errCode:       0,
      errKey:        0,
      errValue:      "",
      // Hardware limits
      maxNozzleTemp: null,
      maxBedTemp:    null,
      // Model
      model:         null,
      modelVersion:  null,
      // File explorer (loaded via WS getGcodeFileInfo2 — see CRE_QUERY_FILES)
      fileList:        null,   // null = not loaded, [] = empty, Array = loaded
      fileListLoading: false
    }
  };
  _creConns.set(key, conn);
  creOpenSocket(conn);
}

export function creDisconnect(key) {
  const conn = _creConns.get(key);
  if (!conn) return;
  if (conn.retryTimer) { clearTimeout(conn.retryTimer); conn.retryTimer = null; }
  if (conn.ws) { try { conn.ws.close(); } catch {} conn.ws = null; }
  _creConns.delete(key);
}

// ── Camera — direct WebRTC in renderer (no <webview>) ─────────────────────
//
// The Creality printer exposes a WebRTC endpoint at http://<ip>:8000/.
// ── Private WebSocket internals ───────────────────────────────────────────

function creOpenSocket(conn) {
  if (!conn.ip) { conn.status = "error"; conn.lastError = "no IP"; return; }
  // Basic auth via URL credentials — the only approach available in the browser
  // WebSocket API (custom headers are not supported). Matches _buildCreAuthHeader()
  // from the Flutter app: base64(account:password) → Authorization: Basic …
  // When account and password are both empty, use the plain URL (no auth).
  let wsUrl = `ws://${conn.ip}:9999`;
  if (conn.account || conn.password) {
    wsUrl = `ws://${encodeURIComponent(conn.account)}:${encodeURIComponent(conn.password)}@${conn.ip}:9999`;
  }
  let ws;
  try { ws = new WebSocket(wsUrl); }
  catch (e) {
    conn.status = "error"; conn.lastError = String(e?.message || e);
    creNotifyChange(conn); creScheduleReconnect(conn); return;
  }
  conn.ws = ws;
  conn.status = "connecting";
  creNotifyChange(conn);

  // A dead address never refuses — the OS waits ~75 s before failing the
  // handshake. Give up after a few seconds so the retry (and, after a few, the
  // IP re-find) starts promptly. Closing a CONNECTING socket fires "close".
  const openTimer = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) { try { ws.close(); } catch {} }
  }, 8000);
  ws.addEventListener("open",  () => clearTimeout(openTimer));
  ws.addEventListener("close", () => clearTimeout(openTimer));

  ws.addEventListener("open", () => {
    // The WebSocket transport is open, but the printer hasn't answered yet.
    // Stay "connecting" — we only flip to "connected" once a real frame comes
    // back (see message handler). A socket that opens but never speaks is NOT
    // a really-established connection.
    conn.lastError = null;
    // Single init query — the printer pushes updates on its own after this.
    // No polling needed.
    creLogPush(conn, "→", CRE_INIT_QUERY);
    ws.send(CRE_INIT_QUERY);
    if (conn.modelId === CRE_K3_MODEL_ID) {
      creLogPush(conn, "→", CRE_K3_QUERY);
      ws.send(CRE_K3_QUERY);
    }
    creNotifyChange(conn);
  });

  ws.addEventListener("message", ev => {
    // Fast-path: literal "ok" is an ACK to our sends — ignore
    if (ev.data === "ok") return;

    // First real frame confirms the connection is truly established —
    // only now do we leave "connecting" for "connected".
    if (conn.status !== "connected") {
      conn.status = "connected"; conn.lastError = null; conn.retry = 0; conn._abandoned = false;
      creNotifyChange(conn, /*statusChanged*/ true);
      ensurePrinterIdentity("creality", conn.key, conn.ip);   // so a re-find can match it after an IP change
    }

    creLogPush(conn, "←", ev.data);
    let obj; try { obj = JSON.parse(ev.data); } catch { return; }

    // Heartbeat: printer sends {ModeCode:"heart_beat"} — must reply with literal "ok"
    if (obj?.ModeCode === "heart_beat") {
      try { ws.send("ok"); } catch {}
      return;
    }

    creMergeStatus(conn, obj);
    creObjectsSync(conn);
    creNotifyChange(conn);
  });

  ws.addEventListener("close", () => {
    conn.status = "offline";
    creNotifyChange(conn, /*statusChanged*/ true);
    creScheduleReconnect(conn);
  });

  ws.addEventListener("error", () => { conn.lastError = "websocket error"; });
}

const CRE_MAX_RETRIES = 3;

function creScheduleReconnect(conn) {
  if (conn.retryTimer) return;
  if (!_creConns.has(conn.key)) return; // disposed
  if (conn._abandoned) return;          // already gave up
  if (conn.retry >= CRE_MAX_RETRIES) {
    conn._abandoned = true;
    conn.status = "error";
    conn.lastError = `Unreachable after ${CRE_MAX_RETRIES} attempts`;
    creNotifyChange(conn, true);
    ctx.requestPrinterRefind?.("creality", conn.key);   // moved to another IP?
    return;
  }
  conn.retry++;
  const delay = Math.min(2000 * (1 << (conn.retry - 1)), 30000);
  conn.retryTimer = setTimeout(() => {
    conn.retryTimer = null;
    if (!_creConns.has(conn.key)) return;
    creOpenSocket(conn);
  }, delay);
}

// ── Status merger ─────────────────────────────────────────────────────────
// Creality response is a flat JSON object at root level (no nesting).

// ── Action helpers ────────────────────────────────────────────────────────

// Send a `set` command. Logs it and returns true on success.
function creSendSet(conn, params) {
  if (!conn?.ws || conn.ws.readyState !== WebSocket.OPEN) return false;
  const msg = JSON.stringify({ method: "set", params });
  try { conn.ws.send(msg); creLogPush(conn, "→", msg); return true; }
  catch { return false; }
}

// Toggle LED strip on/off (optimistic update — don't wait for printer echo).
export function creActionLed(printer) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  const newVal = conn.data.lightSw === 1 ? 0 : 1;
  conn.data.lightSw = newVal;
  creSendSet(conn, { lightSw: newVal });
  creNotifyChange(conn);
}

// Pause / resume active print. Printer echoes back updated state.
// Confirmation is handled by hold-to-confirm in inventory.js (1 s hold).
export function creActionPause(printer) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  creSendSet(conn, { pause: conn.data.isPaused ? 0 : 1 });
}

// Cancel active print.
// Confirmation is handled by hold-to-confirm in inventory.js (2 s hold).
export function creActionStop(printer) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  creSendSet(conn, { stop: 1 });
}

// Load (isFeed=1) or unload (isFeed=0) a CFS slot via the proprietary `feedInOrOut`
// command on the 9999 WS (captured from Creality Print — see PROTOCOL §6.6). The
// firmware runs the whole managed sequence itself (auto-heat → cut → feed/retract);
// we only send the one frame. boxId 1+ = CFS module, materialId = 0-based slot.
// Feed is hardware-confirmed; unload (isFeed=0) is inferred from the field name.
export function creActionFeed(printer, boxId, materialId, isFeed) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  creSendSet(conn, { feedInOrOut: { boxId: Number(boxId), materialId: Number(materialId), isFeed: isFeed ? 1 : 0 } });
}

// Catalog model ids (data/printers/cre_printer_models.json) that physically have
// the enclosed-printer fan trio: part (P0) + case (P1) + side/auxiliary (P2).
// Everything else — open-frame machines (Hi, Ender-3 V4, SparkX i7, SparkX i8) and any
// unrecognized model (id "0") — has only the part-cooling fan. The firmware
// reports all three *FanPct fields regardless of the hardware (a real Ender-3 V4
// still pushes caseFanPct/auxiliaryFanPct = 0, see RETRO.md), so field presence
// is not a reliable signal — we gate the extra fans by model instead.
const CRE_MULTI_FAN_MODEL_IDS = new Set(["2", "3", "4", "5", "6", "7", "8", "9"]);

// Returns the ordered list of fan telemetry keys this printer exposes in the UI.
// Multi-fan models get all three; everything else (and unknown models) gets the
// universal part-cooling fan only.
function creFanKeysFor(p) {
  const base = ["modelFanPct"];
  if (CRE_MULTI_FAN_MODEL_IDS.has(String(p?.printerModelId || "")))
    base.push("caseFanPct", "auxiliaryFanPct");
  return base;
}

// Set a fan speed (0-100%) via the 9999 WS. `key` is the telemetry field; it maps
// to the M106 fan index P0/P1/P2 (part/case/side — confirmed by capturing Creality
// Print, see PROTOCOL §6.7). Sent as a `gcodeCmd` wrapper running `M106 P<i> S<0-255>`
// (S = round(pct/100·255), so any 1% value works). Optimistic — the printer doesn't
// reliably echo a fresh read, and case/side are otherwise chamber-temp auto-controlled.
const CRE_FAN_INDEX = { modelFanPct: 0, caseFanPct: 1, auxiliaryFanPct: 2 };
export function creActionFan(printer, key, pct) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  const P = CRE_FAN_INDEX[key];
  if (P === undefined) return;
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  conn.data[key] = v;                 // optimistic — UI reflects immediately
  creSendSet(conn, { gcodeCmd: `M106 P${P} S${Math.round(v / 100 * 255)}` });
  creNotifyChange(conn);
}

// ── Manual control — Moonraker G-code (port 7125) ─────────────────────────
// The K-series runs Klipper + Moonraker; the proprietary WS (9999) has no
// documented move/temperature setters, so machine control goes through the
// standard `/printer/gcode/script` endpoint (same host we already use for
// print-start / file-delete). `script` may contain several `\n`-separated
// lines. Both the request and Moonraker's reply are pushed to the live log
// so command failures (cold extrude, unknown heater…) are visible on real
// hardware. Returns true on HTTP 200 without a Klipper error.
export const creGcode = (printer, script, label) => _creGcodeConn(_creConns.get(creKey(printer)), script, label);

async function _creGcodeConn(conn, script, label) {
  if (!conn || conn.status !== "connected") return false;
  creLogPush(conn, "→", JSON.stringify({ gcode: label || script }));
  try {
    // Routed through the main process (CORS-exempt). Moonraker sends no CORS
    // headers, so a direct renderer fetch is blocked: a JSON-body POST triggers a
    // preflight OPTIONS it answers with 405, and even a "simple" request's response
    // is unreadable. G28 blocks until homing completes (~30 s) → 90 s timeout.
    const r = await window.electronAPI.creHttp(conn.ip, "POST", "/printer/gcode/script", { script }, 90000);
    if (!r?.ok || r?.json?.error) {
      const m = r?.json?.error?.message || r?.error || `HTTP ${r?.status ?? "?"}`;
      creLogPush(conn, "←", `gcode error: ${m}`);
      try { ctx.toast?.(m, "error"); } catch (_) {}
      creNotifyChange(conn);
      return false;
    }
    creLogPush(conn, "←", JSON.stringify(r.json?.result ?? "ok"));
    creNotifyChange(conn);
    return true;
  } catch (err) {
    creLogPush(conn, "←", `gcode error: ${err.message}`);
    return false;
  }
}

// ── File explorer — WebSocket `retGcodeFileInfo2` (richer than Moonraker) ─

// Request the file list over the already-open WS (fire-and-forget).
// The response arrives as `retGcodeFileInfo2` and is captured by creMergeStatus.
function creLoadFileListConn(conn) {
  if (!conn?.ws || conn.ws.readyState !== WebSocket.OPEN) return;
  conn.data.fileListLoading = true;
  creNotifyChange(conn);
  try { conn.ws.send(CRE_QUERY_FILES); creLogPush(conn, "→", CRE_QUERY_FILES); }
  catch { conn.data.fileListLoading = false; creNotifyChange(conn); }
}

export function creLoadFileList(printer) {
  const conn = _creConns.get(creKey(printer));
  if (conn) creLoadFileListConn(conn);
}

// Start a print via Moonraker HTTP (port 7125 — confirmed working).
export async function creActionPrintFile(printer, filename) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== "connected") return;
  try {
    // Via the main process (CORS-exempt) — see creGcode for the full explanation.
    const r = await window.electronAPI.creHttp(conn.ip, "POST", "/printer/print/start", { filename }, 10000);
    if (!r?.ok || r?.json?.error) {
      console.warn("[cre] print start failed:", r?.json?.error?.message || r?.error || r?.status);
    }
  } catch (err) {
    console.warn("[cre] print start error:", err.message);
  }
}

// Delete a file — Moonraker DELETE.
// Hold-to-confirm (2 s) is bound by _creUpdateFileSheet after each render.
export async function creActionDeleteFile(printer, filename) {
  const conn = _creConns.get(creKey(printer));
  if (!conn) return;
  try {
    // Via the main process (CORS-exempt) — DELETE would otherwise trigger a
    // preflight that bare Moonraker rejects. See creGcode for the full explanation.
    const r = await window.electronAPI.creHttp(
      conn.ip, "DELETE", `/server/files/gcodes/${encodeURIComponent(filename)}`, null, 10000);
    if (r?.ok) conn.data.fileList = (conn.data.fileList || []).filter(f => f.name !== filename);
    else console.warn("[cre] delete failed:", r?.error || r?.status);
  } catch (err) {
    console.warn("[cre] delete error:", err.message);
  }
  _creUpdateFileSheet(conn);
}

// ── File list renderer ────────────────────────────────────────────────────

function _creFmtDuration(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${sec.toString().padStart(2, "0")}s`;
  return `${sec}s`;
}

function _creThumbUrl(conn, f) {
  // Web-server (port 80) maps /mnt/UDISK → / via /downloads/humbnail/<file>
  const base = String(f.thumbnail || "").split("/").pop();
  return base ? `http://${conn.ip}/downloads/humbnail/${encodeURIComponent(base)}` : "";
}

// Current print's file-specific thumbnail (from the loaded file list), or null.
// Valid both while printing and once finished — unlike the live camera snapshot,
// which goes stale after a print ends. Needs the file list to be loaded; returns
// null otherwise (caller falls back to the camera while active).
export function creCurrentThumbUrl(conn) {
  const d = conn?.data;
  if (!d || !Array.isArray(d.fileList)) return null;
  const name = String(d.printFileName || "").split("/").pop();
  if (!name) return null;
  const match = d.fileList.find(f => f.name === name);
  return match ? (_creThumbUrl(conn, match) || null) : null;
}

function _creColorSwatches(colors) {
  if (!colors) return "";
  return colors.split(";").filter(Boolean).map(c =>
    `<span class="cre-file-swatch" style="background:${c.trim()}"></span>`
  ).join("");
}

function _creFmtWeight(w) {
  if (!w) return "";
  const total = String(w).split(",").reduce((s, n) => s + (parseFloat(n) || 0), 0);
  return total > 0 ? `${total < 10 ? total.toFixed(1) : Math.round(total)} g` : "";
}

// ── File explorer bottom sheet ────────────────────────────────────────────

// Build the list HTML injected into #creFileSheetBody.
function _creFileListHtml(p, conn) {
  const d = conn.data;
  const files = d.fileList;
  const activeName = String(d.printFileName || "").split("/").pop();

  if (d.fileListLoading && !files) {
    return `<div class="cre-files-empty">${ctx.esc(ctx.t("creFilesLoading"))}</div>`;
  }
  if (!files || !files.length) {
    return `<div class="cre-files-empty">${ctx.esc(ctx.t("creFilesEmpty"))}</div>`;
  }

  const isPrinting = d.state === 1;
  return `<div class="cre-files">${files.map(f => {
    const isActive = activeName && f.name === activeName;
    const thumb    = _creThumbUrl(conn, f);
    const name     = String(f.name || "").replace(/\.gcode$/i, "");
    const duration = _creFmtDuration(f.timeCost);
    const swatches = _creColorSwatches(f.materialColors);
    const weight   = _creFmtWeight(f.filamentWeight);
    const mat      = String(f.material || "").split(";")[0].trim();
    const nozzle   = f.nozzleTemp > 0 ? `${Math.round(f.nozzleTemp / 100)}°` : "";
    const bed      = f.bedTemp    > 0 ? `${Math.round(f.bedTemp    / 100)}°` : "";
    const tempStr  = [nozzle, bed].filter(Boolean).join(" / ");
    return `
      <div class="cre-file-row${isActive ? " cre-file-row--active" : ""}">
        <div class="cre-file-thumb"${thumb ? ` style="background-image:url('${ctx.esc(thumb)}')"` : ""}></div>
        <div class="cre-file-info">
          <span class="cre-file-name" title="${ctx.esc(f.name)}">${ctx.esc(name)}</span>
          <div class="cre-file-pills">
            ${duration ? `<span class="cre-file-pill">${ctx.esc(duration)}</span>` : ""}
            ${swatches}
            ${weight  ? `<span class="cre-file-pill cre-file-pill--dim">${ctx.esc(weight)}</span>` : ""}
            ${mat     ? `<span class="cre-file-pill cre-file-pill--dim">${ctx.esc(mat)}</span>` : ""}
            ${tempStr ? `<span class="cre-file-pill cre-file-pill--dim">${ctx.esc(tempStr)}</span>` : ""}
          </div>
        </div>
        <div class="cre-file-btns">
          <button type="button" class="cre-file-btn cre-file-btn--print"
                  data-cre-file-print="${ctx.esc(f.name)}"
                  title="${ctx.esc(ctx.t("crePrintFile"))}"
                  ${isPrinting ? "disabled" : ""}>
            <span class="icon icon-play icon-13"></span>
          </button>
          <button type="button"
                  class="cre-file-btn cre-file-btn--del"
                  data-cre-file-delete="${ctx.esc(f.name)}"
                  title="${ctx.esc(ctx.t("creDeleteFile"))}">
            <span class="icon icon-trash icon-13"></span>
            <span class="hold-progress"></span>
          </button>
        </div>
      </div>`;
  }).join("")}</div>`;
}

// Re-render the sheet body and rebind hold-to-confirm on delete buttons.
function _creUpdateFileSheet(conn) {
  const body    = document.getElementById("creFileSheetBody");
  const refresh = document.getElementById("creFileSheetRefresh");
  if (!body) return;
  const p = ctx.getActivePrinter();
  if (!p) return;
  body.innerHTML = _creFileListHtml(p, conn);
  if (refresh) refresh.classList.toggle("cre-file-refresh--loading", !!conn.data.fileListLoading);
  // Bind hold-to-confirm (2 s) on each delete button.
  body.querySelectorAll(".cre-file-btn--del").forEach(btn => {
    const filename = btn.dataset.creFileDelete;
    if (filename) ctx.setupHoldToConfirm(btn, 2000, () => creActionDeleteFile(p, filename));
  });
}

let _creFileSheetPrinterKey = null; // key of the printer that opened the sheet

export function openCreFileSheet(printer) {
  _creFileSheetPrinterKey = creKey(printer);
  const conn = _creConns.get(_creFileSheetPrinterKey);
  if (!conn) return;
  _creUpdateFileSheet(conn);
  // Kick off a fresh load if we have no list yet.
  if (!conn.data.fileList) creLoadFileListConn(conn);
  document.getElementById("creFileSheet")?.classList.add("open");
  document.getElementById("creFileSheet")?.setAttribute("aria-hidden", "false");
  document.getElementById("creFileSheetBackdrop")?.classList.add("open");
}

export function closeCreFileSheet() {
  _creFileSheetPrinterKey = null;
  document.getElementById("creFileSheet")?.classList.remove("open");
  document.getElementById("creFileSheet")?.setAttribute("aria-hidden", "true");
  document.getElementById("creFileSheetBackdrop")?.classList.remove("open");
}

// Wire static DOM events.
document.getElementById("creFileSheetClose")?.addEventListener("click", closeCreFileSheet);
document.getElementById("creFileSheetBackdrop")?.addEventListener("click", closeCreFileSheet);
document.getElementById("creFileSheetRefresh")?.addEventListener("click", () => {
  const key  = _creFileSheetPrinterKey;
  const conn = key ? _creConns.get(key) : null;
  if (conn) { creLoadFileListConn(conn); _creUpdateFileSheet(conn); }
});

// Merge a Creality WS response into conn.data.
// Faithfully mirrors _connectCrePrinter()'s message handler in the Flutter app.
// ── Skip objects ──────────────────────────────────────────────────────────
// The printer pushes `objects` (name + outline of each object, in bed mm), `excluded_objects` and
// `current_object` on the WebSocket, each as JSON text; Klipper's `exclude_object` says the same
// through Moonraker, which is the fallback for a model that does not push them and where the bed
// size comes from. The skip itself is the standard `EXCLUDE_OBJECT NAME=<name>` G-code.
const _asJson = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return null; } };

export function creParseObjects(raw) {
  const arr = _asJson(raw);
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const o of arr.slice(0, 100)) {
    const name = typeof o?.name === "string" ? o.name.slice(0, 80) : "";
    if (!name) continue;
    const polygon = (Array.isArray(o.polygon) ? o.polygon : [])
      .filter(pt => Array.isArray(pt) && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
      .map(pt => [Number(pt[0]), Number(pt[1])]);
    out.push({ name, polygon: polygon.length >= 3 ? polygon : [] });
  }
  return out;
}
function creParseNames(raw) { const a = _asJson(raw); return Array.isArray(a) ? a.filter(s => typeof s === "string") : []; }

/** The plate's objects and the bed, from Moonraker. Never throws. */
async function creMoonObjects(conn, withBed) {
  try {
    const q = { exclude_object: "" };
    if (withBed) q.toolhead = "axis_minimum,axis_maximum";
    const r = await window.electronAPI.creHttp(conn.ip, "GET", "/printer/objects/query", q, 6000);
    const st = r?.json?.result?.status;
    if (!st) return;
    const d = conn.data;
    if (st.exclude_object) {
      if (!conn._wsObjects) {
        d.objects = creParseObjects(st.exclude_object.objects);
        d.excludedObjects = creParseNames(st.exclude_object.excluded_objects);
        d.currentObject = st.exclude_object.current_object || null;
      }
    } else if (!conn._wsObjects) conn._noObjects = true;   // no exclude_object here: stop asking
    const lo = st.toolhead?.axis_minimum, hi = st.toolhead?.axis_maximum;
    if (Array.isArray(lo) && Array.isArray(hi) && hi[0] > lo[0] && hi[1] > lo[1]) d.bed = { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] };
    creNotifyChange(conn);
  } catch (_) { /* the next push or poll tries again */ }
}

// Called on every push: ask Moonraker only for what the WebSocket did not give (the list, the bed).
function creObjectsSync(conn) {
  const d = conn.data;
  if (!_creIsPrinting(d)) {
    if (d.objects.length || d.excludedObjects.length) { d.objects = []; d.excludedObjects = []; d.currentObject = null; }
    conn._wsObjects = false; conn._noObjects = false;
    return;
  }
  const needList = !conn._wsObjects && !conn._noObjects;
  const needBed = !d.bed && !conn._bedAsked && d.objects.length >= 2;
  if ((!needList && !needBed) || conn._moonBusy || Date.now() - (conn._moonAt || 0) < 6000) return;
  conn._moonBusy = true; conn._moonAt = Date.now();
  if (needBed) conn._bedAsked = true;
  creMoonObjects(conn, needBed).finally(() => { conn._moonBusy = false; });
}

/** What the skip window needs, or null when objects cannot be skipped now. */
export function creSkipState(conn) {
  const d = conn?.data;
  if (!conn || conn.status !== "connected" || !_creIsPrinting(d) || d.objects.length < 2) return null;
  return { list: d.objects.map(o => ({ id: o.name, name: o.name })), objects: d.objects, skipped: d.excludedObjects, bed: d.bed };
}

// The printer refuses to drop the object it is printing this very moment (its log says "Forbidden
// EXCLUDE_OBJECT current_print_object"), and it moves from one object to the next layer by layer:
// wait for the object to stop being the current one, at most 30 s.
async function creWaitNotCurrent(conn, name) {
  for (let i = 0; i < 75 && conn.data.currentObject === name; i++) await new Promise(r => setTimeout(r, 400));
  return conn.data.currentObject !== name;
}

/** Skip these objects (names), one EXCLUDE_OBJECT each; the printer's `excluded_objects` says whether it obeyed. */
export async function creSkipObjects(conn, names) {
  for (const name of names) {
    if (typeof name !== "string" || !/^[^\s"';#\\]+$/.test(name)) return false;   // Klipper takes no space or quote in a name
    if (!await creWaitNotCurrent(conn, name)) return false;
    if (!await _creGcodeConn(conn, `EXCLUDE_OBJECT NAME=${name}`, `skip ${name}`)) return false;
  }
  if (!conn._wsObjects) await creMoonObjects(conn, false);   // no push to tell us: read the answer now
  return true;
}

function creMergeStatus(conn, obj) {
  const d = conn.data;
  const asNum = v => { if (v == null) return null; const n = Number(v); return isNaN(n) ? null : n; };
  const asF   = v => { if (v == null) return null; const n = parseFloat(v); return isNaN(n) ? null : n; };
  const base  = s => { const r = String(s || "").trim(); if (!r) return null; const i = r.lastIndexOf("/"); return i >= 0 ? r.slice(i + 1) : r; };

  // ── boxsInfo response (NESTED structure — obj.boxsInfo.materialBoxs) ──
  // The printer sends a separate "boxsInfo response" containing the CFS
  // module tree. We store the whole obj so the renderer can walk it.
  // (mirrors: if (obj.containsKey('boxsInfo')) _boxsInfoByPrinter[idx] = obj)
  if ("boxsInfo" in obj) d.boxsInfoRaw = obj;

  // ── Material library (reply to reqMaterials) ─────────────────────────
  // Requested at connection time and, until now, never read. It is the only
  // source of the exact vendor / type / name triples the firmware accepts —
  // an `rfid` sent with any other combination is reset to "0".
  if ("retMaterials" in obj) d.materialLibrary = creParseMaterialLibrary(obj.retMaterials);

  // ── Temperatures ─────────────────────────────────────────────────────
  if ("nozzleTemp"       in obj) d.nozzleTemp   = asF(obj.nozzleTemp);
  if ("targetNozzleTemp" in obj) d.nozzleTarget = asF(obj.targetNozzleTemp);
  if ("bedTemp0"         in obj) d.bedTemp      = asF(obj.bedTemp0);
  if ("targetBedTemp0"   in obj) d.bedTarget    = asF(obj.targetBedTemp0);
  // boxTemp → chamberTemp; fall back to explicit chamberTemp field (some FW)
  if ("boxTemp"          in obj) d.chamberTemp  = asF(obj.boxTemp);
  else if ("chamberTemp" in obj) d.chamberTemp  = asF(obj.chamberTemp);

  // ── Multi-nozzle (K3) ─────────────────────────────────────────────────
  // Field names are the ones the K3 firmware uses (nozzleState → selected, nozzles[] → id, state,
  // movement, progress, temperature{ … targetTemp }, filamentSource{ boxId, slotId }). They were
  // read from the firmware image, not seen on a real K3, so everything is read tolerantly and
  // merged by id (a push may carry only the nozzles that changed).
  if (obj.nozzleState && typeof obj.nozzleState === "object") {
    const ns = obj.nozzleState;
    if ("selected" in ns) d.nozzleSelected = asNum(ns.selected);
    if (Array.isArray(ns.nozzles)) {
      const byId = new Map((d.nozzles || []).map(n => [n.id, n]));
      ns.nozzles.forEach((n, i) => {
        if (!n || typeof n !== "object") return;
        const id   = asNum(n.id) ?? i;
        const t    = (n.temperature && typeof n.temperature === "object") ? n.temperature : {};
        const prev = byId.get(id) || { id };
        byId.set(id, {
          ...prev, id,
          temp:   asF(t.temp ?? t.currentTemp ?? t.curTemp ?? t.current ?? n.nozzleTemp) ?? prev.temp ?? null,
          target: asF(t.targetTemp ?? t.target) ?? prev.target ?? null,
          state:  asNum(n.state) ?? prev.state ?? null,
        });
      });
      d.nozzles = [...byId.values()].sort((a, b) => a.id - b.id);
    }
  }

  // ── Print status ──────────────────────────────────────────────────────
  if ("state"       in obj) d.state        = asNum(obj.state)    ?? d.state;
  if ("deviceState" in obj) d.deviceState  = asNum(obj.deviceState);
  if ("feedState"   in obj) d.feedState    = asNum(obj.feedState);

  if ("printProgress" in obj) d.printProgress = asNum(obj.printProgress) ?? 0;
  if ("dProgress"     in obj) d.dProgress     = asNum(obj.dProgress)     ?? 0;
  if ("printLeftTime" in obj) d.printLeftTime  = asNum(obj.printLeftTime) ?? 0;
  if ("printJobTime"  in obj) d.printJobTime   = asNum(obj.printJobTime)  ?? 0;
  if ("layer"         in obj) d.layer          = asNum(obj.layer)         ?? 0;
  if ("TotalLayer"    in obj) d.totalLayer      = asNum(obj.TotalLayer)   ?? 0;

  // Filename — prefer direct field; fall back to historyList on job finish.
  if ("printFileName" in obj) d.printFileName = base(obj.printFileName);
  if ("historyList" in obj && Array.isArray(obj.historyList) && obj.historyList.length) {
    const first = obj.historyList[0];
    if (first && first.filename) d.lastHistoryFilename = base(first.filename);
  }

  // ── Device info ───────────────────────────────────────────────────────
  if ("hostname"      in obj) d.hostname      = String(obj.hostname      || "");
  if ("webrtcSupport" in obj) d.webrtcSupport = asNum(obj.webrtcSupport) || 0;
  if ("video"         in obj) d.video         = asNum(obj.video)         || 0;
  if ("model"         in obj) d.model         = String(obj.model         || "");
  if ("modelVersion"  in obj) d.modelVersion  = String(obj.modelVersion  || "");

  // ── Peripherals ───────────────────────────────────────────────────────
  if ("lightSw"    in obj) d.lightSw    = asNum(obj.lightSw);
  if ("cfsConnect" in obj) d.cfsConnect = asNum(obj.cfsConnect);

  // ── Objects of the plate: pushed as JSON TEXT, not as arrays ──────────
  if ("objects" in obj) { d.objects = creParseObjects(obj.objects); conn._wsObjects = true; }
  if ("excluded_objects" in obj) d.excludedObjects = creParseNames(obj.excluded_objects);
  if ("current_object" in obj) d.currentObject = typeof obj.current_object === "string" && obj.current_object ? obj.current_object : null;

  // ── Fans (percent) — arrive in the full-state push on connect ─────────
  if ("modelFanPct"     in obj) d.modelFanPct     = asNum(obj.modelFanPct);
  if ("caseFanPct"      in obj) d.caseFanPct      = asNum(obj.caseFanPct);
  if ("auxiliaryFanPct" in obj) d.auxiliaryFanPct = asNum(obj.auxiliaryFanPct);

  // ── Motion / live stats ───────────────────────────────────────────────
  if ("curFeedratePct"      in obj) d.curFeedratePct     = asNum(obj.curFeedratePct);
  if ("curFlowratePct"      in obj) d.curFlowratePct     = asNum(obj.curFlowratePct);
  if ("curPosition"         in obj) d.curPosition        = String(obj.curPosition || "");
  if ("realTimeSpeed"       in obj) d.realTimeSpeed      = asF(obj.realTimeSpeed);
  if ("realTimeFlow"        in obj) d.realTimeFlow       = asF(obj.realTimeFlow);
  if ("pressureAdvance"     in obj) d.pressureAdvance    = asF(obj.pressureAdvance);
  if ("usedMaterialLength"  in obj) d.usedMaterialLength = asF(obj.usedMaterialLength);

  // ── Pause state ───────────────────────────────────────────────────────
  if ("pause"    in obj) d.isPaused = asNum(obj.pause)    === 1;
  if ("isPaused" in obj) d.isPaused = asNum(obj.isPaused) === 1; // FW alias

  // ── Errors (nested object) ────────────────────────────────────────────
  if (obj.err && typeof obj.err === "object") {
    d.errCode  = asNum(obj.err.errcode) ?? 0;
    d.errKey   = asNum(obj.err.key)     ?? 0;
    d.errValue = String(obj.err.value   || "");
  }

  // ── Hardware limits ───────────────────────────────────────────────────
  if ("maxNozzleTemp" in obj) d.maxNozzleTemp = asNum(obj.maxNozzleTemp);
  if ("maxBedTemp"    in obj) d.maxBedTemp    = asNum(obj.maxBedTemp);

  // ── File list (getGcodeFileInfo2 response) ────────────────────────────
  if ("retGcodeFileInfo2" in obj && Array.isArray(obj.retGcodeFileInfo2)) {
    d.fileList = [...obj.retGcodeFileInfo2].sort((a, b) => (b.create_time || 0) - (a.create_time || 0));
    d.fileListLoading = false;
  }
}

// ── rAF-coalesced re-renders ──────────────────────────────────────────────

let _creRafPending    = false; // data updates  → onGridJobsChange
let _creStatusPending = false; // status changes → onPrinterGridChange (separate to avoid coalescing with data RAF)
let _creStatusChanged = false;
// Bind hold-to-confirm on pause (1 s) and stop (2 s) after each DOM render.
function _creBindHoldBtns(printer) {
  const pauseBtn = document.querySelector("[data-cre-action='pause']");
  const stopBtn  = document.querySelector("[data-cre-action='stop']");
  if (pauseBtn) ctx.setupHoldToConfirm(pauseBtn, 1000, () => creActionPause(printer));
  if (stopBtn)  ctx.setupHoldToConfirm(stopBtn,  2000, () => creActionStop(printer));
}

function creNotifyChange(conn, statusChanged = false) {
  ctx.onPrinterData(conn.key);
  if (statusChanged) {
    if (!_creStatusPending) {
      _creStatusPending = true;
      requestAnimationFrame(() => {
        _creStatusPending = false;
        // Grid/table refresh — same pattern as other brands (cam guard lives in inventory.js)
        ctx.onPrinterGridChange();
        // Cam wall rebuild + forced-offline cleanup (onPrinterGridChange is no-op in cam mode)
        ctx.onPrinterStatusChange(conn.key, conn.status);
        // Surgical sidecard update — never rebuilds the whole panel, keeps camera alive
        const activePrinter = ctx.getActivePrinter();
        if (activePrinter && activePrinter.brand === "creality" && creKey(activePrinter) === conn.key) {
          const host = document.getElementById("creLive");
          if (host) { host.innerHTML = renderCrealityLiveInner(activePrinter); _creBindHoldBtns(activePrinter); }
          // Show/hide camera container without rebuilding it
          const camContainer = document.getElementById("creCamContainer");
          if (camContainer) camContainer.classList.toggle("cre-cam-hidden", conn.status !== "connected");
          // Stamp the <video>'s data-cre-ip so the per-IP stream can route to it —
          // the panel is NOT rebuilt on reconnect, so a card opened while offline
          // would otherwise never carry its IP and never receive the stream.
          const camVid = camContainer?.querySelector(".cre-cam-video");
          if (camVid && conn.ip) camVid.dataset.creIp = conn.ip;
          // Start/stop THIS printer's camera stream based on new status (per-IP, so
          // stopping one Creality never tears down the others' streams).
          if (conn.status === "connected" && conn.ip) ctx.creCamStart(conn.ip);
          else { const _ip = conn.ip || camVid?.dataset.creIp; if (_ip) ctx.creCamStop(_ip); }
        }
      });
    }
    return;
  }
  if (_creRafPending) return;
  _creRafPending = true;
  requestAnimationFrame(() => {
    _creRafPending = false;
    const activePrinter = ctx.getActivePrinter();
    const isSidecard = activePrinter && activePrinter.brand === "creality" && creKey(activePrinter) === conn.key;
    if (!isSidecard) { ctx.onGridJobsChange(); return; } // already inside RAF
    _creUpdateLive(activePrinter, conn);
    const logHost = document.getElementById("creLog");
    if (logHost) logHost.innerHTML = renderCreLogInner(activePrinter);
    if (_creFileSheetPrinterKey === conn.key) _creUpdateFileSheet(conn);
    _crePings.set(conn.key, { online: conn.status === "connected", lastChecked: Date.now() });
    creRefreshOnlineUI(conn.key);
  });
}

// ── Log helpers ───────────────────────────────────────────────────────────

const CRE_LOG_MAX = 100;

function creLogPush(conn, dir, raw) {
  if (conn.logPaused) return;
  if (!conn.log) conn.log = [];
  let summary = "";
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (obj?.method) summary = obj.method;
    else {
      const keys = Object.keys(obj).slice(0, 4);
      summary = keys.join(", ");
    }
  } catch { summary = "(non-json)"; }
  const ts = new Date().toLocaleTimeString([], { hour12: false });
  const rawStr = typeof raw === "string" ? raw : JSON.stringify(raw);
  conn.log.push({ dir, ts, summary, raw: rawStr });
  if (conn.log.length > CRE_LOG_MAX) conn.log.splice(0, conn.log.length - CRE_LOG_MAX);
}

// ── Live inner renderers ──────────────────────────────────────────────────

// Header buttons (Files + LED). Kept as its own renderer so the live panel can be
// updated block-by-block (see _creUpdateLive) instead of rebuilt wholesale.
function renderCreHead(conn) {
  if (conn.status !== "connected") return "";
  const skip = creSkipState(conn) ? ctx.esc(ctx.t("bblSkipRow")) : "";
  const ledOn  = conn.data.lightSw === 1;
  const ledTip = ctx.esc(ledOn
    ? (ctx.t("creLedOnTip")  || "Turn off LED")
    : (ctx.t("creLedOffTip") || "Turn on LED"));
  return `
    <div class="snap-head">
      <button type="button"
              class="cre-action-btn cre-action-btn--files"
              data-cre-open-files="1"
              title="${ctx.esc(ctx.t("creFilesTitle"))}">
        <span class="icon icon-folder icon-16"></span>
      </button>
      ${skip ? `<button type="button" class="cre-action-btn cre-action-btn--skip" data-cre-skip="1"
              aria-label="${skip}" data-acu-tip="${skip}">
        <span class="icon icon-skip-forward icon-16" aria-hidden="true"></span>
      </button>` : ""}
      <button type="button"
              class="cre-action-btn cre-action-btn--led${ledOn ? " cre-action-btn--led-on" : ""}"
              data-cre-action="led" title="${ledTip}">
        <span class="icon icon-bulb icon-16"></span>
      </button>
    </div>`;
}

// The control card is hidden while a job runs (motion would wreck it).
function _creIsPrinting(d) {
  const progressRaw = Math.max(d.printProgress || 0, d.dProgress || 0);
  const isFinished  = progressRaw >= 100 || d.state === 2;
  return !isFinished && (progressRaw > 0 || d.printLeftTime > 0
         || d.printJobTime > 0 || d.layer > 0 || d.isPaused);
}

export function renderCrealityLiveInner(p) {
  const conn = _creConns.get(creKey(p));
  if (!conn) return `
    <div class="snap-empty">
      <span class="icon icon-cloud icon-18"></span>
      <span>${ctx.esc(ctx.t("snapNoConnection"))}</span>
    </div>`;
  // Each card is wrapped in its own block so telemetry pushes can update only the
  // blocks that actually changed (see _creUpdateLive) — otherwise rebuilding the
  // whole panel mid-hover recreates the slot you're over and the hover-lift bounces.
  return `
    <div id="creJobBlock">${renderCreJobCard(p, conn)}</div>
    <div id="creHeadBlock">${_creHeadIfPrinting(conn)}</div>
    <div id="creCtrlBlock">${renderCreControlCard(p, conn)}</div>
    <div id="creTempBlock">${renderCreTempCard(conn)}</div>
    <div id="creFilBlock">${renderCreFilamentCard(p, conn)}</div>`;
}

// Files + light: in the control card's info column (Elegoo layout); on their own
// row only while printing, when the control card is hidden.
const _creHeadIfPrinting = conn =>
  conn?.status === "connected" && _creIsPrinting(conn.data) ? renderCreHead(conn) : "";

// Surgically refresh the live panel: replace a block's HTML only when it actually
// changed. This keeps the hovered filament slot / dragged fan slider intact across
// the ~1.5 s telemetry pushes (which only change the job/temp cards). Falls back to
// a full build if the block structure isn't present yet.
function _creUpdateLive(p, conn) {
  const host = document.getElementById("creLive");
  if (!host) return;
  if (!document.getElementById("creFilBlock")) {
    host.innerHTML = renderCrealityLiveInner(p);
    _creBindHoldBtns(p);
    return;
  }
  // Compare against the LAST GENERATED string stashed on the element — NOT
  // el.innerHTML (the DOM getter re-serializes markup, so it never byte-matches our
  // template and the block would rebuild every push, recreating the hovered slot).
  const upd = (id, html) => {
    const el = document.getElementById(id);
    if (!el || el._creHtml === html) return false;
    el.innerHTML = html; el._creHtml = html;
    return true;
  };
  upd("creHeadBlock", _creHeadIfPrinting(conn));
  const jobChanged = upd("creJobBlock", renderCreJobCard(p, conn));
  // Don't rebuild the temp card while a target is being typed inline.
  if (!document.querySelector("[data-cre-set-temp][data-editing='1']")) upd("creTempBlock", renderCreTempCard(conn));
  upd("creCtrlBlock", renderCreControlCard(p, conn));
  upd("creFilBlock",  renderCreFilamentCard(p, conn));
  if (jobChanged) _creBindHoldBtns(p);
}

// Immediate, single-source live refresh (used by inventory.js after a slot select /
// step change so it goes through the same per-block diff and seeds `_creHtml`).
export function creRefreshLive(p) {
  const conn = _creConns.get(creKey(p));
  if (conn) _creUpdateLive(p, conn);
}

export function renderCreLogInner(p) {
  const conn = _creConns.get(creKey(p));
  const log = conn?.log || [];
  if (!log.length) return `<div class="snap-log-empty">${ctx.esc(ctx.t("snapLogEmpty"))}</div>`;
  const rows = log.slice().reverse().map((e, i) => {
    let pretty = e.raw;
    try { pretty = JSON.stringify(JSON.parse(e.raw), null, 2); } catch {}
    const expanded = !!e.expanded;
    return `
      <div class="snap-log-row snap-log-row--${e.dir === "→" ? "out" : "in"}${expanded ? " snap-log-row--expanded" : ""}"
           data-log-idx="${log.length - 1 - i}">
        <button type="button" class="snap-log-row-head" data-row-toggle="1">
          <span class="snap-log-dir">${ctx.esc(e.dir)}</span>
          <span class="snap-log-ts">${ctx.esc(e.ts)}</span>
          <span class="snap-log-summary">${ctx.esc(e.summary)}</span>
          <span class="snap-log-row-chev icon icon-chevron-r icon-13"></span>
        </button>
        <div class="snap-log-detail"${expanded ? "" : " hidden"}>
          <button type="button" class="snap-log-detail-copy" data-copy="${ctx.esc(pretty)}" title="${ctx.esc(ctx.t("copyLabel"))}">
            <span class="icon icon-copy icon-13"></span>
            <span>${ctx.esc(ctx.t("copyLabel"))}</span>
          </button>
          <pre class="snap-log-detail-pre">${ctx.esc(pretty)}</pre>
        </div>
      </div>`;
  }).join("");
  return `<div class="snap-log">${rows}</div>`;
}

// ── Card renderers (copied from renderer/printers/creality/cards.js) ──────

function creStateLabel(state) {
  if (state === 1) return ctx.t("snapState_printing") || "Printing";
  if (state === 2) return ctx.t("snapState_complete")  || "Finished";
  return ctx.t("snapState_standby") || "Idle";
}

function renderCreJobCard(p, conn) {
  const d = conn.data;
  if (conn.status !== "connected") return "";
  const progressRaw = Math.max(d.printProgress || 0, d.dProgress || 0);
  const leftTime    = d.printLeftTime || 0;
  const jobTime     = d.printJobTime  || 0;
  const layer       = d.layer         || 0;
  const totalLayer  = d.totalLayer    || 0;
  const stateCode   = d.state ?? null;

  const hasLivePrintSignals = progressRaw > 0 || leftTime > 0 || jobTime > 0
                              || layer > 0
                              || (stateCode != null && stateCode !== 0);

  let fileName = String(d.printFileName || "").trim();
  if (!fileName && hasLivePrintSignals) fileName = String(d.lastHistoryFilename || "").trim();

  // No job: the card still shows, idle (printer picture, "No active print",
  // 0 %, Standby) — the same card Snapmaker keeps under its video.

  const isFinished = progressRaw >= 100 || stateCode === 2;
  const isPrinting = !isFinished && (progressRaw > 0 || leftTime > 0 || jobTime > 0 || layer > 0);
  const nozzle = d.nozzleTemp || 0, targetNozzle = d.nozzleTarget || 0;
  const bed    = d.bedTemp    || 0, targetBed    = d.bedTarget    || 0;
  const isHeating = !isFinished && !isPrinting
                    && ((targetNozzle > 0 && (targetNozzle - nozzle) > 5)
                       || (targetBed > 0 && (targetBed - bed) > 3));

  let stateLabel, jobStateCls;
  if (isFinished)      { stateLabel = ctx.t("snapState_complete"); jobStateCls = "complete"; }
  else if (isPrinting) { stateLabel = ctx.t("snapState_printing"); jobStateCls = "printing"; }
  else if (isHeating)  { stateLabel = ctx.t("snapStateHeating");   jobStateCls = "heating";  }
  else                 { stateLabel = ctx.t("snapState_standby");  jobStateCls = "standby";  }

  const codeParts = [];
  if (stateCode      != null) codeParts.push(`s:${stateCode}`);
  if (d.deviceState  != null) codeParts.push(`d:${d.deviceState}`);
  if (d.feedState    != null) codeParts.push(`f:${d.feedState}`);
  const codesText = codeParts.join(" · ");

  const progress = isFinished ? 100 : Math.min(100, Math.max(0, progressRaw));
  const bar      = jobBar(conn, jobStateCls, progress);

  let layerText = "";
  if (totalLayer > 0)      layerText = `${layer}/${totalLayer}`;
  else if (layer > 0)      layerText = progress >= 100 ? `${layer}/${layer}` : `${layer}/--`;

  const totalTime = leftTime + jobTime;
  const durationText = totalTime > 0 ? ctx.snapFmtDuration(totalTime) : "";
  const leftText     = leftTime  > 0 ? ctx.snapFmtDuration(leftTime)  : "";

  // Thumbnail: prefer the file's own pre-sliced thumbnail (reliable, file-specific).
  // Fall back to the live camera frame only during an active print.
  // current_print_image.png is a stale camera snapshot after print ends — do NOT
  // use it for finished jobs as it may show a different print entirely.
  let thumbUrl = null;
  if (fileName && Array.isArray(d.fileList)) {
    const match = d.fileList.find(f => f.name === fileName);
    if (match) thumbUrl = _creThumbUrl(conn, match);
  }
  if (!thumbUrl && isPrinting) {
    thumbUrl = `http://${conn.ip}/downloads/original/current_print_image.png`;
  }
  if (!thumbUrl) thumbUrl = ctx.printerImageUrlFor(p.brand, p.printerModelId)
                         || ctx.printerImageUrl(ctx.findPrinterModel(p.brand, "0")) || null;

  const nameLine = fileName
    ? `<div class="snap-job-name" title="${ctx.esc(fileName)}">${ctx.esc(fileName)}</div>`
    : `<div class="snap-job-name snap-job-name--idle">${ctx.esc(ctx.t("snapJobNoActive") || "—")}</div>`;

  return `
    <div class="snap-job snap-job--${ctx.esc(jobStateCls)}">
      <div class="snap-job-thumb"${thumbUrl
        ? ` style="background-image:url('${ctx.esc(thumbUrl)}')"` : ""}></div>
      <div class="snap-job-info">
        ${nameLine}
        <div class="snap-job-stats">
          <span class="snap-job-pct">${progress}%</span>
          <span class="snap-job-time">${ctx.SNAP_ICON_CLOCK}<span>${ctx.esc(durationText || "0m")}</span></span>
          ${leftText     ? `<span class="snap-job-time snap-job-time--left">${ctx.SNAP_ICON_CLOCK}<span>${ctx.esc(leftText)}</span></span>` : ""}
        </div>
        <div class="snap-job-bar">${jobBarFill(bar)}</div>
        <div class="snap-job-foot">
          <span class="snap-job-state snap-job-state--${ctx.esc(jobStateCls)}">${ctx.esc(stateLabel)}</span>
          ${layerText ? `<span class="snap-job-layers">${ctx.esc(layerText)}</span>` : ""}
          ${codesText ? `<span class="snap-job-codes">${ctx.esc(codesText)}</span>` : ""}
        </div>
        ${(isPrinting || d.isPaused) ? `
        <div class="cre-actions">
          <button type="button"
                  class="cre-action-btn cre-action-btn--pause"
                  data-cre-action="pause"
                  title="${ctx.esc(ctx.t(d.isPaused ? "creResume" : "crePause"))}">
            <span class="icon ${d.isPaused ? "icon-play" : "icon-pause"} icon-16"></span>
            <span class="hold-progress"></span>
          </button>
          <button type="button"
                  class="cre-action-btn cre-action-btn--stop"
                  data-cre-action="stop"
                  title="${ctx.esc(ctx.t("creStop"))}">
            <span class="icon icon-stop icon-14"></span>
            <span class="hold-progress"></span>
          </button>
        </div>` : ""}
      </div>
    </div>`;
}

function renderCreTempCard(conn) {
  const d = conn.data;
  const tempPills = [];
  const editTip = ctx.esc(ctx.t("snapTempEditTip") || "Click to set target temperature");
  const nozzles = Array.isArray(d.nozzles) ? d.nozzles : [];
  if (nozzles.length > 1) {
    // One pill per nozzle, like the Snapmaker U1. Only the nozzle in use stays editable: it is the
    // one the existing nozzle set-temperature action (M104 on the active tool) acts on.
    nozzles.forEach((n, i) => {
      const isActive = d.nozzleSelected != null && n.id === d.nozzleSelected;
      // The top-level nozzleTemp / targetNozzleTemp always describe the nozzle in use.
      const cur = typeof n.temp   === "number" ? n.temp   : (isActive ? d.nozzleTemp   : null);
      const tgt = typeof n.target === "number" ? n.target : (isActive ? d.nozzleTarget : null);
      const heating = tgt > 0 && cur != null && cur < tgt - 1;
      tempPills.push(`
      <div class="snap-temp${isActive ? " snap-temp--editable snap-temp--active" : ""}${heating ? " snap-temp--heating" : ""}"
           ${isActive ? 'data-cre-set-temp="nozzle" aria-label="' + editTip + '"' : ""}>
        <span class="snap-temp-label">E${i + 1}</span>
        ${ctx.SNAP_ICON_NOZZLE}
        <span class="snap-temp-val">${ctx.esc(ctx.snapFmtTempPair(cur, tgt))}</span>
      </div>`);
    });
  } else if (typeof d.nozzleTemp === "number") {
    const heating = d.nozzleTarget > 0 && d.nozzleTemp < d.nozzleTarget - 1;
    tempPills.push(`
      <div class="snap-temp snap-temp--editable${heating ? " snap-temp--heating" : ""}"
           data-cre-set-temp="nozzle" aria-label="${editTip}">
        ${ctx.SNAP_ICON_NOZZLE}
        <span class="snap-temp-val">${ctx.esc(ctx.snapFmtTempPair(d.nozzleTemp, d.nozzleTarget))}</span>
      </div>`);
  }
  if (typeof d.bedTemp === "number") {
    const heating = d.bedTarget > 0 && d.bedTemp < d.bedTarget - 1;
    tempPills.push(`
      <div class="snap-temp snap-temp--bed snap-temp--editable${heating ? " snap-temp--heating" : ""}"
           data-cre-set-temp="bed" aria-label="${editTip}">
        ${ctx.SNAP_ICON_BED}
        <span class="snap-temp-val">${ctx.esc(ctx.snapFmtTempPair(d.bedTemp, d.bedTarget))}</span>
      </div>`);
  }
  if (typeof d.chamberTemp === "number" && d.chamberTemp > 0) {
    const heating = d.chamberTarget > 0 && d.chamberTemp < d.chamberTarget - 1;
    tempPills.push(`
      <div class="snap-temp snap-temp--box snap-temp--editable${heating ? " snap-temp--heating" : ""}"
           data-cre-set-temp="chamber" aria-label="${editTip}">
        ${ctx.SNAP_ICON_CHAMBER}
        <span class="snap-temp-val">${ctx.esc(ctx.snapFmtTempPair(d.chamberTemp, d.chamberTarget))}</span>
      </div>`);
  }
  if (!tempPills.length) return "";
  return `
    <section class="snap-block">
      <h4 class="snap-block-title">${ctx.esc(ctx.t("snapTemperatureTitle"))}</h4>
      <div class="snap-temps">${tempPills.join("")}</div>
    </section>`;
}

// Parse the printer's "X:0.00 Y:220.00 Z:58.56" position string → {x,y,z}.
function creParsePos(s) {
  const m = String(s || "").match(/X:\s*(-?[\d.]+).*?Y:\s*(-?[\d.]+).*?Z:\s*(-?[\d.]+)/i);
  return m ? { x: m[1], y: m[2], z: m[3] } : null;
}
function creFmtPos(v) {
  const n = parseFloat(v);
  return isFinite(n) ? n.toFixed(1) : "—";
}

// Manual control card — jog pad, homing, extrude/retract, disable motors and
// part-cooling fan. Hidden while a print is active (motion would wreck the job;
// temperatures stay editable in the temp card above). Sends standard G-code via
// creGcode() → Moonraker. Reuses the Elegoo/Snapmaker `.elg-*` jog/fan CSS.
function renderCreControlCard(p, conn) {
  if (conn?.status !== "connected") return "";
  const d = conn.data;
  if (_creIsPrinting(d)) return "";

  const step    = conn._ctrlStep ?? 10;
  const spd      = Math.round(Number(d.curFeedratePct)) || 100;   // feedrate % (M220)
  const pos      = creParsePos(d.curPosition);
  // Fans present on this model — open-frame printers expose only the part fan
  // (see CRE_MULTI_FAN_MODEL_IDS). Labelled per key so order stays part/case/side.
  const fanLabels = {
    modelFanPct:     ctx.t("creFanPart"),
    caseFanPct:      ctx.t("creFanCase"),
    auxiliaryFanPct: ctx.t("creFanSide"),
  };
  const fanKeys = creFanKeysFor(p);
  // One fan CARD: toggle icon + label, then a [−] [pct] [+] stepper (±10%).
  // Same card layout/classes as the Snapmaker/Elegoo control widgets. Toggle +
  // step buttons are wired in inventory.js (→ creActionFan, which optimistically
  // updates conn.data and re-renders).
  const fanCol = (key, label) => {
    const pct = Math.max(0, Math.min(100, Math.round(d[key] ?? 0)));
    return `
        <div class="elg-fan-col">
          <div class="elg-fan-col-head">
            <button type="button" class="elg-fan-icon-btn${pct > 0 ? " elg-fan-icon-btn--on" : ""}"
                    data-cre-fan-toggle="${key}" aria-label="${ctx.esc(label)}">
              <span class="icon icon-fan icon-16" aria-hidden="true"></span>
            </button>
            <span class="elg-fan-col-label">${ctx.esc(label)}</span>
          </div>
          <div class="elg-fan-col-controls">
            <button type="button" class="elg-fan-step-btn" data-cre-fan-step="${key}" data-dist="-10" aria-label="Decrease">−</button>
            <span class="elg-fan-pct" data-cre-fan-pct="${key}">${pct}%</span>
            <button type="button" class="elg-fan-step-btn" data-cre-fan-step="${key}" data-dist="10" aria-label="Increase">+</button>
          </div>
        </div>`;
  };

  return `
    <section class="snap-block elg-ctrl">
      <h4 class="snap-block-title">${ctx.esc(ctx.t("creControlTitle"))}</h4>

      <div class="elg-jog-wrap">

        <!-- Z pill: Z↑ · home-Z · Z↓ -->
        <div class="elg-jog-z-pill">
          <button class="elg-jog-z-btn" data-cre-ctrl-jog="z" data-dist="${step}"  title="Z+${step}mm">Z↑</button>
          <button class="elg-jog-home-btn" data-cre-ctrl-home="Z" title="Home Z">
            <span class="icon icon-home elg-home-icon"></span>
          </button>
          <button class="elg-jog-z-btn" data-cre-ctrl-jog="z" data-dist="${-step}" title="Z−${step}mm">Z↓</button>
        </div>

        <!-- XY circle -->
        <div class="elg-jog-xy-circle">
          <button class="elg-jog-xy-btn elg-jog-xy-btn--n" data-cre-ctrl-jog="y" data-dist="${step}"  title="Y+${step}mm">Y+</button>
          <button class="elg-jog-xy-btn elg-jog-xy-btn--s" data-cre-ctrl-jog="y" data-dist="${-step}" title="Y−${step}mm">Y−</button>
          <button class="elg-jog-xy-btn elg-jog-xy-btn--w" data-cre-ctrl-jog="x" data-dist="${-step}" title="X−${step}mm">X−</button>
          <button class="elg-jog-xy-btn elg-jog-xy-btn--e" data-cre-ctrl-jog="x" data-dist="${step}"  title="X+${step}mm">X+</button>
          <button class="elg-jog-home-btn elg-jog-home-btn--xy" data-cre-ctrl-home="" title="Home all">
            <span class="icon icon-home elg-home-icon" aria-hidden="true"></span>
          </button>
          <div class="elg-jog-sector elg-jog-sector--n" aria-hidden="true"></div>
          <div class="elg-jog-sector elg-jog-sector--s" aria-hidden="true"></div>
          <div class="elg-jog-sector elg-jog-sector--w" aria-hidden="true"></div>
          <div class="elg-jog-sector elg-jog-sector--e" aria-hidden="true"></div>
        </div>

        <!-- Right pill: Home Y · Home X -->
        <div class="elg-jog-right-pill">
          <button class="elg-jog-home-btn" data-cre-ctrl-home="Y" title="Home Y">
            <span class="elg-jog-home-axis">Y</span>
            <span class="icon icon-home elg-home-icon" aria-hidden="true"></span>
          </button>
          <button class="elg-jog-home-btn" data-cre-ctrl-home="X" title="Home X">
            <span class="elg-jog-home-axis">X</span>
            <span class="icon icon-home elg-home-icon" aria-hidden="true"></span>
          </button>
        </div>

        <!-- Info column: disable motors (M84) + files + light, position, step,
             speed (Elegoo layout) -->
        <div class="elg-jog-info-col">
          <div class="elg-ctrl-actions">
            <button type="button" class="cre-action-btn cre-action-btn--motors elg-ctrl-action" data-cre-ctrl-disable
                    data-acu-tip="${ctx.esc(ctx.t("creDisableMotors"))}" aria-label="${ctx.esc(ctx.t("creDisableMotors"))}">
              <span class="icon icon-disable-motor icon-16" aria-hidden="true"></span>
            </button>
            <button type="button" class="cre-action-btn cre-action-btn--files elg-ctrl-action"
                    data-cre-open-files="1" aria-label="${ctx.esc(ctx.t("creFilesTitle"))}">
              <span class="icon icon-folder icon-16"></span>
            </button>
            <button type="button" class="cre-action-btn cre-action-btn--led elg-ctrl-action${d.lightSw === 1 ? " cre-action-btn--led-on" : ""}"
                    data-cre-action="led" aria-label="${ctx.esc(d.lightSw === 1 ? (ctx.t("creLedOnTip") || "Turn off LED") : (ctx.t("creLedOffTip") || "Turn on LED"))}">
              <span class="icon icon-bulb icon-16"></span>
            </button>
          </div>
          <div class="snap-ctrl-pos">
            <span>X:<b>${ctx.esc(creFmtPos(pos?.x))}</b></span>
            <span>Y:<b>${ctx.esc(creFmtPos(pos?.y))}</b></span>
            <span>Z:<b>${ctx.esc(creFmtPos(pos?.z))}</b></span>
          </div>
          <div class="elg-ctrl-speed-row">
            <span class="elg-ctrl-speed-label" title="${ctx.esc(ctx.t("elgCtrlStep") || "Step")}"><span class="icon icon-step icon-14"></span></span>
            <select class="elg-ctrl-speed-select" data-cre-ctrl-step="1">
              ${[0.1, 1, 10, 30].map(s => `
                <option value="${s}"${s === step ? " selected" : ""}>${s} mm</option>`).join("")}
            </select>
          </div>
          <div class="elg-ctrl-speed-row">
            <span class="elg-ctrl-speed-label" title="${ctx.esc(ctx.t("snapCtrlSpeed") || "Speed")}"><span class="icon icon-speed icon-14"></span></span>
            <select class="elg-ctrl-speed-select" data-cre-ctrl-speed="1">
              ${[25, 50, 75, 100, 125, 150, 200].map(s => `<option value="${s}"${s === spd ? " selected" : ""}>${s}%</option>`).join("")}
            </select>
          </div>
        </div>

      </div>

      <!-- Fans — part cooling always; case + side only on enclosed K-series
           (creFanKeysFor). Live % from the connect snapshot, updated optimistically
           on change. Case + side override the chamber-temp auto control. -->
      <div class="elg-fan-section">
        <div class="elg-fan-cols">
          ${fanKeys.map(key => fanCol(key, fanLabels[key])).join("")}
        </div>
      </div>

    </section>`;
}

/* Creality broadcasts a colour as bare hex with NO leading '#', and sometimes
   with a stray leading '0' making it seven characters ("0FF5722"). Neither form
   is a CSS colour, so it has to be normalised before it reaches any stylesheet.
   Module-scope on purpose: this used to live inside renderCreFilamentCard, so
   the panel painted its swatches correctly while getSlots/getUnits — written
   later — published the RAW value and every CFS slot on the printer board came
   out grey. One parser, every consumer. */
function parseCreHex(s) {
  let h = String(s || "").trim().replace(/^#/, "");
  if (h.length === 7 && h[0] === "0") h = h.slice(1);
  return h.length === 6 ? `#${h}` : null;
}

function renderCreFilamentCard(p, conn) {
  const d = conn.data;
  if (conn.status !== "connected") return "";

  const raw      = d.boxsInfoRaw;
  const boxsInfo = raw?.boxsInfo;
  const mbox     = Array.isArray(boxsInfo?.materialBoxs) ? boxsInfo.materialBoxs : [];

  let extSlot = null;
  const moduleEntries = [];

  for (const e of mbox) {
    if (!e || typeof e !== "object") continue;
    const id   = e.id;
    const type = e.type;
    const mats = Array.isArray(e.materials) ? e.materials : [];
    if (id === 0 && mats.length > 0) {
      const m0 = mats[0];
      extSlot = {
        color:  parseCreHex(m0.color),
        type:   String(m0.type   || ""),
        vendor: String(m0.vendor || ""),
        state:  m0.state ?? 0
      };
    } else if (type === 0 || (creIsRackOnly(conn.modelId) && Number(id) !== 0 && mats.length > 0)) {
      // type 0 = CFS module. On the K3 (CFS Nano) and the i8 (CFS-lite rack) the box may report
      // another type value (not seen on a real machine), so any numbered box that holds slots counts.
      moduleEntries.push(e);
    }
  }
  moduleEntries.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));

  // Build rows: row 1 = EXT + CFS module 1 slots together,
  //             row N = CFS module N slots (for N ≥ 2)
  const rows = [];

  // The slot the printer itself reports as selected (boxsInfo materials[].selected===1)
  // is the default highlight until the user picks one (conn._selFil overrides it).
  let printerSelKey = null;
  for (const e of mbox) {
    const mats = Array.isArray(e?.materials) ? e.materials : [];
    for (let i = 0; i < mats.length; i++) {
      if (mats[i]?.selected === 1) { printerSelKey = `${Number(e.id) || 0}:${i}`; break; }
    }
    if (printerSelKey) break;
  }
  // Follow the printer's loaded slot: if it changed (after a feed here OR a feed from
  // the printer screen), drop any manual override so the highlight re-syncs to reality.
  if (conn._lastPrinterSel !== printerSelKey) {
    conn._selFil = null;
    conn._lastPrinterSel = printerSelKey;
  }
  const selKey = conn._selFil ?? printerSelKey;

  // Per-slot `state`: 0 = empty, ≥1 = filament present, 2 = RFID tag read (locked).
  // Selectable = any slot with filament (the feed/unload context). The pencil edits
  // the slot — hidden when RFID-locked (the tag defines it). A blue ring marks the
  // current selection. Three square looks: coloured = identified, "?" = present but
  // unidentified, empty = no filament.
  const makeSlot = (label, color, fg, typeLbl, vendor, state, boxId, slotIdx) => {
    const key         = `${boxId}:${slotIdx}`;
    const hasFilament = state !== 0;
    const rfidLocked  = state === 2;
    const unknown     = hasFilament && !color;
    const isSel       = hasFilament && selKey === key;
    const squareCls   = color ? "" : (unknown ? " snap-fil-square--unknown" : " snap-fil-square--empty");
    const mainLbl     = unknown ? "?" : typeLbl;
    const photo       = ctx.slotBay?.(p, { boxId, slotId: slotIdx }) || "";   // the spool linked here (#186)
    return `
    <div class="snap-fil${hasFilament ? " snap-fil--selectable" : ""}${isSel ? " snap-fil--checked" : ""}"
         ${hasFilament ? 'data-cre-fil-select="1"' : ""}
         data-box-id="${boxId}"
         data-slot-idx="${slotIdx}">
      <div class="snap-fil-tag">${ctx.esc(label)}</div>
      <div class="snap-fil-square${squareCls}"
           style="${color ? `background:${ctx.esc(color)};color:${ctx.esc(fg)};border-color:${ctx.esc(color)};` : ""}">
        ${photo}<span class="snap-fil-main">${ctx.esc(mainLbl)}</span>
      </div>
      <div class="snap-fil-meta">
        ${rfidLocked ? "" : `<button type="button" class="snap-fil-edit-btn" data-cre-fil-edit="1"
                title="${ctx.esc(ctx.t("creFilEdit"))}" aria-label="${ctx.esc(ctx.t("creFilEdit"))}">
          <span class="icon icon-edit icon-13" aria-hidden="true"></span>
        </button>`}
        ${vendor ? `<div class="snap-fil-vendor">${ctx.esc(vendor)}</div>` : ""}
      </div>
    </div>`;
  };

  // Row 1: EXT + first CFS module slots (or just EXT if no CFS)
  {
    const row1 = [];
    // EXT (none on the K3 or the SparkX i8)
    if (creHasExternalSpool(p)) {
      const color = extSlot?.color ?? null;
      const fg    = color ? ctx.snapTextColor(color) : "var(--text)";
      row1.push(makeSlot("Ext.", color, fg, extSlot?.type || "—", extSlot?.vendor || "", extSlot?.state ?? 0, 0, 0));
    }
    // First CFS module
    if (moduleEntries.length > 0) {
      const e    = moduleEntries[0];
      const boxId = Number(e.id) || 1;
      const mats  = Array.isArray(e.materials) ? e.materials : [];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m || typeof m !== "object") continue;
        const color = parseCreHex(m.color);
        const fg    = color ? ctx.snapTextColor(color) : "var(--text)";
        row1.push(makeSlot(`${boxId}${String.fromCharCode(65 + i)}`, color, fg,
          String(m.type || "—"), String(m.vendor || ""), m.state ?? 0, boxId, i));
      }
    }
    rows.push(`<div class="cre-fil-row">${row1.join("")}</div>`);
  }

  // Additional rows: one per extra CFS module (module index ≥ 1).
  // A hidden spacer occupies the EXT column so 2A aligns under 1A, etc.
  const extSpacer = creHasExternalSpool(p) ? `<div class="snap-fil cre-fil-spacer" aria-hidden="true"></div>` : "";
  for (let mi = 1; mi < moduleEntries.length; mi++) {
    const e      = moduleEntries[mi];
    const boxId  = Number(e.id) || (mi + 1);
    const mats   = Array.isArray(e.materials) ? e.materials : [];
    const slotHtml = [];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || typeof m !== "object") continue;
      const color = parseCreHex(m.color);
      const fg    = color ? ctx.snapTextColor(color) : "var(--text)";
      slotHtml.push(makeSlot(`${boxId}${String.fromCharCode(65 + i)}`, color, fg,
        String(m.type || "—"), String(m.vendor || ""), m.state ?? 0, boxId, i));
    }
    if (slotHtml.length) {
      rows.push(`<div class="cre-fil-row">${extSpacer}${slotHtml.join("")}</div>`);
    }
  }

  // Feed / Unload controls for the selected slot, shown inline on the "Filament"
  // title row. CFS slots only (boxId ≥ 1); box 0 = external extruder, different path.
  let feedControls = "";
  if (selKey) {
    const [bId, sIdx] = selKey.split(":").map(Number);
    if (bId >= 1) {
      const label = `${bId}${String.fromCharCode(65 + sIdx)}`;
      feedControls = `
        <div class="cre-fil-feed">
          <span class="cre-fil-feed-sel">${ctx.esc(ctx.t("creFilSelected"))} <b>${ctx.esc(label)}</b></span>
          <button type="button" class="cre-fil-feed-btn cre-fil-feed-btn--in"
                  data-cre-feed data-box-id="${bId}" data-mat-id="${sIdx}">${ctx.esc(ctx.t("creFeed"))}</button>
          <button type="button" class="cre-fil-feed-btn cre-fil-feed-btn--out"
                  data-cre-unload data-box-id="${bId}" data-mat-id="${sIdx}">${ctx.esc(ctx.t("creUnload"))}</button>
        </div>`;
    }
  }
  return `
    <section class="snap-block">
      <div class="cre-fil-head">
        <h4 class="snap-block-title">${ctx.esc(ctx.t("snapFilamentTitle"))}</h4>
        ${feedControls}
      </div>
      <div class="cre-fil-rows">${rows.join("")}</div>
    </section>`;
}

// ── Filament editor ───────────────────────────────────────────────────────

const CRE_FIL_VENDOR_MATERIALS = {
  "Generic":  ["PLA", "PLA+", "PLA High Speed", "PETG", "ABS", "TPU", "ASA", "PA", "PC", "HIPS", "PVA"],
  "Creality": ["PLA", "PLA+", "PLA High Speed", "PETG", "ABS", "TPU", "ASA", "PA", "Hyper PLA"],
  "Hyper":    ["PLA", "PETG", "ABS"],
};
const CRE_FIL_BRANDS   = Object.keys(CRE_FIL_VENDOR_MATERIALS);

// "Hyper PLA" is Creality's marketing name for PLA High Speed — map it for DB lookup
const CRE_LABEL_ALIAS = { "Hyper PLA": "PLA High Speed" };

// Lookup Creality material metadata from state.db.material (data/id_material.json).
// Returns { rfid, minTemp, maxTemp, pressure } — safe defaults if label not found.
function creGetMaterialMeta(label) {
  const resolved = CRE_LABEL_ALIAS[label] ?? label;
  const mats = ctx.getState().db?.material ?? [];
  const m = mats.find(m => m.label === resolved) ?? null;
  // `record` travels with the numbers: the family sent as `type` is derived
  // from it (material_type + filled_type), not from the label.
  if (!m?.metadata?.crealityID) return { record: m, rfid: "0", minTemp: 190, maxTemp: 240, pressure: 0.04 };
  return {
    record:   m,
    rfid:     String(m.metadata.crealityID),
    minTemp:  m.recommended?.nozzleTempMin ?? 190,
    maxTemp:  m.recommended?.nozzleTempMax ?? 240,
    pressure: m.metadata.crealityPressureAdvance ?? 0.04,
  };
}
const CRE_FIL_PRIORITY = ["PLA", "PETG", "ABS", "TPU"];

function creSortMaterials(list) {
  const used = new Set();
  const priority = [];
  for (const p of CRE_FIL_PRIORITY) {
    const idx = list.findIndex((m, i) => !used.has(i) && m.toUpperCase() === p);
    if (idx >= 0) { priority.push(list[idx]); used.add(idx); }
  }
  const rest = list.filter((_, i) => !used.has(i))
                   .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return [...priority, ...rest];
}

let _creFilEdit = null;
let _creSelectedBrand    = "";
let _creSelectedMaterial = "";

function creFilRenderVendorList(selected) {
  return CRE_FIL_BRANDS.map(v => {
    const isSel = v.toLowerCase() === (selected || "").toLowerCase();
    return `<button type="button" class="sfe-fil-row${isSel ? " is-selected" : ""}" data-val="${ctx.esc(v)}">${ctx.esc(v)}</button>`;
  }).join("");
}

function creFilRenderMaterialList(vendor, selectedMat) {
  const list = CRE_FIL_VENDOR_MATERIALS[vendor] ?? CRE_FIL_VENDOR_MATERIALS["Generic"];
  return creSortMaterials(list).map(m => {
    const isSel = m.toLowerCase() === (selectedMat || "").toLowerCase();
    return `<button type="button" class="sfe-fil-row${isSel ? " is-selected" : ""}" data-val="${ctx.esc(m)}">
              <span class="sfe-fil-row-text">${ctx.esc(m)}</span>
              ${isSel ? `<span class="sfe-fil-row-check">✓</span>` : ""}
            </button>`;
  }).join("");
}

function creRenderColorGrid(currentColor) {
  const grid = document.getElementById("creColorGrid");
  if (!grid) return;
  const cur = (currentColor || "").toLowerCase();
  const presetCells = ctx.SNAP_FIL_COLOR_PRESETS.map(c => {
    const isSel = c.toLowerCase() === cur;
    return `<button type="button" class="sfe-color-cell${isSel ? " is-selected" : ""}"
                    data-color="${ctx.esc(c)}"
                    style="background:${ctx.esc(c)}"
                    title="${ctx.esc(c)}"></button>`;
  }).join("");
  const safeColor = /^#[0-9a-f]{6}$/i.test(currentColor) ? currentColor : "#888888";
  const customCell = `
    <div class="sfe-color-cell sfe-color-cell--custom" id="creColorCustomBtn"
         style="background:${ctx.esc(safeColor)}"
         title="${ctx.esc(ctx.t("snapFilEditCustomColor") || "Custom")}">
      <span class="icon icon-edit icon-13"></span>
      <input type="color" class="sfe-color-cell-native" id="creColorPickerInline"
             value="${ctx.esc(safeColor)}" aria-label="Custom color"/>
    </div>`;
  grid.innerHTML = presetCells + customCell;
}

function creOpenFilamentSheet()  { document.getElementById("creFilamentSheet")?.classList.add("open");    document.getElementById("creFilamentSheet")?.setAttribute("aria-hidden", "false"); }
function creCloseFilamentSheet() { document.getElementById("creFilamentSheet")?.classList.remove("open"); document.getElementById("creFilamentSheet")?.setAttribute("aria-hidden", "true");  }
function creOpenColorSheet()     { document.getElementById("creColorSheet")?.classList.add("open");       document.getElementById("creColorSheet")?.setAttribute("aria-hidden", "false");    }
function creCloseColorSheet()    { document.getElementById("creColorSheet")?.classList.remove("open");    document.getElementById("creColorSheet")?.setAttribute("aria-hidden", "true");     }

function creUpdateSummary() {
  const v = _creSelectedBrand || "—";
  const m = _creSelectedMaterial || "—";
  const valEl = document.getElementById("creFilSummaryVal");
  if (valEl) valEl.textContent = `${v} ${m}`;
  const dot = document.getElementById("creColorSummaryDot");
  if (dot) dot.style.background = document.getElementById("creColorInput")?.value || "#888";
}

export function openCreFilamentEdit(printer, boxId, slotIndex) {
  const conn = _creConns.get(creKey(printer));

  // Find the slot's current data for pre-fill
  const mbox = conn?.data?.boxsInfoRaw?.boxsInfo?.materialBoxs ?? [];
  let slotData = null;
  for (const box of mbox) {
    if (Number(box.id) === boxId) {
      slotData = (Array.isArray(box.materials) ? box.materials : [])[slotIndex] ?? null;
      break;
    }
  }

  _creFilEdit = { printer, boxId, slotIndex, conn, key: creKey(printer) };
  _creSelectedBrand    = slotData?.vendor || "Generic";
  _creSelectedMaterial = slotData?.type   || "PLA";

  const rawColor = slotData?.color ?? "#FF5722";
  // Creality sends color as #0rrggbb (8 chars, ARGB with alpha=0) — strip the 0 for the picker
  let colorVal = "#FF5722";
  if (/^#0[0-9a-f]{6}$/i.test(rawColor))      colorVal = "#" + rawColor.slice(2); // #0rrggbb → #rrggbb
  else if (/^#[0-9a-f]{6}$/i.test(rawColor))  colorVal = rawColor;
  const colorInp   = document.getElementById("creColorInput");
  if (colorInp) colorInp.value = colorVal;

  document.getElementById("creFilEditSub").textContent = "";
  document.getElementById("creError").hidden = true;

  // Colour grid
  creRenderColorGrid(colorVal);

  // Vendor / material lists
  const vendorMatch = CRE_FIL_BRANDS.find(b => b.toLowerCase() === _creSelectedBrand.toLowerCase())
                   || CRE_FIL_BRANDS[0];
  _creSelectedBrand = vendorMatch;
  const vl = document.getElementById("creVendorList");   if (vl) vl.innerHTML = creFilRenderVendorList(vendorMatch);
  const ml = document.getElementById("creMaterialList"); if (ml) ml.innerHTML = creFilRenderMaterialList(_creSelectedBrand, _creSelectedMaterial);

  creCloseFilamentSheet();
  creCloseColorSheet();
  creUpdateSummary();

  document.getElementById("creFilEditSheet").classList.add("open");
  document.getElementById("creFilEditSheet").setAttribute("aria-hidden", "false");
  document.getElementById("creFilEditBackdrop").classList.add("open");
}

export function closeCreFilamentEdit() {
  document.getElementById("creFilEditSheet")?.classList.remove("open");
  document.getElementById("creFilEditSheet")?.setAttribute("aria-hidden", "true");
  document.getElementById("creFilEditBackdrop")?.classList.remove("open");
  creCloseFilamentSheet();
  creCloseColorSheet();
  _creFilEdit = null;
}

// ── DOM event wiring ──────────────────────────────────────────────────────
document.getElementById("creFilEditClose")?.addEventListener("click", closeCreFilamentEdit);
document.getElementById("creFilEditBackdrop")?.addEventListener("click", closeCreFilamentEdit);

document.getElementById("creOpenFilament")?.addEventListener("click", () => {
  creOpenFilamentSheet();
  setTimeout(() => {
    const sel = document.getElementById("creVendorList")?.querySelector(".is-selected");
    if (sel) sel.scrollIntoView({ block: "center", behavior: "auto" });
  }, 0);
});
document.getElementById("creOpenColor")?.addEventListener("click", creOpenColorSheet);
document.getElementById("creColorBack")?.addEventListener("click",    () => { creUpdateSummary(); creCloseColorSheet();    });
document.getElementById("creColorClose")?.addEventListener("click",   () => { creUpdateSummary(); creCloseColorSheet();    });
document.getElementById("creFilamentBack")?.addEventListener("click",  () => { creUpdateSummary(); creCloseFilamentSheet(); });
document.getElementById("creFilamentClose")?.addEventListener("click", () => { creUpdateSummary(); creCloseFilamentSheet(); });

document.getElementById("creVendorList")?.addEventListener("click", e => {
  const row = e.target.closest(".sfe-fil-row");
  if (!row) return;
  _creSelectedBrand = row.dataset.val || "";
  document.getElementById("creVendorList").querySelectorAll(".sfe-fil-row").forEach(r =>
    r.classList.toggle("is-selected", r === row));
  const ml = document.getElementById("creMaterialList");
  if (ml) ml.innerHTML = creFilRenderMaterialList(_creSelectedBrand, _creSelectedMaterial);
});
document.getElementById("creMaterialList")?.addEventListener("click", e => {
  const row = e.target.closest(".sfe-fil-row");
  if (!row) return;
  _creSelectedMaterial = row.dataset.val || "";
  document.getElementById("creMaterialList").innerHTML = creFilRenderMaterialList(_creSelectedBrand, _creSelectedMaterial);
  setTimeout(() => { creUpdateSummary(); creCloseFilamentSheet(); }, 180);
});

// Color grid — preset click
document.getElementById("creColorGrid")?.addEventListener("click", e => {
  if (e.target.closest("#creColorPickerInline")) return;
  const cell = e.target.closest(".sfe-color-cell:not(.sfe-color-cell--custom)");
  if (!cell?.dataset.color) return;
  document.getElementById("creColorInput").value = cell.dataset.color;
  creRenderColorGrid(cell.dataset.color);
  setTimeout(() => { creUpdateSummary(); creCloseColorSheet(); }, 150);
});
// Custom colour — live drag
document.getElementById("creColorGrid")?.addEventListener("input", e => {
  if (!e.target.matches?.("#creColorPickerInline")) return;
  document.getElementById("creColorInput").value = e.target.value;
  const wrap = e.target.closest(".sfe-color-cell--custom");
  if (wrap) wrap.style.background = e.target.value;
});
// Custom colour — final commit
document.getElementById("creColorGrid")?.addEventListener("change", e => {
  if (!e.target.matches?.("#creColorPickerInline")) return;
  const c = e.target.value;
  document.getElementById("creColorInput").value = c;
  creRenderColorGrid(c);
  setTimeout(() => { creUpdateSummary(); creCloseColorSheet(); }, 100);
});

// Save button — sends modifyMaterial via WebSocket (format from Dart app)
document.getElementById("creFilEditSave")?.addEventListener("click", async () => {
  if (!_creFilEdit) return;
  const { conn, boxId, slotIndex, printer } = _creFilEdit;
  const errEl = document.getElementById("creError");
  errEl.hidden = true;

  const colorPicker = document.getElementById("creColorInput")?.value || "#FF5722";
  const type        = _creSelectedMaterial || "PLA";
  const vendor      = _creSelectedBrand    || "Generic";
  const meta        = creGetMaterialMeta(type);

  // Creality color format: #0rrggbb (ARGB, alpha byte = 0)
  const colorHex = "#0" + colorPicker.replace("#", "").toLowerCase();

  // `type` / `vendor` / `name` / `rfid` are NOT composed from the picker's
  // label: the firmware wants the material FAMILY as `type`, and keeps `rfid`
  // only for a vendor + type + name that exists in its own library. Sending
  // "PLA High Speed" as type and "Generic PLA High Speed" as name, as this
  // used to, matched nothing — so the rfid was always reset to "0".
  const mat = resolveCrealityMaterial({
    vendor, label: type, dbRecord: meta.record, library: conn?.data?.materialLibrary,
  });

  // Built by buildModifyMaterialFrame, NOT JSON.stringify: the firmware keeps
  // minTemp / maxTemp only when they are written with a decimal point (215.0
  // kept, 215 read back as 0), and JSON.stringify cannot write 190 as 190.0.
  // See material-frame.js for the measurement.
  const cmd = buildModifyMaterialFrame({
    id:         slotIndex,
    boxId:      boxId,
    rfid:       mat.rfid,
    type:       mat.type,
    vendor:     mat.vendor,
    name:       mat.name,
    color:      colorHex,
    minTemp:    meta.minTemp,
    maxTemp:    meta.maxTemp,
    pressure:   meta.pressure,
    selected:   1,
    percent:    100,
    editStatus: 1,
    state:      1,
  });

  const btn = document.getElementById("creFilEditSave");
  btn.classList.add("loading"); btn.disabled = true;
  try {
    if (!conn?.ws || conn.ws.readyState !== WebSocket.OPEN) throw new Error("ws not open");
    creLogPush(conn, "→", cmd);
    conn.ws.send(cmd);
    questBump("slotAssign", 1, printer);
    closeCreFilamentEdit();
  } catch (err) {
    console.warn("[cre] filament edit send failed:", err?.message);
    errEl.textContent = ctx.t("snapFilEditError") || "Error sending to printer";
    errEl.hidden = false;
  } finally {
    btn.classList.remove("loading"); btn.disabled = false;
  }
});

// ── Self-registration ─────────────────────────────────────────────────────

/* ── Feed slots, normalised ───────────────────────────────────────────────
   What the machine is holding, in the ONE shape the rest of the app reads:
   `[{ key, label, color, material, vendor, empty }]`. Every brand keeps its
   own wire format — an AMS tray, a CFS material, an ACE slot and a tool-changer
   nozzle are all different objects — and until now each one was unpacked inline,
   inside the markup of its own filament card. That made the slots impossible to
   show anywhere else without copying the unpacking with it.
   Empty while disconnected: these describe what is loaded RIGHT NOW. */
export function creGetSlots(printer) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== 'connected') return [];
  const hasExt = creHasExternalSpool(printer);
  const boxes = (conn.data?.boxsInfoRaw?.boxsInfo?.materialBoxs || []).filter(b => hasExt || (b?.id ?? 0) !== 0);
  const out = [];
  boxes.forEach(b => {
    (b?.materials || []).forEach((m, i) => {
      out.push({
        key: `${b?.id ?? 0}:${i}`,
        // Box 0 is the external tray; the CFS units number from 1.
        label: (b?.id === 0 || b?.id == null) ? 'Ext.' : `${b.id}${'ABCD'[i] || i + 1}`,
        color: parseCreHex(m?.color),
        material: m?.type || null,
        vendor: m?.vendor || null,
        empty: !m?.state || (!m?.color && !m?.type),
      });
    });
  });
  return out;
}


/* ── Storage units ──────────────────────────────────────────────────────── */
export function creGetUnits(printer) {
  const conn = _creConns.get(creKey(printer));
  if (!conn || conn.status !== 'connected') return [];
  const hasExt = creHasExternalSpool(printer);
  const boxes = (conn.data?.boxsInfoRaw?.boxsInfo?.materialBoxs || []).filter(b => hasExt || (b?.id ?? 0) !== 0);
  // Box 0 is the external tray (none on the K3 or the SparkX i8); the CFS units number from 1.
  return boxes.map((b, bi) => {
    const mats = b?.materials || [];
    const boxId = b?.id ?? bi;
    const isExt = boxId === 0;
    return {
      kind: isExt ? 'ext' : 'cfs',
      index: isExt ? 0 : Math.max(0, boxId - 1),
      label: '', hwId: boxId != null ? String(boxId) : null,
      rows: 1, cols: mats.length || 1,
      // The air in the CFS; the external tray has no sensor.
      climate: isExt ? [] : [{ temp: Number(b?.temp) || null, humidity: Number(b?.humidity) || null }],
      slots: mats.map((m, i) => ({
        index: i,
        label: isExt ? 'Ext.' : `${boxId}${'ABCD'[i] || i + 1}`,
        hw: { boxId, slotId: i },
        color: parseCreHex(m?.color),
        material: m?.type || null,
        vendor: m?.vendor || null,
        empty: !m?.state || (!m?.color && !m?.type),
      })),
    };
  });
}


/* ── Temperature, for the board ───────────────────────────────────────────
   The machine's own temperature card, rendered as-is. Reusing it rather than
   normalising into a seventh shape is deliberate: the pills already carry the
   current/target pair, the heating state and the active-tool highlight, and a
   parallel version would drift from the panel the first time either changed.
   Read-only on the board — the setpoint editors are the panel's. */
export function creGetTempHtml(printer) {
  const conn = _creConns.get(creKey(printer));
  return (conn && conn.status === 'connected') ? renderCreTempCard(conn) : "";
}

/* #186 — the spool the owner just linked to a bay, told to the machine the way
   this brand's own filament sheet tells it: same command, same fields. `hw` is
   the bay as the record keys it, `fil` what the spool says of itself, completed by the
   material list (printers/filament.js). Resolves to { ok, error }. */
export async function creWriteSlotFilament(printer, hw, fil) {
  const conn = _creConns.get(creKey(printer));
  if (!conn?.ws || conn.ws.readyState !== WebSocket.OPEN) return { ok: false, error: "offline" };
  const meta = creGetMaterialMeta(fil.label);
  const mat = resolveCrealityMaterial({
    vendor: fil.vendor, label: fil.label, dbRecord: meta.record, library: conn.data?.materialLibrary,
    spoolId: fil.crealityID, spoolOwn: fil.crealityOwn,
  });
  const cmd = buildModifyMaterialFrame({
    id: Number(hw.slotId), boxId: Number(hw.boxId),
    rfid: mat.rfid, type: mat.type, vendor: mat.vendor, name: mat.name,
    color: "#0" + fil.color.replace("#", "").toLowerCase().slice(0, 6),   // #0rrggbb
    minTemp: fil.tempMin, maxTemp: fil.tempMax, pressure: fil.crealityPressure ?? meta.pressure,
    selected: 1, percent: 100, editStatus: 1, state: 1,
  });
  try {
    creLogPush(conn, "→", cmd);
    conn.ws.send(cmd);
  } catch (e) { return { ok: false, error: e?.message || "send-failed" }; }
  questBump("slotAssign", 1, printer);
  return { ok: true };
}

registerBrand('creality', {
  /* Pause / resume / stop THIS printer, named explicitly. The panel's own
     buttons reach the same code through `_activePrinter` — the machine whose
     panel is open — which is right there and wrong anywhere else: the board
     shows every machine at once, so a card has to say which one it means. */
  controlJob: (p, a) => (a === 'stop' ? creActionStop(p) : creActionPause(p)),
  getTempHtml:          creGetTempHtml,
  // What the menu bar monitor reads and may do (docs/MONITOR.md, printers/status.js).
  getTemps: p => {
    const d = _creConns.get(creKey(p))?.data || {};
    const many = Array.isArray(d.nozzles) && d.nozzles.length > 1;
    return {
      nozzles: many ? d.nozzles.map((n, i) => {
        const on = d.nozzleSelected != null && n.id === d.nozzleSelected;
        return [n.temp ?? (on ? d.nozzleTemp : null), n.target ?? (on ? d.nozzleTarget : null), `E${i + 1}`, on];
      }) : [[d.nozzleTemp, d.nozzleTarget]],
      bed: [d.bedTemp, d.bedTarget], chamber: d.chamberTemp > 0 ? [d.chamberTemp, d.chamberTarget] : null,
    };
  },
  getLight: p => { const v = _creConns.get(creKey(p))?.data?.lightSw; return v == null ? null : v === 1; },
  setLight: (p, on) => { if ((_creConns.get(creKey(p))?.data?.lightSw === 1) !== on) creActionLed(p); },
  // Only the models whose mjpg-streamer answers; a WebRTC-only camera has no still.
  getStill: p => (p.ip ? { url: `http://${p.ip}:8080/?action=snapshot` } : null),
  getUnits:             creGetUnits,
  writeSlotFilament:    creWriteSlotFilament,
  getSlots:             creGetSlots,
  meta, schema, helper,
  renderJobCard:        renderCreJobCard,
  renderTempCard:       renderCreTempCard,
  renderFilamentCard:   renderCreFilamentCard,
  renderSettingsWidget: schemaWidget(schema),
});
