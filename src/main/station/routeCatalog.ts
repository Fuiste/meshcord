import { Schema } from 'effect';

import {
  MediaContent,
  MediaDetail,
  MediaPage,
  MediaRoute,
} from '../../shared/meshcordMedia/station';
import { ActivityPage, StopReceipt } from '../../shared/stationActivity';
import { AnalyzerPreview, AnalyzerSources } from '../../shared/stationAnalyzer';
import { ArchiveChunk, ArchiveIndex, ArchivePage } from '../../shared/stationArchiveWire';
import { BluetoothDiscovery, BluetoothScan } from '../../shared/stationBluetooth';
import { BoardActivity, BoardCachedPage, BoardHosts } from '../../shared/stationBoardWire';
import {
  StationHistory,
  StationSearchResults,
  StationSerialPorts,
  StationSnapshot,
} from '../../shared/stationChatWire';
import { StationContactPage } from '../../shared/stationContacts';
import { CommandReceipt, StationCommand, StationErrorBody } from '../../shared/stationContract';
import { DeviceValue } from '../../shared/stationDeviceSetting';
import { Friends, Members } from '../../shared/stationDirectory';
import { StationCheckpoint, StationEvent } from '../../shared/stationEvents';
import { HeardRelays } from '../../shared/stationHeardRelays';
import { IdentityArchives } from '../../shared/stationIdentity';
import { IncidentPage, IncidentTimeline } from '../../shared/stationIncidents';
import {
  ReceiverChanges,
  ReceiverHistogram,
  ReceiverHistory,
  ReceiverStatus,
} from '../../shared/stationInstruments';
import { nodeHistoryEndpoint, repeaterReceiptEndpoint } from '../../shared/stationNodeEndpoints';
import { NodeHistory, NodeObservations, NodeWatchlist } from '../../shared/stationNodes';
import {
  PacketDetail,
  PacketPage,
  PathGraph,
  StationDiagnostics,
} from '../../shared/stationPackets';
import { NodePaths } from '../../shared/stationPaths';
import { RepeaterOperation } from '../../shared/stationRepeater';
import { RoomCredential } from '../../shared/stationRooms';
import { RoomDirectory, RoomOperation } from '../../shared/stationRoomWire';
import { ScheduleHistory, ScheduleList, ScheduleTargets } from '../../shared/stationSchedules';
import { RadioSettings } from '../../shared/stationSettings';
import { WifiCredential, WifiRevealRequest } from '../../shared/stationWifi';
import { commandReplySchemas } from './commandReplies';

