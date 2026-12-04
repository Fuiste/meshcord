import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import type { StationOperation } from './storeTypes';

it('only hands room posts to the radio after a matching write grant and keeps credentials out of the journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-room-'));
  const profile = join(root, 'profile'),
    worker = join(root, 'db.cjs');
  const fixture = await startMeshcoreRadio();
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(command: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const device = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      host: '127.0.0.1',
      port: fixture.port,
      command_id: 'device',
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id: device.device_id,
    });
    const path = '/v1/rooms?radio=' + radio_id;
    const { hosts } = await stationQuery<{ hosts: { peer_key: string }[] }>(profile, path);
    const peer_key = hosts[0].peer_key;
    const login = async (command_id: string, password: string) => {
      const target = { command_id, radio_id, peer_key };
      await stationQuery(profile, '/v1/rooms/credentials', {
        method: 'POST',
        body: JSON.stringify({ ...target, password }),
      });
      return post({ ...target, kind: 'room.login' });
    };
    const receipt = (id: string) =>
      stationQuery<{ state: string; result?: { role: string; conversation_id: string } }>(
        profile,
        '/v1/rooms/operations/' + id,
      );
    await login('denied', 'wrong-fixture');
    await vi.waitFor(async () => {
      expect(await receipt('denied')).toMatchObject({ state: 'failed' });
    });
    await login('read', '');
    await vi.waitFor(async () => {
      expect(await receipt('read')).toMatchObject({
        state: 'complete',
        result: { role: 'readonly' },
      });
    });
    const conversation_id = (await receipt('read')).result!.conversation_id;
    const conversation = () => stationQuery(profile, '/v1/conversations/' + conversation_id);
    expect(await conversation()).toMatchObject({ peer_type: 3, room_role: 'readonly' });
    const send = (command_id: string) =>
      post<StationOperation>({
        command_id,
        radio_id,
        kind: 'chat.send',
        conversation_id,
        text: 'fixture room check',
      });
    const denied = await send('readonly-post');
    await vi.waitFor(async () => {
      expect(await stationQuery(profile, '/v1/operations/' + denied.operation_id)).toMatchObject({
        state: 'failed',
      });
    });
    expect(fixture.directSends).toHaveLength(0);
    await login('writer', 'fixture-writer');
    await vi.waitFor(async () => {
      expect(await receipt('writer')).toMatchObject({ result: { role: 'readwrite' } });
    });
    const n = fixture.commands.filter((code) => code === 26).length;
    expect(await login('writer', 'fixture-writer')).toMatchObject({ state: 'complete' });
    expect(fixture.commands.filter((code) => code === 26)).toHaveLength(n);
    await send('post');
    await vi.waitFor(() => {
      expect(fixture.directSends).toHaveLength(1);
    });
    await post({ kind: 'room.leave', command_id: 'leave', radio_id, peer_key });
    await vi.waitFor(async () => {
      expect(await conversation()).toMatchObject({ room_role: null });
    });
    expect(fixture.commands).toContain(29);
    const db = new DatabaseSync(join(profile, 'station.sqlite'), { readOnly: true });
    try {
      expect(JSON.stringify(db.prepare('SELECT * FROM control').all())).not.toMatch(
        /fixture-writer|wrong-fixture/,
      );
    } finally {
      db.close();
    }
  } finally {
    await station?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60000);
