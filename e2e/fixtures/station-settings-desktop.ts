import { expect, type Page } from '@playwright/test';

import type { RadioSettings } from '../../src/shared/stationSettings';

export async function verifyStationSettings(
  station: Page,
  command: (...args: string[]) => Promise<unknown>,
) {
  await station.getByRole('button', { name: 'radios', exact: true }).click();
  await station.getByRole('button', { name: 'manage radio', exact: true }).click();
  const companion = station.getByRole('form', { name: 'configure companion' });
  const panel = station.getByRole('region', { name: 'radio configuration' });
  await expect
    .poll(async () => {
      if (await companion.isVisible()) return 'ready';
      const problem = panel.getByRole('alert');
      return (await problem.count()) ? await problem.innerText() : 'reading settings';
    })
    .toBe('ready');
  const firmwareImage = panel.locator('details').filter({ hasText: 'inspect firmware image' });
  await firmwareImage.locator('summary').click();
  await firmwareImage.getByLabel('companion firmware file').setInputFiles({
    name: 'other-board.uf2',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(512),
  });
  await expect(firmwareImage.getByRole('alert')).toContainText('select a cataloged');
  await firmwareImage.getByLabel('companion firmware file').setInputFiles([]);
  await firmwareImage.locator('summary').click();
  await companion.getByLabel('setting', { exact: true }).selectOption('power');
  await companion.getByLabel('transmit power (dbm)').fill('16');
  await companion.getByRole('button', { name: 'apply radio setting' }).click();
  await expect
    .poll(async () => ((await command('settings', 'show')) as RadioSettings).tx_power_dbm)
    .toBe(16);
  const channels = station.getByRole('form', { name: 'manage channel slots' });
  await channels.getByLabel('channel slot', { exact: true }).selectOption('6');
  await channels.getByLabel('hashtag name').fill('#trail');
  await channels.getByRole('button', { name: 'save channel' }).click();
  await expect
    .poll(
      async () =>
        ((await command('channel', 'list')) as RadioSettings).channels.find((c) => c.slot === 6)
          ?.name,
    )
    .toBe('#trail');
  const firmware = station.getByRole('form', { name: 'firmware settings' });
  await firmware.getByLabel('firmware control', { exact: true }).selectOption('tz.offset');
  await firmware.getByLabel('setting value', { exact: true }).fill('-8');
  await firmware.getByRole('button', { name: 'apply firmware setting' }).click();
  await expect
    .poll(
      async () =>
        ((await command('settings', 'device-get', 'tz.offset')) as { value: string }).value,
    )
    .toBe('-8');
}
