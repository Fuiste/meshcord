import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import type { ProfileApply, ProfileImportResult } from '../../shared/stationMigration';
import type { RecordIncident } from './incidentBook';
import { reconcileImportedThreads } from './profileChannelThreads';
import { restoreProfileDirectory } from './profileDirectory';
import { restoreImportedHashtagNames } from './profileHashtagNames';
import { type ArchivedRow, projectImport } from './profileProjection';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

const kinds = [
  'radio_evidence',
  'contacts',
  'messages',
  'outbox',
  'radio_attempts',
  'radio_floods',
  'media_refs',
  'preferences',
  'board_hosts',
  'board_cache',
  'board_requests',
  'drafts',
  'read_marks',
];
const invalid = (message: string) => new StationStoreError('invalid_input', message);
const mismatch = () =>
  new StationStoreError('conflict', 'capture contents differ from the preview');
interface Deps {
  sql: (q: string) => StatementSync;
  transaction: <T>(f: () => T) => T;
  recordIncident: RecordIncident;
  databasePath: string;
  notify: (capture: string, radio: string | null) => void;
}
interface Page {
  kind?: string;
  after?: number;
  limit?: number;
}
export function makeProfileImportStore({
  sql,
  transaction,
  databasePath,
  notify,
  recordIncident,
}: Deps) {
  function importRows(c: ProfileApply): ProfileImportResult {
    const directory = join(dirname(databasePath), 'imports');
    const filename = join(directory, c.capture_id + '.sqlite');
    if (
      !lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(filename, { throwIfNoEntry: false })?.isFile()
    )
      throw new StationStoreError('not_found', 'capture missing; preview this donor again');
    const source = new DatabaseSync(filename, { readOnly: true, allowExtension: false });
    try {
      source.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;BEGIN');
      const manifest = JSON.parse(
        String(source.prepare('SELECT json FROM manifest').get()?.json),
      ) as { source_id: string; capture_id: string; digest: string };
      if (
        manifest.capture_id !== c.capture_id ||
        manifest.digest !== c.digest ||
        !/^[a-f0-9]{64}$/.test(manifest.source_id)
      )
        throw mismatch();
      const hash = createHash('sha256').update(manifest.source_id);
      const changedRadios = new Set<string | null>();
      let added = 0,
        unchanged = 0,
        conflicts = 0;
      const insert = sql(
        'INSERT INTO migration_record(source_id,kind,source_key,radio_id,record) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
      );
      const find = sql(
        'SELECT radio_id,record FROM migration_record WHERE source_id=? AND kind=? AND source_key=?',
      );
      const conflict = sql(
        'INSERT OR IGNORE INTO migration_conflict(source_id,kind,source_key,digest,radio_id,record) VALUES(?,?,?,?,?,?)',
      );
      for (const row of source
        .prepare('SELECT seq,kind,source_key,radio_id,record FROM capture ORDER BY seq')
        .iterate()) {
        const { seq, kind, source_key: key, radio_id: radio, record } = row;
        if (
          !Number.isSafeInteger(seq) ||
          typeof kind !== 'string' ||
          !kinds.includes(kind) ||
          typeof key !== 'string' ||
          typeof record !== 'string' ||
          (radio !== null && (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio)))
        )
          throw invalid('invalid staged row');
        hash.update(JSON.stringify([kind, key, radio, record]));
        if (insert.run(manifest.source_id, kind, key, radio, record).changes) {
          const parsed: unknown = JSON.parse(record);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            throw invalid('invalid staged record');
          projectImport(
            sql,
            manifest.source_id,
            {
              seq: Number(seq),
              kind,
              source_key: key,
              radio_id: radio,
              record: parsed as Record<string, unknown>,
            },
            recordIncident,
          );
          changedRadios.add(radio);
          added++;
        } else {
          const old = find.get(manifest.source_id, kind, key);
          if (old?.radio_id === radio && old.record === record) unchanged++;
          else {
            conflict.run(
              manifest.source_id,
              kind,
              key,
              createHash('sha256')
                .update(JSON.stringify([radio, record]))
                .digest('hex'),
              radio,
              record,
            );
            conflicts++;
          }
        }
      }
      if (hash.digest('hex') !== c.digest) throw mismatch();
      if (added)
        for (const radio of restoreProfileDirectory(sql, manifest.source_id))
          changedRadios.add(radio);
      for (const radio of changedRadios) {
        if (radio) {
          restoreImportedHashtagNames(sql, manifest.source_id, radio);
          reconcileImportedThreads(sql, radio);
        }
      }
      const report = { capture_id: c.capture_id, added, unchanged, conflicts };
      sql('INSERT INTO migration_run(capture_id,source_id,digest,result) VALUES(?,?,?,?)').run(
        c.capture_id,
        manifest.source_id,
        c.digest,
        JSON.stringify(report),
      );
      if (changedRadios.size)
        sql(
          "INSERT INTO metadata(key,value) VALUES('directory-revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).run(c.capture_id);
      for (const receiver of changedRadios) notify(c.capture_id, receiver);
      return report;
    } finally {
      source.close();
    }
  }
  function applyProfile(c: ProfileApply) {
    if (
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(c.capture_id) ||
      !/^[a-f0-9]{64}$/.test(c.digest)
    )
      throw invalid('invalid capture id or digest');
    return transaction(() => {
      const row = reserveCommand(
        sql,
        c.command_id,
        JSON.stringify([c.kind, c.capture_id, c.digest]),
      );
      if (!row.created) {
        if (row.entry.state === 'complete') return row.entry.result as ProfileImportResult;
        throw new StationStoreError('conflict', 'import is already pending');
      }
      const prior = sql('SELECT digest,result FROM migration_run WHERE capture_id=?').get(
        c.capture_id,
      );
      if (prior && prior.digest !== c.digest) throw mismatch();
      const result = prior
        ? (JSON.parse(String(prior.result)) as ProfileImportResult)
        : importRows(c);
      finishCommand(sql, c.command_id, { state: 'complete', result });
      return result;
    });
  }
  function profileArchive({ kind, after = 0, limit = 80 }: Page = {}) {
    if (
      (kind !== undefined && kind !== 'conflicts' && !kinds.includes(kind)) ||
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 200
    )
      throw invalid('invalid archive page');
    const columns =
      'SELECT seq,source_id,kind,source_key,radio_id,record FROM migration_record WHERE ';
    const rows =
      kind === 'conflicts'
        ? sql(
            'SELECT rowid AS seq,source_id,kind,source_key,radio_id,record FROM migration_conflict WHERE rowid>? ORDER BY rowid LIMIT ?',
          ).all(after, limit + 1)
        : kind
          ? sql(columns + 'kind=? AND seq>? ORDER BY seq LIMIT ?').all(kind, after, limit + 1)
          : sql(columns + 'seq>? ORDER BY seq LIMIT ?').all(after, limit + 1);
    return {
      rows: rows.slice(0, limit).map(
        (r) =>
          ({
            ...r,
            record: JSON.parse(String(r.record)) as Record<string, unknown>,
          }) as unknown as ArchivedRow & { source_id: string },
      ),
      next: rows.length > limit ? Number(rows[limit - 1].seq) : null,
    };
  }
  return { applyProfile, profileArchive };
}
