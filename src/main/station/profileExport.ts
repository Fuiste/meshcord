import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, open, rmdir, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

import type { ProfileExport } from '../../shared/stationMigration';
import { privateDirectory } from './localPermissions';
import { stripIncompleteImports } from './profilePublication';

export async function exportStationProfile(
  targetProfileDirectory: string,
  newFilename: string,
): Promise<ProfileExport> {
  const destination = resolve(newFilename);
  const scratch = join(dirname(destination), '.meshcord-export-' + randomUUID());
  const temp = join(scratch, 'snapshot.sqlite');
  const source = new DatabaseSync(join(targetProfileDirectory, 'station.sqlite'), {
    readOnly: true,
    allowExtension: false,
  });
  try {
    await privateDirectory(scratch, true);
    try {
      const file = await open(temp, 'wx', 0o600);
      await file.close();
      await backup(source, temp);
      const check = new DatabaseSync(temp, { allowExtension: false });
      try {
        // Keep the portable artifact self-contained even when its source is live in WAL mode.
        check.exec('PRAGMA journal_mode=DELETE');
        stripIncompleteImports(check);
        if (check.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
          throw new Error('exported SQLite snapshot failed verification');
      } finally {
        check.close();
      }
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(temp)) hash.update(chunk as Buffer);
      const { size } = await stat(temp);
      // Atomic and exclusive even when another export selects the same destination concurrently.
      await link(temp, destination);
      return { bytes: size, sha256: hash.digest('hex') };
    } finally {
      try {
        await unlink(temp).catch((error: unknown) => {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
        });
      } finally {
        await rmdir(scratch);
      }
    }
  } finally {
    source.close();
  }
}
