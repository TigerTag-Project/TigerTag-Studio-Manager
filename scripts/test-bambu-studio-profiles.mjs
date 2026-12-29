// The owner's own filament profiles read from Bambu Studio's folder.
// Run: node --test scripts/test-bambu-studio-profiles.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mod from '../services/bambuStudioProfiles.js';
const { readBambuStudioProfiles, parseProfile } = mod;

const profile = (id, name, extra = {}) => ({ filament_id: id, name, from: 'User', inherits: '', filament_type: ['PLA'], filament_vendor: ['Zed'],
  nozzle_temperature_range_low: ['195'], nozzle_temperature_range_high: ['235'], ...extra });

function appData(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bbl-profiles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(dir, 'BambuStudio', 'user', rel);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

test('one entry per profile, whatever the number of printers and nozzles, sorted by name', async t => {
  const dir = appData(t, {
    '1/filament/base/a.json': profile('P1111111', "Zed's PLA @Bambu Lab X1C 0.4 nozzle"),
    '1/filament/base/b.json': profile('P1111111', "Zed's PLA @Bambu Lab A1 0.4 nozzle"),
    '1/filament/base/c.json': profile('P2222222', 'Alpha PLA-CF', { filament_type: ['PLA-CF'] }),
    '1/filament/base/c.info': 'sync_info = ',
  });
  assert.deepEqual(await readBambuStudioProfiles(dir), [
    { bambuID: 'P2222222', label: 'Alpha PLA-CF', vendor: 'Zed', tray_type: 'PLA-CF', tempMin: 195, tempMax: 235 },
    { bambuID: 'P1111111', label: "Zed's PLA", vendor: 'Zed', tray_type: 'PLA', tempMin: 195, tempMax: 235 },
  ]);
});

test('left out: a profile on top of a Bambu one (no id), an official id, a broken file', async t => {
  const dir = appData(t, {
    '1/filament/x.json': { name: 'Bambu PLA mine', inherits: 'Bambu PLA Basic @BBL X1C', from: 'User' },
    '1/filament/base/y.json': profile('GFL99', 'Generic PLA'),
    '1/filament/base/z.json': '{ not json',
    '1/filament/base/ok.json': profile('P3333333', 'Kept'),
  });
  assert.deepEqual((await readBambuStudioProfiles(dir)).map(p => p.label), ['Kept']);
});

test('the folder used without an account counts only when no account has a profile', async t => {
  const guest = profile('P4444444', 'Guest'), mine = profile('P5555555', 'Mine');
  const both = appData(t, { 'default/filament/base/g.json': guest, '1/filament/base/m.json': mine });
  assert.deepEqual((await readBambuStudioProfiles(both)).map(p => p.label), ['Mine']);
  const alone = appData(t, { 'default/filament/base/g.json': guest });
  assert.deepEqual((await readBambuStudioProfiles(alone)).map(p => p.label), ['Guest']);
});

test('no Bambu Studio on this computer: an empty list', async t => {
  assert.deepEqual(await readBambuStudioProfiles(appData(t, {})), []);
});

test('a range that is missing or upside down falls back to 190-240', () => {
  const p = parseProfile(profile('P6666666', 'No range', { nozzle_temperature_range_low: ['250'] }));
  assert.deepEqual([p.tempMin, p.tempMax], [190, 240]);
});

test('a support material is told as Bambu Studio tells it', () => {
  const type = (id, filament_type) => parseProfile(profile(id, 'S', { filament_type: [filament_type], filament_is_support: ['1'] })).tray_type;
  assert.deepEqual([type('P7777777', 'PLA'), type('P7777777', 'PA'), type('P7777777', 'PVA')], ['PLA-S', 'PA-S', 'PVA']);
});

test('a profile without a maker goes to Generic', () => {
  assert.equal(parseProfile(profile('P8888888', 'No maker', { filament_vendor: undefined })).vendor, 'Generic');
});

test('the sheet files the owner\'s profiles under their maker, whatever the capitals', () => {
  const src = readFileSync(new URL('../renderer/printers/bambulab/index.js', import.meta.url), 'utf8');
  const at = src.indexOf('let _bblMakers'), body = src.slice(at, src.indexOf('\n}\n', at) + 3);
  const mat = (vendor, label, rank) => ({ vendor, label, rank });
  const makers = new Function('_bblMatCache', '_bblProfiles', 'BBL_OTHER_MAKER', body + '; _bblGroupByMaker(); return _bblMakers;')(
    [mat('Bambu Lab', 'Bambu PLA', 0), mat('Generic', 'Generic PLA', 1), mat('eSUN', 'eSUN PLA+', 2), mat('Sunlu', 'Sunlu PLA', 2)],
    [mat('SUNLU', 'SUNLU ABS'), mat('Rosa3D', 'Rosa3D PLA'), mat('Landu', 'Landu PLA')], 2);
  assert.deepEqual([...makers].map(([n, r]) => [n, r.map(m => m.label).join()]), [['Bambu Lab', 'Bambu PLA'], ['Generic', 'Generic PLA'],
    ['eSUN', 'eSUN PLA+'], ['Landu', 'Landu PLA'], ['Rosa3D', 'Rosa3D PLA'], ['Sunlu', 'SUNLU ABS,Sunlu PLA']]);
});
