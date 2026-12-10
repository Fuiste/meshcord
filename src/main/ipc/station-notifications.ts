import {
  BrowserWindow,
  ipcMain,
  type IpcMainInvokeEvent,
  Notification,
  type WebContents,
} from 'electron';

import { decode, getByteLength, isMECP, MAX_MESSAGE_BYTES } from '../../shared/mecp/engine';
import type { createDesktopClient } from '../station/desktopClient';
import { validProfileName } from '../station/profile';

export function registerStationNotifications(
  guard: (event: IpcMainInvokeEvent) => void,
  client: ReturnType<typeof createDesktopClient>,
) {
  const active = new Map<string, Notification>();
  const seen = new Map<string, string>();
  const pending = new Map<string, string>();
  const clear = (key: string) => {
    pending.delete(key);
    active.get(key)?.close();
    active.delete(key);
  };
  const watched = new WeakSet<WebContents>();
  ipcMain.handle(
    'station:notify',
    async (event, profile: string, id: string, message: string, contents: boolean) => {
      guard(event);
      if (
        !validProfileName(profile) ||
        typeof id !== 'string' ||
        !/^[-\w.:]{1,128}$/.test(id) ||
        typeof message !== 'string' ||
        !/^[-\w.:]{1,128}$/.test(message) ||
        typeof contents !== 'boolean'
      )
        throw new Error('invalid notification target');
      if (!Notification.isSupported()) return;
      const sender = event.sender;
      if (!watched.has(sender)) {
        watched.add(sender);
        sender.once('destroyed', () => {
          for (const key of [...pending.keys(), ...active.keys()]) clear(key);
          seen.clear();
        });
      }
      const key = profile + '/' + id;
      if (seen.get(key) === message || pending.get(key) === message) return;
      if (pending.size >= 32 && !pending.has(key)) return;
      pending.set(key, message);
      try {
        const row = await client.conversation(profile, id);
        if (row.muted || !row.unread_count) return;
        const latest = row.last_message_id === message;
        if (latest && (row.last_message_imported || row.last_message_direction !== 'inbound'))
          return;
        const eventRow = latest
          ? (await client.history(profile, id)).messages.find((m) => m.message_id === message)
          : await client.message(profile, message);
        if (!eventRow || pending.get(key) !== message || sender.isDestroyed()) return;
        if (
          eventRow.direction !== 'inbound' ||
          eventRow.observation?.local_heard === false ||
          eventRow.observation?.unread === false
        )
          return;
        if (
          !latest &&
          (eventRow.conversation_id !== id ||
            !eventRow.observation?.unread ||
            !eventRow.observation.local_heard)
        )
          return;
        if (isMECP(eventRow.text) && getByteLength(eventRow.text) <= MAX_MESSAGE_BYTES) {
          const report = decode(eventRow.text);
          if (report.valid && report.isDrill) return;
        }
        const clean = (value: string) => value.replace(/\p{Cc}/gu, ' ').slice(0, 180);
        const notice = new Notification({
          title: contents ? clean(row.name) : 'meshcord',
          body: contents
            ? clean(eventRow.text)
            : String(row.unread_count) +
              (row.unread_count === 1 ? ' unread message' : ' unread messages'),
          silent: true,
        });
        if (seen.size >= 512) seen.delete(seen.keys().next().value!);
        seen.set(key, message);
        if (active.size >= 32) clear(active.keys().next().value!);
        active.get(key)?.close();
        active.set(key, notice);
        notice.on('close', () => {
          if (active.get(key) === notice) active.delete(key);
        });
        notice.on('click', () => {
          if (sender.isDestroyed()) return;
          const window = BrowserWindow.fromWebContents(sender);
          if (window?.isMinimized()) window.restore();
          window?.show();
          window?.focus();
          sender.send('station:notification-target', profile, {
            ...eventRow,
            conversation_name: row.name,
          });
        });
        notice.show();
      } finally {
        if (pending.get(key) === message) pending.delete(key);
      }
    },
  );
  ipcMain.handle('station:clear-notifications', (event, profile: string, id?: string) => {
    guard(event);
    if (!validProfileName(profile)) throw new Error('invalid station profile');
    for (const key of [...active.keys(), ...pending.keys()])
      if (id ? key === profile + '/' + id : key.startsWith(profile + '/')) clear(key);
  });
}
