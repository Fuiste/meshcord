import { createHash } from 'node:crypto';
import { open, stat, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

export function scopeRecovery(profileDirectory: string) {
  const path = (radio: string) => {
    if (!/^[a-f0-9]{64}$/.test(radio)) throw Error('invalid radio identity');
    return join(
      dirname(profileDirectory),
      '.meshcord-radio-claims',
      createHash('sha256').update(radio).digest('hex') + '.restore-scope',
    );
  };
  return {
    async pending(radio: string) {
      try {
        return (await stat(path(radio))).isFile();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    },
    async mark(radio: string, active: boolean) {
      if (!active) {
        await unlink(path(radio));
        return;
      }
      const file = await open(path(radio), 'wx', 0o600);
      try {
        await file.sync();
      } finally {
        await file.close();
      }
    },
  };
}

export function companionScope(
  link: MeshcoreLink,
  version: number,
  mark?: (active: boolean) => Promise<void>,
) {
  const set = (scope?: string) =>
    link.request(
      scope === 'unscoped'
        ? Buffer.from([54, 1])
        : scope
          ? Buffer.concat([
              Buffer.from([54, 0]),
              createHash('sha256').update(scope).digest().subarray(0, 16),
            ])
          : Buffer.from([54, 0]),
      (code) => code === 0,
      true,
    );
  const restore = async () => {
    await set();
    await mark?.(false);
  };
  const restoreAfterSend = async () => {
    try {
      await restore();
    } catch {
      const error = new MeshcoreCompanionError({
        code: 'unknown',
        message: 'channel scope restore was not confirmed; reconnect the companion',
      });
      link.close(error);
      throw error;
    }
  };
  return {
    restore: () => link.serialize(restore),
    // The caller holds the companion command lane for the entire switch, send and restore.
    async sending(scope: string | undefined, send: () => Promise<void>) {
      if (scope === undefined) return send();
      if (version < (scope === 'unscoped' ? 12 : 8))
        throw new MeshcoreCompanionError({
          code: 'rejected',
          message: 'firmware does not support this channel scope',
        });
      await mark?.(true);
      try {
        await set(scope);
      } catch (error) {
        if (error instanceof MeshcoreCompanionError && error.code === 'rejected')
          await mark?.(false);
        throw error;
      }
      try {
        await send();
      } finally {
        await restoreAfterSend();
      }
    },
  };
}
