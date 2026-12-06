import { createHash, createPublicKey, verify } from 'node:crypto';

import { Point } from '@noble/ed25519';

import {
  type MeshCoreRfParseResult,
  parseMeshCoreRfPacket,
} from '../../shared/meshcoreRfPacketParse';

const spki = Buffer.from('302a300506032b6570032100', 'hex');
const nameDecoder = new TextDecoder('utf-8', { fatal: true });

/** The signature covers the full identity, little-endian timestamp and advert data. The relay path is unsigned. */
export function verifiedAdvert(
  raw: Uint8Array,
  parsed: MeshCoreRfParseResult = parseMeshCoreRfPacket(raw),
) {
  if (
    !parsed.ok ||
    !parsed.advert ||
    raw.length > 255 ||
    parsed.pathBytes.length > 64 ||
    (raw[0] & 0xc0) !== 0
  )
    return;
  const inner = Buffer.from(parsed.innerPayload),
    data = inner.subarray(100),
    advert = parsed.advert;
  if (
    data.length > 32 ||
    !advert.hasName ||
    !advert.timestampSec ||
    advert.deviceRole < 1 ||
    advert.deviceRole > 4
  )
    return;
  const start =
    1 + (advert.hasLocation ? 8 : 0) + (advert.flags & 32 ? 2 : 0) + (advert.flags & 64 ? 2 : 0);
  if (start >= data.length) return;
  let name: string;
  try {
    name = nameDecoder.decode(data.subarray(start));
  } catch {
    return;
  } // catch-no-log-ok malformed over-the-air text is ineligible.
  if (!name.trim() || /[\p{Cc}]/u.test(name)) return;
  const latitude = advert.latitudeDeg,
    longitude = advert.longitudeDeg;
  if (
    advert.hasLocation &&
    (latitude === null ||
      longitude === null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180)
  )
    return;
  const publicKey = Buffer.from(advert.publicKey),
    signed = Buffer.concat([inner.subarray(0, 36), data]);
  try {
    if (Point.fromBytes(publicKey, false).isSmallOrder()) return;
  } catch {
    return;
  } // catch-no-log-ok packet public keys must be valid curve points.
  const key = createPublicKey({
    key: Buffer.concat([spki, publicKey]),
    format: 'der',
    type: 'spki',
  });
  if (!verify(null, signed, key, advert.signature)) return;
  return {
    key: publicKey.toString('hex'),
    name,
    type: advert.deviceRole,
    timestamp: advert.timestampSec,
    latitude,
    longitude,
    digest: createHash('sha256').update(signed).digest('hex'),
  };
}
