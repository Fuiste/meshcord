import { removeFixture } from './station-benchmark-directory.mjs';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { cpus, totalmem, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import {
  seedStationBenchmark,
  fixtureRadios,
  messageCount,
  contactCount,
} from './station-benchmark-fixture.mjs';
import { installPaintProbe, observeFrameScenario, untilPaint } from './station-benchmark-paint.mjs';
import { runStationSoak } from './station-soak.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url))),
  home = await mkdtemp(join(tmpdir(), 'meshcord-paint-'));
const packagePath = resolve(
  process.env.MESHCORD_BENCH_PACKAGE ?? join(root, 'release/station/win-unpacked'),
);
const softwareCompositor = process.env.MESHCORD_BENCH_SOFTWARE === '1';
const sampleCount = Number(process.env.MESHCORD_BENCH_SAMPLES ?? 200);
const soakMinutes = Number(process.env.MESHCORD_BENCH_SOAK_MINUTES ?? 0);
const soakCycles = Number(process.env.MESHCORD_BENCH_SOAK_CYCLES ?? 20);
if (
  !Number.isFinite(soakMinutes) ||
  soakMinutes < 0 ||
  soakMinutes > 60 ||
  !Number.isInteger(soakCycles) ||
  soakCycles < 1 ||
  soakCycles > 100
)
  throw Error('invalid soak duration or cycles');
if (!Number.isInteger(sampleCount) || sampleCount < 1 || sampleCount > 1000)
  throw Error('invalid sample count');
const warm = Math.min(12, sampleCount),
  exec = promisify(execFile);
const prof = join(home, 'stations', 'default'),
  filename = join(prof, 'station.sqlite'),
  pack = join(home, 'package'),
  bin = join(pack, 'resources', 'station');
const env = {
    ...process.env,
    MESHCORD_STATION_HOME: dirname(prof),
    MESHCORD_CLIENT_HOME: join(home, 'client'),
  },
  node = join(bin, 'node.exe'),
  entry = join(bin, 'meshcord.cjs');
const cli = async (...args) =>
  JSON.parse(
    (
      await exec(node, [entry, '--json', ...args], {
        env,
        cwd: bin,
        windowsHide: true,
        timeout: 30000,
      })
    ).stdout,
  );
const sha = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const metric = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Object.fromEntries([
    ['samples', values.length],
    ...[50, 95, 99].map((q) => [
      'p' + q + '_ms',
      +sorted[Math.ceil((q / 100) * sorted.length) - 1].toFixed(2),
    ]),
  ]);
};
const elapsed = (a, b) => Number(b - a) / 1e6;
let server,
  serverExit,
  watch,
  app,
  radio,
  background,
  reader,
  stopMedia = false,
  watchLines = 0;
