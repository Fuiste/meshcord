import { Schema } from 'effect';

const id = Schema.NonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const common = {
  command_id: id,
  radio_id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  allow_cleartext: Schema.Boolean,
};
export const MediaPublish = Schema.Struct({
  ...common,
  kind: Schema.Literal('media.publish'),
  conversation_id: id,
  media_kind: Schema.Literals(['photo', 'voice']),
  mode: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 })),
  measure: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 600 })),
  caption: Schema.String.check(Schema.isMaxLength(80)),
  serve_days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
  body_base64: Schema.NonEmptyString.check(Schema.isMaxLength(53040)),
});
export type MediaPublish = typeof MediaPublish.Type;
export const MediaFetch = Schema.Struct({
  ...common,
  kind: Schema.Literal('media.fetch'),
  artifact_id: id,
});
export type MediaFetch = typeof MediaFetch.Type;
/** A gap longer than a slow multipart reply is actionable from either client. */
export const MEDIA_IDLE_TIMEOUT_MS = 90_000;
export const MediaAutoDownload = Schema.Struct({
  kind: Schema.Literal('media.auto_download'),
  command_id: id,
  radio_id: common.radio_id,
  conversation_id: id,
  enabled: Schema.Boolean,
});
export type MediaAutoDownload = typeof MediaAutoDownload.Type;
export const MediaArtifact = Schema.Struct({
  artifact_id: id,
  radio_id: Schema.String,
  conversation_id: id,
  sid: Schema.Int,
  origin: Schema.Literals(['self', 'remote']),
  media_kind: Schema.Literals(['photo', 'voice']),
  mode: Schema.Int,
  measure: Schema.Int,
  caption: Schema.String,
  packets: Schema.Int,
  received: Schema.Int,
  created_at: Schema.Finite,
  serve_until: Schema.Finite,
  last_activity_at: Schema.optional(Schema.NullOr(Schema.Finite)),
  status: Schema.Literals([
    'available',
    'announced',
    'requesting',
    'waiting',
    'fetching',
    'no_reply',
    'paused',
    'failed',
    'ambiguous',
  ]),
  allow_cleartext: Schema.Boolean,
});
export type MediaArtifact = typeof MediaArtifact.Type;
export const MediaPartReception = Schema.Struct({
  ordinal: Schema.Int,
  observed_at: Schema.Finite,
  profile: Schema.NullOr(Schema.Literals(['primary', 'radio2'])),
  snr_db: Schema.Finite,
});
export const MediaDetail = Schema.Struct({
  ...MediaArtifact.fields,
  reception: Schema.Array(MediaPartReception),
});
export const MediaPage = Schema.Struct({
  auto_download: Schema.optional(Schema.Boolean),
  artifacts: Schema.Array(MediaArtifact),
  next: Schema.NullOr(id),
});
export const MediaContent = Schema.Struct({ artifact: MediaArtifact, body_base64: Schema.String });
export const MediaRoute = Schema.Struct({
  radio_id: Schema.String,
  ready: Schema.Boolean,
  direct_confidentiality: Schema.Literal('unencrypted'),
});
export interface MediaDesktopApi {
  mediaList(
    profile: string,
    conversation: string,
    after?: string,
    sid?: number,
  ): Promise<typeof MediaPage.Type>;
  mediaContent(profile: string, id: string): Promise<typeof MediaContent.Type>;
  mediaRoute(profile: string, radio: string): Promise<typeof MediaRoute.Type>;
}
