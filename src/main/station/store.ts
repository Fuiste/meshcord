import { randomUUID } from 'node:crypto';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

import { MEDIA_IDLE_TIMEOUT_MS } from '../../shared/meshcordMedia/station';
import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import type { RepeaterCommand } from '../../shared/stationRepeater';
import { MS_PER_MINUTE } from '../../shared/timeConstants';
import { advertForContact, saveContactReadback } from './advertStore';
import { analyzerEvidence, analyzerMessages } from './analyzerMessages';
import { analyzerRegistry } from './analyzerSources';
import { makeBoardStore } from './boardStore';
import { makeChannelEvidence } from './channelEvidence';
import { commandReceipt } from './commandReceipt';
import { makeContactStore } from './contactStore';
import { directoryBook } from './directoryBook';
import { makeDirectReceipts } from './directReceipts';
import { heardRelays } from './heardRelays';
import { identityStore } from './identityStore';
import { incidentBook } from './incidentBook';
import { makeInstrumentStore } from './instrumentStore';
import { activeMediaTransfers } from './mediaReception';
import { makeMediaStore } from './mediaStore';
import type { MeshcoreStationContact } from './meshcoreContacts';
import { type AirReading, messageAir } from './messageAir';
import { rememberReception } from './messageReception';
import { nodePaths } from './nodePaths';
import { nodeStore } from './nodeStore';
import { packetQueries } from './packetStore';
import { rememberLegacyChannelName } from './profileChannelNames';
import { reconcileImportedThreads, recordChannelKey } from './profileChannelThreads';
import { makeProfileImportStore } from './profileImportStore';
import { radioAccessStore } from './radioAccessStore';
import { replyOwners } from './replyAttention';
import { makeScheduleStore } from './scheduleStore';
import { searchMessages, type SearchPage } from './search';
import { makeControlJournal, reserveCommand } from './storeControl';
import { type StoreReadMethod } from './storeReadMethods';
import { initializeStore } from './storeSchema';
import {
  type ChannelInput,
  type DispatchEnvelope,
  type InboundMessage,
  type OperationState,
  type StationChannel,
  type StationConversation,
  type StationDevice,
  type StationEvent,
  type StationMessage,
  type StationOperation,
  StationStoreError,
  type StoreCommand,
  type StoredDevice,
  type StoreOptions,
  type UnresolvedDirectInput,
  type UnresolvedDirectMessage,
} from './storeTypes';

const conversationColumns = (
  merged: boolean,
) => `SELECT c.conversation_id,c.radio_id,c.kind,c.peer_key,c.channel_index,c.fingerprint,c.name,
  c.active,c.muted,${merged ? 'coalesce(g.last_seq,c.last_seq)' : 'c.last_seq'} AS last_sequence,
  ${merged ? 'coalesce(g.unread,c.inbound_total-c.read_total)' : 'c.inbound_total-c.read_total'} AS unread_count,m.message_id AS last_message_id,m.direction AS last_message_direction,
  m.frame_id GLOB 'migration:*' AS last_message_imported,m.text AS preview,p.type AS peer_type
  FROM published_conversation c ${merged ? 'LEFT JOIN merged_channel_summary g ON g.live_id=c.conversation_id' : ''}
  LEFT JOIN published_message m ON ${merged ? 'coalesce(g.last_seq,c.last_seq)' : 'c.last_seq'}=m.seq
  LEFT JOIN contact p ON p.radio_id=c.radio_id AND p.public_key=c.peer_key`;
const messageColumns =
  'SELECT message_id,conversation_id,sender,text,timestamp,observed_at,direction FROM published_message';
const operationColumns =
  'SELECT operation_id,command_id,radio_id,conversation_id,message_id,attempt,state,updated_at FROM operation';
const observationWindow = 2 * MS_PER_MINUTE;
const transitions: Readonly<Record<OperationState, readonly OperationState[]>> = {
  accepted: ['failed'],
  dispatching: [
    'listening',
    'incomplete',
    'outcome_unknown',
    'failed',
    'heard',
    'awaiting_ack',
    'acknowledged',
  ],
  listening: ['quiet', 'heard', 'incomplete'],
  quiet: ['heard'],
  incomplete: ['heard', 'acknowledged'],
  awaiting_ack: ['acknowledged', 'ack_timeout', 'incomplete'],
  ack_timeout: ['acknowledged'],
  acknowledged: [],
  outcome_unknown: ['heard', 'acknowledged'],
  heard: [],
  failed: [],
};

function pageSize(limit: number | undefined) {
  if (limit === undefined) return 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new StationStoreError('invalid_input', 'Page size must be between 1 and 500');
  }
  return limit;
}

function commandPayload(command: StoreCommand) {
  return JSON.stringify(
    command.kind === 'chat.send'
      ? [
          command.kind,
          command.radio_id,
          command.conversation_id,
          command.text,
          ...(command.channel_scope ? [command.channel_scope] : []),
        ]
      : [command.kind, command.radio_id, command.message_id, command.expected_attempt],
  );
}

export function openStationStore(databasePath: string, options: StoreOptions = {}) {
  return makeStationStore(databasePath, options);
}

