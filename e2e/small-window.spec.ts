import { expect, test } from '@playwright/test';

import { launchApp, type LaunchedApp, teardownApp } from './electronApp';

/**
 * The meshcord shell must fit 1024x768 (the tested minimum; 900x600 is best effort).
 * Checks that nothing forces a horizontal page scroll and the top navigation and status bar
 * stay inside the window. The scrollable subpanel strip brings each keyboard-selected tab into view.
 */
test.describe('small window layout', () => {
  let launched: LaunchedApp;

  test.afterEach(async () => {
    if (launched) await teardownApp(launched);
  });

  test('shell fits a 1024x768 window', async () => {
    launched = await launchApp();
    const { app, page } = launched;
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1024, 768);
    });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1024);

    const noHorizontalScroll = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

    const rail = page.getByRole('navigation', { name: 'Application panels' });
    for (const button of await rail.getByRole('button').all()) {
      await expect(button).toBeInViewport();
    }
    await expect(page.getByRole('contentinfo')).toBeInViewport();
    expect(await noHorizontalScroll()).toBe(true);

    for (const section of ['Network', 'Map', 'Chat']) {
      await rail.getByRole('button', { name: section, exact: true }).click();
      const tabs = page.getByRole('region', { name: section, exact: true }).getByRole('tab');
      const count = await tabs.count();
      if (count > 0) {
        await tabs.first().press('Home');
        for (let i = 0; i < count; i++) {
          const tab = tabs.nth(i);
          await expect(tab).toBeFocused();
          await expect(tab).toHaveAttribute('aria-selected', 'true');
          await expect(tab).toBeInViewport({ ratio: 1 });
          await tab.press('ArrowRight');
        }
      }
      expect(await noHorizontalScroll()).toBe(true);
    }
    expect(launched.crashed).toBe(false);
  });
});
