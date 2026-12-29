#!/usr/bin/env node
// Compares the filament profiles Bambu Studio ships with those of the Manager (the bundled
// assets/db/tigertag/printer_profiles/bambu_lab.json, refreshed by db_update.py) and lists what
// is missing or different there. Writes nothing: a profile is added in the Manager. Run it when
// Bambu Lab adds filaments, on a computer where Bambu Studio is installed and up to date:
//   node scripts/bambu-filament-profiles.mjs [<app data>/BambuStudio/system]
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import service from '../services/bambuStudioProfiles.js';
const { parseProfile } = service;

const APP_DATA = { darwin: path.join(homedir(), 'Library/Application Support'), win32: process.env.APPDATA }[process.platform] || path.join(homedir(), '.config');
const root = process.argv[2] || path.join(APP_DATA, 'BambuStudio', 'system');
const read = f => JSON.parse(readFileSync(f, 'utf8'));
const index = read(path.join(root, 'BBL.json'));
const byName = new Map(index.filament_list.map(e => path.join(root, 'BBL', e.sub_path)).filter(existsSync).map(read).map(j => [j.name, j]));

/** A profile with everything it inherits. */
const full = j => ({ ...(byName.has(j.inherits) ? full(byName.get(j.inherits)) : {}), ...j });

// One profile per printer model and nozzle: the temperatures most of them give.
const found = new Map();
for (const j of byName.values()) {
  if (String(j.instantiation) !== 'true') continue;
  const all = full(j), p = parseProfile(all, /^GF/);
  if (!p) continue;
  const e = found.get(p.bambuID) || { ...p, vendor: String([all.filament_vendor].flat()[0] || 'Generic'), ranges: {} };
  const key = `${p.tempMin}-${p.tempMax}`;
  e.ranges[key] = (e.ranges[key] || 0) + 1;
  found.set(p.bambuID, e);
}
const managed = new Map(read(new URL('../assets/db/tigertag/printer_profiles/bambu_lab.json', import.meta.url)).map(p => [p.value, p]));
let gaps = 0;
const gap = line => { gaps++; console.log(line); };
for (const { bambuID, label, vendor, tray_type, ranges } of [...found.values()].sort((a, b) => a.bambuID.localeCompare(b.bambuID))) {
  const [tempMin, tempMax] = Object.entries(ranges).sort((a, b) => b[1] - a[1])[0][0].split('-').map(Number);
  const said = `${tray_type} ${tempMin}-${tempMax}`, m = managed.get(bambuID);
  if (!m) gap(`missing    ${bambuID}  ${label} (${vendor}), ${said}`);
  else if (said !== `${m.value2} ${m.nozzle_temp_min}-${m.nozzle_temp_max}`) gap(`different  ${bambuID}  ${label}: Bambu Studio ${said}, Manager ${m.value2} ${m.nozzle_temp_min}-${m.nozzle_temp_max}`);
}
console.log(`${found.size} profiles in Bambu Studio (${index.version}), ${managed.size} in the Manager, ${gaps} to look at`);
