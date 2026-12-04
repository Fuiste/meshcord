import { Schema } from 'effect';

export const WindowSpan = Schema.Literals(['15m', '1h', '24h']);
export type WindowSpan = typeof WindowSpan.Type;
const maybe = Schema.NullOr(Schema.Number);
const range = Schema.Struct({ from: Schema.Number, to: Schema.Number });
const metric = Schema.Struct({
  value: maybe,
  observed_at: maybe,
  age_ms: maybe,
  unit: Schema.String,
  source: Schema.String,
  state: Schema.Literals(['reported', 'stale', 'unsupported', 'disconnected', 'unobserved']),
});
export const ReceiverStatus = Schema.Struct({
  radio_id: Schema.String,
  session_id: Schema.NullOr(Schema.String),
  connected: Schema.Boolean,
  frequency_hz: maybe,
  bandwidth_hz: maybe,
  cursor: Schema.String,
  measurements: Schema.Record(Schema.String, metric),
});
const point = {
  observed_at: Schema.Number,
  session_id: Schema.String,
  seq: Schema.Int,
  source: Schema.String,
};
const observation = Schema.Union([
  Schema.Struct({
    ...point,
    kind: Schema.Literal('packet'),
    rssi_dbm: Schema.Number,
    snr_db: Schema.Number,
    above_floor_db: maybe,
    floor_observed_at: maybe,
  }),
  Schema.Struct({
    ...point,
    kind: Schema.Literal('stats'),
    stats: Schema.Struct({
      noise_floor_dbm: Schema.optional(Schema.Number),
      last_rssi_dbm: Schema.optional(Schema.Number),
      last_snr_db: Schema.optional(Schema.Number),
    }),
  }),
  Schema.Struct({ ...point, kind: Schema.Literal('gap'), reason: Schema.String }),
]);
const minute = Schema.Struct({
  kind: Schema.Literal('minute'),
  session_id: Schema.String,
  minute_start: Schema.Number,
  packet_events: Schema.Int,
  stats_samples: Schema.Int,
  gaps: Schema.Int,
  floor_min_dbm: maybe,
  floor_max_dbm: maybe,
  floor_last_dbm: maybe,
  floor_samples: Schema.Int,
});
const item = Schema.Union([observation, minute]);
export type ReceiverObservation = typeof item.Type;
export const ReceiverHistory = Schema.Struct({
  radio_id: Schema.String,
  window: WindowSpan,
  range,
  resolution: Schema.Literals(['observation', 'one_minute']),
  earliest_available_at: maybe,
  items: Schema.Array(item),
  next: Schema.NullOr(Schema.String),
  coverage: Schema.Struct({
    scope: Schema.Literal('returned_page'),
    packet_events: Schema.Int,
    stats_samples: Schema.Int,
    gap_markers: Schema.Int,
    rx_packets_per_minute: maybe,
    rx_airtime_percent: maybe,
    tx_airtime_percent: maybe,
    rx_packets_coverage_ms: Schema.Number,
    rx_airtime_coverage_ms: Schema.Number,
    tx_airtime_coverage_ms: Schema.Number,
  }),
});
export const ReceiverHistogram = Schema.Struct({
  radio_id: Schema.String,
  range,
  sample_count: Schema.Int,
  gap_count: Schema.Int,
  unit: Schema.String,
  source: Schema.String,
  bins: Schema.Array(
    Schema.Struct({ lower_inclusive: maybe, upper_exclusive: maybe, count: Schema.Int }),
  ),
});
export const ReceiverChanges = Schema.Struct({
  cursor: Schema.String,
  observations: Schema.Array(observation),
});
export interface ReceiverStudy {
  status: typeof ReceiverStatus.Type;
  history: typeof ReceiverHistory.Type;
  histogram: typeof ReceiverHistogram.Type;
}
