import type { StatementSync } from 'node:sqlite';

import { LAST_HEARD_MS_THRESHOLD } from '../../shared/lastHeardUnits';
import {
  normalizeMeshcoreChatName,
  parseMeshcoreBracketPrefix,
} from '../../shared/meshcoreReplyWire';
import { archivedReplyIndexes, archivedReplyOwners } from './archivedReplyAttention';

type Sql = (query: string) => StatementSync;
interface Row {
  message_id: string;
  text: string;
  timestamp: number;
  direction: string;
}

export const replyTargetSchema = `
  CREATE TABLE IF NOT EXISTS sent_reply_target(operation_id TEXT PRIMARY KEY REFERENCES operation,
    message_id TEXT NOT NULL REFERENCES message(message_id), seconds INTEGER NOT NULL, name TEXT NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS sent_reply_time ON sent_reply_target(seconds);
  CREATE INDEX IF NOT EXISTS sent_reply_message ON sent_reply_target(message_id);
  ${archivedReplyIndexes}
  PRAGMA user_version=25;`;

/** A wire parent timestamp only identifies a sender inside the same conversation. */
export function replyOwners(
  sql: Sql,
  conversationIds: readonly string[],
  conversation: { peer_key?: string | null; name: string },
  rows: readonly Row[],
): Record<string, boolean> {
  const result = archivedReplyOwners(
    sql,
    rows
      .filter((row) => row.direction === 'inbound' && !row.text.trimStart().startsWith('@['))
      .map((row) => row.message_id),
  );
  const members = JSON.stringify(conversationIds);
  const byTime = sql(`SELECT m.message_id,m.sender,m.direction FROM message m
    WHERE m.conversation_id IN (SELECT value FROM json_each(:members)) AND m.timestamp BETWEEN :start AND :end
      AND (m.direction='inbound' OR NOT EXISTS(SELECT 1 FROM sent_reply_target t WHERE t.message_id=m.message_id))
    UNION ALL SELECT m.message_id,t.name AS sender,m.direction FROM sent_reply_target t
    JOIN message m USING(message_id) JOIN operation o ON o.operation_id=t.operation_id
    WHERE t.seconds=:seconds AND m.conversation_id IN (SELECT value FROM json_each(:members))
    AND o.state IN ('listening','quiet','heard','incomplete','awaiting_ack','acknowledged','ack_timeout')`);
  for (const row of rows) {
    if (row.direction !== 'inbound' || !row.text.trimStart().startsWith('@[')) continue;
    const { targetName, wireReplyKey: key } = parseMeshcoreBracketPrefix(row.text);
    if (!key || !Number.isSafeInteger(key) || !targetName) continue;
    const seconds = key < LAST_HEARD_MS_THRESHOLD;
    const start = seconds ? key * 1000 : key;
    if (start > row.timestamp) continue;
    const target = normalizeMeshcoreChatName(targetName);
    const matches = byTime
      .all({
        members,
        start,
        end: Math.min(seconds ? start + 999 : start, row.timestamp),
        seconds: start / 1000,
      })
      .filter((parent) => {
        if (parent.message_id === row.message_id) return false;
        const sender = String(parent.sender);
        return (
          normalizeMeshcoreChatName(sender) === target ||
          (sender === conversation.peer_key &&
            normalizeMeshcoreChatName(conversation.name) === target)
        );
      });
    if (matches.length)
      result[row.message_id] = matches.every((parent) => parent.direction === 'outbound');
  }
  return result;
}
