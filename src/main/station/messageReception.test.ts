import { expect, it } from 'vitest';

import { companionReception, importedReception } from './messageReception';
import { openStationStore } from './store';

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
