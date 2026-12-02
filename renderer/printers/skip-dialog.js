/**
 * printers/skip-dialog.js — the "Skip objects" window shared by the brands that can drop one object
 * of a plate during a print (Bambu Lab: bambulab/skip-dialog.js, Creality: creality/skip-dialog.js).
 *
 * The window owns what is the same everywhere: the grid of objects, the ticks, the held confirmation
 * (one command for everything ticked, hold-to-confirm.md) and the wait for the printer's own report.
 * A brand supplies only what differs:
 *   state()      → { list: [{ id, name }], skipped: [id] } while a print can still lose objects, else null
 *   skip(ids)    → sends the command (the printer's next report says whether it obeyed)
 *   mountPlate   → (el, api) draws the plate picture in `el` and returns { repaint() };
 *                  it hides `el` itself when it has nothing to draw (the grid alone still works)
 * `api` gives the picture the window's state: has / fill / isHover / toggle / setHover.
 */
import { openDialog } from '../dialog.js';
import { ctx } from './context.js';

// Colours are theme tokens (00-base.css --plate-obj-*, --primary), read when the window opens:
// the Bambu plate repaints a canvas, which needs the values themselves.
const token = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const HOLD_MS = 1500;   // an object skipped cannot come back: hard-destructive hold (hold-to-confirm.md)

export function openSkipObjectsDialog({ state, skip, mountPlate, noReplyKey = "bblSkipNoReply" }) {
  const first = state();
  if (!first) return;
  const { t, esc } = ctx;
  const body = `
    <div class="bsk">
      <p class="bsk-help">${esc(t("bblSkipHelp"))}</p>
      <div class="bsk-plate" hidden></div>
      <div class="bsk-list"></div>
      <p class="bsk-note">${esc(t("bblSkipNote"))}</p>
      <p class="bsk-msg" aria-live="polite"></p>
    </div>`;

  openDialog({
    icon: "skip-forward", title: t("bblSkipRow"), cls: "bsk-dlg", body,
    actions: [{ id: "skip", kind: "danger", label: t("bblSkipNone") }, { id: "close", label: t("tutoClose") }],
    wire: (card, close) => {
      const plateEl = card.querySelector(".bsk-plate");
      const list = card.querySelector(".bsk-list"), msg = card.querySelector(".bsk-msg");
      const go = card.querySelector('[data-dlg="skip"]'), goTxt = go.querySelector(".dlg-act-txt");
      const key = (id) => String(id);
      const sel = new Set(), byKey = new Map(first.list.map(o => [key(o.id), o.id]));
      const PALETTE = [1, 2, 3, 4, 5, 6].map(i => token(`--plate-obj-${i}`, "#5b8def"));
      const SKIPPED = token("--plate-obj-skipped", "#3a4152"), SELECTED = token("--primary", "#ff7a18");
      const colors = new Map(first.list.map((o, i) => [key(o.id), PALETTE[i % PALETTE.length]]));
      let hv = null, busy = false, plate = null;
      const skippedNow = () => new Set((state()?.skipped || first.skipped).map(key));
      const say = (text, err = false) => { msg.textContent = text; msg.classList.toggle("is-err", err); };

      const api = {
        has: (id) => byKey.has(key(id)),
        fill: (id) => skippedNow().has(key(id)) ? SKIPPED : sel.has(key(id)) ? SELECTED : colors.get(key(id)),
        isHover: (id) => hv === key(id),
        toggle: (id) => toggle(key(id)),
        setHover: (id) => setHover(id == null ? null : key(id)),
      };

      function renderList() {
        const sk = skippedNow();
        list.innerHTML = first.list.map(o => {
          const k = key(o.id), done = sk.has(k), on = sel.has(k);
          return `<div class="bsk-li${done ? " is-done" : ""}${on ? " is-on" : ""}${hv === k && !done ? " is-hv" : ""}" data-id="${esc(k)}" role="checkbox" aria-checked="${on}" tabindex="${done ? -1 : 0}">
            <span class="bsk-cb">${on ? "&#10003;" : ""}</span><span class="bsk-sw" style="background:${done ? SKIPPED : colors.get(k)}"></span>
            <span class="bsk-nm">${esc(o.name || `#${o.id}`)}${done ? ` <small>(${esc(t("bblSkipAlready"))})</small>` : ""}</span>
            ${o.name && o.name !== k ? `<small class="bsk-id">#${esc(k)}</small>` : ""}</div>`;
        }).join("");
        goTxt.textContent = sel.size ? t("bblSkipGo", { n: sel.size }) : t("bblSkipNone");
        go.classList.toggle("is-idle", !sel.size);
      }
      const refresh = () => { plate?.repaint(); renderList(); };
      function toggle(k) {
        if (busy || skippedNow().has(k) || !byKey.has(k)) return;
        if (sel.has(k)) sel.delete(k); else sel.add(k);
        say(""); refresh();
      }
      function setHover(k) {
        const next = k && !skippedNow().has(k) ? k : null;
        if (next !== hv) { hv = next; refresh(); }
      }

      plate = mountPlate(plateEl, api);

      const rowKey = (e) => e.target.closest(".bsk-li")?.dataset.id || null;
      list.addEventListener("click", (e) => { const k = rowKey(e); if (k) toggle(k); });
      list.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { const k = rowKey(e); if (k) { e.preventDefault(); toggle(k); } } });
      list.addEventListener("mouseover", (e) => setHover(rowKey(e)));
      list.addEventListener("mouseleave", () => setHover(null));

      // The held confirmation: one command for everything ticked, then the printer's own report decides.
      ctx.setupHoldToConfirm?.(go, HOLD_MS, async () => {
        if (!sel.size || busy) return;
        const keys = [...sel];
        busy = true; say(t("bblSkipAsking"));
        try { await skip(keys.map(k => byKey.get(k))); } catch (_) { /* the report below decides */ }
        let tries = 0;
        const wait = setInterval(() => {
          tries++;
          const sk = skippedNow();
          if (keys.every(k => sk.has(k))) {
            clearInterval(wait); busy = false; keys.forEach(k => sel.delete(k)); say(t("bblSkipOk")); refresh();
          } else if (tries >= 16 || !card.isConnected) {
            clearInterval(wait); busy = false; say(t(noReplyKey), true);
          }
        }, 500);
      }, { hint: false });

      // While it is open: follow the printer (new report), and leave when the print is over.
      const timer = setInterval(() => {
        if (!card.isConnected) { clearInterval(timer); return; }
        if (!state()) { clearInterval(timer); close(); return; }
        refresh();
      }, 1500);

      renderList();
    },
  });
}
