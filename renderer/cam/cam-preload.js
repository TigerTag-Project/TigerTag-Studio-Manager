/**
 * renderer/cam/cam-preload.js
 *
 * Dedicated IPC bridge for the detached camera window.
 * Kept intentionally minimal — no inventory, no RFID, no Firebase.
 */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('camAPI', {
  /** Called once after the window loads — receives the initial camera list. */
  onInit: (cb) =>
    ipcRenderer.on('cam:init', (_, cameras) => cb(cameras)),

  /** Called when the main window pushes an updated camera list (online state changed). */
  onUpdate: (cb) =>
    ipcRenderer.on('cam:update', (_, cameras) => cb(cameras)),

  /** The user switched the app's language: cb(lang) — one of the 11 locale codes. */
  onLang: (cb) =>
    ipcRenderer.on('cam:lang', (_, lang) => cb(lang)),

  /** Bambu Lab JPEG frames forwarded from the main process.
   *  cb(key: string, buf: Uint8Array) — raw JPEG bytes */
  onBambuFrame: (cb) =>
    ipcRenderer.on('bambulab:cam-frame', (_, key, buf) => cb(key, buf)),

  /** Anycubic JPEG frames (ffmpeg FLV remux) forwarded from the main process.
   *  cb(key: string, b64: string) */
  onAcuFrame: (cb) =>
    ipcRenderer.on('anycubic:cam-frame', (_, key, b64) => cb(key, b64)),
});

// External IP cameras (RTSP / MJPEG): ffmpeg in main, JPEG frames back to THIS window.
// Same channels as the main window's bridge (preload.js); no `test` here.
contextBridge.exposeInMainWorld('extCam', {
  start:    (opts)  => ipcRenderer.send('extcam:start', opts),
  stop:     (key)   => ipcRenderer.send('extcam:stop', key),
  onFrame:  (cb)    => ipcRenderer.on('extcam:frame',  (_, key, buf)    => cb(key, buf)),
  onStatus: (cb)    => ipcRenderer.on('extcam:status', (_, key, status) => cb(key, status)),
});
