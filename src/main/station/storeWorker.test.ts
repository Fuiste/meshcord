import { mkdtempSync, rmSync } from 'node:fs';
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
      expect((await store.history(conversation_id)).messages).toHaveLength(1);
      await expect(store.findAccepted({ ...command, text: 'other' })).rejects.toMatchObject({
        code: 'conflict',
      });
    } finally {
      await Promise.all([store.close(), store.close()]);
    }
    await expect(store.devices()).rejects.toThrow(/clos/);
    await expect(startStationStoreWorker(directory, worker)).rejects.toThrow();
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  }
});
