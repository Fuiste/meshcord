import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import type { StationChangePage } from '../../shared/stationEvents';

type Row = StationDesktopSnapshot['conversations'][number];
export interface NotificationPolicy {
  enabled: boolean;
  contents: boolean;
}
export const policyKey = (profile: string) => 'meshcord.station.notifications.' + profile;
export function notificationPolicy(profile: string): NotificationPolicy {
  const raw = localStorage.getItem(policyKey(profile));
  return { enabled: raw === 'hidden' || raw === 'preview', contents: raw === 'preview' };
}
export function notificationChanges(
  prior: readonly Row[],
  next: readonly Row[],
  changes: StationChangePage,
) {
  // A summary fetched during replay may already include the next live arrival.
  // Notify on its committed event when it arrives, even if the row looks unchanged.
  const live =
    changes === 'resync'
      ? new Set<string>()
      : changes.some((e) => e.kind !== 'checkpoint' && e.replayed !== undefined)
        ? new Set(
            changes.flatMap((e) =>
              e.kind === 'message.created' && e.replayed === false ? [e.entity_id] : [],
            ),
          )
        : undefined;
  const previous = new Map(prior.map((c) => [c.conversation_id, c]));
  const promoted = new Map<string, string>();
  if (changes !== 'resync') {
    for (const event of changes) {
      if (event.kind === 'message.heard' && !event.replayed && event.conversation_id)
        promoted.set(event.conversation_id, event.entity_id);
    }
  }
  const notify: Row[] = [],
    clear: string[] = [];
  for (const row of next) {
    const old = previous.get(row.conversation_id);
    if (row.muted || row.unread_count === 0) {
      if (old?.unread_count && !old.muted) clear.push(row.conversation_id);
      continue;
    }
    if (
      !row.last_message_imported &&
      row.last_message_direction === 'inbound' &&
      row.last_message_id &&
      (live
        ? live.has(row.last_message_id)
        : old?.last_message_id !== row.last_message_id &&
          row.unread_count > (old?.unread_count ?? 0))
    )
      notify.push(row);
    else if (promoted.has(row.conversation_id))
      notify.push({ ...row, last_message_id: promoted.get(row.conversation_id)! });
  }
  return { notify, clear };
}
