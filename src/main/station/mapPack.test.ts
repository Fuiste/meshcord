import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { clearMapPack, currentMapPack, installMapPack, readMapTile } from './mapPack';

// Each import checks real filesystem permissions, including Windows ACLs on hosted runners.
it('installs indexed raster data, flips tms rows, rejects oversized pixels and keeps the prior pack after a failed import', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mesh-map-test-')),
    profile = join(root, 'receiver'),
    source = join(root, 'tiles.mbtiles');
  try {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    );
    const big = Buffer.from(png);
    big.writeUInt32BE(8192, 16);
    const make = () => new DatabaseSync(source);
    const db = make();
    db.exec(
      "CREATE TABLE metadata(name TEXT,value TEXT);INSERT INTO metadata VALUES('name','coast'),('format','png'),('attribution','© crew');CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB);CREATE UNIQUE INDEX coords ON tiles(zoom_level,tile_column,tile_row)",
    );
    const ins = db.prepare('INSERT INTO tiles VALUES(2,1,?,?)');
    ins.run(2, png);
    ins.run(1, big);
    db.close();
    expect(await currentMapPack(profile)).toBeNull();
    const saved = await installMapPack(profile, source);
    expect(saved.name).toBe('coast');
    expect(await readMapTile(profile, saved.revision, 2, 1, 1)).toEqual(png);
    expect(await readMapTile(profile, saved.revision, 2, 1, 2)).toBeNull();
    expect(await readMapTile(profile, saved.revision, 2, 0, 0)).toBeNull();
    await expect(readMapTile(profile, saved.revision, 2, 9, 0)).rejects.toThrow('invalid map tile');
    const broken = make();
    broken.exec('DROP INDEX coords');
    broken.close();
    await expect(installMapPack(profile, source)).rejects.toThrow('requires an index');
    expect(await currentMapPack(profile)).toEqual(saved);
    expect(await readMapTile(profile, saved.revision, 2, 1, 1)).toEqual(png);
    const normalized = make();
    normalized.exec(`DROP TABLE tiles;
      CREATE TABLE map(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_id TEXT,PRIMARY KEY(zoom_level,tile_column,tile_row)) WITHOUT ROWID;
      CREATE TABLE images(tile_id TEXT PRIMARY KEY,tile_data BLOB);
      CREATE VIEW tiles AS SELECT 0 AS intentionally_unused;
      INSERT INTO map VALUES(2,1,2,'shared'),(2,0,2,'shared');`);
    normalized.prepare('INSERT INTO images VALUES(?,?)').run('shared', png);
    normalized.close();
    const packed = await installMapPack(profile, source);
    expect(await readMapTile(profile, packed.revision, 2, 1, 1)).toEqual(png);
    expect(await readMapTile(profile, packed.revision, 2, 0, 1)).toEqual(png);
    expect(await readMapTile(profile, packed.revision, 2, 0, 0)).toBeNull();
    const slow = make();
    slow.exec('DROP TABLE images; CREATE TABLE images(tile_id TEXT,tile_data BLOB);');
    slow.close();
    await expect(installMapPack(profile, source)).rejects.toThrow('index on images.tile_id');
    expect(await currentMapPack(profile)).toEqual(packed);
    await clearMapPack(profile);
    expect(await currentMapPack(profile)).toBeNull();
    expect((await readFile(source)).length).toBeGreaterThan(512);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
