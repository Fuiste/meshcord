import { randomInt } from 'node:crypto';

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
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { sendDirectTextOnLane } from './meshcoreContacts';
import { decodeChannel } from './meshcoreFrames';

export type MediaTarget =
  | { kind: 'channel'; slot: number; fingerprint: string }
  | { kind: 'direct'; publicKey: string; allowCleartext: boolean };
export interface RadioMediaFrame {
  radioId: string;
  observedAt: number;
  slot?: number;
  bytes: Uint8Array;
}

function reject(message: string) {
  return new MeshcoreCompanionError({ code: 'rejected', message });
}

async function setting(
  link: MeshcoreLink,
  command: 'get radio2' | 'get tx.media' | 'get radio2.cross' | 'get mediamesh.share',
) {
  const prefix =
    randomInt(36 * 36)
      .toString(36)
      .padStart(2, '0') + '|';
  const reply = await link.request(
    Buffer.concat([Buffer.from([66]), Buffer.from(prefix + command)]),
    (code) => code === 29,
  );
  const value = reply.toString('utf8', 1);
  if (!value.startsWith(prefix)) throw reject('Could not verify correlated radio2 setting');
  return value.slice(prefix.length);
}

async function verifyRoute(link: MeshcoreLink, firmwareVersion: number) {
  if (firmwareVersion < 14) return false;
  const profile = await setting(link, 'get radio2');
  if (!profile.trim().startsWith('>')) return false;
  return mediaOnlyRouting(
    profile,
    await setting(link, 'get tx.media'),
    await setting(link, 'get radio2.cross'),
  );
}

export function meshcoreMediaTransport(
  link: MeshcoreLink,
  firmwareVersion: number,
  radioId: string,
) {
  return {
    mediaRoute: () => link.serialize(() => verifyRoute(link, firmwareVersion)),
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
        if (!address.allowCleartext)
          throw reject('Explicit consent is required for unencrypted direct media');
        if (!/^[a-f0-9]{64}$/.test(address.publicKey)) throw reject('Invalid direct media address');
        const key = Buffer.from(address.publicKey, 'hex');
        const row = await link.request(
          Buffer.concat([Buffer.from([30]), key]),
          (code) => code === 3,
        );
        if (row.length < 100 || !key.equals(row.subarray(1, 33)))
          throw reject('Direct media contact changed');
        const len = row[35];
        const peer = { key, packedLength: len, path: row.subarray(36, 36 + Math.min(len, 64)) };
        if (hasDirectRoute(peer)) {
          await link.request(Buffer.from(rawMediaCommand(peer, bytes)), (code) => code === 0, true);
        } else if (
          fetch &&
          /^>\s*off$/i.test((await setting(link, 'get mediamesh.share')).trim())
        ) {
          await sendDirectTextOnLane(
            link,
            address.publicKey,
            directRequestText(fetch.sid, Buffer.from(radioId, 'hex'), fetch.indices),
            Math.floor(Date.now() / 1000),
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
  if (frame[0] === 0x84 && frame.length >= 4 && frame.length <= 184)
    return { radioId, observedAt, bytes: frame.subarray(4) };
  if (
    frame[0] !== 27 ||
    frame.length < 9 ||
    frame.length !== 9 + frame[8] ||
    frame.readUInt16LE(6) !== MEDIA_CHANNEL_TYPE
  )
    return;
  return { radioId, observedAt, slot: frame[4], bytes: frame.subarray(9) };
}
