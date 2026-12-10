import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import type {
  MediaArtifact,
  MediaAutoDownload,
  MediaFetch,
  MediaPublish,
} from '../../shared/meshcordMedia/station';
import {
  acceptsBody,
  type Envelope,
  envelopeText,
  packetCapacity,
  parseData,
  parseEnvelope,
  parseFetch,
  photoObus,
} from '../../shared/meshcordMedia/wire';
import { type MediaRx, partReceptions, recordPartReception } from './mediaPartReception';
import { makePhotoReception, mediaRows, type Reception, receptionStatus } from './mediaReception';
import { type ControlEntry, finishCommand, reserveCommand } from './storeControl';
import { type StationConversation, type StationEvent, StationStoreError } from './storeTypes';

interface Dependencies {
  sql: (text: string) => StatementSync;
  transaction: <A>(run: () => A) => A;
  channel: (id: string) => StationConversation;
  now: () => number;
  change: (
    kind: StationEvent['kind'],
    radio: string,
    conversation: string | null,
    id: string,
  ) => void;
}
type MediaCommand = MediaFetch | MediaPublish;
interface Row extends Reception {
  artifact_id: string;
  radio_id: string;
  conversation_id: string;
  sid: number;
  origin: 'self' | 'remote';
  sender: string;
  envelope: string;
  created_at: number;
  serve_until: number;
  progress: number;
  requested: number;
  allow_cleartext: number;
  ambiguous: number;
  announcement_command: string | null;
}
function view(row: Row, at: number): MediaArtifact {
  const e = JSON.parse(row.envelope) as Envelope;
  return {
    artifact_id: row.artifact_id,
    radio_id: row.radio_id,
    conversation_id: row.conversation_id,
    sid: row.sid,
    origin: row.origin,
    media_kind: e.kind,
    mode: e.mode,
    measure: e.measure,
    caption: e.caption,
    packets: e.packets,
    received: row.progress,
    created_at: row.created_at,
    serve_until: row.serve_until,
    last_activity_at:
      row.last_part_at === null ? row.attempt_at : Math.max(row.last_part_at, row.attempt_at ?? 0),
    status: row.ambiguous
      ? 'ambiguous'
      : row.progress === e.packets
        ? 'available'
        : receptionStatus(row, at),
    allow_cleartext: Boolean(row.allow_cleartext),
  };
}
function prepare(command: MediaPublish, sid: number) {
  const bytes = Buffer.from(command.body_base64, 'base64');
  const stride = packetCapacity(command.mode);
  const packets = Math.ceil(bytes.length / stride);
  const envelope: Envelope = {
    kind: command.media_kind,
    sid,
    mode: command.mode,
    measure: command.measure,
    caption: command.caption,
    packets,
  };
  if (
    !bytes.length ||
    bytes.toString('base64') !== command.body_base64 ||
    !Number.isSafeInteger(packets) ||
    packets > 255 ||
    (envelope.kind === 'voice' && envelope.caption) ||
    !parseEnvelope(envelopeText(envelope))
  )
    throw new StationStoreError(
      'invalid_input',
      'Invalid encoded MediaMesh attachment or envelope',
    );
  const parts = Array.from({ length: packets }, (_, index) =>
    bytes.subarray(index * stride, (index + 1) * stride),
  );
  if (parts.some((part, index) => !acceptsBody(envelope, index, part)))
    throw new StationStoreError('invalid_input', 'MediaMesh frame boundaries are invalid');
  if (envelope.kind === 'photo') {
    try {
      photoObus(bytes);
    } catch {
      throw new StationStoreError('invalid_input', 'Invalid MediaMesh photo header');
    }
  }
  return { envelope, parts };
}

