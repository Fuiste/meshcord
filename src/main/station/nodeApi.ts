import { Effect } from 'effect';

import { nodeHistoryEndpoint } from '../../shared/stationNodeEndpoints';
import { StationFailure, stationIO } from './failure';
import { Station } from './service';

const invalid = (message: string) => new StationFailure({ code: 'invalid_input', message });
const publicKey = /^[a-f0-9]{64}$/u;
export const nodeQuery = Effect.fn('Station.nodeQuery')(function* (url: URL) {
  const [, , , radio, peerOrWatch, page] = url.pathname.split('/');
  const station = yield* Station;
  if (!publicKey.test(radio)) return yield* invalid('Select a radio by its full public key');
  if (page === 'history') {
    const q = yield* Effect.try({
      try: () => nodeHistoryEndpoint.parse(url),
      catch: () => invalid('invalid node history parameters'),
    });
    return yield* stationIO(() =>
      station.store.nodeHistory(
        q.radio,
        q.peer,
        q.series,
        q.since === undefined ? undefined : Number(q.since),
        q.until === undefined ? undefined : Number(q.until),
      ),
    );
  }
  const params = url.searchParams;
  const watch = peerOrWatch === 'watchlist' && page === undefined;
  const allowed = watch ? ['after'] : [];
  for (const key of params.keys())
    if (!allowed.includes(key) || params.getAll(key).length !== 1)
      return yield* invalid('Unsupported or repeated node query parameter');
  if (watch) {
    const after = params.get('after');
    if (after !== null && !publicKey.test(after)) return yield* invalid('Invalid watchlist cursor');
    return yield* stationIO(() => station.store.nodeWatchlist(radio, after ?? undefined));
  }
  if (!publicKey.test(peerOrWatch)) return yield* invalid('Select a node by its full public key');
  if (page === 'observations')
    return yield* stationIO(() => station.store.nodeObservations(radio, peerOrWatch));
  return yield* invalid('unknown node resource');
});
