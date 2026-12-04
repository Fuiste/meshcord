export const profileSchema = `
  CREATE TABLE migration_record(seq INTEGER PRIMARY KEY,source_id TEXT NOT NULL,kind TEXT NOT NULL,source_key TEXT NOT NULL,radio_id TEXT,record TEXT NOT NULL,UNIQUE(source_id,kind,source_key)) STRICT;
  CREATE INDEX imported_kind_page ON migration_record(kind,seq);
  CREATE INDEX existing_live_thread ON message(conversation_id) WHERE frame_id IS NULL OR frame_id NOT GLOB 'migration:*';
  CREATE TABLE migration_conflict(source_id TEXT NOT NULL,kind TEXT NOT NULL,source_key TEXT NOT NULL,digest TEXT NOT NULL,radio_id TEXT,record TEXT NOT NULL,PRIMARY KEY(source_id,kind,source_key,digest)) STRICT;
  CREATE TABLE migration_run(capture_id TEXT PRIMARY KEY,source_id TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL) STRICT;
  CREATE TABLE migration_message(source_id TEXT NOT NULL,source_key TEXT NOT NULL,message_id TEXT NOT NULL REFERENCES message(message_id),view TEXT NOT NULL,radio_id TEXT NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),received_at INTEGER NOT NULL,PRIMARY KEY(source_id,source_key)) STRICT;
  CREATE INDEX migration_views ON migration_message(source_id,view,radio_id,conversation_id,received_at);
  CREATE TABLE migration_draft(conversation_id TEXT PRIMARY KEY REFERENCES conversation(conversation_id),body TEXT NOT NULL) STRICT;
  PRAGMA user_version=9;
`;
