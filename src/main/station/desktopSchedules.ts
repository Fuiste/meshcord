import { Schema } from 'effect';

import {
  type ScheduleDesktopApi,
  ScheduleHistory,
  ScheduleList,
  ScheduleTargets,
} from '../../shared/stationSchedules';
import { stationQuery } from './clientApi';

export const desktopSchedules = (profilePath: (profile: string) => string): ScheduleDesktopApi => ({
  async schedules(profile) {
    return Schema.decodeUnknownSync(ScheduleList)(
      await stationQuery(profilePath(profile), '/v1/schedules'),
    );
  },
  async scheduleTargets(profile, radio, after) {
    if (
      !/^[a-f0-9]{64}$/.test(radio) ||
      (after !== undefined && !/^(channel|room):[a-f0-9]{64}$/.test(after))
    )
      throw new Error('invalid target scope');
    const query = new URLSearchParams(after ? { radio, after } : { radio });
    return Schema.decodeUnknownSync(ScheduleTargets)(
      await stationQuery(profilePath(profile), '/v1/schedules/targets?' + query.toString()),
    );
  },
  async scheduleHistory(profile, slot) {
    if (!Number.isInteger(slot) || slot < 1 || slot > 12) throw new Error('invalid broadcast slot');
    return Schema.decodeUnknownSync(ScheduleHistory)(
      await stationQuery(profilePath(profile), '/v1/schedules/' + String(slot) + '/runs'),
    );
  },
});
