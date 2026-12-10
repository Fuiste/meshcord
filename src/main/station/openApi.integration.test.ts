import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Schema } from 'effect';
import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { StationCommand } from '../../shared/stationContract';
import { stationQuery, StationRemoteError } from './clientApi';
import { commandReplies } from './commandReplies';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import { stationRoutes, wireSchemas } from './routeCatalog';

it('checks the published query paths against a station on a synthetic radio', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-wire-')),
    profile = join(root, 'profile'),
    worker = join(root, 'worker.cjs');
  const fixture = await startMeshcoreRadio();
  const peer = '53'.repeat(32);
  fixture.addChatContactKey(peer, 'fixture peer');
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  async function post<A>(cmd: StationCommand) {
    const value = await stationQuery<A>(profile, '/v1/commands', {
      method: 'POST',
      body: JSON.stringify(cmd),
    });
    expect(Schema.is(wireSchemas[commandReplies[cmd.kind]])(value), cmd.kind + ' response').toBe(
      true,
    );
    return value;
  }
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
      command_id: 'fixture-add',
      host: '127.0.0.1',
      port: fixture.port,
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'fixture-connect',
      device_id: device.device_id,
    });
    const state = Schema.decodeUnknownSync(wireSchemas.Snapshot)(
      await stationQuery(profile, '/v1/snapshot'),
    );
    const conversation = state.conversations.find((c) => c.kind === 'channel')!.conversation_id;
    const accepted = await post<unknown>({
      kind: 'chat.send',
      command_id: 'fixture-send',
      radio_id,
      conversation_id: conversation,
      text: 'wire fixture',
    });
    const receipt = Schema.decodeUnknownSync(wireSchemas.ChatOperation)(accepted);
    const controls: StationCommand[] = [
      { kind: 'contacts.refresh', command_id: 'wire-refresh', radio_id },
      { kind: 'chat.open_direct', command_id: 'wire-dm', radio_id, peer_key: peer },
      {
        kind: 'chat.mute',
        command_id: 'wire-mute',
        radio_id,
        conversation_id: conversation,
        muted: true,
      },
      { kind: 'friend.set', command_id: 'wire-friend', radio_id, peer_key: peer, pinned: true },
      {
        kind: 'team.save',
        command_id: 'wire-unit',
        unit_id: 2,
        callsign: 'fixture base',
        role: 'operator',
        is_self: false,
        expected_revision: 0,
      },
      {
        kind: 'board.enroll',
        command_id: 'wire-board',
        radio_id,
        host_key: peer,
        name: 'fixture board',
      },
      { kind: 'schedule.master', command_id: 'wire-schedule', expect: 0, enabled: false },
    ];
    for (const cmd of controls) {
      const response = await post(cmd);
      expect(await post(cmd)).toEqual(response);
    }
    const args: Record<string, string> = {
      device_id: device.device_id,
      message_id: receipt.message_id,
      radio: radio_id,
      peer,
      slot: '1',
      sequence: '1',
      key: 'radio.name',
      id: 'fixture-missing',
    };
    const inputs: Record<string, string> = { radio: radio_id, q: 'wire', conversation };
    const exercised = new Set<string>();
    for (const route of stationRoutes) {
      if (
        route.method !== 'get' ||
        route.events ||
        route.binary ||
        route.path === '/v1/bluetooth' ||
        route.path === '/v1/serial-ports'
      )
        continue;
      const id = route.path.startsWith('/v1/conversations/')
        ? conversation
        : route.path === '/v1/operations/{id}'
          ? receipt.operation_id
          : args.id;
      const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) =>
        key === 'id' ? id : args[key],
      );
      const query = new URLSearchParams(
        route.query.filter((k) => k.startsWith('!')).map((k) => [k.slice(1), inputs[k.slice(1)]]),
      );
      if (route.path.startsWith('/v1/contacts')) query.set('radio', radio_id);
      try {
        const content = await stationQuery(
          profile,
          path + (query.size ? '?' + query.toString() : ''),
        );
        expect(
          Schema.is(wireSchemas[route.response])(content),
          path + ' response conforms to ' + route.response,
        ).toBe(true);
        exercised.add(route.response);
      } catch (error) {
        // catch-no-log-ok unknown paths and internal errors fail the fixture below.
        if (!(error instanceof StationRemoteError)) throw error;
        expect(['not_found', 'conflict', 'unsupported', 'invalid_input', 'unavailable']).toContain(
          error.code,
        );
        expect(error.message).not.toMatch(
          /unknown station route|unknown monitor resource|unknown board query|unknown receiver instrument|unknown incident resource/i,
        );
      }
    }
    for (const name of [
      'Snapshot',
      'OpenApi',
      'History',
      'HeardRelays',
      'Conversation',
      'ChatOperation',
      'Contact',
      'ScheduleList',
      'RoomDirectory',
      'Activity',
      'SearchResults',
      'ReceiverStatus',
      'PacketPage',
      'MediaPage',
      'Friends',
      'Members',
      'IncidentPage',
      'Diagnostics',
    ])
      expect(exercised.has(name), name).toBe(true);
  } finally {
    await station?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60000);
