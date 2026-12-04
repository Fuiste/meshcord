import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { PacketDetail, PacketPage, PathGraph } from '../../shared/stationPackets';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('keeps measured packet details scoped to the receiver and counts only observed adjacent path hashes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-capture-'));
  const profile = join(root, 'profile'),
    worker = join(root, 'worker.cjs');
  const fixture = await startMeshcoreRadio();
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(command: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      bundle: true,
      format: 'cjs',
    });
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const device = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'add',
      host: '127.0.0.1',
      port: fixture.port,
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id: device.device_id,
    });
    const base = '/v1/monitor/' + radio_id;
    const raw = Buffer.from([0x15, 3, 0x10, 0x20, 0x30, 0x55, 0x66]);
    fixture.pushRxLog(raw, 1.75, -89);
    fixture.pushRxLog(Buffer.from([1]), 0, -80);
    await vi.waitFor(async () => {
      expect((await stationQuery<PacketPage>(profile, base + '/packets')).packets).toHaveLength(2);
    });
    const page = await stationQuery<PacketPage>(profile, base + '/packets?limit=1');
    expect(page.packets[0]).toMatchObject({ payload: null, hops: [], snr_db: 0 });
    const prior = await stationQuery<PacketPage>(
      profile,
      base + '/packets?before=' + String(page.next),
    );
    const seq = prior.packets[0].seq;
    expect(
      await stationQuery<PacketDetail>(profile, base + '/packets/' + String(seq)),
    ).toMatchObject({
      raw_hex: raw.toString('hex'),
      hops: ['10', '20', '30'],
      rssi_dbm: -89,
      snr_db: 1.75,
      issue: null,
    });
    expect(await stationQuery<PathGraph>(profile, base + '/paths')).toMatchObject({
      packets_examined: 2,
      packets_with_paths: 1,
      edges: [
        { from: '10', to: '20', observations: 1 },
        { from: '20', to: '30', observations: 1 },
      ],
    });
    const other = '/v1/monitor/' + 'aa'.repeat(32) + '/packets';
    expect((await stationQuery<PacketPage>(profile, other)).packets).toEqual([]);
    await expect(stationQuery(profile, other + '/' + String(seq))).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(await stationQuery(profile, '/v1/diagnostics')).toMatchObject({
      counts: { retained_packets: 2 },
    });
    const shutdown = vi.fn();
    await station.close();
    station = await acquireLocalStation(profile, () =>
      openStationApplication(profile, worker, shutdown),
    );
    expect(
      (await stationQuery<PacketDetail>(profile, base + '/packets/' + String(seq))).raw_hex,
    ).toBe(raw.toString('hex'));
    const stop = (input: unknown) =>
      stationQuery(profile, '/v1/stop', { method: 'POST', body: JSON.stringify(input) });
    await expect(stop({ force: true })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(shutdown).not.toHaveBeenCalled();
    expect(await stop({})).toMatchObject({
      stopping: true,
      outstanding: [],
      more_outstanding: false,
    });
    await vi.waitFor(() => {
      expect(shutdown).toHaveBeenCalledOnce();
    });
  } finally {
    await station?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60000);
