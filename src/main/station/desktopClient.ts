import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { Schema } from 'effect';

import { decodeStationCommand } from '../../shared/stationContract';
import {
  StationDesktopHistory,
  StationDesktopSnapshot,
  StationSerialPorts,
} from '../../shared/stationDesktop';
import { stationQuery, StationRemoteError, stationWatch } from './clientApi';
import { stationDirectory, validProfileName } from './profile';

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

export function stationLauncher(packaged: boolean) {
  return (profile: string) => {
    if (!validProfileName(profile)) throw new Error('invalid station profile name');
    const directory = packaged
      ? join(process.resourcesPath, 'station')
      : join(__dirname, '..', 'station');
    const node = packaged
      ? join(directory, process.platform === 'win32' ? 'node.exe' : 'node')
      : 'node';
    const child = spawn(node, [join(directory, 'meshcord.cjs'), 'serve', '--profile', profile], {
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
  let watching: AbortController | undefined;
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
  const cancelWatch = () => {
    watching?.abort();
    watching = undefined;
  };
  return {
    open(profile: string) {
      if (opening) throw new Error('Station startup already in progress');
      const result = attach(profile).finally(() => {
        opening = undefined;
      });
      opening = result;
      return result;
    },
    snapshot: getSnapshot,
    async ports(profile: string) {
      return Schema.decodeUnknownSync(StationSerialPorts)(
        await stationQuery(profilePath(profile), '/v1/serial-ports'),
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
    async command(profile: string, input: unknown) {
      const command = decodeStationCommand(input);
      if (!command) throw new Error('Invalid station command');
      await stationQuery(profilePath(profile), '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(command),
      });
    },
    cancelWatch,
    async changed(profile: string, cursor: string) {
      token(cursor);
      cancelWatch();
      const controller = new AbortController();
      watching = controller;
      try {
        for await (const change of stationWatch(profilePath(profile), cursor, controller.signal)) {
          if (change.kind !== 'checkpoint' || change.cursor !== cursor) return;
        }
        if (!controller.signal.aborted) throw new Error('Station event stream disconnected');
      } catch (cause) {
        if (cause instanceof StationRemoteError && cause.code === 'resync_required') return;
        if (!controller.signal.aborted) throw cause;
      } finally {
        controller.abort();
        if (watching === controller) watching = undefined;
      }
    },
  };
}
