import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { stationQuery, stationWatch } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import type {
  StationConversation,
  StationDevice,
  StationMessage,
  StationOperation,
} from './storeTypes';

const run = promisify(execFile);
it('shares one radio across independent cli runs, replays offline receives, and recovers sends after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-station-acceptance-'));
  const profile = join(root, 'field');
  const folder = join(root, 'bin');
  const fixture = await startMeshcoreRadio();
  const peer = fixture.addRepeater(88, 'Fixture Ridge');
  const env = {
    ...process.env,
    MESHCORD_STATION_HOME: root,
    MESHCORD_CLIENT_HOME: join(root, 'client'),
  };
  const query = <T>(path: string) => stationQuery<T>(profile, path);
  const call = (args: string[]) =>
    run(process.execPath, [join(folder, 'meshcord.cjs'), '--profile', 'field', '--json', ...args], {
      env,
      windowsHide: true,
      timeout: 15000,
    });
  const cli = async <T>(...args: string[]): Promise<T> => {
    const { stdout } = await call(args);
    return JSON.parse(stdout) as T;
  };
  const open = () =>
    acquireLocalStation(profile, () =>
      openStationApplication(profile, join(folder, 'station-store-worker.cjs')),
    );
  let owner: Awaited<ReturnType<typeof open>> | undefined;
  const stop = new AbortController();
  try {
    await build({
      entryPoints: {
        meshcord: 'src/main/station/cli.ts',
        'station-store-worker': 'src/main/station/storeWorkerEntry.ts',
      },
      outdir: folder,
      outExtension: { '.js': '.cjs' },
      platform: 'node',
      format: 'cjs',
      bundle: true,
      external: ['serialport'],
    });
    const help = await run(process.execPath, [join(folder, 'meshcord.cjs'), '--help'], {
      env,
      windowsHide: true,
    });
    for (const example of [
      'meshcord settings show',
      'meshcord repeater list',
      'meshcord map install-pack',
    ])
      expect(help.stdout).toContain(example);
    expect(help.stdout).not.toMatch(/\bundefined\b/);
    owner = await open();
    const device = await cli<StationDevice>('radio', 'add-tcp', '127.0.0.1', String(fixture.port));
    const { radio_id } = await cli<{ radio_id: string }>('radio', 'connect', device.device_id);
    const list = await cli<{ conversations: StationConversation[]; cursor: string }>(
      'chat',
      'list',
      '--radio',
      radio_id,
    );
    const alpha = list.conversations.find((channel) => channel.name === 'Alpha');
    if (!alpha) throw new Error('missing fixture channel');
    // Starts with no attached client. The station still drains the companion inbox.
    fixture.receiveChannel(1, 'Field unit: first light', 123);
    const history = '/v1/conversations/' + alpha.conversation_id + '/messages';
    await vi.waitFor(
      async () => {
        const page = await query<{ messages: StationMessage[] }>(history);
        expect(page.messages[0]).toMatchObject({
          sender: 'Field unit',
          text: 'first light',
          timestamp: 123000,
        });
      },
      { timeout: 10_000 },
    );
    const stream = stationWatch(profile, list.cursor, stop.signal, radio_id);
    const first = await stream.next();
    expect(first.value).toMatchObject({
      kind: 'message.created',
      conversation_id: alpha.conversation_id,
      previous_cursor: list.cursor,
      replayed: true,
    });
    fixture.receiveChannel(0, 'Field unit: live arrival', 125);
    for await (const change of stream) {
      if (change.kind !== 'message.created') continue;
      expect(change.replayed).toBe(false);
      expect(change.conversation_id).not.toBe(alpha.conversation_id);
      break;
    }
    stop.abort();
    await stream.return(undefined);
    const options = [
      'chat',
      'send',
      alpha.conversation_id,
      '--radio',
      radio_id,
      '--text',
      'hello',
      '--command-id',
      'first-send',
    ];
    const [sent, duplicate] = await Promise.all([
      cli<StationOperation>(...options),
      cli<StationOperation>(...options),
    ]);
    expect(sent.operation_id).toBe(duplicate.operation_id);
    await vi.waitFor(() => {
      expect(fixture.channelSends).toHaveLength(1);
    });
    const tx = fixture.channelSends[0];
    fixture.pushRxLog(
      Buffer.concat([
        Buffer.from([0x15, 1, 0x34]),
        encodeMeshcoreGroupText(Buffer.alloc(16, 2), tx.timestamp, 'Test Radio: hello'),
      ]),
      -2.25,
      -92,
    );
    await vi.waitFor(async () => {
      expect(await query('/v1/operations/' + sent.operation_id)).toMatchObject({ state: 'heard' });
    });
    if (process.platform === 'win32') {
      const room = (
        await cli<{ hosts: { peer_key: string }[] }>('room', 'list', '--radio', radio_id)
      ).hosts[0].peer_key;
      const roomLogin = call([
        'room',
        'login',
        room,
        '--remember',
        '--password-stdin',
        '--radio',
        radio_id,
      ]);
      roomLogin.child.stdin!.end('fixture-writer\r\n');
      const roomOutput = await roomLogin;
      expect(JSON.parse(roomOutput.stdout)).toMatchObject({ role: 'readwrite', saved: true });
      expect(roomOutput.stdout + roomOutput.stderr).not.toContain('fixture-writer');
      expect(
        (await cli<{ hosts: { remembered?: boolean }[] }>('room', 'list', '--radio', radio_id))
          .hosts[0].remembered,
      ).toBe(false);
      expect(await cli('room', 'login', room, '--saved', '--radio', radio_id)).toMatchObject({
        role: 'readwrite',
        saved: true,
      });
      expect(await cli('room', 'forget-local', room, '--radio', radio_id)).toEqual({
        saved: false,
      });
      const remember = call(['repeater', 'login', peer, '--remember', '--password-stdin']);
      remember.child.stdin!.end('fixture-writer\r\n');
      const { stdout, stderr } = await remember;
      expect(JSON.parse(stdout)).toMatchObject({ role: 'readwrite', remembered: true });
      expect(stdout + stderr).not.toContain('fixture-writer');
      expect(await cli('repeater', 'login', peer, '--saved', '--role', 'guest')).toMatchObject({
        role: 'readwrite',
      });
    }
    await owner.close();
    owner = undefined;
    if (process.platform === 'win32') {
      expect(await cli('repeater', 'saved', peer, '--radio', radio_id)).toEqual({
        radio_id,
        peer_key: peer,
        roles: ['guest'],
      });
      expect(
        await cli('repeater', 'forget', peer, '--radio', radio_id, '--role', 'guest'),
      ).toMatchObject({ roles: [] });
    }
    owner = await open();
    expect(await cli<StationOperation>(...options)).toMatchObject({
      operation_id: sent.operation_id,
      state: 'heard',
    });
    expect(await cli('chat', 'history', alpha.conversation_id)).toMatchObject({
      messages: [{ text: 'hello' }, { text: 'first light' }],
    });
    expect(fixture.channelSends).toHaveLength(1);
  } finally {
    stop.abort();
    await owner?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
