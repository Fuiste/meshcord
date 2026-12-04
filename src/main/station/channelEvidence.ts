import { randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { StationStoreError } from './storeTypes';

export const channelEvidenceSchema = `
 CREATE TABLE channel_rotation_guard (
   radio_id TEXT NOT NULL, slot INTEGER NOT NULL, PRIMARY KEY(radio_id,slot)
 ) STRICT;
 CREATE TABLE unassigned_channel (
   seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, radio_id TEXT NOT NULL, slot INTEGER NOT NULL,
   kind TEXT NOT NULL CHECK(kind IN ('text','data')), reason TEXT NOT NULL,
   observed_at INTEGER NOT NULL, timestamp INTEGER, body TEXT, frame_id TEXT NOT NULL,
   UNIQUE(radio_id,frame_id)
 ) STRICT;
 CREATE INDEX unassigned_channel_page ON unassigned_channel(radio_id,seq DESC);
 PRAGMA user_version=13;`;

export interface UnassignedFrame {
  radio_id: string;
  slot: number;
  kind: 'text' | 'data';
  reason: 'key_transition' | 'unknown_slot';
  observed_at: number;
  timestamp: number | null;
  body: string | null;
  frame_id: string;
}

export function makeChannelEvidence(
  sql: (query: string) => StatementSync,
  transaction: <T>(work: () => T) => T,
  change: (radio: string, id: string) => void,
) {
  function rotationGuard(radio: string, slot: number, guarded: boolean) {
    if (guarded) sql('INSERT OR IGNORE INTO channel_rotation_guard VALUES(?,?)').run(radio, slot);
    else sql('DELETE FROM channel_rotation_guard WHERE radio_id=? AND slot=?').run(radio, slot);
  }
  return {
    rotationGuard,
    recoverRotations(radio: string, current: readonly { slot: number; fingerprint: string }[]) {
      return transaction(() => {
        const slots = new Map(current.map((c) => [c.slot, c.fingerprint]));
        const before = sql(
          "SELECT channel_index,fingerprint FROM conversation WHERE kind='channel' AND radio_id=? AND active=1",
        ).all(radio);
        for (const row of before) {
          const slot = Number(row.channel_index);
          if (slots.get(slot) !== row.fingerprint) rotationGuard(radio, slot, true);
        }
        return sql('SELECT slot FROM channel_rotation_guard WHERE radio_id=?')
          .all(radio)
          .map((row) => Number(row.slot));
      });
    },
    saveUnassignedChannel(f: UnassignedFrame) {
      transaction(() => {
        const id = randomUUID();
        const row =
          sql(`INSERT INTO unassigned_channel(id,radio_id,slot,kind,reason,observed_at,timestamp,body,frame_id)
          VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(radio_id,frame_id) DO NOTHING`).run(
            id,
            f.radio_id,
            f.slot,
            f.kind,
            f.reason,
            f.observed_at,
            f.timestamp,
            f.body,
            f.frame_id,
          );
        if (row.changes) change(f.radio_id, id);
      });
    },
    unassignedChannels(radio: string, before?: string, limit = 50) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
        throw new StationStoreError('invalid_input', 'Invalid unassigned page size');
      let seq = Number.MAX_SAFE_INTEGER;
      if (before) {
        const row = sql('SELECT seq FROM unassigned_channel WHERE radio_id=? AND id=?').get(
          radio,
          before,
        );
        if (!row) throw new StationStoreError('invalid_input', 'Invalid unassigned page cursor');
        seq = Number(row.seq);
      }
      const rows = sql(
        'SELECT id,radio_id,slot,kind,reason,observed_at,timestamp,body FROM unassigned_channel WHERE radio_id=? AND seq<? ORDER BY seq DESC LIMIT ?',
      ).all(radio, seq, limit + 1);
      return {
        messages: rows.slice(0, limit),
        next: rows.length > limit ? String(rows[limit - 1].id) : null,
      };
    },
  };
}
