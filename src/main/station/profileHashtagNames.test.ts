import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { computeChannelIdentityKey } from '../../shared/channelIdentityKey';
import { revertTimeline } from './fixtures/version25Timeline';
import { stageLegacyProfile } from './profileCapture';
import { openStationStore } from './store';

const publicKey = (name: string) =>
  computeChannelIdentityKey(
    'meshcore',
    name,
    createHash('sha256').update(name).digest().subarray(0, 16),
  );
const radioKey = (id: number) => id.toString(16).padStart(2, '0').padEnd(64, '0');
type LegacyMessage = [slot: number, key: string | null, receiver: number, body: string];

async function capture(donor: string, target: string, messages: LegacyMessage[]) {
  await mkdir(donor);
  const source = new DatabaseSync(join(donor, 'mesh-client.db'));
  try {
    source.exec(`BEGIN;
      CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,public_key TEXT);
      CREATE TABLE meshcord_channel_floods(radio TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY,channel_idx INTEGER,channel_key TEXT,
        radio_node_id INTEGER,sender_id INTEGER,timestamp INTEGER,payload TEXT,to_node INTEGER);`);
    const addReceiver = source.prepare('INSERT INTO meshcord_channel_floods VALUES(?)');
    for (const receiver of [1, 2]) addReceiver.run(radioKey(receiver));
    source.prepare('INSERT INTO meshcore_contacts VALUES(3,?)').run(radioKey(3));
    const insert = source.prepare(
      'INSERT INTO meshcore_messages VALUES(NULL,?,?,?,3,1700000000,?,?)',
    );
    for (const [slot, key, receiver, body] of messages)
      insert.run(slot, key, receiver, body, slot < 0 ? receiver : null);
    source.exec('COMMIT');
  } finally {
    source.close();
  }
  const preview = await stageLegacyProfile(donor, target);
  return {
    kind: 'profile.apply' as const,
    command_id: randomUUID(),
    capture_id: preview.capture_id,
    digest: preview.digest,
  };
}

it('recovers a retired hashtag only from exact public-key evidence in its own group archive on import and upgrade', async () => {
  const home = await mkdtemp(join(tmpdir(), 'meshcord-hashtag-names-'));
  const target = join(home, 'station');
  const filename = join(target, 'station.sqlite');
  const retired = publicKey('#field-notes');
  let store: ReturnType<typeof openStationStore> | undefined;
  try {
    const first = await capture(join(home, 'first'), target, [
      [7, retired, 1, 'original history'],
      [
        8,
        computeChannelIdentityKey('meshcore', '#private', Buffer.alloc(16, 4)),
        1,
        'private history',
      ],
      [9, publicKey('#dm-only'), 1, 'other history'],
      [10, publicKey('#cross-radio'), 1, 'first radio'],
      [11, publicKey('#cross-source'), 1, 'first source'],
      [0, null, 1, 'try #field-notes, or the #private channel'],
      [-1, null, 1, 'discuss in #dm-only'],
      [0, null, 2, 'visit #cross-radio'],
    ]);
    const second = await capture(join(home, 'second'), target, [
      [7, retired, 1, 'second copy'],
      [0, null, 1, 'visit #cross-source'],
    ]);
    store = openStationStore(filename);
    store.applyProfile(first);
    store.applyProfile(second);
    const before = store.snapshot().conversations;
    const channelNames = (rows: typeof before) =>
      Object.fromEntries(rows.filter((c) => c.kind === 'channel').map((c) => [c.preview, c.name]));
    const expected = {
      'original history': '#field-notes (imported)',
      'private history': 'channel 8 (imported)',
      'other history': 'channel 9 (imported)',
      'first radio': 'channel 10 (imported)',
      'first source': 'channel 11 (imported)',
      'second copy': 'channel 7 (imported)',
    };
    expect(channelNames(before)).toMatchObject(expected);
    const original = before.find((c) => c.preview === 'original history')!;
    expect(original.active).toBe(false);
    expect(store.history(original.conversation_id).messages.map((m) => m.text)).toEqual([
      'original history',
    ]);
    store.close();
    store = undefined;

    const old = new DatabaseSync(filename);
    try {
      old.exec('BEGIN');
      revertTimeline(old);
      old.exec(`DROP VIEW merged_channel_summary; DROP VIEW merged_channel_member; DROP INDEX channel_history_time;
        DROP TABLE air_reading; DROP TABLE air_message; DROP TABLE imported_channel_link; DROP TABLE observed_channel_key; DROP TABLE message_reception;
        DROP TABLE legacy_channel_name;
        UPDATE conversation SET name='channel ' || channel_index || ' (imported)' WHERE fingerprint LIKE 'legacy:%';
        PRAGMA user_version=18; COMMIT;`);
    } finally {
      old.close();
    }
    store = openStationStore(filename);
    const after = store.snapshot().conversations;
    expect(channelNames(after)).toMatchObject(expected);
    expect(after).toEqual(before);
    expect(store.history(original.conversation_id).messages.map((m) => m.text)).toEqual([
      'original history',
    ]);
  } finally {
    store?.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
});
