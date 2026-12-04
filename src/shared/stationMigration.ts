import { Schema } from 'effect';

const counts = Schema.Record(Schema.String, Schema.Int);
export const ProfilePreview = Schema.Struct({
  capture_id: Schema.String,
  digest: Schema.String,
  source_id: Schema.String,
  counts,
  scopes: Schema.Array(Schema.Struct({ radio_id: Schema.NullOr(Schema.String), counts })),
  warnings: Schema.Array(Schema.String),
});
export type ProfilePreview = typeof ProfilePreview.Type;
export const ProfileImportResult = Schema.Struct({
  capture_id: Schema.String,
  added: Schema.Int,
  unchanged: Schema.Int,
  conflicts: Schema.Int,
});
export type ProfileImportResult = typeof ProfileImportResult.Type;
export interface ProfileExport {
  bytes: number;
  sha256: string;
}
export const ProfileApply = Schema.Struct({
  kind: Schema.Literal('profile.apply'),
  command_id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u)),
  capture_id: Schema.String.check(
    Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u),
  ),
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});
export type ProfileApply = typeof ProfileApply.Type;
