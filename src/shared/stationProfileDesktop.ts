import { Schema } from 'effect';

import type { ProfileExport, ProfileImportResult, ProfilePreview } from './stationMigration';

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

export interface DesktopProfileApi {
  chooseImport(profile: string): Promise<ProfilePreview | null>;
  applyImport(
    profile: string,
    commandId: string,
    captureId: string,
    digest: string,
  ): Promise<ProfileImportResult>;
  exportProfile(profile: string): Promise<ProfileExport | null>;
  archive(profile: string, kind: string, after?: number): Promise<ArchivePage>;
}
