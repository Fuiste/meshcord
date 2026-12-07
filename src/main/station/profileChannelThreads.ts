import { createHash } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { computeChannelIdentityKey, isChannelIdentityKey } from '../../shared/channelIdentityKey';
import { meshcoreHashtagKey } from './meshcoreFrames';

type Sql = (query: string) => StatementSync;

export const mergedSummaryVersion21 = `
  CREATE VIEW merged_channel_summary AS
    SELECT live_id,unread,last_seq FROM (
      SELECT members.live_id,
        SUM(c.inbound_total-c.read_total) OVER (PARTITION BY members.live_id) AS unread,
        m.seq AS last_seq,
        ROW_NUMBER() OVER (PARTITION BY members.live_id ORDER BY m.timestamp DESC,m.seq DESC) AS position
      FROM merged_channel_member members JOIN conversation c ON c.conversation_id=members.member_id
      LEFT JOIN message m ON m.seq=(SELECT seq FROM message WHERE conversation_id=members.member_id
        ORDER BY timestamp DESC,seq DESC LIMIT 1)
    ) WHERE position=1;`;

export const profileChannelThreadsSchema = `
  CREATE TABLE observed_channel_key(
    conversation_id TEXT PRIMARY KEY REFERENCES conversation, legacy_key TEXT NOT NULL
  ) STRICT;
  CREATE TABLE imported_channel_link(
    archive_id TEXT PRIMARY KEY REFERENCES conversation, live_id TEXT NOT NULL REFERENCES conversation
  ) STRICT;
  CREATE INDEX imported_channel_live ON imported_channel_link(live_id);
  CREATE INDEX channel_history_time ON message(conversation_id,timestamp DESC,seq DESC);
  CREATE VIEW merged_channel_member AS
    SELECT live_id,archive_id AS member_id FROM imported_channel_link
    UNION ALL SELECT DISTINCT live_id,live_id FROM imported_channel_link;
  ${mergedSummaryVersion21}
  PRAGMA user_version=21;
`;

export function recordChannelKey(sql: Sql, conversation: string, key: string | undefined) {
  if (isChannelIdentityKey(key))
    sql(`INSERT INTO observed_channel_key VALUES(?,?) ON CONFLICT(conversation_id)
      DO UPDATE SET legacy_key=excluded.legacy_key WHERE legacy_key<>excluded.legacy_key`).run(
      conversation,
      key,
    );
}

/** Older stations kept full key fingerprints. Public defaults can be confirmed offline. */
export function seedVerifiedPublicThreads(sql: Sql) {
  const radios = new Set<string>();
  for (const row of sql(`SELECT c.conversation_id,c.radio_id,c.name,c.fingerprint,n.legacy_key
    FROM conversation c JOIN legacy_channel_name n ON n.radio_id=c.radio_id AND n.name=c.name
    WHERE c.kind='channel' AND c.active=1 AND (c.name GLOB '#*' OR lower(c.name)='public')`).all()) {
    const name = String(row.name);
    const secret = name.startsWith('#')
      ? meshcoreHashtagKey(name)
      : Buffer.from('8b3387e9c5cdea6ac9e5edbaa115cd72', 'hex');
    const legacy = computeChannelIdentityKey('meshcore', name, secret);
    if (
      legacy !== row.legacy_key ||
      createHash('sha256').update(secret).digest('hex') !== row.fingerprint
    )
      continue;
    recordChannelKey(sql, String(row.conversation_id), legacy);
    radios.add(String(row.radio_id));
  }
  for (const radio of radios) reconcileImportedThreads(sql, radio);
}

/** Change only the read model. Historical ids, watermarks, drafts and operation addresses remain intact. */
export function reconcileImportedThreads(sql: Sql, radio: string): boolean {
  const eligible = sql(`SELECT k.legacy_key,MIN(c.conversation_id) AS live_id
    FROM observed_channel_key k JOIN conversation c USING(conversation_id)
    WHERE c.radio_id=? AND c.kind='channel' AND c.active=1
    AND (SELECT COUNT(*) FROM legacy_channel_name n WHERE n.radio_id=c.radio_id AND n.legacy_key=k.legacy_key)=1
    GROUP BY k.legacy_key HAVING COUNT(*)=1`).all(radio);
  const liveByKey = new Map(eligible.map((row) => [String(row.legacy_key), String(row.live_id)]));
  const archives = sql(`SELECT c.conversation_id,c.fingerprint,l.live_id FROM conversation c
    LEFT JOIN imported_channel_link l ON l.archive_id=c.conversation_id
    WHERE c.radio_id=? AND c.kind='channel' AND c.active=0 AND c.fingerprint GLOB 'legacy:*'`).all(
    radio,
  );
  let changed = false;
  for (const row of archives) {
    const key = /^legacy:[a-f0-9]{64}:([a-f0-9]{16})$/.exec(String(row.fingerprint))?.[1];
    const target = key && liveByKey.get(key);
    if ((target ?? null) === row.live_id) continue;
    if (target)
      sql(
        'INSERT INTO imported_channel_link VALUES(?,?) ON CONFLICT(archive_id) DO UPDATE SET live_id=excluded.live_id',
      ).run(row.conversation_id, target);
    else sql('DELETE FROM imported_channel_link WHERE archive_id=?').run(row.conversation_id);
    changed = true;
  }
  return changed;
}
