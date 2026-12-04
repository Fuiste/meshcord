import { CURVE, Point } from '@noble/ed25519';

import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { decodeSelf } from './meshcoreFrames';
import { selfQuery } from './meshcoreSettings';

const failure = (message: string, code: 'invalid' | 'rejected' | 'unknown' = 'rejected') =>
  new MeshcoreCompanionError({ code, message });

/** MeshCore stores orlp's expanded scalar and signing prefix. Native seed-key APIs hash a seed again. */
export function publicFromMeshcoreIdentity(privateKey: Buffer) {
  if (privateKey.length !== 64 || (privateKey[0] & 7) !== 0 || (privateKey[31] & 0xc0) !== 0x40)
    throw failure('invalid expanded meshcore identity', 'invalid');
  let scalar = 0n;
  for (let i = 31; i >= 0; i--) scalar = (scalar << 8n) + BigInt(privateKey[i]);
  const reduced = scalar % CURVE.n;
  if (reduced === 0n) throw failure('invalid meshcore identity scalar', 'invalid');
  return Buffer.from(Point.BASE.multiply(reduced).toBytes()).toString('hex');
}

export function companionIdentity(link: MeshcoreLink, radio: string, mute: () => void) {
  async function current() {
    return decodeSelf(await link.request(selfQuery, (c) => c === 5)).radioId;
  }
  async function verifiedTarget() {
    if ((await current()) !== radio) throw failure('the connected companion identity changed');
  }
  return {
    backup: (seal: (privateKey: Buffer) => Promise<void>) =>
      link.serialize(async () => {
        await verifiedTarget();
        const row = await link.request(Buffer.from([23]), (c) => c === 14);
        try {
          const key = row.subarray(1);
          if (row.length !== 65 || publicFromMeshcoreIdentity(key) !== radio)
            throw failure('exported key does not match the selected companion');
          await seal(key);
        } finally {
          row.fill(0);
        }
      }),
    restore: (destination: string, key: Buffer, arm: () => Promise<void>) =>
      link.serialize(async () => {
        if (publicFromMeshcoreIdentity(key) !== destination)
          throw failure('archive does not match its public identity', 'invalid');
        await verifiedTarget();
        await arm();
        const command = Buffer.concat([Buffer.from([24]), key]);
        mute();
        try {
          await link.request(command, (c) => c === 0, true);
          try {
            if ((await current()) !== destination) throw failure('identity mismatch');
          } catch {
            // catch-no-log-ok Firmware already acknowledged the write; recovery must inspect the actual radio.
            throw failure(
              'new identity could not be verified; reconnect to inspect the radio',
              'unknown',
            );
          }
        } finally {
          command.fill(0);
          // Cancel all queued commands before any can run using the previous session identity.
          link.close();
        }
      }),
  };
}
