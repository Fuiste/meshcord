import type { BigIntStats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { checkPrivateFile, openPrivateFile, privateDirectory } from './localPermissions';

const same = (a: BigIntStats, b: BigIntStats) => a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
async function canonicalIdentity(directory: string) {
  return lstat(await realpath(directory), { bigint: true });
}

export async function exportWifi(file: string, read: () => Promise<string>) {
  const destination = resolve(file),
    directory = dirname(destination);
  await privateDirectory(directory, true, 'plain');
  const anchor = await lstat(directory, { bigint: true });
  if (!anchor.isDirectory() || !same(anchor, await canonicalIdentity(directory)))
    throw new Error('select an owner-only directory without a symlink or junction');
  // Keep the create-new handle for the entire operation. Never reopen a returned pathname to write.
  const handle = await openPrivateFile(destination);
  try {
    const opened = await handle.stat({ bigint: true });
    async function checkBinding() {
      const parent = await lstat(directory, { bigint: true }),
        file = await lstat(destination, { bigint: true });
      if (
        !parent.isDirectory() ||
        !file.isFile() ||
        !same(anchor, parent) ||
        !same(opened, file) ||
        !same(anchor, await canonicalIdentity(directory))
      )
        throw new Error('the private destination changed');
      await checkPrivateFile(destination, 'plain');
    }
    await checkBinding();
    const bytes = Buffer.from(await read(), 'utf8');
    try {
      await checkBinding();
      await handle.writeFile(bytes);
      await handle.sync();
      await checkBinding();
    } finally {
      bytes.fill(0);
    }
    return { saved: true };
  } catch (cause) {
    // Wipe only the file we created. Its pathname may now belong to a different file.
    await handle.truncate(0);
    throw cause;
  } finally {
    await handle.close();
  }
}
