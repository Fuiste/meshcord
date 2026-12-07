import { createHash } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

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
export const fullKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
export const label = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';
export const importedTimestamp = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
    ? n > 99_999_999_999
      ? n
      : n * 1000
    : 0;
export const hashId = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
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
  const observed = importedTimestamp(s.fetchedAt);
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
    const v = importedTimestamp(n);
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

export function projectImport(sql: Sql, source: string, row: ArchivedRow) {
  if (row.kind === 'board_hosts' || row.kind === 'board_requests' || row.kind === 'board_cache')
    board(sql, source, row);
  else if (row.kind === 'drafts' || row.kind === 'read_marks') {
    const { view, value } = row.record;
    if (typeof view !== 'string') return;
    // Legacy read marks and drafts often had a slot-only key. A single historical destination
    // is required; unresolved messages could belong to another receiver using that same slot.
    const matches = sql(
      'SELECT DISTINCT conversation_id FROM published_migration_message WHERE source_id=? AND view=? AND (? IS NULL OR radio_id=?) LIMIT 2',
    ).all(source, view, row.radio_id, row.radio_id);
    if (matches.length !== 1) return;
    if (
      !row.radio_id &&
      sql(
        "SELECT 1 FROM published_record WHERE source_id=? AND kind='messages' AND radio_id IS NULL LIMIT 1",
      ).get(source)
    )
      return;
    const id = String(matches[0].conversation_id);
    if (row.kind === 'drafts' && typeof value === 'string')
      sql('INSERT OR IGNORE INTO migration_draft(conversation_id,body) VALUES(?,?)').run(id, value);
    if (row.kind === 'read_marks' && typeof value === 'number') {
      const n = sql(
        'SELECT MAX(m.inbound_count) AS n FROM published_migration_message l JOIN published_message m ON m.message_id=l.message_id WHERE l.source_id=? AND l.conversation_id=? AND l.received_at<=?',
      ).get(source, id, importedTimestamp(value))?.n;
      if (typeof n === 'number')
        sql('UPDATE conversation SET read_total=MAX(read_total,?) WHERE conversation_id=?').run(
          n,
          id,
        );
    }
  }
}
