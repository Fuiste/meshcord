import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdtemp, open, realpath, rename, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Effect } from 'effect';

import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import { isMeshcordProfileStorageKey } from '../../shared/meshcordProfile';
import type { ProfilePreview } from '../../shared/stationMigration';
import { privateDirectory } from './localPermissions';
import { legacyNodeId } from './profileIdentity';

const scopePattern = /^meshcore:pk:([a-f0-9]{64})$/i;
const hexKey = /^[a-f0-9]{64}$/i;
const localScope = (s: string) => scopePattern.exec(s)?.[1].toLowerCase() ?? null;
const allowKey = (s: string) =>
  isMeshcordProfileStorageKey(s) ||
  s.startsWith('meshcord:radio-for-offline-view:') ||
  s.startsWith('meshcord:associated-board-archive:');
const hasCode = (e: unknown, code: string) => e instanceof Error && 'code' in e && e.code === code;
type Row = Record<string, unknown>;

async function sourceFiles(folder: string) {
  const rows: Record<string, readonly [number, number, number]> = {};
  for (const file of ['mesh-client.db', 'mesh-client.db-wal', 'mesh-client.db-journal']) {
    const stat = await lstat(join(folder, file)).catch((e: unknown) => {
      if (file !== 'mesh-client.db' && hasCode(e, 'ENOENT')) return;
      throw e;
    });
    if (!stat) continue;
    if (!stat.isFile()) throw new Error('expected a regular legacy SQLite database and journal');
    if (file.endsWith('-journal') && stat.size > 0)
      throw new Error('close the donor app after it recovers its rollback journal');
    rows[file] = [stat.size, stat.mtimeMs, stat.ino];
  }
  return rows;
}

function table(source: DatabaseSync, name: string) {
  return !!source
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE name=? AND type='table' AND upper(sql) LIKE 'CREATE TABLE %'",
    )
    .get(name);
}
function boardScope(key: string) {
  const k = key.replace(/:writes$/, '');
  const host = 'mesh-client:board-hosts:v1:',
    cache = 'mesh-client:board-cache:v2:',
    legacy = 'mesh-client:cascadia-board:v1:';
  if (k.startsWith(host))
    return decodeURIComponentSafe(k.slice(host.length).replace(/:active$/, ''));
  if (k.startsWith(cache)) {
    const tuple = safeJson(k.slice(cache.length));
    if (
      Array.isArray(tuple) &&
      tuple[0] === 'meshcore' &&
      typeof tuple[1] === 'string' &&
      typeof tuple[2] === 'string' &&
      hexKey.test(tuple[2]) &&
      tuple[3] === 'cc1'
    )
      return tuple[1];
  }
  if (k.startsWith(legacy) && k.at(-65) === ':' && hexKey.test(k.slice(-64)))
    return k.slice(legacy.length, -65);
  return '';
}
function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // catch-no-log-ok malformed preferences remain accessible as raw records.
    return null;
  }
}
const dict = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v);
const safeRow = (row: Row, fields: readonly string[]) =>
  Object.fromEntries(fields.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]));
const messageFields = [
  'id',
  'sender_id',
  'sender_name',
  'payload',
  'channel_idx',
  'timestamp',
  'local_order',
  'status',
  'packet_id',
  'emoji',
  'reply_id',
  'to_node',
  'received_via',
  'rx_packet_fingerprint',
  'reply_preview_text',
  'reply_preview_sender',
  'rx_hops',
  'rx_path_hash_bytes',
  'room_server_id',
  'radio_node_id',
  'channel_key',
  'received_at',
];
const contactFields = [
  'node_id',
  'public_key',
  'adv_name',
  'contact_type',
  'last_advert',
  'adv_lat',
  'adv_lon',
  'nickname',
  'favorited',
  'contact_flags',
  'on_radio',
  'last_synced_from_radio',
  'last_snr',
  'last_rssi',
  'last_rf_transport_scope',
  'last_rf_transport_return',
  'hops_away',
];

