import { Schema } from 'effect';

import {
  type IncidentDesktopApi,
  IncidentPage,
  IncidentTimeline,
} from '../../shared/stationIncidents';
import { stationQuery } from './clientApi';

export function desktopIncidents(profilePath: (profile: string) => string): IncidentDesktopApi {
  const resource = (radio: string, before?: number) => {
    if (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio))
      throw new Error('invalid incident radio');
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
      throw new Error('invalid incident cursor');
    const params = new URLSearchParams();
    if (before !== undefined) params.set('before', String(before));
    return { base: '/v1/incidents/' + radio, params };
  };
  return {
    async incidents(profile, radio, closed, before) {
      if (typeof closed !== 'boolean') throw new Error('invalid incident status');
      const { base, params } = resource(radio, before);
      params.set('closed', String(closed));
      return Schema.decodeUnknownSync(IncidentPage)(
        await stationQuery(profilePath(profile), base + '?' + params.toString()),
      );
    },
    async incident(profile, radio, id, before) {
      if (typeof id !== 'string' || !/^\w[\w.:-]{0,127}$/.test(id))
        throw new Error('invalid incident id');
      const { base, params } = resource(radio, before);
      return Schema.decodeUnknownSync(IncidentTimeline)(
        await stationQuery(
          profilePath(profile),
          base + '/' + id + (params.size ? '?' + params.toString() : ''),
        ),
      );
    },
  };
}
