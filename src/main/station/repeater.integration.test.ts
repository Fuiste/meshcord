import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { RepeaterCommand } from '../../shared/stationRepeater';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('matches repeater login, status, telemetry and tagged CLI readback to full host identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-repeater-')),
    profile = join(root, 'profile'),
    worker = join(root, 'db.cjs');
  const fixture = await startMeshcoreRadio(),
    peer = fixture.addRepeater(88, 'Fixture Ridge');
  const sensor = fixture.addSensor(93, 'Creek Gauge');
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(command: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    });
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const { device_id } = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'device',
      host: '127.0.0.1',
      port: fixture.port,
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id,
    });
    expect(await stationQuery(profile, '/v1/repeaters?radio=' + radio_id)).toMatchObject({
      repeaters: [{ public_key: peer, name: 'Fixture Ridge' }],
    });
    let seq = 0;
    const submit = async (args: string[], password?: string) => {
      const id = 'rpc' + String(++seq);
      const plan = planCli(['repeater', ...args, '--radio', radio_id], () => id);
      if (plan.action !== 'mutate') throw new Error('expected mutation');
      const command = plan.command(radio_id) as RepeaterCommand;
      if (command.kind === 'repeater.login')
        await stationQuery(profile, '/v1/repeaters/credentials', {
          method: 'POST',
          body: JSON.stringify({
            password,
            command_id: id,
            radio_id,
            peer_key: peer,
          }),
        });
      await post(command);
      const receipt = () =>
        stationQuery<{
          state: string;
          result: { revision: string; value: string };
          message: string;
        }>(profile, '/v1/repeaters/operations/' + id);
      await expect.poll(async () => (await receipt()).state).not.toBe('pending');
      return { receipt: await receipt(), command };
    };
    const discovered = await submit(['regions', peer]);
    expect(discovered.receipt.result).toMatchObject({
      regions: ['#valley', '#ridge'],
      repeater_clock_seconds: 1234,
    });
    expect(await post(discovered.command)).toMatchObject({ state: 'complete' });
    expect(fixture.commands.filter((kind) => kind === 57)).toHaveLength(1);
    fixture.setRepeaterOutbound(peer, 0xff);
    expect((await submit(['regions', peer])).receipt.message).toMatch(/known direct route/);
    fixture.setRepeaterOutbound(peer, 1);
    expect((await submit(['regions', peer])).receipt.message).toMatch(/return route/);
    expect(fixture.commands.filter((kind) => kind === 57)).toHaveLength(1);
    expect((await submit(['status', peer])).receipt.state).toBe('failed');
    expect((await submit(['login', peer], 'bad-fixture')).receipt.state).toBe('failed');
    expect((await submit(['login', peer], '')).receipt.result).toMatchObject({ role: 'readonly' });
    expect((await submit(['get', peer, 'name'])).receipt.state).toBe('failed');
    expect((await submit(['reboot', peer])).receipt.state).toBe('failed');
    expect((await submit(['access-list', peer])).receipt.state).toBe('failed');
    expect((await submit(['trace', peer])).receipt.state).toBe('failed');
    expect((await submit(['discover', peer])).receipt.result).toMatchObject({
      route: {
        outbound: { hash_bytes: 2, hops: ['1112'] },
        inbound: { hash_bytes: 2, hops: ['2122'] },
      },
    });
    expect((await submit(['regions', peer])).receipt.result).toMatchObject({
      regions: ['#valley', '#ridge'],
    });
    expect((await submit(['trace', peer])).receipt.result).toMatchObject({
      trace: {
        hash_bytes: 2,
        hops: [
          { hash: '1112', snr_db: -1.5 },
          { hash: '5800', snr_db: 7 },
          { hash: '2122', snr_db: 6.25 },
        ],
        return_snr_db: 8,
      },
    });
    expect(
      await stationQuery(profile, '/v1/repeaters/' + radio_id + '/' + peer + '/paths'),
    ).toMatchObject([
      { kind: 'trace', state: 'complete', route: { outbound: { hops: ['1112'] } } },
      { kind: 'discovery', state: 'complete' },
      { kind: 'trace', state: 'failed', requested_at: expect.any(Number) },
    ]);
    expect(
      (await submit(['set', peer, 'name', 'Evening Ridge', '--expect', '0'.repeat(64)])).receipt
        .state,
    ).toBe('failed');
    expect((await submit(['login', peer], 'fixture-admin')).receipt.result).toMatchObject({
      role: 'admin',
    });
    const read = await submit(['get', peer, 'name']);
    expect((await submit(['advert', peer])).receipt.result).toMatchObject({
      outcome: 'acknowledged',
    });
    expect((await submit(['sync-clock', peer])).receipt.result).toMatchObject({
      outcome: 'acknowledged',
    });
    expect((await submit(['access-list', peer])).receipt.result).toMatchObject({
      entries: [{ prefix: '110000000000', permissions: 3 }],
    });
    expect(read.receipt.result.value).toBe('Fixture Ridge');
    expect((await submit(['status', peer])).receipt.result).toMatchObject({
      stats: { batt_milli_volts: 4180, noise_floor: -114, total_up_time_secs: 86400 },
    });
    expect((await submit(['telemetry', peer])).receipt.result).toMatchObject({
      truncated: false,
      readings: [
        { kind: 'voltage', values: { value: 4.18 } },
        { kind: 'temperature', values: { value: 18.7 } },
      ],
    });
    const nodeBase = '/v1/nodes/' + radio_id + '/' + peer;
    const observations = await stationQuery<{ series: { series_id: string; metric: string }[] }>(
      profile,
      nodeBase + '/observations',
    );
    const temperature = observations.series.find((row) => row.metric === 'temperature')!;
    const callsBefore = fixture.commands.length;
    await post({
      kind: 'node.pin',
      command_id: 'node-pin',
      radio_id,
      peer_key: peer,
      series_id: temperature.series_id,
      pinned: true,
    });
    expect(
      await stationQuery(
        profile,
        nodeBase + '/history?' + new URLSearchParams({ series: temperature.series_id }).toString(),
      ),
    ).toMatchObject({
      series: { metric: 'temperature', value: 18.7, pinned: true },
      samples: [{ value: 18.7 }],
    });
    await post({
      kind: 'friend.set',
      command_id: 'favorite-node',
      radio_id,
      peer_key: peer,
      pinned: true,
    });
    expect(await stationQuery(profile, '/v1/nodes/' + radio_id + '/watchlist')).toMatchObject({
      nodes: [{ peer_key: peer, pins: [{ series_id: temperature.series_id, value: 18.7 }] }],
    });
    expect(fixture.commands).toHaveLength(callsBefore);
    const written = await submit([
      'set',
      peer,
      'name',
      'Evening Ridge',
      '--expect',
      read.receipt.result.revision,
    ]);
    expect(written.receipt.result).toMatchObject({ state: 'verified', value: 'Evening Ridge' });
    const count = fixture.commands.filter((c) => c === 2).length;
    expect(await post(written.command)).toMatchObject({ state: 'complete' });
    expect(fixture.commands.filter((c) => c === 2)).toHaveLength(count);
    expect(
      (await submit(['set', peer, 'name', 'Again', '--expect', read.receipt.result.revision]))
        .receipt.state,
    ).toBe('failed');
    expect((await submit(['logout', peer])).receipt.result).toMatchObject({ role: null });
    expect((await submit(['telemetry', peer])).receipt.state).toBe('failed');
    await submit(['login', peer], 'fixture-admin');
    const reboot = await submit(['reboot', peer]);
    expect(reboot.receipt.result).toMatchObject({ outcome: 'submitted' });
    const sentBeforeReplay = fixture.commands.length;
    expect(await post(reboot.command)).toMatchObject({ state: 'complete' });
    expect(fixture.commands).toHaveLength(sentBeforeReplay);
    expect(await stationQuery(profile, '/v1/repeaters/' + radio_id + '/' + peer + '/role')).toEqual(
      { role: null },
    );
    const sensorPlan = planCli(
      ['contacts', 'telemetry', sensor, '--radio', radio_id],
      () => 'sensor-read',
    );
    if (sensorPlan.action !== 'mutate') throw new Error('expected sensor request');
    await post(sensorPlan.command(radio_id));
    await expect
      .poll(() => stationQuery(profile, '/v1/repeaters/operations/sensor-read'))
      .toMatchObject({
        state: 'complete',
        result: {
          readings: [
            { channel: 7, kind: 'altitude', values: { value: -32 } },
            { channel: 12, kind: 'temperature', values: { value: 9.3 } },
          ],
        },
      });
    expect(
      await stationQuery(profile, '/v1/nodes/' + radio_id + '/' + sensor + '/observations'),
    ).toMatchObject({
      status_at: null,
      series: expect.arrayContaining([
        expect.objectContaining({ channel: 7, value: -32 }),
        expect.objectContaining({ channel: 12, value: 9.3 }),
      ]),
    });
    const db = new DatabaseSync(join(profile, 'station.sqlite'), { readOnly: true });
    try {
      expect(JSON.stringify(db.prepare('SELECT * FROM control').all())).not.toMatch(
        /fixture-admin|bad-fixture/,
      );
    } finally {
      db.close();
    }
  } finally {
    await station?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 30000);
