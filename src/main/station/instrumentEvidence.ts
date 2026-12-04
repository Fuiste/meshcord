import {
  type InstrumentBucket,
  type InstrumentInput,
  type InstrumentPoint,
  type InstrumentStats,
  type IntervalEvidence,
  pollIntervalMs,
  type Receiver,
  rssiBins,
  staleAfterMs,
} from './instrumentTypes';

function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Whitelist the native telemetry fields; no packet buffer or decoded message crosses into retention. */
export function nativeStats(source: InstrumentStats): InstrumentStats {
  const output: InstrumentStats = {};
  for (const key of [
    'noise_floor_dbm',
    'last_rssi_dbm',
    'last_snr_db',
    'rx_packets',
    'rx_airtime_seconds',
    'tx_airtime_seconds',
    'uptime_seconds',
  ] as const) {
    const value = source[key];
    if (value !== undefined && numeric(value)) output[key] = value;
  }
  return output;
}

export function frameIdentity(r: Receiver) {
  return {
    radio_id: r.radio_id,
    session_id: r.session_id,
    frequency_hz: r.frequency_hz,
    bandwidth_hz: r.bandwidth_hz,
  };
}

export function sampleEvidence(receiver: Receiver, sample: InstrumentInput): InstrumentPoint[] {
  const points: InstrumentPoint[] = [];
  const base = () => ({
    ...frameIdentity(receiver),
    seq: ++receiver.seq,
    observed_at: sample.observed_at,
  });
  if (sample.kind === 'gap') {
    receiver.baseline = null;
    if (sample.reason === 'unsupported') receiver.stats_unsupported = true;
    if (sample.reason === 'disconnect' || sample.reason === 'restart') receiver.connected = false;
    points.push({ ...base(), kind: 'gap', source: 'station', reason: sample.reason });
    return points;
  }
  receiver.last_observed_at = sample.observed_at;
  const prior = receiver.baseline;
  if (sample.kind === 'packet') {
    const age = prior ? sample.monotonic_ms - prior.mono : Infinity;
    const floor =
      prior &&
      age >= 0 &&
      age <= pollIntervalMs &&
      sample.observed_at >= prior.at &&
      sample.observed_at - prior.at <= pollIntervalMs
        ? prior.stats.noise_floor_dbm
        : undefined;
    receiver.latest_packet = {
      rssi_dbm: sample.rssi_dbm,
      snr_db: sample.snr_db,
      at: sample.observed_at,
    };
    points.push({
      ...base(),
      kind: 'packet',
      source: 'meshcore.rx_log',
      rssi_dbm: sample.rssi_dbm,
      snr_db: sample.snr_db,
      above_floor_db: floor === undefined ? null : sample.rssi_dbm - floor,
      floor_observed_at: floor === undefined ? null : prior!.at,
    });
    return points;
  }
  const stats = nativeStats(sample.stats);
  receiver.stats_unsupported = false;
  let interval: IntervalEvidence | null = null;
  if (prior) {
    const duration = sample.monotonic_ms - prior.mono;
    const delta = (key: 'rx_packets' | 'rx_airtime_seconds' | 'tx_airtime_seconds') => {
      const current = stats[key];
      const previous = prior.stats[key];
      return current === undefined || previous === undefined ? null : current - previous;
    };
    const rx_packets = delta('rx_packets');
    const rx_airtime_seconds = delta('rx_airtime_seconds');
    const tx_airtime_seconds = delta('tx_airtime_seconds');
    const reset =
      [rx_packets, rx_airtime_seconds, tx_airtime_seconds].some(
        (value) => value !== null && value < 0,
      ) ||
      (stats.uptime_seconds !== undefined &&
        prior.stats.uptime_seconds !== undefined &&
        stats.uptime_seconds < prior.stats.uptime_seconds);
    if (reset || duration <= 0 || duration > staleAfterMs) {
      points.push({
        ...base(),
        kind: 'gap',
        source: 'station',
        reason: reset ? 'counter_reset' : 'sampling_gap',
      });
    } else {
      interval = {
        start_at: prior.at,
        elapsed_ms: duration,
        rx_packets,
        rx_airtime_seconds,
        tx_airtime_seconds,
      };
    }
  }
  receiver.latest_stats = { stats, at: sample.observed_at, mono: sample.monotonic_ms };
  receiver.baseline = receiver.latest_stats;
  points.push({ ...base(), kind: 'stats', source: 'meshcore.local_stats', stats, interval });
  return points;
}

