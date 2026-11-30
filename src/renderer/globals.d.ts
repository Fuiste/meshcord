import type { ElectronAPI } from '@/shared/electron-api.types';

import type { MeshcordDesktop } from '@/shared/meshcordDesktop';

declare global {
  interface Window {
    electronAPI: ElectronAPI;
    readonly meshcord: MeshcordDesktop;
  }
}
