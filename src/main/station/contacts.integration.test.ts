import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { StationCommand } from '../../shared/stationContract';
import { stationQuery, stationWatch } from './clientApi';
import type { StationContact } from './contactStore';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import type { StationConversation, StationMessage, StationOperation } from './storeTypes';

it('imports the live directory, resolves incoming direct traffic, and follows an independently correlated DM receipt', async () => {
  const home = await mkdtemp(join(tmpdir(), 'meshcord-contact-http-'));
  const profile = join(home, 'profile');
  const worker = join(home, 'worker.cjs');
  const radio = await startMeshcoreRadio();
  const peer = radio.addChatContact(51, 'Fixture Peer');
  const command = <T>(req: StationCommand) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(req) });
  let release: (() => Promise<void>) | undefined;
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    const owner = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    release = () => owner.close();
    const checkpoint = await stationQuery<{ cursor: string }>(profile, '/v1/snapshot?limit=1');
    const device = await command<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'device',
      host: '127.0.0.1',
      port: radio.port,
    });
    const { radio_id } = await command<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id: device.device_id,
    });
    const changes = [];
    for await (const update of stationWatch(
      profile,
      checkpoint.cursor,
      AbortSignal.timeout(10000),
    )) {
      changes.push(update.kind);
      if (update.kind === 'contacts.updated') break;
    }
    expect(changes).toContain('contacts.updated');
    const all = await stationQuery<{ contacts: StationContact[] }>(
      profile,
      '/v1/contacts?radio=' + radio_id + '&search=Fixture',
    );
    expect(all.contacts.some((c) => c.public_key === peer)).toBe(true);
    const filter = '/v1/contacts?radio=' + radio_id + '&type=1&search=' + peer;
    expect(await stationQuery(profile, filter + '&inventory=radio')).toMatchObject({
      contacts: [{ public_key: peer }],
    });
    expect(await stationQuery(profile, filter + '&inventory=archive')).toMatchObject({
      contacts: [],
    });
    await expect(stationQuery(profile, filter + '&inventory=bogus')).rejects.toThrow(/inventory/);
    const opening = {
      kind: 'chat.open_direct' as const,
      radio_id,
      peer_key: peer,
      command_id: 'thread',
    };
    const thread = await command<StationConversation>(opening);
    expect(await command(opening)).toEqual(thread);
    radio.receiveDirect(51, 'inbound');
    const history = () =>
      stationQuery<{ messages: StationMessage[] }>(
        profile,
        '/v1/conversations/' + thread.conversation_id + '/messages',
      );
    await vi.waitFor(async () => {
      expect((await history()).messages[0]).toMatchObject({ text: 'inbound', sender: peer });
    });
    const submit = {
      kind: 'chat.send' as const,
      command_id: 'send',
      radio_id,
      conversation_id: thread.conversation_id,
      text: 'test reply',
    };
    const accepted = await command<StationOperation>(submit);
    await vi.waitFor(() => {
      expect(radio.directSends).toHaveLength(1);
    });
    radio.confirmDirect(1, 42);
    await vi.waitFor(async () => {
      expect(await stationQuery(profile, '/v1/operations/' + accepted.operation_id)).toMatchObject({
        state: 'acknowledged',
      });
    });
    expect(await command(submit)).toMatchObject({
      state: 'acknowledged',
      operation_id: accepted.operation_id,
      direct_receipt: { code: 1, round_trip_ms: 42 },
    });
    expect(radio.directSends).toHaveLength(1);
    expect((await history()).messages).toHaveLength(2);
  } finally {
    await release?.();
    await radio.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  }
}, 30_000);
