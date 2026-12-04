import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';

import type * as LevelModule from 'classic-level';
import { Effect } from 'effect';

import { isMeshcordProfileStorageKey } from '../shared/meshcordProfile';
import { joinUnderRoot } from '../shared/pathUnderRoot';

const acceptedOrigins = ['file://', 'mesh-client://renderer'];
const isDataFile = (name: string) =>
  name === 'CURRENT' || /^MANIFEST-[0-9]+$/.test(name) || /^[0-9]+\.(log|ldb|sst)$/.test(name);

async function manifest(directory: string) {
  const snapshot: (readonly [string, number, number])[] = [];
  for (const name of (await readdir(directory)).filter(isDataFile).sort()) {
    const info = await lstat(joinUnderRoot(directory, name));
    if (!info.isFile()) throw new Error('invalid cascadia local storage file');
    snapshot.push([name, info.size, info.mtimeMs]);
  }
  return snapshot;
}

// Chromium prefixes each DOM string with 0 (UTF-16LE) or 1 (Latin-1).
function decodeDomString(bytes: Buffer) {
  const format = bytes[0];
  if (format === 1) return bytes.subarray(1).toString('latin1');
  if (format === 0 && bytes.length % 2 === 1) return bytes.subarray(1).toString('utf16le');
  return null;
}

async function readSnapshot(source: string, scratch: string, acceptKey: (key: string) => boolean) {
  const before = await manifest(source);
  for (const [name] of before)
    await copyFile(joinUnderRoot(source, name), joinUnderRoot(scratch, name));
  if (JSON.stringify(before) !== JSON.stringify(await manifest(source))) {
    throw new Error('close mesh client cascadia before importing its profile');
  }
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const staged = resources
    ? join(resources, 'station', 'node_modules', 'classic-level')
    : undefined;
  const { ClassicLevel } =
    staged && existsSync(join(staged, 'package.json'))
      ? (createRequire(join(staged, 'package.json'))(staged) as typeof LevelModule)
      : await import('classic-level');
  const database = new ClassicLevel<Buffer, Buffer>(scratch, {
    keyEncoding: 'buffer',
    valueEncoding: 'buffer',
    createIfMissing: false,
  });
  try {
    await database.open();
    const selected = new Map<string, string>();
    for (const origin of acceptedOrigins) {
      const prefix = Buffer.from('_' + origin + '\0');
      const limit = Buffer.from('_' + origin + '\x01');
      for await (const [key, value] of database.iterator({ gte: prefix, lt: limit })) {
        const name = decodeDomString(key.subarray(prefix.length));
        if (!name || !acceptKey(name)) continue;
        const decoded = decodeDomString(value);
        if (decoded === null) throw new Error('unreadable cascadia board or draft value');
        selected.set(name, decoded);
      }
    }
    return Array.from(selected.entries());
  } finally {
    await database.close();
  }
}

export const readMeshcordProfileStorage = Effect.fn('Profile.readLocalStorage')(function* (
  profile: string,
  acceptKey: (key: string) => boolean = isMeshcordProfileStorageKey,
  scratchRoot: string = os.tmpdir(),
) {
  const directory = joinUnderRoot(profile, 'Local Storage', 'leveldb');
  const present = yield* Effect.tryPromise(() =>
    lstat(directory).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
      throw error;
    }),
  );
  if (!present) return [];
  const parent = yield* Effect.tryPromise(() => lstat(joinUnderRoot(profile, 'Local Storage')));
  if (!parent.isDirectory())
    return yield* Effect.fail(new Error('invalid local storage directory'));
  if (!present.isDirectory())
    return yield* Effect.fail(new Error('invalid local storage directory'));
  return yield* Effect.acquireUseRelease(
    Effect.tryPromise(() => mkdtemp(joinUnderRoot(scratchRoot, 'meshcord-profile-'))),
    (scratch) =>
      Effect.tryPromise({
        try: () => readSnapshot(directory, scratch, acceptKey),
        catch: (cause) =>
          cause instanceof Error ? cause : new Error('unable to read cascadia local storage'),
      }),
    (scratch) =>
      Effect.promise(() =>
        rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }),
      ),
  );
});
