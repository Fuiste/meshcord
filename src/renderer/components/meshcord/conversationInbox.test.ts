import { AtomRegistry } from 'effect/reactivity';
import { describe, expect, it } from 'vitest';

import { createBoardClient } from '@/renderer/lib/cascadiaBoard';

import { boardUnreadCount, inboxRows } from './conversationInbox';

describe('conversation inbox', () => {
  it('keeps pinned order, the current view, and archived traffic visible until it is read', () => {
    const items = [2, 5, 7, 11].map((id) => ({ id, label: String(id) }));
    const order = ['11', '7', '5', '2'];
    const rows = (count: number, show: boolean) =>
      inboxRows(items, order, 'ch', new Map([[5, count]]), 2, ['ch:7'], ['ch:5', 'ch:2'], show).map(
        ({ id }) => id,
      );
    expect(rows(0, false)).toEqual([7, 11, 2]);
    expect(rows(1, false)).toEqual([7, 11, 5, 2]);
    expect(rows(0, true)).toEqual([7, 11, 5, 2]);
  });

  it('updates Effect subscribers from a board client and restores its counts on reopening', async () => {
    const storage = new Map<string, string>();
    let frame = '';
    const open = () =>
      createBoardClient({
        identityId: 'radio-a',
        sendDm: (text) => {
          frame = text;
          return Promise.resolve();
        },
        storage: {
          getItem: (key) => storage.get(key) ?? null,
          setItem: (key, value) => {
            storage.set(key, value);
          },
          removeItem: (key) => {
            storage.delete(key);
          },
        },
      });
    const client = open();
    const registry = AtomRegistry.make();
    try {
      const counts = boardUnreadCount(client);
      const unmount = registry.mount(counts);
      expect(registry.get(counts)).toBe(0);
      for (const replies of [0, 2, 2]) {
        const request = client.refresh('discussion');
        const payload = Buffer.from(
          JSON.stringify(['list', null, [['1', 'ridge', replies, '2026-11-24T10:00:00Z']]]),
        ).toString('base64url');
        client.accept('cc1 ' + frame.split(' ')[1] + ' 1/1 ' + payload);
        await request;
        expect(registry.get(counts)).toBe(replies);
      }
      unmount();
      expect(registry.get(boardUnreadCount(open()))).toBe(2);
    } finally {
      registry.dispose();
    }
  });
});
