import type { DatabaseSync } from 'node:sqlite';

import { advertSchema, backfillAdverts } from './advertStore';
import { analyzerSchema } from './analyzerSchema';
import { restoreRetainedReadings } from './archiveReception';
import { bleDeviceSchema } from './bleDeviceSchema';
import { boardSchema } from './boardSchema';
import { channelEvidenceSchema } from './channelEvidence';
import { contactsSchema } from './contactsSchema';
import { directorySchema } from './directoryBook';
import { identitySchema } from './identityStore';
import { incidentSchema } from './incidentBook';
import { instrumentSchema } from './instrumentStore';
import { mediaPartReceptionSchema } from './mediaPartReception';
import { mediaFetchAttemptsSchema, mediaReceptionSchema, mediaSchema } from './mediaSchema';
import { messageAirSchema } from './messageAir';
import { messageReceptionSchema } from './messageReception';
import { messageTimelineSchema } from './messageTimeline';
import { backfillNodeReceipts, nodeSchema } from './nodeProjection';
import { packetSchema } from './packetStore';
import { profileChannelNamesSchema } from './profileChannelNames';
import { profileChannelThreadsSchema, seedVerifiedPublicThreads } from './profileChannelThreads';
import { restoreProfileDirectory } from './profileDirectory';
import { restoreImportedHashtagNames } from './profileHashtagNames';
import { profilePublicationSchema } from './profilePublication';
import { profileSchema } from './profileSchema';
import { replyTargetSchema } from './replyAttention';
import { scheduleSchema } from './scheduleSchema';
import { searchSchema } from './search';
import { serialDeviceSchema } from './serialDeviceSchema';

// This database has its own filename and version history, independent of the desktop import source.
const versionOne = `
  CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE device (
    device_id TEXT PRIMARY KEY,host TEXT NOT NULL,port INTEGER NOT NULL,radio_id TEXT,
    UNIQUE(host,port)
  ) STRICT;
  CREATE TABLE channel (
    conversation_id TEXT PRIMARY KEY,
    radio_id TEXT NOT NULL, channel_index INTEGER NOT NULL, fingerprint TEXT NOT NULL, name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, last_seq INTEGER NOT NULL DEFAULT 0,
    inbound_total INTEGER NOT NULL DEFAULT 0, read_total INTEGER NOT NULL DEFAULT 0,
    UNIQUE(radio_id,channel_index,fingerprint)
  ) STRICT;
  CREATE UNIQUE INDEX active_slot ON channel(radio_id,channel_index) WHERE active=1;
  CREATE INDEX sidebar_order ON channel(last_seq DESC,conversation_id);
  CREATE INDEX radio_sidebar_order ON channel(radio_id,last_seq DESC,conversation_id);

  CREATE TABLE message (
    seq INTEGER PRIMARY KEY,
    message_id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL REFERENCES channel,
    frame_id TEXT, sender TEXT NOT NULL, text TEXT NOT NULL, timestamp INTEGER NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
    inbound_count INTEGER NOT NULL,
    UNIQUE(conversation_id,frame_id)
  ) STRICT;
  CREATE INDEX timeline ON message(conversation_id,seq DESC);

  CREATE TABLE unresolved_direct (
    seq INTEGER PRIMARY KEY, message_id TEXT NOT NULL UNIQUE, radio_id TEXT NOT NULL,
    peer_prefix TEXT NOT NULL, sender_prefix TEXT, text TEXT NOT NULL, text_type INTEGER NOT NULL,
    timestamp INTEGER NOT NULL, frame_id TEXT NOT NULL, UNIQUE(radio_id, frame_id)
  ) STRICT;
  CREATE INDEX unresolved_inbox ON unresolved_direct(radio_id,seq DESC);

  CREATE TABLE operation (
    operation_id TEXT PRIMARY KEY, command_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL,
    radio_id TEXT NOT NULL, conversation_id TEXT NOT NULL REFERENCES channel,
    message_id TEXT NOT NULL REFERENCES message(message_id), attempt INTEGER NOT NULL,
    state TEXT NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(message_id,attempt)
  ) STRICT;
  CREATE INDEX pending_radio_operations ON operation(radio_id,state);
  CREATE TABLE repeat_digest (
    digest TEXT NOT NULL,operation_id TEXT NOT NULL REFERENCES operation,
    PRIMARY KEY(digest,operation_id)
  ) STRICT;

  CREATE TABLE change_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
    radio_id TEXT NOT NULL, conversation_id TEXT, entity_id TEXT NOT NULL
  ) STRICT;
  PRAGMA user_version=1;
`;

