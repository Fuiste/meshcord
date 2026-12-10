import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { MediaArtifact, MediaDetail } from '../../shared/meshcordMedia/station';
import {
  encodeData,
  encodeFetch,
  envelopeText,
  packetCapacity,
  parseData,
  parseFetch,
} from '../../shared/meshcordMedia/wire';
import type { StationCommand } from '../../shared/stationContract';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import { exportMedia, planMedia, publishFile } from './mediaCli';
import type { StationConversation } from './storeTypes';

// 32 × 24 AV1 checkerboard with the MediaMesh photo prefix. It spans two radio packets.
const photo = Buffer.from(
  'ARIACgkYET92iAhoNCAy5AEWx4eGJUOOOP5VVQAIvONl61b4696800kLhSlG8Y9Ocf4odRCyXm+q' +
    'dhdMKbMVEjYoDvxzfgUdCM7+AAJlQL+YJYbB2kjPcmFxx/VtbFY6OmPumAf8rLvk0TkjgmApXgyxaLI' +
    'bnXFvm6grXNCxZB4Ec9aHkjFN1nuHX6QVBUJaQX+UG+qYtv19dUIA9OziONyTctmRMCmfRktXe8PTJdI' +
    'x9mjQVpKRMEQ+m77E3r/j7uK/2L0I2yvF2i5zixIqkym+KgjHycE5d5OzynKFxq+6xAJddKQoc6j7WzzCN3joQVJeS0w=',
  'base64',
);

