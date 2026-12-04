import { Schema } from 'effect';

export const ArchivePage = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      source_id: Schema.String,
      kind: Schema.String,
      source_key: Schema.String,
      radio_id: Schema.NullOr(Schema.String),
      record: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
  next: Schema.NullOr(Schema.Int),
});
export type ArchivePage = typeof ArchivePage.Type;
