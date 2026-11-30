import { ipcMain, type WebContents } from 'electron';

import type { FloodKey, FloodOutcome, FloodRoute } from '../../shared/meshcordFlood';
import { getDatabase, getDatabaseIfOpen } from '../database';
import { createFloodJournal } from '../meshcordFloodJournal';
import { assertIpcSender } from '../validate-ipc-sender';

export function registerMeshcordFloodHandlers(): void {
  let journal: ReturnType<typeof createFloodJournal> | undefined;
  let database: ReturnType<typeof getDatabase> | undefined;
  const observed = new WeakSet<WebContents>();
  const current = (sender: WebContents) => {
    const opened = getDatabase();
    if (database !== opened || !journal) {
      database = opened;
      journal = createFloodJournal(opened);
    }
    if (!observed.has(sender)) {
      observed.add(sender);
      const interrupt = () => {
        if (database === getDatabaseIfOpen()) journal?.interrupt();
      };
      sender.on('render-process-gone', interrupt);
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) interrupt();
      });
    }
    return journal;
  };
  ipcMain.handle('meshcord:flood-read', (event, key: FloodKey) => {
    assertIpcSender(event, 'meshcord:flood-read');
    return current(event.sender).read(key);
  });
  ipcMain.handle('meshcord:flood-begin', (event, route: FloodRoute, token: string) => {
    assertIpcSender(event, 'meshcord:flood-begin');
    current(event.sender).begin(route, token);
  });
  ipcMain.handle('meshcord:flood-bind', (event, token: string, digests: string[]) => {
    assertIpcSender(event, 'meshcord:flood-bind');
    current(event.sender).bind(token, digests);
  });
  ipcMain.handle('meshcord:flood-heard', (event, radio: string, digest: string) => {
    assertIpcSender(event, 'meshcord:flood-heard');
    return current(event.sender).heard(radio, digest);
  });
  ipcMain.handle(
    'meshcord:flood-claim',
    (event, key: FloodKey, fingerprint: string, token: string) => {
      assertIpcSender(event, 'meshcord:flood-claim');
      return current(event.sender).claim(key, fingerprint, token);
    },
  );
  ipcMain.handle(
    'meshcord:flood-finish',
    (event, token: string, outcome: Exclude<FloodOutcome, 'listening'>) => {
      assertIpcSender(event, 'meshcord:flood-finish');
      current(event.sender).finish(token, outcome);
    },
  );
}
