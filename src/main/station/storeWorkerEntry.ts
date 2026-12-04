import { parentPort, workerData } from 'node:worker_threads';

import { openStationStore } from './store';
import { StationStoreError } from './storeTypes';
import type { StoreWorkerReply, StoreWorkerRequest } from './storeWorker';

const port = parentPort;
if (!port) throw new Error('Station database entry point requires a worker');
const config = workerData as { databasePath: string };
const store = openStationStore(config.databasePath);
port.on('message', (request: StoreWorkerRequest) => {
  try {
    if (!Object.hasOwn(store, request.method)) throw new Error('Unknown station database method');
    const run = store[request.method] as (...args: unknown[]) => unknown;
    const result = run(...request.args);
    port.postMessage({ id: request.id, result } satisfies StoreWorkerReply);
    if (request.method === 'close') port.close();
  } catch (error) {
    // catch-no-log-ok The correlated RPC reply reports the failure to its caller.
    const known = error instanceof StationStoreError;
    port.postMessage({
      id: request.id,
      code: known ? error.code : 'internal',
      error: known ? error.message : 'Station database operation failed',
    } satisfies StoreWorkerReply);
  }
});
port.postMessage({
  ready: true,
  methods: Object.keys(store) as (keyof typeof store)[],
} satisfies StoreWorkerReply);
