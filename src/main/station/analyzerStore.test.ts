import { afterEach, expect, it } from 'vitest';

import type { AnalyzerObservation } from '../../shared/stationAnalyzer';
import { analyzerChannelFingerprint } from './analyzerChannelIdentity';
import { channelFrameId } from './channelFrameId';
import { openStationStore, type StationStore } from './store';

const radio = 'a3'.repeat(32),
  fp = analyzerChannelFingerprint('Public')!,
  now = 1_800_000_000_000;
const observation: AnalyzerObservation = {
  observation_id: 'packet-1',
  group_digest: 'ef'.repeat(32),
  sender: 'test sender',
  text: 'test message',
  timestamp: now - 3000,
  observed_at: now + 100,
  observers: ['ridge'],
};
const stores: StationStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
});
function fixture(file = ':memory:') {
  const store = openStationStore(file, { now: () => now });
  stores.push(store);
  const c = store.saveChannel({
    radio_id: radio,
    channel_index: 0,
    fingerprint: fp,
    name: 'Public',
  });
  const source = {
    source_id: 'sample',
    name: 'sample analyzer',
    base_url: 'https://example.invalid',
    radio_id: radio,
    enabled: true,
    bindings: [{ conversation_id: c.conversation_id, channel: 'Public' }],
  };
  store.saveAnalyzerSource(source, 'save');
  const batch = (rows: AnalyzerObservation[] = [observation], id = 'sample', rev = 1) => {
    store.analyzerBatch(id, c.conversation_id, rev, rows, now + 250, false);
  };
  const receive = (o = observation) =>
    store.receive({
      conversation_id: c.conversation_id,
      frame_id: channelFrameId(radio, fp, 0, o.timestamp / 1000, 0, o.sender + ': ' + o.text),
      group_digest: o.group_digest,
      sender: o.sender,
      text: o.text,
      timestamp: o.timestamp,
      observed_at: now + 500,
      reception: { hops: 1, snr_db: -2 },
    });
  return {
    store,
    id: c.conversation_id,
    source,
    batch,
    receive,
    history: () => store.history(c.conversation_id).messages,
  };
}

it('keeps one stable row through an unread non-tail promotion and replay', () => {
  const { store, id, batch, receive, history } = fixture();
  const cursor = store.snapshot().cursor;
  batch();
  batch();
  const shadow = history()[0];
  expect(shadow).toMatchObject({
    observed_at: null,
    observation: { local_heard: false, first_seen_at: now, unread: false },
  });
  expect(shadow.reception).toBeUndefined();
  expect(store.getConversation(id).unread_count).toBe(0);
  const other = receive({
    ...observation,
    text: 'other',
    group_digest: 'c3'.repeat(32),
    timestamp: now,
  });
  receive();
  receive();
  batch();
  expect(history().map((m) => m.message_id)).toEqual([other.message_id, shadow.message_id]);
  expect(store.getConversation(id).unread_count).toBe(2);
  expect(store.readMessage(shadow.message_id)).toMatchObject({
    observed_at: now + 500,
    observation: { local_heard: true, first_seen_at: now, unread: true },
    reception: { hops: 1, snr_db: -2 },
  });
  expect(
    store.search({ radio_id: radio, query: 'test message' }).messages[0].observation?.local_heard,
  ).toBe(true);
  store.read(id, shadow.message_id);
  expect(store.getConversation(id).unread_count).toBe(1);
  store.read(id, other.message_id);
  expect(store.getConversation(id).unread_count).toBe(0);
  const events = store
    .events(cursor)
    .events.filter((e) => e.entity_id === shadow.message_id)
    .map((e) => e.kind);
  expect(events).toEqual(['message.observed', 'message.heard']);
});

it.each([true, false])(
  'accepts a real raw receipt in either arrival order (radio first %s)',
  (radioFirst) => {
    const { store, batch, history, id, receive } = fixture();
    const sample = {
      digest: observation.group_digest,
      capture: '7b'.repeat(32),
      observedAt: now,
      hops: 2,
      rssi: -95,
      snr: -4,
      relay: true,
    };
    if (radioFirst) store.observeGroup(radio, sample);
    batch();
    if (!radioFirst) store.observeGroup(radio, sample);
    const first = history()[0];
    expect(first).toMatchObject({
      observation: { local_heard: true },
      reception: { snr_db: -4, rssi_dbm: -95, heard_count: 1 },
    });
    receive();
    expect(history().map((m) => m.message_id)).toEqual([first.message_id]);
    expect(store.getConversation(id).unread_count).toBe(1);
  },
);

