import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

export const boardQuery = Effect.fn('Boards.query')(function* (url: URL) {
  const station = yield* Station;
  const parts = url.pathname.split('/');
  const radio = url.searchParams.get('radio') ?? '';
  const id = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
  const missing = () => new StationFailure({ code: 'not_found', message: 'unknown board query' });
  const invalid = () =>
    new StationFailure({ code: 'invalid_input', message: 'invalid board query parameters' });
  if (
    parts[3] === 'operations' &&
    parts.length === 5 &&
    id.test(parts[4]) &&
    !url.searchParams.size
  )
    return yield* stationIO(() => station.store.boardOperation(parts[4]));
  if (!/^[a-f0-9]{64}$/.test(radio)) return yield* invalid();
  const page = parts[4] === 'page';
  const allowed = page ? ['radio', 'section', 'entry', 'offset'] : ['radio'];
  for (const key of url.searchParams.keys())
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1)
      return yield* invalid();
  if (parts.length === 3) return { hosts: yield* stationIO(() => station.store.boardHosts(radio)) };
  if (parts.length !== 5 || !/^[a-f0-9]{64}$/.test(parts[3])) return yield* missing();
  const host = parts[3];
  if (parts[4] === 'activity')
    return { requests: yield* stationIO(() => station.store.boardActivity(radio, host)) };
  if (!page) return yield* missing();
  const section = url.searchParams.get('section') ?? 'discussion';
  const entry = url.searchParams.get('entry') ?? '';
  const offset = Number(url.searchParams.get('offset') ?? 0);
  if (
    !['discussion', 'bulletin'].includes(section) ||
    entry.length > 102 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 1_000_000
  )
    return yield* invalid();
  return yield* stationIO(() => station.store.boardPage(radio, host, section, entry, offset));
});
