import { Context, Schema } from 'effect';

import {
  BluetoothAddress,
  type BluetoothDiscovery,
  type BluetoothEndpoint,
} from '../../shared/stationBluetooth';
import { StationFailure } from './failure';
import { openMeshcoreBluetooth, pairBluetooth, scanBluetooth } from './meshcoreBluetooth';
import type { MeshcoreHandlers } from './meshcoreSession';

export interface BluetoothProvider {
  id: string;
  accepts(handle: string): boolean;
  scan(signal?: AbortSignal): Promise<BluetoothDiscovery>;
  pair(handle: string, signal?: AbortSignal): Promise<void>;
  open(handle: string, handlers: MeshcoreHandlers): ReturnType<typeof openMeshcoreBluetooth>;
}

export const StationBluetooth = Context.Reference<BluetoothProvider>('meshcord/StationBluetooth', {
  defaultValue: () => ({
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
  }),
});

export function resolveBluetoothHandle(provider: BluetoothProvider, endpoint: BluetoothEndpoint) {
  if (provider.id !== endpoint.provider)
    throw new StationFailure({
      code: 'unsupported',
      message: 'this station does not provide the selected bluetooth adapter',
    });
  if (!provider.accepts(endpoint.handle))
    throw new StationFailure({
      code: 'invalid_input',
      message: 'invalid handle for the selected bluetooth adapter',
    });
  return endpoint.handle;
}
