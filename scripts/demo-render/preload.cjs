const { ipcRenderer } = require("electron");
ipcRenderer.on("setup", (_e, glsl, exposure) => { try { ipcRenderer.send("ready", window.setup(glsl, exposure)); } catch (e) { ipcRenderer.send("failed", e.message); } });
ipcRenderer.on("draw", (_e, o) => { try { ipcRenderer.send("frame", window.draw(o)); } catch (e) { ipcRenderer.send("failed", e.message); } });
