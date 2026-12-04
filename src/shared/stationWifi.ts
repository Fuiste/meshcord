import { Schema } from 'effect';

export const WifiRevealRequest = Schema.Struct({ confirm: Schema.Literal(true) });
export const WifiCredential = Schema.Struct({ value: Schema.String.check(Schema.isMaxLength(63)) });
