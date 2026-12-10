import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { Schema } from 'effect';
import { app } from 'electron';

import { MediaContent, MediaPage, MediaRoute } from '../../shared/meshcordMedia/station';
import { AnalyzerPreview, AnalyzerSources } from '../../shared/stationAnalyzer';
import { BluetoothDiscovery, BluetoothScan } from '../../shared/stationBluetooth';
import { StationContactPage, StationContactQuery } from '../../shared/stationContacts';
import { decodeStationCommand } from '../../shared/stationContract';
import {
  StationConversationRow,
  StationDesktopHistory,
  StationDesktopSnapshot,
  StationSearchResults,
  StationSerialPorts,
} from '../../shared/stationDesktop';
import { DeviceValue } from '../../shared/stationDeviceSetting';
import { HeardRelays } from '../../shared/stationHeardRelays';
import { IdentityArchives } from '../../shared/stationIdentity';
import {
  ReceiverChanges,
  ReceiverHistogram,
  ReceiverHistory,
  ReceiverStatus,
  type WindowSpan,
} from '../../shared/stationInstruments';
import { RadioSettings } from '../../shared/stationSettings';
import { stationQuery, StationRemoteError } from './clientApi';
import { stationCommands } from './clientCommands';
import { createClientSubscription } from './clientSubscription';
import { desktopBoards } from './desktopBoards';
import { desktopDirectory } from './desktopDirectory';
import { desktopIncidents } from './desktopIncidents';
import { desktopMonitor } from './desktopMonitor';
import { desktopNodes } from './desktopNodes';
import { desktopRepeaters } from './desktopRepeaters';
import { desktopRooms } from './desktopRooms';
import { desktopSchedules } from './desktopSchedules';
import { stationDirectory, validProfileName } from './profile';
import { requestWifi } from './wifiClient';

const snapshotDecoder = Schema.decodeUnknownSync(StationDesktopSnapshot);
const historyDecoder = Schema.decodeUnknownSync(StationDesktopHistory);

function offline(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    'code' in cause &&
    (cause.code === 'ENOENT' || cause.code === 'ECONNREFUSED')
  );
}

function token(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 1024)
    throw new Error('Invalid station cursor');
  return encodeURIComponent(value);
}

function instrumentPath(radio: string) {
  if (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio))
    throw new Error('Invalid receiver identity');
  return '/v1/instruments/radio/' + radio + '/';
}

