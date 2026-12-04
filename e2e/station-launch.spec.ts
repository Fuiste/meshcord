import { execFile } from 'node:child_process';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';

import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  repoRoot,
} from './electronApp';

test('two independent desktop launches start one station that survives both desktops', async () => {
  test.setTimeout(120000);
  const control = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(control);
  const home = join(control, 'stations');
  const desktop: LaunchedApp[] = [];
  const markers = async (prefix: string) =>
    (await readdir(control)).filter((name) => name.startsWith(prefix)).length;
  try {
    for (let i = 0; i < 2; i++) {
      const app = await launchApp();
      desktop.push(app);
      await app.app.evaluate(
        (_electron, fixture) => {
          process.env.MESHCORD_STATION_HOME = fixture.home;
          process.env.MESHCORD_E2E_CHILD_CONTROL = fixture.control;
          process.env.NODE_OPTIONS = '--require="' + fixture.preload.replaceAll('\\', '/') + '"';
        },
        { home, control, preload: join(repoRoot, 'e2e', 'fixtures', 'station-process-owner.cjs') },
      );
    }
    const windows = await Promise.all(
      desktop.map(async (app) => {
        const next = app.app.waitForEvent('window');
        await app.page.getByRole('button', { name: 'station chat' }).click();
        return await next;
      }),
    );
    await Promise.all(
      windows.map((station) => station.getByRole('button', { name: 'open station' }).click()),
    );
    await expect.poll(() => markers('started-'), { timeout: 15000 }).toBe(2);
    await writeFile(join(control, 'start-fixture'), 'go');
    for (const window of windows) {
      await expect(window.getByRole('heading', { name: 'add a tcp companion' })).toBeVisible();
      expect(
        await window.evaluate(() => 'electronAPI' in globalThis || 'meshcord' in globalThis),
      ).toBe(false);
    }
    await expect.poll(() => markers('exited-')).toBe(1);
    await Promise.all(desktop.map(closeApp));
    desktop.length = 0;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(repoRoot, 'dist-electron', 'station', 'meshcord.cjs'), '--json', 'station', 'status'],
      { env: { ...process.env, MESHCORD_STATION_HOME: home }, windowsHide: true, timeout: 15000 },
    );
    expect(JSON.parse(stdout)).toMatchObject({ api_version: 1, radios: [], conversations: [] });
  } finally {
    try {
      await Promise.all(desktop.map(closeApp));
    } finally {
      await writeFile(join(control, 'start-fixture'), 'go');
      await writeFile(join(control, 'stop-fixture'), 'stop');
      await expect
        .poll(async () => (await markers('started-')) - (await markers('exited-')), {
          timeout: 15000,
        })
        .toBe(0);
      await disposeUserData(control);
    }
  }
});
