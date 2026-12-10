import type { StatementSync } from 'node:sqlite';

import {
  MEDIA_IDLE_TIMEOUT_MS,
  type MediaArtifact,
  type MediaAutoDownload,
} from '../../shared/meshcordMedia/station';
import { finishCommand, reserveCommand } from './storeControl';
import { type StationConversation, StationStoreError } from './storeTypes';

const NEW_PHOTO_WINDOW_MS = 15 * 60_000;
const OVERHEAR_GRACE_MS = 3_000;
// Each artifact is bounded by the wire format (255 packets of at most 156 bytes).
const PASSIVE_CACHE_PHOTOS = 128;

export interface Reception {
  last_part_at: number | null;
  attempt_at: number | null;
  attempt_status: 'sending' | 'accepted' | 'failed' | null;
}

export const mediaRows = `SELECT m.*,r.last_part_at,r.attempt_at,r.attempt_status
  FROM media_artifact m LEFT JOIN media_reception r USING(artifact_id)`;

// Bind the idle cutoff twice. A more recent failed handoff supersedes earlier activity.
export const activeMediaTransfers = `SELECT m.artifact_id AS id,m.radio_id,
  CASE WHEN r.last_part_at>=coalesce(r.attempt_at,0) THEN 'fetching'
       WHEN r.attempt_status='sending' THEN 'requesting' ELSE 'waiting' END AS state
  FROM media_reception r JOIN media_artifact m USING(artifact_id) JOIN conversation c USING(conversation_id)
  WHERE ((r.attempt_at>? AND r.attempt_at>coalesce(r.last_part_at,0) AND r.attempt_status IN ('sending','accepted'))
      OR (r.last_part_at>? AND r.last_part_at>=coalesce(r.attempt_at,0)))
    AND c.active AND NOT m.ambiguous AND m.progress<json_extract(m.envelope,'$.packets')`;

export function receptionStatus(
  row: Reception & { progress: number; requested: number },
  at: number,
): MediaArtifact['status'] {
  const { attempt_at, attempt_status, last_part_at } = row;
  if (attempt_at !== null && (last_part_at === null || last_part_at < attempt_at)) {
    if (attempt_status === 'failed') return 'failed';
    if (at - attempt_at < MEDIA_IDLE_TIMEOUT_MS)
      return attempt_status === 'accepted' ? 'waiting' : 'requesting';
    return row.progress || attempt_status !== 'accepted' ? 'paused' : 'no_reply';
  }
  if (last_part_at !== null && at - last_part_at < MEDIA_IDLE_TIMEOUT_MS) return 'fetching';
  return row.progress || row.requested ? 'paused' : 'announced';
}

type Sql = (text: string) => StatementSync;

