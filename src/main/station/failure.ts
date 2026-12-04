import { Data, Effect } from 'effect';

import type { StationFailureCode } from '../../shared/stationContract';
import { MeshcoreTcpError } from './meshcoreLink';
import { StationStoreError } from './storeTypes';

export class StationFailure extends Data.TaggedError('StationFailure')<{
  readonly code: StationFailureCode;
  readonly message: string;
}> {}

export function asFailure(cause: unknown): StationFailure {
  if (cause instanceof StationFailure) return cause;
  if (cause instanceof StationStoreError)
    return new StationFailure({ code: cause.code, message: cause.message });
  if (cause instanceof MeshcoreTcpError) {
    const code =
      cause.code === 'invalid'
        ? 'invalid_input'
        : cause.code === 'rejected'
          ? 'conflict'
          : cause.code === 'unknown'
            ? 'outcome_unknown'
            : 'unavailable';
    return new StationFailure({
      code,
      message: cause.code === 'disconnected' ? 'companion connection unavailable' : cause.message,
    });
  }
  return new StationFailure({ code: 'internal', message: 'station operation failed' });
}

export const stationIO = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: asFailure });
