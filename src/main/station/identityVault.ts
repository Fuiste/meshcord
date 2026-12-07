import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { StationFailure } from './failure';
import { privateDirectory } from './localPermissions';
import { publicFromMeshcoreIdentity } from './meshcoreIdentity';
import { protectUserSecret } from './windowsSecretStorage';

/** The station returns archive metadata only. The operating system seals the expanded private key. */
export function identityVault(profile: string) {
  const root = join(profile, 'radio-identities');
  const pathFor = (radio: string) => {
    if (!/^[a-f0-9]{64}$/.test(radio))
      throw new StationFailure({ code: 'invalid_input', message: 'invalid backup identity' });
    return join(root, radio + '.dpapi');
  };
  const context = (radio: string) =>
    createHash('sha256')
      .update(JSON.stringify(['meshcord-identity-v1', basename(profile), radio]))
      .digest('hex');
  async function list() {
    const info = await lstat(root).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    const archives: { radio_id: string; saved_at: number }[] = [];
    if (info) {
      await privateDirectory(root, false);
      for (const f of await readdir(root, { withFileTypes: true })) {
        if (!f.isFile() || !/^[a-f0-9]{64}\.dpapi$/.test(f.name)) continue;
        const stat = await lstat(join(root, f.name));
        archives.push({ radio_id: f.name.slice(0, 64), saved_at: Math.trunc(stat.mtimeMs) });
      }
    }
    archives.sort((a, b) => b.saved_at - a.saved_at || a.radio_id.localeCompare(b.radio_id));
    return { scope: 'windows_user' as const, archives };
  }
  async function save(radio: string, key: Buffer) {
    if (publicFromMeshcoreIdentity(key) !== radio)
      throw new StationFailure({
        code: 'conflict',
        message: 'backup identity does not match the live companion',
      });
    const file = pathFor(radio),
      temp = file + '.' + randomUUID() + '.tmp';
    await privateDirectory(root, true);
    const sealed = await protectUserSecret('seal', context(radio), key);
    try {
      await writeFile(temp, sealed, { flag: 'wx', mode: 0o600 });
      await rename(temp, file);
    } finally {
      sealed.fill(0);
      await rm(temp, { force: true });
    }
  }
  async function read(radio: string) {
    const file = pathFor(radio);
    const stat = await lstat(file).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        throw new StationFailure({
          code: 'not_found',
          message: 'no saved identity for this radio',
        });
      throw error;
    });
    await privateDirectory(root, false);
    if (!stat.isFile() || stat.size < 1 || stat.size > 8192)
      throw new StationFailure({ code: 'invalid_input', message: 'invalid identity archive' });
    const bytes = await readFile(file);
    const key = await protectUserSecret('open', context(radio), bytes);
    try {
      if (publicFromMeshcoreIdentity(key) !== radio)
        throw new StationFailure({
          code: 'conflict',
          message: 'identity archive failed validation',
        });
      return key;
    } catch (error) {
      key.fill(0);
      throw error;
    } finally {
      bytes.fill(0);
    }
  }
  return { save, read, list };
}
