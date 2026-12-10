import { Clock, Duration, Effect, Queue, Result, Schedule } from 'effect';

import type { BroadcastTarget, ScheduleCommand } from '../../shared/stationSchedules';
import { StationFailure, stationIO } from './failure';
import type { makeOutbox } from './outbox';
import type { makeRadioRegistry } from './radios';
import type { ScheduledRun } from './scheduleStore';
import type { StationStoreClient } from './storeWorker';

const gapMs = 10_000;
const driftMs = 5_000;
const journalBackoff = Schedule.exponential('1 second').pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(30))),
  ),
);
type Radios = Effect.Success<ReturnType<typeof makeRadioRegistry>>;
const skipped = (message: string) => new StationFailure({ code: 'conflict', message });

export const makeScheduledBroadcasts = Effect.fn('Broadcasts.initialize')(function* (
  store: StationStoreClient,
  radios: Radios,
  submit: ReturnType<typeof makeOutbox>,
  changed: () => void,
) {
  const scope = yield* Effect.scope;
  const wake = yield* Queue.sliding<undefined>(1);
  const started = yield* Clock.currentTimeMillis;
  yield* stationIO(() => store.scheduleStartup(started));
  const signal = () => {
    Queue.offerUnsafe(wake, undefined);
    changed();
  };

  const check = Effect.fn('Broadcasts.eligible')(function* (
    run: ScheduledRun,
    target: BroadcastTarget,
    latest: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    if (now > latest || !(yield* stationIO(() => store.scheduleAllowed(run, now))))
      return yield* skipped('schedule changed or firing window expired');
    yield* radios.selected(target.radio_id);
    if (target.kind === 'room') {
      const role = radios.roomRole(target.radio_id, target.key);
      if (role !== 'readwrite' && role !== 'admin')
        return yield* skipped('room requires a current write grant');
    }
    const thread = yield* stationIO(() => store.scheduleResolve(target));
    if (!thread) return yield* skipped('target conversation unavailable');
    return thread;
  });

  const enqueue = Effect.fn('Broadcasts.enqueue')(function* (
    run: ScheduledRun,
    target: BroadcastTarget,
    index: number,
    latest: number,
  ) {
    const thread = yield* check(run, target, latest);
    const verify = Effect.flatMap(check(run, target, latest), (current) =>
      current === thread ? Effect.void : Effect.fail(skipped('target identity changed')),
    );
    return yield* submit(
      {
        kind: 'chat.send',
        command_id: 'sched-' + run.id + '-' + String(index),
        radio_id: target.radio_id,
        conversation_id: thread,
        text: run.definition.text,
      },
      verify,
    );
  });
  const dispatch = Effect.fn('Broadcasts.dispatch')(function* (
    run: ScheduledRun,
    target: BroadcastTarget,
    index: number,
    latest: number,
  ) {
    const attempt = yield* Effect.result(enqueue(run, target, index, latest));
    if (Result.isFailure(attempt)) {
      const error = attempt.failure;
      return yield* stationIO(() =>
        store.scheduleRecord(
          run.id,
          index,
          error.code === 'internal' ? 'failed' : 'skipped',
          error.message,
          null,
        ),
      );
    }
    const operation = attempt.success;
    yield* stationIO(() =>
      store.scheduleRecord(run.id, index, 'queued', null, operation.operation_id),
    );
    changed();
    // Start the spacing clock after the first handoff has settled. The outbox owns delivery evidence.
    while (true) {
      const op = yield* stationIO(() => store.operation(operation.operation_id));
      if (op.state !== 'accepted' && op.state !== 'dispatching') return;
      if ((yield* Clock.currentTimeMillis) > latest + 30_000) return;
      yield* Effect.sleep(100);
    }
  });

  const execute = Effect.fn('Broadcasts.execute')(function* (run: ScheduledRun) {
    let nextStart = run.started;
    let expired = false;
    for (const [index, target] of run.definition.targets.entries()) {
      if (!target.enabled) continue;
      const wait = nextStart - (yield* Clock.currentTimeMillis);
      if (wait > 0) yield* Effect.sleep(wait);
      if ((yield* Clock.currentTimeMillis) > nextStart + driftMs) expired = true;
      if (expired) {
        yield* stationIO(() =>
          store.scheduleRecord(run.id, index, 'skipped', 'station missed the firing window', null),
        );
        continue;
      }
      yield* dispatch(run, target, index, nextStart + driftMs);
      changed();
      nextStart = (yield* Clock.currentTimeMillis) + gapMs;
    }
  });
  const finalize = Effect.fn('Broadcasts.finalize')(function* (run: ScheduledRun) {
    const at = yield* Clock.currentTimeMillis;
    // A lost write response only retries SQLite, never a radio handoff.
    yield* stationIO(() => store.scheduleFinish(run.id, at)).pipe(
      Effect.tapError((error) =>
        Effect.logWarning('broadcast journal finalization delayed', error.code),
      ),
      Effect.retry(journalBackoff),
    );
    signal();
  });
  const launch = (run: ScheduledRun) =>
    execute(run).pipe(
      Effect.catch((error) =>
        Effect.logWarning('broadcast interrupted while recording handoff', error.code),
      ),
      Effect.andThen(finalize(run)),
      Effect.interruptible,
      Effect.forkIn(scope),
    );
  const command = Effect.fn('Broadcasts.command')(function* (request: ScheduleCommand) {
    const now = yield* Clock.currentTimeMillis;
    const names = Object.fromEntries(radios.list().map((entry) => [entry.radio_id, entry.name]));
    const result = yield* stationIO(() => store.scheduleMutate(request, now, names));
    if (result.run) yield* launch(result.run);
    signal();
    return result.receipt;
  }, Effect.uninterruptible);

  let lastWake: number | undefined, lastCheck: number | undefined;
  const tick = Effect.fn('Broadcasts.tick')(function* () {
    const now = yield* Clock.currentTimeMillis;
    const slept =
      lastCheck !== undefined &&
      (now < lastCheck || (lastWake !== undefined && now > lastWake + driftMs));
    const { run, wait } = yield* stationIO(() => store.scheduleTick(now, slept));
    if (run) {
      changed();
      yield* launch(run);
    }
    const delay = wait === null ? null : Math.min(60_000, wait);
    lastCheck = now;
    lastWake = delay === null ? undefined : now + delay;
    if (delay === null) yield* Queue.take(wake);
    else if (delay > 0) yield* Effect.raceFirst(Effect.sleep(delay), Queue.take(wake));
  });
  yield* tick().pipe(
    Effect.catch((error) =>
      Effect.andThen(Effect.logWarning('broadcast timer delayed', error.code), Effect.sleep(1000)),
    ),
    Effect.forever,
    Effect.forkIn(scope),
  );
  return { command };
});
