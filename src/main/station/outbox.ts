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
    epoch: number,
  ) {
    yield* Effect.sleep(windowMs);
    const now = yield* Clock.currentTimeMillis;
    const continuous =
      hadCoverage &&
      entry.coverageEpoch === epoch &&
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
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const tx = yield* stationIO(() =>
      store.claimHandoff(operation.operation_id, { seconds, name: entry.session.name }),
    );
    if (tx.kind === 'direct') {
      const result = yield* entry.directLane.withPermit(
        Effect.gen(function* () {
          if (!radios.current(entry))
            return yield* new StationFailure({
              code: 'conflict',
              message: 'direct contact session has ended',
            });
          yield* stationIO(() => store.reserveDirectReceipt(tx.operation_id, entry.epoch));
          const receipt = yield* stationIO(() =>
            entry.session.sendDirect(tx.peer_key, tx.text, seconds),
          );
          const op = yield* stationIO(() =>
            store.bindDirectReceipt(
              tx.operation_id,
              entry.epoch,
              receipt.ackCode,
              receipt.timeoutMs,
            ),
          );
          changed();
          return { op, timeout: receipt.timeoutMs };
        }),
      );
      if (result.op.state === 'awaiting_ack') {
        if (result.timeout <= 0 || result.timeout > 86_400_000)
          return yield* settle(tx.operation_id, 'incomplete', 'awaiting_ack');
        yield* Effect.sleep(result.timeout).pipe(
          Effect.andThen(settle(tx.operation_id, 'ack_timeout', 'awaiting_ack')),
          Effect.catch((error) => Effect.logWarning('direct receipt timer failed', error.code)),
          Effect.forkIn(entry.scope),
        );
      }
      return;
    }
    const args = [tx.channel_index, tx.fingerprint, tx.text, seconds] as const;
    const digest = yield* Effect.try({
      try: () => entry.session.channelDigest(...args),
      catch: asFailure,
    });
    yield* stationIO(() => store.bindRepeat(tx.operation_id, digest));
    const hadCoverage = entry.observing;
    yield* stationIO(() => entry.session.sendChannel(...args, tx.channel_scope));
    yield* settle(tx.operation_id, 'listening', 'dispatching');
    const start = yield* Clock.currentTimeMillis;
    yield* observe(entry, tx.operation_id, start, hadCoverage, entry.coverageEpoch).pipe(
      Effect.catch((error) => Effect.logError('station observation failed', error.code)),
      Effect.forkIn(entry.scope),
    );
  });
  return Effect.fn('Outbox.submit')(function* (
    command: StationRetryCommand | StationSendCommand,
    beforeHandoff: Effect.Effect<void, StationFailure> = Effect.void,
    selectedIncident?: string,
  ) {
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
    const accepted = yield* stationIO(() => store.accept(command, selectedIncident)).pipe(
      Effect.onError(() => Effect.sync(release)),
    );
    if (!accepted.created) {
      release();
      return accepted.operation;
    }
    changed();
    yield* entry.settingsLane
      .withPermit(Effect.andThen(beforeHandoff, handoff(entry, accepted.operation)))
      .pipe(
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
