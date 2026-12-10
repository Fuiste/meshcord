import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { build } from 'esbuild';

const hash = '2382f1532d4966b670adff02d69be2950a5a9bbbc58261d279b3c86e4135b02d';
const release =
  'https://github.com/Fuiste/meshcord/releases/download/v2.1.0/meshcord-cli-2.1.0-win-x64.zip';
const exec = promisify(execFile);
const scratch = await mkdtemp(join(tmpdir(), 'meshcord-v21-'));
const profiles = join(scratch, 'profiles');
process.env.MESHCORD_CLIENT_HOME = join(scratch, 'client');
const env = { ...process.env, MESHCORD_STATION_HOME: profiles };
const old = join(scratch, 'v21');
const current = resolve(process.argv[3] || 'release/station/win-unpacked/resources/station');
const profile = 'upgrade';

async function fileHash(path) {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(path)) digest.update(bytes);
  return digest.digest('hex');
}

const cli = (runtime, ...args) => cliFor(profile, runtime, ...args);
async function cliFor(targetProfile, runtime, ...args) {
  const { stdout } = await exec(
    join(runtime, 'node.exe'),
    [join(runtime, 'meshcord.cjs'), ...args, '--profile', targetProfile, '--json'],
    { env, windowsHide: true, timeout: 15000 },
  );
  return JSON.parse(stdout);
}

async function eventually(check, ms = 12000) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() >= until) throw error;
      await delay(100);
    }
  }
}

async function withStation(runtime, run, targetProfile = profile) {
  const child = spawn(
    join(runtime, 'node.exe'),
    [join(runtime, 'meshcord.cjs'), 'serve', '--profile', targetProfile],
    { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', (message) => {
    diagnostic = (diagnostic + message).slice(-1000);
  });
  const exit = new Promise((done, fail) => {
    child.once('error', fail);
    child.once('close', done);
  });
  try {
    await Promise.race([
      eventually(() => cliFor(targetProfile, runtime, 'station', 'status')),
      exit.then(() => {
        throw new Error('station exited during startup: ' + diagnostic);
      }),
    ]);
    await run();
    await cliFor(targetProfile, runtime, 'station', 'stop');
    await eventually(() => assert.notEqual(child.exitCode, null));
    assert.equal(await exit, 0, diagnostic);
  } finally {
    if (child.exitCode === null) child.kill();
    await exit;
  }
}

