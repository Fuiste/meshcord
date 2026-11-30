import { Data, Effect } from 'effect';

import { mediaOnlyRouting } from '@/shared/meshcordMedia/wire';

import {
  MESHCORE_COMPANION_CLI_MIN_VER,
  runMeshcoreCompanionCli,
} from '../meshcore/meshcoreCompanionCli';
import type { MeshCoreConnection } from '../meshcore/meshcoreHookTypes';

interface RadioOwner {
  identity: string;
  protocolVersion?: number | null;
  conn: MeshCoreConnection;
  active(): boolean;
}
export class RadioRouteError extends Data.TaggedError('RadioRouteError')<{
  readonly message: string;
}> {}
interface RadioCapability {
  identity: string | null;
  state: 'disconnected' | 'checking' | 'ready' | 'unavailable';
  detail: string;
}
const idle: RadioCapability = {
  identity: null,
  state: 'disconnected',
  detail: 'connect your meshcore companion',
};
const listeners = new Set<() => void>();
let snapshot = idle;
let owner: RadioOwner | undefined;
let recheck: (() => void) | undefined;
function publish(value: RadioCapability) {
  if (
    value.state === snapshot.state &&
    value.identity === snapshot.identity &&
    value.detail === snapshot.detail
  )
    return;
  snapshot = value;
  for (const listener of listeners) listener();
}
export const getMediaCapability = () => snapshot;
export function subscribeMediaCapability(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const verify = Effect.fn('MediaMesh.verifyRadio2')(function* (radio: RadioOwner) {
  if (radio.protocolVersion != null && radio.protocolVersion < MESHCORE_COMPANION_CLI_MIN_VER)
    return yield* new RadioRouteError({ message: 'this companion does not support mediamesh' });
  const replies: string[] = [];
  for (const command of ['get radio2', 'get tx.media', 'get radio2.cross']) {
    if (owner !== radio || !radio.active())
      return yield* new RadioRouteError({ message: idle.detail });
    const result = yield* Effect.tryPromise({
      try: () => runMeshcoreCompanionCli(radio.conn, command),
      catch: () => new RadioRouteError({ message: 'could not verify radio2 routing' }),
    });
    if (result.kind !== 'ok')
      return yield* new RadioRouteError({ message: 'this companion does not support mediamesh' });
    replies.push(result.reply);
  }
  if (!mediaOnlyRouting(replies[0], replies[1], replies[2]))
    return yield* new RadioRouteError({
      message: 'mediamesh requires a transmit-capable radio2, tx.media radio2 and radio2.cross off',
    });
  if (owner !== radio || !radio.active())
    return yield* new RadioRouteError({ message: idle.detail });
  publish({ identity: radio.identity, state: 'ready', detail: 'radio2 verified' });
});
export function verifyMediaCapability(radio: RadioOwner) {
  return verify(radio).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (owner === radio)
          publish({ identity: radio.identity, state: 'unavailable', detail: error.message });
      }),
    ),
  );
}
export function refreshMediaCapability() {
  recheck?.();
}
export function bindMediaCapability(
  radio: RadioOwner,
  dispatch: (effect: Effect.Effect<void, Error>) => void,
) {
  owner = radio;
  recheck = () => {
    publish({ identity: radio.identity, state: 'checking', detail: 'checking radio2…' });
    dispatch(verifyMediaCapability(radio));
  };
  refreshMediaCapability();
  return () => {
    if (owner !== radio) return;
    owner = undefined;
    recheck = undefined;
    publish(idle);
  };
}
