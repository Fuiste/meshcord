import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import { ConversationDirectory } from './ConversationDirectory';

type Row = StationDesktopSnapshot['conversations'][number];

function renderDirectory(rows: Row[], selected?: string) {
  const manageChannel = vi.fn();
  const open = vi.fn();
  const run = vi.fn();
  const snapshot: StationDesktopSnapshot = {
    api_version: 1,
    cursor: '0',
    next: null,
    devices: [],
    radios: [{ radio_id: 'first', device_id: 'usb', name: 'base' }],
    conversations: rows,
  };
  render(
    <ConversationDirectory
      profile="fixture"
      snapshot={snapshot}
      rows={snapshot.conversations}
      selected={selected}
      open={open}
      busy={false}
      run={run}
      openRadios={vi.fn()}
      openBoards={vi.fn()}
      manageChannel={manageChannel}
    />,
  );
  return { manageChannel, open, run };
}

const channel: Row = {
  conversation_id: 'summit',
  radio_id: 'first',
  name: '#summit',
  active: true,
  kind: 'channel',
  channel_index: 1,
  fingerprint: 'summit-key-hash',
  preview: null,
  last_message_id: null,
  unread_count: 3,
};

it('offers channel setup for an empty connected radio and keeps history-only radios read-only', () => {
  const { manageChannel } = renderDirectory([{ ...channel, radio_id: 'other', active: false }]);
  fireEvent.click(screen.getByRole('button', { name: 'add channel on base' }));
  expect(manageChannel).toHaveBeenCalledWith('first');
  expect(screen.getByRole('button', { name: 'add channel on other' })).toBeDisabled();
});

it('opens removal for the clicked channel without navigating or changing its unread state', () => {
  const other = { ...channel, conversation_id: 'elsewhere', name: '#elsewhere', channel_index: 2 };
  const { manageChannel, open, run } = renderDirectory([other, channel], other.conversation_id);
  const remove = screen.getByRole('button', { name: 'remove #summit from radio' });
  expect(remove).toHaveAttribute('aria-haspopup', 'dialog');
  fireEvent.click(remove);
  expect(manageChannel).toHaveBeenCalledExactlyOnceWith(channel.radio_id, channel);
  expect(open).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '#summit, 3 unread' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'mute #summit' })).toBeEnabled();
});

it('only offers removal for active keyed channel slots and requires their own radio to be connected', () => {
  const rows: Row[] = [
    { ...channel, conversation_id: 'public', name: 'Public', channel_index: 0 },
    { ...channel, conversation_id: 'imported', name: 'archive', active: false },
    { ...channel, conversation_id: 'unknown', name: 'unknown', fingerprint: null },
    { ...channel, conversation_id: 'dm', name: 'contact', kind: 'direct' },
    { ...channel, conversation_id: 'offline', name: '#offline', radio_id: 'other' },
  ];
  renderDirectory(rows);
  const buttons = screen.getAllByRole('button', { name: /^remove .* from radio$/u });
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toHaveAccessibleName('remove #offline from radio');
  expect(buttons[0]).toBeDisabled();
});
