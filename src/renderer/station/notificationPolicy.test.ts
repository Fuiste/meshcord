import { expect, it } from 'vitest';

import type { StationEvent } from '../../shared/stationEvents';
import { notificationChanges } from './notificationPolicy';

it('keeps observer and replay events quiet and notifies for an unread earlier row heard locally', () => {
  const channel = {
    radio_id: 'radio',
    conversation_id: 'channel',
    name: 'public',
    channel_index: 0,
    active: true,
    unread_count: 1,
    last_message_id: 'latest',
    preview: 'latest',
    last_message_direction: 'inbound' as const,
  };
  const event = {
    kind: 'message.observed' as const,
    cursor: 's:4',
    radio_id: 'radio',
    conversation_id: 'channel',
    entity_id: 'earlier',
    replayed: false,
  };
  expect(notificationChanges([], [channel], [event]).notify).toEqual([]);
  const heard = { ...event, kind: 'message.heard' as const };
  expect(notificationChanges([channel], [channel], [heard]).notify).toEqual([
    { ...channel, last_message_id: 'earlier' },
  ]);
  expect(notificationChanges([channel], [channel], [{ ...heard, replayed: true }]).notify).toEqual(
    [],
  );
  expect(notificationChanges([channel], [{ ...channel, muted: true }], [heard]).notify).toEqual([]);
  expect(
    notificationChanges([channel], [channel], [{ ...heard, kind: 'message.updated' }]).notify,
  ).toEqual([]);
});

it('keeps an unmuted backlog quiet and notifies when the new committed message arrives', () => {
  const row = {
    radio_id: 'r',
    conversation_id: 'c',
    name: 'field',
    kind: 'channel' as const,
    channel_index: 1,
    active: true,
    last_message_id: 'live',
    preview: 'live',
    last_message_direction: 'inbound' as const,
    unread_count: 2,
  };
  const event: StationEvent = {
    kind: 'message.created',
    cursor: 's:2',
    radio_id: 'r',
    conversation_id: 'c',
    entity_id: 'backlog',
    replayed: true,
  };
  expect(notificationChanges([], [{ ...row, last_message_id: 'backlog' }], [event]).notify).toEqual(
    [],
  );
  expect(notificationChanges([], [row], [event]).notify).toEqual([]);
  const live = { ...event, cursor: 's:3', entity_id: 'live', replayed: false };
  expect(notificationChanges([row], [row], [live]).notify).toEqual([row]);
  expect(notificationChanges([], [{ ...row, muted: true }], [live]).notify).toEqual([]);
});
