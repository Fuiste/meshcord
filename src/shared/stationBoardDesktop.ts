import { Schema } from 'effect';

export type BoardSection = 'discussion' | 'bulletin';
export const BoardHosts = Schema.Struct({
  hosts: Schema.Array(
    Schema.Struct({
      radio_id: Schema.String,
      host_key: Schema.String,
      name: Schema.String,
    }),
  ),
});
export const BoardIndexRow = Schema.Struct({
  entry: Schema.String,
  subject: Schema.String,
  replies: Schema.Int,
  at: Schema.String,
});
export const BoardPostRow = Schema.Struct({
  author: Schema.String,
  body: Schema.String,
  at: Schema.String,
});
export const BoardCachedPage = Schema.Struct({
  observed_at: Schema.NullOr(Schema.Number),
  page: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literal('page'),
      offset: Schema.Int,
      next: Schema.NullOr(Schema.Int),
      rows: Schema.Array(Schema.Union([BoardIndexRow, BoardPostRow])),
    }),
  ),
});
export const BoardActivity = Schema.Struct({
  requests: Schema.Array(
    Schema.Struct({
      operation_id: Schema.String,
      request_id: Schema.String,
      attempt: Schema.Int,
      state: Schema.Literals([
        'accepted',
        'awaiting_receipt',
        'received',
        'saved',
        'unconfirmed',
        'failed',
      ]),
      updated_at: Schema.Number,
      command: Schema.Struct({
        kind: Schema.String,
        section: Schema.optional(Schema.String),
        entry: Schema.optional(Schema.String),
        subject: Schema.optional(Schema.String),
      }),
      receipt: Schema.NullOr(
        Schema.Union([
          Schema.Struct({ kind: Schema.Literal('page') }),
          Schema.Struct({
            kind: Schema.Literal('saved'),
            entry: Schema.String,
            author: Schema.String,
            at: Schema.String,
            replies: Schema.Int,
            subject: Schema.optional(Schema.String),
            body: Schema.String,
          }),
        ]),
      ),
    }),
  ),
});
export interface BoardDesktopApi {
  boardHosts(profile: string, radio: string): Promise<typeof BoardHosts.Type>;
  boardPage(
    profile: string,
    radio: string,
    host: string,
    section: BoardSection,
    offset: number,
    entry?: string,
  ): Promise<typeof BoardCachedPage.Type>;
  boardActivity(profile: string, radio: string, host: string): Promise<typeof BoardActivity.Type>;
}