export function makePhotoReception(
  sql: Sql,
  channel: (id: string) => StationConversation,
  now: () => number,
  policyChanged: (radio: string, conversation: string) => void,
) {
  function mediaPhotoPolicy(conversationId: string) {
    const enabled = sql('SELECT enabled_since FROM media_photo_policy WHERE conversation_id=?').get(
      conversationId,
    );
    return {
      conversation_id: conversationId,
      auto_download: !!enabled,
      enabled_since: enabled ? Number(enabled.enabled_since) : null,
    };
  }
  function setPolicy(command: MediaAutoDownload) {
    const key = JSON.stringify([
      command.kind,
      command.radio_id,
      command.conversation_id,
      command.enabled,
    ]);
    const { created, entry } = reserveCommand(sql, command.command_id, key);
    if (!created) {
      if (entry.state !== 'complete')
        throw new StationStoreError('conflict', 'Policy command is incomplete');
      return entry.result as ReturnType<typeof mediaPhotoPolicy>;
    }
    const c = channel(command.conversation_id);
    if (!c.active || c.kind !== 'channel' || c.radio_id !== command.radio_id)
      throw new StationStoreError('conflict', 'Auto-download requires the original active channel');
    const updated = command.enabled
      ? sql('INSERT OR IGNORE INTO media_photo_policy VALUES(?,?)').run(c.conversation_id, now())
      : sql('DELETE FROM media_photo_policy WHERE conversation_id=?').run(c.conversation_id);
    if (!command.enabled && updated.changes) {
      sql(`UPDATE media_reception SET eligible_since=NULL WHERE eligible_since IS NOT NULL AND
        artifact_id IN (SELECT artifact_id FROM media_artifact WHERE conversation_id=?)`).run(
        c.conversation_id,
      );
    }
    if (updated.changes) policyChanged(c.radio_id, c.conversation_id);
    const result = mediaPhotoPolicy(c.conversation_id);
    finishCommand(sql, command.command_id, { state: 'complete', result });
    return result;
  }
  /** Called only for a newly inserted live photo. Archive/import and duplicate adverts never enroll. */
  function observePhoto(
    artifact: string,
    conversation: string,
    observedAt: number,
    senderTime: number,
  ) {
    // The sender clock has one-second resolution. A dated advert drained after a
    // reconnect can predate opt-in even when the companion reports it just now.
    const offeredAt =
      senderTime >= Date.UTC(2020, 0, 1) ? Math.min(observedAt, senderTime + 999) : observedAt;
    if (offeredAt < observedAt - NEW_PHOTO_WINDOW_MS) return;
    sql(`INSERT INTO media_reception(artifact_id,observed_at,eligible_since)
      VALUES(?,?,(SELECT enabled_since FROM media_photo_policy WHERE conversation_id=? AND enabled_since<=?))`).run(
      artifact,
      observedAt,
      conversation,
      offeredAt,
    );
  }
  function nextAutoId(radio: string): string | null {
    const at = now(),
      quiet = at - MEDIA_IDLE_TIMEOUT_MS;
    const photo =
      sql(`SELECT m.artifact_id FROM media_photo_policy p JOIN conversation c USING(conversation_id)
      JOIN media_reception r ON r.eligible_since=p.enabled_since
      JOIN media_artifact m ON m.artifact_id=r.artifact_id AND m.conversation_id=p.conversation_id
      WHERE c.radio_id=? AND c.active AND c.kind='channel' AND r.observed_at BETWEEN ? AND ?
        AND NOT m.ambiguous AND m.progress<json_extract(m.envelope,'$.packets')
        AND ((r.auto_attempts=0 AND NOT m.requested)
          OR (r.auto_attempts=1 AND r.attempt_status='accepted'))
      ORDER BY r.auto_attempts DESC,r.observed_at,m.artifact_id LIMIT 1`).get(
        radio,
        at - NEW_PHOTO_WINDOW_MS,
        at - OVERHEAR_GRACE_MS,
      );
    if (!photo) return null;
    // A recent accepted request or arriving data owns this radio's receive window.
    const busy = sql(`SELECT 1 FROM (${activeMediaTransfers}) WHERE radio_id=? LIMIT 1`).get(
      quiet,
      quiet,
      radio,
    );
    return busy ? null : String(photo.artifact_id);
  }
  function startAttempt(id: string, commandId: string, automatic: boolean) {
    const at = now();
    const attempt =
      sql(`INSERT INTO media_reception(artifact_id,attempt_at,attempt_status,command_id,auto_attempts,fetch_attempts)
      VALUES(?,?,'sending',?,?,1) ON CONFLICT(artifact_id) DO UPDATE SET attempt_at=excluded.attempt_at,
      attempt_status='sending',command_id=excluded.command_id,auto_attempts=media_reception.auto_attempts+excluded.auto_attempts,
      fetch_attempts=media_reception.fetch_attempts+1,
      eligible_since=CASE WHEN excluded.auto_attempts=0 THEN NULL ELSE media_reception.eligible_since END
      WHERE media_reception.attempt_status IS NOT 'sending' OR media_reception.attempt_at<=?
      RETURNING fetch_attempts`).get(
        id,
        at,
        commandId,
        Number(automatic),
        at - MEDIA_IDLE_TIMEOUT_MS,
      );
    if (!attempt)
      throw new StationStoreError('busy', 'A fetch request is being sent for this attachment');
    return Number(attempt.fetch_attempts);
  }
  function finishAttempt(id: string, commandId: string, accepted: boolean) {
    return (
      sql(
        `UPDATE media_reception SET attempt_status=?,attempt_at=? WHERE artifact_id=? AND command_id=?`,
      ).run(accepted ? 'accepted' : 'failed', now(), id, commandId).changes > 0
    );
  }
  /** Retain the newest passive photos within a fixed disk budget. User-requested data is never evicted. */
  function makeRoom(): string | null | false {
    const cached = sql(`SELECT m.artifact_id,r.last_part_at FROM media_reception r
      JOIN media_artifact m USING(artifact_id) WHERE r.last_part_at IS NOT NULL AND NOT m.requested AND m.progress>0
      ORDER BY r.last_part_at ASC LIMIT ?`).all(PASSIVE_CACHE_PHOTOS);
    if (cached.length < PASSIVE_CACHE_PHOTOS) return null;
    if (Number(cached[0].last_part_at) > now() - MEDIA_IDLE_TIMEOUT_MS) return false;
    const id = String(cached[0].artifact_id);
    sql('DELETE FROM media_part WHERE artifact_id=?').run(id);
    sql('UPDATE media_artifact SET progress=0 WHERE artifact_id=?').run(id);
    sql('UPDATE media_reception SET last_part_at=NULL WHERE artifact_id=?').run(id);
    return id;
  }
  function receivedPart(id: string) {
    sql(`INSERT INTO media_reception(artifact_id,last_part_at) VALUES(?,?) ON CONFLICT(artifact_id)
      DO UPDATE SET last_part_at=excluded.last_part_at`).run(id, now());
  }
  return {
    mediaPhotoPolicy,
    setPolicy,
    observePhoto,
    nextAutoId,
    startAttempt,
    finishAttempt,
    makeRoom,
    receivedPart,
  };
}