export function makeMediaStore({ sql, transaction, channel, now, change }: Dependencies) {
  const reception = makePhotoReception(sql, channel, now, (radio, conversation) => {
    change('conversation.updated', radio, conversation, conversation);
  });
  function row(id: string): Row {
    const value = sql(mediaRows + ' WHERE m.artifact_id=?').get(id);
    if (!value) throw new StationStoreError('not_found', 'Unknown MediaMesh attachment');
    return value as unknown as Row;
  }
  const changed = (r: Row) => {
    change('media.updated', r.radio_id, r.conversation_id, r.artifact_id);
  };
  function parts(id: string) {
    return sql('SELECT ordinal,body FROM media_part WHERE artifact_id=? ORDER BY ordinal').all(
      id,
    ) as unknown as { ordinal: number; body: Uint8Array }[];
  }
  function targetScope(c: StationConversation, command: MediaCommand) {
    if (c.radio_id !== command.radio_id || !c.active)
      throw new StationStoreError('conflict', 'Original radio and conversation are required');
    if (c.kind === 'direct' && !command.allow_cleartext)
      throw new StationStoreError(
        'denied',
        'Direct MediaMesh packets are unencrypted; explicit consent is required',
      );
  }
  function reserveMedia(command: MediaCommand, automatic = false) {
    return transaction(() => {
      const fields =
        command.kind === 'media.publish'
          ? [
              command.radio_id,
              command.conversation_id,
              command.media_kind,
              command.mode,
              command.measure,
              command.caption,
              command.body_base64,
              command.serve_days,
              command.allow_cleartext,
            ]
          : [command.radio_id, command.artifact_id, command.allow_cleartext];
      const fingerprint = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
      const reservation = reserveCommand(
        sql,
        command.command_id,
        JSON.stringify([command.kind, fingerprint]),
      );
      if (!reservation.created) return { replay: reservation.entry };
      try {
        if (command.kind === 'media.fetch') {
          const artifact = row(command.artifact_id);
          const c = channel(artifact.conversation_id);
          targetScope(c, command);
          if (automatic && reception.nextAutoId(c.radio_id) !== artifact.artifact_id)
            throw new StationStoreError(
              'conflict',
              'Photo is no longer eligible for auto-download',
            );
          if (artifact.ambiguous || artifact.origin !== 'remote')
            throw new StationStoreError(
              'conflict',
              'Only an unambiguous remote offer can be fetched',
            );
          const present = new Set(parts(artifact.artifact_id).map((p) => p.ordinal));
          const missing = Array.from({ length: view(artifact, now()).packets }, (_, i) => i).filter(
            (i) => !present.has(i),
          );
          const fetchAttempt = missing.length
            ? reception.startAttempt(artifact.artifact_id, command.command_id, automatic)
            : undefined;
          sql('UPDATE media_artifact SET requested=1,allow_cleartext=? WHERE artifact_id=?').run(
            Number(command.allow_cleartext),
            artifact.artifact_id,
          );
          changed(artifact);
          return {
            artifact: view(row(artifact.artifact_id), now()),
            conversation: c,
            missing,
            fetchAttempt,
          };
        }
        const c = channel(command.conversation_id);
        targetScope(c, command);
        let sid = randomInt(0x100000000);
        while (sql('SELECT 1 FROM media_artifact WHERE radio_id=? AND sid=?').get(c.radio_id, sid))
          sid = randomInt(0x100000000);
        const encoded = prepare(command, sid);
        const id = randomUUID();
        sql(
          "INSERT INTO media_artifact(artifact_id,radio_id,conversation_id,sid,origin,sender,envelope,created_at,serve_until,progress,allow_cleartext,announcement_command) VALUES(?,?,?,?,'self','',?,?,?,?,?,?)",
        ).run(
          id,
          c.radio_id,
          c.conversation_id,
          sid,
          JSON.stringify(encoded.envelope),
          now(),
          now() + command.serve_days * 86400000,
          encoded.parts.length,
          Number(command.allow_cleartext),
          command.command_id,
        );
        for (const [index, part] of encoded.parts.entries())
          sql('INSERT INTO media_part VALUES(?,?,?)').run(id, index, part);
        const artifact = row(id);
        changed(artifact);
        return {
          artifact: view(artifact, now()),
          conversation: c,
          announcement: envelopeText(encoded.envelope),
        };
      } catch (cause) {
        if (!(cause instanceof StationStoreError)) throw cause;
        return {
          replay: finishCommand(sql, command.command_id, {
            state: 'failed',
            code: cause.code,
            message: cause.message,
          }),
        };
      }
    });
  }
  function announceMedia(
    c: StationConversation,
    sender: string,
    text: string,
    at: number,
    observedAt?: number | null,
  ) {
    const e = parseEnvelope(text);
    if (!e) return;
    const previous = sql(
      'SELECT * FROM media_artifact WHERE radio_id=? AND conversation_id=? AND sid=?',
    ).get(c.radio_id, c.conversation_id, e.sid) as unknown as Row | undefined;
    if (previous) {
      if (
        !previous.ambiguous &&
        (previous.sender !== sender || previous.envelope !== JSON.stringify(e))
      ) {
        sql('UPDATE media_artifact SET ambiguous=1 WHERE artifact_id=?').run(previous.artifact_id);
        changed(previous);
      }
      return;
    }
    const id = randomUUID();
    sql(
      "INSERT INTO media_artifact(artifact_id,radio_id,conversation_id,sid,origin,sender,envelope,created_at) VALUES(?,?,?,?,'remote',?,?,?)",
    ).run(id, c.radio_id, c.conversation_id, e.sid, sender, JSON.stringify(e), at);
    if (observedAt != null && e.kind === 'photo' && c.kind === 'channel' && c.active)
      reception.observePhoto(id, c.conversation_id, observedAt, at);
    changed(row(id));
  }
  function mediaFrame(
    radioId: string,
    conversationId: string | null,
    bytes: Uint8Array,
    authenticatedPrefix?: string,
    rx?: MediaRx,
  ) {
    const data = parseData(bytes),
      fetch = parseFetch(bytes);
    const sid = data?.sid ?? fetch?.sid;
    if (sid === undefined) return;
    return transaction(() => {
      const hits = sql(
        mediaRows +
          ` JOIN conversation c USING(conversation_id)
        WHERE m.radio_id=? AND m.sid=? AND c.active=1 AND ((? IS NOT NULL AND m.conversation_id=? AND c.kind='channel') OR (? IS NULL AND c.kind='direct')) LIMIT 2`,
      ).all(radioId, sid, conversationId, conversationId, conversationId) as unknown as Row[];
      if (hits.length !== 1 || hits[0].ambiguous) return;
      const item = hits[0],
        c = channel(item.conversation_id),
        e = JSON.parse(item.envelope) as Envelope;
      if (c.kind === 'direct' && !item.allow_cleartext) return;
      if (authenticatedPrefix) {
        const peers = sql(
          'SELECT public_key FROM contact WHERE radio_id=? AND active=1 AND substr(public_key,1,12)=? LIMIT 2',
        ).all(radioId, authenticatedPrefix);
        if (c.kind !== 'direct' || peers.length !== 1 || peers[0].public_key !== c.peer_key) return;
      }
      if (fetch && item.origin === 'self' && item.serve_until > now()) {
        // A completed media command means the announcement was queued. Only a radio
        // receipt for its actual outbox handoff makes the payload eligible for serving.
        const sent =
          sql(`SELECT 1 FROM operation WHERE command_id=? AND radio_id=? AND conversation_id=?
          AND state IN ('listening','quiet','heard','incomplete','awaiting_ack','acknowledged','ack_timeout')`).get(
            'media-' + item.artifact_id,
            radioId,
            c.conversation_id,
          );
        if (
          !sent ||
          !item.announcement_command ||
          sql('SELECT state FROM control WHERE command_id=?').get(item.announcement_command)
            ?.state !== 'complete'
        )
          return;
        if (
          c.kind === 'direct' &&
          Buffer.from(bytes.subarray(6, 12)).toString('hex') !== c.peer_key.slice(0, 12)
        )
          return;
        return {
          artifact: view(item, now()),
          conversation: c,
          indices: fetch.indices,
          saltOk: fetch.saltOk,
        };
      }
      if (
        !data ||
        item.origin !== 'remote' ||
        (!item.requested && (c.kind !== 'channel' || e.kind !== 'photo')) ||
        !acceptsBody(e, data.index, data.body)
      )
        return;
      const existing = sql('SELECT body FROM media_part WHERE artifact_id=? AND ordinal=?').get(
        item.artifact_id,
        data.index,
      )?.body;
      if (existing instanceof Uint8Array) {
        if (!Buffer.from(existing).equals(data.body)) {
          sql('UPDATE media_artifact SET ambiguous=1 WHERE artifact_id=?').run(item.artifact_id);
          changed(item);
        }
        return;
      }
      if (!item.requested && item.progress === 0) {
        const evicted = reception.makeRoom();
        if (evicted === false) return;
        if (evicted !== null) changed(row(evicted));
      }
      sql('INSERT INTO media_part VALUES(?,?,?)').run(item.artifact_id, data.index, data.body);
      if (rx) recordPartReception(sql, item.artifact_id, data.index, rx);
      reception.receivedPart(item.artifact_id);
      sql('UPDATE media_artifact SET progress=progress+1 WHERE artifact_id=?').run(
        item.artifact_id,
      );
      changed(item);
    });
  }
  function mediaList(conversation: string, after?: string, sid?: number) {
    channel(conversation);
    const members =
      '(SELECT ? UNION ALL SELECT archive_id FROM imported_channel_link WHERE live_id=?)';
    const anchor = after ? row(after) : undefined;
    if (
      anchor &&
      anchor.conversation_id !== conversation &&
      !sql('SELECT 1 FROM imported_channel_link WHERE archive_id=? AND live_id=?').get(
        anchor.conversation_id,
        conversation,
      )
    )
      throw new StationStoreError('invalid_input', 'Invalid media cursor');
    const rows = sql(
      mediaRows +
        ' WHERE conversation_id IN ' +
        members +
        (sid === undefined ? '' : ' AND sid=?') +
        ' AND (created_at,m.artifact_id)<(?,?) ORDER BY created_at DESC,m.artifact_id DESC LIMIT 51',
    ).all(
      conversation,
      conversation,
      ...(sid === undefined ? [] : [sid]),
      anchor?.created_at ?? Number.MAX_SAFE_INTEGER,
      after ?? '~',
    ) as unknown as Row[];
    return {
      auto_download: reception.mediaPhotoPolicy(conversation).auto_download,
      artifacts: rows.slice(0, 50).map((item) => view(item, now())),
      next: rows.length > 50 ? rows[49].artifact_id : null,
    };
  }
  return {
    mediaFrame,
    announceMedia,
    reserveMedia,
    mediaList,
    mediaForMessages: (pairs: readonly { conversation_id: string; sid: number }[]) => {
      if (!pairs.length) return [];
      const rows = sql(
        mediaRows +
          ` WHERE (m.conversation_id,m.sid) IN (SELECT
        json_extract(value,'$.conversation_id'),json_extract(value,'$.sid') FROM json_each(?))`,
      ).all(JSON.stringify(pairs)) as unknown as Row[];
      return rows.map((item) => view(item, now()));
    },
    mediaPhotoPolicy: reception.mediaPhotoPolicy,
    setMediaAutoDownload: (command: MediaAutoDownload) =>
      transaction(() => reception.setPolicy(command)),
    nextAutoPhoto: (radioId: string) => {
      const id = reception.nextAutoId(radioId);
      return id ? view(row(id), now()) : null;
    },
    finishMedia: (id: string, entry: ControlEntry, artifactId?: string) =>
      transaction(() => {
        if (artifactId && reception.finishAttempt(artifactId, id, entry.state === 'complete'))
          changed(row(artifactId));
        return finishCommand(sql, id, entry);
      }),
    mediaGet: (id: string) => ({ ...view(row(id), now()), reception: partReceptions(sql, id) }),
    mediaContent: (id: string) => {
      const artifact = view(row(id), now());
      if (artifact.origin !== 'self' && artifact.status !== 'available')
        throw new StationStoreError('conflict', 'Attachment is incomplete or ambiguous');
      return {
        artifact,
        body_base64: Buffer.concat(parts(id).map((part) => part.body)).toString('base64'),
      };
    },
    mediaServePart: (id: string, index: number) => {
      const item = row(id);
      if (item.origin !== 'self' || item.serve_until <= now() || item.ambiguous) return;
      const body = sql('SELECT body FROM media_part WHERE artifact_id=? AND ordinal=?').get(
        id,
        index,
      )?.body;
      return body instanceof Uint8Array ? body : undefined;
    },
  };
}
