import { channel } from 'node:diagnostics_channel';
import { Worker } from 'node:worker_threads';

import type { StationStore } from './store';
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
  history: 'reader',
  search: 'reader',
  profileArchive: 'reader',
  profileArchiveIndex: 'reader',
  profileArchiveChunk: 'reader',
  nodeHistory: 'reader',
  instrumentHistory: 'reader',
  instrumentHistogram: 'reader',
  packetPage: 'reader',
};
const capacity: Record<Lane, number> = {
  reception: 512,
  station: 384,
  reader: 64,
  instrument: 16,
  import: 1,
};

/** The station loop can continue receiving frames while SQLite is blocked on disk or another query. */
export async function startStationStoreWorker(
  databasePath: string,
  workerPath: string,
): Promise<StationStoreClient> {
  const worker = new Worker(workerPath, { workerData: { databasePath } });
  const pending = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void; lane: Lane }
  >();
  const admitted: Record<Lane, number> = {
    reception: 0,
    station: 0,
    reader: 0,
    instrument: 0,
    import: 0,
  };
  let nextId = 0;
  let terminal: Error | undefined;
  let closing: Promise<void> | undefined;

  const methods = await new Promise<(keyof StationStore)[]>((ready, fail) => {
    const stop = (error: Error) => {
      terminal = error;
      fail(error);
      for (const request of pending.values()) request.reject(error);
      pending.clear();
    };
    worker.on('error', stop);
    worker.once('exit', () => {
      stop(new Error('Station database worker closed'));
    });
    worker.on('message', (reply: StoreWorkerReply) => {
      if ('ready' in reply) {
        ready(reply.methods);
        return;
      }
      const request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
      admitted[request.lane]--;
      if ('error' in reply) {
        request.reject(
          reply.code === 'internal'
            ? new Error(reply.error)
            : new StationStoreError(reply.code, reply.error),
        );
      } else request.resolve(reply.result);
    });
  });

  function call<K extends keyof StationStore>(
    method: K,
    ...args: Parameters<StationStore[K]>
  ): Promise<ReturnType<StationStore[K]>> {
    if (terminal || closing)
      return Promise.reject(terminal ?? new Error('Station database worker is closing'));
    const lane = lanes[method] ?? 'station';
    if (
      method !== 'close' &&
      (admitted[lane] >= capacity[lane] || pending.size >= (lane === 'reception' ? 512 : 384))
    )
      return Promise.reject(
        new StationStoreError('busy', 'Station database ' + lane + ' queue is full'),
      );
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, {
        lane,
        resolve: (result) => {
          resolve(result as ReturnType<StationStore[K]>);
        },
        reject,
      });
      admitted[lane]++;
      if (admissionEvents.hasSubscribers) admissionEvents.publish({ depth: pending.size, lane });
      try {
        worker.postMessage({ id, method, args } satisfies StoreWorkerRequest);
      } catch (error) {
        // catch-no-log-ok The requesting caller receives the serialization/IPC failure.
        pending.delete(id);
        admitted[lane]--;
        reject(
          error instanceof Error ? error : new Error('Station database request could not be sent'),
        );
      }
    });
  }

  // The worker and host ship together. Derive the proxy from the actual store surface at startup.
  const facade = Object.fromEntries(
    methods.map((method) => [
      method,
      (...args: Parameters<StationStore[typeof method]>) => call(method, ...args),
    ]),
  ) as StationStoreClient;
  facade.close = () => (closing ??= call('close'));
  return facade;
}
