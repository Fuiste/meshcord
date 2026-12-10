import { randomUUID } from 'node:crypto';

import { Effect, Option, Semaphore } from 'effect';

import type { RoomCommand } from '../../shared/stationRooms';
import { StationFailure, stationIO } from './failure';
import type { HostCredentials } from './hostCredentials';
import type { makeRadioRegistry } from './radios';
import type { RoomVault } from './roomVault';
import type { StationStoreClient } from './storeWorker';

export const makeRooms = Effect.fn('Rooms.initialize')(function* (
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
  credentials: HostCredentials,
  vault: RoomVault,
) {
  const station = yield* Effect.scope;
  const restored = new WeakSet<object>();
  const { credential, drop, take } = credentials;
  const gates = new Map<string, { gate: Semaphore.Semaphore; users: number }>();
  const ordered = <A, E, R>(radio: string, work: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const entry = gates.get(radio) ?? { gate: Semaphore.makeUnsafe(1), users: 0 };
      gates.set(radio, entry);
      entry.users++;
      return entry.gate.withPermit(work).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (--entry.users === 0) gates.delete(radio);
          }),
        ),
      );
    });
  const perform = Effect.fn('Rooms.perform')(function* (
    cmd: RoomCommand,
    pending: ReturnType<typeof take>,
  ) {
    if (cmd.kind === 'room.forget') {
      yield* stationIO(() => vault.forget(cmd.radio_id, cmd.peer_key, cmd.expected_version));
      return { joined: !!radios.roomRole(cmd.radio_id, cmd.peer_key), forgotten: true };
    }
    const radio = yield* radios.selected(cmd.radio_id);
    if (cmd.kind === 'room.leave') {
      yield* stationIO(() => vault.forget(cmd.radio_id, cmd.peer_key));
      yield* stationIO(() => radio.session.rooms.leave(cmd.peer_key));
      return { joined: false };
    }
    const saved = cmd.credential_mode === 'saved';
    if (!saved && (pending?.radio !== cmd.radio_id || pending.peer !== cmd.peer_key))
      return yield* new StationFailure({
        code: 'invalid_input',
        message: 'room credential missing or expired',
      });
    const secret = saved
      ? yield* stationIO(() => vault.read(cmd.radio_id, cmd.peer_key))
      : pending!.bytes;
    return yield* Effect.gen(function* () {
      const role = yield* stationIO(() => radio.session.rooms.login(cmd.peer_key, secret));
      if (!radios.current(radio))
        return yield* new StationFailure({
          code: 'unavailable',
          message: 'room radio disconnected',
        });
      const thread = yield* stationIO(() => store.openDirect(cmd.radio_id, cmd.peer_key));
      const remembered =
        cmd.credential_mode === 'remember'
          ? yield* stationIO(() => vault.save(cmd.radio_id, cmd.peer_key, secret)).pipe(
              Effect.as(true),
              Effect.catch(() => Effect.succeed(false)),
            )
          : undefined;
      return {
        joined: true,
        role,
        conversation_id: thread.conversation_id,
        remembered,
        ...(pending?.verification && { verification: pending.verification }),
      };
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          secret.fill(0);
        }),
      ),
    );
  });
  const journal = Effect.fn('Rooms.journal')(function* (cmd: RoomCommand, wait: boolean) {
    const receipt = yield* stationIO(() => store.beginControl(cmd));
    if (!receipt.created) {
      if (receipt.entry.state !== 'pending') drop(cmd.command_id);
      return { operation_id: cmd.command_id, ...receipt.entry };
    }
    const pending = cmd.kind === 'room.login' ? take(cmd.command_id) : undefined;
    const work = ordered(cmd.radio_id, perform(cmd, pending)).pipe(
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
    );
    if (wait) yield* work;
    else yield* work.pipe(Effect.forkIn(station));
    return { operation_id: cmd.command_id, state: 'pending' };
  });
  const restore = Effect.fn('Rooms.restore')(function* (radio_id: string) {
    const entry = yield* radios.selected(radio_id);
    if (restored.has(entry)) return;
    restored.add(entry);
    for (const peer_key of yield* stationIO(() => vault.list(radio_id))) {
      if (!radios.current(entry)) return;
      if (!entry.session.rooms.role(peer_key))
        yield* journal(
          {
            kind: 'room.login',
            credential_mode: 'saved',
            command_id: randomUUID(),
            radio_id,
            peer_key,
          },
          true,
        );
    }
  });
  const onConnect = (radio: string) =>
    restore(radio).pipe(
      Effect.catch((error) => Effect.logWarning('saved room login unavailable', error.code)),
      Effect.forkIn(station),
    );
  const list = Effect.fn('Rooms.list')(function* (radio: string, after?: string) {
    const cached = yield* stationIO(() => store.roomHosts(radio, after));
    const saved = new Set(yield* stationIO(() => vault.list(radio)));
    const current = yield* radios.selected(radio).pipe(Effect.option);
    return {
      ...cached,
      hosts: cached.hosts.map((host) => ({ ...host, remembered: saved.has(host.peer_key) })),
      memberships: Option.isSome(current) ? current.value.session.rooms.list() : [],
    };
  });
  return { credential, submit: (cmd: RoomCommand) => journal(cmd, false), list, onConnect };
});
