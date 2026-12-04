import { createHash } from 'node:crypto';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import {
  decodeMeshCorePathPrefix,
  MESHCORE_PAYLOAD_TYPE_GRP_TXT_NIBBLE,
  meshCorePayloadTypeNibble,
  meshCoreRouteBits,
} from '../../shared/meshcoreRfPath';

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function meshcoreSentGroupDigest(
  secret: Uint8Array,
  sender: string,
  text: string,
  timestampSeconds: number,
): string {
  return digest(encodeMeshcoreGroupText(secret, timestampSeconds, sender + ': ' + text));
}

export function meshcoreRxGroupDigest(raw: Uint8Array, radioId?: string): string | undefined {
  const group = loggedGroup(raw, radioId);
  return group?.relay ? group.digest : undefined;
}

/** A flood path records visited repeaters. In direct routes the path names future hops. */
export function loggedGroup(raw: Uint8Array, radioId?: string) {
  const header = raw.at(0);
  if (
    header === undefined ||
    header >> 6 !== 0 ||
    meshCoreRouteBits(header) > 1 ||
    meshCorePayloadTypeNibble(header) !== MESHCORE_PAYLOAD_TYPE_GRP_TXT_NIBBLE
  )
    return;
  try {
    const { path, hops, hashSizeBytes, pathEndOffset } = decodeMeshCorePathPrefix(raw);
    if (hashSizeBytes > 3) return;
    let relay = hops > 0;
    if (radioId) {
      if (!/^[a-f\d]{64}$/i.test(radioId)) return;
      const key = Buffer.from(radioId, 'hex');
      if (path.every((byte, index) => byte === key[index % hashSizeBytes])) relay = false;
    }
    const inner = raw.subarray(pathEndOffset);
    if (inner.length >= 19 && (inner.length - 3) % 16 === 0)
      return {
        digest: digest(inner),
        hops,
        relay,
        // Only the last flood hop transmitted the copy received by this companion.
        relayPrefix: relay ? Buffer.from(path.slice(-hashSizeBytes)).toString('hex') : undefined,
      };
  } catch {
    // catch-no-log-ok Malformed RF paths are expected and cannot count as repeat evidence.
  }
}

export function groupReading(
  raw: Uint8Array,
  radio: string,
  observedAt: number,
  snr: number,
  rssi: number,
) {
  const group = loggedGroup(raw, radio);
  return group ? { ...group, capture: digest(raw), observedAt, snr, rssi } : undefined;
}
