import { Worker } from 'node:worker_threads';

import type { StationStore } from './store';
import { StationStoreError, type StoreErrorCode } from './storeTypes';

export type StationStoreClient = {
  [K in keyof StationStore]: (
    ...args: Parameters<StationStore[K]>
  ) => Promise<ReturnType<StationStore[K]>>;
};

export type StoreWorkerReply =
  | { ready: true }
  | { id: number; result: unknown }
  | { id: number; error: string; code: StoreErrorCode | 'internal' };

export interface StoreWorkerRequest {
  id: number;
  method: keyof StationStore;
  args: unknown[];
}

/** The station loop can continue receiving frames while SQLite is blocked on disk or another query. */
export async function startStationStoreWorker(
  databasePath: string,
  workerPath: string,
): Promise<StationStoreClient> {
  const worker = new Worker(workerPath, { workerData: { databasePath } });
  const pending = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  let nextId = 0;
  let terminal: Error | undefined;
  let closing: Promise<void> | undefined;

  await new Promise<void>((ready, fail) => {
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
        ready();
        return;
      }
      const request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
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
    if (pending.size >= 512 && method !== 'close')
      return Promise.reject(new StationStoreError('busy', 'Station database queue is full'));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, {
        resolve: (result) => {
          resolve(result as ReturnType<StationStore[K]>);
        },
        reject,
      });
      try {
        worker.postMessage({ id, method, args } satisfies StoreWorkerRequest);
      } catch (error) {
        // catch-no-log-ok The requesting caller receives the serialization/IPC failure.
        pending.delete(id);
        reject(
          error instanceof Error ? error : new Error('Station database request could not be sent'),
        );
      }
    });
  }

  return {
    beginControl: (...args) => call('beginControl', ...args),
    completeControl: (...args) => call('completeControl', ...args),
    failControl: (...args) => call('failControl', ...args),
    applyLocalControl: (...args) => call('applyLocalControl', ...args),
    saveChannel: (...args) => call('saveChannel', ...args),
    reconcileChannels: (...args) => call('reconcileChannels', ...args),
    saveDevice: (...args) => call('saveDevice', ...args),
    devices: () => call('devices'),
    verifyDeviceRadio: (...args) => call('verifyDeviceRadio', ...args),
    receive: (...args) => call('receive', ...args),
    saveUnresolvedDirect: (...args) => call('saveUnresolvedDirect', ...args),
    unresolvedDirect: (...args) => call('unresolvedDirect', ...args),
    read: (...args) => call('read', ...args),
    snapshot: (...args) => call('snapshot', ...args),
    history: (...args) => call('history', ...args),
    accept: (...args) => call('accept', ...args),
    findAccepted: (...args) => call('findAccepted', ...args),
    operation: (...args) => call('operation', ...args),
    attempts: (...args) => call('attempts', ...args),
    claimHandoff: (...args) => call('claimHandoff', ...args),
    transition: (...args) => call('transition', ...args),
    bindRepeat: (...args) => call('bindRepeat', ...args),
    hearRepeat: (...args) => call('hearRepeat', ...args),
    interruptRadio: (...args) => call('interruptRadio', ...args),
    events: (...args) => call('events', ...args),
    recordStationChange: (...args) => call('recordStationChange', ...args),
    close: () => (closing ??= call('close')),
  };
}
