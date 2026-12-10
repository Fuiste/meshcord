import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';

import { analyzerChannelKey } from '../src/main/station/analyzerChannelIdentity';
import { privateDirectory } from '../src/main/station/localPermissions';
import { meshcoreSentGroupDigest } from '../src/main/station/meshcoreRepeat';
import { openStationStore } from '../src/main/station/store';
import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  stationTestRuntime,
} from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

test('a radio receipt promotes an analyzer message in place while replying', async () => {
  test.setTimeout(60_000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
  const home = join(root, 'stations');
  const profile = join(home, 'default');
  await mkdir(home, { recursive: true, mode: 0o700 });
  await privateDirectory(profile, true);
  const radio = await startMeshcoreRadio();
  const radioId = Buffer.alloc(32);
  radioId.writeUInt32LE(171);
  const radio_id = radioId.toString('hex');
  const name = '#field';
  const key = analyzerChannelKey(name)!;
  radio.setChannel(1, name, key);
  const store = openStationStore(join(profile, 'station.sqlite'));
  const { cli, runtime } = stationTestRuntime();
  const env = { ...process.env, MESHCORD_STATION_HOME: home };
  const clock = Math.floor(Date.now() / 1000);
  const sender = 'Tideline';
  const body = 'is the north landing open?';
  let draftKey: string;
  try {
    const { conversation_id } = store.saveChannel({
      radio_id,
      name,
      channel_index: 1,
      fingerprint: createHash('sha256').update(key).digest('hex'),
    });
    draftKey = 'meshcord.station.draft.default.' + conversation_id;
    store.saveDevice({
      device_id: 'fixture',
      transport: 'tcp',
      host: '127.0.0.1',
      port: radio.port,
    });
    store.verifyDeviceRadio('fixture', radio_id, 'Test Radio');
    const config = {
      source_id: 'field',
      name: 'field analyzer',
      base_url: 'https://example.invalid',
      radio_id,
      enabled: true,
      bindings: [{ conversation_id, channel: name }],
    };
    store.saveAnalyzerSource(config, 'enable');
    const source = store.analyzerSources().sources[0];
    store.analyzerBatch(
      'field',
      conversation_id,
      source.revision,
      [
        {
          observation_id: 'first',
          group_digest: meshcoreSentGroupDigest(key, sender, body, clock),
          sender,
          text: body,
          timestamp: clock * 1000,
          observed_at: Date.now(),
          observers: ['ferry terminal'],
        },
      ],
      Date.now(),
      false,
    );
    store.saveAnalyzerSource({ ...config, enabled: false }, 'pause');
  } finally {
    store.close();
  }
  const server = spawn(runtime, [cli, 'serve'], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let diagnostic = '';
  server.stderr.on('data', (chunk: Buffer) => {
    diagnostic = (diagnostic + chunk.toString()).slice(-1500);
  });
  const stopped = once(server, 'exit');
  let app: LaunchedApp | undefined;
  try {
    await expect
      .poll(
        async () => {
          if (server.exitCode !== null) throw new Error('fixture station exited: ' + diagnostic);
          return access(join(profile, 'station-local', 'endpoint.json')).then(
            () => true,
            () => false,
          );
        },
        { timeout: 20000 },
      )
      .toBe(true);
    await promisify(execFile)(runtime, [cli, '--json', 'radio', 'connect', 'fixture'], {
      env,
      windowsHide: true,
    });
    app = await launchApp({ stationHome: home });
    const page = app.page;
    await page.evaluate((key) => {
      localStorage.setItem(key, 'checking now');
      localStorage.setItem(key + '.reply', '@[Tideline#1800000000]');
    }, draftKey);
    await page.getByRole('button', { name: 'open station', exact: true }).click();
    await page.getByRole('button', { name: 'chat', exact: true }).click();
    await page.getByRole('button', { name, exact: true }).click();
    const draft = page.getByRole('textbox', { name: 'message ' + name });
    await expect(draft).toHaveValue('checking now');
    await draft.press('Enter');
    await expect.poll(() => radio.channelSends[0]?.text).toBe('@[Tideline] checking now');
    await expect(draft).toHaveValue('');
    expect(await page.evaluate((key) => localStorage.getItem(key + '.reply'), draftKey)).toBeNull();
    const row = page.locator('article').filter({ hasText: body });
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: 'analyzer only · message details' }).click();
    const details = page.getByRole('complementary', { name: 'message inspector' });
    await expect(details).toContainText('no local receipt');
    await expect(details).toContainText('ferry terminal');
    if (process.env.MESHCORD_TOUR_CAPTURE === '1') {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: test.info().outputPath('station-shadow-message.png') });
    }
    await page.getByRole('button', { name: 'close message details' }).click();
    await row.hover();
    await row.getByRole('button', { name: 'reply to message' }).click();
    await draft.fill('the landing is open');
    radio.receiveChannel(1, sender + ': ' + body, clock, { snr: 4, hops: 2 });
    await expect(row).not.toHaveAttribute('data-shadow', 'true');
    await expect(row).toHaveCount(1);
    await expect(draft).toHaveValue('the landing is open');
    await draft.press('Enter');
    await expect.poll(() => radio.channelSends[1]?.text).toBe('@[Tideline] the landing is open');
  } finally {
    try {
      if (app) await closeApp(app);
    } finally {
      server.kill();
      await stopped;
      await radio.close();
      await disposeUserData(root);
    }
  }
});
