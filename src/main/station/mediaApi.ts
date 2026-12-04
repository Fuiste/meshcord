import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

export const mediaQuery = Effect.fn('Media.query')(function* (url: URL) {
  const station = yield* Station;
  const list = url.pathname === '/v1/media';
  const route = url.pathname === '/v1/media/route';
  const allowed = list ? ['conversation', 'after', 'sid'] : route ? ['radio'] : [];
  for (const [key, value] of url.searchParams) {
    if (
      !allowed.includes(key) ||
      url.searchParams.getAll(key).length !== 1 ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)
    )
      return yield* new StationFailure({
        code: 'invalid_input',
        message: 'Invalid MediaMesh query parameter',
      });
  }
  if (route) {
    const radio = url.searchParams.get('radio');
    if (!radio || !/^[a-f0-9]{64}$/.test(radio))
      return yield* new StationFailure({
        code: 'invalid_input',
        message: 'A full radio key is required',
      });
    return yield* station.mediaRoute(radio);
  }
  if (list) {
    const c = url.searchParams.get('conversation');
    if (!c)
      return yield* new StationFailure({
        code: 'invalid_input',
        message: 'A conversation is required',
      });
    const target = url.searchParams.get('sid');
    if (
      target !== null &&
      (!/^(0|[1-9]\d{0,9})$/.test(target) ||
        Number(target) > 0xffffffff ||
        url.searchParams.has('after'))
    )
      return yield* new StationFailure({
        code: 'invalid_input',
        message: 'Invalid media session filter',
      });
    return yield* stationIO(() =>
      station.store.mediaList(
        c,
        url.searchParams.get('after') ?? undefined,
        target === null ? undefined : Number(target),
      ),
    );
  }
  const match = /^\/v1\/media\/([\w.:-]{1,128})(\/content)?$/.exec(url.pathname);
  if (!match)
    return yield* new StationFailure({ code: 'not_found', message: 'Unknown MediaMesh route' });
  return match[2]
    ? yield* stationIO(() => station.store.mediaContent(match[1]))
    : yield* stationIO(() => station.store.mediaGet(match[1]));
});
