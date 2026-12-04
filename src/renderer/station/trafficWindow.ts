import type { PacketPage } from '../../shared/stationPackets';
import { MS_PER_MINUTE } from '../../shared/timeConstants';

const buckets = 20;

/** The header reads one bounded page. A full page can give only a lower bound on a busy minute. */
export function trafficWindow(page: PacketPage, now: number) {
  const peaks = Array<number | null>(buckets).fill(null);
  const start = now - MS_PER_MINUTE;
  let count = 0;
  let latest: PacketPage['packets'][number] | undefined;
  let strongest: number | undefined;
  for (const packet of page.packets) {
    if (packet.observed_at <= start || packet.observed_at > now) continue;
    const index = Math.min(
      buckets - 1,
      Math.floor(((packet.observed_at - start) * buckets) / MS_PER_MINUTE),
    );
    peaks[index] = Math.max(peaks[index] ?? -Infinity, packet.rssi_dbm);
    if (!latest || packet.observed_at > latest.observed_at) latest = packet;
    strongest = Math.max(strongest ?? -Infinity, packet.rssi_dbm);
    count++;
  }
  const oldest = page.packets.at(-1);
  return {
    peaks,
    count,
    latest: latest?.rssi_dbm,
    strongest,
    limited: page.next !== null && !!oldest && oldest.observed_at > start,
  };
}
