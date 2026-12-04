import { app } from 'electron';

import product from '../../../resources/station/product.json';
import { registerStationWindow } from '../ipc/station-window';

app.setName(product.productName);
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
