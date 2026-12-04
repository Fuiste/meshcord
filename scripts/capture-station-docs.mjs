import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { removeFixture } from './station-benchmark-directory.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [option, destination, ...extra] = process.argv.slice(2);
if (extra.length || (option !== undefined && (option !== '--output' || !destination))) {
  throw Error('usage: node scripts/capture-station-docs.mjs [--output <directory>]');
}
const output = destination ? resolve(destination) : join(root, 'docs', 'rebuild', 'assets');
const names = [
  'appearance',
  'boards',
  'broadcasts',
  'chat',
  'chat-details',
  'chat-attachments',
  'diagnostics',
  'incident',
  'map',
  'map-pack',
  'monitor',
  'network',
  'profile',
  'radio-settings',
  'rooms',
  'search',
  'spectrum',
].map((name) => 'station-' + name + '.png');
const results = await mkdtemp(join(tmpdir(), 'meshcord-docs-'));

try {
  execFileSync(process.execPath, [join(root, 'scripts', 'build-station-desktop.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      'e2e/station-workspace.spec.ts',
      '--workers=1',
      '--reporter=list',
      '--output',
      results,
    ],
    { cwd: root, stdio: 'inherit' },
  );

  const files = await readdir(results, { recursive: true, withFileTypes: true });
  const captures = names.map((name) => {
    const matching = files.filter((file) => file.isFile() && file.name === name);
    if (matching.length !== 1) throw Error('expected one fixture screenshot named ' + name);
    return { source: join(matching[0].parentPath, name), name };
  });
  await mkdir(output, { recursive: true });
  await Promise.all(captures.map(({ source, name }) => copyFile(source, join(output, name))));
  console.log('saved ' + captures.length + ' fixture screenshots to ' + output);
} finally {
  await removeFixture(results, 'meshcord-docs-');
}
