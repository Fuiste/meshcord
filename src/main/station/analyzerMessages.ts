import type { StatementSync } from 'node:sqlite';

import type { AnalyzerMessageEvidence, AnalyzerObservation } from '../../shared/stationAnalyzer';
import { channelFrameId } from './channelFrameId';
import type {
  InboundMessage,
  StationChannel,
  StationConversation,
  StationEvent,
  StationMessage,
} from './storeTypes';

type Sql = (query: string) => StatementSync;

export function analyzerEvidence(
  sql: Sql,
  ids: readonly string[],
): Map<string, AnalyzerMessageEvidence> {
  const rows = sql(`SELECT o.message_id,o.source_id,s.name,o.at,o.observers,m.direction,
    t.first_seen,t.local_at,m.observed_at,m.inbound_count>c.read_total AS unread,t.seen
    FROM analyzer_observation o JOIN analyzer_source s USING(source_id)
    JOIN message m USING(message_id) JOIN conversation c ON c.conversation_id=m.conversation_id
    LEFT JOIN analyzer_shadow t USING(message_id) WHERE o.message_id IN (SELECT value FROM json_each(?))
    AND ((t.first_seen IS NOT NULL AND t.local_at IS NULL) OR NOT EXISTS(
      SELECT 1 FROM air_message a JOIN message other ON other.message_id=a.message_id
      WHERE a.radio_id=c.radio_id AND a.digest=o.digest AND other.conversation_id=c.conversation_id
      AND a.message_id<>o.message_id))
    ORDER BY o.message_id,o.at,o.source_id`).all(JSON.stringify(ids));
  const result = new Map<string, AnalyzerMessageEvidence>();
  const grouped = new Map<
    string,
    { source_id: string; name: string; observed_at: number; observers: string[] }[]
  >();
  for (const row of rows) {
    const id = String(row.message_id);
    let sources = grouped.get(id);
    if (!sources) {
      sources = [];
      grouped.set(id, sources);
      const local =
        row.direction === 'inbound' && (row.first_seen === null || row.local_at !== null);
      result.set(id, {
        sources,
        local_heard: local,
        first_seen_at: Number(row.first_seen ?? row.observed_at ?? row.at),
        unread: local && row.seen !== 1 && Boolean(row.unread),
      });
    }
    const observers = JSON.parse(String(row.observers)) as string[];
    const source = sources.find((s) => s.source_id === row.source_id);
    if (source) source.observers = [...new Set([...source.observers, ...observers])];
    else
      sources.push({
        source_id: String(row.source_id),
        name: String(row.name),
        observed_at: Number(row.at),
        observers,
      });
  }
  return result;
}

interface Dependencies {
  sql: Sql;
  now: () => number;
  appendShadow: (conversation: StationChannel, o: AnalyzerObservation) => StationMessage;
  change: (kind: StationEvent['kind'], radio: string, conversation: string, id: string) => void;
}

