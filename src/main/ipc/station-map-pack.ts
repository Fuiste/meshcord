import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';

import { clearMapPack, currentMapPack, installMapPack, readMapTile } from '../station/mapPack';
import { stationDirectory } from '../station/profile';

export function registerMapPack(guard: (event: IpcMainInvokeEvent) => void) {
  let importing = false;
  ipcMain.handle('station:map-pack', (event, profile: string) => {
    guard(event);
    return currentMapPack(stationDirectory(profile));
  });
  ipcMain.handle('station:choose-map-pack', async (event, profile: string) => {
    guard(event);
    const directory = stationDirectory(profile);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || importing) throw Error('map import is busy');
    importing = true;
    try {
      const result = await dialog.showOpenDialog(window, {
        title: 'choose an offline map pack',
        properties: ['openFile'],
        filters: [{ name: 'raster mbtiles', extensions: ['mbtiles'] }],
      });
      if (result.canceled || !result.filePaths[0]) return null;
      return await installMapPack(directory, result.filePaths[0]);
    } finally {
      importing = false;
    }
  });
  ipcMain.handle('station:remove-map-pack', (event, profile: string) => {
    guard(event);
    if (importing) throw Error('map import is busy');
    return clearMapPack(stationDirectory(profile));
  });
  ipcMain.handle(
    'station:map-tile',
    (event, profile: string, revision: string, z: number, x: number, y: number) => {
      guard(event);
      return readMapTile(stationDirectory(profile), revision, z, x, y);
    },
  );
}
