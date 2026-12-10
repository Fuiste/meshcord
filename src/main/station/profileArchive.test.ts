import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { archiveBytes, archiveIndex } from './archiveClient';
import { makeProfileArchive } from './profileArchive';
import { initializeStore } from './storeSchema';

it('pages large archive entries by metadata and streams complete multibyte records and conflicts', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    initializeStore(db, randomUUID());
    const body = JSON.stringify({ cache: '🌲'.repeat(600000) });
    const insert = db.prepare(
      'INSERT INTO migration_record(seq,source_id,kind,source_key,radio_id,record) VALUES(?, ?, ?, ?, NULL, ?)',
    );
    insert.run(1, 'source', 'board_cache', 'old', body);
    insert.run(2, 'source', 'board_cache', 'new', '{}');
    db.prepare(
      "INSERT INTO migration_conflict(source_id,kind,source_key,radio_id,digest,record) VALUES('source','board_cache','old',NULL,'different',?)",
    ).run('{}');
    const store = makeProfileArchive((q) => db.prepare(q));
    const query = (path: string) => {
      const url = new URL(path, 'http://fixture.local');
      const [, , , route, collection, seq] = url.pathname.split('/');
      return Promise.resolve(
        route === 'archive-index'
          ? store.profileArchiveIndex({ limit: Number(url.searchParams.get('limit')) })
          : store.profileArchiveChunk(
              collection as 'records' | 'conflicts',
              Number(seq),
              Number(url.searchParams.get('offset')),
            ),
      );
    };
    const page = await archiveIndex(query, new URLSearchParams({ limit: '1' }));
    expect(page).toMatchObject({ rows: [{ seq: 1, bytes: Buffer.byteLength(body) }], next: 1 });
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(4096);
    expect(store.profileArchiveIndex({ after: 1 })).toMatchObject({
      rows: [{ seq: 2 }],
      next: null,
    });
    const read = async (collection: 'records' | 'conflicts') => {
      const bytes: Buffer[] = [];
      for await (const chunk of archiveBytes(query, collection, 1)) {
        expect(chunk.byteLength).toBeLessThanOrEqual(65536);
        bytes.push(chunk);
      }
      return Buffer.concat(bytes).toString('utf8');
    };
    expect(await read('records')).toEqual(body);
    expect(await read('conflicts')).toBe('{}');
    expect(() => store.profileArchiveChunk('records', 2, 3)).toThrow();
    expect(() => store.profileArchiveChunk('records', 42, 0)).toThrow();
  } finally {
    db.close();
  }
});
