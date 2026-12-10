import { join } from 'node:path';

import { Schema } from 'effect';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  shell,
} from 'electron';

import type { BoardSection } from '../../shared/stationBoardDesktop';
import type { WindowSpan } from '../../shared/stationInstruments';
import { ExportSelection } from '../../shared/stationInterchange';
import { webLink } from '../../shared/stationLinks';
import type {
  RepeaterCommand,
  RepeaterCredentialLogin,
  RepeaterCredentialRole,
} from '../../shared/stationRepeater';
import type { RoomClientAction } from '../../shared/stationRoomDesktop';
import type { RoomCommand } from '../../shared/stationRooms';
import { contrastRatio } from '../../shared/wcagContrast';
import { fetchLinkPreview } from '../fetchLinkPreview';
import { createDesktopClient, stationLauncher } from '../station/desktopClient';
import { selectionFile, writeSelection } from '../station/interchange';
import { stationDirectory } from '../station/profile';
import { assertIpcSender } from '../validate-ipc-sender';
import { registerMapPack } from './station-map-pack';
import { registerStationNotifications } from './station-notifications';
import { registerStationTransfers } from './station-profile-transfer';

/** Only the isolated station window can operate this bridge. No HTTP paths or credentials cross it. */
export function registerStationWindow() {
  const client = createDesktopClient(stationLauncher());
  let station: BrowserWindow | undefined;
  let loading: Promise<void> | undefined;
  const openWindow = () => {
    if (station && !station.isDestroyed()) {
      station.show();
      station.focus();
      return loading ?? Promise.resolve();
    }
    const window = new BrowserWindow({
      width: 1150,
      height: 780,
      minWidth: 390,
      minHeight: 460,
      title: 'meshcord station',
      show: false,
      autoHideMenuBar: true,
      titleBarStyle: process.platform === 'win32' ? 'hidden' : 'default',
      titleBarOverlay:
        process.platform === 'win32'
          ? { color: '#111d22', symbolColor: '#ffffff', height: 36 }
          : undefined,
      webPreferences: {
        preload: join(__dirname, '../preload/station.js'),
        partition: 'persist:meshcord-station',
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    station = window;
    if (process.platform === 'win32') {
      window.webContents.on('did-change-theme-color', (_event, color) => {
        if (!color) return;
        const symbolColor =
          contrastRatio(color, '#ffffff') > contrastRatio(color, '#000000') ? '#ffffff' : '#000000';
        window.setTitleBarOverlay({ color, symbolColor });
      });
    }
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    window.on('closed', () => {
      client.cancelWatch();
      station = undefined;
      loading = undefined;
    });
    window.webContents.on('render-process-gone', () => {
      client.cancelWatch();
    });
    const dev = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
    const origin = dev ? new URL(dev) : undefined;
    const localServer =
      origin &&
      ['http:', 'https:'].includes(origin.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    const load = localServer
      ? window.loadURL(new URL('/station.html', origin).href)
      : window.loadFile(join(__dirname, '../../dist/renderer/station.html'));
    loading = load
      .then(() => {
        if (!window.isDestroyed()) window.show();
      })
      .catch((cause: unknown) => {
        if (!window.isDestroyed()) window.destroy();
        throw cause;
      });
    return loading;
  };

  const guard = (event: IpcMainInvokeEvent) => {
    assertIpcSender(event, 'station');
    if (event.sender !== station?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Station window required');
  };
  ipcMain.handle('station:link-preview', async (event, value: unknown) => {
    guard(event);
    const url = webLink(value);
    if (url?.protocol !== 'https:') return null;
    const preview = await fetchLinkPreview(url.href);
    if (!preview) return null;
    return {
      title: preview.title.slice(0, 300),
      description: preview.description?.slice(0, 600),
      image: preview.image?.startsWith('data:image/') ? preview.image : undefined,
    };
  });
  ipcMain.handle('station:open-web-link', async (event, value: unknown) => {
    guard(event);
    const url = webLink(value);
    if (!url) throw new Error('invalid web link');
    await shell.openExternal(url.href);
  });
  ipcMain.handle('station:copy-message-text', (event, text: unknown) => {
    guard(event);
    if (typeof text !== 'string' || text.length > 256 * 1024)
      throw new Error('Invalid message text');
    return clipboard.writeText(text);
  });
  ipcMain.handle('station:conversation', (event, profile: string, id: string) => {
    guard(event);
    return client.conversation(profile, id);
  });
  ipcMain.handle('station:board-hosts', (event, profile: string, radio: string) => {
    guard(event);
    return client.boardHosts(profile, radio);
  });
  ipcMain.handle(
    'station:board-page',
    (
      event,
      profile: string,
      radio: string,
      host: string,
      section: BoardSection,
      offset: number,
      entry?: string,
    ) => {
      guard(event);
      return client.boardPage(profile, radio, host, section, offset, entry);
    },
  );
  ipcMain.handle(
    'station:board-activity',
    (event, profile: string, radio: string, host: string) => {
      guard(event);
      return client.boardActivity(profile, radio, host);
    },
  );
  ipcMain.handle(
    'station:search',
    (event, profile: string, radio: string, query: string, before?: string) => {
      guard(event);
      return client.search(profile, radio, query, before);
    },
  );
  registerStationTransfers(guard);
  registerMapPack(guard);
  ipcMain.handle('station:reveal-wifi', (event, profile: string, radio: string) => {
    guard(event);
    return client.revealWifi(profile, radio);
  });

  ipcMain.handle('station:identity-backups', (event, profile: string) => {
    guard(event);
    return client.identityBackups(profile);
  });
  ipcMain.handle('station:inspect-identity', (event, profile: string, device: string) => {
    guard(event);
    return client.inspectIdentity(profile, device);
  });

  registerStationNotifications(guard, client);
  ipcMain.handle('station:rooms', (event, profile: string, radio: string, after?: string) => {
    guard(event);
    return client.roomHosts(profile, radio, after);
  });
  ipcMain.handle('station:room-operation', (event, profile: string, id: string) => {
    guard(event);
    return client.roomOperation(profile, id);
  });
  ipcMain.handle(
    'station:room-client-credential',
    (event, profile: string, radio: string, peer: string, action: RoomClientAction) => {
      guard(event);
      return client.roomClientCredential(profile, radio, peer, action);
    },
  );
  ipcMain.handle(
    'station:room-action',
    (event, profile: string, command: RoomCommand, password?: string) => {
      guard(event);
      return client.roomAction(profile, command, password);
    },
  );

  ipcMain.handle(
    'station:incidents',
    (event, profile: string, radio: string, closed: boolean, before?: number) => {
      guard(event);
      return client.incidents(profile, radio, closed, before);
    },
  );
  ipcMain.handle(
    'station:incident',
    (event, profile: string, radio: string, id: string, before?: number) => {
      guard(event);
      return client.incident(profile, radio, id, before);
    },
  );
  ipcMain.handle('station:repeater-role', (event, profile: string, radio: string, peer: string) => {
    guard(event);
    return client.repeaterRole(profile, radio, peer);
  });
  ipcMain.handle(
    'station:repeater-saved-roles',
    (event, profile: string, radio: string, peer: string) => {
      guard(event);
      return client.repeaterSavedRoles(profile, radio, peer);
    },
  );
  ipcMain.handle(
    'station:repeater-forget-password',
    (event, profile: string, radio: string, peer: string, role: RepeaterCredentialRole) => {
      guard(event);
      return client.repeaterForgetPassword(profile, radio, peer, role);
    },
  );
  ipcMain.handle(
    'station:repeater-credential-login',
    (event, profile: string, radio: string, peer: string, options: RepeaterCredentialLogin) => {
      guard(event);
      return client.repeaterCredentialLogin(profile, radio, peer, options);
    },
  );
  ipcMain.handle('station:node-paths', (event, profile: string, radio: string, peer: string) => {
    guard(event);
    return client.nodePaths(profile, radio, peer);
  });
  ipcMain.handle(
    'station:repeater-action',
    (event, profile: string, command: RepeaterCommand, password?: string) => {
      guard(event);
      return client.repeaterAction(profile, command, password);
    },
  );
  ipcMain.handle('station:repeater-operation', (event, profile: string, id: string) => {
    guard(event);
    return client.repeaterOperation(profile, id);
  });
  ipcMain.handle(
    'station:node-observations',
    (event, profile: string, radio: string, peer: string) => {
      guard(event);
      return client.nodeObservations(profile, radio, peer);
    },
  );
  ipcMain.handle(
    'station:node-history',
    (
      event,
      profile: string,
      radio: string,
      peer: string,
      series: string,
      since?: number,
      until?: number,
    ) => {
      guard(event);
      return client.nodeHistory(profile, radio, peer, series, since, until);
    },
  );
  ipcMain.handle(
    'station:node-watchlist',
    (event, profile: string, radio: string, after?: string) => {
      guard(event);
      return client.nodeWatchlist(profile, radio, after);
    },
  );

  ipcMain.handle('station:bluetooth', (event, profile: string) => {
    guard(event);
    return client.bluetooth(profile);
  });
  ipcMain.handle('station:radio-settings', (event, profile: string, radio: string) => {
    guard(event);
    return client.radioSettings(profile, radio);
  });
  ipcMain.handle('station:device-setting', (event, profile: string, radio: string, key: string) => {
    guard(event);
    return client.deviceSetting(profile, radio, key);
  });

  ipcMain.handle('station:export-selection', async (event, profile: string, input: unknown) => {
    guard(event);
    const parent = BrowserWindow.fromWebContents(event.sender);
    if (!parent) throw new Error('station window closed');
    const target = Schema.decodeUnknownSync(ExportSelection)(input, { onExcessProperty: 'error' });
    const contents = await selectionFile(stationDirectory(profile), target);
    const waypoint = target.kind === 'waypoint',
      extension = waypoint ? 'gpx' : 'json';
    const result = await dialog.showSaveDialog(parent, {
      title: waypoint ? 'save selected waypoint' : 'save incident report',
      defaultPath: (waypoint ? 'waypoint' : 'incident') + '.' + extension,
      filters: [
        { name: waypoint ? 'gps exchange waypoint' : 'incident report', extensions: [extension] },
      ],
    });
    if (result.canceled || !result.filePath) return null;
    return writeSelection(result.filePath, contents);
  });

  ipcMain.handle(
    'station:media-list',
    (event, profile: string, conversation: string, after?: string, sid?: number) => {
      guard(event);
      return client.mediaList(profile, conversation, after, sid);
    },
  );
  ipcMain.handle('station:media-content', (event, profile: string, id: string) => {
    guard(event);
    return client.mediaContent(profile, id);
  });
  ipcMain.handle('station:analyzer-sources', (event, profile: string) => {
    guard(event);
    return client.analyzerSources(profile);
  });
  ipcMain.handle('station:analyzer-preview', (event, profile: string, url: string) => {
    guard(event);
    return client.analyzerPreview(profile, url);
  });
  ipcMain.handle('station:message', (event, profile: string, id: string) => {
    guard(event);
    return client.message(profile, id);
  });
  ipcMain.handle('station:media-route', (event, profile: string, radio: string) => {
    guard(event);
    return client.mediaRoute(profile, radio);
  });
  ipcMain.handle(
    'station:resume-projection',
    (event, profile: string, session: string, cursor: string) => {
      guard(event);
      return client.resumeProjection(profile, session, cursor);
    },
  );
  ipcMain.handle('station:open', (event, profile: string) => {
    guard(event);
    return client.open(profile);
  });
  ipcMain.handle('station:snapshot', (event, profile: string, after?: string) => {
    guard(event);
    return client.snapshot(profile, after);
  });
  ipcMain.handle('station:ports', (event, profile: string) => {
    guard(event);
    return client.ports(profile);
  });
  ipcMain.handle('station:contacts', (event, profile: string, radio: string, query: unknown) => {
    guard(event);
    return client.contacts(profile, radio, query);
  });
  ipcMain.handle(
    'station:study',
    (event, profile: string, radio: string, span: WindowSpan, before?: string) => {
      guard(event);
      return client.study(profile, radio, span, before);
    },
  );
  ipcMain.handle(
    'station:receiver-changed',
    (event, profile: string, radio: string, after: string) => {
      guard(event);
      return client.receiverChanged(profile, radio, after);
    },
  );
  ipcMain.handle(
    'station:history',
    (event, profile: string, conversation: string, before?: string) => {
      guard(event);
      return client.history(profile, conversation, before);
    },
  );
  ipcMain.handle('station:heard-relays', (event, profile: string, message: string) => {
    guard(event);
    return client.heardRelays(profile, message);
  });
  ipcMain.handle('station:broadcasts', (event, profile: string) => {
    guard(event);
    return client.schedules(profile);
  });
  ipcMain.handle(
    'station:broadcast-targets',
    (event, profile: string, radio: string, after?: string) => {
      guard(event);
      return client.scheduleTargets(profile, radio, after);
    },
  );
  ipcMain.handle('station:broadcast-history', (event, profile: string, slot: number) => {
    guard(event);
    return client.scheduleHistory(profile, slot);
  });
  ipcMain.handle('station:friends', (event, profile: string, radio: string, after?: string) => {
    guard(event);
    return client.friends(profile, radio, after);
  });
  ipcMain.handle('station:team', (event, profile: string, roster: boolean, after?: number) => {
    guard(event);
    return client.team(profile, roster, after);
  });
  ipcMain.handle('station:packets', (event, profile: string, radio: string, before?: number) => {
    guard(event);
    return client.packets(profile, radio, before);
  });
  ipcMain.handle('station:packet', (event, profile: string, radio: string, seq: number) => {
    guard(event);
    return client.packet(profile, radio, seq);
  });
  ipcMain.handle('station:paths', (event, profile: string, radio: string) => {
    guard(event);
    return client.paths(profile, radio);
  });
  ipcMain.handle('station:diagnostics', (event, profile: string) => {
    guard(event);
    return client.diagnostics(profile);
  });
  ipcMain.handle('station:activity', (event, profile: string, before?: number) => {
    guard(event);
    return client.activity(profile, before);
  });
  ipcMain.handle('station:stop', (event, profile: string) => {
    guard(event);
    return client.stopStation(profile);
  });
  ipcMain.handle('station:command', (event, profile: string, command: unknown) => {
    guard(event);
    return client.command(profile, command);
  });
  ipcMain.handle('station:pending-commands', (event, profile: string) => {
    guard(event);
    return client.pendingCommands(profile);
  });
  ipcMain.handle('station:dismiss-command', (event, profile: string, id: string) => {
    guard(event);
    return client.dismissCommand(profile, id);
  });
  ipcMain.handle('station:changed', (event, profile: string, cursor: string) => {
    guard(event);
    return client.changed(profile, cursor);
  });
  ipcMain.handle('station:cancel-watch', (event) => {
    guard(event);
    client.cancelWatch();
  });
  return openWindow;
}
