import { expect, it } from 'vitest';

import type { StationEvent } from '../../shared/stationEvents';
import { notificationChanges } from './notificationPolicy';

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
