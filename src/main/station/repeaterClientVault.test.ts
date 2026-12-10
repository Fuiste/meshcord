import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { stationQuery } from './clientApi';
import { checkCredentialFileAcl } from './fixtures/credentialFileAcl';
import { loginWithRepeaterCredential } from './repeaterClientLogin';
import { repeaterClientVault } from './repeaterClientVault';

vi.mock('./clientApi', () => ({ stationQuery: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

const radio = '12'.repeat(32);
const peer = 'ab'.repeat(32);

it('rejects invalid vault scopes before accessing a station or opening a saved password', async () => {
  expect(() => repeaterClientVault('../default')).toThrow('invalid station profile');
  const vault = repeaterClientVault('default');
  await expect(vault.roles(radio.slice(0, 8), peer)).rejects.toThrow('invalid repeater identity');
  await expect(vault.forget(radio, peer, '../admin' as 'admin')).rejects.toThrow(
    'invalid repeater credential role',
  );
  await expect(
    loginWithRepeaterCredential('default', 'unused', radio, peer, {
      mode: 'remember',
      password: 'é'.repeat(9),
    }),
  ).rejects.toThrow('utf-8 bytes');
  expect(stationQuery).not.toHaveBeenCalled();
});

it('requires its own fresh completed receipt before remembering a credential', async () => {
  vi.mocked(stationQuery).mockResolvedValueOnce({ ready: true }).mockResolvedValueOnce({
    operation_id: 'a-past-successful-login',
  });
  await expect(
    loginWithRepeaterCredential('default', 'unused', radio, peer, {
      mode: 'remember',
      password: 'example',
    }),
  ).rejects.toThrow('unexpected repeater login receipt');
  expect(stationQuery).toHaveBeenCalledTimes(2);
});

it.skipIf(process.platform !== 'win32')(
  'keeps both role slots private, separate and bound to the profile, radio and peer',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-client-secrets-'));
    vi.stubEnv('MESHCORD_CLIENT_HOME', root);
    const profile = 't'.repeat(64);
    const vault = repeaterClientVault(profile);
    const admin = Buffer.from('fixture-admin');
    const guest = Buffer.from('fixture-guest');
    const dir = join(root, 'profiles', profile, 'repeater-credentials');
    const name = radio + '-' + peer + '.dpapi';
    try {
      await vault.save(radio, peer, 'admin', admin);
      await checkCredentialFileAcl(join(dir, 'admin', name));
      await vault.save(radio, peer, 'guest', guest);
      expect(await vault.roles(radio, peer)).toEqual(['admin', 'guest']);
      expect(await vault.roles(peer, radio)).toEqual([]);
      expect(await repeaterClientVault('another').roles(radio, peer)).toEqual([]);
      expect((await readFile(join(dir, 'admin', name))).includes(admin)).toBe(false);
      const opened = await vault.read(radio, peer, 'guest');
      try {
        expect(opened.equals(guest)).toBe(true);
      } finally {
        opened.fill(0);
      }
      await copyFile(join(dir, 'admin', name), join(dir, 'guest', name));
      await expect(vault.read(radio, peer, 'guest')).rejects.toThrow('recover the saved secret');
      await vault.forget(radio, peer, 'guest');
      expect(await vault.roles(radio, peer)).toEqual(['admin']);
      await vault.forget(radio, peer, 'guest');
    } finally {
      admin.fill(0);
      guest.fill(0);
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
