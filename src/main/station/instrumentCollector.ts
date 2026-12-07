import { randomUUID } from 'node:crypto';

import { Clock, Effect, Result } from 'effect';

import { stationIO } from './failure';
import { type InstrumentInput, pollIntervalMs } from './instrumentTypes';
import type { StationStoreClient } from './storeWorker';

interface NativeStats {
  kind: 'sample';
  noiseFloorDbm?: number;
  lastRssiDbm?: number;
  lastSnrDb?: number;
  rxAirtimeSeconds?: number;
  txAirtimeSeconds?: number;
  rxPackets?: number;
  uptimeSeconds?: number;
}

interface LocalReceiver {
  radioId: string;
  frequencyHz?: number;
  bandwidthHz?: number;
  pollRadioStats?: () => Promise<NativeStats | { kind: 'busy' | 'unsupported' }>;
}

/** One bounded, lossy sink per receiver. The companion's receive callback never waits for optional telemetry writes. */
export const startInstrument = Effect.fn('Instrument.start')(function* (
  store: Pick<
    StationStoreClient,
    'instrumentStart' | 'instrumentObserveBatch' | 'instrumentObserve'
  >,
  radio: LocalReceiver,
  changed: () => void,
) {
  const origin = { radio_id: radio.radioId, session_id: randomUUID() };
  const clock = yield* Clock.Clock;
  const stamp = () => ({
    ...origin,
    observed_at: clock.currentTimeMillisUnsafe(),
    monotonic_ms: performance.now(),
  });
  yield* stationIO(() =>
    store.instrumentStart({
      ...origin,
      frequency_hz: radio.frequencyHz ?? null,
      bandwidth_hz: radio.bandwidthHz ?? null,
    }),
  );
  const pending: InstrumentInput[] = [];
  let writing: Promise<void> | undefined;
  let gap = false;
  let closed = false;
  let paused = false;

  function flush() {
    if (writing || pending.length === 0) return;
    const chunk = pending.splice(0);
    writing = store
      .instrumentObserveBatch(chunk)
      .then(changed, () => {
        // The next successful batch includes an explicit break in coverage.
        gap = true;
      })
      .finally(() => {
        writing = undefined;
        flush();
      });
  }

  function put(sample: InstrumentInput) {
    if (closed || paused) return;
    if (pending.length >= 126) {
      gap = true;
      return;
    }
    if (gap) {
      pending.push({ ...stamp(), kind: 'gap', reason: 'sampling_gap' });
      gap = false;
    }
    pending.push(sample);
    flush();
  }

  yield* Effect.addFinalizer(() =>
    Effect.tryPromise(async () => {
      closed = true;
      while (writing) await writing;
      if (gap) await store.instrumentObserve({ ...stamp(), kind: 'gap', reason: 'sampling_gap' });
      await store.instrumentObserve({ ...stamp(), kind: 'gap', reason: 'disconnect' });
      changed();
    }).pipe(Effect.catch(() => Effect.logWarning('Could not persist receiver disconnect gap'))),
  );

  const poll = radio.pollRadioStats?.bind(radio);
  if (poll) {
    const sampling = Effect.gen(function* () {
      let delay = pollIntervalMs;
      while (true) {
        yield* Effect.sleep(delay);
        const attempt = yield* Effect.result(stationIO(poll));
        if (Result.isFailure(attempt)) {
          put({ ...stamp(), kind: 'gap', reason: 'sampling_gap' });
          delay = Math.min(delay * 2, 4 * pollIntervalMs);
          continue;
        }
        delay = pollIntervalMs;
        const result = attempt.success;
        if (result.kind === 'unsupported') {
          put({ ...stamp(), kind: 'gap', reason: 'unsupported' });
          return;
        }
        if (result.kind === 'sample') {
          put({
            ...stamp(),
            kind: 'stats',
            stats: {
              noise_floor_dbm: result.noiseFloorDbm,
              last_rssi_dbm: result.lastRssiDbm,
              last_snr_db: result.lastSnrDb,
              rx_airtime_seconds: result.rxAirtimeSeconds,
              tx_airtime_seconds: result.txAirtimeSeconds,
              rx_packets: result.rxPackets,
              uptime_seconds: result.uptimeSeconds,
            },
          });
        } else put({ ...stamp(), kind: 'gap', reason: 'busy' });
      }
    });
    yield* Effect.forkScoped(sampling);
  } else put({ ...stamp(), kind: 'gap', reason: 'unsupported' });

  return {
    receiveGap() {
      put({ ...stamp(), kind: 'gap', reason: 'receive_incomplete' });
    },
    pause() {
      paused = true;
    },
    async retune() {
      while (writing) await writing;
      if (closed) return;
      origin.session_id = randomUUID();
      await store.instrumentStart(
        {
          ...origin,
          frequency_hz: radio.frequencyHz ?? null,
          bandwidth_hz: radio.bandwidthHz ?? null,
        },
        'retune',
      );
      paused = false;
      gap = false;
      changed();
    },
    packet: (event: { observedAt: number; rssi: number; snr: number; raw?: Uint8Array }) => {
      put({
        ...stamp(),
        observed_at: event.observedAt,
        kind: 'packet',
        rssi_dbm: event.rssi,
        snr_db: event.snr,
        raw: event.raw,
      });
    },
  };
});
