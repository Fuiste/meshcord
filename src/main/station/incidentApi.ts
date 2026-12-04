import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

export const incidentQuery = Effect.fn('Incidents.query')(function* (url: URL) {
  const station = yield* Station;
  const parts = url.pathname.split('/');
  const [, version, resource, radio, id] = parts;
  if (
    parts.length < 4 ||
    parts.length > 5 ||
    version !== 'v1' ||
    resource !== 'incidents' ||
    !/^[a-f0-9]{64}$/.test(radio) ||
    (id !== undefined && !/^[\w.:-]{1,128}$/.test(id))
  )
    return yield* new StationFailure({ code: 'not_found', message: 'unknown incident resource' });
  const params = url.searchParams;
  const invalid = new StationFailure({
    code: 'invalid_input',
    message: 'invalid incident filter or cursor',
  });
  for (const key of params.keys())
    if (!(key === 'before' || (!id && key === 'closed')) || params.getAll(key).length !== 1)
      return yield* invalid;
  const value = params.get('before'),
    before = value === null ? undefined : Number(value),
    closed = params.get('closed');
  if (
    (value !== null &&
      (!/^\d+$/.test(value) || !Number.isSafeInteger(before) || Number(before) < 1)) ||
    (closed !== null && closed !== 'true' && closed !== 'false')
  )
    return yield* invalid;
  return id
    ? yield* stationIO(() => station.store.incidentTimeline(radio, id, before))
    : yield* stationIO(() => station.store.incidents(radio, closed === 'true', before));
});
