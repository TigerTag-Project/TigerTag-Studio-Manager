/* The Electron half of scripts/spool-render.mjs: a hidden window with a GPU.
   argv: a JSON list of jobs { out, size, kind, finish, plastic, spp, passes, tag?, crop?, logo? }; each writes its floats to `out`. */
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "spool-render-")));
app.dock?.hide();
const fail = m => { console.error(m); app.exit(1); };
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  await win.loadFile(path.join(__dirname, "page.html"));
  const once = ch => new Promise(r => ipcMain.once(ch, (_e, v) => r(v)));
  ipcMain.on("failed", (_e, m) => fail(m));
  let t = Date.now(); const ready = once("ready");
  win.webContents.send("setup", fs.readFileSync(path.join(__dirname, "scene.glsl"), "utf8"));
  console.error(`${await ready}, shader ${Date.now() - t} ms`);
  for (const job of JSON.parse(fs.readFileSync(process.argv.at(-1), "utf8"))) {
    t = Date.now(); const got = once("frame"); win.webContents.send("draw", job);
    fs.writeFileSync(job.out, Buffer.from(await got)); console.error(`${path.basename(job.out)} ${((Date.now() - t) / 1000).toFixed(1)} s`);
  }
  app.exit(0);
}).catch(e => fail(e.stack));
