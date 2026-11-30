import { expect, test } from '@playwright/test';

import { launchApp, teardownApp } from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('network and map retain the same located contact and omit a pin for an unlocated one', async () => {
  const radio = await startMeshcoreRadio();
  radio.setRoomPosition('Zulu Room', 45.7, -122.6);
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  try {
    await app.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1450, 900);
    });
    await page.route(/^https?:\/\//, (route) => route.abort());
    await page.getByRole('button', { name: 'choose a radio' }).click();
    await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await page.locator('[data-nav-section="network"]').click();
    const contacts = page.getByRole('tabpanel', { name: /contacts/i });
    await contacts
      .getByRole('combobox', { name: 'Filter by contact group' })
      .selectOption({ label: 'All contacts' });
    const located = contacts.getByRole('row').filter({ hasText: 'Zulu Room' });
    const unlocated = contacts.getByRole('row').filter({ hasText: 'Alpha Room' });
    await expect(unlocated).toBeVisible();
    await expect(unlocated.getByRole('button', { name: 'Show on map' })).toHaveCount(0);
    await located.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-nav-section="map"]')).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: 'open in network' }).click();
    await expect(page.locator('[data-nav-section="network"]')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(located).toBeVisible();
    await contacts.getByRole('searchbox', { name: 'Search contacts' }).fill('Alpha');
    await expect(located).toBeVisible();
    await expect(contacts.getByRole('heading', { name: /Zulu Room/i }).first()).toBeVisible();
  } finally {
    await teardownApp(app);
    await radio.close();
  }
});
