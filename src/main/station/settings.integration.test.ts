import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { StationCommand } from '../../shared/stationContract';
import type { DeviceValue } from '../../shared/stationDeviceSetting';
import type { RadioSettings, SettingsCommand } from '../../shared/stationSettings';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import { readChannelKey } from './settingsCli';

it('reads and verifies the selected radio, preserves tuning flags, protects stale channel slots, and keeps secrets out of the command ledger', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'meshcord-config-proof-')),
    profile = join(dir, 'profile'),
    worker = join(dir, 'worker.cjs');
  const fixture = await startMeshcoreRadio(),
    radio = 'ab' + '00'.repeat(31);
  let owner: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      format: 'cjs',
      bundle: true,
      platform: 'node',
    });
    owner = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const send = <T>(command: StationCommand) =>
      stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
    const device = await send<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'add',
      host: '127.0.0.1',
      port: fixture.port,
    });
    await send({ kind: 'radio.connect', command_id: 'connect', device_id: device.device_id });
    const read = () => stationQuery<RadioSettings>(profile, '/v1/radios/' + radio + '/settings');
    const first = await read();
    expect(first).toMatchObject({
      radio_id: radio,
      name: 'Test Radio',
      protocol: 14,
      channel_capacity: 40,
      frequency_hz: 902000000,
      bandwidth_hz: 250000,
      tx_power_dbm: 22,
      max_tx_power_dbm: 22,
    });
    const tune: SettingsCommand = {
      kind: 'radio.configure',
      command_id: 'tune',
      radio_id: radio,
      expected_revision: first.revision,
      change: {
        type: 'tune',
        frequency_hz: 915000000,
        bandwidth_hz: 125000,
        spreading: 9,
        coding: 6,
      },
    };
    const result = await send<{ state: string; settings: RadioSettings }>(tune);
    expect(result).toMatchObject({
      state: 'verified',
      settings: { frequency_hz: 915000000, bandwidth_hz: 125000, repeat_enabled: true },
    });
    expect(await send(tune)).toEqual(result);
    expect(fixture.commands.filter((c) => c === 11)).toHaveLength(1);
    await expect(
      send({ ...tune, command_id: 'stale', change: { type: 'name', name: 'bad' } }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      send({
        ...tune,
        expected_revision: result.settings.revision,
        command_id: 'over',
        change: { type: 'power', dbm: 23 },
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const named = await send<{ settings: RadioSettings }>({
      ...tune,
      expected_revision: result.settings.revision,
      command_id: 'name',
      change: { type: 'name', name: 'Trail' },
    });
    expect(named.settings.name).toBe('Trail');
    let config = named.settings;
    const pref = async (...args: string[]) => {
      const plan = planCli(
        ['settings', ...args, '--radio', radio, '--expect', config.revision],
        () => args.join('-').replace(/#/g, ''),
      );
      if (plan.action !== 'mutate') throw new Error('Expected a settings command');
      const command = plan.command(radio);
      config = (await send<{ settings: RadioSettings }>(command)).settings;
      return config.preferences;
    };
    expect((await pref('privacy', 'location', 'selected')).telemetry_modes).toBe(4);
    expect((await pref('privacy', 'environment', 'all')).telemetry_modes).toBe(36);
    expect(await pref('advert-location', 'on')).toMatchObject({
      telemetry_modes: 36,
      advert_location: true,
    });
    expect(await pref('contact-mode', 'selected')).toMatchObject({
      manual_flags: 1,
      telemetry_modes: 36,
      advert_location: true,
    });
    expect((await pref('contact-filter', 'repeaters', 'on')).auto_add).toEqual({
      flags: 132,
      max_hops: 2,
    });
    expect((await pref('contact-hops', '4')).auto_add).toEqual({ flags: 132, max_hops: 4 });
    expect((await pref('default-scope', '#valley')).default_scope).toMatchObject({
      name: '#valley',
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect((await pref('default-scope', 'clear')).default_scope).toEqual({
      name: '',
      fingerprint: null,
    });
    const readDevice = (key: string) =>
      stationQuery<DeviceValue>(profile, '/v1/radios/' + radio + '/device-settings/' + key);
    const setDevice = (key: string, value: string, expected_revision: string, id: string) =>
      send<{ setting: DeviceValue; state: string }>({
        kind: 'device.configure',
        command_id: id,
        radio_id: radio,
        expected_revision,
        change: { key, value },
      });
    for (const [k, v] of [
      ['tz.offset', '-8'],
      ['af', '2.5'],
      ['notify.sound', 'off'],
      ['direct.retry.count', '5'],
      ['wifi.ssid', 'test field'],
    ]) {
      const before = await readDevice(k);
      expect(before.supported).toBe(true);
      const after = await setDevice(k, v, before.revision, 'set-' + k);
      expect(after).toMatchObject({ state: 'verified', setting: { key: k, value: v } });
      await expect(setDevice(k, v, before.revision, 'stale-' + k)).rejects.toMatchObject({
        code: 'conflict',
      });
    }
    expect(await readDevice('rxdelay')).toMatchObject({ supported: false, writable: false });
    const credential = 'fixture!secret';
    const wifi = await readDevice('wifi.pwd');
    const pass = await setDevice('wifi.pwd', credential, wifi.revision, 'set-pwd');
    expect(pass).toMatchObject({ state: 'accepted', setting: { secret: true, value: null } });
    expect(JSON.stringify(pass)).not.toContain(credential);
    const key = 'f29ac2ea91b7aace2cd34ebfe836a1be';
    const keyfile = join(dir, 'fixture.key');
    await writeFile(keyfile, key + '\n');
    const plan = planCli(
      ['channel', 'private', '6', 'Crew', '--expect', 'empty', '--key-file', keyfile],
      () => 'private',
    );
    if (plan.action !== 'channel-key-file') throw new Error('Expected a local key file plan');
    const privateSet = plan.command(radio, await readChannelKey(plan.file));
    const added = await send<{ settings: RadioSettings }>(privateSet);
    const crew = added.settings.channels.find((c) => c.slot === 6)!;
    expect(crew.name).toBe('Crew');
    expect(crew).not.toHaveProperty('legacyKey');
    const snapshot = () =>
      stationQuery<{ conversations: { active: boolean; conversation_id: string; name: string }[] }>(
        profile,
        '/v1/conversations',
      );
    const thread = (await snapshot()).conversations.find((c) => c.name === 'Crew')!.conversation_id;
    const modify = (
      id: string,
      expected_slot: string,
      change: Extract<SettingsCommand, { kind: 'channel.configure' }>['change'],
    ) =>
      send<{ settings: RadioSettings }>({
        kind: 'channel.configure',
        command_id: id,
        radio_id: radio,
        slot: 6,
        expected_slot,
        change,
      });
    await expect(
      modify('stale-slot', 'empty', { type: 'hashtag', name: '#hike' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    const rename = await modify('rename', crew.revision, { type: 'rename', name: 'Walkers' });
    const walkers = rename.settings.channels.find((c) => c.slot === 6)!;
    expect(walkers.fingerprint).toBe(crew.fingerprint);
    expect(
      (await snapshot()).conversations.find((c) => c.name === 'Walkers')?.conversation_id,
    ).toBe(thread);
    const unresolved = () => {
      const plan = planCli(
        ['channel', 'unresolved', '--radio', radio, '--limit', '20'],
        () => 'read',
      );
      if (plan.action !== 'scoped-query') throw new Error('Expected scoped inbox');
      return stationQuery<{ messages: { body: string; reason: string }[] }>(
        profile,
        plan.path(radio),
      );
    };
    const saves = () => fixture.commands.filter((c) => c === 32).length;
    fixture.queueChannel(6, 'A: old key');
    let previousSaves = saves();
    fixture.holdSaves(true);
    const replacing = modify('replace', walkers.revision, { type: 'hashtag', name: '#hike' });
    await expect.poll(saves).toBe(previousSaves + 1);
    fixture.queueChannel(6, 'B: ambiguous queue');
    fixture.receiveChannel(6, 'C: ambiguous push');
    fixture.holdSaves(false);
    const joined = await replacing;
    const hike = joined.settings.channels.find((c) => c.slot === 6)!;
    expect(hike.fingerprint).not.toBe(walkers.fingerprint);
    expect(
      (await snapshot()).conversations.find((c) => c.name === '#hike')?.conversation_id,
    ).not.toBe(thread);
    expect((await unresolved()).messages.map((m) => m.body).sort()).toEqual([
      'B: ambiguous queue',
      'C: ambiguous push',
    ]);
    expect((await unresolved()).messages.every((m) => m.reason === 'key_transition')).toBe(true);
    const old = await stationQuery<{ messages: { text: string }[] }>(
      profile,
      '/v1/conversations/' + thread + '/messages',
    );
    expect(old.messages.map((m) => m.text)).toEqual(['old key']);
    fixture.holdSaves(true);
    previousSaves = saves();
    const interrupted = expect(
      modify('interrupted', hike.revision, { type: 'hashtag', name: '#other' }),
    ).rejects.toMatchObject({ code: 'outcome_unknown' });
    await expect.poll(saves).toBe(previousSaves + 1);
    fixture.unplug();
    await interrupted;
    fixture.holdSaves(false);
    fixture.queueChannel(6, 'D: interrupted change');
    const reconnected = async () => {
      const listed = await stationQuery<{ radios: unknown[] }>(profile, '/v1/radios');
      return listed.radios.length;
    };
    await expect.poll(reconnected).toBe(0);
    await send({ kind: 'radio.connect', command_id: 'reconnect', device_id: device.device_id });
    expect((await unresolved()).messages.map((m) => m.body)).toContain('D: interrupted change');
    const restored = await read();
    const slot = restored.channels.find((c) => c.slot === 6)!;
    const removed = await modify('remove', slot.revision, { type: 'remove' });
    expect(removed.settings.channels.some((c) => c.slot === 6)).toBe(false);
    const db = new DatabaseSync(join(profile, 'station.sqlite'), { readOnly: true });
    try {
      expect(JSON.stringify(db.prepare('SELECT payload,result FROM control').all())).not.toContain(
        key,
      );
      expect(JSON.stringify(db.prepare('SELECT payload,result FROM control').all())).not.toContain(
        credential,
      );
      expect(
        db.prepare('SELECT active FROM conversation WHERE conversation_id=?').get(thread)?.active,
      ).toBe(0);
      expect(db.prepare('SELECT COUNT(*) AS count FROM channel_rotation_guard').get()?.count).toBe(
        0,
      );
      expect(
        db
          .prepare(
            "SELECT count(*) AS count FROM message WHERE text LIKE 'ambiguous%' OR text='interrupted change'",
          )
          .get()?.count,
      ).toBe(0);
    } finally {
      db.close();
    }
    expect(fixture.channelSends).toHaveLength(0);
  } finally {
    await owner?.close();
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
