import { Schema } from 'effect';

import {
  BoardActivity,
  BoardCachedPage,
  type BoardDesktopApi,
  BoardHosts,
} from '../../shared/stationBoardDesktop';
import { stationQuery } from './clientApi';

function key(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
    throw new Error('invalid board identity');
  return value;
}
export const desktopBoards = (profilePath: (profile: string) => string): BoardDesktopApi => ({
  async boardHosts(profile, radio) {
    return Schema.decodeUnknownSync(BoardHosts)(
      await stationQuery(profilePath(profile), '/v1/boards?radio=' + key(radio)),
    );
  },
  async boardPage(profile, radio, host, section, offset, entry) {
    if (
      !['discussion', 'bulletin'].includes(section) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 1_000_000
    )
      throw new Error('invalid board page');
    if (entry !== undefined && !/^[db]:[a-zA-Z0-9_.:-]{1,100}$/.test(entry))
      throw new Error('invalid board entry');
    const params = new URLSearchParams({ radio: key(radio), section, offset: String(offset) });
    if (entry) params.set('entry', entry);
    return Schema.decodeUnknownSync(BoardCachedPage)(
      await stationQuery(
        profilePath(profile),
        '/v1/boards/' + key(host) + '/page?' + params.toString(),
      ),
    );
  },
  async boardActivity(profile, radio, host) {
    return Schema.decodeUnknownSync(BoardActivity)(
      await stationQuery(
        profilePath(profile),
        '/v1/boards/' + key(host) + '/activity?radio=' + key(radio),
      ),
    );
  },
});
