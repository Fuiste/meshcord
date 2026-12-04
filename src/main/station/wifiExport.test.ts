import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { privateDirectory } from './localPermissions';
import { exportWifi } from './wifiExport';

it.runIf(process.platform === 'win32')(
  'accepts an ntfs short path to the same private export directory',
  async (ctx) => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord short name fixture '));
    try {
      const long = await realpath(root);
      const { stdout } = await promisify(execFile)(
        join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          [
            '$files = New-Object -ComObject Scripting.FileSystemObject',
            '$folder = $files.GetFolder($env:MESHCORD_FIXTURE)',
            '$folder.ShortPath',
          ].join('\n'),
        ],
        { env: { ...process.env, MESHCORD_FIXTURE: long }, windowsHide: true },
      );
      const short = stdout.trim();
      ctx.skip(relative(long, short) === '', 'volume has no ntfs short names');
      const file = join('private', 'credential');
      await expect(
        exportWifi(join(short, file), () => Promise.resolve('synthetic')),
      ).resolves.toEqual({ saved: true });
      expect(await readFile(join(long, file), 'utf8')).toBe('synthetic');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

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
    await privateDirectory(join(protectedDir, 'nested'), true);
    await expect(
      exportWifi(join(alias, 'nested', 'value'), () => {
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

it('rejects an ancestor replaced by a link even when it still points to the opened file', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'meshcord-wifi-parent-')));
  try {
    const base = join(root, 'base');
    const moved = join(root, 'moved');
    const held = join(root, 'held');
    const file = join('private', 'credential');
    await privateDirectory(base, true);
    await expect(
      exportWifi(join(base, file), async () => {
        // Windows permits moving the open file, but refuses to move a directory containing it.
        await rename(join(base, file), held);
        await rename(base, moved);
        await symlink(moved, base, process.platform === 'win32' ? 'junction' : 'dir');
        await rename(held, join(moved, file));
        return 'synthetic';
      }),
    ).rejects.toThrow();
    expect(await readFile(join(moved, file), 'utf8')).toBe('');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
