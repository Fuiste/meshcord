import { expect } from '@playwright/test';

import type { LaunchedApp } from '../electronApp';
import type { startMeshcoreRadio } from './meshcore-radio';

export async function verifyStationWebLinks(
  app: LaunchedApp,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
) {
  const { page } = app;
  // The real guarded IPC must refuse a private destination, even with a plausible image suffix.
  expect(
    await page.evaluate(() => window.station.linkPreview('https://127.0.0.1/photo.gif')),
  ).toBeNull();
  const href = 'https://fixture.example/bridge.gif';
  const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  // Exercise card rendering without fetching from the public internet or opening the operator's browser.
  await app.app.evaluate(
    ({ shell, ipcMain }, fixture) => {
      const recorder = shell as typeof shell & { fixtureHref?: string };
      shell.openExternal = (target) => {
        recorder.fixtureHref = target;
        return Promise.resolve();
      };
      ipcMain.removeHandler('station:link-preview');
      ipcMain.handle('station:link-preview', (_event, url: unknown) =>
        url === fixture.href
          ? { title: 'bridge gif', description: 'fixture metadata', image: fixture.image }
          : null,
      );
    },
    { href, image },
  );
  radio.receiveDirect(51, 'see ' + href, undefined, 1800000021);
  const message = page.locator('article[data-message-id]').filter({ hasText: href });
  const card = message.getByRole('button', { name: /bridge gif/ });
  await expect(card).toContainText('fixture metadata');
  await expect(card.locator('img')).toHaveAttribute('src', image);
  await message.getByRole('link', { name: href }).click();
  await expect
    .poll(() =>
      app.app.evaluate(
        ({ shell }) => (shell as typeof shell & { fixtureHref?: string }).fixtureHref,
      ),
    )
    .toBe(href);
  await expect(card).toBeVisible();
}