export function stationRuntime() {
  const packaged = app.isPackaged;
  const directory = packaged
    ? join(process.resourcesPath, 'station')
    : join(__dirname, '..', 'station');
  const node = packaged
    ? join(directory, process.platform === 'win32' ? 'node.exe' : 'node')
    : 'node';
  return { node, entry: join(directory, 'meshcord.cjs') };
}
export function stationLauncher() {
  const { node, entry } = stationRuntime();
  return (profile: string) => {
    if (!validProfileName(profile)) throw new Error('invalid station profile name');
    const child = spawn(node, [entry, 'serve', '--profile', profile], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
  };
}

/** One station subscription per desktop window. The process and radio belong to the station. */
export function createDesktopClient(
  launch: (profile: string) => Promise<void>,
  profilePath: (profile: string) => string = stationDirectory,
) {
  const subscription = createClientSubscription();
  let opening: Promise<unknown> | undefined;
  const getSnapshot = async (profile: string, after?: string) => {
    const path = '/v1/snapshot?limit=100' + (after ? '&after=' + token(after) : '');
    return snapshotDecoder(await stationQuery(profilePath(profile), path));
  };
  const attach = async (profile: string) => {
    try {
      return await getSnapshot(profile);
    } catch (cause) {
      if (!offline(cause)) throw cause;
    }
    await launch(profile);
    const deadline = Date.now() + 15000;
    do {
      await delay(150);
      try {
        return await getSnapshot(profile);
      } catch (cause) {
        if (!offline(cause)) throw cause;
      }
    } while (Date.now() < deadline);
    throw new Error(
      'Station did not start. Run meshcord serve --profile ' + profile + ' to inspect startup.',
    );
  };
  return {
    async resumeProjection(profile: string, session: string, cursor: string) {
      token(cursor);
      if (typeof session !== 'string' || session.length > 64)
        throw new Error('invalid station session');
      const directory = profilePath(profile);
      try {
        const current = snapshotDecoder(await stationQuery(directory, '/v1/snapshot?limit=1'));
        if (current.session_id !== session) return false;
        return (
          current.cursor === cursor || (await subscription.next(directory, cursor)) !== 'resync'
        );
      } catch (cause) {
        if (offline(cause)) return false;
        throw cause;
      }
    },
    open(profile: string) {
      if (opening) throw new Error('Station startup already in progress');
      const result = attach(profile).finally(() => {
        opening = undefined;
      });
      opening = result;
      return result;
    },
    ...desktopBoards(profilePath),
    ...desktopMonitor(profilePath),
    ...desktopDirectory(profilePath),
    ...desktopSchedules(profilePath),
    ...desktopRooms(profilePath),
    ...desktopIncidents(profilePath),
    ...desktopRepeaters(profilePath),
    ...desktopNodes(profilePath),
    snapshot: getSnapshot,
    async conversation(profile: string, id: string) {
      if (typeof id !== 'string' || !/^[\w.:-]{1,128}$/.test(id))
        throw new Error('invalid conversation');
      return Schema.decodeUnknownSync(StationConversationRow)(
        await stationQuery(profilePath(profile), '/v1/conversations/' + encodeURIComponent(id)),
      );
    },
    async search(profile: string, radio: string, query: string, before?: string) {
      if (
        !/^[a-f0-9]{64}$/.test(radio) ||
        typeof query !== 'string' ||
        !query.trim() ||
        query.length > 128
      )
        throw new Error('invalid message search');
      const params = new URLSearchParams({ radio, q: query.trim(), limit: '40' });
      if (before) {
        token(before);
        params.set('before', before);
      }
      return Schema.decodeUnknownSync(StationSearchResults)(
        await stationQuery(profilePath(profile), '/v1/search?' + params.toString()),
      );
    },
    async contacts(profile: string, radio: string, input: unknown) {
      if (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio))
        throw new Error('Invalid directory radio');
      const q = Schema.decodeUnknownSync(StationContactQuery)(input, { onExcessProperty: 'error' });
      const params = new URLSearchParams({ radio, limit: '80' });
      if (q.search) params.set('search', q.search);
      if (q.located) params.set('located', 'true');
      if (q.type !== undefined) params.set('type', String(q.type));
      if (q.inventory) params.set('inventory', q.inventory);
      if (q.after) params.set('after', q.after);
      if (q.bounds) params.set('bbox', q.bounds.join(','));
      return Schema.decodeUnknownSync(StationContactPage)(
        await stationQuery(profilePath(profile), '/v1/contacts?' + params.toString()),
      );
    },
    async study(profile: string, radio: string, window: WindowSpan, before?: string) {
      if (!['15m', '1h', '24h'].includes(window))
        throw new Error('Invalid receiver history window');
      const base = instrumentPath(radio),
        directory = profilePath(profile);
      const query = '?window=' + window;
      const [status, history, histogram] = await Promise.all([
        stationQuery(directory, base + 'status').then(Schema.decodeUnknownSync(ReceiverStatus)),
        stationQuery(
          directory,
          base + 'history' + query + '&limit=160' + (before ? '&before=' + token(before) : ''),
        ).then(Schema.decodeUnknownSync(ReceiverHistory)),
        stationQuery(directory, base + 'histogram' + query).then(
          Schema.decodeUnknownSync(ReceiverHistogram),
        ),
      ]);
      return { status, history, histogram };
    },
    async receiverChanged(profile: string, radio: string, after: string) {
      try {
        const response = await stationQuery(
          profilePath(profile),
          instrumentPath(radio) + 'changes?limit=1&after=' + token(after),
        );
        return Schema.decodeUnknownSync(ReceiverChanges)(response).observations.length > 0;
      } catch (cause) {
        if (cause instanceof StationRemoteError && cause.code === 'resync_required') return true;
        throw cause;
      }
    },
    async bluetooth(profile: string) {
      try {
        return Schema.decodeUnknownSync(BluetoothDiscovery)(
          await stationQuery(profilePath(profile), '/v1/bluetooth/discovery'),
        );
      } catch (cause) {
        // Older v1 stations expose only the Windows address-based discovery route.
        if (!(cause instanceof StationRemoteError && cause.code === 'not_found')) throw cause;
      }
      return Schema.decodeUnknownSync(BluetoothScan)(
        await stationQuery(profilePath(profile), '/v1/bluetooth'),
      );
    },
    async radioSettings(profile: string, radio: string) {
      return Schema.decodeUnknownSync(RadioSettings)(
        await stationQuery(profilePath(profile), '/v1/radios/' + token(radio) + '/settings'),
      );
    },
    async deviceSetting(profile: string, radio: string, key: string) {
      return Schema.decodeUnknownSync(DeviceValue)(
        await stationQuery(
          profilePath(profile),
          '/v1/radios/' + token(radio) + '/device-settings/' + token(key),
        ),
      );
    },
    async identityBackups(profile: string) {
      return Schema.decodeUnknownSync(IdentityArchives)(
        await stationQuery(profilePath(profile), '/v1/identity-backups'),
      );
    },
    async inspectIdentity(profile: string, device: string) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(device))
        throw new Error('invalid registered device');
      const info = await stationQuery<{ radio_id: string; device_id: string }>(
        profilePath(profile),
        '/v1/devices/' + device + '/identity',
      );
      if (info.device_id !== device || !/^[a-f0-9]{64}$/.test(info.radio_id))
        throw new Error('invalid inspected identity');
      return info;
    },
    async revealWifi(profile: string, radio: string) {
      return requestWifi(profilePath(profile), radio);
    },
    async ports(profile: string) {
      return Schema.decodeUnknownSync(StationSerialPorts)(
        await stationQuery(profilePath(profile), '/v1/serial-ports'),
      );
    },
    async mediaList(profile: string, conversation: string, after?: string, sid?: number) {
      if (sid !== undefined && (!Number.isInteger(sid) || sid < 0 || sid > 0xffffffff))
        throw new Error('Invalid attachment session id');
      return Schema.decodeUnknownSync(MediaPage)(
        await stationQuery(
          profilePath(profile),
          '/v1/media?conversation=' +
            token(conversation) +
            (after ? '&after=' + token(after) : '') +
            (sid === undefined ? '' : '&sid=' + String(sid)),
        ),
      );
    },
    async mediaContent(profile: string, id: string) {
      return Schema.decodeUnknownSync(MediaContent)(
        await stationQuery(profilePath(profile), '/v1/media/' + token(id) + '/content'),
      );
    },
    async analyzerSources(profile: string) {
      return Schema.decodeUnknownSync(AnalyzerSources)(
        await stationQuery(profilePath(profile), '/v1/analyzers'),
      );
    },
    async analyzerPreview(profile: string, url: string) {
      if (typeof url !== 'string' || url.length === 0 || url.length > 2048)
        throw new Error('invalid analyzer url');
      return Schema.decodeUnknownSync(AnalyzerPreview)(
        await stationQuery(
          profilePath(profile),
          '/v1/analyzers/preview?' + new URLSearchParams({ url }).toString(),
        ),
      );
    },
    async message(profile: string, id: string) {
      return Schema.decodeUnknownSync(StationDesktopHistory.fields.messages.value)(
        await stationQuery(profilePath(profile), '/v1/messages/' + token(id)),
      );
    },
    async mediaRoute(profile: string, radio: string) {
      return Schema.decodeUnknownSync(MediaRoute)(
        await stationQuery(profilePath(profile), '/v1/media/route?radio=' + token(radio)),
      );
    },
    async history(profile: string, conversation: string, before?: string) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(conversation))
        throw new Error('Invalid conversation');
      const path =
        '/v1/conversations/' +
        encodeURIComponent(conversation) +
        '/messages?limit=60' +
        (before ? '&before=' + token(before) : '');
      return historyDecoder(await stationQuery(profilePath(profile), path));
    },
    async heardRelays(profile: string, message: string) {
      if (typeof message !== 'string' || !/^[\w.:-]{1,128}$/.test(message))
        throw new Error('Invalid message');
      return Schema.decodeUnknownSync(HeardRelays)(
        await stationQuery(
          profilePath(profile),
          '/v1/messages/' + token(message) + '/heard-relays',
        ),
      );
    },
    async command(profile: string, input: unknown) {
      const command = decodeStationCommand(input);
      if (!command) throw new Error('invalid station command');
      if (command.kind === 'profile.apply')
        throw new Error('use the profile transfer panel for imports');
      await stationCommands(profilePath(profile), 'desktop').send(command);
    },
    pendingCommands: (profile: string) =>
      stationCommands(profilePath(profile), 'desktop').recover(),
    dismissCommand: (profile: string, id: string) =>
      stationCommands(profilePath(profile), 'desktop').dismiss(id),
    cancelWatch: subscription.cancel,
    changed(profile: string, cursor: string) {
      token(cursor);
      return subscription.next(profilePath(profile), cursor);
    },
  };
}