it('gates and serves media, retries through a deduplicating relay across restart, and opens the photo offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'meshcord-media-proof-')),
    profile = join(dir, 'profile'),
    worker = join(dir, 'worker.cjs');
  const fixture = await startMeshcoreRadio();
  const key = 'ab' + '00'.repeat(31);
  const open = () => acquireLocalStation(profile, () => openStationApplication(profile, worker));
  let owner: Awaited<ReturnType<typeof open>> | undefined;
  const send = <T>(command: StationCommand) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    owner = await open();
    const device = await send<{ device_id: string }>({
      kind: 'radio.add_tcp',
      host: '127.0.0.1',
      port: fixture.port,
      command_id: 'add',
    });
    const connect = (id: string) =>
      send({ kind: 'radio.connect', device_id: device.device_id, command_id: id });
    await connect('connect');
    const peers = await stationQuery<{ conversations: StationConversation[] }>(
      profile,
      '/v1/conversations',
    );
    const conv = peers.conversations.find((c) => c.kind === 'channel' && c.channel_index === 0)!;
    const list = () =>
      stationQuery<{ artifacts: MediaArtifact[] }>(
        profile,
        '/v1/media?conversation=' + conv.conversation_id,
      );
    const publish = {
      kind: 'media.publish' as const,
      command_id: 'publish-failed',
      radio_id: key,
      conversation_id: conv.conversation_id,
      media_kind: 'photo' as const,
      mode: 40,
      measure: 100,
      caption: 'fixture',
      body_base64: Buffer.from([1, 2, 3, 4]).toString('base64'),
      serve_days: 7,
      allow_cleartext: false,
    };
    await expect(send(publish)).rejects.toMatchObject({ code: 'unsupported' });
    expect(fixture.channelSends).toHaveLength(0);
    expect(fixture.mediaSends).toHaveLength(0);
    fixture.setMediaRoute(true);
    const tx = { ...publish, command_id: 'publish-ok' };
    const published = await send<{ artifact_id: string }>(tx);
    expect(await stationQuery(profile, '/v1/commands/' + tx.command_id + '/receipt')).toMatchObject(
      {
        status: 'complete',
        artifact_id: published.artifact_id,
        operation_id: expect.any(String),
      },
    );
    await expect(send(tx)).resolves.toEqual(published);
    await vi.waitFor(() => {
      expect(fixture.channelSends).toHaveLength(1);
    });
    const local = await stationQuery<MediaArtifact>(profile, '/v1/media/' + published.artifact_id);
    fixture.receiveMedia(0, encodeFetch(local.sid, Buffer.alloc(32, 10)));
    await vi.waitFor(() => {
      expect(fixture.mediaSends.some((f) => parseData(f.bytes)?.sid === local.sid)).toBe(true);
    });
    const sid = 42;
    fixture.receiveChannel(
      0,
      'Neighbor: ' +
        envelopeText({
          kind: 'photo',
          sid,
          mode: 40,
          measure: 133,
          packets: 2,
          caption: 'incoming',
        }),
      111,
    );
    let incoming: MediaArtifact | undefined;
    await vi.waitFor(async () => {
      incoming = (await list()).artifacts.find((a) => a.sid === sid);
      expect(incoming).toBeDefined();
    });
    const id = incoming!.artifact_id;
    const detail = () => stationQuery<typeof MediaDetail.Type>(profile, '/v1/media/' + id);
    const fetch = (command_id: string) =>
      send({
        kind: 'media.fetch',
        radio_id: key,
        artifact_id: id,
        allow_cleartext: false,
        command_id,
      });
    // A companion accepts every send. A repeater forwards each distinct wire payload once.
    const seenRequests = new Set<string>();
    const forwardedIndices = async (commandId: string) => {
      const before = fixture.mediaSends.length;
      await fetch(commandId);
      expect(fixture.mediaSends).toHaveLength(before + 1);
      const { channel, bytes } = fixture.mediaSends[before]!;
      expect(channel).toBe(0);
      const request = parseFetch(bytes);
      expect(request).toMatchObject({ sid });
      const hash = bytes.toString('hex');
      if (seenRequests.has(hash)) return [];
      seenRequests.add(hash);
      return request!.indices ?? [0, 1];
    };
    expect(await forwardedIndices('fetch1')).toEqual([0, 1]); // Entire response lost.
    const sent = fixture.mediaSends.length;
    await fetch('fetch1');
    expect(fixture.mediaSends).toHaveLength(sent); // Replaying the command is idempotent.
    expect(await forwardedIndices('retry-from-zero')).toEqual([0, 1]);
    expect((await detail()).reception).toEqual([]);
    const first = photo.subarray(0, packetCapacity(40));
    const sentFirstAt = Date.now();
    fixture.receiveMedia(0, encodeData(sid, 0, first), { profile: 'radio2', snrDb: -11.25 });
    await vi.waitFor(async () => {
      expect(await detail()).toMatchObject({
        received: 1,
        reception: [{ ordinal: 0, profile: 'radio2', snr_db: -11.25 }],
      });
    });
    const firstRx = (await detail()).reception[0]!;
    expect(firstRx.observed_at).toBeGreaterThanOrEqual(sentFirstAt);
    expect(firstRx.observed_at).toBeLessThanOrEqual(Date.now());
    expect(await forwardedIndices('retry-missing')).toEqual([1]); // Second packet lost again.
    await owner.close();
    owner = await open();
    await connect('connect-again');
    expect((await detail()).reception).toEqual([firstRx]);
    fixture.setMediaRoute(false);
    const count = fixture.mediaSends.length;
    await expect(fetch('route-changed')).rejects.toMatchObject({ code: 'conflict' });
    expect(fixture.mediaSends).toHaveLength(count);
    fixture.setMediaRoute(true);
    expect(await forwardedIndices('resume')).toEqual([1]);
    const sentLastAt = Date.now();
    fixture.receiveMedia(0, encodeData(sid, 1, photo.subarray(first.length)), {
      profile: 'radio2',
      snrDb: -4.5,
    });
    const content = '/v1/media/' + id + '/content';
    await vi.waitFor(async () => {
      expect(await stationQuery(profile, content)).toMatchObject({
        artifact: { status: 'available' },
      });
    });
    await send({ kind: 'radio.disconnect', radio_id: key, command_id: 'detach' });
    const reception = (await detail()).reception;
    expect(reception).toMatchObject([firstRx, { ordinal: 1, profile: 'radio2', snr_db: -4.5 }]);
    expect(reception[1]!.observed_at).toBeGreaterThanOrEqual(sentLastAt);
    expect(reception[1]!.observed_at).toBeLessThanOrEqual(Date.now());
    expect(await stationQuery(profile, content)).toMatchObject({
      body_base64: photo.toString('base64'),
    });
    expect(await fetch('already-complete')).toMatchObject({ state: 'available' });
    const file = join(dir, 'saved.json');
    const signal = new AbortController().signal;
    await exportMedia(profile, id, file, signal);
    await expect(exportMedia(profile, id, file, signal)).rejects.toMatchObject({ code: 'EEXIST' });
    const portable = await publishFile(
      { action: 'media-publish', conversation: conv.conversation_id, file, days: 2, allow: false },
      key,
      'reimport',
    );
    expect(portable.body_base64).toBe(photo.toString('base64'));
    await connect('auto-photos-connect');
    const offer = (photoSid: number) => {
      fixture.receiveChannel(
        0,
        'Neighbor: ' +
          envelopeText({
            kind: 'photo',
            sid: photoSid,
            mode: 40,
            measure: 100,
            packets: 2,
            caption: '',
          }),
        Math.floor(Date.now() / 1000),
      );
    };
    offer(43);
    await vi.waitFor(async () => {
      expect((await list()).artifacts.some((a) => a.sid === 43)).toBe(true);
    });
    const plan = planMedia('auto-download', [conv.conversation_id, 'on'], {}, 'enable-photos');
    if (plan.action !== 'mutate') throw new Error('expected a policy command');
    const policy = plan.command(key);
    if (policy.kind !== 'media.auto_download') throw new Error('unexpected policy command');
    const enabled = await send(policy);
    expect(enabled).toMatchObject({ auto_download: true, enabled_since: expect.any(Number) });
    expect(await send(policy)).toEqual(enabled);
    expect(await list()).toMatchObject({ auto_download: true });
    const previousSends = fixture.mediaSends.length;
    offer(44);
    await vi.waitFor(async () => {
      expect((await list()).artifacts.some((a) => a.sid === 44)).toBe(true);
    });
    await vi.waitFor(
      () => {
        expect(fixture.mediaSends.slice(previousSends).map((f) => parseFetch(f.bytes))).toEqual([
          expect.objectContaining({ sid: 44, indices: undefined }),
        ]);
      },
      { timeout: 12500 },
    );
    fixture.receiveMedia(0, encodeData(44, 0, first));
    fixture.receiveMedia(0, encodeData(44, 1, Buffer.from([9])));
    await vi.waitFor(async () => {
      expect((await list()).artifacts.find((a) => a.sid === 44)?.status).toBe('available');
    });
    expect(await send({ ...policy, enabled: false, command_id: 'disable-photos' })).toMatchObject({
      auto_download: false,
    });
    offer(45);
    await vi.waitFor(async () => {
      expect((await list()).artifacts.some((a) => a.sid === 45)).toBe(true);
    });
    fixture.receiveMedia(0, encodeData(45, 0, first));
    fixture.receiveMedia(0, encodeData(45, 1, Buffer.from([8])));
    await vi.waitFor(async () => {
      expect((await list()).artifacts.find((a) => a.sid === 45)?.status).toBe('available');
    });
    expect(fixture.mediaSends.slice(previousSends)).toHaveLength(1);
  } finally {
    await owner?.close();
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
