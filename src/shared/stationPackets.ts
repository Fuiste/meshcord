import { Schema } from 'effect';

const signal = { rssi_dbm: Schema.Number, snr_db: Schema.Number };
const fields = {
  seq: Schema.Int,
  observed_at: Schema.Number,
  session_id: Schema.String,
  ...signal,
  bytes: Schema.Int,
  route: Schema.NullOr(Schema.String),
  payload: Schema.NullOr(Schema.String),
  hops: Schema.Array(Schema.String),
};
export const PacketRow = Schema.Struct(fields);
export const PacketPage = Schema.Struct({
  radio_id: Schema.String,
  packets: Schema.Array(PacketRow),
  next: Schema.NullOr(Schema.Int),
});
export const PacketDetail = Schema.Struct({
  ...fields,
  radio_id: Schema.String,
  raw_hex: Schema.String,
  issue: Schema.NullOr(Schema.String),
});
export const PathGraph = Schema.Struct({
  radio_id: Schema.String,
  packets_examined: Schema.Int,
  packets_with_paths: Schema.Int,
  edges: Schema.Array(
    Schema.Struct({ from: Schema.String, to: Schema.String, observations: Schema.Int }),
  ),
});
export type PacketPage = typeof PacketPage.Type;
export type PacketDetail = typeof PacketDetail.Type;
export type PathGraph = typeof PathGraph.Type;
export const StationDiagnostics = Schema.Struct({
  schema_version: Schema.Int,
  uptime_seconds: Schema.Int,
  counts: Schema.Struct({
    messages: Schema.Int,
    contacts: Schema.Int,
    conversations: Schema.Int,
    retained_packets: Schema.Int,
    boards: Schema.Int,
    media: Schema.Int,
  }),
});
export interface MonitorDesktopApi {
  packets(profile: string, radio: string, before?: number): Promise<PacketPage>;
  packet(profile: string, radio: string, seq: number): Promise<PacketDetail>;
  paths(profile: string, radio: string): Promise<PathGraph>;
  diagnostics(profile: string): Promise<typeof StationDiagnostics.Type>;
}
