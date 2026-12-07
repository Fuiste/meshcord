import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Effect, Schema } from 'effect';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { fixtureStoreClient } from '../../../e2e/fixtures/station-store';
import { type BluetoothProvider, StationBluetooth } from './bluetoothProvider';
import { planCli } from './cliPlan';
import { openMeshcoreTcp } from './meshcoreTcp';
import { serialLayer } from './nativeRadioLayer';
import { makeStation } from './service';
import { openStationStore } from './store';

it('uses a provider-specific handle through scan, pairing, registration and pinned reconnect', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-provider-'));
  const radio = await startMeshcoreRadio();
  const db = openStationStore(':memory:');
  const endpoint = { provider: 'fixture', handle: 'Peripheral:West/2' };
  const pair = vi.fn(async () => {});
  const open = vi.fn<BluetoothProvider['open']>((_, handlers) =>
    openMeshcoreTcp({ host: '127.0.0.1', port: radio.port }, handlers),
  );
  const native: BluetoothProvider = {
    id: endpoint.provider,
    accepts: (handle) => handle === endpoint.handle,
    scan: () =>
      Promise.resolve({
        devices: [{ endpoint, name: 'test companion', nearby: true, paired: false }],
      }),
    pair,
    open,
  };
  const registered = Schema.decodeUnknownSync(Schema.Struct({ device_id: Schema.String }));
  const program = Effect.gen(function* () {
    const station = yield* makeStation(fixtureStoreClient(db), join(root, 'field'));
    expect((yield* station.snapshot()).capabilities).toContain('bluetooth.discovery.v1');
    const scan = yield* station.bluetoothDiscovery();
    expect(scan.devices[0].endpoint).toEqual(endpoint);
    expect(yield* station.bluetooth()).toEqual({ devices: [] });
    const command = (verb: string) => {
      const plan = planCli(
        ['radio', verb, endpoint.handle, '--provider', endpoint.provider],
        () => verb,
      );
      if (plan.action !== 'mutate') throw new Error('expected a command');
      return plan.command('');
    };
    expect(yield* station.command(command('pair-ble'))).toEqual({ endpoint, paired: true });
    expect(pair).toHaveBeenCalledWith(endpoint.handle, expect.any(AbortSignal));
    const { device_id } = registered(yield* station.command(command('add-ble')));
    const connect = (command_id: string) =>
      station.command({ kind: 'radio.connect', command_id, device_id });
    const pinned = 'ab' + '00'.repeat(31);
    expect(yield* connect('first')).toMatchObject({ radio_id: pinned });
    expect(open.mock.calls[0][0]).toBe(endpoint.handle);
    yield* station.command({
      kind: 'radio.disconnect',
      command_id: 'disconnect',
      radio_id: pinned,
    });
    radio.useFixtureIdentity(42);
    const result = yield* Effect.result(connect('wrong-owner'));
    expect(result).toMatchObject({ _tag: 'Failure', failure: { code: 'conflict' } });
    expect((yield* station.inventory()).devices).toMatchObject([{ device_id, radio_id: pinned }]);
    expect(open.mock.calls.map(([handle]) => handle)).toEqual([endpoint.handle, endpoint.handle]);
  });
  try {
    await Effect.runPromise(
      program.pipe(
        Effect.scoped,
        Effect.provideService(StationBluetooth, native),
        Effect.provide(serialLayer),
      ),
    );
  } finally {
    db.close();
    await radio.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
});
