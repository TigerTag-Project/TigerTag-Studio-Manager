# The menu bar monitor

Every printer at a glance from the macOS menu bar or the Windows / Linux notification area,
and print tracking that goes on while Studio's window is closed.

## Who does what

| File | Role |
|---|---|
| `renderer/printers/print-events.js` | what just happened to a print: finished, failed, stopped on a problem |
| `renderer/printers/status.js` | the one snapshot of all printers, and the one door for commands |
| `renderer/inventory.js` (`_onPrinterData`, `_pushMonitor`, `_notifyPrint`) | feeds both when a printer's data arrives; words the notifications |
| `main.js` (`_syncTray`) | the icon, its menu, the settings file `tray-prefs.json` |
| `services/monitor.js` | the panel's window, the relay, notifications, open at login, the block on suspension |
| `renderer/monitor/` | the panel's page: `monitor.js` draws, `hold.js` is the press-and-hold, `demo.js` the made-up printers, `monitor-preload.js` the bridge |

## Tracking is not drawing

A hidden window runs **no** animation frame, and most brand drivers coalesce their redraws in one.
So each driver calls `ctx.onPrinterData(key)` at the top of its notify function, before any
frame: that is what print events, the quests' print counter, the notifications and the panel are
fed by. Timers in a hidden window still run once a second; sockets and IPC are not slowed.

Rules of `print-events.js` (its header has the why): a print already over when Studio starts says
nothing, a cancelled print is never an event, "idle" is believed after 20 s, "failed" after 5 s.
Known limits: Anycubic reports a stopped print as idle (no event); Creality only says printing /
complete / idle, so its failures are not told apart.

## The snapshot

`createPrinterStatus(host).snapshot()` →

```
{ v: 1, at: ms, printers: [{
    key, brand, name, model, online,
    state:   offline | connecting | ready | preparing | printing | paused | attention | done | failed,
    group:   problem | printing | done | ready | offline      (the order of the list)
    problem: { kind: filament | attention | failed, code } | null
    job:     { file, pct, remainSec, layer, layers, doneAt } | null
    temps:   { nozzles: [{ current, target, label, active }], bed, chamber } | null
    light:   true | false | null (none, or not known yet)
    units:   [{ label, slots: [{ label, material, color, loaded,
               spool: { name, color, grams, image } | null }] }]   (the inventory spool linked to the bay)
    camera:  true when a still picture can be asked for
    can:     { light, pause, resume, stop }
}] }
```

It carries **no** address, serial number, account, token or access code; keep it so: a later bridge
is meant to send this very object, minus `spool.image`, which is a picture this computer can load
(its cached file, or the product image's address).
A bay with a linked spool is drawn as on the printer's side card: the spool's picture, or a dot of its
colour on the machine's own square when it has none. The list and the detail read the same snapshot. It is sent only while the panel is open.

## The list

A row is the Tiger Touch's list row (Tiger-Touch, `firmware/main/ui/ui_cards.c`, `build_row`), in the
app's tokens: the maker's logo in one ink on a disc, the name over the state, the progress (figure, time
left, line, file), the nozzle over the bed, then light, pause / resume and stop. Every part is always
drawn: `--` when the printer does not answer, a key dimmed (`disabled`) while its order is not possible.
The state's word and the line share one colour: blue prints, amber paused, green done, red a problem,
a failure or a silent printer, grey connecting. Within a group, the next print to end is on top.
Rows are 50 px high and the panel 560 px wide, so about ten printers show without scrolling.

## The gear: printers shown, demo mode

Both choices are the panel's own, kept on this computer in its `localStorage`; the snapshot is not changed by them.

- **Printers shown** (`tigertag.monitor.hidden`: the keys of the hidden ones, so a new printer appears by
  itself). It only hides the row: the printer is still tracked and still notifies.
- **Demo mode** (`tigertag.monitor.demo`): the Tiger Touch's ten made-up printers (`demo.js`, after its
  `firmware/main/demo_mode.c`) replace the real ones, one per cent every 20 s, with a "Demo" tag. Their
  orders stay in the panel: nothing is sent to the main window. Real printers go on being tracked.
  Not to be confused with Studio's Demo printers (`docs/DEMO-MODE.md`), which are records of the account.

## Commands

`command(key, "light" | "pause" | "resume" | "stop", on?)`. No heating, no moving. Each is
checked against the printer's state at that moment, not the picture the user was looking at (a
Creality pause is a toggle). A read-only Bambu Lab (cloud) offers the light alone.

Pause / resume and Stop are held (1.2 s, 1.5 s). Rows and keys are never rebuilt: a snapshot patches them
in place, so a hold goes on through it. Releasing only ever cancels; a key that is dimmed or changes
meaning during a hold drops it. The list is not re-ordered while the pointer is over it.

## What a brand provides

Optional hooks next to `getTempHtml` in the brand's registration: `getTemps(p)` →
`{ nozzles: [[current, target, label?, active?]], bed: [current, target], chamber }`, `getLight(p)` → boolean or null,
`setLight(p, on)`, `getStill(p)` → `{ url } | { jpeg } | { dataUrl } | null` (may be a promise), `stopStill(p)` for a
camera that streams on demand. `controlJob`, `getUnits`, `isReadOnly` and `userCancelled` are reused.

No picture in the panel for: a Creality whose camera is WebRTC only, an Anycubic in cloud mode, a
printer showing an IP camera instead of its own.

## The icon and the settings (Settings → Always on)

| Setting | macOS | Windows / Linux |
|---|---|---|
| Icon | on by default (`menuBar`) | off by default: "Close to the notification area" (`closeToTray`) |
| Open at login | login item | login item (`--at-login`) / `~/.config/autostart/tiger-studio-manager.desktop` |
| Print notifications | on (`notifyPrints`) | same |

Opened by the login item, Studio loads without splash or window. A dev build only remembers "open at
login" and registers nothing. While a real printer prints and the icon is there, the computer is kept
from sleeping (`prevent-app-suspension`; the screen still turns off), except on battery. Demo printers never notify.

macOS refuses notifications from the dev app (`[monitor] notification failed: … UNErrorDomain 1` in the
log): the stock Electron is not properly signed. Whether one really appears is checked on a signed build.

The panel's window is created on the first click and destroyed a minute after it closes.
