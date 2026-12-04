import { realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname } from 'node:path';

export async function removeFixture(directory, prefix) {
  const resolved = await realpath(directory);
  if (dirname(resolved) !== (await realpath(tmpdir())) || !basename(resolved).startsWith(prefix))
    throw Error('invalid fixture root');
  await rm(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
