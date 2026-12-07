import { Context } from 'effect';

import type { BluetoothDiscovery, BluetoothEndpoint } from '../../shared/stationBluetooth';
import { StationFailure } from './failure';
import type { MeshcoreHandlers, scopedMeshcoreSession } from './meshcoreSession';

export interface BluetoothProvider {
  id: string;
  accepts(handle: string): boolean;
  scan(signal?: AbortSignal): Promise<BluetoothDiscovery>;
  pair(handle: string, signal?: AbortSignal): Promise<void>;
  open(handle: string, handlers: MeshcoreHandlers): ReturnType<typeof scopedMeshcoreSession>;
}

export class StationBluetooth extends Context.Service<StationBluetooth, BluetoothProvider>()(
  'meshcord/StationBluetooth',
) {}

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
