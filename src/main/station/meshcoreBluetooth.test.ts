import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { bleDeviceSchema } from './bleDeviceSchema';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import type * as Ble from './meshcoreBluetooth';
import * as Companion from './meshcoreSession';

function nodeHelper(prefix: string[]): Ble.BleProgram {
  return {
    invoke: (args, timeout, signal) =>
      promisify(execFile)(process.execPath, [...prefix, ...args], {
        windowsHide: true,
        timeout,
        signal,
      }),
    connect: (address) =>
      spawn(process.execPath, [...prefix, 'connect', address], {
        windowsHide: true,
        stdio: 'pipe',
      }),
  };
}
const state = vi.hoisted(() => ({ port: 0 }));
vi.mock('./meshcoreBluetooth', async (importActual) => {
  const real = await importActual<typeof Ble>();
  const program = () =>
    nodeHelper([resolve('e2e/fixtures/station-ble-helper.cjs'), String(state.port)]);
  return {
    ...real,
    scanBluetooth: (signal: AbortSignal) => real.scanBluetooth(signal, program()),
    pairBluetooth: (address: string, signal: AbortSignal) =>
      real.pairBluetooth(address, signal, program()),
    openMeshcoreBluetooth: (
      { address }: { address: string },
      handlers: Companion.MeshcoreHandlers,
    ) =>
      Companion.scopedMeshcoreSession((signal) =>
        Companion.connectMeshcoreTransport(
          real.bluetoothTransport(address, program()),
          handlers,
          signal,
        ),
      ),
  };
});

it('scans, pairs, registers, connects and exchanges raw GATT frames from the station API', async () => {
  const radio = await startMeshcoreRadio();
  state.port = radio.port;
  const root = await mkdtemp(join(tmpdir(), 'meshcord-ble-proof-'));
  const worker = join(root, 'worker.cjs'),
    profile = join(root, 'profile');
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      bundle: true,
      format: 'cjs',
      platform: 'node',
    });
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const address = '001122334455';
    const cli = async <T>(args: string[], id: string) => {
      const plan = planCli(args, () => id);
      if (plan.action === 'query') return await stationQuery<T>(profile, plan.path);
      if (plan.action !== 'mutate') throw new Error('Expected a command');
      return await stationQuery<T>(profile, '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(plan.command(plan.radio ?? '')),
      });
    };
    expect(await cli(['radio', 'bluetooth'], 'scan')).toEqual({
      devices: [{ address, name: 'Fixture BLE', nearby: true, paired: true }],
    });
    expect(await cli(['radio', 'bluetooth', '--handles'], 'discover')).toEqual({
      devices: [
        {
          endpoint: { provider: 'windows', handle: address },
          name: 'Fixture BLE',
          nearby: true,
          paired: true,
        },
      ],
    });
    expect(await cli(['radio', 'pair-ble', address], 'pair')).toEqual({ address, paired: true });
    const registered = await cli<{ device_id: string }>(
      ['radio', 'add-ble', '00:11:22:33:44:55'],
      'register',
    );
    expect(await cli(['radio', 'add-ble', address], 'dedupe')).toEqual(registered);
    expect(
      await cli(['radio', 'add-ble', address, '--provider', 'windows'], 'dedupe-provider'),
    ).toEqual(registered);
    await cli(['radio', 'connect', registered.device_id], 'connect');
    const key = 'ab' + '00'.repeat(31);
    const conversations = await cli<{ conversations: { conversation_id: string }[] }>(
      ['chat', 'list'],
      'chats',
    );
    const conv = conversations.conversations[0].conversation_id;
    await cli(['chat', 'send', conv, '--radio', key, '--text', 'fixture via ble'], 'chat');
    await vi.waitFor(() => {
      expect(radio.channelSends).toHaveLength(1);
    });
    radio.receiveChannel(radio.channelSends[0].channel, 'Neighbor: gatt reply');
    await vi.waitFor(async () => {
      expect(await cli(['chat', 'history', conv], 'history')).toMatchObject({
        messages: expect.arrayContaining([expect.objectContaining({ text: 'gatt reply' })]),
      });
    });
    await cli(['radio', 'disconnect', '--radio', key], 'disconnect');
    const inventory = await cli<{ devices: { radio_id: string }[]; radios: unknown[] }>(
      ['radio', 'list'],
      'list',
    );
    expect(inventory.radios).toEqual([]);
    expect(inventory.devices).toEqual([
      { device_id: registered.device_id, radio_id: key, transport: 'ble', address },
    ]);
    await cli(['radio', 'connect', registered.device_id], 'reconnect');
  } finally {
    await station?.close();
    await radio.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('cancels a bluetooth open that never completes and rejects an invalid notification', async () => {
  const native = await vi.importActual<typeof Ble>('./meshcoreBluetooth');
  const address = '001122334455';
  const handlers = { onDisconnect: vi.fn(), onMessage: vi.fn() };
  const child = (script: string) => nodeHelper(['-e', script]);
  const controller = new AbortController();
  const pending = Companion.connectMeshcoreTransport(
    native.bluetoothTransport(address, child('process.stdin.resume()')),
    handlers,
    controller.signal,
  );
  const closed = expect(pending).rejects.toMatchObject({ code: 'disconnected' });
  controller.abort();
  await closed;
  await expect(
    Companion.connectMeshcoreTransport(
      native.bluetoothTransport(
        address,
        child("console.log('READY');console.log('RX ***');process.stdin.resume()"),
      ),
      handlers,
    ),
  ).rejects.toMatchObject({ code: 'disconnected' });
});

it('preserves existing USB and TCP identity pins when adding bluetooth registrations', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE device(device_id TEXT PRIMARY KEY,host TEXT,port INTEGER,path TEXT,radio_id TEXT); PRAGMA user_version=9;',
    );
    const key = 'ab'.repeat(32);
    db.prepare('INSERT INTO device VALUES(?,?,?,?,?)').run('usb', null, null, 'COM91', key);
    db.prepare('INSERT INTO device VALUES(?,?,?,?,?)').run('tcp', 'test.local', 5000, null, key);
    db.exec(bleDeviceSchema);
    expect(db.prepare('SELECT radio_id FROM device').all()).toEqual([
      { radio_id: key },
      { radio_id: key },
    ]);
    db.prepare('INSERT INTO device(device_id,address) VALUES(?,?)').run('ble', '001122334455');
    expect(() =>
      db
        .prepare('INSERT INTO device(device_id,address,path) VALUES(?,?,?)')
        .run('mixed', 'ffffffffffff', 'COM92'),
    ).toThrow();
  } finally {
    db.close();
  }
});
