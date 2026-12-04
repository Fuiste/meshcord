import { expect, type Page } from '@playwright/test';

export async function verifyRoomMembership(
  station: Page,
  capture: (name: string) => Promise<void>,
) {
  const rooms = station
    .getByRole('navigation', { name: 'station views' })
    .getByRole('button', { name: 'rooms', exact: true });
  const host = station.getByRole('combobox', { name: 'room host', exact: true });
  const selectRoom = async () => {
    await rooms.click();
    const option = host.locator('option').filter({ hasText: 'Alpha Room' });
    const key = await option.getAttribute('value');
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    await host.selectOption(key);
  };
  await selectRoom();
  const password = station.getByLabel('room password');
  await password.fill('fixture-denied');
  await station.getByRole('button', { name: 'join room' }).click();
  await expect(station.getByRole('alert').filter({ hasText: /rejected|denied/i })).toBeVisible();
  await expect(password).toHaveValue('');
  await station.getByRole('button', { name: 'join room' }).click();
  await expect(station.getByText('joined · read only', { exact: true })).toBeVisible();
  await station.getByRole('button', { name: 'open room chat' }).click();
  await expect(station.getByRole('heading', { name: /Alpha Room/ })).toBeVisible();
  await station.getByRole('textbox', { name: 'message Alpha Room' }).fill('guest draft');
  await expect(station.getByRole('button', { name: 'send', exact: true })).toBeDisabled();
  await selectRoom();
  await station.getByRole('button', { name: 'leave room' }).click();
  await expect(station.getByText('leave confirmed', { exact: true })).toBeVisible();
  await password.fill('fixture-writer');
  await station.getByRole('button', { name: 'join room' }).click();
  await expect(station.getByText('joined · read and write', { exact: true })).toBeVisible();
  await capture('station-rooms');
  expect(
    await station.evaluate(() =>
      Object.values(localStorage).some((value) => String(value).includes('fixture-writer')),
    ),
  ).toBe(false);
  await station.getByRole('button', { name: 'open room chat' }).click();
  await expect(station.getByRole('textbox', { name: 'message Alpha Room' })).toHaveValue(
    'guest draft',
  );
  await expect(station.getByRole('button', { name: 'send', exact: true })).toBeEnabled();
}