export function initializeStore(db: DatabaseSync, generation: string) {
  db.exec(
    'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;',
  );
  const schema = db.prepare('PRAGMA user_version').get();
  const latestVersion = 32;
  if (schema?.user_version === latestVersion) return;
  if (
    !schema ||
    typeof schema.user_version !== 'number' ||
    schema.user_version < 0 ||
    schema.user_version > latestVersion
  )
    throw new Error('Unsupported station database version');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (schema.user_version === 0) {
      db.exec(versionOne);
      db.prepare("INSERT INTO metadata(key,value) VALUES('generation',?)").run(generation);
    }
    if (schema.user_version < 2)
      db.exec(`
      CREATE TABLE control (
        command_id TEXT PRIMARY KEY, payload TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending','complete','failed')),
        result TEXT, code TEXT, message TEXT
      ) STRICT;
      ALTER TABLE change_log RENAME TO previous_change_log;
      CREATE TABLE change_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
        radio_id TEXT, conversation_id TEXT, entity_id TEXT NOT NULL
      ) STRICT;
      INSERT INTO change_log SELECT * FROM previous_change_log;
      DROP TABLE previous_change_log;
      PRAGMA user_version=2;
    `);
    if (schema.user_version < 3) db.exec(instrumentSchema);
    if (schema.user_version < 4) db.exec(serialDeviceSchema);
    if (schema.user_version < 5) {
      db.exec(contactsSchema);
      db.exec('PRAGMA user_version=5');
    }
    if (schema.user_version < 6) {
      db.exec(boardSchema);
      db.exec('PRAGMA user_version=6');
    }
    if (schema.user_version < 7) {
      db.exec(mediaSchema);
      db.exec('PRAGMA user_version=7');
    }
    if (schema.user_version < 8) {
      db.exec(searchSchema);
      db.exec('PRAGMA user_version=8');
    }
    if (schema.user_version < 9) db.exec(profileSchema);
    if (schema.user_version < 10) db.exec(bleDeviceSchema);
    if (schema.user_version < 11)
      db.exec(`ALTER TABLE conversation ADD COLUMN muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0,1));
      CREATE INDEX eligible_unread ON conversation(radio_id,kind,peer_key) WHERE muted=0 AND inbound_total>read_total;
      PRAGMA user_version=11;`);
    if (schema.user_version < 12) db.exec(packetSchema);
    if (schema.user_version < 13) db.exec(channelEvidenceSchema);
    if (schema.user_version < 14) db.exec(scheduleSchema);
    if (schema.user_version < 15) db.exec(directorySchema);
    if (schema.user_version < 16) db.exec(incidentSchema);
    if (schema.user_version < 17) db.exec(identitySchema);
    if (schema.user_version < 18)
      db.exec('ALTER TABLE message ADD COLUMN channel_scope TEXT; PRAGMA user_version=18;');
    if (schema.user_version < 19) {
      db.exec(profileChannelNamesSchema);
      for (const row of db
        .prepare('SELECT DISTINCT source_id,radio_id FROM migration_message')
        .all()) {
        restoreImportedHashtagNames(
          (query) => db.prepare(query),
          String(row.source_id),
          String(row.radio_id),
        );
      }
    }
    if (schema.user_version < 20) {
      db.exec(`UPDATE contact SET active=0 WHERE sync_token='import';
        UPDATE conversation SET active=0 WHERE kind='direct' AND EXISTS
          (SELECT 1 FROM contact c WHERE c.radio_id=conversation.radio_id AND c.public_key=conversation.peer_key AND c.sync_token='import');
        DELETE FROM metadata WHERE key LIKE 'contact-summary:%';
        PRAGMA user_version=20;`);
      const sql = (query: string) => db.prepare(query);
      for (const row of sql(
        "SELECT DISTINCT source_id FROM migration_record WHERE kind='contacts'",
      ).all())
        restoreProfileDirectory(sql, String(row.source_id));
    }
    if (schema.user_version < 21) {
      db.exec(profileChannelThreadsSchema);
      seedVerifiedPublicThreads((query) => db.prepare(query));
    }
    if (schema.user_version < 22) db.exec(messageReceptionSchema);
    if (schema.user_version < 23) db.exec(messageAirSchema);
    if (schema.user_version < 24) {
      db.exec(`ALTER TABLE air_reading ADD COLUMN relay_prefix TEXT;
        CREATE INDEX IF NOT EXISTS repeat_by_operation ON repeat_digest(operation_id);
        PRAGMA user_version=24;`);
      restoreRetainedReadings(db);
    }
    if (schema.user_version < 25) db.exec(replyTargetSchema);
    if (schema.user_version < 26) db.exec(messageTimelineSchema);
    if (schema.user_version < 27) {
      if (
        !db
          .prepare('PRAGMA table_info(control)')
          .all()
          .some((row) => row.name === 'requested_at')
      )
        db.exec('ALTER TABLE control ADD COLUMN requested_at INTEGER;');
      db.exec(nodeSchema);
      backfillNodeReceipts((query) => db.prepare(query));
    }
    if (schema.user_version < 28) {
      db.exec(advertSchema);
      backfillAdverts((query) => db.prepare(query), Date.now());
    }
    if (schema.user_version < 29) db.exec(profilePublicationSchema);
    if (schema.user_version < 30) db.exec(mediaReceptionSchema);
    if (schema.user_version < 31) {
      if (
        !db
          .prepare('PRAGMA table_info(media_reception)')
          .all()
          .some((r) => r.name === 'fetch_attempts')
      )
        db.exec(mediaFetchAttemptsSchema);
      db.exec(mediaPartReceptionSchema);
      db.exec('PRAGMA user_version=31;');
    }
    if (schema.user_version < 32) db.exec(analyzerSchema);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
