/* The Electron half of scripts/demo-render-prints.mjs: a hidden window with a GPU.
   Reads jobs on stdin, one JSON a line, answers each with W×H×4 raw bytes on fd 3. */
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), readline = require("node:readline");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "demo-render-")));
app.dock?.hide();
const fail = m => { console.error(m); app.exit(1); };
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  await win.loadFile(path.join(__dirname, "page.html"));
  const once = ch => new Promise(r => ipcMain.once(ch, (_e, v) => r(v)));
  ipcMain.on("failed", (_e, m) => fail(m));
  const ready = once("ready"), t0 = Date.now();
  win.webContents.send("setup", fs.readFileSync(path.join(__dirname, "scene.glsl"), "utf8"), Number(process.env.EXPOSURE || 1));
  console.error(`${await ready}, shaders ${Date.now() - t0} ms`);
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const got = once("frame"); win.webContents.send("draw", JSON.parse(line));
    const b = Buffer.from(await got); let at = 0;
    while (at < b.length) { try { at += fs.writeSync(3, b, at); } catch (e) { if (e.code !== "EAGAIN") throw e; await new Promise(r => setTimeout(r, 1)); } }
  }
  app.exit(0);
}).catch(e => fail(e.stack));
