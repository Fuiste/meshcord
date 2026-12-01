import { Data, Effect } from 'effect';

import {
  isMeshcordProfileStorageKey,
  mergeMeshcordReadMarks,
  meshcordLegacyReadKeys,
} from '@/shared/meshcordProfile';

import { draftsStorageKey, parseChatDrafts } from '../../lib/chatPanelProtocolStorage';

class ProfileImportError extends Data.TaggedError('ProfileImportError')<{
  stage: 'read' | 'preferences';
  cause: unknown;
}> {}

export const importCascadiaProfile = Effect.fn('meshcord.importCascadiaProfile')(function* (
  read: Window['meshcord']['profile']['importCascadia'],
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  onImportedReadMarks?: (feed: 'chat' | 'rooms', marks: Record<string, number>) => void,
) {
  const result = yield* Effect.tryPromise({
    try: read,
    catch: (cause) => new ProfileImportError({ stage: 'read', cause }),
  });
  if (!result.cancelled) {
    yield* Effect.try({
      try: () => {
        for (const [key, value] of result.boardEntries) {
          if (!isMeshcordProfileStorageKey(key)) continue;
          const existing = storage.getItem(key);
          const readKeys = meshcordLegacyReadKeys.find(([localKey]) => localKey === key);
          if (readKeys) {
            const merged = mergeMeshcordReadMarks(existing, value);
            if (merged !== null && merged !== existing) storage.setItem(key, merged);
            const imported = mergeMeshcordReadMarks(null, value);
            if (imported !== null)
              onImportedReadMarks?.(readKeys[2], JSON.parse(imported) as Record<string, number>);
          } else if (existing === null) {
            storage.setItem(key, value);
          } else if (key === draftsStorageKey('meshcore')) {
            const local = parseChatDrafts(existing);
            const incoming = parseChatDrafts(value);
            if (
              local &&
              incoming &&
              Object.keys(incoming).some((view) => !Object.hasOwn(local, view))
            ) {
              storage.setItem(key, JSON.stringify({ ...incoming, ...local }));
            }
          }
        }
      },
      catch: (cause) => new ProfileImportError({ stage: 'preferences', cause }),
    });
  }
  return result;
});
