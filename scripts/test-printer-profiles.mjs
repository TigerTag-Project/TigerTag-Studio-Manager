// The printer brands' filament profiles: last copy received, bundled copy, GitHub.
// Run: node --test scripts/test-printer-profiles.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const DIR = new URL('../assets/db/tigertag/printer_profiles/', import.meta.url);
const source = readFileSync(new URL('../renderer/printers/profiles.js', import.meta.url), 'utf8');
const FILE = 'bambu_lab.json', KEY = 'tigertag.printerProfiles.' + FILE;
const sha = text => createHash('sha256').update(text).digest('hex');
const row = (id, label) => ({ id, label, value: 'GF' + id });
const newer = JSON.stringify([row(1, 'New')]);
console.warn = () => {};
let n = 0;

/** A fresh copy of the module, with its own storage; `github` = { name: text | status }. */
async function open({ kept, github = {} } = {}) {
  const store = new Map(kept ? [[KEY, JSON.stringify(kept)]] : []), asked = [];
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.fetch = async url => {
    if (url.startsWith('../')) return new Response(readFileSync(new URL(url, new URL('../renderer/', import.meta.url)), 'utf8'));
    const name = url.split('/').pop(), body = github[name];
    asked.push(name);
    if (body === undefined) throw new TypeError('offline');
    return typeof body === 'number' ? new Response('', { status: body }) : new Response(body);
  };
  const m = await import('data:text/javascript,' + encodeURIComponent(source + `\n// ${n++}`));
  return { ...m, asked, kept: () => JSON.parse(store.get(KEY) || 'null') };
}
const index = text => JSON.stringify({ format: 1, printers: [{ file: FILE, sha256: sha(text) }] });
const labels = async m => (await m.loadProfiles(FILE)).map(p => p.label);

test('offline on a first launch: the bundled list, and nothing is kept', async () => {
  const m = await open();
  await m.refreshProfiles(FILE);
  assert.ok((await labels(m)).length > 100);
  assert.equal(m.kept(), null);
});

test('a newer list on GitHub is served from the next read, and kept', async () => {
  const m = await open({ github: { 'index.json': index(newer), [FILE]: newer } });
  assert.ok((await labels(m)).length > 100);
  await m.refreshProfiles(FILE);
  assert.deepEqual(await labels(m), ['New']);
  assert.equal(m.kept().sha256, sha(newer));
});

test('unchanged: only the index is read; not asked again within 6 h', async () => {
  const m = await open({ kept: { at: 0, sha256: sha(newer), items: JSON.parse(newer) }, github: { 'index.json': index(newer) } });
  await m.refreshProfiles(FILE);
  await m.refreshProfiles(FILE);
  assert.deepEqual(m.asked, ['index.json']);
});

test('two calls at once ask once', async () => {
  const m = await open({ github: { 'index.json': index(newer), [FILE]: newer } });
  await Promise.all([m.refreshProfiles(FILE), m.refreshProfiles(FILE)]);
  assert.deepEqual(m.asked, ['index.json', FILE]);
});

test('a file that is not the index\'s, not a list, empty or refused never replaces the copy kept', async () => {
  const kept = { at: 0, sha256: 'old', items: [row(2, 'Kept')] };
  for (const github of [
    { 'index.json': index('something else'), [FILE]: newer },
    { 'index.json': index('{"error":1}'), [FILE]: '{"error":1}' },
    { 'index.json': index('[]'), [FILE]: '[]' },
    { 'index.json': index(newer), [FILE]: 500 },
    { 'index.json': '{"printers":[]}' },
    { 'index.json': '<html>' },
    { 'index.json': 404 },
  ]) {
    const m = await open({ kept, github });
    await m.refreshProfiles(FILE);
    assert.deepEqual(await labels(m), ['Kept']);
    assert.equal(m.kept().at, 0);   // asked again next time
  }
});

test('the bundled files are the published ones, complete, one entry per id', () => {
  const { printers } = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
  assert.ok(printers.some(p => p.file === FILE));
  for (const p of printers) {
    const text = readFileSync(new URL(p.file, DIR), 'utf8');
    assert.equal(sha(text), p.sha256);
    const items = JSON.parse(text);
    assert.equal(new Set(items.map(i => i.id)).size, items.length);
    for (const i of items) assert.ok(i.label && i.value, JSON.stringify(i));
  }
  const bambu = JSON.parse(readFileSync(new URL(FILE, DIR), 'utf8'));
  assert.equal(new Set(bambu.map(p => p.value)).size, bambu.length);
  const basic = bambu.find(p => p.value === 'GFG00');
  assert.deepEqual([basic.label, basic.value2, basic.nozzle_temp_min, basic.nozzle_temp_max], ['Bambu PETG Basic', 'PETG', 230, 270]);
});
