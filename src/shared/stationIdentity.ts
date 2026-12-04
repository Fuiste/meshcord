import { Schema } from 'effect';

const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
export const IdentityCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('identity.backup'), command_id: id, radio_id: key }),
  Schema.Struct({
    kind: Schema.Literal('identity.restore'),
    command_id: id,
    radio_id: key,
    device_id: id,
    backup_radio_id: key,
  }),
]);
export type IdentityCommand = typeof IdentityCommand.Type;
export const IdentityArchives = Schema.Struct({
  archives: Schema.Array(Schema.Struct({ radio_id: key, saved_at: Schema.Int })),
  scope: Schema.Literal('windows_user'),
});
export type IdentityArchives = typeof IdentityArchives.Type;
