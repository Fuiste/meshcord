import { expect, type Page } from '@playwright/test';

import { startMeshcoreRadio } from './meshcore-radio';
import { openStationTool } from './station-tool';

/** Enroll a second disposable radio. Keep its generated key and test state independent of the shared chat fixture. */
export async function verifyStationIdentity(
  page: Page,
  cli: (...args: string[]) => Promise<unknown>,
) {
  if (process.platform !== 'win32') return;
  const radio = await startMeshcoreRadio(172);
  const saved = radio.useFixtureIdentity(20);
  try {
    const info = (await cli('radio', 'add-tcp', '127.0.0.1', String(radio.port))) as {
      device_id: string;
    };
    await cli('radio', 'connect', info.device_id);
    await openStationTool(page, 'radios');
    const row = page
      .locator('.station-device-row')
      .filter({ hasText: 'port ' + String(radio.port) });
    await row.getByRole('button', { name: 'identity backups' }).click();
    await row.getByRole('button', { name: 'back up this identity' }).click();
    await expect(row).toContainText('identity backed up');
    await row.getByRole('button', { name: 'disconnect', exact: true }).click();
    await expect(row.getByRole('button', { name: 'connect', exact: true })).toBeVisible();
    const reset = radio.useFixtureIdentity(21);
    await row.getByLabel('saved identity').selectOption(saved);
    await row.getByRole('button', { name: 'inspect restore target' }).click();
    await expect(row).toContainText(reset);
    await row.getByRole('button', { name: 'restore selected identity' }).click();
    await expect(row).toContainText('identity verified');
    await expect(cli('identity', 'inspect', info.device_id)).resolves.toMatchObject({
      radio_id: saved,
    });
  } finally {
    await radio.close();
  }
}
