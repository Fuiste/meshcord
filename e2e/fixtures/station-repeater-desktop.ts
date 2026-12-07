import { expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';

export async function verifyStationRepeater(
  page: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  capture: (name: string) => Promise<void>,
) {
  await page.getByRole('button', { name: 'network', exact: true }).click();
  await page.getByRole('button', { name: 'Ridge Relay', exact: true }).click();
  const inspector = page.getByRole('dialog', { name: 'Ridge Relay' });
  const panel = page.getByRole('region', { name: 'repeater management' });
  await expect(panel.getByRole('button', { name: 'request status' })).toBeDisabled();
  await inspector.getByRole('button', { name: 'paths', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'discover and trace path' })).toBeDisabled();
  await inspector.getByRole('button', { name: 'manage', exact: true }).click();
  await panel.getByRole('button', { name: 'query public regions' }).click();
  await expect(
    panel.getByRole('list', { name: 'observed public regions' }).getByRole('listitem'),
  ).toHaveText(['#valley', '#ridge']);
  await panel.getByLabel('repeater password').fill('fixture-admin');
  if (process.platform === 'win32') await panel.getByLabel('remember on this device').check();
  await panel.getByRole('button', { name: 'log in', exact: true }).click();
  await expect(panel).toContainText('access · admin');
  if (process.platform === 'win32')
    await expect(panel.getByRole('button', { name: 'forget saved admin password' })).toBeVisible();
  await inspector.getByRole('button', { name: 'overview', exact: true }).click();
  await panel.getByRole('button', { name: 'request status' }).click();
  await expect(panel).toContainText('4180');
  await panel.getByRole('button', { name: 'request telemetry' }).click();
  await expect(panel).toContainText('18.7');
  await expect(panel.getByRole('region', { name: 'station status', exact: true })).toContainText(
    '4180',
  );
  const pin = inspector.getByRole('button', { name: 'pin voltage · channel 0 to watchlist' });
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await inspector.getByRole('button', { name: 'add to favorites' }).click();
  await expect(inspector.getByRole('button', { name: 'remove from favorites' })).toBeVisible();
  await capture('station-node-overview');
  await inspector.getByRole('button', { name: 'paths', exact: true }).click();
  await panel.getByRole('button', { name: 'discover and trace path' }).click();
  await expect(panel.getByRole('region', { name: 'discovered route', exact: true })).toContainText(
    '2122',
  );
  await expect(panel.getByRole('region', { name: 'path trace', exact: true })).toContainText(
    'return snr · 8 db',
  );
  const recorded = inspector.getByRole('region', { name: 'recorded paths' });
  await expect(recorded.getByRole('listitem').filter({ hasText: 'your radio' })).toContainText(
    '8 dB snr',
  );
  await inspector.getByRole('button', { name: 'manage', exact: true }).click();
  await panel.getByRole('button', { name: 'inspect setting' }).click();
  await panel.getByLabel('new repeater value').fill('Evening Ridge');
  await panel.getByRole('button', { name: 'apply repeater setting' }).click();
  await expect(panel).toContainText('name · Evening Ridge');
  await panel.getByRole('button', { name: 'inspect neighbors' }).click();
  const neighbors = panel.getByRole('table', { name: 'neighbors reported by this repeater' });
  await expect(neighbors.getByRole('row', { name: /dead0011/ })).toContainText('-4.25 dB');
  await expect(neighbors.getByRole('row', { name: /dead0022/ })).toContainText('0 dB');
  await panel.getByRole('button', { name: 'log out', exact: true }).click();
  await expect(panel).toContainText('log in to request live readings');
  if (process.platform === 'win32') {
    await panel.getByRole('button', { name: 'log in as saved admin' }).click();
    await expect(panel).toContainText('access · admin');
    await panel.getByRole('button', { name: 'log out', exact: true }).click();
    await expect(panel).toContainText('log in to request live readings');
    await panel.getByRole('button', { name: 'forget saved admin password' }).click();
    await expect(panel.getByRole('button', { name: 'log in as saved admin' })).toHaveCount(0);
  }
  await inspector.getByRole('button', { name: 'close details' }).click();

  // Watchlist, history and peer navigation are local. Count frames directed at other
  // nodes, excluding periodic reads of the local companion's battery, stats and inbox.
  const nodeCommands = new Set([2, 3, 26, 27, 29, 36, 39, 50, 52, 57]);
  const offset = radio.commands.length;
  const sentToMesh = () => radio.commands.slice(offset).filter((id) => nodeCommands.has(id));
  await page.reload();
  await page.getByRole('button', { name: 'network', exact: true }).click();
  await page.getByRole('button', { name: 'favorites · watchlist' }).click();
  const watch = page.getByRole('region', { name: 'favorite nodes' });
  const readings = watch.getByRole('list', { name: 'pinned readings' });
  await expect(readings.getByRole('button')).toContainText('4.18 V');
  await capture('station-node-watchlist');
  await readings.getByRole('button', { name: /voltage.*channel 0/ }).click();
  const history = inspector.getByRole('region', { name: 'node readings' });
  await expect(history.getByRole('combobox', { name: 'reading', exact: true })).toHaveValue(
    'telemetry:0:voltage:value',
  );
  await expect(history.getByRole('img', { name: /voltage over time/ })).toBeInViewport({
    ratio: 0.95,
  });
  await history.getByRole('button', { name: 'all', exact: true }).click();
  await expect(history.getByRole('combobox', { name: 'inspect observation' })).toContainText(
    '4.18 V',
  );
  await capture('station-node-history');
  await inspector.getByRole('button', { name: 'close details' }).click();
  await page.getByRole('button', { name: 'contacts', exact: true }).click();
  await page.getByRole('button', { name: 'Ridge Mobile', exact: true }).click();
  const mobile = page.getByRole('dialog', { name: 'Ridge Mobile' });
  await expect(mobile).toContainText('no recorded readings');
  await expect(mobile.getByRole('button', { name: 'manage', exact: true })).toHaveCount(0);
  await mobile.getByRole('button', { name: 'close details' }).click();
  await page.getByRole('button', { name: 'Creek Sensor', exact: true }).click();
  const sensor = page.getByRole('dialog', { name: 'Creek Sensor' });
  await expect(sensor).toContainText('no recorded readings');
  expect(sentToMesh()).toEqual([]);
  await sensor.getByRole('button', { name: 'request sensor readings' }).click();
  await expect(
    sensor.getByRole('button', { name: 'history for altitude · channel 7' }),
  ).toContainText('-32 m');
  await expect(
    sensor.getByRole('button', { name: 'history for temperature · channel 12' }),
  ).toContainText('9.3 °C');
  await expect(sensor.getByRole('button', { name: /history for voltage/ })).toHaveCount(0);
  expect(sentToMesh()).toEqual([39]);
  await sensor.getByRole('button', { name: 'close details' }).click();
}
