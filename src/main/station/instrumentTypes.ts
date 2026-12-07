export const instrumentWindows = { '15m': 900_000, '1h': 3_600_000, '24h': 86_400_000 } as const;
export type InstrumentWindow = keyof typeof instrumentWindows;

export interface InstrumentSession {
  radio_id: string;
  session_id: string;
  frequency_hz: number | null;
  bandwidth_hz: number | null;
}

export interface InstrumentTiming {
  radio_id: string;
  session_id: string;
  /** Server receipt time, UTC Unix milliseconds. */
  observed_at: number;
  /** Monotonic receipt time, meaningful only inside this session. */
  monotonic_ms: number;
}

export interface InstrumentStats {
  noise_floor_dbm?: number;
  last_rssi_dbm?: number;
  last_snr_db?: number;
  rx_airtime_seconds?: number;
  tx_airtime_seconds?: number;
  rx_packets?: number;
  uptime_seconds?: number;
}

export type InstrumentGap =
  | 'connect'
  | 'retune'
  | 'disconnect'
  | 'restart'
  | 'busy'
  | 'unsupported'
  | 'counter_reset'
  | 'receive_incomplete'
  | 'sampling_gap';
export type InstrumentInput = InstrumentTiming &
  (
    | { kind: 'packet'; rssi_dbm: number; snr_db: number; raw?: Uint8Array }
    | { kind: 'stats'; stats: InstrumentStats }
    | { kind: 'gap'; reason: InstrumentGap }
  );

export interface IntervalEvidence {
  start_at: number;
  elapsed_ms: number;
  rx_packets: number | null;
  rx_airtime_seconds: number | null;
  tx_airtime_seconds: number | null;
}

export type InstrumentPoint = InstrumentSession & { seq: number; observed_at: number } & (
    | {
        kind: 'packet';
        source: 'meshcore.rx_log';
        rssi_dbm: number;
        snr_db: number;
        above_floor_db: number | null;
        floor_observed_at: number | null;
      }
    | {
        kind: 'stats';
        source: 'meshcore.local_stats';
        stats: InstrumentStats;
        interval: IntervalEvidence | null;
      }
    | { kind: 'gap'; source: 'station'; reason: InstrumentGap }
  );

export interface InstrumentBucket extends InstrumentSession {
  kind: 'minute';
  minute_start: number;
  /** Counter deltas are assigned to the minute in which their end was observed. */
  first_observed_at: number;
  last_observed_at: number;
  packet_events: number;
  stats_samples: number;
  gaps: number;
  floor_min_dbm: number | null;
  floor_max_dbm: number | null;
  floor_last_dbm: number | null;
  floor_samples: number;
  rx_packets: number;
  rx_packets_coverage_ms: number;
  rx_airtime_seconds: number;
  rx_airtime_coverage_ms: number;
  tx_airtime_seconds: number;
  tx_airtime_coverage_ms: number;
  rssi_counts: number[];
}

export const rssiBins = [-120, -110, -100, -90, -80, -70, -60] as const;
export const pollIntervalMs = 15_000;
export const staleAfterMs = 2 * pollIntervalMs;

export interface Receiver extends InstrumentSession {
  connected: boolean;
  seq: number;
  last_observed_at: number | null;
  started_at: number;
  stats_unsupported: boolean;
  latest_stats: { stats: InstrumentStats; at: number; mono: number } | null;
  baseline: { stats: InstrumentStats; at: number; mono: number } | null;
  latest_packet: { rssi_dbm: number; snr_db: number; at: number } | null;
}
