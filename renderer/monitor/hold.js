/**
 * renderer/monitor/hold.js — press-and-hold for the panel's Pause and Stop: the same gesture
 * and the same `.hold-progress` fill as setupHoldToConfirm() in inventory.js, for a page that
 * cannot import it, with one rule added because a new snapshot lands every second:
 *
 *   the order fires only when the hold REACHES ITS END on the very button it began on, still
 *   in the document, still shown and possible, and still meaning the same thing (`data-action`).
 *
 * Letting go never fires anything: whatever was redrawn meanwhile, a release only cancels.
 */
let _held = null;   // { btn, cancel }

export const holding = () => !!_held;
/** Give up the hold on this button (it was hidden, or its meaning changed). */
export function cancelHold(btn) { if (_held && (!btn || _held.btn === btn)) _held.cancel(); }

export function holdToConfirm(btn, msFor, onConfirm) {
  const fill = btn.querySelector(".hold-progress");
  const paint = (transition, width) => { fill.style.transition = transition; fill.style.width = width; };

  function start(e) {
    if (e.type === "pointerdown" && e.button !== 0) return;
    if (_held || btn.disabled) return;
    const ms = msFor(btn), action = btn.dataset.action;
    btn.classList.add("is-holding");
    paint("width 0s", "0%");
    fill.offsetWidth;   // reflow: the fill starts from zero
    paint(`width ${ms}ms linear`, "100%");
    const timer = setTimeout(() => {
      const sure = btn.isConnected && !btn.hidden && !btn.disabled && btn.dataset.action === action;
      end();
      if (!sure) return paint("width 0s", "0%");
      paint("width 0s", "100%");
      setTimeout(() => paint("width .15s ease-out", "0%"), 300);
      onConfirm(action);
    }, ms);
    const end = () => {
      clearTimeout(timer);
      _held = null;
      btn.classList.remove("is-holding");
      window.removeEventListener("pointerup", cancel, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("blur", cancel);
    };
    const cancel = () => { end(); paint("width .15s ease-out", "0%"); };
    _held = { btn, cancel };
    // On the window, not the button: the release counts wherever it happens.
    window.addEventListener("pointerup", cancel, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("blur", cancel);
  }

  btn.addEventListener("pointerdown", start);
  btn.addEventListener("pointerleave", () => cancelHold(btn));
  btn.addEventListener("contextmenu", e => { e.preventDefault(); cancelHold(btn); });
  btn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); });
  btn.addEventListener("keydown", e => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) start(e);
  });
  btn.addEventListener("keyup", () => cancelHold(btn));
}
