import { expect, it } from 'vitest';

import { companionReception, importedReception } from './messageReception';
import { openStationStore } from './store';

it.each(['before', 'after'] as const)(
  'suppresses the outbound echo when a second message matches %s the reading',
  (order) => {
    const store = openStationStore(':memory:');
    try {
      const radio = 'ac'.repeat(32);
      const { conversation_id } = store.saveChannel({
        radio_id: radio,
        fingerprint: 'main',
        channel_index: 0,
        name: 'main',
      });
      const op = store.accept({
        kind: 'chat.send',
        command_id: 'tx',
        radio_id: radio,
        conversation_id,
        text: 'same',
      }).operation;
      store.claimHandoff(op.operation_id);
      store.bindRepeat(op.operation_id, 'same');
      const sample = {
        digest: 'same',
        capture: 'relay',
        observedAt: Date.now(),
        hops: 1,
        snr: 0,
        rssi: -90,
        relay: true,
      };
      if (order === 'after') {
        store.observeGroup(radio, sample);
        expect(store.operation(op.operation_id).state).toBe('heard');
      }
      store.receive({
        conversation_id,
        group_digest: 'same',
        frame_id: 'rx',
        sender: 'other',
        text: 'same',
        timestamp: sample.observedAt,
      });
      expect(store.observeGroup(radio, sample)).toBe(false);
      expect(store.hearRepeat(radio, 'same')).toBeNull();
      expect(store.operation(op.operation_id).state).toBe('incomplete');
      expect(store.history(conversation_id).messages.every((row) => !row.reception)).toBe(true);
    } finally {
      store.close();
    }
  },
);

it('withdraws attempt-specific evidence when a retry binds the same packet', () => {
  let now = Date.now();
  const store = openStationStore(':memory:', { now: () => now });
  try {
    const radio = 'ac'.repeat(32);
    const { conversation_id } = store.saveChannel({
      radio_id: radio,
      fingerprint: 'main',
      channel_index: 0,
      name: 'main',
    });
    const first = store.accept({
      kind: 'chat.send',
      command_id: 'tx',
      radio_id: radio,
      conversation_id,
      text: 'same',
    }).operation;
    store.claimHandoff(first.operation_id);
    store.bindRepeat(first.operation_id, 'same');
    store.transition(first.operation_id, 'listening');
    now += 120_000;
    store.transition(first.operation_id, 'quiet');
    const retry = store.accept({
      kind: 'chat.retry',
      command_id: 'retry',
      radio_id: radio,
      message_id: first.message_id,
      expected_attempt: 1,
    }).operation;
    store.claimHandoff(retry.operation_id);
    expect(store.hearRepeat(radio, 'same')?.state).toBe('heard');
    store.bindRepeat(retry.operation_id, 'same');
    expect(store.hearRepeat(radio, 'same')).toBeNull();
    expect(store.attempts(first.message_id).map((op) => op.state)).toEqual([
      'incomplete',
      'incomplete',
    ]);
  } finally {
    store.close();
  }
});

it('retains frame-specific radio evidence on history pages without inventing missing readings', () => {
  const store = openStationStore(':memory:');
  try {
    const channel = store.saveChannel({
      radio_id: 'ab'.repeat(32),
      fingerprint: 'f',
      name: 'field',
      channel_index: 1,
    });
    const frame = {
      conversation_id: channel.conversation_id,
      frame_id: 'a',
      sender: 'test',
      text: 'ack?',
      timestamp: 1000,
    };
    store.receive({ ...frame, reception: companionReception(255, 0) });
    store.receive({ ...frame, reception: companionReception(3, -2) });
    store.receive({ ...frame, frame_id: 'b', timestamp: 1001 });
    const [old, first] = store.history(channel.conversation_id).messages;
    expect(old).not.toHaveProperty('reception');
    expect(first).toMatchObject({ reception: { hops: 0, snr_db: 0 } });
    expect(importedReception({ received_via: 'mqtt', rx_hops: 3 })).toBeUndefined();
    expect(importedReception({ received_via: 'rf', rx_hops: null })).toEqual({});
  } finally {
    store.close();
  }
});

it('attaches raw group readings before or after the inbox frame and excludes collisions and duplicate observations', () => {
  const station = openStationStore(':memory:');
  try {
    const radio = 'ac'.repeat(32),
      other = 'be'.repeat(32);
    const a = station.saveChannel({
      radio_id: radio,
      fingerprint: 'main',
      channel_index: 0,
      name: 'one',
    });
    const b = station.saveChannel({
      radio_id: radio,
      fingerprint: 'second',
      channel_index: 1,
      name: 'two',
    });
    const now = Date.now();
    const sample = {
      digest: 'wire-a',
      capture: 'path1',
      observedAt: now,
      hops: 0,
      snr: 0,
      rssi: -90,
      relay: false,
    };
    station.observeGroup(other, { ...sample, rssi: -40 });
    station.observeGroup(radio, sample);
    const frame = {
      conversation_id: a.conversation_id,
      group_digest: 'wire-a',
      timestamp: now,
      frame_id: 'rx-a',
      sender: 'north',
      text: 'hello',
      reception: companionReception(255, 0),
    };
    station.receive(frame);
    station.observeGroup(radio, sample);
    station.observeGroup(radio, {
      ...sample,
      capture: 'path2',
      observedAt: now + 100,
      hops: 2,
      snr: -4.5,
      rssi: -103,
      relay: true,
    });
    expect(station.history(a.conversation_id).messages[0].reception).toEqual({
      heard_count: 2,
      hops: 2,
      snr_db: -4.5,
      rssi_dbm: -103,
    });
    station.receive({ ...frame, conversation_id: b.conversation_id, frame_id: 'rx-b' });
    expect(station.history(a.conversation_id).messages[0].reception).toEqual({
      heard_count: 1,
      hops: 0,
      snr_db: 0,
    });
    const command = {
      kind: 'chat.send' as const,
      command_id: 'send-x',
      radio_id: radio,
      conversation_id: a.conversation_id,
      text: 'outbound',
    };
    const sent = station.accept(command).operation;
    station.bindRepeat(sent.operation_id, 'wire-out');
    station.observeGroup(radio, { ...sample, digest: 'wire-out' });
    expect(station.history(a.conversation_id).messages[0].reception).toBeUndefined();
    station.observeGroup(radio, {
      ...sample,
      digest: 'wire-out',
      capture: 'relay',
      hops: 1,
      relay: true,
    });
    expect(station.history(a.conversation_id).messages[0].reception).toMatchObject({
      heard_count: 1,
      hops: 1,
      rssi_dbm: -90,
    });
  } finally {
    station.close();
  }
});
