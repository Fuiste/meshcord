import { expect, type Page } from '@playwright/test';

export async function openStationTool(page: Page, name: string) {
  await page.keyboard.press('Control+Shift+k');
  const modal = page.getByRole('dialog', { name: 'all tools' });
  await expect(modal.getByRole('searchbox')).toBeFocused();
  await modal.getByRole('searchbox').fill(name);
  await modal.getByRole('searchbox').press('Enter');
  await expect(modal).toHaveCount(0);
}
