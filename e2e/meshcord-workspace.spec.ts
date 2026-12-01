import { expect, test } from '@playwright/test';

import { launchApp, revealSettingInPage, teardownApp } from './electronApp';
import { destinations, openTool } from './fixtures/meshcord-navigation';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('every meshcore tool opens from the launcher and a returning operator can reopen onboarding', async () => {
  test.setTimeout(180000);
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  try {
    await page.getByRole('button', { name: 'open offline', exact: true }).click();
    for (const slot of Object.keys(destinations) as (keyof typeof destinations)[])
      await test.step(slot, () => openTool(page, slot));
    const importButton = page.locator('[data-setting-anchor="app.profile.importCascadia"]');
    await revealSettingInPage(page, 'app.profile.importCascadia');
    await expect(importButton).toBeVisible();
    await importButton.click();
    await expect(page.getByRole('button', { name: 'choose a radio' })).toBeVisible();
    await page.getByRole('button', { name: 'open offline', exact: true }).click();
    expect(app.crashed).toBe(false);
    expect(app.didFailLoad).toBe(false);
  } finally {
    await teardownApp(app);
  }
});

test('a fake companion supplies board, room and friend inbox traffic through the normal receive path', async () => {
  test.setTimeout(150000);
  const radio = await startMeshcoreRadio();
  const boardId = 65;
  const host = radio.addChatContact(boardId, 'cedar board');
  const friend = 66;
  radio.addChatContact(friend, 'alder friend');
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  try {
    await app.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1400, 900);
      BrowserWindow.getAllWindows()[0].focus();
    });
    await page.evaluate((key) => {
      const scope = 'meshcore:pk:' + 'ab'.padEnd(64, '0');
      localStorage.setItem(
        'mesh-client:board-hosts:v1:' + encodeURIComponent(scope),
        JSON.stringify([{ name: 'cedar board', publicKey: key, adapterId: 'cc1' }]),
      );
    }, host);
    await page.getByRole('button', { name: 'choose a radio' }).click();
    await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    const sidebar = page.locator('#meshcord-conversations');
    await sidebar.getByRole('button', { name: 'cedar board', exact: true }).click();
    const exchange = async (button: string, op: string, result: unknown[]) => {
      const before = radio.directSends.length;
      await page.getByRole('button', { name: button, exact: true }).click();
      await expect.poll(() => radio.directSends.length).toBe(before + 1);
      const command = radio.directSends[before];
      expect(command.prefix).toBe(host.slice(0, 12));
      expect(command.text).toContain('["' + op + '"');
      const encoded = Buffer.from(JSON.stringify(result)).toString('base64url');
      const parts = encoded.match(/.{1,100}/g)!;
      parts.forEach((part, index) => {
        radio.receiveDirect(
          boardId,
          'cc1 ' +
            command.text.split(' ')[1] +
            ' ' +
            String(index + 1) +
            '/' +
            String(parts.length) +
            ' ' +
            part,
        );
      });
    };
    const date = '2026-11-24T10:00:00Z';
    await exchange('Refresh index', 'list', ['list', null, [['ridge', 'ridge net', 0, date]]]);
    await expect(page.getByRole('heading', { name: 'ridge net' })).toBeVisible();
    await exchange('Refresh index', 'list', ['list', null, [['ridge', 'ridge net', 1, date]]]);
    await expect(sidebar.getByRole('button', { name: 'cedar board, 1 unread' })).toBeVisible();
    await exchange('Fetch thread by radio', 'read', [
      'read',
      null,
      [
        ['fern', date, 'first post'],
        ['alder', date, 'new board reply'],
      ],
    ]);
    await expect(page.getByText('new board reply', { exact: true })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'cedar board', exact: true })).toBeVisible();

    const directory = await openTool(page, 'RoomServers');
    const room = directory.getByRole('listitem').filter({ hasText: 'Zulu Room' });
    await room.getByRole('button', { name: /favorite/i }).click();
    radio.receiveDirect(192, 'new room reply', friend);
    await expect(sidebar.getByRole('button', { name: 'Zulu Room, 1 unread' })).toBeVisible();
    await sidebar.getByRole('button', { name: 'Zulu Room, 1 unread' }).click();
    // A locked room retains the unread marker until the operator actually sees its feed.
    await page.getByRole('button', { name: 'Continue read-only', exact: true }).click();
    await expect(page.getByText('new room reply', { exact: true })).toBeVisible();
    radio.receiveDirect(friend, 'direct from alder');
    await expect(sidebar.getByRole('button', { name: 'alder friend, 1 unread' })).toBeVisible();
    await openTool(page, 'Nodes');
    const row = page.getByRole('row').filter({ hasText: 'alder friend' });
    await row.click();
    await page.getByRole('button', { name: 'Add alder friend to Friends' }).click();
    await page.keyboard.press('Escape');
    const friends = await openTool(page, 'Friends');
    await friends.getByRole('button', { name: /Message alder friend/ }).click();
    await expect(page.getByText('direct from alder', { exact: true })).toBeVisible();
  } finally {
    await teardownApp(app);
    await radio.close();
  }
});

test('appearance and tak relay preferences survive a renderer restart', async () => {
  test.setTimeout(90000);
  const app = await launchApp({ firstRun: true });
  const { page } = app;
  const palette = () =>
    page.evaluate(() => document.documentElement.style.getPropertyValue('--color-ink-800'));
  const scale = () => page.evaluate(() => document.documentElement.style.fontSize);
  try {
    await page.getByRole('button', { name: 'open offline', exact: true }).click();
    await openTool(page, 'TAK');
    await revealSettingInPage(page, 'tak.server.mecpAlarm');
    const alarm = page.getByRole('checkbox', { name: /emergency alarm/ });
    await alarm.check();
    await expect(alarm).toBeChecked();
    await openTool(page, 'App');
    await revealSettingInPage(page, 'app.appearance.fontSize');
    await page.getByRole('button', { name: 'Increase font size', exact: true }).click();
    await expect.poll(scale).toBe('105%');
    const original = await palette();
    await page.getByRole('button', { name: 'Evergreen', exact: true }).click();
    const picked = await palette();
    expect(picked).not.toBe(original);
    await page.reload();
    await expect.poll(scale).toBe('105%');
    await expect.poll(palette).toBe(picked);
    await openTool(page, 'TAK');
    await revealSettingInPage(page, 'tak.server.mecpAlarm');
    await expect(alarm).toBeChecked();
  } finally {
    await teardownApp(app);
  }
});
