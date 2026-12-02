/**
 * printers/bambulab/skip-dialog.js — the "Skip objects" window of a LAN Bambu Lab (PROTOCOL.md §5.7).
 *
 * The plate is drawn from the .3mf's pick image: each object is painted in its own colour
 * (id = B<<16 | G<<8 | R), so a tap on the picture reads the pixel under it and finds its object.
 * The list beside it gives the names. Several objects can be ticked, one held confirmation sends
 * them all in one `skip_objects` command, and the printer's own report (`print.s_obj`) says whether
 * it obeyed.
 */
import { openDialog } from '../../dialog.js';
import { ctx } from '../context.js';
import { bambuSkipState, bambuSkipObjects } from './index.js';

const PALETTE = ["#5b8def", "#e08a5b", "#4fbf9a", "#a58bef", "#e0c25b", "#d46a9a"];
const SKIPPED = "#3a4152", SELECTED = "#ff7a18";
const HOLD_MS = 1500;   // an object skipped cannot come back: hard-destructive hold (hold-to-confirm.md)

const rgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

export function openBambuSkipDialog(conn) {
  const first = bambuSkipState(conn);
  if (!first) return;
  const { t, esc } = ctx;
  const body = `
    <div class="bsk">
      <p class="bsk-help">${esc(t("bblSkipHelp"))}</p>
      <div class="bsk-plate" hidden><canvas class="bsk-cv" role="img" aria-label="${esc(t("bblSkipPlate"))}"></canvas></div>
      <div class="bsk-list"></div>
      <p class="bsk-note">${esc(t("bblSkipNote"))}</p>
      <p class="bsk-msg" aria-live="polite"></p>
    </div>`;

  openDialog({
    icon: "skip-forward", title: t("bblSkipRow"), cls: "bsk-dlg", body,
    actions: [{ id: "skip", kind: "danger", label: t("bblSkipNone") }, { id: "close", label: t("tutoClose") }],
    wire: (card, close) => {
      const cv = card.querySelector(".bsk-cv"), plate = card.querySelector(".bsk-plate");
      const list = card.querySelector(".bsk-list"), msg = card.querySelector(".bsk-msg");
      const go = card.querySelector('[data-dlg="skip"]'), goTxt = go.querySelector(".dlg-act-txt");
      const sel = new Set();
      let hv = null, busy = false, idMap = null, W = 0, H = 0;
      const present = new Set();
      const colors = new Map(first.list.map((o, i) => [o.id, rgb(PALETTE[i % PALETTE.length])]));
      const state = () => bambuSkipState(conn);
      const skippedNow = () => new Set(state()?.skipped || first.skipped);

      const say = (text, err = false) => { msg.textContent = text; msg.classList.toggle("is-err", err); };

      function paint() {
        if (!idMap) return;
        const c = cv.getContext("2d");
        const out = c.createImageData(W, H), px = out.data, sk = skippedNow();
        for (let p = 0; p < idMap.length; p++) {
          const id = idMap[p];
          if (!id) continue;
          const col = sk.has(id) ? rgb(SKIPPED) : sel.has(id) ? rgb(SELECTED) : colors.get(id);
          const lift = hv === id && !sk.has(id) ? 55 : 0;
          const o = p * 4;
          px[o] = Math.min(255, col[0] + lift); px[o + 1] = Math.min(255, col[1] + lift); px[o + 2] = Math.min(255, col[2] + lift); px[o + 3] = 255;
        }
        c.putImageData(out, 0, 0);
      }

      function renderList() {
        const sk = skippedNow();
        list.innerHTML = first.list.map(o => {
          const done = sk.has(o.id), on = sel.has(o.id);
          const c = done ? SKIPPED : PALETTE[first.list.indexOf(o) % PALETTE.length];
          return `<div class="bsk-li${done ? " is-done" : ""}${on ? " is-on" : ""}${hv === o.id && !done ? " is-hv" : ""}" data-id="${o.id}" role="checkbox" aria-checked="${on}" tabindex="${done ? -1 : 0}">
            <span class="bsk-cb">${on ? "&#10003;" : ""}</span><span class="bsk-sw" style="background:${c}"></span>
            <span class="bsk-nm">${esc(o.name || `#${o.id}`)}${done ? ` <small>(${esc(t("bblSkipAlready"))})</small>` : ""}</span>
            <small class="bsk-id">#${o.id}</small></div>`;
        }).join("");
        goTxt.textContent = sel.size ? t("bblSkipGo", { n: sel.size }) : t("bblSkipNone");
        go.classList.toggle("is-idle", !sel.size);
      }

      const refresh = () => { paint(); renderList(); };
      function toggle(id) {
        if (busy || skippedNow().has(id) || !colors.has(id)) return;
        if (sel.has(id)) sel.delete(id); else sel.add(id);
        say(""); refresh();
      }
      function setHover(id) {
        const next = id && !skippedNow().has(id) ? id : null;
        if (next !== hv) { hv = next; refresh(); }
      }

      // The picture: read the pick image once; every tap and hover is a lookup in `idMap`.
      const img = new Image();
      img.onload = () => {
        W = img.naturalWidth; H = img.naturalHeight; cv.width = W; cv.height = H;
        const c = cv.getContext("2d", { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        const data = c.getImageData(0, 0, W, H).data;
        idMap = new Int32Array(W * H);
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
          if (data[i + 3] < 200) continue;                       // anti-aliased edges would invent ids
          const id = (data[i + 2] << 16) | (data[i + 1] << 8) | data[i];
          if (colors.has(id)) { idMap[p] = id; present.add(id); }
        }
        plate.hidden = present.size === 0;                       // no object found on the picture: the list alone
        refresh();
      };
      if (first.pick) img.src = first.pick;

      const at = (e) => {
        if (!idMap) return 0;
        const r = cv.getBoundingClientRect();
        const x = Math.floor((e.clientX - r.left) * W / r.width), y = Math.floor((e.clientY - r.top) * H / r.height);
        return x >= 0 && y >= 0 && x < W && y < H ? idMap[y * W + x] : 0;
      };
      cv.addEventListener("pointermove", (e) => setHover(at(e)));
      cv.addEventListener("pointerleave", () => setHover(0));
      cv.addEventListener("click", (e) => { const id = at(e); if (id) toggle(id); });
      const rowId = (e) => { const r = e.target.closest(".bsk-li"); return r ? Number(r.dataset.id) : 0; };
      list.addEventListener("click", (e) => { const id = rowId(e); if (id) toggle(id); });
      list.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { const id = rowId(e); if (id) { e.preventDefault(); toggle(id); } } });
      list.addEventListener("mouseover", (e) => setHover(rowId(e)));
      list.addEventListener("mouseleave", () => setHover(0));

      // The held confirmation: one command for everything ticked, then the printer's own report decides.
      ctx.setupHoldToConfirm?.(go, HOLD_MS, () => {
        if (!sel.size || busy) return;
        const ids = [...sel];
        busy = true; say(t("bblSkipAsking"));
        bambuSkipObjects(conn, ids);
        let tries = 0;
        const wait = setInterval(() => {
          tries++;
          const sk = skippedNow();
          if (ids.every(id => sk.has(id))) {
            clearInterval(wait); busy = false; ids.forEach(id => sel.delete(id)); say(t("bblSkipOk")); refresh();
          } else if (tries >= 16 || !card.isConnected) {
            clearInterval(wait); busy = false; say(t("bblSkipNoReply"), true);
          }
        }, 500);
      }, { hint: false });

      // While it is open: follow the printer (new s_obj), and leave when the print is over.
      const timer = setInterval(() => {
        if (!card.isConnected) { clearInterval(timer); return; }
        if (!state()) { clearInterval(timer); close(); return; }
        refresh();
      }, 1500);

      renderList();
    },
  });
}
