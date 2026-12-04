import { createHash } from 'node:crypto';

import { computeChannelIdentityKey } from '../../shared/channelIdentityKey';

export function meshcoreHashtagKey(name: string) {
  return createHash('sha256').update(name).digest().subarray(0, 16);
}

export const response = {
  ok: 0,
  error: 1,
  self: 5,
  contactMessage: 7,
  channelMessage: 8,
  empty: 10,
  device: 13,
  disabled: 15,
  contactMessageV3: 16,
  channelMessageV3: 17,
  channel: 18,
  waiting: 0x83,
  rxLog: 0x88,
} as const;

// Header lengths are u16. A 1 KiB ceiling accommodates companion extensions while
// bounding partial-frame memory even when a peer stalls after only sending a header.
export const maxCompanionFrameLength = 1024;

export class CompanionFrameReader {
  private readonly header = Buffer.alloc(3);
  private headerUsed = 0;
  private body: Buffer | undefined;
  private bodyUsed = 0;

  constructor(private readonly receive: (body: Buffer) => void) {}

  push(chunk: Buffer): void {
    let pos = 0;
    while (pos < chunk.length) {
      if (!this.body) {
        const copied = chunk.copy(this.header, this.headerUsed, pos, pos + 3 - this.headerUsed);
        this.headerUsed += copied;
        pos += copied;
        if (this.headerUsed !== 3) return;
        const length = this.header.readUInt16LE(1);
        if (this.header[0] !== 0x3e || length === 0 || length > maxCompanionFrameLength)
          throw new Error('Invalid MeshCore TCP response header');
        this.body = Buffer.alloc(length);
        this.bodyUsed = 0;
        this.headerUsed = 0;
      }
      const count = Math.min(this.body.length - this.bodyUsed, chunk.length - pos);
      chunk.copy(this.body, this.bodyUsed, pos, pos + count);
      pos += count;
      this.bodyUsed += count;
      if (this.bodyUsed === this.body.length) {
        const frame = this.body;
        this.body = undefined;
        this.receive(frame);
      }
    }
  }
}

export function commandFrame(payload: Buffer): Buffer {
  if (payload.length === 0 || payload.length > maxCompanionFrameLength)
    throw new Error('Invalid MeshCore command length');
  const header = Buffer.alloc(3);
  header[0] = 0x3c;
  header.writeUInt16LE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

function readText(bytes: Buffer): string {
  const zero = bytes.indexOf(0);
  return bytes.toString('utf8', 0, zero < 0 ? bytes.length : zero);
}

export function decodeSelf(frame: Buffer) {
  if (frame.length < 58 || frame[0] !== response.self)
    throw new Error('Invalid MeshCore self information');
  const key = frame.subarray(4, 36);
  if (key.every((byte) => byte === 0)) throw new Error('Empty MeshCore radio public key');
  const frequencyKhz = frame.readUInt32LE(48);
  const bandwidthHz = frame.readUInt32LE(52);
  return {
    radioId: key.toString('hex'),
    name: readText(frame.subarray(58)),
    ...(frequencyKhz >= 150000 && frequencyKhz <= 2500000
      ? { frequencyHz: frequencyKhz * 1000 }
      : {}),
    ...(bandwidthHz >= 7000 && bandwidthHz <= 500000 ? { bandwidthHz } : {}),
  };
}

export interface MeshcoreStationChannel {
  readonly slot: number;
  readonly name: string;
  readonly fingerprint: string;
  readonly legacyKey?: string;
}

export function decodeChannel(frame: Buffer, slot: number): MeshcoreStationChannel | undefined {
  if (frame[0] !== response.channel || frame.length < 50 || frame[1] !== slot)
    throw new Error('Invalid MeshCore channel information');
  const name = readText(frame.subarray(2, 34));
  const key = frame.subarray(34, 50);
  if (!name || key.every((byte) => byte === 0)) return undefined;
  return {
    slot,
    name,
    fingerprint: createHash('sha256').update(key).digest('hex'),
    legacyKey: computeChannelIdentityKey('meshcore', name, key),
  };
}

interface ReceivedText {
  readonly radioId: string;
  readonly observedAt: number;
  readonly timestampSeconds: number;
  readonly text: string;
  readonly pathLength: number;
  readonly textType: number;
  readonly snr?: number;
}

export type MeshcoreStationMessage = ReceivedText &
  (
    | {
        readonly kind: 'channel';
        readonly slot: number;
        readonly fingerprint: string;
        readonly groupDigest?: string;
      }
    | {
        readonly kind: 'unassigned';
        readonly slot: number;
        readonly reason: 'key_transition' | 'unknown_slot';
      }
    | { readonly kind: 'direct'; readonly peerPrefix: string; readonly senderPrefix?: string }
  );

export function isCompanionMessage(code: number): boolean {
  return (
    code === response.channelMessage ||
    code === response.contactMessage ||
    code === response.channelMessageV3 ||
    code === response.contactMessageV3
  );
}

export function decodeMessage(
  frame: Buffer,
  radioId: string,
  channels: ReadonlyMap<number, MeshcoreStationChannel>,
  observedAt: number,
  transition = false,
): MeshcoreStationMessage {
  if (!isCompanionMessage(frame[0])) throw new Error('Invalid MeshCore message response');
  const v3 = frame[0] === response.channelMessageV3 || frame[0] === response.contactMessageV3;
  const direct = frame[0] === response.contactMessage || frame[0] === response.contactMessageV3;
  const address = v3 ? 4 : 1;
  const path = address + (direct ? 6 : 1);
  if (frame.length < path + 6) throw new Error('Truncated MeshCore message');
  const textType = frame[path + 1];
  const signed = direct && textType === 2;
  const body = path + 6;
  if (signed && frame.length < body + 4) throw new Error('Truncated MeshCore signed message');
  const fields = {
    radioId,
    observedAt,
    textType,
    timestampSeconds: frame.readUInt32LE(path + 2),
    text: readText(frame.subarray(body + (signed ? 4 : 0))),
    pathLength: frame[path],
    ...(v3 ? { snr: frame.readInt8(1) / 4 } : {}),
  };
  if (direct)
    return {
      ...fields,
      kind: 'direct',
      peerPrefix: frame.subarray(address, path).toString('hex'),
      ...(signed ? { senderPrefix: frame.subarray(body, body + 4).toString('hex') } : {}),
    };
  const channel = channels.get(frame[address]);
  if (transition || !channel)
    return {
      ...fields,
      kind: 'unassigned',
      slot: frame[address],
      reason: transition ? 'key_transition' : 'unknown_slot',
    };
  return { ...fields, kind: 'channel', slot: channel.slot, fingerprint: channel.fingerprint };
}

export function makeChannelSend(
  slot: number,
  timestampSeconds: number,
  text: string,
  name: string,
): Buffer {
  if (
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 255 ||
    !Number.isInteger(timestampSeconds) ||
    timestampSeconds < 0 ||
    timestampSeconds > 0xffffffff
  )
    throw new Error('Invalid MeshCore channel or timestamp');
  if (!text || text.includes('\0') || Buffer.byteLength(name + ': ' + text) > 160)
    throw new Error('Channel text exceeds the MeshCore single-packet budget or is empty');
  const header = Buffer.from([3, 0, slot, 0, 0, 0, 0]);
  header.writeUInt32LE(timestampSeconds, 3);
  return Buffer.concat([header, Buffer.from(text)]);
}
