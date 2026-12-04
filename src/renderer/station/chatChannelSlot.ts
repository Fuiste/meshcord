import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import type { RadioSettings } from '../../shared/stationSettings';

export interface ChatChannelTarget {
  radio: string;
  radioName: string;
  remove?: Pick<
    StationDesktopSnapshot['conversations'][number],
    'radio_id' | 'kind' | 'active' | 'name' | 'channel_index' | 'fingerprint'
  >;
}

export function canRemoveChannel(channel: NonNullable<ChatChannelTarget['remove']>) {
  return (
    channel.kind !== 'direct' &&
    channel.active &&
    (channel.channel_index ?? 0) > 0 &&
    !!channel.fingerprint
  );
}

export function writableChannelSlot(
  settings: Pick<RadioSettings, 'radio_id' | 'channel_capacity' | 'channels'>,
  target: ChatChannelTarget,
) {
  if (settings.radio_id !== target.radio) return;
  const channel = target.remove;
  if (channel) {
    if (channel.radio_id !== target.radio || !canRemoveChannel(channel)) return;
    return settings.channels.find(
      (entry) =>
        entry.slot === channel.channel_index &&
        entry.fingerprint === channel.fingerprint &&
        entry.name === channel.name,
    );
  }
  const occupied = new Set(settings.channels.map((entry) => entry.slot));
  for (let slot = 1; slot < settings.channel_capacity; slot++)
    if (!occupied.has(slot)) return { slot, revision: 'empty' };
}
