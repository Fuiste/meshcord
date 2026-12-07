import type { DatabaseSync } from 'node:sqlite';

import { mergedSummaryVersion21 } from '../profileChannelThreads';

/** Start upgrade tests with the message schema that shipped in 2.0.0. */
export function revertTimeline(db: DatabaseSync) {
  db.exec(`DROP VIEW merged_channel_summary;
    DROP INDEX conversation_history;
    ALTER TABLE message DROP COLUMN position;
    ALTER TABLE message DROP COLUMN live;
    ALTER TABLE message DROP COLUMN observed_at;
    ALTER TABLE unresolved_direct DROP COLUMN observed_at;
    ${mergedSummaryVersion21}
    PRAGMA user_version=25;`);
}
