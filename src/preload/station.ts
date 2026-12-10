import { contextBridge, ipcRenderer } from 'electron';

import type { StationDesktopApi, StationSearchHit } from '../shared/stationDesktop';

contextBridge.exposeInMainWorld('station', {
  analyzerSources: (profile) => ipcRenderer.invoke('station:analyzer-sources', profile),
  analyzerPreview: (profile, url) => ipcRenderer.invoke('station:analyzer-preview', profile, url),
  message: (profile, id) => ipcRenderer.invoke('station:message', profile, id),
  copyMessageText: (text) => ipcRenderer.invoke('station:copy-message-text', text),
  linkPreview: (url) => ipcRenderer.invoke('station:link-preview', url),
  openWebLink: (url) => ipcRenderer.invoke('station:open-web-link', url),
  revealWifi: (profile, radio) => ipcRenderer.invoke('station:reveal-wifi', profile, radio),

  identityBackups: (profile) => ipcRenderer.invoke('station:identity-backups', profile),
  inspectIdentity: (profile, device) =>
    ipcRenderer.invoke('station:inspect-identity', profile, device),

  notify: (profile, conversation, message, contents) =>
    ipcRenderer.invoke('station:notify', profile, conversation, message, contents),
  clearNotifications: (profile, conversation) =>
    ipcRenderer.invoke('station:clear-notifications', profile, conversation),
  onNotificationOpen: (handler) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      profile: string,
      hit: StationSearchHit,
    ) => {
      handler(profile, hit);
    };
    ipcRenderer.on('station:notification-target', listener);
    return () => {
      ipcRenderer.off('station:notification-target', listener);
    };
  },

  roomHosts: (profile, radio, after) => ipcRenderer.invoke('station:rooms', profile, radio, after),
  roomOperation: (profile, id) => ipcRenderer.invoke('station:room-operation', profile, id),
  roomAction: (profile, command, password) =>
    ipcRenderer.invoke('station:room-action', profile, command, password),
  roomClientCredential: (profile, radio, peer, action) =>
    ipcRenderer.invoke('station:room-client-credential', profile, radio, peer, action),

  incidents: (profile, radio, closed, before) =>
    ipcRenderer.invoke('station:incidents', profile, radio, closed, before),
  incident: (profile, radio, id, before) =>
    ipcRenderer.invoke('station:incident', profile, radio, id, before),
  repeaterRole: (profile, radio, peer) =>
    ipcRenderer.invoke('station:repeater-role', profile, radio, peer),
  repeaterSavedRoles: (profile, radio, peer) =>
    ipcRenderer.invoke('station:repeater-saved-roles', profile, radio, peer),
  repeaterForgetPassword: (profile, radio, peer, role) =>
    ipcRenderer.invoke('station:repeater-forget-password', profile, radio, peer, role),
  repeaterCredentialLogin: (profile, radio, peer, options) =>
    ipcRenderer.invoke('station:repeater-credential-login', profile, radio, peer, options),
  nodePaths: (profile, radio, peer) =>
    ipcRenderer.invoke('station:node-paths', profile, radio, peer),
  repeaterAction: (profile, command, password) =>
    ipcRenderer.invoke('station:repeater-action', profile, command, password),
  repeaterOperation: (profile, id) => ipcRenderer.invoke('station:repeater-operation', profile, id),
  nodeObservations: (profile, radio, peer) =>
    ipcRenderer.invoke('station:node-observations', profile, radio, peer),
  nodeHistory: (profile, radio, peer, series, since, until) =>
    ipcRenderer.invoke('station:node-history', profile, radio, peer, series, since, until),
  nodeWatchlist: (profile, radio, after) =>
    ipcRenderer.invoke('station:node-watchlist', profile, radio, after),

  bluetooth: (profile) => ipcRenderer.invoke('station:bluetooth', profile),
  radioSettings: (profile, radio) => ipcRenderer.invoke('station:radio-settings', profile, radio),
  deviceSetting: (profile, radio, key) =>
    ipcRenderer.invoke('station:device-setting', profile, radio, key),

  exportSelection: (profile, target) =>
    ipcRenderer.invoke('station:export-selection', profile, target),
  mapPack: (profile) => ipcRenderer.invoke('station:map-pack', profile),
  chooseMapPack: (profile) => ipcRenderer.invoke('station:choose-map-pack', profile),
  removeMapPack: (profile) => ipcRenderer.invoke('station:remove-map-pack', profile),
  mapTile: (profile, revision, z, x, y) =>
    ipcRenderer.invoke('station:map-tile', profile, revision, z, x, y),

  conversation: (profile, id) => ipcRenderer.invoke('station:conversation', profile, id),
  boardHosts: (profile, radio) => ipcRenderer.invoke('station:board-hosts', profile, radio),
  boardPage: (profile, radio, host, section, offset, entry) =>
    ipcRenderer.invoke('station:board-page', profile, radio, host, section, offset, entry),
  boardActivity: (profile, radio, host) =>
    ipcRenderer.invoke('station:board-activity', profile, radio, host),
  search: (profile, radio, query, before) =>
    ipcRenderer.invoke('station:search', profile, radio, query, before),
  chooseImport: (profile) => ipcRenderer.invoke('station:choose-import', profile),
  applyImport: (profile, id, capture, digest) =>
    ipcRenderer.invoke('station:apply-import', profile, id, capture, digest),
  exportProfile: (profile) => ipcRenderer.invoke('station:export-profile', profile),
  saveArchiveRecord: (profile, collection, seq) =>
    ipcRenderer.invoke('station:save-archive-record', profile, collection, seq),
  archive: (profile, kind, after) => ipcRenderer.invoke('station:archive', profile, kind, after),
  mediaList: (profile, conversation, after, sid) =>
    ipcRenderer.invoke('station:media-list', profile, conversation, after, sid),
  mediaContent: (profile, id) => ipcRenderer.invoke('station:media-content', profile, id),
  mediaRoute: (profile, radio) => ipcRenderer.invoke('station:media-route', profile, radio),
  contacts: (profile, radio, query) =>
    ipcRenderer.invoke('station:contacts', profile, radio, query),
  schedules: (profile) => ipcRenderer.invoke('station:broadcasts', profile),
  scheduleTargets: (profile, radio, after) =>
    ipcRenderer.invoke('station:broadcast-targets', profile, radio, after),
  scheduleHistory: (profile, slot) =>
    ipcRenderer.invoke('station:broadcast-history', profile, slot),
  friends: (profile, radio, after) => ipcRenderer.invoke('station:friends', profile, radio, after),
  team: (profile, roster, after) => ipcRenderer.invoke('station:team', profile, roster, after),
  packets: (profile, radio, before) =>
    ipcRenderer.invoke('station:packets', profile, radio, before),
  packet: (profile, radio, seq) => ipcRenderer.invoke('station:packet', profile, radio, seq),
  paths: (profile, radio) => ipcRenderer.invoke('station:paths', profile, radio),
  diagnostics: (profile) => ipcRenderer.invoke('station:diagnostics', profile),
  activity: (profile, before) => ipcRenderer.invoke('station:activity', profile, before),
  stopStation: (profile) => ipcRenderer.invoke('station:stop', profile),
  resumeProjection: (profile, session, cursor) =>
    ipcRenderer.invoke('station:resume-projection', profile, session, cursor),
  open: (profile) => ipcRenderer.invoke('station:open', profile),
  ports: (profile) => ipcRenderer.invoke('station:ports', profile),
  study: (profile, radio, span, before) =>
    ipcRenderer.invoke('station:study', profile, radio, span, before),
  receiverChanged: (profile, radio, after) =>
    ipcRenderer.invoke('station:receiver-changed', profile, radio, after),
  snapshot: (profile, after) => ipcRenderer.invoke('station:snapshot', profile, after),
  history: (profile, conversation, before) =>
    ipcRenderer.invoke('station:history', profile, conversation, before),
  heardRelays: (profile, message) => ipcRenderer.invoke('station:heard-relays', profile, message),
  command: (profile, command) => ipcRenderer.invoke('station:command', profile, command),
  pendingCommands: (profile) => ipcRenderer.invoke('station:pending-commands', profile),
  dismissCommand: (profile, id) => ipcRenderer.invoke('station:dismiss-command', profile, id),
  changed: (profile, cursor) => ipcRenderer.invoke('station:changed', profile, cursor),
  cancelWatch: () => ipcRenderer.invoke('station:cancel-watch'),
} satisfies StationDesktopApi);
