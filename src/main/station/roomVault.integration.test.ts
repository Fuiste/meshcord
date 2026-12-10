import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';
import { checkCredentialFileAcl } from './fixtures/credentialFileAcl';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import { exportStationProfile } from './profileExport';
import { roomClientCredential } from './roomClientCredentials';
import { roomVault } from './roomVault';
import { windowsSecretStorage } from './windowsSecretStorage';

it.skipIf(process.platform !== 'win32')(
  'seals an opted-in room, rejoins only on its pinned radio and forgets it outside the exported database',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-room-save-')),
      profile = join(root, 'field'),
      worker = join(root, 'worker.cjs');
    vi.stubEnv('MESHCORD_CLIENT_HOME', join(root, 'client'));
    const fixture = await startMeshcoreRadio();
    let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
    const post = <T>(cmd: unknown) =>
      stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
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
        command_id: 'add',
        host: '127.0.0.1',
        port: fixture.port,
      });
      const connect = (id: string) =>
        post<{ radio_id: string }>({
          kind: 'radio.connect',
          command_id: id,
          device_id: device.device_id,
        });
      const { radio_id } = await connect('connect'),
        roomPath = '/v1/rooms?radio=' + radio_id;
      const rooms = () =>
        stationQuery<{
          hosts: { peer_key: string; remembered: boolean }[];
          memberships: { peer_key: string; role: string }[];
        }>(profile, roomPath);
      const { hosts } = await rooms(),
        peer_key = hosts[0].peer_key;
      const target = { radio_id, peer_key, command_id: 'remember' };
      const password = Buffer.from('fixture-writer');
      await stationQuery(profile, '/v1/rooms/credentials', {
        method: 'POST',
        body: JSON.stringify({ ...target, password: password.toString() }),
      });
      await post({ ...target, kind: 'room.login', credential_mode: 'remember' });
      await vi.waitFor(
        async () => {
          expect(await stationQuery(profile, '/v1/rooms/operations/remember')).toMatchObject({
            state: 'complete',
          });
        },
        { timeout: 15000 },
      );
      expect((await rooms()).hosts[0].remembered).toBe(true);
      const dir = join(profile, 'room-credentials'),
        files = await readdir(dir);
      expect(files).toHaveLength(1);
      await checkCredentialFileAcl(join(dir, files[0]));
      expect((await readFile(join(dir, files[0]))).includes(password)).toBe(false);
      const backup = join(root, 'backup.sqlite');
      await exportStationProfile(profile, backup);
      expect((await readFile(backup)).includes(password)).toBe(false);
      const vault = roomVault(profile),
        clear = await vault.read(radio_id, peer_key);
      expect(clear.equals(password)).toBe(true);
      clear.fill(0);
      await station.close();
      station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
      expect((await rooms()).memberships).toEqual([]);
      await connect('reconnect');
      await vi.waitFor(
        async () => {
          expect((await rooms()).memberships).toMatchObject([{ peer_key, role: 'readwrite' }]);
        },
        { timeout: 15000 },
      );
      const count = fixture.commands.filter((code) => code === 26).length;
      await connect('again');
      expect(fixture.commands.filter((code) => code === 26)).toHaveLength(count);
      const locked = {
        ...windowsSecretStorage,
        protect: () => Promise.reject(new Error('vault locked')),
      };
      await expect(
        roomClientCredential(
          'field',
          profile,
          radio_id,
          peer_key,
          { kind: 'migrate' },
          undefined,
          locked,
        ),
      ).rejects.toThrow('vault locked');
      expect((await rooms()).hosts[0].remembered).toBe(true);
      expect(
        await roomClientCredential('field', profile, radio_id, peer_key, { kind: 'migrate' }),
      ).toMatchObject({ saved: true });
      expect((await rooms()).hosts[0].remembered).toBe(false);
      expect(
        await roomClientCredential('field', profile, radio_id, peer_key, { kind: 'status' }),
      ).toEqual({ saved: true });
      await post({ kind: 'room.forget', radio_id, peer_key, command_id: 'forget' });
      await vi.waitFor(
        async () => {
          expect(await stationQuery(profile, '/v1/rooms/operations/forget')).toMatchObject({
            state: 'complete',
          });
        },
        { timeout: 10000 },
      );
      expect(await readdir(dir)).toEqual([]);
      expect((await rooms()).memberships).toHaveLength(1);
      await post({ kind: 'radio.disconnect', radio_id, command_id: 'off' });
      await connect('again-after-forget');
      expect((await rooms()).memberships).toEqual([]);
      expect(fixture.commands.filter((code) => code === 26)).toHaveLength(count);
      expect(
        await roomClientCredential('field', profile, radio_id, peer_key, { kind: 'saved' }),
      ).toMatchObject({ saved: true, role: 'readwrite' });
      const login = {
        kind: 'remember' as const,
        command_id: 'cli:user-login',
        password: password.toString(),
      };
      expect(await roomClientCredential('field', profile, radio_id, peer_key, login)).toMatchObject(
        { saved: true, role: 'readwrite' },
      );
      await expect(
        roomClientCredential('field', profile, radio_id, peer_key, {
          ...login,
          password: 'different',
        }),
      ).rejects.toThrow('earlier login receipt');
      expect((await rooms()).hosts[0].remembered).toBe(false);
      expect(
        await roomClientCredential('field', profile, radio_id, peer_key, { kind: 'forget' }),
      ).toEqual({ saved: false });
      await station.close();
      station = undefined;
      expect((await readFile(join(profile, 'station.sqlite'))).includes(password)).toBe(false);
    } finally {
      await station?.close();
      await fixture.close();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    }
  },
  60000,
);
