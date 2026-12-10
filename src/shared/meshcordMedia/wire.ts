/** Open TAK / Wadamesh voice and image envelopes, versioned independently of the companion API. */
export const MEDIA_CHANNEL_TYPE = 0x5643;
export const MAX_MEDIA_PACKETS = 255;
const BODY_BYTES = 156;
const FRAME_BYTES = [4, 6, 6, 7, 7, 8, 8] as const;
const MAX_FETCH_INDICES = 140;
const MAX_SALT_COPIES = 16;

export interface Envelope {
  kind: 'photo' | 'voice';
  sid: number;
  mode: number;
  packets: number;
  /** Duration in seconds for voice, width / height × 100 for photos. */
  measure: number;
  caption: string;
}

export function parseEnvelope(text: string): Envelope | undefined {
  const trimmed = text.trim();
  const boundary = trimmed.search(/\s/);
  const token = boundary === -1 ? trimmed : trimmed.slice(0, boundary);
  const match = /^(VI1|VE3):([0-9a-z]{1,7}):([0-9a-z]{1,2}):([0-9a-z]{1,2}):([0-9a-z]{1,2})$/.exec(
    token,
  );
  if (!match) return;
  const sid = Number.parseInt(match.at(2)!, 36),
    mode = Number.parseInt(match.at(3)!, 36);
  const packets = Number.parseInt(match.at(4)!, 36),
    measure = Number.parseInt(match.at(5)!, 36);
  const photo = match[1] === 'VI1';
  if (
    sid > 0xffffffff ||
    packets < 1 ||
    packets > MAX_MEDIA_PACKETS ||
    measure > 600 ||
    (photo ? mode !== 40 || measure < 1 : mode > 6)
  )
    return;
  const caption = boundary === -1 ? '' : trimmed.slice(boundary).trim();
  return {
    kind: photo ? 'photo' : 'voice',
    sid,
    mode,
    packets,
    measure,
    caption: photo ? caption.replace(/^IMAGE(?:\s+|$)/, '') : caption,
  };
}

export function envelopeText(e: Envelope): string {
  const fields = [e.sid, e.mode, e.packets, e.measure].map((v) => v.toString(36)).join(':');
  return e.kind === 'voice'
    ? 'VE3:' + fields
    : 'VI1:' + fields + ' IMAGE' + (e.caption ? ' ' + e.caption : '');
}

export function packetCapacity(mode: number): number {
  if (!Number.isInteger(mode) || mode < 0) return 0;
  const frame = mode === 40 ? 1 : FRAME_BYTES.at(mode);
  return frame ? Math.floor(BODY_BYTES / frame) * frame : 0;
}

function header(magic: number, sid: number, length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  bytes[0] = magic;
  new DataView(bytes.buffer).setUint32(1, sid);
  return bytes;
}

export function encodeData(
  sid: number,
  index: number,
  body: Uint8Array,
  salt?: number,
): Uint8Array<ArrayBuffer> {
  if (index < 0 || index >= MAX_MEDIA_PACKETS || body.length < 1 || body.length > BODY_BYTES) {
    throw new RangeError('invalid media packet');
  }
  const packet = header(
    salt === undefined ? 0x56 : 0x57,
    sid,
    6 + body.length + Number(salt !== undefined),
  );
  packet[5] = index;
  packet.set(body, 6);
  if (salt !== undefined) packet[packet.length - 1] = salt;
  return packet;
}

export function parseData(bytes: Uint8Array) {
  if (bytes.length < 7) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint8(0),
    index = view.getUint8(5);
  if (![0x56, 0x57, 0x58].includes(magic)) return;
  const end = bytes.length - Number(magic !== 0x56);
  if (end < 7 || end > 6 + BODY_BYTES || index >= MAX_MEDIA_PACKETS) return;
  return { sid: view.getUint32(1), index, body: bytes.slice(6, end) };
}

function fetchIndices(missing: readonly number[], retrySequence?: number): number[] {
  const sorted = [...new Set(missing)].sort((a, b) => a - b);
  if (retrySequence === undefined) return sorted.slice(0, MAX_FETCH_INDICES);
  if (!Number.isSafeInteger(retrySequence) || retrySequence < 0 || sorted.length === 0)
    throw new RangeError('media retry requires a sequence and missing packets');

  // A large photo can need several requests. Rotate through its outstanding indices.
  const pageSize = MAX_FETCH_INDICES - MAX_SALT_COPIES;
  const page = retrySequence % Math.ceil(sorted.length / pageSize);
  const start = page * pageSize;
  const indices = sorted.slice(start, start + pageSize);

  // Open TAK receivers treat these as a set. Repeating a valid index gives a relay
  // a new packet hash without asking the sender for any additional media.
  const repeated = indices[((retrySequence >>> 4) & 15) % indices.length];
  const copies = (retrySequence & 15) + 1;
  for (let i = 0; i < copies; i++) indices.push(repeated);
  return indices;
}

export function encodeFetch(
  sid: number,
  key: Uint8Array,
  missing?: readonly number[],
  retrySequence?: number,
): Uint8Array<ArrayBuffer> {
  if (
    key.length < 6 ||
    missing?.some((i) => !Number.isInteger(i) || i < 0 || i >= MAX_MEDIA_PACKETS)
  ) {
    throw new RangeError('invalid media request');
  }
  const indices = fetchIndices(missing ?? [], retrySequence);
  const request = header(0x72, sid, 13 + indices.length);
  request[5] = 2 | (missing ? 1 : 0);
  request.set(key.subarray(0, 6), 6);
  request[12] = indices.length;
  request.set(indices, 13);
  return request;
}

export function parseFetch(bytes: Uint8Array) {
  if (bytes.length < 13 || bytes[0] !== 0x72) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint8(12),
    flags = view.getUint8(5);
  if (bytes.length < 13 + count) return;
  const indices = flags & 1 ? [...new Set(bytes.slice(13, 13 + count))] : undefined;
  return { sid: view.getUint32(1), indices, saltOk: Boolean(flags & 2) };
}

export function acceptsBody(envelope: Envelope, index: number, body: Uint8Array): boolean {
  const stride = packetCapacity(envelope.mode);
  const frame = envelope.kind === 'photo' ? 1 : FRAME_BYTES.at(envelope.mode);
  return (
    frame != null &&
    index >= 0 &&
    index < envelope.packets &&
    body.length > 0 &&
    body.length % frame === 0 &&
    (index === envelope.packets - 1 ? body.length <= stride : body.length === stride)
  );
}

export function photoObus(body: Uint8Array): Uint8Array<ArrayBuffer> {
  const offset = body[0] === 1 ? 1 : body[0] === 2 ? 2 + (body.at(1) ?? body.length) : body.length;
  if (!(offset < body.length)) throw new Error('unsupported or incomplete photo payload');
  return body.slice(offset);
}

export function mediaOnlyRouting(profile: string, policy: string, cross: string): boolean {
  const parts = profile.trim().split(',');
  const freq = parts.at(0)?.trim().replace(/^>\s*/, '');
  return (
    profile.trim().startsWith('>') &&
    parts.length >= 5 &&
    Number(freq) > 0 &&
    parts.slice(1, 4).every((v) => Number(v) > 0) &&
    parts.at(4)?.trim() === 'rxtx' &&
    /^>\s*tx\.media radio2\s*;\s*active=radio2$/i.test(policy.trim()) &&
    /^>\s*off$/i.test(cross.trim())
  );
}
