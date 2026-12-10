import { randomUUID } from 'node:crypto';
import { link, open, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { Schema } from 'effect';

import { MediaContent, MediaPublish } from '../../shared/meshcordMedia/station';
import type { StationCommand } from '../../shared/stationContract';
import { stationQuery } from './clientApi';
import { CliUsageError } from './cliExit';

export const mediaUsage = `  meshcord media route --radio <key>             verify radio2 routing
  meshcord media list <conversation> [--after <id>]
  meshcord media auto-download <channel> on|off  fetch new photos on this channel
  meshcord media get <artifact>                  inspect saved transfer progress
  meshcord media fetch <artifact> [--allow-cleartext]
  meshcord media export <artifact> <new-file>    save a portable attachment from the cache
  meshcord media publish <conversation> <file> [--serve-days <1–30>] [--allow-cleartext]
    portable export, or --kind photo --measure <aspect × 100> for av1 obus,
    or --kind voice --mode <0–6> --measure <seconds> for codec2 frames`;

export type MediaFilePlan =
  | {
      action: 'media-publish';
      conversation: string;
      file: string;
      days: number;
      allow: boolean;
      encoding?: { kind: 'photo' | 'voice'; mode: number; measure: number; caption: string };
    }
  | { action: 'media-export'; id: string; file: string };

type Flags = Record<string, string | boolean | undefined>;
export function planMedia(verb: string, args: string[], flags: Flags, id: string) {
  const actions: Record<string, [number, string[]]> = {
    route: [0, ['radio']],
    list: [1, ['after']],
    'auto-download': [2, ['radio', 'command-id']],
    get: [1, []],
    fetch: [1, ['radio', 'command-id', 'allow-cleartext']],
    publish: [
      2,
      [
        'radio',
        'command-id',
        'allow-cleartext',
        'serve-days',
        'kind',
        'mode',
        'measure',
        'caption',
      ],
    ],
    export: [2, []],
  };
  if (!Object.hasOwn(actions, verb) || args.length !== actions[verb][0])
    throw new CliUsageError('invalid media command; see meshcord --help');
  const allowed = new Set(['json', 'profile', 'help', ...actions[verb][1]]);
  for (const key of Object.keys(flags))
    if (!allowed.has(key)) throw new CliUsageError('unsupported flag for media ' + verb);
  const path = '/v1/media/';
  const arg = args[0],
    file = args[1];
  if (verb === 'route')
    return {
      action: 'scoped-query' as const,
      path: (radio: string) => path + 'route?radio=' + encodeURIComponent(radio),
    };
  if (verb === 'list') {
    const q = new URLSearchParams({ conversation: arg });
    if (typeof flags.after === 'string') q.set('after', flags.after);
    return { action: 'query' as const, path: '/v1/media?' + q.toString() };
  }
  if (verb === 'get') return { action: 'query' as const, path: path + encodeURIComponent(arg) };
  if (verb === 'auto-download') {
    if (file !== 'on' && file !== 'off')
      throw new CliUsageError('choose on or off for channel photo downloads');
    return {
      action: 'mutate' as const,
      needsRadio: true,
      command: (radio: string): StationCommand => ({
        kind: 'media.auto_download',
        radio_id: radio,
        conversation_id: arg,
        command_id: id,
        enabled: file === 'on',
      }),
    };
  }
  if (verb === 'export') return { action: 'media-export' as const, id: arg, file };
  const allow = flags['allow-cleartext'] === true;
  if (verb === 'fetch')
    return {
      action: 'mutate' as const,
      needsRadio: true,
      command: (radio: string): StationCommand => ({
        kind: 'media.fetch',
        radio_id: radio,
        command_id: id,
        artifact_id: arg,
        allow_cleartext: allow,
      }),
    };
  const days = Number(flags['serve-days'] ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 30)
    throw new CliUsageError('serve-days must be from 1 to 30');
  const kind = flags.kind;
  let encoding: Extract<MediaFilePlan, { action: 'media-publish' }>['encoding'];
  if (kind !== undefined) {
    if (kind !== 'photo' && kind !== 'voice') throw new CliUsageError('choose photo or voice');
    const mode = kind === 'photo' ? 40 : Number(flags.mode),
      measure = Number(flags.measure);
    if (
      (kind === 'photo' && flags.mode !== undefined) ||
      (kind === 'voice' && (!Number.isInteger(mode) || mode < 0 || mode > 6)) ||
      !Number.isInteger(measure) ||
      measure < 1 ||
      measure > 600
    )
      throw new CliUsageError('invalid media mode or measure');
    encoding = {
      kind,
      mode,
      measure,
      caption: typeof flags.caption === 'string' ? flags.caption : '',
    };
  } else if (flags.mode !== undefined || flags.measure !== undefined || flags.caption !== undefined)
    throw new CliUsageError('specify --kind for encoded media');
  return { action: 'media-publish' as const, conversation: arg, file, days, allow, encoding };
}

export async function publishFile(
  plan: Extract<MediaFilePlan, { action: 'media-publish' }>,
  radio: string,
  commandId: string,
) {
  const input = await open(plan.file, 'r');
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.size > 64 * 1024)
      throw new CliUsageError('choose a portable MediaMesh attachment up to 64 kib');
    const bytes = Buffer.alloc(65537);
    let received = 0;
    while (received < bytes.length) {
      const next = await input.read(bytes, received, bytes.length - received, null);
      if (!next.bytesRead) break;
      received += next.bytesRead;
    }
    if (received > 65536) throw new CliUsageError('attachment exceeds 64 kib');
    const common = {
      kind: 'media.publish',
      command_id: commandId,
      radio_id: radio,
      conversation_id: plan.conversation,
      serve_days: plan.days,
      allow_cleartext: plan.allow,
    };
    if (plan.encoding) {
      const { kind, mode, measure, caption } = plan.encoding;
      const raw = bytes.subarray(0, received);
      const encoded = kind === 'photo' ? Buffer.concat([Buffer.from([1]), raw]) : raw;
      return Schema.decodeUnknownSync(MediaPublish)({
        ...common,
        media_kind: kind,
        mode,
        measure,
        caption,
        body_base64: encoded.toString('base64'),
      });
    }
    const parsed = Schema.decodeUnknownSync(MediaContent)(
      JSON.parse(bytes.toString('utf8', 0, received)),
    );
    return Schema.decodeUnknownSync(MediaPublish)({
      ...common,
      media_kind: parsed.artifact.media_kind,
      mode: parsed.artifact.mode,
      measure: parsed.artifact.measure,
      caption: parsed.artifact.caption,
      body_base64: parsed.body_base64,
    });
  } finally {
    await input.close();
  }
}

export async function exportMedia(dir: string, id: string, file: string, signal: AbortSignal) {
  const data = Schema.decodeUnknownSync(MediaContent)(
    await stationQuery(dir, '/v1/media/' + encodeURIComponent(id) + '/content', { signal }),
  );
  const stage = join(dirname(file), '.meshcord-media-' + randomUUID() + '.tmp');
  const out = await open(stage, 'wx', 0o600);
  try {
    try {
      await out.writeFile(JSON.stringify(data) + '\n');
    } finally {
      await out.close();
    }
    await link(stage, file);
  } finally {
    await unlink(stage);
  }
  return { artifact_id: id, file };
}
