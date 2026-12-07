import type { StatementSync } from 'node:sqlite';

import { addToBucket, bucketRates, emptyBucket, sampleEvidence } from './instrumentEvidence';
import {
  type InstrumentBucket,
  type InstrumentInput,
  type InstrumentPoint,
  type InstrumentSession,
  type InstrumentWindow,
  instrumentWindows,
  type Receiver,
  rssiBins,
  staleAfterMs,
} from './instrumentTypes';
import { recordPacket } from './packetStore';
import { StationStoreError } from './storeTypes';

export const instrumentSchema = `
  CREATE TABLE rf_receiver(radio_id TEXT PRIMARY KEY, connected INTEGER NOT NULL, state TEXT NOT NULL) STRICT;
  CREATE TABLE rf_detail(radio_id TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, sample TEXT NOT NULL, PRIMARY KEY(radio_id,seq)) STRICT;
  CREATE INDEX rf_detail_age ON rf_detail(radio_id,at);
  CREATE TABLE rf_minute(id INTEGER PRIMARY KEY,radio_id TEXT NOT NULL,session_id TEXT NOT NULL,minute INTEGER NOT NULL,summary TEXT NOT NULL,UNIQUE(radio_id,session_id,minute)) STRICT;
  CREATE INDEX rf_minute_age ON rf_minute(radio_id,minute);
  CREATE INDEX rf_minute_seq ON rf_minute(radio_id,id);
`;

interface Dependencies {
  directoryChanged?: (radio: string, peer: string) => void;
  sql: (query: string) => StatementSync;
  transaction: <A>(run: () => A) => A;
  now: () => number;
  generation: string;
}
export interface InstrumentPage {
  window: InstrumentWindow;
  limit?: number;
  before?: string;
}

const detailQuota = 16_384;
const bucketQuota = 4_096;

function size(value = 100) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 500)
    throw new StationStoreError('invalid_input', 'Instrument page size must be 1 to 500');
  return value;
}

function numericCursor(value: string) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed))
    throw new StationStoreError('invalid_input', 'Invalid instrument page cursor');
  return parsed;
}

