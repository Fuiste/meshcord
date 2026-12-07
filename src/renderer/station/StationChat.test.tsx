import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import { StationChat } from './StationChat';
import type { ChatRow } from './stationMessageWire';

const received = new Date(2026, 11, 5, 10).getTime();
const future = new Date(2082, 11, 2, 13).getTime();
const earlier = new Date(2026, 11, 2, 9).getTime();
const inbound: ChatRow = {
  direction: 'inbound',
  conversation_id: 'public',
  message_id: 'first',
  sender: 'lookout',
  text: 'first received',
  timestamp: future,
  observed_at: received,
  latest_attempt: null,
};

function openChat(messages: ChatRow[]) {
  const run = vi.fn().mockResolvedValue(true);
  const api = {
    history: vi.fn().mockResolvedValue({ messages, next: null }),
  } as unknown as StationDesktopApi;
  render(
    <StationChat
      api={api}
      profile="timeline-fixture"
      conversation={{
        conversation_id: 'public',
        radio_id: 'radio',
        channel_index: 0,
        name: 'Public',
        active: true,
        preview: null,
        last_message_id: messages[0].message_id,
        unread_count: 0,
      }}
      radio="base"
      cursor="1"
      disabled={false}
      stationOffline={false}
      run={run}
      back={vi.fn()}
      removeChannel={vi.fn()}
      searchHit={null}
      visible
    />,
  );
  return run;
}

it('keeps a legacy message visible when its timestamp exceeds the calendar range', async () => {
  openChat([{ ...inbound, timestamp: Number.MAX_SAFE_INTEGER, observed_at: null }]);
  const row = await screen.findByRole('article');
  expect(row).toHaveTextContent('first received');
  expect(row.querySelector('time, .station-date')).toBeNull();
});

it('uses receipt time for day dividers and grouping, keeping the sender clock in details', async () => {
  openChat([
    {
      ...inbound,
      message_id: 'own',
      direction: 'outbound',
      text: 'latest send',
      timestamp: received + 120000,
      observed_at: received + 120000,
    },
    { ...inbound, message_id: 'unknown', text: 'missing receipt', observed_at: null },
    {
      ...inbound,
      message_id: 'second',
      text: 'second received',
      timestamp: earlier,
      observed_at: received + 60000,
    },
    inbound,
  ]);
  const [first, second, unknown, own] = await screen.findAllByRole('article');
  expect(first.querySelector('time')).toHaveAttribute('datetime', new Date(received).toISOString());
  expect(first.querySelector('.station-date')).toBeVisible();
  expect(second).toHaveAttribute('data-grouped', 'true');
  expect(unknown).toHaveAttribute('data-grouped', 'false');
  expect(unknown.querySelector('time')).toHaveTextContent(/^sent /);
  expect(unknown.querySelector('time')).toHaveAttribute(
    'title',
    'sender time · ' + new Date(future).toLocaleString(),
  );
  expect(own).toHaveTextContent('latest send');
  expect(
    screen.getByRole('region', { name: 'message history' }).querySelectorAll('.station-date'),
  ).toHaveLength(1);
  fireEvent.click(within(first).getByRole('button', { name: 'message details' }));
  const inspector = within(screen.getByRole('complementary', { name: 'message inspector' }));
  expect(inspector.getByText(new Date(future).toLocaleString())).toBeVisible();
  expect(inspector.getByText(new Date(received).toLocaleString())).toBeVisible();
});

it('follows a successful send even when the newest page was already rendered', async () => {
  const run = openChat([inbound]);
  await screen.findByText('first received');
  const transcript = screen.getByRole('region', { name: 'message history' });
  Object.defineProperties(transcript, {
    scrollHeight: { value: 900 },
    clientHeight: { value: 300 },
  });
  transcript.scrollTop = 50;
  fireEvent.scroll(transcript);
  const composer = screen.getByRole('textbox', { name: 'message Public' });
  fireEvent.change(composer, { target: { value: 'on my way' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  await waitFor(() => expect(composer).toHaveValue(''));
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'chat.send', text: 'on my way' }),
  );
  expect(transcript.scrollTop).toBe(transcript.scrollHeight);
});
