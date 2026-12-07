import { parseDirectRequest } from '../../shared/meshcordMedia/direct';
import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

/** Companion contact types are checked again on its command lane before every transmission. */
export function assertMediaContact(type: number, writableRoom: boolean) {
  if (type === 1 || (type === 3 && writableRoom)) return;
  throw new MeshcoreCompanionError({
    code: 'rejected',
    message:
      type === 3
        ? 'join this room with write access before sharing media'
        : 'select a chat contact or a writable room for media',
  });
}

export interface MeshcoreStationContact {
  readonly publicKey: string;
  readonly type: number;
  readonly flags: number;
  readonly name: string;
  readonly lastAdvertSeconds: number;
  readonly lastModifiedSeconds?: number;
  readonly latitude?: number;
  readonly longitude?: number;
}

export interface MeshcoreSendReceipt {
  readonly ackCode: number;
  readonly timeoutMs: number;
  readonly flood: boolean;
}
export interface MeshcoreAck {
  readonly radioId: string;
  readonly observedAt: number;
  readonly ackCode: number;
  readonly roundTripMs: number;
}

export function decodeContact(row: Buffer): MeshcoreStationContact {
  if (row.length < 136) throw new Error('Truncated MeshCore contact');
  const key = row.subarray(1, 33);
  if (key.every((byte) => byte === 0)) throw new Error('Missing MeshCore contact public key');
  const name = row.subarray(100, 132);
  const zero = name.indexOf(0);
  const latitude = row.length >= 144 ? row.readInt32LE(136) / 1e6 : 0;
  const longitude = row.length >= 144 ? row.readInt32LE(140) / 1e6 : 0;
  const position =
    (latitude !== 0 || longitude !== 0) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  return {
    publicKey: key.toString('hex'),
    type: row[33],
    flags: row[34],
    name: name.toString('utf8', 0, zero < 0 ? name.length : zero),
    lastAdvertSeconds: row.readUInt32LE(132),
    ...(row.length >= 148 ? { lastModifiedSeconds: row.readUInt32LE(144) } : {}),
    ...(position ? { latitude, longitude } : {}),
  };
}

/** Run under the command lane. All contact replies may arrive in a single OS read. */
export async function readMeshcoreContacts(
  link: MeshcoreLink,
): Promise<readonly MeshcoreStationContact[]> {
  const contacts = new Map<string, MeshcoreStationContact>();
  let expected: number | undefined;
  const end = await link.request(
    Buffer.from([4]),
    (code) => code === 4,
    false,
    (frame) => {
      if (frame[0] === 2) {
        if (expected !== undefined || frame.length < 5)
          throw new Error('Invalid MeshCore contact list header');
        expected = frame.readUInt32LE(1);
        if (expected > 8192)
          throw new Error('MeshCore contact inventory exceeds the supported bound');
        return true;
      }
      if (frame[0] !== 3) return false;
      if (expected === undefined || contacts.size >= expected)
        throw new Error('Unexpected MeshCore contact row');
      const item = decodeContact(frame);
      if (contacts.has(item.publicKey)) throw new Error('Duplicate MeshCore contact row');
      contacts.set(item.publicKey, item);
      return true;
    },
  );
  if (end.length < 5 || contacts.size !== expected)
    throw new MeshcoreCompanionError({
      code: 'rejected',
      message: 'MeshCore contact inventory changed during sync',
    });
  return Array.from(contacts.values());
}

export async function sendDirectTextOnLane(
  link: MeshcoreLink,
  publicKey: string,
  text: string,
  timestampSeconds: number,
  mayPostToRoom: (key: string) => boolean = () => false,
): Promise<MeshcoreSendReceipt> {
  if (
    !/^[a-f0-9]{64}$/.test(publicKey) ||
    !text ||
    text.includes('\0') ||
    Buffer.byteLength(text) > 160 ||
    !Number.isInteger(timestampSeconds) ||
    timestampSeconds < 0 ||
    timestampSeconds > 0xffffffff
  )
    return Promise.reject(
      new MeshcoreCompanionError({ code: 'invalid', message: 'Invalid MeshCore direct message' }),
    );
  // Firmware addresses direct text by six bytes. Check its current complete address book
  // inside this reservation before handing it an irreversible RF command.
  const prefix = publicKey.slice(0, 12);
  const candidates = (await readMeshcoreContacts(link)).filter((contact) =>
    contact.publicKey.startsWith(prefix),
  );
  if (candidates.length !== 1 || candidates[0].publicKey !== publicKey)
    throw new MeshcoreCompanionError({
      code: 'rejected',
      message: 'MeshCore contact is missing or its address prefix is ambiguous',
    });
  if (parseEnvelope(text) || parseDirectRequest(text))
    assertMediaContact(candidates[0].type, mayPostToRoom(publicKey));
  if (candidates[0].type === 3 && !mayPostToRoom(publicKey))
    throw new MeshcoreCompanionError({
      code: 'rejected',
      message: 'join this room with write access before posting',
    });
  const command = Buffer.alloc(13 + Buffer.byteLength(text));
  command[0] = 2;
  command.writeUInt32LE(timestampSeconds, 3);
  Buffer.from(prefix, 'hex').copy(command, 7);
  command.write(text, 13);
  const sent = await link.request(command, (code) => code === 6, true);
  if (sent.length < 10)
    throw new MeshcoreCompanionError({
      code: 'unknown',
      message: 'Radio accepted the direct message but omitted its receipt',
    });
  return { ackCode: sent.readUInt32LE(2), timeoutMs: sent.readUInt32LE(6), flood: sent[1] === 1 };
}

export function sendMeshcoreDirect(
  link: MeshcoreLink,
  publicKey: string,
  text: string,
  timestampSeconds: number,
  mayPostToRoom?: (key: string) => boolean,
) {
  return link.serialize(() =>
    sendDirectTextOnLane(link, publicKey, text, timestampSeconds, mayPostToRoom),
  );
}

export function decodeMeshcoreAck(frame: Buffer, radioId: string, observedAt: number): MeshcoreAck {
  if (frame[0] !== 0x82 || frame.length < 9) throw new Error('Truncated MeshCore ACK');
  return {
    radioId,
    observedAt,
    ackCode: frame.readUInt32LE(1),
    roundTripMs: frame.readUInt32LE(5),
  };
}
