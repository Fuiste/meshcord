import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { encodeMeshcoreGroupText } from '../src/shared/meshcoreGroupText';
import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  repoRoot,
} from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';
import { verifyStationChatter } from './fixtures/station-chat-reception';
import { verifyStationWebLinks } from './fixtures/station-message-links';

test('row actions transmit measured acknowledgements, replies and reactions to their selected conversation', async () => {
  test.setTimeout(90_000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
  const home = join(root, 'stations');
  const radio = await startMeshcoreRadio();
  const peer = radio.addChatContact(51, 'Juniper');
  const repeater = radio.addRepeater(73, 'ridge lookout');
  const server = spawn(
    process.execPath,
    [join(repoRoot, 'dist-electron/station/meshcord.cjs'), 'serve'],
    {
      env: { ...process.env, MESHCORD_STATION_HOME: home },
      windowsHide: true,
      stdio: 'ignore',
    },
  );
  const exited = once(server, 'exit');
  let app: LaunchedApp | undefined;
  try {
    await expect
      .poll(() =>
        access(join(home, 'default', 'station-local', 'endpoint.json')).then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    app = await launchApp({ stationHome: home, userDataDir: root });
    const page = app.page;
    await page.getByRole('button', { name: 'open station' }).click();
    await page.getByRole('button', { name: 'tcp', exact: true }).click();
    await page.getByRole('textbox', { name: 'host', exact: true }).fill('127.0.0.1');
    await page.getByRole('spinbutton', { name: 'port', exact: true }).fill(String(radio.port));
    await page.getByRole('button', { name: 'add companion', exact: true }).click();
    await page.getByRole('button', { name: 'connect', exact: true }).click();
    await expect(page.getByRole('button', { name: 'disconnect', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'chat', exact: true }).click();
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    const stamp = 1800000000;
    const body = 'bridge observation';
    radio.receiveChannel(1, 'Juniper: ' + body, stamp, { snr: -4.5, hops: 2 });
    const row = page.locator('article[data-message-id]').filter({ hasText: body });
    const reading = (field: string) => row.locator('[data-field="' + field + '"]');
    await expect(reading('hops')).toHaveText('2 hops');
    await expect(reading('snr')).toBeHidden();
    await page.getByRole('button', { name: 'appearance', exact: true }).click();
    await page.getByRole('checkbox', { name: /signal-to-noise/ }).check();
    await page.getByRole('checkbox', { name: 'times heard' }).check();
    await page.getByRole('checkbox', { name: /signal strength/ }).check();
    await page.getByRole('button', { name: 'save appearance' }).click();
    await expect(reading('snr')).toHaveText('snr -4.5 dB');
    await expect(reading('heard')).toHaveText('heard 1×');
    await expect(reading('rssi')).toHaveCount(0);
    const payload = encodeMeshcoreGroupText(Buffer.alloc(16, 2), stamp, 'Juniper: ' + body);
    radio.pushRxLog(Buffer.concat([Buffer.from([0x15, 2, 0x31, 0x32]), payload]), -4.5, -91);
    await expect(reading('rssi')).toHaveText('rssi -91 dBm');
    await expect(reading('heard')).toHaveText('heard 1×');
    radio.pushRxLog(Buffer.concat([Buffer.from([0x15, 2, 0x31, 0x33]), payload]), -4.5, -93);
    await expect(reading('heard')).toHaveText('heard 2×');
    await expect(reading('rssi')).toHaveText('rssi -93 dBm');
    // Exercise the renderer, preload and guarded main handler without replacing the operator's clipboard.
    await app.app.evaluate(({ clipboard }) => {
      const recorder = clipboard as typeof clipboard & { fixtureMessage?: string };
      clipboard.writeText = (value) => {
        recorder.fixtureMessage = value;
        return Promise.resolve();
      };
    });
    await row.hover();
    await row.getByRole('button', { name: 'copy message' }).click();
    await expect
      .poll(() =>
        app!.app.evaluate(
          ({ clipboard }) =>
            (clipboard as typeof clipboard & { fixtureMessage?: string }).fixtureMessage,
        ),
      )
      .toBe(body);
    await row.getByRole('button', { name: 'message details', exact: true }).click();
    const inspector = page.getByRole('complementary', { name: 'message inspector' });
    await expect(inspector).toContainText('Juniper');
    await expect(inspector).toContainText('-4.5 dB');
    await inspector.getByRole('button', { name: 'close message details' }).click();
    await row.hover();
    await row.getByRole('button', { name: 'reply to message' }).click();
    const composer = page.getByRole('textbox', { name: 'message Alpha' });
    await expect(page.getByText('replying to Juniper')).toBeVisible();
    // 74 two-byte characters fit a bare 148-byte channel packet. The reply prefix exceeds it.
    await composer.fill('é'.repeat(74));
    const send = page.getByRole('button', { name: 'send', exact: true });
    await expect(send).toBeDisabled();
    await page.getByRole('button', { name: 'cancel reply' }).click();
    await expect(send).toBeEnabled();
    await expect(composer).toHaveValue('é'.repeat(74));
    await composer.fill('copy');
    await row.hover();
    await row.getByRole('button', { name: 'reply to message' }).click();
    await send.click();
    await expect
      .poll(() => radio.channelSends.map((s) => [s.channel, s.text]))
      .toEqual([[1, '@[Juniper#1800000000] copy']]);
    await row.hover();
    await row.getByRole('button', { name: 'react to message' }).click();
    await page
      .getByRole('dialog', { name: 'choose a reaction' })
      .getByRole('button', { name: 'react with 👍' })
      .click();
    await expect.poll(() => radio.channelSends[1]).toMatchObject({ channel: 1, text: 'r:d772:00' });
    await row.hover();
    await row.getByRole('button', { name: 'send signal acknowledgement' }).click();
    await expect
      .poll(() => radio.channelSends[2])
      .toMatchObject({ channel: 1, text: '@[Juniper#1800000000] ack: SNR -4.5 dB, 2 hops' });
    expect(radio.directSends).toEqual([]);

    radio.receiveDirect(51, 'private observation', undefined, 1800000010);
    await page.getByRole('button', { name: /^Juniper, \d+ unread$/ }).click();
    const direct = page
      .locator('article[data-message-id]')
      .filter({ hasText: 'private observation' });
    await direct.hover();
    await direct.getByRole('button', { name: 'react to message' }).click();
    await page
      .getByRole('dialog', { name: 'choose a reaction' })
      .getByRole('button', { name: 'react with 👍' })
      .click();
    await expect
      .poll(() => radio.directSends[0])
      .toMatchObject({
        prefix: peer.slice(0, 12),
        text: 'r:555d:00',
      });
    expect(radio.channelSends).toHaveLength(3);
    await verifyStationWebLinks(app, radio);
    await verifyStationChatter(page, radio, repeater);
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
