import { expect, it } from 'vitest';

import type { ContactInput } from './contactStore';
import { openStationStore } from './store';

const radio = '01'.repeat(32),
  other = '02'.repeat(32),
  peer = 'aa'.repeat(32),
  collision = peer.slice(0, 12) + 'bb'.repeat(26);
const contact = (public_key: string, name: string): ContactInput => ({
  public_key,
  name,
  type: 1,
  flags: 0,
  last_advert_seconds: 12,
});
const frame = {
  radio_id: radio,
  peer_prefix: peer.slice(0, 12),
  text: 'hello',
  text_type: 0,
  timestamp: 7000,
  frame_id: 'original',
};

it('resolves a durable inbox only for a unique full key on the verified receiving radio', () => {
  const db = openStationStore(':memory:');
  try {
    const initial = db.receiveDirect({ ...frame, observed_at: 9000 });
    expect(initial.resolved).toBe(false);
    db.reconcileContacts(other, [contact(peer, 'neighbor')]);
    expect(db.drainDirect(radio)).toBe(0);
    db.reconcileContacts(radio, [contact(peer, 'one'), contact(collision, 'two')]);
    expect(db.drainDirect(radio)).toBe(0);
    expect(db.unresolvedDirect(radio).messages).toHaveLength(1);
    const held = db.openDirect(radio, peer);
    expect(() =>
      db.accept({
        kind: 'chat.send',
        command_id: 'ambiguous',
        radio_id: radio,
        conversation_id: held.conversation_id,
        text: 'no',
      }),
    ).toThrow(/ambiguous/);
    db.reconcileContacts(radio, [contact(peer, 'renamed')]);
    expect(db.drainDirect(radio)).toBe(1);
    expect(db.receiveDirect(frame)).toEqual({ ...initial, resolved: true });
    expect(db.unresolvedDirect(radio).messages).toHaveLength(0);
    const direct = db.openDirect(radio, peer);
    expect(direct).toMatchObject({
      kind: 'direct',
      peer_key: peer,
      name: 'renamed',
      channel_index: null,
      unread_count: 1,
    });
    expect(db.history(direct.conversation_id).messages).toMatchObject([
      {
        message_id: initial.message_id,
        sender: peer,
        text: 'hello',
        timestamp: 7000,
        observed_at: 9000,
      },
    ]);
    expect(db.read(direct.conversation_id, initial.message_id, radio).unread_count).toBe(0);
    const foreign = db.openDirect(other, peer);
    expect(foreign.conversation_id).not.toBe(direct.conversation_id);
    expect(() => db.read(foreign.conversation_id, initial.message_id, other)).toThrow(/belong/);
    db.interruptRadio(radio);
    expect(db.receiveDirect({ ...frame, frame_id: 'next' }).resolved).toBe(false);
    db.reconcileContacts(radio, []);
    expect(db.openDirect(radio, peer).active).toBe(false);
  } finally {
    db.close();
  }
});

it('paginates a radio directory, keeps unlocated peers, and validates replacement atomically', () => {
  const db = openStationStore(':memory:');
  try {
    const entries = [
      contact(peer, 'station'),
      { ...contact(collision, 'room'), type: 3, latitude: 0, longitude: -120 },
      contact('ab'.repeat(32), 'station two'),
    ];
    db.reconcileContacts(radio, entries);
    const page = db.contacts(radio, { limit: 1 });
    expect(db.contacts(radio, { after: page.next!, limit: 2 }).contacts).toHaveLength(2);
    expect(db.contacts(radio, { search: 'station' }).contacts).toHaveLength(2);
    expect(db.contacts(radio, { located: true }).contacts[0]).toMatchObject({
      public_key: collision,
      latitude: 0,
    });
    expect(db.contacts(radio, { bounds: [-123, -1, -119, 1] })).toMatchObject({
      contacts: [{ public_key: collision }],
      total: 3,
      located: 1,
      extent: [-120, 0, -120, 0],
    });
    expect(db.contacts(radio, { bounds: [100, -1, -110, 1] }).contacts).toHaveLength(1);
    expect(() => db.contacts(radio, { bounds: [0, -95, 1, 95] })).toThrow(/bounds/);
    expect(() => db.contacts(radio, { after: page.next!, bounds: [-123, -1, -119, 1] })).toThrow(
      /token/,
    );
    expect(() => db.contacts(other, { after: page.next! })).toThrow(/token/);
    expect(() => db.reconcileContacts(radio, [entries[0], entries[0]])).toThrow(/duplicate/);
    expect(db.contacts(radio).contacts).toHaveLength(3);
    db.reconcileContacts(radio, [entries[0], entries[2]]);
    expect(
      db.contacts(radio, {
        type: 3,
        inventory: 'archive',
        located: true,
        bounds: [-123, -1, -119, 1],
      }).contacts,
    ).toMatchObject([{ public_key: collision, active: false }]);
    expect(db.contacts(radio, { type: 3, inventory: 'radio' }).contacts).toEqual([]);
    const filtered = db.contacts(radio, { inventory: 'radio', type: 1, limit: 1 });
    expect(
      db.contacts(radio, { inventory: 'radio', type: 1, after: filtered.next! }).contacts,
    ).toHaveLength(1);
    expect(() =>
      db.contacts(radio, { inventory: 'archive', type: 1, after: filtered.next! }),
    ).toThrow(/token/);
  } finally {
    db.close();
  }
});

it('journals early and late matched DM acknowledgements without interpreting them as channel repeats', () => {
  const db = openStationStore(':memory:');
  try {
    db.reconcileContacts(radio, [contact(peer, 'peer')]);
    const thread = db.openDirect(radio, peer);
    const send = (id: string) => {
      const op = db.accept({
        kind: 'chat.send',
        command_id: id,
        radio_id: radio,
        conversation_id: thread.conversation_id,
        text: id,
      }).operation;
      expect(db.claimHandoff(op.operation_id)).toMatchObject({ kind: 'direct', peer_key: peer });
      db.reserveDirectReceipt(op.operation_id, 'session');
      return op;
    };
    const early = send('early');
    expect(db.hearDirectAck(radio, 'session', 10, 250, 100)).toBeNull();
    expect(db.bindDirectReceipt(early.operation_id, 'session', 10, 2000).state).toBe(
      'acknowledged',
    );
    const late = send('late');
    db.bindDirectReceipt(late.operation_id, 'session', 11, 2000);
    db.transition(late.operation_id, 'ack_timeout');
    expect(db.hearDirectAck(other, 'session', 11, 500, 200)).toBeNull();
    expect(db.hearDirectAck(radio, 'wrong', 11, 500, 200)).toBeNull();
    expect(db.hearDirectAck(radio, 'session', 11, 500, 200)).toMatchObject({
      operation_id: late.operation_id,
      state: 'acknowledged',
    });
    expect(db.hearDirectAck(radio, 'session', 11, 500, 200)).toBeNull();
    const collisionOp = send('reused-code');
    expect(db.bindDirectReceipt(collisionOp.operation_id, 'session', 10, 2000).state).toBe(
      'incomplete',
    );
    expect(db.hearDirectAck(radio, 'session', 10, 300, 300)).toBeNull();
    expect(db.history(thread.conversation_id).messages).toHaveLength(3);
  } finally {
    db.close();
  }
});
