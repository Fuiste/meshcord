import { Schema } from 'effect';

import { AnalyzerReceipt } from '../../shared/stationAnalyzer';
import { BluetoothEndpoint } from '../../shared/stationBluetooth';
import { BoardActivity, BoardHosts } from '../../shared/stationBoardWire';
import { StationConversationRow, StationSnapshot } from '../../shared/stationChatWire';
import type { StationCommand } from '../../shared/stationContract';
import { DeviceValue } from '../../shared/stationDeviceSetting';
import { ChatOperation } from '../../shared/stationEvents';
import { ProfileImportResult } from '../../shared/stationMigration';
import { repeaterCommandEndpoint } from '../../shared/stationNodeEndpoints';
import { ContactPermissionReceipt, WifiClearReceipt } from '../../shared/stationRadioAccess';
import { RadioSettings } from '../../shared/stationSettings';

const verification = Schema.Literals(['accepted', 'verified']);
const id = Schema.String;
export const commandReplySchemas = {
  AnalyzerReceipt,
  ContactPermissionReceipt,
  WifiClearReceipt,
  ChatOperation,
  Conversation: StationConversationRow,
  RegisteredDevice: StationSnapshot.fields.devices.value,
  Connected: Schema.Struct({ radio_id: id, connected: Schema.Boolean }),
  Paired: Schema.Struct({ address: id, paired: Schema.Literal(true) }),
  PairedEndpoint: Schema.Struct({ endpoint: BluetoothEndpoint, paired: Schema.Literal(true) }),
  RefreshedContacts: Schema.Struct({ radio_id: id, count: Schema.Int }),
  SavedContact: Schema.Struct({ radio_id: id, peer_key: id, saved: Schema.Literal(true) }),
  SavedIdentity: Schema.Struct({ radio_id: id, saved: Schema.Literal(true) }),
  RestoredIdentity: Schema.Struct({ radio_id: id, device_id: id, verified: Schema.Literal(true) }),
  BoardHost: BoardHosts.fields.hosts.value,
  BoardOperation: BoardActivity.fields.requests.value,
  HostReceipt: repeaterCommandEndpoint.result,
  MediaPhotoPolicy: Schema.Struct({
    conversation_id: id,
    auto_download: Schema.Boolean,
    enabled_since: Schema.NullOr(Schema.Int),
  }),
  MediaReceipt: Schema.Union([
    Schema.Struct({
      artifact_id: id,
      operation_id: id,
      state: Schema.Literal('announcement_queued'),
    }),
    Schema.Struct({ artifact_id: id, state: Schema.Literals(['fetch_requested', 'available']) }),
  ]),
  ConfiguredRadio: Schema.Struct({ state: verification, settings: RadioSettings }),
  ConfiguredDevice: Schema.Struct({
    state: verification,
    reboot_required: Schema.Boolean,
    setting: DeviceValue,
  }),
  SchedulePolicy: Schema.Struct({ revision: Schema.Int, enabled: Schema.Boolean }),
  ScheduleRun: Schema.Struct({ run_id: id }),
  ScheduleRevision: Schema.Struct({
    slot: Schema.Int,
    revision: Schema.Int,
    next_due: Schema.NullOr(Schema.Int),
  }),
  PinnedFriend: Schema.Struct({ pinned: Schema.Boolean }),
  TeamRevision: Schema.Struct({
    unit_id: Schema.Int,
    revision: Schema.Int,
    removed: Schema.Boolean,
  }),
  UpdatedIncident: Schema.Struct({ updated: Schema.Literal(true) }),
  ProfileImportResult,
} as const;

/** The request discriminator selects the result, including when a prior receipt is replayed. */
export const commandReplies = {
  'node.pin': 'PinnedFriend',
  'chat.send': 'ChatOperation',
  'chat.retry': 'ChatOperation',
  'chat.open_direct': 'Conversation',
  'chat.read': 'Conversation',
  'chat.mute': 'Conversation',
  'radio.add_ble': 'RegisteredDevice',
  'radio.add_tcp': 'RegisteredDevice',
  'radio.add_serial': 'RegisteredDevice',
  'radio.pair_ble': 'Paired',
  'radio.add_bluetooth': 'RegisteredDevice',
  'radio.pair_bluetooth': 'PairedEndpoint',
  'radio.connect': 'Connected',
  'radio.disconnect': 'Connected',
  'radio.configure': 'ConfiguredRadio',
  'channel.configure': 'ConfiguredRadio',
  'contact.permission': 'ContactPermissionReceipt',
  'device.wifi_clear': 'WifiClearReceipt',
  'device.configure': 'ConfiguredDevice',
  'contacts.refresh': 'RefreshedContacts',
  'contacts.save_advert': 'SavedContact',
  'identity.backup': 'SavedIdentity',
  'identity.restore': 'RestoredIdentity',
  'board.enroll': 'BoardHost',
  'board.fetch': 'BoardOperation',
  'board.create': 'BoardOperation',
  'board.reply': 'BoardOperation',
  'board.retry': 'BoardOperation',
  'media.publish': 'MediaReceipt',
  'analyzer.save': 'AnalyzerReceipt',
  'analyzer.remove': 'AnalyzerReceipt',
  'media.fetch': 'MediaReceipt',
  'media.auto_download': 'MediaPhotoPolicy',
  'room.login': 'HostReceipt',
  'room.leave': 'HostReceipt',
  'room.forget': 'HostReceipt',
  'repeater.login': 'HostReceipt',
  'node.telemetry': 'HostReceipt',
  'repeater.advert': 'HostReceipt',
  'repeater.sync_clock': 'HostReceipt',
  'repeater.reboot': 'HostReceipt',
  'repeater.access_list': 'HostReceipt',
  'repeater.logout': 'HostReceipt',
  'repeater.get': 'HostReceipt',
  'repeater.set': 'HostReceipt',
  'repeater.regions': 'HostReceipt',
  'repeater.status': 'HostReceipt',
  'repeater.telemetry': 'HostReceipt',
  'repeater.discover': 'HostReceipt',
  'repeater.trace': 'HostReceipt',
  'schedule.master': 'SchedulePolicy',
  'schedule.run_now': 'ScheduleRun',
  'schedule.save': 'ScheduleRevision',
  'schedule.clear': 'ScheduleRevision',
  'friend.set': 'PinnedFriend',
  'team.save': 'TeamRevision',
  'team.link': 'TeamRevision',
  'team.unlink': 'TeamRevision',
  'team.remove': 'TeamRevision',
  'incident.note': 'UpdatedIncident',
  'incident.state': 'UpdatedIncident',
  'incident.respond': 'ChatOperation',
  'profile.apply': 'ProfileImportResult',
} as const satisfies Record<StationCommand['kind'], keyof typeof commandReplySchemas>;

export function commandHttpStatus(kind: StationCommand['kind']) {
  return kind === 'chat.send' || kind === 'chat.retry' ? 202 : 200;
}
