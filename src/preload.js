const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args));

contextBridge.exposeInMainWorld('api', {
  isMac: process.platform === 'darwin',
  pathOf: (file) => webUtils.getPathForFile(file),
  getLanguage: () => ipcRenderer.invoke('get-language'),
  setLanguage: (lang) => ipcRenderer.invoke('set-language', lang),
  chooseVideos: () => ipcRenderer.invoke('choose-videos'),
  chooseBrowse: () => ipcRenderer.invoke('choose-browse'),
  listFolder: (folder) => ipcRenderer.invoke('list-folder', folder),
  splitPaths: (paths) => ipcRenderer.invoke('split-paths', paths),
  thumb: (file) => ipcRenderer.invoke('thumb', file),
  cancelProxy: (exceptId) => ipcRenderer.invoke('cancel-proxy', exceptId),
  addVideo: (file) => ipcRenderer.invoke('add-video', file),
  makeProxy: (id) => ipcRenderer.invoke('make-proxy', id),
  saveShot: (shot) => ipcRenderer.invoke('save-shot', shot),
  deleteShots: (ids) => ipcRenderer.invoke('delete-shots', ids),
  chooseFolder: (current) => ipcRenderer.invoke('choose-folder', current),
  exportShots: (opts) => ipcRenderer.invoke('export-shots', opts),
  exportGif: (opts) => ipcRenderer.invoke('export-gif', opts),
  cancelGif: () => ipcRenderer.invoke('cancel-gif'),
  openFolder: (folder) => ipcRenderer.invoke('open-folder', folder),
  onOpenFiles: on('open-files'),
  onProxyProgress: on('proxy-progress'),
  onGifProgress: on('gif-progress'),
  onCommand: on('command'),
});
