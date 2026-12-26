/**
 * renderer/monitor/monitor-preload.js — the menu bar panel's bridge. Minimal on purpose:
 * snapshots in, four safe commands out, no address and no credential either way
 * (services/monitor.js relays, renderer/printers/status.js answers).
 */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('monitorAPI', {
  ready:      ()                => ipcRenderer.send('monitor:ready'),
  onSnapshot: (cb)              => ipcRenderer.on('monitor:snapshot', (_, snap) => cb(snap)),
  onShown:    (cb)              => ipcRenderer.on('monitor:shown', (_, on) => cb(on)),
  onLook:     (cb)              => ipcRenderer.on('monitor:look', (_, look) => cb(look)),   // { theme, lang }
  command:    (key, action, on) => ipcRenderer.invoke('monitor:command', key, action, on),  // → was it sent
  still:      (key)             => ipcRenderer.invoke('monitor:still', key),                // → data URL or null
  stopStill:  (key)             => ipcRenderer.send('monitor:still-stop', key),
  height:     (h)               => ipcRenderer.send('monitor:height', h),
  hide:       ()                => ipcRenderer.send('monitor:hide'),
  openStudio: (key)             => ipcRenderer.send('monitor:show-studio', key),
  quit:       ()                => ipcRenderer.send('monitor:quit'),
});
