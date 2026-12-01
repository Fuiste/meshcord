import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

import { Effect } from 'effect';

import {
  isMeshcordOperatorPreference,
  mergeMeshcordReadMarks,
  meshcordLegacyReadKeys,
  type MeshcordProfileResult,
} from '../shared/meshcordProfile';
import { joinUnderRoot } from '../shared/pathUnderRoot';
import {
  mergeRendererPreferenceEnvelopes,
  parseRendererPreferenceValues,
} from '../shared/rendererPreferences';
import type { NodeSqliteDB } from './db-compat';
import { CURRENT_SCHEMA_VERSION } from './db-schema-sync';
import { readMeshcordProfileStorage } from './meshcordProfileStorage';

const markerKey = 'meshcord:imported-profile:v1';
// These tables contain observations, never scheduled transmissions or connection targets.
const tables = [
  'meshcore_contacts',
  'meshcore_messages',
  'meshcore_hop_history',
  'meshcore_trace_history',
  'meshcore_path_history',
] as const;

async function sqliteFiles(profile: string) {
  const files: { name: string; size: number; modified: number; inode: number }[] = [];
  for (const name of ['mesh-client.db', 'mesh-client.db-wal', 'mesh-client.db-journal']) {
    const info = await lstat(joinUnderRoot(profile, name)).catch((error: unknown) => {
      if (
        name !== 'mesh-client.db' &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      )
        return undefined;
      throw error;
    });
    if (!info) continue;
    if (!info.isFile()) throw new Error('invalid cascadia database file');
    if (name.endsWith('-journal') && info.size)
      throw new Error('close cascadia after recovering its pending database transaction');
    files.push({ name, size: info.size, modified: info.mtimeMs, inode: info.ino });
  }
  return files;
}

async function snapshotSqlite(profile: string, scratch: string) {
  const before = await sqliteFiles(profile);
  for (const { name } of before) {
    await copyFile(joinUnderRoot(profile, name), joinUnderRoot(scratch, name));
  }
  if (JSON.stringify(before) !== JSON.stringify(await sqliteFiles(profile))) {
    throw new Error('close mesh client cascadia before importing its profile');
  }
  return joinUnderRoot(scratch, 'mesh-client.db');
}

