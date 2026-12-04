import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { getPath7za } from 'app-builder-lib/out/toolsets/7zip.js';

const setup = process.argv[2] && resolve(process.argv[2]);
if (!setup || extname(setup).toLowerCase() !== '.exe' || !(await stat(setup)).isFile())
  throw new Error('pass the path to the windows preview installer');
const directory = await mkdtemp(join(tmpdir(), 'meshcord-installer-'));
const run = promisify(execFile);
try {
  const verifier = await getPath7za();
  // NSIS wraps the packed application archive in an executable header and installer trailer.
  // Read the archive without running the installer or changing the user's desktop registrations.
  const unpack = await run(verifier, ['x', '-y', '-bso0', '-bsp0', '-o' + directory, setup], {
    windowsHide: true,
  }).catch((error) => {
    if (error.code !== 1) throw error;
    return { stdout: error.stdout, stderr: error.stderr };
  });
  assert.ok((await stat(join(directory, 'resources', 'app.asar'))).size > 0, unpack.stderr);
  const smoke = await run(
    process.execPath,
    [resolve('scripts/check-station-package.mjs'), directory],
    { windowsHide: true, timeout: 120000 },
  ).catch((error) => {
    process.stderr.write(String(error.stdout ?? '') + String(error.stderr ?? ''));
    throw new Error('extracted installer smoke failed', { cause: error });
  });
  process.stdout.write(smoke.stdout);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(setup)) hash.update(chunk);
  console.log('installer sha256', hash.digest('hex'));
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}
