import { createHash, randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import type { RecordIncident } from './incidentBook';
import { importedReception, rememberReception } from './messageReception';
import { importedChannelName } from './profileChannelNames';
import { legacyNodeId } from './profileIdentity';

type Sql = (query: string) => StatementSync;
type Value = Record<string, unknown>;
export interface ArchivedRow {
  seq: number;
  kind: string;
  source_key: string;
  radio_id: string | null;
  record: Value;
}
const rec = (v: unknown): v is Value => v !== null && typeof v === 'object' && !Array.isArray(v);
const fullKey = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
const label = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const ts = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
    ? n > 99_999_999_999
      ? n
      : n * 1000
    : 0;
const hashId = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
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
  row: Value,
): { id: string; view: string } | null {
  const slot = Number(row.channel_idx ?? 0),
    own = Number(row.radio_node_id),
    sender = Number(row.sender_id),
    to = Number(row.to_node ?? 0);
  const room = typeof row.room_server_id === 'number' ? row.room_server_id : null;
  const direct = room !== null || slot === -2 || slot === -1 || (to > 0 && to !== 0xffffffff);
  if (direct) {
    const id = room ?? (sender === own ? to : sender);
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
      ts(row.timestamp),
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
        view: (room === null ? 'dm:' : 'room:') + String(id),
      };
    const conv = randomUUID();
    sql(
      "INSERT INTO conversation(conversation_id,radio_id,kind,peer_key,name,active) SELECT ?,radio_id,'direct',public_key,name,active FROM contact WHERE radio_id=? AND public_key=?",
    ).run(conv, radio, key);
    return { id: conv, view: (room === null ? 'dm:' : 'room:') + String(id) };
  }
  if (!Number.isInteger(slot) || slot < 0 || slot > 255) return null;
  // Legacy 64-bit name/secret hashes and unkeyed slots must never be treated as current MeshCore keys.
  const fingerprint =
    'legacy:' + source + ':' + (typeof row.channel_key === 'string' ? row.channel_key : 'unkeyed');
  const existing = sql(
    'SELECT conversation_id FROM conversation WHERE radio_id=? AND channel_index=? AND fingerprint=?',
  ).get(radio, slot, fingerprint);
  const view = 'ch:' + String(slot);
  if (existing) return { id: String(existing.conversation_id), view };
  const id = randomUUID();
  sql(
    "INSERT INTO conversation(conversation_id,radio_id,kind,channel_index,fingerprint,name,active) VALUES(?,?,'channel',?,?,?,0)",
  ).run(id, radio, slot, fingerprint, importedChannelName(sql, radio, row.channel_key, slot));
  return { id, view };
}

