import { Cause, Effect, Fiber, Queue } from 'effect';

import type { AnalyzerSource } from '../../shared/stationAnalyzer';
import { makeAnalyzerReader } from './analyzerCoreScope';
import { AnalyzerHttpError } from './analyzerHttp';
import { analyzerWakeups } from './analyzerLive';
import { stationIO } from './failure';
import type { StationStoreClient } from './storeWorker';

type Store = Pick<StationStoreClient, 'analyzerSources' | 'analyzerBatch' | 'analyzerStatus'>;
interface Dependencies {
  reader?: typeof makeAnalyzerReader;
  wakeups?: typeof analyzerWakeups;
  now?: () => number;
}

const runSource = Effect.fn('Analyzer.runSource')(function* (
  source: AnalyzerSource,
  store: Store,
  changed: () => void,
  deps: Dependencies,
) {
  const now = deps.now ?? Date.now;
  const bindings = source.bindings.map((binding) => ({ ...binding }));
  const readChannel = (deps.reader ?? makeAnalyzerReader)();
  const wake = yield* Effect.acquireRelease(
    Effect.sync(() => (deps.wakeups ?? analyzerWakeups)(source.base_url)),
    (live) => Effect.promise(() => live.close()),
  );
  const status = (state: 'live' | 'catching_up' | 'offline', error: string | null) =>
    stationIO(() => store.analyzerStatus(source.source_id, source.revision, state, error));
  if (bindings.some((b) => b.cursor < now() - 60_000)) yield* status('catching_up', null);
  let failures = 0;
  while (true) {
    const poll = Effect.gen(function* () {
      let unavailable: AnalyzerHttpError | undefined;
      for (const binding of bindings) {
        const result = yield* Effect.tryPromise({
          try: (signal) => readChannel(source.base_url, binding, now(), signal),
          catch: (e) =>
            e instanceof AnalyzerHttpError
              ? e
              : new AnalyzerHttpError('Unable to read analyzer channel history'),
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              unavailable = error;
              return null;
            }),
          ),
        );
        if (!result) {
          // A stale channel must not block its siblings. A server throttle applies to them all.
          if (unavailable?.status === 429 || unavailable?.retryAfterMs) break;
          continue;
        }
        yield* stationIO(() =>
          store.analyzerBatch(
            source.source_id,
            binding.conversation_id,
            source.revision,
            result.observations,
            result.checkpoint,
            result.gap,
          ),
        );
        binding.cursor = result.checkpoint;
      }
      if (unavailable) return yield* Effect.fail(unavailable);
      yield* status('live', null);
      changed();
      failures = 0;
    });
    const ok = yield* poll.pipe(
      Effect.as(true),
      Effect.catch((e) =>
        Effect.gen(function* () {
          failures++;
          yield* status('offline', e.message).pipe(Effect.catch(() => Effect.void));
          changed();
          const after = e instanceof AnalyzerHttpError ? e.retryAfterMs : 0;
          yield* Effect.sleep(
            Math.max(after, Math.min(300_000, 5_000 * 2 ** Math.min(failures - 1, 6))),
          );
          return false;
        }),
      ),
    );
    if (ok) {
      // Coalesce a busy network's WebSocket traffic and rate-limit history reads.
      yield* Effect.sleep('10 seconds');
      yield* Effect.promise((signal) => wake.wait(signal));
    }
  }
});

/** One interruptible child per enabled source revision. Pausing/removing closes its requests. */
export const startAnalyzerSources = Effect.fn('Analyzer.startSources')(function* (
  store: Store,
  changed: () => void,
  deps: Dependencies = {},
) {
  const live = new Map<string, { revision: number; fiber: Fiber.Fiber<void> }>();
  const scope = yield* Effect.scope;
  const wake = yield* Queue.sliding<undefined>(1);
  yield* Effect.addFinalizer(() => Queue.shutdown(wake));
  const signal = () => {
    Queue.offerUnsafe(wake, undefined);
  };
  const synchronize = Effect.gen(function* () {
    const { sources } = yield* stationIO(() => store.analyzerSources());
    for (const [id, entry] of live) {
      if (!sources.some((s) => s.source_id === id && s.enabled && s.revision === entry.revision)) {
        live.delete(id);
        yield* Fiber.interrupt(entry.fiber);
      }
    }
    for (const source of sources) {
      if (!source.enabled || live.has(source.source_id)) continue;
      const fiber = yield* runSource(source, store, changed, deps).pipe(
        Effect.scoped,
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning('analyzer worker stopped', cause).pipe(
                Effect.andThen(Effect.sleep('2 seconds')),
              ),
        ),
        Effect.forkIn(scope),
      );
      live.set(source.source_id, { revision: source.revision, fiber });
      fiber.addObserver(() => {
        // Pausing a source explicitly removes this entry before interrupting it.
        if (live.get(source.source_id)?.fiber !== fiber) return;
        live.delete(source.source_id);
        signal();
      });
    }
  });
  const manage = Effect.gen(function* () {
    let failures = 0;
    while (true) {
      const synced = yield* synchronize.pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.logDebug('analyzer source inventory unavailable', error.code).pipe(
            Effect.as(false),
          ),
        ),
      );
      if (synced) {
        failures = 0;
        yield* Queue.take(wake);
      } else {
        const delay = Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5));
        yield* Effect.raceFirst(Effect.sleep(delay), Queue.take(wake));
      }
    }
  });
  yield* Effect.forkIn(manage, scope);
  return signal;
});
