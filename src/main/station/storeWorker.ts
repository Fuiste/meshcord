import { channel } from 'node:diagnostics_channel';
import { Worker } from 'node:worker_threads';

import type { StationStore } from './store';
import { isStoreReadMethod } from './storeReadMethods';
import { StationStoreError, type StoreErrorCode } from './storeTypes';

export type StationStoreClient = {
  [K in keyof StationStore]: (
    ...args: Parameters<StationStore[K]>
  ) => Promise<ReturnType<StationStore[K]>>;
};

export type StoreWorkerReply =
  | { ready: true; methods: (keyof StationStore)[] }
  | { id: number; result: unknown }
  | { id: number; error: string; code: StoreErrorCode | 'internal' };

export interface StoreWorkerRequest {
  id: number;
  method: keyof StationStore;
  args: unknown[];
}

type Lane = 'reception' | 'reader' | 'instrument' | 'import' | 'station';
const admissionEvents = channel('meshcord.station.store.admission');
const lanes: Partial<Record<keyof StationStore, Lane>> = {
  receive: 'reception',
  receiveDirect: 'reception',
  hearDirectAck: 'reception',
  boardFromCompanion: 'reception',
  mediaFrame: 'reception',
  observeGroup: 'reception',
  saveUnassignedChannel: 'reception',
  instrumentObserveBatch: 'instrument',
  applyProfile: 'import',
};
const capacity: Record<Lane, number> = {
  reception: 512,
  station: 384,
  reader: 64,
  instrument: 16,
  import: 1,
};

interface Pending {
  resolve: (v: unknown) => void;
  reject: (error: Error) => void;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function openEndpoint(
  workerPath: string,
  databasePath: string,
  reader: boolean,
  fail?: (e: Error) => void,
) {
  const worker = new Worker(workerPath, { workerData: { databasePath, reader } });
  const pending = new Map<number, Pending>();
  const ready = deferred<(keyof StationStore)[]>();
  const exited = deferred<undefined>();
  let nextId = 0;
  let closing = false;
  let failure: Error | undefined;
  function stop(error: Error) {
    if (failure) return;
    failure = error;
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    fail?.(error);
  }
  worker.on('error', stop);
  worker.once('exit', (code) => {
    if (code !== 0 || !closing || pending.size) stop(new Error('Station database worker closed'));
    exited.resolve(undefined);
  });
  worker.on('message', (reply: StoreWorkerReply) => {
    if ('ready' in reply) {
      ready.resolve(reply.methods);
      return;
    }
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    if ('error' in reply)
      request.reject(
        reply.code === 'internal'
          ? new Error(reply.error)
          : new StationStoreError(reply.code, reply.error),
      );
    else request.resolve(reply.result);
  });

  function run<K extends keyof StationStore>(
    method: K,
    args: Parameters<StationStore[K]>,
  ): Promise<ReturnType<StationStore[K]>> {
    if (failure || closing)
      return Promise.reject(failure ?? new Error('Station database worker is closing'));
    closing = method === 'close';
    const id = ++nextId;
    const result = deferred<unknown>();
    pending.set(id, result);
    try {
      worker.postMessage({ id, method, args } satisfies StoreWorkerRequest);
    } catch (error) {
      // catch-no-log-ok The correlated caller receives the serialization failure.
      pending.delete(id);
      result.reject(error);
    }
    return result.promise as Promise<ReturnType<StationStore[K]>>;
  }
  return {
    ready: ready.promise,
    run,
    close: () => (failure ? exited.promise : run('close', []).then(() => exited.promise)),
    terminate: () => worker.terminate(),
  };
}

/** Keep a single owner of all writes while bounded independent pages read from WAL snapshots. */
export async function startStationStoreWorker(
  databasePath: string,
  workerPath: string,
): Promise<StationStoreClient> {
  const endpoints: ReturnType<typeof openEndpoint>[] = [];
  let terminal: Error | undefined;
  const stop = (error: Error) => {
    if (terminal) return;
    terminal = error;
    for (const endpoint of endpoints) void endpoint.terminate();
  };
  const writer = openEndpoint(workerPath, databasePath, false, stop);
  endpoints.push(writer);
  const methods = await writer.ready;
  let reader = writer;
  if (databasePath !== ':memory:') {
    try {
      // Post-start failures on this endpoint reject only its own readers. Reception stays online.
      reader = openEndpoint(workerPath, databasePath, true);
      endpoints.push(reader);
      await reader.ready;
    } catch (error) {
      // Startup is all-or-nothing. Don't leave the migrated writer running without its owner.
      await Promise.allSettled(endpoints.map((endpoint) => endpoint.terminate()));
      throw error;
    }
  }

  const admitted: Record<Lane, number> = {
    reception: 0,
    station: 0,
    reader: 0,
    instrument: 0,
    import: 0,
  };
  let depth = 0;
  let closing: Promise<void> | undefined;
  let priorWrite = Promise.resolve();
  function call<K extends keyof StationStore>(
    method: K,
    ...args: Parameters<StationStore[K]>
  ): Promise<ReturnType<StationStore[K]>> {
    if (terminal || closing)
      return Promise.reject(terminal ?? new Error('Station database worker is closing'));
    const lane = isStoreReadMethod(method) ? 'reader' : (lanes[method] ?? 'station');
    if (admitted[lane] >= capacity[lane] || depth >= (lane === 'reception' ? 512 : 384))
      return Promise.reject(
        new StationStoreError('busy', 'Station database ' + lane + ' queue is full'),
      );
    admitted[lane]++;
    depth++;
    if (admissionEvents.hasSubscribers) admissionEvents.publish({ depth, lane });
    // A read observes all foreground writes admitted before it. Incremental imports intentionally
    // expose the previous publication until their receipt commits. New writes never wait on a read.
    const result =
      lane === 'reader' && reader !== writer
        ? priorWrite.then(() => reader.run(method, args))
        : writer.run(method, args);
    if (lane !== 'reader' && lane !== 'import')
      priorWrite = result.then(
        () => {},
        () => {},
      );
    return result.finally(() => {
      admitted[lane]--;
      depth--;
    });
  }
  const facade = Object.fromEntries(
    methods.map((method) => [
      method,
      (...args: Parameters<StationStore[typeof method]>) => call(method, ...args),
    ]),
  ) as StationStoreClient;
  // Posts waiting behind priorWrite run first, then each endpoint drains its own FIFO.
  facade.close = () =>
    (closing ??= priorWrite.then(async () => {
      await Promise.all(endpoints.map((endpoint) => endpoint.close()));
    }));
  return facade;
}
