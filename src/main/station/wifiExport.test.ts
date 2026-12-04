import { mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { privateDirectory } from './localPermissions';
import { exportWifi } from './wifiExport';

it('rejects a junction and detects a replacement while the radio is replying', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-private-wifi-'));
  try {
    const protectedDir = join(root, 'operator'),
      alias = join(root, 'alias'),
      moved = join(root, 'moved');
    await privateDirectory(protectedDir, true);
    await symlink(protectedDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
    let reads = 0;
    await expect(
      exportWifi(join(alias, 'value'), () => {
        reads++;
        return Promise.resolve('synthetic');
      }),
    ).rejects.toThrow();
    expect(reads).toBe(0);
    const path = join(protectedDir, 'value');
    await expect(
      exportWifi(path, async () => {
        await rename(path, moved);
        await writeFile(path, 'unrelated-file');
        return Promise.resolve('synthetic');
      }),
    ).rejects.toThrow();
    expect(await readFile(path, 'utf8')).toBe('unrelated-file');
    expect(await readFile(moved, 'utf8')).toBe('');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
