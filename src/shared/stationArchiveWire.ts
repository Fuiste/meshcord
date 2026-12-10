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

export const ArchiveIndex = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      source_id: Schema.String,
      kind: Schema.String,
      source_key: Schema.String,
      radio_id: Schema.NullOr(Schema.String),
      bytes: Schema.Int,
      preview: Schema.String,
    }),
  ),
  next: Schema.NullOr(Schema.Int),
});
export type ArchiveIndex = typeof ArchiveIndex.Type;

export const ArchiveChunk = Schema.Struct({
  data: Schema.String,
  bytes: Schema.Int,
  offset: Schema.Int,
});
