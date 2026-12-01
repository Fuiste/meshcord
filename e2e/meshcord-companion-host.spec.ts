import { expect, test } from '@playwright/test';

import type {} from '../src/renderer/globals';
import { launchApp, teardownApp } from './electronApp';

test('the desktop host installs only the MeshCore radio transports on a fresh profile', async () => {
  const desktop = await launchApp({ firstRun: true });
  try {
    const channels = [
      'meshcore:tcp-connect',
      'gatt:connect',
      'mqtt:publishMeshcore',
      'meshcord:importProfile',
      'meshtastic:tcp-connect',
      'meshcom:tcp-connect',
      'meshcom:udp-connect',
      'http:connect',
      'meshtastic:xmodemPickUpload',
      'mqtt:publishProxy',
      'reticulum:start',
      'vault:status',
      'db:getMeshcomContacts',
    ];
    const registered = await desktop.app.evaluate(({ ipcMain }, keys) => {
      return keys.filter((key) => {
        // Electron rejects a second owner synchronously. Remove the probe if the slot was free.
        try {
          ipcMain.handle(key, () => undefined);
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('second handler')) throw error;
          return true;
        }
        ipcMain.removeHandler(key);
        return false;
      });
    }, channels);
    expect(registered).toEqual(channels.slice(0, 4));
    const keys = await desktop.page.evaluate(() => Object.keys(window.electronAPI));
    expect(keys).toContain('meshcore');
    for (const key of ['meshcom', 'meshtastic', 'reticulum', 'vault', 'http'])
      expect(keys).not.toContain(key);
    await expect(
      desktop.page.evaluate(() => window.electronAPI.isGattConnected('meshtastic')),
    ).rejects.toThrow('Meshcord supports the MeshCore GATT session');
    await expect(
      desktop.page.evaluate(() => window.electronAPI.meshcore.tcp.connect('localhost', 0)),
    ).rejects.toThrow('Invalid port');
    expect(desktop.crashed).toBe(false);
  } finally {
    await teardownApp(desktop);
  }
});
