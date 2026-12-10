import {
  directRequestText,
  hasDirectRoute,
  rawMediaCommand,
} from '../../shared/meshcordMedia/direct';
import {
  MEDIA_CHANNEL_TYPE,
  mediaOnlyRouting,
  parseData,
  parseFetch,
} from '../../shared/meshcordMedia/wire';
import type { MediaRx } from './mediaPartReception';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { assertMediaContact, sendDirectTextOnLane } from './meshcoreContacts';
import { decodeChannel } from './meshcoreFrames';
import { firmwareText } from './meshcoreLocalCli';

export type MediaTarget =
  | { kind: 'channel'; slot: number; fingerprint: string }
  | { kind: 'direct'; publicKey: string; allowCleartext: boolean };
export interface RadioMediaFrame {
  radioId: string;
  observedAt: number;
  reception?: MediaRx;
  slot?: number;
  bytes: Uint8Array;
}

function reject(message: string) {
  return new MeshcoreCompanionError({ code: 'rejected', message });
}

async function verifyRoute(link: MeshcoreLink, firmwareVersion: number) {
  if (firmwareVersion < 14) return false;
  const profile = await firmwareText(link, 'get radio2');
  if (!profile.trim().startsWith('>')) return false;
  return mediaOnlyRouting(
    profile,
    await firmwareText(link, 'get tx.media'),
    await firmwareText(link, 'get radio2.cross'),
  );
}

export function meshcoreMediaTransport(
  link: MeshcoreLink,
  firmwareVersion: number,
  radioId: string,
  mayPostToRoom: (key: string) => boolean,
) {
  async function directRoute(address: Extract<MediaTarget, { kind: 'direct' }>) {
    if (!address.allowCleartext)
      throw reject('Explicit consent is required for unencrypted direct media');
    if (!/^[a-f0-9]{64}$/.test(address.publicKey)) throw reject('Invalid direct media address');
    const key = Buffer.from(address.publicKey, 'hex');
    const row = await link.request(Buffer.concat([Buffer.from([30]), key]), (code) => code === 3);
    if (row.length < 100 || !key.equals(row.subarray(1, 33)))
      throw reject('Direct media contact changed');
    assertMediaContact(row[33], mayPostToRoom(address.publicKey));
    const len = row[35];
    return { key, packedLength: len, path: row.subarray(36, 36 + Math.min(len, 64)) };
  }
  return {
    mediaRoute: (address?: MediaTarget) =>
      link.serialize(async () => {
        if (address?.kind === 'direct') await directRoute(address);
        return verifyRoute(link, firmwareVersion);
      }),
    sendMedia: (address: MediaTarget, bytes: Uint8Array) =>
      link.serialize(async () => {
        const fetch = parseFetch(bytes);
        if (!fetch && !parseData(bytes)) throw reject('Invalid MediaMesh packet');
        if (!(await verifyRoute(link, firmwareVersion)))
          throw reject(
            'MediaMesh requires an active radio2 media route with cross-radio forwarding disabled',
          );
        if (address.kind === 'channel') {
          const slot = address.slot;
          const row = await link.request(Buffer.from([31, slot]), (code) => code === 18);
          if (decodeChannel(row, slot)?.fingerprint !== address.fingerprint)
            throw reject('MeshCore channel key changed');
          const command = Buffer.concat([
            Buffer.from([62, slot, 255, MEDIA_CHANNEL_TYPE & 255, MEDIA_CHANNEL_TYPE >>> 8]),
            bytes,
          ]);
          await link.request(command, (code) => code === 0, true);
          return;
        }
        const peer = await directRoute(address);
        if (hasDirectRoute(peer)) {
          await link.request(Buffer.from(rawMediaCommand(peer, bytes)), (code) => code === 0, true);
        } else if (
          fetch &&
          /^>\s*off$/i.test((await firmwareText(link, 'get mediamesh.share')).trim())
        ) {
          await sendDirectTextOnLane(
            link,
            address.publicKey,
            directRequestText(fetch.sid, Buffer.from(radioId, 'hex'), fetch.indices),
            Math.floor(Date.now() / 1000),
            mayPostToRoom,
          );
        } else
          throw reject(
            'Direct media requires a verified one-byte route or radio2-only fetch discovery',
          );
      }),
  };
}

export function decodeRadioMedia(
  frame: Buffer,
  radioId: string,
  observedAt: number,
): RadioMediaFrame | undefined {
  const reception = (marker: number): MediaRx => ({
    observed_at: observedAt,
    profile: marker === 0xa0 ? 'primary' : marker === 0xa1 ? 'radio2' : null,
    snr_db: frame.readInt8(1) / 4,
  });
  if (frame[0] === 0x84 && frame.length >= 4 && frame.length <= 184)
    return { radioId, observedAt, bytes: frame.subarray(4), reception: reception(frame[3]) };
  if (
    frame[0] !== 27 ||
    frame.length < 9 ||
    frame.length !== 9 + frame[8] ||
    frame.readUInt16LE(6) !== MEDIA_CHANNEL_TYPE
  )
    return;
  return {
    radioId,
    observedAt,
    slot: frame[4],
    bytes: frame.subarray(9),
    reception: reception(frame[2]),
  };
}
