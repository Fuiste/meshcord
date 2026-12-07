import type { StatementSync } from 'node:sqlite';

import type { NodeSeries } from '../../shared/stationNodes';

export type NodeSql = (query: string) => StatementSync;
export const nodeSchema = `
 CREATE INDEX IF NOT EXISTS node_path_lookup ON control(payload)
   WHERE substr(payload,1,20)='["repeater.discover"' OR substr(payload,1,17)='["repeater.trace"';
 CREATE TABLE IF NOT EXISTS node_receipt(id TEXT PRIMARY KEY,radio TEXT NOT NULL,peer TEXT NOT NULL,source TEXT NOT NULL,
   observed INTEGER NOT NULL,partial INTEGER NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS node_receipt_history ON node_receipt(radio,peer,source,observed DESC,id DESC);
 CREATE TABLE IF NOT EXISTS node_series(radio TEXT NOT NULL,peer TEXT NOT NULL,series_id TEXT NOT NULL,source TEXT NOT NULL,
   metric TEXT NOT NULL,channel INTEGER,field TEXT NOT NULL,unit TEXT NOT NULL,first_at INTEGER NOT NULL,
   observed INTEGER NOT NULL,last_receipt TEXT NOT NULL,value REAL NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(radio,peer,series_id)) STRICT;
 CREATE INDEX IF NOT EXISTS node_pins ON node_series(radio,peer,series_id) WHERE pinned=1;
 CREATE TABLE IF NOT EXISTS node_sample(receipt TEXT NOT NULL REFERENCES node_receipt(id),series_id TEXT NOT NULL,
   value REAL NOT NULL,PRIMARY KEY(receipt,series_id)) STRICT;
 PRAGMA user_version=27;`;

const statusUnits: Record<string, string> = {
  batt_milli_volts: 'mV',
  curr_tx_queue_len: 'packets',
  noise_floor: 'dBm',
  last_rssi: 'dBm',
  n_packets_recv: 'packets',
  n_packets_sent: 'packets',
  total_air_time_secs: 's',
  total_up_time_secs: 's',
  n_sent_flood: 'packets',
  n_sent_direct: 'packets',
  n_recv_flood: 'packets',
  n_recv_direct: 'packets',
  err_events: '',
  last_snr: 'dB',
  n_direct_dups: 'packets',
  n_flood_dups: 'packets',
};
function object(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}
const identifier = /^[a-zA-Z][a-zA-Z0-9_]{0,35}$/u;
type Reading = Pick<NodeSeries, 'metric' | 'channel' | 'field' | 'unit' | 'value'>;
function* telemetry(readings: readonly unknown[]): Generator<Reading> {
  for (const item of readings) {
    if (
      !object(item) ||
      typeof item.channel !== 'number' ||
      !Number.isInteger(item.channel) ||
      item.channel < 0 ||
      item.channel > 255 ||
      typeof item.kind !== 'string' ||
      !identifier.test(item.kind) ||
      typeof item.unit !== 'string' ||
      !object(item.values)
    )
      continue;
    for (const [field, value] of Object.entries(item.values)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || !identifier.test(field)) continue;
      const unit = item.kind === 'gps' ? (field === 'alt' ? 'm' : '°') : item.unit;
      yield { metric: item.kind, channel: item.channel, field, unit, value };
    }
  }
}
function* status(stats: Record<string, unknown>): Generator<Reading> {
  for (const [metric, unit] of Object.entries(statusUnits)) {
    const n = stats[metric];
    if (typeof n === 'number' && Number.isFinite(n))
      yield {
        metric,
        unit,
        channel: null,
        field: 'value',
        value: metric === 'last_snr' ? n / 4 : n,
      };
  }
}

export function isNodeObservation(result: unknown): result is Record<string, unknown> {
  return (
    object(result) &&
    Number.isSafeInteger(result.observed_at) &&
    Number(result.observed_at) > 0 &&
    (object(result.stats) || Array.isArray(result.readings))
  );
}

export function updateNodeRevision(sql: NodeSql) {
  sql(`INSERT INTO metadata(key,value) VALUES('node-revision','1')
    ON CONFLICT(key) DO UPDATE SET value=CAST(metadata.value AS INTEGER)+1`).run();
}

/** Runs in the same transaction as the successful control receipt. */
export function projectNodeReceipt(sql: NodeSql, id: string, payload: string, result: unknown) {
  if (!isNodeObservation(result)) return;
  if (!payload.startsWith('["repeater.') && !payload.startsWith('["node.telemetry",')) return;
  const [kind, radio, peer] = JSON.parse(payload) as unknown[];
  if (
    typeof radio !== 'string' ||
    typeof peer !== 'string' ||
    !(/^[a-f0-9]{64}$/u.test(radio) && /^[a-f0-9]{64}$/u.test(peer))
  )
    return;
  const source =
    kind === 'repeater.status'
      ? 'status'
      : kind === 'repeater.telemetry' || kind === 'node.telemetry'
        ? 'telemetry'
        : undefined;
  if (!source) return;
  const readings =
    source === 'status' && object(result.stats)
      ? status(result.stats)
      : source === 'telemetry' && Array.isArray(result.readings)
        ? telemetry(result.readings)
        : undefined;
  if (!readings) return;
  const at = Number(result.observed_at);
  const inserted = sql('INSERT OR IGNORE INTO node_receipt VALUES(?,?,?,?,?,?)').run(
    id,
    radio,
    peer,
    source,
    at,
    source === 'telemetry' && result.truncated !== false ? 1 : 0,
  );
  if (!inserted.changes) return;
  updateNodeRevision(sql);
  const series =
    sql(`INSERT INTO node_series(radio,peer,series_id,source,metric,channel,field,unit,first_at,observed,last_receipt,value)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(radio,peer,series_id) DO UPDATE SET
    first_at=MIN(first_at,excluded.first_at), observed=MAX(observed,excluded.observed),
    last_receipt=CASE WHEN (excluded.observed,excluded.last_receipt)>=(observed,last_receipt) THEN excluded.last_receipt ELSE last_receipt END,
    value=CASE WHEN (excluded.observed,excluded.last_receipt)>=(observed,last_receipt) THEN excluded.value ELSE value END`);
  const sample = sql(
    'INSERT INTO node_sample VALUES(?,?,?) ON CONFLICT(receipt,series_id) DO UPDATE SET value=excluded.value',
  );
  for (const { metric, channel, field, unit, value } of readings) {
    const key =
      source === 'status' ? 'status:' + metric : `telemetry:${channel}:${metric}:${field}`;
    series.run(radio, peer, key, source, metric, channel, field, unit, at, at, id, value);
    sample.run(id, key, value);
  }
}

export function backfillNodeReceipts(sql: NodeSql) {
  const rows =
    sql(`SELECT command_id,payload,result FROM control WHERE state='complete' AND result IS NOT NULL
    AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$[0]') END
      IN ('repeater.status','repeater.telemetry','node.telemetry')`).iterate();
  for (const row of rows)
    projectNodeReceipt(
      sql,
      String(row.command_id),
      String(row.payload),
      JSON.parse(String(row.result)),
    );
}
