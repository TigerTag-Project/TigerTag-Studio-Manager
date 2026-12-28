const { ipcRenderer } = require("electron"), fs = require("node:fs");
ipcRenderer.on("setup", (_e, glsl) => { try { ipcRenderer.send("ready", window.setup(glsl)); } catch (e) { ipcRenderer.send("failed", e.message); } });
ipcRenderer.on("draw", async (_e, o) => { try { if (o.logo) o.logo = new Uint8Array(fs.readFileSync(o.logo)); ipcRenderer.send("frame", new Uint8Array((await window.draw(o)).buffer)); } catch (e) { ipcRenderer.send("failed", e.message); } });
