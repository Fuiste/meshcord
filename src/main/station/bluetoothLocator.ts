import type { BluetoothEndpoint } from '../../shared/stationBluetooth';

/** Preserve the stored address and physical lock key for existing Windows installations.
 * Provider ids exclude colons, so all of an opaque handle survives this encoding. */
export function bluetoothLocator({ provider, handle }: BluetoothEndpoint): string {
  return provider === 'windows' ? handle : provider + ':' + handle;
}

export function storedBluetoothEndpoint(locator: string): BluetoothEndpoint {
  const colon = locator.indexOf(':');
  return colon < 0
    ? { provider: 'windows', handle: locator.toLowerCase() }
    : { provider: locator.slice(0, colon), handle: locator.slice(colon + 1) };
}
