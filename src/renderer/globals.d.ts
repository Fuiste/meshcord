import type { ElectronAPI } from '@/shared/electron-api.types';

import type { MeshcordDesktop } from '@/shared/meshcordDesktop';
import type { StationDesktopApi } from '@/shared/stationDesktop';

declare global {
  interface Window {
    electronAPI: ElectronAPI;
    readonly meshcord: MeshcordDesktop;
    readonly station: StationDesktopApi;
  }
}
