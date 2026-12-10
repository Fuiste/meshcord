import type { StationSnapshot } from './stationChatWire';
import type { StationChangePage } from './stationEvents';

type Row = StationSnapshot['conversations'][number];
export const conversationGroup = (row: Row) =>
  row.kind === 'direct' ? (row.peer_type === 3 ? 'rooms' : 'direct') : 'channels';

/** A view refresh can already contain later arrivals that this stream still needs to deliver. */
export function snapshotAfterPage(
  prior: StationSnapshot,
  snapshot: StationSnapshot,
  page: StationChangePage,
): StationSnapshot {
  if (page === 'resync' || prior.session_id !== snapshot.session_id) return snapshot;
  const cursor = page.at(-1)?.cursor ?? prior.cursor;
  return cursor === snapshot.cursor ? snapshot : { ...snapshot, cursor };
}

/** Return null when an event changes station-wide state or crosses the loaded page boundary. */
export async function projectStationChanges(
  prior: StationSnapshot,
  changes: StationChangePage,
  read: (id: string) => Promise<Row>,
): Promise<StationSnapshot | null> {
  if (changes === 'resync') return null;
  const cursor = changes.at(-1)?.cursor ?? prior.cursor;
  const ids = new Set<string>();
  for (const change of changes) {
    if (change.kind === 'checkpoint') continue;
    if (
      !change.conversation_id ||
      ![
        'message.created',
        'message.observed',
        'message.updated',
        'message.heard',
        'conversation.updated',
        'operation.updated',
        'media.updated',
      ].includes(change.kind) ||
      !prior.conversations.some((row) => row.conversation_id === change.conversation_id)
    )
      return null;
    ids.add(change.conversation_id);
  }
  if (!ids.size) return cursor === prior.cursor ? prior : { ...prior, cursor };
  const rows = await Promise.all(Array.from(ids, read));
  const replacements = new Map(rows.map((row) => [row.conversation_id, row]));
  if ([...ids].some((id) => !replacements.has(id))) return null;
  const groups = prior.unread_groups?.map((g) => ({ ...g }));
  const conversations = prior.conversations.map((old) => {
    const row = replacements.get(old.conversation_id);
    if (!row) return old;
    if (groups) {
      for (const [entry, sign] of [
        [old, -1],
        [row, 1],
      ] as const) {
        if (entry.muted || !entry.unread_count) continue;
        const group_name = conversationGroup(entry);
        const found = groups.find(
          (g) => g.radio_id === entry.radio_id && g.group_name === group_name,
        );
        if (found) found.unread_count += sign * entry.unread_count;
        else
          groups.push({
            group_name,
            radio_id: entry.radio_id,
            unread_count: sign * entry.unread_count,
          });
      }
    }
    return row;
  });
  // Earlier v1 stations omit the sort key. Let their snapshot supply the authoritative order.
  if (conversations.some((row) => row.last_sequence === undefined)) return null;
  conversations.sort(
    (a, b) =>
      b.last_sequence! - a.last_sequence! ||
      (a.conversation_id < b.conversation_id
        ? -1
        : Number(a.conversation_id !== b.conversation_id)),
  );
  return {
    ...prior,
    cursor,
    conversations,
    unread_groups: groups?.filter((g) => g.unread_count > 0),
  };
}
