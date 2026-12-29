// Racks without a colour get one, once, and "none" chosen by the owner stays none.
// Run: node --test scripts/test-rack-colors.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../renderer/inventory.js', import.meta.url), 'utf8');
const cut = head => { const at = src.indexOf(head); assert.ok(at > 0, head); return src.slice(at, src.indexOf('\n  }\n', at) + 5); };
const PRESETS = ['#111111', '#222222', '#333333', '#444444'];

function studio(server) {
  const writes = [], reads = [];
  const col = { doc: id => ({
    get: async o => {
      reads.push(id); assert.equal(o.source, 'server');
      if (server === 'offline' || server[id] === 'offline') throw new Error('unavailable');
      return { exists: id in server, data: () => server[id] };
    },
    update: async f => { writes.push([id, f]); Object.assign(server[id], f); },
  }) };
  const db = { collection: () => ({ doc: () => ({ collection: () => col }) }) };
  const run = new Function('fbDb', 'state', 'RACK_COLORS',
    `${cut('  function rackColorOf(')}${cut('  function randomRackColor(')}${cut('  const _plainRacksSeen')}; return _colorPlainRacks;`)(
    () => db, { racks: [] }, PRESETS.map(hex => ({ hex })));
  return { writes, reads, run: racks => run('me', racks) };
}

test('each plain rack gets a preset, no two alike while some are free, and only its colour is written', async () => {
  const s = studio({ a: { name: 'A' }, b: { name: 'B' }, c: { name: 'C', color: '#111111' } });
  await s.run([{ id: 'a' }, { id: 'b' }, { id: 'c', color: '#111111' }]);
  assert.deepEqual(s.writes.map(w => w[0]).sort(), ['a', 'b']);
  assert.ok(s.writes.every(([, f]) => Object.keys(f).join() === 'color' && PRESETS.includes(f.color)));
  assert.equal(new Set(['#111111', ...s.writes.map(w => w[1].color)]).size, 3);
});

test('"none" by choice, a custom colour, a rack coloured or deleted elsewhere meanwhile: nothing is written', async () => {
  const s = studio({ none: { color: '' }, own: { color: '#abcdef' }, elsewhere: { color: '#222222' } });
  await s.run([{ id: 'none', color: '' }, { id: 'own', color: '#abcdef' }, { id: 'elsewhere' }, { id: 'gone' }]);
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.reads.sort(), ['elsewhere', 'gone']);
});

test('asked once per session; again only after a failure', async () => {
  const server = { a: 'offline', b: {} }, s = studio(server);
  await s.run([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(s.writes.map(w => w[0]), ['b']);
  server.a = {};
  await s.run([{ id: 'a' }, { id: 'b' }]);
  await s.run([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(s.writes.map(w => w[0]), ['b', 'a']);
});
