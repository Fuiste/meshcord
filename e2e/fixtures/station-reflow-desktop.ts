import { type ElectronApplication, expect, type Page } from '@playwright/test';

export async function verifyStationReflow(app: ElectronApplication, page: Page) {
  if (process.platform === 'win32') {
    await expect(page.locator('html')).toHaveAttribute('data-native-caption', '');
    await expect(page.locator('.station-header')).toHaveCSS('app-region', 'drag');
    const overlapsCaptionButtons = await page
      .getByRole('button', { name: 'appearance', exact: true })
      .evaluate((button) => {
        const probe = document.createElement('div');
        probe.style.cssText =
          'position:fixed;left:env(titlebar-area-x);top:0;width:env(titlebar-area-width);height:env(titlebar-area-height)';
        document.body.append(probe);
        const safe = probe.getBoundingClientRect();
        probe.remove();
        const bounds = button.getBoundingClientRect();
        return safe.width === 0 || (bounds.top < safe.bottom && bounds.right > safe.right + 1);
      });
    expect(overlapsCaptionButtons).toBe(false);
  }
  const before = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const saved = { bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() };
    window.setSize(390, 850);
    window.webContents.setZoomFactor(2);
    return saved;
  });
  try {
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(205);
    const title = page.locator('.station-chat-head h1');
    const field = page.getByRole('textbox', { name: 'message Alpha' });
    await expect(field).toBeVisible();
    await expect
      .poll(() => field.evaluate((el) => el.getBoundingClientRect().width / innerWidth))
      .toBeGreaterThan(0.6);
    await expect
      .poll(() =>
        title.evaluate(
          (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize),
        ),
      )
      .toBeLessThan(2);
    const appearance = page.getByRole('button', { name: 'appearance', exact: true });
    expect(
      await appearance.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth;
      }),
    ).toBe(true);
  } finally {
    await app.evaluate(({ BrowserWindow }, { bounds, zoom }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.setZoomFactor(zoom);
      window.setBounds(bounds);
    }, before);
  }
}
