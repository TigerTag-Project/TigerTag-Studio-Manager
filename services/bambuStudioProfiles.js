'use strict';
// The owner's own filament profiles, read from Bambu Studio's folder on this
// computer. A Bambu Lab printer keeps only a profile's id (`tray_info_idx`):
// the name lives in Bambu Studio, as one JSON per printer model and nozzle under
//   <app data>/BambuStudio/user/<account id | "default">/filament/base/
// Only the filament folders are opened, and nothing is ever written there.
//
// A profile made on top of a Bambu one ("Bambu PLA Basic" with another nozzle
// temperature) carries no id of its own: for the printer it IS the Bambu
// profile, so it cannot be told apart and is left out.

const fs   = require('fs/promises');
const path = require('path');

const PERSONAL_ID = /^P[0-9a-f]{7}$/i;
const first = v => String((Array.isArray(v) ? v[0] : v) ?? '').trim();

/** One profile file → { bambuID, label, vendor, tray_type, tempMin, tempMax }, or null. */
function parseProfile(json, ids = PERSONAL_ID) {
  const bambuID   = first(json?.filament_id);
  const label     = first(json?.name).split(' @')[0].trim();   // "Landu PLA Basic @Bambu Lab X1C 0.4 nozzle"
  const material  = first(json?.filament_type);
  if (!ids.test(bambuID) || !label || !material) return null;
  // Bambu Studio tells the printer "PLA-S" / "PA-S" for a support material.
  const tray_type = first(json.filament_is_support) === '1' && /^(PLA|PA)$/.test(material) ? material + '-S' : material;
  const min = Number(first(json.nozzle_temperature_range_low)), max = Number(first(json.nozzle_temperature_range_high));
  const range = min > 0 && max >= min ? { tempMin: min, tempMax: max } : { tempMin: 190, tempMax: 240 };
  return { bambuID, label, vendor: first(json.filament_vendor) || 'Generic', tray_type, ...range };
}

const list = async dir => { try { return await fs.readdir(dir, { withFileTypes: true }); } catch { return []; } };

async function readFolder(dir) {
  const files = (await Promise.all([dir, path.join(dir, 'base')].map(async d =>
    (await list(d)).filter(e => e.isFile() && e.name.endsWith('.json')).map(e => path.join(d, e.name))))).flat();
  return (await Promise.all(files.map(async f => {
    try { return parseProfile(JSON.parse(await fs.readFile(f, 'utf8'))); } catch { return null; }
  }))).filter(Boolean);
}

/**
 * Every personal profile, one entry per id, sorted by name. The "default"
 * folder (Bambu Studio without an account) counts only when no account has any,
 * as Bambu Studio itself shows one or the other.
 * @param {string} appData  Electron's app.getPath('appData')
 */
async function readBambuStudioProfiles(appData) {
  const root = path.join(appData, 'BambuStudio', 'user');
  const users = (await list(root)).filter(e => e.isDirectory()).map(e => e.name);
  const read = names => Promise.all(names.map(n => readFolder(path.join(root, n, 'filament')))).then(r => r.flat());
  let found = await read(users.filter(n => n !== 'default'));
  if (!found.length) found = await read(users.filter(n => n === 'default'));
  return [...new Map(found.map(p => [p.bambuID, p])).values()].sort((a, b) => a.label.localeCompare(b.label));
}

module.exports = { readBambuStudioProfiles, parseProfile };
