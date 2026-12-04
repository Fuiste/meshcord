import { Schema } from 'effect';

import { ActivityPage, StopReceipt } from '../../shared/stationActivity';
import {
  type MonitorDesktopApi,
  PacketDetail,
  PacketPage,
  PathGraph,
  StationDiagnostics,
} from '../../shared/stationPackets';
import { stationQuery } from './clientApi';

export function desktopMonitor(profilePath: (profile: string) => string): MonitorDesktopApi {
  const base = (radio: string) => {
    if (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio))
      throw new Error('invalid receiver key');
    return '/v1/monitor/' + radio;
  };
  return {
    async activity(profile, before) {
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
        throw new Error('invalid activity cursor');
      return Schema.decodeUnknownSync(ActivityPage)(
        await stationQuery(
          profilePath(profile),
          '/v1/monitor/activity' + (before ? '?before=' + String(before) : ''),
        ),
      );
    },
    async stopStation(profile) {
      return Schema.decodeUnknownSync(StopReceipt)(
        await stationQuery(profilePath(profile), '/v1/stop', { method: 'POST', body: '{}' }),
      );
    },
    async packets(profile, radio, before) {
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
        throw new Error('invalid packet cursor');
      return Schema.decodeUnknownSync(PacketPage)(
        await stationQuery(
          profilePath(profile),
          base(radio) + '/packets' + (before ? '?before=' + String(before) : ''),
        ),
      );
    },
    async packet(profile, radio, seq) {
      if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('invalid packet number');
      return Schema.decodeUnknownSync(PacketDetail)(
        await stationQuery(profilePath(profile), base(radio) + '/packets/' + String(seq)),
      );
    },
    async paths(profile, radio) {
      return Schema.decodeUnknownSync(PathGraph)(
        await stationQuery(profilePath(profile), base(radio) + '/paths'),
      );
    },
    async diagnostics(profile) {
      return Schema.decodeUnknownSync(StationDiagnostics)(
        await stationQuery(profilePath(profile), '/v1/diagnostics'),
      );
    },
  };
}
