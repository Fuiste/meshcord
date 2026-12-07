import type { StatementSync } from 'node:sqlite';

import { parseMeshCoreRfPacket } from '../../shared/meshcoreRfPacketParse';
import type { PacketDetail, PacketPage, PathGraph } from '../../shared/stationPackets';
import { rememberAdvert } from './advertStore';
import { StationStoreError } from './storeTypes';

export const packetSchema = `
  CREATE TABLE rf_packet(
    radio_id TEXT NOT NULL,seq INTEGER NOT NULL,session_id TEXT NOT NULL,observed_at INTEGER NOT NULL,
    rssi REAL NOT NULL,snr REAL NOT NULL,bytes BLOB NOT NULL,route TEXT,payload TEXT,hops TEXT NOT NULL,issue TEXT,
    PRIMARY KEY(radio_id,seq),FOREIGN KEY(radio_id,seq) REFERENCES rf_detail(radio_id,seq) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX rf_packet_kind ON rf_packet(radio_id,payload,seq);
  PRAGMA user_version=12;
`;
type Sql = (query: string) => StatementSync;
interface Sample {
  radio_id: string;
  seq: number;
  session_id: string;
  observed_at: number;
  rssi_dbm: number;
  snr_db: number;
  raw: Uint8Array;
}
const hour = 3_600_000;
const columns =
  'seq,session_id,observed_at,rssi AS rssi_dbm,snr AS snr_db,length(bytes) AS bytes,route,payload,hops';
function unpack(row: Record<string, unknown>) {
  const hops = JSON.parse(String(row.hops)) as string[];
  return {
    seq: Number(row.seq),
    session_id: String(row.session_id),
    observed_at: Number(row.observed_at),
    rssi_dbm: Number(row.rssi_dbm),
    snr_db: Number(row.snr_db),
    bytes: Number(row.bytes),
    route: typeof row.route === 'string' ? row.route : null,
    payload: typeof row.payload === 'string' ? row.payload : null,
    hops,
  };
}
export function recordPacket(sql: Sql, s: Sample) {
  const raw = Buffer.from(s.raw);
  if (raw.length > 1024)
    throw new StationStoreError('invalid_input', 'packet exceeds the companion frame limit');
  const parsed = parseMeshCoreRfPacket(raw);
  const hops: string[] = [];
  if (parsed.ok) {
    const bytes = Buffer.from(parsed.pathBytes);
    for (let i = 0; i < bytes.length; i += parsed.pathHashSizeBytes)
      hops.push(bytes.subarray(i, i + parsed.pathHashSizeBytes).toString('hex'));
  }
  const recorded = sql(
    'INSERT INTO rf_packet SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM rf_detail WHERE radio_id=? AND seq=?)',
  ).run(
    s.radio_id,
    s.seq,
    s.session_id,
    s.observed_at,
    s.rssi_dbm,
    s.snr_db,
    raw,
    parsed.ok ? parsed.routeTypeString : null,
    parsed.ok ? parsed.payloadTypeString : null,
    JSON.stringify(hops),
    parsed.ok ? null : parsed.reason,
    s.radio_id,
    s.seq,
  );
  if (recorded.changes && parsed.ok && parsed.advert)
    return rememberAdvert(sql, s.radio_id, s.seq, s.observed_at, raw, parsed);
}
export function packetQueries(sql: Sql, now: () => number) {
  function packetPage(radio: string, before?: number, limit = 50, kind?: string): PacketPage {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200 ||
      (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
    )
      throw new StationStoreError('invalid_input', 'invalid packet page');
    const where = kind ? ' AND payload=?' : '';
    const rows = sql(
      'SELECT ' +
        columns +
        ' FROM rf_packet WHERE radio_id=? AND seq<? AND observed_at>=?' +
        where +
        ' ORDER BY seq DESC LIMIT ?',
    ).all(
      radio,
      before ?? Number.MAX_SAFE_INTEGER,
      now() - hour,
      ...(kind ? [kind] : []),
      limit + 1,
    );
    const packets = rows.slice(0, limit).map(unpack);
    return { radio_id: radio, packets, next: rows.length > limit ? packets[limit - 1].seq : null };
  }
  function packetDetail(radio: string, seq: number): PacketDetail {
    const row = sql(
      'SELECT ' +
        columns +
        ',hex(bytes) AS raw_hex,issue FROM rf_packet WHERE radio_id=? AND seq=? AND observed_at>=?',
    ).get(radio, seq, now() - hour);
    if (!row) throw new StationStoreError('not_found', 'packet is outside the retained capture');
    return {
      ...unpack(row),
      radio_id: radio,
      raw_hex: String(row.raw_hex).toLowerCase(),
      issue: row.issue === null ? null : String(row.issue),
    };
  }
  function pathGraph(radio: string): PathGraph {
    const rows = sql(
      'SELECT hops FROM rf_packet WHERE radio_id=? AND observed_at>=? ORDER BY seq DESC LIMIT 512',
    ).all(radio, now() - hour);
    const counts = new Map<string, { from: string; to: string; observations: number }>();
    let packetsWithPaths = 0;
    for (const row of rows) {
      const hops = JSON.parse(String(row.hops)) as string[];
      if (hops.length) packetsWithPaths++;
      for (let i = 1; i < hops.length; i++) {
        const from = hops[i - 1],
          to = hops[i],
          id = from + '/' + to;
        const existing = counts.get(id);
        if (existing) existing.observations++;
        else counts.set(id, { from, to, observations: 1 });
      }
    }
    return {
      radio_id: radio,
      packets_examined: rows.length,
      packets_with_paths: packetsWithPaths,
      edges: [...counts.values()]
        .sort(
          (a, b) =>
            b.observations - a.observations ||
            a.from.localeCompare(b.from) ||
            a.to.localeCompare(b.to),
        )
        .slice(0, 128),
    };
  }
  return { packetPage, packetDetail, pathGraph };
}
