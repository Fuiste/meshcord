import { Schema } from 'effect';

const radio = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
export const ExportSelection = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('waypoint'), radio, id: radio }),
  Schema.Struct({
    kind: Schema.Literal('incident'),
    radio,
    id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][\w.:-]{0,127}$/u)),
  }),
]);
export type ExportSelection = typeof ExportSelection.Type;
export interface InterchangeApi {
  exportSelection(profile: string, target: ExportSelection): Promise<{ bytes: number } | null>;
}
