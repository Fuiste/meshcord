import type { StatementSync } from 'node:sqlite';

import type { ArchiveIndex } from '../../shared/stationArchiveWire';
import type { ArchivedRow } from './profileProjection';
import { StationStoreError } from './storeTypes';

export const archiveKinds = [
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
interface Page {
  kind?: string;
  after?: number;
  limit?: number;
}
const invalid = () => new StationStoreError('invalid_input', 'invalid archive request');
const validOffset = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function makeProfileArchive(sql: (query: string) => StatementSync) {
  function readPage({ kind, after = 0, limit = 80 }: Page, metadata: boolean) {
    if (
      (kind !== undefined && kind !== 'conflicts' && !archiveKinds.includes(kind)) ||
      !validOffset(after) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 200
    )
      throw invalid();
    const conflicts = kind === 'conflicts';
    const table = conflicts ? 'published_conflict' : 'published_record';
    // A single import appends its rows after all published records. Skip this entire suffix
    // even when an empty page would otherwise walk every private row looking for a match.
    const physical = conflicts ? 'migration_conflict' : 'migration_record';
    const before = Number(
      sql(
        `SELECT min((SELECT rowid FROM ${physical} WHERE import_capture=p.capture ORDER BY rowid LIMIT 1)) AS seq FROM import_progress p`,
      ).get()?.seq ?? Number.MAX_SAFE_INTEGER,
    );
    const fields = metadata
      ? 'substr(source_key,1,240) AS source_key,octet_length(record) AS bytes,substr(record,1,512) AS preview'
      : 'source_key,record';
    const scoped = !!kind && !conflicts;
    const rows = sql(
      `SELECT seq,source_id,kind,radio_id,${fields} FROM ${table} WHERE ${scoped ? 'kind=? AND ' : ''}seq>? AND seq<? ORDER BY seq LIMIT ?`,
    ).all(...(scoped ? [kind] : []), after, before, limit + 1);
    return {
      rows: rows.slice(0, limit),
      next: rows.length > limit ? Number(rows[limit - 1].seq) : null,
    };
  }
  function profileArchive(page: Page = {}) {
    const { rows, next } = readPage(page, false);
    return {
      rows: rows.map(
        (row) =>
          ({
            ...row,
            record: JSON.parse(String(row.record)) as Record<string, unknown>,
          }) as unknown as ArchivedRow & { source_id: string },
      ),
      next,
    };
  }
  function profileArchiveIndex(page: Page = {}): ArchiveIndex {
    return readPage(page, true) as unknown as ArchiveIndex;
  }
  function profileArchiveChunk(collection: 'records' | 'conflicts', seq: number, offset: number) {
    if (
      !['records', 'conflicts'].includes(collection) ||
      !validOffset(seq) ||
      !seq ||
      !validOffset(offset)
    )
      throw invalid();
    const table = collection === 'records' ? 'published_record' : 'published_conflict';
    const row = sql(
      `SELECT octet_length(record) AS bytes,substr(CAST(record AS BLOB),?,65536) AS data FROM ${table} WHERE seq=?`,
    ).get(offset + 1, seq);
    if (!row) throw new StationStoreError('not_found', 'archive record does not exist');
    if (offset > Number(row.bytes)) throw invalid();
    return {
      bytes: Number(row.bytes),
      offset,
      data: Buffer.from(row.data as Uint8Array).toString('base64'),
    };
  }
  return { profileArchive, profileArchiveIndex, profileArchiveChunk };
}
