import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

const invalid = (message: string) => new StationFailure({ code: 'invalid_input', message });
export const contactQuery = Effect.fn('Station.contactQuery')(function* (url: URL) {
  const peer =
    url.pathname === '/v1/contacts' ? undefined : url.pathname.slice('/v1/contacts/'.length);
  if (peer !== undefined && !/^[a-f0-9]{64}$/.test(peer))
    return yield* new StationFailure({ code: 'not_found', message: 'unknown contact route' });
  const params = url.searchParams;
  for (const key of params.keys()) {
    if (
      !(
        peer
          ? ['radio']
          : ['radio', 'after', 'search', 'located', 'limit', 'bbox', 'type', 'inventory']
      ).includes(key) ||
      params.getAll(key).length !== 1
    )
      return yield* invalid('unsupported contact query parameter');
  }
  const station = yield* Station;
  let radio = params.get('radio');
  if (radio === null) {
    const { radios } = yield* station.inventory();
    if (radios.length !== 1) return yield* invalid('select a radio by its full public key');
    radio = radios[0].radio_id;
  }
  if (!/^[a-f0-9]{64}$/.test(radio)) return yield* invalid('invalid radio public key');
  const id = radio;
  if (peer) return yield* stationIO(() => station.store.contact(id, peer));
  const rawLimit = params.get('limit'),
    limit = rawLimit === null ? 100 : Number(rawLimit);
  if (
    rawLimit !== null &&
    (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200)
  )
    return yield* invalid('contact limit must be 1 to 200');
  const located = params.get('located'),
    after = params.get('after') ?? undefined;
  if (
    (located !== null && located !== 'true' && located !== 'false') ||
    (after !== undefined && (!after || after.length > 1024))
  )
    return yield* invalid('invalid contact query');
  const parts = params.get('bbox')?.split(',');
  if (
    parts &&
    (parts.length !== 4 || parts.some((part) => !part.trim() || !Number.isFinite(Number(part))))
  )
    return yield* invalid('invalid map bounds');
  const bounds = parts?.map(Number) as [number, number, number, number] | undefined;
  const type = params.get('type'),
    inventory = params.get('inventory');
  if (type !== null && (!/^\d{1,3}$/.test(type) || Number(type) > 255))
    return yield* invalid('contact type must be an integer from 0 to 255');
  if (
    inventory !== null &&
    inventory !== 'radio' &&
    inventory !== 'archive' &&
    inventory !== 'heard'
  )
    return yield* invalid('inventory must be radio, archive or heard');
  return yield* stationIO(() =>
    station.store.contacts(id, {
      limit,
      after,
      located: located === 'true',
      search: params.get('search') ?? undefined,
      bounds,
      type: type === null ? undefined : Number(type),
      inventory: inventory ?? undefined,
    }),
  );
});
