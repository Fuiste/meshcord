import { Schema } from 'effect';

import type { MediaDesktopApi } from './meshcordMedia/station';
import type { BluetoothScan } from './stationBluetooth';
import type { StationContactPage, StationContactQuery } from './stationContacts';
import type { StationCommand } from './stationContract';
import type { DeviceValue } from './stationDeviceSetting';
import type { DirectoryDesktop } from './stationDirectory';
import type { ReceiverStudy, WindowSpan } from './stationInstruments';
import type { InterchangeApi } from './stationInterchange';
import type { MapPackApi } from './stationMapPack';
import type { MonitorDesktopApi } from './stationPackets';
import type { DesktopProfileApi } from './stationProfileDesktop';
import type { RepeaterDesktopApi } from './stationRepeater';
import type { RadioSettings } from './stationSettings';

const nullable = Schema.NullOr(Schema.String);
export const StationConversationRow = Schema.Struct({
  peer_type: Schema.optional(Schema.NullOr(Schema.Int)),
  room_role: Schema.optional(Schema.NullOr(Schema.Literals(['readonly', 'readwrite', 'admin']))),
  conversation_id: Schema.String,
  radio_id: Schema.String,
  name: Schema.String,
  kind: Schema.optional(Schema.Literals(['channel', 'direct'])),
  channel_index: Schema.NullOr(Schema.Int),
  active: Schema.Boolean,
  preview: nullable,
  last_message_id: nullable,
  unread_count: Schema.Int,
});
const radio = Schema.Struct({
  radio_id: Schema.String,
  device_id: Schema.String,
  name: Schema.String,
});
const device = Schema.Union([
  Schema.Struct({
    device_id: Schema.String,
    radio_id: Schema.optional(nullable),
    transport: Schema.Literal('ble'),
    address: Schema.String,
  }),
  Schema.Struct({
    device_id: Schema.String,
    radio_id: Schema.optional(nullable),
    transport: Schema.optional(Schema.Literal('tcp')),
    host: Schema.String,
    port: Schema.Int,
  }),
  Schema.Struct({
    device_id: Schema.String,
    transport: Schema.Literal('serial'),
    radio_id: Schema.optional(nullable),
    path: Schema.String,
  }),
]);
export const StationSerialPorts = Schema.Struct({
  ports: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      manufacturer: Schema.optional(Schema.String),
      serialNumber: Schema.optional(Schema.String),
      vendorId: Schema.optional(Schema.String),
      productId: Schema.optional(Schema.String),
    }),
  ),
});
export type StationSerialPorts = typeof StationSerialPorts.Type;
export const StationDesktopSnapshot = Schema.Struct({
  directory_revision: Schema.optional(nullable),
  api_version: Schema.Literal(1),
  cursor: Schema.String,
  conversations: Schema.Array(StationConversationRow),
  radios: Schema.Array(radio),
  devices: Schema.Array(device),
  next: nullable,
});
export type StationDesktopSnapshot = typeof StationDesktopSnapshot.Type;
export const StationDesktopHistory = Schema.Struct({
  imported_draft: Schema.optional(Schema.NullOr(Schema.String)),
  messages: Schema.Array(
    Schema.Struct({
      message_id: Schema.String,
      conversation_id: Schema.String,
      sender: Schema.String,
      text: Schema.String,
      timestamp: Schema.Number,
      direction: Schema.Literals(['inbound', 'outbound']),
      latest_attempt: Schema.NullOr(
        Schema.Struct({
          state: Schema.String,
          attempt: Schema.Int,
          operation_id: Schema.String,
        }),
      ),
    }),
  ),
  next: nullable,
});
export type StationDesktopHistory = typeof StationDesktopHistory.Type;
import type { BoardDesktopApi } from './stationBoardDesktop';

export const StationSearchResults = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      message_id: Schema.String,
      conversation_id: Schema.String,
      conversation_name: Schema.String,
      sender: Schema.String,
      text: Schema.String,
      timestamp: Schema.Number,
      direction: Schema.Literals(['inbound', 'outbound']),
    }),
  ),
  next: Schema.NullOr(Schema.String),
});
export type StationSearchHit = (typeof StationSearchResults.Type.messages)[number];
import type { ScheduleDesktopApi } from './stationSchedules';

export interface StationDesktopApi
  extends
    MonitorDesktopApi,
    DirectoryDesktop,
    RepeaterDesktopApi,
    InterchangeApi,
    MapPackApi,
    ScheduleDesktopApi,
    DesktopProfileApi,
    BoardDesktopApi,
    MediaDesktopApi {
  conversation(profile: string, id: string): Promise<typeof StationConversationRow.Type>;
  search(
    profile: string,
    radio: string,
    query: string,
    before?: string,
  ): Promise<typeof StationSearchResults.Type>;
  bluetooth(profile: string): Promise<BluetoothScan>;
  radioSettings(profile: string, radio: string): Promise<RadioSettings>;
  deviceSetting(profile: string, radio: string, key: string): Promise<DeviceValue>;
  contacts(profile: string, radio: string, query: StationContactQuery): Promise<StationContactPage>;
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
  command(profile: string, command: StationCommand): Promise<void>;
  changed(profile: string, cursor: string): Promise<void>;
  cancelWatch(): Promise<void>;
}
