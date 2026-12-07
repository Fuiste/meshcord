import { generateKeyPairSync, sign } from 'node:crypto';

/** An independent MeshCore packet signer for simulated peers. No fixture private key leaves here. */
export function makeSignedAdvert(name: string, at = Math.floor(Date.now() / 1000)) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const timestamp = Buffer.alloc(4);
  timestamp.writeUInt32LE(at);
  const coordinates = Buffer.alloc(8);
  coordinates.writeInt32LE(1_250_000);
  coordinates.writeInt32LE(-2_500_000, 4);
  const data = Buffer.concat([Buffer.from([0x91]), coordinates, Buffer.from(name)]);
  const signature = sign(null, Buffer.concat([key, timestamp, data]), privateKey);
  const packet = Buffer.concat([Buffer.from([0x11, 0]), key, timestamp, signature, data]);
  // Firmware contact record from PUSH_CODE_NEW_ADVERT, including its unknown outbound path
  // and modification timestamp. Those fields cannot be reconstructed from the RF advert.
  const row = Buffer.alloc(148);
  row[0] = 0x8a;
  key.copy(row, 1);
  row[33] = 1;
  row[35] = 0xff;
  row.write(name, 100, 31, 'utf8');
  timestamp.copy(row, 132);
  coordinates.copy(row, 136);
  row.writeUInt32LE(at + 1, 144);
  return { name, key: key.toString('hex'), packet, row };
}
export type SignedAdvertFixture = ReturnType<typeof makeSignedAdvert>;
export type AdvertImportMode = 'manual' | 'auto' | 'denied' | 'missing-readback' | 'no-push';
