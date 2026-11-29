'use strict';
/**
 * services/ql-printer.js — a Brother QL label printer on the network (main process).
 *
 * The label is drawn and turned into a 1-bit bitmap in the renderer
 * (renderer/labels/ql-printer.js); here it becomes the printer's own raster
 * language, sent straight to its raw port (TCP 9100). No driver is involved.
 * Protocol notes and the roll table come from #345 (juditech3D), checked against
 * Brother's "QL-800/810W/820NWB Raster Command Reference".
 *
 *   discover(ms)           → [{ host, port, model, name }]   Brother QL found by mDNS
 *   roll(host, port)       → { width, length, dieCut, printable, maxRows } | { error } | null
 *   print({ host, port, model, bitmap, media }) → { ok } | { ok:false, reason }
 *
 * `bitmap` = { width, height, bytesPerRow, data } (1 = black, MSB first), the
 * label with its width ACROSS the head, already scaled to the roll's printable
 * width (and to a die-cut label's length) by the renderer, which asks roll() first.
 */
const net = require('net');

// ── Rolls ────────────────────────────────────────────────────────────────────
// By width × length in mm (length 0 = continuous): [printable dots across the
// head, right margin in dots, (die-cut) printable length in raster lines]. A
// die-cut job must be exactly that many lines: longer or shorter stops the
// printer on its error light.
const MEDIA = {
  '12x0': [106, 29], '29x0': [306, 6], '38x0': [413, 12], '50x0': [554, 12], '54x0': [590, 0], '62x0': [696, 12], '102x0': [1164, 12],
  '17x54': [165, 0, 566], '17x87': [165, 0, 956], '23x23': [202, 42, 202], '29x42': [306, 6, 425], '29x90': [306, 6, 991], '38x90': [413, 12, 991],
  '39x48': [425, 6, 495], '52x29': [578, 0, 271], '62x29': [696, 12, 271], '62x100': [696, 12, 1109], '102x51': [1164, 12, 526], '102x152': [1164, 12, 1660],
};
// The wide models (QL-1050 / 1060N / 1100 / 1110NWB): a 1296-dot head and 44 more dots of right offset.
const isWide = model => /QL-?10\d\d/i.test(String(model || ''));
const headDots = model => (isWide(model) ? 1296 : 720);
const mediaKey = m => `${m.width}x${m.dieCut ? m.length : 0}`;
function describe(m, model) {
  const t = MEDIA[mediaKey(m)] || MEDIA[`${m.width}x0`];
  if (!t) return null;
  return { width: m.width, length: m.length, dieCut: !!m.dieCut, printable: t[0], maxRows: m.dieCut ? t[2] || null : null, head: headDots(model) };
}

