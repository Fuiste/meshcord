import { createHash } from 'node:crypto';

import { meshcoreHashtagKey } from './meshcoreFrames';

/** Only names with a protocol-defined public key can be bound without sharing radio secrets. */
export function analyzerChannelKey(name: string): Buffer | undefined {
  if (name.toLowerCase() === 'public')
    return Buffer.from('8b3387e9c5cdea6ac9e5edbaa115cd72', 'hex');
  if (Buffer.byteLength(name) <= 31 && /^#[^#\s/\\\p{Cc}]+$/u.test(name))
    return meshcoreHashtagKey(name);
  return undefined;
}

export function analyzerChannelFingerprint(name: string): string | undefined {
  const key = analyzerChannelKey(name);
  return key && createHash('sha256').update(key).digest('hex');
}
