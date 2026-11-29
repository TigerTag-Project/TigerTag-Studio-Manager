/**
 * renderer/labels/ql-printer.js — prints labels on a Brother QL label printer on
 * the network (main.js `ql:*`, services/ql-printer.js). Reached from
 * ble-printer.js `printLabelsBle` when the default label printer is a network
 * one (tigertag.blePrinter `name` "net:<host>", `net` { host, port, model, name }).
 *
 *   printLabelsNet(makers, printer, template, { onStep, onProgress, stop })
 *       the same contract as printLabelsBle: one make({ dpi, template }) per label,
 *       onStep("connect" | "print"), onProgress(printed, total, label) after each,
 *       stop() ends after the current one; resolves { name, model, template, dpi,
 *       turned, printed, total }; an error carries `printed` and, for what the
 *       printer said, `ql`: "unreachable" | "roll" (it did not say which roll) |
 *       "error" (its error light is on).
 *
 * The roll is asked first (its printable width, and a die-cut label's length):
 * each label is drawn at 300 dpi, turned a quarter when that keeps it larger on
 * that roll, scaled down only when it does not fit, and sent as a 1-bit bitmap.
 */

const DPI = 300;   // every QL prints at 300 dpi

const qlError = (ql, msg) => Object.assign(new Error(msg || `ql ${ql}`), { ql });

// The label as a 1-bit bitmap ACROSS the head: { width, height, bytesPerRow, data }.
async function labelBitmap(lbl, roll) {
  const W = lbl.wDots, H = lbl.hDots;
  const svg = lbl.svg.replace(/width="[^"]*mm" height="[^"]*mm"/, `width="${W}" height="${H}"`);
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  const maxRows = roll.maxRows || Infinity;
  const fit = (across, along) => Math.min(1, roll.printable / across, maxRows / along);
  const turned = fit(H, W) > fit(W, H);
  const k = turned ? fit(H, W) : fit(W, H);
  const w = Math.max(1, Math.floor((turned ? H : W) * k)), h = Math.max(1, Math.floor((turned ? W : H) * k));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  if (turned) { g.translate(w, 0); g.rotate(Math.PI / 2); }
  g.drawImage(img, 0, 0, W * k, H * k);
  const px = g.getImageData(0, 0, w, h).data;
  const bytesPerRow = Math.ceil(w / 8), data = new Uint8Array(bytesPerRow * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (px[i + 3] > 127 && 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 128) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return { width: w, height: h, bytesPerRow, data };
}

export async function printLabelsNet(makers, printer, template, { onStep, onProgress, stop } = {}) {
  const api = window.electronAPI;
  if (!api?.qlRoll) throw new Error("network printing unavailable");
  if (!makers?.length) throw new Error("nothing to print");
  let printed = 0;
  try {
    onStep?.("connect");
    const roll = await api.qlRoll({ host: printer.host, port: printer.port, model: printer.model });
    if (!roll) throw qlError("unreachable");
    if (roll.error) throw qlError("error");
    if (!roll.printable) throw qlError("roll");
    const lbls = makers.map(mk => mk({ dpi: DPI, ...(template ? { template } : {}) }));
    for (const lbl of lbls) {
      onStep?.("print");
      const bitmap = await labelBitmap(lbl, roll);
      const res = await api.qlPrint({ host: printer.host, port: printer.port, model: printer.model, bitmap, media: roll });
      if (!res?.ok) throw qlError("unreachable", res?.reason);
      printed++;
      onProgress?.(printed, lbls.length, lbl);
      if (printed < lbls.length && stop?.()) break;
    }
    return { name: printer.name || printer.model, model: printer.model, template: lbls[0].template, dpi: DPI, turned: false, printed, total: lbls.length };
  } catch (e) {
    e.printed = printed;
    throw e;
  }
}