// ── Discovery ────────────────────────────────────────────────────────────────
// A network QL announces its raw port as `_pdl-datastream._tcp` (often `_ipp` /
// `_printer` too); the TXT `ty` or `product` ("(Brother QL-820NWB)") names it. One
// browser per LAN interface: with several (a VPN, Hyper-V…) the default socket can
// listen on one the printer is not on.
async function discover(ms = 2500) {
  let Bonjour;
  try { ({ Bonjour } = require('bonjour-service')); } catch (_) { return []; }
  const ifaces = Object.values(require('os').networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
  const bjs = [];
  for (const iface of ifaces.length ? ifaces : [undefined]) {
    try { const b = new Bonjour(iface ? { interface: iface } : {}); b.server?.mdns?.on?.('error', () => {}); bjs.push(b); } catch (_) {}
  }
  const byHost = new Map(), browsers = [];
  const add = (svc, type) => {
    const txt = svc?.txt || {};
    const host = (svc?.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || svc?.host;
    if (!host) return;
    const model = String(txt.ty || String(txt.product || '').replace(/^\(|\)$/g, '') || svc.name || '').trim();
    const prev = byHost.get(host) || {};
    byHost.set(host, {
      host, name: prev.name || svc.name || model, model: prev.model || model,
      port: type === 'pdl-datastream' ? (svc.port || 9100) : (prev.port || 9100),
    });
  };
  await new Promise(resolve => {
    for (const type of ['pdl-datastream', 'ipp', 'printer']) {
      for (const bj of bjs) {
        try { const b = bj.find({ type }, svc => add(svc, type)); b.on?.('error', () => {}); browsers.push(b); } catch (_) {}
      }
    }
    setTimeout(resolve, ms);
  });
  browsers.forEach(b => { try { b.stop(); } catch (_) {} });
  bjs.forEach(b => { try { b.destroy(); } catch (_) {} });
  return [...byHost.values()].filter(p => /\bQL-?\d/i.test(p.model))
    .map(p => ({ ...p, model: (p.model.match(/QL-?\w+/i) || [p.model])[0].replace(/^QL(?!-)/i, 'QL-') }));
}

// ── The loaded roll ──────────────────────────────────────────────────────────
// Raster status: ESC i S → 32 bytes from 0x80: [8],[9] error flags, [10] width
// (mm), [11] type (0x0A/0x4A continuous, 0x0B/0x4B die-cut), [17] length (mm).
function rasterStatus(host, port, timeoutMs = 2500) {
  return new Promise(resolve => {
    const sock = net.createConnection({ host, port });
    let buf = Buffer.alloc(0), done = false;
    const finish = v => { if (done) return; done = true; try { sock.destroy(); } catch (_) {} resolve(v); };
    sock.setTimeout(timeoutMs, () => finish(null));
    sock.on('error', () => finish(null));
    sock.on('connect', () => sock.write(Buffer.concat([Buffer.alloc(200), Buffer.from([0x1b, 0x40, 0x1b, 0x69, 0x53])])));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      const at = buf.indexOf(0x80);
      if (at >= 0 && buf.length - at >= 32) {
        const s = buf.subarray(at, at + 32);
        finish({ width: s[10], type: s[11], length: s[17], err: s[8] || s[9] });
      }
    });
  });
}

// Over the network a QL-580N answers no raster status, but names its roll in the
// Printer MIB, SNMP v1 only, community "public": prtInputMediaName
// (1.3.6.1.2.1.43.8.2.1.12.1.1) = "62mm x 29mm / 2-3/7" x 1-1/7"". One GetRequest.
const MEDIA_NAME_OID = '1.3.6.1.2.1.43.8.2.1.12.1.1';
const berLen = n => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]);
const tlv = (tag, bytes) => [tag, ...berLen(bytes.length), ...bytes];
function berOid(oid) {
  const p = oid.split('.').map(Number), out = [p[0] * 40 + p[1]];
  for (const v of p.slice(2)) {
    const b = [v & 0x7f];
    for (let x = v >> 7; x; x >>= 7) b.unshift((x & 0x7f) | 0x80);
    out.push(...b);
  }
  return out;
}
function snmpGetText(host, oid, timeoutMs = 1500) {
  const dgram = require('dgram');
  const id = (Math.random() * 0x7fffff) | 0;
  const intB = n => { const b = []; do { b.unshift(n & 0xff); n >>>= 8; } while (n); if (b[0] & 0x80) b.unshift(0); return b; };
  const msg = Buffer.from(tlv(0x30, [...tlv(0x02, [0]), ...tlv(0x04, [...Buffer.from('public')]),
    ...tlv(0xa0, [...tlv(0x02, intB(id)), ...tlv(0x02, [0]), ...tlv(0x02, [0]),
      ...tlv(0x30, tlv(0x30, [...tlv(0x06, berOid(oid)), 0x05, 0x00]))])]));
  return new Promise(resolve => {
    const sock = dgram.createSocket('udp4');
    const done = v => { clearTimeout(timer); try { sock.close(); } catch (_) {} resolve(v); };
    const timer = setTimeout(() => done(null), timeoutMs);
    sock.on('error', () => done(null));
    sock.on('message', buf => {
      // The value is the TLV right after the OID in the reply; an OCTET STRING here.
      const want = Buffer.from(tlv(0x06, berOid(oid)));
      const o = buf.indexOf(want);
      if (o < 0) return done(null);
      const at = o + want.length;
      if (buf[at] !== 0x04) return done(null);
      let len = buf[at + 1], v = at + 2;
      if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = (len << 8) | buf[v + k]; v += n; }
      done(buf.subarray(v, v + len).toString('latin1'));
    });
    sock.send(msg, 161, host, err => { if (err) done(null); });
  });
}

