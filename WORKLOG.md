# Worklog — v2.64.0 (in progress)

## Added
- Klipper: filament memory on plain extruders, through the TigerTag macro (recode of PR #371).
  With `gcode_macro TIGERTAG_SPOOL` on the printer, each extruder shows the spool the macro
  keeps (material, brand, sub-type, colour; tag "TigerTag" on the card) and a click opens the
  shared filament sheet, whose Apply sends `TIGERTAG_SPOOL TOOL= MATERIAL= BRAND= SUBTYPE= COLOR=`
  (`renderer/printers/klipper/core.js` `buildSlots` / `klipperWriteSlot`, `filament-edit.js`).
  The sheet is reached as the host service `ctx.openFilamentEditSheet` (`renderer/printers/context.js`,
  bound in `renderer/inventory.js`), so the plugin imports nothing of Snapmaker's
  (`renderer/printers/snapmaker/index.js` `openFilamentEditSheet` / `sfeOpen` / `sfeSaveElsewhere`).
- Klipper: one-click install of that macro (`renderer/printers/klipper/macro-install.js`). Without
  it, the filament card says "Make each extruder remember its spool" and every extruder opens a
  window listing six steps, each lit as it runs: check the printer is free (not printing, config
  folder writable), back up printer.cfg (`printer-tigertag-<date>.cfg`), add `tigertag.cfg` (+
  `[save_variables]` when missing), add `[include tigertag.cfg]` at the top of printer.cfg, restart
  Klipper, check the macro answers. Klipper refusing the config puts printer.cfg back and restarts
  it; a read-only config shows the three steps by hand (save the file, upload, add the line).
  `tigertag.cfg` is TigerSpool's file byte for byte. Main side (`main.cjs`): `upload` (a `*.cfg` at
  the config root only), `/printer/restart`, `/server/files/roots`, `/server/files/config/<x>.cfg`
  (read as text). Styles in `klipper.css`; 34 strings in the plugin's table (`klipperMem*`,
  11 locales); protocol in `renderer/printers/klipper/PROTOCOL.md` §7a′, host services in
  `docs/PRINTER-PLUGINS.md`.
- Demo mode: every demo Klipper plays that install — a config folder with a printer.cfg,
  `/server/files/roots`, config read / upload, `/printer/restart` (startup 1.5 s), then the
  `TIGERTAG_SPOOL` macro and its `spools` once printer.cfg includes tigertag.cfg
  (`services/demo/faces/klipper.js`, `docs/DEMO-MODE.md`). That config folder survives a restart
  of Studio like a real SD card: each demo printer gets its own folder,
  `userData/demo/<brand>/<id>/` (`dataDir`, passed by `main.js` through `services/demo/index.js`),
  holding `config/*.cfg` and, while a `[save_variables]` section exists, the spools
  (`variables.json`). Never deleted: a record missing from a sync may belong to another account.
- Racks: rows and columns can be named (#286, #361). "Name the rows and columns", folded under the
  rack's dimensions (open when the rack has names), gives one small field per row (6 characters)
  and per column (4), the default letter / number as placeholder; two rows or two columns showing
  the same name refuse Save. Display only: a spool still points at the level / position indexes,
  so renaming moves nothing; the rack stores `levelLabels` / `positionLabels` (string arrays,
  written only when a name is set, removed when all are cleared). Every place showing where a
  spool stands goes through `rackSlotLabel` — Storage view (row and column headers, slot tips),
  the spool's storage line, the .xlsx export, the TigerScale card (host service
  `ctx.rackSlotLabel`): row name + column name ("PLA3", "B7F"), a dash where they would run
  together ("B7-3"). A rack with names shows them all the time, its name column as wide as the
  longest; the names are part of the Storage view's two render signatures (`_rackStructureSig`,
  `_rackViewSig` through `_rackLabelsSig`), so a rename redraws the rack at once
  (`rackLevelLabel`, `rackPositionLabel`, `_renderRackLabelInputs`, `renderer/inventory.js`;
  `.rec-labels*`, `renderer/css/60-modals.css`; `.rp-rack--named`, `--lbl`,
  `renderer/css/30-racks.css`; `docs/firestore-schema.md`, and the integration guide's data model).
  No Firestore rule change (racks are owner-written, no field list). The AI assistant tools still
  give level / position indexes. i18n: `rackLabelsToggle`, `rackLabelsHint`, `rackLevelLabels`,
  `rackPositionLabels`, `rackLabelsDuplicate` (11 locales).
- Tiger Quests › Today, streak card: arrows on each side of the week's pills step back through past
  weeks (won, frozen, missed days) and up to 4 weeks ahead (the days to play), with the week's
  name above the pills ("This week", "Last week", "Next week", else its date range from `Intl`).
  A palier day carries the flame in its pill: dark on a won one, orange on one ahead. Drawn from
  what is already loaded — the daily doc's 14-day `history` plus the live streak walked back from
  `lastFullDay` — no extra read; older days show a faint outline and the back arrow stops there.
  A Week | Month switch in the card's head (the app's sliding switch, small, a soft orange pill)
  shows instead a month
  calendar, Monday first: won days orange and frozen days icy, joined into one band along each
  row, today dashed, paliers with the flame; ‹ › step through the months the same data covers and
  one month ahead; under the month's name, its days won (· frozen), or for a month not started yet
  its streak bonuses ahead. Arrows and the switch repaint only that part; leaving the view brings
  it back to this week / month (`streakDays`, `streakDayOf`, `streakWeek`, `streakMonth`,
  `streakWeekHtml`, `streakMonthHtml`, `streakCalSegHtml`, `paintWeek`, `paintMonth`,
  `paintCalMode`, `renderer/quests/index.js`; `.qd-wk-*`, `.qd-cal-seg`, `.qd-month`, `.qd-mo-*`,
  `.qd-pip.is-palier` / `.is-unknown`, `renderer/quests/quests.css`; `docs/QUESTS.md`).
  i18n: `questsWeekThis`, `questsWeekLast`, `questsWeekNext`, `questsWeekShowPrev`,
  `questsWeekShowNext`, `questsViewWeek`, `questsViewMonth`, `questsStreakViewAria`,
  `questsMonthShowPrev`, `questsMonthShowNext`, `questsMonthWon`, `questsMonthFrozen`,
  `questsMonthPaliers` (11 locales).

