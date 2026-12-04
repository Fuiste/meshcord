import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { app } from 'electron';

import product from '../../../resources/station/product.json';
import { registerStationWindow } from '../ipc/station-window';

app.setName(product.productName);
// The station profile is independent of Electron. Keep UI drafts and preferences for preview upgrades.
const previewData = join(app.getPath('appData'), 'meshcord station preview');
if (
  !app.commandLine.hasSwitch('user-data-dir') &&
  existsSync(previewData) &&
  !existsSync(join(app.getPath('userData'), 'Partitions', 'meshcord-station'))
) {
  app.setPath('userData', previewData);
}
if (process.platform === 'win32') app.setAppUserModelId(product.appId);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let reopen: (() => Promise<void>) | undefined;
  app.on('second-instance', () => {
    if (reopen) void reopen();
  });
  app.on('activate', () => {
    if (reopen) void reopen();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  void app
    .whenReady()
    .then(async () => {
      reopen = registerStationWindow();
      await reopen();
    })
    .catch((cause: unknown) => {
      process.stderr.write(
        (cause instanceof Error ? cause.message : 'desktop failed to start') + '\n',
      );
      app.exit(1);
    });
}