try {
  const zip = process.argv[2] ? resolve(process.argv[2]) : join(scratch, 'baseline.zip');
  if (!process.argv[2]) {
    const response = await fetch(release, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw Error('v2.1.0 asset download failed: ' + response.status);
    await pipeline(response.body, createWriteStream(zip, { flags: 'wx' }));
  }
  assert.equal(await fileHash(zip), hash, 'published v2.1.0 portable cli checksum');
  await mkdir(old);
  await exec('tar.exe', ['-xf', zip, '-C', old], { windowsHide: true, timeout: 90000 });
  const harness = join(scratch, 'fixture.cjs');
  const require = createRequire(import.meta.url);
  const electron = require.resolve('electron');
  await build({
    stdin: {
      contents:
        "export { startMeshcoreRadio } from './e2e/fixtures/meshcore-radio'; export { createDesktopClient } from './src/main/station/desktopClient';",
      resolveDir: resolve('.'),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    outfile: harness,
    alias: { electron },
    external: [electron, 'serialport', 'classic-level'],
  });
  const { startMeshcoreRadio, createDesktopClient } = (await import(pathToFileURL(harness).href))
    .default;
  const radio = await startMeshcoreRadio();
  const desktop = createDesktopClient(
    () => assert.fail('desktop attempted to launch another station'),
    () => join(profiles, profile),
  );
  const backup = join(scratch, 'before-upgrade.sqlite');
  let thread, ids, cursor, backupHash;
  try {
    await withStation(old, async () => {
      const { device_id } = await cli(old, 'radio', 'add-tcp', '127.0.0.1', String(radio.port));
      const { radio_id } = await cli(old, 'radio', 'connect', device_id);
      const initial = await desktop.open(profile);
      assert.equal(initial.api_version, 1);
      thread = initial.conversations.find((item) => item.channel_index === 0);
      assert.equal(thread.radio_id, radio_id);
      assert.ok(
        (await cli(current, 'chat', 'list')).conversations.some(
          (item) => item.conversation_id === thread.conversation_id,
        ),
      );
      radio.receiveChannel(0, 'fixture: first', 123);
      radio.receiveChannel(0, 'fixture: second', 124);
      const messages = await eventually(async () => {
        const page = await desktop.history(profile, thread.conversation_id);
        assert.equal(page.messages.length, 2);
        return page.messages;
      });
      ids = ['first', 'second'].map((text) => messages.find((row) => row.text === text).message_id);
      await cli(
        current,
        'chat',
        'read',
        thread.conversation_id,
        '--through',
        ids[0],
        '--radio',
        radio_id,
      );
      const before = await desktop.snapshot(profile);
      assert.equal(
        before.conversations.find((row) => row.conversation_id === thread.conversation_id)
          .unread_count,
        1,
      );
      cursor = before.cursor;
      const archive = await cli(old, 'profile', 'export', backup);
      backupHash = await fileHash(backup);
      assert.equal(backupHash, archive.sha256);
      assert.equal((await stat(backup)).size, archive.bytes);
      console.log('v2.1 station accepted the current cli read command and desktop history client');
    });
    await withStation(current, async () => {
      const inventory = await cli(old, 'station', 'status');
      assert.equal(
        inventory.conversations.find((row) => row.conversation_id === thread.conversation_id)
          .unread_count,
        1,
      );
      const page = await cli(old, 'chat', 'history', thread.conversation_id);
      assert.deepEqual(page.messages.map((row) => row.message_id).sort(), [...ids].sort());
      await cli(
        old,
        'chat',
        'read',
        thread.conversation_id,
        '--through',
        ids[1],
        '--radio',
        thread.radio_id,
      );
      const after = await desktop.open(profile);
      assert.equal(
        after.conversations.find((row) => row.conversation_id === thread.conversation_id)
          .unread_count,
        0,
      );
      // Replay from the last v2.1 checkpoint, including the post-upgrade read.
      const changes = await Promise.race([
        (async () => {
          for (;;) {
            const page = await desktop.changed(profile, cursor);
            assert.notEqual(page, 'resync');
            for (const change of page) {
              cursor = change.cursor;
              if (
                change.kind === 'conversation.updated' &&
                change.conversation_id === thread.conversation_id
              )
                return change;
            }
          }
        })(),
        delay(10000, undefined, { ref: false }).then(() => {
          throw Error('v2.1 cursor did not resume');
        }),
      ]);
      assert.equal(changes.radio_id, thread.radio_id);
      desktop.cancelWatch();
      console.log(
        'current station preserved both message ids, the unread watermark and the v2.1 replay cursor; v2.1 cli read and wrote successfully',
      );
    });
    const restored = 'rollback';
    const rollbackDirectory = join(profiles, restored);
    // Let the released station create its current-user-only Windows profile.
    await withStation(
      old,
      async () => {
        const empty = await cliFor(restored, old, 'station', 'status');
        assert.deepEqual(empty.conversations, []);
      },
      restored,
    );
    assert.ok(
      !(await readdir(rollbackDirectory)).some((name) =>
        /^station\.sqlite-(wal|shm|journal)$/.test(name),
      ),
    );
    await rename(
      join(rollbackDirectory, 'station.sqlite'),
      join(rollbackDirectory, 'empty.sqlite'),
    );
    assert.equal(await fileHash(backup), backupHash);
    await copyFile(backup, join(rollbackDirectory, 'station.sqlite'), constants.COPYFILE_EXCL);
    await withStation(
      old,
      async () => {
        const state = await cliFor(restored, old, 'station', 'status');
        const row = state.conversations.find(
          (item) => item.conversation_id === thread.conversation_id,
        );
        assert.equal(row.radio_id, thread.radio_id);
        assert.equal(row.unread_count, 1);
        const page = await cliFor(restored, old, 'chat', 'history', thread.conversation_id);
        assert.deepEqual(
          page.messages.map((message) => message.message_id).sort(),
          [...ids].sort(),
        );
        console.log(
          'restored the verified pre-upgrade export with v2.1; both original message ids and the original read watermark matched',
        );
      },
      restored,
    );
  } finally {
    desktop.cancelWatch();
    await radio.close();
  }
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
