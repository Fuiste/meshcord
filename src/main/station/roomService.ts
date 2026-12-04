import { Effect, Option } from 'effect';

import type { RoomCommand } from '../../shared/stationRooms';
import { StationFailure, stationIO } from './failure';
import type { HostCredentials } from './hostCredentials';
import type { makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export const makeRooms = Effect.fn('Rooms.initialize')(function* (
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
  credentials: HostCredentials,
) {
  const station = yield* Effect.scope;
  const { credential, drop, take } = credentials;
  const submit = Effect.fn('Rooms.submit')(function* (cmd: RoomCommand) {
    const receipt = yield* stationIO(() => store.beginControl(cmd));
    if (!receipt.created) {
      if (receipt.entry.state !== 'pending') drop(cmd.command_id);
      return { operation_id: cmd.command_id, ...receipt.entry };
    }
    const pending = cmd.kind === 'room.login' ? take(cmd.command_id) : undefined;
    const work = Effect.gen(function* () {
      const radio = yield* radios.selected(cmd.radio_id);
      if (cmd.kind === 'room.leave') {
        yield* stationIO(() => radio.session.rooms.leave(cmd.peer_key));
        return { joined: false };
      }
      if (pending?.radio !== cmd.radio_id || pending.peer !== cmd.peer_key)
        return yield* new StationFailure({
          code: 'invalid_input',
          message: 'room credential missing or expired',
        });
      const role = yield* stationIO(() =>
        radio.session.rooms.login(cmd.peer_key, pending.bytes),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            pending.bytes.fill(0);
          }),
        ),
      );
      if (!radios.current(radio))
        return yield* new StationFailure({
          code: 'unavailable',
          message: 'room radio disconnected',
        });
      const thread = yield* stationIO(() => store.openDirect(cmd.radio_id, cmd.peer_key));
      return { joined: true, role, conversation_id: thread.conversation_id };
    });
    yield* work.pipe(
      Effect.flatMap((result) => stationIO(() => store.completeControl(cmd.command_id, result))),
      Effect.catch((error) =>
        stationIO(() => store.failControl(cmd.command_id, error.code, error.message)),
      ),
      Effect.tap(() => stationIO(() => store.recordStationChange(cmd.radio_id, cmd.peer_key))),
      Effect.ensuring(
        Effect.sync(() => {
          pending?.bytes.fill(0);
          drop(cmd.command_id);
          changed();
        }),
      ),
      Effect.catch((error) => Effect.logError('room operation failed', error.code)),
      Effect.forkIn(station),
    );
    return { operation_id: cmd.command_id, state: 'pending' };
  });
  const list = Effect.fn('Rooms.list')(function* (radio: string, after?: string) {
    const cached = yield* stationIO(() => store.roomHosts(radio, after));
    const current = yield* radios.selected(radio).pipe(Effect.option);
    return {
      ...cached,
      memberships: Option.isSome(current) ? current.value.session.rooms.list() : [],
    };
  });
  return { credential, submit, list };
});
