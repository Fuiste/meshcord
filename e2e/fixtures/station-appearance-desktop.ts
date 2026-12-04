import { type ElectronApplication, expect, type Page } from '@playwright/test';

const labels = [
  ['day', 'daylight'],
  ['linen', 'linen'],
  ['glacier', 'glacier'],
  ['orchid', 'orchid'],
  ['night', 'night'],
  ['forest', 'forest'],
  ['midnight', 'midnight'],
  ['ember', 'ember'],
  ['contrast', 'high contrast'],
] as const;

export async function verifyAppearance(
  app: ElectronApplication,
  page: Page,
  capture: (name: string) => Promise<void>,
) {
  const open = () => page.getByRole('button', { name: 'appearance', exact: true }).click();
  const save = () => page.getByRole('button', { name: 'save appearance' }).click();
  const select = (label: string) => page.getByRole('radio', { name: label, exact: true }).check();
  const bounds = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getBounds(),
  );
  const resize = (width: number) =>
    app.evaluate(({ BrowserWindow }, width) => {
      BrowserWindow.getAllWindows()[0].setContentSize(width, 860);
    }, width);
  const rows = () =>
    page.locator('.appearance-swatch').evaluateAll((swatches) => {
      const positions = new Map<number, number>();
      for (const swatch of swatches) {
        const y = Math.round(swatch.getBoundingClientRect().top);
        positions.set(y, (positions.get(y) ?? 0) + 1);
      }
      return [...positions.values()];
    });
  try {
    await resize(1280);
    for (const [id, label] of labels) {
      await open();
      await select(label);
      await save();
      await expect(page.locator('html')).toHaveAttribute('data-theme', id);
      await capture('station-chat-theme-' + id);
    }
    await open();
    await select('daylight');
    await expect(page.getByRole('radiogroup', { name: 'theme' }).getByRole('radio')).toHaveCount(
      10,
    );
    await expect.poll(rows).toEqual([5, 5]);
    await capture('station-appearance');
    await resize(390);
    await expect.poll(rows).toEqual([2, 2, 2, 2, 2]);
    const dialog = page.getByRole('dialog', { name: 'appearance' });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await capture('station-appearance-narrow');
    await resize(1280);
    const system = page.getByRole('checkbox', { name: 'follow system' });
    await system.check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
    await system.uncheck();
    await select('custom');
    const canvas = page.getByLabel('canvas color', { exact: true });
    await canvas.fill('#101c22');
    await save();
    await open();
    await select('forest');
    await save();
    await open();
    await select('custom');
    await expect(canvas).toHaveValue('#101c22');
    await canvas.fill('#ffffff');
    await expect(page.getByRole('alert')).toContainText('contrast');
    await expect(page.getByRole('button', { name: 'save appearance' })).toBeDisabled();
    await page.getByRole('button', { name: 'cancel', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'forest');
    await open();
    await select('custom');
    await expect(canvas).toHaveValue('#101c22');
    await select('night');
    await save();
  } finally {
    await app.evaluate(({ BrowserWindow }, bounds) => {
      BrowserWindow.getAllWindows()[0].setBounds(bounds);
    }, bounds);
  }
}
