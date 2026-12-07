import { Schema } from 'effect';

export const BluetoothAddress = Schema.String.check(Schema.isPattern(/^[0-9a-f]{12}$/u));
export const BluetoothDevice = Schema.Struct({
  address: BluetoothAddress,
  name: Schema.String.check(Schema.isMaxLength(120)),
  paired: Schema.Boolean,
  nearby: Schema.Boolean,
});
export const BluetoothScan = Schema.Struct({
  devices: Schema.Array(BluetoothDevice).check(Schema.isMaxLength(256)),
});
export type BluetoothScan = typeof BluetoothScan.Type;

export const BluetoothEndpoint = Schema.Struct({
  provider: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,31}$/u)),
  handle: Schema.NonEmptyString.check(Schema.isMaxLength(256), Schema.isPattern(/^[^\p{Cc}]+$/u)),
});
export type BluetoothEndpoint = typeof BluetoothEndpoint.Type;
export const BluetoothDiscovery = Schema.Struct({
  devices: Schema.Array(
    Schema.Struct({
      endpoint: BluetoothEndpoint,
      name: BluetoothDevice.fields.name,
      paired: Schema.Boolean,
      nearby: Schema.Boolean,
    }),
  ).check(Schema.isMaxLength(256)),
});
export type BluetoothDiscovery = typeof BluetoothDiscovery.Type;
export type BluetoothChoices = BluetoothScan | BluetoothDiscovery;
