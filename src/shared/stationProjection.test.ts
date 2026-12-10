import { expect, it, vi } from 'vitest';

import type { StationSnapshot } from './stationChatWire';
import type { StationEvent } from './stationEvents';
import { projectStationChanges, snapshotAfterPage } from './stationProjection';

const row = (id: string, seq: number) => ({
  radio_id: 'r',
  conversation_id: id,
  name: id,
  kind: 'channel' as const,
  active: true,
  channel_index: 1,
  last_message_id: null,
  preview: null,
  last_sequence: seq,
  unread_count: 1,
});
const prior: StationSnapshot = {
  api_version: 1,
  cursor: 's:1',
  next: 'page',
  radios: [],
  devices: [],
  conversations: [row('a', 4), row('b', 1)],
  unread_groups: [{ radio_id: 'r', group_name: 'channels', unread_count: 7 }],
};
const event: StationEvent = {
  cursor: 's:2',
  kind: 'message.created',
  conversation_id: 'b',
  radio_id: 'r',
  entity_id: 'm',
};
it('reads each changed row once and keeps page order, unread totals and cursor together', async () => {
  const read = vi.fn(() => Promise.resolve({ ...row('b', 5), unread_count: 2 }));
  const result = await projectStationChanges(prior, [event, { ...event, cursor: 's:3' }], read);
  expect(read.mock.calls).toHaveLength(1);
  expect(result).toMatchObject({
    cursor: 's:3',
    next: 'page',
    conversations: [{ conversation_id: 'b' }, { conversation_id: 'a' }],
    unread_groups: [{ unread_count: 8 }],
  });
  const muted = await projectStationChanges(result!, [event], () =>
    Promise.resolve({
      ...row('b', 5),
      muted: true,
    }),
  );
  expect(muted?.unread_groups?.[0].unread_count).toBe(6);
  expect(prior.unread_groups?.[0].unread_count).toBe(7);
});
it('obtains a fresh snapshot for a new conversation, an expired cursor or a legacy row', async () => {
  const read = vi.fn(() => Promise.resolve({ ...row('b', 1), last_sequence: undefined }));
  expect(
    await projectStationChanges(prior, [{ ...event, conversation_id: 'new' }], read),
  ).toBeNull();
  expect(await projectStationChanges(prior, 'resync', read)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(await projectStationChanges(prior, [event], read)).toBeNull();
});

it('retains the delivered cursor across a view refresh and still applies the queued live arrival once', async () => {
  const liveRow = { ...row('b', 5), last_message_id: 'live', unread_count: 2 };
  const fresh = {
    ...prior,
    cursor: 's:3',
    conversations: [liveRow],
    unread_groups: [{ radio_id: 'r', group_name: 'channels' as const, unread_count: 8 }],
  };
  const snapshot = snapshotAfterPage(prior, fresh, [
    { ...event, kind: 'station.updated', replayed: true },
  ]);
  expect(snapshot.cursor).toBe('s:2');
  const projected = await projectStationChanges(
    snapshot,
    [{ ...event, cursor: 's:3', entity_id: 'live', replayed: false }],
    () => Promise.resolve(liveRow),
  );
  expect(projected).toEqual(fresh);
  expect(snapshotAfterPage(prior, fresh, 'resync')).toBe(fresh);
  const restarted = { ...fresh, session_id: 'another-process' };
  expect(snapshotAfterPage(prior, restarted, [event])).toBe(restarted);
});
