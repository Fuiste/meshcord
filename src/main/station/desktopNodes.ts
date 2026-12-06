import { Schema } from 'effect';

import {
  type NodeDesktopApi,
  NodeHistory,
  NodeObservations,
  NodeSeriesId,
  NodeWatchlist,
} from '../../shared/stationNodes';
import { stationQuery } from './clientApi';

const publicKey = (key: string) => {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
    throw new Error('invalid node identity');
  return key;
};
const nodePath = (radio: string, peer: string) =>
  '/v1/nodes/' + publicKey(radio) + '/' + publicKey(peer);

export const desktopNodes = (profilePath: (profile: string) => string): NodeDesktopApi => ({
  async nodeObservations(profile, radio, peer) {
    return Schema.decodeUnknownSync(NodeObservations)(
      await stationQuery(profilePath(profile), nodePath(radio, peer) + '/observations'),
    );
  },
  async nodeHistory(profile, radio, peer, series, since, until) {
    const query = new URLSearchParams({ series: Schema.decodeUnknownSync(NodeSeriesId)(series) });
    for (const [key, time] of [
      ['since', since],
      ['until', until],
    ] as const) {
      if (time === undefined) continue;
      if (!Number.isSafeInteger(time) || time < 0) throw new Error('invalid history period');
      query.set(key, String(time));
    }
    return Schema.decodeUnknownSync(NodeHistory)(
      await stationQuery(
        profilePath(profile),
        nodePath(radio, peer) + '/history?' + query.toString(),
      ),
    );
  },
  async nodeWatchlist(profile, radio, after) {
    const query = after === undefined ? '' : '?after=' + publicKey(after);
    return Schema.decodeUnknownSync(NodeWatchlist)(
      await stationQuery(
        profilePath(profile),
        '/v1/nodes/' + publicKey(radio) + '/watchlist' + query,
      ),
    );
  },
});
