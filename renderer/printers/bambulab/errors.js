/**
 * printers/bambulab/errors.js — what a Bambu Lab says when it stops on a problem: `print_error`,
 * `hms` and the stage `stg_cur` (PROTOCOL.md §17.8). Code formats, severities, modules, stage names
 * and the two ignored codes are those of the ha-bambulab integration (MIT). No error text is
 * shipped: a code and a link to Bambu Lab's wiki.
 */
export const BAMBU_HMS_WIKI = "https://wiki.bambulab.com/en/hms/home";

const USER_CANCEL = 50348044;                        // 0300_400C: the user cancelled, not an error
const IGNORED_HMS = new Set(["0C00_0300_0003_000B"]); // "inspecting the first layer"
const SEVERITY = { 1: "fatal", 2: "serious", 3: "common", 4: "info" };
const MODULE = { 0x03: "mc", 0x05: "mainboard", 0x07: "ams", 0x08: "toolhead", 0x0C: "camera" };
// Only the stages that are a pause; every other stage is ordinary work.
const PAUSE_STAGE = {
  5: "m400_pause", 6: "paused_filament_runout", 16: "paused_user", 17: "paused_front_cover_falling",
  20: "paused_nozzle_temperature_malfunction", 21: "paused_heat_bed_temperature_malfunction",
  23: "paused_skipped_step", 26: "paused_ams_lost", 27: "paused_low_fan_speed_heat_break",
  28: "paused_chamber_temperature_control_error", 30: "paused_user_gcode",
  32: "paused_nozzle_filament_covered_detected", 33: "paused_cutter_error",
  34: "paused_first_layer_error", 35: "paused_nozzle_clog",
};

const hex = (n, width) => (n >>> 0).toString(16).toUpperCase().padStart(width, "0");

/** `print.print_error` → "0700_8006", or null when there is none (0, or the user's own cancel). */
export function bambuPrintErrorCode(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n === USER_CANCEL) return null;
  const h = hex(n, 8);
  return `${h.slice(0, 4)}_${h.slice(4)}`;
}

/** The last print was cancelled by the user: its state still reads "failed". */
export const bambuUserCancelled = data => Number(data?.printError) === USER_CANCEL;

/** One `print.hms` entry `{ attr, code }` → { code, severity, module }, or null (empty or ignored). */
export function bambuHmsEntry(entry) {
  const attr = Number(entry?.attr), code = Number(entry?.code);
  if (!attr || !code) return null;
  const id = [attr >>> 16, attr & 0xFFFF, code >>> 16, code & 0xFFFF].map(v => hex(v, 4)).join("_");
  if (IGNORED_HMS.has(id)) return null;
  return { code: id, severity: SEVERITY[code >>> 16] || "unknown", module: MODULE[(attr >>> 24) & 0xFF] || null };
}

/** Why the printer is paused, as a stage name, or null when it is not paused or says nothing. */
export function bambuPauseReason(data) {
  return data?.printState === "paused" ? PAUSE_STAGE[data.stageId] || null : null;
}

/**
 * The problem to show, or null. A `print_error`, or an HMS entry that is fatal or serious: the
 * "common" and "info" notices a healthy print can carry do not raise a banner on their own.
 */
export function bambuError(data) {
  const printError = bambuPrintErrorCode(data?.printError);
  const hms = (Array.isArray(data?.hms) ? data.hms : []).map(bambuHmsEntry).filter(Boolean);
  const worst = hms.find(h => h.severity === "fatal") || hms.find(h => h.severity === "serious") || null;
  if (!printError && !worst) return null;
  return { code: printError || worst.code, module: worst?.module || null, print_error: printError, hms, wiki: BAMBU_HMS_WIKI };
}
