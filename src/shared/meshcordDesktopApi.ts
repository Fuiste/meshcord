import type { ElectronAPI } from './electron-api.types';

/** Electron passes this argument only to the standalone application's sandboxed preload. */
export const MESHCORD_PRELOAD_ARGUMENT = '--meshcord-meshcore-only';

type LegacyRadioBridge =
  'meshcom' | 'meshtastic' | 'meshtasticXmodem' | 'http' | 'reticulum' | 'vault';
export type MeshcordDesktopApi = Omit<ElectronAPI, LegacyRadioBridge>;

export function meshcordDesktopApi(api: ElectronAPI): MeshcordDesktopApi {
  const shared: MeshcordDesktopApi & Partial<Pick<ElectronAPI, LegacyRadioBridge>> = { ...api };
  delete shared.meshcom;
  delete shared.meshtastic;
  delete shared.meshtasticXmodem;
  delete shared.http;
  delete shared.reticulum;
  delete shared.vault;
  return shared;
}
