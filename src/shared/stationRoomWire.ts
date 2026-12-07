import { Schema } from 'effect';

const role = Schema.Literals(['readonly', 'readwrite', 'admin']);
const publicKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
export const RoomDirectory = Schema.Struct({
  hosts: Schema.Array(
    Schema.Struct({
      peer_key: publicKey,
      name: Schema.String,
      active: Schema.Boolean,
      remembered: Schema.optional(Schema.Boolean),
      conversation_id: Schema.NullOr(Schema.String),
    }),
  ),
  memberships: Schema.Array(Schema.Struct({ peer_key: publicKey, role })),
  next: Schema.NullOr(publicKey),
});
export const RoomOperation = Schema.Struct({
  operation_id: Schema.String,
  state: Schema.Literals(['pending', 'complete', 'failed']),
  result: Schema.NullOr(
    Schema.Struct({
      joined: Schema.Boolean,
      forgotten: Schema.optional(Schema.Boolean),
      remembered: Schema.optional(Schema.Boolean),
      role: Schema.optional(role),
      verification: Schema.optional(Schema.String),
      conversation_id: Schema.optional(Schema.String),
    }),
  ),
  code: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
});
export type RoomDirectory = typeof RoomDirectory.Type;
export type RoomOperation = typeof RoomOperation.Type;
