import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type ElectronApplication, expect, type Page } from '@playwright/test';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function verifyProfileTransfer(
  app: ElectronApplication,
  station: Page,
  root: string,
  capture: (name: string) => Promise<void>,
) {
  const directory = join(root, 'closed-source');
  await mkdir(directory);
  const path = join(directory, 'mesh-client.db');
  const donor = new DatabaseSync(path);
  try {
    donor.exec(`CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,adv_name TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY,payload TEXT,channel_idx INTEGER,radio_node_id INTEGER,sender_id INTEGER,sender_name TEXT,timestamp INTEGER);
      CREATE TABLE meshcord_channel_floods(radio TEXT);
      INSERT INTO meshcore_messages VALUES(1,'dry creek crossing',2,0,7,'ridge',1796300000),(2,'forgotten profile',2,19,7,'ridge',1796300001);`);
    donor.prepare('INSERT INTO meshcord_channel_floods(radio) VALUES(?)').run('11'.repeat(32));
  } finally {
    donor.close();
  }
  const original = sha256(await readFile(path));
  const output = join(root, 'exported-profile.sqlite');
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = () =>
        Promise.resolve({ canceled: false, filePaths: [files.directory] });
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: files.output });
    },
    { directory, output },
  );
  await station.getByRole('button', { name: 'switch profile' }).click();
  await station.getByRole('button', { name: 'import existing profile' }).click();
  const page = station.locator('main');
  await page.getByRole('button', { name: 'choose source folder' }).click();
  await expect(page.getByRole('heading', { name: 'import preview' })).toBeVisible();
  await expect(page).toContainText('unresolved identity');
  await capture('station-profile');
  await page.getByRole('button', { name: 'browse records' }).click();
  await expect(page).toContainText('no preserved records of this type');
  await page.getByRole('button', { name: 'import into default' }).click();
  await expect(page).toContainText('0 conflicts');
  await page.getByRole('button', { name: 'browse records' }).click();
  await page.locator('details').filter({ hasText: 'forgotten profile' }).locator('summary').click();
  await expect(page.getByText(/"payload": "forgotten profile"/)).toBeVisible();
  await page.getByRole('button', { name: 'export profile' }).click();
  await expect(page).toContainText('bytes · sha-256');
  const bytes = await readFile(output);
  expect(bytes.subarray(0, 15).toString('ascii')).toBe('SQLite format 3');
  await expect(page).toContainText(sha256(bytes));
  expect(sha256(await readFile(path))).toBe(original);
  await station.getByRole('button', { name: 'chat', exact: true }).click();
  await station.getByRole('button', { name: /^channel 2 \(imported\)(?:,|$)/ }).click();
  await expect(station.getByText('dry creek crossing', { exact: true }).last()).toBeVisible();
  await expect(station.getByRole('button', { name: 'send', exact: true })).toBeDisabled();
  await station.reload();
  await expect(station.getByRole('navigation', { name: 'station views' })).toBeVisible();
}
