import { Schema } from 'effect';

import { type DirectoryDesktop, Friends, Members } from '../../shared/stationDirectory';
import { stationQuery } from './clientApi';

export const desktopDirectory = (profilePath: (profile: string) => string): DirectoryDesktop => ({
  async friends(profile, radio, after) {
    if (!/^[a-f0-9]{64}$/.test(radio) || (after !== undefined && !/^[a-f0-9]{64}$/.test(after)))
      throw new Error('invalid radio or friend cursor');
    const params = new URLSearchParams({ radio });
    if (after) params.set('after', after);
    return Schema.decodeUnknownSync(Friends)(
      await stationQuery(profilePath(profile), '/v1/friends?' + params.toString()),
    );
  },
  async team(profile, roster, after) {
    if (
      typeof roster !== 'boolean' ||
      (after !== undefined && (!Number.isSafeInteger(after) || after < 0 || after > 65535))
    )
      throw new Error('invalid roster filter');
    const params = new URLSearchParams({ roster: String(roster) });
    if (after) params.set('after', String(after));
    return Schema.decodeUnknownSync(Members)(
      await stationQuery(profilePath(profile), '/v1/team?' + params.toString()),
    );
  },
});
