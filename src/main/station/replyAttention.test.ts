import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { archivedReplyOwners } from './archivedReplyAttention';
import { replyOwners, replyTargetSchema } from './replyAttention';
import { openStationStore } from './store';
import { initializeStore } from './storeSchema';

it('probes archived children by visible message id before looking up donor records', () => {
  using db = new DatabaseSync(':memory:');
  initializeStore(db, 'fixture');
  const plan: string[] = [];
  const ids = ['live-message'];
  expect(
    archivedReplyOwners((query) => {
      const rows = db.prepare('EXPLAIN QUERY PLAN ' + query).all(JSON.stringify(ids));
      plan.push(...rows.map((row) => String(row.detail)));
      return db.prepare(query);
    }, ids),
  ).toEqual({});
  expect(plan).toContainEqual(expect.stringContaining('archived_reply_child (message_id=?)'));
  expect(plan).not.toContainEqual(expect.stringContaining('imported_kind_page (kind=?)'));
});

it('resolves historic wire names and retry times across pages, limited to the receiving conversation', () => {
  const key = 'ab'.repeat(32);
  const stamp = 1800000000;
  let now = stamp * 1000;
  const db = openStationStore(':memory:', { now: () => now });
  try {
    db.saveDevice({ device_id: 'radio', host: 'localhost', port: 5000 });
    db.verifyDeviceRadio('radio', key, 'Summit');
    const makeChannel = (slot: number) =>
      db.saveChannel({ radio_id: key, channel_index: slot, name: 'ridge', fingerprint: 'ridge' });
    const channel = makeChannel(1).conversation_id;
    const other = makeChannel(2).conversation_id;
    const receive = (frame: string, text: string, time: number, where = channel, sender = 'Peer') =>
      db.receive({
        conversation_id: where,
        frame_id: frame,
        text,
        sender,
        timestamp: time * 1000,
      }).message_id;
    const first = db.accept({
      kind: 'chat.send',
      command_id: 'first',
      radio_id: key,
      conversation_id: channel,
      text: 'report',
    }).operation;
    db.claimHandoff(first.operation_id, { seconds: stamp + 1, name: 'Summit' });
    db.transition(first.operation_id, 'listening');
    now += 120_000;
    db.transition(first.operation_id, 'quiet');
    const retry = db.accept({
      kind: 'chat.retry',
      command_id: 'retry',
      radio_id: key,
      message_id: first.message_id,
      expected_attempt: 1,
    }).operation;
    db.claimHandoff(retry.operation_id, { seconds: stamp + 120, name: 'Summit' });
    db.transition(retry.operation_id, 'listening');
    db.verifyDeviceRadio('radio', key, 'Other Name');
    const firstReply = receive('one', '@[Summit#1800000001] yes', stamp + 121);
    const secondReply = receive('two', '@[Summit#1800000120000] copy', stamp + 122);
    const page = db.history(channel, { limit: 1 });
    expect(page.local_radio_name).toBe('Other Name');
    expect(page.reply_owners).toEqual({ [secondReply]: true });
    expect(db.history(channel, { limit: 1, before: secondReply }).reply_owners).toEqual({
      [firstReply]: true,
      [secondReply]: true,
    });
    receive('same name', 'from a different station', stamp + 120, channel, 'Summit');
    expect(db.history(channel).reply_owners?.[secondReply]).toBe(false);
    const queuedTime = receive('queued', '@[Other Name#1800000000] ambiguous', stamp + 95);
    expect(db.history(channel).reply_owners?.[queuedTime]).toBeUndefined();
    receive('foreign', '@[Summit#1800000001] nobody here', stamp + 96, other);
    expect(db.history(other).reply_owners).toBeUndefined();
  } finally {
    db.close();
  }
});

