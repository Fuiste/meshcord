import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { getPath7za } from 'app-builder-lib/out/toolsets/7zip.js';

const run = promisify(execFile);
const product = JSON.parse(
  await readFile(new URL('../resources/station/product.json', import.meta.url), 'utf8'),
);
const output = resolve('release', process.env.MESHCORD_PACKAGE_DIRECTORY ?? 'station');
const source = join(output, 'win-unpacked/resources/station');
const archiveName = 'meshcord-cli-' + product.version + '-win-x64.zip';
const staging = await mkdtemp(join(output, '.cli-package-'));
const extracted = await mkdtemp(join(tmpdir(), 'meshcord cli verification '));
const options = { windowsHide: true, timeout: 120000 };

async function digest(file) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}

async function inventory(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path.slice(root.length + 1), await digest(path)];
      }),
  ).then((rows) => rows.sort(([a], [b]) => a.localeCompare(b)));
}

try {
  const archive = join(staging, archiveName);
  const sevenZip = await getPath7za();
  await run(sevenZip, ['a', '-tzip', '-mx=6', '-bso0', '-bsp0', archive, '.'], {
    ...options,
    cwd: source,
  });
  await run(sevenZip, ['x', '-y', '-bso0', '-bsp0', '-o' + extracted, archive], options);
  assert.deepEqual(
    await inventory(extracted),
    await inventory(source),
    'portable cli differs from the tested installer payload',
  );
  const { stdout } = await run('cmd.exe', ['/d', '/c', 'meshcord.cmd --help'], {
    ...options,
    cwd: extracted,
    env: { ...process.env, MESHCORD_STATION_HOME: join(staging, 'test-profile') },
  });
  assert.match(stdout, /meshcord serve/);
  assert.match(stdout, /meshcord chat/);
  const sha256 = await digest(archive);
  await rename(archive, join(output, archiveName));
  process.stdout.write(archiveName + ' sha256 ' + sha256 + '\n');
} finally {
  await Promise.all(
    [staging, extracted].map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
    ),
  );
}
