import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, toNamespacedPath } from 'node:path';

import type { RepeaterCredentialRole } from '../../shared/stationRepeater';
import { checkPrivateFile, privateDirectory } from './localPermissions';
import { validProfileName } from './profile';
import { protectUserSecret } from './roomVault';

const key = /^[a-f0-9]{64}$/;
const roles = ['admin', 'guest'] as const;

export function validateRepeaterKeys(radio: string, peer: string) {
  if (typeof radio !== 'string' || typeof peer !== 'string' || !key.test(radio) || !key.test(peer))
    throw new Error('invalid repeater identity');
}

function checkPassword(password: Buffer) {
  if (!password.length || password.length > 15 || password.includes(0))
    throw new Error('a saved repeater password must fit 1–15 utf-8 bytes');
}

export function repeaterClientVault(profile: string) {
  if (typeof profile !== 'string' || !validProfileName(profile))
    throw new Error('invalid station profile name');
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const client = process.env.MESHCORD_CLIENT_HOME || join(local, 'meshcord', 'clients', 'default');
  if (!isAbsolute(client)) throw new Error('client home must be an absolute path');
  // The two full public keys can put even a local credential file past Win32 MAX_PATH.
  const root = toNamespacedPath(join(client, 'profiles', profile, 'repeater-credentials'));

  function address(radio: string, peer: string, role: RepeaterCredentialRole) {
    validateRepeaterKeys(radio, peer);
    if (!roles.includes(role)) throw new Error('invalid repeater credential role');
    const directory = join(root, role);
    return {
      directory,
      file: join(directory, radio + '-' + peer + '.dpapi'),
      context: createHash('sha256')
        .update(JSON.stringify(['meshcord-repeater-v1', profile, radio, peer, role]))
        .digest('hex'),
    };
  }

  async function exists(file: string) {
    const info = await lstat(file).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return false;
    if (!info.isFile() || info.size < 1 || info.size > 8192)
      throw new Error('invalid saved repeater credential');
    await privateDirectory(dirname(file), false, 'plain');
    await checkPrivateFile(file, 'plain');
    return true;
  }

  return {
    async roles(radio: string, peer: string) {
      const found: RepeaterCredentialRole[] = [];
      for (const role of roles) {
        if (await exists(address(radio, peer, role).file)) found.push(role);
      }
      return found;
    },
    async read(radio: string, peer: string, role: RepeaterCredentialRole) {
      const { file, context } = address(radio, peer, role);
      if (!(await exists(file))) throw new Error('no password saved for this repeater role');
      const sealed = await readFile(file);
      try {
        const clear = await protectUserSecret('open', context, sealed);
        try {
          checkPassword(clear);
          return clear;
        } catch (error) {
          clear.fill(0);
          throw error;
        }
      } finally {
        sealed.fill(0);
      }
    },
    async save(radio: string, peer: string, role: RepeaterCredentialRole, password: Buffer) {
      const { directory, file, context } = address(radio, peer, role);
      checkPassword(password);
      await privateDirectory(directory, true, 'plain');
      const sealed = await protectUserSecret('seal', context, password);
      const temp = join(directory, randomUUID() + '.tmp');
      try {
        await writeFile(temp, sealed, { flag: 'wx', mode: 0o600 });
        await checkPrivateFile(temp, 'plain');
        await rename(temp, file);
      } finally {
        sealed.fill(0);
        await rm(temp, { force: true });
      }
    },
    async forget(radio: string, peer: string, role: RepeaterCredentialRole) {
      const { file } = address(radio, peer, role);
      if (await exists(file)) await rm(file, { force: true });
    },
  };
}
