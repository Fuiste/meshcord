import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import * as reactionWire from '../../shared/meshcoreOpenReactionWire';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { StationChat } from './StationChat';
import { type ChatRow, reactionText } from './stationMessageWire';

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

it('keeps the reply draft and inspector when a shadow gains a local receipt', async () => {
  const source = {
    source_id: 'remote',
    name: 'regional analyzer',
    observed_at: received,
    observers: ['north observer'],
  };
  const shadow: ChatRow = {
    ...inbound,
    text: 'heard near the pass',
    observed_at: null,
    observation: { local_heard: false, sources: [source], first_seen_at: received },
  };
  const history = vi.fn().mockResolvedValue({ messages: [shadow], next: null });
  const api = { history } as unknown as StationDesktopApi;
  const props = {
    api,
    profile: 'shadow-fixture',
    conversation: {
      conversation_id: 'public',
      radio_id: 'radio',
      channel_index: 0,
      name: 'Public',
      active: true,
      preview: null,
      last_message_id: shadow.message_id,
      unread_count: 0,
    },
    radio: 'base',
    disabled: false,
    stationOffline: false,
    run: vi.fn().mockResolvedValue(true),
    back: vi.fn(),
    removeChannel: vi.fn(),
    searchHit: null,
    visible: true,
  };
  const view = render(<StationChat {...props} cursor="1" />);
  const chip = await screen.findByRole('button', { name: 'analyzer only · message details' });
  fireEvent.click(chip);
  const article = screen.getByRole('article');
  fireEvent.focus(article);
  expect(screen.getByRole('button', { name: 'send signal acknowledgement' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'reply to message' }));
  const draft = screen.getByRole('textbox', { name: 'message Public' });
  fireEvent.change(draft, { target: { value: 'copy from here' } });
  expect(screen.getByText('no local receipt')).toBeVisible();
  history.mockResolvedValue({
    messages: [
      {
        ...shadow,
        observed_at: received + 2000,
        reception: { hops: 2 },
        observation: { ...shadow.observation, local_heard: true },
      },
    ],
    next: null,
  });
  view.rerender(<StationChat {...props} cursor="2" />);
  await screen.findByText('heard locally');
  expect(screen.getByRole('article')).toBe(article);
  expect(screen.queryByRole('button', { name: 'analyzer only · message details' })).toBeNull();
  expect(screen.getByText('regional analyzer')).toBeVisible();
  expect(draft).toHaveValue('copy from here');
  expect(screen.getByRole('button', { name: 'cancel reply' })).toBeVisible();
  expect(props.run).not.toHaveBeenCalled();
});

it('keeps a legacy message visible when its timestamp exceeds the calendar range', async () => {
  openChat([{ ...inbound, timestamp: Number.MAX_SAFE_INTEGER, observed_at: null }]);
  const row = await screen.findByRole('article');
  expect(row).toHaveTextContent('first received');
  expect(row.querySelector('time, .station-date')).toBeNull();
});

it('skips reaction hashing when a transcript contains only ordinary messages', async () => {
  const hash = vi.spyOn(reactionWire, 'computeMeshcoreOpenReactionHash');
  try {
    openChat(Array.from({ length: 60 }, (_, index) => ({ ...inbound, message_id: String(index) })));
    await screen.findAllByRole('article');
    expect(hash).not.toHaveBeenCalled();
  } finally {
    hash.mockRestore();
  }
});

it('keeps a reaction attached to its sender and reuses the index while composing', async () => {
  const text = reactionText(inbound, inbound.sender, false, '👍');
  const hash = vi.spyOn(reactionWire, 'computeMeshcoreOpenReactionHash');
  try {
    openChat([{ ...inbound, message_id: 'reaction', text }, inbound]);
    expect(await screen.findByText('reacted to lookout · first received')).toBeVisible();
    expect(hash).toHaveBeenCalledTimes(1);
    const composer = screen.getByRole('textbox', { name: 'message Public' });
    fireEvent.change(composer, { target: { value: 'typing a draft' } });
    fireEvent.change(composer, { target: { value: '' } });
    expect(hash).toHaveBeenCalledTimes(1);
  } finally {
    hash.mockRestore();
  }
});

it('mounts the message toolbar on pointer or keyboard interest', async () => {
  openChat(
    Array.from({ length: 60 }, (_, index) => ({
      ...inbound,
      message_id: 'message-' + String(index),
    })),
  );
  const rows = await screen.findAllByRole('article');
  expect(rows).toHaveLength(60);
  const transcript = screen.getByRole('region', { name: 'message history' });
  expect(transcript.querySelectorAll('.station-message-actions button')).toHaveLength(0);
  fireEvent.pointerEnter(rows[0]);
  expect(within(rows[0]).getByRole('button', { name: 'copy message' })).toBeVisible();
  expect(transcript.querySelectorAll('.station-message-actions button')).toHaveLength(5);
  expect(rows[1]).toHaveAttribute('tabindex', '0');
  fireEvent.focus(rows[1]);
  expect(within(rows[1]).getByRole('button', { name: 'react to message' })).toBeVisible();
  expect(transcript.querySelectorAll('.station-message-actions button')).toHaveLength(10);
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'reply to message' }));
  expect(screen.getByText('replying to lookout')).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'message Public' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'cancel reply' }));
});

it('shows the actions immediately on a device without hover', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(hover: none)' }));
  try {
    openChat([inbound]);
    const row = await screen.findByRole('article');
    expect(within(row).getByRole('button', { name: 'message details' })).toBeVisible();
    expect(row).not.toHaveAttribute('tabindex');
  } finally {
    vi.unstubAllGlobals();
  }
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
  fireEvent.focus(first);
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
