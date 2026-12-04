import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { removeFixture } from './station-benchmark-directory.mjs';
import {
  fixtureRadios as radios,
  messageCount,
  contactCount,
  seedStationBenchmark,
} from './station-benchmark-fixture.mjs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const folder = await mkdtemp(join(tmpdir(), 'meshcord-store-benchmark-'));
const filename = join(folder, 'station.sqlite');
const require = createRequire(join(folder, 'benchmark.cjs'));
const runs = 200;

function summary(times) {
  times.sort((a, b) => a - b);
  const p = (q) => Number(times[Math.ceil(q * times.length) - 1].toFixed(3));
  return { n: times.length, p50_ms: p(0.5), p95_ms: p(0.95), p99_ms: p(0.99) };
}
async function measure(work, n = runs) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    await work(i);
    times.push(performance.now() - start);
  }
  return summary(times);
}

try {
  await build({
    absWorkingDir: root,
    entryPoints: {
      store: 'src/main/station/store.ts',
      client: 'src/main/station/storeWorker.ts',
      worker: 'src/main/station/storeWorkerEntry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outdir: folder,
    outExtension: { '.js': '.cjs' },
  });
  const { openStationStore } = require('./store.cjs');
  const { startStationStoreWorker } = require('./client.cjs');
  const { conversations, dms, fixtureTime } = await seedStationBenchmark(
    openStationStore(filename),
    filename,
  );

  const start = performance.now();
  const worker = await startStationStoreWorker(filename, join(folder, 'worker.cjs'));
  const open_ms = performance.now() - start;
  const channel = conversations[0].conversation_id;
  try {
    const page = await worker.history(channel, { limit: 50 });
    assert.equal(page.messages.length, 50);
    assert.ok(page.next);
    const results = {
      worker_open_ms: Number(open_ms.toFixed(3)),
      sidebar: await measure(() => worker.snapshot({ limit: 50 })),
      history_newest_50: await measure(() => worker.history(channel, { limit: 50 })),
      history_previous_50: await measure(() =>
        worker.history(channel, { limit: 50, before: page.next }),
      ),
      directory_first_100: await measure(() => worker.contacts(radios[0], { limit: 100 })),
      located_contacts_first_100: await measure(() =>
        worker.contacts(radios[0], { located: true, limit: 100 }),
      ),
      inbound_frame_to_worker_commit: await measure((i) =>
        worker.receive({
          conversation_id: channel,
          frame_id: 'live-' + i,
          sender: 'fixture peer',
          text: 'live measurement',
          timestamp: fixtureTime + i,
        }),
      ),
    };
    const after = await worker.history(channel, { limit: 1 });
    assert.equal(after.messages[0].text, 'live measurement');
    console.log(
      JSON.stringify(
        {
          seed: 1,
          scope:
            'local station SQLite worker request and response; excludes desktop paint, HTTP and on-air delay',
          fixture: {
            persisted_messages: messageCount,
            contacts: contactCount,
            channel_conversations: 32,
            direct_conversations: dms.length,
            radios: 2,
          },
          environment: {
            platform: platform(),
            release: release(),
            arch: arch(),
            node: process.version,
            cpu: cpus()[0]?.model,
            total_ram_gib: Math.round(totalmem() / 2 ** 30),
          },
          database_bytes: (await stat(filename)).size,
          process_rss_mib: Math.round(process.memoryUsage().rss / 2 ** 20),
          results,
        },
        null,
        2,
      ),
    );
  } finally {
    await worker.close();
  }
} finally {
  await removeFixture(folder, 'meshcord-store-benchmark-');
}
