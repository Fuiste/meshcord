import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { ProfileApply } from '../../../shared/stationMigration';

type AddRecord = (
  kind: string,
  key: string,
  radio: string | null,
  record: Record<string, unknown>,
) => void;

/** Create the immutable donor capture consumed by the real profile.apply command. */
export function writeCapture(
  directory: string,
  source: string,
  populate: (add: AddRecord) => void,
): ProfileApply {
  const capture = randomUUID();
  const hash = createHash('sha256').update(source);
  mkdirSync(join(directory, 'imports'), { recursive: true });
  const donor = new DatabaseSync(join(directory, 'imports', capture + '.sqlite'));
  try {
    donor.exec(
      'CREATE TABLE capture(seq INTEGER PRIMARY KEY,kind,source_key,radio_id,record); CREATE TABLE manifest(json); BEGIN',
    );
    const insert = donor.prepare(
      'INSERT INTO capture(kind,source_key,radio_id,record) VALUES(?,?,?,?)',
    );
    populate((kind, key, radio, record) => {
      const body = JSON.stringify(record);
      insert.run(kind, key, radio, body);
      hash.update(JSON.stringify([kind, key, radio, body]));
    });
    const digest = hash.digest('hex');
    donor
      .prepare('INSERT INTO manifest VALUES(?)')
      .run(JSON.stringify({ source_id: source, capture_id: capture, digest }));
    donor.exec('COMMIT');
    return { kind: 'profile.apply', command_id: randomUUID(), capture_id: capture, digest };
  } finally {
    donor.close();
  }
}
