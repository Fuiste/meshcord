import { Option, Schema } from 'effect';

import { MediaAutoDownload, MediaFetch, MediaPublish } from './meshcordMedia/station';
import { AnalyzerRemove, AnalyzerSave } from './stationAnalyzer';
import { BluetoothAddress, BluetoothEndpoint } from './stationBluetooth';
import { BoardCommand } from './stationBoards';
import { ChannelScope } from './stationChannelScope';
import { DirectoryCommand } from './stationDirectory';
import { IdentityCommand } from './stationIdentity';
import { IncidentCommand } from './stationIncidents';
import { ProfileApply } from './stationMigration';
import { NodePin } from './stationNodes';
import { RadioAccessCommand } from './stationRadioAccess';
import { RepeaterCommand } from './stationRepeater';
import { RoomCommand } from './stationRooms';
import { ScheduleCommand } from './stationSchedules';
import { SettingsCommand } from './stationSettings';

/** Executable wire contract shared by the headless station, desktop and terminal. */
export const STATION_API_VERSION = 1;
export const CommandId = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u),
);
const identifier = CommandId;
const radioKey = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const common = { command_id: identifier };
const target = { ...common, radio_id: radioKey };
const positiveInteger = Schema.Int.check(Schema.isGreaterThan(0));

export const StationSend = Schema.Struct({
  ...target,
  kind: Schema.Literal('chat.send'),
  conversation_id: identifier,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(255)),
  channel_scope: Schema.optional(ChannelScope),
});
export type StationSendCommand = typeof StationSend.Type;

export const StationRetry = Schema.Struct({
  ...target,
  kind: Schema.Literal('chat.retry'),
  message_id: identifier,
  expected_attempt: positiveInteger,
});
export type StationRetryCommand = typeof StationRetry.Type;

export const StationCommand = Schema.Union([
  AnalyzerSave,
  AnalyzerRemove,
  MediaPublish,
  MediaFetch,
  MediaAutoDownload,
  Schema.Struct({ ...common, kind: Schema.Literal('radio.add_ble'), address: BluetoothAddress }),
  Schema.Struct({ ...common, kind: Schema.Literal('radio.pair_ble'), address: BluetoothAddress }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('radio.add_bluetooth'),
    endpoint: BluetoothEndpoint,
  }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('radio.pair_bluetooth'),
    endpoint: BluetoothEndpoint,
  }),
  RoomCommand,
  SettingsCommand,
  RepeaterCommand,
  ScheduleCommand,
  DirectoryCommand,
  NodePin,
  IncidentCommand,
  RadioAccessCommand,
  IdentityCommand,
  BoardCommand,
  ProfileApply,
  StationSend,
  Schema.Struct({
    ...target,
    kind: Schema.Literal('chat.mute'),
    conversation_id: identifier,
    muted: Schema.Boolean,
  }),
  StationRetry,
  Schema.Struct({ ...target, kind: Schema.Literal('chat.open_direct'), peer_key: radioKey }),
  Schema.Struct({ ...target, kind: Schema.Literal('contacts.refresh') }),
  Schema.Struct({ ...target, kind: Schema.Literal('contacts.save_advert'), peer_key: radioKey }),
  Schema.Struct({
    ...target,
    kind: Schema.Literal('chat.read'),
    conversation_id: identifier,
    message_id: identifier,
  }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('radio.add_tcp'),
    host: Schema.NonEmptyString.check(Schema.isMaxLength(253)),
    port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('radio.add_serial'),
    path: Schema.NonEmptyString.check(Schema.isMaxLength(1024), Schema.isPattern(/^[^\0]+$/u)),
  }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('radio.connect'),
    device_id: identifier,
  }),
  Schema.Struct({
    ...target,
    kind: Schema.Literal('radio.disconnect'),
  }),
]);
export type StationCommand = typeof StationCommand.Type;

export function decodeStationCommand(input: unknown): StationCommand | undefined {
  return Option.getOrUndefined(
    Schema.decodeUnknownOption(StationCommand)(input, { onExcessProperty: 'error' }),
  );
}

export const StationFailureCode = Schema.Literals([
  'invalid_input',
  'denied',
  'not_found',
  'conflict',
  'resync_required',
  'busy',
  'unavailable',
  'unsupported',
  'outcome_unknown',
  'internal',
]);
export type StationFailureCode = typeof StationFailureCode.Type;

/** Client recovery exposes identifiers and observed state, never the original payload. */
export const CommandReceipt = Schema.Struct({
  command_id: CommandId,
  status: Schema.Literals(['missing', 'pending', 'complete', 'failed']),
  operation_id: Schema.optional(Schema.String),
  request_id: Schema.optional(Schema.String),
  artifact_id: Schema.optional(Schema.String),
  message_id: Schema.optional(Schema.String),
  evidence: Schema.optional(Schema.String),
  code: Schema.optional(StationFailureCode),
});
export type CommandReceipt = typeof CommandReceipt.Type;

export const StationErrorBody = Schema.Struct({
  error: Schema.Struct({
    code: StationFailureCode,
    message: Schema.String,
    command_id: Schema.optional(identifier),
  }),
});
export type StationErrorBody = typeof StationErrorBody.Type;
