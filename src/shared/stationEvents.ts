import { Schema } from 'effect';

export const StationEvent = Schema.Struct({
  cursor: Schema.NonEmptyString,
  previous_cursor: Schema.optional(Schema.NonEmptyString),
  replayed: Schema.optional(Schema.Boolean),
  kind: Schema.Literals([
    'board.updated',
    'contacts.updated',
    'conversation.updated',
    'direct.unresolved',
    'directory.updated',
    'incident.updated',
    'media.updated',
    'message.created',
    'message.observed',
    'message.updated',
    'message.heard',
    'operation.updated',
    'station.updated',
  ]),
  radio_id: Schema.NullOr(Schema.String),
  conversation_id: Schema.NullOr(Schema.String),
  entity_id: Schema.String,
});
export type StationEvent = typeof StationEvent.Type;
export const StationCheckpoint = Schema.Struct({
  cursor: Schema.NonEmptyString,
  previous_cursor: Schema.optional(Schema.NonEmptyString),
});
export type StationChange = StationEvent | ({ kind: 'checkpoint' } & typeof StationCheckpoint.Type);
export type StationChangePage = readonly StationChange[] | 'resync';

export const ChatOperation = Schema.Struct({
  operation_id: Schema.String,
  command_id: Schema.String,
  radio_id: Schema.String,
  conversation_id: Schema.String,
  message_id: Schema.String,
  attempt: Schema.Int,
  updated_at: Schema.Finite,
  state: Schema.Literals([
    'accepted',
    'dispatching',
    'listening',
    'quiet',
    'heard',
    'incomplete',
    'outcome_unknown',
    'awaiting_ack',
    'acknowledged',
    'ack_timeout',
    'failed',
  ]),
  direct_receipt: Schema.optional(
    Schema.Struct({
      code: Schema.Int,
      timeout_ms: Schema.Int,
      round_trip_ms: Schema.NullOr(Schema.Int),
      observed_at: Schema.NullOr(Schema.Finite),
    }),
  ),
});
