import { createHash } from 'node:crypto';
import { lstatSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import type { ProfileApply } from '../../shared/stationMigration';
import { archiveKinds } from './profileArchive';
import { messageStager } from './profileMessages';
import { StationStoreError } from './storeTypes';

const rowsPerBatch = 96;
const bytesPerBatch = 512 * 1024;
export const captureMismatch = () =>
  new StationStoreError('conflict', 'capture contents differ from the preview');
const invalid = () => new StationStoreError('invalid_input', 'invalid staged record');

export function forgetPreparedCapture(database: string, capture: string) {
  if (!/^[a-f0-9-]{36}$/.test(capture)) throw invalid();
  const directory = join(dirname(database), 'imports');
  const scratch = join(directory, capture + '.prepared.sqlite');
  if (
    lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() &&
    lstatSync(scratch, { throwIfNoEntry: false })?.isFile()
  )
    unlinkSync(scratch);
}

/** Scratch commits survive a stopped station. Only the final verified snapshot reaches station tables. */
export function* prepareCapture(
  databasePath: string,
  command: ProfileApply,
  find: StatementSync,
  onManifest: () => void,
) {
  const directory = join(dirname(databasePath), 'imports');
  const filename = join(directory, command.capture_id + '.sqlite');
  const prepared = join(directory, command.capture_id + '.prepared.sqlite');
  if (
    !lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
    !lstatSync(filename, { throwIfNoEntry: false })?.isFile()
  )
    throw new StationStoreError('not_found', 'capture missing; preview this donor again');
  const existing = lstatSync(prepared, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw invalid();
  const source = new DatabaseSync(filename, { readOnly: true, allowExtension: false });
  try {
    source.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const manifest = JSON.parse(
      String(source.prepare('SELECT json FROM manifest').get()?.json),
    ) as { source_id: string; capture_id: string; digest: string };
    if (
      manifest.capture_id !== command.capture_id ||
      manifest.digest !== command.digest ||
      !/^[a-f0-9]{64}$/.test(manifest.source_id)
    )
      throw captureMismatch();
    onManifest();
    const stage = new DatabaseSync(prepared, { allowExtension: false });
    let corrupt = false,
      handedOff = false;
    try {
      stage.exec(`PRAGMA trusted_schema=OFF;
        CREATE TABLE IF NOT EXISTS prepared(seq INTEGER PRIMARY KEY,kind TEXT NOT NULL,source_key TEXT NOT NULL,radio_id TEXT,record TEXT NOT NULL,
          UNIQUE(kind,source_key)) STRICT;`);
      const after = Number(
        stage.prepare('SELECT coalesce(max(seq),0) AS seq FROM prepared').get()?.seq,
      );
      const select = source.prepare(
        'SELECT seq,kind,source_key,radio_id,record FROM capture WHERE seq>? ORDER BY seq',
      );
      const insert = stage.prepare('INSERT INTO prepared VALUES(?,?,?,?,?)');
      let count = 0,
        bytes = 0;
      for (const { seq, kind, source_key: key, radio_id: radio, record } of select.iterate(after)) {
        if (
          !Number.isSafeInteger(seq) ||
          typeof kind !== 'string' ||
          !archiveKinds.includes(kind) ||
          typeof key !== 'string' ||
          typeof record !== 'string' ||
          (radio !== null && (typeof radio !== 'string' || !/^[a-f0-9]{64}$/.test(radio)))
        )
          throw invalid();
        const parsed: unknown = JSON.parse(record);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid();
        if (!count) stage.exec('BEGIN');
        insert.run(seq, kind, key, radio, record);
        count++;
        bytes += Buffer.byteLength(record);
        if (count >= rowsPerBatch || bytes >= bytesPerBatch) {
          stage.exec('COMMIT');
          count = bytes = 0;
          yield;
        }
      }
      if (count) stage.exec('COMMIT');
      // Rehash every staged byte after a restart. Previous import decisions may have changed.
      stage.exec(`CREATE TABLE IF NOT EXISTS disposition(seq INTEGER PRIMARY KEY,action TEXT NOT NULL,digest TEXT) STRICT;
        DELETE FROM disposition; BEGIN;`);
      const classify = stage.prepare('INSERT INTO disposition VALUES(?,?,?)');
      const stageMessage = messageStager(stage, manifest.source_id);
      const digest = createHash('sha256').update(manifest.source_id);
      count = bytes = 0;
      const report = { capture_id: command.capture_id, added: 0, unchanged: 0, conflicts: 0 };
      const changedRadios = new Set<string | null>();
      for (const { seq, kind, source_key, radio_id, record } of stage
        .prepare('SELECT seq,kind,source_key,radio_id,record FROM prepared ORDER BY seq')
        .iterate()) {
        digest.update(JSON.stringify([kind, source_key, radio_id, record]));
        const previous = find.get(manifest.source_id, kind, source_key, command.capture_id);
        if (!previous || previous.import_capture === command.capture_id) {
          classify.run(seq, 'add', null);
          if (kind === 'messages' && typeof radio_id === 'string')
            stageMessage(
              Number(seq),
              String(source_key),
              radio_id,
              JSON.parse(String(record)) as Record<string, unknown>,
            );
          changedRadios.add(radio_id as string | null);
          report.added++;
        } else if (previous.radio_id === radio_id && previous.record === record) {
          report.unchanged++;
        } else {
          classify.run(
            seq,
            'conflict',
            createHash('sha256')
              .update(JSON.stringify([radio_id, record]))
              .digest('hex'),
          );
          report.conflicts++;
        }
        count++;
        bytes += Buffer.byteLength(String(record));
        if (count >= rowsPerBatch || bytes >= bytesPerBatch) {
          count = bytes = 0;
          yield;
        }
      }
      if (digest.digest('hex') !== command.digest) {
        corrupt = true;
        throw captureMismatch();
      }
      stage.exec('COMMIT; BEGIN');
      stage.prepare('SELECT 1 FROM prepared LIMIT 1').get();
      handedOff = true;
      return {
        sourceId: manifest.source_id,
        filename: prepared,
        report,
        changedRadios,
        release(published: boolean) {
          stage.close();
          if (published) unlinkSync(prepared);
        },
      };
    } finally {
      if (!handedOff) stage.close();
      if (corrupt) unlinkSync(prepared);
    }
  } finally {
    source.close();
  }
}
