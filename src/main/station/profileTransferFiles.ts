import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import { privateDirectory } from './localPermissions';

export const maxProfileBytes = 4 * 1024 ** 3;
export const profileDeadlineMs = 10 * 60_000;
export type ProfileFileWorker = (
  action: 'preview' | 'export',
  source: string,
  destination: string,
  signal?: AbortSignal,
) => Promise<unknown>;

export function profileWorker(node: string, stationEntry: string): ProfileFileWorker {
  const worker = join(dirname(stationEntry), 'station-profile-worker.cjs');
  return async (action, source, destination, signal) => {
    const { stdout } = await promisify(execFile)(node, [worker, action, source, destination], {
      signal,
      windowsHide: true,
      timeout: profileDeadlineMs,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    });
    return JSON.parse(stdout) as unknown;
  };
}

export async function withTransferDirectory<A>(
  parent: string,
  work: (directory: string) => Promise<A>,
) {
  const root = resolve(parent);
  const scratch = join(root, '.meshcord-transfer-' + randomUUID());
  await privateDirectory(scratch, true, 'plain');
  try {
    return await work(scratch);
  } finally {
    if (scratch.startsWith(root.endsWith(sep) ? root : root + sep))
      await rm(scratch, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 });
  }
}