export function analyzerMessages({ sql, now, appendShadow, change }: Dependencies) {
  function observe(source: string, c: StationConversation, o: AnalyzerObservation) {
    if (c.kind !== 'channel') return;
    const existing = sql(`SELECT message_id,digest,at,observers FROM analyzer_observation
      WHERE source_id=? AND conversation_id=? AND observation_id=?`).get(
      source,
      c.conversation_id,
      o.observation_id,
    );
    const observers = [...new Set(o.observers)].sort();
    if (existing) {
      if (existing.digest !== o.group_digest) return;
      const names = JSON.stringify(
        [
          ...new Set([...(JSON.parse(String(existing.observers)) as string[]), ...observers]),
        ].sort(),
      );
      const updated = sql(`UPDATE analyzer_observation SET at=min(at,?),observers=?
        WHERE source_id=? AND conversation_id=? AND observation_id=? AND (at>? OR observers<>?)`).run(
        o.observed_at,
        names,
        source,
        c.conversation_id,
        o.observation_id,
        o.observed_at,
        names,
      );
      if (updated.changes)
        change('message.updated', c.radio_id, c.conversation_id, String(existing.message_id));
      return;
    }
    const frame = channelFrameId(
      c.radio_id,
      c.fingerprint,
      c.channel_index,
      o.timestamp / 1000,
      0,
      o.sender + ': ' + o.text,
    );
    const owners = sql(`SELECT m.message_id FROM air_message a JOIN message m USING(message_id)
        WHERE a.radio_id=? AND a.digest=? AND m.conversation_id=?
      UNION SELECT message_id FROM analyzer_shadow WHERE conversation_id=? AND digest=?
      UNION SELECT m.message_id FROM message m WHERE m.conversation_id=? AND m.frame_id=?
        AND NOT EXISTS(SELECT 1 FROM air_message a WHERE a.message_id=m.message_id AND a.digest<>?)
      LIMIT 2`).all(
      c.radio_id,
      o.group_digest,
      c.conversation_id,
      c.conversation_id,
      o.group_digest,
      c.conversation_id,
      frame,
      o.group_digest,
    );
    if (owners.length > 1) return;
    let id = owners[0]?.message_id;
    if (id === undefined) {
      id = appendShadow(c, o).message_id;
      sql(
        `INSERT INTO analyzer_shadow(conversation_id,digest,message_id,expected_frame,first_seen) VALUES (?,?,?,?,?)`,
      ).run(c.conversation_id, o.group_digest, id, frame, now());
    }
    sql(
      `INSERT INTO analyzer_observation(source_id,conversation_id,observation_id,message_id,digest,at,observers) VALUES (?,?,?,?,?,?,?)`,
    ).run(
      source,
      c.conversation_id,
      o.observation_id,
      id,
      o.group_digest,
      o.observed_at,
      JSON.stringify(observers),
    );
    if (owners.length) change('message.updated', c.radio_id, c.conversation_id, String(id));
  }

  function markSeen(conversation: string, seq: number) {
    sql(`UPDATE analyzer_shadow SET seen=1 WHERE conversation_id=? AND seen=0 AND local_at IS NULL AND message_id IN (
      SELECT message_id FROM message WHERE conversation_id=? AND seq<=?)`).run(
      conversation,
      conversation,
      seq,
    );
  }

  function promote(
    c: StationConversation,
    input: InboundMessage,
    source: 'inbox' | 'raw',
  ): StationMessage | undefined {
    const lookup = input.group_digest ? 'digest' : 'expected_frame';
    const candidates =
      sql(`SELECT t.message_id,t.seen,m.seq,t.local_at FROM analyzer_shadow t JOIN message m USING(message_id)
      WHERE t.conversation_id=? AND t.${lookup}=? AND
      (t.local_at IS NULL OR (? AND m.frame_id GLOB 'analyzer:*')) LIMIT 2`).all(
        c.conversation_id,
        input.group_digest ?? input.frame_id,
        Number(source === 'inbox'),
      );
    if (candidates.length !== 1) return;
    const { message_id, seq, seen, local_at } = candidates[0];
    const at = local_at === null ? (input.observed_at ?? now()) : Number(local_at);
    sql('UPDATE analyzer_shadow SET local_at=? WHERE message_id=?').run(at, message_id);
    // A raw capture establishes reception; only the actual inbox frame authorizes
    // higher-level protocol processing and replaces the analyzer frame id.
    sql('UPDATE message SET frame_id=coalesce(?,frame_id),observed_at=? WHERE message_id=?').run(
      source === 'inbox' ? input.frame_id : null,
      at,
      message_id,
    );
    const newlyUnread = !seen && local_at === null;
    if (newlyUnread) {
      // Insert the newly countable receipt at its existing sequence. A read through any later
      // live message already marked this shadow seen, so the established read prefix stays valid.
      sql('UPDATE conversation SET inbound_total=inbound_total+1 WHERE conversation_id=?').run(
        c.conversation_id,
      );
      sql(
        'UPDATE message SET inbound_count=inbound_count+1 WHERE conversation_id=? AND live AND seq>=?',
      ).run(c.conversation_id, seq);
    }
    change(
      newlyUnread ? 'message.heard' : 'message.updated',
      c.radio_id,
      c.conversation_id,
      String(message_id),
    );
    change('conversation.updated', c.radio_id, c.conversation_id, c.conversation_id);
    return {
      message_id: String(message_id),
      conversation_id: c.conversation_id,
      sender: input.sender,
      text: input.text,
      timestamp: input.timestamp,
      observed_at: at,
      direction: 'inbound',
    };
  }
  // Raw logs identify a payload but carry no companion slot. Require one active
  // channel with this key before treating a log as local evidence for a shadow.
  function pendingRaw(radio: string, digest: string, at: number): InboundMessage | undefined {
    const row =
      sql(`SELECT s.conversation_id,s.expected_frame AS frame_id,m.sender,m.text,m.timestamp
      FROM analyzer_shadow s JOIN message m USING(message_id) JOIN conversation c ON c.conversation_id=s.conversation_id
      WHERE s.digest=? AND s.local_at IS NULL AND c.active AND c.radio_id=? AND NOT EXISTS(
        SELECT 1 FROM conversation other WHERE other.radio_id=c.radio_id AND other.fingerprint=c.fingerprint
        AND other.active AND other.conversation_id<>c.conversation_id)
      AND NOT EXISTS(SELECT 1 FROM air_message a WHERE a.radio_id=c.radio_id AND a.digest=s.digest)`).all(
        digest,
        radio,
      );
    return row.length === 1
      ? { ...(row[0] as unknown as InboundMessage), group_digest: digest, observed_at: at }
      : undefined;
  }
  return { observe, promote, markSeen, pendingRaw };
}
