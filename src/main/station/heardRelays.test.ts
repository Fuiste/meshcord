import { expect, it } from 'vitest';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { groupReading, meshcoreSentGroupDigest } from './meshcoreRepeat';
import { openStationStore } from './store';

it('lists only captured final flood hops, resolves unique local relay candidates and separates attempts', () => {
  let now = 1800000000000;
  const radio = 'ab'.repeat(32);
  const store = openStationStore(':memory:', { now: () => now });
  const secret = Buffer.alloc(16, 7);
  try {
    const { conversation_id } = store.saveChannel({
      radio_id: radio,
      fingerprint: 'key',
      channel_index: 0,
      name: 'field',
    });
    const first = store.accept({
      kind: 'chat.send',
      command_id: 'one',
      radio_id: radio,
      conversation_id,
      text: 'check',
    }).operation;
    const contact = (hex: string, name: string, type = 2) => ({
      public_key: hex.padEnd(64, '0'),
      name,
      type,
      flags: 0,
      last_advert_seconds: 0,
    });
    store.reconcileContacts(radio, [
      contact('3a42', 'ridge'),
      contact('3a52', 'hill'),
      contact('21', 'phone', 1),
    ]);
    store.reconcileContacts('cd'.repeat(32), [contact('3a4212', 'other radio')]);
    const bind = (op: string, stamp: number) => {
      store.claimHandoff(op);
      store.bindRepeat(op, meshcoreSentGroupDigest(secret, 'Station', 'check', stamp));
      store.transition(op, 'listening');
    };
    const stamp = Math.floor(now / 1000);
    bind(first.operation_id, stamp);
    now += 120_000;
    store.transition(first.operation_id, 'quiet');
    const retry = store.accept({
      kind: 'chat.retry',
      command_id: 'two',
      radio_id: radio,
      message_id: first.message_id,
      expected_attempt: 1,
    }).operation;
    bind(retry.operation_id, stamp + 120);
    const observe = (time: number, header: number[], at: number) => {
      const cipher = encodeMeshcoreGroupText(secret, time, 'Station: check');
      const reading = groupReading(
        Buffer.concat([Buffer.from(header), cipher]),
        radio,
        at,
        -1,
        -94,
      );
      if (reading) store.observeGroup(radio, reading);
    };
    observe(stamp, [0x14, 0, 0, 0, 0, 0x42, 0xad, 0xef, 0x3a, 0x42], now);
    observe(stamp, [0x14, 0, 0, 0, 0, 0x42, 0xad, 0xef, 0x3a, 0x42], now);
    observe(stamp, [0x15, 0x41, 0x3a, 0x42], now + 1);
    observe(stamp + 120, [0x15, 1, 0x3a], now + 2);
    observe(stamp + 120, [0x15, 1, 0x21], now + 3);
    observe(stamp + 120, [0x15, 0], now + 4);
    observe(stamp + 120, [0x16, 1, 0x3a], now + 5);
    const firstRelay = { prefix: '3a42', captures: 2, resolution: 'matched', name: 'ridge' };
    const retryRelays = [
      { prefix: '21', captures: 1, resolution: 'unknown', name: null },
      { prefix: '3a', captures: 1, resolution: 'ambiguous', name: null },
    ];
    expect(store.heardRelays(first.message_id)).toEqual({
      groups: [
        { attempt: 2, relays: retryRelays },
        { attempt: 1, relays: [firstRelay] },
      ],
    });
    // Reusing a digest across retries leaves the message certain and the attempt ambiguous.
    store.bindRepeat(
      retry.operation_id,
      meshcoreSentGroupDigest(secret, 'Station', 'check', stamp),
    );
    expect(store.heardRelays(first.message_id)).toEqual({
      groups: [
        { attempt: 2, relays: retryRelays },
        { attempt: null, relays: [firstRelay] },
      ],
    });
    // A different message claiming the same encrypted packet retracts its attributed last hops.
    store.receive({
      conversation_id,
      frame_id: 'collision',
      timestamp: now,
      sender: 'station',
      text: 'check',
      group_digest: meshcoreSentGroupDigest(secret, 'Station', 'check', stamp),
    });
    expect(store.heardRelays(first.message_id)).toEqual({
      groups: [{ attempt: 2, relays: retryRelays }],
    });
  } finally {
    store.close();
  }
});
