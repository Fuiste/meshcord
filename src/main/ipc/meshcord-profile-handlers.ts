import { Context, Data, Effect, Layer, ManagedRuntime, Option, Semaphore } from 'effect';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';

import type { MeshcordProfileResult } from '../../shared/meshcordProfile';
import { getDatabase } from '../database';
import { importMeshcordProfile } from '../meshcordProfileImport';
import { assertIpcSender } from '../validate-ipc-sender';

class ImportBusy extends Data.TaggedError('ImportBusy') {
  readonly message = 'a cascadia profile import is already in progress';
}

class Profiles extends Context.Service<
  Profiles,
  {
    readonly selectAndImport: (
      window: BrowserWindow,
    ) => Effect.Effect<MeshcordProfileResult, Error>;
  }
>()('meshcord/Profiles') {
  static readonly layer = Layer.effect(
    Profiles,
    Effect.gen(function* () {
      const admission = yield* Semaphore.make(1);
      const importSelected = Effect.fn('Profiles.importSelected')(function* (
        window: BrowserWindow,
      ) {
        const folder = yield* Effect.tryPromise(() =>
          dialog.showOpenDialog(window, {
            properties: ['openDirectory'],
            title: 'select your closed mesh client cascadia profile',
          }),
        );
        if (folder.canceled) return { cancelled: true, messages: 0, contacts: 0, boardEntries: [] };
        return yield* importMeshcordProfile(
          folder.filePaths[0],
          app.getPath('userData'),
          getDatabase(),
        );
      });
      const selectAndImport = Effect.fn('Profiles.selectAndImport')(function* (
        window: BrowserWindow,
      ) {
        const result = yield* admission.withPermitsIfAvailable(1)(importSelected(window));
        if (Option.isNone(result)) return yield* new ImportBusy();
        return result.value;
      });
      return Profiles.of({ selectAndImport });
    }),
  );
}

export function registerMeshcordProfileHandler() {
  const runtime = ManagedRuntime.make(Profiles.layer);
  app.once('will-quit', () => {
    void runtime.dispose();
  });
  ipcMain.handle('meshcord:importProfile', (event) => {
    assertIpcSender(event, 'meshcord:importProfile');
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('profile import window closed');
    return runtime.runPromise(Profiles.use((profiles) => profiles.selectAndImport(window)));
  });
}
