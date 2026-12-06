import { expect, type Page, test } from '@playwright/test';

import type { RadioSettings } from '../../src/shared/stationSettings';
import { openStationTool } from './station-tool';

export async function verifyStationSettings(
  station: Page,
  command: (...args: string[]) => Promise<unknown>,
  capture: (name: string) => Promise<void>,
  receiveChannel: (slot: number, text: string) => void,
) {
  await openStationTool(station, 'radios');
  const transports = station.getByRole('group', { name: 'connection method' });
  await transports.getByRole('button', { name: 'bluetooth', exact: true }).click();
  await expect(station.getByRole('button', { name: 'scan for companions' })).toBeVisible();
  await expect(station.getByRole('textbox', { name: 'host', exact: true })).toHaveCount(0);
  await transports.getByRole('button', { name: 'usb', exact: true }).click();
  await expect(station.getByRole('button', { name: 'find serial ports' })).toBeVisible();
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
  const sections = panel.getByRole('group', { name: 'radio settings sections' });
  await expect(sections.getByRole('button', { name: 'companion', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await capture('station-radio-settings');
  await sections.getByRole('button', { name: 'firmware', exact: true }).click();
  await expect(companion).toHaveCount(0);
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
  await sections.getByRole('button', { name: 'companion', exact: true }).click();
  await companion.getByLabel('setting', { exact: true }).selectOption('power');
  await companion.getByLabel('transmit power (dbm)').fill('16');
  await companion.getByRole('button', { name: 'apply radio setting' }).click();
  await expect
    .poll(async () => ((await command('settings', 'show')) as RadioSettings).tx_power_dbm)
    .toBe(16);
  await sections.getByRole('button', { name: 'channels', exact: true }).click();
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
  await sections.getByRole('button', { name: 'firmware', exact: true }).click();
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
  await firmware.getByLabel('firmware control', { exact: true }).selectOption('wifi.pwd');
  await firmware.getByLabel('setting value', { exact: true }).fill('synthetic-ui-credential');
  await firmware.getByRole('button', { name: 'apply firmware setting' }).click();
  await expect(firmware.getByRole('status')).toHaveText('radio accepted the credential');
  await firmware.getByRole('button', { name: 'reveal saved wi-fi password' }).click();
  await expect(firmware.getByLabel('saved wi-fi password', { exact: true })).toHaveValue(
    'synthetic-ui-credential',
  );
  await firmware.getByRole('button', { name: 'hide password' }).click();
  await expect(firmware.getByLabel('saved wi-fi password', { exact: true })).toHaveCount(0);
  await firmware.getByLabel('firmware control', { exact: true }).selectOption('wifi.ssid');
  await firmware.getByRole('button', { name: 'clear saved wi-fi' }).click();
  await firmware.getByRole('button', { name: 'confirm clear wi-fi' }).click();
  await expect(firmware.getByRole('status')).toHaveText('saved wi-fi cleared · reboot required');
  await openStationTool(station, 'network');
  await station.getByRole('button', { name: 'Juniper Base', exact: true }).click();
  const detail = station.getByRole('region', { name: 'selected station' });
  await detail.getByRole('button', { name: 'identity', exact: true }).click();
  await detail.getByText('contact permissions', { exact: true }).click();
  await detail.getByLabel('permission', { exact: true }).selectOption('location');
  await detail.getByRole('button', { name: 'allow location telemetry' }).click();
  await expect(detail.getByRole('button', { name: 'deny location telemetry' })).toBeVisible();
  await detail.getByRole('button', { name: 'close details' }).click();
  await station.getByRole('button', { name: 'chat', exact: true }).click();
  const folder = station.getByRole('button', { name: /^channels(?:,|$)/ });
  const add = station.getByRole('button', { name: /^add channel on / });
  if ((await folder.getAttribute('aria-expanded')) === 'true') await folder.click();
  await add.click();
  const addDialog = station.getByRole('dialog', { name: 'add channel' });
  await addDialog.getByLabel('hashtag name').fill('#summit-check');
  await addDialog.getByRole('button', { name: 'add channel' }).click();
  await expect(addDialog).toHaveCount(0);
  if ((await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
  const directory = station.getByRole('complementary', { name: 'conversations' });
  const publicSlot = directory.getByRole('button', { name: 'Zulu', exact: true });
  const summit = directory.getByRole('button', { name: '#summit-check', exact: true });
  const rowRemove = directory.getByRole('button', { name: 'remove #summit-check from radio' });
  const rowMute = directory.getByRole('button', { name: 'mute #summit-check', exact: true });
  const removeDialog = station.getByRole('dialog', { name: 'remove channel' });
  const removeIsPainted = () =>
    rowRemove.evaluate((button) =>
      button.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    );
  const trashFitsRow = () =>
    rowRemove.evaluate((button) => {
      const trash = button.getBoundingClientRect();
      const row = button.closest('.station-directory-entry')!.getBoundingClientRect();
      return (
        trash.left >= row.left &&
        trash.right <= row.right &&
        trash.top >= row.top &&
        trash.bottom <= row.bottom
      );
    });
  await publicSlot.click();
  await publicSlot.hover();
  await expect(directory.getByRole('button', { name: 'remove Zulu from radio' })).toHaveCount(0);
  await summit.hover();
  await rowRemove.hover();
  await rowRemove.click();
  await expect(removeDialog.getByText('#summit-check', { exact: true })).toBeVisible();
  await removeDialog.getByRole('button', { name: 'cancel' }).click();
  await expect(rowRemove).toBeFocused();
  await expect(publicSlot).toHaveAttribute('aria-current', 'true');

  // Capturing the sidebar can scroll it. Take screenshots after the pointer gesture.
  await summit.hover();
  await expect.poll(removeIsPainted).toBe(true);
  await expect(rowMute).toBeVisible();
  const trashBox = (await rowRemove.boundingBox())!;
  const bellBox = (await rowMute.boundingBox())!;
  const directoryBox = (await directory.boundingBox())!;
  expect(trashBox.x).toBeGreaterThanOrEqual(bellBox.x + bellBox.width - 1);
  expect(trashBox.x + trashBox.width).toBeLessThanOrEqual(directoryBox.x + directoryBox.width);
  await capture('station-channel-controls');
  const sidebarCapture = test.info().outputPath('station-channel-sidebar.png');
  await directory.screenshot({ path: sidebarCapture });
  await test
    .info()
    .attach('station-channel-sidebar', { path: sidebarCapture, contentType: 'image/png' });
  await summit.click();
  const settings = (await command('channel', 'list')) as RadioSettings;
  const slot = settings.channels.find((entry) => entry.name === '#summit-check')!;
  receiveChannel(slot.slot, 'Juniper: summit archive check');
  const history = station.getByRole('region', { name: 'message history' });
  await expect(history.getByText('summit archive check', { exact: true })).toBeVisible();
  await station.mouse.move(0, 0);
  await history.focus();
  await expect(history).toBeFocused();
  await expect.poll(removeIsPainted).toBe(true);
  await expect.poll(trashFitsRow).toBe(true);
  const remove = station.getByRole('button', { name: 'remove channel from radio' });
  await remove.click();
  await expect(removeDialog.getByText('#summit-check', { exact: true })).toBeVisible();
  await removeDialog.getByRole('button', { name: 'cancel' }).click();
  await expect(remove).toBeFocused();
  await station.mouse.move(0, 0);
  await summit.focus();
  await station.keyboard.press('Tab');
  await expect(rowMute).toBeFocused();
  await station.keyboard.press('Tab');
  await expect(rowRemove).toBeFocused();
  await expect.poll(removeIsPainted).toBe(true);
  await station.keyboard.press('Enter');
  await expect(removeDialog.getByText('#summit-check', { exact: true })).toBeVisible();
  await removeDialog.getByRole('button', { name: 'remove channel' }).click();
  await expect(removeDialog).toHaveCount(0);
  await expect(
    station.getByText('archived conversation · read only', { exact: true }),
  ).toBeVisible();
  await expect(history.getByText('summit archive check', { exact: true })).toBeVisible();
  await expect(remove).toHaveCount(0);
  await summit.hover();
  await expect(rowRemove).toHaveCount(0);
  expect(
    ((await command('channel', 'list')) as RadioSettings).channels.some(
      (c) => c.slot === slot.slot,
    ),
  ).toBe(false);
  await station.getByRole('button', { name: 'Zulu', exact: true }).click();
  await expect(remove).toHaveCount(0);
}
