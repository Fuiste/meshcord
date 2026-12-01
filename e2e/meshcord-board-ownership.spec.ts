import { expect, test } from '@playwright/test';

import { CASCADIACHAN_PUBLIC_KEY } from '../src/renderer/lib/cascadiaBoardIdentity';
import { closeApp, launchApp, teardownApp } from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('an imported board receipt stays with its assigned physical radio after a desktop restart', async () => {
  test.setTimeout(120000);
  const first = await startMeshcoreRadio(171),
    second = await startMeshcoreRadio(172);
  let app = await launchApp({ firstRun: true, retainUserData: true });
  const connect = async (port: number) => {
    const { page } = app;
    await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'board directory', exact: true }).click();
  };
  const receipt = JSON.stringify({
    abcde0123456: JSON.stringify(['new', 'b', 'meeting', 'wednesday']),
  });
  try {
    await app.page.evaluate(
      ({ host, receipt }) => {
        localStorage.setItem(
          'mesh-client:board-hosts:v1:offline-meshcore',
          JSON.stringify([{ name: 'west clearing', publicKey: host, adapterId: 'cc1' }]),
        );
        localStorage.setItem(
          'mesh-client:cascadia-board:v1:offline-meshcore:' + host + ':writes',
          receipt,
        );
      },
      { host: CASCADIACHAN_PUBLIC_KEY, receipt },
    );
    await app.page.getByRole('button', { name: 'choose a radio' }).click();
    await connect(first.port);
    await app.page.getByText('saved board archives', { exact: true }).click();
    await expect(app.page.getByText('1 unconfirmed board write')).toBeVisible();
    await app.page.getByRole('button', { name: 'associate archive with this radio' }).click();
    await expect(app.page.getByRole('combobox', { name: 'Board', exact: true })).toBeVisible();
    const profile = app.userDataDir;
    await closeApp(app);
    app = await launchApp({ userDataDir: profile, retainUserData: true });
    await app.page.locator('.meshcord-footer button').last().click();
    const disconnect = app.page.getByRole('button', { name: 'Disconnect', exact: true });
    // The remembered companion reconnects asynchronously while the device view loads.
    await expect(disconnect).toBeVisible();
    await disconnect.click();
    await connect(second.port);
    await expect(
      app.page.getByRole('heading', { name: 'No saved boards', exact: true }),
    ).toBeVisible();
    await app.page.getByText('saved board archives', { exact: true }).click();
    await expect(app.page.getByText('1 unconfirmed board write')).toBeVisible();
    await expect(
      app.page.getByRole('button', { name: 'associate archive with this radio' }),
    ).toHaveCount(0);
    const keys = await app.page.evaluate(
      (host) =>
        Object.keys(localStorage).filter((key) => key.includes(host) && key.endsWith(':writes')),
      CASCADIACHAN_PUBLIC_KEY,
    );
    expect(keys.some((key) => key.includes('meshcore:pk:ab000000'))).toBe(true);
    expect(keys.some((key) => key.includes('meshcore:pk:ac000000'))).toBe(false);
    expect(first.commands).not.toContain(2);
    expect(second.commands).not.toContain(2);
  } finally {
    app.retainUserData = false;
    await teardownApp(app);
    await Promise.all([first.close(), second.close()]);
  }
});