/** Hold one WAL snapshot across all the queries that make up a read request. */
export function openStationReader(databasePath: string) {
  const db = new DatabaseSync(databasePath, { readOnly: true, allowExtension: false });
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000');
  const store = makeStationStore(databasePath, {}, db);
  return {
    query(method: StoreReadMethod, args: unknown[]) {
      db.exec('BEGIN');
      try {
        const read = store[method] as (...args: unknown[]) => unknown;
        const result = read(...args);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: store.close,
  };
}

function makeStationStore(databasePath: string, options: StoreOptions, reader?: DatabaseSync) {
  const now = options.now ?? Date.now;
  const retention = options.maxEvents ?? 16_384;
  if (!Number.isSafeInteger(retention) || retention < 1) {
    throw new StationStoreError('invalid_input', 'Invalid event retention');
  }
  const db = reader ?? new DatabaseSync(databasePath, { allowExtension: false });
  const statements = new Map<string, StatementSync>();
  function sql(query: string) {
    let stmt = statements.get(query);
    if (!stmt) {
      stmt = db.prepare(query);
      statements.set(query, stmt);
    }
    return stmt;
  }

  function transaction<A>(run: () => A): A {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  let generation: string;
  const { announceMedia, ...media } = makeMediaStore({ sql, transaction, channel, now, change });
  const { recordIncident, ...incidentQueries } = incidentBook({
    sql,
    transaction,
    now,
    change: (radio, conversation, id) => {
      change('incident.updated', radio, conversation, id);
    },
  });
  let instruments: ReturnType<typeof makeInstrumentStore>;
  try {
    if (!reader) initializeStore(db, randomUUID());
    generation = String(sql("SELECT value FROM metadata WHERE key='generation'").get()?.value);
    instruments = makeInstrumentStore({
      sql,
      transaction,
      now,
      generation,
      directoryChanged: (radio, peer) => {
        change('directory.updated', radio, null, peer);
      },
    });
    if (!reader)
      transaction(() => {
        instruments.recover();
        sql(
          "UPDATE analyzer_source SET state='connecting',error=NULL WHERE enabled AND NOT removed",
        ).run();
        if (!sql("SELECT 1 FROM metadata WHERE key='incidents_indexed'").get()) {
          for (const row of sql(
            "SELECT m.*,c.radio_id FROM published_message m JOIN published_conversation c USING(conversation_id) WHERE m.text GLOB 'MECP/*' AND (m.frame_id IS NULL OR m.frame_id NOT GLOB 'analyzer:*') ORDER BY m.seq",
          ).iterate())
            recordIncident(
              String(row.radio_id),
              String(row.conversation_id),
              String(row.sender),
              String(row.text),
              Number(row.timestamp),
              String(row.message_id),
              row.direction === 'outbound',
              String(row.frame_id).startsWith('migration:'),
            );
          sql("INSERT INTO metadata VALUES('incidents_indexed','1')").run();
        }
        if (!sql("SELECT 1 FROM metadata WHERE key='media_offers_indexed'").get()) {
          for (const m of sql(
            "SELECT conversation_id,sender,text,timestamp FROM published_message WHERE direction='inbound' AND frame_id NOT GLOB 'analyzer:*' AND (text GLOB 'VI1:*' OR text GLOB 'VE3:*') ORDER BY seq",
          ).iterate())
            announceMedia(
              channel(String(m.conversation_id)),
              String(m.sender),
              String(m.text),
              Number(m.timestamp),
            );
          sql("INSERT INTO metadata VALUES('media_offers_indexed','1')").run();
        }
        sql('UPDATE contact_inventory SET verified=0').run();
        sql('DELETE FROM early_receipt').run();
        interrupt();
        // The previous writer can no longer finish these handoffs. Receipt is unknown.
        sql("UPDATE media_reception SET attempt_status=NULL WHERE attempt_status='sending'").run();
        sql(
          "UPDATE control SET state='failed',code='outcome_unknown',message='Station restarted before command completion' WHERE state='pending' AND command_id NOT IN (SELECT command_id FROM identity_restore)",
        ).run();
      });
  } catch (error) {
    db.close();
    throw error;
  }

  function cursor(sequence: number) {
    return generation + ':' + String(sequence);
  }

  function parseCursor(value: string) {
    const [owner, sequence, extra] = value.split(':');
    if (
      owner !== generation ||
      extra !== undefined ||
      !/^(0|[1-9]\d*)$/.test(sequence) ||
      !Number.isSafeInteger(Number(sequence))
    ) {
      throw new StationStoreError('resync_required', 'Cursor does not belong to this station');
    }
    return Number(sequence);
  }

  function change(
    kind: StationEvent['kind'],
    radio: string | null,
    conversation: string | null,
    entity: string,
  ) {
    const { lastInsertRowid } = sql(
      'INSERT INTO change_log(kind,radio_id,conversation_id,entity_id) VALUES(?,?,?,?)',
    ).run(kind, radio, conversation, entity);
    sql('DELETE FROM change_log WHERE seq<=?').run(Number(lastInsertRowid) - retention);
  }

  const deviceColumns = 'SELECT device_id,host,port,path,address,radio_id FROM device';
  function deviceAddress(row: Record<string, unknown>): StationDevice {
    const device_id = String(row.device_id);
    if (typeof row.address === 'string')
      return { device_id, transport: 'ble', address: row.address };
    return typeof row.path === 'string'
      ? { device_id, transport: 'serial', path: row.path }
      : { device_id, host: String(row.host), port: Number(row.port) };
  }

  function registerDevice(input: StationDevice) {
    const host = 'host' in input ? input.host : null;
    const port = 'port' in input ? input.port : null;
    const path = input.transport === 'serial' ? input.path : null;
    const address = input.transport === 'ble' ? input.address : null;
    const prior = sql(deviceColumns + ' WHERE device_id=?').get(input.device_id);
    if (prior) {
      if (
        prior.host !== host ||
        prior.port !== port ||
        prior.path !== path ||
        prior.address !== address
      )
        throw new StationStoreError('conflict', 'Device id already belongs to another address');
      return deviceAddress(prior);
    }
    const existingAddress = address
      ? sql(deviceColumns + ' WHERE address=?').get(address)
      : path
        ? sql(deviceColumns + ' WHERE path=?').get(path)
        : sql(deviceColumns + ' WHERE host=? AND port=?').get(host, port);
    if (existingAddress) return deviceAddress(existingAddress);
    sql('INSERT INTO device(device_id,host,port,path,address) VALUES(?,?,?,?,?)').run(
      input.device_id,
      host,
      port,
      path,
      address,
    );
    change('station.updated', null, null, input.device_id);
    return input;
  }

  function saveDevice(input: StationDevice) {
    return transaction(() => registerDevice(input));
  }

  function devices(): StoredDevice[] {
    return sql(deviceColumns + ' ORDER BY device_id')
      .all()
      .map((row) => ({
        ...deviceAddress(row),
        radio_id: row.radio_id === null ? null : String(row.radio_id),
      }));
  }

  const { reconcile: reconcileIdentity, ...identity } = identityStore(sql, transaction);
  function verifyDeviceRadio(deviceId: string, radioId: string, name?: string) {
    if (!/^[a-f0-9]{64}$/.test(radioId))
      throw new StationStoreError('invalid_input', 'Expected a full MeshCore public key');
    transaction(() => {
      reconcileIdentity(deviceId, radioId);
    });
    return transaction(() => {
      const row = sql(deviceColumns + ' WHERE device_id=?').get(deviceId);
      if (!row) throw new StationStoreError('not_found', 'Unknown device');
      if (row.radio_id !== null && row.radio_id !== radioId)
        throw new StationStoreError('conflict', 'Device presented a different radio identity');
      if (row.radio_id === null) {
        sql('UPDATE device SET radio_id=? WHERE device_id=?').run(radioId, deviceId);
        change('station.updated', radioId, null, deviceId);
      }
      if (name?.trim())
        sql(
          'INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value<>excluded.value',
        ).run('radio-name:' + radioId, name);
      return { ...deviceAddress(row), radio_id: radioId };
    });
  }

  function channel(id: string, merged = false) {
    const row = sql(conversationColumns(merged) + ' WHERE c.conversation_id=?').get(id);
    if (!row) throw new StationStoreError('not_found', 'Unknown conversation');
    return {
      ...row,
      active: row.active === 1,
      muted: row.muted === 1,
      last_message_imported: row.last_message_imported === 1,
    } as unknown as StationConversation;
  }

  function upsertChannel(input: ChannelInput) {
    const { radio_id, channel_index, fingerprint, name } = input;
    rememberLegacyChannelName(sql, radio_id, input.legacy_key, name, (id) => {
      change('conversation.updated', radio_id, id, id);
    });
    const old = sql(
      'SELECT conversation_id,fingerprint,name FROM published_conversation WHERE radio_id=? AND channel_index=? AND active=1',
    ).get(radio_id, channel_index);
    if (old?.fingerprint === fingerprint && old.name === name) {
      recordChannelKey(sql, String(old.conversation_id), input.legacy_key);
      return channel(String(old.conversation_id)) as StationChannel;
    }
    if (old && old.fingerprint !== fingerprint) {
      sql('UPDATE conversation SET active=0 WHERE conversation_id=?').run(old.conversation_id);
      change(
        'conversation.updated',
        radio_id,
        String(old.conversation_id),
        String(old.conversation_id),
      );
    }
    const row =
      sql(`INSERT INTO conversation(conversation_id,radio_id,kind,channel_index,fingerprint,name) VALUES(?,?,'channel',?,?,?)
        ON CONFLICT(radio_id,channel_index,fingerprint) DO UPDATE SET name=excluded.name,active=1 RETURNING conversation_id`).get(
        randomUUID(),
        radio_id,
        channel_index,
        fingerprint,
        name,
      );
    const id = String(row?.conversation_id);
    recordChannelKey(sql, id, input.legacy_key);
    change('conversation.updated', radio_id, id, id);
    return channel(id) as StationChannel;
  }

  function saveChannel(input: ChannelInput) {
    return transaction(() => {
      const result = upsertChannel(input);
      refreshImportedThreads(input.radio_id);
      return result;
    });
  }

  function refreshImportedThreads(radio: string) {
    if (reconcileImportedThreads(sql, radio)) change('station.updated', radio, null, radio);
  }

  function reconcileChannels(radioId: string, inputs: readonly ChannelInput[]) {
    return transaction(() => {
      const slots = new Set<number>();
      for (const input of inputs) {
        if (input.radio_id !== radioId || slots.has(input.channel_index))
          throw new StationStoreError(
            'invalid_input',
            'Channel list has an unexpected radio or duplicate slot',
          );
        slots.add(input.channel_index);
      }
      const existing = sql(
        "SELECT channel_index,conversation_id FROM published_conversation WHERE radio_id=? AND kind='channel' AND active=1",
      ).all(radioId);
      for (const row of existing) {
        if (slots.has(Number(row.channel_index))) continue;
        const id = String(row.conversation_id);
        sql('UPDATE conversation SET active=0 WHERE conversation_id=?').run(id);
        change('conversation.updated', radioId, id, id);
      }
      const result = inputs.map(upsertChannel);
      refreshImportedThreads(radioId);
      return result;
    });
  }

  function append(
    conversation: StationConversation,
    sender: string,
    text: string,
    timestamp: number,
    frame: string | null,
    observedAt: number | null,
    id: string = randomUUID(),
    selectedIncident?: string,
    shadow = false,
  ) {
    const direction = frame === null ? 'outbound' : 'inbound';
    const totals = sql(
      'UPDATE conversation SET inbound_total=inbound_total+? WHERE conversation_id=? RETURNING inbound_total',
    ).get(frame === null || shadow ? 0 : 1, conversation.conversation_id);
    const result =
      sql(`INSERT INTO message(message_id,conversation_id,frame_id,sender,text,timestamp,observed_at,direction,inbound_count)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(
        id,
        conversation.conversation_id,
        frame,
        sender,
        text,
        timestamp,
        observedAt,
        direction,
        Number(totals?.inbound_total),
      );
    sql('UPDATE conversation SET last_seq=? WHERE conversation_id=?').run(
      result.lastInsertRowid,
      conversation.conversation_id,
    );
    change(
      shadow ? 'message.observed' : 'message.created',
      conversation.radio_id,
      conversation.conversation_id,
      id,
    );
    if (!shadow)
      recordIncident(
        conversation.radio_id,
        conversation.conversation_id,
        sender,
        text,
        timestamp,
        id,
        frame === null,
        false,
        selectedIncident,
      );
    if (frame !== null && !shadow) announceMedia(conversation, sender, text, timestamp, observedAt);
    change(
      'conversation.updated',
      conversation.radio_id,
      conversation.conversation_id,
      conversation.conversation_id,
    );
    return {
      message_id: id,
      conversation_id: conversation.conversation_id,
      sender,
      text,
      timestamp,
      observed_at: observedAt,
      direction,
    } satisfies StationMessage;
  }

  const air = messageAir(sql);
  const shadowMessages = analyzerMessages({
    sql,
    now,
    change,
    appendShadow: (c, o) =>
      append(
        c,
        o.sender,
        o.text,
        o.timestamp,
        'analyzer:' + o.group_digest,
        null,
        undefined,
        undefined,
        true,
      ),
  });
  const analyzers = analyzerRegistry({
    sql,
    now,
    transaction,
    channel,
    observe: (source, c, o) => {
      shadowMessages.observe(source, c, o);
      const sample = air.pendingReading(c.radio_id, o.group_digest, now());
      if (sample) promoteRaw(c.radio_id, sample);
    },
    changed: (radio, id) => {
      change('station.updated', radio, null, id);
    },
  });
  function promoteLocal(destination: StationConversation, input: InboundMessage) {
    const message = shadowMessages.promote(destination, input, 'inbox');
    if (message) {
      recordIncident(
        destination.radio_id,
        destination.conversation_id,
        input.sender,
        input.text,
        input.timestamp,
        message.message_id,
        false,
        false,
      );
      announceMedia(
        destination,
        input.sender,
        input.text,
        input.timestamp,
        input.observed_at ?? now(),
      );
    }
    return message;
  }
  function promoteRaw(radio: string, sample: AirReading) {
    const input = shadowMessages.pendingRaw(radio, sample.digest, sample.observedAt);
    if (!input) return;
    const result = shadowMessages.promote(channel(input.conversation_id), input, 'raw');
    if (result) matchAir(radio, sample.digest, result.message_id);
  }
  function receive(input: InboundMessage) {
    return transaction(() => {
      const destination = channel(input.conversation_id);
      rememberReception(sql, destination.radio_id, input.frame_id, input.reception);
      const previous = sql(messageColumns + ' WHERE conversation_id=? AND frame_id=?').get(
        input.conversation_id,
        input.frame_id,
      );
      const promoted = !previous && promoteLocal(destination, input);
      const message = previous
        ? (previous as unknown as StationMessage)
        : promoted ||
          append(
            destination,
            input.sender,
            input.text,
            input.timestamp,
            input.frame_id,
            input.observed_at ?? now(),
          );
      if (input.group_digest)
        matchAir(destination.radio_id, input.group_digest, message.message_id);
      return message;
    });
  }

  const directColumns =
    'SELECT message_id,radio_id,peer_prefix,sender_prefix,text,text_type,timestamp,frame_id,observed_at FROM unresolved_direct';
  function directMessage(row: Record<string, unknown>) {
    const { sender_prefix, ...rest } = row;
    return (sender_prefix === null
      ? rest
      : { ...rest, sender_prefix }) as unknown as UnresolvedDirectMessage;
  }

  function saveUnresolvedDirect(input: UnresolvedDirectInput) {
    return transaction(() => {
      const existing = sql(directColumns + ' WHERE radio_id=? AND frame_id=?').get(
        input.radio_id,
        input.frame_id,
      );
      if (existing) return directMessage(existing);
      const message_id = randomUUID();
      const observed_at = input.observed_at ?? now();
      sql(`INSERT INTO unresolved_direct(message_id,radio_id,peer_prefix,sender_prefix,text,text_type,timestamp,frame_id,observed_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(
        message_id,
        input.radio_id,
        input.peer_prefix,
        input.sender_prefix ?? null,
        input.text,
        input.text_type,
        input.timestamp,
        input.frame_id,
        observed_at,
      );
      change('direct.unresolved', input.radio_id, null, message_id);
      return { ...input, observed_at, message_id };
    });
  }

  function unresolvedDirect(radioId: string, options: { limit?: number; before?: string } = {}) {
    const limit = pageSize(options.limit);
    let before = Number.MAX_SAFE_INTEGER;
    if (options.before) {
      const row = sql('SELECT seq FROM unresolved_direct WHERE radio_id=? AND message_id=?').get(
        radioId,
        options.before,
      );
      if (!row) throw new StationStoreError('invalid_input', 'Invalid direct inbox page token');
      before = Number(row.seq);
    }
    const rows = sql(directColumns + ' WHERE radio_id=? AND seq<? ORDER BY seq DESC LIMIT ?').all(
      radioId,
      before,
      limit + 1,
    );
    const messages = rows.slice(0, limit).map(directMessage);
    return { messages, next: rows.length > limit ? messages[limit - 1].message_id : null };
  }

  function markRead(conversationId: string, messageId: string, radioId?: string) {
    const target = channel(conversationId);
    if (radioId !== undefined && target.radio_id !== radioId)
      throw new StationStoreError('conflict', 'Radio does not own conversation');
    const merged = !!sql('SELECT 1 FROM imported_channel_link WHERE live_id=?').get(conversationId);
    const anchor =
      sql(`SELECT live,position,seq,inbound_count FROM published_message WHERE message_id=? AND conversation_id IN
      (SELECT ? UNION ALL SELECT archive_id FROM imported_channel_link WHERE live_id=?)`).get(
        messageId,
        conversationId,
        conversationId,
      );
    if (!anchor)
      throw new StationStoreError('not_found', 'Read position does not belong to conversation');
    if (anchor.live) shadowMessages.markSeen(conversationId, Number(anchor.seq));
    if (merged || !anchor.live) {
      // Each source owns its own watermark. Advance only the contiguous inbound prefix preceding the anchor.
      const update = sql(`UPDATE conversation AS c SET read_total=coalesce((
        SELECT MIN(inbound_count)-1 FROM published_message WHERE conversation_id=c.conversation_id AND direction='inbound'
        AND NOT EXISTS(SELECT 1 FROM analyzer_shadow s WHERE s.message_id=published_message.message_id AND (s.seen OR s.local_at IS NULL))
        AND inbound_count>c.read_total AND (live,position,seq)>(?,?,?)),inbound_total)
        WHERE conversation_id IN (SELECT ? UNION ALL SELECT archive_id FROM imported_channel_link WHERE live_id=?) AND read_total<inbound_total
        AND EXISTS(SELECT 1 FROM published_message WHERE conversation_id=c.conversation_id AND inbound_count=read_total+1
          AND NOT EXISTS(SELECT 1 FROM analyzer_shadow s WHERE s.message_id=published_message.message_id AND (s.seen OR s.local_at IS NULL))
          AND direction='inbound' AND (live,position,seq)<=(?,?,?))`).run(
        anchor.live,
        anchor.position,
        anchor.seq,
        conversationId,
        conversationId,
        anchor.live,
        anchor.position,
        anchor.seq,
      );
      if (update.changes)
        change('conversation.updated', target.radio_id, conversationId, conversationId);
      if (!merged) return channel(conversationId);
      const summary = sql('SELECT unread FROM merged_channel_summary WHERE live_id=?').get(
        conversationId,
      );
      return { ...target, unread_count: Number(summary?.unread ?? target.unread_count) };
    }
    const result = sql(
      'UPDATE conversation SET read_total=? WHERE conversation_id=? AND read_total<?',
    ).run(anchor.inbound_count, conversationId, anchor.inbound_count);
    if (result.changes)
      change('conversation.updated', target.radio_id, conversationId, conversationId);
    return channel(conversationId);
  }

  function read(conversationId: string, messageId: string, radioId?: string) {
    return transaction(() => markRead(conversationId, messageId, radioId));
  }

  function highWater() {
    return Number(sql('SELECT COALESCE(MAX(seq),0) AS seq FROM change_log').get()?.seq);
  }

  function mute(conversationId: string, radioId: string, muted: boolean) {
    const current = channel(conversationId);
    if (current.radio_id !== radioId)
      throw new StationStoreError('conflict', 'Radio does not own conversation');
    if (current.muted !== muted) {
      sql('UPDATE conversation SET muted=? WHERE conversation_id=?').run(
        Number(muted),
        conversationId,
      );
      change('conversation.updated', radioId, conversationId, conversationId);
    }
    return { ...current, muted };
  }

  function snapshot(options: { radio_id?: string; limit?: number; after?: string } = {}) {
    const limit = pageSize(options.limit);
    let position: { seq: number; id: string } | undefined;
    if (options.after) {
      const decoded = Buffer.from(options.after, 'base64url').toString('utf8').split('|');
      if (
        decoded.length !== 4 ||
        decoded[0] !== generation ||
        decoded[1] !== (options.radio_id ?? '') ||
        !/^\d+$/.test(decoded[2])
      )
        throw new StationStoreError('invalid_input', 'Invalid conversation page token');
      position = { seq: Number(decoded[2]), id: decoded[3] };
    }
    const where = options.radio_id ? ' WHERE c.radio_id=?' : ' WHERE 1=1';
    const merged = !!sql('SELECT 1 FROM imported_channel_link LIMIT 1').get();
    const visible = merged
      ? ' AND NOT EXISTS(SELECT 1 FROM imported_channel_link l WHERE l.archive_id=c.conversation_id)'
      : '';
    const sortSeq = merged ? 'coalesce(g.last_seq,c.last_seq)' : 'c.last_seq';
    const seek = position ? ` AND (${sortSeq}<? OR (${sortSeq}=? AND c.conversation_id>?))` : '';
    const rows = sql(
      conversationColumns(merged) +
        where +
        visible +
        seek +
        ` ORDER BY ${sortSeq} DESC,c.conversation_id LIMIT ?`,
    ).all(
      ...(options.radio_id ? [options.radio_id] : []),
      ...(position ? [position.seq, position.seq, position.id] : []),
      limit + 1,
    );
    const conversations = rows.slice(0, limit).map(
      (row) =>
        ({
          ...row,
          active: row.active === 1,
          muted: row.muted === 1,
          last_message_imported: row.last_message_imported === 1,
        }) as unknown as StationConversation,
    );
    let next: string | null = null;
    if (rows.length > limit) {
      const last = conversations[limit - 1];
      const seq = sql(
        merged
          ? 'SELECT coalesce(g.last_seq,c.last_seq) AS last_seq FROM published_conversation c LEFT JOIN merged_channel_summary g ON g.live_id=c.conversation_id WHERE c.conversation_id=?'
          : 'SELECT last_seq FROM published_conversation WHERE conversation_id=?',
      ).get(last.conversation_id)?.last_seq;
      next = Buffer.from(
        [generation, options.radio_id ?? '', String(seq), last.conversation_id].join('|'),
      ).toString('base64url');
    }
    const revision = sql("SELECT value FROM metadata WHERE key='directory-revision'").get()?.value;
    const unread_groups = sql(
      `SELECT c.radio_id,CASE WHEN c.kind='channel' THEN 'channels' WHEN p.type=3 THEN 'rooms' ELSE 'direct' END AS group_name,
      SUM(${merged ? 'coalesce(g.unread,c.inbound_total-c.read_total)' : 'c.inbound_total-c.read_total'}) AS unread_count FROM published_conversation c
      ${merged ? 'LEFT JOIN merged_channel_summary g ON g.live_id=c.conversation_id' : ''}
      LEFT JOIN contact p ON p.radio_id=c.radio_id AND p.public_key=c.peer_key
      WHERE c.muted=0 AND ${merged ? 'coalesce(g.unread,c.inbound_total-c.read_total)>0' : 'c.inbound_total>c.read_total'} ` +
        visible +
        ' ' +
        (options.radio_id ? 'AND c.radio_id=? ' : '') +
        'GROUP BY c.radio_id,group_name',
    ).all(...(options.radio_id ? [options.radio_id] : []));
    return {
      incident_revision: Number(sql('SELECT max(seq) AS seq FROM incident_event').get()?.seq ?? 0),
      node_revision: Number(
        sql("SELECT value FROM metadata WHERE key='node-revision'").get()?.value ?? 0,
      ),
      unread_groups,
      cursor: cursor(highWater()),
      conversations,
      next,
      directory_revision: revision === undefined ? null : String(revision),
      directory_radios: sql(
        "SELECT radio_id FROM contact_inventory UNION SELECT radio_id FROM published_record WHERE kind='radio_evidence' AND radio_id IS NOT NULL ORDER BY radio_id",
      )
        .all()
        .map((row) => String(row.radio_id)),
    };
  }

  function history(
    conversationId: string,
    options: { before?: string; limit?: number } = {},
    exactId?: string,
  ) {
    const conversation = channel(conversationId);
    const localName = sql('SELECT value FROM metadata WHERE key=?').get(
      'radio-name:' + conversation.radio_id,
    )?.value;
    const limit = pageSize(options.limit);
    const mergedIds = sql(
      'SELECT archive_id FROM imported_channel_link WHERE live_id=? ORDER BY archive_id',
    )
      .all(conversationId)
      .map((row) => String(row.archive_id));
    const merged = mergedIds.length > 0;
    const membership = merged
      ? 'm.conversation_id IN (SELECT member_id FROM merged_channel_member WHERE live_id=?)'
      : 'm.conversation_id=?';
    let anchor:
      | {
          seq: number;
          live: number;
          position: number;
          timestamp: number;
          message_id: string;
          conversation_id: string;
          direction: string;
          text: string;
        }
      | undefined;
    if (options.before) {
      const row = sql(
        'SELECT m.seq,m.live,m.position,m.timestamp,m.message_id,m.conversation_id,m.direction,m.text FROM published_message m WHERE ' +
          membership +
          ' AND m.message_id=?',
      ).get(conversationId, options.before);
      if (!row) throw new StationStoreError('invalid_input', 'Invalid history page token');
      anchor = {
        seq: Number(row.seq),
        live: Number(row.live),
        position: Number(row.position),
        timestamp: Number(row.timestamp),
        message_id: String(row.message_id),
        conversation_id: String(row.conversation_id),
        direction: String(row.direction),
        text: String(row.text),
      };
    }
    const seek = anchor ? ' AND (m.live,m.position,m.seq)<(?,?,?)' : '';
    const cursor = anchor ? [anchor.live, anchor.position, anchor.seq] : [];
    // Seek in each member's index before combining pages. Full transcripts stay in SQLite.
    let filter = 'm.conversation_id=?' + seek;
    let parameters: (string | number)[] = [conversationId, ...cursor];
    if (exactId) {
      filter = 'm.message_id=? AND ' + membership;
      parameters = [exactId, conversationId];
    } else if (merged) {
      const memberPage = sql(`SELECT m.seq FROM published_message m WHERE ${filter}
        ORDER BY m.live DESC,m.position DESC,m.seq DESC LIMIT ?`);
      const candidates = [conversationId, ...mergedIds].flatMap((member) =>
        memberPage.all(member, ...cursor, limit + 1).map((row) => Number(row.seq)),
      );
      filter = 'm.seq IN (SELECT value FROM json_each(?))';
      parameters = [JSON.stringify(candidates)];
    }
    const rows =
      sql(`SELECT m.message_id,m.conversation_id,m.sender,m.text,m.timestamp,m.observed_at,m.direction,m.channel_scope,
      o.operation_id,o.command_id,o.radio_id,o.attempt,o.state,o.updated_at,
      d.code,d.timeout_ms,d.round_trip_ms,d.observed_at AS receipt_observed_at,rx.frame_id AS rx_frame,rx.hops AS rx_hops,rx.snr_db AS rx_snr FROM published_message m
      LEFT JOIN message_reception rx ON rx.frame_id=m.frame_id AND rx.radio_id=(SELECT radio_id FROM published_conversation WHERE conversation_id=m.conversation_id)
      LEFT JOIN operation o ON o.rowid=(SELECT rowid FROM operation WHERE message_id=m.message_id
        ORDER BY attempt DESC LIMIT 1)
      LEFT JOIN dm_receipt d ON d.operation_id=o.operation_id
      WHERE ${filter}
      ORDER BY m.live DESC,m.position DESC,m.seq DESC LIMIT ?`).all(...parameters, limit + 1);
    const page = rows.slice(0, limit);
    // Merged history returns the live conversation id. Resolve attachments against the
    // source row first: an imported offer can reuse a live photo's session id.
    const offers = (anchor ? [...page, anchor] : page).flatMap((row) => {
      const text = String(row.text);
      const offer = text.trimStart().startsWith('VI1:') ? parseEnvelope(text) : undefined;
      return offer
        ? [
            {
              message_id: String(row.message_id),
              conversation_id: String(row.conversation_id),
              sid: offer.sid,
            },
          ]
        : [];
    });
    const offerKey = (row: { conversation_id: string; sid: number }) =>
      row.conversation_id + ':' + String(row.sid);
    const photoByOffer = new Map(
      media.mediaForMessages(offers).map((item) => [offerKey(item), item] as const),
    );
    const photos = Object.fromEntries(
      offers.flatMap((offer) => {
        const item = photoByOffer.get(offerKey(offer));
        return item ? [[offer.message_id, item] as const] : [];
      }),
    );
    const readings = air.summaries(page.map((row) => String(row.message_id)));
    const evidence = analyzerEvidence(
      sql,
      page.map((row) => String(row.message_id)),
    );
    const messages = page.map((row) => {
      const {
        operation_id,
        command_id,
        radio_id,
        attempt,
        state,
        updated_at,
        code,
        timeout_ms,
        round_trip_ms,
        receipt_observed_at,
        channel_scope,
        rx_frame,
        rx_hops,
        rx_snr,
        ...message
      } = row;
      const latest_attempt =
        operation_id === null
          ? null
          : ({
              operation_id,
              command_id,
              radio_id,
              attempt,
              state,
              updated_at,
              conversation_id: message.conversation_id,
              message_id: message.message_id,
              ...(code === null
                ? {}
                : {
                    direct_receipt: {
                      code,
                      timeout_ms,
                      round_trip_ms,
                      observed_at: receipt_observed_at,
                    },
                  }),
            } as unknown as StationOperation);
      const sample = readings.get(String(message.message_id));
      return {
        ...(message as unknown as StationMessage),
        ...(evidence.has(String(message.message_id))
          ? { observation: evidence.get(String(message.message_id))! }
          : {}),
        ...(rx_frame == null && !sample
          ? {}
          : {
              reception: {
                ...(typeof rx_hops === 'number' ? { hops: rx_hops } : {}),
                ...(typeof rx_snr === 'number' ? { snr_db: rx_snr } : {}),
                ...(rx_frame != null ? { heard_count: 1 } : {}),
                ...sample,
              },
            }),
        conversation_id: conversationId,
        ...(typeof channel_scope === 'string' ? { channel_scope } : {}),
        latest_attempt,
      };
    });
    const owners = replyOwners(
      sql,
      [conversationId, ...mergedIds],
      conversation,
      anchor ? [...messages, anchor] : messages,
    );
    const imported = merged
      ? sql(`SELECT MIN(body) AS body FROM migration_draft WHERE conversation_id IN (
          SELECT member_id FROM merged_channel_member WHERE live_id=?) HAVING COUNT(DISTINCT body)=1`).get(
          conversationId,
        )
      : sql('SELECT body FROM migration_draft WHERE conversation_id=?').get(conversationId);
    return {
      messages,
      ...(offers.length ? { photo_attachments: photos } : {}),
      ...(typeof localName === 'string' ? { local_radio_name: localName } : {}),
      ...(Object.keys(owners).length ? { reply_owners: owners } : {}),
      ...(merged ? { merged_conversation_ids: mergedIds } : {}),
      next: rows.length > limit ? messages[limit - 1].message_id : null,
      ...(imported ? { imported_draft: String(imported.body) } : {}),
    };
  }

  function operation(id: string) {
    const result = sql(operationColumns + ' WHERE operation_id=?').get(id);
    if (!result) throw new StationStoreError('not_found', 'Unknown operation');
    const direct_receipt = sql(
      'SELECT code,timeout_ms,round_trip_ms,observed_at FROM dm_receipt WHERE operation_id=? AND code IS NOT NULL',
    ).get(id);
    return (direct_receipt ? { ...result, direct_receipt } : result) as unknown as StationOperation;
  }

  function findAccepted(command: StoreCommand) {
    if (sql('SELECT 1 FROM control WHERE command_id=?').get(command.command_id))
      throw new StationStoreError('conflict', 'Command id was used for a different request');
    const found = sql('SELECT operation_id,payload FROM operation WHERE command_id=?').get(
      command.command_id,
    );
    if (!found) return null;
    if (found.payload !== commandPayload(command))
      throw new StationStoreError('conflict', 'Command id was used for a different request');
    return operation(String(found.operation_id));
  }

  function accept(command: StoreCommand, selectedIncident?: string) {
    return transaction(() => {
      const found = findAccepted(command);
      if (found) return { operation: found, created: false };
      let conversation: StationConversation;
      let messageId: string;
      let attempt: number;
      if (command.kind === 'chat.retry') {
        const prior = sql(
          operationColumns + ' WHERE message_id=? ORDER BY attempt DESC LIMIT 1',
        ).get(command.message_id) as unknown as StationOperation | undefined;
        if (
          prior?.radio_id !== command.radio_id ||
          prior.attempt !== command.expected_attempt ||
          (prior.state !== 'quiet' && prior.state !== 'ack_timeout') ||
          sql(
            "SELECT 1 FROM operation WHERE message_id=? AND state IN ('heard','acknowledged') LIMIT 1",
          ).get(command.message_id)
        )
          throw new StationStoreError('conflict', 'Original attempt is unavailable for retry');
        conversation = channel(prior.conversation_id);
        messageId = prior.message_id;
        attempt = prior.attempt + 1;
      } else {
        conversation = channel(command.conversation_id);
        if (conversation.radio_id !== command.radio_id)
          throw new StationStoreError('conflict', 'Radio does not own conversation');
        const acceptedAt = now();
        messageId = append(
          conversation,
          command.radio_id,
          command.text,
          acceptedAt,
          null,
          acceptedAt,
          undefined,
          selectedIncident,
        ).message_id;
        if (command.channel_scope) {
          if (conversation.kind !== 'channel')
            throw new StationStoreError('invalid_input', 'scope overrides apply to channels');
          sql('UPDATE message SET channel_scope=? WHERE message_id=?').run(
            command.channel_scope,
            messageId,
          );
        }
        attempt = 1;
      }
      if (!conversation.active)
        throw new StationStoreError('conflict', 'Original channel configuration has changed');
      if (
        conversation.kind === 'direct' &&
        directory.uniquePeer(conversation.radio_id, conversation.peer_key.slice(0, 12))
          ?.public_key !== conversation.peer_key
      ) {
        throw new StationStoreError(
          'conflict',
          'Direct contact is missing or has an ambiguous address',
        );
      }
      const id = randomUUID();
      sql(`INSERT INTO operation(operation_id,command_id,payload,radio_id,conversation_id,message_id,attempt,state,updated_at)
        VALUES(?,?,?,?,?,?,?,'accepted',?)`).run(
        id,
        command.command_id,
        commandPayload(command),
        command.radio_id,
        conversation.conversation_id,
        messageId,
        attempt,
        now(),
      );
      change('operation.updated', command.radio_id, conversation.conversation_id, id);
      return { operation: operation(id), created: true };
    });
  }

  function setState(op: StationOperation, state: OperationState) {
    sql('UPDATE operation SET state=?,updated_at=? WHERE operation_id=?').run(
      state,
      now(),
      op.operation_id,
    );
    change('operation.updated', op.radio_id, op.conversation_id, op.operation_id);
    return operation(op.operation_id);
  }

  function claimHandoff(id: string, wire?: { seconds: number; name: string }) {
    return transaction(() => {
      const op = operation(id);
      const target = channel(op.conversation_id);
      const alreadyHeard =
        op.attempt > 1 &&
        sql(
          "SELECT 1 FROM operation WHERE message_id=? AND state IN ('heard','acknowledged') LIMIT 1",
        ).get(op.message_id);
      if (op.state !== 'accepted' || !target.active || alreadyHeard)
        throw new StationStoreError('conflict', 'Operation is no longer dispatchable');
      const row = sql('SELECT text,channel_scope FROM published_message WHERE message_id=?').get(
        op.message_id,
      );
      setState(op, 'dispatching');
      if (wire)
        sql(
          'INSERT INTO sent_reply_target(operation_id,message_id,seconds,name) VALUES(?,?,?,?)',
        ).run(id, op.message_id, wire.seconds, wire.name);
      return {
        operation_id: id,
        message_id: op.message_id,
        attempt: op.attempt,
        radio_id: op.radio_id,
        conversation_id: op.conversation_id,
        ...(target.kind === 'direct'
          ? { kind: 'direct' as const, peer_key: target.peer_key }
          : {
              kind: 'channel' as const,
              channel_index: target.channel_index,
              fingerprint: target.fingerprint,
            }),
        text: String(row?.text),
        ...(typeof row?.channel_scope === 'string' ? { channel_scope: row.channel_scope } : {}),
      } satisfies DispatchEnvelope;
    });
  }

  function transition(id: string, state: OperationState) {
    return transaction(() => {
      const op = operation(id);
      if (op.state === state) return op;
      if (
        !transitions[op.state].includes(state) ||
        (state === 'quiet' && now() - op.updated_at < observationWindow)
      )
        throw new StationStoreError('conflict', 'Invalid radio attempt transition');
      return setState(op, state);
    });
  }

  function candidates(radioId: string, digest: string) {
    return sql(
      operationColumns +
        ' WHERE radio_id=? AND operation_id IN (SELECT operation_id FROM repeat_digest WHERE digest=?)',
    ).all(radioId, digest) as unknown as StationOperation[];
  }

  function bindRepeat(id: string, digest: string) {
    transaction(() => {
      const op = operation(id);
      sql('INSERT OR IGNORE INTO repeat_digest(digest,operation_id) VALUES(?,?)').run(digest, id);
      matchAir(op.radio_id, digest, op.message_id);
    });
  }

  function matchAir(radioId: string, digest: string, messageId: string) {
    const added = air.match(radioId, digest, messageId, now());
    const owners = air.owners(radioId, digest);
    const attempts = candidates(radioId, digest);
    if (owners.length === 1 && attempts.length <= 1) return;
    // A later inbox entry or send attempt can invalidate an earlier echo attribution.
    for (const op of attempts) {
      if (['dispatching', 'quiet', 'listening', 'heard'].includes(op.state))
        setState(op, 'incomplete');
    }
    if (added && owners.length > 1) {
      for (const owner of owners)
        change(
          'conversation.updated',
          radioId,
          String(owner.conversation_id),
          String(owner.message_id),
        );
    }
  }

  function observeGroup(radioId: string, sample: AirReading) {
    return transaction(() => {
      promoteRaw(radioId, sample);
      const row = air.observe(radioId, sample);
      if (row)
        change(
          'conversation.updated',
          radioId,
          String(row.conversation_id),
          String(row.message_id),
        );
      return Boolean((sample.relay && heardOperation(radioId, sample.digest)) || row);
    });
  }
  function heardOperation(radioId: string, digest: string) {
    const matches = candidates(radioId, digest);
    if (matches.length !== 1 || !transitions[matches[0].state].includes('heard')) return null;
    const owners = air.owners(radioId, digest);
    if (owners.length !== 1 || owners[0].message_id !== matches[0].message_id) return null;
    return setState(matches[0], 'heard');
  }
  function hearRepeat(radioId: string, digest: string) {
    return transaction(() => heardOperation(radioId, digest));
  }

  function attempts(messageId: string) {
    return sql(operationColumns + ' WHERE message_id=? ORDER BY attempt').all(
      messageId,
    ) as unknown as StationOperation[];
  }

  function interrupt(radioId?: string) {
    const pending = sql(
      operationColumns +
        " WHERE state IN ('accepted','dispatching','listening','awaiting_ack')" +
        (radioId ? ' AND radio_id=?' : ''),
    ).all(...(radioId ? [radioId] : [])) as unknown as StationOperation[];
    for (const op of pending)
      setState(
        op,
        op.state === 'dispatching'
          ? 'outcome_unknown'
          : op.state === 'listening' || op.state === 'awaiting_ack'
            ? 'incomplete'
            : 'failed',
      );
    return pending.length;
  }

  function events(after: string, options: { limit?: number } = {}) {
    const limit = pageSize(options.limit);
    const start = parseCursor(after);
    const bounds = sql(
      'SELECT COALESCE((SELECT MIN(seq) FROM change_log),1) AS low, COALESCE((SELECT MAX(seq) FROM change_log),0) AS high',
    ).get();
    if (start < Number(bounds?.low) - 1 || start > Number(bounds?.high))
      throw new StationStoreError('resync_required', 'Changes outside retained station history');
    const items = sql(
      'SELECT seq,kind,radio_id,conversation_id,entity_id FROM change_log WHERE seq>? ORDER BY seq LIMIT ?',
    ).all(start, limit);
    const result = items.map(
      ({ seq, ...row }) => ({ ...row, cursor: cursor(Number(seq)) }) as unknown as StationEvent,
    );
    return {
      events: result,
      cursor: result.at(-1)?.cursor ?? after,
      replay_through: cursor(Number(bounds?.high)),
    };
  }

  const directory = makeContactStore({
    sql,
    transaction,
    now,
    generation,
    channel,
    append,
    change,
  });
  const boards = makeBoardStore({
    sql,
    transaction,
    now,
    change: (radio, host) => {
      change('board.updated', radio, null, host);
    },
  });
  if (!reader) boards.boardInterrupt();
  return {
    ...media,
    diagnostics: () => ({
      schema_version: Number(sql('PRAGMA user_version').get()?.user_version),
      counts:
        sql(`SELECT (SELECT count(*) FROM published_message) AS messages,(SELECT count(*) FROM contact) AS contacts,
        (SELECT count(*) FROM published_conversation) AS conversations,(SELECT count(*) FROM rf_packet) AS retained_packets,
        (SELECT count(*) FROM board_host) AS boards,(SELECT count(*) FROM media_artifact) AS media`).get(),
    }),
    outstanding: () => {
      const cutoff = now() - MEDIA_IDLE_TIMEOUT_MS;
      return sql(`SELECT 'chat' AS kind,operation_id AS id,state FROM operation
      WHERE state IN ('accepted','dispatching','listening','awaiting_ack')
      UNION ALL SELECT 'board',operation_id,state FROM board_request WHERE state IN ('accepted','awaiting_receipt')
      UNION ALL SELECT 'media',id,state FROM (${activeMediaTransfers})
      UNION ALL SELECT 'control',command_id,state FROM control WHERE state='pending'
      UNION ALL SELECT 'broadcast',id,state FROM broadcast_run WHERE state='running' ORDER BY kind,id LIMIT 201`).all(
        cutoff,
        cutoff,
      );
    },
    ...packetQueries(sql, now),
    ...nodeStore(sql, transaction, (radio, peer) => {
      change('station.updated', radio, null, peer);
    }),
    ...makeChannelEvidence(sql, transaction, (radio, id) => {
      change('station.updated', radio, null, id);
    }),
    ...makeScheduleStore({
      sql,
      transaction,
      notify: (id) => {
        change('station.updated', null, null, id);
      },
    }),
    ...directoryBook({
      sql,
      transaction,
      change: (radio, id) => {
        change('directory.updated', radio, null, id);
        sql(
          "INSERT INTO metadata(key,value) VALUES('directory-revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).run(randomUUID());
      },
    }),
    ...incidentQueries,
    recentActivity(before = Number.MAX_SAFE_INTEGER) {
      const rows = sql(
        'SELECT seq,kind,entity_id,radio_id,conversation_id FROM change_log WHERE seq<? ORDER BY seq DESC LIMIT 51',
      ).all(before);
      return { events: rows.slice(0, 50), next: rows.length > 50 ? Number(rows[49].seq) : null };
    },
    ...boards,
    ...makeProfileImportStore({
      sql,
      transaction,
      recordIncident,
      databasePath,
      notify: (id, radio) => {
        change('station.updated', radio, null, id);
      },
    }),
    boardFromCompanion: (radio: string, prefix: string, text: string) => {
      const peer = directory.uniquePeer(radio, prefix);
      return peer ? boards.boardFragment(radio, peer.public_key, text) : false;
    },
    search: (page: SearchPage) => searchMessages(sql, generation, page),
    nodePaths: (radio: string, peer: string) => nodePaths(sql, radio, peer),
    beginRepeater: (cmd: RepeaterCommand) =>
      transaction(() => {
        const receipt = reserveCommand(
          sql,
          cmd.command_id,
          JSON.stringify([
            cmd.kind,
            cmd.radio_id,
            cmd.peer_key,
            ...('field' in cmd ? [cmd.field] : []),
            ...(cmd.kind === 'repeater.set' ? [cmd.expected_revision, cmd.value] : []),
          ]),
        );
        if (
          receipt.created &&
          (cmd.kind === 'repeater.discover' || cmd.kind === 'repeater.trace')
        ) {
          sql('UPDATE control SET requested_at=? WHERE command_id=?').run(now(), cmd.command_id);
        }
        return receipt;
      }),
    repeaters: (radio: string, after = '') => {
      const rows = sql(
        'SELECT public_key,name,active FROM contact WHERE radio_id=? AND type=2 AND public_key>? ORDER BY public_key LIMIT 101',
      ).all(radio, after);
      return {
        repeaters: rows.slice(0, 100),
        next: rows.length > 100 ? String(rows[99].public_key) : null,
      };
    },
    repeaterOperation: (id: string) => {
      const row = sql(
        'SELECT state,result,code,message,payload FROM control WHERE command_id=?',
      ).get(id);
      if (
        !row ||
        !(
          String(row.payload).startsWith('["repeater.') ||
          String(row.payload).startsWith('["node.telemetry",')
        )
      )
        throw new StationStoreError('not_found', 'Unknown repeater operation');
      return {
        operation_id: id,
        state: row.state,
        result: row.result ? (JSON.parse(String(row.result)) as unknown) : null,
        code: row.code,
        message: row.message,
      };
    },
    roomHosts: (radio: string, after = '') => {
      const rows = sql(`SELECT c.public_key,c.name,c.active,d.conversation_id FROM contact c
        LEFT JOIN published_conversation d ON d.radio_id=c.radio_id AND d.peer_key=c.public_key
        WHERE c.radio_id=? AND c.type=3 AND c.public_key>? ORDER BY c.public_key LIMIT 101`).all(
        radio,
        after,
      );
      return {
        hosts: rows.slice(0, 100).map((row) => ({
          peer_key: String(row.public_key),
          name: String(row.name),
          active: row.active === 1,
          conversation_id: typeof row.conversation_id === 'string' ? row.conversation_id : null,
        })),
        next: rows.length > 100 ? String(rows[99].public_key) : null,
      };
    },
    roomOperation: (id: string) => {
      const row = sql(
        'SELECT state,result,code,message,payload FROM control WHERE command_id=?',
      ).get(id);
      const payload: unknown = row ? JSON.parse(String(row.payload)) : null;
      if (
        !row ||
        !Array.isArray(payload) ||
        !['room.login', 'room.leave', 'room.forget'].includes(String(payload[0]))
      )
        throw new StationStoreError('not_found', 'unknown room operation');
      return {
        operation_id: id,
        state: row.state,
        result: row.result ? (JSON.parse(String(row.result)) as unknown) : null,
        code: row.code,
        message: row.message,
      };
    },
    getConversation: (id: string) => channel(id, true),
    contact: directory.contact,
    contactAdvert: (radio: string, peer: string) =>
      directory.contact(radio, peer).active ? null : advertForContact(sql, now(), radio, peer),
    saveContactReadback: (radio: string, peer: string, row: MeshcoreStationContact) => {
      transaction(() => {
        saveContactReadback(sql, radio, peer, row, now());
        change('directory.updated', radio, null, peer);
      });
    },
    contacts: directory.contacts,
    reconcileContacts: directory.reconcileContacts,
    drainDirect: directory.drainDirect,
    openDirect: directory.openDirect,
    receiveDirect: directory.receiveDirect,
    ...makeDirectReceipts({ sql, transaction, operation, setState }),
    instrumentStart: instruments.instrumentStart,
    instrumentObserve: instruments.instrumentObserve,
    instrumentObserveBatch: instruments.instrumentObserveBatch,
    instrumentStatus: instruments.instrumentStatus,
    instrumentHistory: instruments.instrumentHistory,
    instrumentHistogram: instruments.instrumentHistogram,
    instrumentWatch: instruments.instrumentWatch,
    ...makeControlJournal({
      sql,
      transaction,
      register: registerDevice,
      markRead,
      mute,
      openThread: directory.openThread,
    }),
    ...analyzers,
    saveChannel,
    reconcileChannels,
    saveDevice,
    devices,
    ...radioAccessStore(sql, transaction, change),
    ...identity,
    verifyDeviceRadio,
    receive,
    saveUnresolvedDirect,
    unresolvedDirect,
    read,
    snapshot,
    history,
    readMessage: (id: string) => {
      const row =
        sql(`SELECT coalesce(l.live_id,m.conversation_id) AS conversation FROM published_message m
        LEFT JOIN imported_channel_link l ON l.archive_id=m.conversation_id WHERE m.message_id=?`).get(
          id,
        );
      const message = row && history(String(row.conversation), { limit: 1 }, id).messages[0];
      if (!message) throw new StationStoreError('not_found', 'Unknown message');
      return message;
    },
    accept,
    findAccepted,
    commandReceipt: (id: string) => commandReceipt(sql, id),
    operation,
    attempts,
    heardRelays: (messageId: string) => heardRelays(sql, messageId),
    claimHandoff,
    transition,
    bindRepeat,
    observeGroup,
    hearRepeat,
    recordStationChange: (radioId: string, deviceId: string) => {
      transaction(() => {
        change('station.updated', radioId, null, deviceId);
      });
    },
    interruptRadio: (radioId: string) =>
      transaction(() => {
        directory.invalidateContacts(radioId);
        return interrupt(radioId);
      }),
    events,
    close: () => {
      db.close();
    },
  };
}

export type StationStore = ReturnType<typeof openStationStore>;
