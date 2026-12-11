'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('suno', {
  download: (link) => ipcRenderer.invoke('download', link),
  library: () => ipcRenderer.invoke('library'),
  openFolder: (file) => ipcRenderer.invoke('open-folder', file),
  onProgress: (callback) => {
    ipcRenderer.on('progress', (_event, payload) => callback(payload));
  },
});
