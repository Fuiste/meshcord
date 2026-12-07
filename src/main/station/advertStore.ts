import { randomUUID } from 'node:crypto';

import type { MeshCoreRfParseResult } from '../../shared/meshcoreRfPacketParse';
import type { MeshcoreStationContact } from './meshcoreContacts';
import type { NodeSql } from './nodeProjection';
import { StationStoreError } from './storeTypes';
import { verifiedAdvert } from './verifiedAdvert';

export const advertWindow = 3_600_000;
export const advertSchema = `CREATE TABLE IF NOT EXISTS heard_advert(
  radio_id TEXT NOT NULL,peer_key TEXT NOT NULL,seq INTEGER NOT NULL,observed INTEGER NOT NULL,
  stamp INTEGER NOT NULL,digest TEXT NOT NULL,conflict INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(radio_id,peer_key),FOREIGN KEY(radio_id,seq) REFERENCES rf_packet(radio_id,seq) ON DELETE CASCADE) STRICT;
  CREATE INDEX IF NOT EXISTS heard_advert_packet ON heard_advert(radio_id,seq);
  CREATE TRIGGER IF NOT EXISTS drop_unretained_heard_contact AFTER DELETE ON heard_advert
  WHEN EXISTS(SELECT 1 FROM contact WHERE radio_id=old.radio_id AND public_key=old.peer_key AND active=0) BEGIN
    DELETE FROM contact WHERE radio_id=old.radio_id AND public_key=old.peer_key AND active=0 AND sync_token='heard'
      AND NOT EXISTS(SELECT 1 FROM friend WHERE radio_id=old.radio_id AND peer_key=old.peer_key)
      AND NOT EXISTS(SELECT 1 FROM team_link WHERE radio_id=old.radio_id AND peer_key=old.peer_key)
      AND NOT EXISTS(SELECT 1 FROM conversation WHERE radio_id=old.radio_id AND peer_key=old.peer_key);
    UPDATE contact SET sync_token='retained-heard' WHERE radio_id=old.radio_id AND public_key=old.peer_key AND sync_token='heard';
    DELETE FROM metadata WHERE key='contact-summary:'||old.radio_id;
    UPDATE metadata SET value=hex(randomblob(16)) WHERE key='directory-revision';
  END;
  PRAGMA user_version=28;`;
export function rememberAdvert(
  sql: NodeSql,
  radio: string,
  seq: number,
  at: number,
  raw: Uint8Array,
  parsed?: MeshCoreRfParseResult,
) {
  const adv = verifiedAdvert(raw, parsed);
  if (!adv || adv.key === radio) return;
  const previous = sql(
    'SELECT stamp,observed,conflict,digest FROM heard_advert WHERE radio_id=? AND peer_key=?',
  ).get(radio, adv.key);
  const stored =
    sql(`INSERT INTO heard_advert(radio_id,peer_key,seq,observed,stamp,digest) VALUES(?,?,?,?,?,?)
    ON CONFLICT(radio_id,peer_key) DO UPDATE SET seq=excluded.seq,observed=excluded.observed,stamp=excluded.stamp,
    digest=excluded.digest,conflict=(heard_advert.stamp=excluded.stamp AND (heard_advert.conflict OR heard_advert.digest!=excluded.digest))
    WHERE heard_advert.stamp<=excluded.stamp RETURNING conflict`).get(
      radio,
      adv.key,
      seq,
      at,
      adv.timestamp,
      adv.digest,
    );
  if (!stored) return;
  if (
    sql('SELECT active FROM contact WHERE radio_id=? AND public_key=?').get(radio, adv.key)
      ?.active === 1
  )
    return;
  if (
    previous?.stamp === adv.timestamp &&
    previous.conflict === stored.conflict &&
    (previous.digest === adv.digest || stored.conflict === 1) &&
    Number(previous.observed) >= at - advertWindow
  )
    return;
  if (!stored.conflict)
    sql(`INSERT INTO contact(radio_id,public_key,name,type,latitude,longitude,last_advert,updated_at,active,sync_token,flags)
    VALUES(?,?,?,?,?,?,?,?,0,'heard',0) ON CONFLICT(radio_id,public_key) DO UPDATE SET name=excluded.name,type=excluded.type,
    latitude=excluded.latitude,longitude=excluded.longitude,last_advert=excluded.last_advert,updated_at=excluded.updated_at,sync_token='heard'
    WHERE contact.active=0 AND contact.sync_token IN ('heard','retained-heard') AND contact.last_advert<=excluded.last_advert`).run(
      radio,
      adv.key,
      adv.name,
      adv.type,
      adv.latitude,
      adv.longitude,
      adv.timestamp,
      at,
    );
  sql('DELETE FROM metadata WHERE key=?').run('contact-summary:' + radio);
  sql("INSERT OR REPLACE INTO metadata(key,value) VALUES('directory-revision',?)").run(
    randomUUID(),
  );
  return adv.key;
}
export function advertForContact(
  sql: NodeSql,
  now: number,
  radio: string,
  peer: string,
): Uint8Array {
  const row =
    sql(`SELECT p.bytes FROM heard_advert a JOIN rf_packet p ON p.radio_id=a.radio_id AND p.seq=a.seq
    WHERE a.radio_id=? AND a.peer_key=? AND a.conflict=0 AND a.observed>=?`).get(
      radio,
      peer,
      now - advertWindow,
    );
  if (!(row?.bytes instanceof Uint8Array) || verifiedAdvert(row.bytes)?.key !== peer)
    throw new StationStoreError(
      'not_found',
      'No retained verified advert for this node on this radio',
    );
  return row.bytes;
}
export function backfillAdverts(sql: NodeSql, at: number) {
  const rows = sql(
    "SELECT radio_id,seq,observed_at,bytes FROM rf_packet WHERE payload='ADVERT' AND observed_at>=? ORDER BY observed_at,seq",
  ).iterate(at - advertWindow);
  for (const row of rows)
    if (row.bytes instanceof Uint8Array)
      rememberAdvert(
        sql,
        String(row.radio_id),
        Number(row.seq),
        Number(row.observed_at),
        row.bytes,
      );
}

export function saveContactReadback(
  sql: NodeSql,
  radio: string,
  peer: string,
  row: MeshcoreStationContact,
  at: number,
) {
  if (row.publicKey !== peer)
    throw new StationStoreError('conflict', 'Radio contact identity changed');
  sql(`INSERT INTO contact(radio_id,public_key,name,type,latitude,longitude,last_advert,modified_seconds,updated_at,flags,active,sync_token)
    VALUES(?,?,?,?,?,?,?,?,?,?,1,'readback') ON CONFLICT(radio_id,public_key) DO UPDATE SET
    name=excluded.name,type=excluded.type,latitude=excluded.latitude,longitude=excluded.longitude,last_advert=excluded.last_advert,
    modified_seconds=excluded.modified_seconds,updated_at=excluded.updated_at,flags=excluded.flags,active=1,sync_token='readback'`).run(
    radio,
    peer,
    row.name,
    row.type,
    row.latitude ?? null,
    row.longitude ?? null,
    row.lastAdvertSeconds,
    row.lastModifiedSeconds ?? null,
    at,
    row.flags,
  );
  sql(
    "UPDATE conversation SET active=1,name=? WHERE radio_id=? AND peer_key=? AND kind='direct'",
  ).run(row.name, radio, peer);
  sql('DELETE FROM metadata WHERE key=?').run('contact-summary:' + radio);
  sql("INSERT OR REPLACE INTO metadata(key,value) VALUES('directory-revision',?)").run(
    randomUUID(),
  );
}
