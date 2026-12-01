import type { Connection } from '@liamcottle/meshcore.js';
import { Cause, Context, Data, Effect, Exit, Layer } from 'effect';

import { connectionDriver } from '../lib/drivers/ConnectionDriver';
import type { IdentityId, TransportParams } from '../lib/types';

interface CompanionPort {
  open: (params: TransportParams, skipDiscoverSelf: boolean) => Promise<IdentityId>;
  getHandle: (id: IdentityId) => Connection | null;
  close: (id: IdentityId) => Promise<void>;
}

export class MeshcordCompanion extends Context.Service<MeshcordCompanion, CompanionPort>()(
  'meshcord/renderer/Companion',
) {}

export class CompanionError extends Data.TaggedError('CompanionError')<{
  readonly stage: 'open' | 'attach' | 'close';
  readonly message: string;
  readonly cause?: unknown;
}> {}

const sdkFailure = (stage: 'open' | 'close', cause: unknown) =>
  new CompanionError({
    stage,
    message:
      cause instanceof Error
        ? cause.message
        : typeof cause === 'string'
          ? cause
          : 'MeshCore companion ' + stage + ' failed',
    cause,
  });

export const meshcordCompanionLive = Layer.succeed(MeshcordCompanion, {
  open: (params, skipDiscoverSelf) =>
    connectionDriver.connect('meshcore', params, { skipDiscoverSelf }),
  getHandle: (id) => connectionDriver.getHandle(id) as Connection | null,
  close: (id) => connectionDriver.disconnect(id),
});

export const closeCompanion = Effect.fn('MeshcordCompanion.close')(function* (id: IdentityId) {
  const port = yield* MeshcordCompanion;
  yield* Effect.tryPromise({
    try: () => port.close(id),
    catch: (cause) => sdkFailure('close', cause),
  });
});

export const openCompanion = Effect.fn('MeshcordCompanion.open')(function* (
  params: TransportParams,
  skipDiscoverSelf: boolean,
) {
  const port = yield* MeshcordCompanion;
  // The driver publishes a slot after discovery. While we adopt it, failure or
  // interruption must close the slot, including an unabortable WebSerial picker.
  return yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => port.open(params, skipDiscoverSelf),
      catch: (cause) => sdkFailure('open', cause),
    }),
    (id) =>
      Effect.suspend(() => {
        const conn = port.getHandle(id);
        if (!conn)
          return Effect.fail(
            new CompanionError({
              stage: 'attach',
              message: 'MeshCore companion returned no handle',
            }),
          );
        return Effect.succeed({ conn, driverIdentityId: id });
      }),
    (id, exit) =>
      Exit.isFailure(exit)
        ? closeCompanion(id).pipe(Effect.catch((error) => Effect.logWarning(error)))
        : Effect.void,
  );
});

/** Promise boundary for browser lifecycle callbacks. Preserve chooser cancellation and OS errors. */
export async function runCompanion<A>(
  command: Effect.Effect<A, CompanionError, MeshcordCompanion>,
): Promise<A> {
  const result = await Effect.runPromiseExit(command.pipe(Effect.provide(meshcordCompanionLive)));
  if (Exit.isSuccess(result)) return result.value;
  const error = Cause.squash(result.cause);
  if (error instanceof CompanionError && error.stage !== 'attach') {
    // The SDK rejects with undefined on serial timeouts and structured values on GATT failures.
    throw error.cause;
  }
  throw error;
}

export function disconnectMeshcordDevice(id: IdentityId): Promise<void> {
  return runCompanion(closeCompanion(id));
}
