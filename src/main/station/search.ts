import { createHash } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { analyzerEvidence } from './analyzerMessages';
import { type StationMessage, StationStoreError } from './storeTypes';

export const searchSchema = `
  CREATE VIRTUAL TABLE message_search USING fts5(text,sender,content='message',content_rowid='seq');
  INSERT INTO message_search(message_search) VALUES('rebuild');
  CREATE TRIGGER message_search_insert AFTER INSERT ON message BEGIN
    INSERT INTO message_search(rowid,text,sender) VALUES(new.seq,new.text,new.sender);
  END;
  CREATE TRIGGER message_search_delete AFTER DELETE ON message BEGIN
    INSERT INTO message_search(message_search,rowid,text,sender) VALUES('delete',old.seq,old.text,old.sender);
  END;
  CREATE TRIGGER message_search_update AFTER UPDATE OF text,sender ON message BEGIN
    INSERT INTO message_search(message_search,rowid,text,sender) VALUES('delete',old.seq,old.text,old.sender);
    INSERT INTO message_search(rowid,text,sender) VALUES(new.seq,new.text,new.sender);
  END;
`;

export interface SearchPage {
  radio_id: string;
  query: string;
  conversation_id?: string;
  before?: string;
  limit?: number;
}
export function searchMessages(
  sql: (query: string) => StatementSync,
  generation: string,
  page: SearchPage,
) {
  const query = page.query.trim();
  const limit = page.limit ?? 50;
  if (
    !query.length ||
    query.length > 128 ||
    query.includes('\0') ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    throw new StationStoreError(
      'invalid_input',
      'search requires 1–128 characters and up to 200 results',
    );
  const scope = createHash('sha256')
    .update(JSON.stringify([generation, page.radio_id, page.conversation_id ?? '', query]))
    .digest('hex')
    .slice(0, 32);
  let cursor: number[] = [];
  if (page.before) {
    const [owner, seq, ...rest] = page.before.split('.');
    const before = Number(seq);
    if (owner !== scope || rest.length || !Number.isSafeInteger(before) || before <= 0)
      throw new StationStoreError('invalid_input', 'invalid search page token');
    const anchor = sql('SELECT live,position FROM published_message WHERE seq=?').get(before);
    if (!anchor) throw new StationStoreError('invalid_input', 'invalid search page token');
    cursor = [Number(anchor.live), Number(anchor.position), before];
  }
  // The user supplies a literal phrase. FTS operators, including quotation marks, have no special meaning.
  const phrase = '"' + query.replaceAll('"', '""') + '"';
  const filter = page.conversation_id ? ' AND (m.conversation_id=? OR link.live_id=?)' : '';
  const rows = sql(
    `SELECT m.seq,m.message_id,c.conversation_id,m.sender,m.text,m.timestamp,m.observed_at,m.direction,c.name AS conversation_name
    FROM message_search JOIN published_message m ON m.seq=message_search.rowid
    LEFT JOIN imported_channel_link link ON link.archive_id=m.conversation_id
    JOIN conversation c ON c.conversation_id=coalesce(link.live_id,m.conversation_id)
    WHERE message_search MATCH ? AND c.radio_id=?` +
      (cursor.length ? ' AND (m.live,m.position,m.seq)<(?,?,?)' : '') +
      filter +
      ' ORDER BY m.live DESC,m.position DESC,m.seq DESC LIMIT ?',
  ).all(
    phrase,
    page.radio_id,
    ...cursor,
    ...(page.conversation_id ? [page.conversation_id, page.conversation_id] : []),
    limit + 1,
  );
  const pageRows = rows.slice(0, limit);
  const evidence = analyzerEvidence(
    sql,
    pageRows.map((r) => String(r.message_id)),
  );
  const items = pageRows.map((row) => ({
    message_id: String(row.message_id),
    ...(evidence.has(String(row.message_id))
      ? { observation: evidence.get(String(row.message_id))! }
      : {}),
    conversation_id: String(row.conversation_id),
    sender: String(row.sender),
    text: String(row.text),
    timestamp: Number(row.timestamp),
    observed_at: row.observed_at === null ? null : Number(row.observed_at),
    direction: row.direction as StationMessage['direction'],
    conversation_name: String(row.conversation_name),
  }));
  return {
    messages: items,
    next: rows.length > limit ? scope + '.' + String(rows[limit - 1].seq) : null,
  };
}
