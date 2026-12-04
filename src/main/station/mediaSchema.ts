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
