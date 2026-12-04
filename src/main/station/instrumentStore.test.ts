import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { openStationStore } from './store';

const session = {
  radio_id: '32'.repeat(32),
  session_id: 'epoch-1',
  frequency_hz: 915_000_000,
  bandwidth_hz: 125_000,
};
const midnight = 1_800_000_000_000;

it('derives rates from monotonic counters, retains their coverage, and keeps packet evidence separate', () => {
  let at = midnight;
  const db = openStationStore(':memory:', { now: () => at });
  try {
    db.instrumentStart(session);
    const initial = db.instrumentStatus(session.radio_id).cursor;
    for (let i = 0; i <= 4; i++) {
      at = midnight + i * 15_000;
      db.instrumentObserve({
        ...session,
        kind: 'stats',
        observed_at: at,
        monotonic_ms: i * 15_000,
        stats: {
          rx_packets: [100, 101, 102, 104, 106][i],
          rx_airtime_seconds: [20, 21, 21, 22, 23][i],
          tx_airtime_seconds: i === 4 ? 11 : 10,
          noise_floor_dbm: -111,
          last_rssi_dbm: -96,
          last_snr_db: -2,
        },
      });
    }
    db.instrumentObserve({
      ...session,
      kind: 'packet',
      observed_at: at + 25,
      monotonic_ms: 60_025,
      rssi_dbm: -96,
      snr_db: -2,
    });
    at += 25;
    const page = db.instrumentHistory(session.radio_id, { window: '15m' });
    expect(page.coverage).toMatchObject({
      rx_packets_per_minute: 6,
      rx_airtime_percent: 5,
      packet_events: 1,
      stats_samples: 5,
      rx_packets_coverage_ms: 60_000,
    });
    expect(page.coverage.tx_airtime_percent).toBeCloseTo(100 / 60);
    expect(page.items[0]).toMatchObject({
      kind: 'packet',
      source: 'meshcore.rx_log',
      above_floor_db: 15,
      snr_db: -2,
      floor_observed_at: at - 25,
    });
    const summary = db.instrumentHistory(session.radio_id, { window: '24h' });
    expect(summary.coverage).toMatchObject({
      rx_packets_per_minute: 6,
      rx_airtime_percent: 5,
      packet_events: 1,
      stats_samples: 5,
    });
    expect(db.instrumentHistogram(session.radio_id, { window: '15m' })).toMatchObject({
      sample_count: 1,
      unit: 'dBm',
    });
    expect(
      db
        .instrumentHistogram(session.radio_id, { window: '24h' })
        .bins.find((b) => b.lower_inclusive === -100),
    ).toMatchObject({ count: 1 });
    const watch = db.instrumentWatch(session.radio_id, initial, 3);
    expect(watch.observations).toHaveLength(3);
    expect(db.instrumentWatch(session.radio_id, watch.cursor).observations).toHaveLength(3);
    expect(db.instrumentStatus(session.radio_id).measurements.noise_floor).toMatchObject({
      source: 'meshcore.local_stats',
      value: -111,
      unit: 'dBm',
      state: 'reported',
    });
    at += 31_000;
    expect(db.instrumentStatus(session.radio_id).measurements.noise_floor.state).toBe('stale');
  } finally {
    db.close();
  }
});

it('excludes mismatched sessions and breaks intervals across sampling gaps, counter resets and reconnects', () => {
  let at = midnight;
  const db = openStationStore(':memory:', { now: () => at });
  try {
    db.instrumentStart(session);
    const observe = (n: number) =>
      db.instrumentObserve({
        ...session,
        kind: 'stats',
        observed_at: at,
        monotonic_ms: at - midnight,
        stats: { rx_packets: n },
      });
    observe(15);
    at += 15_000;
    observe(15);
    at += 15_000;
    observe(1);
    at += 50_000;
    observe(10);
    let history = db.instrumentHistory(session.radio_id, { window: '1h' });
    expect(history.coverage).toMatchObject({
      rx_packets_per_minute: 0,
      rx_packets_coverage_ms: 15_000,
      rx_airtime_percent: null,
    });
    expect(history.items.filter((p) => p.kind === 'gap').map((p) => p.reason)).toEqual([
      'sampling_gap',
      'counter_reset',
      'connect',
    ]);
    const page = db.instrumentHistory(session.radio_id, { window: '1h', limit: 2 });
    expect(
      db.instrumentHistory(session.radio_id, { window: '1h', limit: 2, before: page.next! }).items,
    ).toHaveLength(2);
    expect(() =>
      db.instrumentHistory(session.radio_id, { window: '15m', before: page.next! }),
    ).toThrow(/cursor/);
    db.instrumentObserve({
      ...session,
      kind: 'gap',
      reason: 'busy',
      observed_at: at,
      monotonic_ms: 80_000,
    });
    at += 15_000;
    observe(99);
    db.instrumentStart({ ...session, session_id: 'epoch-2', frequency_hz: 906_000_000 });
    expect(observe(100)).toBe(false);
    db.instrumentObserve({
      ...session,
      session_id: 'epoch-2',
      kind: 'gap',
      reason: 'unsupported',
      observed_at: at,
      monotonic_ms: 1,
    });
    expect(db.instrumentStatus(session.radio_id).measurements.noise_floor).toMatchObject({
      value: null,
      state: 'unsupported',
    });
    expect(db.instrumentStatus(session.radio_id).measurements.packet_rssi.state).toBe('unobserved');
    history = db.instrumentHistory(session.radio_id, { window: '1h' });
    expect(history.coverage.rx_packets_coverage_ms).toBe(15_000);
    expect(history.items[0]).toMatchObject({ session_id: 'epoch-2', frequency_hz: 906_000_000 });
  } finally {
    db.close();
  }
});

it('keeps hourly detail and 24h minute evidence through a restart and requests resync after expiration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshcord-instrument-'));
  const filename = join(dir, 'station.db');
  let at = midnight;
  try {
    const db = openStationStore(filename, { now: () => at });
    db.instrumentStart(session);
    const cursor = db.instrumentStatus(session.radio_id).cursor;
    db.instrumentObserve({
      ...session,
      kind: 'packet',
      observed_at: at,
      monotonic_ms: 2,
      rssi_dbm: -100,
      snr_db: 0,
    });
    db.close();
    at += 2 * 3_600_000;
    const resumed = openStationStore(filename, { now: () => at });
    try {
      expect(resumed.instrumentStatus(session.radio_id)).toMatchObject({
        connected: false,
        last_observed_at: midnight,
      });
      expect(resumed.instrumentHistory(session.radio_id, { window: '1h' }).items).toMatchObject([
        { kind: 'gap', reason: 'restart' },
      ]);
      expect(
        resumed.instrumentHistory(session.radio_id, { window: '24h' }).coverage.packet_events,
      ).toBe(1);
      expect(() => resumed.instrumentWatch(session.radio_id, cursor)).toThrow(/expired/);
      expect(() => resumed.instrumentWatch('other', cursor)).toThrow(/receiver/);
      at += 25 * 3_600_000;
      expect(resumed.instrumentHistogram(session.radio_id, { window: '24h' }).sample_count).toBe(0);
    } finally {
      resumed.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  }
});
