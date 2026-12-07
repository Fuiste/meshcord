import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { StationSendCommand } from '../../shared/stationContract';
import { openStationStore, type StationStore } from './store';

const radio = 'ab'.repeat(32);
const neighbor = 'cd'.repeat(32);
const input = {
  radio_id: radio,
  channel_index: 0,
  fingerprint: 'public-key-fingerprint',
  name: 'public',
};
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
});

function setup(options = {}) {
  const store = openStationStore(':memory:', options);
  cleanup.push(() => {
    store.close();
  });
  return store;
}
function incoming(store: StationStore, conversation_id: string, frame_id: string, timestamp = 1) {
  return store.receive({ conversation_id, frame_id, sender: 'peer', text: frame_id, timestamp });
}
function send(conversation_id: string, id: string): StationSendCommand {
  return { kind: 'chat.send', command_id: id, conversation_id, radio_id: radio, text: 'hello' };
}

describe('station store', () => {
  it('projects received frames and monotonic read positions inside their conversation', () => {
    const db = setup();
    const initial = db.snapshot().cursor;
    const { conversation_id: id } = db.saveChannel(input);
    const before = db.snapshot().cursor;
    db.saveChannel(input);
    expect(db.snapshot().cursor).toBe(before);
    const a = incoming(db, id, 'first', 1234);
    const last = incoming(db, id, 'second', 42);
    const committed = db.snapshot().cursor;
    expect(incoming(db, id, 'first', 9000)).toEqual(a);
    expect(db.snapshot().cursor).toBe(committed);
    expect(db.snapshot().conversations[0]).toMatchObject({
      unread_count: 2,
      preview: 'second',
      last_message_id: last.message_id,
    });
    const other = db.saveChannel({ ...input, radio_id: neighbor });
    const foreign = incoming(db, other.conversation_id, 'first');
    expect(foreign.message_id).not.toBe(a.message_id);
    expect(() => db.read(id, foreign.message_id)).toThrow(/does not belong/);
    expect(() => db.read(id, last.message_id, neighbor)).toThrow(/does not own/);
    expect(db.read(id, last.message_id, radio).unread_count).toBe(0);
    expect(db.read(id, a.message_id, radio).unread_count).toBe(0);
    expect(db.snapshot({ radio_id: neighbor }).conversations[0].unread_count).toBe(1);
    expect(db.events(initial).events.filter((e) => e.kind === 'message.created')).toHaveLength(3);
  });

  it('pages by local insertion order and keeps archived channel identities separate', () => {
    const db = setup();
    const old = db.saveChannel(input);
    const original = incoming(db, old.conversation_id, 'before');
    const fresh = db.saveChannel({ ...input, fingerprint: 'rotated' });
    const head = incoming(db, fresh.conversation_id, 'one', 99);
    incoming(db, fresh.conversation_id, 'two', 20);
    const page = db.history(fresh.conversation_id, { limit: 1 });
    expect(page.messages[0]).toMatchObject({ text: 'two', latest_attempt: null });
    expect(db.history(fresh.conversation_id, { limit: 1, before: page.next! })).toMatchObject({
      messages: [{ message_id: head.message_id }],
      next: null,
    });
    expect(() => db.history(fresh.conversation_id, { before: original.message_id })).toThrow(
      /page token/,
    );
    const sidebar = db.snapshot({ limit: 1, radio_id: radio });
    expect(sidebar.conversations[0].conversation_id).toBe(fresh.conversation_id);
    expect(
      db.snapshot({ limit: 1, radio_id: radio, after: sidebar.next! }).conversations,
    ).toMatchObject([{ conversation_id: old.conversation_id, active: false }]);
    expect(() => db.snapshot({ limit: 1, radio_id: neighbor, after: sidebar.next! })).toThrow(
      /token/,
    );
    const cursor = db.snapshot().cursor;
    expect(() => db.accept(send(old.conversation_id, 'bad-slot'))).toThrow(/changed/);
    expect(() =>
      db.accept({ ...send(fresh.conversation_id, 'wrong-radio'), radio_id: neighbor }),
    ).toThrow(/own/);
    expect(db.events(cursor).events).toHaveLength(0);
    expect(db.history(old.conversation_id).messages).toHaveLength(1);
    expect(db.saveChannel(input).conversation_id).toBe(old.conversation_id);
  });

  it('retains bounded changes and rejects gaps, foreign cursors and invalid limits', () => {
    const db = setup({ maxEvents: 3 });
    const cold = db.snapshot().cursor;
    const { conversation_id: id } = db.saveChannel(input);
    const baseline = db.snapshot().cursor;
    incoming(db, id, 'a');
    db.recordStationChange(radio, 'tcp');
    expect(() => db.events(cold)).toThrow(/retained/);
    const first = db.events(baseline, { limit: 2 });
    expect(first.events.map((e) => e.kind)).toEqual(['message.created', 'conversation.updated']);
    const second = db.events(first.cursor);
    expect(second.events).toMatchObject([
      { kind: 'station.updated', entity_id: 'tcp', conversation_id: null },
    ]);
    expect(first.replay_through).toBe(second.cursor);
    expect(db.events(second.cursor)).toEqual({
      events: [],
      cursor: second.cursor,
      replay_through: second.cursor,
    });
    expect(() => db.events(setup().snapshot().cursor)).toThrow(/belong/);
    expect(() => db.events(baseline.replace(/:\d+$/, ':999'))).toThrow(/retained/);
    expect(() => db.history(id, { limit: 501 })).toThrow(/Page size/);
  });

  it('deduplicates sends, freezes dispatch identity and serializes retry admission', () => {
    let time = 10;
    const db = setup({ now: () => time });
    const { conversation_id: id } = db.saveChannel(input);
    const cmd = send(id, 'outbound');
    const original = db.accept(cmd);
    const op = original.operation;
    expect(db.commandReceipt('missing')).toEqual({ command_id: 'missing', status: 'missing' });
    expect(db.commandReceipt(cmd.command_id)).toEqual({
      status: 'complete',
      command_id: cmd.command_id,
      message_id: op.message_id,
      operation_id: op.operation_id,
      evidence: 'accepted',
    });
    expect(db.accept({ ...cmd })).toEqual({ created: false, operation: op });
    expect(db.findAccepted(cmd)).toEqual(op);
    expect(() => db.findAccepted({ ...cmd, text: 'something else' })).toThrow(/different request/);
    expect(db.claimHandoff(op.operation_id)).toMatchObject({
      channel_index: 0,
      fingerprint: input.fingerprint,
      radio_id: radio,
      text: cmd.text,
    });
    expect(() => db.claimHandoff(op.operation_id)).toThrow(/dispatchable/);
    db.transition(op.operation_id, 'listening');
    db.bindRepeat(op.operation_id, 'digest-1');
    expect(() => db.transition(op.operation_id, 'quiet')).toThrow(/transition/);
    time += 120_000;
    db.transition(op.operation_id, 'quiet');
    const retry = {
      kind: 'chat.retry' as const,
      command_id: 'retry',
      message_id: op.message_id,
      radio_id: radio,
      expected_attempt: 1,
    };
    expect(() => db.accept({ ...retry, radio_id: neighbor })).toThrow(/retry/);
    const second = db.accept(retry);
    expect(second.operation).toMatchObject({ message_id: op.message_id, attempt: 2 });
    expect(db.accept(retry)).toEqual({ ...second, created: false });
    expect(() => db.accept({ ...retry, command_id: 'race' })).toThrow(/retry/);
    expect(db.history(id).messages).toMatchObject([
      { message_id: op.message_id, latest_attempt: second.operation },
    ]);
    expect(db.hearRepeat(neighbor, 'digest-1')).toBeNull();
    expect(db.hearRepeat(radio, 'digest-1')).toMatchObject({ attempt: 1, state: 'heard' });
    expect(db.hearRepeat(radio, 'digest-1')).toBeNull();
    expect(() => db.claimHandoff(second.operation.operation_id)).toThrow(/dispatchable/);
    expect(db.attempts(op.message_id)).toHaveLength(2);
  });

  it('does not attribute a shared digest to either candidate attempt', () => {
    const db = setup();
    const { conversation_id: id } = db.saveChannel(input);
    const ops = ['a', 'b'].map((key) => {
      const op = db.accept(send(id, key)).operation;
      db.claimHandoff(op.operation_id);
      db.transition(op.operation_id, 'listening');
      db.bindRepeat(op.operation_id, 'same');
      return op.operation_id;
    });
    expect(db.hearRepeat(radio, 'same')).toBeNull();
    expect(ops.map((op) => db.operation(op).state)).toEqual(['incomplete', 'incomplete']);
  });

  it('reconciles a verified slot list without retiring unrelated radios or losing history', () => {
    const db = setup();
    const [zero, one] = db.reconcileChannels(radio, [input, { ...input, channel_index: 1 }]);
    const unrelated = db.saveChannel({ ...input, radio_id: neighbor });
    incoming(db, one.conversation_id, 'archived');
    const before = db.snapshot().cursor;
    expect(() => db.reconcileChannels(radio, [input, input])).toThrow(/duplicate/);
    expect(() => db.reconcileChannels(radio, [{ ...input, radio_id: neighbor }])).toThrow(/radio/);
    expect(db.snapshot().cursor).toBe(before);
    db.reconcileChannels(radio, [input]);
    expect(
      db.snapshot().conversations.find((item) => item.conversation_id === one.conversation_id)
        ?.active,
    ).toBe(false);
    expect(
      db.snapshot().conversations.find((item) => item.conversation_id === unrelated.conversation_id)
        ?.active,
    ).toBe(true);
    expect(db.history(one.conversation_id).messages[0].text).toBe('archived');
    expect(db.reconcileChannels(radio, [input])[0].conversation_id).toBe(zero.conversation_id);
  });

  it('retains unresolved direct frames by verified receiving radio without inferring a contact', () => {
    const db = setup();
    const frame = {
      radio_id: radio,
      peer_prefix: '11'.repeat(6),
      text: 'private text',
      text_type: 0,
      timestamp: 100,
      frame_id: 'frame',
    };
    const saved = db.saveUnresolvedDirect(frame);
    const cursor = db.snapshot().cursor;
    expect(db.saveUnresolvedDirect(frame)).toEqual(saved);
    expect(db.events(cursor).events).toHaveLength(0);
    const another = db.saveUnresolvedDirect({ ...frame, radio_id: neighbor });
    expect(another.message_id).not.toBe(saved.message_id);
    db.saveUnresolvedDirect({ ...frame, frame_id: 'frame2' });
    const newest = db.unresolvedDirect(radio, { limit: 1 });
    expect(newest.messages[0].frame_id).toBe('frame2');
    expect(db.unresolvedDirect(radio, { before: newest.next! }).messages).toEqual([saved]);
    expect(() => db.unresolvedDirect(radio, { before: another.message_id })).toThrow(/token/);
    expect(db.snapshot().conversations).toHaveLength(0);
  });

  it('recovers interrupted operations and device registrations on reopening', () => {
    const directory = mkdtempSync(join(tmpdir(), 'meshcord-station-store-'));
    cleanup.push(() => {
      rmSync(directory, { recursive: true, force: true });
    });
    const path = join(directory, 'station.sqlite');
    const db = openStationStore(path);
    const id = db.saveChannel(input).conversation_id;
    const pending = ['accepted', 'claimed', 'observing'].map(
      (key) => db.accept(send(id, key)).operation.operation_id,
    );
    db.claimHandoff(pending[1]);
    db.claimHandoff(pending[2]);
    db.transition(pending[2], 'listening');
    db.bindRepeat(pending[2], 'late');
    const device = { device_id: 'tcp-1', host: 'localhost', port: 5000 };
    expect(db.saveDevice(device)).toEqual(device);
    expect(db.saveDevice({ ...device, device_id: 'alternate' })).toEqual(device);
    expect(() => db.saveDevice({ ...device, port: 5001 })).toThrow(/another address/);
    db.verifyDeviceRadio(device.device_id, radio);
    expect(() => db.verifyDeviceRadio(device.device_id, neighbor)).toThrow(/identity/);
    const before = db.snapshot().cursor;
    db.close();
    const resumed = openStationStore(path);
    cleanup.push(() => {
      resumed.close();
    });
    expect(pending.map((op) => resumed.operation(op).state)).toEqual([
      'failed',
      'outcome_unknown',
      'incomplete',
    ]);
    expect(resumed.findAccepted(send(id, 'claimed'))?.state).toBe('outcome_unknown');
    expect(resumed.hearRepeat(radio, 'late')?.state).toBe('heard');
    expect(resumed.events(before).events).toHaveLength(4);
    expect(resumed.devices()).toEqual([{ ...device, radio_id: radio }]);
    expect(() => resumed.verifyDeviceRadio(device.device_id, neighbor)).toThrow(/identity/);
  });
});
