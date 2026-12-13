const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yuyelight', {
  getState: () => ipcRenderer.invoke('get-state'),
  savePrefs: (prefs) => ipcRenderer.invoke('save-prefs', prefs),
  loginMicrosoft: () => ipcRenderer.invoke('login-microsoft'),
  logoutMicrosoft: () => ipcRenderer.invoke('logout-microsoft'),
  launchGame: (options) => ipcRenderer.invoke('launch-game', options),
  verifyModpack: () => ipcRenderer.invoke('verify-modpack'),
  repairModpack: () => ipcRenderer.invoke('repair-modpack'),
  checkModpackUpdate: (manifestUrl) => ipcRenderer.invoke('check-modpack-update', manifestUrl),
  applyModpackUpdate: (manifestUrl) => ipcRenderer.invoke('apply-modpack-update', manifestUrl),
  listModpackBackups: () => ipcRenderer.invoke('list-modpack-backups'),
  restoreModpackBackup: (backupId) => ipcRenderer.invoke('restore-modpack-backup', backupId),
  getAddonsCatalog: () => ipcRenderer.invoke('get-addons-catalog'),
  searchAddons: (payload) => ipcRenderer.invoke('search-addons', payload),
  installOptionalAddon: (addonOrId) => ipcRenderer.invoke('install-optional-addon', addonOrId),
  cancelAddonDownload: () => ipcRenderer.invoke('cancel-addon-download'),
  uninstallOptionalAddon: (addonId) => ipcRenderer.invoke('uninstall-optional-addon', addonId),
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  checkUpdates: (channel) => ipcRenderer.invoke('check-updates', channel),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  cancelUpdateDownload: () => ipcRenderer.invoke('cancel-update-download'),
  installUpdateNow: () => ipcRenderer.invoke('install-update-now'),
  saveUpdaterSettings: (settings) => ipcRenderer.invoke('save-updater-settings', settings),
  runDiagnostics: () => ipcRenderer.invoke('run-diagnostics'),
  openInstanceFolder: () => ipcRenderer.invoke('open-instance-folder'),
  windowAction: (action) => ipcRenderer.send('window-action', action),
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('launch-progress', listener);
    return () => ipcRenderer.removeListener('launch-progress', listener);
  },
  onUpdateStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('update-status', listener);
    return () => ipcRenderer.removeListener('update-status', listener);
  },
});
