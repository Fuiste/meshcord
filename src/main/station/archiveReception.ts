import type { DatabaseSync, StatementSync } from 'node:sqlite';

import { groupReading } from './meshcoreRepeat';
import { messageAir } from './messageAir';

export function restoreRetainedReadings(db: DatabaseSync) {
  const statements = new Map<string, StatementSync>();
  const air = messageAir((query) => {
    const cached = statements.get(query);
    if (cached) return cached;
    const stmt = db.prepare(query);
    statements.set(query, stmt);
    return stmt;
  });
  // The packet journal is retention-bounded. Its (radio,payload,seq) index skips unrelated traffic.
  const retained = db.prepare(`SELECT radio_id,bytes,observed_at,snr,rssi FROM rf_packet
      WHERE radio_id IN (SELECT DISTINCT radio_id FROM air_message) AND payload='GRP_TXT' AND issue IS NULL`);
  for (const row of retained.iterate()) {
    const radio = String(row.radio_id);
    if (!(row.bytes instanceof Uint8Array)) continue;
    const reading = groupReading(
      row.bytes,
      radio,
      Number(row.observed_at),
      Number(row.snr),
      Number(row.rssi),
    );
    if (reading?.relay) air.observe(radio, reading);
  }
}
