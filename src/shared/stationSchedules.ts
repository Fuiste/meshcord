import { Schema } from 'effect';

const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const slot = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }));
const flag = Schema.Boolean;
export const BroadcastTarget = Schema.Struct({
  radio_id: key,
  kind: Schema.Literals(['channel', 'room']),
  key,
  enabled: flag,
});
export const BroadcastDefinition = Schema.Struct({
  label: Schema.NonEmptyString.check(Schema.isMaxLength(48)),
  text: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
  enabled: flag,
  rule: Schema.Struct({
    interval: Schema.Literals([
      'hourly',
      'every4h',
      'every8h',
      'every12h',
      'daily',
      'weekly',
      'biweekly',
      'monthly',
    ]),
    timeOfDayMin: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1439 })),
    weekday: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    dayOfMonth: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 }))),
    anchorYmd: Schema.optional(Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))),
  }),
  targets: Schema.Array(BroadcastTarget).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});
export type BroadcastDefinition = typeof BroadcastDefinition.Type;
export type BroadcastTarget = typeof BroadcastTarget.Type;
const command = { command_id: id, expect: revision };
export const ScheduleCommand = Schema.Union([
  Schema.Struct({ ...command, kind: Schema.Literal('schedule.master'), enabled: flag }),
  Schema.Struct({
    ...command,
    kind: Schema.Literal('schedule.save'),
    slot,
    definition: BroadcastDefinition,
  }),
  Schema.Struct({ ...command, kind: Schema.Literal('schedule.clear'), slot }),
  Schema.Struct({ ...command, kind: Schema.Literal('schedule.run_now'), slot }),
]);
export type ScheduleCommand = typeof ScheduleCommand.Type;
const Slot = Schema.Struct({
  slot,
  revision,
  definition: Schema.NullOr(BroadcastDefinition),
  next_due: Schema.NullOr(Schema.Finite),
});
export const ScheduleList = Schema.Struct({
  enabled: flag,
  revision,
  timezone: Schema.String,
  slots: Schema.Array(Slot),
});
export type ScheduleList = typeof ScheduleList.Type;
export const ScheduleTargets = Schema.Struct({
  targets: Schema.Array(
    Schema.Struct({ kind: Schema.Literals(['channel', 'room']), key, name: Schema.String }),
  ),
  next: Schema.NullOr(Schema.String),
});
export const ScheduleHistory = Schema.Struct({
  runs: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      slot,
      source: Schema.Literals(['timer', 'manual']),
      due: Schema.NullOr(Schema.Finite),
      started: Schema.Finite,
      finished: Schema.NullOr(Schema.Finite),
      state: Schema.String,
      targets: Schema.Array(
        Schema.Struct({
          ordinal: Schema.Int,
          radio: Schema.String,
          kind: Schema.String,
          key: Schema.String,
          operation_id: Schema.NullOr(Schema.String),
          state: Schema.String,
          detail: Schema.NullOr(Schema.String),
          delivery: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
});
export interface ScheduleDesktopApi {
  schedules(profile: string): Promise<ScheduleList>;
  scheduleTargets(
    profile: string,
    radio: string,
    after?: string,
  ): Promise<typeof ScheduleTargets.Type>;
  scheduleHistory(profile: string, slot: number): Promise<typeof ScheduleHistory.Type>;
}
