import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';

import type { ProfileApply, ProfileImportResult } from '../../shared/stationMigration';
import { openStationStore } from './store';
import { StationStoreError } from './storeTypes';
import type { StoreWorkerReply, StoreWorkerRequest } from './storeWorker';

if (!parentPort) throw new Error('Station database entry point requires a worker');
const port = parentPort;
const config = workerData as { databasePath: string };
const store = openStationStore(config.databasePath);
let importing: { controller: AbortController; result: Promise<ProfileImportResult> } | undefined;
async function apply(command: ProfileApply, signal: AbortSignal) {
  const steps = store.applyProfile.steps(command);
  try {
    for (;;) {
      signal.throwIfAborted();
      const batch = steps.next();
      if (batch.done) return batch.value;
      await yieldToRequests(undefined, { signal });
    }
  } finally {
    // return releases both snapshots, including when a partially staged import is interrupted.
    steps[Symbol.dispose]();
  }
}
async function runRequest(request: StoreWorkerRequest) {
  if (request.method === 'applyProfile') {
    if (importing) throw new StationStoreError('busy', 'an import is already running');
    const controller = new AbortController();
    const result = apply(request.args[0] as ProfileApply, controller.signal);
    importing = { controller, result };
    try {
      return await result;
    } finally {
      importing = undefined;
    }
  }
  if (request.method === 'close' && importing) {
    importing.controller.abort();
    await Promise.allSettled([importing.result]);
  }
  const run = store[request.method] as (...args: unknown[]) => unknown;
  return run(...request.args);
}
async function reply(request: StoreWorkerRequest) {
  try {
    if (!Object.hasOwn(store, request.method)) throw new Error('Unknown station database method');
    const result = await runRequest(request);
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
}
port.on('message', (request: StoreWorkerRequest) => {
  void reply(request);
});
port.postMessage({
  ready: true,
  methods: Object.keys(store) as (keyof typeof store)[],
} satisfies StoreWorkerReply);
