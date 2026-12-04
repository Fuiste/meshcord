import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it.skipIf(process.platform !== 'win32')(
  'backs up a synthetic radio under dpapi and restores its original full key after a factory reset and interrupted receipt',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-identity-')),
      profile = join(root, 'fixture'),
      worker = join(root, 'worker.cjs');
    const fixture = await startMeshcoreRadio(),
      source = fixture.useFixtureIdentity(7);
    const other = join(root, 'other');
    const alternate = await startMeshcoreRadio(155);
    alternate.useFixtureIdentity(7);
    const open = (location = profile) =>
      acquireLocalStation(location, () => openStationApplication(location, worker));
    let station: Awaited<ReturnType<typeof open>> | undefined;
    let second: Awaited<ReturnType<typeof open>> | undefined;
    const post = <T>(command: unknown) =>
      stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
    const cli = async (args: string[], id: string) => {
      const plan = planCli(['identity', ...args], () => id);
      if (plan.action === 'query') return stationQuery(profile, plan.path);
      if (plan.action === 'mutate') return post(plan.command(''));
      throw new Error('invalid identity CLI plan');
    };
    try {
      await build({
        entryPoints: ['src/main/station/storeWorkerEntry.ts'],
        outfile: worker,
        platform: 'node',
        format: 'cjs',
        bundle: true,
      });
      station = await open();
      const { device_id } = await post<{ device_id: string }>({
        kind: 'radio.add_tcp',
        host: '127.0.0.1',
        port: fixture.port,
        command_id: 'add',
      });
      const connect = (id: string) => post({ kind: 'radio.connect', device_id, command_id: id });
      await connect('connect');
      expect(fixture.commands).not.toContain(23);
      expect(await cli(['backup', '--radio', source], 'save')).toEqual({
        radio_id: source,
        saved: true,
      });
      await cli(['backup', '--radio', source], 'save');
      expect(fixture.commands.filter((c) => c === 23)).toHaveLength(1);
      expect(await cli(['list'], 'list')).toMatchObject({
        archives: [{ radio_id: source }],
        scope: 'windows_user',
      });
      const sealed = await readFile(join(profile, 'radio-identities', source + '.dpapi'));
      const raw = createHash('sha512').update(Buffer.alloc(32, 7)).digest();
      raw[0] &= 248;
      raw[31] = (raw[31] & 63) | 64;
      expect(sealed.includes(raw)).toBe(false);
      await post({ kind: 'radio.disconnect', radio_id: source, command_id: 'detach' });
      const reset = fixture.useFixtureIdentity(9);
      await expect(connect('mismatch')).rejects.toMatchObject({ code: 'conflict' });
      expect(await cli(['inspect', device_id], 'inspect')).toEqual({ device_id, radio_id: reset });
      const restore = (key: string, id: string) =>
        cli(['restore', device_id, source, '--radio', key], id);
      await expect(restore(source, 'stale')).rejects.toMatchObject({ code: 'conflict' });
      second = await open(other);
      const mutate = <T>(command: unknown) =>
        stationQuery<T>(other, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
      const otherDevice = await mutate<{ device_id: string }>({
        kind: 'radio.add_tcp',
        host: '127.0.0.1',
        port: alternate.port,
        command_id: 'other',
      });
      await mutate({
        kind: 'radio.connect',
        device_id: otherDevice.device_id,
        command_id: 'connect-other',
      });
      await expect(restore(reset, 'claimed')).rejects.toMatchObject({ code: 'conflict' });
      expect(fixture.commands).not.toContain(24);
      await second.close();
      second = undefined;
      fixture.loseNextIdentityReceipt();
      await expect(restore(reset, 'recover')).rejects.toMatchObject({
        code: expect.stringMatching(/outcome_unknown|unavailable/),
      });
      expect(fixture.commands.filter((c) => c === 24)).toHaveLength(1);
      await station.close();
      station = await open();
      expect(await connect('reidentify')).toMatchObject({ radio_id: source });
      expect(await restore(reset, 'recover')).toEqual({
        device_id,
        radio_id: source,
        verified: true,
      });
      expect(fixture.commands.filter((c) => c === 24)).toHaveLength(1);
      const db = await readFile(join(profile, 'station.sqlite'));
      expect(db.includes(raw)).toBe(false);
    } finally {
      await second?.close();
      await station?.close();
      await alternate.close();
      await fixture.close();
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  },
  60000,
);
