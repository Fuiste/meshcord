// Live traffic is ordered by the station's append sequence, including when its clock changes.
// Backfilled history precedes it, using the donor's receipt time when that evidence exists.
export const messageTimelineSchema = `
  ALTER TABLE unresolved_direct ADD COLUMN observed_at INTEGER;
  ALTER TABLE message ADD COLUMN observed_at INTEGER;
  ALTER TABLE message ADD COLUMN live INTEGER AS (frame_id IS NULL OR frame_id NOT GLOB 'migration:*') VIRTUAL;
  ALTER TABLE message ADD COLUMN position INTEGER AS (CASE WHEN live THEN seq ELSE coalesce(observed_at,timestamp) END) VIRTUAL;

  UPDATE message SET observed_at=timestamp WHERE live AND direction='outbound';
  UPDATE message AS m SET observed_at=(
    SELECT MIN(r.at) FROM air_message k JOIN air_reading r USING(radio_id,digest)
    WHERE k.message_id=m.message_id AND NOT EXISTS (
      SELECT 1 FROM air_message other WHERE other.radio_id=k.radio_id AND other.digest=k.digest
      AND other.message_id<>k.message_id)
  ) WHERE live AND direction='inbound';
  -- migration_message.received_at historically substituted the radio timestamp for a missing receipt.
  UPDATE message AS m SET observed_at=i.received_at
    FROM migration_message i JOIN migration_record r
      ON r.source_id=i.source_id AND r.kind='messages' AND r.source_key=i.source_key
    WHERE m.message_id=i.message_id AND json_type(r.record,'$.received_at')='integer'
      AND json_extract(r.record,'$.received_at') BETWEEN 1 AND 8640000000000000;

  CREATE INDEX conversation_history ON message(conversation_id,live DESC,position DESC,seq DESC);
  UPDATE conversation AS c SET last_seq=coalesce((
    SELECT seq FROM message WHERE conversation_id=c.conversation_id
    ORDER BY live DESC,position DESC,seq DESC LIMIT 1),0);
  DROP VIEW merged_channel_summary;
  CREATE VIEW merged_channel_summary AS
    SELECT live_id,unread,last_seq FROM (
      SELECT members.live_id,
        SUM(c.inbound_total-c.read_total) OVER (PARTITION BY members.live_id) AS unread,
        m.seq AS last_seq,
        ROW_NUMBER() OVER (PARTITION BY members.live_id ORDER BY m.live DESC,m.position DESC,m.seq DESC) AS row_number
      FROM merged_channel_member members JOIN conversation c ON c.conversation_id=members.member_id
      LEFT JOIN message m ON m.seq=c.last_seq
    ) WHERE row_number=1;
  PRAGMA user_version=26;
`;
