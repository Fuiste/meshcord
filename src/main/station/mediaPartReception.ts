import type { StatementSync } from 'node:sqlite';

import type { MediaPartReception } from '../../shared/meshcordMedia/station';

export const mediaPartReceptionSchema = `
  CREATE TABLE IF NOT EXISTS media_part_reception (
    artifact_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,
    profile TEXT CHECK (profile IN ('primary', 'radio2')),
    snr_db REAL NOT NULL,
    PRIMARY KEY (artifact_id, ordinal),
    FOREIGN KEY (artifact_id, ordinal) REFERENCES media_part(artifact_id, ordinal) ON DELETE CASCADE
  ) STRICT;
`;

type Part = typeof MediaPartReception.Type;
export type MediaRx = Omit<Part, 'ordinal'>;
type Sql = (query: string) => StatementSync;

export function recordPartReception(sql: Sql, id: string, ordinal: number, rx: MediaRx) {
  sql(
    'INSERT INTO media_part_reception(artifact_id, ordinal, observed_at, profile, snr_db) VALUES (?, ?, ?, ?, ?)',
  ).run(id, ordinal, rx.observed_at, rx.profile, rx.snr_db);
}

export function partReceptions(sql: Sql, id: string) {
  return sql(
    'SELECT ordinal, observed_at, profile, snr_db FROM media_part_reception WHERE artifact_id=? ORDER BY ordinal',
  ).all(id) as unknown as Part[];
}
