import type { StatementSync } from 'node:sqlite';

import { normalizeMeshcoreChatName } from '../../shared/meshcoreReplyWire';

// Cascadia persisted packet IDs when known, falling back to the original timestamp.
const parentKey = (record: string) =>
  `COALESCE(${record}->>'$.packet_id', ${record}->>'$.timestamp')`;

export const archivedReplyIndexes = `
  CREATE INDEX IF NOT EXISTS archived_reply_child ON migration_message(message_id);
  CREATE INDEX IF NOT EXISTS archived_reply_parent ON migration_record(source_id,radio_id,${parentKey('record')})
    WHERE kind='messages';`;

export function archivedReplyOwners(
  sql: (query: string) => StatementSync,
  ids: string[],
): Record<string, boolean> {
  if (!ids.length) return {};
  const owners = new Map<string, boolean>();
  // Start at this page's ids. Most live rows have no donor mapping; stop at that indexed miss.
  // The subsequent published record and message joins enforce visibility during an import.
  const parents = sql(`WITH children AS MATERIALIZED (
      SELECT c.message_id,c.source_id,c.radio_id,c.conversation_id,m.timestamp,
        r.record->>'$.reply_id' AS target_key,r.record->>'$.reply_preview_sender' AS target_name
      FROM json_each(?) page CROSS JOIN migration_message AS c INDEXED BY archived_reply_child ON c.message_id=page.value
      CROSS JOIN published_record r ON r.source_id=c.source_id AND r.kind='messages' AND r.source_key=c.source_key
      CROSS JOIN published_message m ON m.message_id=c.message_id
      WHERE json_type(r.record,'$.reply_id')='integer' AND r.record->>'$.reply_id'>0
    )
    SELECT c.message_id,c.target_name,m.sender,m.direction FROM children c
    CROSS JOIN published_record p ON p.source_id=c.source_id AND p.radio_id=c.radio_id AND p.kind='messages'
      AND ${parentKey('p.record')} IN (
        c.target_key,
        CASE WHEN c.target_key BETWEEN 1000000000 AND 9999999999 THEN c.target_key*1000 END,
        CASE WHEN c.target_key>=1000000000000 AND c.target_key%1000=0 THEN c.target_key/1000 END
      )
      AND (${parentKey('p.record')}=c.target_key OR p.record->>'$.packet_id' IS NULL)
    JOIN published_migration_message parent ON parent.source_id=p.source_id AND parent.source_key=p.source_key
      AND parent.conversation_id=c.conversation_id AND parent.radio_id=c.radio_id
    JOIN published_message m ON m.message_id=parent.message_id AND m.message_id<>c.message_id AND m.timestamp<=c.timestamp`).all(
    JSON.stringify(ids),
  );
  for (const parent of parents) {
    const target = normalizeMeshcoreChatName(String(parent.target_name ?? ''));
    if (target && normalizeMeshcoreChatName(String(parent.sender)) !== target) continue;
    const id = String(parent.message_id);
    owners.set(id, (owners.get(id) ?? true) && parent.direction === 'outbound');
  }
  return Object.fromEntries(owners);
}
