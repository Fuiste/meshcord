import { expect, test } from '@playwright/test';

import { launchApp, teardownApp } from './electronApp';
import { openTool } from './fixtures/meshcord-navigation';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('changing local radios keeps a directly addressed private conversation on its receiving radio', async () => {
  test.setTimeout(120000);
  const a = await startMeshcoreRadio(171);
  const b = await startMeshcoreRadio(172);
  a.addChatContact(66, 'alder friend');
  b.addChatContact(66, 'alder friend');
  a.setChats(['A local'], []);
  b.setChats(['B local'], []);
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  const sidebar = page.locator('#meshcord-conversations');
  const connect = async (port: number, channel: string) => {
    await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
    await expect(sidebar.getByRole('button', { name: channel, exact: true })).toBeVisible();
  };
  try {
    await page.getByRole('button', { name: 'choose a radio' }).click();
    await connect(a.port, 'A local');
    a.receiveDirect(66, 'private alpha fixture');
    await expect(sidebar.getByRole('button', { name: 'alder friend, 1 unread' })).toBeVisible();
    // Establish that this real received row has a persisted local owner.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const rows = (await window.electronAPI.db.getMeshcoreMessages(-1, 20)) as {
            payload: string;
            radio_node_id?: number;
            to_node?: number;
          }[];
          const row = rows.find((item) => item.payload === 'private alpha fixture');
          return row?.radio_node_id;
        }),
      )
      .toBe(171);
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await connect(b.port, 'B local');
    await expect(sidebar.getByRole('button', { name: /^alder friend/ })).toHaveCount(0);
    b.receiveDirect(66, 'private bravo fixture');
    await sidebar.getByRole('button', { name: 'alder friend, 1 unread' }).click();
    await expect(page.getByText('private bravo fixture', { exact: true })).toBeVisible();
    await expect(page.getByText('private alpha fixture', { exact: true })).toHaveCount(0);
    await openTool(page, 'Connection');
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await connect(a.port, 'A local');
    await sidebar.getByRole('button', { name: /^alder friend/ }).click();
    await expect(page.getByText('private alpha fixture', { exact: true })).toBeVisible();
    await expect(page.getByText('private bravo fixture', { exact: true })).toHaveCount(0);
  } finally {
    await teardownApp(app);
    await a.close();
    await b.close();
  }
});
