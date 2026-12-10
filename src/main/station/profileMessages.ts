import { randomUUID } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

import { isMECP } from '../../shared/mecp/engine';
import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import type { RecordIncident } from './incidentBook';
import { importedReception } from './messageReception';
import { importedChannelName } from './profileChannelNames';
import { legacyNodeId } from './profileIdentity';
import { fullKey, hashId, importedTimestamp, label } from './profileProjection';

type Sql = (query: string) => StatementSync;
type Value = Record<string, unknown>;
type Destination =
  { type: 'direct' | 'room'; peer: number } | { type: 'channel'; slot: number; key: string | null };
function destination(row: Value): Destination | undefined {
  const slot = Number(row.channel_idx ?? 0),
    own = Number(row.radio_node_id),
    sender = Number(row.sender_id),
    to = Number(row.to_node ?? 0);
  const room = typeof row.room_server_id === 'number' ? row.room_server_id : null;
  const direct = room !== null || slot === -2 || slot === -1 || (to > 0 && to !== 0xffffffff);
  if (direct) {
    const peer = room ?? (sender === own ? to : sender);
    return Number.isSafeInteger(peer)
      ? { type: room === null ? 'direct' : 'room', peer }
      : undefined;
  }
  if (!Number.isInteger(slot) || slot < 0 || slot > 255) return;
  return {
    type: 'channel',
    slot,
    key: typeof row.channel_key === 'string' ? row.channel_key : null,
  };
}
function peerById(sql: Sql, source: string, id: number) {
  const row = sql(
    "SELECT record FROM migration_record WHERE source_id=? AND kind='contacts' AND source_key=?",
  ).get(source, String(id));
  if (!row) return null;
  const peer = JSON.parse(String(row.record)) as Value;
  return fullKey(peer.public_key) && legacyNodeId(peer.public_key) === id ? peer : null;
}

