import type { DatabaseSync, StatementSync } from 'node:sqlite';

type Sql = (query: string) => StatementSync;
export const profilePublicationSchema = `
  ALTER TABLE message ADD COLUMN import_capture TEXT;
  ALTER TABLE migration_record ADD COLUMN import_capture TEXT;
  ALTER TABLE migration_conflict ADD COLUMN import_capture TEXT;
  CREATE INDEX staged_messages ON message(import_capture,seq) WHERE import_capture IS NOT NULL;
  CREATE INDEX staged_records ON migration_record(import_capture,seq) WHERE import_capture IS NOT NULL;
  CREATE INDEX staged_conflicts ON migration_conflict(import_capture) WHERE import_capture IS NOT NULL;
  CREATE TABLE import_progress(capture TEXT PRIMARY KEY,digest TEXT NOT NULL,archive_after INTEGER NOT NULL DEFAULT 0,
    route_after INTEGER NOT NULL DEFAULT 0,message_after INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE import_target(capture TEXT NOT NULL,route INTEGER NOT NULL,conversation TEXT,radio TEXT NOT NULL,
    peer TEXT,inbound_base INTEGER NOT NULL,received INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(capture,route)) STRICT;
  CREATE INDEX pending_direct_peer ON import_target(radio,peer) WHERE peer IS NOT NULL;
  CREATE INDEX pending_target_counts ON import_target(capture,conversation);
  CREATE TABLE import_rejected(capture TEXT NOT NULL,conversation TEXT NOT NULL,PRIMARY KEY(capture,conversation)) STRICT;
  CREATE VIEW published_message AS SELECT m.* FROM message m WHERE m.import_capture IS NULL OR (
    EXISTS(SELECT 1 FROM migration_run r WHERE r.capture_id=m.import_capture) AND NOT EXISTS(
      SELECT 1 FROM import_rejected b WHERE b.capture=m.import_capture AND b.conversation=m.conversation_id));
  CREATE VIEW published_record AS SELECT m.* FROM migration_record m WHERE m.import_capture IS NULL OR
    EXISTS(SELECT 1 FROM migration_run r WHERE r.capture_id=m.import_capture);
  CREATE VIEW published_conflict AS SELECT m.rowid AS seq,m.* FROM migration_conflict m WHERE m.import_capture IS NULL OR
    EXISTS(SELECT 1 FROM migration_run r WHERE r.capture_id=m.import_capture);
  CREATE VIEW published_conversation AS SELECT * FROM conversation WHERE radio_id<>'@pending';
  CREATE VIEW published_migration_message AS SELECT i.* FROM migration_message i
    JOIN published_message m ON m.message_id=i.message_id;
  PRAGMA user_version=29;`;

// A real contact opening a thread during staging claims its reserved id before any live message is saved.
export function claimImportedDirect(
  sql: Sql,
  radio: string,
  peer: string,
  name: string,
  active: boolean,
) {
  const target =
    sql(`SELECT c.conversation_id FROM import_target t JOIN conversation c ON c.conversation_id=t.conversation
    WHERE t.radio=? AND t.peer=? AND c.radio_id='@pending' LIMIT 1`).get(radio, peer);
  if (!target) return;
  const id = String(target.conversation_id);
  sql(`UPDATE conversation SET radio_id=?,kind='direct',name=?,peer_key=?,active=?,channel_index=NULL,fingerprint=NULL
    WHERE conversation_id=?`).run(radio, name, peer, Number(active), id);
  return id;
}

/** Discard a previous unfinished publication incrementally. Existing and live-owned rows have no staging marker. */
export function* discardCapture(sql: Sql, transaction: <T>(f: () => T) => T, capture: string) {
  for (;;) {
    const count = transaction(() => {
      const ids = sql('SELECT message_id FROM message WHERE import_capture=? LIMIT 96').all(
        capture,
      );
      if (!ids.length) return 0;
      const keys = JSON.stringify(ids.map((r) => String(r.message_id)));
      sql('DELETE FROM migration_message WHERE message_id IN (SELECT value FROM json_each(?))').run(
        keys,
      );
      sql(
        "DELETE FROM message_reception WHERE frame_id IN (SELECT 'migration:'||value FROM json_each(?))",
      ).run(keys);
      sql('DELETE FROM message WHERE message_id IN (SELECT value FROM json_each(?))').run(keys);
      return ids.length;
    });
    if (!count) break;
    yield;
  }
  for (const table of ['migration_record', 'migration_conflict']) {
    while (
      transaction(
        () =>
          sql(
            `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE import_capture=? LIMIT 96)`,
          ).run(capture).changes,
      )
    )
      yield;
  }
  transaction(() => {
    sql(
      "DELETE FROM conversation WHERE radio_id='@pending' AND conversation_id IN (SELECT conversation FROM import_target WHERE capture=?)",
    ).run(capture);
    sql('DELETE FROM import_target WHERE capture=?').run(capture);
    sql('DELETE FROM import_progress WHERE capture=?').run(capture);
  });
}

export function stripIncompleteImports(db: DatabaseSync) {
  if (
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='import_progress'").get()
  )
    return;
  const pending = db.prepare('SELECT capture FROM import_progress').all();
  if (!pending.length) return;
  db.exec('PRAGMA secure_delete=ON;BEGIN');
  try {
    const statements = new Map<string, StatementSync>();
    const sql = (q: string) => {
      let stmt = statements.get(q);
      if (!stmt) {
        stmt = db.prepare(q);
        statements.set(q, stmt);
      }
      return stmt;
    };
    for (const row of pending) {
      const steps = discardCapture(sql, (fn) => fn(), String(row.capture));
      while (!steps.next().done) {
        /* private export has no live readers */
      }
    }
    db.exec("INSERT INTO message_search(message_search) VALUES('rebuild');COMMIT;VACUUM");
  } catch (cause) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw cause;
  }
}
