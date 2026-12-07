import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { expect, it, vi } from 'vitest';

import { startInstrument } from './instrumentCollector';
import { type InstrumentInput, pollIntervalMs } from './instrumentTypes';

it('recovers a rejected poll with bounded backoff and releases polling when the session closes', async () => {
  const samples: InstrumentInput[] = [];
  const store = {
    instrumentStart: () => Promise.resolve(),
    instrumentObserveBatch: (items: readonly InstrumentInput[]) => {
      samples.push(...items);
      return Promise.resolve();
    },
    instrumentObserve: (item: InstrumentInput) => {
      samples.push(item);
      return Promise.resolve(true);
    },
  };
  let count = 0;
  const pollRadioStats = vi.fn(() => {
    if (++count <= 3) return Promise.reject(new Error('transient response'));
    if (count === 4) return Promise.resolve({ kind: 'busy' } as const);
    return Promise.resolve({ kind: 'sample', rxPackets: 7 } as const);
  });
  const program = Effect.gen(function* () {
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* startInstrument(store, { radioId: 'fixture', pollRadioStats }, () => {});
        for (const intervals of [1, 2, 4, 4, 1])
          yield* TestClock.adjust(intervals * pollIntervalMs);
        expect(samples.map((s) => (s.kind === 'gap' ? s.reason : s.kind))).toEqual([
          'sampling_gap',
          'sampling_gap',
          'sampling_gap',
          'busy',
          'stats',
        ]);
        expect(samples.at(-1)).toMatchObject({ stats: { rx_packets: 7 } });
      }),
    );
    yield* TestClock.adjust('5 minutes');
    expect(pollRadioStats).toHaveBeenCalledTimes(5);
    expect(samples.at(-1)).toMatchObject({ reason: 'disconnect' });
  });
  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});