export function makeInstrumentStore({
  sql,
  transaction,
  now,
  generation,
  directoryChanged,
}: Dependencies) {
  function receiver(id: string) {
    const row = sql('SELECT state FROM rf_receiver WHERE radio_id=?').get(id);
    return row ? (JSON.parse(String(row.state)) as Receiver) : null;
  }
  function write(r: Receiver) {
    sql(
      'INSERT INTO rf_receiver(radio_id,connected,state) VALUES(?,?,?) ON CONFLICT(radio_id) DO UPDATE SET connected=excluded.connected,state=excluded.state',
    ).run(r.radio_id, Number(r.connected), JSON.stringify(r));
  }
  function append(r: Receiver, point: InstrumentPoint) {
    sql('INSERT INTO rf_detail(radio_id,seq,at,sample) VALUES(?,?,?,?)').run(
      r.radio_id,
      point.seq,
      point.observed_at,
      JSON.stringify(point),
    );
    const minute = Math.floor(point.observed_at / 60_000) * 60_000;
    const row = sql(
      'SELECT summary FROM rf_minute WHERE radio_id=? AND session_id=? AND minute=?',
    ).get(r.radio_id, r.session_id, minute);
    const bucket = row ? (JSON.parse(String(row.summary)) as InstrumentBucket) : emptyBucket(point);
    addToBucket(bucket, point);
    sql(
      'INSERT INTO rf_minute(radio_id,session_id,minute,summary) VALUES(?,?,?,?) ON CONFLICT(radio_id,session_id,minute) DO UPDATE SET summary=excluded.summary',
    ).run(r.radio_id, r.session_id, minute, JSON.stringify(bucket));
    sql('DELETE FROM rf_detail WHERE radio_id=? AND seq<=?').run(
      r.radio_id,
      point.seq - detailQuota,
    );
    sql('DELETE FROM rf_detail WHERE radio_id=? AND at<?').run(
      r.radio_id,
      now() - instrumentWindows['1h'],
    );
    if (!row) {
      sql('DELETE FROM rf_minute WHERE radio_id=? AND minute<?').run(
        r.radio_id,
        Math.floor((now() - instrumentWindows['24h']) / 60_000) * 60_000,
      );
      sql(
        'DELETE FROM rf_minute WHERE radio_id=? AND id<=(SELECT id FROM rf_minute WHERE radio_id=? ORDER BY id DESC LIMIT 1 OFFSET ?)',
      ).run(r.radio_id, r.radio_id, bucketQuota);
    }
  }
  function observe(r: Receiver, input: InstrumentInput) {
    const points = sampleEvidence(r, input);
    for (const point of points) {
      append(r, point);
      if (point.kind === 'packet' && input.kind === 'packet' && input.raw) {
        const peer = recordPacket(sql, { ...point, raw: input.raw });
        if (peer) directoryChanged?.(point.radio_id, peer);
      }
    }
    write(r);
    return true;
  }
  function instrumentStart(session: InstrumentSession, reason: 'connect' | 'retune' = 'connect') {
    transaction(() => {
      const old = receiver(session.radio_id);
      if (old?.session_id === session.session_id && old.connected) return;
      const observed_at = now();
      if (old?.connected)
        observe(old, {
          radio_id: old.radio_id,
          session_id: old.session_id,
          observed_at,
          monotonic_ms: 0,
          kind: 'gap',
          reason: reason === 'retune' ? 'retune' : 'disconnect',
        });
      const r: Receiver = {
        ...session,
        connected: true,
        seq: old?.seq ?? 0,
        started_at: observed_at,
        last_observed_at: null,
        latest_packet: null,
        latest_stats: null,
        baseline: null,
        stats_unsupported: false,
      };
      observe(r, { ...session, observed_at, monotonic_ms: 0, kind: 'gap', reason });
    });
  }
  function instrumentObserve(input: InstrumentInput) {
    return transaction(() => ingest(input));
  }
  function ingest(input: InstrumentInput) {
    const r = receiver(input.radio_id);
    if (!r?.connected || r.session_id !== input.session_id) return false;
    if (
      !Number.isSafeInteger(input.observed_at) ||
      !Number.isFinite(input.monotonic_ms) ||
      (input.kind === 'packet' &&
        (!Number.isFinite(input.rssi_dbm) || !Number.isFinite(input.snr_db)))
    )
      throw new StationStoreError('invalid_input', 'Invalid instrument measurement');
    return observe(r, input);
  }
  function instrumentObserveBatch(inputs: readonly InstrumentInput[]) {
    if (inputs.length > 128)
      throw new StationStoreError('invalid_input', 'Too many instrument observations');
    transaction(() => {
      for (const item of inputs) ingest(item);
    });
  }
  function recover() {
    for (const row of sql('SELECT state FROM rf_receiver WHERE connected=1').all()) {
      const r = JSON.parse(String(row.state)) as Receiver;
      observe(r, {
        radio_id: r.radio_id,
        session_id: r.session_id,
        observed_at: now(),
        monotonic_ms: 0,
        kind: 'gap',
        reason: 'restart',
      });
    }
    sql('DELETE FROM rf_detail WHERE at<?').run(now() - instrumentWindows['1h']);
    sql('DELETE FROM rf_minute WHERE minute<?').run(
      Math.floor((now() - instrumentWindows['24h']) / 60_000) * 60_000,
    );
  }

  const liveCursor = (radio: string, seq: number) => [generation, radio, seq].join(':');
  function instrumentStatus(radio: string) {
    const r = receiver(radio);
    const metric = (
      value: number | undefined,
      at: number | undefined,
      unit: string,
      source: string,
      unsupported = false,
    ) => {
      const age_ms = at === undefined ? null : Math.max(0, now() - at);
      const state = unsupported
        ? 'unsupported'
        : !r?.connected
          ? 'disconnected'
          : value === undefined
            ? 'unobserved'
            : age_ms !== null && age_ms > staleAfterMs
              ? 'stale'
              : 'reported';
      return { value: value ?? null, observed_at: at ?? null, age_ms, state, unit, source };
    };
    const s = r?.latest_stats;
    const radioMetric = (value: number | undefined, unit: string) =>
      metric(value, s?.at, unit, 'meshcore.local_stats', r?.stats_unsupported);
    return {
      radio_id: radio,
      session_id: r?.session_id ?? null,
      connected: r?.connected ?? false,
      frequency_hz: r?.frequency_hz ?? null,
      bandwidth_hz: r?.bandwidth_hz ?? null,
      last_observed_at: r?.last_observed_at ?? null,
      cursor: liveCursor(radio, r?.seq ?? 0),
      poll_target_ms: 15_000,
      stale_after_ms: staleAfterMs,
      measurements: {
        packet_rssi: metric(
          r?.latest_packet?.rssi_dbm,
          r?.latest_packet?.at,
          'dBm',
          'meshcore.rx_log',
        ),
        packet_snr: metric(r?.latest_packet?.snr_db, r?.latest_packet?.at, 'dB', 'meshcore.rx_log'),
        noise_floor: radioMetric(s?.stats.noise_floor_dbm, 'dBm'),
        last_reported_rssi: radioMetric(s?.stats.last_rssi_dbm, 'dBm'),
        last_reported_snr: radioMetric(s?.stats.last_snr_db, 'dB'),
        rx_packets: radioMetric(s?.stats.rx_packets, 'packets'),
        rx_airtime: radioMetric(s?.stats.rx_airtime_seconds, 's'),
        tx_airtime: radioMetric(s?.stats.tx_airtime_seconds, 's'),
      },
    };
  }

  function instrumentWatch(radio: string, after: string, limit?: number) {
    const [owner, target, value, ...rest] = after.split(':');
    if (owner !== generation || target !== radio || rest.length || !/^\d+$/.test(value))
      throw new StationStoreError(
        'resync_required',
        'Instrument cursor belongs to another receiver or profile',
      );
    const seq = Number(value);
    const r = receiver(radio);
    const nowMs = now();
    const earliest = Number(
      sql('SELECT MIN(seq) AS seq FROM rf_detail WHERE radio_id=? AND at>=?').get(
        radio,
        nowMs - instrumentWindows['1h'],
      )?.seq ?? (r?.seq ?? 0) + 1,
    );
    if (!Number.isSafeInteger(seq) || seq < earliest - 1 || seq > (r?.seq ?? 0))
      throw new StationStoreError('resync_required', 'Instrument observations have expired');
    const rows = sql(
      'SELECT sample FROM rf_detail WHERE radio_id=? AND seq>? AND at>=? ORDER BY seq LIMIT ?',
    ).all(radio, seq, nowMs - instrumentWindows['1h'], size(limit));
    const observations = rows.map((row) => JSON.parse(String(row.sample)) as InstrumentPoint);
    return {
      observations,
      cursor: liveCursor(radio, observations.at(-1)?.seq ?? seq),
      earliest_cursor: liveCursor(radio, earliest - 1),
    };
  }

  function range(window: InstrumentWindow, end: number) {
    if (!Object.hasOwn(instrumentWindows, window))
      throw new StationStoreError('invalid_input', 'Unknown instrument window');
    const start = end - instrumentWindows[window];
    return { from: window === '24h' ? Math.floor(start / 60_000) * 60_000 : start, to: end };
  }
  function instrumentHistory(radio: string, page: InstrumentPage) {
    const limit = size(page.limit);
    const minute = page.window === '24h';
    let anchor = now(),
      before = Number.MAX_SAFE_INTEGER;
    if (page.before) {
      const [owner, target, window, end, sequence, ...extra] = Buffer.from(page.before, 'base64url')
        .toString('utf8')
        .split('|');
      if (owner !== generation || target !== radio || window !== page.window || extra.length)
        throw new StationStoreError('invalid_input', 'Invalid instrument page cursor');
      anchor = numericCursor(end);
      before = numericCursor(sequence);
    }
    const bounds = range(page.window, anchor);
    const rows = minute
      ? sql(
          'SELECT id AS pos,summary AS body FROM rf_minute WHERE radio_id=? AND minute BETWEEN ? AND ? AND id<? ORDER BY id DESC LIMIT ?',
        ).all(radio, bounds.from, bounds.to, before, limit + 1)
      : sql(
          'SELECT seq AS pos,sample AS body FROM rf_detail WHERE radio_id=? AND at BETWEEN ? AND ? AND seq<? ORDER BY seq DESC LIMIT ?',
        ).all(radio, bounds.from, bounds.to, before, limit + 1);
    const items = rows.slice(0, limit).map((row) => {
      if (!minute) return JSON.parse(String(row.body)) as InstrumentPoint;
      const bucket = JSON.parse(String(row.body)) as InstrumentBucket;
      return { ...bucket, ...bucketRates(bucket) };
    });
    const next =
      rows.length > limit
        ? Buffer.from(
            [generation, radio, page.window, anchor, rows[limit - 1].pos].join('|'),
          ).toString('base64url')
        : null;
    const first = minute
      ? sql('SELECT MIN(minute) AS at FROM rf_minute WHERE radio_id=? AND minute>=?').get(
          radio,
          bounds.from,
        )
      : sql('SELECT MIN(at) AS at FROM rf_detail WHERE radio_id=? AND at>=?').get(
          radio,
          bounds.from,
        );
    const coverage = {
      scope: 'returned_page' as const,
      packet_events: 0,
      stats_samples: 0,
      gap_markers: 0,
      rx_packets: 0,
      rx_packets_coverage_ms: 0,
      rx_airtime_seconds: 0,
      rx_airtime_coverage_ms: 0,
      tx_airtime_seconds: 0,
      tx_airtime_coverage_ms: 0,
    };
    for (const item of items) {
      if (item.kind === 'minute') {
        coverage.packet_events += item.packet_events;
        coverage.stats_samples += item.stats_samples;
        coverage.gap_markers += item.gaps;
        coverage.rx_packets += item.rx_packets;
        coverage.rx_packets_coverage_ms += item.rx_packets_coverage_ms;
        coverage.rx_airtime_seconds += item.rx_airtime_seconds;
        coverage.rx_airtime_coverage_ms += item.rx_airtime_coverage_ms;
        coverage.tx_airtime_seconds += item.tx_airtime_seconds;
        coverage.tx_airtime_coverage_ms += item.tx_airtime_coverage_ms;
      } else if (item.kind === 'packet') coverage.packet_events++;
      else if (item.kind === 'gap') coverage.gap_markers++;
      else {
        coverage.stats_samples++;
        const d = item.interval;
        if (!d) continue;
        if (d.rx_packets !== null) {
          coverage.rx_packets += d.rx_packets;
          coverage.rx_packets_coverage_ms += d.elapsed_ms;
        }
        if (d.rx_airtime_seconds !== null) {
          coverage.rx_airtime_seconds += d.rx_airtime_seconds;
          coverage.rx_airtime_coverage_ms += d.elapsed_ms;
        }
        if (d.tx_airtime_seconds !== null) {
          coverage.tx_airtime_seconds += d.tx_airtime_seconds;
          coverage.tx_airtime_coverage_ms += d.elapsed_ms;
        }
      }
    }
    return {
      radio_id: radio,
      window: page.window,
      range: bounds,
      resolution: minute ? 'one_minute' : 'observation',
      earliest_available_at:
        first?.at === null || first?.at === undefined ? null : Number(first.at),
      items,
      next,
      coverage: { ...coverage, ...bucketRates(coverage) },
    };
  }

  function instrumentHistogram(radio: string, page: { window: InstrumentWindow }) {
    const bounds = range(page.window, now());
    const counts = Array.from({ length: rssiBins.length + 1 }, () => 0);
    let gap_count = 0;
    if (page.window === '24h') {
      for (const row of sql(
        'SELECT summary FROM rf_minute WHERE radio_id=? AND minute BETWEEN ? AND ?',
      ).iterate(radio, bounds.from, bounds.to)) {
        const b = JSON.parse(String(row.summary)) as InstrumentBucket;
        for (const [i, n] of b.rssi_counts.entries()) counts[i] += n;
        gap_count += b.gaps;
      }
    } else {
      for (const row of sql(
        'SELECT sample FROM rf_detail WHERE radio_id=? AND at BETWEEN ? AND ?',
      ).iterate(radio, bounds.from, bounds.to)) {
        const p = JSON.parse(String(row.sample)) as InstrumentPoint;
        if (p.kind === 'gap') gap_count++;
        if (p.kind !== 'packet') continue;
        const i = rssiBins.findIndex((edge) => p.rssi_dbm < edge);
        counts[i === -1 ? rssiBins.length : i]++;
      }
    }
    return {
      radio_id: radio,
      range: bounds,
      unit: 'dBm',
      source: 'meshcore.rx_log',
      sample_count: counts.reduce((a, b) => a + b, 0),
      gap_count,
      bins: counts.map((count, i) => ({
        lower_inclusive: rssiBins[i - 1] ?? null,
        upper_exclusive: rssiBins[i] ?? null,
        count,
      })),
    };
  }
  return {
    recover,
    instrumentStart,
    instrumentObserve,
    instrumentObserveBatch,
    instrumentStatus,
    instrumentHistory,
    instrumentHistogram,
    instrumentWatch,
  };
}
