import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';

export type NodeIdentity = Pick<
  DesktopContact,
  'public_key' | 'name' | 'active' | 'type' | 'last_advert_seconds' | 'favorite' | 'conversation_id'
>;

const kinds = ['unknown', 'companion', 'repeater', 'room', 'sensor'];
export const nodeKind = (type: number) => kinds[type] ?? 'unknown';
export const nodeName = (node: NodeIdentity) => node.name || node.public_key.slice(0, 12);
export const nodeTime = (seconds: number) =>
  seconds > 0
    ? new Date(seconds * 1000).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'unreported';

export function nodeLocation(peer: DesktopContact) {
  const { latitude, longitude } = peer;
  if (latitude === null || longitude === null) return 'unreported';
  return (
    Math.abs(latitude).toFixed(3) +
    '° ' +
    (latitude < 0 ? 's' : 'n') +
    ', ' +
    Math.abs(longitude).toFixed(3) +
    '° ' +
    (longitude < 0 ? 'w' : 'e')
  );
}

export async function openNodeChat(
  api: StationDesktopApi,
  profile: string,
  radio: string,
  key: string,
  existing: string | null,
) {
  if (existing) return existing;
  await api.command(profile, {
    kind: 'chat.open_direct',
    command_id: crypto.randomUUID(),
    radio_id: radio,
    peer_key: key,
  });
  const page = await api.contacts(profile, radio, { search: key });
  const id = page.contacts.find((peer) => peer.public_key === key)?.conversation_id;
  if (!id) throw new Error('could not find the conversation for this contact');
  return id;
}
