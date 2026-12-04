import { Schema } from 'effect';

/** A missing override delegates to the companion's persistent default region. */
export const ChannelScope = Schema.String.check(
  Schema.isPattern(/^(?:unscoped|#[\p{L}\p{N}_-]{1,30})$/u),
  Schema.makeFilter((value) => new TextEncoder().encode(value).length <= 31),
);
export type ChannelScope = typeof ChannelScope.Type;
export const isChannelScope = Schema.is(ChannelScope);
