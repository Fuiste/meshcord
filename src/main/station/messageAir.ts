import type { StatementSync } from 'node:sqlite';

type Sql = (query: string) => StatementSync;
export interface AirReading {
  digest: string;
  capture: string;
  observedAt: number;
  hops: number;
  rssi: number;
  snr: number;
  relay: boolean;
  relayPrefix?: string;
}
export const messageAirSchema = `
  CREATE TABLE air_message(radio_id TEXT NOT NULL,digest TEXT NOT NULL,message_id TEXT NOT NULL REFERENCES message(message_id),PRIMARY KEY(radio_id,digest,message_id)) STRICT;
  CREATE INDEX air_by_message ON air_message(message_id);
  CREATE TABLE air_reading(radio_id TEXT NOT NULL,digest TEXT NOT NULL,at INTEGER NOT NULL,capture TEXT NOT NULL,hops INTEGER NOT NULL,rssi REAL NOT NULL,snr REAL NOT NULL,relay INTEGER NOT NULL,PRIMARY KEY(radio_id,digest,at,capture)) STRICT;
  INSERT OR IGNORE INTO air_message SELECT o.radio_id,k.digest,o.message_id FROM repeat_digest k JOIN operation o USING(operation_id);
  PRAGMA user_version=23;`;

export function messageAir(sql: Sql) {
  // RX logs and the companion inbox can arrive in either order. Unmatched logs stay in RAM.
  const pending: { radio: string; sample: AirReading }[] = [];
  const put = (radio: string, s: AirReading) =>
    sql(`INSERT INTO air_reading(radio_id,digest,at,capture,hops,rssi,snr,relay,relay_prefix)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(radio_id,digest,at,capture) DO UPDATE
      SET relay_prefix=excluded.relay_prefix
      WHERE air_reading.relay_prefix IS NULL AND excluded.relay_prefix IS NOT NULL`).run(
      radio,
      s.digest,
      s.observedAt,
      s.capture,
      s.hops,
      s.rssi,
      s.snr,
      Number(s.relay),
      s.relayPrefix ?? null,
    ).changes;
  function match(radio: string, digest: string, message: string, now: number) {
    const inserted = sql('INSERT OR IGNORE INTO air_message VALUES(?,?,?)').run(
      radio,
      digest,
      message,
    ).changes;
    for (let i = pending.length - 1; i >= 0; i--) {
      const item = pending[i];
      if (now - item.sample.observedAt > 120_000) pending.splice(i, 1);
      else if (item.radio === radio && item.sample.digest === digest) {
        put(radio, item.sample);
      }
    }
    return Boolean(inserted);
  }
  function owners(radio: string, digest: string) {
    return sql(
      'SELECT m.conversation_id,m.message_id FROM air_message k JOIN message m USING(message_id) WHERE k.radio_id=? AND k.digest=?',
    ).all(radio, digest);
  }
  function observe(radio: string, sample: AirReading) {
    const matches = owners(radio, sample.digest);
    if (!matches.length) {
      if (pending.length >= 256) pending.shift();
      pending.push({ radio, sample });
      return;
    }
    if (matches.length === 1 && put(radio, sample)) return matches[0];
  }
  function summaries(messages: string[]) {
    const rows = sql(`SELECT message_id,heard,rssi,snr,hops FROM (
      SELECT k.message_id,r.rssi,r.snr,r.hops,
        count(*) OVER(PARTITION BY k.message_id) AS heard,
        row_number() OVER(PARTITION BY k.message_id ORDER BY r.at DESC,r.capture DESC) AS latest
      FROM air_message k JOIN message m USING(message_id)
      JOIN air_reading r ON r.radio_id=k.radio_id AND r.digest=k.digest
      WHERE k.message_id IN (SELECT value FROM json_each(?))
        AND (m.direction='inbound' OR r.relay=1)
        AND NOT EXISTS(SELECT 1 FROM air_message a WHERE a.radio_id=k.radio_id AND a.digest=k.digest AND a.message_id<>k.message_id)
    ) WHERE latest=1`).all(JSON.stringify(messages));
    return new Map(
      rows.map((r) => [
        String(r.message_id),
        {
          heard_count: Number(r.heard),
          rssi_dbm: Number(r.rssi),
          snr_db: Number(r.snr),
          hops: Number(r.hops),
        },
      ]),
    );
  }
  function pendingReading(radio: string, digest: string, at: number) {
    return pending.find(
      (p) => p.radio === radio && p.sample.digest === digest && at - p.sample.observedAt <= 120_000,
    )?.sample;
  }
  return { match, owners, observe, summaries, pendingReading };
}
