import { Layer } from 'effect';

import { listMeshcoreSerialPorts, openMeshcoreSerial } from './meshcoreSerial';
import { StationSerial } from './serialProvider';
import { windowsBluetoothLayer } from './windowsBluetoothProvider';

export const serialLayer = Layer.succeed(StationSerial)({
  list: listMeshcoreSerialPorts,
  open: openMeshcoreSerial,
});

export const nativeRadioLayer = Layer.merge(windowsBluetoothLayer, serialLayer);