export function emptyBucket(point: InstrumentPoint): InstrumentBucket {
  return {
    kind: 'minute',
    radio_id: point.radio_id,
    session_id: point.session_id,
    frequency_hz: point.frequency_hz,
    bandwidth_hz: point.bandwidth_hz,
    minute_start: Math.floor(point.observed_at / 60_000) * 60_000,
    first_observed_at: point.observed_at,
    last_observed_at: point.observed_at,
    packet_events: 0,
    stats_samples: 0,
    gaps: 0,
    floor_min_dbm: null,
    floor_max_dbm: null,
    floor_last_dbm: null,
    floor_samples: 0,
    rx_packets: 0,
    rx_packets_coverage_ms: 0,
    rx_airtime_seconds: 0,
    rx_airtime_coverage_ms: 0,
    tx_airtime_seconds: 0,
    tx_airtime_coverage_ms: 0,
    rssi_counts: Array.from({ length: rssiBins.length + 1 }, () => 0),
  };
}

export function addToBucket(bucket: InstrumentBucket, point: InstrumentPoint) {
  bucket.last_observed_at = point.observed_at;
  if (point.kind === 'gap') {
    bucket.gaps++;
    return;
  }
  if (point.kind === 'packet') {
    bucket.packet_events++;
    const bin = rssiBins.findIndex((edge) => point.rssi_dbm < edge);
    bucket.rssi_counts[bin === -1 ? rssiBins.length : bin]++;
    return;
  }
  bucket.stats_samples++;
  const floor = point.stats.noise_floor_dbm;
  if (floor !== undefined) {
    bucket.floor_samples++;
    bucket.floor_last_dbm = floor;
    bucket.floor_min_dbm = Math.min(floor, bucket.floor_min_dbm ?? floor);
    bucket.floor_max_dbm = Math.max(floor, bucket.floor_max_dbm ?? floor);
  }
  const d = point.interval;
  if (!d) return;
  if (d.rx_packets !== null) {
    bucket.rx_packets += d.rx_packets;
    bucket.rx_packets_coverage_ms += d.elapsed_ms;
  }
  if (d.rx_airtime_seconds !== null) {
    bucket.rx_airtime_seconds += d.rx_airtime_seconds;
    bucket.rx_airtime_coverage_ms += d.elapsed_ms;
  }
  if (d.tx_airtime_seconds !== null) {
    bucket.tx_airtime_seconds += d.tx_airtime_seconds;
    bucket.tx_airtime_coverage_ms += d.elapsed_ms;
  }
}

export function bucketRates(
  bucket: Pick<
    InstrumentBucket,
    | 'rx_packets'
    | 'rx_packets_coverage_ms'
    | 'rx_airtime_seconds'
    | 'rx_airtime_coverage_ms'
    | 'tx_airtime_seconds'
    | 'tx_airtime_coverage_ms'
  >,
) {
  return {
    rx_packets_per_minute:
      bucket.rx_packets_coverage_ms > 0
        ? (60_000 * bucket.rx_packets) / bucket.rx_packets_coverage_ms
        : null,
    rx_airtime_percent:
      bucket.rx_airtime_coverage_ms > 0
        ? (100_000 * bucket.rx_airtime_seconds) / bucket.rx_airtime_coverage_ms
        : null,
    tx_airtime_percent:
      bucket.tx_airtime_coverage_ms > 0
        ? (100_000 * bucket.tx_airtime_seconds) / bucket.tx_airtime_coverage_ms
        : null,
  };
}
