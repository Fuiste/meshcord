import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { stageStationSerial } from './stage-station-serial.mjs';

it('resolves and loads the native serial binding from an isolated packaged station with no devices opened', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'meshcord-packaged-serial-'));
  try {
    await stageStationSerial(directory);
    // cwd is outside the checkout. Assert the binary actually loaded from the staged tree.
    const script = [
      "const { SerialPort } = await import('serialport')",
      "const {createRequire} = await import('node:module')",
      "const req = createRequire(process.cwd() + '/meshcord.cjs')",
      "if (typeof SerialPort.list !== 'function') throw new Error('missing process binding')",
      "const native = Object.keys(req.cache).find(name => name.endsWith('.node'))",
      "if (!native || !native.startsWith(process.cwd())) throw new Error('missed staged native binding')",
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, NODE_PATH: '' },
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const staged = join(directory, 'node_modules', 'serialport');
    expect(await readdir(join(staged, 'prebuilds'))).toEqual([
      'darwin-x64+arm64',
      'linux-arm64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ]);
    const notices = await readFile(join(staged, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(notices).toContain('@serialport/bindings-cpp 13.0.0');
    expect(notices).toContain('node-gyp-build');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
