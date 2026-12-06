import { Schema } from 'effect';

const leg = Schema.Struct({ hash_bytes: Schema.Int, hops: Schema.Array(Schema.String) });
export const DiscoveredRoute = Schema.Struct({ outbound: leg, inbound: leg });
export const MeasuredTrace = Schema.Struct({
  hash_bytes: Schema.Int,
  hops: Schema.Array(Schema.Struct({ hash: Schema.String, snr_db: Schema.Finite })),
  return_snr_db: Schema.Finite,
});
export const NodePathAttempt = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(['discovery', 'trace']),
  state: Schema.Literals(['pending', 'complete', 'failed']),
  requested_at: Schema.NullOr(Schema.Int),
  observed_at: Schema.NullOr(Schema.Int),
  route: Schema.NullOr(DiscoveredRoute),
  trace: Schema.NullOr(MeasuredTrace),
  message: Schema.NullOr(Schema.String),
});
export const NodePaths = Schema.Array(NodePathAttempt);
export type NodePaths = typeof NodePaths.Type;
