import type { ArchivePage } from './stationArchiveWire';
import type { ProfileExport, ProfileImportResult, ProfilePreview } from './stationMigration';

export { ArchivePage } from './stationArchiveWire';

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
