import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeFetch } from '../../shared/meshcordMedia/wire';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('checks current physical room grants and contact type before announcements and each direct media packet', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'meshcord-media-grants-')),
    profile = join(dir, 'profile'),
    worker = join(dir, 'db.cjs');
  const fixture = await startMeshcoreRadio();
  fixture.setMediaRoute(true);
  const repeater = fixture.addRepeater(78, 'Ridge'),
    peer = fixture.addChatContact(79, 'Field');
  let owner: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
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
    owner = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const { device_id } = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      host: '127.0.0.1',
      port: fixture.port,
      command_id: 'add',
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      device_id,
      command_id: 'connect',
    });
    const { hosts } = await stationQuery<{ hosts: { peer_key: string }[] }>(
      profile,
      '/v1/rooms?radio=' + radio_id,
    );
    const room = hosts[0].peer_key;
    const login = async (
      domain: 'rooms' | 'repeaters',
      peer_key: string,
      password: string,
      command_id: string,
    ) => {
      const target = { radio_id, peer_key, command_id };
      await stationQuery(profile, '/v1/' + domain + '/credentials', {
        method: 'POST',
        body: JSON.stringify({ ...target, password }),
      });
      await post({ kind: domain === 'rooms' ? 'room.login' : 'repeater.login', ...target });
      await expect
        .poll(
          async () => await stationQuery(profile, '/v1/' + domain + '/operations/' + command_id),
        )
        .toMatchObject({ state: 'complete' });
    };
    const openChat = async (peer_key: string) =>
      (
        await post<{ conversation_id: string }>({
          kind: 'chat.open_direct',
          radio_id,
          peer_key,
          command_id: 'open-' + peer_key,
        })
      ).conversation_id;
    const roomChat = await openChat(room),
      repeaterChat = await openChat(repeater),
      fieldChat = await openChat(peer);
    const body = Buffer.alloc(200, 7);
    body[0] = 1;
    const publish = (conversation_id: string, command_id: string) =>
      post<{ artifact_id: string; operation_id: string }>({
        kind: 'media.publish',
        radio_id,
        command_id,
        conversation_id,
        media_kind: 'photo',
        mode: 40,
        measure: 100,
        caption: 'fixture',
        body_base64: body.toString('base64'),
        serve_days: 1,
        allow_cleartext: true,
      });
    await expect(publish(roomChat, 'no-room-grant')).rejects.toMatchObject({ code: 'conflict' });
    await login('rooms', room, '', 'read');
    await expect(publish(roomChat, 'readonly-room')).rejects.toMatchObject({ code: 'conflict' });
    await login('repeaters', repeater, 'fixture-admin', 'admin');
    await expect(publish(repeaterChat, 'admin-repeater')).rejects.toMatchObject({
      code: 'conflict',
    });
    fixture.becomeRepeaterAfterNextLookup(peer);
    const changed = await publish(fieldChat, 'became-repeater');
    await expect
      .poll(async () => await stationQuery(profile, '/v1/operations/' + changed.operation_id))
      .toMatchObject({ state: 'failed' });
    expect(fixture.directSends).toHaveLength(0);
    const artifact = async (id: string) =>
      stationQuery<{ sid: number }>(profile, '/v1/media/' + id);
    const refused = await artifact(changed.artifact_id);
    fixture.receiveMedia(null, encodeFetch(refused.sid, Buffer.from(peer, 'hex')));
    await login('rooms', room, 'fixture-writer', 'writer');
    expect(fixture.mediaSends).toHaveLength(0);
    const allowed = await publish(roomChat, 'shared');
    await expect
      .poll(async () => await stationQuery(profile, '/v1/operations/' + allowed.operation_id))
      .toMatchObject({ state: 'awaiting_ack' });
    expect(fixture.directSends).toHaveLength(1);
    const offered = await artifact(allowed.artifact_id);
    const queries = () => fixture.commands.filter((c) => c === 30).length;
    const before = queries();
    fixture.receiveMedia(null, encodeFetch(offered.sid, Buffer.from(room, 'hex')));
    await expect.poll(() => fixture.mediaSends.length).toBe(1);
    await post({ kind: 'room.leave', radio_id, peer_key: room, command_id: 'leave' });
    await expect
      .poll(async () => await stationQuery(profile, '/v1/rooms/operations/leave'))
      .toMatchObject({ state: 'complete' });
    await expect.poll(queries).toBeGreaterThanOrEqual(before + 2);
    expect(fixture.mediaSends).toHaveLength(1);
  } finally {
    await owner?.close();
    await fixture.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 30000);
