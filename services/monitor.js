/**
 * services/monitor.js — the menu bar panel's window, the print notifications, "open at
 * login" and the block on app suspension while a printer works. Main process only.
 *
 * The tray icon itself stays in main.js (one icon for both uses: "close to the
 * notification area" and this panel). The printers live in the main window's page: this
 * file relays between that page and the panel, and keeps the last snapshot so the panel
 * paints at once. Reference: docs/MONITOR.md.
 */
'use strict';
const { app, BrowserWindow, Notification, ipcMain, powerMonitor, powerSaveBlocker, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIDTH = 400;
const CLOSED_KEEP_MS = 60_000;   // the hidden panel is destroyed after this: nothing left at rest
const ASK_TIMEOUT_MS = 8_000;
const LOGIN_FLAG = '--at-login';
const ACTIONS = new Set(['light', 'pause', 'resume', 'stop']);

/**
 * @param {object} host
 *   mainWindow()  → the main BrowserWindow or null
 *   showMain()    → bring it to the front
 *   quit()        → a real quit
 *   tray()        → the Tray or null
 *   url(file)     → the address of a renderer page
 *   look()        → { theme, lang }
 *   prefs()       → the live preferences object, with `notifyPrints` (and `openAtLoginDev`)
 *   savePrefs()
 */
function createMonitor(host) {
  let panel = null, panelReady = false, hiddenAt = 0, destroyTimer = null;
  let lastSnapshot = null, askId = 0, blocker = null;
  const asks = new Map();   // id → { resolve, timer }

  const alive = w => !!w && !w.isDestroyed();
  const toMain = (channel, ...args) => { const w = host.mainWindow(); if (alive(w)) w.webContents.send(channel, ...args); };
  const toPanel = (channel, ...args) => { if (alive(panel) && panelReady) panel.webContents.send(channel, ...args); };
  const fromPanel = e => alive(panel) && e.sender === panel.webContents;
  const fromMain = e => { const w = host.mainWindow(); return alive(w) && e.sender === w.webContents; };

  // ── The panel's window ─────────────────────────────────────────────────────
  function create() {
    const look = host.look();
    panel = new BrowserWindow({
      width: WIDTH, height: 320, show: false, frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),   // floats over a full-screen app, like a menu
      backgroundColor: look.theme === 'light' ? '#ffffff' : '#0e0e10',
      webPreferences: {
        preload: path.join(__dirname, '..', 'renderer', 'monitor', 'monitor-preload.js'),
        contextIsolation: true, nodeIntegration: false,
      },
    });
    const w = panel;
    panelReady = false;
    if (process.platform === 'darwin') w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.on('blur', () => { if (!w.webContents.isDevToolsOpened()) hide(); });
    w.on('closed', () => { if (panel === w) { panel = null; panelReady = false; toMain('monitor:open', false); } });
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const q = new URLSearchParams({ theme: look.theme, lang: look.lang, platform: process.platform });
    w.loadURL(`${host.url('monitor/monitor.html')}?${q}`);
  }

  // Under the icon (above it when the bar is at the bottom), inside the screen.
  function place() {
    const [w, h] = panel.getSize();
    const icon = host.tray()?.getBounds?.() || {};
    const hasIcon = icon.width > 0 && icon.height > 0;   // a Linux tray may give no position: use the pointer
    const at = hasIcon ? { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 } : screen.getCursorScreenPoint();
    const a = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).workArea;
    const top = at.y < a.y + a.height / 2;
    const x = Math.min(Math.max(at.x - w / 2, a.x + 8), a.x + a.width - w - 8);
    const y = top ? a.y + 6 : a.y + a.height - h - 6;
    panel.setPosition(Math.round(x), Math.round(y), false);
  }

  function show() {
    clearTimeout(destroyTimer);
    if (!alive(panel)) create();
    else toPanel('monitor:look', host.look());
    if (panelReady) reveal();
  }
  function reveal() {
    place();
    panel.show();
    panel.focus();
    if (lastSnapshot) toPanel('monitor:snapshot', lastSnapshot);
    toPanel('monitor:shown', true);
    toMain('monitor:open', true);
  }
  function hide() {
    if (!alive(panel) || !panel.isVisible()) return;
    panel.hide();
    hiddenAt = Date.now();
    toPanel('monitor:shown', false);
    toMain('monitor:open', false);
    clearTimeout(destroyTimer);
    destroyTimer = setTimeout(() => { if (alive(panel) && !panel.isVisible()) panel.destroy(); }, CLOSED_KEEP_MS);
  }
  // The click that closes the panel first takes its focus away: without the delay the same
  // click would open it again.
  function toggle() {
    if (alive(panel) && panel.isVisible()) return hide();
    if (Date.now() - hiddenAt < 250) return;
    show();
  }

  // ── Panel ⇄ main window ────────────────────────────────────────────────────
  ipcMain.on('monitor:ready', e => { if (!fromPanel(e)) return; panelReady = true; reveal(); });
  ipcMain.on('monitor:height', (e, h) => {
    if (!fromPanel(e) || !Number.isFinite(h)) return;
    const a = screen.getDisplayMatching(panel.getBounds()).workArea;
    const height = Math.round(Math.min(Math.max(h, 120), a.height - 24, 760));
    if (panel.getSize()[1] !== height) { panel.setSize(WIDTH, height, false); place(); }
  });
  ipcMain.on('monitor:hide', e => { if (fromPanel(e)) hide(); });
  ipcMain.on('monitor:quit', e => { if (fromPanel(e)) host.quit(); });
  ipcMain.on('monitor:show-studio', (e, key) => { if (fromPanel(e)) { hide(); openStudio(key); } });

  function openStudio(key) {
    host.showMain();
    if (typeof key === 'string' && key) ask({ what: 'show', key });
  }
  function ask(q) {
    if (!alive(host.mainWindow())) return Promise.resolve(null);
    const id = ++askId;
    return new Promise(resolve => {
      const timer = setTimeout(() => { asks.delete(id); resolve(null); }, ASK_TIMEOUT_MS);
      asks.set(id, { resolve, timer });
      toMain('monitor:ask', id, q);
    });
  }
  ipcMain.on('monitor:answer', (e, id, value) => {
    const a = fromMain(e) && asks.get(id);
    if (!a) return;
    asks.delete(id); clearTimeout(a.timer); a.resolve(value);
  });
  ipcMain.handle('monitor:command', (e, key, action, on) =>
    fromPanel(e) && ACTIONS.has(action) ? ask({ what: 'command', key: String(key), action, on: !!on }) : false);
  ipcMain.handle('monitor:still', (e, key) => (fromPanel(e) ? ask({ what: 'still', key: String(key) }) : null));
  ipcMain.on('monitor:still-stop', (e, key) => { if (fromPanel(e)) ask({ what: 'still-stop', key: String(key) }); });
  ipcMain.on('monitor:snapshot', (e, snap) => { if (fromMain(e)) { lastSnapshot = snap; toPanel('monitor:snapshot', snap); } });

  /* While a printer works, the computer may dim and lock but does not suspend Studio: a
     sleeping computer sees no print end. Only while the icon is there (that is what the user
     turned on to be told), and never on battery: a long print would empty a laptop. */
  let busy = false;
  function syncBlocker() {
    const want = busy && !!host.tray() && !powerMonitor.isOnBatteryPower();
    if (want && blocker == null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!want && blocker != null) { powerSaveBlocker.stop(blocker); blocker = null; }
  }
  powerMonitor.on('on-battery', syncBlocker);
  powerMonitor.on('on-ac', syncBlocker);
  ipcMain.on('monitor:printing', (e, on) => { if (fromMain(e)) { busy = !!on; syncBlocker(); } });

  // ── Notifications ──────────────────────────────────────────────────────────
  const shown = new Set();   // kept referenced, or a click on a collected one does nothing
  ipcMain.on('monitor:notify', (e, n) => {
    if (!fromMain(e) || !host.prefs().notifyPrints || !Notification.isSupported()) return;
    const note = new Notification({ title: String(n?.title || '').slice(0, 120), body: String(n?.body || '').slice(0, 240) });
    const done = () => shown.delete(note);
    note.on('click', () => { done(); openStudio(n?.key); });
    note.on('close', done);
    note.on('failed', (_ev, err) => { done(); console.warn('[monitor] notification failed:', err); });
    shown.add(note);
    if (shown.size > 30) shown.delete(shown.values().next().value);
    note.show();
  });

  // ── Open at login ──────────────────────────────────────────────────────────
  // macOS and Windows keep the login item themselves; Linux has the autostart folder.
  // A dev build only remembers the choice: registering it would start the bare Electron.
  const autostart = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'tiger-studio-manager.desktop');
  function getLogin() {
    if (!app.isPackaged) return host.prefs().openAtLoginDev === true;
    if (process.platform === 'linux') return fs.existsSync(autostart());
    return app.getLoginItemSettings(process.platform === 'win32' ? { args: [LOGIN_FLAG] } : {}).openAtLogin === true;
  }
  function setLogin(on) {
    if (!app.isPackaged) { host.prefs().openAtLoginDev = on; host.savePrefs(); return; }
    try {
      if (process.platform !== 'linux') {
        app.setLoginItemSettings({ openAtLogin: on, ...(process.platform === 'win32' ? { args: [LOGIN_FLAG] } : {}) });
      } else if (on) {
        const exe = process.env.APPIMAGE || process.execPath;   // an AppImage runs from a temporary mount
        fs.mkdirSync(path.dirname(autostart()), { recursive: true });
        fs.writeFileSync(autostart(), `[Desktop Entry]\nType=Application\nName=Tiger Studio Manager\nExec="${exe.replace(/(["`$\\])/g, '\\$1')}" ${LOGIN_FLAG}\nTerminal=false\n`);
      } else fs.rmSync(autostart(), { force: true });
    } catch (e) { console.warn('[monitor] open at login could not be changed:', e.message); }
  }
  /** This launch comes from the login item: start without opening the window. */
  const startedAtLogin = () => process.argv.includes(LOGIN_FLAG)
    || (process.platform === 'darwin' && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin === true);

  return { toggle, show, hide, close: () => { if (alive(panel)) panel.destroy(); }, syncBlocker, getLogin, setLogin, startedAtLogin };
}

module.exports = { createMonitor };
