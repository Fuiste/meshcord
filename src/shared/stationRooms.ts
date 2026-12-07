import { Schema } from 'effect';

const identifier = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const scope = { command_id: identifier, radio_id: key, peer_key: key };
export const RoomCommand = Schema.Union([
  Schema.Struct({
    ...scope,
    kind: Schema.Literal('room.login'),
    credential_mode: Schema.optional(Schema.Literals(['remember', 'saved'])),
  }),
  Schema.Struct({ ...scope, kind: Schema.Literal('room.leave') }),
  Schema.Struct({
    ...scope,
    kind: Schema.Literal('room.forget'),
    expected_version: Schema.optional(key),
  }),
]);
export type RoomCommand = typeof RoomCommand.Type;
export const RoomCredential = Schema.Struct({
  ...scope,
  password: Schema.String.check(Schema.isMaxLength(15)),
  verification: Schema.optional(identifier),
});
export type RoomCredential = typeof RoomCredential.Type;