function capture(
  source: DatabaseSync,
  dest: DatabaseSync,
  storage: Map<string, string>,
  sourceId: string,
  id: string,
) {
  source.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN');
  if (!table(source, 'meshcore_messages') || !table(source, 'meshcore_contacts'))
    throw new Error('donor has no supported MeshCore history tables');
  dest.exec(
    'CREATE TABLE capture(seq INTEGER PRIMARY KEY,kind TEXT NOT NULL,source_key TEXT NOT NULL,radio_id TEXT,record TEXT NOT NULL,UNIQUE(kind,source_key)) STRICT; CREATE TABLE manifest(json TEXT NOT NULL) STRICT; BEGIN',
  );
  const insert = dest.prepare(
    'INSERT INTO capture(kind,source_key,radio_id,record) VALUES(?,?,?,?)',
  );
  const counts: Record<string, number> = {},
    scopeCounts = new Map<string | null, Record<string, number>>();
  const digest = createHash('sha256').update(sourceId);
  const warnings = new Set<string>();
  function add(kind: string, key: string, scope: string | null, record: Row) {
    const payload = JSON.stringify(record);
    insert.run(kind, key, scope, payload);
    digest.update(JSON.stringify([kind, key, scope, payload]));
    counts[kind] = (counts[kind] ?? 0) + 1;
    let scoped = scopeCounts.get(scope);
    if (!scoped) {
      scoped = {};
      scopeCounts.set(scope, scoped);
    }
    scoped[kind] = (scoped[kind] ?? 0) + 1;
  }
  const aliases = new Map<string, string>();
  const identities = new Set<string>();
  for (const [key, value] of storage) {
    if (
      key.startsWith('meshcord:radio-for-offline-view:') ||
      key.startsWith('meshcord:associated-board-archive:')
    ) {
      const identity = localScope(value);
      if (identity) {
        if (key.startsWith('meshcord:associated-board-archive:'))
          aliases.set(
            decodeURIComponentSafe(key.slice('meshcord:associated-board-archive:'.length)),
            identity,
          );
        identities.add(identity);
      }
    }
    const identity = localScope(boardScope(key));
    if (identity) identities.add(identity);
  }
  if (table(source, 'meshcord_channel_floods')) {
    for (const row of source
      .prepare('SELECT DISTINCT radio FROM meshcord_channel_floods')
      .iterate()) {
      if (typeof row.radio === 'string' && hexKey.test(row.radio))
        identities.add(row.radio.toLowerCase());
    }
  }
  if (
    table(source, 'chat_outbox') &&
    source.prepare("SELECT 1 FROM pragma_table_info('chat_outbox') WHERE name='identity_id'").get()
  ) {
    for (const row of source
      .prepare(
        "SELECT DISTINCT identity_id FROM chat_outbox WHERE protocol='meshcore' AND identity_id IS NOT NULL",
      )
      .iterate()) {
      const key = localScope(String(row.identity_id));
      if (key) identities.add(key);
    }
  }
  const folded = new Map<number, string | null>();
  for (const key of identities) {
    const n = legacyNodeId(key);
    folded.set(n, folded.has(n) ? null : key);
    add('radio_evidence', key, key, { public_key: key, node_id: n });
  }

  for (const row of source
    .prepare('SELECT rowid AS source_row,* FROM meshcore_contacts ORDER BY rowid')
    .iterate()) {
    add('contacts', String(row.source_row), null, safeRow(row, contactFields));
  }
  for (const row of source
    .prepare('SELECT rowid AS source_row,* FROM meshcore_messages ORDER BY rowid')
    .iterate()) {
    const scoped =
      typeof row.radio_node_id === 'number' ? (folded.get(row.radio_node_id) ?? null) : null;
    add('messages', String(row.source_row), scoped, safeRow(row, messageFields));
    const envelope = typeof row.payload === 'string' ? parseEnvelope(row.payload) : undefined;
    if (envelope)
      add('media_refs', String(row.source_row), scoped, {
        message_key: String(row.source_row),
        envelope,
      });
  }
  if (table(source, 'chat_outbox')) {
    for (const row of source
      .prepare(
        "SELECT rowid AS source_row,* FROM chat_outbox WHERE protocol='meshcore' ORDER BY rowid",
      )
      .iterate()) {
      const owner = typeof row.identity_id === 'string' ? localScope(row.identity_id) : null;
      add(
        'outbox',
        String(row.source_row),
        owner,
        safeRow(row, [
          'id',
          'view_key',
          'channel',
          'to_node',
          'payload',
          'reply_id',
          'status',
          'attempt_count',
          'error',
          'next_retry_at',
          'group_id',
          'group_index',
          'group_total',
          'priority',
          'created_at',
          'updated_at',
          'identity_id',
        ]),
      );
    }
  }
  if (table(source, 'meshcord_channel_floods')) {
    // Early fixtures and older builds can have identity evidence without the extended journal.
    const fields = source
      .prepare("SELECT name FROM pragma_table_info('meshcord_channel_floods')")
      .all()
      .map((r) => r.name);
    if (['radio', 'channel', 'stamp'].every((k) => fields.includes(k)))
      for (const r of source
        .prepare('SELECT * FROM meshcord_channel_floods ORDER BY radio,channel,stamp')
        .iterate()) {
        const radio = String(r.radio);
        add(
          'radio_floods',
          JSON.stringify([radio, r.channel, r.stamp]),
          hexKey.test(radio) ? radio.toLowerCase() : null,
          safeRow(r, ['radio', 'channel', 'stamp', 'fingerprint', 'scope', 'wire', 'sender']),
        );
      }
  }
  if (table(source, 'meshcord_flood_attempts')) {
    for (const row of source
      .prepare('SELECT * FROM meshcord_flood_attempts ORDER BY radio,channel,stamp,sequence')
      .iterate()) {
      const radio = String(row.radio);
      add(
        'radio_attempts',
        JSON.stringify([radio, row.channel, row.stamp, row.sequence]),
        hexKey.test(radio) ? radio.toLowerCase() : null,
        safeRow(row, ['radio', 'channel', 'stamp', 'sequence', 'token', 'outcome']),
      );
    }
  }
  if (table(source, 'app_settings')) {
    for (const row of source
      .prepare(
        "SELECT key,value FROM app_settings WHERE key IN ('chatLastRead:meshcore','roomsLastRead:meshcore') ORDER BY key",
      )
      .iterate())
      if (typeof row.key === 'string' && typeof row.value === 'string')
        storage.set(row.key, row.value);
  }
  for (const [key, value] of Array.from(storage).sort(([a], [b]) => a.localeCompare(b))) {
    if (key.startsWith('meshcord:')) continue;
    const owner = boardScope(key);
    const scope = localScope(owner) ?? aliases.get(owner) ?? null;
    const body = safeJson(value);
    if (key.includes('drafts:meshcore') || key.toLowerCase().includes('lastread')) {
      const kind = key.includes('drafts:meshcore') ? 'drafts' : 'read_marks';
      if (dict(body))
        for (const [view, v] of Object.entries(body))
          add(kind, JSON.stringify([key, view]), scope, {
            view:
              key.toLowerCase().includes('roomslastread') && /^\d+$/.test(view)
                ? 'room:' + view
                : view,
            value: v,
            key,
          });
      else add(kind, key, scope, { key, value });
    } else if (
      key.startsWith('mesh-client:board-hosts:v1:') &&
      !key.endsWith(':active') &&
      Array.isArray(body)
    ) {
      for (const [index, host] of body.entries())
        add('board_hosts', JSON.stringify([key, index]), scope, { key, host });
    } else if (key.includes('board-cache:') || key.includes('cascadia-board:')) {
      if (key.endsWith(':writes') && dict(body)) {
        for (const [rid, cmd] of Object.entries(body))
          add('board_requests', JSON.stringify([key, rid]), scope, {
            key,
            request_id: rid,
            command: cmd,
          });
      } else add('board_cache', key, scope, { key, value: body ?? value });
    } else add('preferences', key, scope, { key, value });
  }
  if (scopeCounts.has(null))
    warnings.add(
      'rows without an independently established radio identity stay in the passive archive',
    );
  if (counts.messages)
    warnings.add(
      'verified channel matches share the current timeline; unmatched channels stay read-only, and earlier records for existing live direct conversations remain available in the archive',
    );
  if (counts.outbox || counts.board_requests || counts.radio_attempts)
    warnings.add('saved sends and board writes are imported without dispatch');
  if (counts.media_refs)
    warnings.add('media announcements are retained with the donor holding the cached media bytes');
  const preview: ProfilePreview = {
    capture_id: id,
    source_id: sourceId,
    digest: digest.digest('hex'),
    counts,
    scopes: [...scopeCounts].map(([radio_id, c]) => ({ radio_id, counts: c })),
    warnings: [...warnings],
  };
  dest.prepare('INSERT INTO manifest(json) VALUES(?)').run(JSON.stringify(preview));
  dest.exec('COMMIT');
  return preview;
}
function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    // catch-no-log-ok malformed keys remain passive.
    return s;
  }
}
export async function stageLegacyProfile(
  sourceDirectory: string,
  targetProfileDirectory: string,
): Promise<ProfilePreview> {
  const from = await realpath(sourceDirectory);
  const proposed = resolve(targetProfileDirectory);
  const isRelated = (a: string, b: string) =>
    a === b || a.startsWith(b + sep) || b.startsWith(a + sep);
  if (isRelated(from, proposed))
    throw new Error('choose a donor directory separate from the station profile');
  await privateDirectory(proposed, true);
  const target = await realpath(proposed);
  if (isRelated(from, target))
    throw new Error('choose a donor directory separate from the station profile');
  const stage = join(target, 'imports');
  await privateDirectory(stage, true);
  const scratch = await mkdtemp(join(stage, 'capture-'));
  const id = randomUUID();
  try {
    const before = await sourceFiles(from);
    for (const file of Object.keys(before)) await copyFile(join(from, file), join(scratch, file));
    const local = await lstat(join(from, 'Local Storage')).catch((e: unknown) => {
      if (hasCode(e, 'ENOENT')) return;
      throw e;
    });
    let entries: readonly (readonly [string, string])[] = [];
    if (local) {
      if (!local.isDirectory()) throw new Error('expected a regular local storage directory');
      const { readMeshcordProfileStorage } = await import('../meshcordProfileStorage');
      entries = await Effect.runPromise(readMeshcordProfileStorage(from, allowKey, scratch));
    }
    if (JSON.stringify(before) !== JSON.stringify(await sourceFiles(from)))
      throw new Error('donor changed during capture; close the donor and preview again');
    const input = new DatabaseSync(join(scratch, 'mesh-client.db'), {
      readOnly: true,
      allowExtension: false,
    });
    const output = join(scratch, 'staged.sqlite');
    const handle = await open(output, 'wx', 0o600);
    await handle.close();
    const staging = new DatabaseSync(output, { allowExtension: false });
    let preview: ProfilePreview;
    try {
      preview = capture(
        input,
        staging,
        new Map(entries),
        createHash('sha256')
          .update(process.platform === 'win32' ? from.toLowerCase() : from)
          .digest('hex'),
        id,
      );
    } finally {
      staging.close();
      input.close();
    }
    await rename(output, join(stage, id + '.sqlite'));
    return preview;
  } finally {
    if (resolve(scratch).startsWith(resolve(stage) + sep))
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
}
