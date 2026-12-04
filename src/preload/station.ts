import { contextBridge, ipcRenderer } from 'electron';

import type { StationDesktopApi } from '../shared/stationDesktop';

contextBridge.exposeInMainWorld('station', {
  conversation: (profile, id) => ipcRenderer.invoke('station:conversation', profile, id),
  contacts: (profile, radio, query) =>
    ipcRenderer.invoke('station:contacts', profile, radio, query),
  open: (profile) => ipcRenderer.invoke('station:open', profile),
  ports: (profile) => ipcRenderer.invoke('station:ports', profile),
  study: (profile, radio, span, before) =>
    ipcRenderer.invoke('station:study', profile, radio, span, before),
  receiverChanged: (profile, radio, after) =>
    ipcRenderer.invoke('station:receiver-changed', profile, radio, after),
  snapshot: (profile, after) => ipcRenderer.invoke('station:snapshot', profile, after),
  history: (profile, conversation, before) =>
    ipcRenderer.invoke('station:history', profile, conversation, before),
  command: (profile, command) => ipcRenderer.invoke('station:command', profile, command),
  changed: (profile, cursor) => ipcRenderer.invoke('station:changed', profile, cursor),
  cancelWatch: () => ipcRenderer.invoke('station:cancel-watch'),
} satisfies StationDesktopApi);
