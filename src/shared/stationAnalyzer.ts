import { Schema } from 'effect';

const id = Schema.String.check(Schema.isPattern(/^[\w][\w.:-]{0,127}$/u));
const name = Schema.NonEmptyString.check(Schema.isMaxLength(100));
const address = Schema.NonEmptyString.check(Schema.isMaxLength(2048));
const binding = Schema.Struct({ conversation_id: id, channel: name });
const config = {
  source_id: id,
  radio_id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  name,
  base_url: address,
  enabled: Schema.Boolean,
  bindings: Schema.Array(binding).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
};
export const AnalyzerSourceInput = Schema.Struct(config);
export type AnalyzerSourceInput = typeof AnalyzerSourceInput.Type;
export const AnalyzerSave = Schema.Struct({
  ...config,
  kind: Schema.Literal('analyzer.save'),
  command_id: id,
});
export const AnalyzerRemove = Schema.Struct({
  kind: Schema.Literal('analyzer.remove'),
  command_id: id,
  source_id: id,
});
export const AnalyzerReceipt = Schema.Struct({ source_id: id });
export const AnalyzerPreview = Schema.Struct({
  name,
  base_url: address,
  channels: Schema.Array(Schema.Struct({ channel: name, name, fingerprint: Schema.String })),
});
export type AnalyzerPreview = typeof AnalyzerPreview.Type;
export const AnalyzerSourceState = Schema.Literals([
  'connecting',
  'live',
  'offline',
  'catching_up',
  'paused',
]);
export type AnalyzerSourceState = typeof AnalyzerSourceState.Type;
export const AnalyzerSource = Schema.Struct({
  ...config,
  bindings: Schema.Array(
    Schema.Struct({
      ...binding.fields,
      fingerprint: Schema.String,
      cursor: Schema.Finite,
      enabled_since: Schema.Finite,
    }),
  ),
  revision: Schema.Int,
  state: AnalyzerSourceState,
  error: Schema.NullOr(Schema.String),
  last_success_at: Schema.NullOr(Schema.Finite),
  gap: Schema.Boolean,
});
export type AnalyzerSource = typeof AnalyzerSource.Type;
export const AnalyzerSources = Schema.Struct({ sources: Schema.Array(AnalyzerSource) });
export type AnalyzerSources = typeof AnalyzerSources.Type;
export interface AnalyzerObservation {
  readonly observation_id: string;
  readonly group_digest: string;
  readonly sender: string;
  readonly text: string;
  readonly timestamp: number;
  readonly observed_at: number;
  readonly observers: readonly string[];
}
export const AnalyzerMessageEvidence = Schema.Struct({
  local_heard: Schema.Boolean,
  first_seen_at: Schema.optional(Schema.Finite),
  unread: Schema.optional(Schema.Boolean),
  sources: Schema.Array(
    Schema.Struct({
      source_id: id,
      name,
      observed_at: Schema.Finite,
      observers: Schema.Array(Schema.String),
    }),
  ),
});
export type AnalyzerMessageEvidence = typeof AnalyzerMessageEvidence.Type;
