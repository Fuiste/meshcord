import type { StatementSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import type { ProfileApply, ProfileImportResult } from '../../shared/stationMigration';
import type { RecordIncident } from './incidentBook';
import { makeProfileArchive } from './profileArchive';
import { reconcileImportedThreads } from './profileChannelThreads';
import { restoreProfileDirectory } from './profileDirectory';
import { restoreImportedHashtagNames } from './profileHashtagNames';
import { installMessageBatch, publishMessages, reserveImportTargets } from './profileMessages';
import { captureMismatch, forgetPreparedCapture, prepareCapture } from './profilePreparation';
import { type ArchivedRow, projectImport } from './profileProjection';
import { discardCapture } from './profilePublication';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

const invalid = (message: string) => new StationStoreError('invalid_input', message);
interface Deps {
  sql: (q: string) => StatementSync;
  transaction: <T>(f: () => T) => T;
  recordIncident: RecordIncident;
  databasePath: string;
  notify: (capture: string, radio: string | null) => void;
}
export function makeProfileImportStore({
  sql,
  transaction,
  databasePath,
  notify,
  recordIncident,
}: Deps) {
  function importRows(
    c: ProfileApply,
    sourceId: string,
    report: ProfileImportResult,
    changedRadios: Set<string | null>,
  ): ProfileImportResult {
    sql('INSERT INTO migration_run(capture_id,source_id,digest,result) VALUES(?,?,?,?)').run(
      c.capture_id,
      sourceId,
      c.digest,
      JSON.stringify(report),
    );
    publishMessages(sql, c.capture_id, sourceId, recordIncident);
    const projections =
      sql(`SELECT p.seq,p.kind,p.source_key,p.radio_id,p.record FROM importing.disposition d JOIN importing.prepared p USING(seq)
      WHERE d.action='add' AND p.kind IN ('board_hosts','board_requests','board_cache','drafts','read_marks') ORDER BY p.seq`);
    for (const row of projections.iterate()) {
      const entry = {
        ...row,
        record: JSON.parse(String(row.record)) as Record<string, unknown>,
      } as unknown as ArchivedRow;
      projectImport(sql, sourceId, entry);
    }
    if (report.added)
      for (const radio of restoreProfileDirectory(sql, sourceId)) changedRadios.add(radio);
    for (const radio of changedRadios) {
      if (radio) {
        restoreImportedHashtagNames(sql, sourceId, radio);
        reconcileImportedThreads(sql, radio);
      }
    }
    if (changedRadios.size)
      sql(
        "INSERT INTO metadata(key,value) VALUES('directory-revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(c.capture_id);
    for (const receiver of changedRadios) notify(c.capture_id, receiver);
    sql('DELETE FROM import_target WHERE capture=?').run(c.capture_id);
    sql('DELETE FROM import_progress WHERE capture=?').run(c.capture_id);
    return report;
  }
  function* installBatches(capture: string, source: string) {
    const plan = [
      ['archive_after', 'prepared', 'seq', 'octet_length(record)'],
      ['route_after', 'prepared_route', 'id', '0'],
      ['message_after', 'prepared_message', 'seq', 'octet_length(body)'],
    ] as const;
    for (const [checkpoint, table, key, size] of plan) {
      let after = Number(
        sql('SELECT ' + checkpoint + ' AS n FROM import_progress WHERE capture=?').get(capture)?.n,
      );
      const page = sql(
        'SELECT ' +
          key +
          ' AS seq,' +
          size +
          ' AS bytes FROM importing.' +
          table +
          ' WHERE ' +
          key +
          '>? ORDER BY ' +
          key +
          ' LIMIT 96',
      );
      for (;;) {
        let through = after,
          bytes = 0;
        for (const row of page.iterate(after)) {
          through = Number(row.seq);
          bytes += Number(row.bytes);
          if (bytes >= 512 * 1024) break;
        }
        if (through === after) break;
        transaction(() => {
          if (checkpoint === 'archive_after') {
            sql(`INSERT INTO migration_record(import_capture,source_id,kind,source_key,radio_id,record)
              SELECT ?,?,p.kind,p.source_key,p.radio_id,p.record FROM importing.prepared p JOIN importing.disposition d USING(seq)
              WHERE p.seq>? AND p.seq<=? AND d.action='add' ORDER BY p.seq`).run(
              capture,
              source,
              after,
              through,
            );
            sql(`INSERT OR IGNORE INTO migration_conflict(import_capture,source_id,kind,source_key,digest,radio_id,record)
              SELECT ?,?,p.kind,p.source_key,d.digest,p.radio_id,p.record FROM importing.prepared p JOIN importing.disposition d USING(seq)
              WHERE p.seq>? AND p.seq<=? AND d.action='conflict' ORDER BY p.seq`).run(
              capture,
              source,
              after,
              through,
            );
          } else if (checkpoint === 'route_after')
            reserveImportTargets(sql, capture, source, after, through);
          else installMessageBatch(sql, capture, source, after, through);
          sql('UPDATE import_progress SET ' + checkpoint + '=? WHERE capture=?').run(
            through,
            capture,
          );
        });
        after = through;
        yield;
      }
    }
  }
  function* steps(c: ProfileApply): Generator<void, ProfileImportResult> {
    if (
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(c.capture_id) ||
      !/^[a-f0-9]{64}$/.test(c.digest)
    )
      throw invalid('invalid capture id or digest');
    const payload = JSON.stringify([c.kind, c.capture_id, c.digest]);
    const priorResult = () => {
      const command = sql('SELECT payload,state,result FROM control WHERE command_id=?').get(
        c.command_id,
      );
      if (command && command.payload !== payload)
        throw new StationStoreError('conflict', 'Command id was used for a different request');
      const prior = sql('SELECT digest,result FROM migration_run WHERE capture_id=?').get(
        c.capture_id,
      );
      if (!prior) return;
      if (prior.digest !== c.digest) throw captureMismatch();
      return JSON.parse(String(prior.result)) as ProfileImportResult;
    };
    const publish = (work: () => ProfileImportResult) =>
      transaction(() => {
        const row = reserveCommand(sql, c.command_id, payload);
        if (!row.created) {
          if (row.entry.state === 'complete') return row.entry.result as ProfileImportResult;
          throw new StationStoreError('conflict', 'import is already pending');
        }
        const result = priorResult() ?? work();
        finishCommand(sql, c.command_id, { state: 'complete', result });
        return result;
      });
    const known = priorResult();
    if (known) return publish(() => known);
    const pending = sql('SELECT digest FROM import_progress WHERE capture=?').get(c.capture_id);
    if (pending && pending.digest !== c.digest) throw captureMismatch();
    const revision = () => Number(sql('SELECT count(*) AS n FROM migration_run').get()?.n);
    const before = revision();
    const find = sql(
      'SELECT radio_id,record,import_capture FROM migration_record m WHERE source_id=? AND kind=? AND source_key=? AND (import_capture IS NULL OR import_capture=? OR EXISTS(SELECT 1 FROM migration_run WHERE capture_id=m.import_capture))',
    );
    const prepared = yield* prepareCapture(databasePath, c, find, () =>
      transaction(() =>
        sql('INSERT OR IGNORE INTO import_progress(capture,digest) VALUES(?,?)').run(
          c.capture_id,
          c.digest,
        ),
      ),
    );
    let published = false;
    try {
      for (const row of sql('SELECT capture FROM import_progress WHERE capture<>?').all(
        c.capture_id,
      )) {
        yield* discardCapture(sql, transaction, String(row.capture));
        forgetPreparedCapture(databasePath, String(row.capture));
      }
      const file = pathToFileURL(prepared.filename);
      file.searchParams.set('mode', 'ro');
      sql('ATTACH DATABASE ? AS importing').run(file.href);
      try {
        yield* installBatches(c.capture_id, prepared.sourceId);
        const result = publish(() => {
          if (revision() !== before)
            throw new StationStoreError(
              'busy',
              'another profile import was published; retry this capture',
            );
          return importRows(c, prepared.sourceId, prepared.report, prepared.changedRadios);
        });
        published = true;
        return result;
      } finally {
        sql('DETACH DATABASE importing').run();
      }
    } finally {
      prepared.release(published);
    }
  }
  function applyProfile(c: ProfileApply) {
    const work = steps(c);
    let result = work.next();
    while (!result.done) result = work.next();
    return result.value;
  }
  return { applyProfile: Object.assign(applyProfile, { steps }), ...makeProfileArchive(sql) };
}