## Changed
- Electron 41 → 45.5.0 (maintenance; Electron 41 is out of support). Chromium 156, Node 24.22.3.
  No new API adopted. `package.json` (`electron ^45.5.0`); `package-lock.json` also moves `nan`
  2.28 → 2.30 (the V8 of Electron 45 needs it for `@pokusew/pcsclite`, the NFC reader) and
  `node-abi` 4.33 → 4.43 (so `electron-rebuild` knows Electron 45); `node-hid` and serialport
  rebuild unchanged. The Firebase sign-in popup (the Google fallback when the browser sign-in
  fails) is no longer opened with `sandbox: false`: since Electron 45 a child window whose sandbox
  differs from its opener's opens with no `window.opener`, which would have broken the popup
  (`main.js` `setWindowOpenHandler`). Label PNG export waits for the offscreen window's first
  frame before capturing it (`_captureFirstFrame`, `main.js` `label:render`): on Electron 45 an
  immediate `capturePage()` failed every time with "UnknownVizError" (about one time in two
  already on 41); the PNG now also comes out at the label's exact dot size (offscreen windows
  render at scale 1.0 since Electron 42). Electron 45 needs macOS 13 or later and 64-bit Windows; the
  Electron binary is now fetched on first `electron .` run rather than by `npm install`.
- Catalogue: a search whose results are all in brands the user does not follow now says which.
  One line ("Nothing in the brands you follow, but N products elsewhere"), the brands followed as
  chips (4 at most, then "+N"), the brands with results as rows — name, product count, a
  "Follow <brand>" key that adds it at once (its products show, the search kept) — most results
  first, 5 shown and "Show the N others" for the rest, then "Manage all my brands" opening the
  panel. Layout from a ChatGPT mockup (`_catElsewhereHTML`, `renderer/inventory.js`; `.cv-ew-*`,
  `renderer/css/70-detail-misc.css`). i18n: added `catBrandsElsewhereTitle`, `catBrandsYouFollow`,
  `catBrandsWithResults`, `catBrandsProducts`, `catBrandsFollow`, `catBrandsShowMore`,
  `catBrandsManageAll` (11 locales); removed `catBrandsElsewhere`, `catBrandsElsewhereCta`
  (`docs/i18n-keys.md`).
- Catalogue: a search found in no brand at all keeps "Nothing in the catalogue" and its create
  key, and now also names the brands it ran in when the user follows only some ("You follow"
  chips, then "Manage all my brands") — the same chips as above, through `_catFollowedHTML`
  (`renderer/inventory.js`; `.cv-empty-cta + .cv-ew-followed`, `renderer/css/70-detail-misc.css`).
