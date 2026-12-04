/** Rebuild foreign-key parents and their children together. Existing row IDs and event cursors survive. */
export const contactsSchema = `
  CREATE TABLE contact(
    radio_id TEXT NOT NULL, public_key TEXT NOT NULL, name TEXT NOT NULL, type INTEGER NOT NULL,
    latitude REAL, longitude REAL, last_advert INTEGER, updated_at INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,sync_token TEXT NOT NULL,flags INTEGER NOT NULL,modified_seconds INTEGER,
    PRIMARY KEY(radio_id,public_key),
    CHECK((latitude IS NULL)=(longitude IS NULL))
  ) STRICT;
  CREATE INDEX scoped_contact_prefix ON contact(radio_id,substr(public_key,1,12),active);
  CREATE INDEX scoped_contact_listing ON contact(radio_id,active,name COLLATE NOCASE,public_key);
  CREATE TABLE contact_inventory(radio_id TEXT PRIMARY KEY, verified INTEGER NOT NULL) STRICT;
  CREATE INDEX direct_prefix ON unresolved_direct(radio_id,peer_prefix,seq);
  CREATE TABLE conversation(
    conversation_id TEXT PRIMARY KEY, radio_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('channel','direct')), name TEXT NOT NULL,
    channel_index INTEGER, fingerprint TEXT, peer_key TEXT,
    active INTEGER NOT NULL DEFAULT 1,last_seq INTEGER NOT NULL DEFAULT 0,
    inbound_total INTEGER NOT NULL DEFAULT 0,read_total INTEGER NOT NULL DEFAULT 0,
    CHECK((kind='channel' AND channel_index IS NOT NULL AND fingerprint IS NOT NULL AND peer_key IS NULL)
       OR (kind='direct' AND channel_index IS NULL AND fingerprint IS NULL AND peer_key IS NOT NULL)),
    UNIQUE(radio_id,channel_index,fingerprint), UNIQUE(radio_id,peer_key),
    FOREIGN KEY(radio_id,peer_key) REFERENCES contact(radio_id,public_key)
  ) STRICT;
  INSERT INTO conversation(conversation_id,radio_id,kind,name,channel_index,fingerprint,active,last_seq,inbound_total,read_total)
    SELECT conversation_id,radio_id,'channel',name,channel_index,fingerprint,active,last_seq,inbound_total,read_total FROM channel;

  CREATE TABLE next_message(
    seq INTEGER PRIMARY KEY,message_id TEXT NOT NULL UNIQUE,conversation_id TEXT NOT NULL REFERENCES conversation,
    frame_id TEXT,sender TEXT NOT NULL,text TEXT NOT NULL,timestamp INTEGER NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),inbound_count INTEGER NOT NULL,
    UNIQUE(conversation_id,frame_id)
  ) STRICT;
  INSERT INTO next_message SELECT * FROM message;
  CREATE TABLE next_operation(
    operation_id TEXT PRIMARY KEY,command_id TEXT NOT NULL UNIQUE,payload TEXT NOT NULL,
    radio_id TEXT NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversation,message_id TEXT NOT NULL REFERENCES next_message(message_id),
    attempt INTEGER NOT NULL,state TEXT NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(message_id,attempt)
  ) STRICT;
  INSERT INTO next_operation SELECT * FROM operation;
  CREATE TABLE next_repeat_digest(digest TEXT NOT NULL,operation_id TEXT NOT NULL REFERENCES next_operation,PRIMARY KEY(digest,operation_id)) STRICT;
  INSERT INTO next_repeat_digest SELECT * FROM repeat_digest;
  DROP TABLE repeat_digest;
  DROP TABLE operation;
  DROP TABLE message;
  DROP TABLE channel;
  ALTER TABLE next_operation RENAME TO operation;
  ALTER TABLE next_message RENAME TO message;
  ALTER TABLE next_repeat_digest RENAME TO repeat_digest;
  CREATE UNIQUE INDEX active_slot ON conversation(radio_id,channel_index) WHERE kind='channel' AND active=1;
  CREATE INDEX sidebar_order ON conversation(last_seq DESC,conversation_id);
  CREATE INDEX radio_sidebar_order ON conversation(radio_id,last_seq DESC,conversation_id);
  CREATE INDEX timeline ON message(conversation_id,seq DESC);
  CREATE INDEX pending_radio_operations ON operation(radio_id,state);

  CREATE TABLE dm_receipt(
    operation_id TEXT PRIMARY KEY REFERENCES operation,radio_id TEXT NOT NULL,session_id TEXT NOT NULL,code INTEGER,
    timeout_ms INTEGER,round_trip_ms INTEGER,observed_at INTEGER
  ) STRICT;
  CREATE INDEX scoped_receipt ON dm_receipt(radio_id,session_id,code);
  CREATE TABLE early_receipt(operation_id TEXT NOT NULL REFERENCES dm_receipt,code INTEGER NOT NULL,
    round_trip_ms INTEGER NOT NULL,observed_at INTEGER NOT NULL,PRIMARY KEY(operation_id,code)) STRICT;
  CREATE TABLE direct_origin(radio_id TEXT NOT NULL,frame_id TEXT NOT NULL,message_id TEXT NOT NULL,peer_prefix TEXT NOT NULL,sender_prefix TEXT,text_type INTEGER NOT NULL,PRIMARY KEY(radio_id,frame_id)) STRICT;
`;
