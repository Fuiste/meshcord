import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { Schema } from 'effect';

import { checkPrivateFile, privateDirectory } from './localPermissions';

export const stationHostname = 'station.meshcord.local';
export const endpointFilename = 'endpoint.json';
export const generationPattern = /^[a-f0-9]{32}$/;
const decodeDescriptor = Schema.decodeUnknownSync(
  Schema.Struct({
    version: Schema.Literal(1),
    generation: Schema.String,
    secret: Schema.String,
    certificate: Schema.String,
  }),
);
export type LocalDescriptor = ReturnType<typeof decodeDescriptor>;

export function runtimeDirectory(profile: string): string {
  if (!isAbsolute(profile) || (process.platform === 'win32' && profile.startsWith('\\\\'))) {
    throw new Error('Station profiles require a local absolute directory');
  }
  return join(resolve(profile), 'station-local');
}

export function pipeName(generation: string): string {
  if (!generationPattern.test(generation)) throw new Error('Invalid station generation');
  return 'meshcord-' + generation;
}

export function localSocketPath(directory: string, generation: string): string {
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + pipeName(generation);
  const path = join(directory, 'station.sock');
  if (Buffer.byteLength(path) <= 100) return path;
  // sockaddr_un has a short platform-specific limit (104 bytes on macOS).
  const digest = createHash('sha256').update(directory).digest('hex').slice(0, 32);
  if (!process.getuid) throw new Error('User identity unavailable for station socket');
  return join('/tmp', 'meshcord-' + String(process.getuid()), digest + '.sock');
}

const inspectedDirectories = new Map<string, string>();

export async function readLocalDescriptor(directory: string): Promise<LocalDescriptor> {
  // Avoid spawning a permissions probe for every GUI query within one generation.
  // Replacing the discovery file or its directory invalidates the cached check.
  const dir = await lstat(directory);
  if (!dir.isDirectory()) throw new Error('Invalid station discovery directory');
  const path = join(directory, endpointFilename);
  const entry = await lstat(path);
  if (!entry.isFile() || entry.size > 16 * 1024)
    throw new Error('Invalid station discovery record');
  const fingerprint = [dir.dev, dir.ino, dir.ctimeMs, entry.dev, entry.ino, entry.ctimeMs].join(
    '/',
  );
  if (inspectedDirectories.get(directory) !== fingerprint) {
    await privateDirectory(directory, false);
    await checkPrivateFile(path);
    if (inspectedDirectories.size >= 32) inspectedDirectories.clear();
    inspectedDirectories.set(directory, fingerprint);
  }
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.size > 16 * 1024 ||
      stat.ino !== entry.ino ||
      stat.dev !== entry.dev
    ) {
      throw new Error('Station discovery record changed');
    }
    const serialized = await handle.readFile('utf8');
    let record: LocalDescriptor;
    try {
      record = decodeDescriptor(JSON.parse(serialized));
    } catch {
      // Schema and syntax errors can contain excerpts of the discovered bearer credential.
      throw new Error('Invalid station discovery record');
    }
    if (!generationPattern.test(record.generation) || !/^[a-f0-9]{64}$/.test(record.secret)) {
      throw new Error('Invalid station discovery credentials');
    }
    return record;
  } finally {
    await handle.close();
  }
}
