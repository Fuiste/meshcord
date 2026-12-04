import { Schema } from 'effect';

/** Flood packets carry public-key prefixes. A local contact match is a candidate identity. */
export const HeardRelays = Schema.Struct({
  groups: Schema.Array(
    Schema.Struct({
      attempt: Schema.NullOr(Schema.Int),
      relays: Schema.Array(
        Schema.Struct({
          prefix: Schema.NullOr(Schema.String),
          captures: Schema.Int,
          resolution: Schema.Literals(['matched', 'unknown', 'ambiguous']),
          name: Schema.NullOr(Schema.String),
        }),
      ),
    }),
  ),
});
export type HeardRelays = typeof HeardRelays.Type;
