import { Schema } from 'effect';

const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const unit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const name = Schema.NonEmptyString.check(Schema.isMaxLength(64));
const role = Schema.String.check(Schema.isMaxLength(32));
const peer = { radio_id: key, peer_key: key };
export const DirectoryCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('friend.set'),
    command_id: id,
    ...peer,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal('team.save'),
    command_id: id,
    unit_id: unit,
    callsign: name,
    role,
    is_self: Schema.Boolean,
    expected_revision: revision,
  }),
  Schema.Struct({
    kind: Schema.Literal('team.link'),
    command_id: id,
    unit_id: unit,
    ...peer,
    on_roster: Schema.Boolean,
    expected_revision: revision,
  }),
  Schema.Struct({
    kind: Schema.Literal('team.unlink'),
    command_id: id,
    unit_id: unit,
    ...peer,
    expected_revision: revision,
  }),
  Schema.Struct({
    kind: Schema.Literal('team.remove'),
    command_id: id,
    unit_id: unit,
    expected_revision: revision,
  }),
]);
export type DirectoryCommand = typeof DirectoryCommand.Type;
const link = Schema.Struct({
  ...peer,
  name: Schema.String,
  on_roster: Schema.Boolean,
  active: Schema.Boolean,
});
export const Member = Schema.Struct({
  unit_id: unit,
  callsign: name,
  role,
  is_self: Schema.Boolean,
  revision,
  links: Schema.Array(link),
});
export type Member = typeof Member.Type;
const friend = Schema.Struct({
  ...peer,
  name: Schema.String,
  active: Schema.Boolean,
  conversation_id: Schema.NullOr(Schema.String),
  unread_count: Schema.Int,
});
export const Friends = Schema.Struct({
  friends: Schema.Array(friend),
  next: Schema.NullOr(Schema.String),
});
export const Members = Schema.Struct({
  members: Schema.Array(Member),
  next: Schema.NullOr(Schema.Int),
});
export type Friends = typeof Friends.Type;
export type Members = typeof Members.Type;
export interface DirectoryDesktop {
  friends(profile: string, radio: string, after?: string): Promise<Friends>;
  team(profile: string, roster: boolean, after?: number): Promise<Members>;
}
