import type { StationDesktopSnapshot } from '../../shared/stationDesktop';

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
export function notificationChanges(prior: readonly Row[], next: readonly Row[]) {
  const previous = new Map(prior.map((c) => [c.conversation_id, c]));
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
      old?.last_message_id !== row.last_message_id &&
      row.unread_count > (old?.unread_count ?? 0)
    )
      notify.push(row);
  }
  return { notify, clear };
}
