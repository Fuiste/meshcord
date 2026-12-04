import { expect, type Page } from '@playwright/test';

export async function verifyStationRepeater(page: Page) {
  await page.getByRole('button', { name: 'network', exact: true }).click();
  await page.getByRole('button', { name: 'Ridge Relay', exact: true }).click();
  const panel = page.getByRole('region', { name: 'repeater management' });
  await panel.getByRole('button', { name: 'query public regions' }).click();
  await expect(
    panel.getByRole('list', { name: 'observed public regions' }).getByRole('listitem'),
  ).toHaveText(['#valley', '#ridge']);
  await panel.getByLabel('repeater password').fill('fixture-admin');
  await panel.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(panel).toContainText('access · admin');
  await panel.getByRole('button', { name: 'request status' }).click();
  await expect(panel).toContainText('4180');
  await panel.getByRole('button', { name: 'request telemetry' }).click();
  await expect(panel).toContainText('18.7');
  await panel.getByRole('button', { name: 'discover route' }).click();
  await expect(panel).toContainText('2122');
  await panel.getByRole('button', { name: 'trace discovered route' }).click();
  await expect(panel).toContainText('return snr · 8 db');
  await panel.getByRole('button', { name: 'inspect setting' }).click();
  await panel.getByLabel('new repeater value').fill('Evening Ridge');
  await panel.getByRole('button', { name: 'apply repeater setting' }).click();
  await expect(panel).toContainText('name · Evening Ridge');
  await panel.getByRole('button', { name: 'log out', exact: true }).click();
  await expect(panel).toContainText('log in to request live readings');
  await page.getByRole('dialog').getByRole('button', { name: 'close details' }).click();
}
