import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { StationContactPage } from '../../shared/stationContacts';
import type { StationCommand } from '../../shared/stationContract';
import type { DeviceValue } from '../../shared/stationDeviceSetting';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { checkPrivateFile } from './localPermissions';
import { acquireLocalStation } from './localServer';
import { requestWifi } from './wifiClient';

it('shows wi-fi export help without a destination or radio', () => {
  expect(planCli(['settings', 'export-wifi', '--help'], () => 'help').action).toBe('help');
});

it('verifies a single contact flag against the full live record and clears only the current wi-fi configuration', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'meshcord-radio-access-'));
  const profile = join(temp, 'profile'),
    worker = join(temp, 'worker.cjs');
  const fixture = await startMeshcoreRadio(),
    radio = 'ab' + '00'.repeat(31);
  const peer = fixture.addChatContact(73, 'Trail fixture');
  const other = peer.slice(0, -2) + 'ff';
  fixture.addChatContactKey(other, 'Other fixture');
  fixture.setPeerFlags(peer, 0x81);
  fixture.setContactPosition(peer, 12.25, -3.5);
  let owner: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    owner = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const send = <T>(cmd: StationCommand) =>
      stationQuery<T>(profile, '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(cmd),
      });
    const mutate = (id: string, ...args: string[]) => {
      const plan = planCli([...args, '--radio', radio], () => id);
      if (plan.action !== 'mutate') throw new Error('Expected a radio mutation');
      return send(plan.command(radio));
    };
    const dev = await send<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'add',
      host: '127.0.0.1',
      port: fixture.port,
    });
    await send({ kind: 'radio.connect', command_id: 'connect', device_id: dev.device_id });
    const contacts = () => stationQuery<StationContactPage>(profile, '/v1/contacts?radio=' + radio);
    expect((await contacts()).contacts.find((c) => c.public_key === peer)?.flags).toBe(129);
    const grant = ['contacts', 'permission', peer, 'location', 'allow', '--expect', '129'];
    expect(await mutate('grant', ...grant)).toEqual({
      radio_id: radio,
      public_key: peer,
      verified: true,
      flags: 133,
    });
    expect(await mutate('grant', ...grant)).toMatchObject({ flags: 133 });
    await expect(mutate('stale', ...grant)).rejects.toMatchObject({ code: 'conflict' });
    expect(fixture.permissionWrites).toHaveLength(1);
    const [write] = fixture.permissionWrites;
    expect(write).toHaveLength(144);
    expect(write.subarray(1, 33).toString('hex')).toBe(peer);
    expect(write.subarray(33, 36)).toEqual(Buffer.from([1, 133, 0]));
    expect(write.subarray(100, 113).toString()).toBe('Trail fixture');
    expect(write.readUInt32LE(132)).toBe(123456);
    expect(write.readInt32LE(136)).toBe(12250000);
    expect(write.readInt32LE(140)).toBe(-3500000);
    const directory = await contacts();
    expect(directory.contacts.find((c) => c.public_key === peer)?.flags).toBe(133);
    expect(directory.contacts.find((c) => c.public_key === other)?.flags).toBe(0);
    const read = (key: string) =>
      stationQuery<DeviceValue>(profile, '/v1/radios/' + radio + '/device-settings/' + key);
    const ssid = await read('wifi.ssid'),
      pwd = await read('wifi.pwd');
    await send({
      kind: 'device.configure',
      command_id: 'pwd',
      radio_id: radio,
      expected_revision: pwd.revision,
      change: { key: 'wifi.pwd', value: ' synthetic-fixture-value ' },
    });
    expect(fixture.wifiReads).toBe(0);
    const credential = '/v1/radios/' + radio + '/wifi-credential';
    for (const body of [{ confirm: false }, { confirm: true, extra: 1 }]) {
      await expect(
        stationQuery(profile, credential, { method: 'POST', body: JSON.stringify(body) }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
    expect(fixture.wifiReads).toBe(0);
    const before = await stationQuery<{ cursor: string }>(profile, '/v1/snapshot?limit=1');
    expect(await requestWifi(profile, radio)).toBe(' synthetic-fixture-value ');
    expect((await stationQuery<{ cursor: string }>(profile, '/v1/snapshot?limit=1')).cursor).toBe(
      before.cursor,
    );
    const cli = join(temp, 'meshcord.cjs');
    await build({
      entryPoints: ['src/main/station/cli.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: cli,
    });
    const file = join(temp, 'operator-only', 'wifi.txt');
    const args = [
      cli,
      '--profile',
      'profile',
      '--json',
      'settings',
      'export-wifi',
      file,
      '--radio',
      radio,
    ];
    const options = { env: { ...process.env, MESHCORD_STATION_HOME: temp }, windowsHide: true };
    const printed = await promisify(execFile)(process.execPath, args, options);
    expect(JSON.parse(printed.stdout)).toEqual({ saved: true });
    expect(printed.stderr).not.toContain('synthetic-fixture-value');
    expect(await readFile(file, 'utf8')).toBe(' synthetic-fixture-value ');
    await checkPrivateFile(file);
    const reads = fixture.wifiReads;
    await expect(promisify(execFile)(process.execPath, args, options)).rejects.toMatchObject({
      code: 2,
    });
    expect(fixture.wifiReads).toBe(reads);
    fixture.setWifiRevealSupport(false);
    await expect(requestWifi(profile, radio)).rejects.toThrow('does not support');
    fixture.setWifiRevealSupport(true);
    await expect(
      mutate('old-clear', 'settings', 'clear-wifi', '--expect', ssid.revision),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(fixture.wifiClears).toBe(0);
    const fresh = await read('wifi.ssid');
    const clear = ['settings', 'clear-wifi', '--expect', fresh.revision];
    expect(await mutate('clear', ...clear)).toEqual({
      radio_id: radio,
      state: 'accepted',
      reboot_required: true,
    });
    await mutate('clear', ...clear);
    expect(fixture.wifiClears).toBe(1);
    expect((await read('wifi.ssid')).revision).not.toBe(fresh.revision);
    expect((await read('wifi.pwd')).value).toBeNull();
    expect(await requestWifi(profile, radio)).toBe('');
    await owner.close();
    owner = undefined;
    expect(
      (await readFile(join(profile, 'station.sqlite'))).includes(
        Buffer.from('synthetic-fixture-value'),
      ),
    ).toBe(false);
  } finally {
    await owner?.close();
    await fixture.close();
    await rm(temp, { recursive: true, force: true });
  }
}, 30000);
