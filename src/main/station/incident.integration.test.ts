import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { desktopDirectory } from './desktopDirectory';
import { desktopIncidents } from './desktopIncidents';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('shares station incidents and operator cards across the desktop bridge and terminal contract', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-incident-wire-')),
    profile = join(root, 'station'),
    worker = join(root, 'worker.cjs');
  const fixture = await startMeshcoreRadio(),
    peer = fixture.addChatContact(42, 'shelter');
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(cmd: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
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
    const terminal = async (args: string[], id: string) => {
      const plan = planCli([...args, '--json'], () => id);
      if (plan.action === 'mutate') return post(plan.command(radio_id));
      if (plan.action === 'scoped-query') return stationQuery(profile, plan.path(radio_id));
      if (plan.action === 'query') return stationQuery(profile, plan.path);
      throw Error('unexpected cli plan');
    };
    await terminal(['friend', 'add', peer], 'pin');
    await terminal(['team', 'save', '7', '--name', 'cedar', '--revision', '0'], 'card');
    await terminal(['team', 'link', '7', peer, '--revision', '1', '--on-roster'], 'link');
    const directory = desktopDirectory(() => profile);
    expect((await directory.friends('test', radio_id)).friends[0].name).toBe('shelter');
    expect((await directory.team('test', true)).members[0]).toMatchObject({
      callsign: 'cedar',
      links: [{ peer_key: peer }],
    });
    fixture.receiveChannel(0, 'shelter: MECP/2/M01 #valley');
    const desktop = desktopIncidents(() => profile);
    await vi.waitFor(async () => {
      expect((await desktop.incidents('test', radio_id, false)).incidents).toHaveLength(1);
    });
    const row = (await desktop.incidents('test', radio_id, false)).incidents[0];
    await terminal(
      ['incident', 'note', row.incident_id, '--text', 'contact confirmed locally'],
      'note',
    );
    const ack = await terminal(['incident', 'ack', row.incident_id], 'response');
    expect(await terminal(['incident', 'ack', row.incident_id], 'response')).toMatchObject({
      operation_id: (ack as { operation_id: string }).operation_id,
    });
    await vi.waitFor(() => {
      expect(fixture.channelSends).toHaveLength(1);
    });
    expect(
      (await desktop.incident('test', radio_id, row.incident_id)).events.map((e) => e.kind),
    ).toEqual(['ack_queued', 'note', 'report_received']);
    await expect(
      terminal(['incident', 'resolve', row.incident_id, '--revision', '1'], 'stale'),
    ).rejects.toMatchObject({ code: 'conflict' });
    const rev = (await desktop.incident('test', radio_id, row.incident_id)).incident.revision;
    await terminal(['incident', 'resolve', row.incident_id, '--revision', String(rev)], 'close');
    await station.close();
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    expect(await terminal(['incident', 'closed'], 'list')).toMatchObject({
      incidents: [{ status: 'resolved', incident_id: row.incident_id }],
    });
    expect(await terminal(['team', 'roster'], 'team')).toMatchObject({ members: [{ unit_id: 7 }] });
  } finally {
    await station?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60000);