try {
  await cp(packagePath, pack, { recursive: true });
  await mkdir(dirname(prof), { recursive: true });
  await build({
    entryPoints: {
      client: 'src/main/station/storeWorker.ts',
      radio: 'e2e/fixtures/meshcore-radio.ts',
      wire: 'src/shared/meshcordMedia/wire.ts',
      api: 'src/main/station/clientApi.ts',
      permissions: 'src/main/station/localPermissions.ts',
    },
    outdir: home,
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    bundle: true,
    absWorkingDir: root,
  });
  const require = createRequire(join(home, 'benchmark.cjs'));
  await require('./permissions.cjs').privateDirectory(prof, true);
  const { startStationStoreWorker } = require('./client.cjs'),
    { startMeshcoreRadio } = require('./radio.cjs'),
    { stationQuery } = require('./api.cjs');
  const { envelopeText, encodeData, packetCapacity } = require('./wire.cjs');
  const key = Buffer.alloc(32);
  key.writeUInt32LE(171);
  const radioKey = key.toString('hex');
  radio = await startMeshcoreRadio(171);
  radio.setChats(
    Array.from({ length: 16 }, (_, i) => 'field ' + i),
    [],
  );
  const radioContacts = Array.from({ length: 500 }, (_, i) =>
    radio.addChatContact(2000 + i, 'fixture station ' + i),
  );
  if (soakMinutes)
    for (let i = 0; i < 50; i++)
      radio.setContactPosition(radioContacts[i], 47.5 + i / 100, -122.4 + i / 120);
  // The copied package's worker creates the profile, even when the source checkout has a newer schema.
  const seed = await startStationStoreWorker(filename, join(bin, 'station-store-worker.cjs'));
  await seedStationBenchmark(seed, filename, {
    radios: [radioKey, fixtureRadios[1]],
    channelName: (r, i) => (r === 0 ? 'field ' : 'hill ') + i,
    fingerprint: (_r, i) =>
      createHash('sha256')
        .update(Buffer.alloc(16, i + 1))
        .digest('hex'),
    contactKey: (r, i) => (r === 0 ? radioContacts[i] : undefined),
  });
  const native = await exec(
    node,
    [
      '-e',
      "const p=require('node:path');for(const n of ['serialport','classic-level']){const f=require.resolve(n);if(!f.startsWith(process.cwd()+p.sep))process.exit(2);require(f);}process.stdout.write(process.version);",
    ],
    { cwd: bin, env, windowsHide: true },
  );
  const clock = join(
    root,
    'scripts',
    soakMinutes ? 'station-soak-probe.cjs' : 'station-benchmark-clock.cjs',
  );
  server = spawn(node, [entry, 'serve'], {
    cwd: bin,
    env: {
      ...env,
      MESHCORD_PAINT_FIXTURE: home,
      NODE_OPTIONS: '--require="' + clock.replaceAll('\\', '/') + '"',
    },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let diagnostic = '';
  server.stderr.on('data', (chunk) => {
    diagnostic = (diagnostic + chunk.toString()).slice(-1000);
  });
  serverExit = once(server, 'exit');
  let online = false,
    lastError = '';
  for (let i = 0; i < 80; i++) {
    try {
      await cli('station', 'status');
      online = true;
      break;
    } catch (cause) {
      lastError = String(cause.stderr ?? cause.message).slice(-400);
      if (server.exitCode !== null) break;
      await delay(100);
    }
  }
  assert(online, 'packaged station did not start: ' + diagnostic + ' ' + lastError);
  const device = await cli('radio', 'add-tcp', '127.0.0.1', String(radio.port));
  await cli('radio', 'connect', device.device_id);
  const status = await cli('station', 'status');
  assert.equal(status.radios[0].radio_id, radioKey);
  watch = spawn(node, [entry, 'chat', 'watch', '--ndjson', '--after', status.cursor], {
    cwd: bin,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  watch.stdout.on('data', (chunk) => {
    watchLines += chunk.toString().split('\n').length - 1;
  });
  watch.stderr.resume();
  app = await electron.launch({
    executablePath: join(pack, 'meshcord-station.exe'),
    args: [
      '--user-data-dir=' + join(home, 'desktop'),
      ...(softwareCompositor ? ['--disable-gpu'] : []),
    ],
    env,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole('button', { name: 'open station', exact: true }).click();
  await page.locator('.station-row').first().waitFor();
  await page.bringToFront();
  if (!soakMinutes) await installPaintProbe(app, page);
  reader = new DatabaseSync(filename, { readOnly: true });
  assert.equal(reader.prepare('SELECT count(*) AS n FROM message').get().n, messageCount);
  assert.equal(reader.prepare('SELECT count(*) AS n FROM contact').get().n, contactCount);
  const query = (p, opts) => stationQuery(prof, p, opts);
  if (soakMinutes) {
    await runStationSoak({
      app,
      page,
      reader,
      radio,
      server,
      watch,
      home,
      minutes: soakMinutes,
      cycles: soakCycles,
      watchLines: () => watchLines,
      hash: await sha(join(pack, 'resources', 'app.asar')),
      stationHash: await sha(entry),
      node: native.stdout,
    });
  } else {
    let token = 0,
      mediaParts = 0,
      completedTransfers = 0,
      activeMedia = false,
      mediaError;
    const count = sampleCount + warm;
    async function mediaTraffic() {
      radio.setMediaRoute(true);
      let sid = 8100;
      while (!stopMedia) {
        ++sid;
        const packets = 120;
        radio.receiveChannel(
          5,
          'Bench: ' +
            envelopeText({
              kind: 'voice',
              mode: 0,
              sid,
              packets,
              measure: 60,
              caption: 'background fixture',
            }),
        );
        const conversation = (await query('/v1/snapshot?radio=' + radioKey)).conversations.find(
          (c) => c.name === 'field 5',
        );
        let artifact;
        for (let i = 0; i < 250 && !artifact; i++) {
          artifact = (
            await query('/v1/media?conversation=' + conversation.conversation_id)
          ).artifacts.find((a) => a.sid === sid);
          if (!artifact) await delay(15);
        }
        assert(artifact, 'missing background announcement');
        await query('/v1/commands', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'media.fetch',
            command_id: 'bench-media-' + sid,
            radio_id: radioKey,
            artifact_id: artifact.artifact_id,
            allow_cleartext: false,
          }),
        });
        activeMedia = true;
        for (let p = 0; p < packets && !stopMedia; p++) {
          radio.receiveMedia(5, encodeData(sid, p, Buffer.alloc(packetCapacity(0), 7)));
          mediaParts++;
          await delay(35);
        }
        if (!stopMedia) {
          let record;
          for (let i = 0; i < 80; i++) {
            record = await query('/v1/media/' + artifact.artifact_id);
            if (record.status === 'available') break;
            await delay(20);
          }
          assert.equal(record.status, 'available');
          completedTransfers++;
        }
      }
    }
    const samples = [];
    const presentation = {};
    for (const concurrent of [false, true]) {
      if (concurrent) {
        background = mediaTraffic().catch((e) => {
          mediaError = e;
        });
        for (let i = 0; !activeMedia && i < 250 && !mediaError; i++) await delay(30);
        if (mediaError) throw mediaError;
        assert(activeMedia);
      }
      const suffix = concurrent ? '_with_media' : '';
      const finishCached = await observeFrameScenario(app, page, metric);
      for (let i = 0; i < count; i++) {
        const name = 'field ' + ((i % 2) + 1);
        const dest = reader
          .prepare(
            'SELECT c.conversation_id,m.message_id,m.text FROM conversation c JOIN message m ON m.seq=c.last_seq WHERE c.radio_id=? AND c.name=?',
          )
          .get(radioKey, name);
        const target = page
          .locator('.station-row')
          .filter({ has: page.getByText(name, { exact: true }) });
        await target.scrollIntoViewIfNeeded();
        const box = await target.boundingBox();
        assert(box);
        const spec = { token: ++token, conversation: dest.conversation_id, text: dest.text };
        await page.evaluate((s) => window.meshcordBenchArm(s), spec);
        const start = await app.evaluate(
          ({ BrowserWindow }, point) => {
            const wc = BrowserWindow.getAllWindows()[0].webContents;
            const ns = process.hrtime.bigint();
            for (const type of ['mouseDown', 'mouseUp'])
              wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
            return ns.toString();
          },
          { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) },
        );
        const observed = await untilPaint(app, page, spec);
        if (observed.id) assert.equal(observed.id, dest.message_id);
        if (i >= warm)
          samples.push({
            kind: 'cached',
            concurrent,
            ms: elapsed(BigInt(start), observed.ns),
            ids: !!observed.id,
          });
      }
      presentation['cached' + suffix] = await finishCached();
      const target = await query('/v1/snapshot?radio=' + radioKey).then((s) =>
        s.conversations.find((c) => c.name === 'field 0'),
      );
      await page
        .locator('.station-row')
        .filter({ has: page.getByText('field 0', { exact: true }) })
        .click();
      const finishInbound = await observeFrameScenario(app, page, metric);
      for (let i = 0; i < count; i++) {
        const t = ++token,
          text = 'paint-in-' + t + '!',
          spec = { token: t, conversation: target.conversation_id, text };
        await page.evaluate((s) => window.meshcordBenchArm(s), spec);
        radio.receiveChannel(0, 'Bench: ' + text);
        const observed = await untilPaint(app, page, spec);
        if (i >= warm)
          samples.push({
            kind: 'inbound',
            concurrent,
            token: t,
            paint: observed.ns,
            marker_to_capture: observed.markerToCaptureMs,
            id: observed.id,
          });
      }
      presentation['inbound' + suffix] = await finishInbound();
    }
    stopMedia = true;
    await background;
    if (mediaError) throw mediaError;
    const clocks = async (file) =>
      new Map(
        (await readFile(join(home, file), 'utf8'))
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const row = JSON.parse(line);
            return [row.id, row];
          }),
      );
    const received = await clocks('received.ndjson'),
      committed = await clocks('committed.ndjson');
    for (const sample of samples.filter((v) => v.kind === 'inbound')) {
      const rx = received.get(sample.token),
        done = committed.get(sample.token);
      assert(rx && done, 'missing host timing observation');
      if (sample.id) assert.equal(sample.id, done.message);
      sample.ms = elapsed(BigInt(done.ns), sample.paint);
      sample.ingest = elapsed(BigInt(rx.ns), BigInt(done.ns));
      assert(sample.ms >= 0 && sample.ingest >= 0, 'inconsistent commit/presentation clock');
    }
    const observations = (await readFile(join(home, 'soak-0.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const last = observations.at(-1);
    const result = {
      station_io: {
        requests: last?.requests,
        response_bytes: last?.response_bytes,
        peak_store_queue: last?.queue_peak,
        sampled_at: last?.at,
      },
      samples: sampleCount,
      presentation_conditions: presentation,
      warmup_per_scenario: warm,
      fixture: {
        messages: messageCount,
        contacts: contactCount,
        channel_count: 32,
        radios: 2,
        cli_events: watchLines,
        media_parts: mediaParts,
        complete_media_transfers: completedTransfers,
      },
      verified_dom_message_ids: samples.every((s) => (s.kind === 'cached' ? s.ids : !!s.id)),
      environment: {
        compositor: softwareCompositor ? 'software' : 'default',
        gpu_compositing: await app.evaluate(({ app }) => app.getGPUFeatureStatus().gpu_compositing),
        package_sha256: await sha(join(pack, 'resources', 'app.asar')),
        station_sha256: await sha(entry),
        node: native.stdout,
        electron: await app.evaluate(() => process.versions.electron),
        os: release(),
        cpu: cpus()[0]?.model,
        memory_gib: Math.round(totalmem() / 2 ** 30),
        display: await app.evaluate(({ screen, BrowserWindow }) => {
          const d = screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds());
          return { hz: d.displayFrequency, scale: d.scaleFactor, ...d.size };
        }),
        power: (await exec('powercfg', ['/GETACTIVESCHEME'], { windowsHide: true })).stdout.trim(),
      },
      timings: {},
    };
    for (const concurrent of [false, true]) {
      const rows = samples.filter((s) => s.concurrent === concurrent),
        suffix = concurrent ? '_with_media' : '';
      result.timings['cached' + suffix] = metric(
        rows.filter((s) => s.kind === 'cached').map((s) => s.ms),
      );
      result.timings['commit_to_presented' + suffix] = metric(
        rows.filter((s) => s.kind === 'inbound').map((s) => s.ms),
      );
      const inbound = rows.filter((row) => row.kind === 'inbound');
      result.timings['commit_to_visible_marker' + suffix] = metric(
        inbound.map((row) => row.ms - row.marker_to_capture),
      );
      result.timings['visible_marker_to_capture' + suffix] = metric(
        inbound.map((row) => row.marker_to_capture),
      );
      result.timings['receive_to_commit' + suffix] = metric(
        rows.filter((s) => s.kind === 'inbound').map((s) => s.ingest),
      );
    }
    assert(watchLines > 0 && mediaParts > 0);
    console.log(JSON.stringify(result, null, 2));
    if (sampleCount >= 200) {
      assert(
        result.verified_dom_message_ids,
        'the packaged UI must identify the actual SQLite message in every sampled frame',
      );
      assert(completedTransfers > 0, 'the concurrent test must complete a media transfer');
      for (const key of [
        'cached',
        'cached_with_media',
        'commit_to_presented',
        'commit_to_presented_with_media',
      ])
        assert(result.timings[key].p95_ms < 100, key + ' exceeds the 100 ms p95 target');
    }
  }
} finally {
  stopMedia = true;
  await background?.catch(() => {});
  reader?.close();
  watch?.kill();
  if (app) await app.close();
  if (server && server.exitCode === null) {
    try {
      await cli('station', 'stop');
    } catch {
      server.kill();
    }
    await serverExit;
  }
  await radio?.close();
  await removeFixture(home, 'meshcord-paint-');
}
