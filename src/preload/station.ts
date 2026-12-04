import { contextBridge, ipcRenderer } from 'electron';

import type { StationDesktopApi } from '../shared/stationDesktop';

contextBridge.exposeInMainWorld('station', {
  open: (profile) => ipcRenderer.invoke('station:open', profile),
  ports: (profile) => ipcRenderer.invoke('station:ports', profile),
  snapshot: (profile, after) => ipcRenderer.invoke('station:snapshot', profile, after),
  history: (profile, conversation, before) =>
    ipcRenderer.invoke('station:history', profile, conversation, before),
  command: (profile, command) => ipcRenderer.invoke('station:command', profile, command),
  changed: (profile, cursor) => ipcRenderer.invoke('station:changed', profile, cursor),
  cancelWatch: () => ipcRenderer.invoke('station:cancel-watch'),
} satisfies StationDesktopApi);
