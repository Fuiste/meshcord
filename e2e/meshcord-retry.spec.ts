import { expect, test } from '@playwright/test';

import { encodeMeshcoreGroupText } from '../src/shared/meshcoreGroupText';
import { launchApp, teardownApp } from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('a quiet channel send can be re-sent once and a late relay credits the original attempt', async () => {
  test.setTimeout(120000);
  const radio = await startMeshcoreRadio();
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  try {
    await page.getByRole('button', { name: 'choose a radio' }).click();
    await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await page.locator('[data-nav-section="chat"]').click();
    await page.getByRole('button', { name: 'Zulu', exact: true }).first().click();
    const composer = page.getByRole('textbox', { name: /message|compose|chat/i }).first();
    await expect(composer).toBeEditable();
    await page.clock.install();
    const secret = Buffer.alloc(16, 1);
    const repeat = (body: string, timestamp: number) => {
      radio.pushRxLog(
        Buffer.concat([
          Buffer.from([0x15, 1, 0x7c]),
          encodeMeshcoreGroupText(secret, timestamp, body),
        ]),
      );
    };
    repeat('other: channel active', Math.floor(Date.now() / 1000));
    const text = 'meshcord local retry test';
    await composer.fill(text);
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect.poll(() => radio.channelSends.length).toBe(1);
    await expect(page.getByText('listening for repeats', { exact: true })).toBeVisible();
    // The radio reply arms the observation timer after the journal row already exists.
    await expect(page.getByLabel(/Device:.*delivered/i)).toBeVisible();
    await page.clock.fastForward(120500);
    const retry = page.getByRole('button', { name: 're-send message' });
    await expect(retry).toBeEnabled();
    await retry.click();
    await expect.poll(() => radio.channelSends.map((send) => send.text)).toEqual([text, text]);
    await expect(page.getByText(text, { exact: true })).toHaveCount(1);
    await page.getByText('attempt 2', { exact: true }).click();
    repeat('Test Radio: ' + text, radio.channelSends[0].timestamp);
    await expect(page.getByText('attempt 1 · repeat heard', { exact: true })).toBeVisible();
    await page.clock.fastForward(120500);
    await expect(page.getByText('attempt 2 · no repeats heard', { exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);
  } finally {
    await teardownApp(app);
    await radio.close();
  }
});
