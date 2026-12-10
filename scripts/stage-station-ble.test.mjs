import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

import { stageStationBle } from './stage-station-ble.mjs';

it.skipIf(process.platform !== 'win32' || process.arch !== 'x64')(
  'compiles the WinRT helper and validates input without enumerating Bluetooth hardware',
  { timeout: 30_000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'meshcord-gatt-packaging-'));
    try {
      const helper = await stageStationBle(dir);
      const run = promisify(execFile);
      expect((await run(helper, ['version'], { cwd: dir, windowsHide: true })).stdout.trim()).toBe(
        'meshcord-ble 1',
      );
      await expect(
        run(helper, ['connect', 'invalid'], { cwd: dir, windowsHide: true }),
      ).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('Invalid bluetooth address'),
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
