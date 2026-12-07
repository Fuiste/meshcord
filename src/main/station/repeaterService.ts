import { Effect } from 'effect';

import type { RepeaterCommand } from '../../shared/stationRepeater';
import { StationFailure, stationIO } from './failure';
import type { HostCredentials } from './hostCredentials';
import type { makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export const makeRepeaters = Effect.fn('Repeaters.initialize')(function* (
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
  credentials: HostCredentials,
) {
  const owner = yield* Effect.scope;
  const submit = Effect.fn('Repeaters.submit')(function* (cmd: RepeaterCommand) {
    const id = cmd.command_id;
    const receipt = yield* stationIO(() => store.beginRepeater(cmd));
    if (!receipt.created) {
      credentials.drop(id);
      return { operation_id: id, state: receipt.entry.state };
    }
    const credential = cmd.kind === 'repeater.login' ? credentials.take(id) : undefined;
    const work = Effect.gen(function* () {
      const entry = yield* radios.selected(cmd.radio_id);
      const peer = yield* stationIO(() => store.contact(cmd.radio_id, cmd.peer_key));
      const supported =
        cmd.kind === 'node.telemetry' ? peer.type === 1 || peer.type === 4 : peer.type === 2;
      if (!peer.active || !supported)
        return yield* new StationFailure({
          code: 'invalid_input',
          message: 'Select a compatible contact in the radio inventory',
        });
      if (cmd.kind === 'repeater.login') {
        if (credential?.radio !== cmd.radio_id || credential.peer !== cmd.peer_key)
          return yield* new StationFailure({
            code: 'invalid_input',
            message: 'Repeater credential is missing or expired',
          });
        const role = yield* stationIO(() =>
          entry.session.rooms.login(cmd.peer_key, credential.bytes, 2),
        );
        return { role };
      }
      if (cmd.kind === 'repeater.logout') {
        yield* stationIO(() => entry.session.rooms.leave(cmd.peer_key));
        return { role: null };
      }
      return yield* stationIO(() => entry.session.repeaters.perform(cmd));
    });
    yield* work.pipe(
      Effect.flatMap((result) => stationIO(() => store.completeControl(id, result))),
      Effect.catch((error) => stationIO(() => store.failControl(id, error.code, error.message))),
      Effect.tap(() => stationIO(() => store.recordStationChange(cmd.radio_id, cmd.peer_key))),
      Effect.ensuring(
        Effect.sync(() => {
          credential?.bytes.fill(0);
          changed();
        }),
      ),
      Effect.catch((error) => Effect.logError('repeater operation journal failed', error.code)),
      Effect.forkIn(owner),
    );
    return { operation_id: id, state: 'pending' };
  }, Effect.uninterruptible);
  const role = Effect.fn('Repeaters.role')(function* (radio: string, key: string) {
    const entry = yield* radios.selected(radio);
    return entry.session.rooms.role(key, 2) ?? null;
  });
  return { submit, role };
});
