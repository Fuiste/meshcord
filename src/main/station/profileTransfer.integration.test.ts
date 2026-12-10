import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { acquireLocalStation } from './localServer';
import { stageLegacyProfile } from './profileCapture';
import { exportStationProfile } from './profileExport';
import { downloadProfile, previewProfile } from './profileTransferClient';
import { profileTransfers } from './profileTransferHttp';
import { openStationStore } from './store';

it('uploads a reviewed client capture and downloads a verified snapshot across a local socket', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mesh-transfer-'));
  const profile = join(root, 'station'),
    client = join(root, 'client'),
    donor = join(client, 'donor');
  await mkdir(donor, { recursive: true });
  const source = new DatabaseSync(join(donor, 'mesh-client.db'));
  source.exec(
    "CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY, public_key TEXT); CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY); CREATE TABLE app_settings(key TEXT,value TEXT); INSERT INTO app_settings VALUES('chatLastRead:meshcore','{}')",
  );
  source.close();
  const requests: string[] = [];
  const transfer = profileTransfers(profile, (action, src, dst) => {
    expect(action).toBe('export');
    expect(src).toBe(profile);
    expect(dst.startsWith(profile)).toBe(true);
    return exportStationProfile(src, dst);
  });
  const station = await acquireLocalStation(profile, () => {
    const db = openStationStore(join(profile, 'station.sqlite'));
    return Promise.resolve({
      handler: (req, res) => {
        const url = new URL(req.url!, 'http://fixture');
        requests.push(url.pathname);
        void transfer(req, res, url, new AbortController().signal).catch(() => {
          res.writeHead(500);
          res.end();
        });
      },
      close: () => {
        db.close();
        return Promise.resolve();
      },
    });
  });
  try {
    const receipt = await previewProfile(profile, donor, (_action, src, dst) =>
      stageLegacyProfile(src, dst),
    );
    await rm(donor, { recursive: true });
    const stage = new DatabaseSync(join(profile, 'imports', receipt.capture_id + '.sqlite'), {
      readOnly: true,
    });
    try {
      expect(JSON.parse(String(stage.prepare('SELECT json FROM manifest').get()?.json))).toEqual(
        receipt,
      );
    } finally {
      stage.close();
    }
    const file = join(client, 'copy.sqlite');
    const out = await downloadProfile(profile, file);
    expect(out.bytes).toBe((await readFile(file)).byteLength);
    await expect(downloadProfile(profile, file)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(requests).toEqual([
      '/v1/profile/captures/' + receipt.capture_id,
      '/v1/profile/export',
      '/v1/profile/export',
    ]);
  } finally {
    await station.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60_000);
