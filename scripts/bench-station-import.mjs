import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

import { removeFixture } from './station-benchmark-directory.mjs';

const { values } = parseArgs({ options: { rows: { type: 'string', default: '100000' } } });
const rows = Number(values.rows);
assert.ok(Number.isSafeInteger(rows) && rows > 0, '--rows must be a positive integer');
const radio = '11'.repeat(32);
const source = '22'.repeat(32);
const prefix = 'meshcord-import-benchmark-';
const folder = await mkdtemp(join(tmpdir(), prefix));
const database = join(folder, 'station.sqlite');

function latency(samples) {
  assert.ok(samples.length, 'expected at least one sample');
  const ordered = samples.toSorted((a, b) => a - b);
  const percentile = (p) =>
    Number(ordered[Math.min(ordered.length - 1, Math.floor(p * ordered.length))].toFixed(1));
  return { p95_ms: percentile(0.95), p99_ms: percentile(0.99), max_ms: percentile(1) };
}

async function measure(worker, command) {
  const { conversation_id } = await worker.saveChannel({
    radio_id: radio,
    channel_index: 0,
    fingerprint: 'live',
    name: 'public',
  });
  let done = false;
  const receiving = [],
    browsing = [];
  const applying = worker.applyProfile(command).finally(() => {
    done = true;
  });
  async function repeat(request, interval, samples) {
    while (!done) {
      const start = performance.now();
      await request();
      samples.push(performance.now() - start);
      await pause(interval);
    }
  }
  let number = 0;
  const tasks = [
    applying,
    repeat(
      () => {
        const n = ++number;
        return worker.receive({
          conversation_id,
          frame_id: 'frame-' + n,
          sender: 'peer',
          text: 'live ' + n,
          timestamp: n,
        });
      },
      12,
      receiving,
    ),
    repeat(() => worker.history(conversation_id, { limit: 25 }), 70, browsing),
    repeat(() => worker.profileArchiveIndex({ kind: 'messages', limit: 25 }), 70, browsing),
  ];
  // Wait for each outstanding request before closing either worker on failure.
  try {
    await Promise.all(tasks);
  } finally {
    done = true;
    await Promise.allSettled(tasks);
  }
  const receipt = await applying;
  assert.deepEqual(receipt, {
    capture_id: command.capture_id,
    added: rows,
    unchanged: 0,
    conflicts: 0,
  });
  assert.deepEqual(await worker.applyProfile(command), receipt);
  const db = new DatabaseSync(database, { readOnly: true });
  let saved = 0;
  try {
    const published = db
      .prepare('SELECT digest,result FROM migration_run WHERE capture_id=?')
      .get(command.capture_id);
    assert.equal(published?.digest, command.digest);
    assert.deepEqual(JSON.parse(published.result), receipt);
    for (const frame of db
      .prepare('SELECT frame_id,text FROM published_message WHERE conversation_id=? ORDER BY seq')
      .iterate(conversation_id)) {
      saved++;
      assert.equal(frame.frame_id, 'frame-' + saved);
      assert.equal(frame.text, 'live ' + saved);
    }
    assert.equal(saved, number, 'every numbered live frame was committed exactly once');
  } finally {
    db.close();
  }
  return {
    rows,
    received: number,
    saved,
    browse_requests: browsing.length,
    receive: latency(receiving),
    browse: latency(browsing),
  };
}

try {
  await build({
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
    entryPoints: {
      capture: 'src/main/station/fixtures/profileCapture.ts',
      client: 'src/main/station/storeWorker.ts',
      worker: 'src/main/station/storeWorkerEntry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outdir: folder,
    outExtension: { '.js': '.cjs' },
  });
  const require = createRequire(join(folder, 'benchmark.cjs'));
  const { writeCapture } = require('./capture.cjs');
  const command = writeCapture(folder, source, (add) => {
    for (let i = 1; i <= rows; i++) {
      add('messages', String(i), radio, {
        payload: 'synthetic reading ' + i,
        channel_idx: i % 8,
        radio_node_id: 1,
        sender_id: 2,
        timestamp: 1700000000 + i,
      });
    }
  });
  const { startStationStoreWorker } = require('./client.cjs');
  const worker = await startStationStoreWorker(database, join(folder, 'worker.cjs'));
  try {
    console.log(JSON.stringify(await measure(worker, command), null, 2));
  } finally {
    await worker.close();
  }
} finally {
  await removeFixture(folder, prefix);
}
