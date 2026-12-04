import { expect, test } from '@playwright/test';

import { launchApp, type LaunchedApp, teardownApp } from './electronApp';

test.describe('phone layout', () => {
  let launched: LaunchedApp;

  test.afterEach(async () => {
    if (launched) await teardownApp(launched);
  });

  test('conversation drawer, chat, network and all tools fit a 390x844 window', async () => {
    launched = await launchApp();
    const { app, page } = launched;
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.setMinimumSize(360, 600);
      win?.setContentSize(390, 844);
    });
    const nav = page.getByRole('navigation', { name: 'Application panels' });
    const drawer = page.getByRole('button', { name: 'conversations', exact: true });
    await expect(drawer).toBeInViewport();
    await expect(page.getByRole('heading', { name: 'meshcord', exact: true })).toBeVisible();
    const modes = await nav.boundingBox();
    const menu = await drawer.boundingBox();
    expect(menu!.y + menu!.height / 2).toBeGreaterThanOrEqual(modes!.y);
    expect(menu!.y + menu!.height / 2).toBeLessThanOrEqual(modes!.y + modes!.height);
    await drawer.click();
    const sidebar = page.locator('#meshcord-conversations');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('button', { name: 'Friends', exact: true }).click();
    await expect(page.locator('[data-meshcord-route="Friends"]')).toBeVisible();
    await expect(sidebar).toBeHidden();
    await drawer.click();
    await sidebar.getByRole('button', { name: 'Open Rooms', exact: true }).click();
    await expect(page.locator('[data-meshcord-route="Rooms"]')).toBeVisible();
    await expect(sidebar).toBeHidden();
    await drawer.click();
    await sidebar.getByRole('button', { name: 'Contacts', exact: true }).click();
    await expect(page.locator('[data-panel-anchor="Nodes"]')).toBeVisible();
    await expect(sidebar).toBeHidden();
    await nav.getByRole('button', { name: /^Chat/ }).click();
    // Chat restores its most recently visited panel, which is the room list here.
    await expect(page.locator('[data-meshcord-route="Rooms"]')).toBeVisible();
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    await expect(page.locator('[data-chat-scroll-root]')).toBeVisible();
    await nav.getByRole('button', { name: 'all tools', exact: true }).click();
    const sheet = page.locator('[data-panel-launcher]');
    await expect(sheet).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(sheet.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowX).toBeLessThanOrEqual(0);
    expect(launched.crashed).toBe(false);
  });
});
