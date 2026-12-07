import { randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { rememberReception } from './messageReception';
import { claimImportedDirect } from './profilePublication';
import {
  type StationConversation,
  type StationDirect,
  type StationEvent,
  type StationMessage,
  StationStoreError,
  type UnresolvedDirectInput,
} from './storeTypes';

export interface ContactInput {
  public_key: string;
  name: string;
  type: number;
  flags: number;
  last_advert_seconds: number;
  modified_seconds?: number;
  latitude?: number;
  longitude?: number;
}
export interface ContactPage {
  limit?: number;
  after?: string;
  search?: string;
  located?: boolean;
  type?: number;
  inventory?: 'radio' | 'archive' | 'heard';
  bounds?: readonly [number, number, number, number];
}
export interface StationContact {
  radio_id: string;
  public_key: string;
  name: string;
  type: number;
  flags: number;
  latitude: number | null;
  longitude: number | null;
  last_advert_seconds: number;
  modified_seconds: number | null;
  updated_at: number;
  active: boolean;
  favorite: boolean;
  saveable_advert?: boolean;
  heard_advert?: boolean;
  conversation_id: string | null;
}
interface Dependencies {
  sql: (query: string) => StatementSync;
  transaction: <A>(run: () => A) => A;
  now: () => number;
  generation: string;
  channel: (id: string) => StationConversation;
  append: (
    conv: StationConversation,
    sender: string,
    text: string,
    timestamp: number,
    frame: string,
    observedAt: number | null,
    id?: string,
  ) => StationMessage;
  change: (kind: StationEvent['kind'], radio: string, conv: string | null, id: string) => void;
}
const keyPattern = /^[a-f0-9]{64}$/;
const columns = `SELECT c.radio_id,c.public_key,c.name,c.type,c.flags,c.latitude,c.longitude,
  coalesce(c.last_advert,0) AS last_advert_seconds,c.modified_seconds,c.updated_at,c.active,d.conversation_id,
  EXISTS(SELECT 1 FROM friend f WHERE f.radio_id=c.radio_id AND f.peer_key=c.public_key) AS favorite
  ,a.observed AS advert_observed, c.sync_token='heard' AS heard_advert
  FROM contact c LEFT JOIN conversation d ON d.radio_id=c.radio_id AND d.peer_key=c.public_key
  LEFT JOIN heard_advert a ON a.radio_id=c.radio_id AND a.peer_key=c.public_key AND a.conflict=0`;
function contactRow(row: Record<string, unknown>, now: number) {
  const { advert_observed, heard_advert, ...fields } = row;
  return {
    ...fields,
    ...(heard_advert === 1 ? { heard_advert: true } : {}),
    ...(row.active !== 1 &&
    typeof advert_observed === 'number' &&
    advert_observed >= now - advertWindow
      ? { saveable_advert: true }
      : {}),
    active: row.active === 1,
    favorite: row.favorite === 1,
  } as unknown as StationContact;
}

export function makeContactStore({
  sql,
  transaction,
  now,
  generation,
  channel,
  append,
  change,
}: Dependencies) {
  function contact(radio: string, key: string) {
    const row = sql(columns + ' WHERE c.radio_id=? AND c.public_key=?').get(radio, key);
    if (!row) throw new StationStoreError('not_found', 'Unknown contact for this radio');
    return contactRow(row, now());
  }

  function contacts(radio: string, opts: ContactPage = {}) {
    const limit = opts.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new StationStoreError('invalid_input', 'Contact page size must be 1 to 500');
    const search = (opts.search ?? '').trim().toLowerCase();
    if (search.length > 128)
      throw new StationStoreError('invalid_input', 'Contact search is too long');
    if (
      opts.type !== undefined &&
      (!Number.isInteger(opts.type) || opts.type < 0 || opts.type > 255)
    )
      throw new StationStoreError('invalid_input', 'Invalid contact type');
    if (opts.inventory !== undefined && !['radio', 'archive', 'heard'].includes(opts.inventory))
      throw new StationStoreError('invalid_input', 'Invalid contact inventory filter');
    const bounds = opts.bounds;
    if (
      bounds &&
      (bounds.length !== 4 ||
        bounds.some((v) => !Number.isFinite(v)) ||
        Math.abs(bounds[0]) > 180 ||
        Math.abs(bounds[2]) > 180 ||
        Math.abs(bounds[1]) > 90 ||
        Math.abs(bounds[3]) > 90 ||
        bounds[3] < bounds[1])
    )
      throw new StationStoreError('invalid_input', 'Invalid map bounds');
    const identity = JSON.stringify([
      generation,
      radio,
      search,
      opts.located ?? false,
      bounds ?? null,
      ...(opts.type !== undefined || opts.inventory !== undefined
        ? [opts.type ?? null, opts.inventory ?? null]
        : []),
    ]);
    let after = '';
    if (opts.after) {
      const token = Buffer.from(opts.after, 'base64url').toString('utf8');
      if (!token.startsWith(identity + '|') || !keyPattern.test(token.slice(identity.length + 1)))
        throw new StationStoreError('invalid_input', 'Invalid contact page token');
      after = token.slice(identity.length + 1);
    }
    const where =
      ` WHERE c.radio_id=? AND c.public_key>?
      AND (?=0 OR c.latitude IS NOT NULL) AND (?='' OR instr(lower(c.name),?)>0 OR substr(c.public_key,1,length(?))=?)
      ` +
      (opts.type !== undefined ? ' AND c.type=?' : '') +
      (opts.inventory !== undefined ? ' AND c.active=?' : '') +
      (opts.inventory === 'heard' ? " AND c.sync_token='heard'" : '') +
      (opts.inventory === 'archive' ? " AND c.sync_token<>'heard'" : '') +
      (bounds
        ? ' AND c.latitude BETWEEN ? AND ? AND ' +
          (bounds[0] <= bounds[2]
            ? 'c.longitude BETWEEN ? AND ?'
            : '(c.longitude>=? OR c.longitude<=?)')
        : '');
    const rows = sql(columns + where + ' ORDER BY c.public_key LIMIT ?').all(
      radio,
      after,
      Number(opts.located ?? false),
      search,
      search,
      search,
      search,
      ...(opts.type !== undefined ? [opts.type] : []),
      ...(opts.inventory !== undefined ? [Number(opts.inventory === 'radio')] : []),
      ...(bounds ? [bounds[1], bounds[3], bounds[0], bounds[2]] : []),
      limit + 1,
    );
    const at = now();
    const items = rows.slice(0, limit).map((row) => contactRow(row, at));
    const meta = sql('SELECT value FROM metadata WHERE key=?').get('contact-summary:' + radio);
    const stats = meta
      ? (JSON.parse(String(meta.value)) as Record<string, number | null>)
      : directorySummary(radio);
    let extent: [number, number, number, number] | null = null;
    if (stats?.located) {
      const west = Number(stats.west),
        east = Number(stats.east),
        w360 = Number(stats.west360),
        e360 = Number(stats.east360);
      const wrap = (value: number) => (value > 180 ? value - 360 : value);
      const shifted = e360 - w360 < east - west;
      extent = [
        shifted ? wrap(w360) : west,
        Number(stats.south),
        shifted ? wrap(e360) : east,
        Number(stats.north),
      ];
    }
    return {
      radio_id: radio,
      contacts: items,
      next:
        rows.length > limit
          ? Buffer.from(identity + '|' + items[limit - 1].public_key).toString('base64url')
          : null,
      total: Number(stats?.total ?? 0),
      on_radio: Number(stats?.on_radio ?? 0),
      located: Number(stats?.located ?? 0),
      updated_at: stats?.updated_at === null ? null : Number(stats?.updated_at),
      extent,
    };
  }

  function directorySummary(radio: string) {
    return sql(`SELECT count(*) AS total,count(latitude) AS located,coalesce(sum(active),0) AS on_radio,MIN(latitude) AS south,MAX(latitude) AS north,MIN(longitude) AS west,MAX(longitude) AS east,
      MIN(CASE WHEN longitude<0 THEN longitude+360 ELSE longitude END) AS west360,MAX(CASE WHEN longitude<0 THEN longitude+360 ELSE longitude END) AS east360,MAX(updated_at) AS updated_at
      FROM contact WHERE radio_id=?`).get(radio);
  }

  function thread(peer: StationContact) {
    if (peer.conversation_id) return channel(peer.conversation_id) as StationDirect;
    const reserved = claimImportedDirect(
      sql,
      peer.radio_id,
      peer.public_key,
      peer.name,
      peer.active,
    );
    if (reserved) {
      change('conversation.updated', peer.radio_id, reserved, reserved);
      return channel(reserved) as StationDirect;
    }
    const id = randomUUID();
    sql(
      "INSERT INTO conversation(conversation_id,radio_id,kind,name,peer_key,active) VALUES(?,?,'direct',?,?,?)",
    ).run(id, peer.radio_id, peer.name, peer.public_key, Number(peer.active));
    change('conversation.updated', peer.radio_id, id, id);
    return channel(id) as StationDirect;
  }

  function uniquePeer(radio: string, prefix: string) {
    if (
      !/^[a-f0-9]{12}$/.test(prefix) ||
      !sql('SELECT 1 FROM contact_inventory WHERE radio_id=? AND verified=1').get(radio)
    )
      return null;
    const hits = sql(
      columns + ' WHERE c.radio_id=? AND substr(c.public_key,1,12)=? AND c.active=1 LIMIT 2',
    ).all(radio, prefix);
    return hits.length === 1 ? contactRow(hits[0], now()) : null;
  }

  function deliver(
    frame: UnresolvedDirectInput,
    id: string,
    peer: StationContact,
    observedAt: number | null,
  ) {
    const conv = thread(peer);
    // For signed room traffic, the short author prefix is evidence in its own right.
    const sender = frame.sender_prefix ?? peer.public_key;
    const result = append(
      conv,
      sender,
      frame.text,
      frame.timestamp,
      frame.frame_id,
      observedAt,
      id,
    );
    sql(
      'INSERT INTO direct_origin(radio_id,frame_id,message_id,peer_prefix,sender_prefix,text_type) VALUES(?,?,?,?,?,?)',
    ).run(
      frame.radio_id,
      frame.frame_id,
      id,
      frame.peer_prefix,
      frame.sender_prefix ?? null,
      frame.text_type,
    );
    sql('DELETE FROM unresolved_direct WHERE radio_id=? AND frame_id=?').run(
      frame.radio_id,
      frame.frame_id,
    );
    return result;
  }

  function receiveDirect(frame: UnresolvedDirectInput) {
    return transaction(() => {
      rememberReception(sql, frame.radio_id, frame.frame_id, frame.reception);
      const origin = sql(
        'SELECT message_id FROM direct_origin WHERE radio_id=? AND frame_id=?',
      ).get(frame.radio_id, frame.frame_id);
      if (origin) return { message_id: String(origin.message_id), resolved: true };
      const held = sql(
        'SELECT message_id,observed_at FROM unresolved_direct WHERE radio_id=? AND frame_id=?',
      ).get(frame.radio_id, frame.frame_id);
      const id = held ? String(held.message_id) : randomUUID();
      const peer = uniquePeer(frame.radio_id, frame.peer_prefix);
      if (peer) {
        const firstSeen = held?.observed_at;
        deliver(
          frame,
          id,
          peer,
          typeof firstSeen === 'number' ? firstSeen : (frame.observed_at ?? now()),
        );
        return { message_id: id, resolved: true };
      }
      if (!held) {
        sql(
          'INSERT INTO unresolved_direct(message_id,radio_id,peer_prefix,sender_prefix,text,text_type,timestamp,frame_id,observed_at) VALUES(?,?,?,?,?,?,?,?,?)',
        ).run(
          id,
          frame.radio_id,
          frame.peer_prefix,
          frame.sender_prefix ?? null,
          frame.text,
          frame.text_type,
          frame.timestamp,
          frame.frame_id,
          frame.observed_at ?? now(),
        );
        change('direct.unresolved', frame.radio_id, null, id);
      }
      return { message_id: id, resolved: false };
    });
  }

  function drainDirect(radio: string) {
    return transaction(() => {
      const rows = sql(`SELECT u.* FROM unresolved_direct u JOIN (
        SELECT substr(public_key,1,12) AS prefix FROM contact WHERE radio_id=? AND active=1 GROUP BY prefix HAVING count(*)=1
      ) known ON known.prefix=u.peer_prefix WHERE u.radio_id=? ORDER BY u.seq LIMIT 128`).all(
        radio,
        radio,
      );
      let count = 0;
      for (const row of rows) {
        const peer = uniquePeer(radio, String(row.peer_prefix));
        if (!peer) continue;
        const frame = {
          radio_id: radio,
          peer_prefix: String(row.peer_prefix),
          sender_prefix: row.sender_prefix === null ? undefined : String(row.sender_prefix),
          text: String(row.text),
          text_type: Number(row.text_type),
          timestamp: Number(row.timestamp),
          frame_id: String(row.frame_id),
        };
        deliver(
          frame,
          String(row.message_id),
          peer,
          typeof row.observed_at === 'number' ? row.observed_at : null,
        );
        count++;
      }
      return count;
    });
  }

  function reconcileContacts(radio: string, items: readonly ContactInput[]) {
    if (!keyPattern.test(radio) || items.length > 65_535)
      throw new StationStoreError('invalid_input', 'Invalid radio contact inventory');
    return transaction(() => {
      const token = randomUUID();
      const seen = new Set<string>();
      for (const p of items) {
        if (
          !keyPattern.test(p.public_key) ||
          seen.has(p.public_key) ||
          p.name.length > 64 ||
          !Number.isInteger(p.type) ||
          (p.latitude === undefined) !== (p.longitude === undefined) ||
          (p.latitude !== undefined &&
            (!Number.isFinite(p.latitude) || Math.abs(p.latitude) > 90)) ||
          (p.longitude !== undefined &&
            (!Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180))
        )
          throw new StationStoreError('invalid_input', 'Invalid or duplicate contact record');
        seen.add(p.public_key);
        sql(`INSERT INTO contact(radio_id,public_key,name,type,flags,latitude,longitude,last_advert,modified_seconds,updated_at,active,sync_token) VALUES(?,?,?,?,?,?,?,?,?,?,1,?)
          ON CONFLICT(radio_id,public_key) DO UPDATE SET name=excluded.name,type=excluded.type,flags=excluded.flags,latitude=coalesce(excluded.latitude,contact.latitude),longitude=coalesce(excluded.longitude,contact.longitude),last_advert=excluded.last_advert,modified_seconds=excluded.modified_seconds,updated_at=excluded.updated_at,active=1,sync_token=excluded.sync_token`).run(
          radio,
          p.public_key,
          p.name,
          p.type,
          p.flags,
          p.latitude ?? null,
          p.longitude ?? null,
          p.last_advert_seconds,
          p.modified_seconds ?? null,
          now(),
          token,
        );
      }
      sql('UPDATE contact SET active=0 WHERE radio_id=? AND active=1 AND sync_token<>?').run(
        radio,
        token,
      );
      sql(`UPDATE conversation SET (name,active)=(SELECT name,active FROM contact WHERE radio_id=conversation.radio_id AND public_key=conversation.peer_key)
        WHERE radio_id=? AND kind='direct'`).run(radio);
      sql(
        'INSERT INTO contact_inventory(radio_id,verified) VALUES(?,1) ON CONFLICT(radio_id) DO UPDATE SET verified=1',
      ).run(radio);
      const summary = { ...directorySummary(radio), updated_at: now() };
      sql(
        "INSERT INTO metadata(key,value) VALUES('directory-revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(token);
      sql(
        'INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      ).run('contact-summary:' + radio, JSON.stringify(summary));
      change('contacts.updated', radio, null, radio);
      return { radio_id: radio, count: items.length };
    });
  }
  function invalidateContacts(radio: string) {
    sql('UPDATE contact_inventory SET verified=0 WHERE radio_id=?').run(radio);
  }

  const openThread = (radio: string, key: string) => thread(contact(radio, key));
  return {
    contacts,
    contact,
    reconcileContacts,
    drainDirect,
    receiveDirect,
    invalidateContacts,
    uniquePeer,
    openThread,
    openDirect: (radio: string, key: string) => transaction(() => openThread(radio, key)),
  };
}
import { advertWindow } from './advertStore';
