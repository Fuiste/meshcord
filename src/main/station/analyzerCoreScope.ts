import { createHash } from 'node:crypto';

import { Schema } from 'effect';

import { decodeMeshcoreGroupText, encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import {
  decodeMeshCorePathPrefix,
  MESHCORE_PAYLOAD_TYPE_GRP_TXT_NIBBLE,
  meshCorePayloadTypeNibble,
} from '../../shared/meshcoreRfPath';
import type {
  AnalyzerObservation,
  AnalyzerPreview,
  AnalyzerSource,
} from '../../shared/stationAnalyzer';
import { analyzerChannelFingerprint, analyzerChannelKey } from './analyzerChannelIdentity';
import {
  AnalyzerHttpError,
  type AnalyzerRead,
  normalizeAnalyzerUrl,
  readAnalyzerJson,
} from './analyzerHttp';
import { StationFailure } from './failure';

export { analyzerChannelFingerprint } from './analyzerChannelIdentity';
export { normalizeAnalyzerUrl } from './analyzerHttp';

const channelList = Schema.Struct({
  channels: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      hash: Schema.Union([Schema.String, Schema.Int]),
      encrypted: Schema.optional(Schema.Boolean),
    }),
  ),
});
const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));
const time = Schema.Union([Schema.String, Schema.Finite]);
const message = Schema.Struct({
  first_seen: optional(time),
  timestamp: optional(time),
  sender_timestamp: optional(time),
  sender: optional(Schema.String),
  text: optional(Schema.String),
  packetHash: optional(Schema.String),
  packetId: optional(time),
  observers: optional(Schema.Array(Schema.String)),
});
const history = Schema.Struct({ messages: Schema.Array(Schema.Unknown) });
const rawPacket = Schema.Struct({ packet: Schema.Struct({ raw_hex: Schema.String }) });
type Message = typeof message.Type;
type Binding = AnalyzerSource['bindings'][number];

