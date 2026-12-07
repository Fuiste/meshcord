import { Schema } from 'effect';

const publicKey = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
export const NodeSeriesId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.:-]{1,96}$/u));
export const NodePin = Schema.Struct({
  kind: Schema.Literal('node.pin'),
  command_id: Schema.String.check(Schema.isPattern(/^[-a-zA-Z0-9_.:]{1,128}$/u)),
  radio_id: publicKey,
  peer_key: publicKey,
  series_id: NodeSeriesId,
  pinned: Schema.Boolean,
});
export type NodePin = typeof NodePin.Type;
const target = { radio_id: publicKey, peer_key: publicKey };
export const NodeSeries = Schema.Struct({
  series_id: NodeSeriesId,
  source: Schema.Literals(['status', 'telemetry']),
  metric: Schema.String,
  channel: Schema.NullOr(Schema.Int),
  field: Schema.String,
  unit: Schema.String,
  value: Schema.Finite,
  observed_at: Schema.Int,
  pinned: Schema.Boolean,
});
export type NodeSeries = typeof NodeSeries.Type;
export const NodeObservations = Schema.Struct({
  ...target,
  series: Schema.Array(NodeSeries),
  status_at: Schema.NullOr(Schema.Int),
  telemetry_at: Schema.NullOr(Schema.Int),
  telemetry_truncated: Schema.Boolean,
});
export type NodeObservations = typeof NodeObservations.Type;
export const NodeHistory = Schema.Struct({
  ...target,
  series: NodeSeries,
  samples: Schema.Array(
    Schema.Struct({ observed_at: Schema.Int, value: Schema.NullOr(Schema.Finite) }),
  ),
  truncated: Schema.Boolean,
});
export type NodeHistory = typeof NodeHistory.Type;
export const NodeWatchlist = Schema.Struct({
  radio_id: publicKey,
  nodes: Schema.Array(
    Schema.Struct({
      peer_key: publicKey,
      name: Schema.String,
      type: Schema.Int,
      active: Schema.Boolean,
      last_advert_seconds: Schema.Int,
      conversation_id: Schema.NullOr(Schema.String),
      unread_count: Schema.Int,
      pins: Schema.Array(NodeSeries),
    }),
  ),
  next: Schema.NullOr(publicKey),
});
export type NodeWatchlist = typeof NodeWatchlist.Type;
export interface NodeDesktopApi {
  nodeObservations(profile: string, radio: string, peer: string): Promise<NodeObservations>;
  nodeHistory(
    profile: string,
    radio: string,
    peer: string,
    series: string,
    since?: number,
    until?: number,
  ): Promise<NodeHistory>;
  nodeWatchlist(profile: string, radio: string, after?: string): Promise<NodeWatchlist>;
}
