'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('suno', {
  download: (link) => ipcRenderer.invoke('download', link),
  library: () => ipcRenderer.invoke('library'),
  openFolder: (file) => ipcRenderer.invoke('open-folder', file),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  chooseCover: () => ipcRenderer.invoke('cover:choose'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  chooseFolder: () => ipcRenderer.invoke('settings:choose-folder'),
  resetFolder: () => ipcRenderer.invoke('settings:reset'),
  onProgress: (callback) => {
    ipcRenderer.on('progress', (_event, payload) => callback(payload));
  },
});
