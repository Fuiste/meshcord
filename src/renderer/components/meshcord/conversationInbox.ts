import { useAtomValue } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';
import { useMemo } from 'react';

import type { BoardClient } from '@/renderer/lib/cascadiaBoard';
import { type BoardHost, boardStorageScope } from '@/renderer/lib/cascadiaBoardHosts';
import { getBoardClient } from '@/renderer/lib/cascadiaBoardTransport';
import { filterArchived, orderPinnedFirst } from '@/renderer/lib/conversationPinStorage';

export const boardUnreadCount = Atom.family(
  (client: Pick<BoardClient, 'getSnapshot' | 'subscribe'>) =>
    Atom.make((get) => {
      const read = () =>
        Object.values(client.getSnapshot().unreadPosts ?? {}).reduce<number>(
          (total, count) => total + (count ?? 0),
          0,
        );
      get.addFinalizer(
        client.subscribe(() => {
          get.setSelf(read());
        }),
      );
      return read();
    }),
);

/** Board cache publication also updates this view while its panel is closed. No polling or RF. */
export function useBoardUnread(identity: string | null, hosts: readonly BoardHost[]) {
  const scope = identity ? boardStorageScope(identity) : null;
  const counts = useMemo(() => {
    const clients =
      identity && scope
        ? hosts
            .filter((host) => host.adapterId === 'cc1')
            .map((host) => ({
              key: host.publicKey,
              atom: boardUnreadCount(getBoardClient(identity, host)),
            }))
        : [];
    return Atom.make((get) => new Map(clients.map(({ key, atom }) => [key, get(atom)])));
  }, [hosts, identity, scope]);
  return useAtomValue(counts);
}

export interface InboxRow {
  id: number;
  label: string;
  unread: number;
  current: boolean;
}

/** Same visible order, pin precedence and archive exceptions as the conversation toolbar. */
export function inboxRows(
  items: readonly { id: number; label: string }[],
  order: readonly string[],
  kind: 'ch' | 'dm',
  unread: ReadonlyMap<number, number>,
  current: number | null,
  pinned: readonly string[],
  archived: readonly string[],
  showArchived: boolean,
) {
  const rows = new Map(
    items.map((item) => [
      String(item.id),
      {
        ...item,
        unread: unread.get(item.id) ?? 0,
        current: item.id === current,
      },
    ]),
  );
  const key = (row: InboxRow) => `${kind}:${row.id}`;
  return filterArchived(
    orderPinnedFirst(
      order.flatMap((id) => rows.get(id) ?? []),
      key,
      pinned,
    ),
    key,
    archived,
    {
      showArchived,
      keep: (viewKey) => {
        const row = rows.get(viewKey.slice(3));
        return !!row && (row.current || row.unread > 0);
      },
    },
  );
}