function copyHistory(
  source: DatabaseSync,
  target: NodeSqliteDB,
  sourceId: string,
  incomingStorage: Map<string, string>,
) {
  source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
  try {
    const version = source.prepare('PRAGMA user_version').get()?.user_version;
    if (typeof version !== 'number' || version > CURRENT_SCHEMA_VERSION)
      throw new Error('unsupported cascadia database version');
    return target.transaction(() => {
      const prior = target.prepare('SELECT value FROM app_settings WHERE key=?').get(markerKey) as
        { value: string } | undefined;
      if (prior && prior.value !== sourceId)
        throw new Error('this meshcord profile already imported a different cascadia profile');
      const sourceSettings = source
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='app_settings' AND sql LIKE 'CREATE TABLE %'",
        )
        .get();
      const srcRead = sourceSettings
        ? source.prepare('SELECT value FROM app_settings WHERE key=?')
        : undefined;
      const oldRead = target.prepare('SELECT value FROM app_settings WHERE key=?');
      const saveRead = target.prepare(
        'INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      );
      for (const [localKey, sqlKey] of meshcordLegacyReadKeys) {
        const local = oldRead.get(sqlKey) as { value: string } | undefined;
        const incoming = mergeMeshcordReadMarks(
          null,
          srcRead?.get(sqlKey)?.value,
          incomingStorage.get(localKey),
        );
        if (incoming === null) continue;
        incomingStorage.set(localKey, incoming);
        const merged = mergeMeshcordReadMarks(local?.value ?? null, incoming);
        if (merged !== null && merged !== local?.value) saveRead.run(sqlKey, merged);
      }
      if (prior) return { messages: 0, contacts: 0 };
      const counts = { messages: 0, contacts: 0 };
      for (const table of tables) {
        const definition = source
          .prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?")
          .get(table);
        if (!definition) {
          if (table === 'meshcore_contacts' || table === 'meshcore_messages')
            throw new Error('selected folder has no meshcore history');
          continue;
        }
        if (target.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get()) {
          throw new Error('import into a fresh meshcord profile before connecting a radio');
        }
        if (typeof definition.sql !== 'string' || !/^CREATE\s+TABLE\s/i.test(definition.sql))
          throw new Error('unsupported cascadia table type');
        const sourceColumns = new Set(
          source
            .prepare('SELECT name FROM pragma_table_info(?)')
            .all(table)
            .map((r) => r.name),
        );
        const destinationColumns = target
          .prepare('SELECT name FROM pragma_table_info(?)')
          .all(table) as { name: string }[];
        // Identifiers come exclusively from meshcord's canonical local schema.
        const cols = destinationColumns
          .map((r) => r.name)
          .filter((name) => sourceColumns.has(name));
        if (!cols.length || !cols.every((name) => /^[a-z0-9_]+$/.test(name)))
          throw new Error('unsupported meshcore table columns');
        const projection = cols.join(',');
        const insert = target.prepare(
          'INSERT INTO ' +
            table +
            '(' +
            projection +
            ') VALUES (' +
            cols.map(() => '?').join(',') +
            ')',
        );
        for (const row of source.prepare('SELECT ' + projection + ' FROM ' + table).iterate()) {
          insert.run(...cols.map((name) => row[name]));
          if (table === 'meshcore_messages') counts.messages++;
          if (table === 'meshcore_contacts') counts.contacts++;
        }
      }
      if (sourceSettings) {
        const saved = source
          .prepare('SELECT value FROM app_settings WHERE key=?')
          .get('rendererPreferences');
        const preferences =
          typeof saved?.value === 'string' ? parseRendererPreferenceValues(saved.value) : null;
        const values = Object.fromEntries(
          Object.entries(preferences ?? {}).filter(
            ([key, value]) => isMeshcordOperatorPreference(key) && typeof value === 'string',
          ),
        );
        if (Object.keys(values).length > 0) {
          const existing = target
            .prepare('SELECT value FROM app_settings WHERE key=?')
            .get('rendererPreferences') as { value: string } | undefined;
          const merged = mergeRendererPreferenceEnvelopes(
            existing?.value,
            JSON.stringify({ values, legacyAliasesImported: false }),
          );
          target
            .prepare(
              'INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            )
            .run('rendererPreferences', merged);
        }
      }
      target.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(markerKey, sourceId);
      return counts;
    })();
  } finally {
    source.exec('ROLLBACK');
  }
}

export const importMeshcordProfile = Effect.fn('Profile.importCascadia')(function* (
  folder: string,
  ownFolder: string,
  target: NodeSqliteDB,
) {
  const source = yield* Effect.tryPromise(() => realpath(folder));
  const own = yield* Effect.tryPromise(() => realpath(ownFolder));
  if (source === own)
    return yield* Effect.fail(new Error('select the old cascadia profile folder'));
  const incomingStorage = new Map(yield* readMeshcordProfileStorage(source));
  const sourceId = createHash('sha256').update(source).digest('hex');
  const counts = yield* Effect.scoped(
    Effect.gen(function* () {
      const scratch = yield* Effect.acquireRelease(
        Effect.tryPromise(() => mkdtemp(joinUnderRoot(os.tmpdir(), 'meshcord-sqlite-'))),
        (folder) =>
          Effect.promise(() =>
            rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }),
          ),
      );
      const snapshot = yield* Effect.tryPromise(() => snapshotSqlite(source, scratch));
      const database = yield* Effect.acquireRelease(
        Effect.try(() => new DatabaseSync(snapshot, { readOnly: true })),
        (db) =>
          Effect.sync(() => {
            db.close();
          }),
      );
      return yield* Effect.try({
        try: () => copyHistory(database, target, sourceId, incomingStorage),
        catch: (cause) =>
          cause instanceof Error ? cause : new Error('unable to import cascadia history'),
      });
    }),
  );
  return {
    cancelled: false,
    ...counts,
    boardEntries: Array.from(incomingStorage),
  } satisfies MeshcordProfileResult;
});
