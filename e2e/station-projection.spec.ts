import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { type ElectronApplication, expect, test } from '@playwright/test';

import type { StationSnapshot } from '../src/shared/stationChatWire';
import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  stationTestRuntime,
} from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';
import { openStationTool } from './fixtures/station-tool';

// Observe the desktop's actual station requests. CLI readiness checks run in another process.
async function observeDesktop(app: ElectronApplication) {
  const probe = await app.evaluateHandle(({ Notification }) => {
    const limits: number[] = [];
    const notices: string[] = [];
    const diagnostics = process.getBuiltinModule('node:diagnostics_channel');
    diagnostics.subscribe('http.client.request.start', (message: unknown) => {
      const { request } = message as { request: { path: string } };
      const url = new URL(request.path, 'https://localhost');
      if (url.pathname === '/v1/snapshot') limits.push(Number(url.searchParams.get('limit')));
    });
    Notification.isSupported = () => true;
    Notification.prototype.show = function () {
      notices.push(this.body);
    };
    Notification.prototype.close = function () {
      this.emit('close');
    };
    return { limits, notices };
  });
  return {
    limits: () => probe.evaluate(({ limits }) => limits.slice()),
    reset: () =>
      probe.evaluate(({ limits }) => {
        limits.length = 0;
      }),
    notices: () => probe.evaluate(({ notices }) => notices.slice()),
  };
}

test('desktop resumes a saved projection and replaces it after a station restart', async () => {
  test.setTimeout(90_000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
  const home = join(root, 'stations');
  const env = {
    ...process.env,
    MESHCORD_STATION_HOME: home,
    MESHCORD_CLIENT_HOME: join(root, 'client'),
  };
  const { runtime, cli } = stationTestRuntime();
  async function command<T>(...args: string[]): Promise<T> {
    const { stdout } = await promisify(execFile)(runtime, [cli, '--json', ...args], {
      env,
      windowsHide: true,
      timeout: 10_000,
    });
    return JSON.parse(stdout) as T;
  }
  function serve() {
    const child = spawn(runtime, [cli, 'serve'], { env, windowsHide: true, stdio: 'ignore' });
    return { child, exited: once(child, 'exit') };
  }
  const ready = () =>
    expect
      .poll(() =>
        command('station', 'status').then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
  let server = serve();
  const radio = await startMeshcoreRadio();
  let desktop: LaunchedApp | undefined;
  try {
    await ready();
    const device = await command<{ device_id: string }>(
      'radio',
      'add-tcp',
      '127.0.0.1',
      String(radio.port),
    );
    await command('radio', 'connect', device.device_id);
    desktop = await launchApp({ stationHome: home });
    const { page } = desktop;
    const probe = await observeDesktop(desktop.app);
    const alpha = page.getByRole('button', { name: 'Alpha', exact: true });
    const muted = page.getByRole('button', { name: 'Beta, muted', exact: true });
    await page.getByRole('button', { name: 'open station' }).click();
    await alpha.click();
    expect(await probe.limits()).toContain(100);
    await openStationTool(page, 'profile');
    await page.getByLabel('notify for unread conversations').check();
    await page.getByRole('button', { name: 'chat', exact: true }).click();
    await page.getByRole('button', { name: 'Beta', exact: true }).hover();
    await page.getByRole('button', { name: 'mute Beta', exact: true }).click();
    await expect(muted).toBeVisible();

    // Leaving the workspace flushes the cursor and rows together and cancels its stream.
    await page.getByRole('button', { name: 'switch profile' }).click();
    await expect(page.getByRole('heading', { name: 'open your station' })).toBeVisible();
    radio.receiveChannel(2, 'Lookout: trail marker at sunset');
    type ChatList = Pick<StationSnapshot, 'conversations'>;
    await expect
      .poll(() => command<ChatList>('chat', 'list'))
      .toMatchObject({
        conversations: expect.arrayContaining([
          expect.objectContaining({ name: 'Beta', muted: true, unread_count: 1 }),
        ]),
      });
    const { conversations } = await command<ChatList>('chat', 'list');
    const alphaRow = conversations.find((row) => row.name === 'Alpha')!;
    await command('chat', 'mute', alphaRow.conversation_id, '--radio', alphaRow.radio_id);
    await probe.reset();
    await page.reload();
    await expect(muted).toBeVisible();
    await expect(page.getByRole('button', { name: 'Alpha, muted', exact: true })).toBeVisible();
    expect(await probe.limits()).toEqual([1]);
    await page.getByRole('button', { name: 'search messages' }).click();
    const dialog = page.getByRole('dialog', { name: 'search messages' });
    await dialog.getByRole('searchbox', { name: 'search phrase' }).fill('trail marker at sunset');
    await dialog.getByRole('button', { name: 'search', exact: true }).click();
    await dialog.getByRole('button', { name: /trail marker at sunset/ }).click();
    await expect(page.locator('[data-match]')).toContainText('trail marker at sunset');
    expect(await probe.notices()).toEqual([]);

    // A reload in an active workspace must also transfer the outstanding subscription.
    await probe.reset();
    await page.reload();
    await page.getByRole('button', { name: 'Alpha, muted', exact: true }).click();
    const betaRow = conversations.find((row) => row.name === 'Beta')!;
    await command('chat', 'unmute', betaRow.conversation_id, '--radio', betaRow.radio_id);
    const beta = page.getByRole('button', { name: /^Beta(?:$|, \d+ unread$)/ });
    await expect(beta).toBeVisible();
    radio.receiveChannel(2, 'Lookout: signal restored');
    await expect.poll(probe.notices).toHaveLength(1);
    expect(await probe.limits()).toEqual([1]);
    await beta.hover();
    await page.getByRole('button', { name: 'mute Beta', exact: true }).click();
    await expect(muted).toBeVisible();

    // Keep the same on-disk station and cached rows, but replace the owning process.
    await page.getByRole('button', { name: 'switch profile' }).click();
    await expect(page.getByRole('heading', { name: 'open your station' })).toBeVisible();
    await command('station', 'stop');
    await server.exited;
    server = serve();
    await ready();
    await probe.reset();
    await page.reload();
    await expect(muted).toBeVisible();
    expect(await probe.limits()).toEqual([1, 100]);
    expect(await probe.notices()).toHaveLength(1);
    expect(desktop.rendererConsoleErrors).toEqual([]);
  } finally {
    try {
      if (desktop) await closeApp(desktop);
    } finally {
      server.child.kill();
      await server.exited;
      await radio.close();
      await disposeUserData(root);
    }
  }
});
