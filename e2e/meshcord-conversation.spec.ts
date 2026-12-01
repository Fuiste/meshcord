import { expect, test } from '@playwright/test';

import { launchApp, teardownApp } from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('a search from another workspace opens the matching channel and its message', async () => {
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
    await page.getByRole('button', { name: 'Zulu', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Zulu', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zulu', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Conversation tools' }).click();
    await expect(page.getByRole('button', { name: 'Export chat' })).toBeVisible();
    await page.getByRole('button', { name: 'Conversation tools' }).click();
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();
    const phrase = 'from the hillside test repeater';
    const channels = page
      .locator('#meshcord-conversations')
      .getByRole('button', { name: /^Channels(?:,|$)/ });
    await channels.focus();
    await page.keyboard.press('Enter');
    await expect(channels).toHaveAttribute('aria-expanded', 'false');
    radio.receiveChannel(0, 'Alder: ' + phrase);
    await expect(channels).toHaveAccessibleName('Channels, 1 unread');
    await expect(page.getByRole('button', { name: 'Zulu, 1 unread' })).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(channels).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: 'Zulu, 1 unread' })).toBeVisible();
    await expect(
      page.locator('[data-chat-scroll-root]').getByText(phrase, { exact: true }),
    ).toHaveCount(0);
    await page.locator('[data-nav-section="network"]').click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+F' : 'Control+Shift+F');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/search messages/i).fill('hillside');
    await dialog.getByText(phrase, { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Zulu', exact: true })).toBeVisible();
    await expect(page.getByText(phrase, { exact: true })).toHaveCount(1);
    await expect(page.getByText(phrase, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zulu', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zulu, 1 unread' })).toHaveCount(0);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+U' : 'Control+Shift+U');
    await expect(page.getByRole('dialog').getByText(phrase, { exact: true })).toBeVisible();
  } finally {
    await teardownApp(app);
    await radio.close();
  }
});
