import type { StatementSync } from 'node:sqlite';

import type { HeardRelays } from '../../shared/stationHeardRelays';
import { StationStoreError } from './storeTypes';

type Sql = (query: string) => StatementSync;
type Relay = HeardRelays['groups'][number]['relays'][number];

export function heardRelays(sql: Sql, message: string): HeardRelays {
  if (!sql('SELECT 1 FROM published_message WHERE message_id=?').get(message))
    throw new StationStoreError('not_found', 'Unknown message');
  const captures = sql(`WITH owned AS (
      SELECT o.radio_id,k.digest,CASE WHEN count(*)=1 THEN max(o.attempt) END AS attempt
      FROM operation o JOIN repeat_digest k USING(operation_id)
      WHERE o.message_id=? AND NOT EXISTS (
        SELECT 1 FROM air_message a WHERE a.radio_id=o.radio_id AND a.digest=k.digest
          AND a.message_id<>o.message_id)
      GROUP BY o.radio_id,k.digest)
    SELECT o.radio_id,o.attempt,r.relay_prefix,count(*) AS captures
    FROM owned o JOIN air_reading r ON r.radio_id=o.radio_id AND r.digest=o.digest
    WHERE r.relay=1 GROUP BY o.radio_id,o.attempt,r.relay_prefix
    ORDER BY o.attempt DESC,max(r.at) DESC,r.relay_prefix`).all(message);

  const groups = new Map<number | null, Relay[]>();
  for (const row of captures) {
    const radio = String(row.radio_id);
    const attempt = typeof row.attempt === 'number' ? row.attempt : null;
    const prefix = typeof row.relay_prefix === 'string' ? row.relay_prefix : null;
    // The (radio,public_key) primary key bounds this lookup to a single receiver and prefix.
    // Archived contacts remain candidates when inspecting old captures.
    const matches = prefix
      ? sql(`SELECT name FROM contact WHERE radio_id=? AND public_key>=? AND public_key<?
          AND type IN (2,3) LIMIT 2`).all(radio, prefix, prefix + 'g')
      : [];
    const ambiguous = matches.length > 1 || (prefix !== null && radio.startsWith(prefix));
    const identified = !ambiguous && matches.length === 1;
    const relays = groups.get(attempt) ?? [];
    relays.push({
      prefix,
      captures: Number(row.captures),
      resolution: ambiguous ? 'ambiguous' : identified ? 'matched' : 'unknown',
      name: identified ? String(matches[0].name) || null : null,
    });
    groups.set(attempt, relays);
  }
  return { groups: Array.from(groups, ([attempt, relays]) => ({ attempt, relays })) };
}
