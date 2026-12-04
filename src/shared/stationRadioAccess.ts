import { Schema } from 'effect';

export const permissionMask = {
  telemetry: 0x02,
  location: 0x04,
  environment: 0x08,
  remote_cli: 0x10,
} as const;
const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
const target = {
  radio_id: key,
  command_id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u)),
};
export const ContactPermission = Schema.Struct({
  ...target,
  kind: Schema.Literal('contact.permission'),
  peer_key: key,
  expected_flags: flags,
  permission: Schema.Literals(['telemetry', 'location', 'environment', 'remote_cli']),
  allowed: Schema.Boolean,
});
export type ContactPermission = typeof ContactPermission.Type;
export const WifiClear = Schema.Struct({
  ...target,
  kind: Schema.Literal('device.wifi_clear'),
  expected_revision: key,
});
export type WifiClear = typeof WifiClear.Type;
export const RadioAccessCommand = Schema.Union([ContactPermission, WifiClear]);
export type RadioAccessCommand = typeof RadioAccessCommand.Type;
export const ContactPermissionReceipt = Schema.Struct({
  radio_id: key,
  public_key: key,
  flags,
  verified: Schema.Literal(true),
});
export const WifiClearReceipt = Schema.Struct({
  radio_id: key,
  state: Schema.Literal('accepted'),
  reboot_required: Schema.Literal(true),
});
