import type { ArchiveIndex } from './stationArchiveWire';
import type { ProfileExport, ProfileImportResult, ProfilePreview } from './stationMigration';

export { ArchiveIndex } from './stationArchiveWire';

export interface DesktopProfileApi {
  chooseImport(profile: string): Promise<ProfilePreview | null>;
  applyImport(
    profile: string,
    commandId: string,
    captureId: string,
    digest: string,
  ): Promise<ProfileImportResult>;
  exportProfile(profile: string): Promise<ProfileExport | null>;
  saveArchiveRecord(
    profile: string,
    collection: 'records' | 'conflicts',
    seq: number,
  ): Promise<void>;
  archive(profile: string, kind: string, after?: number): Promise<ArchiveIndex>;
}
