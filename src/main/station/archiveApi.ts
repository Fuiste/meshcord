import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

export const archiveQuery = Effect.fn('Station.archiveQuery')(function* (url: URL) {
  const { store } = yield* Station;
  const [, , , route, collection, seq] = url.pathname.split('/');
  const params = url.searchParams;
  const allowed = route === 'archive-index' ? ['after', 'kind', 'limit'] : ['offset'];
  const invalid = () =>
    new StationFailure({ code: 'invalid_input', message: 'invalid archive query' });
  for (const key of params.keys()) {
    if (
      !allowed.includes(key) ||
      params.getAll(key).length !== 1 ||
      (key !== 'kind' && !/^\d+$/.test(params.get(key)!))
    )
      return yield* invalid();
  }
  if (route === 'archive-index')
    return yield* stationIO(() =>
      store.profileArchiveIndex({
        kind: params.get('kind') ?? undefined,
        after: params.has('after') ? Number(params.get('after')) : undefined,
        limit: params.has('limit') ? Number(params.get('limit')) : undefined,
      }),
    );
  if ((collection !== 'records' && collection !== 'conflicts') || !/^\d+$/.test(seq))
    return yield* invalid();
  return yield* stationIO(() =>
    store.profileArchiveChunk(collection, Number(seq), Number(params.get('offset') ?? 0)),
  );
});
