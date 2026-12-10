import type { MediaDesktopApi } from './meshcordMedia/station';
import type { AnalyzerPreview, AnalyzerSources } from './stationAnalyzer';
import type { BluetoothChoices } from './stationBluetooth';
import type { BoardDesktopApi } from './stationBoardDesktop';
import type {
  StationConversationRow,
  StationHistory as StationDesktopHistory,
  StationSearchResults,
  StationSerialPorts,
  StationSnapshot as StationDesktopSnapshot,
} from './stationChatWire';
import type { StationContactPage, StationContactQuery } from './stationContacts';
import type { StationCommand } from './stationContract';
import type { DeviceValue } from './stationDeviceSetting';
import type { DirectoryDesktop } from './stationDirectory';
import type { StationChangePage } from './stationEvents';
import type { HeardRelays } from './stationHeardRelays';
import type { IdentityArchives } from './stationIdentity';
import type { IncidentDesktopApi } from './stationIncidents';
import type { ReceiverStudy, WindowSpan } from './stationInstruments';
import type { PendingCommand } from './stationIntent';
import type { InterchangeApi } from './stationInterchange';
import type { StationLinkPreview } from './stationLinks';
import type { MapPackApi } from './stationMapPack';
import type { NodeDesktopApi } from './stationNodes';
import type { StationNotificationApi } from './stationNotifications';
import type { MonitorDesktopApi } from './stationPackets';
import type { DesktopProfileApi } from './stationProfileDesktop';
import type { RepeaterDesktopApi } from './stationRepeater';
import type { RoomDesktopApi } from './stationRoomDesktop';
import type { RadioSettings } from './stationSettings';

export {
  StationConversationRow,
  StationHistory as StationDesktopHistory,
  StationSnapshot as StationDesktopSnapshot,
  type StationSearchHit,
  StationSearchResults,
  StationSerialPorts,
} from './stationChatWire';

import type { ScheduleDesktopApi } from './stationSchedules';

export interface StationDesktopApi
  extends
    MonitorDesktopApi,
    DirectoryDesktop,
    StationNotificationApi,
    RoomDesktopApi,
    IncidentDesktopApi,
    RepeaterDesktopApi,
    NodeDesktopApi,
    InterchangeApi,
    MapPackApi,
    ScheduleDesktopApi,
    DesktopProfileApi,
    BoardDesktopApi,
    MediaDesktopApi {
  analyzerSources(profile: string): Promise<typeof AnalyzerSources.Type>;
  analyzerPreview(profile: string, url: string): Promise<typeof AnalyzerPreview.Type>;
  message(profile: string, id: string): Promise<StationDesktopHistory['messages'][number]>;
  copyMessageText(text: string): Promise<void>;
  linkPreview(url: string): Promise<StationLinkPreview | null>;
  openWebLink(url: string): Promise<void>;
  conversation(profile: string, id: string): Promise<typeof StationConversationRow.Type>;
  search(
    profile: string,
    radio: string,
    query: string,
    before?: string,
  ): Promise<typeof StationSearchResults.Type>;
  identityBackups(profile: string): Promise<IdentityArchives>;
  inspectIdentity(
    profile: string,
    device: string,
  ): Promise<{ radio_id: string; device_id: string }>;
  revealWifi(profile: string, radio: string): Promise<string>;
  bluetooth(profile: string): Promise<BluetoothChoices>;
  radioSettings(profile: string, radio: string): Promise<RadioSettings>;
  deviceSetting(profile: string, radio: string, key: string): Promise<DeviceValue>;
  contacts(profile: string, radio: string, query: StationContactQuery): Promise<StationContactPage>;
  resumeProjection(profile: string, session: string, cursor: string): Promise<boolean>;
  open(profile: string): Promise<StationDesktopSnapshot>;
  snapshot(profile: string, after?: string): Promise<StationDesktopSnapshot>;
  ports(profile: string): Promise<StationSerialPorts>;
  study(
    profile: string,
    radio: string,
    window: WindowSpan,
    before?: string,
  ): Promise<ReceiverStudy>;
  receiverChanged(profile: string, radio: string, after: string): Promise<boolean>;
  history(profile: string, conversation: string, before?: string): Promise<StationDesktopHistory>;
  heardRelays(profile: string, message: string): Promise<HeardRelays>;
  command(profile: string, command: StationCommand): Promise<void>;
  pendingCommands(profile: string): Promise<readonly PendingCommand[]>;
  dismissCommand(profile: string, id: string): Promise<void>;
  changed(profile: string, cursor: string): Promise<StationChangePage>;
  cancelWatch(): Promise<void>;
}