- Printers › Cameras view: the "Cameras" play / pause key of the board (#272) is now on the camera
  wall's bar too. Pause: each card keeps its place and size and shows a play key in its frame,
  every stream is closed (Bambu Lab, Creality, FlashForge, Anycubic stopped; URL feeds and external
  cameras go with their element; the machine open in the side panel keeps its feed) and Bambu Lab /
  Anycubic connect without their camera while it lasts. Play (the bar key or a card's key) rebuilds
  the wall and starts every feed. Kept for the session (`_camWallPaused`, `_camWallSetPaused`,
  `_renderPrinterCam`, `renderer/inventory.js`; `.cam-wall-paused`, `renderer/css/40-printers.css`;
  existing keys `boardCamAllLabel` / `boardCamPlayAll` / `boardCamStopAll`).
- Printers: an empty Bambu Lab AMS tray and an empty or unmounted Anycubic ACE slot say "No
  filament" (`snapNoFilament`, as Snapmaker and Elegoo) instead of "?", which reads as "chip not
  read" in the slicers (#270; `renderer/printers/bambulab/cards.js`,
  `renderer/printers/anycubic/cards.js`, `renderer/printers/anycubic/PROTOCOL.md`). The "?" stays
  where it means that: filament present but not identified (Creality, Klipper).
- Launch: the printers and the racks of the last session show at once, like the spools, instead
  of waiting for Firestore's first snapshot (measured 21–35 s on a cold start with a large local
  Firestore cache; now ~0.9 s, with the spools). Each is kept as a local copy, `tigertag.printers.<uid>`
  and `tigertag.racks.<uid>` (`Cache`), written when the listeners answer and painted in
  `subscribePrinters` / `subscribeRacks`; each printer brand's slice is replaced when its listener
  answers. A copy is for drawing only: copied printers are tagged `_cached` and skipped by the
  auto-connect loops (grid, table, cameras), `syncAllPrinterUnits`, demo faces and the always-on
  connections; copied racks leave the automation barrier (`_racksLoadedFor`) up. Removing an
  account clears both copies (`renderer/inventory.js`, `.agents/rules/paint-last-known.md`,
  `CLAUDE.md`).
- Printer board (plan view): an empty or unmounted bay square shows no "?" any more (#270; outline
  or colour ring alone, the tip names the bay; `renderer/inventory.js`).
- Cold-start trace (`window._coldStartTrace()`): more marks, `auth-restored` (the saved session is
  back), `cache-paint` (inventory painted from the local copy), `racks-cache-paint`,
  `printers-cache-paint` and `printers-first-snapshot` (every brand's printers answered)
  (`renderer/inventory.js`).

## Fixed
- Bambu Lab camera: a play right after a pause (board or camera wall) started nothing for 20 s —
  a picture already on its way when the stream was stopped landed a moment later and made the
  camera look running. Pictures are now dropped for 3 s after a deliberate stop unless a start was
  asked since (`camStoppedAt`, `renderer/printers/bambulab/index.js`).
- Bambu Lab cloud: a printer switched off now goes "Offline" instead of staying "Online" with its
  last state for as long as Studio runs (#376). The account's broker stays up when a machine is
  off, but it publishes `{"event":{"event":"client.disconnected"}}` on the machine's report topic:
  that marks it offline at once (it used to count as a report and kept it "connected"), and
  `client.connected` asks for a pushall, whose report brings it back. That event is not retained,
  so as a fallback a cloud printer silent for 20 s is looked up in the account's machine list
  (`online`, one REST call for the account, at most every 60 s, from a 10 s watchdog) and marked
  offline when it says `online: false` — this covers a machine already off at launch. A cloud
  printer marked offline keeps its session (no rebuild on render). Checked on a real account: P1P
  off at launch → Offline after ~30 s; X1C switched off → the event arrived ~10 s later, the list
  only after ~2 min (`renderer/printers/bambulab/index.js` `_cloudLivenessCheck`,
  `PROTOCOL.md` §17.5 / §17.6).
- Printer units (AMS, CFS, Canvas…) no longer rewritten to Firestore in a loop
  (`syncPrinterUnits`, `renderer/inventory.js`). Firestore does not keep a map's key order, so a
  stored slot `hw` read back as `{trayId, amsId}` differed from the live `{amsId, trayId}` under
  `JSON.stringify`: every live tick rewrote the unit with a new `seenAt` (~50,000 device writes an
  hour across the fleet, 2.62.0 and 2.63.0 on Windows). Now:
  - the comparison (`_unitBare`) sorts keys at every depth (`_stableJson`);
  - a reading this session already wrote is never written again (`_unitLastWritten`), whatever
    the stored copy looks like — this also ends a ping-pong between two computers on one account;
  - at most one units write per printer every 30 s (`UNITS_WRITE_MIN_MS`); a unit that appears
    or goes is written at once, a change inside the window by a trailing call at its end.

## Removed

## i18n
