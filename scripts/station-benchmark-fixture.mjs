import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const key = (tag) =>
  createHash('sha256')
    .update('meshcord-benchmark:1:' + tag)
    .digest('hex');
export const fixtureRadios = [key('radio-0'), key('radio-1')];
export const messageCount = 100_000;
export const contactCount = 1_000;

export async function seedStationBenchmark(db, filename, options = {}) {
  const radios = options.radios ?? fixtureRadios;

  const conversations = [];
  const dms = [];
  const fixtureTime = 1_800_000_000_000;
  try {
    for (const [r, radio_id] of radios.entries()) {
      for (let i = 0; i < 16; i++)
        conversations.push(
          await db.saveChannel({
            radio_id,
            channel_index: i,
            fingerprint: options.fingerprint?.(r, i) ?? key('channel-' + i),
            name: options.channelName?.(r, i) ?? 'channel ' + i,
          }),
        );
      const contacts = Array.from({ length: contactCount / 2 }, (_, i) => ({
        public_key: options.contactKey?.(r, i) ?? key('contact-' + r + '-' + i),
        name: 'fixture station ' + i,
        type: i === 0 ? 3 : i % 5 === 0 ? 2 : 1,
        flags: 0,
        last_advert_seconds: fixtureTime / 1000,
        ...(i % 3 === 0
          ? {}
          : { latitude: 47 + (i % 80) * 0.001, longitude: -122 - (i % 90) * 0.001 }),
      }));
      await db.reconcileContacts(radio_id, contacts);
      dms.push(
        await db.openDirect(radio_id, contacts[0].public_key),
        await db.openDirect(radio_id, contacts[1].public_key),
      );
    }
  } finally {
    await db.close();
  }
  // Bulk fixture construction is outside all timed regions. Queries and live writes use the production store.
  const load = new DatabaseSync(filename);
  try {
    load.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    const insert = load.prepare(
      "INSERT INTO message(message_id,conversation_id,frame_id,sender,text,timestamp,direction,inbound_count) VALUES(?,?,?,?,?,?,'inbound',?)",
    );
    const update = load.prepare(
      'UPDATE conversation SET inbound_total=?,last_seq=? WHERE conversation_id=?',
    );
    const tally = new Map();
    for (let i = 0; i < messageCount; i++) {
      const target =
        i % 29 === 0
          ? dms[i % dms.length]
          : i % 3 === 0
            ? conversations[0]
            : conversations[(i * 7) % conversations.length];
      const id = target.conversation_id,
        count = (tally.get(id)?.count ?? 0) + 1;
      const seq = insert.run(
        'fixture-' + i,
        id,
        'frame-' + i,
        'fixture peer',
        'message ' + i,
        fixtureTime - Math.floor((messageCount - i) / 3) * 1000,
        count,
      ).lastInsertRowid;
      tally.set(id, { count, seq });
    }
    for (const [id, { count, seq }] of tally) update.run(count, seq, id);
    load.exec('COMMIT');
    assert.equal(load.prepare('SELECT count(*) AS n FROM message').get().n, messageCount);
    assert.equal(load.prepare('SELECT count(*) AS n FROM contact').get().n, contactCount);
    assert.deepEqual(load.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    load.close();
  }

  return { conversations, dms, fixtureTime };
}
