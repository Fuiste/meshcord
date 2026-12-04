import { expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';
import { openStationTool } from './station-tool';

export async function verifyBroadcasts(
  station: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
  capture: (name: string) => Promise<void>,
) {
  await openStationTool(station, 'broadcasts');
  await expect(
    station.getByRole('navigation', { name: 'broadcast slots' }).getByRole('button'),
  ).toHaveCount(12);
  await expect(
    station.getByRole('checkbox', { name: 'run scheduled broadcasts' }),
  ).not.toBeChecked();
  const before = radio.channelSends.length;
  await station.getByRole('textbox', { name: 'name', exact: true }).fill('trail check-in');
  await station
    .getByRole('textbox', { name: 'broadcast text' })
    .fill('fixture check-in at west lookout');
  const select = station.getByRole('combobox', { name: 'add a broadcast target' });
  const value = await select
    .locator('option')
    .filter({ hasText: 'Alpha · channel' })
    .getAttribute('value');
  if (!value) throw new Error('missing fixture channel target');
  await select.selectOption(value);
  await station.getByRole('button', { name: 'save broadcast' }).click();
  const send = station.getByRole('button', { name: 'send now' });
  await expect(send).toBeEnabled();
  const list = (await cli('schedule', 'list')) as {
    enabled: boolean;
    slots: { definition: { label: string } | null; next_due: number | null }[];
  };
  expect(list.enabled).toBe(false);
  expect(list.slots[0]).toMatchObject({ definition: { label: 'trail check-in' }, next_due: null });
  expect(radio.channelSends).toHaveLength(before);
  await send.click();
  await expect.poll(() => radio.channelSends.length).toBe(before + 1);
  await expect(station.getByText(/manual · queued/)).toBeVisible();
  await station.getByText(/manual · queued/).click();
  await expect(station.locator('main details')).toContainText('listening');
  await capture('station-broadcasts');
}
