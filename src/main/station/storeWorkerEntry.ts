import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';

import type { ProfileApply, ProfileImportResult } from '../../shared/stationMigration';
import { openStationReader, openStationStore, type StationStore } from './store';
import { isStoreReadMethod } from './storeReadMethods';
import { StationStoreError } from './storeTypes';
import type { StoreWorkerReply, StoreWorkerRequest } from './storeWorker';

if (!parentPort) throw new Error('Station database entry point requires a worker');
const port = parentPort;
const config = workerData as { databasePath: string; reader?: boolean };
let importing: { controller: AbortController; result: Promise<ProfileImportResult> } | undefined;
async function apply(store: StationStore, command: ProfileApply, signal: AbortSignal) {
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
async function runWriteRequest(store: StationStore, request: StoreWorkerRequest) {
  if (request.method === 'applyProfile') {
    if (importing) throw new StationStoreError('busy', 'an import is already running');
    const controller = new AbortController();
    const result = apply(store, request.args[0] as ProfileApply, controller.signal);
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
function openEndpoint() {
  if (config.reader) {
    const reader = openStationReader(config.databasePath);
    return {
      methods: [],
      run(request: StoreWorkerRequest) {
        if (request.method === 'close') {
          reader.close();
          return;
        }
        if (!isStoreReadMethod(request.method)) throw new Error('Unknown station read method');
        return reader.query(request.method, request.args);
      },
    };
  }
  const writer = openStationStore(config.databasePath);
  return {
    methods: Object.keys(writer) as (keyof StationStore)[],
    run(request: StoreWorkerRequest) {
      if (!Object.hasOwn(writer, request.method))
        throw new Error('Unknown station database method');
      return runWriteRequest(writer, request);
    },
  };
}
const endpoint = openEndpoint();
async function reply(request: StoreWorkerRequest) {
  try {
    const result = await endpoint.run(request);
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
  methods: endpoint.methods,
} satisfies StoreWorkerReply);