function message(sql: Sql, source: string, entry: ArchivedRow, recordIncident: RecordIncident) {
  const r = entry.record,
    radio = entry.radio_id;
  if (!radio || typeof r.payload !== 'string') return;
  const dest = archivedThread(sql, source, radio, r);
  if (!dest) return;
  const id = hashId(source, 'messages', entry.source_key),
    incoming = r.sender_id !== r.radio_node_id;
  const donorReceipt = ts(r.received_at);
  const observedAt = donorReceipt > 0 && donorReceipt <= 8.64e15 ? donorReceipt : null;
  const receipt = observedAt ?? ts(r.timestamp);
  if (incoming) rememberReception(sql, radio, 'migration:' + id, importedReception(r));
  const totals = sql(
    'UPDATE conversation SET inbound_total=inbound_total+? WHERE conversation_id=? RETURNING inbound_total',
  ).get(Number(incoming), dest.id);
  sql(
    `INSERT INTO message(message_id,conversation_id,frame_id,sender,text,timestamp,observed_at,direction,inbound_count) VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    dest.id,
    'migration:' + id,
    label(r.sender_name) || label(r.sender_id),
    r.payload,
    ts(r.timestamp),
    observedAt,
    incoming ? 'inbound' : 'outbound',
    Number(totals?.inbound_total),
  );
  recordIncident(
    radio,
    dest.id,
    label(r.sender_name) || label(r.sender_id),
    r.payload,
    ts(r.timestamp),
    id,
    !incoming,
    true,
  );
  sql(`UPDATE conversation SET last_seq=(SELECT seq FROM message WHERE conversation_id=?
    ORDER BY live DESC,position DESC,seq DESC LIMIT 1) WHERE conversation_id=?`).run(
    dest.id,
    dest.id,
  );
  sql(
    'INSERT INTO migration_message(source_id,source_key,message_id,view,radio_id,conversation_id,received_at) VALUES(?,?,?,?,?,?,?)',
  ).run(source, entry.source_key, id, dest.view, radio, dest.id, receipt);
  const announcement = parseEnvelope(r.payload);
  if (announcement) {
    const origin = incoming ? 'remote' : 'self';
    sql(`INSERT OR IGNORE INTO media_artifact(artifact_id,radio_id,conversation_id,sid,origin,sender,envelope,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(
      hashId(source, 'media', entry.source_key),
      radio,
      dest.id,
      announcement.sid,
      origin,
      label(r.sender_name),
      JSON.stringify(announcement),
      receipt,
    );
  }
}

function hostFromKey(key: string) {
  const naked = key.replace(/:writes$/, '');
  if (naked.startsWith('mesh-client:board-cache:v2:')) {
    try {
      const tuple: unknown = JSON.parse(naked.slice('mesh-client:board-cache:v2:'.length));
      if (
        Array.isArray(tuple) &&
        tuple[0] === 'meshcore' &&
        tuple[3] === 'cc1' &&
        fullKey(tuple[2])
      )
        return tuple[2].toLowerCase();
    } catch {
      // catch-no-log-ok malformed board tuples stay in the passive archive.
    }
  }
  const suffix = naked.slice(-64);
  return naked.startsWith('mesh-client:cascadia-board:v1:') && fullKey(suffix)
    ? suffix.toLowerCase()
    : null;
}
function enroll(sql: Sql, radio: string, peer: string, name: string) {
  sql(
    'INSERT INTO board_host(radio_id,host_key,name) VALUES(?,?,?) ON CONFLICT(radio_id,host_key) DO UPDATE SET name=excluded.name WHERE board_host.name=substr(excluded.host_key,1,12)',
  ).run(radio, peer, name);
}
function board(sql: Sql, source: string, entry: ArchivedRow) {
  const r = entry.record,
    radio = entry.radio_id;
  if (!radio || typeof r.key !== 'string') return;
  if (entry.kind === 'board_hosts') {
    const host = r.host;
    if (rec(host) && host.adapterId === 'cc1' && fullKey(host.publicKey))
      enroll(
        sql,
        radio,
        host.publicKey.toLowerCase(),
        label(host.name) || host.publicKey.slice(0, 12),
      );
    return;
  }
  const peer = hostFromKey(r.key);
  if (!peer) return;
  enroll(sql, radio, peer, peer.slice(0, 12));
  if (entry.kind === 'board_requests') {
    if (
      typeof r.request_id !== 'string' ||
      !/^[a-f0-9]{12}$/.test(r.request_id) ||
      typeof r.command !== 'string'
    )
      return;
    let wire: unknown;
    try {
      wire = JSON.parse(r.command) as unknown;
    } catch {
      // catch-no-log-ok malformed journal entries remain in the archive.
      return;
    }
    if (!Array.isArray(wire)) return;
    const id = hashId(source, 'board_request', entry.source_key);
    const common = { radio_id: radio, host_key: peer, command_id: id };
    const command =
      wire[0] === 'new' &&
      (wire[1] === 'd' || wire[1] === 'b') &&
      typeof wire[2] === 'string' &&
      typeof wire[3] === 'string'
        ? {
            ...common,
            kind: 'board.create',
            section: wire[1] === 'd' ? 'discussion' : 'bulletin',
            subject: wire[2],
            body: wire[3],
          }
        : wire[0] === 'reply' && typeof wire[1] === 'string' && typeof wire[2] === 'string'
          ? { ...common, kind: 'board.reply', entry: 'd:' + wire[1], body: wire[2] }
          : null;
    if (command)
      sql(
        "INSERT OR IGNORE INTO board_request(operation_id,request_id,radio_id,host_key,attempt,state,command,updated_at) VALUES(?,?,?,?,1,'unconfirmed',?,0)",
      ).run(id, r.request_id, radio, peer, JSON.stringify(command));
    return;
  }
  if (!rec(r.value) || !rec(r.value.snapshot)) return;
  const cache = r.value,
    s = cache.snapshot as Value;
  const observed = ts(s.fetchedAt);
  const saved = (section: string, entryId: string, next: unknown, rows: unknown[]) => {
    sql(
      'INSERT OR IGNORE INTO board_page(radio_id,host_key,section,entry,offset,observed_at,payload) VALUES(?,?,?,?,0,?,?)',
    ).run(
      radio,
      peer,
      section,
      entryId,
      observed,
      JSON.stringify({
        kind: 'page',
        offset: 0,
        next: typeof next === 'number' ? next : null,
        rows,
      }),
    );
  };
  const date = (n: unknown) => {
    const v = ts(n);
    return v <= 8.64e15 ? new Date(v).toISOString() : null;
  };
  for (const section of ['discussion', 'bulletin']) {
    if (!Array.isArray(s.entries)) continue;
    const rows = s.entries
      .filter(
        (e: unknown) =>
          rec(e) && e.kind === section && typeof e.id === 'string' && typeof e.subject === 'string',
      )
      .map((e: Value) => ({
        entry: e.id,
        subject: e.subject,
        replies: e.replyCount,
        at: date(e.updatedAt),
      }));
    if (rows.length)
      saved(section, '', rec(cache.indexCursor) ? cache.indexCursor[section] : null, rows);
  }
  if (rec(s.posts))
    for (const [entryId, posts] of Object.entries(s.posts)) {
      if (!Array.isArray(posts) || !/^([db]):/.test(entryId)) continue;
      const rows = posts
        .filter(
          (p: unknown) => rec(p) && typeof p.author === 'string' && typeof p.body === 'string',
        )
        .map((p: Value) => ({ author: p.author, body: p.body, at: date(p.createdAt) }));
      saved(
        entryId.startsWith('d:') ? 'discussion' : 'bulletin',
        entryId,
        rec(cache.postCursor) ? cache.postCursor[entryId] : null,
        rows,
      );
    }
}

export function projectImport(
  sql: Sql,
  source: string,
  row: ArchivedRow,
  recordIncident: RecordIncident,
) {
  if (row.kind === 'messages') message(sql, source, row, recordIncident);
  else if (
    row.kind === 'board_hosts' ||
    row.kind === 'board_requests' ||
    row.kind === 'board_cache'
  )
    board(sql, source, row);
  else if (row.kind === 'drafts' || row.kind === 'read_marks') {
    const { view, value } = row.record;
    if (typeof view !== 'string') return;
    // Legacy read marks and drafts often had a slot-only key. A single historical destination
    // is required; unresolved messages could belong to another receiver using that same slot.
    const matches = sql(
      'SELECT DISTINCT conversation_id FROM migration_message WHERE source_id=? AND view=? AND (? IS NULL OR radio_id=?) LIMIT 2',
    ).all(source, view, row.radio_id, row.radio_id);
    if (matches.length !== 1) return;
    if (
      !row.radio_id &&
      sql(
        "SELECT 1 FROM migration_record WHERE source_id=? AND kind='messages' AND radio_id IS NULL LIMIT 1",
      ).get(source)
    )
      return;
    const id = String(matches[0].conversation_id);
    if (row.kind === 'drafts' && typeof value === 'string')
      sql('INSERT OR IGNORE INTO migration_draft(conversation_id,body) VALUES(?,?)').run(id, value);
    if (row.kind === 'read_marks' && typeof value === 'number') {
      const n = sql(
        'SELECT MAX(m.inbound_count) AS n FROM migration_message l JOIN message m ON m.message_id=l.message_id WHERE l.source_id=? AND l.conversation_id=? AND l.received_at<=?',
      ).get(source, id, ts(value))?.n;
      if (typeof n === 'number')
        sql('UPDATE conversation SET read_total=MAX(read_total,?) WHERE conversation_id=?').run(
          n,
          id,
        );
    }
  }
}
