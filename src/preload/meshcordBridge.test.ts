// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ElectronAPI } from '../shared/electron-api.types';
import { MESHCORD_PRELOAD_ARGUMENT } from '../shared/meshcordDesktopApi';

const { exposed, invoke } = vi.hoisted(() => ({
  exposed: new Map<string, ElectronAPI>(),
  invoke: vi.fn(),
}));
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: ElectronAPI) => exposed.set(name, api) },
  ipcRenderer: { invoke, on: vi.fn() },
}));

describe('shipping preload', () => {
  const argv = process.argv;
  afterEach(() => {
    process.argv = argv;
    exposed.clear();
    invoke.mockReset();
    vi.resetModules();
  });

  it('exposes MeshCore and shared services without the legacy radio namespaces', async () => {
    process.argv = [...argv, MESHCORD_PRELOAD_ARGUMENT];
    await import('./index');
    const api = exposed.get('electronAPI');
    expect(api).toBeDefined();
    for (const key of ['meshcom', 'meshtastic', 'meshtasticXmodem', 'reticulum', 'http', 'vault']) {
      expect(api).not.toHaveProperty(key);
    }
    for (const key of ['meshcore', 'db', 'liveMap', 'mqtt', 'bleCoexistence', 'flasher', 'media']) {
      expect(api).toHaveProperty(key);
    }
    expect(exposed.has('meshcord')).toBe(true);
    await api?.meshcore.tcp.connect('localhost', 5000);
    expect(invoke).toHaveBeenCalledWith('meshcore:tcp-connect', 'localhost', 5000);
  });

  it('retains protocol bridges for the legacy main process', async () => {
    await import('./index');
    const api = exposed.get('electronAPI');
    expect(api).toHaveProperty('meshtastic');
    expect(api).toHaveProperty('reticulum');
    expect(api).toHaveProperty('meshcom');
  });
});