const nullable = Schema.NullOr(Schema.String);
const {
  radios,
  devices,
  cursor,
  conversations,
  next,
  unread_groups,
  directory_revision,
  directory_radios,
  incident_revision,
  node_revision,
} = StationSnapshot.fields;
export const wireSchemas = {
  AnalyzerPreview,
  AnalyzerSources,
  IdentityArchives,
  DeviceIdentity: Schema.Struct({ radio_id: Schema.String, device_id: Schema.String }),
  Error: StationErrorBody,
  Unauthorized: Schema.Struct({ code: Schema.Literal('unauthorized'), message: Schema.String }),
  Command: StationCommand,
  CommandReceipt,
  ...commandReplySchemas,
  ChangeEvent: StationEvent,
  CheckpointEvent: StationCheckpoint,
  Snapshot: StationSnapshot,

  History: StationHistory,
  Message: StationHistory.fields.messages.value,
  HeardRelays,
  SearchResults: StationSearchResults,
  Inventory: Schema.Struct({ radios, devices }),
  ConversationPage: Schema.Struct({
    cursor,
    conversations,
    next,
    unread_groups,
    directory_revision,
    directory_radios,
    incident_revision,
    node_revision,
  }),
  ContactPage: StationContactPage,
  NodeHistory,
  NodeObservations,
  NodeWatchlist,
  Contact: StationContactPage.fields.contacts.value,
  MediaArtifact: MediaDetail,
  MediaContent,
  MediaPage,
  MediaRoute,
  BoardActivity,
  BoardPage: BoardCachedPage,
  BoardHosts,

  BluetoothScan,
  BluetoothDiscovery,
  SerialPorts: StationSerialPorts,
  RadioSettings,
  DeviceValue,
  ReceiverChanges,
  ReceiverHistogram,
  ReceiverHistory,
  ReceiverStatus,
  IncidentPage,
  IncidentTimeline,
  Friends,
  Members,
  ScheduleList,
  ScheduleTargets,
  ScheduleHistory,
  ArchivePage,
  ArchiveIndex,
  ArchiveChunk,
  RoomDirectory,
  RoomOperation,
  RepeaterOperation,
  NodePaths,
  Credential: RoomCredential,
  WifiRevealRequest,
  WifiCredential,
  Ready: Schema.Struct({ ready: Schema.Literal(true) }),
  RepeaterRole: Schema.Struct({ role: nullable }),
  RepeaterDirectory: Schema.Struct({
    repeaters: Schema.Array(
      Schema.Struct({ public_key: Schema.String, name: Schema.String, active: Schema.Int }),
    ),
    next: nullable,
  }),
  PacketPage,
  PacketDetail,
  PathGraph,
  Diagnostics: StationDiagnostics,
  Activity: ActivityPage,
  StopReceipt,
  Empty: Schema.Struct({}),
  OpenApi: Schema.Struct({
    openapi: Schema.String,
    info: Schema.Json,
    paths: Schema.Json,
    components: Schema.Json,
  }),
  CommandResult: Schema.Union(Object.values(commandReplySchemas)),
  UnassignedChannels: Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        radio_id: Schema.String,
        slot: Schema.Int,
        kind: Schema.String,
        reason: Schema.String,
        observed_at: Schema.Number,
        timestamp: Schema.NullOr(Schema.Number),
        body: nullable,
      }),
    ),
    next: nullable,
  }),
} as const;
type WireName = keyof typeof wireSchemas;
export interface Route {
  method: 'get' | 'post';
  path: string;
  response: WireName;
  query: readonly string[];
  body?: WireName;
  accepted?: WireName;
  input?: Schema.Constraint;
  authorization?: 'stationToken';
  events?: boolean;
  binary?: 'upload' | 'download';
}
const get = (path: string, response: WireName, query: readonly string[] = []): Route => ({
  method: 'get',
  path: '/v1/' + path,
  response,
  query,
});
const post = (path: string, body: WireName, response: WireName, accepted?: WireName): Route => ({
  method: 'post',
  path: '/v1/' + path,
  body,
  response,
  accepted,
  query: [],
});
/** A leading ! marks mandatory query input. Literal siblings precede parameterized paths. */
export const stationRoutes: readonly Route[] = [
  { ...get('profile/export', 'Empty'), binary: 'download' },
  { ...post('profile/captures/{capture}', 'Empty', 'Ready'), binary: 'upload' },
  get('identity-backups', 'IdentityArchives'),
  get('devices/{device_id}/identity', 'DeviceIdentity'),
  get('openapi.json', 'OpenApi'),
  get('snapshot', 'Snapshot', ['radio', 'limit', 'after']),
  get('radios', 'Inventory'),
  get('analyzers', 'AnalyzerSources'),
  get('analyzers/preview', 'AnalyzerPreview', ['!url']),
  get('serial-ports', 'SerialPorts'),
  get('bluetooth', 'BluetoothScan'),
  get('bluetooth/discovery', 'BluetoothDiscovery'),
  post('commands', 'Command', 'CommandResult', 'ChatOperation'),
  get('commands/{id}/receipt', 'CommandReceipt'),
  post('stop', 'Empty', 'StopReceipt'),
  { ...get('events', 'ChangeEvent', ['after', 'radio']), events: true },
  get('operations/{id}', 'ChatOperation'),
  get('conversations', 'ConversationPage', ['radio', 'limit', 'after']),
  get('conversations/{id}', 'Conversation'),
  get('conversations/{id}/messages', 'History', ['before', 'limit']),
  get('messages/{message_id}/heard-relays', 'HeardRelays'),
  get('messages/{message_id}', 'Message'),
  get('search', 'SearchResults', ['!radio', '!q', 'conversation', 'before', 'limit']),
  get('contacts', 'ContactPage', [
    'radio',
    'after',
    'search',
    'located',
    'limit',
    'bbox',
    'type',
    'inventory',
  ]),
  get('contacts/{peer}', 'Contact', ['radio']),
  get('nodes/{radio}/watchlist', 'NodeWatchlist', ['after']),
  get('nodes/{radio}/{peer}/observations', 'NodeObservations'),
  nodeHistoryEndpoint,
  get('boards', 'BoardHosts', ['!radio']),
  get('boards/operations/{id}', 'BoardOperation'),
  get('boards/{peer}/activity', 'BoardActivity', ['!radio']),
  get('boards/{peer}/page', 'BoardPage', ['!radio', 'section', 'entry', 'offset']),
  get('media', 'MediaPage', ['!conversation', 'after', 'sid']),
  get('media/route', 'MediaRoute', ['!radio']),
  get('media/{id}', 'MediaArtifact'),
  get('media/{id}/content', 'MediaContent'),
  get('instruments/radio/{radio}/status', 'ReceiverStatus'),
  get('instruments/radio/{radio}/history', 'ReceiverHistory', ['window', 'before', 'limit']),
  get('instruments/radio/{radio}/histogram', 'ReceiverHistogram', ['window']),
  get('instruments/radio/{radio}/changes', 'ReceiverChanges', ['after', 'limit']),
  get('profile/archive-index', 'ArchiveIndex', ['kind', 'after', 'limit']),
  get('profile/archive/{collection}/{seq}', 'ArchiveChunk', ['offset']),
  get('profile/archive', 'ArchivePage', ['kind', 'after', 'limit']),
  get('friends', 'Friends', ['!radio', 'after']),
  get('team', 'Members', ['roster', 'after']),
  get('schedules', 'ScheduleList'),
  get('schedules/targets', 'ScheduleTargets', ['!radio', 'after']),
  get('schedules/{slot}/runs', 'ScheduleHistory'),
  get('rooms', 'RoomDirectory', ['!radio', 'after']),
  get('rooms/operations/{id}', 'RoomOperation'),
  post('rooms/credentials', 'Credential', 'Ready'),
  post('radios/{radio}/wifi-credential', 'WifiRevealRequest', 'WifiCredential'),
  get('repeaters', 'RepeaterDirectory', ['!radio', 'after']),
  repeaterReceiptEndpoint,
  get('repeaters/{radio}/{peer}/role', 'RepeaterRole'),
  get('repeaters/{radio}/{peer}/paths', 'NodePaths'),
  post('repeaters/credentials', 'Credential', 'Ready'),
  get('radios/{radio}/settings', 'RadioSettings'),
  get('radios/{radio}/device-settings/{key}', 'DeviceValue'),
  get('radios/{radio}/unassigned-channels', 'UnassignedChannels', ['before', 'limit']),
  get('diagnostics', 'Diagnostics'),
  get('monitor/activity', 'Activity', ['before']),
  get('monitor/{radio}/packets', 'PacketPage', ['before', 'limit', 'kind']),
  get('monitor/{radio}/packets/{sequence}', 'PacketDetail'),
  get('monitor/{radio}/paths', 'PathGraph'),
  get('incidents/{radio}', 'IncidentPage', ['closed', 'before']),
  get('incidents/{radio}/{id}', 'IncidentTimeline', ['before']),
];
const patterns = stationRoutes.map((route) => ({ route, parts: route.path.split('/') }));
export function lookupRoute(method: string | undefined, pathname: string) {
  const parts = pathname.split('/');
  return patterns.find(
    ({ route, parts: model }) =>
      route.method === method?.toLowerCase() &&
      parts.length === model.length &&
      model.every((segment, i) =>
        segment.startsWith('{') ? parts[i].length > 0 : segment === parts[i],
      ),
  )?.route;
}
