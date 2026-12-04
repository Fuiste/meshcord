/** Cascadia folded 32-byte public keys into 32-bit node IDs. Collisions require disambiguation. */
export function legacyNodeId(key: string) {
  const bytes = Buffer.from(key, 'hex');
  let n = 0;
  for (let i = 0; i < 32; i += 4) n ^= bytes.readUInt32LE(i);
  return n >>> 0;
}
