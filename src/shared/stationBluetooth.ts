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