export async function previewAnalyzer(
  input: string,
  signal?: AbortSignal,
  read: AnalyzerRead = readAnalyzerJson,
): Promise<AnalyzerPreview> {
  const base_url = normalizeAnalyzerUrl(input);
  try {
    const data = Schema.decodeUnknownSync(channelList)(
      await read(new URL(base_url + '/api/channels'), signal),
    );
    const choices = new Map<string, AnalyzerPreview['channels'][number]>();
    for (const { name, hash, encrypted } of data.channels) {
      const fingerprint = analyzerChannelFingerprint(name);
      // CoreScope selectors are labels; a displayed name or 1-byte hash alone is ambiguous.
      if (
        !encrypted &&
        fingerprint &&
        typeof hash === 'string' &&
        analyzerChannelFingerprint(hash) === fingerprint
      )
        choices.set(hash, { channel: hash, name, fingerprint });
    }
    const host = new URL(base_url).hostname;
    return {
      base_url,
      name: host === 'analyzer.cascadiamesh.org' ? 'cascadia mesh' : host.slice(0, 100),
      channels: [...choices.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  } catch (error) {
    if (error instanceof StationFailure) throw error;
    throw new StationFailure({
      code: 'unavailable',
      message: 'Could not read the public CoreScope channel directory',
    });
  }
}

function millis(value: Message['timestamp']): number {
  if (typeof value === 'string' && !Number.isFinite(Number(value))) return Date.parse(value);
  if (value == null || value === '') return NaN;
  const n = Number(value);
  return Math.floor(n < 1e11 ? n * 1000 : n);
}

function packetHash(inner: Uint8Array): string {
  return createHash('sha256')
    .update(Uint8Array.of(MESHCORE_PAYLOAD_TYPE_GRP_TXT_NIBBLE))
    .update(inner)
    .digest('hex')
    .slice(0, 16);
}

type Verified = Pick<AnalyzerObservation, 'group_digest' | 'text' | 'sender' | 'timestamp'>;
function verified(inner: Uint8Array, sender: string, text: string, timestamp: number): Verified {
  return {
    group_digest: createHash('sha256').update(inner).digest('hex'),
    sender,
    text,
    timestamp,
  };
}

/** Standard GRP_TXT can usually be reconstructed exactly, avoiding a packet-detail request. */
function fromSummary(row: Message, key: Buffer): Verified | undefined {
  const ts = millis(row.sender_timestamp) / 1000;
  if (
    !row.sender ||
    !row.text ||
    !row.packetHash ||
    !Number.isInteger(ts) ||
    ts < 0 ||
    ts > 0xffffffff
  )
    return;
  const body = row.sender + ': ' + row.text;
  if (Buffer.byteLength(body) > 250) return;
  const inner = encodeMeshcoreGroupText(key, ts, body);
  if (packetHash(inner) === row.packetHash.toLowerCase())
    return verified(inner, row.sender, row.text, ts * 1000);
}

export function decodeAnalyzerPacket(
  raw: string,
  key: Uint8Array,
  hash?: string | null,
): Verified | undefined {
  if (raw.length < 40 || raw.length > 1024 || raw.length % 2 || !/^[a-f\d]+$/i.test(raw)) return;
  const bytes = Buffer.from(raw, 'hex');
  if (bytes[0] >> 6 || meshCorePayloadTypeNibble(bytes[0]) !== MESHCORE_PAYLOAD_TYPE_GRP_TXT_NIBBLE)
    return;
  try {
    const { pathEndOffset, hashSizeBytes } = decodeMeshCorePathPrefix(bytes);
    if (hashSizeBytes > 3) return;
    const inner = bytes.subarray(pathEndOffset);
    if (hash && packetHash(inner) !== hash.toLowerCase()) return;
    const value = decodeMeshcoreGroupText(key, inner);
    if (value?.flags !== 0) return;
    const split = value.text.indexOf(': ');
    if (split <= 0) return;
    return verified(
      inner,
      value.text.slice(0, split),
      value.text.slice(split + 2),
      value.timestampSec * 1000,
    );
  } catch {
    // catch-no-log-ok A malformed external packet carries no usable channel evidence.
    return;
  }
}

const pageSize = 64;
const overlapMs = 2 * 60_000;
const replayMs = 30 * 60_000;

/** One reader per source revision, so packet-detail results cannot cross deployments or keys. */
export function makeAnalyzerReader(read: AnalyzerRead = readAnalyzerJson) {
  const packetCache = new Map<string, Verified | null>();
  return async function readChannel(
    baseUrl: string,
    binding: Binding,
    now: number,
    signal?: AbortSignal,
  ) {
    const key = analyzerChannelKey(binding.channel);
    if (!key || analyzerChannelFingerprint(binding.channel) !== binding.fingerprint)
      throw new Error('The analyzer channel binding no longer matches the radio');
    const start = Math.max(binding.enabled_since, binding.cursor - overlapMs, now - replayMs);
    const url = new URL(
      baseUrl + '/api/channels/' + encodeURIComponent(binding.channel) + '/messages',
    );
    url.searchParams.set('limit', String(pageSize));
    const page = Schema.decodeUnknownSync(history)(await read(url, signal));
    if (page.messages.length > pageSize)
      throw new Error('Analyzer returned an oversized history page');
    const rows = page.messages
      .flatMap((item) => {
        const row = Schema.decodeUnknownOption(message)(item);
        if (row._tag === 'None') return [];
        const observed = millis(row.value.first_seen ?? row.value.timestamp);
        return Number.isFinite(observed) ? [{ row: row.value, observed }] : [];
      })
      .sort((a, b) => a.observed - b.observed);
    const observations: AnalyzerObservation[] = [];
    let gap =
      binding.cursor < now - replayMs ||
      (page.messages.length === pageSize && rows.length > 0 && rows[0].observed > binding.cursor);
    for (const { row, observed } of rows) {
      if (observed < start || observed > now + 30_000) continue;
      let value = fromSummary(row, key);
      if (!value) {
        const id = row.packetId;
        if (id == null || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(String(id))) {
          gap = true;
          continue;
        }
        const ref = binding.fingerprint + ':' + String(id) + ':' + (row.packetHash ?? '');
        if (!packetCache.has(ref)) {
          let raw: typeof rawPacket.Type;
          try {
            raw = Schema.decodeUnknownSync(rawPacket)(
              await read(
                new URL(baseUrl + '/api/packets/' + encodeURIComponent(String(id))),
                signal,
              ),
            );
          } catch (error) {
            if (
              error instanceof AnalyzerHttpError &&
              (error.status === 404 || error.status === 410)
            ) {
              gap = true;
              continue;
            }
            throw error;
          }
          const entry = decodeAnalyzerPacket(raw.packet.raw_hex, key, row.packetHash);
          if (packetCache.size >= 256) packetCache.delete(packetCache.keys().next().value!);
          packetCache.set(ref, entry ?? null);
        }
        value = packetCache.get(ref) ?? undefined;
      }
      if (value)
        observations.push({
          ...value,
          observation_id: value.group_digest,
          observed_at: observed,
          observers: [
            ...new Set((row.observers ?? []).filter((n) => n.length > 0 && n.length <= 96)),
          ].slice(0, 32),
        });
    }
    return { observations, checkpoint: now, gap };
  };
}
