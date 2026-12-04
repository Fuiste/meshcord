import { expect, it } from 'vitest';

import { openStationStore } from './store';

it('returns bounded literal phrase matches and binds cursors to radio, conversation and query', () => {
  const store = openStationStore(':memory:');
  try {
    const radio = 'ab'.repeat(32),
      other = 'cd'.repeat(32);
    const make = (r: string, slot: number) =>
      store.saveChannel({
        radio_id: r,
        channel_index: slot,
        fingerprint: 'sample',
        name: 'room ' + String(slot),
      });
    const first = make(radio, 0),
      second = make(radio, 1),
      elsewhere = make(other, 0);
    for (const [i, c] of [first, second, elsewhere, first].entries())
      store.receive({
        conversation_id: c.conversation_id,
        frame_id: String(i),
        sender: 'alder',
        text: 'trail report ' + String(i),
        timestamp: i,
      });
    const page = store.search({ radio_id: radio, query: 'trail report', limit: 1 });
    expect(page.messages.map((m) => m.text)).toEqual(['trail report 3']);
    expect(
      store
        .search({ radio_id: radio, query: 'trail report', before: page.next! })
        .messages.map((m) => m.text),
    ).toEqual(['trail report 1', 'trail report 0']);
    expect(
      store.search({
        radio_id: radio,
        query: 'trail report',
        conversation_id: first.conversation_id,
      }).messages,
    ).toHaveLength(2);
    expect(store.search({ radio_id: radio, query: 'trail OR report' }).messages).toEqual([]);
    for (const options of [
      { radio_id: other, query: 'trail report' },
      { radio_id: radio, query: 'report' },
      { radio_id: radio, query: 'trail report', conversation_id: first.conversation_id },
    ]) {
      expect(() => store.search({ ...options, before: page.next! })).toThrow(/page token/);
    }
  } finally {
    store.close();
  }
});
