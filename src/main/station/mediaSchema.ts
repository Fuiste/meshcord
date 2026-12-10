export const mediaSchema = `
  CREATE TABLE media_artifact(
    artifact_id TEXT PRIMARY KEY,radio_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES conversation, sid INTEGER NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('self','remote')),sender TEXT NOT NULL,
    envelope TEXT NOT NULL, created_at INTEGER NOT NULL,serve_until INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,requested INTEGER NOT NULL DEFAULT 0,
    allow_cleartext INTEGER NOT NULL DEFAULT 0, ambiguous INTEGER NOT NULL DEFAULT 0,
    announcement_command TEXT, UNIQUE(radio_id,conversation_id,sid)
  ) STRICT;
  CREATE INDEX media_sidebar ON media_artifact(conversation_id,created_at,artifact_id);
  CREATE INDEX media_session ON media_artifact(radio_id,sid);
  CREATE TABLE media_part(
    artifact_id TEXT NOT NULL REFERENCES media_artifact ON DELETE CASCADE, ordinal INTEGER NOT NULL,
    body BLOB NOT NULL, PRIMARY KEY(artifact_id,ordinal)
  ) STRICT;
`;

export const mediaReceptionSchema = `
  CREATE TABLE IF NOT EXISTS media_photo_policy(
    conversation_id TEXT PRIMARY KEY REFERENCES conversation ON DELETE CASCADE,
    enabled_since INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS media_reception(
    artifact_id TEXT PRIMARY KEY REFERENCES media_artifact ON DELETE CASCADE,
    observed_at INTEGER, eligible_since INTEGER, last_part_at INTEGER,
    attempt_at INTEGER, command_id TEXT, attempt_status TEXT CHECK(attempt_status IN ('sending','accepted','failed')),
    auto_attempts INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS media_auto_candidate ON media_reception(eligible_since,observed_at)
    WHERE eligible_since IS NOT NULL;
  CREATE INDEX IF NOT EXISTS media_recent_attempt ON media_reception(attempt_at) WHERE attempt_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS media_recent_part ON media_reception(last_part_at) WHERE last_part_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS media_message_photo ON media_artifact(conversation_id,sid);
  PRAGMA user_version=30;`;

// Older stations sent one fixed request format. A previously requested artifact should
// start with a retry after migration, including v29 artifacts without a reception row.
export const mediaFetchAttemptsSchema = `
  ALTER TABLE media_reception ADD COLUMN fetch_attempts INTEGER NOT NULL DEFAULT 0;
  INSERT INTO media_reception(artifact_id,fetch_attempts)
    SELECT artifact_id,1 FROM media_artifact WHERE requested
    ON CONFLICT(artifact_id) DO UPDATE SET fetch_attempts=max(1,media_reception.auto_attempts);`;
