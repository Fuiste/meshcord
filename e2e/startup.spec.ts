import { expect, test } from '@playwright/test';

import { launchApp, type LaunchedApp, teardownApp } from './electronApp';

test.describe('startup', () => {
  let launched: LaunchedApp;

  test.afterEach(async () => {
    if (launched) await teardownApp(launched);
  });

  test('launches the chat-first meshcore workspace', async () => {
    launched = await launchApp();
    const { app, page } = launched;

    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((win) => win.webContents.isDevToolsOpened()),
      ),
    ).toBe(false);

    expect(await app.evaluate(({ app }) => app.getName())).toBe('meshcord');
    await expect(page).toHaveTitle('meshcord');
    await expect(page.getByRole('heading', { name: 'meshcord', level: 1 })).toBeVisible();
    await expect(page.locator('#root')).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Application panels' });
    await expect(nav.getByRole('button', { name: 'Chat', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('button', { name: 'Network', exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Map', exact: true })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Protocol switcher' })).toHaveCount(0);

    expect(launched.crashed).toBe(false);
    expect(launched.didFailLoad).toBe(false);
  });

  test('opens offline on first run, switches views and reaches the radio through all tools', async () => {
    launched = await launchApp({ firstRun: true });
    const { page } = launched;
    await expect(page.getByRole('alertdialog', { name: 'welcome to meshcord' })).toBeVisible();
    await page.getByRole('button', { name: 'open offline' }).click();
    await expect(page.locator('[data-panel-anchor="Chat"]')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('offline-chat.png') });
    const nav = page.getByRole('navigation', { name: 'Application panels' });
    await nav.getByRole('button', { name: 'Network', exact: true }).click();
    await expect(page.locator('[data-panel-anchor="Nodes"]')).toBeVisible();
    await nav.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('[data-panel-anchor="Map"]')).toBeVisible();
    await nav.getByRole('button', { name: 'all tools' }).click();
    const launcher = page.getByRole('dialog');
    await launcher.getByRole('textbox').fill('Connection');
    await launcher.getByRole('button', { name: 'Connection', exact: true }).click();
    await expect(page.locator('[data-panel-anchor="Connection"]')).toBeVisible();
    await expect(page.getByRole('contentinfo').getByText(/^v6\./)).toHaveCount(0);
    expect(launched.crashed).toBe(false);
    expect(launched.didFailLoad).toBe(false);
  });

  test('reopens the last board host, dm or room for the same offline identity', async () => {
    launched = await launchApp();
    const { page } = launched;
    const hostKey = 'ab'.repeat(31) + 'ac';
    await page.evaluate((key) => {
      const identity = 'offline-meshcore';
      const directory = 'mesh-client:board-hosts:v1:' + identity;
      localStorage.setItem(
        directory,
        JSON.stringify([
          { name: 'first board', publicKey: 'cd'.repeat(31) + 'ce', adapterId: 'cc1' },
          { name: 'second board', publicKey: key, adapterId: 'cc1' },
        ]),
      );
      localStorage.setItem(directory + ':active', key);
      localStorage.setItem(
        'meshcord:conversations:v1',
        JSON.stringify({
          version: 0,
          state: {
            byIdentity: { [identity]: { kind: 'dm', id: 42 } },
            lastWorkspace: { [identity]: { kind: 'board' } },
          },
        }),
      );
    }, hostKey);
    await page.reload();
    const host = page.locator('.boards-hostbar select');
    await expect(host).toHaveValue(hostKey);
    const nav = page.getByRole('navigation', { name: 'Application panels' });
    await nav.getByRole('button', { name: 'Network', exact: true }).click();
    await expect(page.locator('[data-panel-anchor="Nodes"]')).toBeVisible();
    await nav.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(host).toHaveValue(hostKey);
    // The chat mode button within boards returns to the radio timeline.
    await nav.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(page.getByPlaceholder(/^DM to /)).toBeVisible();
    await page.reload();
    await expect(page.getByPlaceholder(/^DM to /)).toBeVisible();

    // The room preference contains the peer identifier, independently of the previous DM.
    await page.evaluate(() => {
      const identity = 'offline-meshcore';
      localStorage.setItem(
        'meshcord:conversations:v1',
        JSON.stringify({
          version: 0,
          state: {
            byIdentity: { [identity]: { kind: 'dm', id: 42 } },
            lastWorkspace: { [identity]: { kind: 'room', id: 17 } },
          },
        }),
      );
    });
    await page.reload();
    await expect(page.locator('[data-panel-anchor="Rooms"]')).toBeVisible();
    await expect(page.getByText(/00000011/).first()).toBeVisible();
  });
});
