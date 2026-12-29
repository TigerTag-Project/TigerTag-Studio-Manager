// What a printer is told about a loaded spool: the filament's own data first, the material
// list only for what it does not say. Run: node --test scripts/test-filament-send.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// The renderer's .js files are ES modules without a "type" in package.json: loaded by their text.
const load = p => import('data:text/javascript,' + encodeURIComponent(readFileSync(new URL(p, import.meta.url), 'utf8')));
const { spoolFilament } = await load('../renderer/printers/filament.js');
const { resolveCrealityMaterial } = await load('../renderer/printers/creality/material-frame.js');

const list = JSON.parse(readFileSync(new URL('../assets/db/tigertag/id_material.json', import.meta.url), 'utf8'));
const mats = Array.isArray(list) ? list : Object.values(list);
const petg = mats.find(m => m.label === 'PETG');
const row = o => ({ materialId: petg.id, material: 'PETG', brand: 'Bambu Lab', colorHex: '#009639', temps: {}, ...o });
const green = row({
  temps: { nozzleMin: 230, nozzleMax: 270 },
  catalogProduct: { nozzle: { temp_min: 230, temp_max: 270 },
    metadata: { bambuID: 'GFG00', crealityID: '00003', snapType: 'PETG', crealityPressureAdvance: '' } },
});
const library = [
  { id: '00003', vendor: 'Generic', type: 'PETG', name: 'Generic PETG' },
  { id: '06002', vendor: 'Creality', type: 'PETG', name: 'Hyper PETG' },
  { id: '06001', vendor: 'Creality', type: 'PETG', name: 'Creality PETG' },
];

test("a catalogue filament is sent with its own profile and temperatures", () => {
  const f = spoolFilament(green, mats);
  assert.equal(f.bambuID, 'GFG00');
  assert.deepEqual([f.tempMin, f.tempMax], [230, 270]);
  assert.equal(f.color, '#009639');
  assert.equal(f.crealityPressure, petg.metadata.crealityPressureAdvance);   // "" is "not said"
});

test('a filament that says nothing takes everything from the material list', () => {
  const f = spoolFilament(row({}), mats);
  assert.equal(f.bambuID, petg.metadata.bambuID);
  assert.equal(f.crealityID, petg.metadata.crealityID);
  assert.equal(f.crealityOwn, false);
  assert.deepEqual([f.tempMin, f.tempMax], [petg.recommended.nozzleTempMin, petg.recommended.nozzleTempMax]);
});

test("a spool without a product still sends its chip's temperatures", () => {
  const f = spoolFilament(row({ temps: { nozzleMin: 235, nozzleMax: 255 } }), mats);
  assert.deepEqual([f.tempMin, f.tempMax], [235, 255]);
  assert.equal(f.bambuID, petg.metadata.bambuID);
});

test('a range is taken whole, never one end from each source', () => {
  const half = spoolFilament(row({ temps: { nozzleMin: 250, nozzleMax: null } }), mats);
  assert.deepEqual([half.tempMin, half.tempMax], [petg.recommended.nozzleTempMin, petg.recommended.nozzleTempMax]);
});

test('a material the list has no Bambu profile for uses the product\'s', () => {
  const none = mats.find(m => !m.metadata?.bambuID);
  const f = spoolFilament({ materialId: none.id, material: none.label, temps: {}, catalogProduct: { metadata: { bambuID: 'GFL99' } } }, mats);
  assert.equal(f.bambuID, 'GFL99');
});

const cre = (r, lib = library) => {
  const f = spoolFilament(r, mats);
  return resolveCrealityMaterial({ vendor: f.vendor, label: f.label, dbRecord: petg, library: lib, spoolId: f.crealityID, spoolOwn: f.crealityOwn });
};
test("Creality: the filament's own profile, taken whole from the machine's library", () => {
  const { match, ...id } = cre(green);
  assert.deepEqual(id, { rfid: '00003', type: 'PETG', vendor: 'Generic', name: 'Generic PETG' });
  assert.equal(match, 'spool');
});
test('Creality: a spool of its own brand without a product keeps that brand', () => {
  assert.equal(cre(row({ brand: 'Creality' })).name, 'Creality PETG');
});
test('Creality: an unknown brand gets the generic profile, not "0"', () => {
  assert.equal(cre(row({ brand: 'R3D' })).rfid, '00003');
});
test("Creality: a profile the machine does not have falls back to the generic one", () => {
  assert.equal(cre(row({ brand: 'R3D', catalogProduct: { metadata: { crealityID: '09999' } } })).rfid, '00003');
});
test('Creality: the filament sheet (no spool) is unchanged', () => {
  assert.equal(resolveCrealityMaterial({ vendor: 'R3D', label: 'PETG', dbRecord: petg, library }).rfid, '0');
});
