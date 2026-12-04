import { Schema } from 'effect';

const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const host = { command_id: id, radio_id: key, host_key: key };
const title = Schema.NonEmptyString.check(Schema.isMaxLength(128));
const section = Schema.Literals(['discussion', 'bulletin']);
export const BoardCommand = Schema.Union([
  Schema.Struct({ ...host, kind: Schema.Literal('board.enroll'), name: title }),
  Schema.Struct({
    ...host,
    kind: Schema.Literal('board.fetch'),
    section,
    entry: Schema.optional(id),
    offset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  }),
  Schema.Struct({
    ...host,
    kind: Schema.Literal('board.create'),
    section,
    subject: title,
    body: Schema.NonEmptyString.check(Schema.isMaxLength(150)),
  }),
  Schema.Struct({
    ...host,
    kind: Schema.Literal('board.reply'),
    entry: id,
    body: Schema.NonEmptyString.check(Schema.isMaxLength(150)),
  }),
  Schema.Struct({
    ...host,
    kind: Schema.Literal('board.retry'),
    operation_id: id,
    expected_attempt: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
]);
export type BoardCommand = typeof BoardCommand.Type;
export type BoardRequestCommand = Exclude<BoardCommand, { kind: 'board.enroll' | 'board.retry' }>;
export interface StationBoardHost {
  radio_id: string;
  host_key: string;
  name: string;
}
export type BoardRequestState =
  'accepted' | 'awaiting_receipt' | 'received' | 'saved' | 'unconfirmed' | 'failed';
export interface StationBoardRequest extends Omit<StationBoardHost, 'name'> {
  operation_id: string;
  request_id: string;
  attempt: number;
  state: BoardRequestState;
  command: BoardRequestCommand;
  updated_at: number;
}
