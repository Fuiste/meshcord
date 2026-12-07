import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Clock, Effect, Schema } from 'effect';
import { TestClock } from 'effect/testing';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { ChatOperation } from '../../shared/stationEvents';
import { makeStation } from './service';
import { openStationStore } from './store';
import type { StationStoreClient } from './storeWorker';
import { windowsBluetoothLayer } from './windowsBluetoothProvider';

it('requires continuous tuning for a quiet channel attempt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-channel-coverage-')),
    profile = join(root, 'field');
  const fixture = await startMeshcoreRadio();

  try {
    await mkdir(profile);
    const program = Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      // Both the durable minimum-window check and the observation fiber use the same clock.
      const store = yield* Effect.acquireRelease(
        Effect.sync(() =>
          openStationStore(':memory:', { now: () => clock.currentTimeMillisUnsafe() }),
        ),
        (db) =>
          Effect.sync(() => {
            db.close();
          }),
      );
      const db = Object.fromEntries(
        Object.entries(store).map(([key, method]) => [
          key,
          (...args: unknown[]) =>
            Promise.resolve().then(() => (method as (...args: unknown[]) => unknown)(...args)),
        ]),
      ) as StationStoreClient;
      const station = yield* makeStation(db, profile);
      const device = Schema.decodeUnknownSync(Schema.Struct({ device_id: Schema.String }))(
        yield* station.command({
          kind: 'radio.add_tcp',
          command_id: 'register',
          host: '127.0.0.1',
          port: fixture.port,
        }),
      );
      const { radio_id } = Schema.decodeUnknownSync(Schema.Struct({ radio_id: Schema.String }))(
        yield* station.command({
          kind: 'radio.connect',
          command_id: 'connect',
          device_id: device.device_id,
        }),
      );
      const channel = (yield* station.conversations({ radio_id })).conversations.find(
        (item) => item.kind === 'channel',
      );
      if (!channel) throw Error('fixture channel missing');
      const { conversation_id } = channel;
      fixture.pushRxLog(
        Buffer.concat([
          Buffer.from([0x15, 1, 0x34]),
          encodeMeshcoreGroupText(Buffer.alloc(16, 2), 1, 'peer: warm up'),
        ]),
      );
      yield* Effect.promise(() =>
        vi.waitFor(async () => {
          expect(
            (await Effect.runPromise(station.inventory())).radios[0]?.capabilities
              .repeat_observations,
          ).toBe(true);
        }),
      );
      const send = Effect.fn(function* (command_id: string) {
        const op = Schema.decodeUnknownSync(ChatOperation)(
          yield* station.command({
            kind: 'chat.send',
            radio_id,
            conversation_id,
            command_id,
            text: command_id,
          }),
        );
        yield* Effect.promise(() =>
          vi.waitFor(async () => {
            expect((await db.operation(op.operation_id)).state).toBe('listening');
          }),
        );
        // The read shares the handoff semaphore. Its reply arrives after the observation fiber starts.
        yield* station.settings.read(radio_id);
        return op.operation_id;
      });
      const interrupted = yield* send('retuned');
      yield* TestClock.adjust('1 second');
      const settings = yield* station.settings.read(radio_id);
      yield* station.command({
        kind: 'radio.configure',
        command_id: 'tune',
        radio_id,
        expected_revision: settings.revision,
        change: {
          type: 'tune',
          frequency_hz: 915000000,
          bandwidth_hz: 125000,
          spreading: 9,
          coding: 6,
        },
      });
      yield* TestClock.adjust('2 minutes');
      yield* Effect.promise(() =>
        vi.waitFor(async () => {
          expect((await db.operation(interrupted)).state).toBe('incomplete');
        }),
      );
      const continuous = yield* send('unchanged');
      yield* TestClock.adjust('2 minutes');
      yield* Effect.promise(() =>
        vi.waitFor(async () => {
          expect((await db.operation(continuous)).state).toBe('quiet');
        }),
      );
    });
    await Effect.runPromise(
      program.pipe(
        Effect.scoped,
        Effect.provide(TestClock.layer()),
        Effect.provide(windowsBluetoothLayer),
      ),
    );
  } finally {
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 60000);
