import { Effect } from 'effect';

import type { RoomCredential } from '../../shared/stationRooms';
import { StationFailure } from './failure';

export const makeHostCredentials = Effect.fn('HostCredentials.initialize')(function* () {
  const secrets = new Map<
    string,
    {
      radio: string;
      peer: string;
      bytes: Buffer;
      verification?: string;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const drop = (id: string) => {
    const value = secrets.get(id);
    if (value) {
      clearTimeout(value.timer);
      value.bytes.fill(0);
      secrets.delete(id);
    }
  };
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const id of secrets.keys()) drop(id);
    }),
  );
  function credential(input: RoomCredential) {
    return Effect.try({
      try: () => {
        if (secrets.size >= 32 && !secrets.has(input.command_id))
          throw new StationFailure({
            code: 'busy',
            message: 'too many pending remote credentials',
          });
        const bytes = Buffer.from(input.password, 'utf8');
        if (bytes.length > 15 || bytes.includes(0)) {
          bytes.fill(0);
          throw new StationFailure({
            code: 'invalid_input',
            message: 'remote password must fit 15 utf-8 bytes',
          });
        }
        const previous = secrets.get(input.command_id);
        if (previous) {
          const same =
            previous.radio === input.radio_id &&
            previous.peer === input.peer_key &&
            previous.bytes.equals(bytes) &&
            previous.verification === input.verification;
          bytes.fill(0);
          if (!same)
            throw new StationFailure({
              code: 'conflict',
              message: 'credential id already belongs to another login',
            });
          return;
        }
        const timer = setTimeout(() => {
          drop(input.command_id);
        }, 30_000);
        timer.unref();
        secrets.set(input.command_id, {
          radio: input.radio_id,
          peer: input.peer_key,
          bytes,
          verification: input.verification,
          timer,
        });
      },
      catch: (error) =>
        error instanceof StationFailure
          ? error
          : new StationFailure({ code: 'invalid_input', message: 'invalid one-time credential' }),
    });
  }
  function take(id: string) {
    const entry = secrets.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      secrets.delete(id);
    }
    return entry;
  }
  return { credential, take, drop };
});
export type HostCredentials = Effect.Success<ReturnType<typeof makeHostCredentials>>;
