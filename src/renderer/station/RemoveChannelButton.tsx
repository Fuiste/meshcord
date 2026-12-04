import { canRemoveChannel, type ChatChannelTarget } from './chatChannelSlot';
import { StationIcon } from './StationIcon';

export function RemoveChannelButton({
  channel,
  connected,
  busy,
  directory = false,
  onClick,
}: {
  channel: NonNullable<ChatChannelTarget['remove']>;
  connected: boolean;
  busy: boolean;
  directory?: boolean;
  onClick: () => void;
}) {
  if (!canRemoveChannel(channel)) return null;
  const label = directory ? 'remove ' + channel.name + ' from radio' : 'remove channel from radio';
  return (
    <button
      type="button"
      className="station-icon-button station-remove-channel-button"
      aria-label={label}
      aria-haspopup="dialog"
      title={connected ? label : 'connect this radio to remove the channel'}
      disabled={busy || !connected}
      onClick={onClick}
    >
      <StationIcon name="trash" />
    </button>
  );
}
