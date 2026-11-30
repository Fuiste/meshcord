import { Data, Effect } from 'effect';

import { isMeshcordProfileStorageKey } from '@/shared/meshcordProfile';

class ProfileImportError extends Data.TaggedError('ProfileImportError')<{
  stage: 'read' | 'preferences';
  cause: unknown;
}> {}

export const importCascadiaProfile = Effect.fn('meshcord.importCascadiaProfile')(function* (
  read: Window['meshcord']['profile']['importCascadia'],
  storage: Pick<Storage, 'getItem' | 'setItem'>,
) {
  const result = yield* Effect.tryPromise({
    try: read,
    catch: (cause) => new ProfileImportError({ stage: 'read', cause }),
  });
  if (!result.cancelled) {
    yield* Effect.try({
      try: () => {
        for (const [key, value] of result.boardEntries) {
          if (isMeshcordProfileStorageKey(key) && storage.getItem(key) === null) {
            storage.setItem(key, value);
          }
        }
      },
      catch: (cause) => new ProfileImportError({ stage: 'preferences', cause }),
    });
  }
  return result;
});
