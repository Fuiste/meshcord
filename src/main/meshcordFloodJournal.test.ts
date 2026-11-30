import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NodeSqliteDB } from './db-compat';
import { createFloodJournal } from './meshcordFloodJournal';

const route = {
  radio: 'ab'.repeat(32),
  channel: 2,
  timestamp: 12345,
  channelFingerprint: 'fa'.repeat(32),
  scope: '#local',
  wireText: '@[alder] copy 📡',
};

describe('meshcord flood journal', () => {
  let db: NodeSqliteDB;
  beforeEach(() => {
    db = new NodeSqliteDB(':memory:');
    db.execScript(
      'CREATE TABLE meshcore_messages(timestamp INTEGER, sender_id INTEGER, channel_idx INTEGER, room_server_id INTEGER)',
    );
  });
  afterEach(() => {
    db.close();
  });

  it('requires a completed listening window and claims precisely one additional attempt', () => {
    const store = createFloodJournal(db);
    const first = randomUUID(),
      retry = randomUUID();
    store.begin(route, first);
    expect(() => store.claim(route, route.channelFingerprint, retry)).toThrow();
    store.bind(first, ['12'.repeat(32)]);
    store.finish(first, 'quiet');
    expect(() => store.claim(route, '00'.repeat(32), retry)).toThrow();
    expect(store.claim(route, route.channelFingerprint, retry)).toEqual(route);
    expect(() => store.claim(route, route.channelFingerprint, randomUUID())).toThrow();
    store.finish(retry, 'heard');
    store.finish(retry, 'quiet');
    expect(store.read(route)).toEqual([
      { sequence: 1, outcome: 'quiet', channelFingerprint: route.channelFingerprint },
      { sequence: 2, outcome: 'heard', channelFingerprint: route.channelFingerprint },
    ]);
    expect(() => store.claim(route, route.channelFingerprint, randomUUID())).toThrow();
  });

  it('recovers a lost handoff as incomplete and refuses a different identity', () => {
    let store = createFloodJournal(db);
    store.begin(route, randomUUID());
    store = createFloodJournal(db);
    expect(store.read(route)).toEqual([
      { sequence: 1, outcome: 'incomplete', channelFingerprint: route.channelFingerprint },
    ]);
    expect(store.read({ ...route, radio: 'bb'.repeat(32) })).toEqual([]);
    expect(() => store.claim(route, route.channelFingerprint, randomUUID())).toThrow();
  });

  it('forgets the exact wire text and attempt records when its message is deleted', () => {
    const store = createFloodJournal(db);
    store.begin(route, randomUUID());
    db.prepare('INSERT INTO meshcore_messages VALUES(?,?,?,NULL)').run(
      route.timestamp,
      0,
      route.channel,
    );
    db.prepare('DELETE FROM meshcore_messages').run();
    expect(store.read(route)).toEqual([]);
    expect(db.prepare('SELECT * FROM meshcord_channel_floods').all()).toEqual([]);
  });
  it('credits a late packet to its original attempt and prevents a third manual handoff', () => {
    const store = createFloodJournal(db);
    const first = randomUUID(),
      second = randomUUID(),
      digest = 'ac'.repeat(32);
    store.begin(route, first);
    store.bind(first, [digest]);
    store.finish(first, 'quiet');
    store.claim(route, route.channelFingerprint, second);
    store.bind(second, ['34'.repeat(32)]);
    store.finish(second, 'quiet');
    expect(store.heard(route.radio, digest)?.token).toBe(first);
    expect(store.heard(route.radio, digest)).toBeNull();
    expect(store.read(route).map((attempt) => attempt.outcome)).toEqual(['heard', 'quiet']);
    expect(() => store.claim(route, route.channelFingerprint, randomUUID())).toThrow();
  });
  it('does not assign identical on-air packets to either of two candidate attempts', () => {
    const store = createFloodJournal(db);
    const first = randomUUID(),
      second = randomUUID(),
      digest = 'ae'.repeat(32);
    store.begin(route, first);
    store.bind(first, [digest]);
    const other = { ...route, timestamp: route.timestamp + 1 };
    store.begin(other, second);
    store.bind(second, [digest]);
    expect(store.heard(route.radio, digest)).toBeNull();
    store.finish(first, 'quiet');
    store.finish(second, 'quiet');
    expect(store.read(route)[0].outcome).toBe('incomplete');
    expect(store.read(other)[0].outcome).toBe('incomplete');
    expect(() => store.claim(other, other.channelFingerprint, randomUUID())).toThrow();
  });
  it('requires wire evidence before a listening interval can finish with zero repeats', () => {
    const store = createFloodJournal(db);
    const token = randomUUID();
    store.begin(route, token);
    store.finish(token, 'quiet');
    expect(store.read(route)[0].outcome).toBe('incomplete');
  });
});
