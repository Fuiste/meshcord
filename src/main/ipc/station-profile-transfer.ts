import { open, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

import { Schema } from 'effect';
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';

import { ProfileApply, ProfileImportResult, ProfilePreview } from '../../shared/stationMigration';
import { archiveBytes, archiveIndex } from '../station/archiveClient';
import { stationQuery } from '../station/clientApi';
import { stationRuntime } from '../station/desktopClient';
import { stationDirectory } from '../station/profile';
import { downloadProfile, previewProfile } from '../station/profileTransferClient';
import { profileWorker } from '../station/profileTransferFiles';

const exportReport = Schema.Struct({
  bytes: Schema.Int,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
async function transferFile(
  window: BrowserWindow,
  profile: string,
  action: 'preview' | 'export',
  path: string,
) {
  const { node, entry } = stationRuntime();
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };
  window.once('closed', cancel);
  try {
    const directory = stationDirectory(profile);
    const worker = profileWorker(node, entry);
    const station = await stationQuery<{ capabilities?: string[] }>(
      directory,
      '/v1/snapshot?limit=1',
      { signal: controller.signal },
    );
    if (!station.capabilities?.includes('profile.stream.v1')) {
      return action === 'preview'
        ? await worker('preview', path, directory, controller.signal)
        : await worker('export', directory, path, controller.signal);
    }
    return action === 'preview'
      ? await previewProfile(directory, path, worker, controller.signal)
      : await downloadProfile(directory, path, controller.signal);
  } finally {
    window.off('closed', cancel);
  }
}

export function registerStationTransfers(guard: (event: IpcMainInvokeEvent) => void) {
  let transferBusy = false;
  const previews = new WeakMap<
    Electron.WebContents,
    { profile: string; capture_id: string; digest: string }
  >();
  const exclusive = async <A>(work: () => Promise<A>): Promise<A> => {
    if (transferBusy) throw new Error('another profile transfer is in progress');
    transferBusy = true;
    try {
      return await work();
    } finally {
      transferBusy = false;
    }
  };
  function windowFor(event: IpcMainInvokeEvent) {
    guard(event);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('station window has closed');
    return window;
  }
  ipcMain.handle('station:choose-import', (event, profile: string) => {
    const window = windowFor(event);
    stationDirectory(profile);
    return exclusive(async () => {
      const result = await dialog.showOpenDialog(window, {
        properties: ['openDirectory'],
        title: 'choose the closed source profile',
      });
      if (result.canceled || !result.filePaths[0]) return null;
      const preview = Schema.decodeUnknownSync(ProfilePreview)(
        await transferFile(window, profile, 'preview', result.filePaths[0]),
      );
      previews.set(event.sender, {
        profile,
        capture_id: preview.capture_id,
        digest: preview.digest,
      });
      return preview;
    });
  });
  ipcMain.handle(
    'station:apply-import',
    (event, profile: string, id: string, capture: string, digest: string) => {
      guard(event);
      const cmd = Schema.decodeUnknownSync(ProfileApply)({
        kind: 'profile.apply',
        command_id: id,
        capture_id: capture,
        digest,
      });
      const chosen = previews.get(event.sender);
      if (
        chosen?.profile !== profile ||
        chosen.capture_id !== cmd.capture_id ||
        chosen.digest !== cmd.digest
      )
        throw new Error('review this capture before applying it');
      return exclusive(async () => {
        const receipt = Schema.decodeUnknownSync(ProfileImportResult)(
          await stationQuery(stationDirectory(profile), '/v1/commands', {
            method: 'POST',
            body: JSON.stringify(cmd),
          }),
        );
        return receipt;
      });
    },
  );
  ipcMain.handle('station:export-profile', (event, profile: string) => {
    const window = windowFor(event);
    stationDirectory(profile);
    return exclusive(async () => {
      const result = await dialog.showSaveDialog(window, {
        title: 'export station profile',
        defaultPath: 'meshcord-' + profile + '.sqlite',
      });
      if (result.canceled || !result.filePath) return null;
      return Schema.decodeUnknownSync(exportReport)(
        await transferFile(window, profile, 'export', result.filePath),
      );
    });
  });
  ipcMain.handle(
    'station:save-archive-record',
    (event, profile: string, collection: 'records' | 'conflicts', seq: number) => {
      const window = windowFor(event);
      const dir = stationDirectory(profile);
      if (!['records', 'conflicts'].includes(collection) || !Number.isSafeInteger(seq) || seq < 1)
        throw new Error('invalid archive record');
      return exclusive(async () => {
        const choice = await dialog.showSaveDialog(window, {
          title: 'save archived record',
          defaultPath: 'archive-' + String(seq) + '.json',
        });
        if (choice.canceled || !choice.filePath) return;
        const controller = new AbortController();
        const cancel = () => {
          controller.abort();
        };
        window.once('closed', cancel);
        try {
          const output = await open(choice.filePath, 'wx', 0o600);
          try {
            await pipeline(
              archiveBytes(
                (path) => stationQuery(dir, path, { signal: controller.signal }),
                collection,
                seq,
              ),
              output.createWriteStream(),
              { signal: controller.signal },
            );
          } catch (cause) {
            // catch-no-log-ok Drop only the partial file created by this operation.
            await output.close();
            await unlink(choice.filePath);
            throw cause;
          }
        } finally {
          window.off('closed', cancel);
        }
      });
    },
  );
  ipcMain.handle('station:archive', (event, profile: string, kind: string, after?: number) => {
    guard(event);
    if (
      typeof kind !== 'string' ||
      !/^[a-z_]{1,48}$/.test(kind) ||
      (after !== undefined && (!Number.isSafeInteger(after) || after < 0))
    )
      throw new Error('invalid archive page');
    const params = new URLSearchParams({ kind, limit: '50' });
    if (after !== undefined) params.set('after', String(after));
    const dir = stationDirectory(profile);
    return archiveIndex((path) => stationQuery(dir, path), params);
  });
}
