import { Schema } from 'effect';

import { DeviceKey } from './stationDeviceSetting';
import { CompanionPreferences, PreferenceChange } from './stationPreferences';

const integer = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const coordinate = (limit: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum: -limit, maximum: limit }));
const name = Schema.NonEmptyString.check(Schema.isMaxLength(31), Schema.isPattern(/^[^\p{Cc}]+$/u));
const hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const target = {
  command_id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u)),
  radio_id: hash,
};
const tuning = {
  frequency_hz: integer(150000000, 2500000000),
  bandwidth_hz: integer(7000, 500000),
  spreading: integer(5, 12),
  coding: integer(5, 8),
};
export const RadioChange = Schema.Union([
  PreferenceChange,
  Schema.Struct({ type: Schema.Literal('name'), name }),
  Schema.Struct({
    type: Schema.Literal('position'),
    latitude: coordinate(90),
    longitude: coordinate(180),
  }),
  Schema.Struct({ type: Schema.Literal('tune'), ...tuning }),
  Schema.Struct({ type: Schema.Literal('power'), dbm: integer(-9, 127) }),
  Schema.Struct({ type: Schema.Literal('clock_sync') }),
  Schema.Struct({
    type: Schema.Literal('advertise'),
    route: Schema.Literals(['zero_hop', 'flood']),
  }),
  Schema.Struct({ type: Schema.Literal('path_hash'), bytes: integer(1, 3) }),
]);
export type RadioChange = typeof RadioChange.Type;
export const ChannelChange = Schema.Union([
  Schema.Struct({ type: Schema.Literal('hashtag'), name }),
  Schema.Struct({
    type: Schema.Literal('private'),
    name,
    secret: Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{32}$/u)),
  }),
  Schema.Struct({ type: Schema.Literal('rename'), name }),
  Schema.Struct({ type: Schema.Literal('remove') }),
]);
export type ChannelChange = typeof ChannelChange.Type;
export const ConfigureRadio = Schema.Struct({
  ...target,
  kind: Schema.Literal('radio.configure'),
  expected_revision: hash,
  change: RadioChange,
});
export const ConfigureChannel = Schema.Struct({
  ...target,
  kind: Schema.Literal('channel.configure'),
  slot: integer(1, 255),
  expected_slot: Schema.Union([hash, Schema.Literal('empty')]),
  change: ChannelChange,
});
export const ConfigureDevice = Schema.Struct({
  ...target,
  kind: Schema.Literal('device.configure'),
  expected_revision: hash,
  change: Schema.Struct({
    key: DeviceKey,
    value: Schema.String.check(Schema.isMaxLength(128), Schema.isPattern(/^[^\p{Cc}]*$/u)),
  }),
});
export const SettingsCommand = Schema.Union([ConfigureRadio, ConfigureChannel, ConfigureDevice]);
export type SettingsCommand = typeof SettingsCommand.Type;
export const RadioSettings = Schema.Struct({
  radio_id: hash,
  revision: hash,
  name: Schema.String,
  firmware: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  protocol: Schema.Int,
  channel_capacity: integer(0, 256),
  frequency_hz: Schema.NullOr(Schema.Int),
  bandwidth_hz: Schema.NullOr(Schema.Int),
  spreading: Schema.Int,
  coding: Schema.Int,
  tx_power_dbm: Schema.Int,
  max_tx_power_dbm: Schema.Int,
  latitude: Schema.Finite,
  longitude: Schema.Finite,
  repeat_enabled: Schema.NullOr(Schema.Boolean),
  path_hash_bytes: Schema.NullOr(Schema.Int),
  preferences: CompanionPreferences,
  channels: Schema.Array(
    Schema.Struct({ slot: Schema.Int, name: Schema.String, fingerprint: hash, revision: hash }),
  ),
});
export type RadioSettings = typeof RadioSettings.Type;
