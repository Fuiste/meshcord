export const analyzerSchema = `
  CREATE TABLE IF NOT EXISTS analyzer_source(
    source_id TEXT PRIMARY KEY, radio_id TEXT NOT NULL, base_url TEXT NOT NULL, name TEXT NOT NULL,
    enabled INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL,
    state TEXT NOT NULL, error TEXT, last_success_at INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS analyzer_binding(
    source_id TEXT NOT NULL REFERENCES analyzer_source, conversation_id TEXT NOT NULL REFERENCES conversation,
    channel TEXT NOT NULL, fingerprint TEXT NOT NULL, enabled_since INTEGER NOT NULL, cursor INTEGER NOT NULL,
    gap INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(source_id,conversation_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS analyzer_shadow(
    conversation_id TEXT NOT NULL REFERENCES conversation, digest TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE REFERENCES message(message_id) ON DELETE CASCADE,
    seen INTEGER NOT NULL DEFAULT 0, expected_frame TEXT NOT NULL, first_seen INTEGER NOT NULL,
    local_at INTEGER, PRIMARY KEY(conversation_id,digest)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS analyzer_observation(
    source_id TEXT NOT NULL REFERENCES analyzer_source, conversation_id TEXT NOT NULL REFERENCES conversation,
    observation_id TEXT NOT NULL, message_id TEXT NOT NULL REFERENCES message(message_id) ON DELETE CASCADE,
    digest TEXT NOT NULL, at INTEGER NOT NULL, observers TEXT NOT NULL CHECK(json_valid(observers)),
    PRIMARY KEY(source_id,conversation_id,observation_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS analyzer_observation_message ON analyzer_observation(message_id,source_id,at);
  CREATE INDEX IF NOT EXISTS analyzer_shadow_expected ON analyzer_shadow(conversation_id,expected_frame);
  CREATE INDEX IF NOT EXISTS analyzer_shadow_pending ON analyzer_shadow(digest) WHERE local_at IS NULL;
  PRAGMA user_version=32;
`;
