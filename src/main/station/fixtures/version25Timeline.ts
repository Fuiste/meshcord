import type { DatabaseSync } from 'node:sqlite';

import { mergedSummaryVersion21 } from '../profileChannelThreads';

/** Remove the additive import schema when recreating profiles from older releases. */
export function revertPublication(db: DatabaseSync) {
  db.exec(`DROP VIEW published_migration_message; DROP VIEW published_conversation; DROP VIEW published_conflict;
    DROP VIEW published_record; DROP VIEW published_message; DROP TABLE import_rejected; DROP TABLE import_target;
    DROP TABLE import_progress; DROP INDEX staged_messages; DROP INDEX staged_records; DROP INDEX staged_conflicts;
    ALTER TABLE message DROP COLUMN import_capture; ALTER TABLE migration_record DROP COLUMN import_capture;
    ALTER TABLE migration_conflict DROP COLUMN import_capture; PRAGMA user_version=28;`);
}

/** Start upgrade tests with the message schema that shipped in 2.0.0. */
export function revertTimeline(db: DatabaseSync) {
  revertPublication(db);
  db.exec(`DROP VIEW merged_channel_summary;
    DROP INDEX conversation_history;
    ALTER TABLE message DROP COLUMN position;
    ALTER TABLE message DROP COLUMN live;
    ALTER TABLE message DROP COLUMN observed_at;
    ALTER TABLE unresolved_direct DROP COLUMN observed_at;
    ${mergedSummaryVersion21}
    PRAGMA user_version=25;`);
}
