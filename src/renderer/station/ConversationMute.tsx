import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import { StationIcon } from './StationIcon';
import type { RunCommand } from './StationWorkspace';

export function ConversationMute({
  conversation,
  directory = false,
  disabled,
  run,
}: {
  conversation: StationDesktopSnapshot['conversations'][number];
  directory?: boolean;
  disabled: boolean;
  run: RunCommand;
}) {
  const label =
    (conversation.muted ? 'unmute ' : 'mute ') + (directory ? conversation.name : 'conversation');
  return (
    <button
      type="button"
      className={'station-icon-button' + (directory ? ' station-directory-mute' : '')}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={!!conversation.muted}
      onClick={() => {
        void run({
          kind: 'chat.mute',
          radio_id: conversation.radio_id,
          conversation_id: conversation.conversation_id,
          muted: !conversation.muted,
        });
      }}
    >
      <StationIcon name={conversation.muted ? 'mute' : 'bell'} />
    </button>
  );
}
