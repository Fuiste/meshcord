import { Effect } from 'effect';

import { StationFailure, stationIO } from './failure';
import { Station } from './service';

const bad = (message: string) => new StationFailure({ code: 'invalid_input', message });
export const monitorQuery = Effect.fn('Monitor.query')(function* (url: URL) {
  const station = yield* Station;
  if (url.pathname === '/v1/monitor/activity') {
    const params = url.searchParams;
    const before = params.get('before');
    if (
      [...params.keys()].some((key) => key !== 'before') ||
      params.getAll('before').length > 1 ||
      (before !== null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))))
    )
      return yield* bad('invalid activity cursor');
    return yield* stationIO(() =>
      station.store.recentActivity(before === null ? undefined : Number(before)),
    );
  }
  if (url.pathname === '/v1/diagnostics') {
    if (url.search) return yield* bad('diagnostics takes no query parameters');
    const outstanding = yield* stationIO(() => station.store.outstanding());
    return {
      ...(yield* stationIO(() => station.store.diagnostics())),
      ...(yield* station.inventory()),
      uptime_seconds: Math.floor(process.uptime()),
      outstanding: outstanding.slice(0, 200),
      more_outstanding: outstanding.length > 200,
    };
  }
  const [, v1, prefix, radio, view, id, ...rest] = url.pathname.split('/');
  if (
    v1 !== 'v1' ||
    prefix !== 'monitor' ||
    !/^[a-f0-9]{64}$/.test(radio) ||
    !['packets', 'paths'].includes(view) ||
    rest.length ||
    (id !== undefined && !/^\d{1,16}$/.test(id))
  )
    return yield* new StationFailure({ code: 'not_found', message: 'unknown monitor resource' });
  if (view === 'paths') {
    if (id || url.search) return yield* bad('path graph takes no filters');
    return yield* stationIO(() => station.store.pathGraph(radio));
  }
  if (id) {
    if (url.search || !Number.isSafeInteger(Number(id))) return yield* bad('invalid packet number');
    return yield* stationIO(() => station.store.packetDetail(radio, Number(id)));
  }
  const q = url.searchParams;
  for (const k of q.keys())
    if (!['limit', 'before', 'kind'].includes(k) || q.getAll(k).length !== 1)
      return yield* bad('unsupported packet filter');
  const kind = q.get('kind') ?? undefined;
  if (kind && !/^[A-Z0-9_ ]{1,32}$/.test(kind)) return yield* bad('invalid packet type');
  const number = (key: string) => (q.has(key) ? Number(q.get(key)) : undefined);
  return yield* stationIO(() =>
    station.store.packetPage(radio, number('before'), number('limit'), kind),
  );
});
