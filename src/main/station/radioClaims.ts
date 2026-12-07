import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Effect } from 'effect';

import { bluetoothLocator, storedBluetoothEndpoint } from './bluetoothLocator';
import { StationFailure, stationIO } from './failure';
import { privateDirectory } from './localPermissions';
import type { StationDevice } from './storeTypes';

function endpoint(device: StationDevice) {
  switch (device.transport) {
    case 'serial':
      return ['serial', process.platform === 'win32' ? device.path.toUpperCase() : device.path];
    case 'ble':
      return ['ble', bluetoothLocator(storedBluetoothEndpoint(device.address))];
    default:
      return ['tcp', device.host.toLowerCase(), device.port];
  }
}

/** Each held write transaction is an OS-backed lock. Closing the owner process releases it. */
export function radioClaims(profileDirectory: string) {
  const directory = join(dirname(profileDirectory), '.meshcord-radio-claims');
  let ready: Promise<void> | undefined;
  function prepare() {
    ready ??= privateDirectory(directory, true).catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return ready;
  }
  return Effect.fn('Radio.acquireClaims')(function* (device?: StationDevice) {
    yield* stationIO(prepare);
    const held = yield* Effect.acquireRelease(
      Effect.sync(() => new Map<string, DatabaseSync>()),
      (locks) =>
        Effect.sync(() => {
          for (const db of locks.values()) db.close();
        }),
    );
    const claim = (resource: readonly (string | number)[]) =>
      stationIO(async () => {
        const key = createHash('sha256').update(JSON.stringify(resource)).digest('hex');
        if (held.has(key)) return;
        const file = join(directory, key + '.sqlite');
        const existing = await lstat(file).catch((e: unknown) => {
          if (!(e instanceof Error && 'code' in e && e.code === 'ENOENT')) throw e;
          return undefined;
        });
        if (existing && !existing.isFile())
          throw new StationFailure({
            code: 'conflict',
            message: 'radio ownership file is invalid',
          });
        const db = new DatabaseSync(file, { allowExtension: false, timeout: 0 });
        try {
          db.exec('BEGIN IMMEDIATE');
          held.set(key, db);
        } catch (error) {
          db.close();
          if (
            error instanceof Error &&
            'errcode' in error &&
            (error.errcode === 5 || error.errcode === 6)
          )
            throw new StationFailure({
              code: 'conflict',
              message: 'another station profile owns this companion; disconnect it there first',
            });
          throw error;
        }
      }).pipe(Effect.uninterruptible);
    if (device) yield* claim(endpoint(device));
    return (radioId: string) => claim(['identity', radioId]);
  });
}
