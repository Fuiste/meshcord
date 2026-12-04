import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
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
import { startMeshcoreRadio } from './fixtures/meshcore-radio';
import { verifyStationReflow } from './fixtures/station-reflow-desktop';
import { verifyReportDraft } from './fixtures/station-report-draft';

test('station desktop and cli share radio ownership, chat and read marks', async () => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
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
    app = await launchApp({ stationHome: home });
    const station = app.page;
    await station.getByRole('button', { name: 'open station' }).click();
    await expect(station.locator('main')).toContainText('add a tcp companion');
    await station.getByRole('textbox', { name: 'host', exact: true }).fill('127.0.0.1');
    await station.getByRole('spinbutton', { name: 'port', exact: true }).fill(String(radio.port));
    await station.getByRole('button', { name: 'add companion', exact: true }).click();
    await station.getByRole('button', { name: 'connect', exact: true }).click();
    await expect(station.getByRole('button', { name: 'disconnect', exact: true })).toBeVisible();
    await station.getByRole('button', { name: 'chat', exact: true }).click();
    await station.getByRole('button', { name: 'Alpha', exact: true }).click();
    const now = Math.floor(Date.now() / 1000);
    radio.receiveChannel(1, 'Lookout: bridge is open', now - 150);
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
    radio.receiveChannel(1, 'Juniper: field team is at the south crossing.', now + 1);
    radio.receiveChannel(2, 'Lookout: next check-in in ten minutes', now + 2);
    await expect(station.getByRole('button', { name: 'Beta, 1 unread' })).toBeVisible();
    await station.getByRole('textbox', { name: 'message Alpha' }).fill('meet at the trailhead');
    const capture = async (name: string) => {
      const path = test.info().outputPath(name + '.png');
      await station.screenshot({ path });
      await test.info().attach(name, { path, contentType: 'image/png' });
    };
    await station.getByRole('button', { name: 'appearance', exact: true }).click();
    await station.getByRole('radio', { name: 'night', exact: true }).check();
    await station.getByRole('button', { name: 'save appearance' }).click();
    await expect(station.getByRole('button', { name: 'Alpha, 1 unread' })).toHaveCount(0);
    await capture('station-chat');
    await station.getByRole('button', { name: 'appearance', exact: true }).click();
    await station.getByRole('radio', { name: 'daylight' }).check();
    await capture('station-appearance');
    await station.getByRole('button', { name: 'cancel', exact: true }).click();
    await expect(station.locator('html')).toHaveAttribute('data-theme', 'night');
    await expect(station.getByRole('textbox', { name: 'message Alpha' })).toHaveValue(
      'meet at the trailhead',
    );
    await verifyReportDraft(station, radio, command);
    await verifyStationReflow(app.app, station);
    for (const strength of [-102, -93, -101, -88, -96, -84]) {
      radio.pushRxLog(Buffer.from([0x15, 0]), -2, strength);
      await new Promise((resolve) => setTimeout(resolve, 65));
    }
    await station.getByRole('button', { name: 'spectrum', exact: true }).click();
    await expect(station.getByText('6 captured packets', { exact: false })).toBeVisible();
    await expect(station.locator('.receiver-packet')).toHaveCount(6);
    await station.getByRole('slider', { name: 'selected observation' }).press('ArrowLeft');
    await expect(station.getByRole('button', { name: 'resume live' })).toBeVisible();
    await capture('station-spectrum');
    await station.getByText('observations table', { exact: false }).click();
    await expect(station.getByRole('cell', { name: 'meshcore.rx_log' })).toHaveCount(6);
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
