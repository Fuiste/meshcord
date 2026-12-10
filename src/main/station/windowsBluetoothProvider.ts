import { Layer, Schema } from 'effect';

import { BluetoothAddress } from '../../shared/stationBluetooth';
import { StationBluetooth } from './bluetoothProvider';
import { openMeshcoreBluetooth, pairBluetooth, scanBluetooth } from './meshcoreBluetooth';

export const windowsBluetoothLayer = Layer.succeed(StationBluetooth)({
  id: 'windows',
  accepts: Schema.is(BluetoothAddress),
  async scan(signal) {
    const result = await scanBluetooth(signal);
    return {
      devices: result.devices.map(({ address, ...device }) => ({
        ...device,
        endpoint: { provider: 'windows', handle: address },
      })),
    };
  },
  async pair(handle, signal) {
    await pairBluetooth(handle, signal);
  },
  open: (address, handlers) => openMeshcoreBluetooth({ address }, handlers),
});
