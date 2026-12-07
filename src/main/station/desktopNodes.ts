import { Schema } from 'effect';

import { nodeHistoryEndpoint } from '../../shared/stationNodeEndpoints';
import { type NodeDesktopApi, NodeObservations, NodeWatchlist } from '../../shared/stationNodes';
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
    const path = nodeHistoryEndpoint.url({
      radio,
      peer,
      series,
      since: since?.toString(),
      until: until?.toString(),
    });
    return nodeHistoryEndpoint.decode(await stationQuery(profilePath(profile), path));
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
