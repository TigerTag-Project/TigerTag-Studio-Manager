/**
 * printers/creality/skip-dialog.js — the "Skip objects" window of a Creality (PROTOCOL.md "Skip objects").
 *
 * The window itself is shared (printers/skip-dialog.js). What is Creality's own is the plate picture:
 * the printer sends each object's outline in bed millimetres (y toward the back), so the plate is drawn
 * from those outlines on the bed Moonraker reports — no per-model table, any bed size.
 */
import { ctx } from '../context.js';
import { openSkipObjectsDialog } from '../skip-dialog.js';
import { creSkipState, creSkipObjects } from './index.js';

const NS = "http://www.w3.org/2000/svg";
const GRID_MM = 20;
const el = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };

/** The drawn area: the bed, grown to hold every outline (so nothing is ever cut off), or the outlines alone. */
function area(st) {
  const pts = st.objects.flatMap(o => o.polygon);
  let x0 = st.bed?.x0 ?? Infinity, y0 = st.bed?.y0 ?? Infinity, x1 = st.bed?.x1 ?? -Infinity, y1 = st.bed?.y1 ?? -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (!st.bed) { const m = Math.max(20, (x1 - x0 + y1 - y0) / 8); x0 -= m; y0 -= m; x1 += m; y1 += m; }
  return { x0, y0, x1, y1 };
}

export function openCreSkipDialog(conn) {
  openSkipObjectsDialog({
    noReplyKey: "creSkipNoReply",
    state: () => { const s = creSkipState(conn); return s && { list: s.list, skipped: s.skipped }; },
    skip: (names) => creSkipObjects(conn, names),
    mountPlate: (plate, api) => {
      const svg = el("svg", { class: "bsk-svg", role: "img", "aria-label": ctx.t("bblSkipPlate") });
      const grid = el("path", { class: "bsk-grid" });
      const shapes = new Map();   // name → <polygon>
      let drawn = "";
      svg.append(grid);
      plate.append(svg);

      function layout(st) {
        const a = area(st), w = a.x1 - a.x0, h = a.y1 - a.y0;
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        // The bed's y points toward the back, the screen's toward the bottom: flip y.
        const px = (x) => x - a.x0, py = (y) => a.y1 - y;
        let g = "";
        for (let x = Math.ceil(a.x0 / GRID_MM) * GRID_MM; x < a.x1; x += GRID_MM) g += `M${px(x)} 0V${h}`;
        for (let y = Math.ceil(a.y0 / GRID_MM) * GRID_MM; y < a.y1; y += GRID_MM) g += `M0 ${py(y)}H${w}`;
        grid.setAttribute("d", g);
        for (const o of st.objects) {
          if (!o.polygon.length) continue;
          let poly = shapes.get(o.name);
          if (!poly) {
            poly = el("polygon", { class: "bsk-obj" });
            poly.addEventListener("click", () => api.toggle(o.name));
            poly.addEventListener("pointerenter", () => api.setHover(o.name));
            poly.addEventListener("pointerleave", () => api.setHover(null));
            shapes.set(o.name, poly); svg.append(poly);
          }
          poly.setAttribute("points", o.polygon.map(([x, y]) => `${px(x)},${py(y)}`).join(" "));
        }
        plate.hidden = shapes.size === 0;                 // no outline at all: the grid of names alone
      }

      function repaint() {
        const st = creSkipState(conn);
        if (!st) return;
        const sig = JSON.stringify([st.bed, st.objects]);
        if (sig !== drawn) { drawn = sig; layout(st); }   // the bed arrives a moment after the objects
        for (const [name, poly] of shapes) {
          poly.setAttribute("fill", api.fill(name));
          poly.classList.toggle("is-hv", api.isHover(name));
        }
      }
      repaint();
      return { repaint };
    },
  });
}