it('uses recorded sender names from imported parents and treats partial, ambiguous or failed evidence conservatively', () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec(`CREATE VIEW published_migration_message AS SELECT * FROM migration_message; CREATE VIEW published_record AS SELECT * FROM migration_record; CREATE VIEW published_message AS SELECT * FROM message; CREATE TABLE message(message_id TEXT PRIMARY KEY, sender TEXT, timestamp INTEGER, conversation_id TEXT, direction TEXT);
      CREATE TABLE migration_message(message_id TEXT,source_id TEXT,source_key TEXT,radio_id TEXT,conversation_id TEXT,PRIMARY KEY(source_id,source_key));
      CREATE TABLE migration_record(source_id TEXT,source_key TEXT,kind TEXT,radio_id TEXT,record TEXT,PRIMARY KEY(source_id,kind,source_key));
      CREATE TABLE operation(operation_id TEXT PRIMARY KEY, state TEXT);`);
    sql.exec(replyTargetSchema);
    const add = sql.prepare('INSERT INTO message VALUES(?,?,?,?,?)');
    const stamp = 1800000000000;
    add.run('archived', 'Archived Name', stamp, 'archive', 'outbound');
    add.run('unconfirmed', 'ab'.repeat(32), stamp, 'live', 'outbound');
    add.run('foreign', 'Archived Name', stamp, 'unrelated', 'inbound');
    sql.prepare("INSERT INTO operation VALUES('failed','failed')").run();
    sql
      .prepare('INSERT INTO sent_reply_target VALUES(?,?,?,?)')
      .run('failed', 'unconfirmed', stamp / 1000, 'Other Name');
    const query = (prefix: string) =>
      replyOwners((query) => sql.prepare(query), ['live', 'archive'], { name: 'public' }, [
        {
          message_id: 'reply',
          direction: 'inbound',
          text: '@[' + prefix + '#1800000000] copy',
          timestamp: stamp + 1000,
        },
      ]);
    expect(query('archived name')).toEqual({ reply: true });
    expect(query('Other Name')).toEqual({});
    expect(query('')).toEqual({});
    add.run('collision', 'Archived Name', stamp + 10, 'live', 'inbound');
    expect(query('archived name')).toEqual({ reply: false });
    const index = (id: string, source: string, channel: string, data: object) => {
      sql
        .prepare('INSERT INTO migration_message VALUES(?,?,?,?,?)')
        .run(id, source, id, 'radio', channel);
      sql
        .prepare("INSERT INTO migration_record VALUES(?,?,'messages','radio',?)")
        .run(source, id, JSON.stringify(data));
    };
    const lookup = (id: string) =>
      replyOwners((query) => sql.prepare(query), ['archive', 'live'], { name: 'public' }, [
        {
          message_id: id,
          direction: 'inbound',
          text: 'stripped reply body',
          timestamp: stamp + 1000,
        },
      ]);
    index('archived', 'donor', 'archive', { packet_id: 17, timestamp: stamp });
    index('foreign', 'another donor', 'archive', { packet_id: 17, timestamp: stamp });
    index('unconfirmed', 'donor', 'elsewhere', { packet_id: 17, timestamp: stamp });
    add.run('stripped', 'Peer', stamp + 1000, 'archive', 'inbound');
    index('stripped', 'donor', 'archive', { reply_id: 17, reply_preview_sender: 'archived name' });
    expect(lookup('stripped')).toEqual({ stripped: true });
    index('collision', 'donor', 'archive', { packet_id: 17, timestamp: stamp });
    expect(lookup('stripped')).toEqual({ stripped: false });
    add.run('seconds', 'Past Operator', stamp + 2000, 'archive', 'outbound');
    index('seconds', 'donor', 'archive', { timestamp: 1800000002 });
    add.run('timestamp-parent', 'Peer', stamp + 3000, 'archive', 'inbound');
    index('timestamp-parent', 'donor', 'archive', { reply_id: stamp + 2000 });
    expect(lookup('timestamp-parent')).toEqual({ 'timestamp-parent': true });
  } finally {
    sql.close();
  }
});
