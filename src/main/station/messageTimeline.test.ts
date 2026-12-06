import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { revertTimeline } from './fixtures/version25Timeline';
import { openStationStore } from './store';

it('repairs linked version-25 histories using station order and preserves each clock and read cursor', () => {
  const folder = mkdtempSync(join(tmpdir(), 'meshcord-timeline-'));
  const filename = join(folder, 'test.sqlite');
  const radio_id = '11'.repeat(32);
  const stationTime = Date.UTC(2026, 11, 6);
  const future = Date.UTC(2082, 11, 2);
  const stale = Date.UTC(2020, 0, 1);
  let db = openStationStore(filename, { now: () => stationTime });
  try {
    const channel = (index: number) =>
      db.saveChannel({
        radio_id,
        channel_index: index,
        fingerprint: String(index),
        name: 'fixture',
      }).conversation_id;
    const live = channel(0);
    const archive = channel(1);
    const receive = (conversation_id: string, frame_id: string, timestamp: number) =>
      db.receive({
        conversation_id,
        frame_id,
        timestamp,
        text: 'fixture ' + frame_id,
        sender: 'peer',
      }).message_id;
    const first = receive(live, 'future', future);
    const last = receive(live, 'stale', stale);
    const outgoing = db.accept({
      kind: 'chat.send',
      command_id: 'send',
      radio_id,
      conversation_id: live,
      text: 'fixture send',
    }).operation.message_id;
    const imported = receive(archive, 'migration:old', future);
    const noReceipt = receive(archive, 'migration:no-receipt', stale);
    db.close();
    const old = new DatabaseSync(filename);
    try {
      revertTimeline(old);
      old.prepare('INSERT INTO imported_channel_link VALUES(?,?)').run(archive, live);
      const sourceRow = old.prepare(
        "INSERT INTO migration_record(source_id,kind,source_key,record) VALUES('donor','messages',?,?)",
      );
      const migrated = old.prepare(
        "INSERT INTO migration_message VALUES('donor',?,?,'ch:0',?,?,?)",
      );
      sourceRow.run('old', JSON.stringify({ received_at: (stationTime - 2000) / 1000 }));
      migrated.run('old', imported, radio_id, archive, stationTime - 2000);
      sourceRow.run('missing', JSON.stringify({ timestamp: stale / 1000 }));
      migrated.run('missing', noReceipt, radio_id, archive, stale);
      const owner = old.prepare('INSERT INTO air_message VALUES(?,?,?)');
      const sample = old.prepare("INSERT INTO air_reading VALUES(?,?,?,'air',0,-92,4,0,NULL)");
      owner.run(radio_id, 'unique', first);
      sample.run(radio_id, 'unique', stationTime - 1000);
      sample.run(radio_id, 'unique', stationTime - 500);
      owner.run(radio_id, 'collision', first);
      owner.run(radio_id, 'collision', last);
      sample.run(radio_id, 'collision', stationTime - 3000);
    } finally {
      old.close();
    }
    db = openStationStore(filename, { now: () => stationTime + 100 });
    const at = (m: { message_id: string; timestamp: number; observed_at: number | null }) => [
      m.message_id,
      m.timestamp,
      m.observed_at,
    ];
    const expected = [
      [outgoing, stationTime, stationTime],
      [last, stale, null],
      [first, future, stationTime - 1000],
      [imported, future, stationTime - 2000],
      [noReceipt, stale, null],
    ];
    expect(db.history(live).messages.map(at)).toEqual(expected);
    expect(
      db.search({ radio_id, conversation_id: live, query: 'fixture' }).messages.map(at),
    ).toEqual(expected);
    expect(
      db.snapshot().conversations.find((row) => row.conversation_id === live)?.last_message_id,
    ).toBe(outgoing);
    expect(db.read(live, first).unread_count).toBe(1);
    const head = db.history(live, { limit: 2 });
    const search = db.search({ radio_id, conversation_id: live, query: 'fixture', limit: 2 });
    const newArrival = receive(live, 'later', stale);
    expect(receive(live, 'future', future)).toBe(first);
    expect(db.history(live).messages[0]).toMatchObject({
      message_id: newArrival,
      timestamp: stale,
      observed_at: stationTime + 100,
    });
    expect(db.history(live, { before: head.next! }).messages.map(at)).toEqual(expected.slice(2));
    expect(
      db
        .search({ radio_id, conversation_id: live, query: 'fixture', before: search.next! })
        .messages.map(at),
    ).toEqual(expected.slice(2));
    expect(db.read(live, outgoing).unread_count).toBe(1);
    expect(db.read(live, newArrival).unread_count).toBe(0);
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
