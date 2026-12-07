import type { StatementSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import type { ProfileApply, ProfileImportResult } from '../../shared/stationMigration';
import type { RecordIncident } from './incidentBook';
import { reconcileImportedThreads } from './profileChannelThreads';
import { restoreProfileDirectory } from './profileDirectory';
import { restoreImportedHashtagNames } from './profileHashtagNames';
import { captureMismatch, prepareCapture } from './profilePreparation';
import { makeProfileArchive } from './profileArchive';
import { type ArchivedRow, projectImport } from './profileProjection';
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
    if (report.conflicts)
      sql(`INSERT OR IGNORE INTO migration_conflict(source_id,kind,source_key,digest,radio_id,record)
      SELECT ?,p.kind,p.source_key,d.digest,p.radio_id,p.record FROM importing.disposition d
      JOIN importing.prepared p USING(seq) WHERE d.action='conflict' ORDER BY p.seq`).run(sourceId);
    if (report.added)
      sql(`INSERT INTO migration_record(source_id,kind,source_key,radio_id,record)
      SELECT ?,p.kind,p.source_key,p.radio_id,p.record FROM importing.disposition d
      JOIN importing.prepared p USING(seq) WHERE d.action='add' ORDER BY p.seq`).run(sourceId);
    const projections =
      sql(`SELECT p.seq,p.kind,p.source_key,p.radio_id,p.record FROM importing.disposition d JOIN importing.prepared p USING(seq)
      WHERE d.action='add' AND p.kind IN ('messages','board_hosts','board_requests','board_cache','drafts','read_marks') ORDER BY p.seq`);
    for (const row of projections.iterate()) {
      const entry = {
        ...row,
        record: JSON.parse(String(row.record)) as Record<string, unknown>,
      } as unknown as ArchivedRow;
      projectImport(sql, sourceId, entry, recordIncident);
    }
    if (report.added)
      for (const radio of restoreProfileDirectory(sql, sourceId)) changedRadios.add(radio);
    for (const radio of changedRadios) {
      if (radio) {
        restoreImportedHashtagNames(sql, sourceId, radio);
        reconcileImportedThreads(sql, radio);
      }
    }
    sql('INSERT INTO migration_run(capture_id,source_id,digest,result) VALUES(?,?,?,?)').run(
      c.capture_id,
      sourceId,
      c.digest,
      JSON.stringify(report),
    );
    if (changedRadios.size)
      sql(
        "INSERT INTO metadata(key,value) VALUES('directory-revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(c.capture_id);
    for (const receiver of changedRadios) notify(c.capture_id, receiver);
    return report;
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
    const revision = () => Number(sql('SELECT count(*) AS n FROM migration_run').get()?.n);
    const before = revision();
    const find = sql(
      'SELECT radio_id,record FROM migration_record WHERE source_id=? AND kind=? AND source_key=?',
    );
    const prepared = yield* prepareCapture(databasePath, c, find);
    let published = false;
    try {
      const file = pathToFileURL(prepared.filename);
      file.searchParams.set('mode', 'ro');
      sql('ATTACH DATABASE ? AS importing').run(file.href);
      try {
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
