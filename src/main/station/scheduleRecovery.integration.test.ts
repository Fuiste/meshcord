import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Effect, Exit, Scope } from 'effect';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { fixtureStoreClient } from '../../../e2e/fixtures/station-store';
import { makeOutbox } from './outbox';
import { makeRadioRegistry } from './radios';
import { makeScheduledBroadcasts } from './scheduleService';
import { openStationStore } from './store';
import { StationStoreError } from './storeTypes';
import { windowsBluetoothLayer } from './windowsBluetoothProvider';

it.each(['before handoff', 'after handoff', 'final write'])(
  'recovers a busy journal %s without replaying the run',
  async (point) => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-journal-'));
    const db = openStationStore(':memory:');
    const store = fixtureStoreClient(db);
    const scope = Scope.makeUnsafe();
    const radio = await startMeshcoreRadio();
    try {
      const program = Effect.gen(function* () {
        const registry = yield* makeRadioRegistry(store, () => {}, join(root, 'field'));
        const outbox = makeOutbox(store, registry, () => {});
        const broadcasts = yield* makeScheduledBroadcasts(store, registry, outbox, () => {});
        const device = db.saveDevice({ device_id: 'fixture', host: '127.0.0.1', port: radio.port });
        const radio_id = yield* registry.connect(device);
        const key = (yield* registry.selected(radio_id)).session.channels[0].fingerprint;
        yield* broadcasts.command({
          kind: 'schedule.save',
          slot: 1,
          expect: 0,
          command_id: 'create',
          definition: {
            enabled: true,
            label: 'fixture',
            text: 'hello',
            targets: [{ enabled: true, kind: 'channel', radio_id, key }],
            rule: { interval: 'hourly', timeOfDayMin: 0 },
          },
        });
        const busy = new StationStoreError('busy', 'fixture journal busy');
        if (point === 'before handoff')
          vi.spyOn(store, 'scheduleResolve').mockRejectedValueOnce(busy);
        else if (point === 'after handoff')
          vi.spyOn(store, 'scheduleRecord').mockRejectedValueOnce(busy);
        else
          vi.spyOn(store, 'scheduleFinish')
            .mockRejectedValueOnce(busy)
            .mockImplementationOnce((id, at) => {
              db.scheduleFinish(id, at);
              return Promise.reject(busy); // The commit succeeded but its reply was lost.
            });
        const fire = (command_id: string) =>
          broadcasts.command({ kind: 'schedule.run_now', slot: 1, expect: 1, command_id });
        const successful = point !== 'before handoff';
        const first = yield* fire('first');
        yield* Effect.promise(() =>
          vi.waitFor(
            () => {
              const run = db.scheduleHistory(1).runs[0];
              expect(run).toMatchObject({ state: successful ? 'queued' : 'skipped' });
              expect(run.targets[0].operation_id === null).toBe(!successful);
              expect(radio.channelSends).toHaveLength(successful ? 1 : 0);
              if (point === 'final write') expect(store.scheduleFinish).toHaveBeenCalledTimes(3);
            },
            { timeout: 5000 },
          ),
        );
        expect(yield* fire('first')).toEqual(first);
        yield* fire('second');
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(db.scheduleHistory(1).runs[0]).toMatchObject({ state: 'queued' });
            expect(radio.channelSends).toHaveLength(successful ? 2 : 1);
          }),
        );
      });
      await Effect.runPromise(
        program.pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.provide(windowsBluetoothLayer),
        ),
      );
    } finally {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      db.close();
      await radio.close();
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  },
  12000,
);
