import { Clock, Effect } from 'effect';

import type { StationRetryCommand, StationSendCommand } from '../../shared/stationContract';
import { MS_PER_MINUTE } from '../../shared/timeConstants';
import { asFailure, StationFailure, stationIO } from './failure';
import type { ConnectedRadio, makeRadioRegistry } from './radios';
import type { OperationState, StationOperation } from './storeTypes';
import type { StationStoreClient } from './storeWorker';

const windowMs = 2 * MS_PER_MINUTE;
type RadioRegistry = Effect.Success<ReturnType<typeof makeRadioRegistry>>;
export function makeOutbox(store: StationStoreClient, radios: RadioRegistry, changed: () => void) {
  const queued = new Map<ConnectedRadio, number>();
  const settle = Effect.fn('Outbox.settle')(function* (
    id: string,
    state: OperationState,
    from: OperationState,
  ) {
    const prior = yield* stationIO(() => store.operation(id));
    if (prior.state !== from) return;
    yield* stationIO(() => store.transition(id, state)).pipe(
      Effect.catch((error) => (error.code === 'conflict' ? Effect.void : Effect.fail(error))),
    );
    changed();
  });
  const observe = Effect.fn('Outbox.observe')(function* (
    entry: ConnectedRadio,
    operationId: string,
    start: number,
    hadCoverage: boolean,
  ) {
    yield* Effect.sleep(windowMs);
    const now = yield* Clock.currentTimeMillis;
    const continuous =
      hadCoverage &&
      radios.current(entry) &&
      now >= start + windowMs &&
      now <= start + windowMs + 5000;
    yield* settle(operationId, continuous ? 'quiet' : 'incomplete', 'listening');
  });
  const handoff = Effect.fn('Outbox.handoff')(function* (
    entry: ConnectedRadio,
    operation: StationOperation,
  ) {
    if (!radios.current(entry)) return yield* settle(operation.operation_id, 'failed', 'accepted');
    const tx = yield* stationIO(() => store.claimHandoff(operation.operation_id));
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const args = [tx.channel_index, tx.fingerprint, tx.text, seconds] as const;
    const digest = yield* Effect.try({
      try: () => entry.session.channelDigest(...args),
      catch: asFailure,
    });
    yield* stationIO(() => store.bindRepeat(tx.operation_id, digest));
    const hadCoverage = entry.observing;
    yield* stationIO(() => entry.session.sendChannel(...args));
    yield* settle(tx.operation_id, 'listening', 'dispatching');
    const start = yield* Clock.currentTimeMillis;
    yield* observe(entry, tx.operation_id, start, hadCoverage).pipe(
      Effect.catch((error) => Effect.logError('station observation failed', error.code)),
      Effect.forkIn(entry.scope),
    );
  });
  return Effect.fn('Outbox.submit')(function* (command: StationRetryCommand | StationSendCommand) {
    // A lost HTTP response is recoverable even when the radio has since gone offline.
    const prior = yield* stationIO(() => store.findAccepted(command));
    if (prior) return prior;
    const entry = yield* radios.selected(command.radio_id);
    if ((queued.get(entry) ?? 0) >= 32)
      return yield* new StationFailure({ code: 'busy', message: 'radio transmit queue is full' });
    queued.set(entry, (queued.get(entry) ?? 0) + 1);
    const release = () => {
      const remaining = (queued.get(entry) ?? 1) - 1;
      if (remaining === 0) queued.delete(entry);
      else queued.set(entry, remaining);
    };
    const accepted = yield* stationIO(() => store.accept(command)).pipe(
      Effect.onError(() => Effect.sync(release)),
    );
    if (!accepted.created) {
      release();
      return accepted.operation;
    }
    changed();
    yield* handoff(entry, accepted.operation).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const id = accepted.operation.operation_id;
          yield* settle(id, 'failed', 'accepted');
          yield* settle(
            id,
            error.code === 'conflict' || error.code === 'invalid_input'
              ? 'failed'
              : 'outcome_unknown',
            'dispatching',
          );
        }),
      ),
      Effect.catch((error) => Effect.logError('station handoff recovery failed', error.code)),
      Effect.ensuring(Effect.sync(release)),
      Effect.forkIn(entry.scope),
    );
    return accepted.operation;
  }, Effect.uninterruptible);
}