it('retains the cursor, receipts and shadow read state on restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'mesh-analyzer-store-')),
    file = join(directory, 'station.sqlite');
  try {
    const { store, id, batch, history } = fixture(file);
    batch();
    const message = history()[0].message_id;
    store.read(id, message);
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const reopened = openStationStore(file, { now: () => now + 1000 });
    try {
      const binding = reopened.analyzerSources().sources[0].bindings[0];
      expect(binding).toMatchObject({ enabled_since: now, cursor: now + 250 });
      reopened.analyzerBatch('sample', id, 1, [observation], now + 500, false);
      reopened.receive({
        conversation_id: id,
        frame_id: channelFrameId(
          radio,
          fp,
          0,
          observation.timestamp / 1000,
          0,
          observation.sender + ': ' + observation.text,
        ),
        sender: observation.sender,
        text: observation.text,
        timestamp: observation.timestamp,
        observed_at: now + 1000,
      });
      expect(reopened.history(id).messages).toHaveLength(1);
      expect(reopened.readMessage(message).observation).toMatchObject({
        local_heard: true,
        unread: false,
        first_seen_at: now,
      });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

it('updates a previously viewed shadow silently and keeps both analyzer receipts', () => {
  const { store, source, batch, history, id, receive } = fixture();
  store.saveAnalyzerSource({ ...source, source_id: 'second', name: 'second' }, 'add2');
  batch();
  batch([{ ...observation, observers: ['ridge', 'valley'] }]);
  batch([observation], 'second');
  const row = history()[0];
  expect(row.observation?.sources.map((s) => s.observers)).toEqual([
    ['ridge', 'valley'],
    ['ridge'],
  ]);
  store.read(id, row.message_id);
  const cursor = store.snapshot().cursor;
  receive();
  expect(store.getConversation(id).unread_count).toBe(0);
  expect(store.events(cursor).events.map((e) => e.kind)).toContain('message.updated');
  expect(store.events(cursor).events.map((e) => e.kind)).not.toContain('message.heard');
  store.removeAnalyzerSource('sample', 'forget');
  expect(history()[0].observation?.sources.map((s) => s.name)).toEqual([
    'sample analyzer',
    'second',
  ]);
});

it('enriches a local or outbound packet without changing local receipts or unread totals', () => {
  const { store, id, batch, receive, history } = fixture();
  const received = receive();
  batch();
  expect(history()).toHaveLength(1);
  expect(history()[0]).toMatchObject({
    message_id: received.message_id,
    observation: { local_heard: true },
  });
  const { operation: outbound } = store.accept({
    kind: 'chat.send',
    command_id: 'post',
    radio_id: radio,
    conversation_id: id,
    text: 'copy',
  });
  const digest = 'ac'.repeat(32);
  store.bindRepeat(outbound.operation_id, digest);
  batch([
    {
      ...observation,
      text: 'copy',
      sender: 'sender',
      group_digest: digest,
      observation_id: 'packet-2',
    },
  ]);
  expect(history()).toHaveLength(2);
  expect(store.readMessage(outbound.message_id)).toMatchObject({
    direction: 'outbound',
    latest_attempt: { state: 'accepted' },
    observation: { local_heard: false },
  });
  expect(store.getConversation(id).unread_count).toBe(1);
});

it('rejects stale polling, invalid channel identity, and conflicting command replays', () => {
  const { store, id, source, batch, history } = fixture();
  store.saveAnalyzerSource(source, 'save');
  expect(store.analyzerSources().sources[0].revision).toBe(1);
  expect(() => store.saveAnalyzerSource({ ...source, enabled: false }, 'save')).toThrow(
    'different request',
  );
  expect(() =>
    store.saveAnalyzerSource(
      { ...source, bindings: [{ conversation_id: id, channel: '#other' }] },
      'bad',
    ),
  ).toThrow('matching public');
  store.removeAnalyzerSource('sample', 'remove');
  batch();
  store.saveAnalyzerSource(source, 'new');
  batch();
  expect(history()).toHaveLength(0);
  batch([{ ...observation, observed_at: now - 1 }], 'sample', 3);
  expect(history()).toHaveLength(0);
  batch([observation], 'sample', 3);
  expect(history()).toHaveLength(1);
  store.reconcileChannels(radio, [
    { radio_id: radio, channel_index: 0, fingerprint: 'other-key', name: 'Public' },
  ]);
  batch(
    [
      {
        ...observation,
        text: 'different',
        group_digest: 'bc'.repeat(32),
        observation_id: 'packet-3',
      },
    ],
    'sample',
    3,
  );
  expect(history()).toHaveLength(1);
});
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
