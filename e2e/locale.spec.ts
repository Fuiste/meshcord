import { expect, test } from '@playwright/test';

import { launchApp, type LaunchedApp, teardownApp } from './electronApp';
import { openTool } from './fixtures/meshcord-navigation';

test.describe('locale', () => {
  let launched: LaunchedApp;

  test.afterEach(async () => {
    if (launched) await teardownApp(launched);
  });

  test('switches to German and back to English', async () => {
    launched = await launchApp();
    const { page } = launched;

    await openTool(page, 'Diagnostics');
    const content = page.getByRole('main');

    await page.getByRole('button', { name: 'Select language' }).click();
    const listbox = page.getByRole('listbox', { name: 'Select language' });
    await expect(listbox).toBeVisible();
    await listbox.getByRole('button', { name: 'Deutsch' }).click();

    // Rail and sub-tab labels follow the locale.
    await expect(
      page.getByRole('navigation', { name: 'Anwendungspanels' }).getByRole('button').first(),
    ).toBeVisible({ timeout: 30_000 });
    await expect(content.getByRole('tabpanel', { name: 'Diagnostik' })).toBeVisible({
      timeout: 30_000,
    });

    await page.getByRole('button', { name: 'Sprache auswählen' }).click();
    const listboxDe = page.getByRole('listbox', { name: 'Sprache auswählen' });
    await expect(listboxDe).toBeVisible();
    await listboxDe.getByRole('button', { name: 'English' }).click();

    await expect(content.getByRole('tabpanel', { name: 'Diagnostics' })).toBeVisible({
      timeout: 30_000,
    });
  });
});
