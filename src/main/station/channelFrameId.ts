import { createHash } from 'node:crypto';

/** Companion inbox identity. Preserve the historical serialization for persisted frame IDs. */
export function channelFrameId(
  radio: string,
  fingerprint: string,
  slot: number,
  seconds: number,
  type: number,
  text: string,
) {
  return createHash('sha256')
    .update(JSON.stringify(['channel', radio, fingerprint, slot, seconds, type, text]))
    .digest('hex');
}
