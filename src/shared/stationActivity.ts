import { Schema } from 'effect';

const Entry = Schema.Struct({
  seq: Schema.Int,
  kind: Schema.String,
  entity_id: Schema.String,
  radio_id: Schema.NullOr(Schema.String),
  conversation_id: Schema.NullOr(Schema.String),
});
export const ActivityPage = Schema.Struct({
  events: Schema.Array(Entry),
  next: Schema.NullOr(Schema.Int),
});
export type ActivityPage = typeof ActivityPage.Type;
export const Outstanding = Schema.Array(
  Schema.Struct({ kind: Schema.String, id: Schema.String, state: Schema.String }),
);
export const StopReceipt = Schema.Struct({
  stopping: Schema.Literal(true),
  outstanding: Outstanding,
  more_outstanding: Schema.optional(Schema.Boolean),
});
