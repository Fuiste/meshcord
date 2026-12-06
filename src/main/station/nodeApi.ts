import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

const invalid = (message: string) => new StationFailure({ code: 'invalid_input', message });
const publicKey = /^[a-f0-9]{64}$/u;
export const nodeQuery = Effect.fn('Station.nodeQuery')(function* (url: URL) {
  const [, , , radio, peerOrWatch, page] = url.pathname.split('/');
  const station = yield* Station;
  if (!publicKey.test(radio)) return yield* invalid('Select a radio by its full public key');
  const params = url.searchParams;
  const watch = peerOrWatch === 'watchlist' && page === undefined;
  const allowed = watch ? ['after'] : page === 'history' ? ['series', 'since', 'until'] : [];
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
  const id = params.get('series');
  if (!id || !/^[a-zA-Z0-9_.:-]{1,96}$/u.test(id))
    return yield* invalid('Invalid reading identifier');
  const since = params.get('since'),
    until = params.get('until');
  for (const time of [since, until])
    if (time !== null && !/^\d{1,16}$/u.test(time))
      return yield* invalid('Invalid observation time');
  return yield* stationIO(() =>
    station.store.nodeHistory(
      radio,
      peerOrWatch,
      id,
      since === null ? undefined : Number(since),
      until === null ? undefined : Number(until),
    ),
  );
});
