import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { startStationStoreWorker } from './storeWorker';

it('serializes concurrent callers in the SQLite worker and preserves typed errors', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'meshcord-sql-worker-'));
  try {
    const worker = join(directory, 'worker.cjs');
    await build({
      entryPoints: [resolve('src/main/station/storeWorkerEntry.ts')],
      platform: 'node',
      format: 'cjs',
      bundle: true,
      outfile: worker,
    });
    // Wrap the real worker only in this fixture. A crashing query must never stop the writer.
    const crashWorker = join(directory, 'reader-crash.cjs');
    writeFileSync(
      crashWorker,
      [
        "const { workerData, parentPort } = require('node:worker_threads');",
        "if (workerData.reader) parentPort.on('message', ({ method }) => { if (method === 'search') process.exit(7); });",
        "require('./worker.cjs');",
      ].join('\n'),
    );
    const surviving = await startStationStoreWorker(
      join(directory, 'reader-crash.sqlite'),
      crashWorker,
    );
    try {
      await expect(
        surviving.search({ radio_id: '11'.repeat(32), query: 'fixture' }),
      ).rejects.toThrow(/worker closed/);
      const { conversation_id } = await surviving.saveChannel({
        radio_id: '11'.repeat(32),
        channel_index: 0,
        fingerprint: 'fixture',
        name: 'public',
      });
      await surviving.receive({
        conversation_id,
        frame_id: 'survived',
        sender: 'peer',
        text: 'still receiving',
        timestamp: 1,
      });
      expect((await surviving.getConversation(conversation_id)).preview).toBe('still receiving');
    } finally {
      await surviving.close();
    }
    const store = await startStationStoreWorker(join(directory, 'station.sqlite'), worker);
    try {
      const radio_id = '33'.repeat(32);
      const { conversation_id } = await store.saveChannel({
        radio_id,
        channel_index: 0,
        fingerprint: 'k',
        name: 'public',
      });
      const command = {
        command_id: 'overlap',
        kind: 'chat.send' as const,
        radio_id,
        conversation_id,
        text: 'hi',
      };
      const results = await Promise.all(Array.from({ length: 12 }, () => store.accept(command)));
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.operation.operation_id)).size).toBe(1);
      // A read submitted immediately after a write on a different worker still sees that write.
      const receive = store.receive({
        conversation_id,
        frame_id: 'frame-2',
        sender: 'peer',
        text: 'arrived',
        timestamp: 2,
      });
      const [, history] = await Promise.all([receive, store.history(conversation_id)]);
      expect(history.messages.map((m) => m.text)).toEqual(['arrived', 'hi']);
      const conflict = store.accept({ ...command, text: 'other' });
      const afterConflict = store.history(conversation_id);
      await expect(conflict).rejects.toMatchObject({ code: 'conflict' });
      expect((await afterConflict).messages).toEqual(history.messages);
      // Closing drains requests waiting behind the cross-worker write fence.
      const receiveLast = store.receive({
        conversation_id,
        frame_id: 'frame-3',
        sender: 'peer',
        text: 'last',
        timestamp: 3,
      });
      const finalHistory = store.history(conversation_id);
      await Promise.all([receiveLast, store.close()]);
      expect((await finalHistory).messages[0]?.text).toBe('last');
    } finally {
      await Promise.all([store.close(), store.close()]);
    }
    await expect(store.devices()).rejects.toThrow(/clos/);
    await expect(startStationStoreWorker(directory, worker)).rejects.toThrow();
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  }
});
