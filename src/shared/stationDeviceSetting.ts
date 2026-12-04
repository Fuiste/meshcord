import { Schema } from 'effect';

import { getMeshcoreCompanionSetting } from './meshcoreDeviceDescriptors';

export const DeviceKey = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9.]{0,31}$/u));
export const DeviceValue = Schema.Struct({
  radio_id: Schema.String,
  key: DeviceKey,
  revision: Schema.String,
  supported: Schema.Boolean,
  writable: Schema.Boolean,
  secret: Schema.Boolean,
  reboot_required: Schema.Boolean,
  value: Schema.NullOr(Schema.String),
});
export type DeviceValue = typeof DeviceValue.Type;

export const isDeviceSecret = (key: string) => getMeshcoreCompanionSetting(key)?.kind === 'secret';
