// The delta listener of the inventory and the products (_listenSynced): a document that
// leaves the query was either deleted elsewhere, or had a write refused by the server.
// The first goes, the second stays. And the chip census never asks for a refused write.
// `STUDIO_SOURCE=<file>` tests another copy of inventory.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(process.env.STUDIO_SOURCE || new URL('../renderer/inventory.js', import.meta.url), 'utf8');
const cut = name => {
  const at = src.search(new RegExp(`^  (async )?function ${name}\\(`, 'm'));
  return src.slice(at, src.indexOf('\n  }\n', at) + 5);
};
const tick = () => new Promise(r => setTimeout(r, 5));

function listener({ server, base }) {
  let emit;
  const reads = [], seen = [];
  const col = {
    path: 'users/me/inventory',
    where: () => ({ onSnapshot: (_, cb) => { emit = cb; return () => {}; } }),
    onSnapshot: () => () => {},
    doc: id => ({ get: async () => {
      reads.push(id);
      if (server === 'offline') throw new Error('unavailable');
      return { exists: id in server, data: () => server[id] };
    } }),
  };
  const firebase = { firestore: { Timestamp: { fromMillis: ms => ms } } };
  const db = { collection: () => ({ doc: () => ({ collection: () => col }) }) };
  const forget = new Map();
  const listen = new Function('fbDb', 'firebase', '_syncForget', '_reviveTimestamps', '_serverCount', 'SYNC_MAX_AGE_MS', 'SYNC_MARGIN_MS',
    `${cut('_listenSynced')}; return _listenSynced;`)(() => db, firebase, forget, v => v, async () => null, 1e12, 0);
  listen('me', 'inventory', { base, syncedAt: Date.now(), metadata: true,
    onSnap: s => seen.push({ ids: s.docs.map(d => d.id).sort(), data: Object.fromEntries(s.docs.map(d => [d.id, d.data()])), changes: s.docChanges().map(c => `${c.type} ${c.doc.id}`) }) });
  const change = (type, id, data) => ({ type, doc: { id, exists: type !== 'removed', data: () => data } });
  return { seen, reads, forget: id => forget.get(col.path)(id), last: () => seen.at(-1),
    snap: (...c) => emit({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => c.map(x => change(...x)) }) };
}

test('a refused write leaves the spool in the inventory, with the server\'s values', async () => {
  const l = listener({ server: { A: { w: 1 }, B: { w: 2 } }, base: { A: { w: 1 }, B: { w: 2 } } });
  l.snap(['added', 'A', { w: 1, rfidListed: true }]);
  l.snap(['removed', 'A', { w: 1, rfidListed: true }]);
  await tick();
  assert.deepEqual(l.last().ids, ['A', 'B']);
  assert.deepEqual(l.last().data.A, { w: 1 });
  assert.ok(l.seen.every(s => s.ids.includes('A')), 'never off the screen in between');
});

test('a spool deleted on another device goes', async () => {
  const l = listener({ server: { B: { w: 2 } }, base: { A: { w: 1 }, B: { w: 2 } } });
  l.snap(['removed', 'A', { w: 1 }]);
  await tick();
  assert.deepEqual(l.last().ids, ['B']);
  assert.deepEqual(l.last().changes, ['removed A']);
});

test('a spool deleted here goes at once and is not asked again', async () => {
  const l = listener({ server: {}, base: { A: { w: 1 }, B: { w: 2 } } });
  l.snap();
  l.forget('A');
  assert.deepEqual(l.last().ids, ['B']);
  l.snap(['removed', 'A', { w: 1 }]);
  await tick();
  assert.deepEqual(l.last().ids, ['B']);
  assert.deepEqual(l.reads, []);
});

test('no answer from the server: the spool is kept', async () => {
  const l = listener({ server: 'offline', base: { A: { w: 1 } } });
  l.snap(['removed', 'A', { w: 1 }]);
  await tick();
  assert.deepEqual(l.last().ids, ['A']);
});

test('census: a chip already listed gets its marker only, the others an entry', async () => {
  const listed = { OLD: { firstSeenAt: 1 }, CERT: { firstSeenAt: 1, backup: 'ff' } }, sets = [], counted = [];
  const ref = (kind, id) => ({ kind, id, get: async () => ({ exists: id in listed, data: () => listed[id] }) });
  const run = new Function('state', 'firebase', '_rfidListCol', '_invCol', 'fbDb', 'bumpStudioCounters',
    `let _rfidCensusDoneFor = null; ${cut('censusRfidListFromInventory')}; return censusRfidListFromInventory;`)(
    { rows: ['OLD', 'CERT', 'NEW', 'DONE'].map(spoolId => ({ spoolId })), inventory: { DONE: { rfidListed: true } } },
    { firestore: { FieldValue: { serverTimestamp: () => 'now' } } },
    () => ({ doc: id => ref('list', id) }), () => ({ doc: id => ref('spool', id) }),
    () => ({ batch: () => ({ set: (r, d) => sets.push([r.kind, r.id, Object.keys(d).join()]), commit: async () => {} }) }),
    c => counted.push(c.rfidChipsTotal));
  await run('me');
  assert.deepEqual(sets, [['spool', 'OLD', 'rfidListed'], ['spool', 'CERT', 'rfidListed,rfidBackup'],
    ['list', 'NEW', 'firstSeenAt,lastSeenAt,seenCount'], ['spool', 'NEW', 'rfidListed']]);
  assert.deepEqual(counted, [1]);
});
