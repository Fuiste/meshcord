import type { StatementSync } from 'node:sqlite';

import { meshcoreUnpackPathLenByte } from '../../shared/meshcorePathHash';

export interface MessageReception {
  snr_db?: number;
  hops?: number;
}

export function companionReception(path: number, snr: number | undefined): MessageReception {
  return { hops: path === 255 ? 0 : meshcoreUnpackPathLenByte(path).hopCount, snr_db: snr };
}

export const messageReceptionSchema = `
  CREATE TABLE message_reception (
    radio_id TEXT NOT NULL, frame_id TEXT NOT NULL, snr_db REAL, hops INTEGER,
    PRIMARY KEY(radio_id,frame_id)
  ) STRICT;
  INSERT INTO message_reception
  SELECT i.radio_id,m.frame_id,NULL,
    CASE WHEN json_type(r.record,'$.rx_hops')='integer' AND json_extract(r.record,'$.rx_hops') BETWEEN 0 AND 63
      THEN json_extract(r.record,'$.rx_hops') END
  FROM migration_message i JOIN message m USING(message_id)
  JOIN migration_record r ON r.source_id=i.source_id AND r.kind='messages' AND r.source_key=i.source_key
  WHERE m.direction='inbound' AND json_extract(r.record,'$.received_via') IN ('rf','both','rf+mqtt','mqtt+rf');
  PRAGMA user_version=22;`;

export function rememberReception(
  sql: (q: string) => StatementSync,
  radio: string,
  frame: string,
  reception: MessageReception | undefined,
) {
  if (reception)
    sql('INSERT OR IGNORE INTO message_reception VALUES(?,?,?,?)').run(
      radio,
      frame,
      reception.snr_db ?? null,
      reception.hops ?? null,
    );
}
export function importedReception(row: Record<string, unknown>): MessageReception | undefined {
  if (!['rf', 'both', 'rf+mqtt', 'mqtt+rf'].includes(String(row.received_via))) return;
  const hops = row.rx_hops;
  return typeof hops === 'number' && Number.isInteger(hops) && hops >= 0 && hops <= 63
    ? { hops }
    : {};
}
