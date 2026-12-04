import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';

import { closeApp, disposeUserData, launchApp, type LaunchedApp, repoRoot } from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('station desktop and cli share radio ownership, chat and read marks', async () => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  const home = join(root, 'stations');
  const env = { ...process.env, MESHCORD_STATION_HOME: home };
  const cli = join(repoRoot, 'dist-electron', 'station', 'meshcord.cjs');
  const server = spawn(process.execPath, [cli, 'serve'], {
    env,
    windowsHide: true,
    stdio: 'ignore',
  });
  const exited = once(server, 'exit');
  const radio = await startMeshcoreRadio();
  let app: LaunchedApp | undefined;
  const command = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, '--json', ...args], {
      env,
      windowsHide: true,
      timeout: 15000,
    });
    return JSON.parse(stdout) as unknown;
  };
  try {
    await expect
      .poll(
        async () =>
          access(join(home, 'default', 'station-local', 'endpoint.json')).then(
            () => true,
            () => false,
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    app = await launchApp({ userDataDir: root, retainUserData: true });
    const next = app.app.waitForEvent('window');
    await app.page.getByRole('button', { name: 'station chat' }).click();
    const station = await next;
    await station.getByRole('button', { name: 'open station' }).click();
    await expect(station.locator('main')).toContainText('add a tcp companion');
    await station.getByRole('textbox', { name: 'host', exact: true }).fill('127.0.0.1');
    await station.getByRole('spinbutton', { name: 'port', exact: true }).fill(String(radio.port));
    await station.getByRole('button', { name: 'add companion', exact: true }).click();
    await station.getByRole('button', { name: 'connect', exact: true }).click();
    await expect(station.getByRole('button', { name: 'disconnect', exact: true })).toBeVisible();
    await station.getByRole('button', { name: 'chat', exact: true }).click();
    await station.getByRole('button', { name: 'Alpha', exact: true }).click();
    radio.receiveChannel(1, 'Lookout: bridge is open', 123);
    await expect(station.getByText('bridge is open', { exact: true }).last()).toBeVisible();
    await station.bringToFront();
    await expect(station.getByRole('button', { name: 'mark read' })).toHaveCount(0);
    await station.getByRole('textbox', { name: 'message Alpha' }).fill('copy from desktop');
    await station.getByRole('button', { name: 'send', exact: true }).click();
    await expect.poll(() => radio.channelSends.length).toBe(1);
    const page = (await command('chat', 'list')) as {
      conversations: { name: string; conversation_id: string; unread_count: number }[];
    };
    const alpha = page.conversations.find((c) => c.name === 'Alpha');
    expect(alpha?.unread_count).toBe(0);
    expect(await command('chat', 'history', alpha!.conversation_id)).toMatchObject({
      messages: [
        { text: 'copy from desktop', direction: 'outbound' },
        { text: 'bridge is open', direction: 'inbound' },
      ],
    });
    await station.close();
    await closeApp(app);
    app = undefined;
    expect(await command('station', 'status')).toMatchObject({ radios: [{ name: 'Test Radio' }] });
  } finally {
    try {
      if (app) await closeApp(app);
    } finally {
      server.kill();
      await exited;
      await radio.close();
      await disposeUserData(root);
    }
  }
});
