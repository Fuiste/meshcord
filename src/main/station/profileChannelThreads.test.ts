import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { computeChannelIdentityKey } from '../../shared/channelIdentityKey';
import { meshcoreHashtagKey } from './meshcoreFrames';
import { profileChannelThreadsSchema, seedVerifiedPublicThreads } from './profileChannelThreads';

it('reconciles public channels offline only with both v19 fingerprints', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE conversation(conversation_id TEXT PRIMARY KEY,radio_id TEXT,kind TEXT,name TEXT,fingerprint TEXT,active INTEGER);
      CREATE TABLE legacy_channel_name(radio_id TEXT,legacy_key TEXT,name TEXT);
      CREATE TABLE message(seq INTEGER PRIMARY KEY,conversation_id TEXT,timestamp INTEGER);`);
    const add = db.prepare("INSERT INTO conversation VALUES(?,?,'channel',?,?,?)");
    for (const [id, name, secret] of [
      ['hashtag', '#field', meshcoreHashtagKey('#field')],
      ['default', 'Public', Buffer.from('8b3387e9c5cdea6ac9e5edbaa115cd72', 'hex')],
      ['private', '#field', Buffer.alloc(16, 9)],
      ['rotated', '#field', meshcoreHashtagKey('#field')],
    ] as const) {
      const legacy = computeChannelIdentityKey('meshcore', name, secret);
      db.prepare('INSERT INTO legacy_channel_name VALUES(?,?,?)').run(id, legacy, name);
      const current = id === 'rotated' ? Buffer.alloc(16, 3) : secret;
      add.run(id + '-live', id, name, createHash('sha256').update(current).digest('hex'), 1);
      add.run(id + '-old', id, name + ' (imported)', 'legacy:' + 'a'.repeat(64) + ':' + legacy, 0);
    }
    db.exec(profileChannelThreadsSchema);
    const sql = (q: string) => db.prepare(q);
    seedVerifiedPublicThreads(sql);
    seedVerifiedPublicThreads(sql);
    expect(
      sql('SELECT archive_id,live_id FROM imported_channel_link ORDER BY archive_id').all(),
    ).toEqual([
      { archive_id: 'default-old', live_id: 'default-live' },
      { archive_id: 'hashtag-old', live_id: 'hashtag-live' },
    ]);
  } finally {
    db.close();
  }
});
