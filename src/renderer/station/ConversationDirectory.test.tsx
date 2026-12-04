import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import { ConversationDirectory } from './ConversationDirectory';

it('offers channel setup for an empty connected radio and keeps history-only radios read-only', () => {
  const add = vi.fn();
  const snapshot: StationDesktopSnapshot = {
    api_version: 1,
    cursor: '0',
    next: null,
    devices: [],
    radios: [{ radio_id: 'first', device_id: 'usb', name: 'base' }],
    conversations: [
      {
        conversation_id: 'archive',
        radio_id: 'other',
        name: 'archive',
        active: false,
        channel_index: 1,
        preview: null,
        last_message_id: null,
        unread_count: 0,
      },
    ],
  };
  render(
    <ConversationDirectory
      profile="fixture"
      snapshot={snapshot}
      rows={snapshot.conversations}
      open={vi.fn()}
      busy={false}
      run={vi.fn()}
      openRadios={vi.fn()}
      openBoards={vi.fn()}
      addChannel={add}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'add channel on base' }));
  expect(add).toHaveBeenCalledWith('first');
  expect(screen.getByRole('button', { name: 'add channel on other' })).toBeDisabled();
});