// The roll the printer holds (raster status, else SNMP), described for the
// renderer; { error: true } when the printer reports an error (its light on);
// null when it says nothing (wrong address, printer off, unknown roll).
async function roll(host, port = 9100, model = '') {
  const st = await rasterStatus(host, port);
  if (st?.err) return { error: true };
  if (st?.width) return describe({ width: st.width, length: st.length, dieCut: st.type === 0x0b || st.type === 0x4b }, model);
  const name = await snmpGetText(host, MEDIA_NAME_OID).catch(() => null);
  const m = String(name || '').match(/(\d+(?:\.\d+)?)\s*mm(?:\s*x\s*(\d+(?:\.\d+)?)\s*mm)?/i);
  if (!m) return null;
  const length = m[2] ? Math.round(Number(m[2])) : 0;
  return describe({ width: Math.round(Number(m[1])), length, dieCut: length > 0 }, model);
}

// ── The job ──────────────────────────────────────────────────────────────────
// invalidate, initialise, raster mode, print information, auto cut, cut each,
// cut at end, margin, no compression, then one `g 00 n` line per raster line
// (MIRRORED and shifted by the roll's right margin: the label feeds face down),
// then `1A` (print, feed, cut). The bitmap is centred in the printable width,
// and on a die-cut roll centred in the label's exact length.
function job(bitmap, model, m) {
  const head = headDots(model), lineBytes = head / 8;
  const t = MEDIA[mediaKey(m)] || MEDIA[`${m.width}x0`];
  const printable = t[0], margin = t[1] + (isWide(model) ? 44 : 0);
  const rows = m.dieCut && t[2] ? t[2] : bitmap.height;
  const left = Math.floor((printable - bitmap.width) / 2), top = m.dieCut && t[2] ? Math.floor((rows - bitmap.height) / 2) : 0;
  const on = (x, y) => x >= 0 && y >= 0 && x < bitmap.width && y < bitmap.height
    && (bitmap.data[y * bitmap.bytesPerRow + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
  const out = [Buffer.alloc(200), Buffer.from([0x1b, 0x40]), Buffer.from([0x1b, 0x69, 0x61, 0x01]),
    Buffer.from([0x1b, 0x69, 0x7a, 0x80 | 0x02 | 0x04 | (m.dieCut ? 0x08 : 0), m.dieCut ? 0x0b : 0x0a, m.width & 0xff, m.dieCut ? m.length & 0xff : 0,
      rows & 0xff, (rows >> 8) & 0xff, (rows >> 16) & 0xff, (rows >> 24) & 0xff, 0x00, 0x00]),
    Buffer.from([0x1b, 0x69, 0x4d, 0x40]), Buffer.from([0x1b, 0x69, 0x41, 0x01]), Buffer.from([0x1b, 0x69, 0x4b, 0x08]),
    Buffer.from([0x1b, 0x69, 0x64, m.dieCut ? 0 : 35, 0]), Buffer.from([0x4d, 0x00])];
  for (let y = 0; y < rows; y++) {
    const line = Buffer.alloc(lineBytes);
    for (let p = 0; p < printable; p++) {
      if (!on(p - left, y - top)) continue;
      const col = margin + printable - 1 - p;
      if (col >= 0 && col < head) line[col >> 3] |= 0x80 >> (col & 7);
    }
    out.push(Buffer.from([0x67, 0x00, lineBytes]), line);
  }
  out.push(Buffer.from([0x1a]));
  return Buffer.concat(out);
}

function print({ host, port = 9100, model, bitmap, media }) {
  if (!host || !bitmap?.data || !media || !(MEDIA[mediaKey(media)] || MEDIA[`${media.width}x0`])) return Promise.resolve({ ok: false, reason: 'bad request' });
  const bytes = job({ ...bitmap, data: Uint8Array.from(bitmap.data) }, model, media);
  return new Promise(resolve => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = v => { if (done) return; done = true; try { sock.destroy(); } catch (_) {} resolve(v); };
    sock.setTimeout(15000, () => finish({ ok: false, reason: 'timeout' }));
    sock.on('error', e => finish({ ok: false, reason: e.message }));
    // Written, then left open a moment: closing at once can cut the end of the job.
    sock.on('connect', () => sock.write(bytes, () => setTimeout(() => finish({ ok: true }), 1500)));
  });
}

module.exports = { discover, roll, print, job, MEDIA, headDots };
