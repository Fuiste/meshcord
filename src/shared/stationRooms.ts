import { Schema } from 'effect';

const identifier = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/));
const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const scope = { command_id: identifier, radio_id: key, peer_key: key };
export const RoomCommand = Schema.Union([
  Schema.Struct({ ...scope, kind: Schema.Literal('room.login') }),
  Schema.Struct({ ...scope, kind: Schema.Literal('room.leave') }),
]);
export type RoomCommand = typeof RoomCommand.Type;
export const RoomCredential = Schema.Struct({
  ...scope,
  password: Schema.String.check(Schema.isMaxLength(15)),
});
export type RoomCredential = typeof RoomCredential.Type;