function archivedThread(
  sql: Sql,
  source: string,
  radio: string,
  route: Destination,
  timestamp: number,
  reserved: string,
): { id: string; view: string } | null {
  if (route.type !== 'channel') {
    const id = route.peer;
    const peer = peerById(sql, source, id);
    if (!peer || !fullKey(peer.public_key)) return null;
    const key = peer.public_key.toLowerCase(),
      name = label(peer.nickname) || label(peer.adv_name) || key.slice(0, 12);
    // A historical peer may be displayed while offline. Only a verified current inventory can admit a transmission.
    const lat = typeof peer.adv_lat === 'number' ? peer.adv_lat : null,
      lon = typeof peer.adv_lon === 'number' ? peer.adv_lon : null;
    const position =
      lat !== null &&
      lon !== null &&
      Math.abs(lat) <= 90 &&
      Math.abs(lon) <= 180 &&
      (lat !== 0 || lon !== 0);
    sql(`INSERT OR IGNORE INTO contact(radio_id,public_key,name,type,flags,latitude,longitude,last_advert,updated_at,active,sync_token)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
      radio,
      key,
      name,
      Number(peer.contact_type ?? 0),
      Number(peer.contact_flags ?? 0),
      position ? lat : null,
      position ? lon : null,
      Number(peer.last_advert ?? 0),
      timestamp,
      0,
      'import',
    );
    const existing = sql(
      'SELECT conversation_id FROM conversation WHERE radio_id=? AND peer_key=?',
    ).get(radio, key);
    if (
      existing &&
      sql(
        "SELECT 1 FROM message m WHERE m.conversation_id=? AND (m.frame_id IS NULL OR m.frame_id NOT GLOB 'migration:*') LIMIT 1",
      ).get(existing.conversation_id)
    )
      return null;
    if (existing)
      return {
        id: String(existing.conversation_id),
        view: (route.type === 'direct' ? 'dm:' : 'room:') + String(id),
      };
    sql(
      "UPDATE conversation SET kind='direct',radio_id=?,name=?,peer_key=?,active=(SELECT active FROM contact WHERE radio_id=? AND public_key=?),channel_index=NULL,fingerprint=NULL WHERE conversation_id=? AND radio_id='@pending'",
    ).run(radio, name, key, radio, key, reserved);
    return { id: reserved, view: (route.type === 'direct' ? 'dm:' : 'room:') + String(id) };
  }
  const { slot, key } = route;
  // Legacy 64-bit name/secret hashes and unkeyed slots must never be treated as current MeshCore keys.
  const fingerprint = 'legacy:' + source + ':' + (key ?? 'unkeyed');
  const existing = sql(
    'SELECT conversation_id FROM conversation WHERE radio_id=? AND channel_index=? AND fingerprint=?',
  ).get(radio, slot, fingerprint);
  const view = 'ch:' + String(slot);
  if (existing) return { id: String(existing.conversation_id), view };
  sql(
    "UPDATE conversation SET radio_id=?,channel_index=?,fingerprint=?,name=? WHERE conversation_id=? AND radio_id='@pending'",
  ).run(radio, slot, fingerprint, importedChannelName(sql, radio, key, slot), reserved);
  return { id: reserved, view };
}

/** Prepare wire-independent values once on scratch storage while the station continues to write. */
export function messageStager(stage: DatabaseSync, source: string) {
  stage.exec(`
    DROP TABLE IF EXISTS prepared_message;
    DROP TABLE IF EXISTS prepared_route;
    CREATE TABLE prepared_route(id INTEGER PRIMARY KEY,radio TEXT NOT NULL,target TEXT NOT NULL,stamp INTEGER NOT NULL,UNIQUE(radio,target)) STRICT;
    CREATE TABLE prepared_message(seq INTEGER PRIMARY KEY,route INTEGER NOT NULL,key TEXT NOT NULL,id TEXT NOT NULL,
      sender TEXT NOT NULL,body TEXT NOT NULL,stamp INTEGER NOT NULL,observed INTEGER,incoming INTEGER NOT NULL,
      heard INTEGER NOT NULL,hops INTEGER,incident INTEGER NOT NULL,media_id TEXT,envelope TEXT,media_sender TEXT) STRICT;`);
  const route = stage.prepare(
    'INSERT OR IGNORE INTO prepared_route(radio,target,stamp) VALUES(?,?,?)',
  );
  const routeId = stage.prepare('SELECT id FROM prepared_route WHERE radio=? AND target=?');
  const put = stage.prepare('INSERT INTO prepared_message VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  return (seq: number, key: string, radio: string, r: Value) => {
    if (typeof r.payload !== 'string') return;
    const target = destination(r);
    if (!target) return;
    const serialized = JSON.stringify(target),
      stamp = importedTimestamp(r.timestamp);
    route.run(radio, serialized, stamp);
    const id = routeId.get(radio, serialized)!.id;
    const incoming = r.sender_id !== r.radio_node_id;
    const receipt = importedTimestamp(r.received_at);
    const received = incoming ? importedReception(r) : undefined;
    const media = parseEnvelope(r.payload);
    put.run(
      seq,
      id,
      key,
      hashId(source, 'messages', key),
      label(r.sender_name) || label(r.sender_id),
      r.payload,
      stamp,
      receipt > 0 && receipt <= 8.64e15 ? receipt : null,
      Number(incoming),
      Number(received !== undefined),
      received?.hops ?? null,
      Number(isMECP(r.payload)),
      media ? hashId(source, 'media', key) : null,
      media ? JSON.stringify(media) : null,
      media ? label(r.sender_name) : null,
    );
  };
}

export function reserveImportTargets(
  sql: Sql,
  capture: string,
  source: string,
  after: number,
  through: number,
) {
  const save = sql(
    'INSERT INTO import_target(capture,route,conversation,radio,peer,inbound_base) VALUES(?,?,?,?,?,?)',
  );
  for (const row of sql(
    'SELECT id,radio,target FROM importing.prepared_route WHERE id>? AND id<=? ORDER BY id',
  ).iterate(after, through)) {
    const d = JSON.parse(String(row.target)) as Destination;
    const radio = String(row.radio);
    let peerKey: string | null = null,
      id: string | undefined;
    if (d.type === 'channel') {
      const existing = sql(
        'SELECT conversation_id FROM conversation WHERE radio_id=? AND channel_index=? AND fingerprint=?',
      ).get(radio, d.slot, 'legacy:' + source + ':' + (d.key ?? 'unkeyed'));
      if (existing) id = String(existing.conversation_id);
    } else {
      const peer = peerById(sql, source, d.peer);
      if (!peer || !fullKey(peer.public_key)) {
        save.run(capture, row.id, null, radio, null, 0);
        continue;
      }
      peerKey = peer.public_key.toLowerCase();
      const existing =
        sql('SELECT conversation_id FROM conversation WHERE radio_id=? AND peer_key=?').get(
          radio,
          peerKey,
        ) ??
        sql(
          'SELECT conversation AS conversation_id FROM import_target WHERE capture=? AND radio=? AND peer=? AND conversation IS NOT NULL',
        ).get(capture, radio, peerKey);
      if (existing) id = String(existing.conversation_id);
      if (
        id &&
        sql(
          "SELECT 1 FROM message WHERE conversation_id=? AND (frame_id IS NULL OR frame_id NOT GLOB 'migration:*') LIMIT 1",
        ).get(id)
      ) {
        save.run(capture, row.id, null, radio, peerKey, 0);
        continue;
      }
    }
    if (!id) {
      id = randomUUID();
      sql(
        "INSERT INTO conversation(conversation_id,radio_id,kind,channel_index,fingerprint,name,active) VALUES(?,'@pending','channel',0,?,'',0)",
      ).run(id, id);
    }
    const base = Number(
      sql('SELECT inbound_total FROM conversation WHERE conversation_id=?').get(id)!.inbound_total,
    );
    save.run(capture, row.id, id, radio, peerKey, base);
  }
}

export function installMessageBatch(
  sql: Sql,
  capture: string,
  source: string,
  after: number,
  through: number,
) {
  const rows =
    ' FROM importing.prepared_message m JOIN import_target t ON t.route=m.route AND t.capture=? ';
  const range = ' WHERE t.conversation IS NOT NULL AND m.seq>? AND m.seq<=? ';
  const args = [capture, after, through] as const;
  sql(
    `INSERT INTO message(import_capture,message_id,conversation_id,frame_id,sender,text,timestamp,observed_at,direction,inbound_count)
    SELECT ?,m.id,t.conversation,'migration:'||m.id,m.sender,m.body,m.stamp,m.observed,
      CASE m.incoming WHEN 1 THEN 'inbound' ELSE 'outbound' END,
      t.inbound_base+(SELECT sum(prev.received) FROM import_target prev WHERE prev.capture=t.capture AND prev.conversation=t.conversation)
      +sum(m.incoming) OVER(PARTITION BY t.conversation ORDER BY m.seq)` +
      rows +
      range +
      ' ORDER BY m.seq',
  ).run(capture, ...args);
  const routes = rows + ' JOIN importing.prepared_route r ON r.id=m.route ';
  sql(
    `INSERT INTO migration_message(source_id,source_key,message_id,view,radio_id,conversation_id,received_at)
    SELECT ?,m.key,m.id,CASE json_extract(r.target,'$.type') WHEN 'channel' THEN 'ch:'||json_extract(r.target,'$.slot')
    WHEN 'direct' THEN 'dm:'||json_extract(r.target,'$.peer') ELSE 'room:'||json_extract(r.target,'$.peer') END,
    r.radio,t.conversation,coalesce(m.observed,m.stamp)` +
      routes +
      range +
      ' ORDER BY m.seq',
  ).run(source, ...args);
  sql(
    `INSERT OR IGNORE INTO message_reception(radio_id,frame_id,snr_db,hops)
    SELECT t.radio,'migration:'||m.id,NULL,m.hops` +
      rows +
      range +
      ' AND m.heard=1',
  ).run(...args);
  const increment = sql('UPDATE import_target SET received=received+? WHERE capture=? AND route=?');
  for (const row of sql(
    'SELECT route,sum(incoming) AS n FROM importing.prepared_message WHERE seq>? AND seq<=? GROUP BY route',
  ).iterate(after, through))
    increment.run(row.n, capture, row.route);
}

export function publishMessages(
  sql: Sql,
  capture: string,
  source: string,
  recordIncident: RecordIncident,
) {
  const totals = new Map<string, number>();
  const routed =
    ' FROM importing.prepared_route r JOIN import_target t ON t.route=r.id AND t.capture=? ';
  for (const row of sql(
    'SELECT r.target,r.stamp,t.conversation,t.radio,t.received' +
      routed +
      ' WHERE t.conversation IS NOT NULL ORDER BY r.id',
  ).iterate(capture)) {
    const id = String(row.conversation);
    const dest = archivedThread(
      sql,
      source,
      String(row.radio),
      JSON.parse(String(row.target)) as Destination,
      Number(row.stamp),
      id,
    );
    if (!dest) {
      sql('INSERT OR IGNORE INTO import_rejected VALUES(?,?)').run(capture, id);
      continue;
    }
    if (dest.id !== id) throw new Error('import target changed during publication');
    totals.set(id, (totals.get(id) ?? 0) + Number(row.received));
  }
  const update = sql(`UPDATE conversation SET inbound_total=inbound_total+?,
    last_seq=(SELECT seq FROM published_message WHERE conversation_id=? ORDER BY live DESC,position DESC,seq DESC LIMIT 1) WHERE conversation_id=?`);
  for (const [id, total] of totals) update.run(total, id, id);
  const rows = ` FROM importing.prepared_message m JOIN import_target t ON t.route=m.route AND t.capture=?
    WHERE t.conversation IS NOT NULL AND NOT EXISTS(SELECT 1 FROM import_rejected b WHERE b.capture=t.capture AND b.conversation=t.conversation) `;
  sql(
    `INSERT OR IGNORE INTO media_artifact(artifact_id,radio_id,conversation_id,sid,origin,sender,envelope,created_at)
    SELECT m.media_id,t.radio,t.conversation,json_extract(m.envelope,'$.sid'),
    CASE m.incoming WHEN 1 THEN 'remote' ELSE 'self' END,m.media_sender,m.envelope,coalesce(m.observed,m.stamp)` +
      rows +
      ' AND m.envelope IS NOT NULL ORDER BY m.seq',
  ).run(capture);
  for (const m of sql(
    'SELECT t.radio,t.conversation,m.sender,m.body,m.stamp,m.id,m.incoming' +
      rows +
      ' AND m.incident=1 ORDER BY m.seq',
  ).iterate(capture))
    recordIncident(
      String(m.radio),
      String(m.conversation),
      String(m.sender),
      String(m.body),
      Number(m.stamp),
      String(m.id),
      !m.incoming,
      true,
    );
}
