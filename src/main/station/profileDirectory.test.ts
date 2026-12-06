import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { revertTimeline } from './fixtures/version25Timeline';
import { stageLegacyProfile } from './profileCapture';
import { openStationStore } from './store';

it.each(['import', 'upgrade'])(
  'restores the shared node book and local favorites on %s without granting radio access',
  async (mode) => {
    const home = await mkdtemp(join(tmpdir(), 'station-directory-'));
    const donor = join(home, 'donor');
    const target = join(home, 'station');
    const filename = join(target, 'station.sqlite');
    await mkdir(donor);
    const radio = '01'.padEnd(64, '0'),
      other = '02'.padEnd(64, '0');
    const cached = 'ab'.repeat(32),
      live = 'cd'.repeat(32);
    const source = new DatabaseSync(join(donor, 'mesh-client.db'));
    let store: ReturnType<typeof openStationStore> | undefined;
    const capture = async () => {
      const preview = await stageLegacyProfile(donor, target);
      return {
        kind: 'profile.apply' as const,
        command_id: randomUUID(),
        capture_id: preview.capture_id,
        digest: preview.digest,
      };
    };
    try {
      source.exec(`CREATE TABLE meshcord_channel_floods(radio TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY);
      CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,public_key TEXT,adv_name TEXT,nickname TEXT,
        contact_type INTEGER,adv_lat REAL,adv_lon REAL,last_advert INTEGER,on_radio INTEGER,favorited INTEGER);`);
      const register = source.prepare('INSERT INTO meshcord_channel_floods VALUES(?)');
      register.run(radio);
      register.run(other);
      const add = source.prepare(
        'INSERT INTO meshcore_contacts VALUES(NULL,?,?,?,1,?,?,1700000000,1,?)',
      );
      add.run(cached, 'original name', 'field node', 0, -122, 1);
      add.run(live, 'old name', null, 0, 0, 0);
      add.run('invalid', 'bad key', null, 0, 0, 1);
      const first = await capture();
      store = openStationStore(filename);
      store.applyProfile(first);
      if (mode === 'upgrade') {
        store.close();
        store = undefined;
        const old = new DatabaseSync(filename);
        revertTimeline(old);
        old.exec(`DELETE FROM friend; DELETE FROM contact;
        DROP VIEW merged_channel_summary; DROP VIEW merged_channel_member; DROP INDEX channel_history_time;
        DROP TABLE air_reading; DROP TABLE air_message; DROP TABLE imported_channel_link; DROP TABLE observed_channel_key; DROP TABLE message_reception;
        PRAGMA user_version=19;`);
        old.close();
        store = openStationStore(filename);
      }
      const item = {
        public_key: live,
        name: 'live name',
        type: 1,
        flags: 0,
        last_advert_seconds: 1700000099,
      };
      store.reconcileContacts(radio, [item]);
      expect(store.contacts(radio, { search: 'field' })).toMatchObject({
        total: 2,
        on_radio: 1,
        located: 1,
        contacts: [
          { public_key: cached, active: false, favorite: true, latitude: 0, longitude: -122 },
        ],
      });
      expect(store.snapshot().directory_radios).toEqual([radio, other]);
      expect(store.friends(radio).friends.map((f) => f.peer_key)).toEqual([cached]);
      expect(store.contact(radio, live)).toMatchObject({ name: 'live name', active: true });
      expect(store.contact(other, live)).toMatchObject({ name: 'old name', active: false });
      const thread = store.openDirect(radio, cached);
      expect(thread.active).toBe(false);
      expect(() =>
        store!.accept({
          kind: 'chat.send',
          radio_id: radio,
          conversation_id: thread.conversation_id,
          command_id: randomUUID(),
          text: 'offline',
        }),
      ).toThrow();
      store.directoryCommand({
        kind: 'friend.set',
        radio_id: radio,
        peer_key: cached,
        command_id: randomUUID(),
        pinned: false,
      });
      add.run('ef'.repeat(32), 'another node', null, 1, 1, 0);
      store.applyProfile(await capture());
      store.reconcileContacts(radio, []);
      expect(store.contacts(radio)).toMatchObject({ total: 3, on_radio: 0 });
      expect(store.friends(radio).friends).toEqual([]);
      expect(store.friends(other).friends.map((f) => f.peer_key)).toEqual([cached]);
    } finally {
      store?.close();
      source.close();
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
    }
  },
);
