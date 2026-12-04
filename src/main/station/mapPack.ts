import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';

import type { MapPack } from '../../shared/stationMapPack';
import { checkPrivateFile, openPrivateFile, privateDirectory } from './localPermissions';

const filename = 'offline-map.mbtiles';
const maxPackBytes = 2 * 1024 ** 3;
const maxTileBytes = 512 * 1024;
const columns = 'zoom_level=? AND tile_column=? AND tile_row=?';
const plain = (s: string) =>
  s
    .replace(
      /<a\b[^>]*?\bhref\s*=\s*["'](https?:\/\/[^"'<>\s]+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      '$2 ($1)',
    )
    .replace(/<[^>]*>/g, '')
    .replaceAll('&copy;', '©')
    .replaceAll('&amp;', '&')
    .trim();
const missing = (cause: unknown) => (cause as NodeJS.ErrnoException).code === 'ENOENT';

function openPack(path: string) {
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  db.exec(
    'PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA automatic_index=OFF; PRAGMA cache_size=-256',
  );
  return db;
}

async function identity(path: string) {
  const stat = await lstat(path, { bigint: true });
  if (!stat.isFile() || stat.size < 512n || stat.size > BigInt(maxPackBytes))
    throw Error('choose a standalone mbtiles file up to 2 gib');
  return { bytes: Number(stat.size), revision: [stat.ino, stat.size, stat.mtimeNs].join('-') };
}

const flatTiles = 'tiles WHERE ' + columns;
const normalizedTiles = 'map JOIN images ON images.tile_id=map.tile_id WHERE ' + columns;

function physicalTable(db: DatabaseSync, name: string) {
  const table = db
    .prepare('SELECT type FROM pragma_table_list WHERE schema=? AND name=?')
    .get('main', name);
  return (
    table?.type === 'table' &&
    !db.prepare('SELECT 1 FROM pragma_table_xinfo(?) WHERE hidden<>0 LIMIT 1').get(name)
  );
}

function tileSource(db: DatabaseSync) {
  if (physicalTable(db, 'tiles')) return flatTiles;
  // Normalized MBTiles often expose a tiles view. Read known physical columns
  // directly so that importing a pack cannot supply its own query.
  if (physicalTable(db, 'map') && physicalTable(db, 'images')) return normalizedTiles;
  throw Error('choose a flat or normalized raster mbtiles pack');
}

function inspect(db: DatabaseSync): Omit<MapPack, 'revision' | 'bytes'> {
  if (!physicalTable(db, 'metadata')) throw Error('mbtiles requires a physical metadata table');
  const source = tileSource(db);
  const plans = db
    .prepare('EXPLAIN QUERY PLAN SELECT tile_data FROM ' + source)
    .all(0, 0, 0)
    .map((row) => String(row.detail));
  const positionTable = source === flatTiles ? 'tiles' : 'map';
  if (
    !plans.some(
      (plan) =>
        plan.startsWith('SEARCH ' + positionTable + ' USING ') &&
        ['zoom_level=?', 'tile_column=?', 'tile_row=?'].every((key) => plan.includes(key)),
    )
  )
    throw Error('mbtiles requires an index on zoom_level, tile_column and tile_row');
  if (
    source === normalizedTiles &&
    !plans.some(
      (plan) =>
        plan.startsWith('SEARCH images USING ') &&
        (plan.includes('tile_id=?') || plan.includes('INTEGER PRIMARY KEY (rowid=?)')),
    )
  )
    throw Error('normalized mbtiles requires an index on images.tile_id');
  const entries = db
    .prepare('SELECT substr(name,1,80) k, substr(value,1,4097) v FROM metadata LIMIT 129')
    .all();
  if (entries.length > 128) throw Error('map pack metadata exceeds 128 entries');
  const metadata = new Map<string, string>();
  for (const e of entries) {
    if (
      typeof e.k !== 'string' ||
      typeof e.v !== 'string' ||
      e.v.length > 4096 ||
      metadata.has(e.k)
    )
      throw Error('invalid or oversized map pack metadata');
    metadata.set(e.k, e.v);
  }
  const name = plain(metadata.get('name') ?? '');
  const format = metadata.get('format');
  if (!name || (format !== 'png' && format !== 'jpg'))
    throw Error('choose a named png or jpg raster mbtiles pack');
  const minZoom = Number(metadata.get('minzoom') ?? 0),
    maxZoom = Number(metadata.get('maxzoom') ?? 22);
  if (
    ![minZoom, maxZoom].every((n) => Number.isInteger(n) && n >= 0 && n <= 22) ||
    maxZoom < minZoom
  )
    throw Error('map pack zoom range must be between 0 and 22');
  const coordinates = metadata.get('center')?.split(',').map(Number);
  const center: MapPack['center'] =
    coordinates?.length === 3 &&
    coordinates.every(Number.isFinite) &&
    Math.abs(coordinates[0]) <= 180 &&
    Math.abs(coordinates[1]) <= 85.05113 &&
    Number.isInteger(coordinates[2]) &&
    coordinates[2] >= minZoom &&
    coordinates[2] <= maxZoom
      ? [coordinates[0], coordinates[1], coordinates[2]]
      : undefined;
  return {
    name,
    format,
    attribution: plain(metadata.get('attribution') ?? ''),
    minZoom,
    maxZoom,
    center,
  };
}

async function describe(path: string): Promise<MapPack> {
  const stamp = await identity(path);
  const db = openPack(path);
  try {
    return { ...inspect(db), ...stamp };
  } finally {
    db.close();
  }
}

export async function currentMapPack(profile: string): Promise<MapPack | null> {
  try {
    return await describe(join(profile, filename));
  } catch (cause) {
    // catch-no-log-ok an empty profile uses the bundled overview.
    if (missing(cause)) return null;
    throw cause;
  }
}

export async function installMapPack(profile: string, source: string): Promise<MapPack> {
  const before = await identity(source);
  for (const suffix of ['-wal', '-journal']) {
    try {
      if ((await lstat(source + suffix)).size)
        throw Error('close the map editor and checkpoint this pack before importing');
    } catch (cause) {
      // catch-no-log-ok a portable, checkpointed pack has no journal.
      if (!missing(cause)) throw cause;
    }
  }
  await privateDirectory(profile, true);
  const scratch = join(profile, '.map-' + randomUUID() + '.tmp');
  try {
    const output = await openPrivateFile(scratch);
    try {
      await pipeline(
        createReadStream(source, { end: before.bytes - 1 }),
        output.createWriteStream(),
      );
    } finally {
      await output.close();
    }
    await checkPrivateFile(scratch);
    if ((await identity(source)).revision !== before.revision)
      throw Error('source map changed during import');
    const metadata = await describe(scratch);
    if (metadata.bytes !== before.bytes) throw Error('incomplete map pack copy');
    await rename(scratch, join(profile, filename));
    return metadata;
  } finally {
    await rm(scratch, { force: true });
  }
}

export async function clearMapPack(profile: string) {
  await rm(join(profile, filename), { force: true });
}

export async function readMapTile(
  profile: string,
  revision: string,
  z: number,
  x: number,
  y: number,
) {
  if (
    !Number.isInteger(z) ||
    z < 0 ||
    z > 22 ||
    ![x, y].every((v) => Number.isInteger(v) && v >= 0 && v < 2 ** z) ||
    typeof revision !== 'string' ||
    !/^\d+-\d+-\d+$/.test(revision)
  )
    throw Error('invalid map tile request');
  const path = join(profile, filename);
  try {
    if ((await identity(path)).revision !== revision) return null;
    const db = openPack(path);
    let bytes: Buffer;
    try {
      const row = db
        .prepare(
          "SELECT CASE WHEN typeof(tile_data)='blob' AND length(tile_data)<=? THEN tile_data END image FROM " +
            tileSource(db) +
            ' LIMIT 1',
        )
        .get(maxTileBytes, z, x, 2 ** z - 1 - y);
      if (!(row?.image instanceof Uint8Array)) return null;
      bytes = Buffer.from(row.image);
    } finally {
      db.close();
    }
    return validRasterSize(bytes) && (await identity(path)).revision === revision ? bytes : null;
  } catch (cause) {
    // catch-no-log-ok a removed map pack falls back to the coastline.
    if (missing(cause)) return null;
    throw cause;
  }
}

function validRasterSize(b: Buffer) {
  const bounded = (w: number, h: number) => w > 0 && h > 0 && w <= 1024 && h <= 1024;
  if (
    b.length >= 24 &&
    b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    b.toString('ascii', 12, 16) === 'IHDR'
  )
    return bounded(b.readUInt32BE(16), b.readUInt32BE(20));
  if (b.length < 11 || b.readUInt16BE(0) !== 0xffd8) return false;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i++] !== 255) return false;
    while (b[i] === 255) i++;
    const code = b[i++];
    if (i + 7 >= b.length || code === 0xda || code === 0xd9) return false;
    const length = b.readUInt16BE(i);
    if (length < 2 || i + length > b.length) return false;
    if ([0xc0, 0xc1, 0xc2].includes(code))
      return length >= 7 && bounded(b.readUInt16BE(i + 5), b.readUInt16BE(i + 3));
    i += length;
  }
  return false;
}
