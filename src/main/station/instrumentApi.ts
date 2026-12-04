import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { type InstrumentWindow, instrumentWindows } from './instrumentTypes';
import { Station } from './service';

const invalid = (message: string) => new StationFailure({ code: 'invalid_input', message });

export const instrumentQuery = Effect.fn('Instrument.query')(function* (url: URL) {
  const match =
    /^\/v1\/instruments\/radio\/([a-f0-9]{64})\/(status|history|histogram|changes)$/.exec(
      url.pathname,
    );
  if (!match)
    return yield* new StationFailure({ code: 'not_found', message: 'unknown receiver instrument' });
  const [, radio, view] = match;
  const query = url.searchParams;
  const allowed: Record<string, readonly string[]> = {
    status: [],
    history: ['window', 'limit', 'before'],
    histogram: ['window'],
    changes: ['after', 'limit'],
  };
  for (const key of query.keys())
    if (!allowed[view].includes(key) || query.getAll(key).length !== 1)
      return yield* invalid('unsupported instrument parameter');
  const window = query.get('window') ?? '15m';
  if (!Object.hasOwn(instrumentWindows, window))
    return yield* invalid('window must be 15m, 1h or 24h');
  const rawLimit = query.get('limit');
  const limit = rawLimit === null ? 100 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    return yield* invalid('limit must be from 1 to 200');
  const before = query.get('before') ?? undefined,
    after = query.get('after') ?? undefined;
  if ([before, after].some((value) => value !== undefined && (!value || value.length > 512)))
    return yield* invalid('invalid instrument cursor');
  const station = yield* Station;
  const store = station.store;
  switch (view) {
    case 'status':
      return yield* stationIO(() => store.instrumentStatus(radio));
    case 'history':
      return yield* stationIO(() =>
        store.instrumentHistory(radio, { window: window as InstrumentWindow, before, limit }),
      );
    case 'histogram':
      return yield* stationIO(() =>
        store.instrumentHistogram(radio, { window: window as InstrumentWindow }),
      );
    default:
      if (!after) return yield* invalid('supply the cursor returned by instrument status');
      return yield* stationIO(() => store.instrumentWatch(radio, after, limit));
  }
});
