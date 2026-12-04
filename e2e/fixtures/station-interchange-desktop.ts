import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type ElectronApplication, expect, type Page } from '@playwright/test';

export async function verifyInterchange(
  app: ElectronApplication,
  page: Page,
  dir: string,
  cli: (...args: string[]) => Promise<unknown>,
) {
  const choose = (path: string) =>
    app.evaluate(({ dialog }, output) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: output });
    }, path);
  const doc = join(dir, 'selected-report.json'),
    gpx = join(dir, 'selected-waypoint.gpx');
  await page.getByRole('button', { name: 'resolved', exact: true }).click();
  const detail = page.getByRole('region', { name: 'incident detail' });
  await choose(doc);
  await detail.getByRole('button', { name: 'export incident report (.json)' }).click();
  await expect(detail.getByRole('status')).toContainText('saved');
  const report = await readFile(doc, 'utf8');
  expect(JSON.parse(report)).toMatchObject({
    format: 'meshcord.incident',
    reference: 'valley',
    status: 'resolved',
    reported_position: null,
  });
  expect(report).not.toContain('shelter contacted by the desk');
  const selected = (await cli('incident', 'closed')) as {
    incidents: { incident_id: string; radio_id: string }[];
  };
  const target = selected.incidents[0],
    cliReport = join(dir, 'cli-report.json');
  await cli('incident', 'export', target.incident_id, cliReport, '--radio', target.radio_id);
  expect(await readFile(cliReport, 'utf8')).toBe(report);
  await page.getByRole('button', { name: 'map', exact: true }).click();
  await page.getByRole('button', { name: 'Juniper Base', exact: true }).click();
  const station = page.getByRole('region', { name: 'selected station' });
  await choose(gpx);
  await station.getByRole('button', { name: 'export waypoint (.gpx)' }).click();
  await expect(station.getByRole('status')).toContainText('saved');
  const content = await readFile(gpx, 'utf8');
  const points = await page.evaluate((xml) => {
    const parsed = new DOMParser().parseFromString(xml, 'application/xml');
    if (
      parsed.querySelector('parsererror') ||
      parsed.documentElement.namespaceURI !== 'http://www.topografix.com/GPX/1/1'
    )
      return [];
    return Array.from(parsed.getElementsByTagName('wpt'), (p) => ({
      lat: Number(p.getAttribute('lat')),
      lon: Number(p.getAttribute('lon')),
      name: p.querySelector('name')?.textContent,
    }));
  }, content);
  expect(points).toHaveLength(1);
  expect(points[0].name).toBe('Juniper Base');
  expect(points[0].lon).toBeCloseTo(-122.35);
  expect(points[0].lat).toBeCloseTo(47.62);
  const peers = (await cli(
    'contacts',
    'list',
    '--radio',
    target.radio_id,
    '--search',
    'Juniper Base',
  )) as { contacts: { public_key: string }[] };
  const cliPoint = join(dir, 'cli-point.gpx');
  await cli(
    'map',
    'export-point',
    peers.contacts[0].public_key,
    cliPoint,
    '--radio',
    target.radio_id,
  );
  expect(await readFile(cliPoint, 'utf8')).toBe(content);
  await expect(
    cli('map', 'export-point', peers.contacts[0].public_key, cliPoint, '--radio', target.radio_id),
  ).rejects.toThrow(/already exists/);
}
