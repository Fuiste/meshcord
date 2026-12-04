import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Schema } from 'effect';
import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import {
  type BroadcastDefinition,
  ScheduleHistory,
  ScheduleTargets,
} from '../../shared/stationSchedules';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('spaces real outbox handoffs, checks a room grant, and recovers a lost command response without retransmitting', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mesh-broadcast-')),
    profile = join(root, 'profile'),
    worker = join(root, 'db.cjs');
  const fixture = await startMeshcoreRadio();
  let server: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(cmd: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    server = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const device = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      host: '127.0.0.1',
      port: fixture.port,
      command_id: 'device',
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      device_id: device.device_id,
      command_id: 'connect',
    });
    const { targets } = Schema.decodeUnknownSync(ScheduleTargets)(
      await stationQuery(profile, '/v1/schedules/targets?radio=' + radio_id),
    );
    const channels = targets.filter((t) => t.kind === 'channel').slice(0, 2),
      room = targets.find((t) => t.kind === 'room')!;
    expect(channels).toHaveLength(2);
    expect(room).toBeDefined();
    const definition: BroadcastDefinition = {
      enabled: true,
      label: 'fixture',
      text: 'transmission check',
      targets: channels.map((t) => ({ kind: t.kind, key: t.key, radio_id, enabled: true })),
      rule: { interval: 'daily', timeOfDayMin: 0 },
    };
    const save = { kind: 'schedule.save', command_id: 'save', slot: 1, expect: 0, definition };
    expect(await post(save)).toMatchObject({ next_due: null, revision: 1 });
    expect(fixture.channelSends).toHaveLength(0);
    const cmd = { kind: 'schedule.run_now', slot: 1, expect: 1, command_id: 'test-run' };
    const receipt = await post(cmd);
    expect(await post(cmd)).toEqual(receipt);
    await vi.waitFor(
      () => {
        expect(fixture.channelSends).toHaveLength(2);
      },
      {
        timeout: 18000,
        interval: 100,
      },
    );
    expect(
      fixture.channelSends[1].timestamp - fixture.channelSends[0].timestamp,
    ).toBeGreaterThanOrEqual(10);
    const history = async () =>
      Schema.decodeUnknownSync(ScheduleHistory)(
        await stationQuery(profile, '/v1/schedules/1/runs'),
      );
    await vi.waitFor(async () => {
      expect((await history()).runs[0]).toMatchObject({
        state: 'queued',
        targets: [{ delivery: 'listening' }, { delivery: 'listening' }],
      });
    });
    await post({
      ...save,
      expect: 1,
      command_id: 'edit',
      definition: {
        ...definition,
        targets: [{ enabled: true, kind: 'room', key: room.key, radio_id }],
      },
    });
    await post({ ...cmd, expect: 2, command_id: 'guest-run' });
    await vi.waitFor(async () => {
      expect((await history()).runs[0]).toMatchObject({
        state: 'skipped',
        targets: [{ detail: 'room requires a current write grant' }],
      });
    });
    expect(fixture.directSends).toHaveLength(0);
  } finally {
    await server?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}, 60000);

it('fires one real host-clock occurrence with the desktop closed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mesh-clock-')),
    profile = join(root, 'profile'),
    worker = join(root, 'db.cjs');
  const fixture = await startMeshcoreRadio();
  let server: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(cmd: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    server = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const d = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      host: '127.0.0.1',
      port: fixture.port,
      command_id: 'device',
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id: d.device_id,
    });
    const { targets } = Schema.decodeUnknownSync(ScheduleTargets)(
      await stationQuery(profile, '/v1/schedules/targets?radio=' + radio_id),
    );
    const { kind, key } = targets.find((t) => t.kind === 'channel')!;
    const due = new Date(Math.ceil((Date.now() + 4000) / 60000) * 60000);
    const definition: BroadcastDefinition = {
      label: 'timed fixture',
      text: 'timer check',
      enabled: true,
      rule: { interval: 'hourly', timeOfDayMin: due.getMinutes() },
      targets: [{ kind, key, enabled: true, radio_id }],
    };
    await post({ kind: 'schedule.save', command_id: 'save', expect: 0, slot: 2, definition });
    await post({ kind: 'schedule.master', command_id: 'on', expect: 0, enabled: true });
    await vi.waitFor(
      () => {
        expect(fixture.channelSends).toHaveLength(1);
      },
      {
        timeout: 75000,
        interval: 200,
      },
    );
    expect(fixture.channelSends[0]).toMatchObject({ text: 'timer check' });
    await post({ kind: 'schedule.master', command_id: 'off', expect: 1, enabled: false });
    await vi.waitFor(async () => {
      expect(
        Schema.decodeUnknownSync(ScheduleHistory)(
          await stationQuery(profile, '/v1/schedules/2/runs'),
        ).runs,
      ).toMatchObject([{ source: 'timer', due: due.getTime(), state: 'queued' }]);
    });
    await server.close();
    server = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    expect(
      Schema.decodeUnknownSync(ScheduleHistory)(await stationQuery(profile, '/v1/schedules/2/runs'))
        .runs,
    ).toHaveLength(1);
    expect(fixture.channelSends).toHaveLength(1);
  } finally {
    await server?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}, 95000);
