import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, toNamespacedPath } from 'node:path';

import { StationFailure } from './failure';
import { type SecretStorage, windowsSecretStorage } from './windowsSecretStorage';

const key = /^[a-f0-9]{64}$/;
export function roomVault(
  profileDirectory: string,
  storage: SecretStorage = windowsSecretStorage,
  owner: 'station' | 'client' = 'station',
) {
  const root = toNamespacedPath(join(profileDirectory, 'room-credentials'));
  function address(radio: string, host: string) {
    if (!key.test(radio) || !key.test(host))
      throw new StationFailure({ code: 'invalid_input', message: 'invalid room identity' });
    const name = radio + '-' + host + '.dpapi';
    const context = createHash('sha256')
      .update(
        JSON.stringify([
          owner === 'station' ? 'meshcord-room-v1' : 'meshcord-client-room-v1',
          basename(profileDirectory),
          radio,
          host,
        ]),
      )
      .digest('hex');
    return { file: join(root, name), context };
  }
  async function list(radio: string) {
    if (!key.test(radio)) return [];
    const info = await lstat(root).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return [];
    if (!info.isDirectory()) throw new Error('invalid room credential folder');
    const entries = await readdir(root, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.startsWith(radio + '-') && e.name.endsWith('.dpapi'))
      .map((e) => e.name.slice(65, -6))
      .filter((s) => key.test(s))
      .sort();
  }
  async function save(radio: string, host: string, password: Buffer, replace = true) {
    const { file, context } = address(radio, host);
    if (password.length > 15 || password.includes(0))
      throw new Error('room password must fit 15 utf-8 bytes');
    const sealed = await storage.protect('seal', context, password);
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await storage.privateDirectory(root, true, 'plain');
      await writeFile(temp, sealed, { flag: 'wx', mode: 0o600, flush: true });
      await storage.checkPrivateFile(temp, 'plain');
      if (replace) await rename(temp, file);
      else {
        try {
          await link(temp, file);
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
        }
      }
    } finally {
      sealed.fill(0);
      await rm(temp, { force: true });
    }
  }
  async function sealedPassword(radio: string, host: string) {
    const { file, context } = address(radio, host);
    await storage.privateDirectory(root, false, 'plain');
    const info = await lstat(file);
    if (!info.isFile() || info.size < 1 || info.size > 8192)
      throw new Error('invalid saved room credential');
    await storage.checkPrivateFile(file, 'plain');
    return { sealed: await readFile(file), context };
  }
  async function readVersioned(radio: string, host: string) {
    const { sealed, context } = await sealedPassword(radio, host);
    try {
      const password = await storage.protect('open', context, sealed);
      if (password.length > 15 || password.includes(0)) {
        password.fill(0);
        throw new Error('invalid saved room password');
      }
      return { password, version: createHash('sha256').update(sealed).digest('hex') };
    } finally {
      sealed.fill(0);
    }
  }
  async function read(radio: string, host: string) {
    return (await readVersioned(radio, host)).password;
  }
  async function forget(radio: string, host: string, expectedVersion?: string) {
    const { file } = address(radio, host);
    if ((await list(radio)).includes(host)) {
      if (expectedVersion !== undefined) {
        const { sealed } = await sealedPassword(radio, host);
        const version = createHash('sha256').update(sealed).digest('hex');
        sealed.fill(0);
        if (version !== expectedVersion)
          throw new StationFailure({
            code: 'conflict',
            message: 'station credential changed during migration; it was kept',
          });
      }
      await storage.privateDirectory(root, false);
      await rm(file, { force: true });
    }
  }
  return { list, save, read, readVersioned, forget };
}
export type RoomVault = ReturnType<typeof roomVault>;
