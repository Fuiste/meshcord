import { Clock, Effect } from 'effect';

import type { BoardCommand } from '../../shared/stationBoards';
import { stationIO } from './failure';
import type { makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export const makeBoards = Effect.fn('Boards.start')(function* (
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
) {
  // A disconnected client cannot cancel a request that has been accepted by the station.
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        yield* Effect.sleep('5 seconds');
        const expired = yield* stationIO(() => store.boardExpire()).pipe(
          Effect.catch((error) =>
            Effect.as(Effect.logError('board expiry unavailable', error.code), 0),
          ),
        );
        if (expired) changed();
      }),
    ),
  );
  return Effect.fn('Boards.submit')(function* (cmd: BoardCommand) {
    const online = radios.list().some((radio) => radio.radio_id === cmd.radio_id);
    const accepted = yield* stationIO(() => store.boardCommand(cmd, online));
    if (!accepted.created) return accepted.result;
    changed();
    const op = accepted.result;
    if (!('operation_id' in op)) return op;
    const dispatch = Effect.gen(function* () {
      const radio = yield* radios.selected(cmd.radio_id);
      const frame = yield* stationIO(() => store.boardClaim(op.operation_id));
      const time = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      yield* stationIO(() => radio.session.sendDirect(cmd.host_key, frame, time));
    }).pipe(
      Effect.catch(() => stationIO(() => store.boardUnavailable(op.operation_id, op.attempt))),
      Effect.ensuring(Effect.sync(changed)),
      Effect.catch((error) => Effect.logError('board operation failed', error.code)),
    );
    const radio = yield* radios.selected(cmd.radio_id).pipe(Effect.option);
    if (radio._tag === 'Some') yield* dispatch.pipe(Effect.forkIn(radio.value.scope));
    else yield* stationIO(() => store.boardUnavailable(op.operation_id, op.attempt));
    return op;
  });
});
