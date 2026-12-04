import { describe, expect, it } from 'vitest';

import type { PacketPage } from '../../shared/stationPackets';
import { trafficWindow } from './trafficWindow';

describe('receiver traffic strip', () => {
  const packet = (observed_at: number, rssi_dbm: number) => ({
    observed_at,
    rssi_dbm,
    snr_db: 0,
    seq: 1,
    session_id: 'one',
    bytes: 10,
    hops: [],
    route: null,
    payload: null,
  });
  it('bins measured peaks, leaves quiet buckets empty, and expires old frames', () => {
    const page: PacketPage = {
      radio_id: 'test',
      packets: [packet(60000, -81), packet(59999, -105), packet(3000, -111), packet(0, -30)],
      next: 9,
    };
    const strip = trafficWindow(page, 60000);
    expect(strip.count).toBe(3);
    expect(strip.latest).toBe(-81);
    expect(strip.strongest).toBe(-81);
    expect(strip.peaks.at(-1)).toBe(-81);
    expect(strip.peaks.filter((p) => p !== null)).toHaveLength(2);
    expect(strip.limited).toBe(false);
    expect(trafficWindow({ ...page, packets: page.packets.slice(0, 2) }, 60000).limited).toBe(true);
  });
});
