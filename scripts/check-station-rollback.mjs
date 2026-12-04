import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { _electron as electron, expect } from '@playwright/test';

// Use the original packaged executable with a newly created donor and a loopback companion.
const [previous, packagedStation] = process.argv.slice(2);
if (!previous || !packagedStation)
  throw Error('pass the previous meshcord.exe and the rebuilt resources/station directory');
const runtime = resolve(packagedStation),
  old = await realpath(previous);
const packagedHash = createHash('sha256')
  .update(await readFile(join(dirname(old), 'resources', 'app.asar')))
  .digest('hex');
const temp = await realpath(await mkdtemp(join(tmpdir(), 'meshcord-rollback-'))),
  donor = join(temp, 'donor'),
  backup = join(temp, 'before-upgrade'),
  restored = join(temp, 'restored');
const settings = { ...process.env, MESHCORD_STATION_HOME: join(temp, 'stations') },
  node = join(runtime, 'node.exe'),
  entry = join(runtime, 'meshcord.cjs');
const run = promisify(execFile),
  cli = async (...args) =>
    JSON.parse(
      (
        await run(node, [entry, '--json', '--profile', 'rollback', ...args], {
          cwd: runtime,
          env: settings,
          windowsHide: true,
          timeout: 30000,
        })
      ).stdout,
    );
let app, radio, server, exited;
const original = 'fixture rollback channel history 731',
  draft = 'fixture unsent rollback draft 487';
async function launch(profile) {
  app = await electron.launch({
    executablePath: old,
    args: ['--disable-background-networking', '--user-data-dir=' + profile],
    env: settings,
  });
  const id = await app.evaluate(({ app: native }) => ({
    packaged: native.isPackaged,
    version: native.getVersion(),
    profile: native.getPath('userData'),
  }));
  assert.deepEqual(id, { packaged: true, version: '1.1.1', profile });
  await expect
    .poll(() => app.windows().some((w) => w.url().endsWith('/index.html')), { timeout: 45000 })
    .toBe(true);
  const page = app.windows().find((w) => w.url().endsWith('/index.html'));
  page.setDefaultTimeout(18000);
  return page;
}
async function tool(page, label) {
  await page.getByRole('button', { name: 'all tools', exact: true }).click();
  await page
    .locator('[data-panel-launcher]')
    .getByRole('button', { name: label, exact: true })
    .first()
    .click();
}
async function connect(page, first) {
  if (first) await page.getByRole('button', { name: 'choose a radio', exact: true }).click();
  else await tool(page, 'Connection');
  const disconnected = page.getByRole('radio', { name: 'TCP/IP', exact: true }),
    connected = page.getByRole('button', { name: 'Disconnect', exact: true });
  await expect(disconnected.or(connected).first()).toBeVisible({ timeout: 20000 });
  if (!(await connected.isVisible())) {
    await disconnected.click();
    await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
    await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
    await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  }
  await expect(connected).toBeVisible({ timeout: 20000 });
  await tool(page, 'Chat');
  await page
    .locator('#meshcord-conversations')
    .getByRole('button', { name: /^zulu(?:,|$)/i })
    .click();
}
try {
  await mkdir(donor);
  await build({
    entryPoints: ['e2e/fixtures/meshcore-radio.ts'],
    outfile: join(temp, 'fixture.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
  });
  radio = await createRequire(import.meta.url)(join(temp, 'fixture.cjs')).startMeshcoreRadio();
  const page = await launch(donor);
  await connect(page, true);
  radio.receiveChannel(0, 'field: ' + original);
  await expect(
    page.locator('[data-chat-scroll-root]').getByText(original, { exact: true }),
  ).toBeVisible();
  await page.locator('.meshcord-compose-row textarea').fill(draft);
  await page
    .locator('#meshcord-conversations')
    .getByRole('button', { name: /^alpha(?:,|$)/i })
    .click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('mesh-client:drafts:meshcore')))
    .toContain(draft);
  await app.close();
  app = undefined;
  await cp(donor, backup, { recursive: true });
  const before = createHash('sha256')
    .update(await readFile(join(donor, 'mesh-client.db')))
    .digest('hex');
  server = spawn(node, [entry, 'serve', '--profile', 'rollback'], {
    env: settings,
    cwd: runtime,
    windowsHide: true,
    stdio: 'ignore',
  });
  exited = once(server, 'exit');
  await expect
    .poll(
      async () => {
        try {
          return (await cli('station', 'status')).api_version;
        } catch {
          return 0;
        }
      },
      { timeout: 20000 },
    )
    .toBe(1);
  const preview = await cli('profile', 'preview', donor),
    applied = await cli('profile', 'apply', preview.capture_id, '--digest', preview.digest);
  assert.ok(applied.added > 0);
  const archive = await cli('profile', 'archive', '--kind', 'messages');
  assert.ok(
    archive.rows.some((r) => r.record.payload === original),
    'channel history in the rebuilt archive',
  );
  const drafts = await cli('profile', 'archive', '--kind', 'drafts');
  assert.ok(
    drafts.rows.some((r) => r.record.value === draft),
    'draft in the rebuilt archive',
  );
  assert.equal(
    createHash('sha256')
      .update(await readFile(join(donor, 'mesh-client.db')))
      .digest('hex'),
    before,
  );
  const flags = await cli('station', 'status');
  assert.deepEqual(flags.radios, []);
  await cli('station', 'stop');
  await exited;
  server = undefined;
  await cp(backup, restored, { recursive: true });
  const next = await launch(restored);
  await connect(next, false);
  await expect(
    next.locator('[data-chat-scroll-root]').getByText(original, { exact: true }),
  ).toBeVisible();
  await expect(next.locator('.meshcord-compose-row textarea')).toHaveValue(draft);
  console.log(
    JSON.stringify({
      version: '1.1.1',
      previous_archive_sha256: packagedHash,
      added: applied.added,
      donor_unchanged: true,
      reopened_channel: true,
      reopened_draft: true,
      radios_connected_by_import: 0,
    }),
  );
} finally {
  if (app) await app.close();
  if (server && server.exitCode === null) {
    server.kill();
    await Promise.race([exited, delay(5000)]);
  }
  await radio?.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
