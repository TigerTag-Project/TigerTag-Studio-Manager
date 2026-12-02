/**
 * printers/bambulab/skip-dialog.js — the "Skip objects" window of a LAN Bambu Lab (PROTOCOL.md §5.7).
 *
 * The window itself is shared (printers/skip-dialog.js). What is Bambu's own is the plate picture:
 * the .3mf's pick image paints each object in its own colour (id = B<<16 | G<<8 | R), so a tap on the
 * picture reads the pixel under it and finds its object.
 */
import { ctx } from '../context.js';
import { openSkipObjectsDialog } from '../skip-dialog.js';
import { bambuSkipState, bambuSkipObjects } from './index.js';

const rgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

export function openBambuSkipDialog(conn) {
  const pick = bambuSkipState(conn)?.pick;
  openSkipObjectsDialog({
    state: () => { const s = bambuSkipState(conn); return s && { list: s.list, skipped: s.skipped }; },
    skip: (ids) => bambuSkipObjects(conn, ids),
    mountPlate: (plate, api) => {
      const cv = document.createElement("canvas");
      cv.className = "bsk-cv"; cv.setAttribute("role", "img"); cv.setAttribute("aria-label", ctx.t("bblSkipPlate"));
      plate.append(cv);
      let idMap = null, W = 0, H = 0;

      function repaint() {
        if (!idMap) return;
        const c = cv.getContext("2d");
        const out = c.createImageData(W, H), px = out.data;
        const col = new Map();
        for (let p = 0; p < idMap.length; p++) {
          const id = idMap[p];
          if (!id) continue;
          let v = col.get(id);
          if (!v) { v = rgb(api.fill(id)); col.set(id, v); }
          const lift = api.isHover(id) ? 55 : 0;
          const o = p * 4;
          px[o] = Math.min(255, v[0] + lift); px[o + 1] = Math.min(255, v[1] + lift); px[o + 2] = Math.min(255, v[2] + lift); px[o + 3] = 255;
        }
        c.putImageData(out, 0, 0);
      }

      // Read the pick image once; every tap and hover is a lookup in `idMap`.
      const img = new Image();
      img.onload = () => {
        W = img.naturalWidth; H = img.naturalHeight; cv.width = W; cv.height = H;
        const c = cv.getContext("2d", { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        const data = c.getImageData(0, 0, W, H).data;
        idMap = new Int32Array(W * H);
        let found = 0;
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
          if (data[i + 3] < 200) continue;                       // anti-aliased edges would invent ids
          const id = (data[i + 2] << 16) | (data[i + 1] << 8) | data[i];
          if (api.has(id)) { idMap[p] = id; found++; }
        }
        plate.hidden = found === 0;                              // no object found on the picture: the list alone
        repaint();
      };
      if (pick) img.src = pick;

      const at = (e) => {
        if (!idMap) return 0;
        const r = cv.getBoundingClientRect();
        const x = Math.floor((e.clientX - r.left) * W / r.width), y = Math.floor((e.clientY - r.top) * H / r.height);
        return x >= 0 && y >= 0 && x < W && y < H ? idMap[y * W + x] : 0;
      };
      cv.addEventListener("pointermove", (e) => api.setHover(at(e) || null));
      cv.addEventListener("pointerleave", () => api.setHover(null));
      cv.addEventListener("click", (e) => { const id = at(e); if (id) api.toggle(id); });
      return { repaint };
    },
  });
}
